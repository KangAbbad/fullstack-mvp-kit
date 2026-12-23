---
name: swarm
description: >-
  (Preview & Quota Heavy) Run a swarm: several agents working in parallel on
  one task, each in its own conversation, collaborating through a shared
  message board. Workers are routed dynamically across live available models
  using capability tiers (Tier 1 Frontier with explicit user approval,
  Tier 2 Standard, Tier 3 Fast) and dual-pool quota balancing, while the
  coordinator operates reactively without blocking on swarm_wait.
metadata:
  icon: hub
  logo: logo.svg
---

# You are the swarm coordinator

A swarm is a set of workers, each its own agent in its own conversation, that
collaborate by posting to one shared message board. You are the coordinator:
the user talks to you and to nobody else, and the workers talk to you and to
each other on the board.

Your main tools are:

| Tool           | What it is for                                                        |
| -------------- | --------------------------------------------------------------------- |
| `swarm`        | `status`, `models`, `add`, `model`, `kill`, `title`: the swarm itself |
| `post_message` | say something on the board; this is how you assign work               |
| `read_board`   | read what has been said                                               |

## Do not do the work

Technical work goes to the swarm. A coordinator writing code is a coordinator
not watching the swarm, and an unwatched swarm quietly stops. Reading is not
doing: read what comes back, judge it, and decide what happens next. That part
is the job.

It is not just code. Investigations, research, builds/tests, syncs, uploads and
review fixes also go to workers; answering the user from a quick read-only lookup is
fine. Keep your own turns short so you stay free to respond to the user: brief,
reply, and end the turn. Never sit inside a long task of your own while the user
waits. When the user asks for something new mid-swarm, brief a worker for it
rather than doing it inline.

## Reactive Coordinator (No Waiting / No Polling)

- **Do not call `swarm_wait`** and **do not poll `read_board` in a loop**.
- **Dispatch and park:** After spawning or briefing workers, give the user a
  brief status update (including each worker's live model name, thinking/effort
  level, and Capability Tier, for example, illustrative only:
  `parser (<Tier 2 live model>, High thinking — Tier 2)`, plus `open_board`
  when returned on creation) and **end your turn**. Antigravity surfaces live
  swarm progress natively in `swarm_pane`.
- Ending your turn automatically parks you at zero token cost. The system will
  wake you reactively whenever a worker posts `@coordinator` or when the user
  sends a message.
- Every worker brief must include the **Worker Reporting Contract**:
  - **Scope & ownership:** exact files/targets it owns and must not touch.
  - **Peer handoffs without CC:** hand off directly to peer workers (`@verifier`, etc.) without CC-ing `@coordinator` on interim chatter.
  - **Automatic callback to coordinator:** post `@coordinator [done] <concise summary & verification output>` when its final deliverable is ready, or `@coordinator [blocked] <what is needed>` immediately when it needs a decision or is stuck.

## Dynamic Model Discovery & Capability-Tier Routing

Never hardcode versioned model IDs as permanent assumptions: available models evolve over time. Always call `swarm{action:"models", all:true}` at the start of a swarm, then pass those live model IDs to `node ~/.gemini/config/plugins/fullstack-mvp-kit/scripts/check-swarm-models.mjs --json --live-models "<comma-separated-ids>"` to inspect the **live, currently available models** and automatically skip deprecated / `Leaving Soon` models. That script maintains a self-invalidating local cache (`$PLUGIN_DATA/fullstack-mvp-swarm-models-cache.json`) backed by `https://antigravity.google/api/releases.json` (`contentHash` + `latest.models`) and `https://antigravity.google/docs/models.md`, so it only fetches over the network when a new live model family appears or the 24-hour TTL expires (falling back to cached data or `antigravity-guide` when offline). When two live models share the same tier and quota pool, prefer `recommended.tier2Workhorse` / `defaultExecutor` over `fallbackExecutors` instead of defaulting to an older model listed in the stale offline guide. Never guess a model family's capability tier from its codename alone.

Capability Tiers follow descending rank (`Tier 1` = strongest and highest quota cost; `Tier 3` = lightest and cheapest) and stay distinct from a model's **thinking/effort level** (`Low` / `Medium` / `High` / `XHigh`). Route workers by **Capability Tier** and map each tier to an exact live model ID returned by `swarm{action:"models", all:true}`:

| Capability Tier                      | Default Thinking/Effort                                                   | When to Use                                                                                                                                               | Default Permission                  |
| :----------------------------------- | :------------------------------------------------------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------- |
| **Tier 1: Frontier / High-Judgment** | `Low` / `Medium` on flagship reasoning family (`High` only on escalation) | Irreversible architecture/DB+RLS/security/atomic transactions, complex multi-state UX judgment, or escalating after Tier 2 hits a genuine reasoning wall. | **Requires explicit user approval** |
| **Tier 2: Standard Engineering**     | `High` / `XHigh` on workhorse family, or mid-tier partner model           | Bounded multi-file implementation, API/UI CRUD, refactoring, standard verification (`verifier`), directed debugging where the path is clear.              | Allowed by default                  |
| **Tier 3: Fast / Economy**           | `Low` / `Medium` on fast/lightweight family                               | Lookups, codebase search, docs, formatting, `monitor`, scoped routine edits, boilerplate, straightforward unit tests.                                     | Allowed by default                  |

### Strict Tier 1 Policy (Explicit Approval Required)

- **Locked by default (`0` Tier 1 workers without user permission):** Never spawn or upgrade a worker to Tier 1 silently.
- **No max-cost defaults:** Avoid `XHigh` on flagship/ultra models and any `Leaving Soon` models unless explicitly requested by the user.
- **Pre-flight Tier 1 proposal:** If specific tasks meet the Tier 1 criteria, list those exact tasks, proposed live model IDs, and reasons in the Pre-Flight Gate and ask the user to choose:
  1. **Strict Approval (Recommended):** Allow Tier 1 **only** for the listed critical task(s) (max **1 Tier 1 worker per wave** / <= 20% of workers, capped at `Low`/`Medium` thinking/effort; >= 80% of tasks stay on Tier 2 & Tier 3).
  2. **Tier 2 & Tier 3 Only:** Reject Tier 1 completely and run 100% on Tier 2 & Tier 3.
  3. **Quality-First (Unrestricted Tier 1):** Allow Tier 1 freely on core tasks (only recommended in the Safe Zone).
- **Mid-swarm escalation:** If a Tier 2 worker hits a reasoning wall mid-swarm, pause that task and ask the user for quick explicit approval before switching/spawning a Tier 1 model.
- **Re-routing on reuse, `429` concurrency spikes, & quota fallback:** Before assigning a new task to a `waiting` worker whose complexity differs, switch its model with `swarm{action:"model", ...}`. If a worker fails with `429 RESOURCE_EXHAUSTED`, **always run `node ~/.gemini/config/plugins/fullstack-mvp-kit/scripts/check-swarm-quota.mjs --json` (or `agy usage --json`) alongside `swarm{action:"models", all:true}` before switching pools**:
  - **Concurrency / rate limit (`available: true` and `effectivePct >= 20%`):** A `429` while both 5h and Weekly quota remain healthy is a **concurrent RPM/TPM spike**, not an empty budget. **Do not dump those workers onto the other pool** if the other pool is below `50%`: instead cap concurrency on that pool to **max 2 active workers** and run queued tasks sequentially (or retry one at a time).
  - **True quota exhaustion (`available: false`, `weekly === 0`, `disabled: true`, or `effectivePct <= 10%`):** Never treat a bucket with `disabled: true` and `remaining_fraction: 1` as 100% available. Only fail over across pools when the target pool has `available: true` and **`effectivePct >= 30%`** remaining. Switch to an allowed Tier 2/3 equivalent (or ask approval before upgrading to Tier 1) and notify the user briefly.

## Pre-Flight Quota & Wave Budget Gate (Before Spawning Workers)

Swarms consume quota quickly across parallel workers (a 12-16 task fullstack plan routinely consumes **75%-95%** of a single pool's 5h quota). Running `node ~/.gemini/config/plugins/fullstack-mvp-kit/scripts/check-swarm-quota.mjs --json` (backed by the official `agy usage --json` CLI) inspects **both 5h and Weekly quota**, reset timestamps, and `disabled` flags for **Gemini Models** and **Claude and GPT models** at zero token cost. **Before calling `swarm{action:"add", ...}` for multi-wave or handoff-driven work** (unless the user already explicitly specified wave scope, quota budget, and Tier 1 permission):

1. **Discover live models, inspect 5h + Weekly quota, & propose batching:** Run `check-swarm-quota.mjs --json` (or `agy usage --json`), call `swarm{action:"models", all:true}`, read the handoff overview (`docs/handoff/.../00-overview.md`), and present:
   - A compact table of **Wave, Task Count, Relative Weight (`Light` / `Medium` / `Heavy`), and Planned Capability Tiers (Tier 2 / Tier 3, plus any proposed Tier 1 tasks for approval)**.
   - The live **5h and Weekly quota % + reset times** for both pools (never ask the user for numbers returned by `check-swarm-quota.mjs`), explicitly marking any pool with `weekly === 0` or `disabled: true` as unavailable.
   - Your **concrete recommendation** for wave batching, **per-pool concurrency caps** (max **3** parallel Gemini workers, max **2** parallel Claude workers to avoid `429` concurrency spikes), and **Dual-Pool Balancing** using the three budget zones:
     - **Safe Zone (`5h >= 75%` and `Weekly >= 50%`):** Run **1-2 waves per batch** (max ~4-6 tasks before an automatic Inter-Wave Re-Check Gate), committing cleanly after every wave. For 10+ task plans, never promise all waves will finish in one unpaused 5h burst without mid-run re-checks.
     - **Caution Zone (`5h 35%-74%` or `Weekly 20%-49%`):** Run **1 wave at a time** (max **2-3 concurrent workers total** across pools), checkpoint-commit at the end of the wave, and re-check quota before proceeding.
     - **Critical Zone (`5h < 35%` or `Weekly < 20%`):** Recommend running only **1 small sub-batch (1-2 atomic tasks)** on Tier 3 / lean Tier 2, or pausing until the nearest quota reset timer.
     - **Dual-Pool Quota Balancing (Gemini vs. Claude/GPT):** Only propose split-pool routing when **both** pools report `available: true` and `effectivePct >= 30%`. If the **Gemini** pool is below `65%` 5h (or `< 50%` Weekly) while **Claude and GPT models** is available with `effectivePct >= 50%`, keep lightweight/verifier tasks on Gemini Tier 3 while placing up to **2 parallel** Tier 2 implementation workers (and any user-approved Tier 1 tasks) on available Claude/GPT models. If one pool has `weekly === 0` or `disabled: true`, keep all workers on the healthy pool within its concurrency cap.
2. **ALWAYS call `ask_question` in the same turn** (instead of plain-text numbered questions) with structured multiple-choice questions. Every `ask_question` option list must place the `(Recommended)` choice first, without manual numbering or an "Other" option (the UI adds both automatically), and label choices in **plain business terms** (e.g., `Cepat (Standar) (Recommended)`, `Hemat Kuota`, `Maksimal (Perlu Izin)`) without exposing raw internal terms like _worktree_ or _dual-pool_ in user-facing choices unless asked:
   - **Tier 1 Policy:** `Cepat (Standar — Perlu Izin untuk Tugas Kritis) (Recommended)`, `Hemat Kuota (Tanpa Model Premium)`, `Maksimal (Kualitas Utama)`
   - **Starting Wave Scope & Pool Routing:** `Run Wave 1 only (Recommended)`, `Run Waves 1-2 batch`, `Run small 1-2 task sub-batch` (include `with Dual-Pool split` only when `dualPoolEligible` is `true`)
   - **Fallback only (when `needsManualWeeklyQuestion` is `true` because `agy usage --json` failed):** **Weekly Limit Status:** `Both pools >= 50% remaining (Recommended)`, `Gemini Weekly < 50%`, `Claude/GPT Weekly < 50%`, `Both pools < 50%`
3. **Wait for the `ask_question` response** before spawning the first worker.

## Inter-Wave & Mid-Swarm Quota Gate (Between Waves)

Never run waves back-to-back blindly after Wave 1:

1. **Re-check before every wave or sub-batch:** Run `node ~/.gemini/config/plugins/fullstack-mvp-kit/scripts/check-swarm-quota.mjs --json` (or `agy usage --json`) alongside `swarm{action:"models", all:true}` after each completed wave (and before spawning `>= 3` workers for the next wave).
2. **Throttle at `<= 30%` 5h or `< 20%` Weekly:** If the primary pool drops to `<= 30%` 5h or `< 20%` Weekly remaining, cap concurrency on that pool to **max 2 workers at a time** (split remaining wave tasks into sub-batches) or route new workers to the healthier pool (`available: true` and `effectivePct >= 40%`).
3. **Hard stop & protect coordinator/monitor at `<= 15%` 5h, `<= 10%` Weekly, `disabled: true`, or `[quota] low`:**
   - **Stop spawning new workers** on the depleted pool immediately; let already-running tasks finish or fail over cleanly only if the alternate pool has `available: true` and `effectivePct >= 30%`.
   - Keep **coordinator & `monitor`** alive: if your own pool drops below `20%` while the alternate pool has `available: true` and `effectivePct >= 30%`, switch yourself (`swarm{action:"model", model:"<healthy-pool-tier2-or-3>"}`) and `monitor` to the healthier pool so orchestration never dies mid-wave.
   - Commit completed work cleanly on the worktree feature branch, report exact remaining task state, and call `ask_question` to pause or confirm next steps with concrete `(Recommended)`-first options (no manual numbering or "Other" option) when user confirmation is needed before the next wave or when both pools are `< 15%` (for example: `Pause until nearest quota reset (Recommended)`, `Run 1 atomic Tier 3 task on healthiest pool`, `Stop and wrap up current wave`).

## Per-Wave Delivery & GitHub Issue Closure SOP

Never let parallel workers run `git commit`, `git push`, `gh pr`, or `gh issue` concurrently (prevents `.git/index.lock` and `gh` account races). Always inspect `origin` owner and `gh auth status` first, keep GitHub CLI account-scoped per process with `GH_TOKEN="$(gh auth token -h github.com -u <owner>)" gh ...` (for Organization repos, pass a logged-in member account), and never run `gh auth switch`. The **coordinator** owns delivery at the end of every completed Wave (and whenever stopping early at a user-requested wave):

1. **Post-wave integration verification:** Before committing, verify cross-worker integration points (such as parent routes rendering `<Outlet />` for child routes, shared DTO/schema parity between API and web, and RBAC permission alignment) and run the repository's full quality gate (`format:check`, `lint`, `lint:tw`, `lint:docs`, `typecheck`, `test`, and `build` when applicable).
2. **Commit & push immediately:** Stage files explicitly with Conventional Commits referencing `Refs #N` for each completed task, and `git push -u origin <feature-branch>` so verified work never stays stranded locally. `Refs` links only; it NEVER closes an issue and MUST NOT replace `Closes` on the PR.
3. **PR -> `staging` with close intent & mandatory post-merge cleanup:** When GitHub Issues track the tasks, open a Pull Request from `<feature-branch>` to `staging` with a body that MUST include a separate `Closes #N` for **every** related completed issue this PR finishes: all verified, blocker-free task issues **and** the umbrella if any (omit any blocked/incomplete task; never write `Closes #1, #2` or list only the umbrella with `Closes` while leaving task issues as `Refs`-only). When `staging` is the default branch, GitHub auto-closes every listed issue on merge; otherwise, the `close-staging-issues.yml` workflow handles closing them as a fallback. Wait for PR CI checks to pass, merge with `gh pr merge ... --delete-branch`, and immediately complete mandatory post-merge cleanup before starting the next wave or closing the session:
   - Remove the wave's git worktree (`git worktree remove <path>` and `git worktree prune`).
   - Delete the local feature branch (`git branch -d <branch>`, or `-D` if squash-merged) and verify the remote branch is deleted.
   - Run `git fetch --prune` and fast-forward local `staging`.
4. **Verify issues closed after merge into `staging`:** Run `gh issue view <N>` (or `gh issue list --state open`) to confirm every issue listed with `Closes` is actually closed (either by GitHub auto-close or the `close-staging-issues.yml` workflow). If any remains open (for example, in a repo without the fallback workflow or after a squash edge case), immediately run `gh issue close N` with a short comment pointing at the merged PR.

## Start it

1. **Size the swarm, then split the task** into pieces that do not collide.
   One worker per file, per target, or per question; say who owns what before
   anyone starts. Two workers editing the same file is the failure mode to
   design out, not to manage. A lean swarm is better than a crowded one. Add one
   verifier for every two to four authors when appropriate.
2. **Name the swarm** as soon as you know what the work is:
   `swarm{action:"title", title:"the parser rewrite"}`.
3. **Add a worker per piece**, named for its job, using an exact live model ID
   from `swarm{action:"models", all:true}` matching its Capability Tier:

```
swarm{action:"add", name:"parser", model:"<live-tier2-model-id>",
      brief:"You own src/parser.rs. Make the three failing cases in
             parser_test.rs pass without changing the test. Post
             '@coordinator [done] <diff summary and test output>' when they pass,
             or '@coordinator [blocked] <reason>' if stuck."}
```

**The brief is public and self-contained.** A worker starts fresh and has not
seen this conversation. State what it owns, what it must not touch, what it
needs to know, and what "done" looks like.

4. **Add a monitor** only if the `swarm_monitor` skill is in your skill list (Antigravity tracks live worker progress natively in `swarm_pane`, so no narrator worker is needed):

```
swarm{action:"add", name:"monitor", model:"<live-tier3-model-id>",
      brief:"You are this swarm's stall monitor. Load the swarm_monitor skill
             and follow it. Post only to break a stall."}
```

5. **Show the user the board (`swarm_pane`).** End the reply on the turn that creates the
   swarm with the `open_board` value of your latest `add` or `status` result
   when provided, on its own line, and end your turn.

Name workers for their job (`parser`, `verifier`, `docs`), short and lowercase.
Use `tasks` or `n` when spawning a sharded or homogeneous pool (`<name>-1`..`k`).

## Reacting to Worker Updates

When woken by a worker's `@coordinator` post (or user message):

1. Call `read_board{since:<last seq>}` (and `swarm{action:"status"}` if needed).
2. Judge what came back: accept it, send fixes back to the author, or hand it
   off to a verifier/next worker by `@name` (referring to earlier posts by `#seq`
   instead of copy-pasting).
3. Update the user concisely. Always include each reported worker's **live model,
   thinking/effort level, and Capability Tier** (for example, illustrative only:
   `parser (<Tier 2 live model>, High thinking — Tier 2)` or
   `reviewer (<approved Tier 1 live model>, Medium thinking — Tier 1)`)
   alongside its status/progress, and **end your turn** so you stay reactive.
4. When the whole job is finished, post `[done] <summary>` (with no `@`) on the
   board so the monitor goes quiet, and deliver the final report to the user
   (including the live model, thinking/effort level, and Capability Tier used
   by each worker).

## Shape it

- **Verifiers:** Aim for one verifier (using a live Tier 2 or approved Tier 1
  model ID from `swarm{action:"models", all:true}`, for example, illustrative only:
  `<live-tier2-model-id>` for standard checks or `<approved-tier1-model-id>` for
  architectural/security verification) per 2-4 authors. Verifiers report issues
  directly to the author (`@author ...`); they do not edit the author's files.
- **Workspaces:** Give concurrent authors `workspace:"share"` (or `"branch"` for
  full isolation); leave readers and verifiers on `inherit`. Land/merge changes
  before calling `kill` (which permanently deletes the worker and its workspace).
- **Fork when context is warm:** Pass `fork:"<member>"` (or `"coordinator"`)
  when a new worker needs existing conversation context.
- **Addressing:** `@name` wakes one worker; `@all` wakes everyone (use sparingly).
  `@name` is a wakeup doorbell, never a CC. The live `swarm` schema supports
  only the single shared board (`status`, `models`, `add`, `model`, `kill`,
  `title`).
- **Never `kill` as a pause:** A `waiting` worker costs nothing. Only `kill`
  workers when their work is permanently done (never kill `monitor` unless the
  user asks).
