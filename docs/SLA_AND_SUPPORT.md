# SLA & Support Process Outline

> Template outline for customer agreements. Final contractual terms must be reviewed by legal counsel (`FLAG FOR LAWYER`).

## Suggested Service Levels (Per-Customer Isolated Stack)
- **Target Availability:** 99.5% monthly (best-effort on Hobby/Free tiers; 99.9% requires Vercel Pro + Atlas M10+ + Upstash Pay-As-You-Go).
- **Backup RPO / RTO:** Depends on customer Atlas tier (M0/Free has limited backups; **M10+** provides continuous cloud backup & point-in-time recovery).

## Support Severity Matrix (Template — Staff Before Selling!)
| Severity | Definition | Target First Response | Target Mitigation |
| :--- | :--- | :--- | :--- |
| **P1 — Critical** | Payment verification down, data leak, double-spend alert | 1 hour (business/on-call) | 4 hours |
| **P2 — High** | Admin vault locked out, email OTP delivery failing | 4 business hours | 1 business day |
| **P3 — Normal** | UI bug, non-blocking report issue, onboarding question | 1 business day | 3 business days |
| **P4 — Low** | Copy/branding tweak, enhancement request | 2 business days | Scheduled release |

## Support Intake & Escalation
- Single support email / ticket channel per customer with `X-Request-Id` attached to bug reports.
- Never ask customers to send passwords, TOTP secrets, `.env` files, or live API keys over email/chat.
