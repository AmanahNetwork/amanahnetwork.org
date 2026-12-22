# Amanah Network — Security, Architecture & Operational Specification

> Updated to accurately reflect the current implementation (no unverified claims).

## 1. Architecture Overview

- **Frontend (`amanah-frontend/`):** React 19 + Vite SPA deployed on Vercel. Uses route-level `React.lazy` splitting, WebP images (`< 40 KB` each), cookie-backed `AuthContext`, `ErrorBoundary`, and TanStack Query for admin dashboard data.
- **Backend (`Amanah-backend/`):** Express 5 + Mongoose 9 ESM API deployed via Vercel serverless (`api/index.js` -> `Amanah-backend/api/server.js`). Organized into `config/`, `middleware/`, `models/`, `services/`, `controllers/`, `routes/`, `utils/`, `scripts/`, and `tests/`.
- **Database:** MongoDB Atlas (`MONGO_URI`), default serverless pool `maxPoolSize: 5`, `autoIndex: false` in production (indexes managed manually via `scripts/migrate-indexes.mjs`).
- **Rate Limiting:** Upstash Redis REST store (`@upstash/redis`) with atomic Lua `INCR`+`PEXPIRE` and a tiered failure policy (`fail-closed` for vault & transfers; bounded `local-fallback` for auth/otp/payments/api/contact).
- **Observability:** Structured JSON logging via `pino` with PII redaction (`utils/logger.js`), optional Sentry error capture (`@sentry/node`, `@sentry/react`) gated by `SENTRY_DSN` / `VITE_SENTRY_DSN` with `sendDefaultPii: false`.
- **Payments & Email:** Razorpay (donations, HMAC-SHA256 verification + gateway API reconciliation, webhooks) and Resend HTTP API (`services/mailService.js`).

```mermaid
graph TD
    User["User / Donor / Admin Browser"]
    CDN["Vercel Edge / TLS"]
    FE["amanah-frontend (React 19 + Vite SPA)"]
    API["Amanah-backend (Express 5 Serverless)"]
    DB[("MongoDB Atlas")]
    REDIS[("Upstash Redis")]
    PG["Razorpay API & Webhooks"]
    RESEND["Resend Email API"]

    User -- "HTTPS" --> CDN
    CDN -- "/api/*" --> API
    CDN -- "Static Assets" --> FE
    FE -- "JSON + HttpOnly Cookies" --> API
    API --> DB
    API --> REDIS
    API --> PG
    API --> RESEND
```

---

## 2. Verified Security Controls & Known Gaps

| Control | Status | Actual Implementation |
|---|---|---|
| **Secrets & Env Separation** | Implemented | Server secrets live in backend env only (`MONGO_URI`, `JWT_SECRET`, `OTP_SECRET`, `MFA_ENCRYPTION_KEY`, `RAZORPAY_KEY_SECRET`, `RESEND_API_KEY`). Production startup fails fast if required vars are missing (`config/env.js`). |
| **Static Admin Key** | Disabled in Prod | Static `ADMIN_KEY` authentication is unconditionally blocked when `NODE_ENV === 'production'`, even if `ALLOW_STATIC_ADMIN_KEY=true`. |
| **Session Cookies & Auth State** | Implemented | `HttpOnly`, `Secure` (in prod), `SameSite=None` (prod) / `Lax` (dev) JWT cookies with `tokenVersion` revocation. Frontend `AuthContext` treats `GET /api/admin/check-access` as the source of truth (no auth flags in Web Storage). |
| **Admin Step-Up MFA** | TOTP Live | TOTP verified with AES-256-GCM encrypted secrets and atomic step replay protection (`lastUsedTotpStep`) for both `/api/admin/verify-vault` and `/api/auth/reset-password`. WebAuthn stub was removed because signature verification requires `@simplewebauthn/server`. |
| **Password Policy & Lockout** | Implemented | `bcryptjs` (cost 12), 12-character minimum across register/enroll/reset, 5-attempt 15-minute lockout on both `User` and `AuthorizedAgent`. |
| **OTP Storage & Hashing** | Implemented | MongoDB-backed `OtpVerification` with HMAC-SHA256 using `getOtpSecret()` (fails fast in prod if unset), 10-min TTL, 30s resend cooldown, 5-attempt cap. |
| **Rate Limiting** | Implemented | Upstash Redis REST atomic counter (`services/rateLimitStore.js`). Vault and transfer limiters fail closed on Redis outage; public/auth limiters degrade to bounded local memory fallback. |
| **CORS & Security Headers** | Implemented | Fail-closed CORS allowlist (`403` on unknown origins), `helmet` with CSP omitting `'unsafe-inline'` on `scriptSrc`, HSTS, `X-Frame-Options: DENY`, `Permissions-Policy`, host-validated HTTPS redirect. |
| **Input & Query Hardening** | Implemented | Recursive NoSQL sanitizer stripping `$` and `.` keys, `express-validator` on transfer/bank/agent endpoints, `escapeHtml` on email templates, `escapeRegex` helper, `maskAccountNumber` hiding leading digits, `express.json({ limit: '10kb' })`. |
| **File Upload Validation** | Utility Only | `utils/uploadSecurity.js` (MIME/extension/double-ext/magic-bytes/5 MB checks) is implemented and unit-tested, **not currently mounted** on any route. |
| **Audit Chain** | Implemented (Caveat) | `AuditLog` pre-save SHA-256 chaining with `AuditCounter` sequence numbers and unified `GENESIS` constant (`utils/auditLogger.js`, `utils/verifyAuditChain.js`). Streaming verification via `auditChainHealthCheck`. Historical entry #1 created prior to the fix may still reference `'GENESIS_BLOCK'`. |
| **Payments & Webhooks** | Implemented (Caveat) | `/api/payment/verify` verifies HMAC + fetches order/payment from Razorpay inside a MongoDB transaction. `WebhookEvent` declares unique `{ eventId, provider }` — **requires running `scripts/migrate-indexes.mjs --apply`**. Payout webhook checks `transfer.ledgerRecorded` (undeclared on schema), relying on `Ledger`'s unique `{ actionType, transactionId }` index for deduplication. |
| **Bank Account Validation** | Pending RazorpayX | `MOCK_BANK_VERIFICATION=true` is strictly blocked in production. Live bank validation (`services/paymentService.js`) returns `503` until RazorpayX Fund Account Validation API is wired with dedicated credentials. |
| **Email Delivery** | Implemented | Uses the **Resend HTTP API** (not SMTP relay). Fails loudly with `502` on contact/ledger delivery failures. |
| **Structured Logging** | Implemented | `pino` JSON logger (`utils/logger.js`) with PII redaction for emails, tokens, OTPs, passwords, account numbers, and auth headers. Zero runtime `console.*` calls outside CLI scripts and tests. |
| **Dependency Audit** | Partial | `Amanah-backend`: **0 vulnerabilities**. Root `package.json` and `amanah-frontend` have open transitive/dev advisories reported by `npm audit` — review and upgrade before production launch. |

---

## 3. Production Deployment & Migration Checklist

1. Set all required variables in Vercel Production (see `Amanah-backend/.env.example` and `amanah-frontend/.env.example`), including `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `OTP_SECRET`, `MFA_ENCRYPTION_KEY`, `APP_URL`, `SECRET_TRANSFER_PATH`, and `RESEND_FROM_EMAIL`.
2. Ensure every production admin has TOTP enrolled via `node scripts/enroll-totp.mjs <email>`.
3. Run index migration against a staging/copy DB first, then production:
   ```bash
   node Amanah-backend/scripts/migrate-indexes.mjs           # dry-run duplicate check
   node Amanah-backend/scripts/migrate-indexes.mjs --apply   # create indexes
   ```
4. Verify query plans with `.explain('executionStats')` for `IXSCAN` on `Ledger`, `Donation`, and `OtpVerification`.
5. Run `gitleaks detect --source .` locally or in CI.
6. Run the `k6` load test (`loadtests/k6-smoke.js`) only against local or a Vercel preview deployment with Razorpay **test** keys and a separate **test** database.
