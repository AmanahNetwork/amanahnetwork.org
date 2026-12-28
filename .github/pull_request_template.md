## Summary
- What changed and why?

## Quality Gates Checklist
- [ ] Conventional Commit title (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`, `ci:`)
- [ ] Tests added/updated **before** changing payment, ledger, transfer, webhook, or auth logic
- [ ] `npm run lint`, `npm run format:check`, tests, and build pass locally
- [ ] No real secrets, `.env` values, or hardcoded org domains/names added
- [ ] Behavior changes behind an env flag with rollback note (if applicable)

## Risk & Rollback
- **Risk:**
- **Rollback:** `git revert <sha>` or Vercel Instant Rollback

## Legal / Compliance Impact
- [ ] None
- [ ] `FLAG FOR LAWYER` (explain below)
