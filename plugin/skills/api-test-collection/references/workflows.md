# API Test Collection Workflows and Reference

Detailed checklists, directory layout, and patterns extracted from `SKILL.md`.

## Bruno Flow Directory Structure

```text
bruno-collections/
└── {resource-collection}/
    ├── README.md
    └── {flow-folder}/
        ├── bruno.json
        ├── flow.md
        ├── environments/Local.bru      # gitignored, real credentials
        ├── 1-login.bru                 # always first for protected flows
        ├── 2-create-resource.bru
        ├── 3-get-detail.bru
        ├── 4-update-resource.bru
        └── 5-get-detail-after-update.bru
```

- Keep flows directly in the resource root (no nested `flows/` folder, no parent `bruno.json`, no root `environments/`).
- Prefix files sequentially (`1-`, `2-`, `3-`) so Bruno executes them in order.
- Duplicate `1-login.bru` per protected flow and keep per-flow `environments/` isolated.
- Add setup steps for parent resources, roles, seed data, or uploads before the endpoint under test.
- Follow every mutation with a list/detail read-back step and end with cleanup.

## Pattern and Syntax Table

| Pattern | Steps |
| :--- | :--- |
| Create + Verify | `1-login -> 2-create -> 3-get-detail` |
| Update + Verify | `1-login -> 2-create -> 3-update -> 4-get-detail` |
| Delete + Verify 404 | `1-login -> 2-create -> 3-delete -> 4-get-detail-404` |
| Full Lifecycle | `1-login -> 2-create -> 3-update -> 4-delete -> 5-verify-404` |

| Task | Bruno | Hoppscotch |
| :--- | :--- | :--- |
| Base URL | `{{baseUrl}}` | `<<baseUrl>>` |
| Set variable | `bru.setVar("id", json.data.id)` | `hopp.env.active.set("id", ...)` |
| Reference | `{{entityId}}` | `<<entityId>>` |
| Auth | `auth: bearer` | `"authType": "inherit"` |
| JSON escaping | Not needed | Single-level (`\n`, never `\\n`) |

## Running Bruno Flows

```bash
cd bruno-collections/{resource-collection}/{flow-folder}
bru run . --env-file environments/Local.bru
bru run . --env-file environments/Local.bru --delay 500
bru run . --env-file environments/Local.bru -o results.json
```

## Pre-Update Checklist

- Choose Bruno (multi-step CI flows) or Hoppscotch (standalone GUI exploration).
- Add `1-login.bru` first for protected flows; document public/negative-auth exceptions in `flow.md`.
- Include parent resources, roles/permissions, read-back verification after mutations, and cleanup.
- Keep `organizationId`/`organizationIds` variables aligned with the active API contract.
- Update `flow.md` and run `bru run` before finishing.
