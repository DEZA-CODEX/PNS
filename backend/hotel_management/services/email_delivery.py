from __future__ import annotations

import smtplib
from email.message import EmailMessage
from typing import Any

from app.core.config import get_settings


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
    if not settings.smtp_host or not settings.smtp_from_email:
        raise RuntimeError("SMTP delivery is not configured.")
    message = EmailMessage()
    message["To"] = recipient
    message["From"] = f"{settings.smtp_from_name} <{settings.smtp_from_email}>"
    message["Subject"] = subject
    message["Message-ID"] = f"<pns-hotel-{outbox_id}@{settings.smtp_from_email.split('@')[-1]}>"
    message.set_content(render_email(email_type, payload))

    if settings.smtp_use_ssl:
        with smtplib.SMTP_SSL(
            settings.smtp_host,
            settings.smtp_port,
            timeout=settings.smtp_timeout_seconds,
        ) as client:
            if settings.smtp_username:
                client.login(settings.smtp_username, settings.smtp_password or "")
            client.send_message(message)
        return

    with smtplib.SMTP(
        settings.smtp_host,
        settings.smtp_port,
        timeout=settings.smtp_timeout_seconds,
    ) as client:
        client.ehlo()
        if settings.smtp_starttls:
            client.starttls()
            client.ehlo()
        if settings.smtp_username:
            client.login(settings.smtp_username, settings.smtp_password or "")
        client.send_message(message)
