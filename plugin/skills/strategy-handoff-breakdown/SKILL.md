---
name: strategy-handoff-breakdown
description: >-
  Use this skill when the user wants to break down an implementation strategy
  or technical plan into the smallest atomic, parallelizable "puzzle-level"
  individual task files and save them as handoff documentation under
  `docs/handoff/{YYYYMMDD}-{title}`.
---

# Strategy Handoff Breakdown

Break down an agreed implementation strategy into atomic, self-contained task
files so multiple developers or agents can execute them in parallel with minimal
coordination overhead.

## Explicit Invariants

- NEVER assign the same file to two tasks in one parallel wave.
- NEVER commit, push, or create GitHub Issues before the Cross-Task Conflict &
  Semantic Audit passes.
- ALWAYS write `ADR Impact Assessment`, `Official Docs Verified`, and
  `Cross-Task Conflict & Semantic Audit` sections in `00-overview.md`, in every
  project. `node scripts/lint-docs.mjs` enforces the first two for handoff
  folders dated `20261203` or later.
- ALWAYS give every task concrete verification or acceptance criteria.
- NEVER put secrets or tokens in handoff files or issue bodies.

## Adaptive Principles

- A task file must stand alone, so the implementer never needs the chat
  transcript.
- Fix shared contracts early so later tasks can run in parallel against them.
- Official documentation beats memory for vendor behavior. Record the URL and
  the verification date.
- Every example, path, name, or command in this skill and its templates is
  illustrative only. Adapt it to the active project.

## Output Location

Save all generated files inside the active workspace at:

```text
docs/handoff/{YYYYMMDD}-{title}/
├── 00-overview.md
├── 01-{task-slug}.md
├── 02-{task-slug}.md
└── ...
```

- `{YYYYMMDD}`: Current local date (for example, illustrative: `20261125`).
- `{title}`: Short lowercase kebab-case slug summarizing the feature or
  initiative (for example, illustrative: `auth-refactor` or `invoice-export`).

## Workflow

### 1. Extract Scope and Boundaries

Review the strategy discussion and identify:

- End goal and architectural constraints.
- Shared contracts or interfaces (types, schemas, API shapes) that multiple
  tasks depend on.
- All files or modules that will be created or modified.
- ADR impact: inspect the project's ADR directory (for example, `docs/adr/`), scan for the highest
  existing `NNNN` number so any new ADR starts at `max + 1`, and decide whether
  a new ADR is needed. Verify related official documentation and record the URLs
  with verification dates.

### 2. Decompose to Puzzle-Level Tasks

Split the work into the smallest independent units ("puzzle pieces") that can
be implemented and verified on their own:

- **Single responsibility**: One task covers one cohesive change (a single
  component, endpoint, migration, utility, or test suite).
- **Parallel-safe file ownership**: Avoid assigning the same file to two tasks
  in the same parallel wave. If two changes must touch the same file, either
  merge them into one task or sequence them across waves.
- **Explicit contracts first**: Put shared types, schemas, or interface
  definitions into Wave 1 so downstream tasks can run in parallel against a
  stable contract.
- **Self-contained context**: Each task file must contain enough context that
  an implementer does not need to read the original chat transcript.

### 3. Group into Execution Waves

Organize tasks into waves:

- **Wave 1**: Tasks with no dependencies (can all start in parallel).
- **Wave 2+**: Tasks that depend on specific Wave 1 outputs (list exact task
  IDs in `Depends On`).

### 4. Write the Handoff Files

1. Create `00-overview.md` following [overview-template.md](./resources/overview-template.md).
2. Create one file per task (`01-{slug}.md`, `02-{slug}.md`, ...) following
   [task-template.md](./resources/task-template.md).

### 5. Verify Before Reporting

Run a **Cross-Task Conflict & Semantic Audit** over the generated handoff folder before committing, pushing, or creating GitHub Issues:

1. **File Ownership Matrix:** Confirm zero overlapping `Owned Files` within the same wave and zero circular dependencies between tasks.
2. **Semantic & Shared-Contract Impact:** Check whether any config, schema, placeholder, or environment change in one task affects scripts, helpers, or tests outside its `Owned Files`; if so, include those targets in the owning task or sequence them across waves.
3. **Validator, Guard & Intermediate-CI Safety:** Verify that new rules or checks are not bypassed by existing guards and do not break test suites or CI between waves.
4. **Downstream Audit/Integration Coverage:** Confirm that late-wave audit or integration tasks cover every new module, skill, or file introduced in earlier waves.

If any potential conflict or gap is found, fix `Owned Files`, wave ordering, or task steps before committing, pushing, or creating GitHub Issues.

Also confirm the baseline handoff checks:

- Every task from the strategy is accounted for in `00-overview.md`.
- Every task includes concrete verification or acceptance criteria.
- The required `00-overview.md` sections from Explicit Invariants are complete
  and non-empty.

### 6. Commit & Push Handoff, GitHub Issues Gate, & Isolated Worktree

Before starting implementation (`/swarm` or manual execution), guide the user to work with a **GitHub repository + GitHub Issues**:

1. **Proceed without re-confirming when `origin` and `gh` are ready:** once the
   handoff folder is created, immediately commit it and push to `staging`, and in
   parallel create all GitHub Issues (labels, milestone, assignee, project). Ask
   the user only when `origin` or `gh` is missing, or the target branch is not
   `staging`. Check the `origin` owner and `gh auth status` first, and scope
   every mutating `gh` command per process with
   `GH_TOKEN="$(gh auth token -h github.com -u <owner>)"` (for Organization
   repos, pass a logged-in member account; never run `gh auth switch`).
   - **Auto-sync:** when task content is revised, update the matching issue
     (`gh issue edit`). When tasks are added, create new issues
     (`gh issue create`). When tasks are removed, close their issues
     (`gh issue close`).
2. **If ready with GitHub (or `origin` already exists):**
   - Format the generated handoff files first (for example, illustrative: `npx prettier --write docs/handoff/{YYYYMMDD}-{title}/` or `<pm> run format` when Prettier is configured) so CI `format:check` never fails, then commit only `docs/handoff/{YYYYMMDD}-{title}/` on the confirmed branch (`docs(handoff): add {title} task breakdown`).
   - If `origin` is missing, guide the user (or create via `gh repo create` using SSH) to add the SSH remote and push `staging`.
   - Mirror the handoff tasks/waves into **GitHub Issues** (`gh issue create`)
     so commits can `Refs #<issue>` and PRs MUST list `Closes #<issue>` for
     **every** related completed issue—all finished task issues **and** the
     umbrella if any (`Refs` on commits NEVER replaces `Closes` on the PR; see
     `engineering-workflow` / `AGENTS.md` GitHub Issue discipline),
     **populating all GitHub Issue filters cleanly**:
     - **Labels (`--label`):** Create standard labels idempotently first (`gh label create ... --force`) covering **Wave**, **Area**, and **Kind** (for example, illustrative: `wave-1`, `api`, `type:task`; adapt the Area labels to the project's modules).
     - **Milestones (`--milestone`):** Create the target milestone first via `gh api repos/{owner}/{repo}/milestones` (for example, illustrative: `MVP v0.1.0`, or one per release or phase) and attach `--milestone "<title>"`.
     - **Assignees (`--assignee`):** Assign `--assignee "@me"` by default (or the user-specified GitHub login).
     - **Projects (`--project`):** Attach `--project "<title>"` when a GitHub Project exists and `gh` has the `project` scope. **Never leave the user hanging if `project` scope is missing:** guide them end-to-end:
       1. Ask them to run `gh auth refresh -s project` (complete the browser/device-code auth).
       2. Explicitly tell them what to do right after: reply in chat (for example, illustrative: _"sudah refresh scope project"_; match the user's language) so the agent automatically continues by checking or creating the GitHub Project (`gh project list --owner @me` / `gh project create --owner @me --title "<Project Name>"`), linking it to the repository (`gh project link <number> --owner @me --repo <owner>/<repo>`), adding all open handoff issues (`gh project item-add <number> --owner @me --url <issue-url>`), and verifying the **Projects** filter is populated.
     - **Types (`Feature`, `Task`, `Bug`):** When supported by the repository (GitHub Organization Issue Types), set `type` via `gh api -X PATCH repos/{owner}/{repo}/issues/{number} -f type="Task"` (or `"Feature"` / `"Bug"`); on personal repos where native Issue Types are unavailable, rely on the `type:*` labels above.
   - Recommend starting `/swarm` in an **isolated git worktree on a new feature branch** branched from `staging` (where each completed wave is verified, committed with `Refs #N`, pushed, and PR'd to `staging` with a body that MUST include a separate `Closes #N` for **every** related completed issue: all finished task issues **and** the umbrella if any; never `Closes #1, #2` or `Refs`-only for tasks with `Closes` only on the umbrella, then merged after CI passes). After each staging merge, verify every listed issue is closed (GitHub auto-closes when `staging` is the default branch, and `.github/workflows/close-staging-issues.yml` closes any remaining open ones as a fallback; otherwise run `gh issue close N` immediately).
3. **If the user confirms they are not ready to use a GitHub repo yet:**
   - Save and commit `docs/handoff/{YYYYMMDD}-{title}/` locally on the confirmed branch (`staging`).
   - Provide a complete, end-to-end copy-pasteable setup guide so they can connect later without guessing the next step:
     1. Create a GitHub repository (`https://github.com/new` or `gh repo create`).
     2. Authenticate GitHub CLI with SSH: `gh auth login` (choose **GitHub.com → SSH**).
     3. Add the SSH remote and push `staging`:
        ```bash
        git remote add origin git@github.com:<owner>/<repo>.git
        git push -u origin staging
        ```
     4. **Next action after pushing:** Reply in chat (for example, illustrative: _"repo GitHub sudah siap dan staging sudah di-push"_; match the user's language) so the agent automatically creates the GitHub Issues (with Labels, Milestones, Assignees, Projects, and Types) and prepares `/swarm` in an isolated git worktree branched from `staging`. (Or tell the agent if you prefer to proceed locally in a git worktree without GitHub Issues.)
