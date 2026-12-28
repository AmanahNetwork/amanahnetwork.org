# Step 3 Learning Questions (Answer Yourself — Do Not Fill In Here)

1. Why did we fix `services/ledgerService.js` by rethrowing `err` when `session.inTransaction()` is true, instead of swallowing `11000` and returning an existing `Ledger` row?
2. What does `COOKIE_SAMESITE` allow you to do instantly in Vercel if a white-label buyer ever deploys their frontend and backend on two completely different domains?
3. Why does `withRetryJitter` add random jitter on top of exponential backoff instead of retrying every failed request after an exact fixed delay like `200ms`?
4. Why did we write `ADR 0004` (expand → backfill → contract) for converting floats to integer minor units (paise/cents) instead of multiplying live MongoDB `amount` values by `100` in a single commit?
5. When `routes/jobs.js` catches an unexpected error during `/api/jobs/reconcile`, why do we persist a `DeadLetterJob` record instead of only calling `logger.error(...)`?
