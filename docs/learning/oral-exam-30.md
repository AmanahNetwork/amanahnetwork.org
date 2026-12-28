# Final 30-Question Oral Exam (Answer Yourself — Do Not Fill In Here)

## Architecture & Productization
1. Why did we choose per-customer deployment isolation over multi-tenant SaaS for our first NGO buyers?
2. Trace the strict backend dependency direction from `ADR 0001` (`routes/` → `controllers/`/`middleware/` → `services/` → `models/`/`config/`/`utils/`).
3. What prevents Amanah-specific names or domains from leaking back into runtime code when onboarding a second customer?
4. Why does `scripts/validate-org-profile.mjs` run during CI?
5. Why are backend runtime dependencies still mirrored in root `package.json`?

## Security, Auth & Access Control
6. Walk through every defense layer that protects `POST /api/admin/send-ledger-email` from an attacker on `https://evil.example`.
7. Why did switching production cookies from `SameSite=None` to `SameSite=Lax` work with `vercel.json`, and when would you flip `COOKIE_SAMESITE=none`?
8. What is the difference between `token` and `stepUpToken`, and why do vault routes return `428` instead of `401` when `stepUpToken` is missing or expired?
9. How does `tokenVersion` revoke an active HttpOnly JWT cookie instantly on logout or suspected breach?
10. How does `services/mfaService.js` stop an attacker from replaying the exact same 6-digit TOTP code within the same 30-second window?
11. Why does `middleware/adminAuth.js` rely on `req.ip` (with `trust proxy = 1`) instead of parsing `X-Forwarded-For` directly?
12. What sensitive data is still stored unencrypted in MongoDB (`TransferAid.accountNumber`), and why isn't API masking enough?

## Payments, Ledger & Workflows
13. Why does no credit card number, CVV, or UPI PIN ever touch our backend server or MongoDB?
14. Explain why `POST /api/payment/verify` both checks the HMAC signature AND calls Razorpay's API to reconcile amount/currency/order.
15. What was the `ledgerService.js` error code `251` bug caught in Step 2, and why must `11000` be rethrown inside an active MongoDB transaction?
16. Explain how the `AidRequest` atomic transition (`findOneAndUpdate({ _id, status: expectedFrom }, ...)`) prevents two admins from both approving the same request.
17. Why does `services/transferService.js` run in record-only manual payout mode today, and what must be wired before saying "automated bank payout"?
18. Describe the 3-phase expand → backfill → contract plan in `ADR 0004` for migrating float major units to integer minor units (paise/cents).
19. How does `computeReconciliationReport` detect `MISSING_IN_DB`, `AMOUNT_MISMATCH`, and `RESERVE_DRIFT`?
20. Why do we persist `AuditLog` entries with a SHA-256 hash chain linking each row's `previousHash` to the prior row's `entryHash`?

## Reliability, Data Layer & Performance
21. Why does `GET /api/ready` verify required unique indexes (not just `mongoose.connection.readyState === 1`)?
22. Compare `fail-closed` vs `local-fallback` Redis outage policies — which endpoints use each and why?
23. Why does `withRetryJitter` combine exponential backoff with random jitter?
24. What does `DeadLetterJob` capture when a QStash background job fails?
25. Why is `autoIndex: false` set in production (`config/db.js`), and how does `migrate-mongo` replace ad-hoc schema changes?
26. What caused `DeadLetterJob` to throw `IndexOptionsConflict` (code `85`) in Step 6, and how did we fix it?
27. Why did splitting vendor chunks in `vite.config.js` shrink the main entry chunk from `112.03 kB` to `11.16 kB` gzip without reducing total first-load JS bytes?

## Privacy, Operations & Legal (`FLAG FOR LAWYER`)
28. Why does `DPDP` erasure conflict with accounting retention and hash-chained `AuditLog` records, and what pattern resolves both?
29. What happens inside `scripts/restore-drill.mjs`, and why must we still run a quarterly MongoDB Atlas Cloud Backup snapshot restore drill?
30. Which 4 topics in this repo **must** be reviewed by a qualified lawyer before selling to external NGOs?
