# NestJS: study notes

> ✅ = used in COPS · 🔜 = Parts 2–3 · 📘 = good to know

NestJS is a framework **on top of** Express (or Fastify). Express gives you routing and middleware. Nest
adds an architecture: modules, dependency injection, decorators, and built-in patterns for validation,
config, testing and docs. It's heavily inspired by Angular and similar in spirit to Spring Boot.

## Why switch from Express
| Express | NestJS |
|---|---|
| You invent the structure; every team does it differently | Standard structure: module → controller → service → repository |
| Wire dependencies by hand (`require`) | **Dependency injection**: declare what you need in the constructor |
| Validation, config, docs, health checks are DIY | First-party packages: `ValidationPipe`, `@nestjs/config`, `@nestjs/swagger`, `@nestjs/terminus` |
| Testing means mocking `require`s | `Test.createTestingModule` swaps any provider for a mock ✅ |

## Project layout ✅ (Nest monorepo)
`backend/` is a **Nest monorepo**: one `package.json`, one `node_modules`, several deployable apps under
`apps/` and shared code under `libs/`. Apps import shared code as `@cops/common` (a `paths` alias in
`tsconfig.json`; `nest build` rewrites it to relative paths in the output, Jest maps it with `moduleNameMapper`).
```
backend/
├─ apps/
│  └─ products/                 one deployable service (more follow: auth, users, orders, payments)
│     ├─ tsconfig.app.json      build settings for this app (outDir dist/apps/products)
│     ├─ src/
│     │  ├─ main.ts             2 lines: create app, ServerConfigService.configure(app)
│     │  ├─ app.module.ts       root module: CoreModule.forRoot({ serviceName, title }), global guard, middleware
│     │  ├─ database.module.ts  TypeORM connection for this service's own database
│     │  ├─ health/             /api/health, /api/health/live (picks which indicators this service needs)
│     │  ├─ products/           entity, dto/, service, controller, module, spec
│     │  └─ db/
│     │     ├─ postgres.ts      this service's buildPostgresConfig({ entities, applicationName })
│     │     ├─ migration.ts / seeding.ts  DataSources for the TypeORM CLI (tables schema_migrations / schema_seeds)
│     │     ├─ migration/ · seeding/      schema migrations · demo/reference data
│     │     └─ migrate.ts       migrate container entry: calls runMigrate() from the shared lib
│     └─ test/                  e2e tests (supertest) + setup-env.ts
├─ libs/
│  └─ common/src/               @cops/common: everything every service shares (index.ts is the public surface)
│     ├─ configs/               env.config.ts (validateEnv), server.config.ts (ServerConfigService), winston.config.ts
│     ├─ constants/global.ts    prefix, default version, paging limits, sensitive fields, APP_INFO token
│     ├─ database/              postgres.config.ts (buildPostgresConfig) · migrate-runner.ts (lock → migrations → seeds → app role)
│     ├─ middlewares/           requestId.middleware.ts
│     ├─ guards/role/           @Roles() decorator + RolesGuard
│     ├─ modules/               core/ (@Global ConfigModule, WinstonLogger, ServerConfigService) · redis/ · health/ indicators
│     ├─ services/              winston.logger, requestContext, entryExitLog, responseHandler, httpException.filter,
│     │                         validation, setHeaders, cors
│     ├─ type/                  enums/, interfaces/, dto/ (PaginationQueryDto)
│     └─ healthcheck.ts         tiny HTTP probe for Docker / ECS health checks
├─ createMigration.js · generateMigration.js · createSeeding.js   npm-script helpers (products app)
├─ eslint.config.mjs · .prettierrc · nest-cli.json (projects list) · tsconfig.json (paths) · Dockerfile (ARG APP)
```
Build one app with `nest build <app>`. The Dockerfile takes `--build-arg APP=<app>` and exposes stable entry
points in the image (`dist/main.js`, `dist/healthcheck.js`, `dist/libs/migrate.js`) as symlinks, so compose
and ECS commands are the same for every service.

**Rule of thumb:** a business feature of one service is a folder in that app's `src/` with `*.entity.ts`,
`dto/`, `*.service.ts`, `*.controller.ts`, `*.module.ts`, `*.spec.ts`. Code that two or more services use
goes in `libs/common`.

📘 Other common layouts: *feature-first* (everything for a feature in one folder, including its guards) and
*hexagonal / clean architecture* (domain, application, infrastructure layers). Folder-by-kind is easy to learn and
the most common in Nest company templates.

Module graph:
```
AppModule ── CoreModule (@Global) · DatabaseModule · RedisModule (@Global) · HealthModule · ProductsModule
          └─ APP_GUARD: RolesGuard · middleware: RequestIdMiddleware
```
- **Module** (`@Module`): groups related code; `imports` other modules, declares `controllers` and
  `providers`, `exports` what others may use. `@Global()` makes exports available everywhere ✅ (Redis).
- **Controller** (`@Controller('products')`, `@Get()`): HTTP layer only: routes, params, status codes.
- **Provider / Service** (`@Injectable()`): business logic. Created once (singleton) and injected.
- **Dependency injection:** `constructor(private readonly productsService: ProductsService) {}`. Nest
  creates and passes the instance. Custom tokens for non-class values: `@Inject(REDIS_CLIENT)` ✅.
- **Factory providers:** `{ provide: REDIS_CLIENT, inject: [ConfigService], useFactory: (config) => new Redis(...) }` ✅.

## Request lifecycle ✅
```
request
 → Express middleware   helmet headers, CORS, compression            (setHeaders, cors.service)
 → Nest middleware      RequestIdMiddleware: id → header + AsyncLocalStorage
 → guards               RolesGuard (only acts on @Roles routes)       auth 🔜
 → interceptors (in)    EntryExitLogInterceptor logs "request"
 → pipes                CustomValidationPipe: DTO checks → 422
 → controller → service (returns { data, count?, message? })
 → interceptors (out)   SuccessResponseHandler wraps → { success: true, data, meta }; log "response"
 ↳ on any throw         ErrorHandler filter → { success: false, message, errorDetail?, requestId } + log
```
- **Pipes** validate or transform input. Ours: `whitelist`, `forbidNonWhitelisted`, `forbidUnknownValues`,
  `transform`, and an `exceptionFactory` that returns **422** with `errorDetail.errors: string[]`.
- **Guards** decide whether a request may proceed. `@Roles(Role.ADMIN)` + `RolesGuard` ✅ (no-op until Part 3 sets `req.user`).
- **Interceptors** wrap the handler (RxJS `tap` / `map`): logging, timing, response mapping ✅, caching 📘.
- **Exception filters** turn exceptions into HTTP responses. `@Catch()` with no argument catches everything,
  including non-HTTP errors (500s never leak details to the client, but are logged with the stack).
- **Metadata + Reflector:** `@RawResponse()` (`SetMetadata`) lets health endpoints skip the envelope; the
  interceptor reads it with `reflector.getAllAndOverride`. Same mechanism as `@Roles()`.

## API conventions ✅
| | |
|---|---|
| Prefix + version | `/api/v1/...` (URI versioning, `defaultVersion: '1'`). Health is `VERSION_NEUTRAL`: `/api/health` |
| Success | `{ "success": true, "data": ..., "meta": { "count", "current_page", "per_page", "total_pages" } }` |
| Error | `{ "success": false, "message": "...", "errorDetail": {...}?, "requestId": "..." }` |
| Paging | `?current_page=1&per_page=10` (max 100), validated by `PaginationQueryDto` |
| Tracing | every response has `X-Request-Id`; send your own to follow a request across logs |

Why version from day one: a breaking change ships as `/api/v2/orders` while old clients keep using v1.

## DTOs ✅
- **Request DTOs** (🔜 `CreateOrderDto`) with `@IsInt() @Min(1) quantity` etc.: validated by the pipe.
- **Response DTOs** (`ProductDto` ✅) decouple the API shape from DB entities (no leaking internal columns).
- `@ApiProperty()` feeds Swagger ✅.

## Config ✅
`ConfigModule.forRoot({ isGlobal: true, validate: validateEnv })`: the app **refuses to start** with a
missing or invalid env var (fail fast). `ConfigService<EnvironmentVariables, true>` gives typed `get()`.

## Database with TypeORM ✅
- `TypeOrmModule.forRootAsync` (connection) + `TypeOrmModule.forFeature([Product])` (repository per module).
- `@InjectRepository(Product) repo: Repository<Product>`, then `find`, `findOne`, `save`, `createQueryBuilder`.
- `synchronize: false` ✅: never let the ORM alter the schema in production. Use **migrations** ✅.
- 🔜 Transactions with row locks (inventory reservation):
  ```ts
  await this.dataSource.transaction(async (em) => {
    const p = await em.findOne(Product, { where: { id }, lock: { mode: 'pessimistic_write' } }); // SELECT … FOR UPDATE
    if (p.stock < qty) throw new ConflictException('Out of stock');
    p.stock -= qty;
    await em.save(p);
  });
  ```
- `SnakeNamingStrategy` ✅ (`typeorm-naming-strategies`): `priceCents` in code ↔ `price_cents` column, no `name:` needed.
- Migrations and seeds ✅ (run from `backend/`, with `DB_*` env vars pointing at a database):
  ```bash
  npm run migration:create -- AddOrders        # empty file in apps/products/src/db/migration/
  npm run migration:generate -- AddOrders      # SQL diff between entities and the DB
  npm run migration:up / migration:down        # apply / revert one (local work)
  npm run seeding:create -- SeedWarehouses     # apps/products/src/db/seeding/
  ```
  In containers, `node dist/libs/migrate.js` applies both under an advisory lock and creates the `cops_app` role.
  Seeds are tracked in their own table (`schema_seeds`) so schema history stays clean; `SEED_ENABLED=false` skips them.

## Health checks: Terminus ✅
`/api/health/live` = liveness (process up). `/api/health` = readiness: runs indicators, returns 200 or
**503** with details. Custom indicators use `HealthIndicatorService.check(key).up({...}) / .down({...})`.

## Lifecycle hooks ✅
`app.enableShutdownHooks()` + `OnApplicationShutdown`: on SIGTERM, Nest closes the HTTP server, then the
TypeORM pool and the Redis client (`RedisLifecycle`). Also `OnModuleInit`, `OnApplicationBootstrap` 📘.

## Logging with Winston ✅
- `WinstonLogger` implements Nest's `LoggerService`, so Nest's own messages (route mapping, startup) and ours go
  through the same logger. `NestFactory.create(AppModule, { bufferLogs: true })` holds startup lines until
  `app.useLogger(...)` installs it.
- **Formats** (`LOG_FORMAT`): `text` = coloured one-liners for local dev; `json` = one JSON object per line for
  CloudWatch (ECS). **Level** (`LOG_LEVEL`): error < warn < info < debug < verbose.
- **Fields, not string concatenation:** `logger.log('response', 'HTTP', { statusCode, durationMs })` → searchable:
  `fields @timestamp, message, durationMs | filter context = "HTTP" and durationMs > 500`.
- **Correlation id:** `RequestIdMiddleware` stores the id in `AsyncLocalStorage`; the logger reads it, so every
  line written while serving a request carries `requestId` without passing it around.
- **Redaction:** fields in `SENSITIVE_FIELDS` (password, token…) are replaced with `[redacted]` before logging.
- **Health checks are not logged** (the ALB calls them every 15 s), see `UNLOGGED_PATH_PREFIXES`.
- **Files:** `LOG_TO_FILE=true` adds a daily rotating file (`winston-daily-rotate-file`, gzip, 14 days) for local
  runs. Containers must log to **stdout**: the filesystem is read-only, tasks are disposable, and Docker/ECS
  already ship stdout to CloudWatch. (The 12-factor rule: "treat logs as event streams".)
- 📘 Alternatives: `pino` / `nestjs-pino` (faster, JSON-first), OpenTelemetry for traces that link logs across services.

## Testing ✅
```ts
const moduleRef = await Test.createTestingModule({
  providers: [ProductsService, { provide: getRepositoryToken(Product), useValue: { find } }],
}).compile();
```
Unit tests mock providers (`*.spec.ts` next to the code, `npm test`).

e2e ✅ (`test/app.e2e-spec.ts`, `npm run test:e2e`): boots a Nest app with the **real** pipeline
(`ServerConfigService.applyHttpPipeline`) and a fake `ProductsService`, then sends HTTP requests with `supertest`
and checks the envelope, 422 shape, 404 shape, request id and security headers. No database needed.
`test/setup-env.ts` sets env vars first, because `ConfigModule.forRoot` validates them when the module is imported.
🔜 Integration tests against a real Postgres (Testcontainers or the compose DB) for the reservation logic.

## Lint and format ✅
`npm run lint` (ESLint 9 flat config + `typescript-eslint` type-aware rules, e.g. `no-floating-promises` catches a
forgotten `await`) and `npm run format` (Prettier). CI runs lint, build, unit and e2e tests on every push.

## Useful extras 📘
`@nestjs/throttler` (rate limiting; Redis storage when running several tasks), `@nestjs/schedule` (cron,
e.g. 🔜 releasing expired reservations), `@nestjs/bullmq` (job queues on Redis), `@nestjs/cqrs`, `@nestjs/event-emitter`,
`@nestjs/microservices`.

## CLI 📘
`npx nest g module orders` / `g controller orders` / `g service orders` / `g resource orders` scaffolds files
and registers them in the module.

## Interview-style questions
1. What problem does DI solve? · 2. Module vs provider vs controller? · 3. Request lifecycle order?
4. Pipes vs guards vs interceptors? · 5. How do you validate input? · 6. Why DTOs separate from entities?
7. How do you run code on shutdown? · 8. How would you test a service that uses a repository?
9. Middleware vs interceptor for logging (which one sees the response, which one sees errors)?
10. How do you get a request id into every log line without passing it to every function? (AsyncLocalStorage)
11. Why one response envelope, and why do health endpoints skip it?
