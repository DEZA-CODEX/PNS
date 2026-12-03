from __future__ import annotations

from datetime import date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

CENT = Decimal("0.01")
ZERO = Decimal("0")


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
) -> dict[str, Any]:
    start = check_in.date()
    end = check_out.date()
    nights = (end - start).days
    if nights <= 0:
        raise ValueError("The stay must include at least one night.")
    base_price = Decimal(rate_plan["base_price"])
    room_subtotal = ZERO
    nightly = []
    for offset in range(nights):
        rate_date = start + timedelta(days=offset)
        nightly_rate = apply_daily_adjustment(base_price, daily_rates.get(rate_date))
        nightly_amount = nightly_rate * room_count
        room_subtotal += nightly_amount
        nightly.append({"date": rate_date.isoformat(), "unitPrice": money(nightly_rate), "rooms": room_count, "subtotal": money(nightly_amount)})

    extra_adults = max(adults - (2 * room_count), 0)
    adult_total = Decimal(rate_plan.get("extra_adult_price") or 0) * extra_adults * nights
    child_total = Decimal(rate_plan.get("extra_child_price") or 0) * children * nights
    food_per_person = Decimal(rate_plan.get("food_price_per_person") or 0)
    food_total = food_per_person * (adults + children) * nights if meal_plan != "room_only" else ZERO
    subtotal = room_subtotal + adult_total + child_total + food_total
    tax_percent = Decimal(rate_plan.get("tax_percent") or 0)
    tax = subtotal * tax_percent / Decimal("100")
    total = money(subtotal + tax)

    return {
        "currency": str(rate_plan.get("currency") or "INR").strip(),
        "nights": nights,
        "rooms": room_count,
        "mealPlan": meal_plan,
        "nightlyRates": nightly,
        "breakdown": {
            "roomSubtotal": money(room_subtotal),
            "extraAdultCharges": money(adult_total),
            "extraChildCharges": money(child_total),
            "foodCharges": money(food_total),
            "subtotal": money(subtotal),
            "taxPercent": tax_percent,
            "tax": money(tax),
            "total": total,
        },
        "total": total,
    }


def calculate_banquet_quote(
    *,
    rate_plan: dict[str, Any],
    start_at: datetime,
    end_at: datetime,
    guests: int,
) -> dict[str, Any]:
    duration = end_at - start_at
    hours = max(1, (duration.total_seconds() + 3599) // 3600)
    model = rate_plan["pricing_model"]
    base = Decimal(rate_plan.get("base_price") or 0)
    per_person = Decimal(rate_plan.get("per_person_price") or 0) * guests
    extra_hour = Decimal(rate_plan.get("extra_hour_price") or 0)
    if model == "per_hour":
        venue = base * int(hours)
    elif model == "half_day":
        venue = base + extra_hour * max(int(hours) - 5, 0)
    elif model == "full_day":
        venue = base + extra_hour * max(int(hours) - 10, 0)
    else:
        venue = base
    decoration = Decimal(rate_plan.get("decoration_charge") or 0)
    subtotal = venue + per_person + decoration
    tax_percent = Decimal(rate_plan.get("tax_percent") or 0)
    tax = subtotal * tax_percent / Decimal("100")
    return {
        "currency": "INR",
        "hours": int(hours),
        "breakdown": {
            "venue": money(venue),
            "food": money(per_person),
            "decoration": money(decoration),
            "subtotal": money(subtotal),
            "taxPercent": tax_percent,
            "tax": money(tax),
            "total": money(subtotal + tax),
        },
        "total": money(subtotal + tax),
    }
