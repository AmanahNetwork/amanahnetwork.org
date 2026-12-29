# Step 5 (v2) — Learning Questions

> Answer these yourself in the PR or below each question. Do not fill in with AI answers.

1. Why do we run `inject-route-meta.mjs` during `npm run build` *in addition to* running Playwright `prerender.mjs` in CI?
2. Why does `useDonateFlow.js` clear `donorVerificationToken` whenever the donor edits their email address?
3. What real-world donor scenario does `PaymentSuccess.jsx` polling `GET /api/payment/order-status/:orderId` solve, and why does it tell the donor *"do NOT pay again"* on timeout?
4. Why does `axe-core` inside `vitest` (`jsdom`) disable `color-contrast`, while Playwright runs `axe-core` in a real Chromium browser?
5. Before flipping `REQUIRE_VERIFIED_DONOR_TOKEN=true` in Vercel production, why must this Step 5 frontend change be deployed first?
