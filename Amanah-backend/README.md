# Backend (`Amanah-backend`)

Express 5 + Mongoose 9 serverless API for donations, double-entry ledger tracking, aid request workflows, disbursement records, DPDP privacy requests, and QStash-signed reconciliation jobs.

## Structure
- `api/server.js` — Express app composition, Helmet CSP, CORS, double-submit CSRF, `/api/health`, `/api/ready`.
- `config/` — env validation (`env.js`), white-label org settings (`orgConfig.js`), DB pooling (`db.js`), Zod schemas (`schemas.js`).
- `controllers/` — HTTP orchestration (`authController.js`, `adminController.js`).
- `middleware/` — JWT + TOTP step-up (`adminAuth.js`), CSRF (`csrf.js`), Upstash Redis rate limits (`rateLimiters.js`), Helmet/NoSQL guards (`security.js`).
- `models/` — Mongoose schemas (`Donation`, `Ledger`, `TreasuryReserve`, `TransferAid`, `AidRequest`, `AuthorizedAgent`, `AuditLog`, `ReconciliationRun`, `ConsentRecord`, `PrivacyRequest`, `WebhookEvent`, `OtpVerification`).
- `routes/` — route registration (`auth`, `admin`, `payments`, `webhooks`, `transfers`, `disbursements`, `jobs`, `privacy`, `contact`).
- `services/` — domain logic (`ledgerService`, `paymentService`, `stateMachine`, `reconciliationService`, `mailService`, `mfaService`, `rateLimitStore`, `totpEnrollmentService`).
- `scripts/` — operational CLI tools (`bootstrap-customer.mjs`, `migrate-indexes.mjs`, `export-customer-data.mjs`, `restore-drill.mjs`, `seed-agent.mjs`, `enroll-totp.mjs`, `seed-demo.mjs`).
- `tests/` — `node:test` unit, `supertest` integration, and real MongoDB replica-set tests (`db.integration.test.js`).

## Common Commands
```bash
npm start           # local dev server (not used on Vercel)
npm test            # run all tests (includes mongodb-memory-server replica set)
npm run test:coverage
npm run security-check
```

## Notes
- `autoIndex` is `false` when `NODE_ENV=production`; run `node scripts/migrate-indexes.mjs` (dry-run) before `--apply`.
- Production runs via root `api/index.js` on Vercel Serverless; keep runtime dependencies aligned between root and `Amanah-backend/package.json`.
