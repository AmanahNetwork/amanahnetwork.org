# Step 0 (v2) — Learning Questions

> Answer these yourself in the PR or below each question. Do not fill in with AI answers.

1. Why did `docs/evidence/k6-preview-2026-12-28.md` report `0.00%` errors at `1000` VUs even though many `/api/admin/ledger` calls returned `401`, `428`, or `429` — and why is counting `429` as "not a failure" misleading for real users?
2. Why did `GET /api/ready` take `15,083 ms` to return `503` when MongoDB was unreachable, and how does wrapping MongoDB in a `CircuitBreaker` + shorter timeout prevent cascading failures across serverless instances?
3. What specific abuse or accounting bugs can happen when `POST /api/payment/create-order` trusts the frontend for OTP verification and does not save a `PENDING` donation before opening Razorpay Checkout?
4. Why does `globalErrorHandler` leak the raw V8 JSON parser message on `400` malformed-JSON requests even when `NODE_ENV=production`?
5. Why is a two-tier rate limiter (in-memory L1 for reads/health, Redis L2 fail-closed for auth/money) a better fit for serverless cost and latency than hitting Upstash Redis on every single request?
