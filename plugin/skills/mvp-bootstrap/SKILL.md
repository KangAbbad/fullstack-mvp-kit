---
name: mvp-bootstrap
description: End-to-end orchestrator for bootstrapping a greenfield fullstack web MVP (SaaS, marketplace, portal, internal tool, or dashboard) inside the Antigravity harness. Inspects the active workspace to discover its stack and scripts, then guides discovery, app shell and layout choices, ERD/API/RBAC spec, visual direction and DESIGN.md, infrastructure setup, human-only checklists, /strategy-handoff-breakdown, /swarm parallel execution, and production release.
---

# MVP Bootstrap Workflow

Follow these five phases in order for greenfield applications. Detailed checklists live in [references/checklists.md](references/checklists.md).

## Explicit Invariants

- NEVER edit code in Phase 1 or skip phase gates without explicit user approval.
- NEVER print or collect secrets in chat; keep server credentials out of client env/bundles (`edit-guard.mjs`).
- NEVER mutate global CLI identity (`gh auth switch`); use per-process credentials (`safety-guard.mjs`).
- ALWAYS scan `docs/adr/` for the highest `NNNN` before creating new ADRs.
- ALWAYS declare new env keys in example files, typed loaders, and setup docs before Human-Only Checklists.
- ALWAYS end Phase 1 by recommending `/strategy-handoff-breakdown`.
- NEVER replace real UI interaction in built-in browser QA with scripted network calls (`browser-auth-guard.mjs`).

## Adaptive Principles

- **Discover before assuming.** Inspect `package.json`, lockfiles, `.env.example`, docs, ADRs, and configs first, then confirm the stack summary.
- Choose app shell and ergonomics from each role's primary device, never from template defaults.
- Verify vendor behavior against official docs before writing setup steps.

## Phases

1. **Discovery and Specification (no code edits):** Confirm scope, per-role device ergonomics, routing/shell, explicit onboarding, and `DESIGN.md`. Put business summary + `generative_ui` visual in chat; write ADRs, ERD, contracts, and API specs to `docs/`.
2. **Infrastructure and Human-Only Gate #1:** Prefer existing repo setup scripts. Map env vars cleanly to server vs client files. Present Human-Only Checklist items per [references/checklists.md](references/checklists.md), apply baseline migrations to staging, and verify storage buckets.
3. **Task Breakdown (`/strategy-handoff-breakdown`):** Split into atomic, wave-ordered task files with disjoint file ownership. Freeze shared contracts in Wave 1. Run the conflict audit, commit `docs/handoff/...`, and create GitHub Issues when `origin` and `gh` are ready.
4. **Parallel Implementation and Live Verification (`/swarm`):** Run `/swarm` pre-flight gate in an isolated worktree branched from `staging`. Enforce `/code-standard`, `/backend-data-standards`, `antislop`, and the project's full quality gate plus fresh DB migration. Verify live flows end-to-end in the built-in browser yourself and report concrete verified results (or honest blockers) without assigning manual checklists to the user.
5. **Production Release and Human-Only Gate #2:** Promote `staging` to `main` via PR after CI passes, present the production Human-Only Checklist from [references/checklists.md](references/checklists.md), and verify production login.
