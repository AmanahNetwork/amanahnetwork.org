# Step 5 Learning Questions (Answer Yourself — Do Not Fill In Here)

1. Why do we generate a CycloneDX SBOM (`sbom-backend.json`) on every build and tagged release when `npm audit` already reports `0` vulnerabilities today?
2. What is the difference between a 1-minute `k6` smoke test and the 30-minute `loadtests/k6-soak.js` test, and what kind of bugs does only a soak test catch?
3. Why did we pass `req.id` (`X-Request-Id`) into `recordMetric(...)` and `DeadLetterJob` inside `routes/jobs.js`?
4. Why does `docs/SLOS_AND_ALERTS.md` set a `0`-tolerance error budget for reconciliation drift while allowing `43.2 minutes` per 30 days (`99.9%`) for API availability?
5. Why should `lighthouserc.json` fail CI on `accessibility < 0.90` and `seo < 0.90`, while treating `performance < 0.80` on a single uncached run as a warning?
