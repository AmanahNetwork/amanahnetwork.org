# Step 2 (v2) — Failure Handling Evidence (P2)

- **Branch:** `step-2-v2-failure-handling` (from `origin/main` @ `f8eafcb`)
- **PR size:** `<= 400` lines.

## Before vs After (`/api/ready` with Unreachable MongoDB)
| Metric | Before (`4ca5ca5`) | After (Step 2) |
| :--- | :---: | :---: |
| `serverSelectionTimeoutMS` | `15000` (hardcoded) | `4000` (`MONGO_SERVER_SELECTION_TIMEOUT_MS`) |
| `socketTimeoutMS` | `45000` (hardcoded) | `10000` (`MONGO_SOCKET_TIMEOUT_MS`) |
| `connectTimeoutMS` | driver default (`30000`) | `4000` (`MONGO_CONNECT_TIMEOUT_MS`) |
| `maxTimeMS` query cap | `0` calls | `5000` global Mongoose plugin (`MONGO_MAX_TIME_MS`) |
| Mongo `CircuitBreaker` | None | `mongoBreaker` (`failureThreshold: 3`, `cooldownMs: 10000`) + `dbGuard` |
| `/api/ready` latency (Mongo down) | **`15,083 ms`** (`503`) | **`2,825 ms`** (`503` + `Retry-After: 5`; `< 50 ms` when breaker OPEN) |
| `/api/health` when breaker OPEN | N/A | **`200 degraded`** (bypassed cleanly by `dbGuard`) |

## What Changed
- `Amanah-backend/config/db.js`: bounded env-configurable timeouts, `mongoBreaker`, non-mutating `isMongoCircuitOpen()`, `resetMongoCircuit()`, global `maxTimeMS` Mongoose plugin (`find`, `findOne`, `countDocuments`, `findOneAndUpdate`, `aggregate`).
- `Amanah-backend/middleware/dbGuard.js`: returns `503` + `Retry-After: 5` when `mongoBreaker` is OPEN; bypasses `/api/health`, `/api/ready`, `/api/csrf-token`.
- `Amanah-backend/api/server.js`: mounts `dbGuard` before DB-backed routers; `/api/ready` runs under `withTimeout(..., 2500)` and emits `Retry-After: 5` on `503`.
- `docs/architecture/connection-budget.md`: Atlas M0/M10/M20 sizing formula (`maxPoolSize × maxInstances < tierLimit × 0.80`).
- `Amanah-backend/tests/dbResilience.test.js`: timeout clamping, `/api/ready` `< 3000 ms`, breaker open + `dbGuard` `< 250 ms`, `/api/health` `200 degraded`, `withTimeout` / `CircuitBreaker` checks.

## Verification
- `tests/dbResilience.test.js`, `tests/reliability.test.js`, `tests/resilience.test.js`, `tests/errorHandling.test.js`
- `npm --prefix Amanah-backend run typecheck` (`0` errors)
- `eslint` on modified files (`0` errors, `0` warnings)
