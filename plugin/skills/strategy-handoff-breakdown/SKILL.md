---
name: strategy-handoff-breakdown
description: >-
  Use this skill when the user wants to break down an implementation strategy
  or technical plan into the smallest atomic, parallelizable "puzzle-level"
  individual task files and save them as handoff documentation under
  `docs/handoff/{YYYYMMDD}-{title}`.
---

# Strategy Handoff Breakdown

Break an agreed implementation strategy into atomic, self-contained task files under `docs/handoff/{YYYYMMDD}-{title}/`. GitHub Issue filter setup and offline onboarding steps live in [github-issues-guide.md](./resources/github-issues-guide.md).

## Explicit Invariants

- NEVER assign the same file to two tasks in one parallel wave.
- NEVER commit, push, or create GitHub Issues before the Cross-Task Conflict & Semantic Audit passes (`discipline-guard.mjs`).
- ALWAYS include non-empty `ADR Impact Assessment`, `Official Docs Verified`, and `Cross-Task Conflict & Semantic Audit` sections in `00-overview.md` (`scripts/lint-docs.mjs`).
- ALWAYS give every task concrete verification criteria; NEVER put secrets in handoff files or issues.

## Adaptive Principles

- **Parallel-safe file ownership:** Keep `Owned Files` disjoint within each wave.
- **Self-contained context:** Write each task so the implementer needs no chat transcript.
- Fix shared contracts in Wave 1 and verify vendor behavior against official docs (URL + date).

## Workflow

1. **Extract scope:** List end goal, shared contracts, affected files, highest existing ADR `NNNN` in `docs/adr/`, and verified official docs.
2. **Decompose to puzzle pieces:** One cohesive change per task, explicit Wave 1 contracts, disjoint file ownership.
3. **Group into waves:** Wave 1 has zero dependencies; Wave 2+ list exact `Depends On` IDs.
4. **Write files:** Generate `00-overview.md` from [overview-template.md](./resources/overview-template.md) and `01-{slug}.md`, `02-{slug}.md`, ... from [task-template.md](./resources/task-template.md).
5. **Cross-Task Conflict & Semantic Audit:** Verify zero overlapping `Owned Files` per wave, zero circular deps, cross-file contract/config impacts, guard/CI safety between waves, and downstream audit coverage. Fix any gaps before proceeding.
6. **Commit, GitHub Issues, and worktree:** Format handoff files, commit only `docs/handoff/{YYYYMMDD}-{title}/` on `staging`, push when `origin` and `gh` are ready, create labeled/milestoned/assigned issues per [github-issues-guide.md](./resources/github-issues-guide.md), and launch `/swarm` in an isolated worktree branched from `staging`.
