# Frontend (`amanah-frontend`)

React 19 + Vite 8 + Tailwind CSS v4 SPA with TanStack Query, route-level lazy loading, `orgConfig` white-label theming/copy, and double-submit `X-CSRF-Token` integration.

## Structure
- `src/config/` — white-label configuration (`org.profile.json`, `org.profile.example.json`, `orgConfig.js`).
- `src/context/AuthContext.jsx` — cookie-backed session state + in-memory secret-gate tracking.
- `src/components/` — shared layout, guards (`GovernanceGuard.jsx`, `AdminGuard.jsx`), error boundary, cookie consent, transfer UI.
- `src/features/public/` — public marketing, donate, aid request, contact, legal draft pages.
- `src/features/admin/` — agent login, enrollment, and governance dashboard (adaptive 5s polling).
- `src/utils/` — CSRF token helper (`csrf.js`), logout helper (`authLogout.js`), validation.
- `src/test/` — Vitest + React Testing Library unit/guard tests.

## Common Commands
```bash
npm run dev         # local Vite dev server (http://localhost:5173)
npm run lint        # ESLint (flat config + eslint-plugin-security)
npm test            # Vitest unit tests
npm run build       # production bundle to dist/
npm run test:e2e    # Playwright specs (../e2e/critical-flows.spec.js)
```

## Notes
- Never store JWTs or governance keys in `localStorage`; HttpOnly cookies remain the source of truth.
- `src/api.js` automatically attaches `X-CSRF-Token` on all mutating requests.
