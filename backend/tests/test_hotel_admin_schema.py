from __future__ import annotations

from uuid import uuid4

import pytest
from pydantic import ValidationError

from app.core.admin_types import ADMIN_PERMISSIONS
from app.main import fastapi_app
from hotel_management.api.hotel import router as hotel_router
from hotel_management.schemas.hotel import (
    BanquetHallPayload,
    HotelImageURLPayload,
    PhysicalRoomPayload,
    PublicBookingPayload,
    PublicCustomerPayload,
    RoomTypePayload,
)
from hotel_management.schemas.hotel_admin import RoomRatePlanPayload, RoomRatePlanPatch


def test_room_type_payload_rejects_capacity_under_configured_guests() -> None:
    with pytest.raises(ValidationError, match="Maximum occupancy"):
        RoomTypePayload(
            name="Family",
            slug="family",
            max_adults=2,
            max_children=2,
            max_occupancy=3,
        )


def test_banquet_payload_rejects_guest_limit_above_seating_capacity() -> None:
    with pytest.raises(ValidationError, match="Guest limits"):
        BanquetHallPayload(
            name="Grand Hall",
            slug="grand-hall",
            seating_capacity=100,
            max_guests=120,
        )


def test_physical_room_payload_requires_a_valid_operational_state() -> None:
    room = PhysicalRoomPayload(room_number="101", room_type_id=uuid4())
    assert room.operational_status == "active"
    assert room.housekeeping_status == "clean"

    with pytest.raises(ValidationError):
        PhysicalRoomPayload(
            room_number="101",
            room_type_id=uuid4(),
            operational_status="available",
        )
    with pytest.raises(ValidationError, match="retired"):
        PhysicalRoomPayload(
            room_number="101",
            room_type_id=uuid4(),
            operational_status="retired",
        )


def test_super_admin_permission_catalog_includes_hotel_management() -> None:
    assert {
        "rooms.read",
        "rooms.create",
        "rooms.update",
        "rooms.archive",
        "rooms.inventory.manage",
        "banquet.read",
        "banquet.create",
        "banquet.update",
        "banquet.archive",
        "customers.read",
        "customers.manage",
    }.issubset(ADMIN_PERMISSIONS)


def test_hotel_admin_endpoints_are_registered() -> None:
    app_paths = fastapi_app.openapi()["paths"]
    assert "/api/v1/hotel/admin/room-types" in app_paths
    assert "/api/v1/hotel/admin/physical-rooms" in app_paths
    assert "/api/v1/hotel/admin/physical-rooms/{room_id}" in app_paths
    assert "/api/v1/hotel/admin/physical-rooms/{room_id}/archive" in app_paths
    assert "/api/v1/hotel/admin/banquet-halls" in app_paths
    assert app_paths["/api/v1/hotel/admin/room-types/{room_type_id}/images/upload"]["post"]
    assert app_paths["/api/v1/hotel/admin/room-types/{room_type_id}/images/url"]["post"]
    assert app_paths["/api/v1/hotel/admin/room-images/{image_id}"]["patch"]
    assert app_paths["/api/v1/hotel/admin/banquet-halls/{hall_id}/images/upload"]["post"]
    assert app_paths["/api/v1/hotel/admin/banquet-images/{image_id}"]["delete"]
    assert "/api/v1/hotel/public/customers" in app_paths
    assert "/api/v1/hotel/public/customers/verify-email" in app_paths
    assert "/api/v1/hotel/public/bookings" in app_paths
    assert "/api/v1/hotel/admin/customers" in app_paths
    assert "/api/v1/hotel/admin/customers/{customer_id}/bookings" in app_paths
    assert "/api/v1/hotel/admin/room-calendar" in app_paths


def test_public_customer_payload_normalizes_email_and_requires_consent() -> None:
    payload = PublicCustomerPayload(
        full_name="Example Guest",
        email="Guest@Example.com",
        phone="+919876543210",
        consent_given=True,
    )
    assert payload.email == "guest@example.com"
    with pytest.raises(ValidationError):
        PublicCustomerPayload(
            full_name="Example Guest",
            email="guest@example.com",
            phone="9876543210",
            consent_given=False,
        )


def test_public_booking_requires_verified_customer_context_and_pay_at_hotel() -> None:
    booking = PublicBookingPayload(
        room_type_id=uuid4(),
        rate_plan_id=uuid4(),
        check_in="2027-01-10",
        check_out="2027-01-12",
        rooms=[{"adults": 2, "children": 1}],
        customer_id=uuid4(),
        customer_access_token="x" * 48,
        payment_method="pay_at_hotel",
        idempotency_key="request-unique-key-123",
    )
    assert booking.payment_method == "pay_at_hotel"
    with pytest.raises(ValidationError):
        PublicBookingPayload(
            room_type_id=uuid4(),
            rate_plan_id=uuid4(),
            check_in="2027-01-10",
            check_out="2027-01-12",
            rooms=[{"adults": 2, "children": 0}],
            customer_id=uuid4(),
            customer_access_token="x" * 48,
            payment_method="online",
            idempotency_key="request-unique-key-123",
        )


def test_hotel_image_url_requires_http_or_https() -> None:
    with pytest.raises(ValidationError):
        HotelImageURLPayload(image_url="javascript:alert(1)")
    payload = HotelImageURLPayload(image_url="https://images.example.test/hall.webp")
    assert str(payload.image_url).startswith("https://")


def test_room_rate_plan_accepts_admin_managed_booking_policy() -> None:
    payload = RoomRatePlanPayload(
        room_type_id=uuid4(),
        name="Flexible breakfast",
        booking_policy="Free cancellation until 48 hours before check-in.",
        base_price=6000,
    )
    assert payload.booking_policy == "Free cancellation until 48 hours before check-in."

    updated = RoomRatePlanPatch(booking_policy="Non-refundable.")
    assert updated.booking_policy == "Non-refundable."
    assert RoomRatePlanPatch(name="Updated name").model_dump(exclude_unset=True) == {
        "name": "Updated name"
    }
    with pytest.raises(ValidationError):
        RoomRatePlanPatch(booking_policy="x" * 4_001)


def test_hotel_image_mutations_require_image_permissions() -> None:
    expected = {
        "/hotel/admin/room-types/{room_type_id}/images/upload": "rooms.images.manage",
        "/hotel/admin/room-types/{room_type_id}/images/url": "rooms.images.manage",
        "/hotel/admin/room-images/{image_id}": "rooms.images.manage",
        "/hotel/admin/banquet-halls/{hall_id}/images/upload": "banquet.images.manage",
        "/hotel/admin/banquet-halls/{hall_id}/images/url": "banquet.images.manage",
        "/hotel/admin/banquet-images/{image_id}": "banquet.images.manage",
    }

    for path, permission in expected.items():
        route = next(route for route in hotel_router.routes if route.path == path)
        permission_dependencies = [
            dependency
            for dependency in route.dependant.dependencies
            if dependency.call.__qualname__ == "require_permission.<locals>.dependency"
        ]
        assert permission_dependencies
        assert permission_dependencies[0].call.__closure__[0].cell_contents == permission
