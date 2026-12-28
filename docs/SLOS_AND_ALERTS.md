# Service Level Objectives (SLOs) & Alerting Rules

> Approved Step 0 Decision 4: **Sentry + Vercel Logs + BetterStack/UptimeRobot** (free-tier friendly; OpenTelemetry optional for high-scale buyers).

## 1. SLO Definitions
| Service / Journey | SLI (Measurement) | Target SLO | Error Budget (30d) |
| :--- | :--- | :---: | :---: |
| **API Availability** | `GET /api/ready` returning `200` (DB + required unique indexes OK) | **`99.9%`** | `43.2 min` downtime |
| **Read Latency** | `GET /api/health`, `/api/admin/ledger`, `/api/admin/analytics` p95 | **`< 500 ms`** | 5% of requests |
| **Write Latency** | `POST /api/payment/create-order`, `/verify`, transitions p95 | **`< 1,000 ms`** | 5% of requests |
| **Payment Integrity** | `ReconciliationRun.invariant.drift === 0` & `discrepancies.length === 0` | **`100%`** | `0` tolerance |
| **Webhook Lag** | Time from Razorpay capture to `Donation` insert | **`< 60 s`** (p95) | 5% |

## 2. Alert Routing
- **P1 (Page immediately):** `/api/ready` returns `503` for >2 consecutive checks; `ReconciliationRun.ok === false` (drift or missing payment); `auditChainHealthCheck` returns `409`.
- **P2 (Email / Slack within 15 min):** `payment.verify` 5xx rate >1%; `DeadLetterJob` created; QStash SLA escalation breaches >0.
- **Alert rules as code:** See [monitoring/alerts.yml](../monitoring/alerts.yml).

## 3. Business Metrics Emitted (`utils/metrics.js`)
Every metric logs `{ msg: "business_metric", metric, value, labels, requestId }`:
- `reconciliation_run_completed` (`ok`, `discrepancyCount`, `drift`)
- `reconciliation_failed` (`jobName: "reconcile"`)
- `sla_escalated_count` (`checked`, `escalatedCount`)
- `job_dead_lettered` (`jobName`)
