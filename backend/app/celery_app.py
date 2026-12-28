from __future__ import annotations

import logging
import ssl
import sys
from pathlib import Path
from urllib.parse import urlsplit

from celery import Celery
from celery.schedules import crontab
from kombu import Queue

repository_root = str(Path(__file__).resolve().parents[2])
if repository_root not in sys.path:
    sys.path.insert(0, repository_root)

from app.core.config import get_settings

logger = logging.getLogger("pns.celery")
settings = get_settings()


def validate_broker_url(url: str | None, app_env: str) -> None:
    if not url:
        return
    parsed_url = urlsplit(url)
    broker_scheme = parsed_url.scheme
    if broker_scheme not in {"redis", "rediss"}:
        raise ValueError("CELERY_BROKER_URL must use the Redis protocol, not a REST endpoint.")
    local_hosts = {"localhost", "127.0.0.1", "::1"}
    if broker_scheme == "redis" and (
        app_env.lower() == "production" or parsed_url.hostname not in local_hosts
    ):
        raise ValueError("CELERY_BROKER_URL must use TLS (rediss://) outside local development.")


def broker_ssl_options(url: str | None) -> dict[str, object] | None:
    if not url or urlsplit(url).scheme != "rediss":
        return None
    return {"ssl_cert_reqs": ssl.CERT_REQUIRED}


_local_envs = {"development", "dev", "local", "test"}
default_broker = (
    "redis://localhost:6379/0" if settings.app_env.lower() in _local_envs else None
)
if not settings.redis_url:
    logger.warning(
        "CELERY_BROKER_URL is not configured; Celery background dispatch is disabled%s.",
        " (falling back to localhost in development)" if default_broker else "",
    )
validate_broker_url(settings.redis_url, settings.app_env)

celery_app = Celery(
    "pns",
    broker=settings.redis_url or default_broker,
    include=[
        "app.tasks.jobs",
        "app.tasks.converter_tasks",
        "hotel_management.tasks",
    ],
)
celery_app.conf.update(
    accept_content=["json"],
    task_serializer="json",
    result_serializer="json",
    task_ignore_result=True,
    task_store_errors_even_if_ignored=False,
    task_acks_late=True,
    task_reject_on_worker_lost=True,
    task_track_started=True,
    task_time_limit=settings.celery_task_time_limit_seconds,
    task_soft_time_limit=max(1, settings.celery_task_time_limit_seconds - 60),
    task_default_queue="pns-default",
    task_queues=(
        Queue("pns-default"),
        Queue("pns-maintenance"),
        Queue("pns-converter"),
    ),
    task_routes={
        "pns.tasks.invalidate_image_cache": {"queue": "pns-maintenance"},
        "pns.tasks.dispatch_pending_jobs": {"queue": "pns-maintenance"},
        "pns.tasks.cleanup_background_jobs": {"queue": "pns-maintenance"},
        "pns.tasks.celery_connectivity_test": {"queue": "pns-maintenance"},
        "pns.tasks.convert_image_batch": {"queue": "pns-converter"},
        "pns.tasks.cleanup_converter_batches": {"queue": "pns-maintenance"},
        "pns.tasks.expire_hotel_booking_holds": {"queue": "pns-maintenance"},
        "pns.tasks.dispatch_hotel_email_outbox": {"queue": "pns-maintenance"},
    },
    worker_prefetch_multiplier=1,
    worker_max_tasks_per_child=500,
    worker_send_task_events=True,
    worker_cancel_long_running_tasks_on_connection_loss=True,
    task_send_sent_event=True,
    broker_use_ssl=broker_ssl_options(settings.redis_url),
    broker_connection_timeout=5,
    broker_connection_retry=True,
    broker_connection_retry_on_startup=True,
    broker_connection_max_retries=None,
    broker_heartbeat=30,
    broker_transport_options={
        "global_keyprefix": "pns:celery:",
        "socket_connect_timeout": 5,
        "socket_timeout": 10,
        "visibility_timeout": 3600,
        "health_check_interval": 30,
        "retry_on_timeout": True,
    },
    task_publish_retry=True,
    task_publish_retry_policy={
        "max_retries": 1,
        "interval_start": 0.2,
        "interval_step": 0.2,
        "interval_max": 1,
    },
    result_expires=3600,
    timezone="UTC",
    enable_utc=True,
    worker_concurrency=settings.celery_worker_concurrency,
    beat_schedule={
        "dispatch-pending-background-jobs": {
            "task": "pns.tasks.dispatch_pending_jobs",
            "schedule": settings.celery_job_dispatch_interval_seconds,
        },
        "cleanup-expired-background-jobs-daily": {
            "task": "pns.tasks.cleanup_background_jobs",
            "schedule": crontab(
                hour=settings.celery_job_cleanup_hour,
                minute=settings.celery_job_cleanup_minute,
            ),
        },
        "cleanup-expired-converter-batches": {
            "task": "pns.tasks.cleanup_converter_batches",
            "schedule": settings.converter_cleanup_interval_seconds,
        },
        "expire-hotel-booking-holds": {
            "task": "pns.tasks.expire_hotel_booking_holds",
            "schedule": 60.0,
        },
        "dispatch-hotel-email-outbox": {
            "task": "pns.tasks.dispatch_hotel_email_outbox",
            "schedule": settings.celery_job_dispatch_interval_seconds,
        },
    },
)
