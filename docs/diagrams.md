# COPS Part 1 diagrams: ER, use cases, sequences

These cover what Part 1 builds: the platform, the `products` read path, health checks, migrations and deploys.
Orders and inventory reservations arrive in Parts 2 and 3. Diagrams are Mermaid: GitHub and VS Code
(with a Mermaid extension) render them.

- [1. ER diagram](#1-er-diagram)
- [2. Use case diagram](#2-use-case-diagram)
- [3. Sequence diagrams](#3-sequence-diagrams)
  - [3.1 Browse products](#31-browse-products-get-apiv1products)
  - [3.2 Invalid request (error envelope)](#32-invalid-request-error-envelope)
  - [3.3 Health checks](#33-health-checks-live-and-ready)
  - [3.4 Deploy: migrate init container, rolling update](#34-deploy-migrate-init-container-and-rolling-update)

---

## 1. ER diagram

PostgreSQL database `cops`, schema `public`. Part 1 has one business table, `products`, plus the two tables
TypeORM uses to record which migrations and seeds have run (`libs/migration.ts`, `libs/seeding.ts`).
They are not linked by foreign keys: each stands alone.

```mermaid
erDiagram
  products {
    bigint      id          PK "GENERATED ALWAYS AS IDENTITY"
    text        sku         UK "NOT NULL, e.g. KB-001"
    text        name           "NOT NULL"
    integer     price_cents    "NOT NULL, CHECK >= 0"
    integer     stock          "NOT NULL, CHECK >= 0"
    timestamptz created_at     "NOT NULL DEFAULT now()"
  }

  schema_migrations {
    integer id        PK
    bigint  timestamp    "from the class name, e.g. 1765800000000"
    varchar name         "CreateProducts1765800000000"
  }

  schema_seeds {
    integer id        PK
    bigint  timestamp    "e.g. 1765800000001"
    varchar name         "SeedProducts1765800000001"
  }
```

Notes
- `CHECK (stock >= 0)` is the database's last line of defence against overselling: Part 3's order flow
  relies on it alongside `SELECT … FOR UPDATE`.
- Prices are integer cents to avoid floating-point rounding.
- `id` is `bigint`, so the `pg` driver returns it as a string; `ProductDto.id` is a string for that reason.
- Database roles: the migrate container connects as the admin user (`cops_admin` on AWS) and creates or
  updates the least-privilege app role (`cops_app`: `SELECT, INSERT, UPDATE, DELETE` on tables, no DDL),
  which the API uses.

### Where the model goes next (Parts 2-3, for orientation only)

Not built yet. Shown so the Part 1 table is seen in context; `Role` (`admin`, `customer`) already exists
in `type/enums/common.enums.ts` and the `RolesGuard` is wired, waiting for `users`.

```mermaid
erDiagram
  users ||--o{ orders : places
  orders ||--|{ order_items : contains
  products ||--o{ order_items : "ordered as"
  products ||--o{ reservations : "held by"
  orders ||--o{ reservations : holds

  users {
    bigint id PK
    text email UK
    text role "admin | customer"
  }
  products {
    bigint id PK
    text sku UK
    integer stock "CHECK >= 0"
  }
  orders {
    bigint id PK
    bigint user_id FK
    text status
  }
  order_items {
    bigint order_id FK
    bigint product_id FK
    integer quantity
  }
  reservations {
    bigint id PK
    bigint order_id FK
    bigint product_id FK
    integer quantity
    timestamptz expires_at
  }
```

---

## 2. Use case diagram

Mermaid has no native use case diagram, so this uses a flowchart: rounded boxes are use cases, the
boundary is the system, and actors sit outside it.

```mermaid
flowchart LR
  customer(["👤 Customer<br/>(browser)"])
  dev(["👤 Developer / Operator"])
  alb(["⚙️ ALB / Docker<br/>health checker"])
  ci(["⚙️ GitHub Actions CI"])
  cw(["⚙️ CloudWatch + SNS"])

  subgraph cops["COPS (Part 1)"]
    direction TB
    uc1(["View product catalogue"])
    uc1a(["Paginate products<br/>current_page / per_page"])
    uc2(["View service health card"])
    uc3(["Read API docs (Swagger)"])
    uc4(["Probe liveness<br/>GET /api/health/live"])
    uc5(["Check readiness<br/>GET /api/health (DB + Valkey)"])
    uc6(["Run migrations and seeds"])
    uc6a(["Ensure least-privilege<br/>app DB role"])
    uc7(["Deploy new version<br/>(ECR image + task definition)"])
    uc8(["Roll back deployment"])
    uc9(["Publish frontend<br/>S3 + CloudFront invalidation"])
    uc10(["Lint, test, scan image"])
    uc11(["Alert on errors / unhealthy tasks"])
    uc12(["Pause or tear down stack"])
    uc13(["Trace a request by X-Request-Id"])
  end

  customer --- uc1
  customer --- uc2
  uc1 -. "«extend»" .-> uc1a

  dev --- uc3
  dev --- uc5
  dev --- uc7
  dev --- uc8
  dev --- uc9
  dev --- uc12
  dev --- uc13

  uc7 -. "«include»" .-> uc6
  uc6 -. "«include»" .-> uc6a
  uc7 -. "«include»" .-> uc4
  uc2 -. "«include»" .-> uc5

  alb --- uc4
  ci --- uc10
  cw --- uc11
  uc11 -. "notifies" .-> dev
```

| Actor | Goal in Part 1 |
|---|---|
| Customer | Open the site, see products (name, SKU, price, stock) and the health of each service |
| Developer / Operator | Ship, roll back, pause the stack, debug with request ids and logs |
| ALB / Docker health checker | Route traffic only to tasks whose `/api/health/live` answers |
| GitHub Actions CI | Block a push that fails lint, unit/e2e tests or the Trivy image scan |
| CloudWatch + SNS | Email the operator when an alarm fires |

`Admin` vs `Customer` roles exist in code, but no route uses `@Roles(...)` yet: every Part 1 route is
public. Authentication arrives in Part 3.

---

## 3. Sequence diagrams

### 3.1 Browse products: `GET /api/v1/products`

The main request path, from browser to database and back, as deployed on AWS. Locally, nginx on
`:8080` takes CloudFront's and the ALB's place.

```mermaid
sequenceDiagram
  autonumber
  actor U as Customer (browser)
  participant CF as CloudFront
  participant S3 as S3 (React build)
  participant ALB as ALB
  participant MW as RequestIdMiddleware
  participant P as Pipeline<br/>(RolesGuard, ValidationPipe,<br/>EntryExitLog, SuccessResponseHandler)
  participant C as ProductsController
  participant S as ProductsService
  participant DB as RDS PostgreSQL

  U->>CF: GET / (HTTPS)
  CF->>S3: fetch index.html + assets (OAC signed)
  S3-->>CF: files
  CF-->>U: React app (cached at edge)

  U->>CF: GET /api/v1/products?current_page=1&per_page=10
  CF->>ALB: forward uncached + X-Origin-Verify secret header
  alt header missing or wrong
    ALB-->>CF: 403
  else header valid
    ALB->>MW: forward to a healthy Fargate task (:3000)
    MW->>MW: reuse valid X-Request-Id or generate UUID
    MW->>P: next() inside requestContext
    P->>P: RolesGuard: no @Roles → allow
    P->>P: ValidationPipe → PaginationQueryDto
    P->>C: findAll(page)
    C->>S: findAll(page)
    S->>DB: SELECT … ORDER BY id LIMIT 10 OFFSET 0<br/>+ SELECT COUNT(*) (as cops_app, TLS)
    DB-->>S: rows, count
    S-->>C: { data: ProductDto[], count }
    C-->>P: ServiceResult
    P->>P: wrap: { success, data, meta }<br/>log exit with duration + requestId
    P-->>ALB: 200 JSON + X-Request-Id
    ALB-->>CF: 200
    CF-->>U: 200
  end
  U->>U: render product table (price_cents → $49.99)
```

Response body:

```json
{
  "success": true,
  "data": [{ "id": "1", "sku": "KB-001", "name": "Mechanical Keyboard", "priceCents": 4999, "stock": 25 }],
  "meta": { "count": 3, "current_page": 1, "per_page": 10, "total_pages": 1 }
}
```

### 3.2 Invalid request (error envelope)

Every error leaves the API in one shape, produced by `ErrorHandler` (`services/httpException.filter.ts`).

```mermaid
sequenceDiagram
  autonumber
  actor U as Client
  participant MW as RequestIdMiddleware
  participant V as ValidationPipe
  participant C as ProductsController
  participant E as ErrorHandler (global filter)
  participant L as Winston logger → CloudWatch

  U->>MW: GET /api/v1/products?per_page=0
  MW->>V: request (requestId = abc-123)
  V->>V: per_page fails @Min(1)
  V--xC: throws BadRequestException (controller never runs)
  V->>E: exception
  E->>L: warn (4xx): method, url, status, redacted body, requestId
  E-->>U: 400 { success: false, message, errorDetail, requestId: "abc-123" }

  Note over E,L: Unexpected errors (5xx): full stack is logged at error level,<br/>client only gets "Internal Server Error" + requestId
```

### 3.3 Health checks: live and ready

`/api/health/live` is for load balancers (process is up). `/api/health` checks dependencies; it is what the
frontend's health card and an operator use. Both skip the success envelope (`@RawResponse()`).

```mermaid
sequenceDiagram
  autonumber
  participant ALB as ALB / Docker HEALTHCHECK
  actor U as Browser (health card) / Operator
  participant H as HealthController
  participant T as Terminus HealthCheckService
  participant DB as PostgreSQL
  participant R as Valkey

  loop health check interval, per task
    ALB->>H: GET /api/health/live
    H-->>ALB: 200 { status: "ok" }
  end
  Note over ALB: failed checks → task marked unhealthy,<br/>drained and replaced by ECS

  U->>H: GET /api/health
  H->>T: check([api, database, redis])
  par
    T->>T: api: version, uptime
  and
    T->>DB: SELECT 1
    DB-->>T: ok
  and
    T->>R: PING
    R-->>T: PONG
  end
  alt all up
    T-->>U: 200 { status: "ok", details: { api, database, redis } }
  else any dependency down
    T-->>U: 503 { errorDetail: { details: { …, redis: { status: "down" } } } }
  end
  U->>U: show up/down pill per service
```

### 3.4 Deploy: migrate init container and rolling update

What happens from `docker push` to new tasks serving traffic ([deployment.md](deployment.md)).
The advisory lock keeps two tasks that start together from migrating at the same time.

```mermaid
sequenceDiagram
  autonumber
  actor D as Developer
  participant GH as GitHub Actions CI
  participant ECR as ECR
  participant ECS as ECS service
  participant SM as Secrets Manager
  participant M as migrate container
  participant DB as RDS PostgreSQL
  participant A as api container
  participant ALB as ALB

  D->>GH: git push
  GH->>GH: lint, build, unit + e2e tests, Trivy scan
  GH-->>D: checks pass

  D->>ECR: docker push cops-api:<git-sha> (immutable tag)
  D->>ECS: new task definition revision → update service

  ECS->>SM: read DB / cache secrets
  SM-->>ECS: injected as env vars at task start
  ECS->>M: start migrate (essential = false)
  M->>DB: connect as cops_admin
  M->>DB: SELECT pg_advisory_lock(727001)
  Note over M,DB: a second task starting now waits here
  M->>DB: run pending migrations (schema_migrations)
  M->>DB: run pending seeds (schema_seeds), unless SEED_ENABLED=false
  M->>DB: CREATE / ALTER ROLE cops_app + GRANTs
  M->>DB: pg_advisory_unlock(727001)
  M-->>ECS: exit 0 (SUCCESS)

  ECS->>A: start api (dependsOn migrate SUCCESS)
  A->>DB: connect pool as cops_app (TLS, RDS CA)
  ALB->>A: GET /api/health/live
  A-->>ALB: 200
  ALB->>ALB: register new task as healthy
  ECS->>ECS: drain and stop old task

  alt migrate fails or health checks keep failing
    ECS->>ECS: deployment circuit breaker →<br/>roll back to previous task definition
  end

  Note over D: frontend: npm run build → upload dist/ to S3<br/>→ CloudFront invalidation of /index.html
```
