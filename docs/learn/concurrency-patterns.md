# Concurrency patterns for order processing: study notes

> Preview for Parts 2–3. These ideas shaped the Part 1 infrastructure: Postgres for transactional
> correctness, Redis for locks/TTL/queues, and a stateless API that can scale out.

## The core problem
Stock = 1, and two customers click "Buy" at the same millisecond. Without care, both requests read
`stock = 1`, both succeed, and you've **oversold**. This is a **race condition**: the result depends on timing.
More app instances (horizontal scaling) make it worse, because in-memory locks in Node don't work across
processes or servers.

## Inventory reservation flow
```
cart → reserve stock (hold N units for 10–15 min) → payment → confirm (reservation → order)
                                     └── timeout / cancel → release reservation (stock back)
```
- `available = stock - active_reservations` (or decrement on reserve and increment on release).
- Reservations have an `expires_at`. A background job (or Redis key expiry) releases expired ones.
- This is how ticketing and flash-sale sites behave.

## Patterns, from simplest
1. **Atomic conditional update** (DB): `UPDATE products SET stock = stock - $q WHERE id = $id AND stock >= $q`.
   Check `rowCount`. Correct under any concurrency, single statement, no explicit lock.
2. **Pessimistic row lock** (DB): `SELECT … FOR UPDATE` inside a transaction, then check and update.
   Use it when several rows or tables must change together. Lock rows in a **consistent order** to avoid deadlocks.
3. **Optimistic concurrency** (DB): `version` column, update `WHERE version = $v`, retry on 0 rows.
   Good when conflicts are rare.
4. **Serializable transactions** (DB): let Postgres detect conflicts; retry on error `40001`.
5. **Distributed lock** (Redis): `SET lock:product:1 <token> NX PX 5000`, release only if the token matches
   (Lua script). Useful to serialise work across instances. ⚠️ Locks can expire mid-work, so still rely on DB
   constraints for correctness. 📘 Redlock debate.
6. **Queue + single consumer per key**: put orders on a queue (Redis list/stream, SQS FIFO with
   `MessageGroupId = productId`). Workers process one product's orders in sequence. Absorbs spikes
   (flash sales) and makes the API respond fast ("order accepted, processing").

## Idempotency
Networks retry, and users double-click. Make "place order" safe to repeat:
- The client sends an `Idempotency-Key` header (UUID per checkout attempt).
- The server stores the key with a UNIQUE constraint. A repeat returns the first result instead of creating a
  second order.
- Queue consumers must be idempotent too: most queues deliver **at-least-once**, so duplicates will happen.

## Other terms you'll meet
- **Lost update, dirty read, phantom, write skew**: see `postgresql.md §7`.
- **Thundering herd**: many waiters wake at once. **Backpressure**: slow producers down when consumers lag.
- **Exactly-once** is practically impossible end to end. Aim for at-least-once plus idempotent handlers.
- **Saga / outbox pattern** 📘: keep the DB and messages consistent without distributed transactions. Write the
  event to an `outbox` table in the same transaction, and a relay publishes it.
- **Rate limiting**: token bucket in Redis, to protect the system during spikes.

## How to test concurrency 🔜
- Fire 100 parallel requests at a product with stock 10: `autocannon`, `k6`, or a Node script using
  `Promise.all`. Assert exactly 10 succeed and stock = 0, never negative.
- Run the test against 2+ API containers (`docker compose up --scale api=3`).

## Interview-style questions
1. How do you prevent overselling with many app servers? · 2. Why isn't a JS mutex enough?
3. What's an idempotency key? · 4. At-least-once vs exactly-once? · 5. When would you add a queue?
6. How do reservations expire?
