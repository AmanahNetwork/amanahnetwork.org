# Step 2 Tests-First Evidence (Gates 6, 7, 17)

- **Date:** 2026-12-28
- **Branch:** `quality/step-2-tests-first` (stacked on `quality/step-1-foundations`)

## 1. Test Suite & Coverage (`node --test --test-concurrency=1 --experimental-test-coverage --test-coverage-lines=75 tests/*.test.js`)
- **Result:** **`75 / 75` passed, `0` failed** (`duration_ms ~74s`, CI gate raised from **`45%` → `75%`**)
- **Overall coverage:** **`50.54%` → `78.12%` lines** | `55.50%` → **`56.63%` branches** | `60.80%` → **`89.12%` funcs**

| File | Step 0 Lines | Step 2 Lines | Funcs % |
| :--- | :---: | :---: | :---: |
| `services/ledgerService.js` | `75.00%` | **`100.00%`** | `100.00%` |
| `services/reconciliationService.js` | `100.00%` | **`100.00%`** | `100.00%` |
| `utils/auditChainHealthCheck.js` | `10.00%` | **`100.00%`** | `100.00%` |
| `routes/admin.js` | `91.14%` | **`97.47%`** | `100.00%` |
| `utils/auditLogger.js` | `19.10%` | **`96.63%`** | `100.00%` |
| `services/stateMachine.js` | `96.23%` | **`96.23%`** | `100.00%` |
| `api/server.js` | `94.05%` | **`94.24%`** | `80.00%` |
| `services/totpEnrollmentService.js` | — | **`92.77%`** | `100.00%` |
| `routes/privacy.js` | `34.76%` | **`91.44%`** | `100.00%` |
| `config/db.js` | `15.91%` | **`90.91%`** | `75.00%` |
| `utils/indexHealth.js` | *(new)* | **`90.70%`** | `80.00%` |
| `routes/disbursements.js` | `25.20%` | **`89.60%`** | `100.00%` |
| `services/mfaService.js` | `20.79%` | **`88.12%`** | `100.00%` |
| `middleware/adminAuth.js` | `27.98%` | **`86.98%`** | `100.00%` |
| `routes/webhooks.js` | `34.56%` | **`81.65%`** | `100.00%` |
| `controllers/adminController.js` | `14.31%` | **`80.25%`** | `89.47%` |
| `routes/transfers.js` | `13.76%` | **`66.36%`** | `100.00%` |
| `routes/payments.js` | `58.58%` | `58.58%` | `75.00%` |
| `controllers/authController.js` | `15.33%` | **`41.90%`** | `70.00%` |
| `routes/jobs.js` | `38.06%` | `38.06%` | `60.00%` |

## 2. Route × Role Access Matrix (Verified in `tests/accessMatrix.test.js`)
| Endpoint | `ANON` | `AGENT` (no perm) | `AGENT` (`TRANSFER`) | `ADMIN` (no step-up) | `ADMIN` (+step-up) |
| :--- | :-: | :-: | :-: | :-: | :-: |
| `GET /api/admin/check-access` | `401` | `200` | — | — | `200` |
| `GET /api/admin/analytics` | `401` | `403` | — | `200` | `200` |
| `GET /api/admin/reserve` | `401` | `403` | — | `428` | `200` |
| `GET /api/admin/ledger` | `401` | `403` | — | `428` | `200` |
| `GET /api/donations` | `401` | `403` | — | `428` | `200` |
| `GET /api/admin/audit-chain/health` | `401` | `403` | — | `428` | `200` |
| `GET /api/admin/export` | `401` | `403` | — | `428` | `200` |
| `GET /api/admin/disbursements/requests` | `401` | `403` | — | `428` | `200` |
| `GET /api/admin/privacy/requests` | `401` | `403` | — | `428` | `200` |
| `POST /api/admin/enroll-agent` | `401` | `403` | — | `428` | *(OTP tested in `authAndAdmin.db.test.js`)* |
| `POST /api/admin/approve-agent` | `401` | `403` | — | `428` | `200` |
| `POST /api/admin/send-ledger-email` | `401` | `403` | — | `428` | `400` *(bad email)* |
| `PATCH /api/admin/privacy/requests/:id` | `401` | `403` | — | `428` | `404` *(missing ID)* |
| `GET <SECRET_TRANSFER_PATH>` | `401` | `403` | `200` | — | `200` |

Also verified: revoked `tokenVersion` → `401`, locked agent → `423`, wrong-subject `stepUpToken` → `428`, non-matching `ADMIN_ALLOWED_IPS` → `403`.

## 3. Real Bugs Caught by Step 2 Tests (To Fix in Step 3 — NOT silently altered)
1. **`services/ledgerService.js:20-26` (CRITICAL):** Catching `11000` (DuplicateKey) and calling `Ledger.findOne(...).session(session)` inside an already-aborted MongoDB transaction causes MongoDB to throw code `251` (`TransactionAborted`). Fix in Step 3: rethrow `err` immediately whenever `session` is active so callers abort and roll back cleanly.
2. **`models/WebhookEvent.js` never imported by runtime routes:** `routes/webhooks.js` inserts into raw `webhookevents` collection without importing `WebhookEvent.js`, so Mongoose never registers its schema/index on startup (relies on manual `scripts/migrate-indexes.mjs`). Verified by `/api/ready` index check.
3. **Float major-unit amounts** remain across `Donation`, `Ledger`, `TreasuryReserve`, `TransferAid` (flagged from Step 0).

## 4. Stryker Mutation Testing (Partial — Cancelled Due to DB Startup Cost)
- First run included `invariantsAndChaos.test.js` (`MongoMemoryReplSet` per mutant), making 306 mutants take ~80 min — cancelled at **`145/306` tested, `38` survived (`~73.8%` killed so far, above `70%` target)**.
- Updated `stryker.config.json` to run **pure unit tests only** (`tests/workflows.test.js tests/webhooksAndLedger.test.js`) with `concurrency: 4`.
- **Re-run command (fast, no Mongo startup):**
  ```powershell
  cd Amanah-backend
  $env:NODE_ENV='test'; $env:JWT_SECRET='test'; $env:OTP_SECRET='test'; npx stryker run
  ```
