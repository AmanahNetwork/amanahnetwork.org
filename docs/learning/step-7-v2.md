# Step 7 (v2) — Learning Questions

> Answer these yourself in the PR or below each question. Do not fill in with AI answers.

1. Why was the OWASP ZAP CI job previously passing even though it was hitting HTTP `404` on `http://127.0.0.1:4173`?
2. Why does `rules.tsv` ignore only rule `10049` (`Storable and Cacheable Content`) while removing `-I` and `continue-on-error: true`?
3. Why should Sentry's `beforeSend` strip `authorization`, `cookie`, and admin keys *in addition to* setting `sendDefaultPii: false`?
4. In the secrets-rotation drill, why do we drop `MFA_ENCRYPTION_KEY` and `k1` from `PII_ENCRYPTION_KEYS_JSON` before calling `decryptField` on the rotated records?
5. What does measuring `restoreMs` in a local drill prove — and what does it *not* prove about restoring a multi-gigabyte MongoDB Atlas backup in production?
