# Amanah Network — Codebase Tour

A 10-minute map of the repo so you can review every PR with confidence.

## High-Level Request Flow

```text
Browser (React 19 + Vite SPA in amanah-frontend/)
  │  same-origin HTTPS (/api/* rewritten by vercel.json -> /api/index.js)
  ▼
Express 5 Serverless App (Amanah-backend/api/server.js)
  ├─ Security & parsing: requestId, helmet CSP, CORS, JSON parser (1MB), cookieParser, sanitizeNoSql, CSRF
  ├─ Rate limiting: middleware/rateLimiters.js -> services/rateLimitStore.js (Upstash Redis)
  ├─ Routes (routes/*.js) -> Zod validation (middleware/validate.js + config/schemas.js)
  ├─ Controllers (controllers/*.js) -> thin HTTP layer
  ├─ Services (services/*.js) -> money, ledger, MFA, webhooks, mail, payouts, state machine
  ├─ Models (models/*.js) -> Mongoose 9 schemas (autoIndex off in prod)
  └─ Global error handler -> clean JSON + Sentry capture (5xx)
```

## Key Folders

### Backend (`Amanah-backend/`)
- `api/server.js` — Express app assembly, `/api/health`, `/api/ready`, global error handler.
- `config/` — `db.js` (Mongo pool/timeouts), `env.js` (startup validation + cookie policy), `orgConfig.js` (white-label org config), `schemas.js` (Zod schemas used for runtime validation + OpenAPI generation).
- `middleware/` — `adminAuth.js` (JWT session, tokenVersion revocation, role check, TOTP step-up, IP allowlist), `csrf.js` (double-submit `X-CSRF-Token`), `rateLimiters.js`, `security.js`, `validate.js`.
- `controllers/` — `authController.js` (login/logout), `authOtpController.js` (OTP + forgot/reset password), `adminController.js` (enroll/approve agent, vault unlock, MFA recovery), `adminReportsController.js` (reserve, ledger, donations, analytics, export, email report).
- `routes/` — thin route tables (`admin`, `auth`, `contact`, `disbursements`, `jobs`, `payments`, `privacy`, `transfers`, `webhooks`) + focused helpers (`disbursementHelpers.js`, `jobHelpers.js`).
- `services/` — core business logic:
  - `paymentService.js` — Razorpay order creation, signature check, reconciliation, RazorpayX bank validation.
  - `ledgerService.js` — atomic ledger writes + reserve updates (`*Minor` dual-write per ADR 0004).
  - `transferService.js` + `transferHelpers.js` — idempotent aid transfers (`MANUAL_BOOKKEEPING` unless RazorpayX enabled), refund on definitive failure.
  - `webhookService.js` + `webhookHelpers.js` — HMAC-verified Razorpay & payout webhooks with dedup via `WebhookEvent`.
  - `mfaService.js` + `mfaRecoveryService.js` + `totpEnrollmentService.js` — AES-256-GCM encrypted TOTP secrets, replay protection, hashed recovery codes.
  - `stateMachine.js` — allowed workflow transitions & role guards (`AID_REQUEST`, `TRANSFER`, `DONATION`, `AGENT`).
  - `resilience.js` — `withTimeout`, `withRetryJitter`, `CircuitBreaker` (currently wraps Redis, Razorpay, Resend).
- `models/` — `Donation`, `Ledger`, `TreasuryReserve`, `TransferAid`, `AidRequest`, `AuthorizedAgent`, `OtpVerification`, `WebhookEvent` (90-day TTL), `AuditLog` (SHA-256 chain), `ReconciliationRun`, `DeadLetterJob`, `ConsentRecord`, `PrivacyRequest`.
- `utils/` — `money.js` (`toMinorUnits`/`fromMinorUnits`/`shouldUseMinorUnits`), `fieldEncryption.js`, `security.js`, `verifyAuditChain.js`, `indexHealth.js`, `logger.js`, `metrics.js`, `sentry.js`.
- `types/` — `domain.d.ts`, `globals.d.ts`, `runtime-modules.d.ts` (enables strict `checkJs: true` with zero new packages).

### Frontend (`amanah-frontend/src/`)
- `App.jsx` & `main.jsx` — route definitions, `ErrorBoundary` per route, TanStack Query client, Sentry init.
- `api.js` — Axios client with CSRF interceptor & step-up event emission.
- `context/AuthContext.jsx` — cookie-backed session state (`user`, `vaultUnlocked`, `gatePassed`).
- `features/public/` — `Home`, `Donate` (`useDonateFlow.js`, `DonateEmailVerification.jsx`, `donateHelpers.js`), `PaymentSuccess`, `RequestAid`, `Contact`, `Vision`, `Council`, `Associates`, `Timeline`, `PrivacyPolicy`, `Terms` (`termsSections.jsx`), `AccessPortal`, `NotFound`.
- `features/admin/` — `AdminEntryPortal`, `ForgotPasswordPanel`, `EnrollAgent` (`EnrollAgentSteps.jsx`), `Dashboard` (`DashboardHeader.jsx`, `LedgerPanel.jsx`, `AidRequestsPanel.jsx`, `VaultUnlockForm.jsx`).
- `components/` — `Navbar`, `SeoHead`, `CookieConsent`, `CookiePreferencesModal`, `ErrorBoundary`, `AdminGuard`, `GovernanceGuard`, `TransferAid` (`TransferAidFields.jsx`, `transferAidHelpers.js`), `VaultStepUpModal`.

## Where to Start When Reviewing a PR
1. Does it touch `routes/payments.js`, `services/paymentService.js`, `services/ledgerService.js`, `services/transfer*`, `services/webhook*`, or `middleware/adminAuth.js`? Check tests first and look for `toMinorUnits`, `Idempotency-Key`, and `requireVaultStepUp`.
2. Check `.github/workflows/ci.yml` — all 11 CI checks + CodeQL are required on `main`.
3. Never commit `AUDIT.md`, `PROGRESS.md`, `.env`, or real keys/DSNs.
