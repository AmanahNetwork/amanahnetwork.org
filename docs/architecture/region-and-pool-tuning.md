# Region Co-Location, Pool Tuning, and Two-Tier Rate Limiting

This document records the latency and quota plan for **P12** (Upstash Redis round trips, shared-IP 429s, and cold starts) without increasing monthly infrastructure cost.

## Target Region Co-Location (India Donors & Admins)

| Component | Recommended Region | Current Plan | Notes |
| --- | --- | --- | --- |
| Vercel Serverless Functions | `bom1` (Mumbai) | Hobby (`$0`) | Verify in Vercel Project Settings -> Functions -> Region |
| MongoDB Atlas | `AWS ap-south-1` (Mumbai) | M0 Free (`$0`) | 500 max connections shared; keep `maxPoolSize=5` per instance (see [connection-budget.md](./connection-budget.md)) |
| Upstash Redis | `ap-south-1` (Mumbai) | Free (`$0`) | Co-locate with `bom1` to keep L2 round trips under ~15 ms |

> Changing tiers (Vercel Pro, Atlas M10+, Upstash Pay-As-You-Go, k6 Cloud) costs money and requires explicit owner approval.

## Two-Tier Rate Limiting (`TWO_TIER_RATE_LIMIT`)

When `TWO_TIER_RATE_LIMIT=true`:
- **L1 (in-memory per instance, bounded at 10,000 keys):** `healthLimiter` (`/api/ready`), `adminEdgeLimiter`, and `adminReadLimiter`. Eliminates Upstash Redis round trips on health checks and admin dashboard polling (biggest driver of latency and command quota).
- **L2 (Upstash Redis, unchanged):** `authLimiter`, `otpLimiter`, `paymentLimiter`, `webhookLimiter`, `contactLimiter`, `apiLimiter`, `ledgerEmailLimiter`, plus **`fail-closed`** limiters (`verifyVaultLimiter`, `transferIpLimiter`, `transferUserLimiter`).

### Rollback Note
Unset `TWO_TIER_RATE_LIMIT` or set `TWO_TIER_RATE_LIMIT=false` in Vercel environment variables and redeploy to revert every limiter back to Upstash Redis immediately.

## Cache Headers Strategy
- **Public static assets (`/assets/*`):** `public, max-age=31536000, immutable` (hashed Vite bundles).
- **Public API banner (`GET /`):** `public, max-age=0, s-maxage=60, stale-while-revalidate=300`.
- **Sensitive / health endpoints (`/api/health`, `/api/ready`, `/api/csrf-token`):** `no-store` (always fresh).
- **Admin analytics (`GET /api/admin/analytics`):** `private, max-age=15`.

## Cold-Start Measurement
Use the `Server-Timing: total;dur=<ms>` header emitted on every API response to separate handler time from TLS/cold-start overhead. Always record the first request to a cold deployment separately from warm p95/p99 numbers.
