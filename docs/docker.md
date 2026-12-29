# How this project uses Docker

Theory: [learn/docker.md](learn/docker.md) and [learn/docker-compose.md](learn/docker-compose.md).

## Images
| Image | Where it runs | Stages | Hardening |
|---|---|---|---|
| `cops-api` (`backend/Dockerfile`) | locally (compose) **and** AWS (ECS Fargate) | `deps` (npm ci) → `build` (nest build) · `prod-deps` (npm ci --omit=dev --omit=optional) → `runtime` | non-root `node` user, files owned by root (app can't modify its code), npm/yarn removed, Node-based HEALTHCHECK (no curl/wget), RDS CA bundle baked in, OCI labels, version from build arg |
| `cops-web` (`frontend/Dockerfile`) | locally only (AWS uses S3 + CloudFront) | `build` (vite) → `runtime` (nginx-unprivileged) | nginx runs as non-root on 8080 |

Same API image everywhere: only environment variables differ (12-factor).

### Why a separate `prod-deps` stage?
`npm prune --omit=dev` in the build stage kept the TypeScript compiler, because TypeORM lists `ts-node`/
`typescript` as optional peers and npm marks them `devOptional`. A clean
`npm ci --omit=dev --omit=optional` in its own stage gives only what runs in production (~29 MB less).

### BuildKit features used
- `# syntax=docker/dockerfile:1.7` header
- `RUN --mount=type=cache,target=/root/.npm`: npm's download cache persists across builds
- `ADD --chmod=644 <url>`: download the RDS certificate bundle at build time

## Local stack (`docker-compose.yml`)
```
        :8080
          │
 ┌── frontend net ──────────────┐
 │  web (nginx) ──► api:3000    │
 └──────────────┬───────────────┘
 ┌── backend net ───────────────┐
 │  migrate ─┐                  │   migrate: runs once, exits 0 → api starts
 │  api ─────┴─► postgres:5432  │
 │           └─► redis:6379     │   (Valkey 8, same engine as ElastiCache)
 └──────────────────────────────┘
```
- **Startup order:** postgres healthy → `migrate` runs migrations and creates the `cops_app` role → exits 0
  (`service_completed_successfully`) → `api` starts → becomes healthy → `web` starts. Same sequence as the
  ECS task's init container.
- **Two DB users:** `migrate` uses the owner (`cops`), `api` uses `cops_app` (no DDL). Same split as on AWS.
- **YAML anchors** (`x-api-common`, `x-api-env`) share build and env settings between `api` and `migrate`.
- **Hardening locally, matching ECS:** `read_only: true`, `cap_drop: [ALL]`, `no-new-privileges`,
  `init: true`, 512 MB memory limit = Fargate task size.
- **Live rebuild:** `docker compose watch` rebuilds a service when `backend/apps/<service>` or `backend/libs` changes.

## Commands
```bash
docker compose up --build -d             # http://localhost:8080 , Swagger at /api/docs
docker compose logs -f products products-migrate
docker compose run --rm products-migrate # run migrations again (idempotent)
docker compose exec postgres psql -U cops -d cops
docker compose watch                     # rebuild api on source change
docker compose down                      # keep data   |   down -v  wipe volumes
```

## Docker on AWS
Fargate runs the same image with settings from the task definition (aws-console-setup.md §10): read-only root
FS with small writable volumes (`/tmp`, ECS Exec agent dirs), `initProcessEnabled`, container health check
`node dist/healthcheck.js`, `stopTimeout` 30 s for graceful shutdown, logs to CloudWatch via the `awslogs`
driver, secrets injected as env vars from Secrets Manager.
