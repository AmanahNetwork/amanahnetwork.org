# Amanah Network

Transparent community education and aid platform built with **React 19 + Vite** (`amanah-frontend`), **Express 5 + Mongoose 9** (`Amanah-backend`), **MongoDB Atlas**, **Upstash Redis**, **Razorpay**, and **Resend**, deployed on **Vercel**.

## Architecture

```
SingleAmanahNetwork/
├── api/index.js                  # Vercel serverless entrypoint -> Amanah-backend/api/server.js
├── Amanah-backend/
│   ├── api/server.js             # Express app wiring, CORS, Helmet CSP, Sentry, error handler
│   ├── config/                   # DB connection pool (autoIndex off in prod) & env validation
│   ├── controllers/              # authController.js, adminController.js
│   ├── middleware/               # adminAuth (JWT + TOTP step-up), rateLimiters, security
│   ├── models/                   # User, AuthorizedAgent, Donation, Ledger, TransferAid,
│   │                             # TreasuryReserve, OtpVerification, AidRequest, AuditLog,
│   │                             # AuditCounter, WebhookEvent, RateLimitRecord
│   ├── routes/                   # auth, admin, payments, transfers, disbursements, contact, webhooks
│   ├── services/                 # rateLimitStore (Upstash Redis), paymentService, ledgerService,
│   │                             # mailService (Resend), mfaService (TOTP), totpEnrollmentService
│   ├── scripts/                  # migrate-indexes.mjs, enroll-totp.mjs, seed-agent.mjs, seedReserve.js
│   ├── utils/                    # logger (pino), sentry, security, auditLogger, verifyAuditChain
│   └── tests/                    # node:test + supertest suites
├── amanah-frontend/
│   └── src/
│       ├── context/AuthContext.jsx   # Cookie-backed auth source of truth
│       ├── components/               # Navbar, guards, CookieConsent, ErrorBoundary, TransferAid
│       ├── features/                 # public/* & admin/* (all routes React.lazy-split)
│       └── utils/                    # validation, authLogout
├── loadtests/k6-smoke.js         # k6 load test (local/preview only; refuses prod URLs)
└── SECURITY_AND_ARCHITECTURE.md  # Accurate security controls & open risks
```

## Local Setup

1. **Install dependencies**
   ```bash
   cd Amanah-backend && npm install
   cd ../amanah-frontend && npm install
   ```
2. **Configure environment variables**
   - Copy `Amanah-backend/.env.example` to `Amanah-backend/.env` and fill in test credentials.
   - Copy `amanah-frontend/.env.example` to `amanah-frontend/.env`.
   - Required in production: `MONGO_URI`, `JWT_SECRET`, `OTP_SECRET`, `MFA_ENCRYPTION_KEY`, `CLIENT_URL`, `APP_URL`, `SECRET_TRANSFER_PATH`, `RESEND_FROM_EMAIL`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`.
3. **Run index migration (staging/test DB first)**
   ```bash
   cd Amanah-backend
   node scripts/migrate-indexes.mjs           # dry-run duplicate check
   node scripts/migrate-indexes.mjs --apply   # create declared indexes
   ```
4. **Seed admin & enroll TOTP**
   ```bash
   node scripts/seedReserve.js
   node scripts/seed-agent.mjs <email> <password> "Admin Name"
   node scripts/enroll-totp.mjs <email>
   ```
5. **Run dev servers**
   ```bash
   npm run dev:backend   # Express API on :5000
   npm run dev           # Vite dev server on :5173
   ```

## Scripts & Verification

- **Backend tests:** `cd Amanah-backend && npm test`
- **Frontend lint:** `cd amanah-frontend && npx eslint .`
- **Frontend build:** `cd amanah-frontend && npm run build`
- **Dependency audit:** `npm run security-check`
- **Load test (non-production only):**
  ```bash
  k6 run -e BASE_URL=http://localhost:5000 -e STAGE=100 loadtests/k6-smoke.js
  k6 run -e BASE_URL=http://localhost:5000 -e STAGE=500 loadtests/k6-smoke.js
  k6 run -e BASE_URL=http://localhost:5000 -e STAGE=1000 loadtests/k6-smoke.js
  ```

## Security Notes

See [SECURITY_AND_ARCHITECTURE.md](SECURITY_AND_ARCHITECTURE.md) for the verified controls matrix, known gaps (RazorpayX live bank validation, open frontend/root `npm audit` advisories), and deployment checklist.
