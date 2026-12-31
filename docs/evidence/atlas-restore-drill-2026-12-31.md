# Live Operations Verification Records (`2026-12-31`)

Dated records for the three real-world production operations checks completed on `2026-12-31`:

1. **Atlas M0 logical backup & restore drill** (`68 / 68` docs, `0` failures, `3.2s` restore, unique/TTL indexes restored)
2. **Minor-units parity check & cutover** (`verify-minor-units.mjs` exit `0`, `USE_MINOR_UNITS=true` enabled on Vercel production)
3. **Sentry production crash alerts** (live-triggered & email delivery confirmed by owner)

---

## 1. Atlas M0 Logical Backup & Restore Drill

- **Date:** `2026-12-31` (`13:53–13:56 IST` / `+05:30`)
- **Tooling:** `MongoDB Database Tools 100.20.1` (`mongodump.exe` & `mongorestore.exe`)
- **Source DB:** `amanah` (MongoDB Atlas free tier `M0`)
- **Restore Target DB:** `amanah_restore_drill` (isolated namespace on the same cluster)
- **Command used (credentials omitted):**
  ```powershell
  $dump = "C:\Program Files\MongoDB\Tools\100\bin\mongodump.exe"
  $restore = "C:\Program Files\MongoDB\Tools\100\bin\mongorestore.exe"
  & $dump --uri="$env:MONGO_URI" --out=".\backup-drill"
  $adminUri = $env:MONGO_URI -replace '/amanah(\?|$)', '/$1'
  & $restore --uri="$adminUri" --nsInclude="amanah.*" --nsFrom="amanah.*" --nsTo="amanah_restore_drill.*" --dir=".\backup-drill"
  ```

### Results
- **Dump:** `68` documents exported across `16` collections (~`1 s`):
  - `auditlogs`: `63`
  - `migrations_changelog`: `2`
  - `auditcounters`: `1`
  - `authorizedagents`: `1`
  - `treasuryreserves`: `1`
  - `aidrequests`, `consentrecords`, `deadletterjobs`, `donations`, `ledgers`, `otpverifications`, `privacyrequests`, `ratelimitrecords`, `reconciliationruns`, `transferaids`, `webhookevents`: `0` each (clean pre-launch DB)
- **Restore:** **`68 document(s) restored successfully. 0 document(s) failed to restore.`**
- **Restore wall time:** **`3.2s`** (dump + restore combined ~`4.2–5s`)

### Indexes Verified Restored from Metadata
- `webhookevents`: `eventId_1_provider_1` (`unique: true`)
- `donations`: `paymentId_1` (`unique: true`), `createdAt_-1`, `donorEmail_1_createdAt_-1`, `action_1`, `status_1`, `timestamp_1`, `action_1_timestamp_-1`
- `ledgers`: `actionType_1_transactionId_1` (`unique: true`), `transactionId_1`, `timestamp_-1`, `actionType_1_timestamp_-1`
- `auditlogs`: `seq_1` (`unique: true`, `sparse: true`)
- `transferaids`: `idempotencyKey_1` (`unique: true`), `status_1`, `providerPayoutId_1` (`sparse: true`), `date_-1`
- `authorizedagents`: `email_1` (`unique: true`), `isVerified_1`
- `otpverifications`: `email_1` (`unique: true`), `expiresAt_1` (`expireAfterSeconds: 0`), `otpHash_1_expiresAt_1`, `createdAt_-1`
- `ratelimitrecords`: `key_1` (`unique: true`), `expiresAt_1` (`expireAfterSeconds: 0`)
- `privacyrequests`: `requesterEmail_1`, `status_1`, `status_1_createdAt_-1`
- `consentrecords`: `subjectHash_1`, `createdAt_-1`
- `aidrequests`: `status_1_createdAt_-1`, `beneficiaryEmail_1_createdAt_-1`, `status_1_statusChangedAt_1`
- `reconciliationruns`: `ok_1`
- `auditcounters`, `deadletterjobs`, `migrations_changelog`, `treasuryreserves`: default `_id_` only (expected)

### Cleanup & Honest Scope
- **Cleanup completed (`2026-12-31`):** owner confirmed `amanah_restore_drill` dropped and env cleared; `backup-drill/` confirmed removed from disk (`backup-drill/` also added to `.gitignore`).
- This was a **logical `mongodump`/`mongorestore` drill on Atlas M0**, not continuous Atlas M10+ Point-in-Time Recovery (PITR) snapshot restore. Re-run once live donation/ledger rows grow, and upgrade to Atlas M10+ for true second-granular PITR when scaling.

---

## 2. Minor-Units Parity Check & Cutover (`ADR 0004`)

- **Command:** `node scripts/verify-minor-units.mjs` (inside `Amanah-backend`, exit `0`)
- **Output (`2026-12-31T08:33:07.315Z`):**
  ```json
  {
    "checkedAt": "2026-12-31T08:33:07.315Z",
    "results": [
      { "name": "Donation", "total": 0, "missingMinor": 0, "mismatched": 0, "ok": true },
      { "name": "Ledger", "total": 0, "missingMinor": 0, "mismatched": 0, "ok": true },
      { "name": "TransferAid", "total": 0, "missingMinor": 0, "mismatched": 0, "ok": true },
      { "name": "TreasuryReserve", "total": 1, "missingMinor": 0, "mismatched": 0, "ok": true },
      { "name": "AidRequest", "total": 0, "missingMinor": 0, "mismatched": 0, "ok": true }
    ]
  }
  ```
- **Cutover:** `USE_MINOR_UNITS=true` added to Vercel `production` (`plain`, env ID `DKqNhuDA8Qu9ePsa`) and production redeployed.

---

## 3. Sentry Production Crash Alert Drill

- Active alert rules (`first-seen,regression`, `production`, `frequency: 5 min`):
  - `amanah-frontend`: rule ID `1679362` (drill issue `AMANAH-FRONTEND-2`, resolved)
  - `amanah-backend`: rule ID `1679363` (drill issue `AMANAH-BACKEND-3`, resolved)
- **Email delivery confirmed (`2026-12-31`):** owner confirmed both drill alert emails arrived.
