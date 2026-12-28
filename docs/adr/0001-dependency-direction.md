# ADR 0001 — Backend Layering & Dependency Direction

- **Status:** Accepted (2026-12-28)
- **Context:** Large monolithic route/controller files (`adminController.js` 553 lines, `authController.js` 464 lines, `transfers.js` 327 lines, `webhooks.js` 327 lines) mixed HTTP parsing, validation, DB queries, and email rendering.
- **Decision:** Enforce strict one-way dependency flow:
  `routes/` → `middleware/` & `controllers/` → `services/` → `models/` & `config/` & `utils/`.
  - Routes declare paths, rate limiters, auth guards, and validation middleware only.
  - Controllers map HTTP inputs/outputs and call services.
  - Services contain domain logic, transactions, state machines, and gateway adapters.
  - Target cap: **≤300 lines per backend file**.
- **Consequences:** Pure services are fast to unit/mutation test; files stay readable and reviewable.
