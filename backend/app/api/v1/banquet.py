from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db_session
from app.core.responses import JSONResponse

router = APIRouter()
Database = Annotated[AsyncSession, Depends(get_db_session)]


@router.get("/banquet")
async def banquet(request: Request, db: Database) -> JSONResponse:
    try:
        result = await db.execute(text("""
            SELECT h.id, h.name, h.slug, h.description, h.seating_capacity, h.min_guests,
                   h.max_guests, h.dimensions, h.floor, h.facilities, h.setup_buffer_minutes,
                   h.cleanup_buffer_minutes, h.display_order,
                   COALESCE(
                     jsonb_agg(DISTINCT jsonb_build_object(
                       'id', i.id, 'url', COALESCE(i.external_url,
                         CASE WHEN i.storage_path IS NOT NULL THEN i.storage_path END),
                       'altText', i.alt_text, 'isPrimary', i.is_primary
                     )) FILTER (WHERE i.id IS NOT NULL),
                     '[]'::jsonb
                   ) AS images
            FROM public.pns_banquet_halls h
            LEFT JOIN public.pns_banquet_images i
              ON i.hall_id = h.id AND i.image_category = 'gallery'
            WHERE h.is_active AND h.is_public
            GROUP BY h.id
            ORDER BY h.display_order, h.name
        """))
        return JSONResponse({
            "success": True,
            "requestId": getattr(request.state, "request_id", "unknown"),
            "halls": [dict(row) for row in result.mappings().all()],
        }, headers={"Cache-Control": "no-store"})
    except Exception as error:
        if "undefinedtable" in str(error).lower() or "does not exist" in str(error).lower():
            raise HTTPException(503, "Hotel database migrations are not installed.") from error
        raise
