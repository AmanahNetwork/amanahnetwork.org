# Changelog

Versioning follows [Semantic Versioning](https://semver.org/): `MAJOR.MINOR.PATCH` (`MAJOR` for breaking API/config changes, `MINOR` for backward-compatible features, `PATCH` for security/bug fixes).

## [1.0.0-rc.1] — 2026-12-27 (Productization Release Candidate)
### Added
- White-label `orgConfig` on backend and frontend (`org.profile.example.json`, `ORG_*` & `VITE_ORG_*` env vars).
- Customer bootstrap (`scripts/bootstrap-customer.mjs`), export (`scripts/export-customer-data.mjs`), and synthetic demo seed (`scripts/seed-demo.mjs`).
- Protected `GET /api/admin/export` (masked bank accounts, secrets stripped, audited).
- Declarative workflow engine (`services/stateMachine.js`), `AidRequest` transitions (`POST /api/admin/disbursements/requests/:id/transition`), `ReconciliationRun`, and Upstash QStash-signed `/api/jobs/reconcile` & `/api/jobs/sla-escalate`.
- Adaptive 5-second live polling in Admin Dashboard with pause toggle.
- Zod validation schemas (`config/schemas.js`), real `mongodb-memory-server` replica-set transaction tests, Vitest + RTL tests, Playwright E2E specs, Dependabot, CodeQL, `gitleaks`, and `k6` CI gates.
- `X-Request-Id` tracing header, `GET /api/ready` readiness endpoint, DPDP consent & rights workflow (`ConsentRecord`, `PrivacyRequest`, `routes/privacy.js`).
- Complete buyer pack under `docs/` (questionnaire, Mermaid diagrams, guides, OpenAPI 3.1, SLA outline, DRAFT FOR LAWYER outlines, unit-cost worksheet, runbooks, threat model, pen-test scope).

### Security & Removed
- Removed `ADMIN_KEY` / `ALLOW_STATIC_ADMIN_KEY` static admin key authentication path completely.
- Resolved all `npm audit` vulnerabilities across root, backend, and frontend (`0` remaining).
- Softened disbursement confirmation emails to reflect recorded ledger state when RazorpayX payouts are not wired.
