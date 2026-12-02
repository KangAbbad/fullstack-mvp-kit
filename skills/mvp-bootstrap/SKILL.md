---
name: mvp-bootstrap
description: End-to-end orchestrator for bootstrapping any fullstack web MVP (SaaS, marketplace, portal, internal tool, or dashboard) from fullstack-mvp-starter. Guides discovery, app shell & layout adaptation, ERD/API/RBAC spec, shadcn preset & DESIGN.md, Cloudflare & Supabase infra setup, human-only manual checklists, /strategy-handoff-breakdown, /swarm parallel execution, and production release.
---

# MVP Bootstrap Workflow

Use this skill whenever the user starts a new application from `fullstack-mvp-starter` (for example with `"Ide aplikasi: ..."`). Follow the phases strictly in order and respect the `discuss-before-edit` rule at every gate.

## Phase 1: Discovery & Specification (Discuss Only — No Code Edits)

1. Clarify the user's app idea and application archetype:
   - Core problem, target users, and primary workflows (MVP scope only).
   - **Primary device & ergonomics per role (evaluate independently from visual theme):** Infer and verify which device each role primarily uses in real life (**mobile-first**, **tablet-first**, or **desktop-first**). Never default blindly to the starter's desktop `sidebar-07` shell for field, frontline, POS, or public customer roles. When key roles are mobile-first (e.g., couriers, workshop/field staff, camera/QR/Bluetooth workflows, or customer tracking), explicitly propose mobile-first architecture (bottom navigation bar, thumb-zone primary CTAs, bottom sheets on phone, 44px+ touch targets, 1-hand flows) and reserve sidebar layouts for desktop/back-office roles or wide viewports.
   - **Application type & layout architecture:** determine whether this app is a public-facing SaaS (public landing at `/` + authenticated workspace at `/app`), marketplace/storefront, public portal + `/admin`, mobile-first field/POS app, or an internal desktop dashboard. Note that the included `sidebar-07` layout in `_app` is an optional shell that can be moved to `/app` or `/admin`, paired with a mobile bottom-nav shell, or replaced entirely as needed.
   - Multi-tenant role permissions (`owner`, `admin`, `viewer` — or custom operational roles if needed).
   - **Visual direction & `DESIGN.md` (mandatory, ask separately from layout/device architecture):** Confirm whether to keep the starter's active `shadcn/ui` preset (from `.agents/rules/project-context.md`) or apply a new preset from `https://ui.shadcn.com/create` via `shadcn@latest apply <CODE> --only theme`. Always create a concise `DESIGN.md` at the repo root defining the app's brand palette, typography, surface hierarchy, and domain personality so generated UI never inherits another project's visual identity.
2. Produce a concise specification for approval:
   - **Device & Shell Matrix per Role** (primary device, navigation shell, and key mobile/desktop ergonomics per role).
   - **Visual Identity (`DESIGN.md`):** active `shadcn/ui` preset, brand color tokens, and layout/shell feel.
   - Domain tables & ERD (extending the baseline `organizations`, `users`, `memberships`, `audit_logs`).
   - REST API endpoints & shared Zod (`zod/v4-mini`) contracts.
   - Public and/or authenticated routes, navigation shell, and key pages/tables (server-side paginated).
3. **Mandatory Closing Recommendation:** Once the user approves the specification, conclude your response by explicitly recommending `/strategy-handoff-breakdown` to split the implementation into conflict-free parallel task files under `docs/handoff/{YYYYMMDD}-{title}/`.

## Phase 2: Infrastructure & Human-Only Gate #1

Before building or running CRUD features against live staging (see `docs/ENVIRONMENT_SETUP.md` for the full SOP):

1. Verify MCP connectivity (`cloudflare-<slug>`, `supabase-<slug>-stg`).
2. **Pre-fill non-secret local env files via MCP:** Use `supabase-<slug>-stg` (`get_project_url` + `get_publishable_keys`) to create or update `apps/web/.env.local` with `VITE_SUPABASE_URL` and the new **Publishable Key** (`VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...`, never legacy `anon` JWT keys), and scaffold `apps/api/.dev.vars` + `apps/api/.env.local` from `apps/api/.env.example` with `SUPABASE_URL` already filled.
3. **Prefer self-service local CLI (`setup:staging`) for Human-Only Gate #1:** If `scripts/setup-infra.mjs` exists in the repo, instruct the user to run `<pm> run setup:cloudflare` first if Wrangler auth / multi-account profile is not yet configured for the repo, and then `<pm> run setup:staging` directly in their own terminal so DB passwords and tokens stay masked outside agent chat—it automatically URL-encodes the DB password, writes `apps/web/.env.local`, `apps/api/.dev.vars`, and `apps/api/.env.local`, creates/reuses Cloudflare Hyperdrive and patches `apps/api/wrangler.jsonc`, optionally creates R2 buckets, and runs a non-secret readiness check. After the user replies `"done"`, run `<pm> run setup:check` (read-only, never prints secrets) to verify readiness.
4. For any remaining dashboard-only steps (or repos without `scripts/setup-infra.mjs`), stop and present a concise yet **explicit Human-Only Checklist** referencing `docs/ENVIRONMENT_SETUP.md`. **Mandatory format for every checklist item** (including third-party integrations like Fonnte, Stripe, etc.):
   - State the exact **target file & placeholder/variable** to update (or the self-service command to run).
   - State the exact **official dashboard click path** (and official CLI command if available) to create or copy the value.
   - Call out **common gotchas** (e.g., copying the full Session Pooler host region from Supabase **Connect**, URL-encoding special characters in DB passwords via `setup:staging` or `node -e 'console.log(encodeURIComponent("..."))'`, never pasting secrets in chat).
   - Include the **official documentation link** for each provider/stack item.
   - **Never leave a manual step hanging (Next Action & Verification):** Always state how the user verifies the manual step succeeded and exactly what to do or reply next (e.g., _"After completing this, reply 'done' so I can run `<pm> run setup:check` and proceed to..."_).
   - Core items to cover:
     - Supabase Staging/Production projects + MCP OAuth (`Customizations → Installed → MCP Servers → Authenticate`).
     - Supabase Auth settings (`Authentication → Sign In / Providers` & `URL Configuration` for Site URL / Redirect URLs).
     - Staging **Session Pooler (`:5432`)** URI + DB password and Cloudflare **Hyperdrive Configuration ID** (automated together via `<pm> run setup:staging`, or manually in `apps/api/.dev.vars`, `apps/api/.env.local`, and `apps/api/wrangler.jsonc`).
     - Any project-specific third-party API tokens (with exact dashboard menu path + official docs URL).
5. Apply `apps/api/drizzle/0000_baseline.sql` to Staging via `supabase-<slug>-stg` MCP and ensure Cloudflare R2 private upload buckets exist (via `cloudflare-<slug>` MCP or `setup:staging`).

## Phase 3: Task Breakdown (`/strategy-handoff-breakdown`)

1. Break the approved MVP spec into atomic, wave-ordered task files with disjoint file ownership under `docs/handoff/{YYYYMMDD}-{title}/`.
2. **GitHub Repo, Issues, & Commit Gate:** Once all handoff files are verified conflict-free, guide the user to work with **GitHub + GitHub Issues** and ask them to confirm the target branch (default: `staging`) and whether they are ready to connect a GitHub repo now:
   - **If ready with GitHub:** commit `docs/handoff/...` on `staging`, connect SSH `origin` & push `staging` (if SSH, `gh auth`, switching accounts, or `main`/`staging` branch protection rulesets are not yet configured, instruct the user to run `<pm> run setup:github` — or `<pm> run setup:github protect` — in their own terminal), create GitHub Issues from the handoff tasks (`gh issue create`), and recommend `/swarm` in an **isolated git worktree on a new feature branch** branched from `staging`.
   - **If not ready for GitHub yet:** commit `docs/handoff/...` locally on `staging` and instruct the user to run `<pm> run setup:github` in their own terminal (or follow the manual fallback: `github.com/new` → `gh auth login` with SSH → `git remote add origin git@github.com:<owner>/<repo>.git && git push -u origin staging`).

## Phase 4: Parallel Implementation & Live Staging Verification (`/swarm`)

1. Execute waves in parallel inside an **isolated git worktree + feature branch** branched from `staging` (after the handoff docs have been committed and pushed).
2. Enforce all workspace rules: `/code-standard` (`zod/v4-mini`, modular Drizzle repositories with `db.query.*`), `antislop` in `during` mode, `tactile-design` (remapped to the active `shadcn/ui` preset tokens), server-side pagination + `/summary` + tab-scoped fetching, Cloudflare R2 + lossy WebP compression, Zero CLS skeletons, sticky portal dialogs, bottom-center toasts, and dynamic-island page loader.
3. Run the full quality gate: `format:check`, `lint`, `lint:tw`, `typecheck`, `test`, `build`.
4. Verify in a live browser across Desktop, Tablet, and Mobile viewports, then clean up any manual staging test records:
   - **Pre-flight API/DB readiness first:** Verify local/staging API health and database connectivity from the terminal before opening any browser so the browser never sits idle while debugging env or DB configuration.
   - **Real UI E2E (built-in `browser` subagent by default):** Use the built-in `browser` subagent (`flash` model) to test critical flows through actual UI interactions (clicks, forms, file uploads, navigation) across viewports—never substitute `evaluate_script(fetch(...))` for UI interaction testing, and verify that post-onboarding/post-mutation views reflect fresh state immediately (no stale cache fallback or `401`/`403`).
   - **Performance & Accessibility (`chrome-devtools` MCP):** Use `chrome-devtools` MCP (External Chrome) specifically for final **Core Web Vitals** traces (`TTFB, FCP, LCP, CLS, INP`), **`lighthouse_audit` / WCAG accessibility** checks, and full network/console error inspection.

## Phase 5: Production Release & Human-Only Gate #2

1. Merge feature branch → `staging`, open Pull Request `staging` → `main`, wait for all CI checks to pass, and merge to `main`.
2. Present the final **Human-Only Production Checklist** (full guide in `docs/ENVIRONMENT_SETUP.md`):
   - **Recommended fast path:** Run `<pm> run setup:prod` in your own terminal to push production Cloudflare Worker runtime secrets (`SUPABASE_URL`, `DATABASE_URL`) and GitHub Actions Repository Secrets (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `PROD_SUPABASE_URL`, `PROD_SUPABASE_PUBLISHABLE_KEY`, `PROD_DATABASE_URL`) via `stdin` without exposing secrets in chat.
   - Attach custom domains/DNS if not managed via MCP, create the initial production `owner` account in Supabase Auth Dashboard, and verify production login.
