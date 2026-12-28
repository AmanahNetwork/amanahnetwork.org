# ADR 0004 — Integer Minor-Units Money Migration Plan

- **Status:** Proposed (2026-12-28 — requires approved production maintenance window)
- **Context:** `Donation.amount`, `Ledger.amount`, `TreasuryReserve.balance`, `TransferAid.amount`, and `AidRequest.amountRequested` currently store JS `Number` major units (INR, allowing decimals like `100.50`).
- **Decision:** Introduce parallel integer fields (`amountMinor`, `balanceMinor` in paise/cents) via a 3-phase expand/contract `migrate-mongo` rollout rather than mutating live numbers in place:
  1. **Expand:** Add optional `amountMinor` / `balanceMinor` fields; dual-write `Math.round(amount * 100)` alongside legacy fields behind `USE_MINOR_UNITS=false`.
  2. **Backfill & verify:** Run `migrate-mongo up` backfill script; assert `sum(Ledger.amountMinor) === TreasuryReserve.balanceMinor` across every document.
  3. **Contract:** Flip `USE_MINOR_UNITS=true`, switch API/UI conversions to boundary formatters, and deprecate float fields after one billing cycle.
- **Why not convert immediately:** Changing existing live fields in place without a dual-write window breaks rollback and risks corrupting production ledger totals.
