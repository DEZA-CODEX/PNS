from __future__ import annotations

from datetime import date, time
from decimal import Decimal
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

ShortServiceTag = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)
]


class StrictPayload(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class SpecificationPayload(StrictPayload):
    name: str = Field(min_length=1, max_length=120)
    value_type: Literal["text", "number", "boolean", "json"] = "text"
    display_order: int = Field(default=0, ge=0, le=10_000)
    is_archived: bool = False


class SpecificationPatch(StrictPayload):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    value_type: Literal["text", "number", "boolean", "json"] | None = None
    display_order: int | None = Field(default=None, ge=0, le=10_000)
    is_archived: bool | None = None


class SpecificationAssignment(StrictPayload):
    values: dict[UUID, Any] = Field(max_length=100)


class RoomRatePlanPayload(StrictPayload):
    room_type_id: UUID
    name: str = Field(min_length=1, max_length=120)
    booking_policy: str = Field(default="", max_length=4_000)
    meal_plan: str = Field(default="room_only", min_length=1, max_length=50)
    pricing_unit: Literal["night", "hour"] = "night"
    booking_mode: Literal["overnight", "hourly", "both"] = "overnight"
    base_price: Decimal = Field(ge=0, le=10_000_000)
    extra_adult_price: Decimal = Field(default=Decimal("0"), ge=0, le=1_000_000)
    extra_child_price: Decimal = Field(default=Decimal("0"), ge=0, le=1_000_000)
    food_price_per_person: Decimal = Field(default=Decimal("0"), ge=0, le=1_000_000)
    tax_percent: Decimal = Field(default=Decimal("0"), ge=0, le=100)
    base_adults: int = Field(default=2, ge=1, le=20)
    tax_mode: Literal["flat", "gst_slab"] = "flat"
    currency: str = Field(default="INR", min_length=3, max_length=3, pattern=r"^[A-Z]{3}$")
    valid_from: date | None = None
    valid_to: date | None = None
    check_in_time: time = time(14, 0)
    check_out_time: time = time(11, 0)
    is_active: bool = True

    @model_validator(mode="after")
    def validate_date_range(self) -> RoomRatePlanPayload:
        if self.valid_from and self.valid_to and self.valid_to < self.valid_from:
            raise ValueError("The rate end date must be on or after the start date.")
        return self


class RoomRatePlanPatch(StrictPayload):
    room_type_id: UUID | None = None
    name: str | None = Field(default=None, min_length=1, max_length=120)
    booking_policy: str = Field(default="", max_length=4_000)
    meal_plan: str | None = Field(default=None, min_length=1, max_length=50)
    pricing_unit: Literal["night", "hour"] | None = None
    booking_mode: Literal["overnight", "hourly", "both"] | None = None
    base_price: Decimal | None = Field(default=None, ge=0, le=10_000_000)
    extra_adult_price: Decimal | None = Field(default=None, ge=0, le=1_000_000)
    extra_child_price: Decimal | None = Field(default=None, ge=0, le=1_000_000)
    food_price_per_person: Decimal | None = Field(default=None, ge=0, le=1_000_000)
    tax_percent: Decimal | None = Field(default=None, ge=0, le=100)
    base_adults: int | None = Field(default=None, ge=1, le=20)
    tax_mode: Literal["flat", "gst_slab"] | None = None
    currency: str | None = Field(default=None, min_length=3, max_length=3, pattern=r"^[A-Z]{3}$")
    valid_from: date | None = None
    valid_to: date | None = None
    check_in_time: time | None = None
    check_out_time: time | None = None
    is_active: bool | None = None

    @model_validator(mode="after")
    def validate_date_range(self) -> RoomRatePlanPatch:
        if self.valid_from and self.valid_to and self.valid_to < self.valid_from:
            raise ValueError("The rate end date must be on or after the start date.")
        return self


class DailyRatePayload(StrictPayload):
    rate_date: date
    override_price: Decimal | None = Field(default=None, ge=0, le=10_000_000)
    adjustment_type: Literal[
        "fixed_increase", "fixed_decrease", "percentage_increase", "percentage_decrease"
    ] | None = None
    adjustment_value: Decimal | None = Field(default=None, ge=0, le=10_000_000)
    priority: int = Field(default=0, ge=0, le=10_000)
    reason: str = Field(default="", max_length=300)

    @model_validator(mode="after")
    def validate_adjustment(self) -> DailyRatePayload:
        is_override = self.override_price is not None
        has_any_adj = self.adjustment_type is not None or self.adjustment_value is not None
        has_full_adj = self.adjustment_type is not None and self.adjustment_value is not None
        if is_override and has_any_adj:
            raise ValueError("Set either an override price or an adjustment, not both.")
        if not is_override and not has_full_adj:
            raise ValueError("Set either an override price or an adjustment type and value.")
        if (
            self.adjustment_type == "percentage_decrease"
            and self.adjustment_value is not None
            and self.adjustment_value > 100
        ):
            raise ValueError("A percentage decrease cannot exceed 100 percent.")
        return self


class DailyRatePatch(StrictPayload):
    rate_date: date | None = None
    override_price: Decimal | None = Field(default=None, ge=0, le=10_000_000)
    adjustment_type: Literal[
        "fixed_increase", "fixed_decrease", "percentage_increase", "percentage_decrease"
    ] | None = None
    adjustment_value: Decimal | None = Field(default=None, ge=0, le=10_000_000)
    priority: int | None = Field(default=None, ge=0, le=10_000)
    reason: str | None = Field(default=None, max_length=300)


class BanquetPackagePayload(StrictPayload):
    hall_id: UUID
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=2_000)
    included_services: list[ShortServiceTag] = Field(default_factory=list, max_length=100)
    is_active: bool = True


class BanquetPackagePatch(StrictPayload):
    hall_id: UUID | None = None
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=2_000)
    included_services: list[ShortServiceTag] | None = Field(default=None, max_length=100)
    is_active: bool | None = None


class BanquetRatePlanPayload(StrictPayload):
    hall_id: UUID
    package_id: UUID | None = None
    name: str = Field(min_length=1, max_length=120)
    pricing_model: Literal["per_hour", "half_day", "full_day", "per_person", "package"]
    base_price: Decimal = Field(default=Decimal("0"), ge=0, le=10_000_000)
    per_person_price: Decimal = Field(default=Decimal("0"), ge=0, le=1_000_000)
    extra_hour_price: Decimal = Field(default=Decimal("0"), ge=0, le=1_000_000)
    decoration_charge: Decimal = Field(default=Decimal("0"), ge=0, le=1_000_000)
    tax_percent: Decimal = Field(default=Decimal("0"), ge=0, le=100)
    valid_from: date | None = None
    valid_to: date | None = None
    is_active: bool = True

    @model_validator(mode="after")
    def validate_rate(self) -> BanquetRatePlanPayload:
        if self.valid_from and self.valid_to and self.valid_to < self.valid_from:
            raise ValueError("The rate end date must be on or after the start date.")
        if self.pricing_model == "package" and self.package_id is None:
            raise ValueError("A package rate plan must reference a banquet package.")
        return self


class BanquetRatePlanPatch(StrictPayload):
    hall_id: UUID | None = None
    package_id: UUID | None = None
    name: str | None = Field(default=None, min_length=1, max_length=120)
    pricing_model: Literal["per_hour", "half_day", "full_day", "per_person", "package"] | None = None
    base_price: Decimal | None = Field(default=None, ge=0, le=10_000_000)
    per_person_price: Decimal | None = Field(default=None, ge=0, le=1_000_000)
    extra_hour_price: Decimal | None = Field(default=None, ge=0, le=1_000_000)
    decoration_charge: Decimal | None = Field(default=None, ge=0, le=1_000_000)
    tax_percent: Decimal | None = Field(default=None, ge=0, le=100)
    valid_from: date | None = None
    valid_to: date | None = None
    is_active: bool | None = None

    @model_validator(mode="after")
    def validate_date_range(self) -> BanquetRatePlanPatch:
        if self.valid_from and self.valid_to and self.valid_to < self.valid_from:
            raise ValueError("The rate end date must be on or after the start date.")
        return self
