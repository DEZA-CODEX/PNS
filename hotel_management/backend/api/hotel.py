from __future__ import annotations

import json
import logging
from datetime import datetime, timezone
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db_session
from app.core.dependencies import AdminContext, require_permission
from app.repositories.admin_repository import write_audit_event
from hotel_management.backend.schemas.hotel import (
    BanquetHallPatch,
    BanquetHallPayload,
    PhysicalRoomPatch,
    PhysicalRoomPayload,
    RoomTypePatch,
    RoomTypePayload,
)

router = APIRouter(prefix="/hotel", tags=["hotel"])
Database = Annotated[AsyncSession, Depends(get_db_session)]
logger = logging.getLogger("pns.api.hotel")


def _request_id(request: Request) -> str:
    return getattr(request.state, "request_id", "unknown")


def _migration_required(error: Exception) -> HTTPException:
    if "undefinedtable" in str(error).lower() or "does not exist" in str(error).lower():
        logger.warning("Hotel database migration is missing: %s", type(error).__name__)
        return HTTPException(
            status_code=503,
            detail="Hotel database migrations are not installed. No mock data is available.",
        )
    logger.exception("Hotel database operation failed.")
    return HTTPException(status_code=500, detail="Hotel database operation failed.")


@router.get("/public/rooms")
async def public_rooms(db: Database, request: Request) -> dict[str, Any]:
    try:
        result = await db.execute(text("""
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
        """))
        rows = result.mappings().all()
        return {"success": True, "requestId": _request_id(request), "rooms": [dict(row) for row in rows]}
    except Exception as error:
        raise _migration_required(error) from error


@router.get("/public/banquets")
async def public_banquets(db: Database, request: Request) -> dict[str, Any]:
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
        rows = result.mappings().all()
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
                 AND housekeeping_status IN ('clean', 'inspected')
                 AND NOT EXISTS (
                   SELECT 1 FROM public.pns_room_reservations rr
                   WHERE rr.room_id = pns_rooms.id
                     AND rr.status IN ('held', 'confirmed', 'checked_in')
                     AND rr.reserved_during @> now()
                 )
                 AND NOT EXISTS (
                   SELECT 1 FROM public.pns_room_blocks rb
                   WHERE rb.room_id = pns_rooms.id AND rb.status='active'
                     AND rb.blocked_during @> now()
                 )) AS available_rooms,
              (SELECT count(*) FROM public.pns_rooms
               WHERE EXISTS (
                 SELECT 1 FROM public.pns_room_reservations rr
                 WHERE rr.room_id = pns_rooms.id
                   AND rr.status IN ('confirmed', 'checked_in')
                   AND rr.reserved_during @> now()
               )) AS occupied_rooms,
              (SELECT count(*) FROM public.pns_rooms
               WHERE operational_status='out_of_service') AS maintenance_rooms,
              (SELECT count(*) FROM public.pns_rooms
               WHERE is_active=false OR operational_status='retired') AS blocked_rooms,
              (SELECT count(*) FROM public.pns_bookings
               WHERE booking_type='room' AND status IN ('held','confirmed','pending_payment')) AS active_reservations,
              (SELECT count(*) FROM public.pns_booking_rooms br
               JOIN public.pns_bookings b ON b.id=br.booking_id
               WHERE b.booking_type='room' AND b.status IN ('held','confirmed','pending_payment')
                 AND br.check_in_at >= now()) AS upcoming_check_ins,
              (SELECT count(*) FROM public.pns_booking_rooms br
               JOIN public.pns_bookings b ON b.id=br.booking_id
               WHERE b.booking_type='room' AND b.status IN ('held','confirmed','pending_payment')
                 AND br.check_out_at >= now()) AS upcoming_check_outs,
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
            SELECT rt.*,
              count(r.id) FILTER (
                WHERE r.is_active AND r.operational_status <> 'retired'
              ) AS inventory_rooms,
              count(r.id) FILTER (
                WHERE rt.is_active AND r.is_active AND r.operational_status = 'active'
                  AND r.housekeeping_status IN ('clean', 'inspected')
                  AND NOT EXISTS (
                    SELECT 1 FROM public.pns_room_reservations rr
                    WHERE rr.room_id = r.id
                      AND rr.status IN ('held', 'confirmed', 'checked_in')
                      AND rr.reserved_during @> now()
                  )
                  AND NOT EXISTS (
                    SELECT 1 FROM public.pns_room_blocks rb
                    WHERE rb.room_id = r.id AND rb.status = 'active'
                      AND rb.blocked_during @> now()
                  )
              ) AS available_now
            FROM public.pns_room_types rt
            LEFT JOIN public.pns_rooms r ON r.room_type_id = rt.id
            WHERE (:search = '' OR rt.name ILIKE '%' || :search || '%' OR rt.description ILIKE '%' || :search || '%')
            GROUP BY rt.id
            ORDER BY rt.display_order, rt.name
            OFFSET :offset LIMIT :limit
        """
        result = await db.execute(
            text(query),
            {"search": search or "", "offset": offset, "limit": limit},
        )
        rows = result.mappings().all()
        count = await db.execute(text("""
            SELECT count(*) AS total FROM public.pns_room_types rt
            WHERE (:search = '' OR rt.name ILIKE '%' || :search || '%' OR rt.description ILIKE '%' || :search || '%')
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
    payload: RoomTypePayload,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("rooms.create"))],
) -> dict[str, Any]:
    values = payload.model_dump()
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
            **values,
        })
        row = result.mappings().one()
        await write_audit_event(
            db, actor.user["id"], "hotel.room_type.create", "room_type",
            str(row["id"]), "success", _request_id(request)
        )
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
    payload: RoomTypePatch,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("rooms.update"))],
) -> dict[str, Any]:
    updates = payload.model_dump(exclude_unset=True)
    if not updates:
        raise HTTPException(status_code=400, detail="No supported fields were provided.")
    assignments = ", ".join(
        f"{key} = :{key}" for key in updates
    )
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
        await write_audit_event(
            db, actor.user["id"], "hotel.room_type.update", "room_type",
            str(room_type_id), "success", _request_id(request)
        )
        await db.commit()
        return {"success": True, "requestId": _request_id(request), "item": dict(row)}
    except HTTPException:
        raise
    except IntegrityError as error:
        await db.rollback()
        raise HTTPException(
            status_code=409,
            detail="The room type conflicts with a unique value or capacity constraint.",
        ) from error
    except Exception as error:
        await db.rollback()
        raise _migration_required(error) from error


@router.post("/admin/room-types/{room_type_id}/archive")
async def archive_room_type(
    room_type_id: UUID,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("rooms.archive"))],
) -> dict[str, Any]:
    try:
        result = await db.execute(text("""
            UPDATE public.pns_room_types
            SET is_active=false, is_public=false, updated_at=:updated_at
            WHERE id=:id RETURNING id, name, is_active, is_public
        """), {"id": room_type_id, "updated_at": datetime.now(timezone.utc)})
        row = result.mappings().first()
        if row is None:
            await db.rollback()
            raise HTTPException(status_code=404, detail="Room type not found.")
        await write_audit_event(
            db, actor.user["id"], "hotel.room_type.archive", "room_type",
            str(room_type_id), "success", _request_id(request)
        )
        await db.commit()
        return {"success": True, "requestId": _request_id(request), "item": dict(row)}
    except HTTPException:
        raise
    except Exception as error:
        await db.rollback()
        raise _migration_required(error) from error


@router.get("/admin/physical-rooms")
async def list_physical_rooms(
    db: Database,
    request: Request,
    _: Annotated[AdminContext, Depends(require_permission("rooms.read"))],
    search: str | None = Query(default=None, max_length=120),
    room_type_id: UUID | None = Query(default=None),
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=200),
) -> dict[str, Any]:
    filters = """
        (:search = '' OR r.room_number ILIKE '%' || :search || '%'
         OR COALESCE(r.floor, '') ILIKE '%' || :search || '%'
         OR rt.name ILIKE '%' || :search || '%')
        AND (CAST(:room_type_id AS uuid) IS NULL OR r.room_type_id = CAST(:room_type_id AS uuid))
    """
    params = {
        "search": search or "",
        "room_type_id": room_type_id,
        "offset": offset,
        "limit": limit,
    }
    try:
        result = await db.execute(text(f"""
            SELECT r.*, rt.name AS room_type_name,
              (
                rt.is_active AND r.is_active AND r.operational_status = 'active'
                AND r.housekeeping_status IN ('clean', 'inspected')
                AND NOT EXISTS (
                  SELECT 1 FROM public.pns_room_reservations rr
                  WHERE rr.room_id = r.id
                    AND rr.status IN ('held', 'confirmed', 'checked_in')
                    AND rr.reserved_during @> now()
                )
                AND NOT EXISTS (
                  SELECT 1 FROM public.pns_room_blocks rb
                  WHERE rb.room_id = r.id AND rb.status = 'active'
                    AND rb.blocked_during @> now()
                )
              ) AS available_now
            FROM public.pns_rooms r
            JOIN public.pns_room_types rt ON rt.id = r.room_type_id
            WHERE {filters}
            ORDER BY rt.name, r.room_number
            OFFSET :offset LIMIT :limit
        """), params)
        rows = result.mappings().all()
        count = await db.execute(text(f"""
            SELECT count(*) FROM public.pns_rooms r
            JOIN public.pns_room_types rt ON rt.id = r.room_type_id
            WHERE {filters}
        """), params)
        return {
            "success": True,
            "requestId": _request_id(request),
            "items": [dict(row) for row in rows],
            "total": count.scalar_one(),
        }
    except Exception as error:
        raise _migration_required(error) from error


@router.post("/admin/physical-rooms", status_code=201)
async def create_physical_room(
    payload: PhysicalRoomPayload,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("rooms.inventory.manage"))],
) -> dict[str, Any]:
    try:
        result = await db.execute(text("""
            INSERT INTO public.pns_rooms
              (room_number, room_type_id, floor, operational_status, housekeeping_status,
               maintenance_notes, is_active)
            VALUES
              (:room_number, :room_type_id, :floor, :operational_status, :housekeeping_status,
               :maintenance_notes, :is_active)
            RETURNING *
        """), payload.model_dump())
        row = result.mappings().one()
        await write_audit_event(
            db, actor.user["id"], "hotel.physical_room.create", "physical_room",
            str(row["id"]), "success", _request_id(request)
        )
        await db.commit()
        return {"success": True, "requestId": _request_id(request), "item": dict(row)}
    except IntegrityError as error:
        await db.rollback()
        raise HTTPException(
            status_code=409,
            detail="That room number already exists or the selected room type is invalid.",
        ) from error
    except Exception as error:
        await db.rollback()
        raise _migration_required(error) from error


@router.patch("/admin/physical-rooms/{room_id}")
async def patch_physical_room(
    room_id: UUID,
    payload: PhysicalRoomPatch,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("rooms.inventory.manage"))],
) -> dict[str, Any]:
    updates = payload.model_dump(exclude_unset=True)
    if not updates:
        raise HTTPException(status_code=400, detail="No supported fields were provided.")
    try:
        current = await db.execute(
            text("SELECT * FROM public.pns_rooms WHERE id = :id FOR UPDATE"),
            {"id": room_id},
        )
        room = current.mappings().first()
        if room is None:
            await db.rollback()
            raise HTTPException(status_code=404, detail="Physical room not found.")
        if updates.get("operational_status") == "retired":
            updates["is_active"] = False
        if room["operational_status"] == "retired" and (
            updates.get("is_active") is True
            or updates.get("operational_status") not in (None, "retired")
        ):
            await db.rollback()
            raise HTTPException(status_code=409, detail="A retired room cannot be reactivated.")

        changes_inventory = (
            updates.get("is_active") is False
            or updates.get("operational_status") in {"out_of_service", "retired"}
            or updates.get("room_type_id") not in (None, room["room_type_id"])
        )
        if changes_inventory:
            active_bookings = await db.execute(text("""
                SELECT EXISTS (
                  SELECT 1 FROM public.pns_room_reservations
                  WHERE room_id = :id
                    AND status IN ('held', 'confirmed', 'checked_in')
                    AND upper(reserved_during) > now()
                )
            """), {"id": room_id})
            if active_bookings.scalar_one():
                await db.rollback()
                raise HTTPException(
                    status_code=409,
                    detail="This room has an active or upcoming reservation and cannot be removed from inventory.",
                )

        assignments = ", ".join(f"{key} = :{key}" for key in updates)
        updates["id"] = room_id
        updates["updated_at"] = datetime.now(timezone.utc)
        result = await db.execute(text(
            f"UPDATE public.pns_rooms SET {assignments}, updated_at = :updated_at "
            "WHERE id = :id RETURNING *"
        ), updates)
        row = result.mappings().one()
        await write_audit_event(
            db, actor.user["id"], "hotel.physical_room.update", "physical_room",
            str(room_id), "success", _request_id(request)
        )
        await db.commit()
        return {"success": True, "requestId": _request_id(request), "item": dict(row)}
    except HTTPException:
        raise
    except IntegrityError as error:
        await db.rollback()
        raise HTTPException(
            status_code=409,
            detail="The room number is already assigned or the selected room type is invalid.",
        ) from error
    except Exception as error:
        await db.rollback()
        raise _migration_required(error) from error


@router.post("/admin/physical-rooms/{room_id}/archive")
async def archive_physical_room(
    room_id: UUID,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("rooms.inventory.manage"))],
) -> dict[str, Any]:
    try:
        current = await db.execute(
            text("SELECT id FROM public.pns_rooms WHERE id = :id FOR UPDATE"),
            {"id": room_id},
        )
        if current.first() is None:
            await db.rollback()
            raise HTTPException(status_code=404, detail="Physical room not found.")
        active_bookings = await db.execute(text("""
            SELECT EXISTS (
              SELECT 1 FROM public.pns_room_reservations
              WHERE room_id = :id
                AND status IN ('held', 'confirmed', 'checked_in')
                AND upper(reserved_during) > now()
            )
        """), {"id": room_id})
        if active_bookings.scalar_one():
            await db.rollback()
            raise HTTPException(
                status_code=409,
                detail="This room has an active or upcoming reservation and cannot be archived.",
            )
        result = await db.execute(text("""
            UPDATE public.pns_rooms
            SET is_active = false, operational_status = 'retired',
                updated_at = :updated_at
            WHERE id = :id RETURNING id, room_number, is_active, operational_status
        """), {"id": room_id, "updated_at": datetime.now(timezone.utc)})
        row = result.mappings().one()
        await write_audit_event(
            db, actor.user["id"], "hotel.physical_room.archive", "physical_room",
            str(room_id), "success", _request_id(request)
        )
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
        result = await db.execute(text("""
            SELECT * FROM public.pns_banquet_halls
            WHERE (:search = '' OR name ILIKE '%' || :search || '%' OR description ILIKE '%' || :search || '%')
            ORDER BY display_order, name
            OFFSET :offset LIMIT :limit
        """), {"search": search or "", "offset": offset, "limit": limit})
        rows = result.mappings().all()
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
    payload: BanquetHallPayload,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("banquet.create"))],
) -> dict[str, Any]:
    values = payload.model_dump()
    try:
        result = await db.execute(text("""
            INSERT INTO public.pns_banquet_halls
              (name, slug, description, seating_capacity, min_guests, max_guests, dimensions,
               floor, facilities, setup_buffer_minutes, cleanup_buffer_minutes,
               is_active, is_public, display_order)
            VALUES
              (:name, :slug, :description, :seating_capacity, :min_guests, :max_guests, :dimensions,
               :floor, CAST(:facilities AS jsonb), :setup_buffer_minutes, :cleanup_buffer_minutes,
               :is_active, :is_public, :display_order)
            RETURNING *
        """), {
            **{**values, "facilities": json.dumps(values["facilities"])},
        })
        row = result.mappings().one()
        await write_audit_event(
            db, actor.user["id"], "hotel.banquet_hall.create", "banquet_hall",
            str(row["id"]), "success", _request_id(request)
        )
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
    payload: BanquetHallPatch,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("banquet.update"))],
) -> dict[str, Any]:
    updates = payload.model_dump(exclude_unset=True)
    if not updates:
        raise HTTPException(status_code=400, detail="No supported fields were provided.")
    assignments = ", ".join(
        f"{key} = CAST(:{key} AS jsonb)" if key == "facilities" else f"{key} = :{key}"
        for key in updates
    )
    if "facilities" in updates:
        updates["facilities"] = json.dumps(updates["facilities"])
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
        await write_audit_event(
            db, actor.user["id"], "hotel.banquet_hall.update", "banquet_hall",
            str(hall_id), "success", _request_id(request)
        )
        await db.commit()
        return {"success": True, "requestId": _request_id(request), "item": dict(row)}
    except HTTPException:
        raise
    except IntegrityError as error:
        await db.rollback()
        raise HTTPException(
            status_code=409,
            detail="The banquet hall conflicts with a unique value or capacity constraint.",
        ) from error
    except Exception as error:
        await db.rollback()
        raise _migration_required(error) from error


@router.post("/admin/banquet-halls/{hall_id}/archive")
async def archive_banquet_hall(
    hall_id: UUID,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("banquet.archive"))],
) -> dict[str, Any]:
    try:
        result = await db.execute(text("""
            UPDATE public.pns_banquet_halls
            SET is_active=false, is_public=false, updated_at=:updated_at
            WHERE id=:id RETURNING id, name, is_active, is_public
        """), {"id": hall_id, "updated_at": datetime.now(timezone.utc)})
        row = result.mappings().first()
        if row is None:
            await db.rollback()
            raise HTTPException(status_code=404, detail="Banquet hall not found.")
        await write_audit_event(
            db, actor.user["id"], "hotel.banquet_hall.archive", "banquet_hall",
            str(hall_id), "success", _request_id(request)
        )
        await db.commit()
        return {"success": True, "requestId": _request_id(request), "item": dict(row)}
    except HTTPException:
        raise
    except Exception as error:
        await db.rollback()
        raise _migration_required(error) from error
