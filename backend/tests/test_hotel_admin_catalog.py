from __future__ import annotations

from datetime import date
from uuid import uuid4

import pytest
from pydantic import ValidationError

from app.core.admin_types import ADMIN_PERMISSIONS
from app.main import fastapi_app
from hotel_management.backend.api.hotel_admin_catalog import router as hotel_admin_catalog_router
from hotel_management.backend.schemas.hotel_admin import (
    BanquetRatePlanPayload,
    DailyRatePayload,
    RoomRatePlanPayload,
    SpecificationPayload,
    SpecificationAssignment,
)


def test_room_rate_schema_rejects_reversed_validity_range() -> None:
    with pytest.raises(ValidationError, match="rate end date"):
        RoomRatePlanPayload(
            room_type_id=uuid4(),
            name="Flexible",
            base_price=100,
            valid_from=date(2027, 5, 2),
            valid_to=date(2027, 5, 1),
        )


def test_daily_rate_schema_requires_one_complete_adjustment() -> None:
    with pytest.raises(ValidationError, match="either an override price"):
        DailyRatePayload(rate_date=date(2027, 5, 1))
    with pytest.raises(ValidationError, match="100 percent"):
        DailyRatePayload(
            rate_date=date(2027, 5, 1),
            adjustment_type="percentage_decrease",
            adjustment_value=101,
        )


def test_banquet_package_rate_requires_package_reference() -> None:
    with pytest.raises(ValidationError, match="must reference a banquet package"):
        BanquetRatePlanPayload(
            hall_id=uuid4(),
            name="Package rate",
            pricing_model="package",
        )


def test_specification_assignment_rejects_non_uuid_keys() -> None:
    with pytest.raises(ValidationError):
        SpecificationAssignment(values={"not-a-uuid": "King bed"})


def test_specification_display_order_must_be_nonnegative() -> None:
    with pytest.raises(ValidationError):
        SpecificationPayload(name="Bed type", display_order=-1)


def test_hotel_catalog_openapi_routes_and_permissions_are_registered() -> None:
    openapi = fastapi_app.openapi()
    routes = {
        "/api/v1/hotel/admin/room-specifications": {"get", "post"},
        "/api/v1/hotel/admin/room-specifications/{specification_id}": {"patch"},
        "/api/v1/hotel/admin/room-specifications/{specification_id}/archive": {"post"},
        "/api/v1/hotel/admin/room-types/{room_type_id}/specifications": {"get", "put"},
        "/api/v1/hotel/admin/room-rate-plans": {"get", "post"},
        "/api/v1/hotel/admin/room-rate-plans/{rate_plan_id}": {"patch"},
        "/api/v1/hotel/admin/room-rate-plans/{rate_plan_id}/archive": {"post"},
        "/api/v1/hotel/admin/room-rate-plans/{rate_plan_id}/daily-rates": {"get", "post"},
        "/api/v1/hotel/admin/room-rate-plans/{rate_plan_id}/daily-rates/{daily_rate_id}": {
            "patch",
            "delete",
        },
        "/api/v1/hotel/admin/banquet-specifications": {"get", "post"},
        "/api/v1/hotel/admin/banquet-specifications/{specification_id}": {"patch"},
        "/api/v1/hotel/admin/banquet-specifications/{specification_id}/archive": {"post"},
        "/api/v1/hotel/admin/banquet-halls/{hall_id}/specifications": {"get", "put"},
        "/api/v1/hotel/admin/banquet-packages": {"get", "post"},
        "/api/v1/hotel/admin/banquet-packages/{package_id}": {"patch"},
        "/api/v1/hotel/admin/banquet-packages/{package_id}/archive": {"post"},
        "/api/v1/hotel/admin/banquet-rate-plans": {"get", "post"},
        "/api/v1/hotel/admin/banquet-rate-plans/{rate_plan_id}": {"patch"},
        "/api/v1/hotel/admin/banquet-rate-plans/{rate_plan_id}/archive": {"post"},
    }

    for path, methods in routes.items():
        assert path in openapi["paths"]
        assert methods.issubset(openapi["paths"][path])

    assert {
        "rooms.read",
        "rooms.inventory.manage",
        "rooms.pricing.manage",
        "banquet.read",
        "banquet.specifications.manage",
        "banquet.pricing.manage",
    }.issubset(ADMIN_PERMISSIONS)


def test_every_hotel_catalog_route_requires_a_catalog_permission() -> None:
    for route in hotel_admin_catalog_router.routes:
        permission_dependencies = [
            dependency
            for dependency in route.dependant.dependencies
            if dependency.call.__qualname__ == "require_permission.<locals>.dependency"
        ]
        assert permission_dependencies, route.path
        permission = permission_dependencies[0].call.__closure__[0].cell_contents
        assert permission in ADMIN_PERMISSIONS
