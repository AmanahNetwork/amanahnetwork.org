# Step 0 Learning Questions (Answer Yourself — Do Not Fill In Here)

1. In `Amanah-backend/api/server.js`, why does omitting `PATCH` from the CORS `methods` array break `PATCH /api/admin/privacy/requests/:id` in a cross-origin browser even though the Express route itself is registered and tested?
2. Because `vercel.json` rewrites `/api(.*)` to the same origin as the frontend, what changes when production cookies switch from `SameSite=None` to `SameSite=Lax`, and what browser scenario (if any) would break?
3. Why is storing donation and ledger amounts as floating-point major units (e.g. `100.50` INR as JS `Number`) risky compared to integer minor units (e.g. `10050` paise), even when helper functions call `Math.round(n * 100) / 100`?
4. Look at our Step 0 coverage output: `50.54%` overall, while `reconciliationService.js` is `100%` and `adminController.js` is `14.31%`. Why can a repo pass a `45%` global line-coverage gate while still leaving its most sensitive code largely untested?
5. Why should `GET /api/ready` verify required unique indexes (not just `mongoose.connection.readyState === 1`) before reporting `200 ready: true` for a payments backend?
