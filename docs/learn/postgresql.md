# PostgreSQL and SQL: study notes

> ✅ = used in COPS so far · 🔜 = needed in Parts 2–3 · 📘 = good to know
> Practise locally: `docker compose exec postgres psql -U cops -d cops`

## 1. Core concepts
- **Cluster** (one server) → **databases** (`cops`) → **schemas** (`public`) → tables, views, functions.
- **Roles** = users and groups. `LOGIN` roles can connect. Privileges are granted on objects ✅ (`cops_app`).
- Data types to know: `bigint`/`bigserial` (ids) ✅, `integer`, `numeric(12,2)` (exact money) or integer cents
  ✅, `text` ✅, `boolean`, `timestamptz` ✅ (always store time zones), `uuid`, `jsonb`, arrays, `enum`.
  Avoid `float` for money.

## 2. SQL basics refresher
```sql
-- DDL (structure)
CREATE TABLE orders (
  id          bigserial PRIMARY KEY,
  customer_id bigint NOT NULL REFERENCES customers(id),
  status      text   NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','cancelled')),
  total_cents integer NOT NULL CHECK (total_cents >= 0),
  created_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE orders ADD COLUMN note text;
DROP TABLE IF EXISTS tmp;

-- DML (data)
INSERT INTO products (sku, name, price_cents, stock) VALUES ('X', 'Y', 100, 5) RETURNING id;
UPDATE products SET stock = stock - 1 WHERE id = 1 AND stock >= 1 RETURNING stock;   -- 🔜 atomic decrement
DELETE FROM products WHERE id = 1;
INSERT ... ON CONFLICT (sku) DO NOTHING;                -- ✅ upsert / idempotent seed
INSERT ... ON CONFLICT (sku) DO UPDATE SET stock = EXCLUDED.stock;

-- Queries
SELECT p.name, sum(oi.qty) AS sold
FROM order_items oi
JOIN products p ON p.id = oi.product_id
WHERE oi.created_at > now() - interval '7 days'
GROUP BY p.name
HAVING sum(oi.qty) > 10
ORDER BY sold DESC
LIMIT 10 OFFSET 0;
```
- **Joins:** `INNER` (matches only) · `LEFT` (all left rows, NULLs on the right if no match) · `RIGHT` · `FULL`
  · `CROSS`. Anti-join: `LEFT JOIN … WHERE right.id IS NULL` or `NOT EXISTS (…)`.
- **NULL:** compare with `IS NULL`; `NULL = NULL` is NULL, not true. `COALESCE(x, 0)`.
- **Subqueries / CTEs:** `WITH recent AS (SELECT …) SELECT … FROM recent;` 📘 `WITH RECURSIVE` for trees.
- **Window functions** 📘: `row_number() OVER (PARTITION BY customer_id ORDER BY created_at DESC)`,
  running totals `sum(x) OVER (ORDER BY day)`, `rank()`, `lag()`.
- **Aggregates:** `count(*)`, `count(DISTINCT x)`, `sum`, `avg`, `min`, `max`, `string_agg`, `json_agg`.
- **Pagination:** `OFFSET` gets slow for deep pages. 📘 Keyset pagination is better:
  `WHERE id > :last_id ORDER BY id LIMIT 50`.

## 3. Constraints: let the DB enforce correctness 🔜
`PRIMARY KEY`, `UNIQUE` ✅, `NOT NULL` ✅, `CHECK (stock >= 0)` ✅, `FOREIGN KEY … ON DELETE RESTRICT|CASCADE`,
📘 `EXCLUDE` constraints. **`CHECK (stock >= 0)` is your last line of defence against overselling**: even if the
app has a race condition, the DB rejects the negative stock update.

## 4. Indexes
- Default **B-tree** ✅ (PK and UNIQUE create one): good for `=`, `<`, `>`, `BETWEEN`, `ORDER BY`, prefix `LIKE 'abc%'`.
- **Composite** `(customer_id, created_at)`: the leftmost columns must be used. Order matters.
- **Partial** `CREATE INDEX ON reservations (expires_at) WHERE status = 'active';` 🔜 small and fast.
- **Unique partial**: `CREATE UNIQUE INDEX ON orders (idempotency_key) WHERE idempotency_key IS NOT NULL;` 🔜
- 📘 GIN (jsonb, arrays, full-text), GiST (ranges, geo), BRIN (huge append-only time series), Hash.
- 📘 Covering index `INCLUDE (col)`, expression index `ON lower(email)`.
- Cost: every index slows writes and uses disk. Index **foreign keys** you join or filter on (Postgres doesn't
  do it automatically). `CREATE INDEX CONCURRENTLY` avoids locking writes on a live table.

## 5. Reading query plans
```sql
EXPLAIN ANALYZE SELECT * FROM orders WHERE customer_id = 42;
```
- `Seq Scan` = whole table (fine for small tables) · `Index Scan` / `Index Only Scan` / `Bitmap Heap Scan`.
- Compare `rows=` estimated vs actual. Big gaps mean stale statistics → `ANALYZE orders;`.
- `Nested Loop` (small inputs), `Hash Join` (bigger), `Merge Join` (sorted inputs).
- 📘 `pg_stat_statements` extension shows the slowest queries in production. RDS Performance Insights visualises it.

## 6. Transactions and ACID 🔜 (the heart of COPS)
```sql
BEGIN;
  UPDATE products SET stock = stock - 2 WHERE id = 1 AND stock >= 2;   -- check rows affected = 1
  INSERT INTO orders (...) VALUES (...);
COMMIT;   -- or ROLLBACK;
```
- **A**tomicity: all or nothing. **C**onsistency: constraints hold. **I**solation: concurrent transactions don't
  see each other's partial work. **D**urability: once committed, it survives crashes (WAL).
- In Node with `pg`, a transaction must use **one client** from the pool:
```js
const client = await pool.connect();
try {
  await client.query('BEGIN');
  // ... queries with client.query(...)
  await client.query('COMMIT');
} catch (e) { await client.query('ROLLBACK'); throw e; }
finally { client.release(); }
```
- 📘 `SAVEPOINT name` / `ROLLBACK TO name` for partial rollback.

## 7. Isolation levels and anomalies 🔜
| Level | Dirty read | Non-repeatable read | Phantom | Lost update / write skew |
|---|---|---|---|---|
| Read Uncommitted (= RC in PG) | no | possible | possible | possible |
| **Read Committed** (PG default) | no | possible | possible | possible |
| Repeatable Read (snapshot) | no | no | no (in PG) | write skew possible; conflicting updates error out |
| Serializable (SSI) | no | no | no | no: some transactions fail with `40001` and must be **retried** |

`BEGIN ISOLATION LEVEL SERIALIZABLE;`. Higher isolation means fewer anomalies, but more retries are needed.

**Lost update example (overselling):** two sessions both `SELECT stock` → 1, both decide "OK", both write 0
and both orders succeed. Fixes (all 🔜):
1. **Atomic conditional update:** `UPDATE … SET stock = stock - :q WHERE id = :id AND stock >= :q`. Rows
   affected = 0 means out of stock. Simplest and fastest.
2. **Pessimistic lock:** `SELECT stock FROM products WHERE id = :id FOR UPDATE;` blocks other writers of that
   row until commit.
3. **Optimistic lock:** a `version` column, `UPDATE … SET version = version + 1 WHERE id = :id AND version = :v`.
   0 rows means someone else changed it first, so retry.
4. **Serializable** isolation plus a retry loop.

## 8. MVCC: how Postgres does concurrency 📘
Each update writes a **new row version**; readers see a snapshot, so **readers never block writers and writers
never block readers**. Only writer-vs-writer on the same row blocks. Old versions are cleaned up by
**VACUUM** (autovacuum). Long-running transactions stop cleanup and cause **bloat**.

## 9. Locks 🔜
- Row locks: `FOR UPDATE` (exclusive), `FOR NO KEY UPDATE`, `FOR SHARE`, `FOR KEY SHARE`.
- `FOR UPDATE NOWAIT` fails immediately if locked. `FOR UPDATE SKIP LOCKED` skips locked rows: the classic
  **job queue** pattern:
  ```sql
  SELECT id FROM jobs WHERE status = 'queued' ORDER BY id LIMIT 10 FOR UPDATE SKIP LOCKED;
  ```
- **Deadlock:** T1 locks A then wants B; T2 locks B then wants A. Postgres detects it and kills one (`40P01`).
  Prevent it by always locking in a consistent order (e.g. sort product ids before locking).
- 📘 Advisory locks: `pg_advisory_xact_lock(key)`, app-defined mutexes.
- 📘 Table locks (`ALTER TABLE` takes ACCESS EXCLUSIVE). Watch out during migrations; use `lock_timeout`.
- Inspect: `SELECT * FROM pg_locks;`, `SELECT pid, state, wait_event, query FROM pg_stat_activity;`

## 10. Connection pooling ✅
Each Postgres connection is a separate process (~5–10 MB). db.t4g.micro allows ~80 connections.
- App-side pool ✅: `new Pool({ max: 5 })`. Total = pool size × number of app instances. Keep it under the limit.
- 📘 PgBouncer / **RDS Proxy**: shared pool for many app instances or serverless.
- Always `release()` clients. A leak exhausts the pool and requests hang.

## 11. Schema migrations 🔜
Versioned SQL files applied in order and tracked in a table: `node-pg-migrate`, Knex, Prisma Migrate, Flyway.
Rules: never edit an applied migration; make changes backward-compatible (add column → deploy code → drop old
column later); run migrations as a separate step before the new app version.

## 12. Backups and recovery
- ✅ RDS automated backups plus point-in-time restore (PITR) within the retention window.
- `pg_dump -Fc -d cops > cops.dump` / `pg_restore -d cops cops.dump`: logical, portable.
- 📘 Physical backups/WAL archiving (pgBackRest), replicas (streaming replication), RPO/RTO concepts.

## 13. Security
- ✅ Least-privilege app role; ✅ TLS (`sslmode=require`, or `verify-full` with the CA bundle); ✅ DB not public.
- **SQL injection:** always use parameters. In `pg`: `pool.query('SELECT … WHERE id = $1', [id])`.
  Never build SQL with string concatenation from user input.
- 📘 Row-Level Security (RLS) for multi-tenant apps; `pgcrypto`; RDS IAM authentication.

## 14. psql cheat sheet
```
\l  list DBs        \c db  connect      \dt  tables      \d table  describe     \di  indexes
\du roles           \dn  schemas        \df  functions   \x  expanded output    \timing  query time
\e  edit in $EDITOR  \i file.sql  run file   \copy t TO 'f.csv' CSV HEADER   \q  quit
```
Connection string: `postgresql://user:pass@host:5432/db?sslmode=require`

## 15. Practice exercises (do these before Part 2)
1. Open two psql sessions. In both: `BEGIN; SELECT stock FROM products WHERE id=3;`. Update in A and commit.
   Re-select in B. Repeat with `ISOLATION LEVEL REPEATABLE READ` and compare.
2. In both sessions `BEGIN; SELECT * FROM products WHERE id=3 FOR UPDATE;`. Watch B wait until A commits.
3. Make a deadlock on purpose with two rows locked in opposite order and read the error.
4. Try `UPDATE products SET stock = stock - 10 WHERE id = 3;` and see the CHECK constraint reject it.
5. Insert 100k rows with `generate_series`, run `EXPLAIN ANALYZE` before and after adding an index.

## 16. Interview-style questions
1. ACID? · 2. Isolation levels and what each prevents? · 3. How do you prevent overselling under concurrency?
4. Optimistic vs pessimistic locking, and when to use each? · 5. What is MVCC and why is VACUUM needed?
6. When does an index *not* help? · 7. What causes deadlocks and how do you avoid them? · 8. Why pool connections?
9. `SKIP LOCKED` use case? · 10. How do you run zero-downtime migrations?
