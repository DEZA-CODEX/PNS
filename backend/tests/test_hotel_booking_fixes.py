from datetime import date, datetime
from decimal import Decimal

from hotel_management.services.hotel_pricing import calculate_room_quote


def _quote(
    *,
    daily_rates=None,
    room_count=1,
    adults=3,
    children=0,
    meal_plan="room_only",
    **plan,
):
    return calculate_room_quote(
        rate_plan={"base_price": "3000", "extra_adult_price": "800", **plan},
        check_in=datetime.fromisoformat("2027-01-10T14:00+05:30"),
        check_out=datetime.fromisoformat("2027-01-12T11:00+05:30"),
        adults=adults,
        children=children,
        room_count=room_count,
        daily_rates=daily_rates or {},
        meal_plan=meal_plan,
    )


def test_base_adults_from_rate_plan_is_used():
    assert _quote(base_adults=3)["breakdown"]["extraAdultCharges"] == Decimal("0.00")
    assert _quote(base_adults=1)["breakdown"]["extraAdultCharges"] == Decimal("3200.00")


def test_gst_slab_boundary():
    at = _quote(base_price="7500", base_adults=3, tax_mode="gst_slab")
    above = _quote(base_price="7501", base_adults=3, tax_mode="gst_slab")
    assert at["breakdown"]["tax"] == Decimal("750.00")
    assert above["breakdown"]["tax"] == Decimal("2700.36")


def test_daily_overrides_and_adjustments_are_applied_to_their_nights():
    quote = _quote(
        base_adults=3,
        daily_rates={
            date(2027, 1, 10): {"override_price": "4000"},
            date(2027, 1, 11): {
                "adjustment_type": "percentage_increase",
                "adjustment_value": "10",
            },
        },
    )

    assert [night["unitPrice"] for night in quote["nightlyRates"]] == [
        Decimal("4000.00"),
        Decimal("3300.00"),
    ]
    assert quote["total"] == Decimal("7300.00")


def test_multi_room_quote_scales_room_subtotal_and_tax():
    quote = _quote(base_adults=2, room_count=2, adults=4, tax_percent="10")

    assert quote["breakdown"]["roomSubtotal"] == Decimal("12000.00")
    assert quote["breakdown"]["tax"] == Decimal("1200.00")
    assert quote["total"] == Decimal("13200.00")
