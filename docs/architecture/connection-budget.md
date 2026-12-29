# MongoDB Connection Budget

## Formula
```text
maxPoolSize × maxConcurrentServerlessInstances < AtlasTierConnectionLimit × 0.80
```
The 20% headroom covers backups, `migrate-indexes.mjs`, `restore-drill.mjs`, monitoring, and replica-set elections.

## Tier Sizing Table
| Atlas Tier | Total Limit | Safe Budget (80%) | `MONGO_MAX_POOL_SIZE` | Max Concurrent Instances |
| :--- | ---: | ---: | ---: | ---: |
| **M0 (Free — current)** | 500 | 400 | `5` (default) | **80** |
| **M10 (Dedicated)** | 1,500 | 1,200 | `5` | **240** |
| **M20 (Dedicated)** | 3,000 | 2,400 | `10` | **240** |

## Timeouts & Failure Policy (Env-Configurable)
| Variable | Default | Bounds | Purpose |
| :--- | ---: | ---: | :--- |
| `MONGO_SERVER_SELECTION_TIMEOUT_MS` | `4000` | `1000–30000` | Fail fast when primary/cluster is unreachable |
| `MONGO_CONNECT_TIMEOUT_MS` | `4000` | `1000–30000` | Bound TCP/TLS handshake |
| `MONGO_SOCKET_TIMEOUT_MS` | `10000` | `1000–60000` | Prevent hung reads/writes |
| `MONGO_MAX_TIME_MS` | `5000` | `500–30000` | Server-side query execution cap via Mongoose plugin |
| `MONGO_MAX_POOL_SIZE` | `5` | `>= 1` | Per-instance socket pool cap |

## Readiness & Circuit Breaker
- `mongoBreaker` opens after `3` consecutive connection failures (`10s` cooldown).
- `dbGuard` returns `503` + `Retry-After: 5` in `< 5ms` while OPEN.
- `GET /api/ready` enforces a `2500ms` `withTimeout` budget so probes always settle within `3s`.
- `GET /api/health` stays `200` (`status: "degraded"`) without triggering `connectDB()`.
