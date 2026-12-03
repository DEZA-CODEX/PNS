# Hotel PNS Nakshatra Hotel Management

## Architecture

- Frontend: Next.js 16 App Router, React 19, existing PNS design system and API client.
- Backend: FastAPI, async SQLAlchemy/asyncpg, existing HttpOnly admin sessions and RBAC.
- Database: Supabase PostgreSQL migrations under `supabase/migrations/`.
- Storage: existing Supabase Storage service and server-only credentials.
- Background work: existing Redis/Celery and `public.background_jobs` infrastructure.

## Final module structure

```text
hotel_management/
  backend/
    api/
      hotel.py
    schemas/
      hotel.py
    services/
      hotel_pricing.py
  frontend/
    admin/
      HotelManagement.tsx
  README.md
```

Framework-required Next.js routes remain under `app/`, Next.js shared components remain under `src/`, and FastAPI registration/startup remain under `backend/app/`.

## Terminology

- The repository-facing module name is `Hotel Management`.
- UI labels use `Room Management` and `Banquet Management`.
- SQL and schema identifiers beginning with `pns_` remain compatible and are not renamed.
- Existing migration and schema identifiers do not expose a separate public API naming contract.

## Frontend

- Admin Hotel Management navigation with Hotel Overview, Room Management, and Banquet Management.
- Live, permission-aware overview and room/hall lists with search, pagination, responsive tables, loading, error, retry, and empty states.
- Authorized admins can create and edit room types and banquet halls, toggle public visibility, and archive records with confirmation; each mutation uses a FastAPI endpoint and reloads persisted data.
- Physical Rooms admin screen supports adding individual room numbers, assigning room types, floor and maintenance details, operational/housekeeping state, safe edits/retirement, and live "available now" counts by room type. Availability is derived from active physical inventory, current reservations, room blocks, operational status, housekeeping status, and active room type; it is not a manually entered stock number.
- Public Rooms page loads `/api/v1/rooms` from FastAPI and no longer presents database rooms as unconditional static records.
- Public Banquet page loads `/api/v1/banquet` from FastAPI and no longer presents fixed managed hall records.
- Existing booking widgets, admin authentication, image management, and PNS design components remain in use.

## Backend

- `GET /api/v1/rooms`
- `GET /api/v1/banquet`
- `GET /api/v1/hotel/public/rooms`
- `GET /api/v1/hotel/public/banquets`
- `GET /api/v1/hotel/admin/overview`
- `GET /api/v1/hotel/admin/room-types`
- `POST /api/v1/hotel/admin/room-types`
- `PATCH /api/v1/hotel/admin/room-types/{room_type_id}`
- `GET /api/v1/hotel/admin/physical-rooms`
- `POST /api/v1/hotel/admin/physical-rooms`
- `PATCH /api/v1/hotel/admin/physical-rooms/{room_id}`
- `POST /api/v1/hotel/admin/physical-rooms/{room_id}/archive`
- `GET /api/v1/hotel/admin/banquet-halls`
- `POST /api/v1/hotel/admin/banquet-halls`
- `PATCH /api/v1/hotel/admin/banquet-halls/{hall_id}`

Admin mutations use the existing `require_permission` dependency and session cookie. Public catalogue routes return explicit `503` migration errors when the Supabase hotel tables do not exist.

## Database

The repository contains two additive migration files:

- `supabase/migrations/202612030001_hotel_inventory_foundation.sql`
- `supabase/migrations/202612030002_banquet_management.sql`

They define room types, physical rooms, specifications, room amenities/media/rates, customers, bookings, holds, reservations, blocks, banquet halls/specifications/packages/rate plans/media/reservations/blocks, indexes, overlap constraints, and hotel RBAC permissions. At the latest read-only check, the `pns_*` hotel tables and room/banquet permission rows were present in the configured Supabase database; room types, physical rooms, banquet halls, room rate plans, and banquet packages had zero rows. No write operation or migration was executed as part of this admin UI change.

## Storage

The existing Supabase Storage configuration and managed image API remain the source of truth. Room and banquet catalogue records reference existing Storage paths or external URLs. No service-role secret is exposed to frontend code.

## Authentication and RBAC

Existing admin session cookie, login, password, audit, permission, and group mechanisms remain unchanged. Hotel endpoints use `rooms.*` and `banquet.*` permissions. Public catalogue routes do not require admin authentication.

## Background jobs

No new worker or queue was introduced. Existing Celery, Redis, image cache invalidation, and maintenance scheduling remain in place. Reservation hold-expiration tasks require the migrated hotel tables and were not executed against production.

## Verification matrix

| Test | Result | Evidence |
|---|---|---|
| Folder restructuring | PARTIAL | Hotel-specific API, schemas, services, and admin UI consolidated under `hotel_management/`; Next.js/FastAPI framework entry points retained outside by framework requirement. |
| Terminology standardization | PASS | Repository search found no remaining legacy module terminology or legacy hotel filenames. |
| Frontend build | PASS | `npm run build` completed successfully. |
| Type checking | PASS | `npm run typecheck` completed successfully. |
| Backend startup | PASS | Uvicorn reached application startup and `/health/live` returned `{"status":"ok"}`. |
| Backend suite | PARTIAL | 124 tests passed; the AVIF image test failed because AVIF support is unavailable in the configured Pillow build. |
| Room types and physical inventory | PARTIAL | Admin UI and permission-protected create/list/update/archive endpoints are implemented; focused hotel tests pass. No live mutations were run against the configured database. |
| Banquet CRUD | PARTIAL | Create, edit, archive UI/API and schema validation added; live mutations were not run to avoid changing configured data without explicit authorization. |
| Image uploads | PARTIAL | Existing image suite is implemented; AVIF native processing is blocked by the environment, while all other format cases passed. |
| Room availability | NOT VERIFIED | Requires staging migration and test database. |
| Banquet availability | NOT VERIFIED | Requires staging migration and test database. |
| Booking conflict prevention | NOT VERIFIED | PostgreSQL exclusion constraints are draft migrations and not installed live. |
| RBAC | PASS/PARTIAL | Existing suite and live `/hotel/admin/overview` 401 behavior; hotel permission catalog requires migration application. |
| Redis/Celery | PARTIAL | Existing suite passed its applicable cases; no live Redis/Celery staging credentials were available for end-to-end execution. |
| End-to-end browser tests | NOT VERIFIED | No Playwright suite or browser automation environment was available in the repository. |
| Regression tests | PARTIAL | Frontend production build/typecheck/lint and 124 backend tests passed. |

## Outstanding issues

- Do not run mutation checks against the configured database without authorization; validate create/edit/archive operations on a disposable or staging database.
- Complete and test room/inventory/specification/rate/image/availability/booking and banquet/package/image/availability/enquiry endpoints against that staging schema.
- Complete public server-authoritative quote and transactional booking UIs.
- Repair or provide a working native AVIF decoder for the Windows virtual environment.
- Add Playwright coverage and execute browser workflows with a running frontend and backend.
- Configure/live-verify Redis, Celery, and Supabase Storage jobs against staging.
- Add live migration and PostgreSQL overlap/concurrency tests.

## Deployment readiness

**NOT READY for production.**

The implementation is integrated and builds, but the live Supabase schema is missing, staging database migration has not been authorized, reservation workflows and booking concurrency are not live-verified, and native AVIF support is unavailable in the current environment.
