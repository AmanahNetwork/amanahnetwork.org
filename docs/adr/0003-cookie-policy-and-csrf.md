# ADR 0003 — Cookie `SameSite=Lax` + Double-Submit CSRF

- **Status:** Accepted (2026-12-28)
- **Context:** Production previously used `SameSite=None` even though `vercel.json` rewrites `/api(.*)` to the same origin as the SPA.
- **Decision:** Default `COOKIE_SAMESITE=lax` in production (`config/env.js`), keeping two-layer CSRF protection (`Origin`/`Referer`/`Sec-Fetch-Site` + constant-time `csrf_token` cookie vs `X-CSRF-Token` header in `middleware/csrf.js`).
- **Rollback:** Set `COOKIE_SAMESITE=none` in Vercel env vars if a customer deploys frontend and backend on different eTLD+1 domains.
