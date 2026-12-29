# Step 4 (v2) — Learning Questions

> Answer these yourself in the PR or below each question. Do not fill in with AI answers.

1. Why does reporting HTTP `429` (rate-limited) responses separately from `2xx` matter when interpreting load-test results?
2. Which rate limiters are safe to move to in-memory L1 under `TWO_TIER_RATE_LIMIT=true`, and why must `verify_vault` and `transfer_*` stay strictly on Redis L2 with `fail-closed`?
3. Why must `isRazorpayStubEnabled()` check *both* `NODE_ENV !== 'production'` and `VERCEL_ENV !== 'production'` (and throw instead of silently returning `false`)?
4. In `webhookDuplicate`, 100 identical `payment.captured` webhooks arrive per second with the same `x-razorpay-event-id`. Which layer guarantees `TreasuryReserve.balance` is credited only once?
5. What does `Server-Timing: total;dur=<ms>` measure, and why should cold-start latency still be measured separately from warm p95?
