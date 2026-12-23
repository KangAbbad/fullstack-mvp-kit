---
trigger: always_on
description: Always use Fullstack MVP Kit swarm capability-tier model routing and explicit model selection instead of built-in native_swarm defaults.
---

# Swarm Model Routing Policy

Whenever running a swarm (including when the user invokes `/swarm`), follow the Fullstack MVP Kit `skills/swarm/SKILL.md` rather than Antigravity's built-in `native_swarm` defaults:

- **Load the plugin skill first (MUST):** Read this plugin's `skills/swarm/SKILL.md` instead of the built-in `native_swarm/SKILL.md`.
- **Discover live models and quota before spawning (MUST):** Run `swarm{action:"models", all:true}`, `node <plugin-root>/scripts/check-swarm-models.mjs --json --live-models "<comma-separated-ids>"`, and `node <plugin-root>/scripts/check-swarm-quota.mjs --json` before spawning workers. Never hardcode model IDs or skip quota checks.
- **Always pass explicit `model` on every `swarm{action:"add"}` (MUST):** NEVER omit `model` (enforced deterministically by `hooks/swarm-guard.mjs`). Never guess a live model family's class from its codename alone; resolve classes using `check-swarm-models.mjs` (which uses a self-invalidating local cache backed by `releases.json` content hash + `models.md`, and refreshes only on new live model families or TTL expiry before falling back to `antigravity-guide`). When two live models share the same tier and quota pool, prefer `recommended.tier2Workhorse` / `defaultExecutor` over `fallbackExecutors` rather than picking whichever older model appears in the offline guide. Route by **Capability Tier** (descending rank, highest to lightest: `Tier 1 > Tier 2 > Tier 3`), kept separate from the model's **thinking/effort level** (`Low` / `Medium` / `High` / `XHigh`):
  - **Tier 1 (Frontier / Flagship, `Low` / `Medium` thinking/effort by default):** irreversible architecture, DB+RLS, security, atomic transactions, complex multi-state UX, or escalating after Tier 2 gets stuck. **Requires explicit user approval** (enforced by `force_ask` in `hooks/swarm-guard.mjs`).
  - **Tier 2 (Standard Engineering, `High` / `XHigh` thinking/effort on workhorse family, or mid-tier partner model):** bounded multi-file implementation, API/UI CRUD, refactoring, `verifier`, and directed debugging.
  - **Tier 3 (Fast / Economy, `Low` / `Medium` thinking/effort on lightweight/fast family):** `monitor`, lookups, codebase search, docs, formatting, boilerplate, routine scoped edits, and simple unit tests. Heavy models (`high`, `xhigh`, or Tier 1 flagship) are blocked on `monitor` by `hooks/swarm-guard.mjs`.
- **Re-route on reuse (MUST):** Before assigning a new task of different complexity to a `waiting` worker, switch its model with `swarm{action:"model", ...}`.
- **Reactive coordinator (MUST):** NEVER call `swarm_wait` (blocked by `hooks/swarm-guard.mjs`). Brief workers, report each worker's live model, thinking/effort level, and Capability Tier to the user, and end your turn so the system wakes you automatically.
