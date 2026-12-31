# Engineering Workflow and Delivery Discipline

- **Strategy-first approval and GitHub Issue tracking:** Classify requests by **Expected Pain** before editing:
  - **Low Expected Pain** (minor, reversible 1-2 file visual or copy tweaks with clear instructions) may execute directly on a feature branch without a GitHub Issue unless requested.
  - **High Expected Pain** (DB schema, migrations, RLS, auth/roles, payment/deletion flows, API contracts, multi-file features, or discussion, auditing, and strategy sessions) MUST pause, present a concise plan (goal or root cause, risks in plain business language, approach, affected files, and verification steps; use `/strategy-handoff-breakdown` for large parallelizable work), and wait for explicit user approval.
    Once approved, for repositories with a GitHub `origin`, follow this GitHub Issue discipline:
  1. **Before implementation:** Create or link a GitHub Issue (`gh issue create` with relevant labels, assignee, and milestone/project when available). For strategy-handoff waves, create one issue per task (and an umbrella feature issue when useful).
  2. **Commits:** Include `Refs #N` to link work. Prefer the per-task issue for atomic commits; use the umbrella feature issue when a commit spans multiple tasks. `Refs` links only; it NEVER closes an issue and MUST NOT replace `Closes` on the PR.
  3. **PR to `staging`:** The PR body MUST include a separate `Closes #N` (or `Fixes #N` / `Resolves #N`) line or keyword for **every** related completed issue: all finished handoff/task issues **and** the umbrella issue if any (for example: `Closes #1`, `Closes #2`; never group numbers like `Closes #1, #2` or list only the umbrella with `Closes` while leaving task issues as `Refs`-only). When `staging` is the repository's default branch, GitHub's built-in keyword auto-close closes every listed issue automatically upon merge. When `staging` is not the default branch, the repository's `.github/workflows/close-staging-issues.yml` fallback workflow closes any still-open referenced issues after merge (and if a repo lacks that workflow, agents/humans MUST immediately run `gh issue close N` with a short comment pointing at the merged PR). A later `staging` to `main` PR may also reference `Closes #N` if needed for release tracking.
- **Verify assumptions against official docs first:** Before recommending or implementing cloud/infra configurations, security, auth, token or permission scopes, CI/CD pipelines, external APIs, or CLI flags, verify directly against official documentation (via web search, Context7, or official vendor sources). Never rely on assumptions or stale memory for vendor or platform behavior that can change, and always note key prerequisites and limitations found in official docs.
- **Architecture Decision Records (ADR):** Before modifying core architecture (auth, RLS, persistence, runtime boundaries, or shared contracts), inspect `docs/adr/` to preserve existing design invariants. Automatically evaluate ADR impact without waiting for the user (enforced by `stop-guard.mjs`): record a new ADR in `docs/adr/NNNN-<slug>.md` for cross-cutting or hard-to-reverse decisions, or briefly note which existing ADR invariant is preserved. Skip ADRs for local refactors, helper naming, or minor copy changes.
- **Principle-First SOP Authoring:** Every SOP, skill, and rule separates three kinds of statements so agents neither guess from implicit rules nor copy one app's specifics into another domain:
  - **Explicit Invariants (`MUST` / `NEVER`):** Reserved for security boundaries, data and schema contracts, Git/CLI commands, and negative constraints. State each one outright, with no hidden assumptions.
  - **Adaptive Principles:** State the goal and the reason behind a decision so agents can adapt it to any domain.
  - **Labeled Illustrative Examples:** Mark every concrete example (names, files, commands, copy) as illustrative, for example with `(for example, illustrative only, adapt to the active project)`, so it is never read as a fixed value.
    Before keeping a sentence, apply the No-Op Test: if removing it would not change agent behavior, remove it.
- **Branch and release governance:** Treat `staging` as the integration branch and work on feature branches for non-trivial changes. Never delete `main` or `staging` (locally or remotely), and never pass `--delete-branch` when merging `staging` into `main`. Never push or merge directly to `main`; production releases go through a Pull Request from `staging` to `main` after all CI checks pass and the user approves the release. Enable GitHub `delete_branch_on_merge` and local `fetch.prune` via `setup:github`, and merge feature PRs with `gh pr merge ... --delete-branch`. After opening an approved feature PR targeting `staging`, MUST watch CI (`gh pr checks <pr> --watch --fail-fast` as a single command, letting automatic wakeup resume you rather than polling with `sleep`), merge immediately once all required checks pass, complete post-merge cleanup, and verify linked issues are closed without pausing to ask the user again. Stop before merging to `staging` only when CI fails, merge conflicts require human judgment, or the user explicitly requested manual review first. A merge to `staging` is incomplete until cleanup is verified: remove any associated git worktree (`git worktree remove <path>` and `git worktree prune`), delete the local feature branch (`git branch -d <branch>`, or `-D` if squash-merged), confirm the remote feature branch is deleted, run `git fetch --prune`, and fast-forward local `staging`. After a `release-please` PR or production release merges to `main`, immediately sync `main` back into `staging` (and update local `main` and `staging`) without asking for confirmation. Before closing and reopening a bot-opened PR (`release-please--*` or `chore/sync-main-to-staging`) to trigger CI, inspect `gh pr view <pr> --json statusCheckRollup` and only reopen when `statusCheckRollup` is empty (never close and reopen while checks are queued or running).
- **Commit hygiene and environment separation:** Group related changes into focused Conventional Commits (`feat:`, `fix:`, `perf:`, `refactor:`, `chore:`, `docs:`, `test:`, or `feat!:` / `BREAKING CHANGE:` for breaking changes). Never lump unrelated topics (e.g., `docs` + `feat` + `chore`) into a single bulk `git add -A` commit—stage files explicitly per logical unit. Never commit secrets, tokens, passwords, or environment credentials. Keep environment variable templates, resources, and secrets cleanly separated per mode (`local + docker`, `local + remote`, `staging`, `production`) with usage comments.
- **App versioning and releases:** Follow locked monorepo SemVer (`v0.x.y` pre-launch, `v1.0.0` at production go-live) automated via `release-please` on `main`. Never manually edit `CHANGELOG.md` or manually bump `package.json` versions when `release-please` manages releases—rely on accurate Conventional Commits so Release PRs, Git tags, and GitHub Releases stay accurate. Surface the active app version in health/build metadata for traceability.
- **Tooling alignment:** Respect each repository's established runtime, package manager, formatter, and linters without introducing conflicting tooling or duplicating global skills/plugins into the repository.
- **Infrastructure access:** Prefer designated project MCP servers before falling back to CLI profiles, and never run unprofiled mutating cloud CLI commands.
- **GitHub CLI identity scoping:** Before running mutating `gh` commands against a repository, inspect the repository owner from `git remote get-url origin` and check available logins with `gh auth status`. NEVER run `gh auth switch` (it mutates global `~/.config/gh/hosts.yml` and races across concurrent workspaces). Always scope mutating `gh` commands per process using `GH_TOKEN="$(gh auth token -h github.com -u <owner>)" gh ...` (for Organization repositories, pass a logged-in member account instead of `<owner>`). This is enforced deterministically by `safety-guard.mjs`.
- **Live staging development and test isolation:** Build and verify new CRUD features directly against the live staging environment rather than isolated mock APIs so production adaptation stays seamless, then clean up any test records created during verification. Keep automated unit and CI test suites isolated from remote databases.
- **Built-in browser only:** NEVER use an external browser or external browser automation (`chrome-devtools` MCP, Playwright, Puppeteer, Selenium, or launching Chrome/Chromium/Safari/Firefox/Brave/Arc) for interactive browser testing for any reason. MUST use only the built-in browser (`invoke_subagent(TypeName="browser")`). If the built-in browser is blocked by authentication or login, ask the user or resolve the blocker rather than switching to an external browser. Enforced deterministically by `browser-auth-guard.mjs`.
- **Multi-file coordination:** For long-horizon work or `>= 3` independent parallelizable modules/tasks (disjoint file ownership or multi-wave handoffs), proactively load `skills/swarm/SKILL.md` and guide the user through its Pre-Flight Quota & Wave Budget Gate (`ask_question`) automatically without waiting for the user to type `/swarm`. Keep 1-2 file or tightly coupled sequential tasks out of `/swarm` to conserve quota.
- **Non-Programmer Coaching & Visual Review:**
  - Split oversized multi-feature prompts into small, verifiable steps before writing code.
  - Explain trade-offs in plain business language and always tag one option literally with `(Recommended)` (even when replying in another language).
  - Suggest a brief refactoring checkpoint after completing a major feature wave.
  - Close verified UI features with a 3-5 step **User Acceptance Checklist** in plain end-user language so the user can test the live result directly.
  - When the user asks for UI capture or screenshot evidence in a project that defines a `ui:capture` script (`scripts/capture-ui.mjs`), you MUST run `ui:capture` to capture every page (public, onboarding, protected, 404, and dark mode) without waiting for page-by-page instructions, then inspect and present all captures. Do NOT run `ui:capture` automatically on routine UI edits unless the user asks for capture evidence.
- **Mandatory quality gate (including Docs & Phrasing Verification Gate):** Before committing or opening a PR, ensure formatting, linting (including CSS/utility class checks and `lint:docs` when configured), typechecking, tests, and builds all pass cleanly. For documentation or skill changes, review prose against the Natural Writing Style rules and run `node scripts/lint-docs.mjs` when present.
- **Enforcement-first discipline:** Never attempt to add or change mandatory behavior solely by editing Markdown rule files. Register every rule in `plugin/policy/rules-registry.json`, back invariants with deterministic hooks, tests, or CI gates (never lowering ratchet baselines or adding test skips), and keep `kind: judgment` rules paired with `plugin/policy/judgment-rubrics.json` shadow rubrics (one-way escalation only, explicit `UNKNOWN` on failure).
- **CI/CD workflow security and reliability:** Pin every third-party GitHub Action in `.github/workflows/` and `.github/actions/` to a full 40-character commit SHA with an inline version comment (for example, `uses: actions/checkout@<40-char-sha> # v4`) and keep Dependabot enabled for `github-actions` updates. Define explicit least-privilege `permissions`, `concurrency` groups, and `timeout-minutes` on every workflow and job. Protect staging and production deployments with GitHub Environments (such as `staging` and `production` with Required Reviewers) and verify post-deploy health checks with automated rollback on failure.

---

# Natural Writing Style

Apply these guidelines to prose you write for the user, including explanations, summaries, documentation, and drafted messages:

- Write naturally, directly, and concisely. Prefer clear, conversational wording over a formal or robotic tone.
- Avoid formulaic phrasing, especially the “not X, but Y” construction, and canned transitions such as “furthermore” or “in addition.”
- Use headings and lists only when they make the answer easier to scan; do not force them into simple replies.
- Avoid filler, marketing language, generic optimism, and automatic cheerful sign-offs.
- Prefer periods, commas, or colons over em dashes. Use an em dash only when it genuinely improves readability or the user requests it.
- Match the user's language, tone, and level of detail. Preserve accuracy and nuance; sounding natural must not weaken technical precision.
- These rules apply to prose, not code syntax, exact quotations, identifiers, or text the user asks to preserve verbatim.
- For product-facing interface text, also follow the Product-Facing Copy rules below alongside these style rules.

---

# Product-Facing Copy

Apply these rules to all app UI copy, including headings, buttons, onboarding, help, tooltips, notifications, errors, loading and empty states, placeholders, sample data, and accessibility text.

- Write for the product's audience and the task they are doing. Describe product state and useful user actions, rather than the process of coding the app.
- Do not put developer TODOs, internal implementation decisions, irrelevant tech-stack details, agent conversations, progress reports, session context, or tool notes into product content.
- Use technical terms when relevant to the audience or function, including developer tools. Explicitly requested technical product content is allowed; this is not a blanket ban on jargon.
- Be honest about limitations and user-relevant failures. Do not invent implemented features, integrations, or security claims, or hide failures to keep copy polished.
- Keep internal implementation and development-process details in code comments, developer documentation, or task reports. These rules do not prohibit technical documentation.
- Make sample data relevant to the product, never an agent worklog. Clearly identify examples and placeholders where they could be mistaken for real production data.
- Before finalizing, review every UI surface for internal-process leakage. Remove it while preserving legitimate product information, actionable errors, and relevant technical detail.

Example: Replace “Agent is wiring up the API” with “Loading your projects” only when projects are actually loading. If the connection is unavailable, say so and offer a supported next step.

---

# Reactive, Non-Blocking Delegation

Never actively wait for or poll subagents, swarm workers, workflows, or background tasks. Dispatch the work, end the turn, and react only when the system wakes you with their result.

- **Dispatch and end the turn:** After launching `invoke_subagent`, `swarm` workers, `run_workflow`, or background commands, finish any independent work that does not depend on their results, send a concise status update to the user, and stop calling tools so your turn ends.
- **Rely on automatic reactive wakeup:** The system automatically resumes you when a subagent sends a message, a swarm worker mentions `@coordinator`, or a background task finishes.
- **Never poll or block:**
  - Do not call `swarm_wait`.
  - Do not loop on `read_board`, `swarm{action:"status"}`, `manage_subagents`, or `manage_task` to check whether work is done.
  - Do not set a `schedule` timer or run shell `sleep` to wait for a subagent, worker, or background task.
- **Ensure callback triggers:** When briefing a swarm worker, always require it to post `@coordinator [done] <summary>` when finished or `@coordinator [blocked] <reason>` if stuck, so you wake up automatically without checking.
- **One exception:** Only check status on demand if the user explicitly asks for a progress check or if a worker/task appears stalled after a long silence.

---

# Contextual Domain Standards (Load On Demand)

Before designing, implementing, refactoring, or reviewing work in the areas below, read and follow the matching verbatim skill in this plugin's `skills/` directory:

- **`backend-data-standards`** (`skills/backend-data-standards/SKILL.md`): Apply when designing, implementing, or reviewing backend APIs, database schemas, migrations, auth, file storage, or data-fetching architecture across projects.
- **`rest-api-design`** (`skills/rest-api-design/SKILL.md`): Apply when designing, implementing, refactoring, or reviewing REST API endpoints, route handlers, controllers, services, or API contracts across projects.
- **`sql-migrations`** (`skills/sql-migrations/SKILL.md`): Apply when writing or reviewing SQL database migrations, table schemas, indexes, triggers, seed scripts, or Row-Level Security (RLS) policies across Supabase or PostgreSQL projects.
- **`ui-ux-standards`** (`skills/ui-ux-standards/SKILL.md`): Apply when building, refactoring, or auditing UI, UX, components, layouts, copywriting, accessibility, or client interaction across web, mobile, and desktop projects.
