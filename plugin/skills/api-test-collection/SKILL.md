---
name: api-test-collection
description: Create and maintain API test collections. Use Bruno for scoped flow tests and Hoppscotch for standalone collection tests. Both tools serve different purposes and are equally important.
---

# API Test Collection Skill

Use **Bruno** for scoped multi-step CI flows (`bruno-collections/{resource}/{flow}/`) and **Hoppscotch** for standalone GUI collections (`hoppscotch-collections/{entity}-collection.json`). Detailed templates, directory layout, syntax tables, and checklists live in [references/workflows.md](references/workflows.md).

## Core Rules

- **Auth-first:** If an endpoint needs tokens, cookies, sessions, or auth-derived keys, create `1-login.bru` first and save credentials with `bru.setVar(...)`.
- **Feature-dependency:** Inspect the full workflow before testing an endpoint. Include parent entity creation, roles/permissions, seed setup, read-back verification after mutations, and cleanup in the same flow.
- **Isolation:** Put `bruno.json` and `environments/Local.bru` inside each flow folder, never at the organizer root.
- **Documentation:** Maintain `flow.md` per flow documenting purpose, auth setup, dependencies, and expected outcomes.
- **Contract parity:** Keep request variables (`organizationId`, path/query params) aligned with the active API schema.

## Tool Selection

| Use Case | Tool |
| :--- | :--- |
| Multi-step sequential flows, CI regression | **Bruno** |
| Standalone requests, manual GUI exploration, team JSON sharing | **Hoppscotch** |

## Workflow

1. Analyze auth and parent-resource dependencies.
2. Create or update the numbered flow folder (`1-login.bru`, setup, action, read-back verify, cleanup).
3. Update `flow.md`.
4. Run `bru run . --env-file environments/Local.bru` from the flow directory.

## References

- [Workflows, patterns, syntax, and checklist](references/workflows.md)
- [Bruno flow patterns](guidelines/bruno/01-flow-patterns.md)
- [Bruno templates](guidelines/bruno/02-templates.md)
- [Bruno environment variables](guidelines/bruno/03-environment-variables.md)
- [Bruno troubleshooting](guidelines/bruno/04-troubleshooting.md)
- [Hoppscotch basics](guidelines/hoppscotch/01-basics.md)
- [Quick reference](REFERENCE.md)
