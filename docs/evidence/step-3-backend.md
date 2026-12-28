# Step 3 Backend Evidence (Gates 1, 3, 5, 10, 11)

- **Date:** 2026-12-28
- **Branch:** `quality/step-3-backend` (stacked on `quality/step-2-tests-first`)

## Command Outputs Verified
| Check | Result | Notes |
| :--- | :--- | :--- |
| Backend file-size check | **`OVER_300: 0`** | Largest remaining: `scripts/restore-drill.mjs` (`268`), `routes/jobs.js` (`261`), `controllers/adminController.js` (`258`), `routes/disbursements.js` (`251`). |
| `npm --prefix Amanah-backend run typecheck` | **PASS (`tsc --noEmit`, exit `0`)** | Strict `tsconfig.json` added (`strict: true`, `allowJs: true`, `noEmit: true`); ready for incremental `.ts` migration. |
| `npx eslint Amanah-backend scripts api` | **PASS (`0` errors, `62` warnings)** | Complexity warnings tracked; zero lint errors. |
| `npm --prefix Amanah-backend test` (coverage) | **PASS (`79/79`, `79.04%` lines, `58.21%` br, `88.26%` fn)** | `resilience.js` `95.51%`, `webhooks.js` `98.10%`, `transfers.js` `82.35%`, `ledgerService.js` `100%` (strict `11000` rethrow fixed). |

## Key Fixes Applied
1. **CORS `PATCH`:** Added `'PATCH'` to `api/server.js` CORS `methods` (unblocks cross-origin `PATCH /api/admin/privacy/requests/:id`).
2. **Cookie Policy (`ADR 0003`):** `config/env.js` defaults production cookies to `SameSite=Lax` (gated behind `COOKIE_SAMESITE=lax|strict|none` rollback flag).
3. **`ledgerService.js` Code `251` Bug Fixed:** Rethrows `11000` immediately when `session.inTransaction()` is active; `invariantsAndChaos.test.js` now strictly asserts `err.code === 11000`.
4. **`WebhookEvent` Model Registered:** Imported in `routes/webhooks.js` & `services/webhookService.js`; replaced hardcoded `'MAIN_INR'` on payout refund with `getOrgConfig().reserveId`.
5. **Architecture (`ADR 0001`):** Extracted `adminReportService.js`, `authPasswordService.js`, `transferService.js`, `webhookService.js` — every backend file now **≤300 lines**.
6. **Reliability:** Added `services/resilience.js` (`withTimeout`, `withRetryJitter`, `CircuitBreaker`) + `models/DeadLetterJob.js` (DLQ recording in `routes/jobs.js`) + `tests/resilience.test.js`.
7. **Data Layer:** Installed `migrate-mongo`, added `migrate-mongo-config.js` + `migrations/20261228000000-baseline-indexes.js` + `ADR 0004` (integer minor-units rollout plan).
8. **Cache Headers & Hardcoded Log:** Added `Cache-Control: no-store` on `/api/health` & `/api/ready`; replaced hardcoded `'Amanah Backend Server running'`.
9. **Security Docs:** Added `docs/ASVS_L2_MAP.md` and `docs/adr/0001–0004`.

## Remaining Honest Gaps
- **Gate 3:** Full `.js → .ts` conversion, Zod wiring across all remaining routes (middleware `middleware/validate.js` is ready), and generated OpenAPI diff check remain pending.
- **Gate 5:** Plaintext `TransferAid.accountNumber` encryption at rest, ZAP baseline CI, and CycloneDX SBOM (Step 5).
- **Gate 10:** `migrate-mongo up` must be run against Atlas/staging; real Atlas snapshot DR drill remains human-operated.
