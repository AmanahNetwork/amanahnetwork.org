# Step 0 (v2) — Audit and Design Evidence

- **Branch / Commit:** `main` @ `4ca5ca5` (`196` total commits; `99` commits between `2026-12-27` and `2026-12-29`)
- **Scope:** Read-only audit. Zero production source or config files modified.

## Already-Fixed Verification

| Claim | Command / Check | Result |
| :--- | :--- | :--- |
| `GovernanceGaurd` typo gone | `Get-ChildItem amanah-frontend/src -Filter "*Gaurd*"` | **Verified (`0` matches)** |
| Per-route `og:url` + canonical in `SeoHead` | Inspected `SeoHead.jsx` | **Verified** (client-side only; see P6) |
| `COOKIE_SAMESITE` configurable | `Select-String config/env.js COOKIE_SAMESITE` | **Verified** (defaults `lax`, rollback flag `none`) |
| CI jobs exist (`e2e`, `zap-baseline`, `sbom`, `k6-smoke`, `clean-machine-setup`) | Read `.github/workflows/ci.yml` | **Verified** — but note **`zap-baseline` is NOT in GitHub ruleset #30719317 `required_status_checks`** |
| Production dependency audit is `0` | `npm audit --omit=dev` (BE + FE) | **Verified (`0` prod vulns on both)** |

## Reproduction of Open Problems (P1–P14)

| ID | Status on `4ca5ca5` | Evidence (exact command output) |
| :--- | :--- | :--- |
| **P1** Load evidence misleading | **CONFIRMED** | `loadtests/k6-smoke.js` only hits `GET /api/health` and unauthenticated `GET /api/admin/ledger?page=1&limit=50` (counting `401`/`428`/`429` as expected). `docs/evidence/k6-preview-2026-12-28.md` shows `STAGE=100` `p95=274.41ms`, `STAGE=500` `p95=984.28ms` (max `22.80s`), `STAGE=1000` `p95=2.06s` (max `24.11s`) — reported `0.00%` errors from a single laptop IP with zero OTP/order/verify/webhook/auth-read flows. No `Server-Timing` header anywhere (`0` matches). |
| **P2** MongoDB outage behavior | **CONFIRMED** | `config/db.js`: `serverSelectionTimeoutMS: 15000`, `socketTimeoutMS: 45000`, default `maxPoolSize: 5`, `autoIndex: !isProd`. `CircuitBreaker` wraps `mailService.js`, `paymentService.js`, and `rateLimitStore.js`, **NOT MongoDB**. `0` `maxTimeMS` calls in backend. Unreachable-Mongo probe (`mongodb://127.0.0.1:27999/test?directConnection=true`): `READY_UNREACHABLE 503 15083ms {"ready":false,"checks":{"database":"not_connected","indexes":"skipped","redis":"not_configured"}}`. |
| **P3** No server-side OTP proof in `create-order` | **CONFIRMED** | `Select-String routes/payments.js 'otp|Otp|OTP'` matched only `botProtection` (`0` real OTP checks). `Donation.create` / `PENDING` count in `routes/payments.js`: `0`. Receipt fallback in `buildOrderReceipt` still returns `` `receipt_${Date.now()}` `` when `Idempotency-Key` header is absent/short. |
| **P4** Money migration in flight | **CONFIRMED (IN FLIGHT)** | `utils/money.js` dual-writes behind `shouldUseMinorUnits()` (`process.env.USE_MINOR_UNITS === 'true'`). Referenced only in `services/transferService.js:56` and `services/webhookHelpers.js:114`; production backfill completion and read-switch state cannot be verified from this sandbox (no prod DB access). |
| **P5** Indexes off in prod | **PARTIAL** | `autoIndex: !isProd` in `config/db.js`. `scripts/migrate-indexes.mjs` exists (`True`). `/api/ready` checks required indexes when connected, but production index parity cannot be directly queried without prod credentials (live `/api/ready` returned `indexes: "ok"` earlier). |
| **P6** Public pages client-rendered | **CONFIRMED** | `vercel.json` runs `cd amanah-frontend && npm install --include=dev && npm run build` (`generate-seo.mjs && vite build`). `scripts/prerender.mjs` exists (`True`) but is NOT invoked by Vercel build. `amanah-frontend/dist` contains only `index.html`, `robots.txt`, `sitemap.xml`, `amanahlogo*.png`. Live `GET https://www.amanahnetwork.in/donate` returned `DONATE_HTML_BYTES=1571` (SPA shell `<title>Transparent Community Aid Platform</title>`). |
| **P7** Accessibility / Lighthouse | **PARTIAL (IMPROVED)** | All 6 `<img>` tags DO have `alt=` (static single-line grep looked like missing `alt` only because `Council.jsx:45`, `Home.jsx:75`, `Home.jsx:114` are multi-line JSX!). Inputs: `45` (`htmlFor=18`, `aria-label=27` — total `45` labeled). **`lighthouserc.json` exists at repo root, but `0` CI workflow files run Lighthouse (`lhci`).** |
| **P8** Test proof & coverage | **STALE CLAIM (FIXED)** | `mongodb-memory-server` **DID run** locally here: `npm --prefix Amanah-backend run test:coverage` passed **122/122** tests on `4ca5ca5` (**`95.46%` lines / `76.97%` branches / `94.74%` functions**). Frontend has **34 tests in 6 files** (all passing, not 13 in 3). `stryker.config.json` exists; fresh Stryker mutation score was **not** re-run in this Step 0 audit. |
| **P9** Types, lint, file sizes | **PARTIAL (MUCH IMPROVED)** | `strict: true` + `checkJs: true` passes with `0` errors on both sides (6 `.ts`/`.d.ts` files). Backend ESLint: **`0` errors, `0` warnings**. Frontend ESLint: **`0` errors, `0` warnings**. **Backend files over `250` lines (`11`):** `adminController.js` (`279`), `adminReportsController.js` (`256`), `authOtpController.js` (`286`), `middleware/adminAuth.js` (`289`), `routes/payments.js` (`299`), `services/mailService.js` (`265`), `services/mfaService.js` (`268`), `services/paymentService.js` (`264`), `services/transferHelpers.js` (`282`), `services/webhookHelpers.js` (`300`), `utils/verifyAuditChain.js` (`254`). Frontend files over `250` lines: **`0`**. ESLint import-boundary rules are NOT yet enforced. |
| **P10** Dev-dependency audit | **CONFIRMED** | `Amanah-backend` `npm audit`: **`4 moderate`** — `minimatch` (`7.0.0 - 11.0.7` via `@stryker-mutator/core`, fix requires breaking downgrade) and `qs` (`2.2.5 - 6.16.0` via `typed-rest-client`, non-breaking fix available). `amanah-frontend` `npm audit`: **`0` vulnerabilities** (prod and dev). |
| **P11** Malformed JSON leaks parser msg | **CONFIRMED** | Live probe against `api/server.js`: `MALFORMED_JSON_TEST_ENV 400 {"error":"Expected property name or '}' in JSON at position 1 (line 1 column 2)"}` AND **`MALFORMED_JSON_PROD_ENV 400 {"error":"Expected property name or '}' in JSON at position 1 (line 1 column 2)"}`** (`globalErrorHandler` only redacts when `isProd && status >= 500`, not `400` `SyntaxError`). |
| **P12** Redis round trip on most requests | **CONFIRMED** | Every limiter in `middleware/rateLimiters.js` (`authLimiter`, `otpLimiter`, `contactLimiter`, `paymentLimiter`, `apiLimiter`, `healthLimiter`, `adminEdgeLimiter`, `adminReadLimiter`, `webhookLimiter`, `transfer*`, `ledgerEmailLimiter`) calls `createRedisRateLimitStore(...)`, making an Upstash Redis HTTP round trip per request. No in-memory L1 tier exists. |
| **P13** Field encryption key versioning | **CONFIRMED** | `utils/fieldEncryption.js` hardcodes `PREFIX = 'enc:v1:'` with a single key from `PII_ENCRYPTION_KEY || MFA_ENCRYPTION_KEY`. No key ID/ring, no multi-key decrypt fallback, no rotation CLI, and no re-encryption drill recorded for older backups. |
| **P14** Commit velocity & understanding | **CONFIRMED** | `196` commits total, **`99` commits between `2026-12-27` and `2026-12-29`**. `docs/TOUR.md` does **not** exist (`False`). `docs/learning/step-0.md`..`step-7.md` and `oral-exam-30.md` exist and remain unanswered by owner. |

## What Cannot Run in This Audit Sandbox
- Production MongoDB Atlas inspection (`USE_MINOR_UNITS` backfill completeness, exact live index list, connection tier ceiling).
- Distributed multi-region load tests (only 1 local machine; Vercel Preview `VERCEL_OIDC_TOKEN` and dedicated preview DB needed).
- Fresh Stryker mutation run (runtime-heavy; run locally with `npm --prefix Amanah-backend exec stryker run`).
- Live Razorpay / RazorpayX payout flow, real Sentry alert delivery drill, legal review, independent penetration test.

## 19-Field Scorecard (`main` @ `4ca5ca5`)

| # | Field | Score | Evidence / Primary Gap |
| ---: | :--- | :---: | :--- |
| 1 | Architecture | **8.0** | `0` FE >250; `11` BE files 254–300 lines; no ESLint import-boundary rules yet |
| 2 | Code quality | **9.5** | `0` BE/FE ESLint warnings, complexity ≤10, `knip` exit `0`, `jscpd` `0.64%` (missing import-boundary rule) |
| 3 | Types | **8.5** | `strict: true` + `checkJs: true` `0` errors, no `express-validator`; only 6 `.ts`/`.d.ts` files, not Zod-inferred end-to-end |
| 4 | Security | **7.5** | P11 malformed JSON leak, P13 no key versioning/rotation, `zap-baseline` not required in ruleset, no secrets-rotation drill record |
| 5 | Auth and access | **9.0** | Access matrix & session tests pass in CI against replica set; needs formal review of PR size / rotation drills |
| 6 | Payment integrity | **6.5** | P3 missing server-side OTP proof, pending donation, unique receipt; P4 minor-unit read cutover unverified |
| 7 | Data layer | **6.5** | P2 (`15s` timeout, no `maxTimeMS`), P4, P5 prod parity unverified, P13 key rotation missing, no connection-budget doc |
| 8 | Reliability | **6.5** | `/api/ready` took `15,083ms` with Mongo down (target `≤3s`); no Mongo `CircuitBreaker` or `dbGuard` |
| 9 | Performance and scale | **5.5** | P1 fake/read-only single-IP load evidence; P12 Redis RTT on every request; `0` `Server-Timing` |
| 10 | Observability | **8.0** | Sentry live + `/api/ready` uptime monitor; missing alert drill record, sourcemap verification (`SENTRY_AUTH_TOKEN`), QStash request-ID propagation proof |
| 11 | Testing | **8.5** | BE `95.46%` lines / `76.97%` branches / `94.74%` funcs (`122/122`); FE `34/34` (target `60+` FE tests + fresh Stryker `≥85%`) |
| 12 | CI/CD | **8.0** | 10 required checks + CodeQL active; missing `zap-baseline` as required, Lighthouse CI job, PR size check, tagged releases |
| 13 | Frontend | **8.5** | `0` files >250, `0` `alert()`; needs payment-return polling page + slow-network tests |
| 14 | Accessibility | **8.5** | `6/6` `<img>` have `alt=`, `45/45` inputs labeled, `axe-core` passes 6 routes in Vitest; missing Playwright axe + Lighthouse `≥95` in CI |
| 15 | SEO | **6.0** | P6: Vercel build skips `prerender.mjs`; live `/donate` serves `1,571`-byte SPA shell; no Lighthouse SEO CI check |
| 16 | Docs and evidence honesty | **7.5** | P1 misleading `0.00%` error claim for `401/428/429` responses needs correction; `docs/evidence/k6-preview-2026-12-28.md` to be amended |
| 17 | Privacy | **7.5** | Data map/rights/consent exist; P13 backup encryption rotation missing; breach drill record & `FLAG FOR LAWYER` review open |
| 18 | Productization | **9.0** | `clean-machine-setup` green, `branding-check` green; live customer onboarding test pending |
| 19 | Maintainability and understanding | **5.5** | `99` commits in 3 days; no `docs/TOUR.md`; no PR size limit check; `docs/learning/*.md` unanswered |

## Proposed Designs (Trade-offs & Costs)

### 1. Load-Test Setup (P1)
- **Option A — GitHub Actions Matrix (3–5 free runners running `k6`)** + dedicated logical DB `amanah_preview` on existing Atlas M0 + in-repo Razorpay stub server (active only when `RAZORPAY_STUB_MODE=true` AND `NODE_ENV !== 'production'`, unit-tested to throw in prod): **\$0/mo**. Trade-off: moderate coordination (matrix merge of JSON summaries), M0 caps at ~500 connections / limited IOPS so 1000-VU writes may bottleneck on Atlas M0 itself.
- **Option B — Grafana k6 Cloud + Atlas M10 + Vercel Pro:** true distributed global generators, high IOPS, native dashboards. Cost: k6 Cloud (~**\$59–\$299+/mo**), Atlas M10 (~**\$57/mo**), Vercel Pro (**\$20/seat/mo**). Trade-off: real production-grade proof, paid.
- **Recommendation:** Start with **Option A (\$0)** to build real scenarios (`public-cached`, `donor-flow`, `webhook-dup-100rps`, `admin-reads`), separate `2xx`/`4xx`/`429`, and verify stub-guard unit test. Ask you before paying for Option B if M0/Hobby limits block the 1000-VU target.

### 2. MongoDB Failure Policy (P2)
- Make timeouts env-configurable with safe fast defaults: `MONGO_SERVER_SELECTION_TIMEOUT_MS=4000`, `MONGO_SOCKET_TIMEOUT_MS=10000`, `MONGO_CONNECT_TIMEOUT_MS=4000`, `MONGO_MAX_TIME_MS=5000`.
- Add `mongoBreaker` (`CircuitBreaker` from `services/resilience.js`) + `dbGuard` middleware returning `503` with `Retry-After: 5` immediately when circuit is open (prevents 15s pileups!).
- `/api/ready` runs DB + index checks under a `2500ms` `withTimeout` budget so `/api/ready` always responds within **`3s`**.
- Trade-off: transient 3–5s network blips fail fast (`503`) rather than hanging silently for 15–45s; clients retry cleanly. Cost: **\$0**.

### 3. Verified-Email Donation Token (P3)
- When `POST /api/auth/verify-otp` succeeds, issue a signed, **single-use** HMAC/JWT token (`purpose: 'donation_email_verified'`, `email`, `jti`, `exp: 10m`), storing its SHA-256 hash in `OtpVerification` (or `VerifiedEmailToken`) with a unique `jti` index.
- `POST /api/payment/create-order` requires it (behind `REQUIRE_VERIFIED_DONOR_TOKEN=true`, rollback `false`), consumes it atomically (`findOneAndDelete` / `consumedAt`), creates a `PENDING` `Donation` record BEFORE returning the Razorpay order, and uses deterministic UUID/hash receipt IDs (never `Date.now()`).
- Trade-off: one extra header/body field in `useDonateFlow.js`; completely eliminates unverified-email order spam and "lost tab before verify" orphans. Cost: **\$0**.

### 4. Prerender Approach (P6)
- **Option A — Wire existing `amanah-frontend/scripts/prerender.mjs` into Vercel build** (`vite build && node scripts/prerender.mjs`), emitting `dist/<route>/index.html` for all 10 public routes and asserting file presence + non-empty `<h1>`/`<title>`/`canonical` in CI. Cost: **\$0**. Trade-off: adds ~5–15s to Vercel build; requires Playwright/Chromium or JSDOM/React SSR check (let's check `prerender.mjs` first in Step 5!).
- **Option B — Migrate to Vite SSG / Next.js:** cleaner long-term SSR, huge rewrite violating feature freeze.
- **Recommendation:** **Option A (\$0)** — smallest change, zero feature churn.

### 5. Two-Tier Rate Limiter (P12)
- **Tier 1 (in-memory per-instance token bucket / sliding window)** for high-volume, non-money read routes (`healthLimiter`, `adminEdgeLimiter`, public GETs) — **0 Redis RTT** on steady traffic, eliminates Upstash quota burn and cuts tail latency dramatically.
- **Tier 2 (Upstash Redis, `fail-closed`)** retained strictly for sensitive routes (`authLimiter`, `verifyVaultLimiter`, `otpLimiter`, `transfer*`, `paymentLimiter`, `ledgerEmailLimiter`).
- Trade-off: Tier 1 limits are per serverless instance (soft global ceiling = `limit × active instances`), which is ideal for DoS absorption while keeping Tier 2 globally exact on auth/money. Cost: **\$0** (actually **reduces** Upstash bill!).
