# PNS room and banquet integration plan

## Verified repository baseline

| Area | Existing implementation | Required changes | Status |
| --- | --- | --- | --- |
| Admin dashboard | `app/admin` uses the existing `AdminSessionGate` and `AdminPanel`; room image management, user/group permissions, and background jobs are available. Several dashboard statistics and reservation charts are fixed sample values. | Add permission-gated Room Management and Banquet Management sections to the existing navigation and layout. | Pending |
| Room management | `GET /api/v1/rooms` is an existing room image/content contract; image uploads use existing managed-image and storage services. Room names, details, and prices on the public page are frontend constants. | Add a non-conflicting inventory API, protected CRUD for room types/physical rooms/specifications/pricing/images/blocks, and replace static public catalogue data. | Pending |
| Banquet management | `GET /api/v1/banquet` returns fixed hall content. No banquet schema or management UI exists. | Add hall, specification, package/pricing, media, block, and reservation operations, then connect the admin and public pages. | Pending |
| Public room pages | `/rooms` renders `src/site-pages/Rooms.tsx`; details, amenities, rates, and room IDs come from `src/data/rooms.ts`. Existing gallery images use `useRoomImages`. Booking widget opens the existing contact/booking panel. | Load active/public room types and their database-backed descriptions, amenities, images, and rates. Add server-authoritative availability/quote and reservation actions without removing the existing image-selection behavior. | Pending |
| Public banquet page | `/banquet` renders `src/site-pages/Banquet.tsx` with fixed hall definitions and contact links. | Load active halls and pricing, accept date/time/guest/package enquiry, and submit to the backend after availability validation. | Pending |
| Booking flow | Existing room widget collects room category, dates, guest counts, and requested rooms; it does not create a reservation. No payment provider is configured in source. | Use backend quote/availability/create operations, immutable price snapshots, request idempotency, and a held/pending state. Do not claim payment success without an existing configured provider callback. | Pending |
| Backend APIs | FastAPI `/api/v1` router, async SQLAlchemy/asyncpg session dependency, response/error handling, request IDs, and existing admin RBAC are in place. Room/hall catalogue endpoints are static/content APIs. | Add inventory and booking routers on paths that do not alter `/rooms`, `/images/rooms`, or `/banquet` contracts. Validate inputs, return consistent errors, check permissions in the API, and audit mutations. | Pending |
| Database | The existing migration stream is `supabase/migrations/`. The additive `202612030001_hotel_inventory_foundation.sql` drafts room types, physical rooms, specifications, amenities, images, rate plans, customers, room bookings, holds, reservations, and room blocks. A separate banquet migration is present. No live hotel schema has been queried. | Review the migrations, validate on staging, and never apply or destructively change production data without authorization. | Pending |
| Storage | Existing Supabase Storage backend service and managed-image upload/delete API use server-only credentials. | Reuse the storage service for public room/hall media and persist only storage paths/metadata; reject unsafe types/sizes and preserve existing media APIs. | Pending |
| Authentication | Existing HttpOnly `pns_admin_session` cookie, FastAPI session lookup, permission dependencies, and audit events. | Add `rooms.*` and `banquet.*` permissions to the existing permission catalog and migration; retain login/session behavior and enforce permissions server-side. | Pending |
| Background jobs | Existing Celery workers, Redis broker, `public.background_jobs` outbox, and maintenance queue support image cache work. | Add idempotent expiration of hotel holds to the existing worker/beat setup only if the schema and transaction tests support it; do not create another worker or outbox. | Pending |
| Verification | Existing TypeScript API-client tests and FastAPI pytest suites cover admin, media, Redis, and Celery behavior. No UI E2E suite or PostgreSQL integration fixture is checked in. | Add focused route/service/UI tests, run existing build/lint/typecheck/backend suites, and report tests requiring an unavailable database or storage environment as not verified. | Pending |

## File-level change plan

### Backend

- Add Hotel public and protected modules under `backend/hotel_management/api/` for catalogue, quote, availability, and booking operations.
- Add Hotel schemas and services under `backend/hotel_management/schemas/` and `backend/hotel_management/services/`; use the existing async session and audit conventions.
- Register the new routers in `backend/app/api/v1/router.py` without changing existing image/content routes.
- Extend `backend/app/core/admin_types.py`, the existing permission migration catalog, and frontend admin permission typing.
- Extend the existing Hotel migrations with missing room details only if necessary; keep banquet entities and constraints additive.
- Extend existing Celery task modules/schedules only for required hold expiry.

### Frontend

- Extend `src/site-pages/AdminPanel.tsx` with Room Management and Banquet Management entries, filtered by the existing session permission list.
- Add reusable Hotel administration screens under `hotel_management/frontend/admin/`; use the existing `apiFetch`, UI primitives, PNS styling, and error/loading patterns.
- Add types and API calls under `src/services/` or the existing API client conventions.
- Replace static room/hall data in `src/site-pages/Rooms.tsx`, `src/data/rooms.ts`, and `src/site-pages/Banquet.tsx` with API-backed content while retaining existing visual assets and image selection behavior where useful.
- Connect the existing booking widget to a backend quote/availability/reservation flow and route banquet enquiry submissions to the backend.

## UI/API/database map

| UI feature | API operation | Database operation |
| --- | --- | --- |
| Public room list/details | `GET /api/v1/rooms`, `GET /api/v1/hotel/public/rooms` | Read active/public room types, specifications, amenities, gallery, and active rate plans. |
| Admin room type CRUD/archive | `GET/POST/PATCH /api/v1/hotel/admin/room-types` | Select/insert/update `pns_room_types`; archive by setting inactive/private. |
| Dynamic room specifications | `pns_room_specifications` and `pns_room_type_specifications` | Maintain dynamic specifications and assigned values. |
| Physical inventory and blocks | `pns_rooms` and `pns_room_blocks` | Maintain physical rooms and blocked ranges. |
| Room prices and quote | `pns_room_rate_plans` and `pns_room_daily_rates` | Maintain room rates and date overrides. |
| Room media | Existing Storage service plus `pns_room_images` | Upload/remove Storage objects and persist metadata. |
| Room reservation | `pns_room_reservations` and `pns_bookings` | Transactionally hold and confirm physical-room allocations; exclusion constraints reject overlaps. |
| Public banquet catalogue/details | `GET /api/v1/banquet`, `GET /api/v1/hotel/public/banquets` | Read active halls, specifications, packages, pricing, and images. |
| Admin hall CRUD | `GET/POST/PATCH /api/v1/hotel/admin/banquet-halls` | Maintain banquet halls and public/archive status. |
| Banquet calendar/blocks | `pns_banquet_reservations` and `pns_banquet_blocks` | Read and block hall ranges; exclusion constraints prevent overlap. |
| Banquet enquiry/reservation | `pns_banquet_reservations` and `pns_customers` | Store customer, booking, hall request, and immutable quote snapshot. |

## Authorization

- Existing `AdminSessionGate` continues to verify the current admin session.
- Room screens require `rooms.read`; writes require the matching `rooms.create`, `rooms.update`, `rooms.archive`, `rooms.inventory.manage`, `rooms.pricing.manage`, `rooms.images.manage`, or `rooms.reservations.manage` permissions.
- Banquet screens and operations use equivalent `banquet.*` keys.
- The backend enforces each operation with `require_permission` and writes existing audit events. The UI only hides actions; it is not an authorization boundary.

## Verification sequence and current limits

1. Verify migration and endpoint contracts from repository source before coding.
2. Add focused service/API tests with isolated session/storage fakes; add PostgreSQL-backed concurrency tests only when a disposable PostgreSQL service is available.
3. Run frontend production build, ESLint, TypeScript, and all backend tests using the project scripts.
4. Exercise UI flows in a local browser only if configured frontend/backend services and safe test credentials are available.
5. Verify Storage only with a configured non-production bucket and test object.
6. Do not apply migrations to production, activate payments, or deploy. Report unavailable live/staging verification explicitly.

