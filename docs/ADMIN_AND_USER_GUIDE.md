# Admin & User Guide

## Public User Guide
1. **Making a Donation (`/donate`)**
   - Enter name, mobile number, and email → click **Send OTP** → enter 6-digit code → **Verify OTP**.
   - Enter donation amount, accept Terms, and click **Authorize Donation**.
   - Complete payment inside Razorpay's secure checkout modal.
   - You will be redirected to `/payment-success` with your payment/order reference and receive an email receipt.
2. **Submitting an Aid Request (`/request-aid`)**
   - Submit beneficiary email, initiative title, target amount, and justification.
   - Status updates (`UNDER_REVIEW`, `APPROVED`, `DISBURSED`, or `REJECTED`) are emailed automatically.
3. **Privacy Requests (`POST /api/privacy/request`)**
   - Donors and beneficiaries may request `ACCESS`, `CORRECTION`, `ERASURE`, or `WITHDRAW_CONSENT`. Requests are logged for the organization's Grievance Officer.

## Administrator & Agent Guide
1. **Accessing Governance Routes**
   - Always enter through the organization's secret path (`VITE_SECRET_TRANSFER_PATH` for Agent/Transfer portal; `VITE_VISION_PATH` for Dashboard Vault). Direct visits to `/admin-login`, `/transferaid`, or `/dashboard` redirect to `/`.
   - Returning to `/` or any public page automatically clears local cache and revokes session cookies via `POST /api/auth/logout`.
2. **Unlocking the Vault (MFA Step-Up)**
   - Enter your enrolled admin email and **6-digit TOTP authenticator code**.
   - Step-up sessions expire automatically after **10 minutes**; re-enter TOTP to continue privileged actions.
3. **Dashboard Live Updates**
   - Analytics & Ledger poll every **5 seconds** while the tab is visible (`● Live (5s)`). Click to pause anytime.
   - Filter by date range and action type (`RECEIVED` / `SPENT`), or email an audit ledger report.
4. **Aid Request Approvals**
   - `AGENT` role may move requests `PENDING → UNDER_REVIEW` and `APPROVED → DISBURSED`.
   - Only `ADMIN` (with vault step-up) may `APPROVE` or `REJECT`.
   - Overdue requests trigger hourly SLA escalation alerts via Upstash QStash (`/api/jobs/sla-escalate`).
5. **Data Export & Offboarding**
   - Use `GET /api/admin/export` (vault-protected; masks bank accounts and excludes secrets) for routine compliance exports, or `scripts/export-customer-data.mjs` during offboarding.
6. **Note on Payout Mode**
   - Currently disbursements record ledger debits and email confirmations in **manual bank transfer mode** until RazorpayX credentials and `/fund_accounts/validations` + `/payouts` are enabled.
