from __future__ import annotations

import asyncio
import json
import logging
from datetime import datetime, time, timedelta, timezone
from typing import Annotated, Any, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, Query, Request, UploadFile
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.cache import get_json, set_json
from app.core.config import get_settings
from app.core.database import _is_connectivity_error, get_db_session
from app.core.dependencies import AdminContext, optional_admin_context, require_permission
from app.core.exceptions import APIError, ServiceUnavailableError
from app.core.rate_limit import (
    extract_client_ip,
    public_booking_rate_limiter,
    public_quote_rate_limiter,
)
from app.repositories.admin_repository import escape_ilike, write_audit_event
from app.services.image_service import process_image_upload
from app.services.image_storage import (
    delete_entity_image_folder,
    delete_object,
    ensure_entity_image_folder,
    entity_folder_name,
    get_object,
    resolve_object_url,
    upload_object,
)
from hotel_management.schemas.hotel import (
    BanquetBlockPayload,
    BanquetEnquiryPayload,
    BanquetHallPatch,
    BanquetHallPayload,
    HotelImagePatch,
    HotelImageURLPayload,
    PhysicalRoomPatch,
    PhysicalRoomPayload,
    GuestOccupancy,
    PublicBookingPayload,
    ReservationStatusPayload,
    RoomBlockPayload,
    RoomQuotePayload,
    RoomReservationPayload,
    RoomTypePatch,
    RoomTypePayload,
)
from hotel_management.services.hotel_pricing import (
    MAX_STAY_NIGHTS,
    calculate_banquet_quote,
    calculate_room_quote,
    get_hotel_timezone,
    to_hotel_local,
)
from hotel_management.services.customer_service import (
    find_or_create_customer,
    get_verified_customer,
)

router = APIRouter(prefix="/hotel", tags=["hotel"])
Database = Annotated[AsyncSession, Depends(get_db_session)]
logger = logging.getLogger("pns.api.hotel")

RoomReservationStatusFilter = Literal[
    "held", "pending_payment", "confirmed", "checked_in", "checked_out", "completed", "cancelled", "expired"
]
BanquetReservationStatusFilter = Literal[
    "held", "pending_payment", "confirmed", "completed", "cancelled", "expired"
]


def _serialize_range(value: Any) -> dict[str, Any] | None:
    if value is None:
        return None
    lower = getattr(value, "lower", None)
    upper = getattr(value, "upper", None)
    if lower is not None or upper is not None:
        return {
            "start": lower.isoformat() if hasattr(lower, "isoformat") else lower,
            "end": upper.isoformat() if hasattr(upper, "isoformat") else upper,
        }
    return value


def _serialize_row(row: Any) -> dict[str, Any]:
    data = dict(row)
    for key in ("reserved_during", "blocked_during", "blocked_range"):
        if key in data:
            data[key] = _serialize_range(data[key])
    return data


async def _require_any_permission(
    request: Request,
    db: AsyncSession,
    permissions: tuple[str, ...],
) -> AdminContext:
    context = await optional_admin_context(request, db)
    if context is None:
        raise HTTPException(status_code=401, detail="Authentication is required.")
    if not any(perm in context.permissions for perm in permissions):
        try:
            await write_audit_event(
                db,
                context.user["id"],
                f"authorization.denied.{permissions[0]}",
                None,
                None,
                "denied",
                context.request_id,
            )
            await db.commit()
        except Exception:
            try:
                await db.rollback()
            except Exception:
                pass
        raise HTTPException(
            status_code=403,
            detail="You do not have permission to perform this action.",
        )
    return context


def _resolve_idempotency_key(raw_key: str | None) -> str:
    if raw_key is None:
        return str(uuid4())
    key = raw_key.strip()
    if len(key) < 16 or len(key) > 128 or any(ch.isspace() for ch in key):
        raise HTTPException(
            status_code=400,
            detail="Idempotency-Key must be 16 to 128 non-whitespace characters.",
        )
    return key


async def _enforce_rate_limit(request: Request, limiter: Any, message: str) -> None:
    client_ip = extract_client_ip(request)
    if not await limiter.allow(client_ip):
        raise HTTPException(status_code=429, detail=message)


async def _expire_holds_for_type(db: AsyncSession, booking_type: str) -> None:
    reservation_table = (
        "public.pns_room_reservations"
        if booking_type == "room"
        else "public.pns_banquet_reservations"
    )
    if booking_type == "room":
        join_predicate = (
            "EXISTS (SELECT 1 FROM public.pns_room_reservations rr "
            "JOIN public.pns_booking_rooms br ON br.id = rr.booking_room_id "
            "WHERE br.booking_id = b.id AND rr.status = 'held' AND rr.hold_expires_at <= now())"
        )
        still_held_predicate = (
            "EXISTS (SELECT 1 FROM public.pns_room_reservations rr "
            "JOIN public.pns_booking_rooms br ON br.id = rr.booking_room_id "
            "WHERE br.booking_id = b.id AND rr.status = 'held')"
        )
    else:
        join_predicate = (
            "EXISTS (SELECT 1 FROM public.pns_banquet_reservations br "
            "WHERE br.booking_id = b.id AND br.status = 'held' AND br.hold_expires_at <= now())"
        )
        still_held_predicate = (
            "EXISTS (SELECT 1 FROM public.pns_banquet_reservations br "
            "WHERE br.booking_id = b.id AND br.status = 'held')"
        )
    locked = await db.execute(
        text(f"""
            SELECT b.id
            FROM public.pns_bookings b
            WHERE b.booking_type = :booking_type
              AND b.status = 'held'
              AND (
                {join_predicate}
                OR EXISTS (
                  SELECT 1 FROM public.pns_booking_holds h
                  WHERE h.booking_id = b.id AND h.status = 'active' AND h.expires_at <= now()
                )
              )
            ORDER BY b.id
            LIMIT 100
            FOR UPDATE SKIP LOCKED
        """),
        {"booking_type": booking_type},
    )
    ids = [row[0] for row in locked.fetchall()]
    if not ids:
        return
    if booking_type == "room":
        await db.execute(
            text("""
                UPDATE public.pns_room_reservations rr
                SET status = 'expired', updated_at = now()
                FROM public.pns_booking_rooms br
                WHERE rr.booking_room_id = br.id
                  AND br.booking_id = ANY(:ids)
                  AND rr.status = 'held'
                  AND rr.hold_expires_at <= now()
            """),
            {"ids": ids},
        )
    else:
        await db.execute(
            text(f"""
                UPDATE {reservation_table}
                SET status = 'expired', updated_at = now()
                WHERE booking_id = ANY(:ids)
                  AND status = 'held'
                  AND hold_expires_at <= now()
            """),
            {"ids": ids},
        )
    await db.execute(
        text("""
            UPDATE public.pns_booking_holds
            SET status = 'expired', updated_at = now()
            WHERE booking_id = ANY(:ids)
              AND status = 'active'
              AND expires_at <= now()
        """),
        {"ids": ids},
    )
    await db.execute(
        text(f"""
            UPDATE public.pns_bookings b
            SET status = 'expired', updated_at = now()
            WHERE b.id = ANY(:ids)
              AND b.status = 'held'
              AND NOT EXISTS (
                SELECT 1 FROM public.pns_booking_holds h
                WHERE h.booking_id = b.id AND h.status = 'active'
              )
              AND NOT {still_held_predicate}
        """),
        {"ids": ids},
    )


def _request_id(request: Request) -> str:
    return getattr(request.state, "request_id", "unknown")


async def _idempotent_booking_replay(
    db: AsyncSession,
    request: Request,
    key: str,
    request_snapshot: dict[str, Any],
    booking_type: str,
) -> dict[str, Any] | None:
    result = await db.execute(
        text("""
            SELECT b.id, b.booking_reference, b.status, b.payment_status, b.payment_method,
                   b.total, b.currency, b.pricing_snapshot,
                   (SELECT min(br.check_in_at) FROM public.pns_booking_rooms br WHERE br.booking_id = b.id) AS check_in_at,
                   (SELECT max(br.check_out_at) FROM public.pns_booking_rooms br WHERE br.booking_id = b.id) AS check_out_at,
                   (SELECT jsonb_agg(r.room_number ORDER BY r.room_number)
                    FROM public.pns_room_reservations rr
                    JOIN public.pns_booking_rooms br ON br.id = rr.booking_room_id
                    JOIN public.pns_rooms r ON r.id = rr.room_id
                    WHERE br.booking_id = b.id) AS room_numbers
            FROM public.pns_bookings b
            WHERE b.idempotency_key = :key AND b.booking_type = :booking_type
        """),
        {"key": key, "booking_type": booking_type},
    )
    existing = result.mappings().first()
    if existing is None:
        return None
    snapshot = existing["pricing_snapshot"]
    if snapshot.get("request") != request_snapshot:
        raise HTTPException(
            status_code=409,
            detail="This idempotency key was already used for a different reservation.",
        )
    return {
        "success": True,
        "requestId": _request_id(request),
        "bookingReference": existing["booking_reference"],
        "status": existing["status"],
        "paymentStatus": existing["payment_status"],
        "paymentMethod": existing["payment_method"],
        "total": existing["total"],
        "currency": existing["currency"],
        "checkIn": existing["check_in_at"],
        "checkOut": existing["check_out_at"],
        "roomNumbers": existing["room_numbers"] or [],
        "quote": snapshot.get("quote") if isinstance(snapshot, dict) else None,
        "idempotentReplay": True,
    }


def _migration_required(error: Exception) -> HTTPException:
    if isinstance(error, ServiceUnavailableError):
        return HTTPException(status_code=503, detail=str(error))
    if isinstance(error, APIError):
        return HTTPException(status_code=error.status_code, detail=str(error))
    if isinstance(error, SQLAlchemyError):
        if _is_connectivity_error(error):
            return HTTPException(
                status_code=503,
                detail="The database is temporarily unavailable. Please try again later.",
            )
        orig = getattr(error, "orig", None)
        sqlstate = getattr(orig, "sqlstate", None) or getattr(orig, "pgcode", None)
        if sqlstate == "42P01":
            logger.warning("Hotel database migration is missing (SQLSTATE 42P01).")
            return HTTPException(
                status_code=503,
                detail="Hotel inventory service is temporarily unavailable.",
            )
    logger.exception("Hotel database operation failed.")
    return HTTPException(status_code=500, detail="Hotel database operation failed.")


async def _resolve_image_url_safe(storage_path: str | None, fallback: str | None) -> str | None:
    if not storage_path:
        return fallback
    try:
        return await resolve_object_url(storage_path)
    except APIError:
        logger.warning("Could not sign hotel image storage path %s.", storage_path)
        return fallback


async def _list_hotel_images(
    db: AsyncSession,
    request: Request,
    *,
    owner_id: UUID,
    table: str,
    owner_column: str,
) -> dict[str, Any]:
    bundled_col = "bundled_url," if table == "public.pns_room_images" else "NULL::text AS bundled_url,"
    result = await db.execute(
        text(f"""
            SELECT id, source_type, storage_path, external_url, {bundled_col} image_category,
                   alt_text, display_order, is_primary, created_at, updated_at
            FROM {table}
            WHERE {owner_column} = :owner_id
            ORDER BY image_category, display_order, created_at
        """),
        {"owner_id": owner_id},
    )
    images = [dict(row) for row in result.mappings().all()]
    semaphore = asyncio.Semaphore(8)

    async def populate(img: dict[str, Any]) -> None:
        fallback = img.get("external_url") or img.get("bundled_url")
        async with semaphore:
            img["url"] = await _resolve_image_url_safe(img.get("storage_path"), fallback)
        img.pop("storage_path", None)
        img.pop("external_url", None)
        img.pop("bundled_url", None)

    if images:
        await asyncio.gather(*(populate(image) for image in images))
    return {"success": True, "requestId": _request_id(request), "items": images}


async def _save_hotel_image(
    db: AsyncSession,
    request: Request,
    actor: AdminContext,
    *,
    owner_id: UUID,
    owner_table: str,
    owner_column: str,
    image_table: str,
    action: str,
    image_url: str | None = None,
    data: bytes | None = None,
    filename: str = "hotel-image",
    image_category: str,
    alt_text: str,
    display_order: int,
    is_primary: bool,
) -> dict[str, Any]:
    storage_path = None
    storage_upload_confirmed = False
    resolved_url = image_url
    try:
        exists_check = await db.execute(
            text(f"SELECT id, name FROM public.{owner_table} WHERE id = :id"),
            {"id": owner_id},
        )
        owner = exists_check.mappings().first()
        if owner is None:
            raise HTTPException(status_code=404, detail="Hotel image owner not found.")
        if data is not None:
            processed_data, stored_name, _ = await asyncio.to_thread(
                process_image_upload, data, filename
            )
            image_folder = "rooms" if owner_table == "pns_room_types" else "banquet"
            folder_name = entity_folder_name(str(owner["name"]))
            storage_path = f"uploads/{image_folder}/{folder_name}/{stored_name}"
            resolved_url = await upload_object(storage_path, processed_data)
            storage_upload_confirmed = True
            image_url = None
        if not image_url and not storage_path:
            raise HTTPException(status_code=422, detail="Provide an image file or URL.")
        owner_result = await db.execute(
            text(f"SELECT id FROM public.{owner_table} WHERE id = :id FOR UPDATE"),
            {"id": owner_id},
        )
        if owner_result.first() is None:
            raise HTTPException(status_code=404, detail="Hotel image owner not found.")
        if is_primary:
            await db.execute(
                text(f"UPDATE public.{image_table} SET is_primary = false, updated_at = now() WHERE {owner_column} = :owner_id"),
                {"owner_id": owner_id},
            )
        result = await db.execute(
            text(f"""
                INSERT INTO public.{image_table}
                  ({owner_column}, source_type, storage_path, external_url, image_category,
                   alt_text, display_order, is_primary)
                VALUES
                  (:owner_id, :source_type, :storage_path, :external_url, :image_category,
                   :alt_text, :display_order, :is_primary)
                RETURNING id, source_type, image_category, alt_text, display_order,
                          is_primary, created_at, updated_at
            """),
            {
                "owner_id": owner_id,
                "source_type": "storage" if storage_path else "external",
                "storage_path": storage_path,
                "external_url": image_url,
                "image_category": image_category,
                "alt_text": alt_text,
                "display_order": display_order,
                "is_primary": is_primary,
            },
        )
        item = dict(result.mappings().one())
        await write_audit_event(
            db, actor.user["id"], action, "hotel_image", str(item["id"]), "success", _request_id(request)
        )
        await db.commit()
        item["url"] = resolved_url
        return {"success": True, "requestId": _request_id(request), "item": item}
    except Exception as error:
        await db.rollback()
        if storage_path and storage_upload_confirmed:
            try:
                await delete_object(storage_path)
            except Exception:
                logger.exception("Could not clean up hotel image storage after metadata failure.")
        if isinstance(error, HTTPException):
            raise
        raise _migration_required(error) from error


async def _patch_hotel_image(
    db: AsyncSession,
    request: Request,
    actor: AdminContext,
    image_id: UUID,
    payload: HotelImagePatch,
    *,
    image_table: str,
    owner_column: str,
    action: str,
) -> dict[str, Any]:
    raw_updates = payload.model_dump(exclude_unset=True)
    updates = {k: raw_updates[k] for k in HotelImagePatch.model_fields if k in raw_updates}
    if not updates:
        raise HTTPException(status_code=400, detail="No supported image fields were provided.")
    try:
        extra_cols = ", room_id, bundled_url" if image_table == "pns_room_images" else ""
        current = await db.execute(
            text(
                f"SELECT {owner_column}, storage_path, external_url{extra_cols} "
                f"FROM public.{image_table} WHERE id = :id FOR UPDATE"
            ),
            {"id": image_id},
        )
        owner = current.mappings().first()
        if owner is None:
            raise HTTPException(status_code=404, detail="Hotel image not found.")
        effective_owner_col = owner_column
        effective_owner_id = owner[owner_column]
        if effective_owner_id is None and image_table == "pns_room_images" and owner.get("room_id") is not None:
            effective_owner_col = "room_id"
            effective_owner_id = owner["room_id"]
        if updates.get("is_primary") is True and effective_owner_id is not None:
            parent_table = (
                "pns_rooms"
                if effective_owner_col == "room_id"
                else "pns_room_types"
                if effective_owner_col == "room_type_id"
                else "pns_banquet_halls"
            )
            await db.execute(
                text(f"SELECT id FROM public.{parent_table} WHERE id = :owner_id FOR UPDATE"),
                {"owner_id": effective_owner_id},
            )
            await db.execute(
                text(
                    f"UPDATE public.{image_table} SET is_primary = false, updated_at = now() "
                    f"WHERE {effective_owner_col} = :owner_id AND id <> :id"
                ),
                {"owner_id": effective_owner_id, "id": image_id},
            )
        assignments = ", ".join(
            f"{key} = :{key}" for key in HotelImagePatch.model_fields if key in updates
        )
        updates.update(id=image_id, updated_at=datetime.now(timezone.utc))
        result = await db.execute(
            text(
                f"UPDATE public.{image_table} SET {assignments}, updated_at = :updated_at "
                "WHERE id = :id RETURNING *"
            ),
            updates,
        )
        item = dict(result.mappings().one())
        storage_path = item.pop("storage_path", None)
        fallback_url = item.pop("external_url", None) or item.pop("bundled_url", None)
        await write_audit_event(db, actor.user["id"], action, "hotel_image", str(image_id), "success", _request_id(request))
        await db.commit()
        item["url"] = await _resolve_image_url_safe(storage_path, fallback_url)
        return {"success": True, "requestId": _request_id(request), "item": item}
    except HTTPException:
        await db.rollback()
        raise
    except IntegrityError as error:
        await db.rollback()
        raise HTTPException(
            status_code=409, detail="This image update conflicts with another primary image."
        ) from error
    except Exception as error:
        await db.rollback()
        raise _migration_required(error) from error


async def _delete_hotel_image(
    db: AsyncSession,
    request: Request,
    actor: AdminContext,
    image_id: UUID,
    *,
    image_table: str,
    action: str,
) -> dict[str, Any]:
    storage_path: str | None = None
    backup: bytes | None = None
    try:
        result = await db.execute(
            text(f"SELECT storage_path FROM public.{image_table} WHERE id = :id FOR UPDATE"),
            {"id": image_id},
        )
        item = result.mappings().first()
        if item is None:
            raise HTTPException(status_code=404, detail="Hotel image not found.")
        storage_path = item["storage_path"]
        if storage_path:
            backup = await get_object(storage_path)
            if backup is not None:
                await delete_object(storage_path)
            if await get_object(storage_path) is not None:
                raise HTTPException(status_code=502, detail="The hotel image still exists in storage.")
        await db.execute(text(f"DELETE FROM public.{image_table} WHERE id = :id"), {"id": image_id})
        await write_audit_event(
            db, actor.user["id"], action, "hotel_image", str(image_id), "success", _request_id(request)
        )
        await db.commit()
        return {"success": True, "requestId": _request_id(request), "id": str(image_id)}
    except Exception as error:
        await db.rollback()
        if storage_path and backup is not None:
            try:
                await upload_object(storage_path, backup, upsert=True)
                if await get_object(storage_path) != backup:
                    logger.error("Hotel image storage restore could not be verified (path=%s).", storage_path)
            except Exception:
                logger.exception("Could not restore a hotel image object after database deletion failed.")
        if isinstance(error, HTTPException):
            raise
        raise _migration_required(error) from error


@router.get("/public/rooms")
async def public_rooms(db: Database, request: Request) -> dict[str, Any]:
    cache_key = "hotel:public:rooms:v1"
    cached = await get_json(cache_key)
    if isinstance(cached, dict) and isinstance(cached.get("rooms"), list):
        return {
            "success": True,
            "requestId": _request_id(request),
            "rooms": cached["rooms"],
        }
    try:
        result = await db.execute(text("""
            SELECT rt.id, rt.name, rt.slug, rt.description, rt.max_adults, rt.max_children,
                   rt.max_occupancy, rt.bed_configuration, rt.room_size_sqm, rt.display_order,
                   COALESCE((
                     SELECT jsonb_agg(jsonb_build_object(
                       'id', i.id, 'url', COALESCE(i.external_url, i.bundled_url),
                       'storagePath', i.storage_path,
                       'altText', i.alt_text, 'isPrimary', i.is_primary,
                       'displayOrder', i.display_order
                     ) ORDER BY i.is_primary DESC, i.display_order ASC, i.created_at ASC)
                     FROM public.pns_room_images i
                     WHERE i.room_type_id = rt.id AND i.image_category = 'gallery'
                   ), '[]'::jsonb) AS images,
                   COALESCE((
                     SELECT jsonb_agg(jsonb_build_object(
                       'id', a.id, 'name', a.name, 'description', a.description
                     ) ORDER BY a.name)
                     FROM public.pns_room_type_amenities rta
                     JOIN public.pns_room_amenities a ON a.id = rta.amenity_id AND a.is_active
                     WHERE rta.room_type_id = rt.id
                   ), '[]'::jsonb) AS amenities,
                   COALESCE((
                     SELECT jsonb_agg(jsonb_build_object(
                       'name', s.name, 'value', ts.value, 'valueType', s.value_type,
                       'displayOrder', s.display_order
                     ) ORDER BY s.display_order, s.name)
                     FROM public.pns_room_type_specifications ts
                     JOIN public.pns_room_specifications s
                       ON s.id = ts.specification_id AND NOT s.is_archived
                     WHERE ts.room_type_id = rt.id
                   ), '[]'::jsonb) AS specifications,
                   COALESCE((
                     SELECT jsonb_agg(jsonb_build_object(
                       'id', rp.id, 'name', rp.name, 'mealPlan', rp.meal_plan,
                       'pricingUnit', rp.pricing_unit, 'bookingMode', rp.booking_mode,
                       'basePrice', rp.base_price, 'extraAdultPrice', rp.extra_adult_price,
                       'extraChildPrice', rp.extra_child_price,
                       'foodPricePerPerson', rp.food_price_per_person,
                       'taxPercent', rp.tax_percent, 'currency', rp.currency,
                       'bookingPolicy', rp.booking_policy,
                       'checkInTime', rp.check_in_time, 'checkOutTime', rp.check_out_time,
                       'validFrom', lower(rp.valid_dates),
                       'validTo', upper(rp.valid_dates) - 1
                     ) ORDER BY rp.base_price, rp.name)
                     FROM public.pns_room_rate_plans rp
                     WHERE rp.room_type_id = rt.id AND rp.is_active
                   ), '[]'::jsonb) AS rate_plans
            FROM public.pns_room_types rt
            WHERE rt.is_active AND rt.is_public
            ORDER BY rt.display_order, rt.name
        """))
        rooms = [dict(row) for row in result.mappings().all()]
        semaphore = asyncio.Semaphore(8)

        async def sign_img(image: dict[str, Any]) -> None:
            path = image.pop("storagePath", None)
            if path:
                async with semaphore:
                    image["url"] = await _resolve_image_url_safe(path, image.get("url"))

        tasks = [sign_img(img) for room in rooms for img in room["images"]]
        if tasks:
            await asyncio.gather(*tasks)
        await set_json(
            cache_key,
            {"rooms": rooms},
            get_settings().redis_default_ttl,
        )
        return {"success": True, "requestId": _request_id(request), "rooms": rooms}
    except Exception as error:
        raise _migration_required(error) from error


@router.get("/public/banquets")
async def public_banquets(db: Database, request: Request) -> dict[str, Any]:
    cache_key = "hotel:public:banquets:v1"
    cached = await get_json(cache_key)
    if isinstance(cached, dict) and isinstance(cached.get("halls"), list):
        return {
            "success": True,
            "requestId": _request_id(request),
            "halls": cached["halls"],
        }
    try:
        result = await db.execute(text("""
            SELECT h.id, h.name, h.slug, h.description, h.seating_capacity, h.min_guests,
                   h.max_guests, h.dimensions, h.floor, h.facilities, h.setup_buffer_minutes,
                   h.cleanup_buffer_minutes, h.display_order,
                   COALESCE((
                     SELECT jsonb_agg(jsonb_build_object(
                       'id', i.id, 'url', i.external_url,
                       'storagePath', i.storage_path,
                       'altText', i.alt_text, 'isPrimary', i.is_primary,
                       'displayOrder', i.display_order
                     ) ORDER BY i.is_primary DESC, i.display_order ASC, i.created_at ASC)
                     FROM public.pns_banquet_images i
                     WHERE i.hall_id = h.id AND i.image_category = 'gallery'
                   ), '[]'::jsonb) AS images,
                   COALESCE((
                     SELECT jsonb_agg(jsonb_build_object(
                       'name', s.name, 'value', hs.value, 'valueType', s.value_type,
                       'displayOrder', s.display_order
                     ) ORDER BY s.display_order, s.name)
                     FROM public.pns_banquet_hall_specifications hs
                     JOIN public.pns_banquet_specifications s
                       ON s.id = hs.specification_id AND NOT s.is_archived
                     WHERE hs.hall_id = h.id
                   ), '[]'::jsonb) AS specifications,
                   COALESCE((
                     SELECT jsonb_agg(jsonb_build_object(
                       'id', p.id, 'name', p.name, 'description', p.description,
                       'includedServices', p.included_services
                     ) ORDER BY p.name)
                     FROM public.pns_banquet_packages p
                     WHERE p.hall_id = h.id AND p.is_active
                   ), '[]'::jsonb) AS packages,
                   COALESCE((
                     SELECT jsonb_agg(jsonb_build_object(
                       'id', rp.id, 'packageId', rp.package_id, 'name', rp.name,
                       'pricingModel', rp.pricing_model, 'basePrice', rp.base_price,
                       'perPersonPrice', rp.per_person_price, 'extraHourPrice', rp.extra_hour_price,
                       'decorationCharge', rp.decoration_charge, 'taxPercent', rp.tax_percent,
                       'validFrom', lower(rp.valid_dates),
                       'validTo', upper(rp.valid_dates) - 1
                     ) ORDER BY rp.base_price, rp.name)
                     FROM public.pns_banquet_rate_plans rp
                     WHERE rp.hall_id = h.id AND rp.is_active
                   ), '[]'::jsonb) AS rate_plans
            FROM public.pns_banquet_halls h
            WHERE h.is_active AND h.is_public
            ORDER BY h.display_order, h.name
        """))
        halls = [dict(row) for row in result.mappings().all()]
        semaphore = asyncio.Semaphore(8)

        async def sign_img(image: dict[str, Any]) -> None:
            path = image.pop("storagePath", None)
            if path:
                async with semaphore:
                    image["url"] = await _resolve_image_url_safe(path, image.get("url"))

        tasks = [sign_img(img) for hall in halls for img in hall["images"]]
        if tasks:
            await asyncio.gather(*tasks)
        await set_json(
            cache_key,
            {"halls": halls},
            get_settings().redis_default_ttl,
        )
        return {"success": True, "requestId": _request_id(request), "halls": halls}
    except Exception as error:
        raise _migration_required(error) from error


# The only definition of "this physical room is free for this stay".
# Housekeeping is checked at check-in, not when selling.
_FREE_ROOM_SQL = """
    r.room_type_id = :room_type_id
    AND r.is_active AND r.operational_status = 'active'
    AND NOT EXISTS (
      SELECT 1 FROM public.pns_room_reservations rr
      WHERE rr.room_id = r.id
        AND rr.status IN ('held', 'confirmed', 'checked_in')
        AND (rr.status <> 'held' OR rr.hold_expires_at > now())
        AND rr.reserved_during && tstzrange(:check_in_at, :check_out_at, '[)')
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.pns_room_blocks rb
      WHERE rb.room_id = r.id AND rb.status = 'active'
        AND rb.blocked_during && tstzrange(:check_in_at, :check_out_at, '[)')
    )
"""


async def _count_free_rooms(
    db: AsyncSession, room_type_id: UUID, check_in_at: datetime, check_out_at: datetime
) -> int:
    result = await db.execute(
        text(f"SELECT count(*) FROM public.pns_rooms r WHERE {_FREE_ROOM_SQL}"),
        {
            "room_type_id": room_type_id,
            "check_in_at": check_in_at,
            "check_out_at": check_out_at,
        },
    )
    return int(result.scalar_one())


def _minimum_rooms_for_guests(
    room_type: dict[str, Any], adults: int, children: int
) -> int | None:
    max_adults = int(room_type["max_adults"])
    max_children = int(room_type["max_children"])
    max_occupancy = int(room_type["max_occupancy"])
    if adults > 0 and max_adults <= 0:
        return None
    if children > 0 and max_children <= 0:
        return None

    requirements = [1]
    if adults > 0:
        requirements.append((adults + max_adults - 1) // max_adults)
    if children > 0 and max_children > 0:
        requirements.append((children + max_children - 1) // max_children)
    total_guests = adults + children
    requirements.append((total_guests + max_occupancy - 1) // max_occupancy)
    return max(requirements)


def _room_capacity_error(
    room_type: dict[str, Any], adults: int, children: int, requested_rooms: int
) -> str | None:
    required_rooms = _minimum_rooms_for_guests(room_type, adults, children)
    if required_rooms is None:
        if adults > 0 and int(room_type["max_adults"]) <= 0:
            return "This room type is not configured to accommodate adult guests. Choose another room type."
        return "This room type is not configured to accommodate child guests. Choose another room type."
    if required_rooms <= requested_rooms:
        return None
    return (
        f"These guests need at least {required_rooms} rooms of this room type. "
        f"Increase Rooms from {requested_rooms} to {required_rooms} or more, then check again."
    )


def _guest_room_capacity_error(
    room_type: dict[str, Any], guests: list[GuestOccupancy]
) -> str | None:
    max_adults = int(room_type["max_adults"])
    max_children = int(room_type["max_children"])
    max_occupancy = int(room_type["max_occupancy"])
    for index, occupancy in enumerate(guests, start=1):
        if occupancy.adults > max_adults:
            return f"Room {index} exceeds the maximum of {max_adults} adults."
        if occupancy.children > max_children:
            return f"Room {index} exceeds the maximum of {max_children} children."
        if occupancy.adults + occupancy.children > max_occupancy:
            return f"Room {index} exceeds the maximum occupancy of {max_occupancy} guests."
    return None


async def _room_quote_data(
    db: AsyncSession,
    payload: RoomQuotePayload,
    *,
    guest_occupancies: list[GuestOccupancy] | None = None,
) -> dict[str, Any]:
    room_type_result = await db.execute(text("""
        SELECT id, max_adults, max_children, max_occupancy
        FROM public.pns_room_types
        WHERE id = :id AND is_active AND is_public
    """), {"id": payload.room_type_id})
    room_type = room_type_result.mappings().first()
    if room_type is None:
        raise HTTPException(status_code=404, detail="Room type not found.")
    capacity_error = _room_capacity_error(
        dict(room_type), payload.adults, payload.children, payload.rooms
    )
    if capacity_error:
        raise HTTPException(
            status_code=422,
            detail=capacity_error,
        )
    if guest_occupancies is not None:
        guest_capacity_error = _guest_room_capacity_error(dict(room_type), guest_occupancies)
        if guest_capacity_error:
            raise HTTPException(status_code=422, detail=guest_capacity_error)

    tz_name = get_settings().hotel_timezone
    local_in = to_hotel_local(payload.check_in_at, tz_name)
    local_out = to_hotel_local(payload.check_out_at, tz_name)
    check_in_date = local_in.date()
    check_out_date = local_out.date()
    if check_out_date <= check_in_date:
        raise HTTPException(status_code=422, detail="The stay must include at least one night.")

    rate_result = await db.execute(text("""
        SELECT id, room_type_id, meal_plan, pricing_unit, booking_mode, base_price,
               extra_adult_price, extra_child_price, food_price_per_person, tax_percent,
               currency, check_in_time, check_out_time, base_adults, tax_mode, booking_policy
        FROM public.pns_room_rate_plans
        WHERE id = :rate_plan_id AND room_type_id = :room_type_id AND is_active
          AND (valid_dates IS NULL OR valid_dates @>
               daterange(:check_in_date, :check_out_date, '[)'))
    """), {
        "rate_plan_id": payload.rate_plan_id,
        "room_type_id": payload.room_type_id,
        "check_in_date": check_in_date,
        "check_out_date": check_out_date,
    })
    rate_plan = rate_result.mappings().first()
    if rate_plan is None:
        raise HTTPException(status_code=404, detail="No active rate plan covers the selected stay.")
    if payload.meal_plan != rate_plan["meal_plan"]:
        raise HTTPException(status_code=422, detail="Select the meal plan configured for this rate.")
    if rate_plan["pricing_unit"] != "night" or rate_plan["booking_mode"] not in {"overnight", "both"}:
        raise HTTPException(status_code=422, detail="This rate plan does not support overnight stays.")

    available_rooms = await _count_free_rooms(
        db, payload.room_type_id, payload.check_in_at, payload.check_out_at
    )
    if available_rooms < payload.rooms:
        raise HTTPException(
            status_code=409,
            detail=f"Only {available_rooms} room(s) are available for the selected dates.",
        )

    daily_result = await db.execute(text("""
        SELECT DISTINCT ON (rate_date)
               rate_date, override_price, adjustment_type, adjustment_value
        FROM public.pns_room_daily_rates
        WHERE rate_plan_id = :rate_plan_id
          AND rate_date >= :check_in_date AND rate_date < :check_out_date
        ORDER BY rate_date, (override_price IS NOT NULL) DESC, priority DESC
    """), {
        "rate_plan_id": payload.rate_plan_id,
        "check_in_date": check_in_date,
        "check_out_date": check_out_date,
    })
    daily_rates = {
        row["rate_date"]: dict(row) for row in daily_result.mappings().all()
    }
    try:
        quote = calculate_room_quote(
            rate_plan=dict(rate_plan),
            check_in=payload.check_in_at,
            check_out=payload.check_out_at,
            adults=payload.adults,
            children=payload.children,
            room_count=payload.rooms,
            daily_rates=daily_rates,
            meal_plan=payload.meal_plan,
            hotel_timezone=tz_name,
        )
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    quote["bookingPolicy"] = rate_plan["booking_policy"] or ""
    return {
        "ratePlan": dict(rate_plan),
        "quote": quote,
        "availableRooms": available_rooms,
    }


@router.get("/public/room-availability")
async def public_room_availability(
    db: Database,
    request: Request,
    room_type_id: UUID,
    check_in_at: datetime,
    check_out_at: datetime,
    rooms: int = Query(default=1, ge=1, le=20),
    adults: int = Query(default=1, ge=1, le=40),
    children: int = Query(default=0, ge=0, le=40),
) -> dict[str, Any]:
    if (
        check_in_at.tzinfo is None
        or check_out_at.tzinfo is None
        or check_out_at <= check_in_at
    ):
        raise HTTPException(status_code=422, detail="Provide a valid timezone-aware stay interval.")
    tz_name = get_settings().hotel_timezone
    local_in = to_hotel_local(check_in_at, tz_name)
    local_out = to_hotel_local(check_out_at, tz_name)
    today_local = datetime.now(get_hotel_timezone(tz_name)).date()
    if local_in.date() < today_local:
        raise HTTPException(status_code=422, detail="Check-in date cannot be in the past.")
    nights = (local_out.date() - local_in.date()).days
    if nights <= 0:
        raise HTTPException(status_code=422, detail="The stay must include at least one night.")
    if nights > MAX_STAY_NIGHTS or (local_in.date() - today_local).days > 730:
        raise HTTPException(status_code=422, detail="The stay is outside the bookable limits.")
    try:
        room_type_result = await db.execute(text("""
            SELECT max_adults, max_children, max_occupancy
            FROM public.pns_room_types WHERE id = :id AND is_active AND is_public
        """), {"id": room_type_id})
        room_type = room_type_result.mappings().first()
        if room_type is None:
            raise HTTPException(status_code=404, detail="Room type not found.")
        capacity_error = _room_capacity_error(dict(room_type), adults, children, rooms)
        if capacity_error:
            raise HTTPException(
                status_code=422,
                detail=capacity_error,
            )
        available_rooms = await _count_free_rooms(db, room_type_id, check_in_at, check_out_at)
        return {
            "success": True,
            "requestId": _request_id(request),
            "available": available_rooms >= rooms,
            "availableRooms": available_rooms,
        }
    except HTTPException:
        raise
    except Exception as error:
        raise _migration_required(error) from error


@router.post("/public/room-quote")
async def public_room_quote(
    payload: RoomQuotePayload,
    db: Database,
    request: Request,
) -> dict[str, Any]:
    await _enforce_rate_limit(
        request, public_quote_rate_limiter, "Too many quote requests. Please try again shortly."
    )
    try:
        data = await _room_quote_data(db, payload)
        return {
            "success": True,
            "requestId": _request_id(request),
            "quote": data["quote"],
            "availableRooms": data["availableRooms"],
        }
    except HTTPException:
        raise
    except Exception as error:
        raise _migration_required(error) from error


@router.post("/public/room-reservations", status_code=201)
async def create_public_room_reservation(
    payload: RoomReservationPayload,
    db: Database,
    request: Request,
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> dict[str, Any]:
    await _enforce_rate_limit(
        request,
        public_booking_rate_limiter,
        "Too many reservation attempts. Please wait a few minutes and try again.",
    )
    key = _resolve_idempotency_key(idempotency_key)
    request_snapshot = payload.model_dump(mode="json")
    request_snapshot.pop("customer_access_token", None)
    try:
        customer = await get_verified_customer(db, payload.customer_id, payload.customer_access_token)
        if customer is None:
            raise HTTPException(
                status_code=401,
                detail="Verify your email before creating a reservation.",
            )
        replay = await _idempotent_booking_replay(db, request, key, request_snapshot, "room")
        if replay is not None:
            return replay

        await _expire_holds_for_type(db, "room")
        quote_data = await _room_quote_data(
            db,
            RoomQuotePayload(
                room_type_id=payload.room_type_id,
                rate_plan_id=payload.rate_plan_id,
                check_in_at=payload.check_in_at,
                check_out_at=payload.check_out_at,
                adults=payload.adults,
                children=payload.children,
                rooms=payload.rooms,
                meal_plan=payload.meal_plan,
            ),
            guest_occupancies=payload.guest_occupancies,
        )
        quote = quote_data["quote"]
        if payload.expected_total is not None and payload.expected_total != quote["total"]:
            raise HTTPException(
                status_code=409,
                detail="The price changed. Check availability and price again.",
            )
        booking_reference = f"PNS-{uuid4().hex[:12].upper()}"
        booking = await db.execute(text("""
            INSERT INTO public.pns_bookings
              (booking_reference, customer_id, booking_type, status, payment_status,
               payment_method, currency, subtotal, tax_total, total, pricing_snapshot, idempotency_key)
            VALUES
              (:reference, :customer_id, 'room', 'confirmed', 'unpaid',
               'pay_at_hotel', :currency, :subtotal, :tax, :total, CAST(:snapshot AS jsonb), :key)
            RETURNING id
        """), {
            "reference": booking_reference,
            "customer_id": payload.customer_id,
            "currency": quote["currency"],
            "subtotal": quote["breakdown"]["subtotal"],
            "tax": quote["breakdown"]["tax"],
            "total": quote["total"],
            "snapshot": json.dumps({"request": request_snapshot, "quote": quote}, default=str),
            "key": key,
        })
        booking_id = booking.scalar_one()
        guest_occupancies = payload.guest_occupancies or [
            {"adults": payload.adults, "children": payload.children}
        ]
        booking_room_ids: list[UUID] = []
        for occupancy in guest_occupancies:
            booking_room = await db.execute(text("""
                INSERT INTO public.pns_booking_rooms
                  (booking_id, room_type_id, rate_plan_id, check_in_at, check_out_at,
                   adults, children, price_snapshot)
                VALUES
                  (:booking_id, :room_type_id, :rate_plan_id, :check_in_at, :check_out_at,
                   :adults, :children, CAST(:snapshot AS jsonb))
                RETURNING id
            """), {
                "booking_id": booking_id,
                "room_type_id": payload.room_type_id,
                "rate_plan_id": payload.rate_plan_id,
                "check_in_at": payload.check_in_at,
                "check_out_at": payload.check_out_at,
                "adults": occupancy["adults"] if isinstance(occupancy, dict) else occupancy.adults,
                "children": occupancy["children"] if isinstance(occupancy, dict) else occupancy.children,
                "snapshot": json.dumps(quote, default=str),
            })
            booking_room_ids.append(booking_room.scalar_one())

        stay = {
            "room_type_id": payload.room_type_id,
            "check_in_at": payload.check_in_at,
            "check_out_at": payload.check_out_at,
        }
        allocated = await db.execute(text(f"""
            SELECT r.id FROM public.pns_rooms r
            WHERE {_FREE_ROOM_SQL}
            ORDER BY (r.housekeeping_status IN ('clean', 'inspected')) DESC, r.room_number
            FOR UPDATE OF r SKIP LOCKED
            LIMIT :rooms
        """), {**stay, "rooms": payload.rooms})
        room_ids = [row["id"] for row in allocated.mappings().all()]
        # A block may have been committed while we were locking. A new statement sees it.
        blocked = False
        if room_ids:
            blocked = (await db.execute(text("""
                SELECT EXISTS (
                  SELECT 1 FROM public.pns_room_blocks
                  WHERE room_id = ANY(:room_ids) AND status = 'active'
                    AND blocked_during && tstzrange(:check_in_at, :check_out_at, '[)')
                )
            """), {**stay, "room_ids": room_ids})).scalar_one()
        if blocked or len(room_ids) < payload.rooms:
            await db.rollback()
            raise HTTPException(
                status_code=409,
                detail="Room availability changed while reserving. Please search again.",
            )
        for room_index, room_id in enumerate(room_ids):
            booking_room_id = booking_room_ids[min(room_index, len(booking_room_ids) - 1)]
            await db.execute(text("""
                INSERT INTO public.pns_room_reservations
                  (booking_room_id, room_id, reserved_during, status, hold_expires_at)
                VALUES
                  (:booking_room_id, :room_id, tstzrange(:check_in_at, :check_out_at, '[)'),
                   'confirmed', NULL)
            """), {
                "booking_room_id": booking_room_id,
                "room_id": room_id,
                "check_in_at": payload.check_in_at,
                "check_out_at": payload.check_out_at,
            })

        room_type_result = await db.execute(
            text("SELECT name FROM public.pns_room_types WHERE id = :id"),
            {"id": payload.room_type_id},
        )
        room_type_name = room_type_result.scalar_one()
        room_number_result = await db.execute(
            text("SELECT room_number FROM public.pns_rooms WHERE id = ANY(:ids) ORDER BY room_number"),
            {"ids": room_ids},
        )
        room_numbers = list(room_number_result.scalars().all())
        settings = get_settings()
        email_payload = {
            "bookingReference": booking_reference,
            "customerName": customer["full_name"],
            "customerEmail": customer["email"],
            "customerPhone": customer["phone"],
            "roomType": room_type_name,
            "rooms": payload.rooms,
            "roomNumbers": room_numbers,
            "checkIn": payload.check_in_at.isoformat(),
            "checkOut": payload.check_out_at.isoformat(),
            "guests": {"adults": payload.adults, "children": payload.children},
            "mealPlan": quote_data["ratePlan"]["meal_plan"],
            "guestRooms": [
                {
                    "adults": item["adults"] if isinstance(item, dict) else item.adults,
                    "children": item["children"] if isinstance(item, dict) else item.children,
                }
                for item in guest_occupancies
            ],
            "quote": quote,
            "currency": quote["currency"],
            "hotelContactPhone": settings.hotel_contact_phone,
            "hotelContactEmail": settings.reservation_email,
            "adminUrl": f"{settings.frontend_url.rstrip('/')}/admin" if settings.frontend_url else "",
        }
        await db.execute(
            text("""
                INSERT INTO public.pns_booking_email_outbox
                  (booking_id, customer_id, recipient_email, email_type, subject, payload)
                VALUES (:booking_id, :customer_id, :email, 'booking_confirmation', :subject,
                        CAST(:payload AS jsonb))
            """),
            {
                "booking_id": booking_id,
                "customer_id": payload.customer_id,
                "email": customer["email"],
                "subject": f"Booking Confirmation – PNS Hotel Nakshatra – {booking_reference}",
                "payload": json.dumps(email_payload, default=str),
            },
        )
        await db.execute(
            text("""
                INSERT INTO public.pns_booking_email_outbox
                  (booking_id, customer_id, recipient_email, email_type, subject, payload)
                VALUES (:booking_id, :customer_id, :email, 'hotel_notification', :subject,
                        CAST(:payload AS jsonb))
            """),
            {
                "booking_id": booking_id,
                "customer_id": payload.customer_id,
                "email": settings.reservation_email,
                "subject": f"New Room Reservation – {booking_reference}",
                "payload": json.dumps(email_payload, default=str),
            },
        )
        await db.commit()
        return {
            "success": True,
            "requestId": _request_id(request),
            "bookingReference": booking_reference,
            "status": "confirmed",
            "paymentStatus": "unpaid",
            "paymentMethod": "pay_at_hotel",
            "checkIn": payload.check_in_at,
            "checkOut": payload.check_out_at,
            "roomType": room_type_name,
            "roomNumbers": room_numbers,
            "rooms": payload.rooms,
            "guests": {"adults": payload.adults, "children": payload.children},
            "mealPlan": quote_data["ratePlan"]["meal_plan"],
            "quote": quote,
        }
    except HTTPException:
        await db.rollback()
        raise
    except IntegrityError as error:
        await db.rollback()
        replay = await _idempotent_booking_replay(
            db, request, key, request_snapshot, "room"
        )
        if replay is not None:
            return replay
        raise HTTPException(
            status_code=409,
            detail="The selected rooms were just reserved. Please check availability again.",
        ) from error
    except Exception as error:
        await db.rollback()
        raise _migration_required(error) from error


@router.post("/public/bookings", status_code=201)
async def create_public_booking(
    payload: PublicBookingPayload,
    db: Database,
    request: Request,
) -> dict[str, Any]:
    if payload.payment_method != "pay_at_hotel":
        raise HTTPException(status_code=422, detail="Only pay-at-hotel reservations are currently available.")
    adults = sum(room.adults for room in payload.rooms)
    children = sum(room.children for room in payload.rooms)
    if adults + children > 40:
        raise HTTPException(status_code=422, detail="A reservation can include up to 40 guests.")
    try:
        rate_result = await db.execute(
            text("""
                SELECT check_in_time, check_out_time
                FROM public.pns_room_rate_plans
                WHERE id = :rate_plan_id AND room_type_id = :room_type_id
            """),
            {"rate_plan_id": payload.rate_plan_id, "room_type_id": payload.room_type_id},
        )
        rate_plan = rate_result.mappings().first()
        if rate_plan is None:
            raise HTTPException(status_code=404, detail="The selected rate plan is unavailable.")
        timezone_value = get_hotel_timezone(get_settings().hotel_timezone)
        check_in_at = datetime.combine(
            payload.check_in,
            rate_plan["check_in_time"] or time(14, 0),
            tzinfo=timezone_value,
        )
        check_out_at = datetime.combine(
            payload.check_out,
            rate_plan["check_out_time"] or time(11, 0),
            tzinfo=timezone_value,
        )
        reservation = RoomReservationPayload(
            customer_id=payload.customer_id,
            customer_access_token=payload.customer_access_token,
            room_type_id=payload.room_type_id,
            rate_plan_id=payload.rate_plan_id,
            check_in_at=check_in_at,
            check_out_at=check_out_at,
            adults=adults,
            children=children,
            rooms=len(payload.rooms),
            guest_occupancies=payload.rooms,
            meal_plan=payload.meal_plan,
            expected_total=payload.expected_total,
        )
        return await create_public_room_reservation(
            payload=reservation,
            db=db,
            request=request,
            idempotency_key=payload.idempotency_key,
        )
    except HTTPException:
        await db.rollback()
        raise
    except Exception as error:
        await db.rollback()
        raise _migration_required(error) from error


async def _banquet_quote_data(
    db: AsyncSession,
    *,
    hall_id: UUID,
    rate_plan_id: UUID,
    package_id: UUID | None,
    event_start_at: datetime,
    event_end_at: datetime,
    expected_guests: int,
    lock_hall: bool = False,
) -> dict[str, Any]:
    lock_clause = " FOR UPDATE" if lock_hall else ""
    hall_result = await db.execute(text(f"""
        SELECT id, min_guests, max_guests, setup_buffer_minutes, cleanup_buffer_minutes
        FROM public.pns_banquet_halls
        WHERE id = :id AND is_active AND is_public{lock_clause}
    """), {"id": hall_id})
    hall = hall_result.mappings().first()
    if hall is None:
        raise HTTPException(status_code=404, detail="Banquet hall not found.")
    if expected_guests < hall["min_guests"] or expected_guests > hall["max_guests"]:
        raise HTTPException(status_code=422, detail="Guest count is outside this hall's limits.")

    tz_name = get_settings().hotel_timezone
    local_start = to_hotel_local(event_start_at, tz_name)
    local_end = to_hotel_local(event_end_at, tz_name)
    event_start_date = local_start.date()
    event_end_date = local_end.date()
    if local_end.time() == time(0, 0) and event_end_date > event_start_date:
        event_end_date -= timedelta(days=1)

    rate_result = await db.execute(text("""
        SELECT id, hall_id, package_id, name, pricing_model, base_price,
               per_person_price, extra_hour_price, decoration_charge, tax_percent
        FROM public.pns_banquet_rate_plans
        WHERE id = :rate_plan_id AND hall_id = :hall_id AND is_active
          AND (valid_dates IS NULL OR valid_dates @>
               daterange(:event_start_date, :event_end_date, '[]'))
    """), {
        "rate_plan_id": rate_plan_id,
        "hall_id": hall_id,
        "event_start_date": event_start_date,
        "event_end_date": event_end_date,
    })
    rate_plan = rate_result.mappings().first()
    if rate_plan is None:
        raise HTTPException(status_code=404, detail="No active banquet rate covers the selected date.")
    if package_id is not None:
        package_result = await db.execute(text("""
            SELECT id FROM public.pns_banquet_packages
            WHERE id = :package_id AND hall_id = :hall_id AND is_active
        """), {"package_id": package_id, "hall_id": hall_id})
        if package_result.first() is None or rate_plan["package_id"] != package_id:
            raise HTTPException(status_code=422, detail="The selected package does not match this rate.")
    elif rate_plan["package_id"] is not None:
        raise HTTPException(status_code=422, detail="This banquet rate requires its linked package.")

    reserved_start = event_start_at - timedelta(minutes=hall["setup_buffer_minutes"])
    reserved_end = event_end_at + timedelta(minutes=hall["cleanup_buffer_minutes"])
    conflict = await db.execute(text("""
        SELECT EXISTS (
          SELECT 1 FROM public.pns_banquet_reservations br
          WHERE br.hall_id = :hall_id
            AND br.status IN ('held', 'confirmed')
            AND (br.status <> 'held' OR br.hold_expires_at > now())
            AND br.reserved_during && tstzrange(:reserved_start, :reserved_end, '[)')
        ) OR EXISTS (
          SELECT 1 FROM public.pns_banquet_blocks bb
          WHERE bb.hall_id = :hall_id AND bb.status = 'active'
            AND bb.blocked_during && tstzrange(:reserved_start, :reserved_end, '[)')
        )
    """), {
        "hall_id": hall_id,
        "reserved_start": reserved_start,
        "reserved_end": reserved_end,
    })
    if conflict.scalar_one():
        raise HTTPException(status_code=409, detail="The hall is not available for the selected time.")

    try:
        quote = calculate_banquet_quote(
            rate_plan=dict(rate_plan),
            start_at=event_start_at,
            end_at=event_end_at,
            guests=expected_guests,
        )
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    return {
        "hall": dict(hall),
        "ratePlan": dict(rate_plan),
        "reservedStart": reserved_start,
        "reservedEnd": reserved_end,
        "quote": quote,
    }


@router.get("/public/banquet-availability")
async def public_banquet_availability(
    db: Database,
    request: Request,
    hall_id: UUID,
    event_start_at: datetime,
    event_end_at: datetime,
    expected_guests: int = Query(ge=1, le=10000),
) -> dict[str, Any]:
    if (
        event_start_at.tzinfo is None
        or event_end_at.tzinfo is None
        or event_end_at <= event_start_at
    ):
        raise HTTPException(status_code=422, detail="Provide valid timezone-aware event times.")
    try:
        hall_result = await db.execute(text("""
            SELECT min_guests, max_guests, setup_buffer_minutes, cleanup_buffer_minutes
            FROM public.pns_banquet_halls
            WHERE id = :id AND is_active AND is_public
        """), {"id": hall_id})
        hall = hall_result.mappings().first()
        if hall is None:
            raise HTTPException(status_code=404, detail="Banquet hall not found.")
        if expected_guests < hall["min_guests"] or expected_guests > hall["max_guests"]:
            raise HTTPException(status_code=422, detail="Guest count is outside this hall's limits.")
        reserved_start = event_start_at - timedelta(minutes=hall["setup_buffer_minutes"])
        reserved_end = event_end_at + timedelta(minutes=hall["cleanup_buffer_minutes"])
        result = await db.execute(text("""
            SELECT NOT (
              EXISTS (
                SELECT 1 FROM public.pns_banquet_reservations br
                WHERE br.hall_id = :hall_id
                  AND br.status IN ('held', 'confirmed')
                  AND (br.status <> 'held' OR br.hold_expires_at > now())
                  AND br.reserved_during && tstzrange(:reserved_start, :reserved_end, '[)')
              )
              OR EXISTS (
                SELECT 1 FROM public.pns_banquet_blocks bb
                WHERE bb.hall_id = :hall_id AND bb.status = 'active'
                  AND bb.blocked_during && tstzrange(:reserved_start, :reserved_end, '[)')
              )
            )
        """), {
            "hall_id": hall_id,
            "reserved_start": reserved_start,
            "reserved_end": reserved_end,
        })
        return {
            "success": True,
            "requestId": _request_id(request),
            "available": bool(result.scalar_one()),
        }
    except HTTPException:
        raise
    except Exception as error:
        raise _migration_required(error) from error


@router.post("/public/banquet-quote")
async def public_banquet_quote(
    payload: BanquetEnquiryPayload,
    db: Database,
    request: Request,
) -> dict[str, Any]:
    await _enforce_rate_limit(
        request, public_quote_rate_limiter, "Too many quote requests. Please try again shortly."
    )
    try:
        data = await _banquet_quote_data(
            db,
            hall_id=payload.hall_id,
            rate_plan_id=payload.rate_plan_id,
            package_id=payload.package_id,
            event_start_at=payload.event_start_at,
            event_end_at=payload.event_end_at,
            expected_guests=payload.expected_guests,
            lock_hall=False,
        )
        return {
            "success": True,
            "requestId": _request_id(request),
            "quote": data["quote"],
        }
    except HTTPException:
        raise
    except Exception as error:
        raise _migration_required(error) from error


@router.post("/public/banquet-enquiries", status_code=201)
async def create_banquet_enquiry(
    payload: BanquetEnquiryPayload,
    db: Database,
    request: Request,
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> dict[str, Any]:
    await _enforce_rate_limit(
        request,
        public_booking_rate_limiter,
        "Too many enquiry attempts. Please wait a few minutes and try again.",
    )
    key = _resolve_idempotency_key(idempotency_key)
    request_snapshot = payload.model_dump(mode="json")
    hold_expires_at = datetime.now(timezone.utc) + timedelta(hours=2)
    try:
        replay = await _idempotent_booking_replay(db, request, key, request_snapshot, "banquet")
        if replay is not None:
            return replay

        await _expire_holds_for_type(db, "banquet")
        data = await _banquet_quote_data(
            db,
            hall_id=payload.hall_id,
            rate_plan_id=payload.rate_plan_id,
            package_id=payload.package_id,
            event_start_at=payload.event_start_at,
            event_end_at=payload.event_end_at,
            expected_guests=payload.expected_guests,
            lock_hall=True,
        )
        quote = data["quote"]
        customer_id = await find_or_create_customer(
            db,
            full_name=payload.full_name,
            email=payload.email,
            phone=payload.phone,
        )
        await db.execute(
            text("""
                INSERT INTO public.pns_customer_consents
                  (customer_id, consent_type, consent_given, policy_version)
                SELECT :customer_id, 'personal_data_processing', true, :policy_version
                WHERE NOT EXISTS (
                  SELECT 1 FROM public.pns_customer_consents
                  WHERE customer_id = :customer_id
                    AND consent_type = 'personal_data_processing'
                    AND policy_version = :policy_version
                    AND consent_given AND withdrawn_at IS NULL
                )
            """),
            {
                "customer_id": customer_id,
                "policy_version": get_settings().privacy_policy_version,
            },
        )
        booking_reference = f"PNS-{uuid4().hex[:12].upper()}"
        booking = await db.execute(text("""
            INSERT INTO public.pns_bookings
              (booking_reference, customer_id, booking_type, status, currency,
               subtotal, tax_total, total, pricing_snapshot, idempotency_key)
            VALUES
              (:reference, :customer_id, 'banquet', 'held', 'INR',
               :subtotal, :tax, :total, CAST(:snapshot AS jsonb), :key)
            RETURNING id
        """), {
            "reference": booking_reference,
            "customer_id": customer_id,
            "subtotal": quote["breakdown"]["subtotal"],
            "tax": quote["breakdown"]["tax"],
            "total": quote["total"],
            "snapshot": json.dumps(
                {"request": request_snapshot, "quote": quote, "notes": payload.notes},
                default=str,
            ),
            "key": key,
        })
        booking_id = booking.scalar_one()
        await db.execute(text("""
            INSERT INTO public.pns_banquet_reservations
              (booking_id, hall_id, package_id, rate_plan_id,
               event_start_at, event_end_at, reserved_during, expected_guests,
               status, hold_expires_at, price_snapshot)
            VALUES
              (:booking_id, :hall_id, :package_id, :rate_plan_id,
               :event_start_at, :event_end_at, tstzrange(:reserved_start, :reserved_end, '[)'),
               :expected_guests, 'held', :hold_expires_at, CAST(:snapshot AS jsonb))
        """), {
            "booking_id": booking_id,
            "hall_id": payload.hall_id,
            "package_id": payload.package_id,
            "rate_plan_id": payload.rate_plan_id,
            "event_start_at": payload.event_start_at,
            "event_end_at": payload.event_end_at,
            "reserved_start": data["reservedStart"],
            "reserved_end": data["reservedEnd"],
            "expected_guests": payload.expected_guests,
            "hold_expires_at": hold_expires_at,
            "snapshot": json.dumps(quote, default=str),
        })
        await db.execute(text("""
            INSERT INTO public.pns_booking_holds
              (booking_id, status, expires_at, idempotency_key)
            VALUES (:booking_id, 'active', :expires_at, :key)
        """), {"booking_id": booking_id, "expires_at": hold_expires_at, "key": key})
        await db.commit()
        return {
            "success": True,
            "requestId": _request_id(request),
            "bookingReference": booking_reference,
            "status": "held",
            "holdExpiresAt": hold_expires_at,
            "quote": quote,
        }
    except HTTPException:
        await db.rollback()
        raise
    except IntegrityError as error:
        await db.rollback()
        replay = await _idempotent_booking_replay(
            db, request, key, request_snapshot, "banquet"
        )
        if replay is not None:
            return replay
        raise HTTPException(
            status_code=409,
            detail="This hall or event time was just booked. Please check availability again.",
        ) from error
    except Exception as error:
        await db.rollback()
        raise _migration_required(error) from error


@router.get("/admin/overview")
async def room_overview(
    db: Database,
    request: Request,
) -> dict[str, Any]:
    actor = await _require_any_permission(request, db, ("rooms.read", "banquet.read"))
    can_read_rooms = "rooms.read" in actor.permissions
    can_read_banquet = "banquet.read" in actor.permissions
    try:
        overview: dict[str, Any] = {}
        if can_read_rooms:
            room_res = await db.execute(text("""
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
                         AND (rr.status <> 'held' OR rr.hold_expires_at > now())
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
                  (SELECT count(*) FROM public.pns_rooms r
                   WHERE EXISTS (
                     SELECT 1 FROM public.pns_room_blocks rb
                     WHERE rb.room_id = r.id AND rb.status = 'active'
                       AND rb.blocked_during @> now()
                   )) AS blocked_rooms,
                  (SELECT count(*) FROM public.pns_bookings b
                   WHERE b.booking_type='room'
                     AND (
                       b.status IN ('confirmed','pending_payment')
                       OR (b.status = 'held' AND EXISTS (
                         SELECT 1 FROM public.pns_booking_holds h
                         WHERE h.booking_id = b.id AND h.status = 'active' AND h.expires_at > now()
                       ))
                     )) AS active_reservations,
                  (SELECT count(*) FROM public.pns_booking_rooms br
                   JOIN public.pns_bookings b ON b.id=br.booking_id
                   WHERE b.booking_type='room' AND b.status IN ('confirmed','pending_payment')
                     AND br.check_in_at >= now()) AS upcoming_check_ins,
                  (SELECT count(*) FROM public.pns_booking_rooms br
                   JOIN public.pns_bookings b ON b.id=br.booking_id
                   WHERE b.booking_type='room' AND b.status IN ('confirmed','pending_payment')
                     AND br.check_out_at >= now()) AS upcoming_check_outs
            """))
            overview.update(dict(room_res.mappings().one()))
        if can_read_banquet:
            banquet_res = await db.execute(text("""
                SELECT
                  (SELECT count(*) FROM public.pns_banquet_halls) AS halls,
                  (SELECT count(*) FROM public.pns_banquet_halls WHERE is_active) AS active_halls,
                  (SELECT count(*) FROM public.pns_banquet_reservations
                   WHERE status='confirmed' AND event_start_at >= now()) AS upcoming_events
            """))
            overview.update(dict(banquet_res.mappings().one()))
        return {"success": True, "requestId": _request_id(request), "overview": overview}
    except Exception as error:
        raise _migration_required(error) from error


@router.get("/admin/room-types")
async def list_room_types(
    db: Database,
    request: Request,
    _: Annotated[AdminContext, Depends(require_permission("rooms.read"))],
    search: str | None = Query(default=None, max_length=120),
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=200),
) -> dict[str, Any]:
    escaped_search = escape_ilike(search.strip()) if search and search.strip() else ""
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
                      AND (rr.status <> 'held' OR rr.hold_expires_at > now())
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
            WHERE (:search = '' OR rt.name ILIKE '%' || :search || '%' ESCAPE '\\' OR rt.description ILIKE '%' || :search || '%' ESCAPE '\\')
            GROUP BY rt.id
            ORDER BY rt.display_order, rt.name
            OFFSET :offset LIMIT :limit
        """
        result = await db.execute(
            text(query),
            {"search": escaped_search, "offset": offset, "limit": limit},
        )
        rows = result.mappings().all()
        count = await db.execute(text("""
            SELECT count(*) AS total FROM public.pns_room_types rt
            WHERE (:search = '' OR rt.name ILIKE '%' || :search || '%' ESCAPE '\\' OR rt.description ILIKE '%' || :search || '%' ESCAPE '\\')
        """), {"search": escaped_search})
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
        ensure_entity_image_folder("rooms", str(row["name"]))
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
    raw_updates = payload.model_dump(exclude_unset=True)
    updates = {k: raw_updates[k] for k in RoomTypePatch.model_fields if k in raw_updates}
    if not updates:
        raise HTTPException(status_code=400, detail="No supported fields were provided.")
    assignments = ", ".join(
        f"{key} = :{key}" for key in RoomTypePatch.model_fields if key in updates
    )
    updates["id"] = room_type_id
    updates["updated_at"] = datetime.now(timezone.utc)
    try:
        if updates.get("is_active") is False:
            active_res = await db.execute(text("""
                SELECT EXISTS (
                  SELECT 1 FROM public.pns_room_reservations rr
                  JOIN public.pns_booking_rooms br ON br.id = rr.booking_room_id
                  WHERE br.room_type_id = :id
                    AND rr.status IN ('held', 'confirmed', 'checked_in')
                    AND (rr.status <> 'held' OR rr.hold_expires_at > now())
                    AND upper(rr.reserved_during) > now()
                )
            """), {"id": room_type_id})
            if active_res.scalar_one():
                await db.rollback()
                raise HTTPException(
                    status_code=409,
                    detail="This room type has active or upcoming reservations and cannot be deactivated.",
                )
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
        active_res = await db.execute(text("""
            SELECT EXISTS (
              SELECT 1 FROM public.pns_room_reservations rr
              JOIN public.pns_booking_rooms br ON br.id = rr.booking_room_id
              WHERE br.room_type_id = :id
                AND rr.status IN ('held', 'confirmed', 'checked_in')
                AND (rr.status <> 'held' OR rr.hold_expires_at > now())
                AND upper(rr.reserved_during) > now()
            )
        """), {"id": room_type_id})
        if active_res.scalar_one():
            await db.rollback()
            raise HTTPException(
                status_code=409,
                detail="This room type has active or upcoming reservations and cannot be archived.",
            )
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


@router.delete("/admin/room-types/{room_type_id}")
async def delete_room_type(
    room_type_id: UUID,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("rooms.archive"))],
) -> dict[str, Any]:
    try:
        exists = await db.execute(text(
            "SELECT name FROM public.pns_room_types WHERE id = :id FOR UPDATE"
        ), {"id": room_type_id})
        room_type = exists.mappings().first()
        if room_type is None:
            raise HTTPException(status_code=404, detail="Room type not found.")

        dependencies = await db.execute(text("""
            SELECT
              EXISTS (SELECT 1 FROM public.pns_rooms WHERE room_type_id = :id)
              OR EXISTS (SELECT 1 FROM public.pns_room_type_specifications WHERE room_type_id = :id)
              OR EXISTS (SELECT 1 FROM public.pns_room_type_amenities WHERE room_type_id = :id)
              OR EXISTS (SELECT 1 FROM public.pns_room_rate_plans WHERE room_type_id = :id)
              OR EXISTS (SELECT 1 FROM public.pns_booking_rooms WHERE room_type_id = :id)
              OR EXISTS (SELECT 1 FROM public.pns_room_blocks WHERE room_type_id = :id)
        """), {"id": room_type_id})
        if dependencies.scalar_one():
            raise HTTPException(
                status_code=409,
                detail="This room type has related inventory or booking data and cannot be deleted. Its room images and image folder are removed when deletion succeeds.",
            )

        await db.execute(text(
            "DELETE FROM public.pns_room_types WHERE id = :id"
        ), {"id": room_type_id})
        await write_audit_event(
            db, actor.user["id"], "hotel.room_type.delete", "room_type",
            str(room_type_id), "success", _request_id(request)
        )
        await db.commit()
        try:
            delete_entity_image_folder("rooms", str(room_type["name"]))
        except OSError:
            logger.exception("Could not remove the deleted room type image folder (id=%s).", room_type_id)
        return {
            "success": True,
            "requestId": _request_id(request),
            "item": {"id": str(room_type_id), "name": room_type["name"]},
        }
    except HTTPException:
        await db.rollback()
        raise
    except IntegrityError as error:
        await db.rollback()
        raise HTTPException(
            status_code=409,
            detail="This room type has related hotel data and cannot be deleted. Archive it instead.",
        ) from error
    except Exception as error:
        await db.rollback()
        raise _migration_required(error) from error


@router.get("/admin/physical-rooms")
async def list_physical_rooms(
    db: Database,
    request: Request,
    search: str | None = Query(default=None, max_length=120),
    room_type_id: UUID | None = Query(default=None),
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=200),
) -> dict[str, Any]:
    await _require_any_permission(request, db, ("rooms.read", "rooms.inventory.manage"))
    escaped_search = escape_ilike(search.strip()) if search and search.strip() else ""
    filters = """
        (:search = '' OR r.room_number ILIKE '%' || :search || '%' ESCAPE '\\'
         OR COALESCE(r.floor, '') ILIKE '%' || :search || '%' ESCAPE '\\'
         OR rt.name ILIKE '%' || :search || '%' ESCAPE '\\')
        AND (CAST(:room_type_id AS uuid) IS NULL OR r.room_type_id = CAST(:room_type_id AS uuid))
    """
    params = {
        "search": escaped_search,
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
                    AND (rr.status <> 'held' OR rr.hold_expires_at > now())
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
        rt_check = await db.execute(
            text("SELECT is_active FROM public.pns_room_types WHERE id = :id"),
            {"id": payload.room_type_id},
        )
        rt_row = rt_check.mappings().first()
        if rt_row is None:
            raise HTTPException(status_code=404, detail="Selected room type not found.")
        if payload.is_active and not rt_row["is_active"]:
            raise HTTPException(
                status_code=409,
                detail="Cannot add an active physical room to an archived room type.",
            )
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
    except HTTPException:
        await db.rollback()
        raise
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
    raw_updates = payload.model_dump(exclude_unset=True)
    updates = {k: raw_updates[k] for k in PhysicalRoomPatch.model_fields if k in raw_updates}
    if not updates:
        raise HTTPException(status_code=400, detail="No supported fields were provided.")
    if updates.get("operational_status") == "retired" and updates.get("is_active") is True:
        raise HTTPException(
            status_code=422,
            detail="A retired physical room cannot remain active in inventory.",
        )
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
                    AND (status <> 'held' OR hold_expires_at > now())
                    AND upper(reserved_during) > now()
                )
            """), {"id": room_id})
            if active_bookings.scalar_one():
                await db.rollback()
                raise HTTPException(
                    status_code=409,
                    detail="This room has an active or upcoming reservation and cannot be removed from inventory.",
                )

        assignments = ", ".join(
            f"{key} = :{key}" for key in PhysicalRoomPatch.model_fields if key in updates
        )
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
                AND (status <> 'held' OR hold_expires_at > now())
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


@router.get("/admin/room-reservations")
async def list_room_reservations(
    db: Database,
    request: Request,
    _: Annotated[AdminContext, Depends(require_permission("rooms.reservations.read"))],
    status: RoomReservationStatusFilter | None = Query(default=None),
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=200),
) -> dict[str, Any]:
    try:
        params = {"status": status, "offset": offset, "limit": limit}
        result = await db.execute(text("""
            SELECT rr.id AS reservation_id, rr.status AS reservation_status,
                   lower(rr.reserved_during) AS reserved_start_at,
                   upper(rr.reserved_during) AS reserved_end_at,
                   rr.hold_expires_at, b.id AS booking_id,
                   b.booking_reference, b.status AS booking_status, b.total, b.currency,
                   b.payment_status, b.payment_method,
                   (SELECT CASE
                     WHEN count(*) = 0 THEN 'not_queued'
                     WHEN bool_and(e.status = 'sent') THEN 'sent'
                     WHEN bool_or(e.status = 'failed') THEN 'failed'
                     ELSE 'pending'
                   END
                    FROM public.pns_booking_email_outbox e
                    WHERE e.booking_id = b.id
                      AND e.email_type IN ('booking_confirmation', 'hotel_notification')) AS email_status,
                   c.full_name, c.email, c.phone, r.room_number, rt.name AS room_type_name,
                   br.check_in_at, br.check_out_at, br.adults, br.children
            FROM public.pns_room_reservations rr
            JOIN public.pns_booking_rooms br ON br.id = rr.booking_room_id
            JOIN public.pns_bookings b ON b.id = br.booking_id
            JOIN public.pns_customers c ON c.id = b.customer_id
            JOIN public.pns_rooms r ON r.id = rr.room_id
            JOIN public.pns_room_types rt ON rt.id = br.room_type_id
            WHERE b.booking_type = 'room'
              AND (:status IS NULL OR b.status = :status OR rr.status = :status)
            ORDER BY br.check_in_at DESC, b.created_at DESC
            OFFSET :offset LIMIT :limit
        """), params)
        count = await db.execute(text("""
            SELECT count(*) FROM public.pns_room_reservations rr
            JOIN public.pns_booking_rooms br ON br.id = rr.booking_room_id
            JOIN public.pns_bookings b ON b.id = br.booking_id
            WHERE b.booking_type = 'room'
              AND (:status IS NULL OR b.status = :status OR rr.status = :status)
        """), {"status": status})
        return {
            "success": True,
            "requestId": _request_id(request),
            "items": [_serialize_row(row) for row in result.mappings().all()],
            "total": count.scalar_one(),
        }
    except Exception as error:
        raise _migration_required(error) from error


@router.get("/admin/room-calendar")
async def list_room_calendar(
    db: Database,
    request: Request,
    _: Annotated[AdminContext, Depends(require_permission("rooms.inventory.manage"))],
    start_at: datetime,
    end_at: datetime,
    room_id: UUID | None = Query(default=None),
) -> dict[str, Any]:
    if start_at.tzinfo is None or end_at.tzinfo is None or end_at <= start_at:
        raise HTTPException(status_code=422, detail="Provide a valid timezone-aware calendar range.")
    try:
        rooms_result = await db.execute(text("""
            SELECT r.id, r.room_number, r.room_type_id, rt.name AS room_type_name,
                   r.floor, r.operational_status, r.housekeeping_status,
                   r.maintenance_notes, r.is_active
            FROM public.pns_rooms r
            JOIN public.pns_room_types rt ON rt.id = r.room_type_id
            WHERE :room_id IS NULL OR r.id = :room_id
            ORDER BY r.room_number
        """), {"room_id": room_id})
        events_result = await db.execute(text("""
            SELECT 'reservation' AS entry_type, rr.id, rr.room_id, r.room_number,
                   rt.name AS room_type_name,
                   lower(rr.reserved_during) AS start_at,
                   upper(rr.reserved_during) AS end_at,
                   rr.status, b.booking_reference AS label,
                   br.adults, br.children
            FROM public.pns_room_reservations rr
            JOIN public.pns_booking_rooms br ON br.id = rr.booking_room_id
            JOIN public.pns_bookings b ON b.id = br.booking_id
            JOIN public.pns_rooms r ON r.id = rr.room_id
            JOIN public.pns_room_types rt ON rt.id = br.room_type_id
            WHERE rr.reserved_during && tstzrange(:start_at, :end_at, '[)')
              AND (rr.status IN ('confirmed', 'checked_in', 'checked_out')
                   OR (rr.status = 'held' AND rr.hold_expires_at > now()))
              AND (:room_id IS NULL OR rr.room_id = :room_id)
            UNION ALL
            SELECT 'block' AS entry_type, rb.id, rb.room_id, r.room_number,
                   rt.name AS room_type_name,
                   lower(rb.blocked_during) AS start_at,
                   upper(rb.blocked_during) AS end_at,
                   rb.status, rb.reason AS label, NULL::integer AS adults,
                   NULL::integer AS children
            FROM public.pns_room_blocks rb
            JOIN public.pns_rooms r ON r.id = rb.room_id
            JOIN public.pns_room_types rt ON rt.id = r.room_type_id
            WHERE rb.blocked_during && tstzrange(:start_at, :end_at, '[)')
              AND rb.status = 'active'
              AND (:room_id IS NULL OR rb.room_id = :room_id)
            UNION ALL
            SELECT 'maintenance' AS entry_type, r.id, r.id AS room_id, r.room_number,
                   rt.name AS room_type_name, :start_at AS start_at, :end_at AS end_at,
                   r.operational_status AS status,
                   coalesce(nullif(r.maintenance_notes, ''), r.operational_status) AS label,
                   NULL::integer AS adults, NULL::integer AS children
            FROM public.pns_rooms r
            JOIN public.pns_room_types rt ON rt.id = r.room_type_id
            WHERE (r.operational_status <> 'active' OR NOT r.is_active)
              AND (:room_id IS NULL OR r.id = :room_id)
            ORDER BY start_at, room_number, entry_type
        """), {"start_at": start_at, "end_at": end_at, "room_id": room_id})
        return {
            "success": True,
            "requestId": _request_id(request),
            "rooms": [dict(row) for row in rooms_result.mappings().all()],
            "items": [_serialize_row(row) for row in events_result.mappings().all()],
        }
    except Exception as error:
        raise _migration_required(error) from error


@router.patch("/admin/room-reservations/{booking_id}")
async def update_room_reservation_status(
    booking_id: UUID,
    payload: ReservationStatusPayload,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("rooms.reservations.manage"))],
) -> dict[str, Any]:
    try:
        booking_result = await db.execute(text("""
            SELECT id, status FROM public.pns_bookings
            WHERE id = :id AND booking_type = 'room'
            FOR UPDATE
        """), {"id": booking_id})
        booking = booking_result.mappings().first()
        if booking is None:
            await db.rollback()
            raise HTTPException(status_code=404, detail="Room booking not found.")
        reservations = await db.execute(text("""
            SELECT rr.id, rr.room_id, rr.status, rr.hold_expires_at
            FROM public.pns_room_reservations rr
            JOIN public.pns_booking_rooms br ON br.id = rr.booking_room_id
            WHERE br.booking_id = :booking_id
            FOR UPDATE OF rr
        """), {"booking_id": booking_id})
        rows = reservations.mappings().all()
        if not rows:
            await db.rollback()
            raise HTTPException(status_code=409, detail="The booking has no physical room allocation.")
        row_statuses = {row["status"] for row in rows}
        effective_status = (
            "checked_in"
            if row_statuses == {"checked_in"}
            else "checked_out"
            if row_statuses == {"checked_out"}
            else booking["status"]
        )
        transitions = {
            "held": {"confirmed", "cancelled", "expired"},
            "confirmed": {"checked_in", "cancelled"},
            "checked_in": {"checked_out"},
        }
        if payload.status not in transitions.get(effective_status, set()):
            await db.rollback()
            raise HTTPException(
                status_code=409,
                detail=f"A booking in {effective_status} status cannot transition to {payload.status}.",
            )
        if payload.status == "confirmed" and any(
            row["status"] != "held"
            or row["hold_expires_at"] is None
            or row["hold_expires_at"] <= datetime.now(timezone.utc)
            for row in rows
        ):
            await db.rollback()
            raise HTTPException(status_code=409, detail="The room reservation hold has expired.")

        if payload.status == "checked_in":
            not_ready = await db.execute(text("""
                SELECT string_agg(DISTINCT r.room_number, ', ')
                FROM public.pns_room_reservations rr
                JOIN public.pns_booking_rooms br ON br.id = rr.booking_room_id
                JOIN public.pns_rooms r ON r.id = rr.room_id
                WHERE br.booking_id = :booking_id
                  AND (r.housekeeping_status NOT IN ('clean', 'inspected')
                       OR r.operational_status <> 'active' OR NOT r.is_active
                       OR (lower(rr.reserved_during) AT TIME ZONE :tz)::date
                          > (now() AT TIME ZONE :tz)::date)
            """), {"booking_id": booking_id, "tz": get_settings().hotel_timezone})
            rooms_not_ready = not_ready.scalar_one()
            if rooms_not_ready:
                await db.rollback()
                raise HTTPException(
                    status_code=409,
                    detail=f"Cannot check in yet. Room(s) not ready or arrival is later: {rooms_not_ready}.",
                )

        await db.execute(text("""
            UPDATE public.pns_room_reservations rr
            SET status = :status, updated_at = now()
            FROM public.pns_booking_rooms br
            WHERE rr.booking_room_id = br.id AND br.booking_id = :booking_id
        """), {"status": payload.status, "booking_id": booking_id})
        if payload.status == "checked_out":
            checked_out_room_ids = [row["room_id"] for row in rows]
            await db.execute(
                text("""
                    UPDATE public.pns_rooms
                    SET housekeeping_status = 'dirty', updated_at = now()
                    WHERE id = ANY(:room_ids)
                """),
                {"room_ids": checked_out_room_ids},
            )
        booking_status = (
            "confirmed" if payload.status == "checked_in"
            else "completed" if payload.status == "checked_out"
            else payload.status
        )
        await db.execute(text("""
            UPDATE public.pns_bookings SET status = :status, updated_at = now()
            WHERE id = :booking_id
        """), {"status": booking_status, "booking_id": booking_id})
        if payload.status in {"confirmed", "cancelled", "expired", "checked_out"}:
            hold_status = (
                "confirmed" if payload.status == "confirmed"
                else "cancelled" if payload.status == "cancelled"
                else "expired" if payload.status == "expired"
                else "confirmed"
            )
            await db.execute(text("""
                UPDATE public.pns_booking_holds
                SET status = :status, updated_at = now()
                WHERE booking_id = :booking_id AND status IN ('active', 'confirmed')
            """), {"status": hold_status, "booking_id": booking_id})
        await write_audit_event(
            db, actor.user["id"], "hotel.room_reservation.status", "booking",
            str(booking_id), "success", _request_id(request)
        )
        await db.commit()
        return {
            "success": True,
            "requestId": _request_id(request),
            "bookingId": str(booking_id),
            "status": booking_status,
            "reservationStatus": payload.status,
        }
    except HTTPException:
        raise
    except Exception as error:
        await db.rollback()
        raise _migration_required(error) from error


@router.get("/admin/room-blocks")
async def list_room_blocks(
    db: Database,
    request: Request,
    _: Annotated[AdminContext, Depends(require_permission("rooms.inventory.manage"))],
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=200),
) -> dict[str, Any]:
    try:
        result = await db.execute(text("""
            SELECT rb.id, rb.room_id, r.room_number, rt.name AS room_type_name,
                   lower(rb.blocked_during) AS block_start_at,
                   upper(rb.blocked_during) AS block_end_at,
                   rb.reason, rb.status, rb.created_at
            FROM public.pns_room_blocks rb
            JOIN public.pns_rooms r ON r.id = rb.room_id
            JOIN public.pns_room_types rt ON rt.id = r.room_type_id
            ORDER BY lower(rb.blocked_during) DESC
            OFFSET :offset LIMIT :limit
        """), {"offset": offset, "limit": limit})
        count = await db.execute(text("SELECT count(*) FROM public.pns_room_blocks"))
        return {
            "success": True,
            "requestId": _request_id(request),
            "items": [_serialize_row(row) for row in result.mappings().all()],
            "total": count.scalar_one(),
        }
    except Exception as error:
        raise _migration_required(error) from error


@router.post("/admin/room-blocks", status_code=201)
async def create_room_block(
    payload: RoomBlockPayload,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("rooms.inventory.manage"))],
) -> dict[str, Any]:
    try:
        room_result = await db.execute(text("""
            SELECT id FROM public.pns_rooms WHERE id = :id FOR UPDATE
        """), {"id": payload.room_id})
        if room_result.first() is None:
            await db.rollback()
            raise HTTPException(status_code=404, detail="Physical room not found.")
        conflict = await db.execute(text("""
            SELECT EXISTS (
              SELECT 1 FROM public.pns_room_reservations
              WHERE room_id = :room_id
                AND status IN ('held', 'confirmed', 'checked_in')
                AND (status <> 'held' OR hold_expires_at > now())
                AND reserved_during && tstzrange(:start_at, :end_at, '[)')
            ) OR EXISTS (
              SELECT 1 FROM public.pns_room_blocks
              WHERE room_id = :room_id AND status = 'active'
                AND blocked_during && tstzrange(:start_at, :end_at, '[)')
            )
        """), {
            "room_id": payload.room_id,
            "start_at": payload.start_at,
            "end_at": payload.end_at,
        })
        if conflict.scalar_one():
            await db.rollback()
            raise HTTPException(status_code=409, detail="The room has a conflicting booking or block.")
        result = await db.execute(text("""
            INSERT INTO public.pns_room_blocks
              (room_id, blocked_during, reason, created_by)
            VALUES
              (:room_id, tstzrange(:start_at, :end_at, '[)'), :reason, :created_by)
            RETURNING id, room_id, lower(blocked_during) AS block_start_at,
                      upper(blocked_during) AS block_end_at, reason, status
        """), {
            "room_id": payload.room_id,
            "start_at": payload.start_at,
            "end_at": payload.end_at,
            "reason": payload.reason,
            "created_by": actor.user["id"],
        })
        row = result.mappings().one()
        await write_audit_event(
            db, actor.user["id"], "hotel.room_block.create", "room_block",
            str(row["id"]), "success", _request_id(request)
        )
        await db.commit()
        return {"success": True, "requestId": _request_id(request), "item": _serialize_row(row)}
    except HTTPException:
        raise
    except IntegrityError as error:
        await db.rollback()
        raise HTTPException(status_code=409, detail="The room block conflicts with another operation.") from error
    except Exception as error:
        await db.rollback()
        raise _migration_required(error) from error


@router.post("/admin/room-blocks/{block_id}/cancel")
async def cancel_room_block(
    block_id: UUID,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("rooms.inventory.manage"))],
) -> dict[str, Any]:
    try:
        result = await db.execute(text("""
            UPDATE public.pns_room_blocks SET status = 'cancelled'
            WHERE id = :id AND status = 'active'
            RETURNING id, room_id, status
        """), {"id": block_id})
        row = result.mappings().first()
        if row is None:
            await db.rollback()
            raise HTTPException(status_code=404, detail="Active room block not found.")
        await write_audit_event(
            db, actor.user["id"], "hotel.room_block.cancel", "room_block",
            str(block_id), "success", _request_id(request)
        )
        await db.commit()
        return {"success": True, "requestId": _request_id(request), "item": dict(row)}
    except HTTPException:
        raise
    except Exception as error:
        await db.rollback()
        raise _migration_required(error) from error


@router.get("/admin/banquet-reservations")
async def list_banquet_reservations(
    db: Database,
    request: Request,
    _: Annotated[AdminContext, Depends(require_permission("banquet.reservations.read"))],
    status: BanquetReservationStatusFilter | None = Query(default=None),
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=200),
) -> dict[str, Any]:
    try:
        result = await db.execute(text("""
            SELECT br.id AS reservation_id, br.status AS reservation_status,
                   br.event_start_at, br.event_end_at,
                   lower(br.reserved_during) AS reserved_start_at,
                   upper(br.reserved_during) AS reserved_end_at,
                   br.expected_guests, br.hold_expires_at, b.id AS booking_id,
                   b.booking_reference, b.status AS booking_status, b.total, b.currency,
                   b.payment_status, b.payment_method,
                   b.pricing_snapshot -> 'request' ->> 'notes' AS notes,
                   COALESCE(b.pricing_snapshot -> 'request' -> 'additional_services', '[]'::jsonb) AS additional_services,
                   c.full_name, c.email, c.phone, h.name AS hall_name,
                   p.name AS package_name, br.price_snapshot
            FROM public.pns_banquet_reservations br
            JOIN public.pns_bookings b ON b.id = br.booking_id
            JOIN public.pns_customers c ON c.id = b.customer_id
            JOIN public.pns_banquet_halls h ON h.id = br.hall_id
            LEFT JOIN public.pns_banquet_packages p ON p.id = br.package_id
            WHERE b.booking_type = 'banquet'
              AND (:status IS NULL OR b.status = :status OR br.status = :status)
            ORDER BY br.event_start_at DESC
            OFFSET :offset LIMIT :limit
        """), {"status": status, "offset": offset, "limit": limit})
        count = await db.execute(text("""
            SELECT count(*) FROM public.pns_banquet_reservations br
            JOIN public.pns_bookings b ON b.id = br.booking_id
            WHERE b.booking_type = 'banquet'
              AND (:status IS NULL OR b.status = :status OR br.status = :status)
        """), {"status": status})
        return {
            "success": True,
            "requestId": _request_id(request),
            "items": [_serialize_row(row) for row in result.mappings().all()],
            "total": count.scalar_one(),
        }
    except Exception as error:
        raise _migration_required(error) from error


@router.patch("/admin/banquet-reservations/{booking_id}")
async def update_banquet_reservation_status(
    booking_id: UUID,
    payload: ReservationStatusPayload,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("banquet.reservations.manage"))],
) -> dict[str, Any]:
    try:
        booking_result = await db.execute(text("""
            SELECT id, status FROM public.pns_bookings
            WHERE id = :id AND booking_type = 'banquet'
            FOR UPDATE
        """), {"id": booking_id})
        booking = booking_result.mappings().first()
        if booking is None:
            await db.rollback()
            raise HTTPException(status_code=404, detail="Banquet booking not found.")
        transitions = {
            "held": {"confirmed", "cancelled", "expired"},
            "confirmed": {"cancelled", "completed"},
        }
        if payload.status not in transitions.get(booking["status"], set()):
            await db.rollback()
            raise HTTPException(
                status_code=409,
                detail=f"A booking in {booking['status']} status cannot transition to {payload.status}.",
            )
        reservations = await db.execute(text("""
            SELECT id, status, hold_expires_at
            FROM public.pns_banquet_reservations
            WHERE booking_id = :booking_id FOR UPDATE
        """), {"booking_id": booking_id})
        rows = reservations.mappings().all()
        if not rows:
            await db.rollback()
            raise HTTPException(status_code=409, detail="The booking has no banquet reservation.")
        if payload.status == "confirmed" and any(
            row["status"] != "held"
            or row["hold_expires_at"] is None
            or row["hold_expires_at"] <= datetime.now(timezone.utc)
            for row in rows
        ):
            await db.rollback()
            raise HTTPException(status_code=409, detail="The banquet enquiry hold has expired.")
        await db.execute(text("""
            UPDATE public.pns_banquet_reservations
            SET status = :status, updated_at = now()
            WHERE booking_id = :booking_id
        """), {"status": payload.status, "booking_id": booking_id})
        booking_status = payload.status
        await db.execute(text("""
            UPDATE public.pns_bookings SET status = :status, updated_at = now()
            WHERE id = :booking_id
        """), {"status": booking_status, "booking_id": booking_id})
        if payload.status in {"confirmed", "cancelled", "expired"}:
            hold_status = "confirmed" if payload.status == "confirmed" else payload.status
            await db.execute(text("""
                UPDATE public.pns_booking_holds
                SET status = :status, updated_at = now()
                WHERE booking_id = :booking_id AND status IN ('active', 'confirmed')
            """), {"status": hold_status, "booking_id": booking_id})
        await write_audit_event(
            db, actor.user["id"], "hotel.banquet_reservation.status", "booking",
            str(booking_id), "success", _request_id(request)
        )
        await db.commit()
        return {
            "success": True,
            "requestId": _request_id(request),
            "bookingId": str(booking_id),
            "status": booking_status,
        }
    except HTTPException:
        raise
    except Exception as error:
        await db.rollback()
        raise _migration_required(error) from error


@router.get("/admin/banquet-calendar")
async def list_banquet_calendar(
    db: Database,
    request: Request,
    _: Annotated[AdminContext, Depends(require_permission("banquet.reservations.read"))],
    start_at: datetime,
    end_at: datetime,
    hall_id: UUID | None = Query(default=None),
) -> dict[str, Any]:
    if start_at.tzinfo is None or end_at.tzinfo is None or end_at <= start_at:
        raise HTTPException(status_code=422, detail="Provide a valid timezone-aware calendar range.")
    try:
        result = await db.execute(text("""
            SELECT 'reservation' AS entry_type, br.id, br.hall_id, h.name AS hall_name,
                   br.event_start_at AS start_at, br.event_end_at AS end_at,
                   lower(br.reserved_during) AS blocked_start_at,
                   upper(br.reserved_during) AS blocked_end_at,
                   br.status, b.booking_reference AS label
            FROM public.pns_banquet_reservations br
            JOIN public.pns_banquet_halls h ON h.id = br.hall_id
            JOIN public.pns_bookings b ON b.id = br.booking_id
            WHERE br.reserved_during && tstzrange(:start_at, :end_at, '[)')
              AND br.status IN ('held', 'confirmed')
              AND (br.status <> 'held' OR br.hold_expires_at > now())
              AND (:hall_id IS NULL OR br.hall_id = :hall_id)
            UNION ALL
            SELECT 'block' AS entry_type, bb.id, bb.hall_id, h.name AS hall_name,
                   lower(bb.blocked_during) AS start_at, upper(bb.blocked_during) AS end_at,
                   lower(bb.blocked_during) AS blocked_start_at,
                   upper(bb.blocked_during) AS blocked_end_at,
                   bb.status, bb.reason AS label
            FROM public.pns_banquet_blocks bb
            JOIN public.pns_banquet_halls h ON h.id = bb.hall_id
            WHERE bb.blocked_during && tstzrange(:start_at, :end_at, '[)')
              AND bb.status = 'active'
              AND (:hall_id IS NULL OR bb.hall_id = :hall_id)
            ORDER BY start_at
        """), {"start_at": start_at, "end_at": end_at, "hall_id": hall_id})
        return {
            "success": True,
            "requestId": _request_id(request),
            "items": [_serialize_row(row) for row in result.mappings().all()],
        }
    except Exception as error:
        raise _migration_required(error) from error


@router.get("/admin/banquet-blocks")
async def list_banquet_blocks(
    db: Database,
    request: Request,
    _: Annotated[AdminContext, Depends(require_permission("banquet.availability.manage"))],
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=200),
) -> dict[str, Any]:
    try:
        result = await db.execute(text("""
            SELECT bb.id, bb.hall_id, h.name AS hall_name,
                   lower(bb.blocked_during) AS block_start_at,
                   upper(bb.blocked_during) AS block_end_at,
                   bb.reason, bb.status, bb.created_at
            FROM public.pns_banquet_blocks bb
            JOIN public.pns_banquet_halls h ON h.id = bb.hall_id
            ORDER BY lower(bb.blocked_during) DESC
            OFFSET :offset LIMIT :limit
        """), {"offset": offset, "limit": limit})
        count = await db.execute(text("SELECT count(*) FROM public.pns_banquet_blocks"))
        return {
            "success": True,
            "requestId": _request_id(request),
            "items": [_serialize_row(row) for row in result.mappings().all()],
            "total": count.scalar_one(),
        }
    except Exception as error:
        raise _migration_required(error) from error


@router.post("/admin/banquet-blocks", status_code=201)
async def create_banquet_block(
    payload: BanquetBlockPayload,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("banquet.availability.manage"))],
) -> dict[str, Any]:
    try:
        hall_result = await db.execute(text("""
            SELECT id FROM public.pns_banquet_halls WHERE id = :id FOR UPDATE
        """), {"id": payload.hall_id})
        if hall_result.first() is None:
            await db.rollback()
            raise HTTPException(status_code=404, detail="Banquet hall not found.")
        conflict = await db.execute(text("""
            SELECT EXISTS (
              SELECT 1 FROM public.pns_banquet_reservations
              WHERE hall_id = :hall_id AND status IN ('held', 'confirmed')
                AND (status <> 'held' OR hold_expires_at > now())
                AND reserved_during && tstzrange(:start_at, :end_at, '[)')
            ) OR EXISTS (
              SELECT 1 FROM public.pns_banquet_blocks
              WHERE hall_id = :hall_id AND status = 'active'
                AND blocked_during && tstzrange(:start_at, :end_at, '[)')
            )
        """), {
            "hall_id": payload.hall_id,
            "start_at": payload.start_at,
            "end_at": payload.end_at,
        })
        if conflict.scalar_one():
            await db.rollback()
            raise HTTPException(status_code=409, detail="The hall has a conflicting booking or block.")
        result = await db.execute(text("""
            INSERT INTO public.pns_banquet_blocks
              (hall_id, blocked_during, reason, created_by)
            VALUES
              (:hall_id, tstzrange(:start_at, :end_at, '[)'), :reason, :created_by)
            RETURNING id, hall_id, lower(blocked_during) AS block_start_at,
                      upper(blocked_during) AS block_end_at, reason, status
        """), {
            "hall_id": payload.hall_id,
            "start_at": payload.start_at,
            "end_at": payload.end_at,
            "reason": payload.reason,
            "created_by": actor.user["id"],
        })
        row = result.mappings().one()
        await write_audit_event(
            db, actor.user["id"], "hotel.banquet_block.create", "banquet_block",
            str(row["id"]), "success", _request_id(request)
        )
        await db.commit()
        return {"success": True, "requestId": _request_id(request), "item": _serialize_row(row)}
    except HTTPException:
        raise
    except IntegrityError as error:
        await db.rollback()
        raise HTTPException(status_code=409, detail="The banquet block conflicts with another operation.") from error
    except Exception as error:
        await db.rollback()
        raise _migration_required(error) from error


@router.post("/admin/banquet-blocks/{block_id}/cancel")
async def cancel_banquet_block(
    block_id: UUID,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("banquet.availability.manage"))],
) -> dict[str, Any]:
    try:
        result = await db.execute(text("""
            UPDATE public.pns_banquet_blocks SET status = 'cancelled'
            WHERE id = :id AND status = 'active'
            RETURNING id, hall_id, status
        """), {"id": block_id})
        row = result.mappings().first()
        if row is None:
            await db.rollback()
            raise HTTPException(status_code=404, detail="Active banquet block not found.")
        await write_audit_event(
            db, actor.user["id"], "hotel.banquet_block.cancel", "banquet_block",
            str(block_id), "success", _request_id(request)
        )
        await db.commit()
        return {"success": True, "requestId": _request_id(request), "item": dict(row)}
    except HTTPException:
        raise
    except Exception as error:
        await db.rollback()
        raise _migration_required(error) from error


@router.get("/admin/room-types/{room_type_id}/images")
async def list_room_type_images(
    room_type_id: UUID,
    db: Database,
    request: Request,
) -> dict[str, Any]:
    await _require_any_permission(request, db, ("rooms.read", "rooms.images.manage"))
    try:
        return await _list_hotel_images(
            db, request, owner_id=room_type_id,
            table="public.pns_room_images", owner_column="room_type_id",
        )
    except HTTPException:
        raise
    except Exception as error:
        raise _migration_required(error) from error


@router.post("/admin/room-types/{room_type_id}/images/upload", status_code=201)
async def upload_room_type_image(
    room_type_id: UUID,
    request: Request,
    db: Database,
    actor: Annotated[AdminContext, Depends(require_permission("rooms.images.manage"))],
    file: UploadFile = File(...),
    image_category: str = Form(default="gallery"),
    alt_text: str = Form(default="", max_length=500),
    display_order: int = Form(default=0, ge=0, le=10000),
    is_primary: bool = Form(default=False),
) -> dict[str, Any]:
    if image_category not in {"gallery", "reference"}:
        raise HTTPException(status_code=422, detail="Image category must be gallery or reference.")
    if file.content_type not in {
        "image/jpeg", "image/png", "image/webp", "image/gif", "image/tiff",
        "image/bmp", "image/avif", "image/x-ms-bmp",
    }:
        raise HTTPException(status_code=415, detail="Upload a supported image file.")
    try:
        data = await file.read(get_settings().max_upload_bytes + 1)
        return await _save_hotel_image(
            db, request, actor, owner_id=room_type_id,
            owner_table="pns_room_types", owner_column="room_type_id",
            image_table="pns_room_images", action="hotel.room_image.upload",
            data=data, filename=file.filename or "room-image",
            image_category=image_category, alt_text=alt_text,
            display_order=display_order, is_primary=is_primary,
        )
    except HTTPException:
        raise
    except Exception as error:
        raise _migration_required(error) from error


@router.post("/admin/room-types/{room_type_id}/images/url", status_code=201)
async def add_room_type_image_url(
    room_type_id: UUID,
    payload: HotelImageURLPayload,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("rooms.images.manage"))],
) -> dict[str, Any]:
    return await _save_hotel_image(
        db, request, actor, owner_id=room_type_id,
        owner_table="pns_room_types", owner_column="room_type_id",
        image_table="pns_room_images", action="hotel.room_image.add_url",
        image_url=str(payload.image_url), image_category=payload.image_category,
        alt_text=payload.alt_text, display_order=payload.display_order,
        is_primary=payload.is_primary,
    )


@router.patch("/admin/room-images/{image_id}")
async def patch_room_image(
    image_id: UUID,
    payload: HotelImagePatch,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("rooms.images.manage"))],
) -> dict[str, Any]:
    return await _patch_hotel_image(
        db, request, actor, image_id, payload,
        image_table="pns_room_images", owner_column="room_type_id",
        action="hotel.room_image.update",
    )


@router.delete("/admin/room-images/{image_id}")
async def delete_room_image(
    image_id: UUID,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("rooms.images.manage"))],
) -> dict[str, Any]:
    return await _delete_hotel_image(
        db, request, actor, image_id,
        image_table="pns_room_images", action="hotel.room_image.delete",
    )


@router.get("/admin/banquet-halls/{hall_id}/images")
async def list_banquet_hall_images(
    hall_id: UUID,
    db: Database,
    request: Request,
) -> dict[str, Any]:
    await _require_any_permission(request, db, ("banquet.read", "banquet.images.manage"))
    try:
        return await _list_hotel_images(
            db, request, owner_id=hall_id,
            table="public.pns_banquet_images", owner_column="hall_id",
        )
    except HTTPException:
        raise
    except Exception as error:
        raise _migration_required(error) from error


@router.post("/admin/banquet-halls/{hall_id}/images/upload", status_code=201)
async def upload_banquet_hall_image(
    hall_id: UUID,
    request: Request,
    db: Database,
    actor: Annotated[AdminContext, Depends(require_permission("banquet.images.manage"))],
    file: UploadFile = File(...),
    image_category: str = Form(default="gallery"),
    alt_text: str = Form(default="", max_length=500),
    display_order: int = Form(default=0, ge=0, le=10000),
    is_primary: bool = Form(default=False),
) -> dict[str, Any]:
    if image_category not in {"gallery", "reference"}:
        raise HTTPException(status_code=422, detail="Image category must be gallery or reference.")
    if file.content_type not in {
        "image/jpeg", "image/png", "image/webp", "image/gif", "image/tiff",
        "image/bmp", "image/avif", "image/x-ms-bmp",
    }:
        raise HTTPException(status_code=415, detail="Upload a supported image file.")
    try:
        data = await file.read(get_settings().max_upload_bytes + 1)
        return await _save_hotel_image(
            db, request, actor, owner_id=hall_id,
            owner_table="pns_banquet_halls", owner_column="hall_id",
            image_table="pns_banquet_images", action="hotel.banquet_image.upload",
            data=data, filename=file.filename or "banquet-image",
            image_category=image_category, alt_text=alt_text,
            display_order=display_order, is_primary=is_primary,
        )
    except HTTPException:
        raise
    except Exception as error:
        raise _migration_required(error) from error


@router.post("/admin/banquet-halls/{hall_id}/images/url", status_code=201)
async def add_banquet_hall_image_url(
    hall_id: UUID,
    payload: HotelImageURLPayload,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("banquet.images.manage"))],
) -> dict[str, Any]:
    return await _save_hotel_image(
        db, request, actor, owner_id=hall_id,
        owner_table="pns_banquet_halls", owner_column="hall_id",
        image_table="pns_banquet_images", action="hotel.banquet_image.add_url",
        image_url=str(payload.image_url), image_category=payload.image_category,
        alt_text=payload.alt_text, display_order=payload.display_order,
        is_primary=payload.is_primary,
    )


@router.patch("/admin/banquet-images/{image_id}")
async def patch_banquet_image(
    image_id: UUID,
    payload: HotelImagePatch,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("banquet.images.manage"))],
) -> dict[str, Any]:
    return await _patch_hotel_image(
        db, request, actor, image_id, payload,
        image_table="pns_banquet_images", owner_column="hall_id",
        action="hotel.banquet_image.update",
    )


@router.delete("/admin/banquet-images/{image_id}")
async def delete_banquet_image(
    image_id: UUID,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("banquet.images.manage"))],
) -> dict[str, Any]:
    return await _delete_hotel_image(
        db, request, actor, image_id,
        image_table="pns_banquet_images", action="hotel.banquet_image.delete",
    )


@router.get("/admin/banquet-halls")
async def list_banquet_halls(
    db: Database,
    request: Request,
    _: Annotated[AdminContext, Depends(require_permission("banquet.read"))],
    search: str | None = Query(default=None, max_length=120),
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=200),
) -> dict[str, Any]:
    escaped_search = escape_ilike(search.strip()) if search and search.strip() else ""
    try:
        result = await db.execute(text("""
            SELECT * FROM public.pns_banquet_halls
            WHERE (:search = '' OR name ILIKE '%' || :search || '%' ESCAPE '\\' OR description ILIKE '%' || :search || '%' ESCAPE '\\')
            ORDER BY display_order, name
            OFFSET :offset LIMIT :limit
        """), {"search": escaped_search, "offset": offset, "limit": limit})
        rows = result.mappings().all()
        count = await db.execute(text("""
            SELECT count(*) AS total FROM public.pns_banquet_halls
            WHERE (:search = '' OR name ILIKE '%' || :search || '%' ESCAPE '\\' OR description ILIKE '%' || :search || '%' ESCAPE '\\')
        """), {"search": escaped_search})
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
        ensure_entity_image_folder("banquet", str(row["name"]))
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
    raw_updates = payload.model_dump(exclude_unset=True)
    updates = {k: raw_updates[k] for k in BanquetHallPatch.model_fields if k in raw_updates}
    if not updates:
        raise HTTPException(status_code=400, detail="No supported fields were provided.")
    assignments = ", ".join(
        f"{key} = CAST(:{key} AS jsonb)" if key == "facilities" else f"{key} = :{key}"
        for key in BanquetHallPatch.model_fields
        if key in updates
    )
    if "facilities" in updates:
        updates["facilities"] = json.dumps(updates["facilities"])
    updates["id"] = hall_id
    updates["updated_at"] = datetime.now(timezone.utc)
    try:
        if updates.get("is_active") is False:
            active_res = await db.execute(text("""
                SELECT EXISTS (
                  SELECT 1 FROM public.pns_banquet_reservations
                  WHERE hall_id = :id
                    AND status IN ('held', 'confirmed')
                    AND (status <> 'held' OR hold_expires_at > now())
                    AND upper(reserved_during) > now()
                )
            """), {"id": hall_id})
            if active_res.scalar_one():
                await db.rollback()
                raise HTTPException(
                    status_code=409,
                    detail="This banquet hall has active or upcoming reservations and cannot be deactivated.",
                )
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
        active_res = await db.execute(text("""
            SELECT EXISTS (
              SELECT 1 FROM public.pns_banquet_reservations
              WHERE hall_id = :id
                AND status IN ('held', 'confirmed')
                AND (status <> 'held' OR hold_expires_at > now())
                AND upper(reserved_during) > now()
            )
        """), {"id": hall_id})
        if active_res.scalar_one():
            await db.rollback()
            raise HTTPException(
                status_code=409,
                detail="This banquet hall has active or upcoming reservations and cannot be archived.",
            )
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


@router.delete("/admin/banquet-halls/{hall_id}")
async def delete_banquet_hall(
    hall_id: UUID,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("banquet.archive"))],
) -> dict[str, Any]:
    try:
        result = await db.execute(
            text(
                "DELETE FROM public.pns_banquet_halls "
                "WHERE id = :id RETURNING id, name"
            ),
            {"id": hall_id},
        )
        hall = result.mappings().first()
        if hall is None:
            raise HTTPException(status_code=404, detail="Banquet hall not found.")
        await write_audit_event(
            db, actor.user["id"], "hotel.banquet_hall.delete", "banquet_hall",
            str(hall_id), "success", _request_id(request)
        )
        await db.commit()
        try:
            delete_entity_image_folder("banquet", str(hall["name"]))
        except OSError:
            logger.exception("Could not remove the deleted banquet image folder (id=%s).", hall_id)
        return {
            "success": True,
            "requestId": _request_id(request),
            "item": {"id": str(hall_id), "name": hall["name"]},
        }
    except HTTPException:
        await db.rollback()
        raise
    except IntegrityError as error:
        await db.rollback()
        raise HTTPException(
            status_code=409,
            detail="This banquet hall has related booking data and cannot be deleted. Archive it instead.",
        ) from error
    except Exception as error:
        await db.rollback()
        raise _migration_required(error) from error
