# Step 6 Learning Questions (Answer Yourself — Do Not Fill In Here)

1. Why did MongoDB reject `DeadLetterJob.createIndexes()` when `createdAt` had BOTH `index: true` and `schema.index({ createdAt: 1 }, { expireAfterSeconds: ... })`?
2. Why did we mark the `365d` `ReconciliationRun` TTL, `3y` `ConsentRecord` TTL, and `30d` `PrivacyRequest.dueAt` SLA with `FLAG FOR LAWYER` instead of treating those defaults as legal facts?
3. What does `scripts/check-hardcoded-branding.mjs` protect you from as soon as you onboard a second NGO customer onto this codebase?
4. Why does `scripts/validate-org-profile.mjs` validate `currency`, `websiteUrl`, and hex colors before building the frontend?
5. In the tabletop breach drill (`docs/BREACH_DRILL_2026-12-28.md`), why do we increment `tokenVersion` AND check `audit-chain/health` immediately when an agent session compromise is suspected?
