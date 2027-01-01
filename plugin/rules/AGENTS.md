# Engineering Workflow and Delivery Discipline

This file is a thin pointer index synced with `plugin/policy/rules-registry.json`. Hard invariants are enforced deterministically by hooks (`edit-guard.mjs`, `safety-guard.mjs`, `stop-guard.mjs`, `swarm-guard.mjs`, `browser-auth-guard.mjs`, `discipline-guard.mjs`) and CI gates.

- **Strategy-first approval and GitHub Issue tracking:** Classify changes by Expected Pain. Low Expected Pain (1-2 file visual/copy tweaks) may run directly on a feature branch. High Expected Pain (DB, RLS, auth, payments, contracts, multi-file work) MUST pause for user approval, create/link a GitHub Issue, include `Refs #N` on commits, and put separate `Closes #N` lines for every completed issue on PRs to `staging`.
- **Verify assumptions against official docs first:** Confirm cloud, auth, token scopes, CI/CD, API, and CLI behavior against official vendor docs before recommending or implementing changes.
- **Architecture Decision Records (ADR):** Before modifying core architecture (auth, RLS, persistence, runtime, shared contracts), read `docs/adr/` first (`discipline-guard.mjs`) and record or reference ADR impact (`stop-guard.mjs`).
- **Principle-First SOP Authoring:** Separate Explicit Invariants (`MUST`/`NEVER`), Adaptive Principles, and labeled Illustrative Examples. Keep every rule and skill `.md` file at or below 8 KB (`8192` bytes).
- **Branch and release governance:** Treat `staging` as integration branch. Never delete `main`/`staging` or push directly to `main`. Feature PRs to `staging` watch CI (`gh pr checks <pr> --watch --fail-fast`), merge with `--delete-branch`, clean up worktrees/branches, sync `main` back to `staging` after releases, and check `statusCheckRollup` before reopening bot PRs. On requested production releases (`rilis ke prod` / release to prod), promote `staging` to `main` (without `--delete-branch`), inspect `release-please` and open `release-please--*` PRs, re-check transient `UNKNOWN` `mergeStateStatus`, auto-merge green conflict-free `release-please--*` PRs, verify the published tag/release, and merge any `chore/sync-main-to-staging` fallback PR (`stop-guard.mjs`). Stop to ask only on CI failure, merge conflict (`DIRTY`/`CONFLICTING`), or explicit manual-review opt-out.
- **Commit hygiene and environment separation:** Use focused Conventional Commits with explicit file staging (never `git add -A`/`.` or `--no-verify`). Never write plaintext secrets. Keep env vars separated per mode.
- **App versioning and releases:** SemVer is managed by `release-please` on `main`. Never manually edit `CHANGELOG.md` or bump versions while `release-please-config.json` exists.
- **Tooling alignment:** Reuse the repo's runtime, package manager, formatter, and linters without duplicating global skills into the repo.
- **Infrastructure access:** Prefer project MCP servers before CLI profiles; never run unprofiled mutating cloud CLI commands.
- **GitHub CLI identity scoping:** Inspect `origin` and `gh auth status` first. Never run `gh auth switch`; scope mutating `gh` calls per process with `GH_TOKEN="$(gh auth token -h github.com -u <owner>)" gh ...`.
- **Live staging development and test isolation:** Verify CRUD features against live staging and clean up test data; keep unit/CI suites isolated from remote databases.
- **Built-in browser only:** Use only `invoke_subagent(TypeName="browser")` for interactive browsing and external browser automation is blocked (Playwright, Puppeteer, Selenium). `chrome-devtools` MCP uses a 3-tier default-deny policy: read-only diagnostics allowed (Tier A), sensitive inspection requires approval (Tier B), navigation/interaction/scripting denied (Tier C) (`browser-auth-guard.mjs`).
- **Multi-file coordination:** For `>= 3` independent parallelizable modules or handoff waves, read `skills/swarm/SKILL.md`, check live models/quota, and propose `/swarm` via `ask_question` (`discipline-guard.mjs`).
- **Non-Programmer Coaching & Visual Review:** Put `(Recommended)` first on every `ask_question`. Break oversized prompts into verifiable steps, verify UI changes yourself (tests/build/lint/`ui:capture` or built-in `/browser`) instead of assigning manual User Acceptance Checklists to the user, and when visual verification is needed (visible UI/layout changes or user-requested screenshot/video evidence), add a visual capture step (screenshot or short video via `ui:capture` or built-in `/browser`) after tests/evals/mutation checks (skip for non-visual backend, hook, CLI, or docs work).
- **Mandatory quality gate (including Docs & Phrasing Verification Gate):** Run format, lint, `lint:docs`, typecheck, tests, and build before committing or opening PRs. Verify every latest command exits 0 before claiming zero errors (`stop-guard.mjs`).
- **Enforcement-first discipline:** Never change mandatory behavior using `.md` edits alone. Register rules in `plugin/policy/rules-registry.json`, back invariants with hooks/tests/CI (zero test skips, zero baseline weakening), and pair `kind: judgment` rules with `plugin/policy/judgment-rubrics.json`.
- **CI/CD workflow security and reliability:** Pin third-party GitHub Actions to 40-char SHAs with `# vX` comments, set explicit `permissions`/`concurrency`/`timeout-minutes`, and protect staging/prod deploys with GitHub Environments.

---

# Natural Writing Style

Write directly and concisely in the user's language. Avoid formulaic phrasing ("not X, but Y"), filler, marketing tone, and em dashes. Preserve technical precision and clickable `file://` links.

---

# Product-Facing Copy

Write UI copy for the end user's task. Keep developer TODOs, agent worklogs, mock data, and internal process notes out of product surfaces (`edit-guard.mjs`). Be honest about failures and limitations.

---

# Reactive, Non-Blocking Delegation

Dispatch subagents, swarm workers, workflows, or background commands and end the turn to wake reactively. Never call `swarm_wait`, shell `sleep` polling, one-shot polling timers, or repeated `read_board`/`manage_*` loops (`safety-guard.mjs`, `swarm-guard.mjs`, `discipline-guard.mjs`).

---

# Contextual Domain Standards (Load On Demand)

- `skills/backend-data-standards/SKILL.md`: APIs, schemas, auth, storage, pagination.
- `skills/rest-api-design/SKILL.md`: REST endpoints, DTOs, error contracts.
- `skills/sql-migrations/SKILL.md`: SQL migrations, enums, RLS, expand-and-contract.
- `skills/ui-ux-standards/SKILL.md`: UI/UX, accessibility, motion gate, tactile craft.
