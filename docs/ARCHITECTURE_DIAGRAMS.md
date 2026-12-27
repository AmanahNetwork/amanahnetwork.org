# Architecture & Data-Flow Diagrams

## 1. Per-Customer Isolated Deployment Architecture

```mermaid
flowchart LR
  Donor["Donor / Public Browser"] -->|"HTTPS + Strict CSP"| VercelFE["Vercel Frontend (React 19 + Vite)"]
  Admin["Admin / Agent Browser"] -->|"HTTPS + HttpOnly Cookie + TOTP"| VercelFE
  VercelFE -->|"/api/* (same-origin)"| VercelAPI["Vercel Serverless API (Express 5)"]
  Donor -->|"Card / UPI (PCI-DSS iframe)"| Razorpay["Razorpay Checkout"]
  Razorpay -->|"HMAC Webhook"| VercelAPI
  VercelAPI -->|"TLS + Transactions"| Atlas["MongoDB Atlas (Customer DB)"]
  VercelAPI -->|"HTTPS Atomic Lua"| Upstash["Upstash Redis (Rate Limits)"]
  QStash["Upstash QStash (Cron Jobs)"] -->|"HS256 JWT + Body Hash"| VercelAPI
  VercelAPI -->|"Transactional Email"| Resend["Resend Email API"]
  VercelAPI -.->|"Errors (sendDefaultPii: false)"| Sentry["Sentry (Optional)"]
```

## 2. Verified Donation & Ledger Flow

```mermaid
sequenceDiagram
  participant U as Donor Browser
  participant API as Express API
  participant RZP as Razorpay
  participant DB as MongoDB Atlas (Tx)
  participant Mail as Resend

  U->>API: POST /api/auth/send-otp (email)
  API->>Mail: Deliver 6-digit OTP
  U->>API: POST /api/auth/verify-otp
  U->>API: POST /api/payment/create-order
  API->>RZP: orders.create (currency from orgConfig)
  RZP-->>U: Order ID -> Razorpay Checkout iframe
  U->>RZP: Completes UPI/Card payment (no card data touches API)
  U->>API: POST /api/payment/verify (signature + paymentId)
  API->>API: Verify HMAC-SHA256
  API->>RZP: Fetch payment & order (amount/currency/status)
  API->>DB: Transaction: Donation + TreasuryReserve++ + Ledger(RECEIVED)
  API->>Mail: Send receipt email
  API-->>U: 200 success -> /payment-success
  RZP-->>API: POST /api/webhooks/razorpay (idempotent backup)
```

## 3. Aid Request Approval Workflow (State Machine)

```mermaid
stateDiagram-v2
  [*] --> PENDING: POST /api/disbursements/request
  PENDING --> UNDER_REVIEW: ADMIN or AGENT (48h SLA)
  PENDING --> REJECTED: ADMIN only
  UNDER_REVIEW --> APPROVED: ADMIN only (72h SLA)
  UNDER_REVIEW --> REJECTED: ADMIN only
  APPROVED --> DISBURSED: ADMIN or AGENT (48h SLA)
  APPROVED --> REJECTED: ADMIN only
  DISBURSED --> [*]
  REJECTED --> [*]
```
