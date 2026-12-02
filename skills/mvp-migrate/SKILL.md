---
name: mvp-migrate
description: Safely migrates an existing web application repository to the fullstack-mvp-starter architecture (React 19, TanStack Start, Hono, Drizzle modular repositories, Cloudflare Workers + Hyperdrive + R2, Supabase Auth ES256 JWKS + RLS, shadcn/ui, Zero CLS, and CI/CD). Guides gap auditing, non-destructive data preservation, repo-scoped MCP setup, /strategy-handoff-breakdown, /swarm parallel execution, feature parity checks, and production cutover.
---

# MVP Architecture Migration Workflow

Use this skill when migrating an existing project repository to the `fullstack-mvp-starter` architecture. Follow every phase in order, respect `discuss-before-edit`, and never perform destructive schema or data changes against live databases.

## Phase 1: Audit & Gap Matrix (Read-Only — No Code Edits)

1. Inspect the existing repository thoroughly:
   - Runtime, package manager, workspace layout (single-app vs monorepo), and build/lint/test tooling.
   - Database schema, existing migrations, RLS coverage, auth mechanism, and file storage.
   - API layer, data-fetching patterns (flag bulk/client-side pagination), and shared validation contracts.
   - Frontend routing, UI library/design system, skeleton/CLS behavior, and CI/CD workflows.
2. Produce a structured **Gap & Risk Matrix** comparing the current repository against the target `fullstack-mvp-starter` architecture, including:
   - **Data Preservation Plan:** confirm all database migrations will be additive and non-destructive so existing production data and active sessions are never lost.
   - **Feature Inventory:** list every existing route, role permission, and business workflow that must retain 100% parity after migration.
3. Confirm key migration decisions with the user before writing code:
   - **Migration strategy:** in-place on a feature branch (e.g., `refactor/mvp-architecture` from `staging`) vs side-by-side fresh scaffold with module-by-module porting.
   - **Visual theme:** preserve the existing brand/design system or apply a `shadcn/ui` preset (default `b3Z4MR346a` or custom from `https://ui.shadcn.com/create`).
   - **Package manager:** keep the repo's current package manager (`bun`, `pnpm`, or `npm`) or migrate to `bun`.
4. **Mandatory Closing Recommendation:** Once the audit and migration decisions are approved, conclude by explicitly recommending `/strategy-handoff-breakdown` to split the migration into conflict-free parallel task files under `docs/handoff/{YYYYMMDD}-mvp-migration/`.

## Phase 2: Infrastructure & Human-Only Gate #1

Before migrating features against live staging:

1. Check whether project MCP servers (`cloudflare-<slug>`, `supabase-<slug>-stg`, `supabase-<slug>-prod`) are registered in `~/.gemini/config/mcp_config.json` (and documented in `.agents/mcp_config.example.json`). Add them if missing.
2. Present a concise yet **explicit Human-Only Checklist** for steps the agent cannot perform — every item must include the target file/placeholder (or self-service CLI command), exact official dashboard click path (or CLI command), common gotchas (such as full Session Pooler host region & URL-encoded DB password), official documentation link, and **explicit next action / completion signal** (never leave a manual command hanging without telling the user what to verify or reply next):
   - Click **Authenticate** once in Antigravity (**Customizations → Installed → MCP Servers** in Antigravity App, or **Additional Options (`...`) → MCP Servers** in Antigravity IDE) for any newly added MCP servers.
   - Take a database backup/snapshot of staging and production before applying additive migrations.
   - Verify Auth settings (`enable_signup`, Site URL, Redirect URLs).
   - **Recommended fast path:** If `scripts/setup-infra.mjs` is present in the migrated repo, instruct the user to run `<pm> run setup:cloudflare` (if Wrangler auth / multi-account profile is not yet configured for the repo) followed by `<pm> run setup:staging` in their own terminal to populate local env files (`apps/web/.env.local`, `apps/api/.dev.vars`, `apps/api/.env.local`), create/reuse Cloudflare Hyperdrive and patch `apps/api/wrangler.jsonc`, and optionally create R2 buckets without pasting secrets in chat—then verify with `<pm> run setup:check`. Otherwise fall back to the manual dashboard/CLI steps in `docs/ENVIRONMENT_SETUP.md`.

## Phase 3: Migration Breakdown (`/strategy-handoff-breakdown`)

Break the approved migration plan into atomic, wave-ordered task files with disjoint file ownership:

- **Wave 1 — Workspace & Tooling:** align package manager, `oxlint`, `prettier`, `scripts/lint-tailwind.mjs`, `packages/shared` (`zod/v4-mini`, subpath exports), and `.agents/rules/project-context.md`.
- **Wave 2 — Additive Database & Storage:** write idempotent additive SQL migrations (RLS, `audit_logs`, profile/avatar columns if missing), register them in Drizzle `_journal.json`, and wire Cloudflare R2 + lossy WebP compression.
- **Wave 3 — API, Auth & Query Efficiency:** refactor to modular Drizzle repositories (`db.query.*`), ES256 JWKS + `HttpOnly` cookie session bridge (no `service_role` key), server-side pagination, `/summary` endpoints, and tab-scoped fetching.
- **Wave 4 — Frontend UI, Zero CLS & Responsiveness:** adopt reusable UI primitives, layout-matched skeletons, `Dynamic Island` page loader, sticky portal dialogs, bottom-center toasts, and responsive Desktop/Tablet/Mobile layouts.
- **Wave 5 — CI/CD & Feature Parity:** wire `ci.yml`, `preview.yml`, `deploy.yml`, and full regression tests.
- **GitHub Repo, Issues, & Commit Gate:** Once all handoff files are verified conflict-free, guide the user to work with **GitHub + GitHub Issues** and confirm the target branch (default: `staging`) and GitHub readiness: if ready, commit & push `docs/handoff/...` (use `<pm> run setup:github` in the user's terminal if SSH, full-access `gh auth`, multi-account switching, or `main`/`staging` branch protection rulesets are needed), create GitHub Issues (`gh issue create`), and recommend `/swarm` in an **isolated git worktree on a new feature branch** branched from `staging`; if not ready yet, commit locally and instruct the user to run `<pm> run setup:github` (or the manual `gh auth login` + SSH `origin` setup).

## Phase 4: Parallel Execution & Parity Verification (`/swarm`)

1. Execute waves in parallel inside an **isolated git worktree + migration feature branch** branched from `staging` (after the handoff docs have been committed and pushed).
2. Run the full quality gate after each major wave and at completion: `format:check`, `lint`, `lint:tw`, `typecheck`, `test`, `build`.
3. Verify in a live browser against staging across Desktop, Tablet, and Mobile viewports:
   - **Pre-flight API/DB readiness first:** Verify API health and DB connectivity from the terminal before opening a browser so the browser never sits idle while debugging env/DB issues.
   - **Feature Parity Checklist (built-in `browser` subagent by default):** Confirm every existing route, RBAC rule, and CRUD flow through real UI interactions (clicks/forms, not `evaluate_script(fetch)` substitutes) across viewports, verifying fresh post-mutation UI state with zero stale cache fallbacks, then clean up test records.
   - **Performance & Accessibility (`chrome-devtools` MCP):** Verify 0 console/HTTP errors, Core Web Vitals (`TTFB`, `FCP`, `LCP`, `CLS`, `INP`), and `lighthouse_audit` / WCAG accessibility.

## Phase 5: Cutover & Human-Only Gate #2

1. Merge the migration branch → `staging`, open a Pull Request `staging` → `main`, wait for all CI checks to pass, and merge to `main`.
2. Present the final **Human-Only Production Cutover Checklist**:
   - Apply additive production migrations via `supabase-*-prod` MCP (after verifying staging parity).
   - Run `<pm> run setup:prod` in your own terminal (or configure manually) to push production Worker runtime secrets and GitHub Repository Secrets, and verify Hyperdrive binding, R2 bucket, and custom domain/DNS routing.
   - Run a post-cutover smoke check on production login and critical workflows.
