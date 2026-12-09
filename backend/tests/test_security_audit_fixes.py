from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.core.admin_types import ADMIN_PERMISSIONS
from app.core.cache import _key as cache_key
from app.core.config import Settings
from app.core.exceptions import ServiceUnavailableError
from app.core.rate_limit import LoginRateLimiter
from app.core.security import hash_password, verify_password
from app.main import app, fastapi_app
from app.repositories.admin_repository import _user_row, escape_ilike, public_user
from app.services.image_service import is_safe_public_image_url
from hotel_management.backend.api.hotel import _serialize_row
from hotel_management.backend.services.hotel_pricing import (
    calculate_banquet_quote,
    calculate_room_quote,
)


def test_c7_super_admin_permissions_include_jobs() -> None:
    assert "jobs.read" in ADMIN_PERMISSIONS
    assert "jobs.create" in ADMIN_PERMISSIONS


def test_c3_user_row_and_public_user_strip_password_hash() -> None:
    raw = {
        "id": "11111111-1111-1111-1111-111111111111",
        "email": "admin@hotelpnsnakshatra.com",
        "display_name": "Admin User",
        "password_hash": "$2b$12$secretsecretsecretsecretsecretsecretsecret",
        "status": "active",
        "role_id": "22222222-2222-2222-2222-222222222222",
        "role_name": "Super Admin",
        "created_at": "2026-01-01T00:00:00Z",
        "updated_at": "2026-01-01T00:00:00Z",
        "last_login_at": None,
    }
    row = _user_row(raw)
    assert row is not None
    assert "password_hash" not in row
    pub = public_user(row)
    assert "password_hash" not in pub
    assert pub["displayName"] == "Admin User"
    assert pub["roleName"] == "Super Admin"


def test_c5_login_rate_limiter_uses_consistent_prefixed_key_and_fails_closed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import app.core.rate_limit as rl_module

    stored: dict[str, int] = {}

    class FakeRedis:
        async def get(self, key: str):
            return stored.get(key)

        async def incr(self, key: str):
            stored[key] = stored.get(key, 0) + 1
            return stored[key]

        async def expire(self, key: str, ttl: int, nx: bool = False):
            return True

        async def delete(self, key: str):
            return 1 if stored.pop(key, None) is not None else 0

        async def ping(self):
            return True

    fake_settings = Settings(
        _env_file=None,
        redis_enabled=True,
        upstash_redis_rest_url="https://redis.example",
        upstash_redis_rest_token="token-123",
    )
    monkeypatch.setattr(rl_module, "get_settings", lambda: fake_settings)
    monkeypatch.setattr(rl_module, "get_redis", lambda: FakeRedis())

    limiter = LoginRateLimiter(maximum=2, window_seconds=60)
    expected_key = cache_key("login-rate-limit:203.0.113.10")
    asyncio.run(limiter.record_failure("203.0.113.10"))
    assert expected_key in stored
    assert not asyncio.run(limiter.is_limited("203.0.113.10"))
    asyncio.run(limiter.record_failure("203.0.113.10"))
    assert asyncio.run(limiter.is_limited("203.0.113.10"))
    asyncio.run(limiter.clear("203.0.113.10"))
    assert not asyncio.run(limiter.is_limited("203.0.113.10"))

    class BrokenRedis:
        async def get(self, key: str):
            raise OSError("network down")

    monkeypatch.setattr(rl_module, "get_redis", lambda: BrokenRedis())
    with pytest.raises(ServiceUnavailableError):
        asyncio.run(limiter.is_limited("203.0.113.10"))


def test_c6_csrf_blocks_untrusted_origin_and_preflight_free_cookie_post() -> None:
    with TestClient(app, base_url="https://testserver") as client:
        bad_origin = client.post(
            "/api/v1/admin/auth/logout",
            headers={"Origin": "https://evil.example"},
        )
        assert bad_origin.status_code == 403
        assert bad_origin.json()["error"]["code"] == "csrf_failed"

        client.cookies.set("pns_admin_session", "fake-cookie-token")
        simple_post = client.post(
            "/api/v1/admin/auth/logout",
            content="plain text",
            headers={"Content-Type": "text/plain"},
        )
        assert simple_post.status_code == 403
        assert simple_post.json()["error"]["code"] == "csrf_failed"


def test_c8_cors_allows_idempotency_key_and_csrf_headers() -> None:
    assert "idempotency-key" in {h.lower() for h in app.allow_headers}
    assert "x-requested-with" in {h.lower() for h in app.allow_headers}


def test_security_headers_and_request_id_sanitization() -> None:
    with TestClient(app, base_url="https://testserver") as client:
        response = client.get(
            "/health/live",
            headers={"X-Request-ID": "bad\r\nvalue with spaces!"},
        )
        assert response.status_code == 200
        assert response.headers["X-Content-Type-Options"] == "nosniff"
        assert response.headers["X-Frame-Options"] == "DENY"
        assert response.headers["X-Request-ID"] != "bad\r\nvalue with spaces!"


def test_m10_long_passwords_do_not_truncate_at_72_bytes() -> None:
    prefix = "A" * 80
    pw1 = prefix + "1"
    pw2 = prefix + "2"
    hashed = hash_password(pw1)
    assert verify_password(pw1, hashed)
    assert not verify_password(pw2, hashed)


def test_external_image_url_rejects_http_and_private_ips() -> None:
    assert is_safe_public_image_url("https://cdn.example.com/photo.webp")
    assert not is_safe_public_image_url("http://cdn.example.com/photo.webp")
    assert not is_safe_public_image_url("https://127.0.0.1/photo.webp")
    assert not is_safe_public_image_url("https://169.254.169.254/latest/meta-data/")
    assert not is_safe_public_image_url("https://localhost/photo.webp")


def test_escape_ilike_escapes_wildcards() -> None:
    assert escape_ilike(r"100%_test\x") == r"100\%\_test\\x"


def test_hotel_range_serialization_and_pricing_bounds() -> None:
    fake_range = SimpleNamespace(
        lower=datetime(2026, 12, 10, 14, 0, tzinfo=timezone.utc),
        upper=datetime(2026, 12, 12, 11, 0, tzinfo=timezone.utc),
    )
    serialized = _serialize_row({"id": "1", "blocked_during": fake_range})
    assert serialized["blocked_during"] == {
        "start": "2026-12-10T14:00:00+00:00",
        "end": "2026-12-12T11:00:00+00:00",
    }

    banquet_quote = calculate_banquet_quote(
        rate_plan={"pricing_model": "per_hour", "base_price": Decimal("1000"), "tax_percent": Decimal("18")},
        start_at=datetime(2026, 12, 10, 10, 0, 0, tzinfo=timezone.utc),
        end_at=datetime(2026, 12, 10, 11, 0, 0, 900_000, tzinfo=timezone.utc),
        guests=10,
    )
    assert banquet_quote["hours"] == 2
    assert banquet_quote["breakdown"]["subtotal"] + banquet_quote["breakdown"]["tax"] == banquet_quote["total"]

    with pytest.raises(ValueError, match="90 nights"):
        calculate_room_quote(
            rate_plan={"base_price": Decimal("3000"), "tax_percent": Decimal("12")},
            check_in=datetime(2026, 12, 10, 14, 0, tzinfo=timezone.utc),
            check_out=datetime(2027, 6, 10, 11, 0, tzinfo=timezone.utc),
            adults=2,
            children=0,
            room_count=1,
            daily_rates={},
            meal_plan="room_only",
        )
