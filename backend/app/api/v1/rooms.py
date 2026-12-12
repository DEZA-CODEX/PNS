from __future__ import annotations

import asyncio
import logging
from typing import Annotated

from fastapi import APIRouter, Depends, Request
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.cache import get_json, set_json
from app.core.config import get_settings
from app.core.database import get_db_session
from app.core.exceptions import ImageManagementError, ServiceUnavailableError
from app.core.responses import JSONResponse
from app.services.image_service import list_section_images
from app.services.image_storage import resolve_object_url

logger = logging.getLogger("pns.api.rooms")
router = APIRouter()
Database = Annotated[AsyncSession, Depends(get_db_session)]
ROOM_CATEGORIES = ("vajra", "garuda", "arohana", "madhurya", "maayukha")


def _is_undefined_table(error: SQLAlchemyError) -> bool:
    orig = getattr(error, "orig", None)
    code = getattr(orig, "sqlstate", None) or getattr(orig, "pgcode", None)
    return code == "42P01"


async def _resolve_gallery_urls(rows: list[dict]) -> list[dict]:
    semaphore = asyncio.Semaphore(8)

    async def resolve_item(img: dict) -> None:
        storage_path = img.pop("storagePath", None)
        if not img.get("url") and storage_path:
            try:
                async with semaphore:
                    img["url"] = await resolve_object_url(str(storage_path))
            except ImageManagementError:
                logger.warning("Failed to resolve room gallery URL for image %s.", img.get("id"))
                img["url"] = None

    tasks = [
        resolve_item(img)
        for row in rows
        for img in (row.get("images") or [])
        if isinstance(img, dict)
    ]
    if tasks:
        await asyncio.gather(*tasks)
    return rows


@router.get("/rooms")
async def rooms(request: Request, db: Database) -> JSONResponse:
    cache_key = "catalog:public:rooms:v1"
    cached = await get_json(cache_key)
    if isinstance(cached, dict) and isinstance(cached.get("rooms"), list):
        return JSONResponse(
            {
                "success": True,
                "requestId": getattr(request.state, "request_id", "unknown"),
                "rooms": cached["rooms"],
            },
            headers={"Cache-Control": "no-store"},
        )
    try:
        result = await db.execute(
            text(
                """
                SELECT rt.id, rt.name, rt.slug, rt.description, rt.max_adults, rt.max_children,
                       rt.max_occupancy, rt.bed_configuration, rt.room_size_sqm, rt.display_order,
                       COALESCE(
                         (
                           SELECT jsonb_agg(
                             jsonb_build_object(
                               'id', i.id,
                               'url', COALESCE(i.external_url, i.bundled_url),
                               'storagePath', i.storage_path,
                               'altText', i.alt_text,
                               'isPrimary', i.is_primary,
                               'displayOrder', i.display_order
                             )
                             ORDER BY i.is_primary DESC, i.display_order ASC, i.created_at ASC
                           )
                           FROM public.pns_room_images i
                           WHERE i.room_type_id = rt.id AND i.image_category = 'gallery'
                         ),
                         '[]'::jsonb
                       ) AS images
                  FROM public.pns_room_types rt
                 WHERE rt.is_active AND rt.is_public
                 ORDER BY rt.display_order, rt.name
                """
            )
        )
        items = await _resolve_gallery_urls([dict(row) for row in result.mappings().all()])
        await set_json(cache_key, {"rooms": items}, get_settings().redis_default_ttl)
        return JSONResponse(
            {
                "success": True,
                "requestId": getattr(request.state, "request_id", "unknown"),
                "rooms": items,
            },
            headers={"Cache-Control": "no-store"},
        )
    except SQLAlchemyError as error:
        if _is_undefined_table(error):
            raise ServiceUnavailableError("Room catalog is temporarily unavailable.") from error
        raise


@router.get("/images/rooms")
async def room_images(request: Request, db: Database) -> JSONResponse:
    cache_key = "images:rooms"
    payload = await get_json(cache_key)
    if payload is None:
        section = await list_section_images(db, "room", ROOM_CATEGORIES)
        payload = {
            "categories": list(ROOM_CATEGORIES),
            "images": section.get("images", {}),
            "disabledBundledIds": section.get("disabledBundledIds", {}),
        }
        await set_json(cache_key, payload, get_settings().image_cache_ttl_seconds)
    return JSONResponse(
        {
            "success": True,
            "requestId": getattr(request.state, "request_id", "unknown"),
            **payload,
        },
        headers={"Cache-Control": "no-store"},
    )
