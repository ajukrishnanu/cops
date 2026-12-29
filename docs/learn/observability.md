# Observability: traces, metrics and logs with OpenTelemetry

Observability answers "what is the system doing, and why is it slow or failing?" without adding print
statements and redeploying. It rests on three kinds of telemetry ("signals"):

| Signal | Question it answers | Example in COPS | Stored in |
|---|---|---|---|
| **Traces** | What happened during *this one* request, step by step, and how long each step took? | `GET /api/v1/products` → controller → `SELECT` (0.6 ms) | Tempo |
| **Metrics** | How is the system doing *overall*, as numbers over time? | requests/s, p95 latency, event-loop delay, `products_listed_total` | Prometheus |
| **Logs** | What exactly did the code say at a given moment? | `request` / `response` lines from Winston | Loki |

The power comes from linking them: a slow point on a latency graph → the trace of that request → the log
lines written during it (same `trace_id`).

**APM** (Application Performance Monitoring) is the product view built on these signals: per-service
request rate, error rate and duration (**RED**), a service map, and slow-trace drill-down. Here it's
Grafana + Tempo's span metrics; commercial tools (Datadog, New Relic, Sentry Performance) do the same.

## How it is wired in COPS

```
products service (Node)                                 lgtm container
┌──────────────────────────────────┐   OTLP/HTTP :4318   ┌──────────────────────────────────────────┐
│ OpenTelemetry SDK (libs/telemetry)│ ─────────────────► │ OTel Collector ─► Tempo      (traces)    │
│  auto-instrumentation: http,      │  traces            │                ├► Prometheus (metrics)   │
│  express, nestjs, pg, ioredis,    │  metrics (15 s)    │                └► Loki       (logs)      │
│  winston, node runtime            │  logs              │ Tempo metrics-generator ─► RED + service │
│ Winston → stdout (docker logs)    │                    │   graph metrics into Prometheus          │
└──────────────────────────────────┘                    │ Grafana :3000 (localhost:3001)           │
                                                         └──────────────────────────────────────────┘
```

- **OpenTelemetry (OTel)** is the vendor-neutral standard: one SDK and one wire protocol (**OTLP**) for all
  three signals. Swap the backend (Grafana, Datadog, AWS X-Ray/CloudWatch, Honeycomb) without touching app code.
- **Auto-instrumentation** patches libraries as they are `require`d, so a span is created for every incoming
  HTTP request, Nest controller call, SQL query and Redis command, with no code in the services. That is why
  `apps/products/src/instrument.ts` must be the **first import** in `main.ts`.
- **The Collector** receives OTLP, batches it and fans it out to the right backend. Services only know one
  address (`OTEL_EXPORTER_OTLP_ENDPOINT`). In production it is where you sample, drop noisy data, and redact.
- **grafana/otel-lgtm** packs Collector + Loki + Grafana + Tempo + Prometheus (+ Pyroscope) into one
  container for learning. In production these are separate, scaled components or a managed service.

## Code map

| File | What it does |
|---|---|
| `backend/libs/telemetry/src/sdk.ts` | `startTelemetry()`: resource attributes (service.name, version, environment), OTLP exporters for the three signals, auto-instrumentations (with noisy ones disabled), `meter()` helper |
| `backend/libs/telemetry/src/telemetry.module.ts` | Flushes buffered telemetry on graceful shutdown (SIGTERM) |
| `backend/apps/products/src/instrument.ts` | Calls `startTelemetry({ serviceName: 'cops-products' })`; imported first by `main.ts` |
| `backend/apps/products/src/products/products.service.ts` | Custom business metric: counter `products.listed` |
| `infra/grafana/dashboards/cops-service-overview.json` | The COPS dashboard (provisioned by `infra/grafana/dashboards.yaml`) |
| `docker-compose.yml` → `lgtm` | The observability backend; `products` gets `OTEL_EXPORTER_OTLP_ENDPOINT=http://lgtm:4318` |

### Logs: what changed in Winston
Winston still writes to **stdout** exactly as before (`docker compose logs products`, CloudWatch on AWS).
The OTel Winston instrumentation now also:
1. adds `trace_id`, `span_id`, `trace_flags` to every line written during a request (next to `requestId`);
2. forwards each line to the OTel logs pipeline → Collector → **Loki**, labelled `service_name`.

`requestId` stays: it is returned to clients in `X-Request-Id`, so a user can quote it. `trace_id` is what
links logs to traces across services (it travels in the W3C `traceparent` header and, from Phase 3, in
Kafka message headers).

### Metrics you get for free
| Prometheus name | From | Meaning |
|---|---|---|
| `http_server_request_duration_seconds_*` | http instrumentation | request count + latency histogram per route/status |
| `db_client_operation_duration_seconds_*`, `db_client_connection_*` | pg instrumentation | query latency, pool usage / waiting |
| `nodejs_eventloop_delay_*`, `nodejs_eventloop_utilization_ratio` | runtime-node | is the single JS thread blocked/saturated? |
| `v8js_memory_heap_*`, `v8js_gc_duration_seconds_*` | runtime-node | memory and garbage collection |
| `traces_spanmetrics_*`, `traces_service_graph_*` | Tempo metrics-generator | RED metrics and service map computed from spans |
| `products_listed_total` | our code (`meter().createCounter`) | business metric |

OTel names use dots (`products.listed`); Prometheus converts them to underscores and adds `_total` to counters.

## Try it

```bash
docker compose up -d --build
```

Make some traffic (in a second terminal):
```bash
for i in $(seq 1 300); do curl -s -o /dev/null "localhost:8080/api/v1/products?per_page=$((i%10+1))"; sleep 0.2; done
```

Open Grafana at **http://localhost:3001** (no login locally).
1. **Dashboards → COPS → COPS service overview**: RED stats, latency percentiles, DB, Node runtime,
   business metric and logs. Metrics are pushed every 15 s, so give it half a minute.
2. **Explore → Tempo → Search**, service `cops-products`: open a trace and see
   `GET /api/v1/products` → `request handler` → `ProductsController.findAll` → `pg.query:SELECT`.
   Click **Logs for this span** to jump to Loki.
3. **Explore → Loki**: `{service_name="cops-products"} | statusCode >= 400` or
   `{service_name="cops-products"} | requestId="<id from X-Request-Id>"`. Log fields (`requestId`, `statusCode`,
   `trace_id`, ...) arrive as structured metadata, so they filter without `| json`. Expand a line and click
   the `trace_id` link to open its trace.
4. **Explore → Prometheus**: `histogram_quantile(0.95, sum by (le, http_route) (rate(http_server_request_duration_seconds_bucket[5m])))`.
5. **Drilldown → Traces / Metrics / Logs**: Grafana's query-less exploration apps.
6. The image's built-in **RED Metrics** dashboard shows the span-metrics view per service.

Make an error to see it everywhere: `curl localhost:8080/api/v1/nope` (404, a `warn` log line with a trace_id).

Turn telemetry off (e.g. no lgtm running): `OTEL_SDK_DISABLED=true docker compose up -d products`.

## Things worth knowing
- **Cardinality**: every distinct label combination is a separate time series. Never put user ids, order ids
  or raw URLs in metric labels (that's why the http metric uses `http_route` = `/api/v1/products`, not the URL
  with query string). Put high-cardinality data in spans and logs instead.
- **Sampling**: every request is traced here. At high traffic you keep e.g. 10% (`OTEL_TRACES_SAMPLER=parentbased_traceidratio`,
  `OTEL_TRACES_SAMPLER_ARG=0.1`) or use tail sampling in the Collector (keep all errors and slow traces).
- **Health checks** are excluded from traces (`/api/health`) and from request logs, or they'd drown real traffic.
- **Noise control**: fs/dns/net and Express-5 `router` instrumentations are off; they produce a span per
  file read or middleware with little value.
- **Push vs pull**: services *push* metrics over OTLP here. Classic Prometheus *pulls* (scrapes `/metrics`).
  Both are common; OTLP push keeps one protocol for all signals.
- **On AWS** the same SDK can send to the AWS Distro for OpenTelemetry (ADOT) collector as an ECS sidecar →
  X-Ray (traces), CloudWatch / Amazon Managed Prometheus (metrics), CloudWatch Logs. No app change.
