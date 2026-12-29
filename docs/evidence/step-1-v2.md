# Step 1 (v2) — Stabilize and Understand Evidence

- **Branch:** `step-1-v2-stabilize` (from `main` @ `4ca5ca5`)
- **PR size discipline:** Kept under `400` lines (code + tests + docs).

## 1. Error Handling Hardening (P11)
- Updated `Amanah-backend/api/server.js`:
  - `SyntaxError` (`status === 400`, `type === 'entity.parse.failed'`) now returns `400 {"error":"Invalid JSON payload."}` in **all** environments (never leaks V8 parser internals).
  - Oversized JSON bodies (`type === 'entity.too.large'` / `413`) return `413 {"error":"Request payload is too large."}`.
  - Added `/api` 404 JSON catch-all (`404 {"error":"Not Found"}`) so unknown API routes never return Express's default HTML `Cannot GET ...`.
  - Extracted `isMalformedJsonError`, `isPayloadTooLargeError`, `readErrorMeta`, and `normalizeApiError` (`0` ESLint errors, `0` warnings).
- Added `Amanah-backend/tests/errorHandling.test.js`: **`3/3` pass** (`15/15` combined with `api.integration.test.js`).

## 2. Fresh Stryker Mutation Score (P8)
Ran `npx stryker run` inside `Amanah-backend/` (`7m 53s`):

| File | Score | Killed | Timeout | Survived | No Cov | Errors |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| **All files** | **86.18%** | **262** | **0** | **42** | **0** | **0** |
| `ledgerService.js` | **97.22%** | 35 | 0 | 1 | 0 | 0 |
| `reconciliationService.js` | **95.16%** | 59 | 0 | 3 | 0 | 0 |
| `stateMachine.js` | **81.55%** | 168 | 0 | 38 | 0 | 0 |

Result: `Final mutation score of 86.18 is greater than or equal to break threshold 70` (and exceeds `>= 85%` overall target). Note: payment/webhook/transfer/auth mutation configs are not yet in `stryker.config.json`.

## 3. Dev-Dependency Audit (P10)
- `npm --prefix Amanah-backend audit --omit=dev`: **`0` vulnerabilities**.
- `npm --prefix amanah-frontend audit`: **`0` vulnerabilities** (prod + dev).
- `npm --prefix Amanah-backend audit`: **`4 moderate` dev-only**, BOTH traced to `@stryker-mutator/core@10.3.0`:
  - `typed-rest-client@2.3.1` (`qs` 2.2.5–6.16.0) — pulled by `@stryker-mutator/core@10.3.0` (`npm why typed-rest-client`).
  - `minimatch` (7.0.0–11.0.7) — fix requires breaking downgrade to `@stryker-mutator/core@6.4.1`.
- Decision: `npm audit fix` (without `--force`) left all 4 unchanged; lockfile restored so zero unrelated churn. Deferred to upstream Stryker release.

## 4. Docker / DB Tests
- `docker info` hung in this Windows environment (Docker Desktop not running), so DB-backed tests ran via `mongodb-memory-server` replica set (`122/122` pass, `95.46%` lines / `76.97%` branches / `94.74%` funcs on `main` @ `4ca5ca5`).
- Command to run against Docker locally: `docker compose up -d && npm --prefix Amanah-backend run test:coverage`.

## 5. Ruleset Required Checks (Human 1-Click Action)
- `gh api -X PUT repos/AmanahNetwork/amanahnetwork.org/rulesets/30719317` returned `HTTP 404` (OAuth token lacks ruleset-write scope).
- **1-click action in GitHub UI:** `Settings -> Rules -> Rulesets -> main -> Require status checks -> Add: OWASP ZAP Baseline Scan (local preview)`.

## 6. Codebase Tour & CODEOWNERS
- Added `docs/TOUR.md` (request flow, folder map, review checklist).
- Verified `.github/CODEOWNERS` already exists covering `/Amanah-backend/{api,middleware,routes,services,models,config}/`, `/.github/`, and `/vercel.json`.
