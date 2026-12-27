# Per-Customer Deployment, Setup & Offboarding Guide

Target time to launch a brand-new isolated NGO environment: **< 2 hours**.

Each customer runs in its **own isolated stack** (own Vercel project, MongoDB Atlas database, Upstash Redis/QStash, Razorpay merchant KYC account, and Resend sender domain).

---

## 1. Provision Dedicated Services (~45 min)
1. **MongoDB Atlas**
   - Create a dedicated cluster/database for the customer (e.g. `org-name-prod` and `org-name-staging`).
   - Enable automated backups / point-in-time recovery.
   - Create a least-privilege DB user (`readWrite` on that DB only).
2. **Upstash (Redis + QStash)**
   - Create a Redis database for distributed rate limiting (`UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`).
   - *(Step 2)* Create a QStash topic/token for scheduled reconciliation and SLA escalation jobs.
3. **Razorpay (Customer's Own Account)**
   - Start with **Test** keys (`rzp_test_...`). Switch to Live only after the customer finishes KYC and legal sign-off.
   - Configure webhook `https://<customer-domain>/api/webhooks/razorpay` for `payment.captured` and `refund.processed`.
4. **Resend**
   - Verify the customer's sending domain (SPF/DKIM DNS records).
   - Generate a scoped sending API key.
5. **Sentry (Optional)**
   - Create a project for backend & frontend DSNs (`sendDefaultPii: false` is enforced in code).

## 2. Configure Branding & Legal Profile (~20 min)
1. Copy `amanah-frontend/src/config/org.profile.example.json` → `amanah-frontend/src/config/org.profile.json` and fill in:
   - Organization name, colors, currency, tagline, domain, leadership profiles, milestones.
   - **Legal fields (`FLAG FOR LAWYER`):** Have the customer's legal counsel review Privacy Policy, Terms, tax-receipt claims, and foreign-donation eligibility before going live.
2. Replace logos/photos in `amanah-frontend/public/` and `amanah-frontend/src/assets/`.
3. Set backend `ORG_*` variables in Vercel matching the customer profile (see `Amanah-backend/.env.example`).

## 3. Generate Secrets & Deploy to Vercel (~25 min)
Generate fresh secrets **unique to this customer** (never reuse across customers):
```powershell
node -e "console.log('JWT_SECRET=' + require('crypto').randomBytes(48).toString('hex'))"
node -e "console.log('OTP_SECRET=' + require('crypto').randomBytes(32).toString('hex'))"
node -e "console.log('MFA_ENCRYPTION_KEY=' + require('crypto').randomBytes(32).toString('hex'))"
node -e "console.log('RAZORPAY_WEBHOOK_SECRET=' + require('crypto').randomBytes(32).toString('hex'))"
```
- Create a Vercel project pointing at the repo (`vercel.json` builds frontend with `--include=dev` and serves Express via `api/index.js`).
- Set all required env vars from `Amanah-backend/.env.example` and `amanah-frontend/.env.example` for **Production** (and Preview using test keys/DB).
- Keep `NODE_ENV=production` on Production. Leave `ALLOW_VERCEL_PREVIEWS=true` on Preview **only**.
- Deploy and verify `GET /api/health` returns `200` with `"environment": "production"`.

## 4. Bootstrap Database & First Admin (~10 min)
Run **once** from a trusted operator machine with the customer's `.env` loaded:
```powershell
cd Amanah-backend
node scripts/bootstrap-customer.mjs --email admin@customer-org.org --name "Primary Admin" --apply-indexes
```
- Scan the printed `otpauth://` URI into the customer admin's authenticator app.
- Hand over the temporary password via a secure one-time secret manager (never email/chat), and have the admin reset it immediately after first login.

## 5. Smoke Test Before Handover (~20 min)
- [ ] `GET /api/health` returns `200`.
- [ ] Disallowed `Origin` returns `403`.
- [ ] Unauthenticated `GET /api/admin/ledger` and `GET /api/admin/export` return `401`.
- [ ] Direct visit to `/admin-login`, `/transferaid`, `/dashboard` redirects to `/`.
- [ ] One end-to-end **Razorpay test donation** succeeds, writes `Donation` + `Ledger`, and sends receipt email.
- [ ] Contact form and Aid Request form deliver/persist cleanly.
- [ ] Admin TOTP login + refresh + navigating back to Home revokes session cookies (`POST /api/auth/logout`).

---

## 6. Clean Customer Offboarding Procedure
1. **Freeze access:** Disable/revoke `AuthorizedAgent` accounts (`isVerified: false`, bump `tokenVersion`), disable Vercel domain routing.
2. **Export customer data** (store encrypted during transfer):
   ```powershell
   cd Amanah-backend
   node scripts/export-customer-data.mjs --out ./exports/<customer>-<date>
   ```
   *(Pass `--include-raw-bank` only if the customer legally requests raw bank account numbers over an encrypted handover channel.)*
3. **Deliver archive** and obtain written confirmation of receipt from the customer's authorized signatory.
4. **Confirm statutory retention (`FLAG FOR LAWYER`):** Confirm whether financial/audit records must be archived before deletion.
5. **Decommission infrastructure:**
   - Rotate and revoke API keys (Razorpay webhook, Resend, Upstash, Sentry).
   - Delete Vercel project and custom domain DNS records.
   - Delete Upstash Redis database.
   - Delete MongoDB Atlas cluster/database (and schedule backup expiration per contract).
   - Delete the local encrypted export archive once handover is complete.
