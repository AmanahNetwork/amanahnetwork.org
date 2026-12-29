# Step 3 (v2) — Learning Questions

> Answer these yourself in the PR or below each question. Do not fill in with AI answers.

1. Why must `consumeDonorVerificationToken` delete the `jti` record *atomically* with `findOneAndDelete` instead of calling `findOne` and then `deleteOne`?
2. Why does `GET /api/payment/order-status/:orderId` intentionally omit `donorEmail`, `donorName`, and `mobileNumber` from its response?
3. What problem does saving a `PENDING` donation with `paymentId: "pending:<orderId>"` solve if a donor pays on Razorpay and closes the browser tab before `/api/payment/verify` runs?
4. Why does `fieldEncryption.js` keep decrypting `enc:v1:` records even after `PII_ENCRYPTION_ACTIVE_KID` switches new writes to `enc:v2:<kid>:`?
5. Why should you run `scripts/verify-minor-units.mjs` *before* setting `USE_MINOR_UNITS=true` in production?
