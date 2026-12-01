# Engineering Workflow and Delivery Discipline

- **Strategy-first approval and GitHub Issue tracking:** Never jump straight into modifying code on non-trivial requests (new features, root-cause bugfixes, refactors, multi-file changes, or UI/API/DB updates) or during discussion, auditing, and strategy sessions. First present a concise plan (root cause or goal, approach, affected files, and verification steps; use `/strategy-handoff-breakdown` for large parallelizable work) and wait for explicit user approval. Once approved, for repositories with a GitHub `origin`, create or link a GitHub Issue (`gh issue create` with relevant labels, assignee, and milestone/project when available) before implementing, reference `Refs #N` in commits, and include `Closes #N` in the PR to `staging`. Only trivial, low-risk edits (typos or minor 1-2 file tweaks with unambiguous instructions) may proceed directly on a feature branch without a GitHub Issue unless requested.
- **Research before settling:** When facing technical constraints, library limitations, or awkward UX behavior, consult official documentation and established patterns before accepting suboptimal defaults or workarounds.
- **Branch and release governance:** Treat `staging` as the integration branch and work on feature branches for non-trivial changes. Never push or merge directly to `main`; production releases go through a Pull Request from `staging` to `main` after all CI checks pass. Delete merged local and remote feature branches once landed.
- **Commit hygiene and environment separation:** Group related changes into focused Conventional Commits (`feat:`, `fix:`, `perf:`, `refactor:`, `chore:`, `docs:`, `test:`, or `feat!:` / `BREAKING CHANGE:` for breaking changes). Never lump unrelated topics (e.g., `docs` + `feat` + `chore`) into a single bulk `git add -A` commit—stage files explicitly per logical unit. Never commit secrets, tokens, passwords, or environment credentials. Keep environment variable templates, resources, and secrets cleanly separated per mode (`local + docker`, `local + remote`, `staging`, `production`) with usage comments.
- **App versioning and releases:** Follow locked monorepo SemVer (`v0.x.y` pre-launch, `v1.0.0` at production go-live) automated via `release-please` on `main`. Never manually edit `CHANGELOG.md` or manually bump `package.json` versions when `release-please` manages releases—rely on accurate Conventional Commits so Release PRs, Git tags, and GitHub Releases stay accurate. Surface the active app version in health/build metadata for traceability.
- **Tooling alignment:** Respect each repository's established runtime, package manager, formatter, and linters without introducing conflicting tooling or duplicating global skills/plugins into the repository.
- **Infrastructure access:** Prefer designated project MCP servers before falling back to CLI profiles, and never run unprofiled mutating cloud CLI commands.
- **Live staging development and test isolation:** Build and verify new CRUD features directly against the live staging environment rather than isolated mock APIs so production adaptation stays seamless, then clean up any test records created during verification. Keep automated unit and CI test suites isolated from remote databases.
- **Multi-file coordination:** For large features or cross-cutting refactors, break the work into conflict-free parallel tasks with disjoint file ownership before executing.
- **Mandatory quality gate:** Before committing or opening a PR, ensure formatting, linting (including CSS/utility class checks when configured), typechecking, tests, and builds all pass cleanly.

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
- For product-facing interface text, also follow `product-copy.md` alongside these style rules.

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
