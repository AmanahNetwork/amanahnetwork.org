# Step 2 Learning Questions (Answer Yourself — Do Not Fill In Here)

1. Our chaos test caught a real bug in `services/ledgerService.js` where catching `11000` and running `findOne()` inside an active MongoDB transaction threw error code `251`. Why does MongoDB forbid more reads inside a transaction once a duplicate-key error happens?
2. Why did we test `PATCH /api/admin/privacy/requests/:id`, `GET /api/admin/reserve`, and `GET <SECRET_TRANSFER_PATH>` across `ANON`, `AGENT`, `ADMIN` (no step-up), and `ADMIN` (+step-up) in one matrix instead of just checking `401` when logged out?
3. When we dropped `donations.paymentId`'s unique index in `authAndAdmin.db.test.js`, `/api/ready` immediately switched from `200` to `503`. What disaster could happen in production if `/api/ready` only checked `mongoose.connection.readyState === 1`?
4. Why did Stryker mutation testing take ~80 minutes when configured with `invariantsAndChaos.test.js`, and why should mutation tests run against fast pure unit tests instead of database-booting integration tests?
5. In `tests/moneyFlows.db.test.js`, why did we send the exact same `Idempotency-Key` twice on `/api/admin/secure-aid-fund-transfer` AND also test an out-of-order `refund.processed` webhook larger than the reserve balance?
