# Step 5 Pipeline & Operations Evidence (Gates 12, 13, 18)

- **Date:** 2026-12-28
- **Branch:** `quality/step-5-ops` (stacked on Step 4 → Step 3 → Step 2 → Step 1 → `main` @ `d6bbc42`)

## Command Outputs Verified
| Check | Result | Notes |
| :--- | :--- | :--- |
| CycloneDX SBOM (`@cyclonedx/cyclonedx-npm --omit dev`) | **PASS (`SBOM_EXIT=0`)** | Saved to `docs/evidence/sbom-backend.json` (CI uploads as workflow artifact). |
| Targeted tests (`workflows`, `privacyAndOps`, `resilience`) | **PASS (`17/17` in `6.86s`)** | Confirms `recordMetric` + `requestId` wiring does not regress job routes. |
| ESLint (`utils/metrics.js`, `routes/jobs.js`) | **PASS (`0` errors, `4` complexity warnings)** | Clean. |

## Deliverables Added
- **Gate 12 (Performance):** Added `lighthouserc.json` (enforcing A11y `≥0.90`, BP `≥0.95`, SEO `≥0.90`, Perf `≥0.80` warn), `loadtests/k6-soak.js` (30-min soak, hard-blocks production URLs), and upgraded `.github/workflows/ci.yml` `k6-smoke` job to run against a real **`mongo:8`** service container!
- **Gate 13 (Observability):** Added `docs/SLOS_AND_ALERTS.md`, `monitoring/alerts.yml` (alert rules as code), and `Amanah-backend/utils/metrics.js` (`business_metric` pino events with `requestId` wired into `routes/jobs.js`).
- **Gate 18 (CI/CD):** Expanded `e2e/critical-flows.spec.js` to **6 flows**, added `e2e`, `sbom`, and `zap-baseline` jobs to `.github/workflows/ci.yml`, added `.github/workflows/release.yml` (tagged `v*.*.*` releases + SBOM), and recorded the dated **2026-12-27 local restore drill** (`RTO=3.04s`, `drift=0`) in `docs/RUNBOOKS.md`.

## Remaining Human / Live-Env Actions
- Configure external uptime monitor (BetterStack/UptimeRobot) pinging `GET https://www.amanahnetwork.in/api/ready` + set `SENTRY_DSN` in Vercel.
- Run `k6` `STAGE=1000` + `k6-soak.js` against an **isolated preview deployment** with test DB (never prod).
- Execute quarterly MongoDB Atlas Cloud Backup snapshot restore drill (log row prepared in `docs/RUNBOOKS.md`).
- Enable GitHub branch protection + `production` environment manual-approval gate on GitHub Settings.
