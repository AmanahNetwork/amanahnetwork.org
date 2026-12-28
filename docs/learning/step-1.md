# Step 1 Learning Questions (Answer Yourself — Do Not Fill In Here)

1. Why did we keep the backend runtime dependencies in root `package.json` instead of deleting them right away, even though `knip` and humans see them as duplicated with `Amanah-backend/package.json`?
2. How did we prove `Amanah-backend/models/RateLimitRecord.js` was safe to delete, and why is "looks unused" never enough in a payments repo?
3. Look at the backend ESLint run: `0` errors and `60` warnings (mostly `complexity > 10`). Why did we set `complexity` to `warn` in Step 1 instead of immediately rewriting `transfers.js` (complexity `64`) and `adminAuth.js` (complexity `41`)?
4. Why does `scripts/check-licenses.mjs` allow `MPL-2.0` (`lightningcss`) while blocking `GPL`/`AGPL` when turning this repo into a commercial white-label product?
5. What happens in `.github/workflows/ci.yml` when someone opens a PR with a commit message like `"fixed stuff"` instead of `"fix(cors): allow PATCH preflight"`?
