# PNS Nakshatra project audit

Audit basis: checked-in source, configuration, and Supabase migration files in this repository. No production database was queried or modified. The local `.env` files were not read or disclosed; consequently, live database tables, Vercel/Railway environment values, and deployed service state cannot be verified from this audit.

## Project structure

- `app/`: Next.js App Router routes for the public site, rooms, banquet, contact, and admin.
- `src/`: React pages/components, shared UI, API client, admin features, data, and assets.
- `backend/app/`: FastAPI application, `/api/v1` routers, core configuration/database/security, repositories, services, and Celery tasks.
- `backend/tests/`: pytest API, converter, and background-job coverage.
- `supabase/migrations/`: the existing ordered SQL migration system.
- `deploy/`, `.railway/`, `render.yaml`, `vercel.json`: deployment and service configuration.
- `docs/`: existing backend, image, Redis, and deployment documentation.

## Existing architecture

### Frontend

- Next.js `^16.4.2`, React `^19.2.0`, TypeScript, and the App Router. The local Next.js guides on layouts/pages, data fetching, and mutations were reviewed before planning frontend changes.
- Existing routes include `/rooms`, `/banquet`, `/admin`, `/admin/login`, and existing informational pages.
- Tailwind CSS 4 and a shared `src/components/ui/` library; PNS branding and responsive layouts are already established.
- `src/lib/api-client.ts` calls the FastAPI `/api/v1/` prefix, includes credentials, disables caching by default, and reports connection failures.
- Public room images use an existing backend-managed image API/hook. Other displayed room attributes/rates and the banquet hall catalogue are hard-coded in frontend components.
- The admin dashboard exists in `src/site-pages/AdminPanel.tsx`; room/dining image management, users/groups, background jobs, and session verification are implemented. Several dashboard figures and reservations are placeholder constants.

### Backend

- FastAPI is declared as `>=0.115,<1`; database access uses SQLAlchemy async sessions over asyncpg with `statement_cache_size=0`.
- Application entry point is `backend/app/main.py`; routers are registered under `/api/v1` in `backend/app/api/v1/router.py`.
- Existing routes cover admin/auth, users/groups, images, content, room image listing, banquet content, contact, jobs, diagnostics, and conversion. The room endpoint currently returns a static category list; the banquet endpoint returns a static hall list.
- Existing service/repository separation, Pydantic schemas, request IDs, structured error handling, rate limiting, Redis cache, and image storage are in place.
- Celery uses a separate synchronous SQLAlchemy/psycopg connection; prepared statements are disabled for the worker connection. Existing default, maintenance, and converter queues and beat schedules are configured.
- The local `.venv` contains CPython 3.11 extension builds; checked-in Railway and legacy Render configuration specify Python 3.12.8. Production runtime was not independently inspected.

### Authentication and authorization

- Existing admin login is FastAPI-backed; the `pns_admin_session` HttpOnly cookie contains the session token and the database stores its hash in `public.admin_sessions`.
- Password support includes bcrypt and scrypt compatibility. Do not replace this flow.
- Existing users, roles, groups, permissions, sessions, and audit events are defined in the checked-in `20261021_admin_rbac.sql` migration. Admin routes use `require_permission(...)`; session validation and audit recording are in existing repositories.
- `202611110001_background_jobs.sql` references `public.admin_users` and the existing permission/group tables.
- Admin permission catalog and the static super-admin permission list are both maintained in backend code/database; new module permissions must update both in a later integration phase.

### Database and migrations

- The repository's established migration system is `supabase/migrations/*.sql`; do not introduce Alembic alongside it.
- Checked-in migrations define admin/RBAC, managed-image selection/content, the image manifest transition, and background jobs. The migrations contain no PNS room-inventory, physical-room reservation, hotel booking, payment, coupon, or tax tables.
- Existing tables evidenced by migrations include `super_admins`, `admin_roles`, `admin_users`, `admin_groups`, `admin_permissions`, permission membership/override tables, `admin_sessions`, `admin_audit_events`, `managed_images`, and `background_jobs`.
- This is a source-migration inventory, not a live-schema inspection. The deployed Supabase schema may differ until migration history is checked in the authorized project.

### Infrastructure and integrations

- Next.js and FastAPI deployment configuration is present for Vercel. `NEXT_PUBLIC_API_BASE_URL` is used by the browser API client.
- `.railway/railway.ts` declares Celery worker, converter worker, and beat services. The same repository also retains a legacy Render worker/beat file; deployment documentation warns against running duplicate workers/beat.
- Supabase PostgreSQL is configured through backend settings (`DATABASE_URL`/`SUPABASE_DB_URL`); Supabase Storage configuration is present. Upstash Redis REST settings are used for cache/rate limiting, while Celery uses a Redis protocol broker URL.
- Existing `public.background_jobs` is the outbox for its current image-cache job. Do not create a competing dispatcher.
- The repository does not establish which deployment environment variables are set or whether production migrations/services are current.

## Reusable components

- Async SQLAlchemy session dependency and database engine in `backend/app/core/database.py`.
- `require_permission`, `AdminContext`, session lookup, password verification, and `write_audit_event`.
- API version router, standard JSON responses, request IDs, error handlers, and pagination patterns in existing admin/user APIs.
- Image service/storage, managed-image repository, and image cache invalidation.
- Celery app, worker database, queues, background-job outbox, and beat scheduler.
- Next.js API client, `AdminSessionGate`, admin dashboard, shared UI primitives, and PNS room image hooks.

## Missing booking functionality and risks

1. No versioned hotel inventory/booking schema or room/banquet booking API exists in checked-in migrations/source.
2. The public room catalogue, rates, amenities, and banquet halls are static. Booking UI components are not backed by a server-side inventory allocation and pricing engine.
3. There is no physical room inventory model, room/banquet hold lifecycle, reservation exclusion constraint, or tested concurrent booking allocation.
4. No booking/customer/payment/refund/coupon/tax domain workflow is implemented in the inspected code.
5. Admin dashboard figures and reservation activity are placeholder content; new admin modules need existing RBAC checks and audit events.
6. Supabase live schema and deployment state were not inspected. Applying schema changes without staging/backup verification would be unsafe.
7. Pricing, hold-expiry transitions, and active reservations require coordinated transaction semantics; expired holds cannot be excluded from a PostgreSQL constraint based on `now()` and must be transitioned to an inactive status.
8. Existing `/api/v1/rooms` and `/api/v1/banquet` paths are already used for content; new resource endpoints must preserve their current contracts or introduce non-conflicting routes.

## Recommended implementation changes

- Keep Next App Router, FastAPI, existing asyncpg/SQLAlchemy setup, Supabase PostgreSQL, and the Supabase SQL migration stream.
- Build additive booking tables and PostgreSQL exclusion constraints first; never run the migration against production from this workspace.
- Implement server-authoritative availability/pricing, transaction-backed room assignment and expiring holds before connecting a customer checkout.
- Extend the existing admin permission catalog and database RBAC; retain existing cookies, session records, and password checks.
- Add admin CRUD and public catalogue endpoints on non-conflicting paths, then replace static room/hall data through the existing API client.
- Extend the existing Celery and `background_jobs` patterns for idempotent hold expiry only after schema and transactional behavior are tested.
- Verify staging migration state, backup, payment provider, Storage bucket policy, and environment values before deployment. No credentials or external approvals are needed for local schema design, but staging/production execution requires operator authorization.
