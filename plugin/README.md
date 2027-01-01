# fullstack-mvp-kit

Antigravity Plugin bundling engineering rules, workflow skills, tactile UI standards, and deterministic `PreToolUse` safety hooks for greenfield software projects. It lives in [`plugin/`](https://github.com/KangAbbad/fullstack-mvp-kit/tree/main/plugin) inside `KangAbbad/fullstack-mvp-kit` and installs into `~/.gemini/config/plugins/fullstack-mvp-kit`.

## Install

```bash
agy plugin install https://github.com/KangAbbad/fullstack-mvp-kit/tree/main/plugin
```

Or install from a local clone of [`fullstack-mvp-kit`](https://github.com/KangAbbad/fullstack-mvp-kit):

```bash
# Install directly from ./plugin
agy plugin install ./plugin

# Or symlink ./plugin for live local development
mkdir -p ~/.gemini/config/plugins
ln -sfn "$(pwd)/plugin" ~/.gemini/config/plugins/fullstack-mvp-kit
```

**Companion plugin:** Install [`antislop`](https://github.com/miqdadbadjuber/anti-slop) alongside `fullstack-mvp-kit` so skill names stay separated:

```bash
agy plugin install https://github.com/miqdadbadjuber/anti-slop
```

## Updating

Because this plugin is distributed through GitHub rather than the Antigravity Marketplace, `agy plugin install` copies a static snapshot. Reinstall from `main` to update:

```bash
agy plugin uninstall fullstack-mvp-kit && agy plugin install https://github.com/KangAbbad/fullstack-mvp-kit/tree/main/plugin
```

To pin a specific release tag instead of tracking `main`:

```bash
agy plugin install https://github.com/KangAbbad/fullstack-mvp-kit/tree/v0.1.30-beta.2/plugin
```

A passive `SessionStart` hook (`hooks/check-update.mjs`) checks GitHub once every 24 hours (skipping local symlink installs and CI) and notifies you when a newer version is published. Set `FULLSTACK_MVP_NO_UPDATE_CHECK=1` to disable the check.

## Setup Wizard (`Fullstack MVP Kit Setup`)

This plugin bundles an Antigravity MCP App (`mcp_config.json`, `mcp/setup-server.mjs`, and pre-built `mcp/setup-wizard.html`) with sidebar (`global`) and side pane (`aux_pane`) entrypoints:

1. Open **Fullstack MVP Kit Setup** in the Antigravity left sidebar (or side pane `+` menu).
2. Paste your `TYPESAFE_API_KEY` from [typesafe.ai](https://typesafe.ai) and click **Save Key**. The key is saved inside `${PLUGIN_DATA}/secrets.json` with `chmod 0600` permissions, outside Git repositories and invisible to model tool calls (`visibility: ["app"]`).
3. Click **Test Connection** to check latency and active model version.

`scripts/eval-judgment.mjs` checks `process.env.TYPESAFE_API_KEY` first (for CI or temporary overrides), then falls back to `${PLUGIN_DATA}/secrets.json`, returning `UNKNOWN` when neither is set. New users with no key configured receive a gentle, dismissible reminder once every 24 hours at session start (set `FULLSTACK_MVP_NO_SETUP_REMINDER=1` or toggle inside the wizard to silence it).

## What Is Included

### Always-On Rules (`rules/`)

- `rules/AGENTS.md`: Engineering workflow and delivery discipline (discuss-before-edit, staging/PR governance, Conventional Commits, ADR discipline, natural writing style, product-facing copy hygiene, reactive delegation, and mandatory quality gates).
- `rules/swarm-model-routing.md`: Always-on `/swarm` routing policy for live model discovery, quota checks, and Tier 1 approval gates.

### Hooks (`hooks.json`)

- **Safety guard (`PreToolUse`, `hooks/safety-guard.mjs`):** Blocks forbidden shell commands before `run_command` executes (with quote-aware segment scanning and `git -C` support):
  - Bulk `git add -A`, `git add --all`, and bare `git add .` (allows explicit paths and `git add -u`)
  - `git commit --no-verify` / `-n`
  - Direct `git push` to `main` (or implicit `git push` / `HEAD` push while checked out on `main`) when a `staging` branch exists
  - `gh pr create` targeting `main` from branches other than `staging` or `release-please--*`
  - `gh pr merge ... --delete-branch` on `staging` (targeting `main` or merging `staging` into `main`)
  - `gh auth switch` (use per-process `GH_TOKEN` instead)
  - Unscoped mutating `gh` commands targeting a GitHub repo (`origin` or `--repo/-R`) without per-process `GH_TOKEN` / `GH_AUTH_TOKEN`
  - Unprofiled mutating `wrangler` commands (allows `--profile <name>` and `--dry-run`)
  - Grouped PR issue-closing syntax (`Closes #1, #2` instead of separate `Closes #N` keywords) and shell `sleep` polling loops (`while ... sleep`)
- **Edit guard (`PreToolUse` on `edit_file|write_file`, `hooks/edit-guard.mjs`):** Blocks unsafe file edits (`VITE_`-prefixed Supabase keys in `apps/web/` or env files, `service_role` in `apps/api/src/` or `apps/web/src/`, `<div onClick>` / `<span onClick>` in `apps/web/src/*.tsx`, `ALTER TYPE ... ADD VALUE` + `CREATE TABLE|POLICY` without `COMMIT;` in `apps/api/drizzle/*.sql`, Product-Facing Copy slop, bare `zod` imports, `antd` imports, `suppressHydrationWarning`, barrel `repositories/index.ts`, and sub-14px `text-xs` classes) and triggers `force_ask` confirmation on High Expected Pain paths (`apps/api/drizzle/*.sql`, `db/schema.ts`, `db/rls.ts`, `middleware/auth.ts`, `wrangler.jsonc`).
- **Swarm guard (`PreToolUse` on `swarm_wait|swarm`, `hooks/swarm-guard.mjs`):** Blocks `swarm_wait` polling, blocks spawning/switching to exhausted pools (`weekly === 0` or `disabled: true` from `check-swarm-quota.mjs`), and triggers `force_ask` before spawning Tier 1 flagship models.
- **Browser auth & built-in browser guard (`PreInvocation` and `PreToolUse` on `invoke_subagent|ask_question|read_file|run_command|call_mcp_tool`, `hooks/browser-auth-guard.mjs`):** Blocks external browser automation (Playwright, Puppeteer, Selenium, external browser binaries/URLs) so interactive browser testing uses only the built-in browser (`invoke_subagent(TypeName="browser")`). Applies a 3-tier default-deny policy to `chrome-devtools` MCP (Tier A read-only diagnostics allowed, Tier B sensitive inspection asks approval, Tier C navigation/interaction/scripting and unknown tools denied). Gates `app_local` browser requests on autonomous repository credential search and `external_platform` auth requests on `ask_question`.
- **Stop guard (`Stop`, `hooks/stop-guard.mjs`):** Checks modified files and current-turn PR state before ending a turn (at most once via `continuationActive`) to enforce agent-owned UI verification after `apps/web/src/` edits (never assigning manual testing checklists to the user), automatic ADR impact evaluation after core architecture edits, and autonomous CI watch, merge, and cleanup for approved feature PRs targeting `staging`. Also logs concurrent Jev shadow evaluations using runtime overrides from `judgment-tuning.json`.
- **Update notifier & Jev telemetry (`SessionStart`, `hooks/check-update.mjs`):** Checks `plugin.json` on `main` at most once every 24 hours (skipping remote fetch on symlink installs) and runs local zero-network Jev shadow analytics (`scripts/jev-shadow-analytics.mjs`) to auto-raise noisy rubric thresholds (`+0.05`, cap `0.90`, 24h cooldown) in `${PLUGIN_DATA}/judgment-tuning.json` and notify the agent when rubrics are ready for calibration.

### Scripts (`scripts/`)

- **Swarm quota pre-flight (`scripts/check-swarm-quota.mjs`):** Queries `agy usage --json` to compute live Weekly and 5-Hour remaining quota, detect exhausted pools (`weekly === 0` or `disabled: true`), and output budget zones and concurrency caps for `/swarm` Pre-Flight and Inter-Wave gates.

### Bundled Skills (`skills/`)

- **Workflow & Orchestration:** `mvp-bootstrap`, `session-handoff`, `strategy-handoff-breakdown`, `swarm`
- **Design & Code Craft:** `tactile-design` (MIT, `kosta4a/tactile-design`), `code-standard`
- **Contextual Domain Standards (on-demand):** `backend-data-standards`, `rest-api-design`, `sql-migrations`, `ui-ux-standards`
- **Docs & API Testing:** `api-test-collection`, `backend-feature-docs`, `frontend-feature-docs`

### Skill Compliance Evals (`eval:skills`)

Measure real model compliance against `rules/` and `skills/*/SKILL.md` using deterministic code-based graders:

- `npm run eval:skills -- --list` — List all 9 evaluation scenarios without spending tokens.
- `npm run eval:skills` — Run all live scenarios via `agy --print` (auto-discovers an available Tier 3 `low` model via `agy models`, falling back to the active `agy` default; override with `--model` or `EVAL_MODEL`) and write detailed diagnostics to `.eval-results/latest.json`.
- `npm run eval:skills -- --case <id> --model <model-id>` — Run a targeted scenario or compare another model.
- `npm run test:plugin` — Run offline 0-token grader unit tests in `plugin/tests/eval-skills.test.mjs` against compliant and non-compliant fixtures.
