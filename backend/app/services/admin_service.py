from __future__ import annotations

from datetime import timedelta

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import AdminAuthError
from app.core.security import (
    MAX_PASSWORD_BYTES,
    hash_password,
    hash_password_async,
    hash_session_token,
    new_session_token,
    verify_dummy_password_async,
    verify_password_async,
)
from app.repositories.admin_repository import (
    create_admin_session,
    ensure_super_admin_user,
    find_admin_by_email,
    find_super_admin_by_email,
    now_utc,
    update_admin_login,
    update_super_admin_login,
    write_audit_event,
)


def _validate_email(email: str) -> str:
    normalized = email.strip().lower()
    at_index = normalized.find("@")
    dot_index = normalized.rfind(".")
    if (
        len(normalized) > 254
        or at_index <= 0
        or dot_index <= at_index + 1
        or dot_index >= len(normalized) - 1
        or any(character in normalized for character in " \t\n\r")
    ):
        raise AdminAuthError("invalid_credentials", "Invalid email or password.", 401)
    return normalized


async def authenticate_admin(
    db: AsyncSession, email: str, password: str, remember: bool, request_id: str | None = None
) -> tuple[str, dict]:
    normalized_email = _validate_email(email)
    if not password or len(password.encode("utf-8")) > MAX_PASSWORD_BYTES:
        await verify_dummy_password_async("")
        raise AdminAuthError("invalid_credentials", "Invalid email or password.", 401)
    super_admin = await find_super_admin_by_email(db, normalized_email)
    if super_admin is not None:
        if not super_admin["is_active"]:
            await verify_dummy_password_async(password)
            password_ok = False
        else:
            password_ok = await verify_password_async(password, super_admin["password_hash"])
        if not password_ok:
            await write_audit_event(
                db,
                None,
                "auth.login",
                "user",
                str(super_admin["id"]),
                "denied",
                request_id,
            )
            await db.commit()
            raise AdminAuthError("invalid_credentials", "Invalid email or password.", 401)
        existing_admin = await find_admin_by_email(db, normalized_email)
        if existing_admin is not None and existing_admin["status"] != "active":
            await write_audit_event(
                db,
                None,
                "auth.login",
                "user",
                str(existing_admin["id"]),
                "denied",
                request_id,
            )
            await db.commit()
            raise AdminAuthError("invalid_credentials", "Invalid email or password.", 401)
        user = await ensure_super_admin_user(db, super_admin)
        if user.get("status") != "active":
            await write_audit_event(
                db,
                None,
                "auth.login",
                "user",
                user.get("id"),
                "denied",
                request_id,
            )
            await db.commit()
            raise AdminAuthError("invalid_credentials", "Invalid email or password.", 401)
        user_id = str(user["id"])
        await update_super_admin_login(db, str(super_admin["id"]))
    else:
        raw_user = await find_admin_by_email(db, normalized_email)
        if raw_user is None or raw_user["status"] != "active":
            await verify_dummy_password_async(password)
            password_ok = False
        else:
            password_ok = await verify_password_async(password, raw_user["password_hash"])
        if not password_ok or raw_user is None:
            await write_audit_event(
                db,
                None,
                "auth.login",
                "user",
                str(raw_user["id"]) if raw_user else None,
                "denied",
                request_id,
            )
            await db.commit()
            raise AdminAuthError("invalid_credentials", "Invalid email or password.", 401)
        user = {
            "id": str(raw_user["id"]),
            "email": raw_user["email"],
            "displayName": raw_user["display_name"],
            "roleName": raw_user["role_name"] or "Administrator",
        }
        user_id = str(raw_user["id"])

    settings = get_settings()
    session_duration_minutes = (
        settings.remembered_session_duration_minutes
        if remember
        else settings.session_duration_minutes
    )
    token = new_session_token()
    await create_admin_session(
        db,
        user_id,
        hash_session_token(token),
        now_utc() + timedelta(minutes=session_duration_minutes),
    )
    await update_admin_login(db, user_id)
    await write_audit_event(
        db, user_id, "auth.login", "user", user_id, "success", request_id
    )
    await db.commit()
    return token, user


def _validate_new_password(password: str) -> None:
    if len(password) < 8:
        raise AdminAuthError("validation", "Password must be at least 8 characters.", 400)
    if len(password.encode("utf-8")) > MAX_PASSWORD_BYTES:
        raise AdminAuthError(
            "validation",
            f"Password must be {MAX_PASSWORD_BYTES} bytes or fewer.",
            400,
        )


def create_password_hash(password: str) -> str:
    _validate_new_password(password)
    return hash_password(password)


async def create_password_hash_async(password: str) -> str:
    _validate_new_password(password)
    return await hash_password_async(password)
