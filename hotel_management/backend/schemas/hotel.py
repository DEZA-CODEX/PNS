from __future__ import annotations

from datetime import date, datetime, time
from decimal import Decimal
from typing import Any, Literal
from uuid import UUID

from pydantic import AnyHttpUrl, BaseModel, ConfigDict, Field, field_validator, model_validator


class StrictPayload(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class RoomTypePayload(StrictPayload):
    name: str = Field(min_length=1, max_length=120)
    slug: str = Field(min_length=1, max_length=140, pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
    description: str = Field(default="", max_length=5000)
    max_adults: int = Field(ge=0, le=30)
    max_children: int = Field(default=0, ge=0, le=30)
    max_occupancy: int = Field(ge=1, le=40)
    bed_configuration: str = Field(default="", max_length=250)
    room_size_sqm: Decimal | None = Field(default=None, gt=0, le=10000)
    display_order: int = Field(default=0, ge=0, le=10000)
    is_active: bool = True
    is_public: bool = False

    @model_validator(mode="after")
    def validate_capacity(self) -> RoomTypePayload:
        if self.max_occupancy < self.max_adults + self.max_children:
            raise ValueError("Maximum occupancy must cover the configured adult and child capacity.")
        return self


class RoomTypePatch(StrictPayload):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    slug: str | None = Field(default=None, min_length=1, max_length=140, pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
    description: str | None = Field(default=None, max_length=5000)
    max_adults: int | None = Field(default=None, ge=0, le=30)
    max_children: int | None = Field(default=None, ge=0, le=30)
    max_occupancy: int | None = Field(default=None, ge=1, le=40)
    bed_configuration: str | None = Field(default=None, max_length=250)
    room_size_sqm: Decimal | None = Field(default=None, gt=0, le=10000)
    display_order: int | None = Field(default=None, ge=0, le=10000)
    is_active: bool | None = None
    is_public: bool | None = None


class PhysicalRoomPayload(StrictPayload):
    room_number: str = Field(min_length=1, max_length=30)
    room_type_id: UUID
    floor: str | None = Field(default=None, max_length=80)
    operational_status: Literal["active", "out_of_service", "retired"] = "active"
    housekeeping_status: Literal["clean", "dirty", "in_progress", "inspected"] = "clean"
    maintenance_notes: str = Field(default="", max_length=2000)
    is_active: bool = True

    @model_validator(mode="after")
    def validate_retired_state(self) -> PhysicalRoomPayload:
        if self.operational_status == "retired" and self.is_active:
            raise ValueError("A retired physical room cannot remain active in inventory.")
        return self


class PhysicalRoomPatch(StrictPayload):
    room_number: str | None = Field(default=None, min_length=1, max_length=30)
    room_type_id: UUID | None = None
    floor: str | None = Field(default=None, max_length=80)
    operational_status: Literal["active", "out_of_service", "retired"] | None = None
    housekeeping_status: Literal["clean", "dirty", "in_progress", "inspected"] | None = None
    maintenance_notes: str | None = Field(default=None, max_length=2000)
    is_active: bool | None = None


class SpecificationPayload(StrictPayload):
    name: str = Field(min_length=1, max_length=120)
    value_type: Literal["text", "number", "boolean", "json"] = "text"
    is_archived: bool = False


class SpecificationAssignment(StrictPayload):
    values: dict[UUID, Any] = Field(max_length=100)


class RoomRatePayload(StrictPayload):
    name: str = Field(min_length=1, max_length=120)
    meal_plan: str = Field(default="room_only", min_length=1, max_length=50)
    pricing_unit: Literal["night", "hour"] = "night"
    booking_mode: Literal["overnight", "hourly", "both"] = "overnight"
    base_price: Decimal = Field(ge=0, le=10000000)
    extra_adult_price: Decimal = Field(default=Decimal("0"), ge=0, le=1000000)
    extra_child_price: Decimal = Field(default=Decimal("0"), ge=0, le=1000000)
    food_price_per_person: Decimal = Field(default=Decimal("0"), ge=0, le=1000000)
    tax_percent: Decimal = Field(default=Decimal("0"), ge=0, le=100)
    currency: str = Field(default="INR", min_length=3, max_length=3, pattern=r"^[A-Z]{3}$")
    valid_from: date | None = None
    valid_to: date | None = None
    check_in_time: time = time(14, 0)
    check_out_time: time = time(11, 0)
    is_active: bool = True

    @model_validator(mode="after")
    def validate_date_range(self) -> RoomRatePayload:
        if self.valid_from and self.valid_to and self.valid_to < self.valid_from:
            raise ValueError("The rate end date must be on or after the start date.")
        return self


class DailyRatePayload(StrictPayload):
    rate_date: date
    override_price: Decimal | None = Field(default=None, ge=0, le=10000000)
    adjustment_type: Literal[
        "fixed_increase", "fixed_decrease", "percentage_increase", "percentage_decrease"
    ] | None = None
    adjustment_value: Decimal | None = Field(default=None, ge=0, le=10000000)
    priority: int = Field(default=0, ge=0, le=10000)
    reason: str = Field(default="", max_length=300)

    @model_validator(mode="after")
    def validate_adjustment(self) -> DailyRatePayload:
        is_override = self.override_price is not None
        is_adjustment = self.adjustment_type is not None and self.adjustment_value is not None
        if is_override == is_adjustment:
            raise ValueError("Set either an override price or an adjustment type and value.")
        if self.adjustment_type is not None and self.adjustment_value is None:
            raise ValueError("An adjustment value is required.")
        if self.adjustment_type == "percentage_decrease" and self.adjustment_value > 100:
            raise ValueError("A percentage decrease cannot exceed 100 percent.")
        return self


class RoomReservationPayload(StrictPayload):
    full_name: str = Field(min_length=2, max_length=160)
    email: str | None = Field(default=None, max_length=254)
    phone: str = Field(min_length=5, max_length=40)
    room_type_id: UUID
    rate_plan_id: UUID
    check_in_at: datetime
    check_out_at: datetime
    adults: int = Field(ge=0, le=40)
    children: int = Field(default=0, ge=0, le=40)
    rooms: int = Field(default=1, ge=1, le=20)
    meal_plan: str = Field(default="room_only", min_length=1, max_length=50)

    @field_validator("email")
    @classmethod
    def validate_email(cls, value: str | None) -> str | None:
        if value is not None and ("@" not in value or value.startswith("@") or value.endswith("@")):
            raise ValueError("Enter a valid email address.")
        return value

    @model_validator(mode="after")
    def validate_stay(self) -> RoomReservationPayload:
        if self.check_in_at.tzinfo is None or self.check_out_at.tzinfo is None:
            raise ValueError("Check-in and check-out must include a timezone.")
        if self.check_out_at <= self.check_in_at:
            raise ValueError("Check-out must be later than check-in.")
        if self.adults + self.children < 1:
            raise ValueError("At least one guest is required.")
        return self


class RoomBlockPayload(StrictPayload):
    room_id: UUID
    start_at: datetime
    end_at: datetime
    reason: str = Field(min_length=2, max_length=500)

    @model_validator(mode="after")
    def validate_interval(self) -> RoomBlockPayload:
        if self.start_at.tzinfo is None or self.end_at.tzinfo is None:
            raise ValueError("Block times must include a timezone.")
        if self.end_at <= self.start_at:
            raise ValueError("The block end must be later than its start.")
        return self


class BanquetBlockPayload(StrictPayload):
    hall_id: UUID
    start_at: datetime
    end_at: datetime
    reason: str = Field(min_length=2, max_length=500)

    @model_validator(mode="after")
    def validate_interval(self) -> BanquetBlockPayload:
        if self.start_at.tzinfo is None or self.end_at.tzinfo is None:
            raise ValueError("Block times must include a timezone.")
        if self.end_at <= self.start_at:
            raise ValueError("The block end must be later than its start.")
        return self


class ReservationStatusPayload(StrictPayload):
    status: Literal[
        "confirmed",
        "cancelled",
        "checked_in",
        "checked_out",
        "completed",
        "expired",
    ]


class RoomQuotePayload(StrictPayload):
    room_type_id: UUID
    rate_plan_id: UUID
    check_in_at: datetime
    check_out_at: datetime
    adults: int = Field(ge=0, le=40)
    children: int = Field(default=0, ge=0, le=40)
    rooms: int = Field(default=1, ge=1, le=20)
    meal_plan: str = Field(default="room_only", min_length=1, max_length=50)

    @model_validator(mode="after")
    def validate_stay(self) -> RoomQuotePayload:
        if self.check_in_at.tzinfo is None or self.check_out_at.tzinfo is None:
            raise ValueError("Check-in and check-out must include a timezone.")
        if self.check_out_at <= self.check_in_at:
            raise ValueError("Check-out must be later than check-in.")
        if self.adults + self.children < 1:
            raise ValueError("At least one guest is required.")
        return self


class HotelImageURLPayload(StrictPayload):
    image_url: AnyHttpUrl
    image_category: Literal["gallery", "reference"] = "gallery"
    alt_text: str = Field(default="", max_length=500)
    display_order: int = Field(default=0, ge=0, le=10000)
    is_primary: bool = False


class HotelImagePatch(StrictPayload):
    image_category: Literal["gallery", "reference"] | None = None
    alt_text: str | None = Field(default=None, max_length=500)
    display_order: int | None = Field(default=None, ge=0, le=10000)
    is_primary: bool | None = None


class BanquetHallPayload(StrictPayload):
    name: str = Field(min_length=1, max_length=120)
    slug: str = Field(min_length=1, max_length=140, pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
    description: str = Field(default="", max_length=5000)
    seating_capacity: int = Field(ge=1, le=10000)
    min_guests: int = Field(default=1, ge=1, le=10000)
    max_guests: int = Field(ge=1, le=10000)
    dimensions: str = Field(default="", max_length=120)
    floor: str = Field(default="", max_length=80)
    facilities: list[str] = Field(default_factory=list, max_length=100)
    setup_buffer_minutes: int = Field(default=60, ge=0, le=1440)
    cleanup_buffer_minutes: int = Field(default=60, ge=0, le=1440)
    is_active: bool = True
    is_public: bool = False
    display_order: int = Field(default=0, ge=0, le=10000)

    @model_validator(mode="after")
    def validate_guest_range(self) -> BanquetHallPayload:
        if self.max_guests < self.min_guests or self.max_guests > self.seating_capacity:
            raise ValueError("Guest limits must fit within the hall seating capacity.")
        return self


class BanquetHallPatch(StrictPayload):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    slug: str | None = Field(default=None, min_length=1, max_length=140, pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
    description: str | None = Field(default=None, max_length=5000)
    seating_capacity: int | None = Field(default=None, ge=1, le=10000)
    min_guests: int | None = Field(default=None, ge=1, le=10000)
    max_guests: int | None = Field(default=None, ge=1, le=10000)
    dimensions: str | None = Field(default=None, max_length=120)
    floor: str | None = Field(default=None, max_length=80)
    facilities: list[str] | None = Field(default=None, max_length=100)
    setup_buffer_minutes: int | None = Field(default=None, ge=0, le=1440)
    cleanup_buffer_minutes: int | None = Field(default=None, ge=0, le=1440)
    is_active: bool | None = None
    is_public: bool | None = None
    display_order: int | None = Field(default=None, ge=0, le=10000)


class BanquetSpecificationPayload(StrictPayload):
    name: str = Field(min_length=1, max_length=120)
    value_type: Literal["text", "number", "boolean", "json"] = "text"
    is_archived: bool = False


class BanquetPackagePayload(StrictPayload):
    hall_id: UUID
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=2000)
    included_services: list[str] = Field(default_factory=list, max_length=100)
    is_active: bool = True


class BanquetRatePayload(StrictPayload):
    hall_id: UUID
    package_id: UUID | None = None
    name: str = Field(min_length=1, max_length=120)
    pricing_model: Literal["per_hour", "half_day", "full_day", "per_person", "package"]
    base_price: Decimal = Field(default=Decimal("0"), ge=0, le=10000000)
    per_person_price: Decimal = Field(default=Decimal("0"), ge=0, le=1000000)
    extra_hour_price: Decimal = Field(default=Decimal("0"), ge=0, le=1000000)
    decoration_charge: Decimal = Field(default=Decimal("0"), ge=0, le=1000000)
    tax_percent: Decimal = Field(default=Decimal("0"), ge=0, le=100)
    valid_from: date | None = None
    valid_to: date | None = None
    is_active: bool = True

    @model_validator(mode="after")
    def validate_rate_dates(self) -> BanquetRatePayload:
        if self.valid_from and self.valid_to and self.valid_to < self.valid_from:
            raise ValueError("The rate end date must be on or after the start date.")
        return self


class BanquetEnquiryPayload(StrictPayload):
    full_name: str = Field(min_length=2, max_length=160)
    email: str | None = Field(default=None, max_length=254)
    phone: str = Field(min_length=5, max_length=40)
    hall_id: UUID
    rate_plan_id: UUID
    package_id: UUID | None = None
    event_start_at: datetime
    event_end_at: datetime
    expected_guests: int = Field(ge=1, le=10000)
    additional_services: list[str] = Field(default_factory=list, max_length=100)
    notes: str = Field(default="", max_length=2000)

    @model_validator(mode="after")
    def validate_event(self) -> BanquetEnquiryPayload:
        if self.event_start_at.tzinfo is None or self.event_end_at.tzinfo is None:
            raise ValueError("Event times must include a timezone.")
        if self.event_end_at <= self.event_start_at:
            raise ValueError("The event end time must be later than the start time.")
        return self
