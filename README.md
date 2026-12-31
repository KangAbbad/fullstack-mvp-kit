# fullstack-mvp-kit

Standalone Antigravity consistency kit for greenfield engineering projects. It bundles always-on delivery rules, deterministic safety hooks, workflow and domain skills, and quota-aware `/swarm` orchestration inside [`plugin/`](./plugin).

Use this kit with any greenfield web application stack in Antigravity, independent of a specific starter repository. If you want a pre-wired starter boilerplate, see the separate companion repository [KangAbbad/fullstack-mvp-template](https://github.com/KangAbbad/fullstack-mvp-template).

## Install

Install the plugin directly from GitHub in Antigravity:

```bash
agy plugin install https://github.com/KangAbbad/fullstack-mvp-kit/tree/main/plugin
```

Or install from a local clone or symlink it into `~/.gemini/config/plugins/fullstack-mvp-kit` for live local development:

```bash
# Install snapshot from local ./plugin
agy plugin install ./plugin

# Symlink ./plugin for live edits
mkdir -p ~/.gemini/config/plugins
ln -sfn "$(pwd)/plugin" ~/.gemini/config/plugins/fullstack-mvp-kit
```

**Companion plugin:** Install [`antislop`](https://github.com/miqdadbadjuber/anti-slop) alongside `fullstack-mvp-kit` so copy-hygiene checks stay available under a separate plugin namespace:

```bash
agy plugin install https://github.com/miqdadbadjuber/anti-slop
```

See [`plugin/README.md`](./plugin/README.md) for update commands, pinning release tags, and hook details.

## Setup Wizard (`Fullstack MVP Kit Setup`)

After installing the plugin, open **Fullstack MVP Kit Setup** from the Antigravity left sidebar (or side pane `+` menu) to configure optional Jev shadow evaluation (`TYPESAFE_API_KEY`) without editing global shell profiles. Keys are stored locally inside `${PLUGIN_DATA}/secrets.json` (`chmod 0600`) and remain hidden from AI model tool calls.

## What Is Included

### Rules (`plugin/rules/`)

- `AGENTS.md`: Always-on delivery workflow, staging/PR governance, Conventional Commits, ADR discipline, natural writing style, product-facing copy hygiene, and reactive delegation.
- `swarm-model-routing.md`: Always-on routing policy for `/swarm` model discovery, quota checks, and Tier 1 approval gates.

### Hooks (`plugin/hooks.json`)

- `safety-guard` (`PreToolUse` on `run_command`): Blocks bulk `git add`, `git commit --no-verify`, direct pushes to `main` when `staging` exists, wrong PR bases, `gh auth switch`, unscoped mutating `gh` commands targeting a GitHub repo without per-process `GH_TOKEN`, unprofiled mutating `wrangler` commands, grouped `Closes #1, #2` syntax, and `sleep` polling loops.
- `edit-guard` (`PreToolUse` on `edit_file|write_file`): Blocks unsafe edits (client-exposed Supabase keys, `service_role` in app code, clickable `<div>`/`<span>`, unsplit enum migrations, copy slop, bare `zod` imports, `antd`, `suppressHydrationWarning`, repository barrel files, and sub-14px `text-xs`) and requests confirmation on high-risk schema, auth, and deployment files.
- `swarm-guard` (`PreToolUse` on `swarm_wait|swarm`): Blocks `swarm_wait` polling and exhausted quota pools, and requests confirmation before spawning Tier 1 flagship models.
- `stop-guard` (`Stop`): Prompts for a User Acceptance Checklist after UI edits and ADR review after core architecture edits.
- `update-notifier` (`SessionStart`): Checks GitHub once every 24 hours for newer plugin versions (skips local symlinks and CI; disable with `FULLSTACK_MVP_NO_UPDATE_CHECK=1`).

### Skills (`plugin/skills/`)

- **Workflow & Orchestration:** `mvp-bootstrap`, `session-handoff`, `strategy-handoff-breakdown`, `swarm`
- **Design & Code Craft:** `tactile-design` (MIT, `kosta4a/tactile-design`), `code-standard`
- **Contextual Domain Standards:** `backend-data-standards`, `rest-api-design`, `sql-migrations`, `ui-ux-standards`
- **Docs & API Testing:** `api-test-collection`, `backend-feature-docs`, `frontend-feature-docs`

### Scripts (`plugin/scripts/`)

- `check-swarm-quota.mjs`: Queries `agy usage --json` to report remaining weekly and 5-hour quota, flag exhausted pools, and compute concurrency caps for `/swarm`.

## Quality Gates & Evals

Requires Node.js `>= 22`.

| Command | Purpose |
| :--- | :--- |
| `npm run lint:docs` | Check markdown links, domain leaks, and natural writing rules across repo docs and `plugin/` |
| `npm run test:docs` | Run unit tests for `scripts/lint-docs.mjs` |
| `npm run test:plugin` | Validate plugin manifest, hooks, frontmatter, links, and offline skill-eval graders |
| `npm run test:contract` | Verify cross-layer contract alignment across plugin rules and skills |
| `npm run test:isolation` | Verify editor isolation guarantees |
| `npm run eval:guards` | Run L1/L2 regression fixtures for `safety-guard`, `edit-guard`, `swarm-guard`, and `stop-guard` |
| `npm run eval:skills` | Run live skill compliance evaluations via `agy --print` (`--list` inspects cases without tokens) |

See [`evals/README.md`](./evals/README.md) for fixture schemas, regression gates, and evaluation metrics.

## Companion Boilerplate

This repository ships only the Antigravity plugin, eval harness, and documentation standards. For a ready-to-clone fullstack starter built on React 19, TanStack Start, Hono, Drizzle ORM, Cloudflare Workers, and Supabase, use [KangAbbad/fullstack-mvp-template](https://github.com/KangAbbad/fullstack-mvp-template).

## License

MIT
