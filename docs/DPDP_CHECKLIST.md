# DPDP Readiness Checklist (India — Digital Personal Data Protection Act, 2023)

> **FLAG FOR LAWYER:** This checklist documents technical readiness only. It is **not** legal advice. Final privacy notices, statutory retention periods, lawful-basis mappings, and cross-border transfer assessments must be approved by qualified legal counsel.

## 1. Notice & Purpose Limitation
- [ ] Replace draft text in `org.profile.json` (`legal.*`) with lawyer-approved notice naming the exact Data Fiduciary, purpose, retention period, and Grievance Officer contact.
- [x] Collect minimum fields needed (zero card numbers, PAN, Aadhaar, or passwords in contact/donation forms).

## 2. Consent Records & Withdrawal
- [x] Banner defaults non-essential cookies (`analytics`, `functional`) to `false` (`CookieConsent.jsx`).
- [x] Server-side append-only consent audit collection added (`ConsentRecord` + `POST /api/privacy/consent`).
- [ ] Wire `CookieConsent.jsx` to call `POST /api/privacy/consent` on every save/withdrawal *(UI wiring optional follow-up)*.

## 3. Data Principal Rights Workflow (Access, Correction, Erasure, Withdrawal)
- [x] Public submission route: `POST /api/privacy/request` (`ACCESS`, `CORRECTION`, `ERASURE`, `WITHDRAW_CONSENT`).
- [x] Admin vault review routes: `GET /api/admin/privacy/requests`, `PATCH /api/admin/privacy/requests/:id`.
- [x] Every request creation and resolution writes an `AuditLog` entry.
- [ ] `FLAG FOR LAWYER`: Confirm SLA timeline for responding to requests and how to pseudonymize PII inside tamper-evident `AuditLog` / financial `Ledger` records without violating tax retention rules.

## 4. Retention Schedule (`FLAG FOR LAWYER` — confirm exact years)
| Data Category | Collection | Technical State | Suggested Baseline (Confirm With Counsel) |
| :--- | :--- | :--- | :--- |
| OTP & Reset Tokens | `otpverifications` | **Auto-TTL (`expiresAt`)** | 10 min / 15 min |
| Rate-limit counters | Upstash Redis | **Auto-TTL** | 10 min – 1 hr |
| Donation & Ledger | `donations`, `ledgers` | Manual export/archive | Statutory accounting period (`FLAG FOR LAWYER`) |
| Aid Requests | `aidrequests` | Manual review | Project lifecycle + audit period (`FLAG FOR LAWYER`) |
| Transfer Bank Details | `transferaids` | **Encrypt at rest (planned)** | Statutory period; redact raw account # after settlement (`FLAG FOR LAWYER`) |
| Audit Logs | `auditlogs` | Append-only hash chain | Security retention (`FLAG FOR LAWYER`) |

## 5. Breach-Response Plan (`FLAG FOR LAWYER` — confirm notification deadlines)
1. Contain (revoke compromised keys/tokens, lock affected `AuthorizedAgent` accounts).
2. Assess scope via `AuditLog`, `ReconciliationRun`, Vercel logs (`X-Request-Id`), and Sentry.
3. Preserve forensic snapshot before rotation/remediation.
4. Notify Data Protection Board & affected principals per legal counsel instructions (`FLAG FOR LAWYER`).

## 6. Subprocessor List (Add to Final Privacy Policy)
| Vendor | Purpose | Data Processed |
| :--- | :--- | :--- |
| **Vercel** | Hosting & serverless API execution | Request metadata, IP, runtime logs |
| **MongoDB Atlas** | Primary database | All application records |
| **Upstash (Redis / QStash)** | Rate limiting & scheduled jobs | IP / hashed rate-limit keys, job triggers |
| **Razorpay** | Payment processing (PCI-DSS) | Donor name, email, phone, payment tokens |
| **Resend** | Transactional email delivery | Recipient email, receipt/OTP/status content |
| **Sentry** *(optional)* | Error tracking (`sendDefaultPii: false`) | Stack traces, request path, error metadata |
