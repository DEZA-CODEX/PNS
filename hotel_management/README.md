# Hotel PNS Nakshatra — Hotel Management

## Architecture

- **Frontend:** Next.js 16 App Router and React, using the existing PNS design system and `apiFetch` client.
- **Backend:** FastAPI with the existing async SQLAlchemy database session, admin session authentication, RBAC dependencies, and audit logger.
- **Database:** PostgreSQL/Supabase schema expressed by the migrations under `supabase/migrations/`.
- **Image storage:** Local backend image directory and image processing service.
- **Background jobs:** Existing Redis/Celery application and maintenance queue.

Hotel frontend code is centralized here where framework boundaries allow it. Backend modules live under `backend/hotel_management/`; Next.js route adapters, shared admin dashboard code, FastAPI router registration, Celery configuration, Supabase migration discovery, and shared backend tests remain in their framework-required locations.

## Module structure

```text
backend/
  hotel_management/
    api/
      hotel.py
      hotel_admin_catalog.py
      customers.py
    schemas/
      hotel.py
      hotel_admin.py
    services/
      customer_service.py
      email_delivery.py
    tasks.py
    payments/
hotel_management/
  frontend/
    admin/
      HotelManagement.tsx
      HotelOperationsPanel.tsx
    public/
      RoomsPage.tsx
      BanquetPage.tsx
      RoomReservationPanel.tsx
      BanquetEnquiryPanel.tsx
    types/
      public.ts
  README.md
```

Framework/shared integration points intentionally outside this folder:

- `app/rooms/page.tsx` and `app/banquet/page.tsx` remain Next.js route entry points.
- `src/site-pages/Rooms.tsx` and `src/site-pages/Banquet.tsx` are thin compatibility exports for the existing route structure.
- `src/site-pages/AdminPanel.tsx` contains the shared dashboard shell and navigation.
- `src/components/Navbar.tsx` and `src/components/BookingPanel.tsx` are shared site components; their room/banquet links and generic booking CTA now route into the live Hotel catalogue and reservation workflow.
- `backend/app/api/v1/router.py`, `backend/app/celery_app.py`, and `backend/app/services/image_service.py` register/reuse shared FastAPI, Celery, and image functionality.
- `supabase/migrations/` remains the configured Supabase migration directory.
- `backend/tests/` remains the configured backend test directory.

## Terminology

- Admin navigation and module UI use **Hotel Management**, **Room Management**, and **Banquet Management**.
- A repository search across TypeScript, Python, SQL, JSON, and Markdown found no remaining legacy module terminology.
- Existing `pns_*` database identifiers are retained for compatibility; no destructive database identifier rename was made.

## Frontend implementation

The admin Hotel Management UI includes:

- Overview with live room, physical inventory, reservation, and banquet summary data.
- Room type CRUD/archive and physical room inventory management. Physical inventory is managed by adding one record per physical room and assigning its room type; availability is calculated from active inventory, operation/housekeeping state, reservations, and blocks.
- Banquet hall CRUD/archive.
- A Hotel Operations workspace for room/banquet dynamic specifications and assignments, specification ordering and enable/disable, rate plans, daily room rates, banquet packages/rates, images, reservations, availability blocks, and banquet calendar.
- Loading, error, empty, feedback, and destructive-action confirmation states; UI mutation controls are permission-gated.

The public Rooms and Banquet pages now live under this module and load their catalogues from FastAPI. Room reservation and banquet enquiry panels request server-side availability/quotes and submit reservation/enquiry requests. Shared homepage booking CTAs now open the same room reservation flow. The managed room/hall catalogues on these pages and navigation links are not hardcoded.

## Backend API

The routes are registered under `/api/v1/hotel/`. OpenAPI inspection confirmed these endpoint groups and methods:

| Area | Endpoint group | Operations |
|---|---|---|
| Public rooms | `/public/rooms`, `/public/room-availability`, `/public/room-quote`, `/public/room-reservations`, `/public/bookings` | GET catalogue/availability; POST quote/reservation/booking |
| Customer profiles | `/public/customers`, `/public/customers/verify-email`, `/admin/customers`, `/admin/customers/{id}/bookings`, `/admin/customers/{id}/consents` | POST registration/email verification; GET admin customer data/history/consents; PATCH customer |
| Public banquet | `/public/banquets`, `/public/banquet-availability`, `/public/banquet-quote`, `/public/banquet-enquiries` | GET catalogue/availability; POST quote/enquiry |
| Room admin | `/admin/overview`, `/admin/room-types`, `/admin/physical-rooms` | GET/POST, PATCH, archive |
| Room operations | `/admin/room-specifications`, `/admin/room-types/{id}/specifications`, `/admin/room-rate-plans`, `/admin/room-rate-plans/{id}/daily-rates` | GET/POST/PATCH/PUT/DELETE/archive as applicable |
| Room scheduling | `/admin/room-reservations`, `/admin/room-blocks` | GET/PATCH, GET/POST, cancel blocks |
| Room media | `/admin/room-types/{id}/images`, `/upload`, `/url`, `/admin/room-images/{id}` | GET/POST/PATCH/DELETE |
| Banquet admin | `/admin/banquet-halls`, `/admin/banquet-specifications`, `/admin/banquet-halls/{id}/specifications` | GET/POST/PATCH/PUT/archive/delete |
| Banquet operations | `/admin/banquet-packages`, `/admin/banquet-rate-plans` | GET/POST/PATCH/archive |
| Banquet scheduling | `/admin/banquet-calendar`, `/admin/banquet-reservations`, `/admin/banquet-blocks` | GET/PATCH, GET/POST, cancel blocks |
| Banquet media | `/admin/banquet-halls/{id}/images`, `/upload`, `/url`, `/admin/banquet-images/{id}` | GET/POST/PATCH/DELETE |

Admin write/read routes use existing `require_permission(...)` checks and the existing session/audit infrastructure. Public routes use the server database session and do not expose service-role credentials. Price quotes are calculated on the server. Room allocation uses transactional row locking; migrations define PostgreSQL overlap constraints for reservations.

## Database and migration status

Hotel schema changes are represented in:

- `supabase/migrations/202612030001_hotel_inventory_foundation.sql`
- `supabase/migrations/202612030002_banquet_management.sql`
- `supabase/migrations/202612030003_hotel_specification_order.sql`
- `supabase/migrations/202612280002_customer_booking_checkout.sql`
- `supabase/migrations/202612280003_rate_plan_booking_policy.sql`

The schema covers room types, physical rooms, specifications/assignments, room images, room rate plans/date rates, customers, bookings/holds, room reservations/blocks, banquet halls/specifications/packages/rates/images/reservations/blocks, supporting indexes, and hotel permission rows. The migration definitions include check/foreign-key constraints and GiST overlap protection.

**No migration was applied and no test record was written to the configured database.** Database persistence, migration execution, reservation conflicts, and transaction behavior still require a disposable or staging database for verification.

## Storage, authentication, and background processing

- Room/banquet images support upload or HTTP(S) URL, primary image selection, gallery/reference category, display order, and alt text. Uploads are content-type checked, bounded by the existing configured upload limit, processed by the existing image service, and stored in `image imagement/uploads/rooms/<room name>/` or `image imagement/uploads/banquet/<hall name>/`. Entity folders are created and deleted with their database records. Metadata and local file deletion/cleanup are handled together.
- Admin routes use the existing authentication/RBAC system and room/banquet-specific permissions. OpenAPI permission/dependency tests pass; no live role-based browser/API session test was performed.
- `pns.tasks.expire_hotel_booking_holds` is registered on the existing Celery app, routed to `pns-maintenance`, and scheduled every 60 seconds. It expires room/banquet holds and related booking holds. The task was not executed against a live database or Redis broker.

## Customer profiles, room bookings, and email

The migrations `supabase/migrations/202612280002_customer_booking_checkout.sql` and
`supabase/migrations/202612280003_rate_plan_booking_policy.sql` extend the existing shared
`pns_customers`, `pns_bookings`, and room-rate-plan schema. They add consent and email-verification
records, short-lived customer sessions, independent payment status/method fields, a payment
transaction extension point, and a transactional email outbox. It does not rename or remove the
existing customer contact columns or booking references.

The public room flow saves a customer profile and consent first, verifies the email by a one-time
code, then sends `POST /api/v1/hotel/public/bookings`. That booking is confirmed immediately with
`payment_status=unpaid` and `payment_method=pay_at_hotel`; physical rooms are allocated in the same
transaction. No payment provider is called. The admin customer views require `customers.read` or
`customers.manage`; the migration grants both permissions to the built-in Super Admin group.

Booking verification, confirmation, and hotel notification emails are written to the outbox. The
Celery maintenance task sends and retries them through Resend. Configure `RESEND_API_KEY`,
`PNS_RESEND_FROM_EMAIL`, and optionally `PNS_RESEND_FROM_NAME` on the Celery worker. The sender
must use a domain verified for sending in Resend; the default is
`fo@hotelpnsnakshatra.com`. Resend's `onboarding@resend.dev` sender is for testing and only allows
sending to the account's verified recipient. `PNS_RESERVATION_EMAIL`
selects the hotel's notification address and defaults to `fo@hotelpnsnakshatra.com`. Without a
Resend API key, outbox entries remain retryable and no email is reported as sent.

API logs record when a customer registration form is received and when its verification email is
queued. Celery worker logs record each delivery attempt, failures, and when Resend accepts a
message; they include request/outbox IDs and a masked recipient address, never submitted form
details or the OTP. Provider acceptance is not proof of inbox delivery; check the Resend dashboard
for delivery, bounce, or rejection events.

The room operations area includes a physical-room calendar for reservations, active blocks,
out-of-service rooms, and housekeeping state. Booking confirmation shows the allocated rooms,
guest totals, meal plan, nightly prices, taxes, and pay-at-hotel status.
Admins can configure booking/cancellation policy text per room rate plan; the selected policy is
shown with the quote and retained in the booking price snapshot and notification email.

The customer/booking and rate-plan-policy migrations have not been applied to a database in this
verification. The customer migration does not replace customer records or rewrite
`pns_bookings.customer_id`; the foundation schema already links each booking to a customer with a
restrict-on-delete foreign key. Its normalized-email unique index checks for duplicate existing
emails and stops rather than modifying historical customer or booking data if duplicates need
review.

The versioned migration files under `supabase/migrations/` are the production migration sources.
They have not been applied to a database or verified against a staging copy.

## Verification report

| Test | Result | Evidence |
|---|---|---|
| Folder restructuring | PASS with framework exceptions | Public pages and operation panels are under `hotel_management/`; Next.js adapters/shared dashboard/FastAPI/Celery/Supabase integration files remain in required locations. |
| Terminology standardization | PASS | Repository search returned no legacy module terminology in TypeScript, Python, SQL, JSON, or Markdown. |
| Frontend production build | PASS | `npm run build` completed and generated all 19 static pages/routes. |
| Type checking | PASS | Standalone `npm run typecheck` completed after the production build. |
| Frontend lint | PASS | Targeted ESLint command for the changed public/admin Hotel Management components completed with exit code 0. |
| Backend import and API registration | PASS | FastAPI import succeeded; OpenAPI listed the Hotel public/admin routes. |
| Focused booking/customer/admin-policy tests | PASS | `test_public_booking_workflow.py`, `test_booking_notifications.py`, `test_hotel_admin_schema.py`, and `test_hotel_booking_fixes.py`: 47 passed. |
| Frontend API tests | PASS | `npm run test:frontend`: 6 passed. |
| Backend regression tests | PASS | Full suite: 178 passed. The former 11 image-storage failures were obsolete Supabase-storage expectations against the committed local-filesystem storage service; they were replaced with tests for the current upload/read/delete/path contract. |
| Room CRUD/inventory | IMPLEMENTED, NOT LIVE-TESTED | Admin UI and permission-protected API paths are present; no database mutations were made. |
| Specifications and pricing | IMPLEMENTED, NOT LIVE-TESTED | Admin CRUD/assignment/rate/date-rate endpoints and UI are present; migration/database behavior not exercised. |
| Image uploads and deletion | IMPLEMENTED | Uploads use local named room/banquet folders, with folder lifecycle tied to entity create/delete operations. |
| Room/banquet availability and booking conflicts | IMPLEMENTED, NOT DATABASE-VERIFIED | API workflows and migration constraints are present; requires PostgreSQL staging tests for conflicts/concurrency. |
| Authentication/RBAC | PARTIAL | Admin dependencies and permission checks are registered and tested; role workflows were not run against live sessions. |
| Redis/Celery | PARTIAL | Task registration, queue routing, and schedule tests pass; no live Redis worker/beat execution was performed. |
| Browser end-to-end/regression | NOT RUN | No staging API/database/storage session was available for complete browser workflows. |

## Outstanding issues and deployment readiness

- Apply and validate migrations in a disposable/staging Supabase PostgreSQL database; then run CRUD, reservation, overlap/concurrency, and price snapshot integration tests there.
- Verify persistent local image uploads, serving, deletion, and cleanup on the deployment volume.
- Run authenticated browser workflows, read-only/admin RBAC cases, and mobile/responsive checks against a running staging stack.
- Run Redis/Celery worker and beat against staging and verify hold expiration.
- Payment-provider integration and coupon validation were not enabled or verified in this work; reservation confirmation currently depends on existing backend workflow/configuration.

**Deployment readiness: NOT READY.** The application builds and the API/UI implementation is present, but database/storage/worker end-to-end validation is incomplete and one backend regression test remains failing.
