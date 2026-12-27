# Threat Model (STRIDE) — White-Label Aid & Donations Platform

> Scope: Per-customer isolated deployment (React 19 + Express 5 + MongoDB Atlas + Upstash Redis/QStash + Razorpay + Resend + Vercel).

## Critical Assets
1. Donation & treasury ledger integrity (`Donation`, `Ledger`, `TreasuryReserve`)
2. Admin/Agent credentials & TOTP secrets (`AuthorizedAgent`, `JWT_SECRET`, `MFA_ENCRYPTION_KEY`)
3. Beneficiary bank account numbers (`TransferAid.accountNumber`)
4. Tamper-evident audit chain (`AuditLog`, `AuditCounter`)
5. Personal data (`donorEmail`, `mobileNumber`, `beneficiaryEmail`, `justificationQuery`)

## STRIDE Analysis

| Threat | Example Attack | Existing Mitigation | Residual Risk / Follow-Up |
| :--- | :--- | :--- | :--- |
| **Spoofing** | Forged admin session, forged Razorpay webhook, forged QStash job | HttpOnly JWT + `tokenVersion` revocation + TOTP step-up MFA (`verifyAdminStepUp`); static admin key deleted; HMAC-SHA256 webhooks; QStash HS256 JWT + SHA-256 body hash | Enforce IP allowlist when customer has static office IPs |
| **Tampering** | Altering donation amount client-side; editing `AuditLog` history | Server-side reconciliation against Razorpay API (`reconcilePaymentWithGateway`); MongoDB transactions; SHA-256 hash chain + `auditChainHealthCheck` | Single-writer lock if extreme concurrency requires linearizable hash chain |
| **Repudiation** | Admin denies approving aid request or exporting data | Immutable `AuditLog` entry on login, logout, vault unlock, transitions, transfers, data export, privacy updates | Off-site log archival for long-term legal hold (`FLAG FOR LAWYER`) |
| **Information Disclosure** | XSS stealing tokens; Mongo dump exposing bank accounts; cross-origin reads | HttpOnly cookies; strict CSP (no `'unsafe-inline'`); `pino` PII redaction; Sentry `sendDefaultPii: false`; masked bank numbers in API/exports; fail-closed CORS | **OPEN:** Encrypt `TransferAid.accountNumber` at rest (application-level AES-256-GCM using `MFA_ENCRYPTION_KEY` or dedicated KMS key) |
| **Denial of Service** | OTP bombing, login brute-force, huge JSON payloads | Upstash Redis atomic Lua limiters (IP + email composite keys); `express.json({ limit: '10kb' })`; account lockout after 5 fails | Add CDN/WAF rate rules (Vercel Firewall) for L7 bot floods |
| **Elevation of Privilege** | Agent approving own aid request; direct URL access to `/admin-login` | `stateMachine.js` role-checked transitions (`AGENT` cannot approve/reject); `requireRole('ADMIN')` + `requireVaultStepUp`; frontend `gatePassed` in-memory guard | Periodic access review of verified `AuthorizedAgent` accounts |
