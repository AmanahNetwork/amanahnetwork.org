# CSRF Review — Cookie-Based Authentication

## Current Controls
1. **Production Cookie Attributes (`config/env.js`):**
   - `httpOnly: true` (blocks JS access)
   - `secure: true` in production (HTTPS only)
   - `sameSite: 'none'` in production (required only if frontend & backend are on different domains; **should be tightened to `'lax'` whenever frontend and backend share one Vercel domain**)
2. **Fail-Closed CORS (`api/server.js`):**
   - Only `CLIENT_URL`, `APP_URL`, and `ALLOWED_ORIGIN_DOMAINS` receive `Access-Control-Allow-Origin` with `credentials: true`.
3. **JSON Content-Type & Custom Headers:**
   - All mutation endpoints expect `application/json` (not HTML form-encoded bodies), preventing simple form-POST CSRF without CORS preflight.
4. **Short-Lived Step-Up MFA (`stepUpToken`):**
   - Sensitive admin operations require a 10-minute `stepUpToken` cookie bound to `sub === user._id` plus `vault_step_up` purpose.

## Recommendations Before Enterprise Sign-Off
1. Switch `sameSite` in production to **`'lax'`** (or `'strict'` if no cross-site links need to open authenticated routes) for single-domain deployments — add an env flag `COOKIE_SAME_SITE=lax` so multi-domain deployments can opt back into `'none'`.
2. Add an explicit **Origin / Fetch-Metadata check** (`Sec-Fetch-Site: cross-site` or `Origin` mismatch) on state-changing routes (`/api/admin/*`, `/api/auth/logout`, `<SECRET_TRANSFER_PATH>`) as defense-in-depth against browser edge cases.
