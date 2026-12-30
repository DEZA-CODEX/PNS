from __future__ import annotations

import hashlib
import json
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession


def _code_hash(salt: str, code: str) -> str:
    return hashlib.sha256(f"{salt}:{code}".encode("utf-8")).hexdigest()


def hash_customer_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def customer_identity_lock_key(*, email: str | None, phone: str) -> str:
    normalized_email = email.strip().lower() if email else None
    return f"email:{normalized_email}" if normalized_email else f"phone:{phone}"


async def enqueue_customer_verification(
    db: AsyncSession,
    *,
    customer_id: UUID,
    email: str,
    full_name: str,
    phone: str,
) -> tuple[UUID, UUID]:
    code = f"{secrets.randbelow(1_000_000):06d}"
    salt = secrets.token_hex(16)
    result = await db.execute(
        text("""
            INSERT INTO public.pns_customer_email_verifications
              (customer_id, code_hash, code_salt, proposed_full_name, proposed_phone, expires_at)
            VALUES (:customer_id, :code_hash, :salt, :full_name, :phone, now() + interval '10 minutes')
            RETURNING id
        """),
        {
            "customer_id": customer_id,
            "code_hash": _code_hash(salt, code),
            "salt": salt,
            "full_name": full_name,
            "phone": phone,
        },
    )
    verification_id = result.scalar_one()
    result = await db.execute(
        text("""
            INSERT INTO public.pns_booking_email_outbox
              (customer_id, recipient_email, email_type, subject, payload)
            VALUES (:customer_id, :email, 'customer_verification',
                    'Verify your email for Hotel PNS Nakshatra', CAST(:payload AS jsonb))
            RETURNING id
        """),
        {
            "customer_id": customer_id,
            "email": email,
            "payload": json.dumps(
                {"customerName": full_name, "verificationCode": code, "expiresMinutes": 10}
            ),
        },
    )
    outbox_id = result.scalar_one()
    return verification_id, outbox_id


async def find_or_create_customer(
    db: AsyncSession, *, full_name: str, email: str | None, phone: str
) -> UUID:
    normalized_email = email.strip().lower() if email else None
    await db.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:identity, 0))"),
        {"identity": customer_identity_lock_key(email=normalized_email, phone=phone)},
    )
    if normalized_email:
        result = await db.execute(
            text("""
                SELECT id FROM public.pns_customers
                WHERE lower(email) = :email AND is_active
                ORDER BY created_at LIMIT 1 FOR UPDATE
            """),
            {"email": normalized_email},
        )
    else:
        result = await db.execute(
            text("""
                SELECT id FROM public.pns_customers
                WHERE phone = :phone AND is_active
                ORDER BY created_at LIMIT 1 FOR UPDATE
            """),
            {"phone": phone},
        )
    customer_id = result.scalar_one_or_none()
    if customer_id is not None:
        return customer_id
    result = await db.execute(
        text("""
            INSERT INTO public.pns_customers (full_name, email, phone)
            VALUES (:full_name, :email, :phone)
            RETURNING id
        """),
        {"full_name": full_name, "email": normalized_email, "phone": phone},
    )
    return result.scalar_one()


async def get_verified_customer(
    db: AsyncSession, customer_id: UUID, access_token: str
) -> dict[str, Any] | None:
    result = await db.execute(
        text("""
            SELECT c.id, c.full_name, c.email, c.phone
            FROM public.pns_customers c
            JOIN public.pns_customer_sessions s ON s.customer_id = c.id
            WHERE c.id = :customer_id
              AND c.is_active AND c.email_verified
              AND s.token_hash = :token_hash
              AND s.revoked_at IS NULL AND s.expires_at > now()
            LIMIT 1
        """),
        {"customer_id": customer_id, "token_hash": hash_customer_token(access_token)},
    )
    row = result.mappings().first()
    return dict(row) if row else None
