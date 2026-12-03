from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db_session
from app.core.responses import JSONResponse

router = APIRouter()
Database = Annotated[AsyncSession, Depends(get_db_session)]


@router.get("/rooms")
@router.get("/images/rooms")
async def rooms(request: Request, db: Database) -> JSONResponse:
    try:
        result = await db.execute(text("""
            SELECT rt.id, rt.name, rt.slug, rt.description, rt.max_adults, rt.max_children,
                   rt.max_occupancy, rt.bed_configuration, rt.room_size_sqm, rt.display_order,
                   COALESCE(
                     jsonb_agg(DISTINCT jsonb_build_object(
                       'id', i.id, 'url', COALESCE(i.external_url, i.bundled_url,
                         CASE WHEN i.storage_path IS NOT NULL THEN i.storage_path END),
                       'altText', i.alt_text, 'isPrimary', i.is_primary
                     )) FILTER (WHERE i.id IS NOT NULL),
                     '[]'::jsonb
                   ) AS images
            FROM public.pns_room_types rt
            LEFT JOIN public.pns_room_images i
              ON i.room_type_id = rt.id AND i.image_category = 'gallery'
            WHERE rt.is_active AND rt.is_public
            GROUP BY rt.id
            ORDER BY rt.display_order, rt.name
        """))
        return JSONResponse({
            "success": True,
            "requestId": getattr(request.state, "request_id", "unknown"),
            "rooms": [dict(row) for row in result.mappings().all()],
        }, headers={"Cache-Control": "no-store"})
    except Exception as error:
        if "undefinedtable" in str(error).lower() or "does not exist" in str(error).lower():
            raise HTTPException(503, "Hotel database migrations are not installed.") from error
        raise
