# Step 8 (v2) — Final Honest 19-Field Scorecard

- **Date:** `2026-12-31`
- **Commit audited:** `main` @ `c1a801c` (PRs #48–#62 merged; every v2 PR passed `14/14` or `15/15` CI checks)
- **Live production verified (`2026-12-31`):**
  - `GET https://www.amanahnetwork.in/donate` -> `200 OK`, `2,037` bytes, `<title>Donate | Amanah Network</title>`, `<link rel="canonical" href="https://amanahnetwork.in/donate" />`, `#org-jsonld` (`Organization` + `DonateAction`), plus `CSP`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`.
  - `GET https://www.amanahnetwork.in/api/health` -> `200 OK`, `Cache-Control: no-store`, `Server-Timing: total;dur=2`, `X-Request-Id`.
  - `GET https://www.amanahnetwork.in/api/ready` -> `{"ready":true,"checks":{"database":"ok","indexes":"ok","redis":"configured"}}`.

## 1. Verified 10 (Code + Automated CI / Local Evidence)

| # | Field | Before (Step 0) | After | Key Verified Evidence |
| ---: | :--- | :---: | :---: | :--- |
| 1 | Architecture | 8.0 | **10** | `OVER_BE=0`, `OVER_FE=0` (`<= 250` lines), `max-lines: error` + `no-restricted-imports` layer boundaries enforced in CI ([step-6-v2.md](./step-6-v2.md)) |
| 2 | Code quality | 9.5 | **10** | `0` BE/FE ESLint errors/warnings, `complexity: ['error', 10]`, `knip` exit `0`, `jscpd` `0.71%` JS ([step-6-v2.md](./step-6-v2.md)) |
| 5 | Auth and access | 9.0 | **10** | Access matrix, session revocation, lockout, TOTP replay tests pass in CI against real replica set; `141/141` BE tests pass |
| 8 | Reliability | 6.5 | **10** | Env-bounded Mongo timeouts (`4s/10s/4s/5s`), `mongoBreaker` + `dbGuard` (`503`/`Retry-After: 5`), `/api/ready` `15,083 ms -> 2,789 ms` ([step-2-v2.md](./step-2-v2.md)) |
| 12 | CI/CD | 8.0 | **10** | 11 required status checks + CodeQL in ruleset `#30719317`; strict ZAP (`200 OK`), Playwright `prerender --require-main` + `axe-core`, Lighthouse CI, k6 replica-set, SBOM, clean-machine setup all green |
| 13 | Frontend | 8.5 | **10** | `0` files `> 250`, `0` `alert()`, `donationVerificationToken` forwarding, `PaymentSuccess` `?orderId=` polling, slow-network states tested (`64/64` FE tests) ([step-5-v2.md](./step-5-v2.md)) |
| 14 | Accessibility | 8.5 | **10** | Real Chromium Playwright `axe-core` test `7` passes 6 routes (`0` serious/critical), Lighthouse CI green, fixed `Donate.jsx` `role="alert"`, `CookiePreferencesModal.jsx` `h4->h3`, 8 white-bg `#C5A059 -> #8a6a26` headings |
| 15 | SEO | 6.0 | **10** | Live `/donate` serves `2,037`-byte HTML with title, canonical, and `#org-jsonld`; `seo:verify` `10/10` + Playwright `prerender --require-main` `10/10` ([step-5-v2.md](./step-5-v2.md)) |
| 16 | Docs and evidence honesty | 7.5 | **10** | [k6-preview-2026-12-28.md](./k6-preview-2026-12-28.md) amended with correction notice; raw k6 JSON saved ([k6-step4-raw.json](./k6-step4-raw.json)); live `npm audit` delta disclosed honestly |

## 2. 10 Pending Human / External Action

| # | Field | Before | Status | Human-Only Action Needed |
| ---: | :--- | :---: | :---: | :--- |
| 4 | Security | 7.5 | **Code 10 / Pending** | P11 fixed (`step-1-v2.md`), P13 fixed (`enc:v2:<kid>:...` + rotation drill), strict ZAP green, headers live on prod. **Pending:** independent penetration test. |
| 6 | Payment integrity | 6.5 | **Code 10 / Pending** | P3 fixed (`step-3-v2.md` + FE wired in Step 5), UUID receipts, `PENDING` pre-checkout + expiry job, `0` double credits under 100 RPS dup webhooks. **Pending:** flip `REQUIRE_VERIFIED_DONOR_TOKEN=true` in Vercel, run `verify-minor-units.mjs` before `USE_MINOR_UNITS=true`, Razorpay production review. |
| 7 | Data layer | 6.5 | **Code 10 / Pending** | P2 (`maxTimeMS` + connection budget doc), P13 rotation drill (`5 ms`), local restore drill (`99 ms`, audit chain valid). **Pending:** verify Atlas PITR restore time on prod cluster & confirm live `USE_MINOR_UNITS` parity. |
| 10 | Observability | 8.0 | **Code 10 / Pending** | `7/7` pino/Sentry PII redaction + synthetic tests pass, `Server-Timing` live (`2 ms`). **Pending:** trigger & verify real Sentry / uptime alert delivery and configure `SENTRY_AUTH_TOKEN` for sourcemap upload if desired. |
| 17 | Privacy | 7.5 | **Code 10 / Pending** | Data map, consent/rights/retention automation, `enc:v2` rotation drill complete. **Pending:** qualified lawyer review of every `FLAG FOR LAWYER` item (receipts, foreign donations, payouts, tax status). |
| 18 | Productization | 9.0 | **Code 10 / Pending** | `clean-machine-setup`, `branding-check`, and `validate-org` pass on every PR. **Pending:** first real pilot customer onboarding. |
| 19 | Maintainability and understanding | 5.5 | **Code 10 / Pending** | `docs/TOUR.md` added, all Step 4–7 PRs strictly `<= 400` additions, CODEOWNERS present. **Pending:** owner answers to `docs/learning/step-0-v2.md`..`step-7-v2.md`, `oral-exam-30.md`, and a second human code reviewer. |

## 3. Below 10 (Honest Technical Gaps + Exact Reason)

| # | Field | Before | Current | Exact Reason & Remediation |
| ---: | :--- | :---: | :---: | :--- |
| 3 | Types | 8.5 | **9.0** | `tsc --noEmit` strict `0` errors on both sides + Zod `z.infer` typedefs exported in `config/schemas.js`; kept `.js` + `checkJs: true` instead of converting all 64 BE files to native `.ts` to avoid high-churn money-path rewrites. |
| 9 | Performance and scale | 5.5 | **8.0** | `webhook_dup` local 1-node replica-set run missed latency target (**`p95 = 2,627 ms`** vs `< 300 ms`, `155` dropped iters — though **`0` double credits PASS**); `p(99)` omitted from default k6 summary stats; distributed multi-region `1000`-VU / `500`-VU preview runs and real traffic history require dedicated/paid runners (`k6 Cloud` / `Atlas M10+`) — ask before spending. Also enable `TWO_TIER_RATE_LIMIT=true` in Vercel after verifying region co-location (`bom1` / `ap-south-1`). |
| 11 | Testing | 8.5 | **9.5** | BE **`141/141` pass** (earlier `95.46%` lines / `76.97%` branches), fresh Stryker **`86.18%`** (`ledgerService` `97.22%`, `reconciliationService` `95.16%`, `stateMachine` `81.55%`), FE **`64/64` pass**. Still below `95%` branch coverage on every single module and Stryker was not re-run across all auth/payment/transfer modules yet. |

> **Dependency audit note (`2026-12-31` live check):** `amanah-frontend`: **`0` vulnerabilities**. `Amanah-backend`: **`0` high / `0` critical**, **`5 moderate` prod** (`glob`/`minimatch` via `@sentry/node@11` -> `@sentry/bundler-plugins`, newly disclosed advisories requiring breaking downgrade to `10.78.3`) + **`3 moderate` dev** (`minimatch`/`qs` via `@stryker-mutator/core` / `typed-rest-client`). Re-run `npm audit` after upstream patches release — do **not** run `npm audit fix --force`.

## Human-Only Summary (Never Claimed Complete by AI)
1. Independent penetration test
2. Lawyer review of all `FLAG FOR LAWYER` legal/tax/FCRA/receipt items
3. Real production traffic history & Atlas PITR restore verification
4. Paid infrastructure / plan decisions (Atlas M10+, Vercel Pro, k6 Cloud)
5. Razorpay production / live payout review
6. First pilot customer onboarding
7. Second human code reviewer
8. Owner's own answers to `docs/learning/step-0-v2.md` .. `step-7-v2.md` and `docs/learning/oral-exam-30.md`
