# 0006: Allow External Browser MCPs, Plugins, and Tooling

- **Status:** Proposed (awaiting owner application of sealed-fixture patch)
- **Date:** 2027-01-02
- **Refs:** #389
- **Supersedes in part:** `browser-builtin-only-auth-audit` restriction in `plugin/rules/AGENTS.md` and `plugin/hooks/browser-auth-guard.mjs` (leaves the rest of [ADR 0004](./0004-strangler-ratchet-sealed-verifier-and-jev-shadow.md) intact)

## Context

`plugin/hooks/browser-auth-guard.mjs` enforced two separate policies under the locked rule `browser-builtin-only-auth-audit`:

1. **External browser prohibition:** Hard-denied external browser automation binaries (`playwright`, `puppeteer`, `chromedriver`, `geckodriver`, `selenium-*`), desktop browser binaries and OS launch commands (`google-chrome`, `chromium`, `msedge`, `brave`, `firefox`, `safari`, `open -a`), non-whitelisted browser MCP servers, and a 3-tier default-deny policy on `chrome-devtools` MCP (allowing only passive Tier A tools, prompting on Tier B, and denying Tier C interaction/navigation/scripting).
2. **Built-in browser auth audit:** Required autonomous repository credential checks for `app_local` requests and `ask_question` for `external_platform` auth flows before calling `invoke_subagent(TypeName="browser")`.

On workstations with `chrome-devtools-plugin` and the full 40-tool `chrome-devtools` MCP server (or external testing dependencies) installed, the hard-deny policy blocks legitimate workflows:

- Interactive debugging via `chrome-devtools` MCP (`navigate_page`, `click`, `fill`, `evaluate_script`, `upload_file`, network inspection).
- Cross-engine or deterministic automation (Firefox/Gecko, WebKit/Safari, Chromium variants, Playwright, Puppeteer, Selenium).
- Benign shell commands whose regex arguments happen to split on `|` and place a tool name as a leading token.

Under [ADR 0004](./0004-strangler-ratchet-sealed-verifier-and-jev-shadow.md), `edit-guard.mjs` deterministically prevents agents from flipping positive eval fixtures (`deny`/`force_ask`) to `allow` or weakening `ratchetBaseline`. Agents must not bypass that guard.

## Decision

1. **Allow external browser MCPs, plugins, and tooling by default:**
   - Remove the external browser binary/URL/script hard-deny block and the 3-tier `chrome-devtools` MCP default-deny restriction in `plugin/hooks/browser-auth-guard.mjs`.
   - Keep `detectExternalBrowserToolCall` exported (returning `null`) and `classifyChromeDevtoolsTool` exported (returning `{ decision: "allow", tier: "A" }`) so external imports do not break unexpectedly.
   - Keep the existing `browser-builtin-only-auth-audit` entry in `plugin/policy/rules-registry.json` `ratchetBaseline.lockedRuleIds` (never dropping locked rule IDs) while updating its `summary` and `coveredRulePatterns` entry to reflect the auth-audit-only scope.
2. **Preserve built-in browser auth audits:**
   - Keep `handlePreInvocation` and `handlePreToolUse` credential gates intact for `invoke_subagent(TypeName="browser")`: `app_local` still requires autonomous repository search first, and `external_platform` with auth cues still requires `ask_question` first.
   - Remove references to prohibiting external browsers from the injected reminder text.
3. **Preserve sealed verifier integrity via explicit owner-applied patch:**
   - Ship the exact unified patch at [allow-external-browser-mcp.patch](../patches/allow-external-browser-mcp.patch).
   - Keep the 3 affected fixture IDs in place (`browser-devtools-tier-b-force-ask`, `browser-devtools-tier-c-deny`, `browser-external-binary-deny`) with `expected.decision` updated to `"allow"` and `matchPatterns: []` so `minFixtureCount: 76` remains satisfied and the remaining 4 positive fixtures keep `browser-auth-guard` mutation proof at 100% (4/4 killed).
   - Regenerate `evals/baseline.json` solely via `node evals/run-evals.mjs --update-baseline`.

## Owner Apply Steps

Run the following locally (outside agent hook mediation) to activate this ADR and mark it `Accepted`:

```bash
git apply docs/patches/allow-external-browser-mcp.patch
node evals/run-evals.mjs --update-baseline
npm run lint:docs && npm run test:docs && npm run test:contract && npm run test:isolation && npm run test:plugin && npm run eval:guards && npm run eval:guards:mutation
```

After verifying all commands exit `0`, update `Status` above to `Accepted`, commit with `Refs #389`, and mark the PR ready for review (with `Closes #389`).

## Consequences

- Agents and developers can use `chrome-devtools` MCP (all 40 tools), installed browser plugins, and external browser automation/desktop binaries without hook denials.
- The trade-off documented during review applies: agents now have broader access to external browser profiles, cookies, and sessions when such MCPs or binaries are available on the host.
- `app_local` and `external_platform` auth audits remain enforced on `invoke_subagent(TypeName="browser")`.
- The rest of ADR 0004 (ratchet ceiling, zero test skips, mutation proof, anti-MD-only enforcement, and sealed `baseline.json`) stays unchanged.
