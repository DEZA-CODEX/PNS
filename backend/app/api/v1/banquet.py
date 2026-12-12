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
from app.services.image_storage import resolve_object_url

logger = logging.getLogger("pns.api.banquet")
router = APIRouter()
Database = Annotated[AsyncSession, Depends(get_db_session)]


def _is_undefined_table(error: SQLAlchemyError) -> bool:
    orig = getattr(error, "orig", None)
    code = getattr(orig, "sqlstate", None) or getattr(orig, "pgcode", None)
    return code == "42P01"


@router.get("/banquet")
async def banquet(request: Request, db: Database) -> JSONResponse:
    cache_key = "catalog:public:banquets:v1"
    cached = await get_json(cache_key)
    if isinstance(cached, dict) and isinstance(cached.get("halls"), list):
        return JSONResponse(
            {
                "success": True,
                "requestId": getattr(request.state, "request_id", "unknown"),
                "halls": cached["halls"],
            },
            headers={"Cache-Control": "no-store"},
        )
    try:
        result = await db.execute(
            text(
                """
                SELECT h.id, h.name, h.slug, h.description, h.seating_capacity, h.min_guests,
                       h.max_guests, h.dimensions, h.floor, h.facilities, h.setup_buffer_minutes,
                       h.cleanup_buffer_minutes, h.display_order,
                       COALESCE(
                         (
                           SELECT jsonb_agg(
                             jsonb_build_object(
                               'id', i.id,
                               'url', i.external_url,
                               'storagePath', i.storage_path,
                               'altText', i.alt_text,
                               'isPrimary', i.is_primary,
                               'displayOrder', i.display_order
                             )
                             ORDER BY i.is_primary DESC, i.display_order ASC, i.created_at ASC
                           )
                           FROM public.pns_banquet_images i
                           WHERE i.hall_id = h.id AND i.image_category = 'gallery'
                         ),
                         '[]'::jsonb
                       ) AS images
                  FROM public.pns_banquet_halls h
                 WHERE h.is_active AND h.is_public
                 ORDER BY h.display_order, h.name
                """
            )
        )
        rows = [dict(row) for row in result.mappings().all()]
        semaphore = asyncio.Semaphore(8)

        async def resolve_item(img: dict) -> None:
            storage_path = img.pop("storagePath", None)
            if not img.get("url") and storage_path:
                try:
                    async with semaphore:
                        img["url"] = await resolve_object_url(str(storage_path))
                except ImageManagementError:
                    logger.warning("Failed to resolve banquet gallery URL for image %s.", img.get("id"))
                    img["url"] = None

        tasks = [
            resolve_item(img)
            for row in rows
            for img in (row.get("images") or [])
            if isinstance(img, dict)
        ]
        if tasks:
            await asyncio.gather(*tasks)
        await set_json(cache_key, {"halls": rows}, get_settings().redis_default_ttl)
        return JSONResponse(
            {
                "success": True,
                "requestId": getattr(request.state, "request_id", "unknown"),
                "halls": rows,
            },
            headers={"Cache-Control": "no-store"},
        )
    except SQLAlchemyError as error:
        if _is_undefined_table(error):
            raise ServiceUnavailableError("Banquet catalog is temporarily unavailable.") from error
        raise
