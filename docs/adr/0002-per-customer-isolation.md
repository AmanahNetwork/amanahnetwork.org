# ADR 0002 — Per-Customer Deployment Isolation

- **Status:** Accepted (2026-12-27)
- **Decision:** Sell to NGOs as isolated per-customer deployments (own MongoDB Atlas database, Upstash Redis/QStash, Vercel project, and customer's own Razorpay KYC merchant account) rather than shared multi-tenant tables.
- **Rationale:** Physical isolation eliminates cross-tenant data leaks and simplifies DPDP & Razorpay merchant-of-record compliance (`FLAG FOR LAWYER`).
- **Trade-off:** Higher fixed ops overhead across N deployments; mitigated by `bootstrap-customer.mjs`, `orgConfig.js`, and `docs/CUSTOMER_SETUP.md`.
