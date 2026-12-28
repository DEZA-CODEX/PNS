from __future__ import annotations

import asyncio
import json
import logging
import re
import sys
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from starlette.middleware.trustedhost import TrustedHostMiddleware

repository_root = str(Path(__file__).resolve().parents[2])
if repository_root not in sys.path:
    sys.path.insert(0, repository_root)

from app.api.diagnostics import DIAGNOSTICS_DASHBOARD
from app.api.diagnostics import router as diagnostics_router
from app.api.converter import router as converter_router
from app.api.v1.router import router as v1_router
from app.core.config import get_settings
from app.core.cache import close_redis, invalidate_pattern
from app.core.database import close_database, get_engine
from app.core.exceptions import APIError
from app.core.rate_limit import login_rate_limiter
from app.core.responses import JSONResponse

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
logger = logging.getLogger("pns.backend")
settings = get_settings()
if not settings.allowed_hosts:
    raise RuntimeError(
        "PNS_ALLOWED_HOSTS must list the backend hostnames accepted by this deployment."
    )


@asynccontextmanager
async def lifespan(_: FastAPI):
    engine = get_engine()
    if engine is None:
        logger.warning("DATABASE_URL is not configured; database routes will return 503.")
    else:
        try:
            async with engine.connect() as connection:
                await connection.execute(text("SELECT 1"))
        except Exception:
            logger.exception(
                "PostgreSQL is unreachable during startup. The API will start in "
                "degraded mode; database routes will return 503. Verify the direct "
                "Supabase hostname, TLS settings, and IPv6/IPv4 compatibility for the "
                "Vercel deployment environment."
            )
        else:
            logger.info("PostgreSQL connection pool is ready.")
    yield
    await login_rate_limiter.close()
    await close_redis()
    await close_database()


fastapi_app = FastAPI(
    title="PNS Hotel API",
    version="1.0.0",
    docs_url="/docs" if settings.api_docs_enabled else None,
    redoc_url=None,
    openapi_url="/openapi.json" if settings.api_docs_enabled else None,
    lifespan=lifespan,
)


@fastapi_app.get("/models", include_in_schema=False)
async def model_discovery() -> JSONResponse:
    """Return an empty model catalog for clients probing an optional model API."""
    return JSONResponse(
        {
            "object": "list",
            "data": [],
            "models": [],
            "message": "No model-serving provider is configured.",
        },
        headers={"Cache-Control": "public, max-age=300"},
    )


fastapi_app.add_middleware(
    TrustedHostMiddleware, allowed_hosts=list(settings.allowed_hosts)
)


_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
_UNSAFE_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})
_NO_STORE_PREFIXES = (
    "/api/v1/admin",
    "/api/v1/userpage",
    "/api/v1/hotel/admin",
    "/api/v1/hotel/public/customers",
    "/api/v1/hotel/public/bookings",
    "/api/v1/hotel/public/room-reservations",
    "/api/v1/diagnostics",
    "/convert",
)


def _extract_origin(value: str) -> str | None:
    candidate = value.strip()
    if not candidate:
        return None
    try:
        parsed = urlsplit(candidate)
    except ValueError:
        return None
    if parsed.scheme.lower() not in {"http", "https"} or not parsed.hostname:
        return None
    host = parsed.hostname.lower()
    if ":" in host:
        host = f"[{host}]"
    port = parsed.port
    scheme = parsed.scheme.lower()
    if port is not None and not ((scheme == "http" and port == 80) or (scheme == "https" and port == 443)):
        host = f"{host}:{port}"
    return f"{scheme}://{host}"


def _allowed_csrf_origins(request: Request) -> set[str]:
    allowed = {origin.lower() for origin in settings.cors_origins}
    if settings.frontend_url:
        allowed.add(settings.frontend_url.lower())
    self_origin = _extract_origin(f"{request.url.scheme}://{request.headers.get('host', '')}")
    if self_origin:
        allowed.add(self_origin)
    forwarded_proto = request.headers.get("x-forwarded-proto", "").split(",")[0].strip().lower()
    if forwarded_proto in {"http", "https"} and request.headers.get("host"):
        proxied_origin = _extract_origin(f"{forwarded_proto}://{request.headers.get('host', '')}")
        if proxied_origin:
            allowed.add(proxied_origin)
    return allowed


def _csrf_error(request_id_value: str, message: str) -> JSONResponse:
    response = JSONResponse(
        {
            "success": False,
            "requestId": request_id_value,
            "error": {"code": "csrf_failed", "message": message},
        },
        status_code=403,
    )
    response.headers["X-Request-ID"] = request_id_value
    response.headers["Cache-Control"] = "no-store"
    return response


@fastapi_app.middleware("http")
async def request_context(request: Request, call_next):
    raw_request_id = request.headers.get("x-request-id", "").strip()
    request_id_value = raw_request_id if _REQUEST_ID_RE.fullmatch(raw_request_id) else str(uuid4())
    request.state.request_id = request_id_value

    if request.method.upper() in _UNSAFE_METHODS:
        origin_header = request.headers.get("origin")
        referer_header = request.headers.get("referer")
        allowed_origins = _allowed_csrf_origins(request)
        if origin_header is not None:
            normalized_origin = _extract_origin(origin_header)
            if not normalized_origin or normalized_origin not in allowed_origins:
                return _csrf_error(request_id_value, "Cross-origin request rejected.")
        elif referer_header:
            normalized_referer = _extract_origin(referer_header)
            if not normalized_referer or normalized_referer not in allowed_origins:
                return _csrf_error(request_id_value, "Cross-origin referer rejected.")

        has_session_cookie = bool(request.cookies.get(settings.session_cookie_name))
        if has_session_cookie:
            has_csrf_header = bool(
                request.headers.get("x-requested-with", "").strip()
                or request.headers.get("x-csrf-token", "").strip()
            )
            content_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
            is_json_preflighted = content_type == "application/json"
            if not (has_csrf_header or is_json_preflighted):
                return _csrf_error(
                    request_id_value,
                    "Missing required CSRF protection header for cookie-authenticated request.",
                )

    response = await call_next(request)
    if (
        request.method.upper() in _UNSAFE_METHODS
        and response.status_code < 400
        and request.url.path.startswith("/api/v1/hotel/admin/")
    ):
        # Hotel admin mutations can change catalog rows, prices, amenities,
        # specifications, and gallery images returned by public pages.
        await invalidate_pattern("hotel:public:*")
        await invalidate_pattern("catalog:public:*")
    response.headers["X-Request-ID"] = request_id_value
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    if settings.app_env.lower() == "production" or request.url.scheme == "https":
        response.headers.setdefault(
            "Strict-Transport-Security", "max-age=31536000; includeSubDomains"
        )
    if request.url.path.startswith(_NO_STORE_PREFIXES):
        response.headers["Cache-Control"] = "no-store"
    return response


@fastapi_app.exception_handler(APIError)
async def handle_api_error(request: Request, error: APIError) -> JSONResponse:
    request_id_value = getattr(request.state, "request_id", None)
    message = str(error)
    if request.url.path.startswith("/api/v1/userpage"):
        if error.status_code == 401:
            message = "Your session has expired. Please log in again."
        elif error.status_code == 403:
            message = "You do not have permission to perform this action."
        elif error.status_code == 503:
            message = (
                "The user management service is temporarily unavailable. Please try again later."
            )
    content = {
        "success": False,
        "error": {"code": error.code, "message": message},
    }
    if request.url.path.startswith(("/api/v1/admin/", "/api/v1/hotel/admin/")):
        content["requestId"] = request_id_value
    return JSONResponse(content, status_code=error.status_code)


@fastapi_app.exception_handler(RequestValidationError)
async def handle_validation_error(
    request: Request, error: RequestValidationError
) -> JSONResponse:
    logger.info("Request validation failed for %s", request.url.path)
    request_id_value = getattr(request.state, "request_id", None)
    is_userpage = request.url.path.startswith("/api/v1/userpage")
    message = "The request payload is invalid."
    is_hotel_admin = request.url.path.startswith("/api/v1/hotel/admin/")
    if is_hotel_admin:
        errors = error.errors()
        if errors:
            details = []
            for item in errors[:5]:
                location = [str(part) for part in item.get("loc", ()) if part != "body"]
                field = ".".join(location) or "request"
                details.append(f"{field}: {item.get('msg', 'Invalid value.')}")
            message = " ".join(details)
    elif is_userpage:
        errors = error.errors()
        if errors:
            field = str(errors[0].get("loc", [""])[-1])
            missing_messages = {
                "display_name": "Display name is required.",
                "email": "Email is required.",
                "group_id": "Please select a user group.",
                "password": "Password is required.",
            }
            message = missing_messages.get(field, str(errors[0].get("msg", message)))
    content = {
        "success": False,
        "error": {"code": "validation", "message": message},
    }
    if request.url.path.startswith(("/api/v1/admin/", "/api/v1/hotel/admin/")) or is_userpage:
        content["requestId"] = request_id_value
    return JSONResponse(content, status_code=422 if is_userpage else 400)


@fastapi_app.exception_handler(IntegrityError)
async def handle_integrity_error(request: Request, error: IntegrityError) -> JSONResponse:
    logger.exception(
        "Database constraint rejected request %s %s (request_id=%s)",
        request.method,
        request.url.path,
        getattr(request.state, "request_id", "unknown"),
    )
    return JSONResponse(
        {
            "success": False,
            "requestId": getattr(request.state, "request_id", None),
            "error": {
                "code": "conflict",
                "message": "This change conflicts with existing data.",
            },
        },
        status_code=409,
    )


@fastapi_app.exception_handler(SQLAlchemyError)
async def handle_database_error(request: Request, error: SQLAlchemyError) -> JSONResponse:
    logger.exception(
        "Database operation failed for %s %s (request_id=%s)",
        request.method,
        request.url.path,
        getattr(request.state, "request_id", "unknown"),
    )
    is_userpage = request.url.path.startswith("/api/v1/userpage")
    return JSONResponse(
        {
            "success": False,
            "requestId": getattr(request.state, "request_id", None),
            "error": {
                "code": "database_error",
                "message": (
                    "Something went wrong while processing your request. Please try again."
                    if is_userpage
                    else "The request could not be completed. Please try again."
                ),
            },
        },
        status_code=500,
    )


@fastapi_app.exception_handler(Exception)
async def handle_unexpected_error(request: Request, error: Exception) -> JSONResponse:
    logger.exception(
        "Unhandled request failure for %s %s (request_id=%s)",
        request.method,
        request.url.path,
        getattr(request.state, "request_id", "unknown"),
    )
    is_userpage = request.url.path.startswith("/api/v1/userpage")
    return JSONResponse(
        {
            "success": False,
            "requestId": getattr(request.state, "request_id", None),
            "error": {
                "code": "internal_error",
                "message": "Something went wrong while processing your request. Please try again.",
            },
        },
        status_code=500,
    )


fastapi_app.include_router(v1_router, prefix="/api/v1")
fastapi_app.include_router(converter_router)
fastapi_app.include_router(diagnostics_router, prefix="/api/v1")


@fastapi_app.get("/health/live", include_in_schema=False)
async def live_health():
    return {"status": "ok"}


@fastapi_app.get("/api/health")
async def api_health():
    return {
        "status": "ok",
        "application": fastapi_app.title,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "api": "available",
    }


@fastapi_app.get("/test", response_class=HTMLResponse, include_in_schema=False)
async def diagnostics_dashboard():
    if settings.app_env.lower() == "production" and not settings.diagnostics_token:
        return JSONResponse(
            {
                "success": False,
                "error": {"code": "not_found", "message": "Not found."},
            },
            status_code=404,
        )
    backend_url = json.dumps(settings.backend_public_url).replace("<", "\\u003c")
    page = DIAGNOSTICS_DASHBOARD.replace(
        "const backendBase='';", f"const backendBase={backend_url};"
    )
    response = HTMLResponse(page)
    response.headers["Cache-Control"] = "no-store"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; "
        "connect-src 'self' https: http:; frame-ancestors 'none'; object-src 'none'; base-uri 'self'"
    )
    return response


@fastapi_app.get("/api/health/ready")
async def api_ready_health():
    database_ready = False
    try:
        engine = get_engine()
        if engine is not None:
            async with asyncio.timeout(settings.diagnostics_timeout_seconds):
                async with engine.connect() as connection:
                    await connection.execute(text("SELECT 1"))
            database_ready = True
    except Exception:
        logger.warning("Readiness database check failed.")

    try:
        async with asyncio.timeout(settings.diagnostics_timeout_seconds):
            redis_ready = await login_rate_limiter.health_check()
    except Exception:
        logger.warning("Readiness Redis check failed.")
        redis_ready = False
    if settings.is_upstash_redis_configured and redis_ready is None:
        redis_ready = False
    ready = database_ready and redis_ready is not False
    return JSONResponse(
        {
            "status": "ready" if ready else "not_ready",
            "database": (
                "ok"
                if database_ready
                else "unavailable"
                if settings.database_url
                else "not_configured"
            ),
            "redis": "ok" if redis_ready else ("unavailable" if redis_ready is False else "not_configured"),
        },
        status_code=200 if ready else 503,
    )


@fastapi_app.get("/health/ready", include_in_schema=False)
async def ready_health():
    return await api_ready_health()


app = CORSMiddleware(
    app=fastapi_app,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=[
        "Content-Type",
        "Authorization",
        "Idempotency-Key",
        "X-Requested-With",
        "X-CSRF-Token",
        "X-Request-ID",
        "X-PNS-Diagnostics-Token",
        "X-PNS-Diagnostic-Probe",
    ],
)
