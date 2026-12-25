from __future__ import annotations

import re
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import FileResponse, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.cache import get_json, set_json
from app.core.config import get_settings
from app.core.database import get_db_session
from app.core.exceptions import ImageManagementError
from app.core.responses import JSONResponse
from app.services.image_service import (
    image_content,
    list_images,
    validate_collection_category,
)
from app.services.image_storage import local_object_path

router = APIRouter()
Database = Annotated[AsyncSession, Depends(get_db_session)]
_ALLOWED_IMAGE_MEDIA_TYPES = frozenset(
    {"image/webp", "image/jpeg", "image/png", "image/gif", "image/avif"}
)
_LOCATION_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_FILE_MEDIA_TYPES = {
    ".webp": "image/webp",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".gif": "image/gif",
    ".avif": "image/avif",
}


@router.get("/images/file/{image_path:path}", name="local_image_file", include_in_schema=False)
async def local_image_file(image_path: str) -> FileResponse:
    path = local_object_path(image_path)
    media_type = _FILE_MEDIA_TYPES.get(path.suffix.lower(), "application/octet-stream")
    return FileResponse(
        path,
        media_type=media_type,
        headers={
            "Cache-Control": "public, max-age=3600",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get(
    "/images/content/{image_id}",
    name="managed_image_content",
    include_in_schema=False,
)
async def managed_image_content(image_id: str, db: Database) -> Response:
    image = await image_content(db, image_id)
    if image is None:
        raise ImageManagementError("not_found", "The image was not found.", 404)
    raw_type = str(image.get("content_type") or "").split(";", 1)[0].strip().lower()
    media_type = raw_type if raw_type in _ALLOWED_IMAGE_MEDIA_TYPES else "application/octet-stream"
    return Response(
        content=image["image_data"],
        media_type=media_type,
        headers={
            "Cache-Control": "public, max-age=3600",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/images/{collection}")
async def public_images(
    request: Request,
    collection: str,
    db: Database,
    category: str | None = Query(default=None, alias="type"),
    location: str | None = Query(default=None, max_length=64),
) -> JSONResponse:
    if collection not in {"room", "dining"}:
        raise ImageManagementError("invalid_collection", "The image collection is invalid.", 400)
    if not category:
        raise ImageManagementError("invalid_category", "The image category is invalid.", 400)
    validate_collection_category(collection, category)
    normalized_location: str | None = None
    if location is not None:
        cleaned = location.strip()
        if cleaned:
            if not _LOCATION_RE.fullmatch(cleaned):
                raise ImageManagementError(
                    "invalid_location", "The image display location is invalid.", 400
                )
            normalized_location = cleaned
    cache_key = f"images:{collection}:{category}:{normalized_location or 'all'}"
    payload = await get_json(cache_key)
    if payload is None:
        images, hidden_ids = await list_images(db, collection, category, normalized_location)
        payload = {"images": images, "disabledBundledIds": hidden_ids}
        await set_json(cache_key, payload, get_settings().image_cache_ttl_seconds)
    return JSONResponse(
        {
            "success": True,
            "requestId": getattr(request.state, "request_id", "unknown"),
            "category": category,
            **payload,
        },
        headers={"Cache-Control": "no-store"},
    )
