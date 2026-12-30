# Room Availability and Booking Flow

This document describes how the public room search and reservation flow currently works, where its data comes from, how availability and guest capacity are calculated, and which admin settings control the result.

## Flow at a glance

```mermaid
flowchart TD
    A[Rooms page] --> B[GET /hotel/public/rooms]
    B --> C[Public room types, amenities, images and active rate plans]
    C --> D[Guest selects room type, dates and guest/room counts]
    D --> E[GET /hotel/public/room-availability]
    E --> F{Capacity valid and enough physical rooms open?}
    F -- No --> G[Show capacity or inventory message]
    F -- Yes --> H[Show requested room count and total open rooms]
    H --> I{An active rate plan is available?}
    I -- No --> J[Availability shown; pricing and reservation unavailable]
    I -- Yes --> K[POST /hotel/public/room-quote]
    K --> L[Show quote and contact form]
    L --> M[POST /hotel/public/room-reservations]
    M --> N[Recheck, lock and allocate physical rooms]
    N --> O[Create a 15-minute held booking]
    O --> P[Admin confirms, cancels, checks in or checks out]
```

## 1. Room details shown on the public page

The room page in `hotel_management/frontend/public/RoomsPage.tsx` loads `GET /hotel/public/rooms`. The API handler is `public_rooms` in `backend/hotel_management/api/hotel.py`.

The endpoint reads active, public room types from `public.pns_room_types`. For each room type it includes:

- Identity and display fields: ID, name, slug, description and display order.
- Guest limits: `max_adults`, `max_children`, `max_occupancy`.
- Room description details: bed configuration and room size.
- Gallery images from `public.pns_room_images` where `image_category = 'gallery'`.
- Active amenity assignments from `pns_room_type_amenities` and `pns_room_amenities`.
- Non-archived specification assignments from `pns_room_type_specifications` and `pns_room_specifications`.
- Active rate plans from `public.pns_room_rate_plans`.

The endpoint caches the public room catalog in Redis. It resolves an image storage path to a usable URL before returning the room catalog. The booking form uses this returned catalog to populate room types and, when configured, to choose a rate plan.

The catalog contains room *types*, not individual physical room numbers. Individual rooms are counted separately during availability checks.

## 2. Inputs submitted by the booking form

The form is implemented in `hotel_management/frontend/public/RoomReservationPanel.tsx`. It sends these values to availability:

| Input | Meaning |
| --- | --- |
| `room_type_id` | The selected public room type ID. |
| `check_in_at` | Check-in date plus the selected rate plan's check-in time, or 14:00 if no plan is configured. |
| `check_out_at` | Check-out date plus the selected rate plan's check-out time, or 11:00 if no plan is configured. |
| `rooms` | Number of rooms requested in this room type. |
| `adults` | Total adults across all requested rooms. |
| `children` | Total children across all requested rooms. |

The form currently uses the first rate plan returned for the selected room type; there is no public rate-plan selector. The public room query orders plans by base price and then name. The rate plan is not needed to run the availability endpoint. It is needed for a quote and for creating a reservation. The catalog returns active plans without filtering them to the requested dates; the quote endpoint performs that date-validity check. Consequently, an active but out-of-date first plan can make a quote fail even when room availability passes.

Dates are submitted with the `+05:30` offset by the frontend. Backend date and night calculations use the configured hotel timezone, normally `Asia/Kolkata`.

The API validates that dates are timezone-aware, check-out is later than check-in, the stay is at least one night, the check-in is not in the past, and the stay is within the supported advance-booking and maximum-stay limits. The API also limits the guest and room counts; room requests are 1–20 rooms and guest inputs are bounded by the request schemas.

## 3. Guest capacity calculation

Both the availability endpoint and quote/reservation path call the shared `_room_capacity_error` / `_minimum_rooms_for_guests` calculation in `backend/hotel_management/api/hotel.py`.

For a selected room type, it calculates the minimum room count using these limits:

1. Adult capacity: `ceil(adults / max_adults)` when adults are present.
2. Child capacity: `ceil(children / max_children)` when `max_children` is greater than zero.
3. Total occupancy: `ceil((adults + children) / max_occupancy)`.
4. The required count is the largest of those results and one room.

For each division, the implementation uses integer ceiling division: `(count + capacity - 1) // capacity`.

When the configured `max_children` value is zero, the child-specific limit is treated as unset. Children still count against `max_occupancy`. This matters for room types whose adult limit plus child limit does not currently express the intended capacity. If the requested `rooms` count is below the calculated minimum, the API returns HTTP 422 with a message giving the minimum number of rooms of that same room type.

Example: if the selected room type allows 2 adults and 4 total occupants per room, a request for 3 adults and 1 child across 2 rooms requires `max(ceil(3/2), ceil(4/4)) = 2` rooms when `max_children` is zero, so it passes capacity validation. The availability calculation then checks whether at least 2 physical rooms are actually open for the dates.

Capacity validation does not create or allocate extra rooms automatically. The guest must change the Rooms input to the suggested minimum and run the search again.

## 4. Physical-room availability calculation

The public endpoint is `GET /hotel/public/room-availability` in `backend/hotel_management/api/hotel.py`.

After checking the room type and guest capacity, it counts rows in `public.pns_rooms` that meet all of these conditions:

- The physical room belongs to the selected `room_type_id`.
- The physical room is active and has `operational_status = 'active'`.
- If check-in is today, its housekeeping status is `clean` or `inspected`. For a future check-in, the current housekeeping status is not used as a filter.
- It has no overlapping room reservation with status `held`, `confirmed` or `checked_in`.
- A held reservation only blocks the room while its `hold_expires_at` is still in the future.
- It has no overlapping active room block.

Date overlap uses a half-open interval, `[check-in, check-out)`. A reservation that checks out at the exact time another one checks in does not overlap. The query compares the requested interval with `reserved_during` in `public.pns_room_reservations` and `blocked_during` in `public.pns_room_blocks`.

The result contains:

- `availableRooms`: total open physical rooms of the selected type for that interval.
- `available`: `true` when `availableRooms >= rooms` requested, otherwise `false`.

The page displays how many rooms were requested and, when more exist, the total open count. For example, if 3 rooms are requested and 8 are open, it says the 3 requested rooms are available and that 8 rooms are open in total. If only 2 are open, it reports that only 2 are available.

Availability is a search result, not a hold. Inventory can change between the search and booking submission, so the booking endpoint checks it again.

## 5. Quote calculation

When availability passes and the room type has an active rate plan, the frontend calls `POST /hotel/public/room-quote`. The backend uses `_room_quote_data` to revalidate capacity, the rate plan, and physical room availability.

The rate plan must:

- Belong to the selected room type and be active.
- Cover the requested stay according to its `valid_dates`, when a date range is configured.
- Match the submitted meal plan.
- Support overnight bookings (`pricing_unit = 'night'` and `booking_mode` is `overnight` or `both`).

Daily overrides or adjustments are read from `public.pns_room_daily_rates`, for dates from check-in inclusive to check-out exclusive. A daily override takes precedence over an adjustment. Otherwise, supported adjustments are fixed increase/decrease and percentage increase/decrease.

The quote is calculated in `backend/hotel_management/services/hotel_pricing.py`:

- Nightly room subtotal = adjusted nightly price × requested room count, summed over each night.
- Extra adult charge = configured extra-adult price × adults above `base_adults × rooms` × nights.
- Extra child charge = configured extra-child price × total children × nights.
- Food charge = configured food price per person × all guests × nights, unless the meal plan is `room_only`.
- Subtotal = room + extra adult + extra child + food charges.
- Tax = subtotal × configured tax percentage.
- Total = subtotal + tax.

Money is rounded to two decimal places. The quote response includes nightly rates, room count, nights, currency, the itemized breakdown and total.

If no active rate plan is configured for the room type, the current UI still allows the availability check and shows the inventory result. It does not show a price quote or the Request reservation button until a usable rate plan exists.

## 6. Booking creation and room allocation

The Request reservation button submits `POST /hotel/public/room-reservations` with customer contact details, room type, dates, guest counts, room count and rate-plan ID. The endpoint:

1. Applies the public booking rate limit and resolves the idempotency key.
2. Expires old room holds where applicable.
3. Re-runs quote, capacity, rate-plan and availability validation.
4. Creates or links the customer record, a room booking, a booking-room record, and a quote snapshot.
5. Selects exactly the requested number of physical room rows of the selected type that still satisfy the availability rules.
6. Locks those rows using `FOR UPDATE ... SKIP LOCKED` while allocating them. If fewer than requested can be locked, it rolls back and returns HTTP 409 so the guest can search again.
7. Creates one `pns_room_reservations` row per allocated physical room and an active booking hold.
8. Commits the transaction and returns a booking reference, quote and hold expiry timestamp.

The hold lasts 15 minutes. The initial booking status is `held`; this is a reservation hold, not a payment confirmation. The idempotency key allows a safe replay of the same submission without creating a second booking.

Admin reservation management uses `GET /hotel/admin/room-reservations` and `PATCH /hotel/admin/room-reservations/{booking_id}`. Allowed transitions include held to confirmed/cancelled/expired, confirmed to checked-in/cancelled, and checked-in to checked-out. Checking a guest out marks allocated physical rooms dirty so housekeeping can update them before same-day availability is offered again.

## 7. Admin configuration and data ownership

| Admin data | Database source | What it controls |
| --- | --- | --- |
| Room type | `public.pns_room_types` | Public visibility, display order, adult/child/total capacity, descriptive room details. |
| Physical inventory | `public.pns_rooms` | Numbered rooms, room-type membership, active state, operational state and housekeeping state. Availability counts these rows. |
| Rate plan | `public.pns_room_rate_plans` | Base price, meal plan, pricing unit, booking mode, validity dates, extra guest charges, food charge, tax, currency and check-in/out times. |
| Daily pricing | `public.pns_room_daily_rates` | Per-date price override or adjustment applied to the plan's base price. |
| Room reservations | `public.pns_room_reservations` | Physical-room assignment, reserved interval, reservation status and hold expiry. |
| Booking and quote snapshot | `public.pns_bookings`, `public.pns_booking_rooms` | Customer booking status, quote totals and saved booking/price details. |
| Room blocks | `public.pns_room_blocks` | Operational holds that remove rooms from availability for a date/time interval. |

Room types are managed through `/hotel/admin/room-types`; physical inventory through `/hotel/admin/physical-rooms`; pricing and daily rates through `/hotel/admin/room-rate-plans` and its `/daily-rates` routes; blocks through `/hotel/admin/room-blocks`; and reservation status through `/hotel/admin/room-reservations/{booking_id}`. Admin permissions are enforced by the backend route dependencies.

Creating an active physical room adds one unit of inventory to its room type. Setting a physical room inactive, out of service, or retired removes it from public availability. Marking a room dirty or in progress removes it from same-day availability; clean or inspected rooms qualify. An active room block removes the room for overlapping dates. Archiving a room type removes it from the public room catalog; room types with related room/booking data cannot be hard-deleted through the normal delete path.

## 8. Troubleshooting checklist

If the public count looks wrong, check these values in order:

1. **Room type:** Is it active and public? Does the submitted ID match the intended type?
2. **Guest capacity:** Do `max_adults`, `max_children` and `max_occupancy` match the hotel's intended per-room rules? Remember that zero `max_children` currently means no separate child cap; total occupancy still applies.
3. **Physical inventory:** Are enough `pns_rooms` rows associated with that room type, active, and operationally active?
4. **Housekeeping:** For check-in today, are rooms clean or inspected?
5. **Reservations:** Do held (unexpired), confirmed or checked-in reservations overlap the requested interval?
6. **Blocks:** Is there an active overlapping room block?
7. **Rate plan:** Availability can still be displayed with no rate plan. Pricing and reservation require an active overnight-capable plan that covers the selected stay.
8. **Race condition:** If the search showed rooms but submission returned HTTP 409, another booking may have allocated them between the two requests. Search again.

## Source files

- Public room catalog endpoint: `backend/hotel_management/api/hotel.py` (`public_rooms`).
- Availability, quote and reservation endpoints: `backend/hotel_management/api/hotel.py`.
- Public room data query: `backend/app/api/v1/rooms.py` (separate room catalog endpoint used by other public room views).
- Public page and modal form: `hotel_management/frontend/public/RoomsPage.tsx` and `hotel_management/frontend/public/RoomReservationPanel.tsx`.
- Request validation: `backend/hotel_management/schemas/hotel.py` and `backend/hotel_management/schemas/hotel_admin.py`.
- Pricing arithmetic: `backend/hotel_management/services/hotel_pricing.py`.
