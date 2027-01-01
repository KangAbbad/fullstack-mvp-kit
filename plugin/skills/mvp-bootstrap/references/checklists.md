# MVP Bootstrap Phase Checklists

Extended phase guidance extracted from `SKILL.md` so the primary skill stays at or below 8 KB.

## Phase 1 Discovery Output

- Stack summary from `package.json`, lockfiles, `.env.example`, docs, ADRs, and framework config.
- Per-role primary device and ergonomics (mobile-first, tablet-first, or desktop-first). Do not default frontline/public roles to desktop sidebar shells.
- App archetype, routing, roles, explicit onboarding paths (no silent tenant creation), and `DESIGN.md` visual direction.
- Chat summary with a `generative_ui` visual; technical specs (ADRs numbered from `max + 1`, ERD, shared contracts, API specs) in `docs/`.

## Phase 2 Infrastructure Checklist Format

Each Human-Only Checklist item includes:
- Status label
- Exact target file or CLI command
- Official dashboard path and documentation link
- Truthful verification command/step
- One closing completion signal for the entire checklist

Third-party integrations (messaging, payments, email, webhooks):
1. Verify current official docs (auth scheme, sandbox vs live keys, webhook signatures, runtime compatibility).
2. Wrap behind a service interface with a safe local dry-run fallback when credentials are empty.
3. Declare new env keys in example files, typed loaders, and setup docs before presenting the checklist.

## Phase 4 Live Verification

- Check API health, auth session, and database connectivity from terminal first using the real origin from config.
- Test critical flows end-to-end with real UI interaction in the built-in browser across desktop, tablet, and mobile viewports; clean up test records afterward.
- Capture Core Web Vitals, accessibility audit, network/console checks, and screenshots when requested.
- Summarize concrete flows verified by the agent (viewports, status codes, test/build results) or report honest environment blockers; do not assign manual testing homework to the user.

## Phase 5 Production Cutover

- Prefer repo-provided production setup scripts run in the user's own terminal (`stdin`, never chat).
- List narrowly scoped runtime and CI secrets with destinations.
- Include DNS/custom domain, live provider keys, production webhooks, mail provider, initial admin setup, and live login check.
