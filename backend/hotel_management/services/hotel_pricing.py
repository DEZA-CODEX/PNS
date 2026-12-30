from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

CENT = Decimal("0.01")
ZERO = Decimal("0")
MAX_STAY_NIGHTS = 90
MAX_BANQUET_DAYS = 14
MAX_MONEY_TOTAL = Decimal("9999999999.99")


def get_hotel_timezone(tz_name: str = "Asia/Kolkata") -> ZoneInfo | timezone:
    try:
        return ZoneInfo(tz_name)
    except ZoneInfoNotFoundError:
        return timezone(timedelta(hours=5, minutes=30))


def to_hotel_local(value: datetime, tz_name: str = "Asia/Kolkata") -> datetime:
    tz = get_hotel_timezone(tz_name)
    if value.tzinfo is None:
        return value.replace(tzinfo=tz)
    return value.astimezone(tz)


def money(value: Decimal | int | str) -> Decimal:
    return Decimal(value).quantize(CENT, rounding=ROUND_HALF_UP)


def apply_daily_adjustment(base: Decimal, rate: dict[str, Any] | None) -> Decimal:
    if not rate:
        return base
    if rate.get("override_price") is not None:
        return Decimal(rate["override_price"])
    amount = Decimal(rate.get("adjustment_value") or 0)
    kind = rate.get("adjustment_type")
    if kind == "fixed_increase":
        return base + amount
    if kind == "fixed_decrease":
        return max(ZERO, base - amount)
    if kind == "percentage_increase":
        return base * (Decimal("1") + amount / Decimal("100"))
    if kind == "percentage_decrease":
        return base * (Decimal("1") - amount / Decimal("100"))
    return base


# Confirm these with your accountant before setting any plan to "gst_slab".
GST_SLAB_LIMIT = Decimal("7500")
GST_LOW_PERCENT = Decimal("5")
GST_HIGH_PERCENT = Decimal("18")


def _split(total: int, parts: int) -> list[int]:
    return [total // parts + (1 if i < total % parts else 0) for i in range(parts)]


def calculate_room_quote(
    *,
    rate_plan: dict[str, Any],
    check_in: datetime,
    check_out: datetime,
    adults: int,
    children: int,
    room_count: int,
    daily_rates: dict[date, dict[str, Any]],
    meal_plan: str,
    hotel_timezone: str = "Asia/Kolkata",
) -> dict[str, Any]:
    local_in = to_hotel_local(check_in, hotel_timezone)
    local_out = to_hotel_local(check_out, hotel_timezone)
    start = local_in.date()
    end = local_out.date()
    nights = (end - start).days
    if nights <= 0:
        raise ValueError("The stay must include at least one night in the hotel timezone.")
    if nights > MAX_STAY_NIGHTS:
        raise ValueError(f"Stays cannot exceed {MAX_STAY_NIGHTS} nights per reservation.")
    base_price = Decimal(rate_plan["base_price"])
    room_subtotal = ZERO
    nightly = []
    for offset in range(nights):
        rate_date = start + timedelta(days=offset)
        nightly_rate = money(apply_daily_adjustment(base_price, daily_rates.get(rate_date)))
        nightly_amount = money(nightly_rate * room_count)
        room_subtotal += nightly_amount
        nightly.append(
            {
                "date": rate_date.isoformat(),
                "unitPrice": nightly_rate,
                "rooms": room_count,
                "subtotal": nightly_amount,
            }
        )

    base_adults_per_room = int(rate_plan.get("base_adults", 2))
    extra_adults = max(adults - (base_adults_per_room * room_count), 0)
    adult_total = money(Decimal(rate_plan.get("extra_adult_price") or 0) * extra_adults * nights)
    child_total = money(Decimal(rate_plan.get("extra_child_price") or 0) * children * nights)
    food_per_person = Decimal(rate_plan.get("food_price_per_person") or 0)
    food_total = (
        money(food_per_person * (adults + children) * nights)
        if meal_plan != "room_only"
        else ZERO
    )
    subtotal = money(room_subtotal + adult_total + child_total + food_total)
    tax_percent: Decimal | None = Decimal(rate_plan.get("tax_percent") or 0)
    if rate_plan.get("tax_mode") == "gst_slab":
        # Guests are spread evenly, because the request only carries totals.
        with_food = food_per_person if meal_plan != "room_only" else ZERO
        extra_adult_price = Decimal(rate_plan.get("extra_adult_price") or 0)
        extra_child_price = Decimal(rate_plan.get("extra_child_price") or 0)
        shares = list(zip(
            _split(extra_adults, room_count),
            _split(adults, room_count),
            _split(children, room_count),
        ))
        tax = ZERO
        percents = set()
        for night in nightly:
            for extras, room_adults, room_children in shares:
                value = money(
                    night["unitPrice"]
                    + extra_adult_price * extras
                    + extra_child_price * room_children
                    + with_food * (room_adults + room_children)
                )
                percent = GST_LOW_PERCENT if value <= GST_SLAB_LIMIT else GST_HIGH_PERCENT
                percents.add(percent)
                tax += money(value * percent / Decimal("100"))
        tax_percent = percents.pop() if len(percents) == 1 else None
    else:
        tax = money(subtotal * tax_percent / Decimal("100"))
    total = money(subtotal + tax)
    if total > MAX_MONEY_TOTAL:
        raise ValueError("Calculated reservation total exceeds supported limits.")

    return {
        "currency": str(rate_plan.get("currency") or "INR").strip(),
        "nights": nights,
        "rooms": room_count,
        "mealPlan": meal_plan,
        "nightlyRates": nightly,
        "breakdown": {
            "roomSubtotal": room_subtotal,
            "extraAdultCharges": adult_total,
            "extraChildCharges": child_total,
            "foodCharges": food_total,
            "subtotal": subtotal,
            "taxPercent": tax_percent,
            "tax": tax,
            "total": total,
        },
        "total": total,
    }


def _ceil_hours(duration: timedelta) -> int:
    total_microseconds = (
        (duration.days * 86_400 + duration.seconds) * 1_000_000 + duration.microseconds
    )
    if total_microseconds <= 0:
        raise ValueError("The event end time must be later than the start time.")
    hour_microseconds = 3_600 * 1_000_000
    return max(1, (total_microseconds + hour_microseconds - 1) // hour_microseconds)


def calculate_banquet_quote(
    *,
    rate_plan: dict[str, Any],
    start_at: datetime,
    end_at: datetime,
    guests: int,
) -> dict[str, Any]:
    duration = end_at - start_at
    if duration > timedelta(days=MAX_BANQUET_DAYS):
        raise ValueError(f"Banquet events cannot exceed {MAX_BANQUET_DAYS} days per enquiry.")
    hours = _ceil_hours(duration)
    model = rate_plan["pricing_model"]
    base = Decimal(rate_plan.get("base_price") or 0)
    per_person = money(Decimal(rate_plan.get("per_person_price") or 0) * guests)
    extra_hour = Decimal(rate_plan.get("extra_hour_price") or 0)
    if model == "per_hour":
        venue = money(base * hours)
    elif model == "half_day":
        venue = money(base + extra_hour * max(hours - 5, 0))
    elif model == "full_day":
        venue = money(base + extra_hour * max(hours - 10, 0))
    else:
        venue = money(base)
    decoration = money(Decimal(rate_plan.get("decoration_charge") or 0))
    subtotal = money(venue + per_person + decoration)
    tax_percent = Decimal(rate_plan.get("tax_percent") or 0)
    tax = money(subtotal * tax_percent / Decimal("100"))
    total = money(subtotal + tax)
    if total > MAX_MONEY_TOTAL:
        raise ValueError("Calculated event total exceeds supported limits.")
    return {
        "currency": str(rate_plan.get("currency") or "INR").strip(),
        "hours": hours,
        "breakdown": {
            "venue": venue,
            "food": per_person,
            "decoration": decoration,
            "subtotal": subtotal,
            "taxPercent": tax_percent,
            "tax": tax,
            "total": total,
        },
        "total": total,
    }
