# Step 4 (v2) — Load & Scale Evidence (P1, P12)

- **Branch / PRs:** PR #51 (`step-4a-v2-rate-limit-timing`, merged), PR 4b (prod-safe Razorpay stub), PR 4c (`k6-scenarios.js` + harness + docs), PR 4d (`k6-step4-raw.json`)
- **Command run (local ephemeral replica set + Express + Razorpay stub + `TWO_TIER_RATE_LIMIT=true`):**
  ```powershell
  $env:APPDATA='<writable-scratch-dir>'
  node Amanah-backend/scripts/run-local-loadtest.mjs
  ```
- **Raw k6 JSON:** [`docs/evidence/k6-step4-raw.json`](./k6-step4-raw.json) (`14,516` total requests in `15.6 s`, `932 req/s`, `0` 5xx, `0` non-429 4xx)

## Status Code Breakdown (`429` NEVER counted as success)

| Bucket | Count | Notes |
| --- | ---: | --- |
| `status_2xx` | `13,616` | `banner` 6,304, `health` 6,304, `create-order` 542, `webhook` 346, `ledger` 60, `analytics` 60 |
| `status_4xx_non429` | `0` | Zero unexpected validation/auth errors |
| `status_429` | `900` | `ledger` 450 + `analytics` 450 — single seeded admin hit exact `adminReadLimiter` cap (`60 + 60 = 120 req/min`) |
| `status_5xx` | `0` | Threshold `status_5xx: count==0` **PASS** |

## Scenario Latencies vs Targets (HONEST Comparison)

> **Environment caveat:** Local single-machine Windows loopback (`mongodb-memory-server` 1-node replica set, single IP). Not a substitute for distributed multi-IP preview load testing across real regions. `k6` default `summaryTrendStats` omitted `p(99)` in this run (`n/a`).

| Scenario | Concurrency | p95 (ms) | max (ms) | Target | Status |
| --- | --- | ---: | ---: | --- | --- |
| `public_cached` (`/` + `/api/health`) | 50 VUs, 15s | `31.9` | `348.7` | `< 300 ms` @ 1000 VUs | **Local PASS / 1000 VUs untested** |
| `donor_flow` (`POST /api/payment/create-order`, stubbed) | 10 VUs, 15s | `453.2` | `535.6` | `< 800 ms` @ 500 VUs | **Local PASS / 500 VUs & OTP step untested** |
| `webhook_dup` (`POST /api/webhooks/razorpay`, same event ID) | 100 RPS target, 5s | **`2,627.0`** | `2,677.2` | `< 300 ms` + 0 double credits | **LATENCY MISSED** (155 dropped iters at 100 maxVUs) / **0 double credits PASS** |
| `admin_reads` (`/api/admin/ledger` + `/analytics`, 1 admin) | 10 VUs, 15s | `424.0` | `548.8` | `< 500 ms` @ 100 admins | **Local PASS (429s separated)** / 100 distinct admins untested |

## Duplicate-Webhook Financial Invariant Check
- Delivered `346` concurrent `payment.captured` webhooks with identical `x-razorpay-event-id` and `paymentId`.
- Result: `dupDonationCount = 1` (expected `1`), `reserveBalance = 500` (expected `500`) — **zero double credits verified**.

## Root Cause Found for `webhook_dup` Latency Spike (`2,627 ms`)
- All 100 concurrent duplicate webhooks hit the same single-node MongoDB replica set document lock / unique-index check simultaneously, saturating `maxVUs=100` (`Insufficient VUs`, `155` dropped iterations).
- Mitigation candidate for a follow-up PR: fast-path duplicate lookup or Redis idempotency cache ahead of the MongoDB transaction for repeated `x-razorpay-event-id` deliveries (plus distributed Atlas M10+ / dedicated preview DB if testing real `100 RPS` spikes — requires owner approval for paid tier).

## What Could Not Run Here (Free-Tier / Local Limits)
- Distributed multi-region generators at **1,000 VUs** (`public_cached`), **500 VUs** full OTP->verify donor flow, and **100 distinct concurrent admins**.
- Vercel production/preview cold-start measurement against real Atlas M0 (`bom1` / `ap-south-1`).
- Note: paid tiers (k6 Cloud, Atlas M10+, Vercel Pro) were **not** provisioned; ask owner before spending.

## Rollback Notes
- **Two-tier rate limiter:** unset or set `TWO_TIER_RATE_LIMIT=false` to revert `healthLimiter`, `adminEdgeLimiter`, and `adminReadLimiter` back to Upstash Redis L2.
- **Razorpay stub:** hard-blocked in production (`NODE_ENV=production` or `VERCEL_ENV=production` throws on startup and at call time; proven by `Amanah-backend/tests/stubSafety.test.js`).
