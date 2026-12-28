# Step 6 Privacy & Product Evidence (Gates 8, 21)

- **Date:** 2026-12-28
- **Branch:** `quality/step-6-privacy-product` (stacked on Step 5 → Step 4 → Step 3 → Step 2 → Step 1 → `main` @ `d6bbc42`)

## Command Outputs Verified
| Check | Result | Notes |
| :--- | :--- | :--- |
| `npm run branding-check` | **PASS (`BRAND_EXIT=0`)** | Zero hardcoded org names or domains in runtime backend/frontend/HTML code; wired into CI. |
| `npm run validate-org` | **PASS (`ORG_EXIT=0`)** | Validated `org.profile.json` and `org.profile.example.json` (`EX_EXIT=0`); wired into CI. |
| `moneyFlows.db.test.js` | **PASS (`7/7`, `7.75s`)** | Caught & fixed duplicate `createdAt` index on `DeadLetterJob.js`; verified `dueAt` & `sla.overdueCount`. |

## Deliverables Added
- **Gate 8 (Privacy — DPDP):**
  - Automated TTL retention indexes on `DeadLetterJob` (`90d`), `ReconciliationRun` (`365d` — `FLAG FOR LAWYER`), and `ConsentRecord` (`3y` via `retentionExpiresAt` — `FLAG FOR LAWYER`).
  - `PrivacyRequest` SLA tracking (`dueAt` default 30d — `FLAG FOR LAWYER`) + `sla.overdueCount` returned by `GET /api/admin/privacy/requests`.
  - Tabletop breach-response drill documented in `docs/BREACH_DRILL_2026-12-28.md`.
- **Gate 21 (Productization):**
  - `scripts/check-hardcoded-branding.mjs` CI gate blocking org name/domain leaks in runtime code.
  - `scripts/validate-org-profile.mjs` validating white-label JSON profiles before build/deploy.
  - Offboarding export verified in `authAndAdmin.db.test.js` (masked bank account, zero password/TOTP leaks) and `restore-drill.mjs` (`secretLeakCheck=PASS`, `piiMaskCheck=PASS`).

## Remaining Human / Legal Actions (`FLAG FOR LAWYER`)
- Confirm statutory retention windows for `ConsentRecord`, `ReconciliationRun`, `Donation`, `Ledger`, and `AuditLog` pseudonymization.
- Confirm DPDP rights-request SLA deadline and Data Protection Board breach-notification rules.
- Replace placeholder phone/office address in `org.profile.json` and finalize `DRAFT_FOR_LAWYER` Terms/Privacy pages.
