# Buyer Security Questionnaire Answers (Standard Vendor Assessment)

> Every answer reflects **verified repository behavior** on the productized codebase. Unfinished items are marked openly as **Planned / Roadmap**.

| # | Question | Answer | Evidence |
| :--- | :--- | :--- | :--- |
| 1 | How is customer data isolated? | **Per-customer physical isolation**: dedicated Vercel project, MongoDB Atlas DB, Upstash Redis/QStash, Razorpay account, and Resend domain per customer. | `docs/CUSTOMER_SETUP.md` |
| 2 | Do you store credit card, CVV, or UPI PIN data? | **No.** Razorpay Checkout handles tokenization inside its PCI-DSS iframe. Zero card data hits our API or database. | `routes/payments.js`, `Donate.jsx` |
| 3 | How are admin/staff accounts authenticated? | Email + bcrypt(12) password + **TOTP MFA step-up** (10-minute `stepUpToken`) in `HttpOnly`, `Secure` cookies. Static admin keys were **deleted**. | `middleware/adminAuth.js`, `services/mfaService.js` |
| 4 | Can revoked or logged-out sessions be reused? | **No.** Logout bumps `AuthorizedAgent.tokenVersion`, invalidating all issued JWTs immediately. | `controllers/authController.js` |
| 5 | How do you protect against payment tampering or double-credit? | HMAC-SHA256 signature verification **plus** server-side fetch of order/payment from Razorpay API, MongoDB transactions, unique indexes on `paymentId` and `(actionType, transactionId)`. Proven on a real wiredTiger replica set. | `services/paymentService.js`, `tests/db.integration.test.js` |
| 6 | How are rate limits enforced in serverless? | Upstash Redis atomic Lua fixed-window counters (composite IP + email keys). Vault/transfer routes **fail closed** on Redis outage; public routes degrade to bounded local fallback. | `services/rateLimitStore.js` |
| 7 | How do you prevent XSS, injection, and CSRF? | Strict Helmet CSP (**no `'unsafe-inline'`**), NoSQL key sanitization, HTML escaping in emails, fail-closed CORS, `HttpOnly` cookies. *Roadmap:* `COOKIE_SAME_SITE=lax` default + explicit Origin header check on mutations. | `api/server.js`, `docs/CSRF_REVIEW.md` |
| 8 | Are secrets encrypted and rotated safely? | TOTP secrets encrypted with AES-256-GCM (`MFA_ENCRYPTION_KEY`); `gitleaks` scans git history in CI (**0 leaks**). *Roadmap:* encrypt `TransferAid.accountNumber` at rest in MongoDB. | `services/mfaService.js`, `docs/THREAT_MODEL.md` |
| 9 | How do you handle vulnerabilities and static analysis? | `npm audit --audit-level=high` (**0 vulnerabilities** across all 3 packages), Dependabot weekly PRs, CodeQL (`security-extended`), `gitleaks` CI gate. | `.github/workflows/ci.yml`, `codeql.yml`, `dependabot.yml` |
| 10 | How are audit logs protected against tampering? | Append-only `AuditLog` with SHA-256 hash chaining (`GENESIS` linkage) + atomic `AuditCounter` sequence + `/api/admin/audit-chain/health` verifier. | `utils/auditLogger.js`, `utils/verifyAuditChain.js` |
| 11 | Do you support data export and offboarding? | Yes: `GET /api/admin/export` (masked bank numbers, secret-stripped, audited) and `scripts/export-customer-data.mjs`. | `docs/CUSTOMER_SETUP.md` |
| 12 | Is DPDP readiness addressed? | Consent audit log (`ConsentRecord`), rights-request workflow (`ACCESS`, `CORRECTION`, `ERASURE`, `WITHDRAW_CONSENT`), subprocessor inventory, breach runbook. Final legal notices require customer counsel (`FLAG FOR LAWYER`). | `docs/DPDP_CHECKLIST.md`, `routes/privacy.js` |
| 13 | Have you completed an independent penetration test? | **Not yet.** Scope document prepared; customer/vendor schedules test on staging before enterprise launch. | `docs/PENTEST_SCOPE.md` |
| 14 | What is your current automated test coverage? | Backend **`49.54%` line coverage** (real replica-set DB tests + Zod + workflow + reliability tests), frontend Vitest + Playwright specs. Target for enterprise GA: **80%+** on services/controllers. | `PROGRESS.md`, `tests/` |
