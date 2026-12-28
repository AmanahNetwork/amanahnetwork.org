# Step 7 Docs & Exam Evidence (Gates 19, 22)

- **Date:** 2026-12-28
- **Branch:** `quality/step-7-docs-exam` (stacked on Steps 1–6 → `main` @ `d6bbc42`)

## Command Outputs Verified
| Check | Result | Notes |
| :--- | :--- | :--- |
| `npm run link-check` | **PASS (`LINK_EXIT=0`)** | **`27` relative links verified across `41` markdown files**; wired into CI. |

## Deliverables Added
- **Gate 19 (Documentation):** Rewrote root [README.md](../../README.md) with live URL (`https://www.amanahnetwork.in`), Mermaid architecture diagram, doc index (ADRs, ASVS L2 map, OpenAPI 3.1, runbooks, breach drill, SLOs, buyer pack), and `<30 min` clean-machine verification commands. Removed stale references to deleted `User.js` / `RateLimitRecord.js`.
- **Gate 22 (Owner understanding):** Added 30-question system-wide oral exam (**without answers**) in `docs/learning/oral-exam-30.md` + `docs/learning/step-7.md`. All learning files (`step-0.md` through `step-7.md` + `oral-exam-30.md`) remain blank for the owner to complete.

## Remaining Human-Only Actions
- Capture live UI screenshots under `docs/assets/` after finalizing customer branding.
- Owner completes `docs/learning/step-0..7.md` and `docs/learning/oral-exam-30.md` (verbal/written self-assessment).
