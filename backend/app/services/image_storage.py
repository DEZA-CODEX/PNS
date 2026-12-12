from __future__ import annotations

import logging
from dataclasses import dataclass
from urllib.parse import quote, urlsplit

import httpx

from app.core.config import get_settings
from app.core.exceptions import ImageManagementError

logger = logging.getLogger("pns.image_storage")
_TIMEOUT = httpx.Timeout(connect=15.0, read=120.0, write=120.0, pool=15.0)


@dataclass(frozen=True)
class StorageSettings:
    base_url: str
    secret_key: str
    bucket: str
    is_public: bool


def _storage_settings() -> StorageSettings:
    settings = get_settings()
    base_url = (settings.supabase_url or "").strip().rstrip("/")
    secret_key = (settings.supabase_secret_key or "").strip()
    bucket = (settings.supabase_storage_bucket or "").strip()
    if not base_url or not secret_key or not bucket:
        logger.warning(
            "Image storage missing configuration (SUPABASE_URL, SUPABASE_SECRET_KEY, or SUPABASE_STORAGE_BUCKET)."
        )
        raise ImageManagementError(
            "storage_not_configured",
            "Image storage is not configured on this server.",
            503,
        )
    try:
        parsed = urlsplit(base_url)
        _ = parsed.port
    except ValueError as error:
        raise ImageManagementError(
            "storage_not_configured", "SUPABASE_URL is invalid.", 503
        ) from error
    if (
        parsed.scheme not in {"http", "https"}
        or not parsed.netloc
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
        or parsed.path not in {"", "/"}
    ):
        raise ImageManagementError(
            "storage_not_configured", "SUPABASE_URL must be an HTTP(S) origin.", 503
        )
    if (
        not bucket
        or "/" in bucket
        or "\\" in bucket
        or any(character.isspace() or character in "?#" for character in bucket)
        or bucket in {".", ".."}
    ):
        raise ImageManagementError(
            "storage_not_configured", "SUPABASE_STORAGE_BUCKET is invalid.", 503
        )
    return StorageSettings(
        base_url=base_url,
        secret_key=secret_key,
        bucket=bucket,
        is_public=settings.supabase_storage_public,
    )


def managed_object_path(collection: str, category: str, path: str) -> str:
    prefix = f"uploads/{collection}/{category}/"
    if (
        not path.startswith(prefix)
        or "\\" in path
        or any(part in {"", ".", ".."} for part in path.split("/"))
        or "/" in path[len(prefix) :]
    ):
        raise ImageManagementError(
            "invalid_storage_path", "The image storage path is invalid.", 400
        )
    return path


def _object_endpoint(config: StorageSettings, path: str) -> str:
    bucket = quote(config.bucket, safe="")
    object_path = quote(path, safe="/")
    return f"{config.base_url}/storage/v1/object/{bucket}/{object_path}"


def public_object_url(path: str) -> str:
    config = _storage_settings()
    return f"{config.base_url}/storage/v1/object/public/{quote(config.bucket, safe='')}/{quote(path, safe='/')}"


def _headers(config: StorageSettings, *, content_type: str | None = None) -> dict[str, str]:
    headers = {
        "Authorization": f"Bearer {config.secret_key}",
        "apikey": config.secret_key,
    }
    if content_type:
        headers["Content-Type"] = content_type
    return headers


def _storage_failure(response: httpx.Response | None, operation: str) -> ImageManagementError:
    if response is not None and response.status_code in {400, 404}:
        message = "The configured Supabase Storage bucket or object is unavailable. Verify that the bucket exists and the path is correct."
    elif response is not None and response.status_code in {401, 403}:
        message = "Supabase Storage rejected the backend credentials or bucket permissions."
    else:
        message = f"Supabase Storage {operation} failed."
    return ImageManagementError("storage_error", message, 502)


def _is_no_such_key(response: httpx.Response) -> bool:
    if response.status_code not in {400, 404}:
        return False
    try:
        payload = response.json()
    except ValueError:
        return False
    return isinstance(payload, dict) and payload.get("code") == "NoSuchKey"


async def _request(
    method: str,
    url: str,
    *,
    headers: dict[str, str],
    content: bytes | None = None,
    json: dict | None = None,
) -> httpx.Response:
    try:
        async with httpx.AsyncClient(timeout=_TIMEOUT, follow_redirects=False) as client:
            return await client.request(method, url, headers=headers, content=content, json=json)
    except httpx.RequestError as error:
        logger.warning("Supabase Storage request failed (%s).", type(error).__name__)
        raise ImageManagementError(
            "storage_error", "Supabase Storage could not be reached.", 502
        ) from error


async def get_object(path: str) -> bytes | None:
    config = _storage_settings()
    response = await _request(
        "GET", _object_endpoint(config, path), headers=_headers(config)
    )
    if response.status_code == 404 or _is_no_such_key(response):
        return None
    if response.status_code != 200:
        raise _storage_failure(response, "object retrieval")
    if not response.content:
        raise ImageManagementError(
            "storage_error", "The Supabase Storage object is empty.", 502
        )
    return response.content


async def signed_object_url(path: str, expires_in: int = 3600) -> str:
    config = _storage_settings()
    response = await _request(
        "POST",
        f"{config.base_url}/storage/v1/object/sign/{quote(config.bucket, safe='')}/{quote(path, safe='/')}",
        headers=_headers(config, content_type="application/json"),
        json={"expiresIn": expires_in},
    )
    if response.status_code not in {200, 201}:
        raise _storage_failure(response, "signed URL generation")
    try:
        payload = response.json()
    except ValueError as error:
        raise ImageManagementError(
            "storage_error", "Supabase Storage returned an invalid signed URL response.", 502
        ) from error
    signed_url = payload.get("signedURL") or payload.get("signedUrl")
    if not isinstance(signed_url, str) or not signed_url:
        raise ImageManagementError(
            "storage_error", "Supabase Storage did not return a signed URL.", 502
        )
    if signed_url.startswith("http://") or signed_url.startswith("https://"):
        parsed = urlsplit(signed_url)
        if parsed.scheme != urlsplit(config.base_url).scheme or parsed.netloc != urlsplit(config.base_url).netloc:
            raise ImageManagementError(
                "storage_error", "Supabase Storage returned a signed URL for an unexpected host.", 502
            )
        return signed_url
    if signed_url.startswith("/storage/v1/"):
        return f"{config.base_url}{signed_url}"
    if signed_url.startswith("/"):
        return f"{config.base_url}/storage/v1{signed_url}"
    raise ImageManagementError(
        "storage_error", "Supabase Storage returned an invalid signed URL.", 502
    )


async def resolve_object_url(path: str) -> str:
    config = _storage_settings()
    return public_object_url(path) if config.is_public else await signed_object_url(path)


async def upload_object(path: str, data: bytes, *, upsert: bool = False) -> str:
    config = _storage_settings()
    endpoint = _object_endpoint(config, path)
    headers = _headers(config, content_type="image/webp")
    headers["x-upsert"] = "true" if upsert else "false"
    logger.info(
        "Uploading image object to Supabase Storage (bucket=%s, path=%s, bytes=%d).",
        config.bucket,
        path,
        len(data),
    )
    upload_timed_out = False
    try:
        response = await _request("POST", endpoint, headers=headers, content=data)
    except ImageManagementError as error:
        # Storage may persist the object and then time out while returning its
        # response. Verify the unique object path before treating that as a failure.
        upload_timed_out = True
        try:
            uploaded_after_timeout = await get_object(path)
        except ImageManagementError:
            raise error
        if uploaded_after_timeout != data:
            raise error
        logger.warning(
            "Supabase Storage upload response timed out, but the object was verified (path=%s).",
            path,
        )
        response = None
    if response is not None and response.status_code not in {200, 201}:
        raise _storage_failure(response, "upload")

    verified = uploaded_after_timeout if upload_timed_out else await get_object(path)
    if verified != data:
        try:
            await delete_object(path)
        except ImageManagementError:
            logger.exception("Could not clean up an unverified Supabase Storage upload.")
        raise ImageManagementError(
            "storage_verification_failed",
            "Supabase Storage did not return the uploaded image bytes as expected.",
            502,
        )

    url = await resolve_object_url(path)
    public_response = await _request("GET", url, headers={})
    if (
        public_response.status_code != 200
        or not public_response.headers.get("content-type", "").lower().startswith("image/")
        or public_response.content != data
    ):
        try:
            await delete_object(path)
        except ImageManagementError:
            logger.exception("Could not clean up an inaccessible Storage upload.")
        raise ImageManagementError(
            "storage_verification_failed",
            "The uploaded image URL did not return the stored image bytes with an image content type.",
            502,
        )
    if config.is_public:
        logger.info(
            "Verified public Supabase Storage image object (bucket=%s, path=%s).",
            config.bucket,
            path,
        )
    else:
        logger.info(
            "Verified signed Supabase Storage image object (bucket=%s, path=%s).",
            config.bucket,
            path,
        )
    return url


async def delete_object(path: str) -> None:
    config = _storage_settings()
    response = await _request(
        "DELETE",
        f"{config.base_url}/storage/v1/object/{quote(config.bucket, safe='')}",
        headers=_headers(config, content_type="application/json"),
        json={"prefixes": [path]},
    )
    if _is_no_such_key(response):
        logger.info(
            "Supabase Storage image object was already absent (bucket=%s, path=%s).",
            config.bucket,
            path,
        )
        return
    if response.status_code not in {200, 204}:
        raise _storage_failure(response, "object deletion")
    logger.info(
        "Deleted Supabase Storage image object (bucket=%s, path=%s).",
        config.bucket,
        path,
    )


async def restore_object(path: str, data: bytes) -> None:
    await upload_object(path, data, upsert=True)
