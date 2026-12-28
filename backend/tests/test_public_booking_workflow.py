from __future__ import annotations

import asyncio
from datetime import date
from uuid import uuid4

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from starlette.requests import Request

from hotel_management.api.hotel import (
    _guest_room_capacity_error,
    _idempotent_booking_replay,
    _resolve_idempotency_key,
    _room_capacity_error,
)
from hotel_management.schemas.hotel import GuestOccupancy, PublicBookingPayload, PublicCustomerPayload
from hotel_management.services.customer_service import customer_identity_lock_key


def test_customer_email_is_normalized_for_reusable_profile_lookup() -> None:
    customer = PublicCustomerPayload(
        full_name=" Example Guest ",
        email="Guest@Example.com",
        phone="+919876543210",
        consent_given=True,
    )
    assert customer.full_name == "Example Guest"
    assert customer.email == "guest@example.com"


def test_customer_creation_lock_key_is_shared_across_registration_flows() -> None:
    public_key = customer_identity_lock_key(
        email=" Guest@Example.com ", phone="+919876543210"
    )
    banquet_key = customer_identity_lock_key(
        email="guest@example.com", phone="+919876543210"
    )

    assert public_key == banquet_key == "email:guest@example.com"


@pytest.mark.parametrize("email", ["not-an-email", "guest@", "guest @example.com"])
def test_customer_rejects_malformed_email(email: str) -> None:
    with pytest.raises(ValidationError):
        PublicCustomerPayload(
            full_name="Example Guest",
            email=email,
            phone="+919876543210",
            consent_given=True,
        )


@pytest.mark.parametrize("phone", ["9876543210", "+0123456789", "+1", "+919876543210x"])
def test_customer_requires_e164_mobile_number(phone: str) -> None:
    with pytest.raises(ValidationError):
        PublicCustomerPayload(
            full_name="Example Guest",
            email="guest@example.com",
            phone=phone,
            consent_given=True,
        )


def test_customer_requires_explicit_personal_data_consent() -> None:
    with pytest.raises(ValidationError):
        PublicCustomerPayload(
            full_name="Example Guest",
            email="guest@example.com",
            phone="+919876543210",
            consent_given=False,
        )


def _booking(**overrides: object) -> PublicBookingPayload:
    values: dict[str, object] = {
        "room_type_id": uuid4(),
        "rate_plan_id": uuid4(),
        "check_in": date(2027, 1, 10),
        "check_out": date(2027, 1, 12),
        "rooms": [{"adults": 2, "children": 1}],
        "customer_id": uuid4(),
        "customer_access_token": "x" * 48,
        "payment_method": "pay_at_hotel",
        "idempotency_key": "request-unique-key-123",
    }
    values.update(overrides)
    return PublicBookingPayload(**values)


def test_public_booking_defaults_to_pay_at_hotel_without_online_payment() -> None:
    booking = _booking()
    assert booking.payment_method == "pay_at_hotel"
    assert booking.rooms[0] == GuestOccupancy(adults=2, children=1)


def test_public_booking_rejects_online_payment_until_provider_is_configured() -> None:
    with pytest.raises(ValidationError):
        _booking(payment_method="online")


def test_public_booking_requires_a_positive_stay() -> None:
    with pytest.raises(ValidationError, match="later than check-in"):
        _booking(check_out=date(2027, 1, 10))


def test_public_booking_requires_at_least_one_guest() -> None:
    with pytest.raises(ValidationError, match="At least one guest"):
        _booking(rooms=[{"adults": 0, "children": 0}])


@pytest.mark.parametrize("key", ["too short", "invalid key with spaces", "x" * 129])
def test_idempotency_key_rejects_ambiguous_or_oversized_values(key: str) -> None:
    with pytest.raises((HTTPException, ValidationError)):
        if len(key) == 129 or " " in key or len(key) < 16:
            _booking(idempotency_key=key)
        else:
            _resolve_idempotency_key(key)


def test_idempotency_key_is_preserved_for_safe_retry() -> None:
    key = "request-unique-key-123"
    assert _resolve_idempotency_key(key) == key


def test_idempotency_key_is_generated_when_header_is_absent() -> None:
    generated = _resolve_idempotency_key(None)
    assert len(generated) == 36


def test_each_room_must_respect_adult_capacity() -> None:
    error = _guest_room_capacity_error(
        {"max_adults": 2, "max_children": 2, "max_occupancy": 3},
        [GuestOccupancy(adults=3, children=0)],
    )
    assert error == "Room 1 exceeds the maximum of 2 adults."


def test_each_room_must_respect_child_capacity() -> None:
    error = _guest_room_capacity_error(
        {"max_adults": 2, "max_children": 1, "max_occupancy": 3},
        [GuestOccupancy(adults=1, children=2)],
    )
    assert error == "Room 1 exceeds the maximum of 1 children."


def test_each_room_must_respect_total_occupancy() -> None:
    error = _guest_room_capacity_error(
        {"max_adults": 3, "max_children": 3, "max_occupancy": 3},
        [GuestOccupancy(adults=2, children=2)],
    )
    assert error == "Room 1 exceeds the maximum occupancy of 3 guests."


def test_valid_guest_occupancy_is_accepted() -> None:
    assert _guest_room_capacity_error(
        {"max_adults": 2, "max_children": 2, "max_occupancy": 3},
        [GuestOccupancy(adults=2, children=1), GuestOccupancy(adults=1, children=2)],
    ) is None


def test_search_rejects_children_when_room_type_has_no_child_capacity() -> None:
    error = _room_capacity_error(
        {"max_adults": 2, "max_children": 0, "max_occupancy": 2},
        adults=1,
        children=1,
        requested_rooms=1,
    )
    assert error == "This room type is not configured to accommodate child guests. Choose another room type."


def test_search_rejects_adults_when_room_type_has_no_adult_capacity() -> None:
    error = _room_capacity_error(
        {"max_adults": 0, "max_children": 2, "max_occupancy": 2},
        adults=1,
        children=0,
        requested_rooms=1,
    )
    assert error == "This room type is not configured to accommodate adult guests. Choose another room type."


def _existing_booking(request_snapshot: dict[str, object]) -> dict[str, object]:
    return {
        "id": uuid4(),
        "booking_reference": "PNS-ABC123",
        "status": "confirmed",
        "payment_status": "unpaid",
        "payment_method": "pay_at_hotel",
        "total": "6000.00",
        "currency": "INR",
        "pricing_snapshot": {
            "request": request_snapshot,
            "quote": {"total": "6000.00"},
        },
        "check_in_at": "2027-01-10T14:00:00+05:30",
        "check_out_at": "2027-01-12T11:00:00+05:30",
        "room_numbers": ["101"],
    }


class _ReplayResult:
    def __init__(self, row: dict[str, object]) -> None:
        self.row = row

    def mappings(self) -> _ReplayResult:
        return self

    def first(self) -> dict[str, object]:
        return self.row


class _ReplayDatabase:
    def __init__(self, row: dict[str, object]) -> None:
        self.row = row

    async def execute(self, statement: object, params: object = None) -> _ReplayResult:
        del statement, params
        return _ReplayResult(self.row)


def _request() -> Request:
    request = Request(
        {
            "type": "http",
            "method": "GET",
            "path": "/",
            "query_string": b"",
            "headers": [],
        }
    )
    request.state.request_id = "request-1"
    return request


def test_duplicate_booking_request_replays_original_confirmation() -> None:
    snapshot = {"customer_id": "customer-1", "check_in": "2027-01-10"}
    replay = asyncio.run(
        _idempotent_booking_replay(
            _ReplayDatabase(_existing_booking(snapshot)),  # type: ignore[arg-type]
            _request(),
            "request-unique-key-123",
            snapshot,
            "room",
        )
    )
    assert replay is not None
    assert replay["bookingReference"] == "PNS-ABC123"
    assert replay["paymentStatus"] == "unpaid"
    assert replay["paymentMethod"] == "pay_at_hotel"
    assert replay["roomNumbers"] == ["101"]
    assert replay["idempotentReplay"] is True


def test_reusing_booking_idempotency_key_with_different_request_conflicts() -> None:
    stored_snapshot = {"customer_id": "customer-1", "check_in": "2027-01-10"}
    with pytest.raises(HTTPException) as error:
        asyncio.run(
            _idempotent_booking_replay(
                _ReplayDatabase(_existing_booking(stored_snapshot)),  # type: ignore[arg-type]
                _request(),
                "request-unique-key-123",
                {"customer_id": "customer-1", "check_in": "2027-01-11"},
                "room",
            )
        )
    assert error.value.status_code == 409
