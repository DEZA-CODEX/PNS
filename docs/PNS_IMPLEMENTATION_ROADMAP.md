# PNS implementation roadmap

This roadmap is based on the checked-in repository. Phases are complete only after implementation and the associated checks pass. No production data was queried or changed.

## Status

| Phase | Status | Deliverable / verification |
| --- | --- | --- |
| 0. Project audit | Complete (source/config audit) | `PNS_PROJECT_AUDIT.md`; live Supabase and deployed services remain unverified. |
| 1. Architecture and planning | Complete (repository-aligned baseline) | This roadmap and the additive schema design. |
| 2. Database foundation | In progress | Initial room inventory migration drafted; must be validated on a disposable/staging PostgreSQL before it can be marked complete. |
| 3. Existing admin integration | Pending | Add module permissions to existing database and `ADMIN_PERMISSIONS`; preserve current session/auth. |
| 4. Room management | Pending | Room types, rooms, dynamic data, images, rates, protected admin APIs. |
| 5. Room availability | Pending | Transactional allocation, range exclusions, pricing, idempotency, and hold expiry. |
| 6. Banquet management | Pending | Hall schema, dynamic configuration, media, packages, pricing. |
| 7. Banquet availability | Pending | Timestamp reservations with setup/cleanup protection. |
| 8. Booking engine | Pending | Customer, room/banquet booking, state transitions and snapshots. |
| 9. Financial engine | Pending | Coupons, taxes, payment provider integration, reconciliation and refunds. |
| 10. Admin frontend | Pending | Existing dashboard modules connected to authorized APIs. |
| 11. Public frontend | Pending | Dynamic catalogue, availability and checkout. |
| 12. Background jobs | Pending | Retry-safe hold expiry and notifications on existing Celery/outbox infrastructure. |
| 13. Testing | Pending | PostgreSQL integration, concurrency, auth/RBAC, financial and regression tests. |
| 14. Deployment | Pending | Approved backup, staging verification, environment checklist and deployment runbook. |

## Current change set

- Created `docs/PNS_PROJECT_AUDIT.md` with the actual checked-in frontend, backend, migration, authentication, and infrastructure baseline.
- Created `supabase/migrations/202612030001_hotel_inventory_foundation.sql` as an additive first schema migration for room inventory, dynamic specifications/amenities, room media, rate plans, bookings, and room reservation constraints.
- No migration has been applied. No live database was inspected or modified.
- No API endpoints or frontend behavior are implemented in this initial foundation step.

## Validation and known issues

- Existing migration history is the sole checked-in database migration system: `supabase/migrations/`.
- The live Supabase schema cannot be confirmed from repository files. Verify migration history and run the new migration against a disposable/staging database before approval.
- Range-exclusion constraints depend on PostgreSQL `btree_gist`. The migration enables the extension; the target project must permit it.
- Hold expiry needs an idempotent worker that updates expired reservations from `held` to `expired`; database exclusion predicates cannot use a volatile current-time expression.
- No payment provider is selected in checked-in code. Keep gateway integration blocked until an operator selects/configures a provider.
- `git diff --check` passed.
- Backend regression suite: 119 passed, 1 failed. The remaining AVIF conversion test could not load AVIF support in this Windows environment; the room/booking changes do not touch that code. `PNS_ALLOWED_HOSTS=testserver,localhost` was set for the test process because the default host policy rejects the test client's `testserver` hostname.
- Migration execution was not possible: `psql`, Supabase CLI, and Docker are unavailable. A local PostgreSQL parser attempt was also blocked by Windows Application Control. The SQL therefore remains unverified against a PostgreSQL server and must not be applied to production.

## Next actions

1. Validate the migration on a disposable/staging PostgreSQL instance and refine schema details before marking Phase 2 complete.
2. Add and test existing-system RBAC permissions without changing login/session behavior.
3. Implement room CRUD and dynamic catalogue APIs, then transactional availability and holds.
4. Continue remaining modules in the status order above; update this document with files, tests, results, blockers, and deployment approvals at each milestone.
