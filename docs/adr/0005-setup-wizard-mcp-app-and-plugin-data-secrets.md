# 0005: Setup Wizard MCP App and Plugin-Data Secret Store

- **Status:** Accepted
- **Date:** 2026-12-31
- **Refs:** #328

## Context

Previously, `TYPESAFE_API_KEY` for optional Jev shadow evaluation (`plugin/scripts/eval-judgment.mjs`) was read only from the global shell environment (`process.env.TYPESAFE_API_KEY`). That setup does not scale for new users installing `fullstack-mvp-kit`, who can easily miss manual shell profile configuration and end up with silent `UNKNOWN` shadow evaluations.

## Decision

1. **Bundle a self-contained Antigravity MCP App (`Fullstack MVP Kit Setup`):**
   - Add `plugin/mcp_config.json` using portable `${PLUGIN_ROOT}` and `${PLUGIN_DATA}` placeholders pointing to a zero-dependency Node 24 stdio MCP server (`plugin/mcp/setup-server.mjs`).
   - Register `open_setup_wizard` with `global` (left sidebar) and `aux_pane` (side pane `+` menu) entrypoints serving `ui://fullstack-mvp-kit/setup-wizard.html` (`text/html;profile=mcp-app`).
   - Pre-bundle the HTML UI (`plugin/mcp/setup-wizard.html`) with the official `@modelcontextprotocol/ext-apps` SDK via `devDependencies` (`esbuild` + `scripts/build-mcp-app.mjs`) so end users require zero `npm install` at runtime.
2. **Isolate secrets in plugin data (`plugin/scripts/secret-store.mjs`):**
   - Store `TYPESAFE_API_KEY` inside `${PLUGIN_DATA}/secrets.json` with directory mode `0700` and file mode `0600`.
   - Mark all mutating, reading, and connection-test tools (`app_get_status`, `app_save_api_key`, `app_delete_api_key`, `app_test_jev`, `app_set_reminder`) with `visibility: ["app"]` so the model never accesses raw keys.
   - Resolve keys in order: `process.env.TYPESAFE_API_KEY` first (supporting CI and temporary overrides), then `${PLUGIN_DATA}/secrets.json`, returning `UNKNOWN` honestly when neither is configured.
3. **Guide new users gently:**
   - Add a `suggestedPrompts` entry in `plugin/plugin.json`.
   - Emit a dismissible, 24-hour-throttled `SessionStart` reminder from `plugin/hooks/check-update.mjs` when `PLUGIN_DATA` is provided, no key is configured, and the user has not dismissed the reminder inside the Setup Wizard.

## Consequences

- New users can configure and test `TYPESAFE_API_KEY` directly from the Antigravity sidebar without editing shell profiles or committing secrets.
- Raw API keys remain outside Git repositories, trajectory logs, and LLM tool calls.
- Runtime plugin footprint stays zero-dependency on Node 24.
- Preserves ADR 0002 (Antigravity-only plugin distribution), ADR 0003 (split kit/template boundary), and ADR 0004 (explicit `UNKNOWN` state and one-way Jev escalation).
