# Amanah Network — White-Label Aid & Donation Platform

Transparent community education and aid platform built with **React 19 + Vite 8** (`amanah-frontend`), **Express 5 + Mongoose 9** (`Amanah-backend`), **MongoDB Atlas**, **Upstash Redis + QStash**, **Razorpay**, **Resend**, and optional **Sentry**, deployed on **Vercel Serverless**.

- **Live Production:** https://www.amanahnetwork.in
- **Changelog:** [CHANGELOG.md](CHANGELOG.md)
- **Contributing:** [CONTRIBUTING.md](CONTRIBUTING.md)

## Architecture

```mermaid
flowchart LR
  User["Donor / Public Browser"] --> Vercel["Vercel (Same-Origin SPA + /api/*)"]
  Admin["Admin / Agent (TOTP MFA)"] --> Vercel
  Vercel --> FE["amanah-frontend (React 19 + Vite 8 + TanStack Query)"]
  Vercel --> API["Amanah-backend (Express 5 + CSRF + Helmet CSP)"]
  API --> DB[("MongoDB Atlas Replica Set")]
  API --> Redis[("Upstash Redis (Rate Limits)")]
  QStash["Upstash QStash (EU Region)"] -->|"Signed JWT"| API
  API --> RZP["Razorpay (Checkout + Webhooks)"]
  API --> Resend["Resend (Transactional Email)"]
  API --> Sentry["Sentry (Optional Error Tracking)"]
```

## Screenshots

| Home Page (`/`) | Donate Portal (`/donate`) |
| :---: | :---: |
| ![Amanah Network Home Page](docs/assets/home.jpg) | ![Amanah Network Donate Portal](docs/assets/donate.png) |

> **Disbursement mode note:** Donations are processed and verified via Razorpay Checkout + signed webhooks. Aid transfers currently operate in `MANUAL_BOOKKEEPING` mode (atomic reserve debit, tamper-evident ledger entry, audit hash chain, and confirmation email) until live RazorpayX payout credentials and validation endpoints are enabled.

## Documentation Index

| Area | Document |
| :--- | :--- |
| **Module Guides** | [Amanah-backend/README.md](Amanah-backend/README.md) · [amanah-frontend/README.md](amanah-frontend/README.md) |
| **Architecture Decisions** | [docs/adr/README.md](docs/adr/README.md) (ADR 0001–0004) |
| **API Reference** | [docs/OPENAPI.yaml](docs/OPENAPI.yaml) |
| **Security & Privacy** | [docs/ASVS_L2_MAP.md](docs/ASVS_L2_MAP.md) · [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) · [docs/CSRF_REVIEW.md](docs/CSRF_REVIEW.md) · [docs/DPDP_CHECKLIST.md](docs/DPDP_CHECKLIST.md) · [docs/PENTEST_SCOPE.md](docs/PENTEST_SCOPE.md) |
| **Operations & SLOs** | [docs/RUNBOOKS.md](docs/RUNBOOKS.md) · [docs/SLOS_AND_ALERTS.md](docs/SLOS_AND_ALERTS.md) · [docs/BREACH_DRILL_2026-12-28.md](docs/BREACH_DRILL_2026-12-28.md) · [monitoring/alerts.yml](monitoring/alerts.yml) |
| **Buyer & Onboarding Pack** | [docs/CUSTOMER_SETUP.md](docs/CUSTOMER_SETUP.md) · [docs/BUYER_SECURITY_QUESTIONNAIRE.md](docs/BUYER_SECURITY_QUESTIONNAIRE.md) · [docs/ARCHITECTURE_DIAGRAMS.md](docs/ARCHITECTURE_DIAGRAMS.md) · [docs/ADMIN_AND_USER_GUIDE.md](docs/ADMIN_AND_USER_GUIDE.md) · [docs/SLA_AND_SUPPORT.md](docs/SLA_AND_SUPPORT.md) · [docs/COST_PER_CUSTOMER.md](docs/COST_PER_CUSTOMER.md) |
| **Legal Outlines (`FLAG FOR LAWYER`)** | [docs/LEGAL_OUTLINES_DRAFT_FOR_LAWYER.md](docs/LEGAL_OUTLINES_DRAFT_FOR_LAWYER.md) |

## Quick Start (Clean Machine, <30 min)

1. Install Node `22` (see `.nvmrc`) and optionally run `docker compose up -d` for a local MongoDB 8 replica set + Redis 7.
2. Install dependencies:
   ```bash
   npm ci && npm --prefix Amanah-backend ci && npm --prefix amanah-frontend ci
   ```
3. Copy `Amanah-backend/.env.example` → `Amanah-backend/.env` and `amanah-frontend/.env.example` → `amanah-frontend/.env` with **test keys only**.
4. Run verification:
   ```bash
   npm run lint
   npm run branding-check
   npm run validate-org
   npm run license-check
   npm run link-check
   npm --prefix Amanah-backend run typecheck
   npm --prefix Amanah-backend test
   npm --prefix amanah-frontend run typecheck
   npm --prefix amanah-frontend test
   npm --prefix amanah-frontend run build
   ```

## Load Testing (Non-Production Only)
`loadtests/k6-smoke.js` and `loadtests/k6-soak.js` refuse to target production domains:
```bash
k6 run -e BASE_URL=http://127.0.0.1:5050 -e STAGE=100 loadtests/k6-smoke.js
```
