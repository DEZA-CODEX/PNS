from __future__ import annotations

import logging
from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_types import AdminContext
from app.core.config import get_settings
from app.core.database import get_db_session
from app.core.exceptions import AdminAuthError
from app.repositories.admin_repository import get_admin_context, write_audit_event

logger = logging.getLogger("pns.auth")
DatabaseSession = Annotated[AsyncSession, Depends(get_db_session)]


async def optional_admin_context(
    request: Request,
    db: DatabaseSession,
) -> AdminContext | None:
    cookie_name = get_settings().session_cookie_name
    return await get_admin_context(
        db,
        request.cookies.get(cookie_name),
        getattr(request.state, "request_id", None),
    )


def require_permission(permission: str):
    async def dependency(
        request: Request,
        db: DatabaseSession,
        context: Annotated[AdminContext | None, Depends(optional_admin_context)],
    ) -> AdminContext:
        if context is None:
            raise AdminAuthError("unauthorized", "Authentication is required.", 401)
        if permission not in context.permissions:
            try:
                await write_audit_event(
                    db,
                    context.user["id"],
                    f"authorization.denied.{permission}",
                    None,
                    None,
                    "denied",
                    context.request_id,
                )
                await db.commit()
            except Exception:
                logger.warning("Failed to persist authorization denial audit event.", exc_info=True)
                try:
                    await db.rollback()
                except Exception:
                    pass
            raise AdminAuthError(
                "forbidden",
                "You do not have permission to perform this action.",
                403,
            )
        return context

    return dependency
