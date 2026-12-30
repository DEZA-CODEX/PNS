from __future__ import annotations

import asyncio
import ipaddress
import logging
import time

import httpx
from fastapi import Request
from upstash_redis.errors import UpstashError

from app.core.cache import _key as prefixed_cache_key
from app.core.cache import close_redis, get_redis
from app.core.config import get_settings
from app.core.exceptions import ServiceUnavailableError

logger = logging.getLogger("pns.rate_limit")

_REDIS_ERRORS = (UpstashError, httpx.HTTPError, OSError, TimeoutError)
_MAX_MEMORY_ENTRIES = 10_000


def extract_client_ip(request: Request) -> str:
    """Resolve client IP without trusting spoofable leftmost X-Forwarded-For entries."""
    settings = get_settings()
    direct_host = request.client.host if request.client and request.client.host else "unknown"
    trusted_hops = getattr(settings, "trusted_proxy_hops", 0)
    if trusted_hops <= 0:
        return direct_host
    forwarded = request.headers.get("x-forwarded-for", "")
    if not forwarded:
        return direct_host
    parts = [item.strip() for item in forwarded.split(",") if item.strip()]
    if not parts:
        return direct_host
    index = max(0, len(parts) - trusted_hops)
    candidate = parts[index]
    try:
        return str(ipaddress.ip_address(candidate))
    except ValueError:
        return direct_host


def _prune_memory_store(store: dict[str, tuple[int, float]], now: float) -> None:
    if len(store) < _MAX_MEMORY_ENTRIES:
        return
    expired = [key for key, (_, reset_at) in store.items() if reset_at <= now]
    for key in expired:
        store.pop(key, None)
    if len(store) >= _MAX_MEMORY_ENTRIES:
        overflow = len(store) - (_MAX_MEMORY_ENTRIES // 2)
        for key, _ in sorted(store.items(), key=lambda item: item[1][1])[:overflow]:
            store.pop(key, None)


class LoginRateLimiter:
    def __init__(self, maximum: int = 5, window_seconds: int = 15 * 60) -> None:
        self.maximum = maximum
        self.window_seconds = window_seconds
        self._attempts: dict[str, tuple[int, float]] = {}
        self._lock = asyncio.Lock()

    def _is_redis_configured(self) -> bool:
        settings = get_settings()
        return bool(
            settings.redis_enabled
            and settings.upstash_redis_rest_url
            and settings.upstash_redis_rest_token
        )

    def _require_redis(self):
        redis = get_redis()
        if redis is None:
            raise ServiceUnavailableError("Login protection is temporarily unavailable.")
        return redis

    async def is_limited(self, key: str) -> bool:
        if self._is_redis_configured():
            timeout = get_settings().redis_timeout_seconds
            try:
                redis = self._require_redis()
                count = await asyncio.wait_for(
                    redis.get(self._redis_key(key)),
                    timeout=timeout,
                )
            except _REDIS_ERRORS as error:
                logger.exception("Shared login rate-limit store is unavailable")
                raise ServiceUnavailableError(
                    "Login protection is temporarily unavailable."
                ) from error
            return int(count or 0) >= self.maximum
        async with self._lock:
            now = time.monotonic()
            count, reset_at = self._attempts.get(key, (0, 0.0))
            if reset_at <= now:
                self._attempts.pop(key, None)
                return False
            return count >= self.maximum

    async def record_failure(self, key: str) -> None:
        if self._is_redis_configured():
            timeout = get_settings().redis_timeout_seconds
            redis_key = self._redis_key(key)
            try:
                redis = self._require_redis()
                count = await asyncio.wait_for(redis.incr(redis_key), timeout=timeout)
                if int(count) == 1:
                    await asyncio.wait_for(
                        redis.expire(redis_key, self.window_seconds),
                        timeout=timeout,
                    )
                else:
                    await asyncio.wait_for(
                        redis.expire(redis_key, self.window_seconds, nx=True),
                        timeout=timeout,
                    )
            except _REDIS_ERRORS as error:
                logger.exception("Shared login rate-limit store is unavailable")
                raise ServiceUnavailableError(
                    "Login protection is temporarily unavailable."
                ) from error
            return
        async with self._lock:
            now = time.monotonic()
            _prune_memory_store(self._attempts, now)
            count, reset_at = self._attempts.get(key, (0, 0.0))
            if reset_at <= now:
                count, reset_at = 0, now + self.window_seconds
            self._attempts[key] = (count + 1, reset_at)

    async def clear(self, key: str) -> None:
        if self._is_redis_configured():
            timeout = get_settings().redis_timeout_seconds
            try:
                redis = self._require_redis()
                await asyncio.wait_for(
                    redis.delete(self._redis_key(key)),
                    timeout=timeout,
                )
            except _REDIS_ERRORS as error:
                logger.exception("Shared login rate-limit store is unavailable")
                raise ServiceUnavailableError(
                    "Login protection is temporarily unavailable."
                ) from error
            return
        async with self._lock:
            self._attempts.pop(key, None)

    async def health_check(self) -> bool | None:
        if not self._is_redis_configured():
            return None
        timeout = get_settings().redis_timeout_seconds
        redis = get_redis()
        if redis is None:
            return False
        try:
            return bool(await asyncio.wait_for(redis.ping(), timeout=timeout))
        except _REDIS_ERRORS:
            logger.warning("Shared login rate-limit health check failed.", exc_info=True)
            return False

    def _redis_key(self, key: str) -> str:
        return prefixed_cache_key(f"login-rate-limit:{key}")

    async def close(self) -> None:
        await close_redis()


class FixedWindowRateLimiter:
    """Reusable Redis-backed (with bounded in-memory fallback) rate limiter for public endpoints."""

    def __init__(self, namespace: str, maximum: int, window_seconds: int) -> None:
        self.namespace = namespace
        self.maximum = maximum
        self.window_seconds = window_seconds
        self._buckets: dict[str, tuple[int, float]] = {}
        self._lock = asyncio.Lock()

    async def allow(self, key: str) -> bool:
        settings = get_settings()
        if (
            settings.redis_enabled
            and settings.upstash_redis_rest_url
            and settings.upstash_redis_rest_token
        ):
            redis = get_redis()
            if redis is not None:
                redis_key = prefixed_cache_key(f"rl:{self.namespace}:{key}")
                try:
                    count = await asyncio.wait_for(
                        redis.incr(redis_key),
                        timeout=settings.redis_timeout_seconds,
                    )
                    await asyncio.wait_for(
                        redis.expire(redis_key, self.window_seconds, nx=True),
                        timeout=settings.redis_timeout_seconds,
                    )
                    return int(count) <= self.maximum
                except _REDIS_ERRORS:
                    logger.warning(
                        "Redis rate limit %s unavailable; falling back to local memory.",
                        self.namespace,
                    )
        async with self._lock:
            now = time.monotonic()
            _prune_memory_store(self._buckets, now)
            count, reset_at = self._buckets.get(key, (0, 0.0))
            if reset_at <= now:
                count, reset_at = 0, now + self.window_seconds
            count += 1
            self._buckets[key] = (count, reset_at)
            return count <= self.maximum


login_rate_limiter = LoginRateLimiter()
public_booking_rate_limiter = FixedWindowRateLimiter("public-booking", maximum=10, window_seconds=900)
public_quote_rate_limiter = FixedWindowRateLimiter("public-quote", maximum=60, window_seconds=300)
public_customer_rate_limiter = FixedWindowRateLimiter(
    "public-customer-verification", maximum=8, window_seconds=900
)
converter_rate_limiter = FixedWindowRateLimiter("converter-upload", maximum=10, window_seconds=300)
