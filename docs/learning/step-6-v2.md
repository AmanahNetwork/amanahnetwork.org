# Step 6 (v2) — Learning Questions

> Answer these yourself in the PR or below each question. Do not fill in with AI answers.

1. Why do `no-restricted-imports` rules forbid `models/` and `utils/` from importing from `services/`, `controllers/`, or `routes/`?
2. How does exporting `@typedef {z.infer<typeof ...>}` from `schemas.js` prevent runtime validation and static type definitions from drifting apart?
3. Why did we re-export moved functions (like `applyPayoutWebhookTx` and `encryptTotpSecret`) from their original modules when splitting files down to `<= 250` lines?
4. What is the difference between `complexity: ['warn', 10]` and `complexity: ['error', 10]` in CI enforcement?
5. Why is `max-lines` set to `off` for `tests/**/*.js` and `scripts/**/*.mjs`, while enforced at `250` for production backend modules?
