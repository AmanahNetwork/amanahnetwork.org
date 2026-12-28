# Step 1 Foundations Evidence (Gates 2, 4, 9, 20)

- **Date:** 2026-12-28
- **Branch:** `quality/step-1-foundations` (from `main` @ `d6bbc42`)

## Command Outputs Verified
| Check | Result | Notes |
| :--- | :--- | :--- |
| `npx eslint Amanah-backend scripts api` | **PASS (`0` errors, `60` warnings)** | Fixed 6 real unused-var / useless-assignment errors (`server.js`, `authController.js`, `adminAuth.js`, `csrf.js`, `bootstrap-customer.mjs`). `52` complexity>10 + `8` fs/regex security warnings tracked for Step 3 refactor. |
| `npm --prefix amanah-frontend run lint` | **PASS (`0` errors, `0` warnings)** | Clean after `GovernanceGuard.jsx` rename. |
| `npm --prefix Amanah-backend test` | **PASS (`59/59`, `17.73s`)** | Includes replica-set tests; green after deleting `RateLimitRecord.js`. |
| `npm --prefix amanah-frontend test` | **PASS (`3/3`)** | `guards.test.jsx` updated to `GovernanceGuard`. |
| `npm --prefix amanah-frontend run build` | **PASS (`1.55s`)** | `index-DpvukfPt.js` `343.36 kB` (`112.03 kB` gzip). |
| `npm run jscpd` | **PASS (`0.80%` dup, `<3%` target)** | `85 / 10,569` lines, `5` clones (43-line clone between `auditChainHealthCheck.js` & `verifyAuditChain.js` noted for Step 3). |
| `npm run knip` | **Found & removed `1` unused file** | Deleted `Amanah-backend/models/RateLimitRecord.js` (proven 0 references outside itself). `13` unused exports + `3` duplicate named/default exports remain documented for Step 3 cleanup. |
| `npm run license-check` | **PASS (`0` disallowed)** | Root `166` prod pkgs, backend `168`, frontend `70` (all permissive + unmodified `MPL-2.0` `lightningcss`). |
| `npm audit --audit-level=high` (root) | **PASS (`0` vulnerabilities)** | After adding allowlisted dev tooling (`eslint`, `prettier`, `commitlint`, `knip`, `jscpd`, `license-checker`). |
| `commitlint` | **PASS (`exit 0`)** | Validated `feat(step-1): configure eslint, prettier, and commitlint`. |
| `gitleaks detect` | **PASS (`117` commits, `0` leaks)** | Clean. |
| `npm run format:check` | **DRIFT RECORDED (`87` files)** | New config files formatted with Prettier; full-repo formatting deferred until after Step 2 tests so money/auth diffs stay reviewable. |

## Root `package.json` Duplicate Dependencies
- Retained intentionally (proven in commit `85d6e57`: Vercel serverless entrypoint `api/index.js` imports `../Amanah-backend/api/server.js`). Documented in `knip.json` and `Amanah-backend/README.md`.

## Remaining Honest Gaps (Deferred to Later Steps)
- **Gate 2:** `60` ESLint complexity/fs/regex warnings (Step 3 refactor), `87` Prettier drift files (after Step 2 tests), `13` unused exports (`knip`).
- **Gate 4:** Clean-machine CI job added in `.github/workflows/ci.yml`; actual GitHub Actions run pending PR push.
- **Gate 20:** Branch protection rules on GitHub must be enabled by the repo owner in GitHub Settings (`CONTRIBUTING.md` lists exact settings).
