from __future__ import annotations

from typing import Any

import pytest

from app.core.config import Settings
from hotel_management.payments.factory import get_payment_provider
from hotel_management.services import email_delivery
from hotel_management import tasks as hotel_tasks


def test_pay_at_hotel_does_not_select_a_payment_provider() -> None:
    assert get_payment_provider("pay_at_hotel") is None
    with pytest.raises(RuntimeError, match="not configured"):
        get_payment_provider("online")


def test_booking_confirmation_email_includes_reservation_and_price_details() -> None:
    body = email_delivery.render_email(
        "booking_confirmation",
        {
            "bookingReference": "PNS-ABC123",
            "customerName": "Example Guest",
            "roomType": "Deluxe",
            "rooms": 1,
            "roomNumbers": ["101"],
            "checkIn": "2027-01-10",
            "checkOut": "2027-01-12",
            "guests": {"adults": 2, "children": 1},
            "mealPlan": "breakfast",
            "currency": "INR",
            "quote": {
                "total": "6000",
                "bookingPolicy": "Free cancellation until 48 hours before check-in.",
                "nightlyRates": [
                    {"date": "2027-01-10", "unitPrice": "2700", "rooms": 1, "subtotal": "2700"},
                    {"date": "2027-01-11", "unitPrice": "2700", "rooms": 1, "subtotal": "2700"},
                ],
                "breakdown": {"tax": "600", "taxPercent": "10"},
            },
            "hotelContactPhone": "+91 75984 98603",
            "hotelContactEmail": "fo@hotelpnsnakshatra.com",
        },
    )
    assert "PNS-ABC123" in body
    assert "101" in body
    assert "breakfast" in body
    assert "6,000.00" in body
    assert "Nightly price breakdown" in body
    assert "2027-01-10" in body
    assert "2,700.00 per room" in body
    assert "Pay at Hotel" in body
    assert "Free cancellation until 48 hours before check-in." in body
    assert "fo@hotelpnsnakshatra.com" in body


def test_email_outbox_records_delivery_failure_for_retry(monkeypatch: pytest.MonkeyPatch) -> None:
    statements: list[tuple[str, dict[str, Any] | None]] = []
    job = {
        "id": "outbox-1",
        "recipient_email": "guest@example.com",
        "email_type": "booking_confirmation",
        "subject": "Booking confirmed",
        "payload": {},
        "attempts": 1,
    }

    class Result:
        def mappings(self) -> Result:
            return self

        def all(self) -> list[dict[str, Any]]:
            return [job]

    class Connection:
        def execute(self, statement: Any, params: dict[str, Any] | None = None) -> Result:
            sql = str(statement)
            statements.append((sql, params))
            return Result()

    class Transaction:
        def __enter__(self) -> Connection:
            return Connection()

        def __exit__(self, *_args: object) -> None:
            return None

    class Engine:
        def begin(self) -> Transaction:
            return Transaction()

    monkeypatch.setattr(hotel_tasks, "get_worker_engine", lambda: Engine())

    def fail_send(**_kwargs: Any) -> None:
        raise RuntimeError("mail server unavailable")

    monkeypatch.setattr(hotel_tasks, "send_hotel_email", fail_send)
    result = hotel_tasks.dispatch_hotel_email_outbox.run()

    assert result == {"claimed": 1, "sent": 0, "failed": 1}
    retry_update = next(params for sql, params in statements if "last_error = :error" in sql)
    assert retry_update == {"id": "outbox-1", "status": "pending", "error": "RuntimeError"}


def test_email_sender_reports_missing_resend_configuration(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(email_delivery, "get_settings", lambda: Settings(_env_file=None))
    with pytest.raises(RuntimeError, match="Resend email delivery is not configured"):
        email_delivery.send_hotel_email(
            outbox_id="outbox-1",
            recipient="guest@example.com",
            subject="Booking",
            email_type="booking_confirmation",
            payload={},
        )


def test_email_sender_delivers_email_through_resend(monkeypatch: pytest.MonkeyPatch) -> None:
    settings = Settings(
        _env_file=None,
        resend_api_key="re_test_key",
        resend_from_email="onboarding@resend.dev",
    )
    monkeypatch.setattr(email_delivery, "get_settings", lambda: settings)
    monkeypatch.setattr(email_delivery.resend, "api_key", None)
    requests: list[dict[str, str]] = []
    monkeypatch.setattr(
        email_delivery.resend.Emails,
        "send",
        lambda request: requests.append(request),
    )

    email_delivery.send_hotel_email(
        outbox_id="outbox-1",
        recipient="guest@example.com",
        subject="Verify your email",
        email_type="customer_verification",
        payload={"customerName": "<Guest>", "verificationCode": "123456"},
    )

    assert email_delivery.resend.api_key == "re_test_key"
    assert requests == [
        {
            "from": "Hotel PNS Nakshatra <onboarding@resend.dev>",
            "to": "guest@example.com",
            "subject": "Verify your email",
            "text": (
                "Hello <Guest>,\n\n"
                "Your email verification code is 123456.\n"
                "It expires in 10 minutes.\n\n"
                "If you did not request this, you can ignore this email."
            ),
            "html": (
                "<pre>Hello &lt;Guest&gt;,\n\n"
                "Your email verification code is 123456.\n"
                "It expires in 10 minutes.\n\n"
                "If you did not request this, you can ignore this email.</pre>"
            ),
            "headers": {"X-PNS-Outbox-ID": "outbox-1"},
        }
    ]


def test_email_outbox_marks_provider_accepted_message_sent_and_removes_otp(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    statements: list[str] = []
    job = {
        "id": "outbox-verification",
        "recipient_email": "guest@example.com",
        "email_type": "customer_verification",
        "subject": "Verify your email",
        "payload": {"verificationCode": "123456"},
        "attempts": 1,
    }

    class Result:
        def mappings(self) -> Result:
            return self

        def all(self) -> list[dict[str, Any]]:
            return [job]

    class Connection:
        def execute(self, statement: Any, _params: dict[str, Any] | None = None) -> Result:
            statements.append(str(statement))
            return Result()

    class Transaction:
        def __enter__(self) -> Connection:
            return Connection()

        def __exit__(self, *_args: object) -> None:
            return None

    class Engine:
        def begin(self) -> Transaction:
            return Transaction()

    sent: list[str] = []

    monkeypatch.setattr(hotel_tasks, "get_worker_engine", lambda: Engine())
    monkeypatch.setattr(
        hotel_tasks,
        "send_hotel_email",
        lambda **kwargs: sent.append(kwargs["outbox_id"]),
    )

    assert hotel_tasks.dispatch_hotel_email_outbox.run() == {
        "claimed": 1,
        "sent": 1,
        "failed": 0,
    }
    assert sent == ["outbox-verification"]
    assert any("SET status = 'sent'" in statement for statement in statements)
    assert any("payload - 'verificationCode'" in statement for statement in statements)
    stale_recovery = next(
        statement for statement in statements if "stale delivery lease expired" in statement
    )
    assert "attempts >= 5 THEN 'failed' ELSE 'pending'" in stale_recovery
    claim = next(statement for statement in statements if "FOR UPDATE SKIP LOCKED" in statement)
    assert "attempts < 5" in claim


def test_email_outbox_stops_retrying_after_fifth_delivery_attempt(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    statements: list[tuple[str, dict[str, Any] | None]] = []
    job = {
        "id": "outbox-max-attempts",
        "recipient_email": "guest@example.com",
        "email_type": "booking_confirmation",
        "subject": "Booking confirmed",
        "payload": {},
        "attempts": 5,
    }

    class Result:
        def mappings(self) -> Result:
            return self

        def all(self) -> list[dict[str, Any]]:
            return [job]

    class Connection:
        def execute(self, statement: Any, params: dict[str, Any] | None = None) -> Result:
            statements.append((str(statement), params))
            return Result()

    class Transaction:
        def __enter__(self) -> Connection:
            return Connection()

        def __exit__(self, *_args: object) -> None:
            return None

    class Engine:
        def begin(self) -> Transaction:
            return Transaction()

    monkeypatch.setattr(hotel_tasks, "get_worker_engine", lambda: Engine())
    def fail_send(**kwargs: Any) -> None:
        raise RuntimeError(f"mail unavailable: {len(kwargs)}")

    monkeypatch.setattr(hotel_tasks, "send_hotel_email", fail_send)

    assert hotel_tasks.dispatch_hotel_email_outbox.run() == {
        "claimed": 1,
        "sent": 0,
        "failed": 1,
    }
    retry_update = next(params for sql, params in statements if "last_error = :error" in sql)
    assert retry_update == {
        "id": "outbox-max-attempts",
        "status": "failed",
        "error": "RuntimeError",
    }
