from __future__ import annotations

import hashlib
import logging
import secrets
from datetime import datetime, timedelta, timezone
from math import ceil
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.database import get_db_session
from app.core.dependencies import AdminContext, require_permission
from app.core.rate_limit import extract_client_ip, public_customer_rate_limiter
from app.repositories.admin_repository import write_audit_event
from hotel_management.schemas.hotel import (
    CustomerEmailVerificationPayload,
    CustomerEmailVerificationResendPayload,
    CustomerPatchPayload,
    PublicCustomerPayload,
)
from hotel_management.services.customer_service import (
    customer_identity_lock_key,
    enqueue_customer_verification,
    hash_customer_token,
)
from hotel_management.services.email_delivery import mask_email_address

router = APIRouter(prefix="/hotel", tags=["hotel customers"])
logger = logging.getLogger("pns.api.hotel_customers")
Database = Annotated[AsyncSession, Depends(get_db_session)]


def _request_id(request: Request) -> str:
    return getattr(request.state, "request_id", "unknown")


async def _rate_limit(request: Request) -> None:
    if not await public_customer_rate_limiter.allow(extract_client_ip(request)):
        raise HTTPException(
            status_code=429,
            detail="Too many verification requests. Please wait and try again.",
        )


@router.post("/public/customers", status_code=202)
async def begin_customer_registration(
    payload: PublicCustomerPayload, db: Database, request: Request
) -> dict[str, Any]:
    await _rate_limit(request)
    request_id = _request_id(request)
    masked_email = mask_email_address(payload.email)
    logger.info(
        "Customer registration form received (request_id=%s, recipient=%s).",
        request_id,
        masked_email,
    )
    try:
        identity_key = customer_identity_lock_key(email=payload.email, phone=payload.phone)
        await db.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:identity, 0))"),
            {"identity": identity_key},
        )
        existing = await db.execute(
            text("""
                SELECT id, full_name, phone, is_active
                FROM public.pns_customers
                WHERE lower(email) = :email
                ORDER BY created_at
                LIMIT 1
                FOR UPDATE
            """),
            {"email": payload.email},
        )
        row = existing.mappings().first()
        if row and not row["is_active"]:
            await db.rollback()
            raise HTTPException(status_code=409, detail="This customer profile is unavailable.")
        if row:
            customer_id = row["id"]
            proposed_name = payload.full_name
            proposed_phone = payload.phone
        else:
            result = await db.execute(
                text("""
                    INSERT INTO public.pns_customers (full_name, email, phone)
                    VALUES (:full_name, :email, :phone)
                    RETURNING id
                """),
                {
                    "full_name": payload.full_name,
                    "email": payload.email,
                    "phone": payload.phone,
                },
            )
            customer_id = result.scalar_one()
            proposed_name = payload.full_name
            proposed_phone = payload.phone

        settings = get_settings()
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
            {"customer_id": customer_id, "policy_version": settings.privacy_policy_version},
        )
        await db.execute(
            text("""
                UPDATE public.pns_customer_email_verifications
                SET consumed_at = now()
                WHERE customer_id = :customer_id AND consumed_at IS NULL
            """),
            {"customer_id": customer_id},
        )
        verification_id, outbox_id = await enqueue_customer_verification(
            db,
            customer_id=customer_id,
            email=payload.email,
            full_name=proposed_name,
            phone=proposed_phone,
        )
        await db.commit()
        logger.info(
            "Customer verification email queued (request_id=%s, verification_id=%s, "
            "outbox_id=%s, recipient=%s).",
            request_id,
            verification_id,
            outbox_id,
            masked_email,
        )
        return {
            "success": True,
            "requestId": request_id,
            "verificationId": str(verification_id),
            "message": "A verification code has been queued for the email address.",
        }
    except HTTPException:
        raise
    except Exception as error:
        await db.rollback()
        logger.warning(
            "Customer registration could not queue verification email "
            "(request_id=%s, recipient=%s, error_type=%s).",
            request_id,
            masked_email,
            type(error).__name__,
        )
        raise HTTPException(
            status_code=503,
            detail="Customer details could not be saved. Please try again shortly.",
        ) from None


@router.post("/public/customers/resend-email")
async def resend_customer_verification_email(
    payload: CustomerEmailVerificationResendPayload, db: Database, request: Request
) -> dict[str, Any]:
    await _rate_limit(request)
    request_id = _request_id(request)
    try:
        result = await db.execute(
            text("""
                SELECT v.customer_id, v.proposed_full_name, v.proposed_phone, v.created_at,
                       c.email, c.is_active
                FROM public.pns_customer_email_verifications v
                JOIN public.pns_customers c ON c.id = v.customer_id
                WHERE v.id = :id AND v.consumed_at IS NULL
                FOR UPDATE OF v, c
            """),
            {"id": payload.verification_id},
        )
        row = result.mappings().first()
        if row is None or not row["is_active"]:
            await db.rollback()
            raise HTTPException(
                status_code=422,
                detail="The verification request is invalid or expired.",
            )

        retry_after = max(
            0,
            ceil(
                (
                    row["created_at"]
                    + timedelta(seconds=60)
                    - datetime.now(timezone.utc)
                ).total_seconds()
            ),
        )
        if retry_after > 0:
            await db.rollback()
            raise HTTPException(
                status_code=429,
                detail=f"Please wait {retry_after} seconds before requesting another code.",
                headers={"Retry-After": str(retry_after)},
            )

        await db.execute(
            text("""
                UPDATE public.pns_customer_email_verifications
                SET consumed_at = now()
                WHERE customer_id = :customer_id AND consumed_at IS NULL
            """),
            {"customer_id": row["customer_id"]},
        )
        verification_id, outbox_id = await enqueue_customer_verification(
            db,
            customer_id=row["customer_id"],
            email=row["email"],
            full_name=row["proposed_full_name"],
            phone=row["proposed_phone"],
        )
        await db.commit()
        logger.info(
            "Customer verification email resent (request_id=%s, verification_id=%s, "
            "outbox_id=%s, recipient=%s).",
            request_id,
            verification_id,
            outbox_id,
            mask_email_address(row["email"]),
        )
        return {
            "success": True,
            "requestId": request_id,
            "verificationId": str(verification_id),
            "message": "A new verification code has been queued for your email address.",
        }
    except HTTPException:
        raise
    except Exception as error:
        await db.rollback()
        logger.warning(
            "Customer verification email could not be resent "
            "(request_id=%s, error_type=%s).",
            request_id,
            type(error).__name__,
        )
        raise HTTPException(
            status_code=503,
            detail="A new verification code could not be queued. Please try again shortly.",
        ) from None


@router.post("/public/customers/verify-email")
async def verify_customer_email(
    payload: CustomerEmailVerificationPayload, db: Database, request: Request
) -> dict[str, Any]:
    await _rate_limit(request)
    try:
        result = await db.execute(
            text("""
                SELECT v.id, v.customer_id, v.code_hash, v.code_salt,
                       v.proposed_full_name, v.proposed_phone, v.attempts,
                       c.email, c.is_active
                FROM public.pns_customer_email_verifications v
                JOIN public.pns_customers c ON c.id = v.customer_id
                WHERE v.id = :id AND v.consumed_at IS NULL AND v.expires_at > now()
                FOR UPDATE OF v, c
            """),
            {"id": payload.verification_id},
        )
        row = result.mappings().first()
        supplied_hash = (
            hashlib.sha256(f"{row['code_salt']}:{payload.code}".encode("utf-8")).hexdigest()
            if row
            else ""
        )
        if row is None or not row["is_active"] or row["attempts"] >= 5:
            await db.rollback()
            raise HTTPException(status_code=422, detail="The verification code is invalid or expired.")
        if not secrets.compare_digest(supplied_hash, row["code_hash"]):
            await db.execute(
                text("UPDATE public.pns_customer_email_verifications SET attempts = attempts + 1 WHERE id = :id"),
                {"id": payload.verification_id},
            )
            await db.commit()
            raise HTTPException(status_code=422, detail="The verification code is invalid or expired.")

        await db.execute(
            text("""
                UPDATE public.pns_customers
                SET full_name = :full_name,
                    phone = :phone,
                    email_verified = true,
                    mobile_verified = CASE WHEN phone = :phone THEN mobile_verified ELSE false END,
                    updated_at = now()
                WHERE id = :customer_id
            """),
            {
                "full_name": row["proposed_full_name"],
                "phone": row["proposed_phone"],
                "customer_id": row["customer_id"],
            },
        )
        await db.execute(
            text("UPDATE public.pns_customer_email_verifications SET consumed_at = now() WHERE id = :id"),
            {"id": payload.verification_id},
        )
        access_token = secrets.token_urlsafe(36)
        expires_at = datetime.now(timezone.utc) + timedelta(days=30)
        await db.execute(
            text("""
                INSERT INTO public.pns_customer_sessions (customer_id, token_hash, expires_at)
                VALUES (:customer_id, :token_hash, :expires_at)
            """),
            {
                "customer_id": row["customer_id"],
                "token_hash": hash_customer_token(access_token),
                "expires_at": expires_at,
            },
        )
        await db.commit()
        return {
            "success": True,
            "requestId": _request_id(request),
            "customerId": str(row["customer_id"]),
            "customerAccessToken": access_token,
            "expiresAt": expires_at,
            "emailVerified": True,
        }
    except HTTPException:
        raise
    except Exception:
        await db.rollback()
        raise HTTPException(status_code=503, detail="Email verification is temporarily unavailable.") from None


@router.get("/admin/customers")
async def list_customers(
    db: Database,
    request: Request,
    _: Annotated[AdminContext, Depends(require_permission("customers.read"))],
    search: str = Query(default="", max_length=160),
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=200),
) -> dict[str, Any]:
    escaped = search.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    params = {"search": f"%{escaped}%", "has_search": bool(escaped), "offset": offset, "limit": limit}
    try:
        result = await db.execute(
            text("""
                SELECT c.id, c.full_name, c.email, c.phone, c.email_verified,
                       c.mobile_verified, c.is_active, c.created_at, c.updated_at,
                       (SELECT count(*) FROM public.pns_bookings b WHERE b.customer_id = c.id) AS booking_count
                FROM public.pns_customers c
                WHERE c.is_active
                  AND (NOT :has_search OR c.full_name ILIKE :search ESCAPE '\\'
                       OR coalesce(c.email, '') ILIKE :search ESCAPE '\\'
                       OR c.phone ILIKE :search ESCAPE '\\')
                ORDER BY c.created_at DESC, c.id
                OFFSET :offset LIMIT :limit
            """),
            params,
        )
        count = await db.execute(
            text("""
                SELECT count(*) FROM public.pns_customers c
                WHERE c.is_active
                  AND (NOT :has_search OR c.full_name ILIKE :search ESCAPE '\\'
                       OR coalesce(c.email, '') ILIKE :search ESCAPE '\\'
                       OR c.phone ILIKE :search ESCAPE '\\')
            """),
            params,
        )
        return {
            "success": True,
            "requestId": _request_id(request),
            "items": [dict(row) for row in result.mappings().all()],
            "total": count.scalar_one(),
        }
    except Exception:
        raise HTTPException(status_code=503, detail="Customer records are temporarily unavailable.") from None


@router.get("/admin/customers/{customer_id}/bookings")
async def customer_booking_history(
    customer_id: UUID,
    db: Database,
    request: Request,
    _: Annotated[AdminContext, Depends(require_permission("customers.read"))],
) -> dict[str, Any]:
    result = await db.execute(
        text("""
            SELECT b.id, b.booking_reference, b.booking_type, b.status,
                   b.payment_status, b.payment_method, b.total, b.currency, b.created_at,
                   (SELECT min(br.check_in_at) FROM public.pns_booking_rooms br WHERE br.booking_id = b.id) AS check_in_at,
                   (SELECT max(br.check_out_at) FROM public.pns_booking_rooms br WHERE br.booking_id = b.id) AS check_out_at,
                   (SELECT jsonb_agg(jsonb_build_object(
                       'roomNumber', r.room_number, 'roomType', rt.name
                   ) ORDER BY r.room_number)
                    FROM public.pns_room_reservations rr
                    JOIN public.pns_booking_rooms br ON br.id = rr.booking_room_id
                    JOIN public.pns_rooms r ON r.id = rr.room_id
                    JOIN public.pns_room_types rt ON rt.id = br.room_type_id
                    WHERE br.booking_id = b.id) AS allocated_rooms,
                   (SELECT min(bn.event_start_at) FROM public.pns_banquet_reservations bn WHERE bn.booking_id = b.id) AS event_start_at,
                   (SELECT max(bn.event_end_at) FROM public.pns_banquet_reservations bn WHERE bn.booking_id = b.id) AS event_end_at
            FROM public.pns_bookings b
            WHERE b.customer_id = :customer_id
            ORDER BY b.created_at DESC
        """),
        {"customer_id": customer_id},
    )
    return {
        "success": True,
        "requestId": _request_id(request),
        "items": [dict(row) for row in result.mappings().all()],
    }


@router.get("/admin/customers/{customer_id}/consents")
async def customer_consents(
    customer_id: UUID,
    db: Database,
    request: Request,
    _: Annotated[AdminContext, Depends(require_permission("customers.read"))],
) -> dict[str, Any]:
    result = await db.execute(
        text("""
            SELECT consent_type, consent_given, policy_version, consented_at, withdrawn_at
            FROM public.pns_customer_consents
            WHERE customer_id = :customer_id
            ORDER BY consented_at DESC
        """),
        {"customer_id": customer_id},
    )
    return {
        "success": True,
        "requestId": _request_id(request),
        "items": [dict(row) for row in result.mappings().all()],
    }


@router.patch("/admin/customers/{customer_id}")
async def update_customer(
    customer_id: UUID,
    payload: CustomerPatchPayload,
    db: Database,
    request: Request,
    actor: Annotated[AdminContext, Depends(require_permission("customers.manage"))],
) -> dict[str, Any]:
    updates = payload.model_dump(exclude_unset=True)
    if not updates:
        raise HTTPException(status_code=422, detail="Provide at least one customer field to update.")
    if any(value is None for value in updates.values()):
        raise HTTPException(status_code=422, detail="Customer contact fields cannot be cleared.")
    try:
        result = await db.execute(
            text("SELECT id, full_name, email, phone, is_active FROM public.pns_customers WHERE id = :id FOR UPDATE"),
            {"id": customer_id},
        )
        customer = result.mappings().first()
        if customer is None or not customer["is_active"]:
            await db.rollback()
            raise HTTPException(status_code=404, detail="Customer not found.")
        name = updates.get("full_name", customer["full_name"])
        email = updates.get("email", customer["email"])
        phone = updates.get("phone", customer["phone"])
        email_changed = email != customer["email"]
        phone_changed = phone != customer["phone"]
        if email_changed:
            await db.execute(
                text("SELECT pg_advisory_xact_lock(hashtextextended(:identity, 0))"),
                {"identity": customer_identity_lock_key(email=email, phone=phone)},
            )
            duplicate = await db.execute(
                text("SELECT EXISTS (SELECT 1 FROM public.pns_customers WHERE lower(email) = :email AND id <> :id)"),
                {"email": email, "id": customer_id},
            )
            if duplicate.scalar_one():
                await db.rollback()
                raise HTTPException(status_code=409, detail="Another customer already uses that email address.")
        await db.execute(
            text("""
                UPDATE public.pns_customers
                SET full_name = :name, email = :email, phone = :phone,
                    email_verified = CASE WHEN :email_changed THEN false ELSE email_verified END,
                    mobile_verified = CASE WHEN :phone_changed THEN false ELSE mobile_verified END,
                    updated_at = now()
                WHERE id = :id
            """),
            {
                "id": customer_id,
                "name": name,
                "email": email,
                "phone": phone,
                "email_changed": email_changed,
                "phone_changed": phone_changed,
            },
        )
        if email_changed:
            await db.execute(
                text("UPDATE public.pns_customer_email_verifications SET consumed_at = now() WHERE customer_id = :id AND consumed_at IS NULL"),
                {"id": customer_id},
            )
            await enqueue_customer_verification(
                db,
                customer_id=customer_id,
                email=email,
                full_name=name,
                phone=phone,
            )
        await write_audit_event(
            db,
            actor.user["id"],
            "hotel.customer.update",
            "customer",
            str(customer_id),
            "success",
            _request_id(request),
        )
        await db.commit()
        return {
            "success": True,
            "requestId": _request_id(request),
            "customerId": str(customer_id),
            "emailVerificationRequired": email_changed,
            "mobileVerificationRequired": phone_changed,
        }
    except HTTPException:
        raise
    except Exception:
        await db.rollback()
        raise HTTPException(status_code=503, detail="The customer could not be updated.") from None
