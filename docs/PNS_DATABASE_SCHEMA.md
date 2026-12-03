# PNS database schema (implemented foundation)

This document describes the initial additive migration at `supabase/migrations/202612030001_hotel_inventory_foundation.sql`. It is not a description of a verified live Supabase schema. The migration is not applied by this change.

## Entity relationships

```mermaid
erDiagram
    PNS_ROOM_TYPES ||--o{ PNS_ROOMS : contains
    PNS_ROOM_TYPES ||--o{ PNS_ROOM_TYPE_SPECIFICATIONS : configures
    PNS_ROOM_SPECIFICATIONS ||--o{ PNS_ROOM_TYPE_SPECIFICATIONS : defines
    PNS_ROOM_TYPES ||--o{ PNS_ROOM_TYPE_AMENITIES : offers
    PNS_ROOM_AMENITIES ||--o{ PNS_ROOM_TYPE_AMENITIES : assigned
    PNS_ROOM_TYPES ||--o{ PNS_ROOM_IMAGES : illustrates
    PNS_ROOM_RATE_PLANS ||--o{ PNS_ROOM_DAILY_RATES : prices
    PNS_CUSTOMERS ||--o{ PNS_BOOKINGS : places
    PNS_BOOKINGS ||--o{ PNS_BOOKING_ROOMS : includes
    PNS_BOOKING_ROOMS ||--o{ PNS_ROOM_RESERVATIONS : allocates
    PNS_ROOMS ||--o{ PNS_ROOM_RESERVATIONS : reserved
    PNS_BOOKINGS ||--o{ PNS_BOOKING_HOLDS : held
```

## Tables

| Table | Purpose and key relationships |
| --- | --- |
| `pns_room_types` | Public/admin room category, unique slug, occupancy limits, descriptive/SEO data and visibility state. |
| `pns_rooms` | Individual physical rooms; belongs to a room type, has a globally unique room number, operational and housekeeping states kept separate. |
| `pns_room_specifications` | Reusable, archivable specification definitions with `text`, `number`, `boolean`, or `json` value type. |
| `pns_room_type_specifications` | Room-type-specific JSONB value for a dynamic specification; no DDL is needed when a new specification is added. |
| `pns_room_amenities` | Reusable amenity catalogue. |
| `pns_room_type_amenities` | Many-to-many room-type/amenity assignment. |
| `pns_room_images` | Room-type or physical-room image metadata. Storage path and external URL are separate; source/category/order/primary/alt text are retained. |
| `pns_room_rate_plans` | Currency-aware base and extra-guest rates, meal plan, pricing unit, booking mode and optional effective-date range. |
| `pns_room_daily_rates` | A plan/date direct override or prioritized adjustment. One override is permitted per date; adjustments have distinct priorities. |
| `pns_customers` | Customer contact details and timestamps. Email is indexed case-insensitively when present. |
| `pns_bookings` | Shared booking reference, customer, category/status, idempotency key, INR-default financial totals, and JSONB pricing snapshot (the application must preserve it after confirmation). |
| `pns_booking_rooms` | Room-type, rate-plan and occupancy choices within a booking. |
| `pns_room_reservations` | Physical-room allocation and half-open `tstzrange`; an exclusion constraint prevents overlap for held, confirmed, and checked-in reservations. |
| `pns_booking_holds` | Booking hold lifecycle and expiry metadata. Expiry workers must explicitly transition status. |
| `pns_room_blocks` | Maintenance/operational time ranges on physical rooms; availability checks must respect active blocks. |

## Key constraints and indexes

- UUID primary keys and `TIMESTAMPTZ` audit timestamps.
- Non-negative `NUMERIC(12,2)` monetary amounts and 3-character currency.
- Unique room-type slugs and physical room numbers.
- Capacity, occupancy, date-range, and status checks.
- Unique room-type/specification and room-type/amenity assignments.
- One direct override per rate plan/date; adjustment priorities are unique per plan/date, and each row has an override or an adjustment, never both.
- A `btree_gist`-backed exclusion constraint rejects overlapping held, confirmed, or checked-in physical-room reservations using half-open timestamp ranges (`[)`). Blocks are checked by the allocation service and may overlap each other.
- Indexes cover room type/status, reservation room/range/status, rate plan/date, customer email, booking reference/customer, and hold expiry.
- RLS is enabled on all new tables. The API must access them through the existing trusted backend database connection; no browser-side Supabase database access is introduced.
- No foreign keys to admin/authentication tables are introduced in this migration because the deployed schema has not been verified. Actor UUIDs are placeholders until live schema and RBAC integration are approved.

Maintenance blocks are intentionally allowed to overlap each other (for example, two independently tracked reasons); the availability/allocation service must reject a block that conflicts with an active reservation.

## Not included in this foundation

Banquet entities, banquet protected intervals, booking price-item/status history, coupons, taxes, payments/refunds, hotel settings, and module RBAC seeds remain future migrations. The ER diagram and definitions above intentionally describe only tables present in the drafted foundation migration.
