# Celery deployment on Instabox with Docker

This Compose project runs only the background services. It does not containerize or replace the
FastAPI or Next.js deployments.

## Requirements

- A Linux Instabox server with Docker Engine and the Docker Compose plugin.
- The repository checked out on the server.
- The existing Supabase PostgreSQL database and Redis-protocol Celery broker reachable from that
  server. Use the same broker URL as FastAPI so API-published tasks reach these workers.
- A private `backend/.env` file on the server. Do not commit it or bake it into the image.

Configure `DATABASE_URL`, `CELERY_BROKER_URL`,
`REDIS_KEY_PREFIX=pns:backend:`, `RESEND_API_KEY`, and `PNS_RESEND_FROM_EMAIL`. The broker must
use `rediss://` outside local development. Use a Resend-verified sender domain for guest emails.
Compose sets `APP_ENV=production`. Keep the environment file readable only by the server
administrator.

## Start the services

From the repository root on the server:

```sh
chmod 600 backend/.env
docker compose -f compose.celery.yaml config --quiet
docker compose -f compose.celery.yaml up -d --build
docker compose -f compose.celery.yaml ps
```

The Compose project runs:

- `pns-celery-worker` for the `pns-default` and `pns-maintenance` queues, including hotel email
  delivery.
- `pns-converter-worker` for the isolated `pns-converter` queue with concurrency and prefetch set
  to one.
- `pns-celery-beat` as the only scheduler. Its schedule database is persisted in a Docker named
  volume.

All services restart automatically unless explicitly stopped. No ports are published. The Docker
image runs as a non-root user, and `.dockerignore` excludes local environment files and virtual
environments from the build context.

## Verify and operate

```sh
docker compose -f compose.celery.yaml logs -f pns-celery-worker pns-converter-worker pns-celery-beat
docker compose -f compose.celery.yaml restart pns-celery-worker pns-converter-worker pns-celery-beat
```

Check worker logs for successful broker startup, database access, and task completion. Check Resend
delivery in the Resend dashboard. The Beat schedule volume survives container recreation. Do not
run a second Beat instance against the same schedule.

To stop the containers while preserving the Beat schedule:

```sh
docker compose -f compose.celery.yaml down
```

Do not add `--volumes` unless intentionally removing the persisted Beat schedule.

Removing the previous hosted-service configuration from the repository does not stop already
deployed services. Stop the old worker, converter worker, and Beat services in their hosting
dashboards after the Instabox containers are verified, so there is only one active deployment.
