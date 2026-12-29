# Step 1 (v2) — Learning Questions

> Answer these yourself in the PR or below each question. Do not fill in with AI answers.

1. Why was adding `OWASP ZAP Baseline Scan (local preview)` to GitHub ruleset `#30719317` necessary even though the job already existed in `.github/workflows/ci.yml`?
2. In `globalErrorHandler` (`api/server.js`), why do we check `err instanceof SyntaxError && rawStatus === 400 && errObj?.type === 'entity.parse.failed'` instead of returning `err.message` on all `4xx` errors?
3. Why did `npm audit fix` (without `--force`) leave the `4` moderate findings in `Amanah-backend`, and what is the trade-off between forcing a breaking downgrade of `@stryker-mutator/core` vs keeping it pinned as a dev-only dependency?
4. Look at `docs/TOUR.md`: if a donor completes checkout on `/donate`, which files run in sequence from clicking **Pay** to incrementing `TreasuryReserve`?
5. Why does `CODEOWNERS` list `/Amanah-backend/services/`, `/routes/`, `/middleware/`, and `/vercel.json` specifically, and why isn't `require_code_owner_review` useful yet while you are a solo developer?
