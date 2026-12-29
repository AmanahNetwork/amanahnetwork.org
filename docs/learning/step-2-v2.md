# Step 2 (v2) — Learning Questions

> Answer these yourself in the PR or below each question. Do not fill in with AI answers.

1. Why does `isMongoCircuitOpen()` in `config/db.js` inspect `mongoBreaker.state` and `openedAt` directly instead of calling `mongoBreaker.canAttempt()` inside middleware?
2. Why did we leave `GET /api/health` and `GET /api/ready` *outside* `dbGuard`, and how does each endpoint behave differently during a MongoDB outage?
3. Explain the connection budget formula `maxPoolSize × maxConcurrentInstances < AtlasTierLimit × 0.80` for an Atlas M0 cluster (`500` max connections). What happens if Vercel scales past `100` concurrent warm instances with `maxPoolSize=5`?
4. Why is `maxTimeMS` set at the Mongoose query/aggregate plugin level in addition to `socketTimeoutMS` on the connection?
5. What happens when `Retry-After: 5` is returned on `503` vs letting requests hang for `15,083 ms` on a serverless platform?
