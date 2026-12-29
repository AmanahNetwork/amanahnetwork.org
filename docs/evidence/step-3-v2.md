# Step 3 (v2) — Donation & Money Integrity Evidence (P3, P4, P5, P13)

- **Branch:** `step-3-v2-money-integrity`
- **All new enforcement shipped behind rollback-safe env flags:**
  - `REQUIRE_VERIFIED_DONOR_TOKEN=true` (default off until frontend sends the token from `verify-otp`; rollback: unset / `false`)
  - `PII_ENCRYPTION_ACTIVE_KID` + `PII_ENCRYPTION_KEYS_JSON` (default `enc:v1:` legacy key; rollback: unset `PII_ENCRYPTION_ACTIVE_KID` while keeping `PII_ENCRYPTION_KEYS_JSON` for decrypting v2 records)
  - `PENDING_DONATION_TTL_MINUTES` (default `60`)

## Delivered
- **3a (P3 — Server-side OTP proof, `PENDING` donation, unique receipt):**
  - `Amanah-backend/services/donorVerificationService.js`: issues single-use `10m` HMAC-signed tokens (`purpose: 'donation_email_verified'`, `jti` stored hashed in `OtpVerification` TTL collection) and consumes atomically via `findOneAndDelete`.
  - `Amanah-backend/controllers/authOtpController.js`: returns additive `donationVerificationToken` + `donationTokenExpiresIn` on successful `verifyOtp`.
  - `Amanah-backend/routes/paymentHelpers.js`: UUID-backed `buildOrderReceipt` (removes `receipt_${Date.now()}`), `recordPendingDonation` pre-checkout (`paymentId: pending:<orderId>`), `clearPendingDonation` on `/verify`.
  - `Amanah-backend/routes/payments.js`: enforces token when `REQUIRE_VERIFIED_DONOR_TOKEN=true` or header/body token is supplied; writes `PENDING` donation pre-checkout; clears it after `/verify` succeeds.
- **3b (P3 — Order status polling & stale expiry job):**
  - `GET /api/payment/order-status/:orderId`: non-PII (`orderId`, `status`, `amount`, `currency`, `updatedAt`), preferring settled record over `pending:` record.
  - `POST /api/jobs/expire-pending-donations` (`verifyJobRequest`): marks stale `PENDING` orders older than `PENDING_DONATION_TTL_MINUTES` as `FAILED` and records metric `pending_donations_expired`.
- **3c (P13 — Encryption key versioning & rotation):**
  - `Amanah-backend/utils/fieldEncryption.js`: supports `enc:v2:<kid>:<iv>:<tag>:<cipher>` via `PII_ENCRYPTION_KEYS_JSON` + `PII_ENCRYPTION_ACTIVE_KID` while retaining full `enc:v1:` legacy decrypt compatibility, plus `rotateEncryptedField(payload, targetKid)`.
- **3d (P4/P5 — Minor-units parity verifier):**
  - `Amanah-backend/scripts/verify-minor-units.mjs`: read-only script verifying integer `*Minor` parity across `Donation`, `Ledger`, `TransferAid`, `TreasuryReserve`, and `AidRequest` before flipping `USE_MINOR_UNITS=true` in production.

## Tests
- `Amanah-backend/tests/step3Integrity.db.test.js`: single-use token + email scoping + replay block, `403` enforcement under `REQUIRE_VERIFIED_DONOR_TOKEN=true`, UUID receipt uniqueness, non-PII `order-status` preference for settled record, stale `PENDING -> FAILED` expiry job, and `v1`/`v2` encryption + rotation round-trip.
