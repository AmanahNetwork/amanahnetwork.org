# Step 4 Frontend Evidence (Gates 14, 15, 16, Bundle Part of 12)

- **Date:** 2026-12-28
- **Branch:** `quality/step-4-frontend` (stacked on Step 3 → Step 2 → Step 1 → `main` @ `d6bbc42`)

## Command Outputs Verified
| Check | Result | Notes |
| :--- | :--- | :--- |
| Frontend component line check | **`OVER_250: 0`** | Largest: `Dashboard.jsx` (`226`), `Terms.jsx` (`224`), `useDonateFlow.js` (`224`), `TransferAid.jsx` (`212`), `EnrollAgent.jsx` (`202`). |
| `npm --prefix amanah-frontend run lint` | **PASS (`0` errors, `0` warnings)** | Clean. |
| `npm --prefix amanah-frontend run typecheck` | **PASS (`tsc --noEmit`, exit `0`)** | Strict `tsconfig.json` added and wired into CI. |
| `npm --prefix amanah-frontend test` | **PASS (`5/5` in `8.89s`)** | `guards.test.jsx` (`3/3`) + `a11yAndSeo.test.jsx` (`2/2`: `axe-core` zero violations on `Donate`, `SeoHead` canonical + JSON-LD). |
| `npm --prefix amanah-frontend run build` | **PASS (`1.65s`)** | Generated `public/sitemap.xml` (`10` routes) from `org.profile.json` + built split bundles. |

## Bundle Size (Before → After)
- **Main entry chunk:** `index-DpvukfPt.js` `343.36 kB` (**`112.03 kB` gzip**) → `index-XQFaHgK0.js` `31.39 kB` (**`11.16 kB` gzip**)
- **Vendor chunks (independently cacheable):**
  - `vendor-react`: `218.67 kB` (`69.92 kB` gzip)
  - `vendor-http`: `62.17 kB` (`22.54 kB` gzip)
  - `vendor-query`: `40.77 kB` (`12.54 kB` gzip)
- **Honest note:** Every individual chunk is **`≤ 70 KB` gzip** (well under `100 KB`), while combined initial JS across all 4 chunks is `116.16 kB` gzip due to chunk boundaries (e.g. `axios` is `22.54 kB` gzip — replacing with native `fetch` later would bring combined total below `100 KB`).

## Key Improvements
- **Gate 14:** Per-route `ErrorBoundary` (`withBoundary`) on every route in `App.jsx`; fixed hardcoded `₹` / `'en-IN'` in `Dashboard.jsx` to use `formatMoney` / `orgConfig.locale`; decomposed 5 oversized components (`Donate`, `TransferAid`, `Dashboard`, `CookieConsent`, `AdminEntryPortal`).
- **Gate 15:** Added skip-to-main-content link, `:focus-visible` ring, `@media (prefers-reduced-motion: reduce)`, semantic `<h1>`, `htmlFor`/`id` and `aria-label` associations, `role="dialog"` + `role="status"` + `role="alert"`, higher-contrast `#8a6a26` / `text-gray-700` / `bg-green-800` palette, and `axe-core` Vitest check.
- **Gate 16:** Added `SeoHead.jsx` (per-route `<title>`, description, canonical, OG tags, `Organization` + `DonateAction` JSON-LD from `orgConfig`), removed hardcoded `amanahnetwork.in` from `index.html`, added `scripts/generate-seo.mjs` (sitemap generated on every build), and `scripts/prerender.mjs` (Playwright post-build prerender per Step 0 Decision 1).

## Not Run Here / Remaining Gaps
- `node scripts/prerender.mjs` (requires Playwright Chromium browser binary download: `npx playwright install chromium`).
- Full browser `color-contrast` axe sweep across every route via Playwright (jsdom disables computed color-contrast).
- Full `.jsx → .tsx` conversion + raising frontend feature test coverage to ≥75%.
