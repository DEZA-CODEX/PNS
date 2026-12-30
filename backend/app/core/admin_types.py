from __future__ import annotations

from dataclasses import dataclass

ADMIN_PERMISSIONS = (
    "room_images.read",
    "room_images.upload",
    "room_images.add_url",
    "room_images.delete",
    "dining_images.read",
    "dining_images.upload",
    "dining_images.add_url",
    "dining_images.delete",
    "rooms.read",
    "rooms.create",
    "rooms.update",
    "rooms.archive",
    "rooms.inventory.manage",
    "rooms.pricing.manage",
    "rooms.images.manage",
    "rooms.reservations.read",
    "rooms.reservations.manage",
    "customers.read",
    "customers.manage",
    "banquet.read",
    "banquet.create",
    "banquet.update",
    "banquet.archive",
    "banquet.specifications.manage",
    "banquet.pricing.manage",
    "banquet.images.manage",
    "banquet.availability.manage",
    "banquet.reservations.read",
    "banquet.reservations.manage",
    "users.read",
    "users.create",
    "users.update",
    "users.disable",
    "groups.read",
    "groups.create",
    "groups.update",
    "groups.delete",
    "groups.members.manage",
    "groups.permissions.manage",
    "audit.read",
    "jobs.read",
    "jobs.create",
)


@dataclass(frozen=True)
class AdminContext:
    user: dict
    permissions: frozenset[str]
    request_id: str
