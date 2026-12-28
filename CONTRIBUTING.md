# Contributing Guide

Thanks for contributing to this white-label aid and donation platform. Because it handles money and personal data, correctness and security beat speed.

## Clean-Machine Setup (Under 30 Minutes)
1. **Runtime:** Install Node.js `22` (see `.nvmrc`; Node `22–24` supported).
2. **Optional local services:** Run `docker compose up -d` for a local MongoDB 8 replica set (`rs0`) and Redis 7.
3. **Install dependencies:**
   ```bash
   npm ci
   npm --prefix Amanah-backend ci
   npm --prefix amanah-frontend ci
   ```
4. **Environment files:** Copy `Amanah-backend/.env.example` → `Amanah-backend/.env` and `amanah-frontend/.env.example` → `amanah-frontend/.env` using **test** keys only. Never commit `.env` files.
5. **Run verification:**
   ```bash
   npm run lint
   npm run format:check
   npm run license-check
   npm --prefix Amanah-backend test
   npm --prefix amanah-frontend test
   npm --prefix amanah-frontend run build
   ```

## Branching & Commit Rules
- **Never push directly to `main`.** Open a pull request from a short-lived branch (`feat/...`, `fix/...`, `chore/...`, `quality/...`).
- **Conventional Commits required** (enforced by `commitlint` in CI):
  - Examples: `feat(payments): ...`, `fix(cors): ...`, `docs(adr): ...`, `test(ledger): ...`
- Keep PRs small and single-purpose. Never force-push shared branches.
- Add tests **before** modifying payment, ledger, transfer, webhook, auth, or workflow logic.

## Recommended GitHub Branch Protection (`main`)
Configure in **GitHub → Settings → Branches → Branch protection rules**:
- Require a pull request before merging (at least 1 approval, dismiss stale approvals).
- Require review from Code Owners (`.github/CODEOWNERS`).
- Require status checks to pass (`Secret Scan`, `Backend`, `Frontend`, `Commitlint`, `Clean-Machine Setup`, `k6 Smoke`).
- Block force pushes and deletions.

## Security & Legal Rules
- Never paste real secrets, passwords, TOTP seeds, or raw donor/bank PII into commits, PRs, issues, or logs.
- Flag legal, tax, receipt, foreign-contribution (FCRA), or privacy-retention changes as `FLAG FOR LAWYER`.
