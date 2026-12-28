from datetime import datetime
from decimal import Decimal

from hotel_management.services.hotel_pricing import calculate_room_quote


def _quote(**plan):
    return calculate_room_quote(
        rate_plan={"base_price": "3000", "extra_adult_price": "800", **plan},
        check_in=datetime.fromisoformat("2027-01-10T14:00+05:30"),
        check_out=datetime.fromisoformat("2027-01-12T11:00+05:30"),
        adults=3,
        children=0,
        room_count=1,
        daily_rates={},
        meal_plan="room_only",
    )


def test_base_adults_from_rate_plan_is_used():
    assert _quote(base_adults=3)["breakdown"]["extraAdultCharges"] == Decimal("0.00")
    assert _quote(base_adults=1)["breakdown"]["extraAdultCharges"] == Decimal("3200.00")


def test_gst_slab_boundary():
    at = _quote(base_price="7500", base_adults=3, tax_mode="gst_slab")
    above = _quote(base_price="7501", base_adults=3, tax_mode="gst_slab")
    assert at["breakdown"]["tax"] == Decimal("750.00")
    assert above["breakdown"]["tax"] == Decimal("2700.36")
