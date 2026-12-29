# Step 5 (v2) — Frontend, Accessibility & SEO Evidence (P6, P7)

- **PRs:** 5a (`step-5a-v2-prerender-a11y-token`), 5b (`step-5b-v2-fe-tests-polling`), 5c (`step-5c-v2-fe-tests-a11y-docs`) — every PR `<= 400` lines.
- **Commands verified locally (in `amanah-frontend/`):**
  ```powershell
  npx eslint .
  npm run typecheck
  npm test
  npm run build
  npm run seo:verify
  ```

## Verified Results
| Gate | Before Step 5 | After Step 5 |
| --- | --- | --- |
| ESLint (`amanah-frontend`) | `0` errors / `0` warnings | `0` errors / `0` warnings |
| TypeScript (`tsc --noEmit`) | `0` errors | `0` errors |
| Vitest unit/RTL/axe tests | `34` tests (6 files) | **`64` tests (8 files), `64/64` pass** |
| Per-route HTML in `dist/` (P6) | Only `dist/index.html` (`1,571` B) | **`10/10` routes** with `<title>`, description, canonical, OG tags, and `#org-jsonld` (`seo:verify` PASS) |
| Full DOM prerender in CI | Not run in CI | Playwright `prerender.mjs` + `verify-prerender.mjs --require-main` added to `e2e` job |
| Playwright E2E `axe-core` (P7) | Not run in E2E | Test `7` audits `/`, `/donate`, `/request-aid`, `/contact`, `/privacy`, `/terms` (fails on `serious`/`critical`) |
| Lighthouse CI job (P7) | `0` CI jobs | `lighthouse` job added to `.github/workflows/ci.yml` (`lighthouserc.json`, non-blocking until first green baseline) |
| Donor verification token (Step 3 FE) | Not forwarded by UI | `useDonateFlow.js` captures `donationVerificationToken`, forwards in body & `X-Donor-Verification-Token` header, resets on email edit |
| Payment-return polling | Static receipt only | `PaymentSuccess.jsx` polls `GET /api/payment/order-status/:orderId` for `?orderId=` (handles closed tab, `PENDING -> SUCCESS`, `FAILED`, timeout/error) |
| Main bundle size | — | `index` `11.26 kB` gzipped (`vendor-react` `70.24 kB`, `vendor-http` `22.54 kB`, `vendor-query` `13.00 kB`) |

## Real Accessibility Bugs Found & Fixed
1. `Donate.jsx`: error banner previously used `role="status"` / `aria-live="polite"`; updated to `role="alert"` / `aria-live="assertive"` for errors.
2. `CookiePreferencesModal.jsx`: skipped heading level `h2 -> h4` (caught by `axe-core`); changed subheadings to `h3`.
3. `Home.jsx`, `Contact.jsx`, `PrivacyPolicy.jsx`, `Terms.jsx`, `Associates.jsx`, `Council.jsx`, `Timeline.jsx`, and `NotFound.jsx`: white-background headings used `#C5A059` (`~2.4:1`, caught by real Chromium Playwright `axe-core` test `7`); darkened to WCAG AA `#8a6a26` (`~4.8:1`). Dark-surface `#C5A059` text (`Home.jsx:95` on `#0A0A0A`) kept untouched.

## Production Rollout Note (`REQUIRE_VERIFIED_DONOR_TOKEN`)
- Once PR 5a is deployed to Vercel production, `useDonateFlow.js` sends `donationVerificationToken` automatically on `/api/payment/create-order`.
- Only **after** verifying that deployment is live may you flip `REQUIRE_VERIFIED_DONOR_TOKEN=true` in Vercel environment variables (rollback: unset / `false`).

## Limitations / Verified in CI Only
- Full headless Chromium `prerender.mjs`, Playwright `axe-core` test `7`, and Lighthouse CI scores execute on GitHub Actions Linux runners (recorded on PR checks).
- `jsdom` does not compute CSS color contrast, so `color-contrast` is disabled in Vitest `axe-core` tests and checked in Chromium / Lighthouse CI instead.
