# Operational Runbooks

## 1. Incident Response (Suspected Breach or Double-Spend)
1. Capture the `X-Request-Id` from any failing response or Sentry event.
2. Check `GET /api/health` and `GET /api/ready` (`503` = DB unavailable).
3. Check `GET /api/admin/audit-chain/health` and the latest `ReconciliationRun` record.
4. If compromise is suspected:
   - Lock affected `AuthorizedAgent` accounts (`isVerified: false`, `$inc: { tokenVersion: 1 }`).
   - Rotate secrets (see Runbook 3).
   - Export evidence (`node scripts/export-customer-data.mjs --out ./incident-<date>`).
5. Post-incident: document timeline, root cause, affected records, and notify legal counsel (`FLAG FOR LAWYER`).

## 2. Deployment Rollback (Vercel)
1. Open **Vercel → Project → Deployments**.
2. Locate the last known-good **Production** deployment marked `isRollbackCandidate: true`.
3. Click **`...` → Instant Rollback** (completes in seconds without rebuilding).
4. In Git, revert the offending commit cleanly (`git revert <sha>`) — **never force-push `main`**.

## 3. Secret & Key Rotation
Generate fresh keys locally (never paste secrets in chat/tickets):
```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"  # JWT_SECRET
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"  # OTP_SECRET / MFA_ENCRYPTION_KEY
```
- **Rotating `JWT_SECRET`:** Invalidates all active sessions immediately (expected). Redeploy after updating Vercel env vars.
- **Rotating `MFA_ENCRYPTION_KEY`:** Re-enroll every `AuthorizedAgent` TOTP secret via `node scripts/enroll-totp.mjs <email>` after updating the key.
- **Rotating `RAZORPAY_WEBHOOK_SECRET`:** Update simultaneously in Razorpay Dashboard and Vercel, then redeploy.
- **Rotating `QSTASH_*_SIGNING_KEY`:** Rotate using Upstash's dual-key rollover (`NEXT` → `CURRENT`).

## 4. Razorpay Outage
- Expected graceful behavior: `/api/payment/create-order`, `/api/payment/verify`, and `/api/verify-bank` return `503` without corrupting `Donation`, `Ledger`, or `TreasuryReserve`.
- **Actions:**
  1. Check https://status.razorpay.com.
  2. Do **not** manually mark donations as `SUCCESS` without gateway verification.
  3. Once Razorpay recovers, trigger `POST /api/jobs/reconcile` (`lookbackHours: 48`) to catch any delayed `payment.captured` webhooks.

## 5. Database Backup & Restore Test Procedure (Run Quarterly)
1. In **MongoDB Atlas → Cloud Backup**, restore the latest snapshot to a **separate temporary database/cluster** (never overwrite production).
2. Point a local or staging `.env` at the restored copy and run:
   ```powershell
   cd Amanah-backend
   node scripts/migrate-indexes.mjs
   node scripts/export-customer-data.mjs --out ./restore-check-<date>
   ```
3. Verify record counts match Atlas metrics and run the ledger-vs-reserve invariant + `auditChainHealthCheck`.
4. Record restore duration (RTO) and snapshot age (RPO), then delete the temporary restore cluster.

### Dated Drill Log
| Date | Environment | Command / Method | RTO | RPO | Result |
| :--- | :--- | :--- | :---: | :---: | :--- |
| 2026-12-27 | Local wiredTiger replica set (`scripts/restore-drill.mjs`) | Export → empty DB restore → rebuild indexes → invariant & audit-chain verify | **`3.04 s`** (`exportMs=72`, `restoreMs=3039`) | Synthetic snapshot (`0` loss) | **PASS** (`drift=0`, `auditChain.valid=true`, `secretLeakCheck=PASS`, `piiMaskCheck=PASS`) |
| *Pending* | MongoDB Atlas temp cluster | Quarterly Cloud Backup snapshot restore (steps 1–4 above) | *TBD* | *TBD* | *Human operator required* |
