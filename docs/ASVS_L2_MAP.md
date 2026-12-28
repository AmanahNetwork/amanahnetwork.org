# OWASP ASVS Level 2 Control Map (Evidence-Backed)

| ASVS Area | Requirement | Implementation & Evidence | Status |
| :--- | :--- | :--- | :-: |
| **V2 Auth** | Brute-force & lockout protection | `authController.js` locks after 5 failures (`429`); `rateLimiters.js` Upstash Redis IP+email limiters; `authAndAdmin.db.test.js` #3 | **Verified** |
| **V2 MFA** | TOTP step-up + replay protection | `services/mfaService.js` AES-256-GCM secrets + atomic `lastUsedTotpStep`; `authAndAdmin.db.test.js` #2 | **Verified** |
| **V3 Session** | HttpOnly/Secure/SameSite cookies + revocation | `config/env.js` (`COOKIE_SAMESITE=lax`), `tokenVersion` checked on every request (`adminAuth.js`), `accessMatrix.test.js` | **Verified** |
| **V4 Access** | Deny-by-default RBAC & step-up | `adminAuth`, `requireRole`, `requirePermission`, `requireVaultStepUp`; full matrix in `tests/accessMatrix.test.js` | **Verified** |
| **V4 CSRF** | Anti-CSRF on cookie-auth state changes | `middleware/csrf.js` Origin/Referer + constant-time double-submit `X-CSRF-Token`; `privacyAndOps.test.js` #4–5 | **Verified** |
| **V5 Validation** | Input sanitization & schema checks | `nosqlSanitizer`, `middleware/validate.js` + `config/schemas.js` (Zod); `escapeHtml` on emails | **Partial** *(migrate remaining routes to Zod)* |
| **V7 Logging** | Structured logs + PII/secret redaction | `utils/logger.js` `pino` redact paths (`email`, `password`, `token`, `otp`, `accountNumber`, `cookie`) | **Verified** |
| **V8 Data** | Encryption at rest for PII | `totpSecretEncrypted` encrypted (AES-256-GCM); **GAP:** `TransferAid.accountNumber` stored plaintext (masked on read/export) | **Open Gap** |
| **V13 API** | Security headers, CORS, CSP, rate limits | Helmet strict CSP (no `'unsafe-inline'`), HSTS, `X-Frame-Options: DENY`, CORS includes `PATCH`, `X-Request-Id` | **Verified** |
| **V14 Config** | Zero audit vulns, secret scanning, SBOM | `npm audit` `0/0/0`, `gitleaks` clean, `license-check` clean; **GAP:** ZAP CI & CycloneDX SBOM queued for Step 5 | **Partial** |
