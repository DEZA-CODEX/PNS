from __future__ import annotations

import ipaddress
import os
import re
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from pydantic import AliasChoices, Field, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        env_ignore_empty=True,
        extra="ignore",
        populate_by_name=True,
    )

    app_env: str = "development"
    frontend_url: str = ""
    backend_public_url: str = Field(default="", validation_alias="BACKEND_PUBLIC_URL")
    diagnostics_token: str | None = Field(
        default=None, min_length=32, validation_alias="PNS_DIAGNOSTICS_TOKEN"
    )
    diagnostics_timeout_seconds: float = Field(
        default=3.0, validation_alias="PNS_DIAGNOSTICS_TIMEOUT_SECONDS", gt=0, le=5
    )
    database_url: str | None = Field(
        default=None,
        validation_alias=AliasChoices("DATABASE_URL", "SUPABASE_DB_URL"),
    )
    supabase_url: str | None = Field(default=None, validation_alias="SUPABASE_URL")
    supabase_secret_key: str | None = Field(
        default=None,
        validation_alias=AliasChoices("SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY"),
    )
    supabase_storage_bucket: str | None = Field(
        default=None, validation_alias="SUPABASE_STORAGE_BUCKET"
    )
    supabase_storage_public: bool = Field(
        default=False, validation_alias="SUPABASE_STORAGE_PUBLIC"
    )
    database_pool_size: int = Field(
        default=5,
        validation_alias="PNS_DATABASE_POOL_SIZE",
        gt=0,
        le=20,
    )
    database_max_overflow: int = Field(
        default=5,
        validation_alias="PNS_DATABASE_MAX_OVERFLOW",
        ge=0,
        le=20,
    )
    database_pool_recycle_seconds: int = Field(
        default=300,
        validation_alias="PNS_DATABASE_POOL_RECYCLE_SECONDS",
        gt=0,
        le=3600,
    )
    database_pool_timeout_seconds: float = Field(
        default=5.0,
        validation_alias="PNS_DATABASE_POOL_TIMEOUT_SECONDS",
        gt=0,
        le=30,
    )
    redis_url: str | None = Field(
        default=None,
        validation_alias=AliasChoices("CELERY_BROKER_URL", "REDIS_URL", "REDIS_KV_URL"),
    )
    upstash_redis_rest_url: str | None = Field(
        default=None,
        validation_alias=AliasChoices(
            "UPSTASH_REDIS_REST_URL",
            "REDIS_KV_REST_API_URL",
            "KV_REST_API_URL",
        ),
    )
    upstash_redis_rest_token: str | None = Field(
        default=None,
        validation_alias=AliasChoices(
            "UPSTASH_REDIS_REST_TOKEN",
            "REDIS_KV_REST_API_TOKEN",
            "KV_REST_API_TOKEN",
        ),
    )
    redis_key_prefix: str = Field(default="pns:backend:", validation_alias="REDIS_KEY_PREFIX")
    hotel_room_hold_minutes: int = Field(
        default=1440, validation_alias="HOTEL_ROOM_HOLD_MINUTES", ge=5, le=10080
    )
    redis_default_ttl: int = Field(default=60, validation_alias="REDIS_DEFAULT_TTL", gt=0)
    redis_enabled: bool = Field(default=True, validation_alias="REDIS_ENABLED")
    redis_timeout_seconds: float = Field(
        default=5.0, validation_alias="PNS_REDIS_TIMEOUT_SECONDS", gt=0, le=10
    )
    image_cache_ttl_seconds: int = Field(
        default=300, validation_alias="PNS_IMAGE_CACHE_TTL_SECONDS", gt=0, le=3000
    )
    trusted_proxy_hops: int = Field(
        default=0, validation_alias="PNS_TRUSTED_PROXY_HOPS", ge=0, le=10
    )
    hotel_timezone: str = Field(
        default="Asia/Kolkata", validation_alias="PNS_HOTEL_TIMEZONE"
    )
    smtp_host: str | None = Field(default=None, validation_alias="PNS_SMTP_HOST")
    smtp_port: int = Field(default=587, validation_alias="PNS_SMTP_PORT", ge=1, le=65535)
    smtp_username: str | None = Field(default=None, validation_alias="PNS_SMTP_USERNAME")
    smtp_password: str | None = Field(default=None, validation_alias="PNS_SMTP_PASSWORD")
    smtp_from_email: str | None = Field(default=None, validation_alias="PNS_SMTP_FROM_EMAIL")
    smtp_from_name: str = Field(
        default="Hotel PNS Nakshatra", validation_alias="PNS_SMTP_FROM_NAME"
    )
    smtp_use_ssl: bool = Field(default=False, validation_alias="PNS_SMTP_USE_SSL")
    smtp_starttls: bool = Field(default=True, validation_alias="PNS_SMTP_STARTTLS")
    smtp_timeout_seconds: float = Field(
        default=10.0, validation_alias="PNS_SMTP_TIMEOUT_SECONDS", gt=0, le=30
    )
    reservation_email: str = Field(
        default="fo@hotelpnsnakshatra.com", validation_alias="PNS_RESERVATION_EMAIL"
    )
    hotel_contact_phone: str = Field(
        default="+91 75984 98603", validation_alias="PNS_HOTEL_CONTACT_PHONE"
    )
    privacy_policy_version: str = Field(
        default="1.0", validation_alias="PNS_PRIVACY_POLICY_VERSION", min_length=1, max_length=30
    )
    celery_task_time_limit_seconds: int = Field(
        default=900, validation_alias="PNS_CELERY_TASK_TIME_LIMIT_SECONDS", gt=0
    )
    celery_worker_concurrency: int = Field(
        default=1, validation_alias="PNS_CELERY_WORKER_CONCURRENCY", ge=1, le=16
    )
    celery_job_dispatch_interval_seconds: int = Field(
        default=30, validation_alias="PNS_CELERY_JOB_DISPATCH_INTERVAL_SECONDS", ge=10
    )
    celery_job_cleanup_hour: int = Field(
        default=3, validation_alias="PNS_CELERY_JOB_CLEANUP_HOUR", ge=0, le=23
    )
    celery_job_cleanup_minute: int = Field(
        default=15, validation_alias="PNS_CELERY_JOB_CLEANUP_MINUTE", ge=0, le=59
    )
    background_job_retention_days: int = Field(
        default=30, validation_alias="PNS_BACKGROUND_JOB_RETENTION_DAYS", gt=0
    )
    image_storage_dir: str = Field(
        default_factory=lambda: str(Path(__file__).resolve().parents[3] / "image imagement"),
        validation_alias="PNS_IMAGE_STORAGE_DIR",
    )
    session_cookie_name: str = "pns_admin_session"
    session_duration_minutes: int = Field(
        default=8 * 60,
        validation_alias="PNS_SESSION_DURATION_MINUTES",
        gt=0,
    )
    remembered_session_duration_minutes: int = Field(
        default=30 * 24 * 60,
        validation_alias="PNS_REMEMBERED_SESSION_DURATION_MINUTES",
        gt=0,
    )
    secure_cookies: bool | None = Field(
        default=None, validation_alias="PNS_SECURE_COOKIES"
    )
    cookie_samesite: str = Field(default="lax", validation_alias="PNS_COOKIE_SAMESITE")
    cookie_domain: str | None = Field(default=None, validation_alias="PNS_COOKIE_DOMAIN")
    api_docs_enabled: bool = Field(default=False, validation_alias="PNS_API_DOCS_ENABLED")
    cors_origins: Annotated[list[str], NoDecode] = Field(
        default_factory=list,
        validation_alias=AliasChoices("CORS_ORIGINS", "PNS_CORS_ORIGINS"),
    )
    allowed_hosts: Annotated[list[str], NoDecode] = Field(
        default_factory=list,
        validation_alias="PNS_ALLOWED_HOSTS",
    )
    max_upload_bytes: int = 8 * 1024 * 1024
    max_image_pixels: int = 64_000_000
    converter_max_request_bytes: int = Field(
        default=64 * 1024 * 1024,
        validation_alias="PNS_CONVERTER_MAX_REQUEST_BYTES",
        gt=0,
    )
    converter_max_file_bytes: int = Field(
        default=48 * 1024 * 1024,
        validation_alias="PNS_CONVERTER_MAX_FILE_BYTES",
        gt=0,
    )
    converter_max_image_pixels: int = Field(
        default=64_000_000,
        validation_alias="PNS_CONVERTER_MAX_IMAGE_PIXELS",
        gt=0,
    )
    converter_max_files: int = Field(
        default=50,
        validation_alias="PNS_CONVERTER_MAX_FILES",
        gt=0,
    )
    converter_batch_ttl_seconds: int = Field(
        default=7200,
        validation_alias="PNS_CONVERTER_BATCH_TTL_SECONDS",
        gt=0,
    )
    converter_max_active_batches: int = Field(
        default=4,
        validation_alias="PNS_CONVERTER_MAX_ACTIVE_BATCHES",
        gt=0,
    )
    converter_max_batch_memory_bytes: int = Field(
        default=48 * 1024 * 1024,
        validation_alias="PNS_CONVERTER_MAX_BATCH_MEMORY_BYTES",
        gt=0,
    )
    converter_cleanup_interval_seconds: int = Field(
        default=15 * 60,
        validation_alias="PNS_CONVERTER_CLEANUP_INTERVAL_SECONDS",
        ge=60,
    )
    converter_webp_quality: int = Field(
        default=82,
        validation_alias="PNS_CONVERTER_WEBP_QUALITY",
        ge=1,
        le=100,
    )
    converter_webp_method: int = Field(
        default=6,
        validation_alias="PNS_CONVERTER_WEBP_METHOD",
        ge=0,
        le=6,
    )

    @field_validator("cors_origins", "allowed_hosts", mode="before")
    @classmethod
    def parse_csv_list(cls, value: Any) -> Any:
        if isinstance(value, str):
            return [item.strip() for item in value.split(",") if item.strip()]
        return value

    @field_validator("frontend_url")
    @classmethod
    def normalize_frontend_url(cls, value: str) -> str:
        return _normalize_origin(value) if value.strip() else ""

    @field_validator("backend_public_url")
    @classmethod
    def normalize_backend_public_url(cls, value: str) -> str:
        return _normalize_origin(value) if value.strip() else ""

    @field_validator("cors_origins")
    @classmethod
    def normalize_cors_origins(cls, origins: list[str]) -> list[str]:
        if "*" in origins:
            raise ValueError("CORS_ORIGINS cannot include '*' when credentials are enabled.")
        return list(
            dict.fromkeys(
                _normalize_origin(origin, localhost_http=True) for origin in origins
            )
        )

    @field_validator("allowed_hosts")
    @classmethod
    def reject_wildcard_allowed_host(cls, hosts: list[str]) -> list[str]:
        normalized: list[str] = []
        for host in hosts:
            candidate = host.strip().rstrip(".").lower()
            if not candidate or "*" in candidate:
                raise ValueError(
                    "PNS_ALLOWED_HOSTS must contain exact hostnames, not wildcards."
                )
            try:
                address = ipaddress.ip_address(candidate)
            except ValueError as error:
                if len(candidate) > 253 or not all(
                    re.fullmatch(r"[a-z0-9](?:[a-z0-9-]*[a-z0-9])?", label)
                    for label in candidate.split(".")
                ):
                    raise ValueError(
                        "PNS_ALLOWED_HOSTS must contain hostnames only, without schemes, ports, or paths."
                    ) from error
            else:
                if address.is_unspecified:
                    raise ValueError(
                        "PNS_ALLOWED_HOSTS cannot contain unspecified bind addresses such as 0.0.0.0."
                    )
            normalized.append(candidate)
        return list(dict.fromkeys(normalized))

    @field_validator("cookie_samesite")
    @classmethod
    def validate_cookie_samesite(cls, value: str) -> str:
        normalized = value.lower()
        if normalized not in {"lax", "strict", "none"}:
            raise ValueError("PNS_COOKIE_SAMESITE must be 'lax', 'strict', or 'none'.")
        return normalized

    @model_validator(mode="before")
    @classmethod
    def derive_secure_cookie_default(cls, values: Any) -> Any:
        if isinstance(values, dict):
            secure_keys = {"secure_cookies", "PNS_SECURE_COOKIES"}
            if not any(key in values for key in secure_keys):
                app_env = str(
                    values.get("app_env", values.get("APP_ENV", os.getenv("APP_ENV", "")))
                ).strip().lower()
                values["secure_cookies"] = bool(app_env) and app_env not in {
                    "development",
                    "dev",
                    "local",
                    "test",
                }
        return values

    @property
    def is_upstash_redis_configured(self) -> bool:
        return bool(
            self.redis_enabled
            and self.upstash_redis_rest_url
            and self.upstash_redis_rest_token
        )

    @model_validator(mode="after")
    def normalize_settings(self) -> Settings:
        if self.cookie_samesite == "none" and not self.secure_cookies:
            raise ValueError("PNS_COOKIE_SAMESITE=none requires PNS_SECURE_COOKIES=true.")
        return self


def _normalize_origin(value: str, *, localhost_http: bool = False) -> str:
    candidate = value.strip()
    if not candidate or "?" in candidate or "#" in candidate:
        raise ValueError("Origins must not include queries or fragments.")

    has_scheme = "://" in candidate
    if not has_scheme:
        if candidate.startswith("//"):
            raise ValueError("Origins must include a hostname, not a scheme-relative URL.")
        preliminary = urlsplit(f"https://{candidate}")
        local_origin = preliminary.hostname in {"localhost"}
        if preliminary.hostname:
            try:
                local_origin = local_origin or ipaddress.ip_address(
                    preliminary.hostname
                ).is_loopback
            except ValueError:
                pass
        scheme = "http" if localhost_http and local_origin else "https"
        candidate = f"{scheme}://{candidate}"

    candidate = candidate.rstrip("/")
    try:
        parsed = urlsplit(candidate)
        port = parsed.port
    except ValueError as error:
        raise ValueError("Origins must be valid HTTP(S) origins.") from error
    if (
        parsed.scheme.lower() not in {"http", "https"}
        or not parsed.hostname
        or parsed.username
        or parsed.password
        or parsed.path
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError(
            "Origins must be complete HTTP(S) origins without paths, queries, or fragments."
        )

    try:
        hostname = parsed.hostname.encode("idna").decode("ascii").lower()
    except UnicodeError as error:
        raise ValueError("Origins must contain a valid hostname.") from error

    try:
        ipaddress.ip_address(hostname)
    except ValueError:
        if len(hostname) > 253 or not all(
            re.fullmatch(r"[a-z0-9](?:[a-z0-9-]*[a-z0-9])?", label)
            for label in hostname.rstrip(".").split(".")
        ):
            raise ValueError("Origins must contain a valid hostname.")

    if ":" in hostname:
        hostname = f"[{hostname}]"
    if port is not None and not (
        (parsed.scheme.lower() == "http" and port == 80)
        or (parsed.scheme.lower() == "https" and port == 443)
    ):
        hostname = f"{hostname}:{port}"
    return f"{parsed.scheme.lower()}://{hostname}"


@lru_cache
def get_settings() -> Settings:
    return Settings()


def database_url_for_asyncpg(url: str) -> str:
    parts = urlsplit(url)
    if parts.scheme not in {"postgres", "postgresql", "postgresql+asyncpg"}:
        raise ValueError("DATABASE_URL must be a PostgreSQL connection URL.")
    query = parse_qsl(parts.query, keep_blank_values=True)
    asyncpg_query: list[tuple[str, str]] = []
    seen_ssl = False
    for key, value in query:
        normalized_key = key.lower()
        if normalized_key in {"sslmode", "ssl"}:
            if not seen_ssl and value:
                asyncpg_query.append(("ssl", value))
                seen_ssl = True
        elif normalized_key in {
            "prepared_statement_cache_size",
            "statement_cache_size",
            "command_timeout",
            "timeout",
            "direct_tls",
        }:
            asyncpg_query.append((normalized_key, value))
    return urlunsplit(
        parts._replace(
            scheme="postgresql+asyncpg",
            query=urlencode(asyncpg_query),
        )
    )


def asyncpg_connect_args(url: str) -> dict[str, Any]:
    parts = urlsplit(url)
    args: dict[str, Any] = {}
    server_settings: dict[str, str] = {}
    for key, value in parse_qsl(parts.query, keep_blank_values=False):
        normalized_key = key.lower()
        if normalized_key == "application_name":
            server_settings["application_name"] = value
        elif normalized_key == "connect_timeout":
            try:
                parsed_timeout = float(value)
            except ValueError:
                continue
            if parsed_timeout > 0:
                args["timeout"] = parsed_timeout
    if server_settings:
        args["server_settings"] = server_settings
    return args
