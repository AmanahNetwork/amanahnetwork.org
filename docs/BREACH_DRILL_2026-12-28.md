# Breach-Response Tabletop Drill Record

- **Date:** 2026-12-28
- **Scenario:** Simulated exposure of an `AuthorizedAgent` session token and read-only query against `TransferAid` records.
- **Type:** Tabletop walkthrough (zero production data accessed or modified).

## Timeline & Actions Walked Through
1. **Detection (`T+0m`):** Alert triggered via `X-Request-Id` anomaly / Sentry event / unexpected `DATA_EXPORT` in `AuditLog`.
2. **Containment (`T+5m`):**
   - Lock affected `AuthorizedAgent` (`isVerified: false`, `$inc: { tokenVersion: 1 }`) — proven in `accessMatrix.test.js` (`401`).
   - Rotate `JWT_SECRET` (invalidates all active cookies immediately) and re-enroll TOTP if `MFA_ENCRYPTION_KEY` is suspected.
3. **Integrity Check (`T+10m`):**
   - Call `GET /api/admin/audit-chain/health` and inspect latest `ReconciliationRun`.
   - Export forensic snapshot via `node scripts/export-customer-data.mjs --out ./incident-drill` (verifies masked bank accounts & excluded password/TOTP hashes).
4. **Notification & Legal (`FLAG FOR LAWYER`):**
   - Counsel reviews scope of personal data affected (donor emails/mobiles, plaintext `TransferAid.accountNumber` if breached) and handles statutory notifications to the Data Protection Board of India and affected data principals within required timelines.
5. **Follow-Up Actions Identified:**
   - Encrypt `TransferAid.accountNumber` at rest (field-level AES-256-GCM) to reduce breach blast radius.
   - Verify external uptime & Sentry alert delivery during live staging test.
