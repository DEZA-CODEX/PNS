from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Annotated, Any
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db_session
from app.core.dependencies import AdminContext, require_permission

router = APIRouter(prefix="/hotel", tags=["hotel"])
Database = Annotated[AsyncSession, Depends(get_db_session)]


def _request_id(request: Request) -> str:
    return getattr(request.state, "request_id", "unknown")


def _migration_required(error: Exception) -> HTTPException:
    if "undefinedtable" in str(error).lower() or "does not exist" in str(error).lower():
        return HTTPException(
            status_code=503,
            detail="Hotel database migrations are not installed. No mock data is available.",
        )
    return HTTPException(status_code=500, detail="Hotel database operation failed.")


@router.get("/public/rooms")
async def public_rooms(db: Database, request: Request) -> dict[str, Any]:
    try:
        rows = await (await db.execute(text("""
            SELECT rt.id, rt.name, rt.slug, rt.description, rt.max_adults, rt.max_children,
                   rt.max_occupancy, rt.bed_configuration, rt.room_size_sqm, rt.display_order,
                   COALESCE(
                     jsonb_agg(DISTINCT jsonb_build_object(
                       'id', i.id, 'url', COALESCE(i.external_url,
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
        """))).mappings().all()
        return {"success": True, "requestId": _request_id(request), "rooms": [dict(row) for row in rows]}
    except Exception as error:
        raise _migration_required(error) from error


@router.get("/public/banquets")
async def public_banquets(db: Database, request: Request) -> dict[str, Any]:
    try:
        rows = await (await db.execute(text("""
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
        """))).mappings().all()
        return {"success": True, "requestId": _request_id(request), "halls": [dict(row) for row in rows]}
    except Exception as error:
        raise _migration_required(error) from error


@router.get("/admin/overview")
async def room_overview(
    db: Database,
    request: Request,
    _: Annotated[AdminContext, Depends(require_permission("rooms.read"))],
) -> dict[str, Any]:
    try:
        result = await db.execute(text("""
            SELECT
              (SELECT count(*) FROM public.pns_room_types) AS room_types,
              (SELECT count(*) FROM public.pns_rooms) AS physical_rooms,
              (SELECT count(*) FROM public.pns_rooms
               WHERE is_active AND operational_status='active'
                 AND housekeeping_status='clean') AS available_rooms,
              (SELECT count(*) FROM public.pns_rooms
               WHERE operational_status='active') AS occupied_rooms,
              (SELECT count(*) FROM public.pns_rooms
               WHERE operational_status='out_of_service') AS maintenance_rooms,
              (SELECT count(*) FROM public.pns_rooms
               WHERE is_active=false OR operational_status='retired') AS blocked_rooms,
              (SELECT count(*) FROM public.pns_bookings
               WHERE booking_type='room' AND status IN ('held','confirmed','checked_in')) AS active_reservations,
              (SELECT count(*) FROM public.pns_banquet_halls) AS halls,
              (SELECT count(*) FROM public.pns_banquet_halls
               WHERE is_active) AS active_halls,
              (SELECT count(*) FROM public.pns_banquet_reservations
               WHERE status='confirmed' AND event_start_at >= now()) AS upcoming_events
        """))
        row = result.mappings().one()
        return {"success": True, "requestId": _request_id(request), "overview": dict(row)}
    except Exception as error:
        raise _migration_required(error) from error


@router.get("/admin/room-types")
async def list_room_types(
    db: Database,
    request: Request,
    _: Annotated[AdminContext, Depends(require_permission("rooms.read"))],
    search: str | None = Query(default=None),
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=200),
) -> dict[str, Any]:
    try:
        query = """
            SELECT * FROM public.pns_room_types
            WHERE (:search = '' OR name ILIKE '%' || :search || '%' OR description ILIKE '%' || :search || '%')
            ORDER BY display_order, name
            OFFSET :offset LIMIT :limit
        """
        rows = await (await db.execute(text(query), {"search": search or "", "offset": offset, "limit": limit})).mappings().all()
        count = await db.execute(text("""
            SELECT count(*) AS total FROM public.pns_room_types
            WHERE (:search = '' OR name ILIKE '%' || :search || '%' OR description ILIKE '%' || :search || '%')
        """), {"search": search or ""})
        return {
            "success": True,
            "requestId": _request_id(request),
            "items": [dict(row) for row in rows],
            "total": count.scalar_one(),
        }
    except Exception as error:
        raise _migration_required(error) from error


@router.post("/admin/room-types", status_code=201)
async def create_room_type(
    payload: dict[str, Any],
    db: Database,
    request: Request,
    _: Annotated[AdminContext, Depends(require_permission("rooms.create"))],
) -> dict[str, Any]:
    required = ("name", "slug", "max_adults", "max_children", "max_occupancy")
    missing = [key for key in required if payload.get(key) in (None, "")]
    if missing:
        raise HTTPException(status_code=400, detail=f"Missing required fields: {', '.join(missing)}")
    try:
        result = await db.execute(text("""
            INSERT INTO public.pns_room_types
              (name, slug, description, max_adults, max_children, max_occupancy,
               bed_configuration, room_size_sqm, display_order, is_active, is_public)
            VALUES
              (:name, :slug, :description, :max_adults, :max_children, :max_occupancy,
               :bed_configuration, :room_size_sqm, :display_order, :is_active, :is_public)
            RETURNING *
        """), {
            "name": payload["name"].strip(),
            "slug": payload["slug"].strip().lower(),
            "description": payload.get("description", ""),
            "max_adults": payload["max_adults"],
            "max_children": payload.get("max_children", 0),
            "max_occupancy": payload["max_occupancy"],
            "bed_configuration": payload.get("bed_configuration", ""),
            "room_size_sqm": payload.get("room_size_sqm"),
            "display_order": payload.get("display_order", 0),
            "is_active": payload.get("is_active", True),
            "is_public": payload.get("is_public", False),
        })
        row = result.mappings().one()
        await db.commit()
        return {"success": True, "requestId": _request_id(request), "item": dict(row)}
    except IntegrityError as error:
        await db.rollback()
        raise HTTPException(status_code=409, detail="A room type with that slug already exists.") from error
    except Exception as error:
        await db.rollback()
        raise _migration_required(error) from error


@router.patch("/admin/room-types/{room_type_id}")
async def patch_room_type(
    room_type_id: UUID,
    payload: dict[str, Any],
    db: Database,
    request: Request,
    _: Annotated[AdminContext, Depends(require_permission("rooms.update"))],
) -> dict[str, Any]:
    allowed = {
        "name", "slug", "description", "max_adults", "max_children", "max_occupancy",
        "bed_configuration", "room_size_sqm", "display_order", "is_active", "is_public",
    }
    updates = {key: value for key, value in payload.items() if key in allowed}
    if not updates:
        raise HTTPException(status_code=400, detail="No supported fields were provided.")
    assignments = ", ".join(f"{key} = :{key}" for key in updates)
    updates["id"] = room_type_id
    updates["updated_at"] = datetime.now(timezone.utc)
    try:
        result = await db.execute(text(
            f"UPDATE public.pns_room_types SET {assignments}, updated_at = :updated_at "
            "WHERE id = :id RETURNING *"
        ), updates)
        row = result.mappings().first()
        if row is None:
            await db.rollback()
            raise HTTPException(status_code=404, detail="Room type not found.")
        await db.commit()
        return {"success": True, "requestId": _request_id(request), "item": dict(row)}
    except HTTPException:
        raise
    except Exception as error:
        await db.rollback()
        raise _migration_required(error) from error


@router.get("/admin/banquet-halls")
async def list_banquet_halls(
    db: Database,
    request: Request,
    _: Annotated[AdminContext, Depends(require_permission("banquet.read"))],
    search: str | None = Query(default=None),
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=200),
) -> dict[str, Any]:
    try:
        rows = await (await db.execute(text("""
            SELECT * FROM public.pns_banquet_halls
            WHERE (:search = '' OR name ILIKE '%' || :search || '%' OR description ILIKE '%' || :search || '%')
            ORDER BY display_order, name
            OFFSET :offset LIMIT :limit
        """), {"search": search or "", "offset": offset, "limit": limit})).mappings().all()
        count = await db.execute(text("""
            SELECT count(*) AS total FROM public.pns_banquet_halls
            WHERE (:search = '' OR name ILIKE '%' || :search || '%' OR description ILIKE '%' || :search || '%')
        """), {"search": search or ""})
        return {
            "success": True,
            "requestId": _request_id(request),
            "items": [dict(row) for row in rows],
            "total": count.scalar_one(),
        }
    except Exception as error:
        raise _migration_required(error) from error


@router.post("/admin/banquet-halls", status_code=201)
async def create_banquet_hall(
    payload: dict[str, Any],
    db: Database,
    request: Request,
    _: Annotated[AdminContext, Depends(require_permission("banquet.create"))],
) -> dict[str, Any]:
    required = ("name", "slug", "seating_capacity", "max_guests")
    missing = [key for key in required if payload.get(key) in (None, "")]
    if missing:
        raise HTTPException(status_code=400, detail=f"Missing required fields: {', '.join(missing)}")
    try:
        result = await db.execute(text("""
            INSERT INTO public.pns_banquet_halls
              (name, slug, description, seating_capacity, min_guests, max_guests, dimensions,
               floor, facilities, setup_buffer_minutes, cleanup_buffer_minutes,
               is_active, is_public, display_order)
            VALUES
              (:name, :slug, :description, :seating_capacity, :min_guests, :max_guests, :dimensions,
               :floor, :facilities, :setup_buffer_minutes, :cleanup_buffer_minutes,
               :is_active, :is_public, :display_order)
            RETURNING *
        """), {
            "name": payload["name"].strip(),
            "slug": payload["slug"].strip().lower(),
            "description": payload.get("description", ""),
            "seating_capacity": payload["seating_capacity"],
            "min_guests": payload.get("min_guests", 1),
            "max_guests": payload["max_guests"],
            "dimensions": payload.get("dimensions", ""),
            "floor": payload.get("floor", ""),
            "facilities": payload.get("facilities", []),
            "setup_buffer_minutes": payload.get("setup_buffer_minutes", 60),
            "cleanup_buffer_minutes": payload.get("cleanup_buffer_minutes", 60),
            "is_active": payload.get("is_active", True),
            "is_public": payload.get("is_public", False),
            "display_order": payload.get("display_order", 0),
        })
        row = result.mappings().one()
        await db.commit()
        return {"success": True, "requestId": _request_id(request), "item": dict(row)}
    except IntegrityError as error:
        await db.rollback()
        raise HTTPException(status_code=409, detail="A banquet hall with that slug already exists.") from error
    except Exception as error:
        await db.rollback()
        raise _migration_required(error) from error


@router.patch("/admin/banquet-halls/{hall_id}")
async def patch_banquet_hall(
    hall_id: UUID,
    payload: dict[str, Any],
    db: Database,
    request: Request,
    _: Annotated[AdminContext, Depends(require_permission("banquet.update"))],
) -> dict[str, Any]:
    allowed = {
        "name", "slug", "description", "seating_capacity", "min_guests", "max_guests",
        "dimensions", "floor", "facilities", "setup_buffer_minutes",
        "cleanup_buffer_minutes", "is_active", "is_public", "display_order",
    }
    updates = {key: value for key, value in payload.items() if key in allowed}
    if not updates:
        raise HTTPException(status_code=400, detail="No supported fields were provided.")
    assignments = ", ".join(f"{key} = :{key}" for key in updates)
    updates["id"] = hall_id
    updates["updated_at"] = datetime.now(timezone.utc)
    try:
        result = await db.execute(text(
            f"UPDATE public.pns_banquet_halls SET {assignments}, updated_at = :updated_at "
            "WHERE id = :id RETURNING *"
        ), updates)
        row = result.mappings().first()
        if row is None:
            await db.rollback()
            raise HTTPException(status_code=404, detail="Banquet hall not found.")
        await db.commit()
        return {"success": True, "requestId": _request_id(request), "item": dict(row)}
    except HTTPException:
        raise
    except Exception as error:
        await db.rollback()
        raise _migration_required(error) from error
