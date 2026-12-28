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
        # Consistent lock order: bookings -> reservations -> holds to prevent deadlocks
        booking_ids = [
            row[0]
            for row in connection.execute(text("""
                SELECT b.id
                FROM public.pns_bookings b
                WHERE b.status = 'held'
                  AND (
                    EXISTS (
                      SELECT 1 FROM public.pns_booking_holds h
                      WHERE h.booking_id = b.id AND h.status = 'active' AND h.expires_at <= now()
                    )
                    OR EXISTS (
                      SELECT 1 FROM public.pns_room_reservations rr
                      JOIN public.pns_booking_rooms br ON br.id = rr.booking_room_id
                      WHERE br.booking_id = b.id AND rr.status = 'held'
                        AND rr.hold_expires_at <= now()
                    )
                    OR EXISTS (
                      SELECT 1 FROM public.pns_banquet_reservations br
                      WHERE br.booking_id = b.id AND br.status = 'held' AND br.hold_expires_at <= now()
                    )
                  )
                ORDER BY b.id
                LIMIT 500
                FOR UPDATE SKIP LOCKED
            """)).fetchall()
        ]
        room_count = 0
        banquet_count = 0
        hold_count = 0
        booking_count = 0
        if booking_ids:
            room_count = connection.execute(
                text("""
                    UPDATE public.pns_room_reservations rr
                    SET status = 'expired', updated_at = now()
                    FROM public.pns_booking_rooms br
                    WHERE rr.booking_room_id = br.id
                      AND br.booking_id = ANY(:ids)
                      AND rr.status = 'held'
                      AND rr.hold_expires_at <= now()
                """),
                {"ids": booking_ids},
            ).rowcount
            banquet_count = connection.execute(
                text("""
                    UPDATE public.pns_banquet_reservations
                    SET status = 'expired', updated_at = now()
                    WHERE booking_id = ANY(:ids)
                      AND status = 'held'
                      AND hold_expires_at <= now()
                """),
                {"ids": booking_ids},
            ).rowcount
            hold_count = connection.execute(
                text("""
                    UPDATE public.pns_booking_holds
                    SET status = 'expired', updated_at = now()
                    WHERE booking_id = ANY(:ids)
                      AND status = 'active'
                      AND expires_at <= now()
                """),
                {"ids": booking_ids},
            ).rowcount
            booking_count = connection.execute(
                text("""
                    UPDATE public.pns_bookings b
                    SET status = 'expired', updated_at = now()
                    WHERE b.id = ANY(:ids)
                      AND b.status = 'held'
                      AND NOT EXISTS (
                        SELECT 1 FROM public.pns_booking_holds h
                        WHERE h.booking_id = b.id AND h.status = 'active'
                      )
                      AND NOT EXISTS (
                        SELECT 1 FROM public.pns_room_reservations rr
                        JOIN public.pns_booking_rooms br ON br.id = rr.booking_room_id
                        WHERE br.booking_id = b.id AND rr.status = 'held'
                      )
                      AND NOT EXISTS (
                        SELECT 1 FROM public.pns_banquet_reservations br
                        WHERE br.booking_id = b.id AND br.status = 'held'
                      )
                """),
                {"ids": booking_ids},
            ).rowcount
    result = {
        "roomReservations": room_count,
        "banquetReservations": banquet_count,
        "bookingHolds": hold_count,
        "bookings": booking_count,
    }
    logger.info(
        "Expired hotel booking holds (task_id=%s): %s",
        self.request.id,
        result,
    )
    return result
