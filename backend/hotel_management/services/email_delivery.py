from __future__ import annotations

from html import escape
from typing import Any

import resend

from app.core.config import get_settings


def mask_email_address(email: str) -> str:
    local, separator, domain = email.partition("@")
    if not separator or not local or not domain:
        return "***"
    visible_local = f"{local[0]}***" if len(local) > 1 else "*"
    return f"{visible_local}@{domain}"


def _display_money(amount: Any, currency: str) -> str:
    try:
        return f"{currency} {float(amount):,.2f}"
    except (TypeError, ValueError):
        return f"{currency} {amount}"


def _booking_lines(payload: dict[str, Any], *, hotel_email: str = "") -> str:
    quote = payload.get("quote") or {}
    breakdown = quote.get("breakdown") or {}
    guests = payload.get("guests") or {}
    lines = [
        f"Booking reference: {payload.get('bookingReference', '')}",
        f"Customer: {payload.get('customerName', '')}",
        f"Room type: {payload.get('roomType', '')}",
        f"Rooms: {payload.get('rooms', '')}",
        f"Check-in: {payload.get('checkIn', '')}",
        f"Check-out: {payload.get('checkOut', '')}",
        f"Guests: {guests.get('adults', 0)} adults, {guests.get('children', 0)} children",
        f"Meal plan: {payload.get('mealPlan', '')}",
        "",
        "Price breakdown:",
        f"Room rate: {_display_money(breakdown.get('roomSubtotal', 0), payload.get('currency', 'INR'))}",
        f"Extra adult charges: {_display_money(breakdown.get('extraAdultCharges', 0), payload.get('currency', 'INR'))}",
        f"Extra child charges: {_display_money(breakdown.get('extraChildCharges', 0), payload.get('currency', 'INR'))}",
        f"Meal charges: {_display_money(breakdown.get('foodCharges', 0), payload.get('currency', 'INR'))}",
        f"Tax ({breakdown.get('taxPercent', 0)}%): {_display_money(breakdown.get('tax', 0), payload.get('currency', 'INR'))}",
        f"Total: {_display_money(quote.get('total', 0), payload.get('currency', 'INR'))}",
        "Payment status: Unpaid. Payment method: Pay at Hotel.",
    ]
    if quote.get("bookingPolicy"):
        lines.extend(["", "Booking policy:", str(quote["bookingPolicy"])])
    nightly_rates = quote.get("nightlyRates") or []
    if nightly_rates:
        lines.extend(["", "Nightly price breakdown:"])
        for night in nightly_rates:
            lines.append(
                f"{night.get('date', '')}: "
                f"{_display_money(night.get('unitPrice', 0), payload.get('currency', 'INR'))} "
                f"per room × {night.get('rooms', 0)} room(s) = "
                f"{_display_money(night.get('subtotal', 0), payload.get('currency', 'INR'))}"
            )
    if payload.get("roomNumbers"):
        lines.insert(4, f"Allocated room numbers: {', '.join(payload['roomNumbers'])}")
    guest_rooms = payload.get("guestRooms") or []
    if guest_rooms:
        occupancy = "; ".join(
            f"Room {index}: {room.get('adults', 0)} adults, {room.get('children', 0)} children"
            for index, room in enumerate(guest_rooms, start=1)
        )
        lines.insert(8, f"Guests by room: {occupancy}")
    if payload.get("customerEmail"):
        lines.extend(["", f"Customer email: {payload['customerEmail']}"])
    if payload.get("customerPhone"):
        lines.append(f"Customer phone: {payload['customerPhone']}")
    contact_email = payload.get("hotelContactEmail") or hotel_email
    if contact_email:
        lines.extend(["", "Hotel contact information:", f"Phone: {payload.get('hotelContactPhone', '')}", f"Email: {contact_email}"])
    if payload.get("adminUrl"):
        lines.extend(["", f"View bookings in the admin panel: {payload['adminUrl']}"])
    return "\n".join(lines)


def render_email(email_type: str, payload: dict[str, Any]) -> str:
    if email_type == "customer_verification":
        return (
            f"Hello {payload.get('customerName', 'Guest')},\n\n"
            f"Your email verification code is {payload.get('verificationCode', '')}.\n"
            f"It expires in {payload.get('expiresMinutes', 10)} minutes.\n\n"
            "If you did not request this, you can ignore this email."
        )
    settings = get_settings()
    return _booking_lines(payload, hotel_email=settings.reservation_email)


def send_hotel_email(
    *, outbox_id: str, recipient: str, subject: str, email_type: str, payload: dict[str, Any]
) -> None:
    settings = get_settings()
    if not settings.resend_api_key:
        raise RuntimeError("Resend email delivery is not configured.")

    resend.api_key = settings.resend_api_key
    body = render_email(email_type, payload)
    resend.Emails.send(
        {
            "from": f"{settings.resend_from_name} <{settings.resend_from_email}>",
            "to": recipient,
            "subject": subject,
            "text": body,
            "html": f"<pre>{escape(body)}</pre>",
            "headers": {"X-PNS-Outbox-ID": outbox_id},
        }
    )
