# Node.js backend: study notes

> ✅ = used in COPS · 🔜 = Parts 2–3 · 📘 = good to know

> COPS now uses **NestJS** on top of Express. The framework-specific parts (modules, DI, pipes, TypeORM,
> Terminus) are in [nestjs.md](nestjs.md). This note keeps the Node fundamentals, which still apply.
> The structure below is the original plain-Express version, kept for comparison.

## Structure of the original Express version
```
backend/src/
  index.js        Express app, routes, error handler, graceful shutdown
  config.js       reads env vars in one place (12-factor)
  db.js           pg Pool (TLS for RDS)
  redis.js        ioredis client
  routes/         one router per resource
  scripts/        one-off tasks (init-db)
```
🔜 As it grows: `routes → controllers → services (business logic) → repositories (SQL)`, plus validation
(zod/joi), structured logging (pino), tests (vitest/jest + supertest).

## Node essentials
- **Single-threaded event loop.** I/O (DB, HTTP) is async and non-blocking, but CPU-heavy work blocks *all*
  requests. Use `worker_threads` or a separate service for that.
- `async/await` + `try/catch`. Unhandled promise rejections crash the process (in modern Node), so handle errors.
- In Express 4, pass errors from async handlers with `next(err)` ✅. Express 5 does this automatically.
- **Concurrency ≠ parallelism:** one Node process handles thousands of concurrent requests, but two requests
  can still interleave between `await`s. That's why stock checks must be atomic in the DB, not in JS.
- **Scaling:** run several processes (containers / 📘 `cluster` / PM2). Keep the app **stateless**: sessions
  and state go in Redis or the DB, never in memory.

## Config and environment ✅
- Everything that differs between environments comes from `process.env` (`config.js`). Fail fast if something
  required is missing.
- `NODE_ENV=production` ✅ makes Express and libraries use production behaviour (less verbose errors, caching).
- 📘 `dotenv` for local `.env` files (not needed with compose).

## Production-readiness checklist
- ✅ Health endpoints: **liveness** (`/api/health/live`: process alive) vs **readiness** (`/api/health`:
  dependencies OK). Orchestrators restart on failed liveness and stop sending traffic on failed readiness.
- ✅ Graceful shutdown on SIGTERM: stop accepting connections, finish in-flight requests, close the DB pool.
- ✅ Connection pool sized for the DB limit; ✅ timeouts on DB connect.
- ✅ Don't leak internals: generic 500 messages, `x-powered-by` off.
- 📘 `helmet` (security headers), `express-rate-limit`, request IDs, input validation, `trust proxy` behind nginx.
- 📘 Structured JSON logs (pino) → CloudWatch; metrics (Prometheus/OpenTelemetry).
- ✅ `npm ci` (exact lockfile install) in Docker; `--omit=dev` for the runtime image.
- 📘 `npm audit`, Dependabot/Renovate for dependency updates.

## pg (node-postgres) quick reference
```js
await pool.query('SELECT * FROM products WHERE id = $1', [id]);   // parameterised = no SQL injection
const client = await pool.connect();   // for transactions, see postgresql.md §6
// BIGINT/bigserial come back as strings ("1") because they may exceed JS Number precision ✅ (seen in /api/v1/products)
```

## Redis (ioredis) quick reference 🔜
```js
await redis.set('lock:product:1', token, 'PX', 5000, 'NX');   // distributed lock
await redis.set('reservation:abc', '…', 'EX', 900);            // auto-expires after 15 min
await redis.incr('rate:ip:1.2.3.4'); await redis.expire(..., 60);
// queues: LPUSH/BRPOP, Streams (XADD/XREADGROUP), or BullMQ library 📘
```

## Interview-style questions
1. How does the event loop work? What blocks it? · 2. Liveness vs readiness? · 3. Why must the app be stateless
to scale? · 4. How do you shut down gracefully? · 5. How do you prevent SQL injection?
