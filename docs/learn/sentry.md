# Sentry: frontend error tracking and performance

Phase 1 gave the **backend** full observability: errors and stack traces in Loki, every request as a trace
in Tempo, error-rate and latency graphs in Grafana. But all of that runs on the server. When the React app
breaks **in a user's browser** (a render crash, a failed fetch, a typo in a rarely-used code path), the
server never knows. Sentry fills that gap.

| | Backend (Grafana stack, Phase 1) | Frontend (Sentry, Phase 2) |
|---|---|---|
| Errors | Loki log line with stack trace + `trace_id` | Sentry **issue**: duplicates grouped, count, first/last seen, browser/OS, release, resolved/regressed |
| Performance | Tempo traces, latency graphs | page-load and navigation timing, web vitals, which API calls slowed the page |
| Alerts | Grafana alert rules (build your own) | "new issue" / "issue regressed" out of the box |

**Decision:** Sentry is used for the frontend only. The backend is already covered by Phase 1, and keeping
one telemetry pipeline on the server (OpenTelemetry → lgtm) keeps it simple. What backend Sentry would add
(issue grouping, release tracking, built-in alerts) can be added later without changing the frontend.

## How it is wired

```
Browser (React + @sentry/react)                     products (NestJS + OpenTelemetry)
┌──────────────────────────────────────┐  fetch /api/v1/products   ┌────────────────────────────┐
│ page-load transaction  trace f6b9…   │ ───────────────────────►  │ reads `traceparent` header │
│  ├─ GET /api/health                  │   headers: traceparent,    │ server span    trace f6b9… │
│  └─ GET /api/v1/products             │   sentry-trace, baggage    │  ├─ ProductsController     │
│ errors / ErrorBoundary crashes       │                            │  └─ pg.query               │
└──────────────┬───────────────────────┘                            └─────────────┬──────────────┘
               ▼                                                                  ▼
           sentry.io                                                  lgtm: Tempo + Loki (same trace id)
```

- `frontend/src/sentry.ts` initialises the SDK (first import in `main.tsx`), with:
  - `browserTracingIntegration()`: a transaction per page load / navigation, with a span per fetch;
  - `tracePropagationTargets: [/^\/api\//]` + `propagateTraceparent: true`: our own API calls (never
    third-party URLs) carry the W3C **`traceparent`** header;
  - `release: cops-web@<VITE_APP_VERSION>`, `environment`, `sendDefaultPii: false`.
- The backend's OpenTelemetry (Phase 1) understands `traceparent` natively, so the backend trace **continues
  the browser's trace id**. A Sentry browser issue or transaction shows trace id `f6b9…`; paste it into
  Grafana → Explore → Tempo and you get the backend side (controller, SQL, logs) of that same page load.
- `main.tsx` wraps the app in `Sentry.ErrorBoundary`: a render crash shows a fallback message instead of a
  blank page, and is reported.
- **Off by default.** Empty `VITE_SENTRY_DSN` → the SDK is not initialised.
- The DSN is read by Vite at **build time** (only `VITE_*` variables reach browser code), so it is a Docker
  build arg (`frontend/Dockerfile`, `docker-compose.yml` → `web.build.args`). Change it → rebuild `web`.

## Set it up (free tier)

1. Sign up at sentry.io, create a project with platform **React** (e.g. `cops-web`).
2. Project → **Settings → Client Keys (DSN)** → copy the DSN.
3. In the repo root: `cp .env.example .env`, set `VITE_SENTRY_DSN=...`. `.env` is git-ignored. A browser DSN
   is public by nature (it ships inside the JS), but keep it out of git anyway.
4. Rebuild the web image:
   ```bash
   docker compose up -d --build web
   ```

## Try it

1. Open http://localhost:8080. In Sentry → **Traces / Performance** a `/` page-load transaction appears with
   its `GET /api/health` and `GET /api/v1/products` spans.
2. Throw a browser error: devtools console → `setTimeout(() => { throw new Error('test from browser') })`.
   It shows under **Issues** with stack trace, browser, release, and the trace it happened in.
3. Copy the trace id of the page load → Grafana (http://localhost:3001) → Explore → Tempo → paste it: the
   backend spans of that same request.

Backend errors are seen in Grafana instead: `curl localhost:8080/api/v1/debug/error`, then Loki
`{service_name="cops-products"} |= "Debug"` or the error span in Tempo. Debug routes (`/api/v1/debug/error`,
`/http-500`, `/slow?ms=2500`) exist only with `DEBUG_ROUTES_ENABLED=true` (set in compose, local only).

## Readable stack traces (optional source maps)

The production bundle is minified, so browser stack traces point at `index-Cz91.js:1:52314`. Upload source
maps and Sentry shows the original TypeScript line. Create an auth token (Sentry → Settings → Auth Tokens,
scope `project:releases`) and build from your shell (never commit the token):

```bash
cd frontend
SENTRY_AUTH_TOKEN=... SENTRY_ORG=<org-slug> SENTRY_PROJECT=cops-web VITE_APP_VERSION=$(git rev-parse --short HEAD) npm run build
```

`@sentry/vite-plugin` (in `vite.config.ts`, active only when those three variables are set) uploads the maps
for release `cops-web@<version>` and deletes them from `dist/`, so they are never served publicly.

## Things worth knowing
- **Quota**: the free tier has a monthly limit. `VITE_SENTRY_TRACES_SAMPLE_RATE` (default 1 = every page
  load) can be lowered, e.g. `0.1`. Errors are always sent.
- **PII**: `sendDefaultPii: false` means no IP addresses or cookies. Don't put emails or names in error
  messages; use `Sentry.setUser({ id })` with an opaque id once login exists (Phase 3).
- **Ad blockers** often block `*.sentry.io`. Sentry's `tunnel` option can route events through your own
  domain (e.g. an nginx `location /monitoring`) if that matters.
- **Adding backend Sentry later**: `@sentry/nestjs` with `skipOpenTelemetrySetup: true`, plugging
  `SentrySpanProcessor`/`SentrySampler`/`SentryPropagator` into the existing NodeSDK. Disable Sentry's own
  Nest/Express/Http-span integrations, or every request is traced twice.
