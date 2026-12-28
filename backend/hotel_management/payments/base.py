from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any


class PaymentProvider(ABC):
    """Provider interface. Room availability and booking allocation stay outside it."""

    @abstractmethod
    async def create_payment(self, booking: dict[str, Any]) -> dict[str, Any]:
        raise NotImplementedError

    @abstractmethod
    async def verify_payment(self, payment_data: dict[str, Any]) -> dict[str, Any]:
        raise NotImplementedError

    @abstractmethod
    async def refund_payment(self, payment_data: dict[str, Any]) -> dict[str, Any]:
        raise NotImplementedError
