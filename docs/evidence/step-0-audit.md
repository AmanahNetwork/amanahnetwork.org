# Step 0 Audit Evidence — Amanah Network

- **Date:** 2026-12-28
- **Branch:** `quality/step-0-audit` (created from `main` @ `d6bbc42`)
- **Commit count:** `119` (`git rev-list --count HEAD`)
- **Local runtime:** Node `v24.13.0`, npm `11.6.2` (CI uses Node `22`; no `.nvmrc`/`.node-version`/`engines` pinned)
- **Installed CLIs:** `gitleaks`, `k6 v2.4.0`, `docker v29.7.2`, `gh v2.108.0`, `node`, `npm`, `npx`, Chrome (`True`), Edge (`True`)

## 1. Baseline Claim Verification

| Baseline Claim | Result | Verified Evidence |
| :--- | :--- | :--- |
| 119 commits | **CONFIRMED** | `git rev-list --count HEAD` = `119` |
| 0 `npm audit` findings | **CONFIRMED** | Root `0`, `Amanah-backend` `0`, `amanah-frontend` `0` (`--audit-level=low`, exit `0` all 3) |
| Backend line coverage ~57% without real-DB tests (CI gate 45%) | **CORRECTED** | Actual: **`50.54%` lines**, `55.50%` branches, `60.80%` funcs (`59/59` pass) — **includes** real MongoDB replica-set tests (`db.integration.test.js`, `3607ms`). CI gate IS `--test-coverage-lines=45` (`.github/workflows/ci.yml:42`). |
| Auth & admin controllers ~15% | **CONFIRMED** | `adminController.js`: **`14.31%`** lines (`6.67%` funcs); `authController.js`: **`15.33%`** lines (`30.00%` funcs) |
| 3 frontend tests | **CONFIRMED** | Vitest `src/test/guards.test.jsx` → `3/3` pass (`6.53s`) |
| Playwright spec not run in CI | **CONFIRMED** | `e2e/critical-flows.spec.js` exists (4 tests, 1 skipped without `E2E_VAULT_PATH`), absent from `.github/workflows/ci.yml` |
| No TypeScript | **CONFIRMED** | `BE_TS_FILES: 0`, `FE_TS_FILES: 0`; no `tsconfig.json` in backend or frontend |
| Mixed validation (Zod, express-validator, manual) | **CONFIRMED** | `zod` defined in `config/schemas.js` (not wired to routes); `express-validator` in `routes/admin.js`, `controllers/adminController.js`, `routes/transfers.js`; manual checks in `routes/payments.js`, `routes/disbursements.js`, `routes/contact.js`, `controllers/authController.js` |
| Production cookies `SameSite=None` | **CONFIRMED** | `Amanah-backend/config/env.js:45`: `sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax'` |
| CORS methods omit `PATCH` | **CONFIRMED** | `Amanah-backend/api/server.js:90`: `methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS']` — breaks cross-origin preflight for `PATCH /api/admin/privacy/requests/:id` (`routes/privacy.js:134`) |
| `og:url` hard-coded to one domain | **CONFIRMED** | `amanah-frontend/index.html:22`: `https://amanahnetwork.in` (also `og:image` line 21, no `canonical`, no JSON-LD) |
| `GovernanceGaurd.jsx` typo | **CONFIRMED** | `amanah-frontend/src/components/GovernanceGaurd.jsx` exists; `GovernanceGuard.jsx` missing |
| `k6` CI smoke runs without a DB | **CONFIRMED** | `.github/workflows/ci.yml:69`: `MONGO_URI: ''`, `UPSTASH_REDIS_REST_URL: ''`, `RESEND_API_KEY: ''` |

## 2. Raw Command Outputs (Summary)

### Backend Tests & Coverage (`node --test --experimental-test-coverage tests/*.test.js`)
- `tests 59 | suites 0 | pass 59 | fail 0 | duration_ms 13366.4255`
- Overall: **`50.54%` lines | `55.50%` branches | `60.80%` funcs**
- Key file line %: `server.js` `94.05%`, `orgConfig.js` `92.68%`, `schemas.js` `100%`, `rateLimiters.js` `100%`, `csrf.js` `86.11%`, `ledgerService.js` `75.00%`, `reconciliationService.js` `100%`, `stateMachine.js` `96.23%`, `payments.js` `58.58%`, `paymentService.js` `58.95%`, `jobs.js` `38.06%`, `privacy.js` `34.76%`, `webhooks.js` `34.56%`, `adminAuth.js` `27.98%`, `disbursements.js` `25.20%`, `mfaService.js` `20.79%`, `auditLogger.js` `19.10%`, `db.js` `15.91%`, `authController.js` `15.33%`, `adminController.js` `14.31%`, `transfers.js` `13.76%`, `auditChainHealthCheck.js` `10.00%`.

### Frontend Checks (`amanah-frontend`)
- `npx eslint .` → exit `0` (note: no backend ESLint, no Prettier, no `eslint-plugin-security`)
- `npm test` → `1 passed (1) | Tests 3 passed (3)` (`src/test/guards.test.jsx`)
- `npm run build` → exit `0`, **`dist/assets/index-DpvukfPt.js  343.36 kB │ gzip: 112.03 kB`** (exceeds `100 KB` gzip budget by `12.03 KB`)

### Security Audits
- `npm audit --audit-level=low` → Root `0`, Backend `0`, Frontend `0`
- `gitleaks detect --no-banner --redact` → `117 commits scanned (~1.33 MB) in 1.94s → no leaks found`

### File Size & Structure
- Backend files >300 lines (`67` total JS files):
  - `Amanah-backend/controllers/adminController.js`: `553` lines
  - `Amanah-backend/controllers/authController.js`: `464` lines
  - `Amanah-backend/routes/transfers.js`: `327` lines
  - `Amanah-backend/routes/webhooks.js`: `327` lines
  - *(Near limit: `scripts/restore-drill.mjs` `268`, `routes/disbursements.js` `251`)*
- Frontend files >250 lines (`32` total JS/JSX files):
  - `amanah-frontend/src/features/public/Donate.jsx`: `398` lines
  - `amanah-frontend/src/components/TransferAid.jsx`: `368` lines
  - `amanah-frontend/src/features/admin/Dashboard.jsx`: `347` lines
  - `amanah-frontend/src/components/CookieConsent.jsx`: `276` lines
  - `amanah-frontend/src/features/admin/AdminEntryPortal.jsx`: `265` lines

### Money Units, Indexes & TTL (`Amanah-backend/models/`)
- **Money units:** `Donation.amount`, `Ledger.amount`, `TreasuryReserve.balance`, `TransferAid.amount` (`min: 0.01`), `AidRequest.amountRequested` are all stored as JS `Number` in **major units (floats allowed)** — NOT integer minor units (paise/cents).
- **TTL indexes:** Present ONLY on `OtpVerification.js` and `RateLimitRecord.js`. Missing on `ConsentRecord`, `PrivacyRequest`, `WebhookEvent`, `ReconciliationRun`, etc.
- **Readiness (`/api/ready`):** Checks `mongoose.connection.readyState === 1` and Redis env presence; does **not** verify required unique indexes or schema version.
- **Resilience patterns:** `0` circuit breakers, `0` QStash dead-letter handlers, `0` `Cache-Control` headers on public GETs; `pino` redaction IS present (`utils/logger.js`).

### Hardcoded Org Strings & SEO
- Backend hits (`5`): `config/env.js:61`, `package.json:2`, `package-lock.json` (plus `api/server.js:179` `'Amanah Backend Server running'`, `scripts/enroll-totp.mjs:8`).
- Frontend `src/` hits (`11`): `org.profile.json` (expected customer data), `Navbar.jsx:4`, `AdminEntryPortal.jsx:4`, `AccessPortal.jsx:3`, `Home.jsx:3` (logo filename imports), `index.html`, `public/sitemap.xml` (hardcoded `https://amanahnetwork.in`).
- Missing in `index.html`: `canonical` link, JSON-LD structured data, dynamic per-route `<title>`/meta.

### Missing Repo / Governance Files
- Missing: `.nvmrc`, `.node-version`, `engines` in all 3 `package.json`, `.prettierrc`, `commitlint.config.*`, `.github/CODEOWNERS`, `.github/pull_request_template.md`, `CONTRIBUTING.md`, `Dockerfile`, `docker-compose.yml`, `docs/adr/`, `tsconfig.json` (both sides).
- Also `Amanah-backend/models/User.js` is confirmed deleted (`Test-Path` = `False`).
- Root `package.json` still duplicates backend dependencies (`axios`, `express`, `mongoose`, `razorpay`, `resend`, etc.).

## 3. Not Executed in Step 0 (Not Installed Yet or Requires Live Target)

| Check | Why Not Run Here | Exact Command to Run (when installed / configured) |
| :--- | :--- | :--- |
| `knip` | Not in `devDependencies` yet | `npx knip` |
| `jscpd` | Not in `devDependencies` yet | `npx jscpd Amanah-backend amanah-frontend/src --threshold 3` |
| `Prettier` / `commitlint` / `tsc` | Not installed yet | Added in Steps 1 & 3 |
| `license-checker` | Not installed yet | `npx license-checker --production --summary` (per package) |
| `CycloneDX` SBOM | Not installed yet | `npx @cyclonedx/cyclonedx-npm --output-file docs/evidence/sbom.json` |
| `Stryker` mutation test | Not installed yet | `npx stryker run` (Step 2) |
| `Playwright` E2E + `axe-core` | Not run in Step 0 (no live server spun up; `axe-core` not yet installed) | `cd amanah-frontend && npm run test:e2e` |
| `OWASP ZAP` baseline | Binary not installed locally | `docker run --rm -t ghcr.io/zaproxy/zaproxy:stable zap-baseline.py -t http://host.docker.internal:4173` |
| `Lighthouse CI` (`lhci`) | Not configured yet | `npx @lhci/cli autorun` |
| `k6` with DB + 30-min soak | Requires isolated **preview** deployment with test DB (never prod) | `k6 run -e BASE_URL=https://<preview>.vercel.app -e STAGE=1000 loadtests/k6-smoke.js` |
