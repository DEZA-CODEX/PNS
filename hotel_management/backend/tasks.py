from __future__ import annotations

import logging
from typing import Any

from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app.celery_app import celery_app
from app.services.worker_database import get_worker_engine

logger = logging.getLogger("pns.tasks.hotel")


@celery_app.task(
    bind=True,
    name="pns.tasks.expire_hotel_booking_holds",
    acks_late=True,
    reject_on_worker_lost=True,
    max_retries=5,
    autoretry_for=(SQLAlchemyError,),
    retry_backoff=True,
    retry_backoff_max=60,
)
def expire_hotel_booking_holds(self: Any) -> dict[str, int]:
    with get_worker_engine().begin() as connection:
        room_result = connection.execute(text("""
            UPDATE public.pns_room_reservations
            SET status = 'expired', updated_at = now()
            WHERE status = 'held' AND hold_expires_at <= now()
        """))
        banquet_result = connection.execute(text("""
            UPDATE public.pns_banquet_reservations
            SET status = 'expired', updated_at = now()
            WHERE status = 'held' AND hold_expires_at <= now()
        """))
        hold_result = connection.execute(text("""
            UPDATE public.pns_booking_holds
            SET status = 'expired', updated_at = now()
            WHERE status = 'active' AND expires_at <= now()
        """))
        booking_result = connection.execute(text("""
            UPDATE public.pns_bookings b
            SET status = 'expired', updated_at = now()
            WHERE b.status = 'held'
              AND EXISTS (
                SELECT 1 FROM public.pns_booking_holds h
                WHERE h.booking_id = b.id AND h.status = 'expired'
              )
              AND NOT EXISTS (
                SELECT 1 FROM public.pns_booking_holds h
                WHERE h.booking_id = b.id AND h.status = 'active'
              )
        """))
    result = {
        "roomReservations": room_result.rowcount,
        "banquetReservations": banquet_result.rowcount,
        "bookingHolds": hold_result.rowcount,
        "bookings": booking_result.rowcount,
    }
    logger.info(
        "Expired hotel booking holds (task_id=%s): %s",
        self.request.id,
        result,
    )
    return result
