from __future__ import annotations

from hotel_management.payments.base import PaymentProvider


def get_payment_provider(payment_method: str) -> PaymentProvider | None:
    """Return no provider for pay-at-hotel; online methods stay disabled until configured."""
    if payment_method == "pay_at_hotel":
        return None
    raise RuntimeError("Online payment providers are not configured.")
