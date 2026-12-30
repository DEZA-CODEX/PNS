from __future__ import annotations

import logging
from typing import Any

from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app.celery_app import celery_app
from app.services.worker_database import get_worker_engine
from hotel_management.services.email_delivery import mask_email_address, send_hotel_email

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


@celery_app.task(
    bind=True,
    name="pns.tasks.dispatch_hotel_email_outbox",
    acks_late=True,
    reject_on_worker_lost=True,
    max_retries=5,
    autoretry_for=(SQLAlchemyError,),
    retry_backoff=True,
    retry_backoff_max=60,
)
def dispatch_hotel_email_outbox(self: Any) -> dict[str, int]:
    # Claim jobs in a short transaction, then send them outside the transaction.
    with get_worker_engine().begin() as connection:
        connection.execute(text("""
            UPDATE public.pns_booking_email_outbox
            SET status = CASE WHEN attempts >= 5 THEN 'failed' ELSE 'pending' END,
                last_error = CASE
                  WHEN attempts >= 5 THEN coalesce(last_error, 'stale delivery lease expired')
                  ELSE last_error
                END,
                updated_at = now()
            WHERE status = 'sending' AND updated_at < now() - interval '5 minutes'
        """))
        jobs = connection.execute(text("""
            WITH next_jobs AS (
              SELECT id
              FROM public.pns_booking_email_outbox
              WHERE status = 'pending' AND attempts < 5
              ORDER BY created_at, id
              LIMIT 25
              FOR UPDATE SKIP LOCKED
            )
            UPDATE public.pns_booking_email_outbox e
            SET status = 'sending', attempts = e.attempts + 1, updated_at = now()
            FROM next_jobs
            WHERE e.id = next_jobs.id
            RETURNING e.id, e.recipient_email, e.email_type, e.subject, e.payload, e.attempts
        """)).mappings().all()

    sent = 0
    failed = 0
    for job in jobs:
        masked_recipient = mask_email_address(job["recipient_email"])
        logger.info(
            "Hotel email delivery attempt started (task_id=%s, outbox_id=%s, "
            "email_type=%s, recipient=%s, attempt=%s).",
            self.request.id,
            job["id"],
            job["email_type"],
            masked_recipient,
            job["attempts"],
        )
        try:
            send_hotel_email(
                outbox_id=str(job["id"]),
                recipient=job["recipient_email"],
                subject=job["subject"],
                email_type=job["email_type"],
                payload=dict(job["payload"] or {}),
            )
        except Exception as error:
            retryable = job["attempts"] < 5
            with get_worker_engine().begin() as connection:
                connection.execute(
                    text("""
                        UPDATE public.pns_booking_email_outbox
                        SET status = :status, last_error = :error, updated_at = now()
                        WHERE id = :id AND status = 'sending'
                    """),
                    {
                        "id": job["id"],
                        "status": "pending" if retryable else "failed",
                        "error": type(error).__name__,
                    },
                )
            failed += 1
            logger.warning(
                "Hotel email delivery failed (task_id=%s, outbox_id=%s, "
                "email_type=%s, recipient=%s, error_type=%s, retryable=%s).",
                self.request.id,
                job["id"],
                job["email_type"],
                masked_recipient,
                type(error).__name__,
                retryable,
            )
            continue

        with get_worker_engine().begin() as connection:
            connection.execute(
                text("""
                    UPDATE public.pns_booking_email_outbox
                    SET status = 'sent', sent_at = now(), updated_at = now(), last_error = NULL,
                        payload = CASE WHEN email_type = 'customer_verification'
                          THEN payload - 'verificationCode' ELSE payload END
                    WHERE id = :id AND status = 'sending'
                """),
                {"id": job["id"]},
            )
        logger.info(
            "Hotel email provider accepted message; outbox marked sent "
            "(task_id=%s, outbox_id=%s, email_type=%s, recipient=%s).",
            self.request.id,
            job["id"],
            job["email_type"],
            masked_recipient,
        )
        sent += 1

    result = {"claimed": len(jobs), "sent": sent, "failed": failed}
    logger.info("Hotel email outbox processed (task_id=%s): %s", self.request.id, result)
    return result
