from __future__ import annotations

import json
import logging
import math
from datetime import date, datetime, timezone
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import ValidationError
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import _is_connectivity_error, get_db_session
from app.core.dependencies import AdminContext, require_permission
from app.core.exceptions import ServiceUnavailableError
from app.repositories.admin_repository import write_audit_event
from hotel_management.schemas.hotel_admin import (
    BanquetPackagePatch,
    BanquetPackagePayload,
    BanquetRatePlanPatch,
    BanquetRatePlanPayload,
    DailyRatePatch,
    DailyRatePayload,
    RoomRatePlanPatch,
    RoomRatePlanPayload,
    SpecificationAssignment,
    SpecificationPatch,
    SpecificationPayload,
)

router = APIRouter(prefix="/hotel/admin", tags=["hotel-admin"])
Database = Annotated[AsyncSession, Depends(get_db_session)]
logger = logging.getLogger("pns.api.hotel_admin_catalog")

_ROOM_SPEC_TABLE = "public.pns_room_specifications"
_ROOM_ASSIGNMENT_TABLE = "public.pns_room_type_specifications"
_BANQUET_SPEC_TABLE = "public.pns_banquet_specifications"
_BANQUET_ASSIGNMENT_TABLE = "public.pns_banquet_hall_specifications"
_ROOM_RATE_TABLE = "public.pns_room_rate_plans"
_BANQUET_RATE_TABLE = "public.pns_banquet_rate_plans"


def _request_id(request: Request) -> str:
    return getattr(request.state, "request_id", "unknown")


def _validation_message(error: ValidationError) -> str:
    errors = error.errors()
    if errors:
        return str(errors[0].get("msg") or "Invalid request payload.")
    return "Invalid request payload."


def _database_error(error: Exception) -> HTTPException:
    if isinstance(error, ServiceUnavailableError):
        return HTTPException(status_code=503, detail=str(error))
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
    logger.exception("Hotel admin catalog database operation failed.")
    return HTTPException(status_code=500, detail="Hotel database operation failed.")


async def _audit(
    db: AsyncSession,
    actor: AdminContext,
    request: Request,
    action: str,
    target_type: str,
    target_id: UUID | str,
) -> None:
    await write_audit_event(
        db,
        actor.user["id"],
        action,
        target_type,
        str(target_id),
        "success",
        _request_id(request),
    )


async def _ensure_exists(db: AsyncSession, table: str, item_id: UUID, label: str) -> None:
    result = await db.execute(text(f"SELECT 1 FROM {table} WHERE id = :id"), {"id": item_id})
    if result.first() is None:
        raise HTTPException(status_code=404, detail=f"{label} not found.")


async def _list_specifications(
    db: AsyncSession,
    request: Request,
    table: str,
    include_archived: bool,
) -> dict[str, Any]:
    result = await db.execute(
        text(f"""
            SELECT * FROM {table}
            WHERE (:include_archived OR NOT is_archived)
            ORDER BY display_order, name
        """),
        {"include_archived": include_archived},
    )
    return {
        "success": True,
        "requestId": _request_id(request),
        "items": [dict(row) for row in result.mappings().all()],
    }


async def _create_specification(
    db: AsyncSession,
    request: Request,
    actor: AdminContext,
    payload: SpecificationPayload,
    table: str,
    action: str,
    target_type: str,
) -> dict[str, Any]:
    try:
        result = await db.execute(
            text(f"""
                INSERT INTO {table} (name, value_type, display_order, is_archived)
                VALUES (:name, :value_type, :display_order, :is_archived)
                RETURNING *
            """),
            payload.model_dump(),
        )
        row = result.mappings().one()
        await _audit(db, actor, request, action, target_type, row["id"])
        await db.commit()
        return {"success": True, "requestId": _request_id(request), "item": dict(row)}
    except IntegrityError as error:
        await db.rollback()
        raise HTTPException(status_code=409, detail="A specification with that name already exists.") from error
    except Exception as error:
        await db.rollback()
        raise _database_error(error) from error


async def _patch_specification(
    db: AsyncSession,
    request: Request,
    actor: AdminContext,
    specification_id: UUID,
    payload: SpecificationPatch,
    table: str,
    action: str,
    target_type: str,
) -> dict[str, Any]:
    updates = payload.model_dump(exclude_unset=True)
    if not updates:
        raise HTTPException(status_code=400, detail="No supported fields were provided.")
    updates["id"] = specification_id
    updates["updated_at"] = datetime.now(timezone.utc)
    assignments = ", ".join(
        f"{key} = :{key}" for key in SpecificationPatch.model_fields if key in updates
    )
    try:
        current_result = await db.execute(
            text(f"SELECT value_type FROM {table} WHERE id = :id FOR UPDATE"),
            {"id": specification_id},
        )
        current_spec = current_result.mappings().first()
        if current_spec is None:
            await db.rollback()
            raise HTTPException(status_code=404, detail="Specification not found.")
        if (
            "value_type" in updates
            and updates["value_type"] != current_spec["value_type"]
        ):
            assignment_table = (
                _ROOM_ASSIGNMENT_TABLE
                if table == _ROOM_SPEC_TABLE
                else _BANQUET_ASSIGNMENT_TABLE
            )
            in_use = await db.execute(
                text(
                    f"SELECT EXISTS (SELECT 1 FROM {assignment_table} WHERE specification_id = :id)"
                ),
                {"id": specification_id},
            )
            if in_use.scalar_one():
                await db.rollback()
                raise HTTPException(
                    status_code=409,
                    detail="Cannot change specification type while assigned values exist.",
                )
        result = await db.execute(
            text(f"UPDATE {table} SET {assignments}, updated_at = :updated_at WHERE id = :id RETURNING *"),
            updates,
        )
        row = result.mappings().one()
        await _audit(db, actor, request, action, target_type, specification_id)
        await db.commit()
        return {"success": True, "requestId": _request_id(request), "item": dict(row)}
    except HTTPException:
        raise
    except IntegrityError as error:
        await db.rollback()
        raise HTTPException(status_code=409, detail="A specification with that name already exists.") from error
    except Exception as error:
        await db.rollback()
        raise _database_error(error) from error


async def _archive_specification(
    db: AsyncSession,
    request: Request,
    actor: AdminContext,
    specification_id: UUID,
    table: str,
    action: str,
    target_type: str,
) -> dict[str, Any]:
    try:
        result = await db.execute(
            text(f"""
                UPDATE {table}
                SET is_archived = true, updated_at = :updated_at
                WHERE id = :id RETURNING id, name, is_archived
            """),
            {"id": specification_id, "updated_at": datetime.now(timezone.utc)},
        )
        row = result.mappings().first()
        if row is None:
            await db.rollback()
            raise HTTPException(status_code=404, detail="Specification not found.")
        await _audit(db, actor, request, action, target_type, specification_id)
        await db.commit()
        return {"success": True, "requestId": _request_id(request), "item": dict(row)}
    except HTTPException:
        raise
    except Exception as error:
        await db.rollback()
        raise _database_error(error) from error


def _value_matches_type(value_type: str, value: Any) -> bool:
    if value_type == "text":
        return isinstance(value, str) and len(value) <= 2000
    if value_type == "number":
        return (
            isinstance(value, (int, float))
            and not isinstance(value, bool)
            and math.isfinite(value)
        )
    if value_type == "boolean":
        return isinstance(value, bool)
    try:
        encoded = json.dumps(value, allow_nan=False)
    except (TypeError, ValueError):
        return False
    return len(encoded.encode("utf-8")) <= 16_384


async def _list_assignments(
    db: AsyncSession,
    request: Request,
    owner_table: str,
    owner_id: UUID,
    assignment_table: str,
    specification_table: str,
    owner_column: str,
) -> dict[str, Any]:
    await _ensure_exists(db, owner_table, owner_id, "Room type" if owner_column == "room_type_id" else "Banquet hall")
    result = await db.execute(
        text(f"""
            SELECT s.id AS specification_id, s.name, s.value_type, s.display_order, a.value, a.updated_at
            FROM {assignment_table} AS a
            JOIN {specification_table} AS s
              ON s.id = a.specification_id
            WHERE a.{owner_column} = :owner_id
            ORDER BY s.display_order, s.name
        """),
        {"owner_id": owner_id},
    )
    return {
        "success": True,
        "requestId": _request_id(request),
        "items": [dict(row) for row in result.mappings().all()],
    }


async def _replace_assignments(
    db: AsyncSession,
    request: Request,
    actor: AdminContext,
    owner_id: UUID,
    payload: SpecificationAssignment,
    owner_table: str,
    assignment_table: str,
    specification_table: str,
    owner_column: str,
    action: str,
    target_type: str,
) -> dict[str, Any]:
    try:
        owner_label = "Room type" if owner_column == "room_type_id" else "Banquet hall"
        owner_lock = await db.execute(
            text(f"SELECT 1 FROM {owner_table} WHERE id = :id FOR UPDATE"),
            {"id": owner_id},
        )
        if owner_lock.first() is None:
            raise HTTPException(status_code=404, detail=f"{owner_label} not found.")
        spec_ids = list(payload.values)
        specs: dict[UUID, str] = {}
        if spec_ids:
            result = await db.execute(
                text(f"""
                    SELECT id, value_type FROM {specification_table}
                    WHERE id = ANY(CAST(:spec_ids AS uuid[])) AND NOT is_archived
                """),
                {"spec_ids": spec_ids},
            )
            specs = {row["id"]: row["value_type"] for row in result.mappings().all()}
            if len(specs) != len(spec_ids):
                raise HTTPException(
                    status_code=422,
                    detail="Assignments may only reference existing, active specifications.",
                )
            for spec_id, value in payload.values.items():
                if not _value_matches_type(specs[spec_id], value):
                    raise HTTPException(
                        status_code=422,
                        detail=f"The assigned value for specification {spec_id} must be a valid {specs[spec_id]}.",
                    )

        await db.execute(
            text(f"""
                DELETE FROM {assignment_table} AS a
                USING {specification_table} AS s
                WHERE a.specification_id = s.id
                  AND a.{owner_column} = :owner_id
                  AND NOT s.is_archived
            """),
            {"owner_id": owner_id},
        )
        values = [
            {
                "owner_id": owner_id,
                "specification_id": spec_id,
                "value": json.dumps(value, allow_nan=False),
            }
            for spec_id, value in payload.values.items()
        ]
        if values:
            await db.execute(
                text(f"""
                    INSERT INTO {assignment_table} ({owner_column}, specification_id, value)
                    VALUES (:owner_id, :specification_id, CAST(:value AS jsonb))
                """),
                values,
            )
        await _audit(db, actor, request, action, target_type, owner_id)
        await db.commit()
        return await _list_assignments(
            db, request, owner_table, owner_id, assignment_table, specification_table, owner_column
        )
    except HTTPException:
        await db.rollback()
        raise
    except IntegrityError as error:
        await db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Specification assignments conflicted with a concurrent update. Please retry.",
        ) from error
    except Exception as error:
        await db.rollback()
        raise _database_error(error) from error


def _rate_plan_projection(*, banquet: bool) -> str:
    if banquet:
        return """
            id, hall_id, package_id, name, pricing_model, base_price, per_person_price,
            extra_hour_price, decoration_charge, tax_percent,
            lower(valid_dates) AS valid_from, (upper(valid_dates) - 1) AS valid_to,
            is_active, created_at, updated_at
        """
    return """
        id, room_type_id, name, meal_plan, pricing_unit, booking_mode, base_price,
        extra_adult_price, extra_child_price, food_price_per_person, tax_percent, currency,
        check_in_time, check_out_time, base_adults, tax_mode, booking_policy,
        lower(valid_dates) AS valid_from, (upper(valid_dates) - 1) AS valid_to,
        is_active, created_at, updated_at
    """


async def _list_rate_plans(
    db: AsyncSession,
    request: Request,
    table: str,
    parent_column: str,
    parent_id: UUID | None,
    *,
    banquet: bool,
) -> dict[str, Any]:
    projection = _rate_plan_projection(banquet=banquet)
    result = await db.execute(
        text(f"""
            SELECT {projection} FROM {table}
            WHERE (CAST(:parent_id AS uuid) IS NULL OR {parent_column} = CAST(:parent_id AS uuid))
            ORDER BY name
        """),
        {"parent_id": parent_id},
    )
    return {
        "success": True,
        "requestId": _request_id(request),
        "items": [dict(row) for row in result.mappings().all()],
    }


async def _create_rate_plan(
    db: AsyncSession,
    request: Request,
    actor: AdminContext,
    payload: RoomRatePlanPayload | BanquetRatePlanPayload,
    table: str,
    action: str,
    target_type: str,
    *,
    banquet: bool,
) -> dict[str, Any]:
    values = payload.model_dump()
    valid_from = values.pop("valid_from")
    valid_to = values.pop("valid_to")
    columns = list(values)
    params = {**values, "valid_from": valid_from, "valid_to": valid_to}
    value_sql = ", ".join(f":{column}" for column in columns)
    columns_sql = ", ".join(columns)
    try:
        if banquet:
            await _ensure_exists(db, "public.pns_banquet_halls", values["hall_id"], "Banquet hall")
            await _validate_banquet_package(db, values["hall_id"], values.get("package_id"))
        else:
            await _ensure_exists(db, "public.pns_room_types", values["room_type_id"], "Room type")
        result = await db.execute(
            text(f"""
                INSERT INTO {table} ({columns_sql}, valid_dates)
                VALUES ({value_sql},
                    CASE WHEN :valid_from IS NULL AND :valid_to IS NULL THEN NULL
                         ELSE daterange(CAST(:valid_from AS date), CAST(:valid_to AS date), '[]') END)
                RETURNING {_rate_plan_projection(banquet=banquet)}
            """),
            params,
        )
        row = result.mappings().one()
        await _audit(db, actor, request, action, target_type, row["id"])
        await db.commit()
        return {"success": True, "requestId": _request_id(request), "item": dict(row)}
    except HTTPException:
        await db.rollback()
        raise
    except IntegrityError as error:
        await db.rollback()
        raise HTTPException(status_code=409, detail="The rate plan conflicts with an existing plan or parent.") from error
    except Exception as error:
        await db.rollback()
        raise _database_error(error) from error


async def _validate_banquet_package(
    db: AsyncSession,
    hall_id: UUID,
    package_id: UUID | None,
) -> None:
    if package_id is None:
        return
    result = await db.execute(
        text("SELECT hall_id, is_active FROM public.pns_banquet_packages WHERE id = :id"),
        {"id": package_id},
    )
    package = result.mappings().first()
    if package is None or package["hall_id"] != hall_id or not package["is_active"]:
        raise HTTPException(
            status_code=422,
            detail="The package must be active and belong to the selected banquet hall.",
        )


async def _patch_rate_plan(
    db: AsyncSession,
    request: Request,
    actor: AdminContext,
    rate_plan_id: UUID,
    payload: RoomRatePlanPatch | BanquetRatePlanPatch,
    table: str,
    action: str,
    target_type: str,
    *,
    banquet: bool,
) -> dict[str, Any]:
    allowed_fields = (
        BanquetRatePlanPatch.model_fields if banquet else RoomRatePlanPatch.model_fields
    )
    raw_updates = payload.model_dump(exclude_unset=True)
    updates = {k: raw_updates[k] for k in allowed_fields if k in raw_updates}
    if not updates:
        raise HTTPException(status_code=400, detail="No supported fields were provided.")
    projection = _rate_plan_projection(banquet=banquet)
    try:
        current_result = await db.execute(
            text(f"SELECT {projection} FROM {table} WHERE id = :id FOR UPDATE"),
            {"id": rate_plan_id},
        )
        current = current_result.mappings().first()
        if current is None:
            raise HTTPException(status_code=404, detail="Rate plan not found.")
        if banquet:
            target_hall_id = updates.get("hall_id", current["hall_id"])
            if target_hall_id != current["hall_id"]:
                used = await db.execute(
                    text("SELECT EXISTS (SELECT 1 FROM public.pns_banquet_reservations WHERE rate_plan_id = :id)"),
                    {"id": rate_plan_id},
                )
                if used.scalar_one():
                    raise HTTPException(
                        status_code=409,
                        detail="Cannot reassign a banquet rate plan referenced by reservations.",
                    )
            await _ensure_exists(
                db,
                "public.pns_banquet_halls",
                target_hall_id,
                "Banquet hall",
            )
            await _validate_banquet_package(
                db,
                target_hall_id,
                updates.get("package_id", current["package_id"]),
            )
            if updates.get("pricing_model", current["pricing_model"]) == "package" and updates.get(
                "package_id", current["package_id"]
            ) is None:
                raise HTTPException(status_code=422, detail="A package rate plan must reference a banquet package.")
        elif "room_type_id" in updates:
            if updates["room_type_id"] != current["room_type_id"]:
                used = await db.execute(
                    text("SELECT EXISTS (SELECT 1 FROM public.pns_booking_rooms WHERE rate_plan_id = :id)"),
                    {"id": rate_plan_id},
                )
                if used.scalar_one():
                    raise HTTPException(
                        status_code=409,
                        detail="Cannot reassign a room rate plan referenced by bookings.",
                    )
            await _ensure_exists(db, "public.pns_room_types", updates["room_type_id"], "Room type")

        valid_dates_changed = "valid_from" in updates or "valid_to" in updates
        if valid_dates_changed:
            valid_from = updates.pop("valid_from", current["valid_from"])
            valid_to = updates.pop("valid_to", current["valid_to"])
            if valid_from is not None and valid_to is not None and valid_to < valid_from:
                raise HTTPException(status_code=422, detail="The rate end date must be on or after the start date.")
            updates["valid_from"] = valid_from
            updates["valid_to"] = valid_to
        updates["id"] = rate_plan_id
        updates["updated_at"] = datetime.now(timezone.utc)
        assignments = [
            f"{key} = :{key}" for key in updates if key not in {"id", "updated_at", "valid_from", "valid_to"}
        ]
        if valid_dates_changed:
            assignments.append(
                """valid_dates = CASE WHEN :valid_from IS NULL AND :valid_to IS NULL THEN NULL
                    ELSE daterange(CAST(:valid_from AS date), CAST(:valid_to AS date), '[]') END"""
            )
        set_clause = ", ".join([*assignments, "updated_at = :updated_at"])
        result = await db.execute(
            text(f"UPDATE {table} SET {set_clause} WHERE id = :id RETURNING {projection}"),
            updates,
        )
        row = result.mappings().one()
        await _audit(db, actor, request, action, target_type, rate_plan_id)
        await db.commit()
        return {"success": True, "requestId": _request_id(request), "item": dict(row)}
    except HTTPException:
        await db.rollback()
        raise
    except IntegrityError as error:
        await db.rollback()
        raise HTTPException(status_code=409, detail="The rate plan conflicts with an existing plan or parent.") from error
    except Exception as error:
        await db.rollback()
        raise _database_error(error) from error


async def _archive_rate_plan(
    db: AsyncSession,
    request: Request,
    actor: AdminContext,
    rate_plan_id: UUID,
    table: str,
    action: str,
    target_type: str,
) -> dict[str, Any]:
    try:
        result = await db.execute(
            text(f"""
                UPDATE {table} SET is_active = false, updated_at = :updated_at
                WHERE id = :id RETURNING id, name, is_active
            """),
            {"id": rate_plan_id, "updated_at": datetime.now(timezone.utc)},
        )
        row = result.mappings().first()
        if row is None:
            await db.rollback()
            raise HTTPException(status_code=404, detail="Rate plan not found.")
        await _audit(db, actor, request, action, target_type, rate_plan_id)
        await db.commit()
        return {"success": True, "requestId": _request_id(request), "item": dict(row)}
    except HTTPException:
        raise
    except Exception as error:
        await db.rollback()
        raise _database_error(error) from error


@router.get("/room-specifications")
async def list_room_specifications(
    db: Database,
    request: Request,
    _: Annotated[AdminContext, Depends(require_permission("rooms.read"))],
    include_archived: bool = False,
) -> dict[str, Any]:
    try:
        return await _list_specifications(db, request, _ROOM_SPEC_TABLE, include_archived)
    except Exception as error:
        raise _database_error(error) from error


@router.post("/room-specifications", status_code=201)
async def create_room_specification(
    payload: SpecificationPayload,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("rooms.inventory.manage"))],
) -> dict[str, Any]:
    return await _create_specification(
        db, request, actor, payload, _ROOM_SPEC_TABLE, "hotel.room_specification.create", "room_specification"
    )


@router.patch("/room-specifications/{specification_id}")
async def patch_room_specification(
    specification_id: UUID,
    payload: SpecificationPatch,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("rooms.inventory.manage"))],
) -> dict[str, Any]:
    return await _patch_specification(
        db, request, actor, specification_id, payload, _ROOM_SPEC_TABLE,
        "hotel.room_specification.update", "room_specification"
    )


@router.post("/room-specifications/{specification_id}/archive")
async def archive_room_specification(
    specification_id: UUID,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("rooms.inventory.manage"))],
) -> dict[str, Any]:
    return await _archive_specification(
        db, request, actor, specification_id, _ROOM_SPEC_TABLE,
        "hotel.room_specification.archive", "room_specification"
    )


@router.get("/room-types/{room_type_id}/specifications")
async def list_room_type_specifications(
    room_type_id: UUID,
    db: Database,
    request: Request,
    _: Annotated[AdminContext, Depends(require_permission("rooms.read"))],
) -> dict[str, Any]:
    try:
        return await _list_assignments(
            db, request, "public.pns_room_types", room_type_id,
            _ROOM_ASSIGNMENT_TABLE, _ROOM_SPEC_TABLE, "room_type_id"
        )
    except HTTPException:
        raise
    except Exception as error:
        raise _database_error(error) from error


@router.put("/room-types/{room_type_id}/specifications")
async def replace_room_type_specifications(
    room_type_id: UUID,
    payload: SpecificationAssignment,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("rooms.inventory.manage"))],
) -> dict[str, Any]:
    return await _replace_assignments(
        db, request, actor, room_type_id, payload, "public.pns_room_types",
        _ROOM_ASSIGNMENT_TABLE, _ROOM_SPEC_TABLE, "room_type_id",
        "hotel.room_type_specifications.replace", "room_type"
    )


@router.get("/room-rate-plans")
async def list_room_rate_plans(
    db: Database,
    request: Request,
    _: Annotated[AdminContext, Depends(require_permission("rooms.read"))],
    room_type_id: UUID | None = None,
) -> dict[str, Any]:
    try:
        if room_type_id:
            await _ensure_exists(db, "public.pns_room_types", room_type_id, "Room type")
        return await _list_rate_plans(
            db, request, _ROOM_RATE_TABLE, "room_type_id", room_type_id, banquet=False
        )
    except HTTPException:
        raise
    except Exception as error:
        raise _database_error(error) from error


@router.post("/room-rate-plans", status_code=201)
async def create_room_rate_plan(
    payload: RoomRatePlanPayload,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("rooms.pricing.manage"))],
) -> dict[str, Any]:
    return await _create_rate_plan(
        db, request, actor, payload, _ROOM_RATE_TABLE, "hotel.room_rate_plan.create",
        "room_rate_plan", banquet=False
    )


@router.patch("/room-rate-plans/{rate_plan_id}")
async def patch_room_rate_plan(
    rate_plan_id: UUID,
    payload: RoomRatePlanPatch,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("rooms.pricing.manage"))],
) -> dict[str, Any]:
    return await _patch_rate_plan(
        db, request, actor, rate_plan_id, payload, _ROOM_RATE_TABLE,
        "hotel.room_rate_plan.update", "room_rate_plan", banquet=False
    )


@router.post("/room-rate-plans/{rate_plan_id}/archive")
async def archive_room_rate_plan(
    rate_plan_id: UUID,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("rooms.pricing.manage"))],
) -> dict[str, Any]:
    return await _archive_rate_plan(
        db, request, actor, rate_plan_id, _ROOM_RATE_TABLE,
        "hotel.room_rate_plan.archive", "room_rate_plan"
    )


@router.get("/room-rate-plans/{rate_plan_id}/daily-rates")
async def list_room_daily_rates(
    rate_plan_id: UUID,
    db: Database,
    request: Request,
    _: Annotated[AdminContext, Depends(require_permission("rooms.read"))],
    from_date: date | None = None,
    to_date: date | None = None,
) -> dict[str, Any]:
    if from_date and to_date and to_date < from_date:
        raise HTTPException(status_code=422, detail="to_date must be on or after from_date.")
    try:
        await _ensure_exists(db, _ROOM_RATE_TABLE, rate_plan_id, "Room rate plan")
        result = await db.execute(
            text("""
                SELECT * FROM public.pns_room_daily_rates
                WHERE rate_plan_id = :rate_plan_id
                  AND (CAST(:from_date AS date) IS NULL OR rate_date >= :from_date)
                  AND (CAST(:to_date AS date) IS NULL OR rate_date <= :to_date)
                ORDER BY rate_date, priority DESC
            """),
            {"rate_plan_id": rate_plan_id, "from_date": from_date, "to_date": to_date},
        )
        return {
            "success": True,
            "requestId": _request_id(request),
            "items": [dict(row) for row in result.mappings().all()],
        }
    except HTTPException:
        raise
    except Exception as error:
        raise _database_error(error) from error


@router.post("/room-rate-plans/{rate_plan_id}/daily-rates", status_code=201)
async def create_room_daily_rate(
    rate_plan_id: UUID,
    payload: DailyRatePayload,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("rooms.pricing.manage"))],
) -> dict[str, Any]:
    values = payload.model_dump()
    values.update(rate_plan_id=rate_plan_id, updated_by=actor.user["id"])
    try:
        await _ensure_exists(db, _ROOM_RATE_TABLE, rate_plan_id, "Room rate plan")
        result = await db.execute(
            text("""
                INSERT INTO public.pns_room_daily_rates
                  (rate_plan_id, rate_date, override_price, adjustment_type, adjustment_value,
                   priority, reason, updated_by)
                VALUES (:rate_plan_id, :rate_date, :override_price, :adjustment_type,
                        :adjustment_value, :priority, :reason, CAST(:updated_by AS uuid))
                RETURNING *
            """),
            values,
        )
        row = result.mappings().one()
        await _audit(db, actor, request, "hotel.room_daily_rate.create", "room_daily_rate", row["id"])
        await db.commit()
        return {"success": True, "requestId": _request_id(request), "item": dict(row)}
    except HTTPException:
        await db.rollback()
        raise
    except ValidationError as error:
        await db.rollback()
        raise HTTPException(status_code=422, detail=_validation_message(error)) from error
    except IntegrityError as error:
        await db.rollback()
        raise HTTPException(status_code=409, detail="A rate override or adjustment already exists at that priority.") from error
    except Exception as error:
        await db.rollback()
        raise _database_error(error) from error


@router.patch("/room-rate-plans/{rate_plan_id}/daily-rates/{daily_rate_id}")
async def patch_room_daily_rate(
    rate_plan_id: UUID,
    daily_rate_id: UUID,
    payload: DailyRatePatch,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("rooms.pricing.manage"))],
) -> dict[str, Any]:
    raw_updates = payload.model_dump(exclude_unset=True)
    updates = {k: raw_updates[k] for k in DailyRatePatch.model_fields if k in raw_updates}
    if not updates:
        raise HTTPException(status_code=400, detail="No supported fields were provided.")
    try:
        current_result = await db.execute(
            text("""
                SELECT * FROM public.pns_room_daily_rates
                WHERE id = :id AND rate_plan_id = :rate_plan_id
                FOR UPDATE
            """),
            {"id": daily_rate_id, "rate_plan_id": rate_plan_id},
        )
        current = current_result.mappings().first()
        if current is None:
            raise HTTPException(status_code=404, detail="Daily rate not found.")
        merged = {key: current[key] for key in (
            "rate_date", "override_price", "adjustment_type", "adjustment_value", "priority", "reason"
        )}
        merged.update(updates)
        DailyRatePayload.model_validate(merged)
        assignments_list = [f"{key} = :{key}" for key in DailyRatePatch.model_fields if key in updates]
        assignments_list.extend(["updated_by = :updated_by", "updated_at = :updated_at"])
        updates.update(
            id=daily_rate_id,
            rate_plan_id=rate_plan_id,
            updated_by=actor.user["id"],
            updated_at=datetime.now(timezone.utc),
        )
        assignments = ", ".join(assignments_list)
        result = await db.execute(
            text(f"""
                UPDATE public.pns_room_daily_rates SET {assignments}
                WHERE id = :id AND rate_plan_id = :rate_plan_id RETURNING *
            """),
            updates,
        )
        row = result.mappings().one()
        await _audit(db, actor, request, "hotel.room_daily_rate.update", "room_daily_rate", daily_rate_id)
        await db.commit()
        return {"success": True, "requestId": _request_id(request), "item": dict(row)}
    except HTTPException:
        await db.rollback()
        raise
    except ValidationError as error:
        await db.rollback()
        raise HTTPException(status_code=422, detail=_validation_message(error)) from error
    except IntegrityError as error:
        await db.rollback()
        raise HTTPException(status_code=409, detail="A rate override or adjustment already exists at that priority.") from error
    except Exception as error:
        await db.rollback()
        raise _database_error(error) from error


@router.delete("/room-rate-plans/{rate_plan_id}/daily-rates/{daily_rate_id}")
async def delete_room_daily_rate(
    rate_plan_id: UUID,
    daily_rate_id: UUID,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("rooms.pricing.manage"))],
) -> dict[str, Any]:
    try:
        result = await db.execute(
            text("""
                DELETE FROM public.pns_room_daily_rates
                WHERE id = :id AND rate_plan_id = :rate_plan_id RETURNING id
            """),
            {"id": daily_rate_id, "rate_plan_id": rate_plan_id},
        )
        row = result.mappings().first()
        if row is None:
            await db.rollback()
            raise HTTPException(status_code=404, detail="Daily rate not found.")
        await _audit(db, actor, request, "hotel.room_daily_rate.delete", "room_daily_rate", daily_rate_id)
        await db.commit()
        return {"success": True, "requestId": _request_id(request), "item": dict(row)}
    except HTTPException:
        raise
    except Exception as error:
        await db.rollback()
        raise _database_error(error) from error


@router.get("/banquet-specifications")
async def list_banquet_specifications(
    db: Database,
    request: Request,
    _: Annotated[AdminContext, Depends(require_permission("banquet.read"))],
    include_archived: bool = False,
) -> dict[str, Any]:
    try:
        return await _list_specifications(db, request, _BANQUET_SPEC_TABLE, include_archived)
    except Exception as error:
        raise _database_error(error) from error


@router.post("/banquet-specifications", status_code=201)
async def create_banquet_specification(
    payload: SpecificationPayload,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("banquet.specifications.manage"))],
) -> dict[str, Any]:
    return await _create_specification(
        db, request, actor, payload, _BANQUET_SPEC_TABLE,
        "hotel.banquet_specification.create", "banquet_specification"
    )


@router.patch("/banquet-specifications/{specification_id}")
async def patch_banquet_specification(
    specification_id: UUID,
    payload: SpecificationPatch,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("banquet.specifications.manage"))],
) -> dict[str, Any]:
    return await _patch_specification(
        db, request, actor, specification_id, payload, _BANQUET_SPEC_TABLE,
        "hotel.banquet_specification.update", "banquet_specification"
    )


@router.post("/banquet-specifications/{specification_id}/archive")
async def archive_banquet_specification(
    specification_id: UUID,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("banquet.specifications.manage"))],
) -> dict[str, Any]:
    return await _archive_specification(
        db, request, actor, specification_id, _BANQUET_SPEC_TABLE,
        "hotel.banquet_specification.archive", "banquet_specification"
    )


@router.get("/banquet-halls/{hall_id}/specifications")
async def list_banquet_hall_specifications(
    hall_id: UUID,
    db: Database,
    request: Request,
    _: Annotated[AdminContext, Depends(require_permission("banquet.read"))],
) -> dict[str, Any]:
    try:
        return await _list_assignments(
            db, request, "public.pns_banquet_halls", hall_id,
            _BANQUET_ASSIGNMENT_TABLE, _BANQUET_SPEC_TABLE, "hall_id"
        )
    except HTTPException:
        raise
    except Exception as error:
        raise _database_error(error) from error


@router.put("/banquet-halls/{hall_id}/specifications")
async def replace_banquet_hall_specifications(
    hall_id: UUID,
    payload: SpecificationAssignment,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("banquet.specifications.manage"))],
) -> dict[str, Any]:
    return await _replace_assignments(
        db, request, actor, hall_id, payload, "public.pns_banquet_halls",
        _BANQUET_ASSIGNMENT_TABLE, _BANQUET_SPEC_TABLE, "hall_id",
        "hotel.banquet_hall_specifications.replace", "banquet_hall"
    )


@router.get("/banquet-packages")
async def list_banquet_packages(
    db: Database,
    request: Request,
    _: Annotated[AdminContext, Depends(require_permission("banquet.read"))],
    hall_id: UUID | None = None,
) -> dict[str, Any]:
    try:
        if hall_id:
            await _ensure_exists(db, "public.pns_banquet_halls", hall_id, "Banquet hall")
        result = await db.execute(
            text("""
                SELECT * FROM public.pns_banquet_packages
                WHERE (CAST(:hall_id AS uuid) IS NULL OR hall_id = CAST(:hall_id AS uuid))
                ORDER BY hall_id, name
            """),
            {"hall_id": hall_id},
        )
        return {
            "success": True,
            "requestId": _request_id(request),
            "items": [dict(row) for row in result.mappings().all()],
        }
    except HTTPException:
        raise
    except Exception as error:
        raise _database_error(error) from error


@router.post("/banquet-packages", status_code=201)
async def create_banquet_package(
    payload: BanquetPackagePayload,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("banquet.pricing.manage"))],
) -> dict[str, Any]:
    values = payload.model_dump()
    values["included_services"] = json.dumps(values["included_services"])
    try:
        await _ensure_exists(db, "public.pns_banquet_halls", payload.hall_id, "Banquet hall")
        result = await db.execute(
            text("""
                INSERT INTO public.pns_banquet_packages
                  (hall_id, name, description, included_services, is_active)
                VALUES (:hall_id, :name, :description, CAST(:included_services AS jsonb), :is_active)
                RETURNING *
            """),
            values,
        )
        row = result.mappings().one()
        await _audit(db, actor, request, "hotel.banquet_package.create", "banquet_package", row["id"])
        await db.commit()
        return {"success": True, "requestId": _request_id(request), "item": dict(row)}
    except HTTPException:
        await db.rollback()
        raise
    except IntegrityError as error:
        await db.rollback()
        raise HTTPException(status_code=409, detail="A package with that name already exists for the hall.") from error
    except Exception as error:
        await db.rollback()
        raise _database_error(error) from error


@router.patch("/banquet-packages/{package_id}")
async def patch_banquet_package(
    package_id: UUID,
    payload: BanquetPackagePatch,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("banquet.pricing.manage"))],
) -> dict[str, Any]:
    raw_updates = payload.model_dump(exclude_unset=True)
    updates = {k: raw_updates[k] for k in BanquetPackagePatch.model_fields if k in raw_updates}
    if not updates:
        raise HTTPException(status_code=400, detail="No supported fields were provided.")
    if "included_services" in updates:
        updates["included_services"] = json.dumps(updates["included_services"])
    try:
        current_result = await db.execute(
            text("SELECT hall_id FROM public.pns_banquet_packages WHERE id = :id FOR UPDATE"),
            {"id": package_id},
        )
        current = current_result.mappings().first()
        if current is None:
            raise HTTPException(status_code=404, detail="Banquet package not found.")
        if "hall_id" in updates and updates["hall_id"] != current["hall_id"]:
            await _ensure_exists(db, "public.pns_banquet_halls", updates["hall_id"], "Banquet hall")
            assigned_rates = await db.execute(
                text("""
                    SELECT EXISTS (
                      SELECT 1 FROM public.pns_banquet_rate_plans WHERE package_id = :id
                    ) OR EXISTS (
                      SELECT 1 FROM public.pns_banquet_reservations WHERE package_id = :id
                    )
                """),
                {"id": package_id},
            )
            if assigned_rates.scalar_one():
                raise HTTPException(
                    status_code=409,
                    detail="A package linked to rate plans or reservations cannot be reassigned to another hall.",
                )
        assignments = ", ".join(
            f"{key} = CAST(:{key} AS jsonb)" if key == "included_services" else f"{key} = :{key}"
            for key in BanquetPackagePatch.model_fields
            if key in updates
        )
        updates["id"] = package_id
        updates["updated_at"] = datetime.now(timezone.utc)
        result = await db.execute(
            text(f"""
                UPDATE public.pns_banquet_packages
                SET {assignments}, updated_at = :updated_at
                WHERE id = :id RETURNING *
            """),
            updates,
        )
        row = result.mappings().first()
        if row is None:
            raise HTTPException(status_code=404, detail="Banquet package not found.")
        await _audit(db, actor, request, "hotel.banquet_package.update", "banquet_package", package_id)
        await db.commit()
        return {"success": True, "requestId": _request_id(request), "item": dict(row)}
    except HTTPException:
        await db.rollback()
        raise
    except IntegrityError as error:
        await db.rollback()
        raise HTTPException(status_code=409, detail="A package with that name already exists for the hall.") from error
    except Exception as error:
        await db.rollback()
        raise _database_error(error) from error


@router.post("/banquet-packages/{package_id}/archive")
async def archive_banquet_package(
    package_id: UUID,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("banquet.pricing.manage"))],
) -> dict[str, Any]:
    try:
        result = await db.execute(
            text("""
                UPDATE public.pns_banquet_packages
                SET is_active = false, updated_at = :updated_at
                WHERE id = :id RETURNING id, hall_id, name, is_active
            """),
            {"id": package_id, "updated_at": datetime.now(timezone.utc)},
        )
        row = result.mappings().first()
        if row is None:
            await db.rollback()
            raise HTTPException(status_code=404, detail="Banquet package not found.")
        await _audit(db, actor, request, "hotel.banquet_package.archive", "banquet_package", package_id)
        await db.commit()
        return {"success": True, "requestId": _request_id(request), "item": dict(row)}
    except HTTPException:
        raise
    except Exception as error:
        await db.rollback()
        raise _database_error(error) from error


@router.get("/banquet-rate-plans")
async def list_banquet_rate_plans(
    db: Database,
    request: Request,
    _: Annotated[AdminContext, Depends(require_permission("banquet.read"))],
    hall_id: UUID | None = None,
) -> dict[str, Any]:
    try:
        if hall_id:
            await _ensure_exists(db, "public.pns_banquet_halls", hall_id, "Banquet hall")
        return await _list_rate_plans(
            db, request, _BANQUET_RATE_TABLE, "hall_id", hall_id, banquet=True
        )
    except HTTPException:
        raise
    except Exception as error:
        raise _database_error(error) from error


@router.post("/banquet-rate-plans", status_code=201)
async def create_banquet_rate_plan(
    payload: BanquetRatePlanPayload,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("banquet.pricing.manage"))],
) -> dict[str, Any]:
    return await _create_rate_plan(
        db, request, actor, payload, _BANQUET_RATE_TABLE,
        "hotel.banquet_rate_plan.create", "banquet_rate_plan", banquet=True
    )


@router.patch("/banquet-rate-plans/{rate_plan_id}")
async def patch_banquet_rate_plan(
    rate_plan_id: UUID,
    payload: BanquetRatePlanPatch,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("banquet.pricing.manage"))],
) -> dict[str, Any]:
    return await _patch_rate_plan(
        db, request, actor, rate_plan_id, payload, _BANQUET_RATE_TABLE,
        "hotel.banquet_rate_plan.update", "banquet_rate_plan", banquet=True
    )


@router.post("/banquet-rate-plans/{rate_plan_id}/archive")
async def archive_banquet_rate_plan(
    rate_plan_id: UUID,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("banquet.pricing.manage"))],
) -> dict[str, Any]:
    return await _archive_rate_plan(
        db, request, actor, rate_plan_id, _BANQUET_RATE_TABLE,
        "hotel.banquet_rate_plan.archive", "banquet_rate_plan"
    )
