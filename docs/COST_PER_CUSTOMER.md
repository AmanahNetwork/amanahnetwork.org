# Cost-Per-Customer Infrastructure Worksheet

> Illustrative monthly estimates for **one isolated per-customer deployment** (verify live pricing on each vendor's pricing page before quoting buyers).

| Vendor | Starter / Pilot Tier (Est./mo) | Production NGO Tier (Est./mo) | Notes |
| :--- | :---: | :---: | :--- |
| **Vercel** | $0 (Hobby — non-commercial limit!) | **$20** (Pro seat) | Commercial resale typically requires **Pro** plan. |
| **MongoDB Atlas** | $0 (M0 Sandbox — no PITR) | **$57+** (M10 Dedicated, backups) | Recommended minimum for money-handling production. |
| **Upstash Redis + QStash** | $0 (Free tier caps) | **$5–$15** (Pay-As-You-Go) | Sub-millisecond rate limits + daily reconcile/SLA jobs. |
| **Resend** | $0 (3,000 emails/mo) | **$20** (50,000 emails/mo) | OTPs, receipts, status updates, alerts. |
| **Sentry** *(optional)* | $0 (Developer tier) | **$0–$26** (Team tier) | `sendDefaultPii: false` enforced. |
| **Custom Domain & DNS** | ~$1–$2 | ~$1–$2 | Customer-owned domain recommended. |
| **Razorpay Gateway Fees** | Pass-through | **~2% + GST per domestic tx** | Paid directly by customer inside their own merchant account. |
| **Estimated Infra Subtotal** | **~$1–$2/mo** *(pilot/demo only)* | **~$103–$135/mo + tx fees** | Excludes support labor, backups/audits, and pen test amortization. |

### Pricing Tip for First Buyers
- Price **setup fee** (one-time onboarding + branding + TOTP + legal-ready template + training) separately from **monthly retainer** (hosting pass-through + security patches + Dependabot/CodeQL + backup drills + support SLA).
