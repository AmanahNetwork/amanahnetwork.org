# Step 7 (v2) — Security, Observability & Operations Evidence

- **Drill Date:** `2026-12-31T07:27:07.341Z`
- **No production data or real secrets were touched** — every drill used ephemeral `mongodb-memory-server` replica sets and `crypto.randomBytes` keys.

## 1. Real OWASP ZAP Bug Found & Fixed
- Inspecting the latest CI log (`job/163846678270`) revealed `zap-baseline` was scanning **`404 Not Found`** because `npx --prefix amanah-frontend vite preview` ran from repo root without `cd amanah-frontend`, and both `-I` and `continue-on-error: true` masked it.
- Fixed in `.github/workflows/ci.yml`: starts `vite preview` inside `amanah-frontend/`, waits with `curl --fail --retry 15` for HTTP `200`, mounts `.zap/rules.tsv`, and **removes `-I` and `continue-on-error: true`**.
- **Real security header gaps caught immediately on the first strict `200 OK` scan & fixed:**
  - Added `X-Frame-Options: DENY` (`10020`), `X-Content-Type-Options: nosniff` (`10021`), `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` (`10063`), and strict `Content-Security-Policy` (`10038`, zero wildcards in `script-src`/`img-src`/`font-src`, allowing Razorpay Checkout + `images.unsplash.com` + Sentry ingest, `frame-ancestors 'none'`, `object-src 'none'`) in **both** `vercel.json` and `amanah-frontend/vite.config.js`.
  - Documented 5 non-actionable informational/compatibility rules (`10049`, `10109`, `10027`, `90004`, `10055` Sentry per-org subdomain only) in `.zap/rules.tsv`.

## 2. PII Redaction, Sentry Scrubbing & Synthetic Check Tests
- Command: `node --test Amanah-backend/tests/piiRedactionAndOps.test.js Amanah-backend/tests/sentry.test.js` -> **`7 / 7` PASS**
  - `pino` redacts `email`, `donorEmail`, `password`, `token`, `stepUpToken`, `otp`, `totpCode`, `accountNumber`, `req.headers.authorization`, `req.headers.cookie`, and nested `*.email` / `*.token` to `[REDACTED]`.
  - `buildSentryOptions()` enforces `sendDefaultPii: false`, attaches `environment`/`release`, and `beforeSend` strips `authorization`, `cookie`, `x-governance-key`, `x-admin-key`, and `request.cookies` while preserving `x-request-id`.
  - Synthetic `GET /api/health` returns `200` with `Cache-Control: no-store`, echoed `X-Request-Id`, and `Server-Timing: total;dur=<ms>`.
- **Frontend sourcemaps:** `amanah-frontend/vite.config.js` emits `hidden` sourcemaps when `SENTRY_UPLOAD_SOURCEMAPS=1` and injects `VITE_SENTRY_ENV` + `VITE_SENTRY_RELEASE` from `VERCEL_ENV` / `VERCEL_GIT_COMMIT_SHA`.

## 3. Dated Local Operations Drill Records (`node Amanah-backend/scripts/run-ops-drills.mjs`)
```json
{
  "drillDate": "2026-12-31T07:27:07.341Z",
  "restore": {
    "ok": true,
    "totalMs": 1343,
    "restoreMs": 99,
    "docsRestored": 4,
    "auditChainValid": true
  },
  "rotation": {
    "ok": true,
    "elapsedMs": 5,
    "recordsRotated": 4,
    "allV2K2": true
  }
}
```
- **Restore drill:** exported `Donation`, `Ledger`, `TreasuryReserve`, and `AuditLog`, wiped all 4 collections, restored from snapshot in **`99 ms`** (`1,343 ms` incl. replica-set boot), and verified `reserve.balance === 1000` and `verifyAuditChain().valid === true`.
- **Secrets-rotation drill:** encrypted 3 synthetic records under legacy `enc:v1:` and 1 under `enc:v2:k1:`, rotated all 4 to `enc:v2:k2:` in **`5 ms`**, **deleted** legacy `MFA_ENCRYPTION_KEY` and `k1` from the environment, and proved every record decrypted strictly using `k2`.

## Honest Limitations (Human / Production-Only)
- Live Sentry/uptime alert firing drills and MongoDB Atlas M0/M10 point-in-time backup restore times cannot be measured against an ephemeral local replica set — must be verified by the owner in Sentry and Atlas.
- `restoreMs: 99 ms` proves application snapshot/chain-verification correctness, **not** network throughput for restoring a multi-gigabyte production Atlas cluster.
