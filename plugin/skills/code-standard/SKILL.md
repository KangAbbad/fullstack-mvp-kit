---
name: code-standard
description: Apply stack-agnostic code standards for TypeScript, API contract validation, ORM and query layers, and UI component structure. Use when cleaning up code or applying code standards to existing files. Adapts to the validation library, ORM, HTTP framework, and UI framework the active project already uses.
---

# Code Standard Skill

**Explicit invariants:** no `any` or enums, schema-first types validated at boundaries, backend contract names preserved, service and hook layers separated, injected database handles, semantic interactive controls.

**Adaptive principles:** discover the project's validation library, ORM, HTTP framework, UI framework, and package manager from `package.json` and existing code, and follow them. Library names in the checks and tables below are for example, illustrative only, adapt to the active project.

## Quick Start

Analyze file against standards, then apply fixes:

1. **Check TypeScript patterns** - enums, naming, types, imports, hook aliases, suppressHydrationWarning
2. **Check API contracts** - schema naming, argument patterns, boundaries, service/hook layers
3. **Check ORM and query patterns** - relation-aware queries, relations, repositories, tenant scoping
4. **Check React component patterns** - JSX ordering, self-contained logic, data extraction, Tailwind and semantic HTML rules

## Workflows

### Checking a Single File

1. Read the target file
2. Check against patterns in REFERENCE.md
3. Apply fixes in priority order:
   - Critical: Breaking API contracts
   - High: Type safety issues (any, enums, missing validation)
   - Medium: Naming conventions
   - Low: Style/consistency
4. Run the project's typecheck script (read it from `package.json`)

### Checking Multiple Files

1. Use glob to find files: `glob "src/**/*.ts"`
2. Prioritize by:
   - Files with `any` types
   - Files with enums
   - Files with hand-written JOINs where the ORM offers relation-aware queries
   - Files with `suppressHydrationWarning`
   - Files with inconsistent naming
   - Files missing service/hook layer separation
   - Files with prop drilling (handlers passed unnecessarily)
   - Files with wrong JSX property ordering
   - Files with conditional logic in JSX
3. Check one file at a time
4. Run typecheck after each file

## Pre-Check Checklist

Before changing code:

- [ ] Does this match backend API contract? ⚠️
- [ ] Am I preserving field names from backend responses?
- [ ] Is argument pattern correct? (1 arg=direct, 2+=object)
- [ ] Are relations defined for foreign keys?
- [ ] Should this use service layer + hook layer pattern?
- [ ] Is tenant scoping applied for user-scoped queries?
- [ ] Does every mutation changing user identity, tenant/organization membership, or roles immediately invalidate the backend auth/principal cache (for example, an `invalidatePrincipalCache(userId)` helper) and refresh client profile/session queries, with a regression test?
- [ ] Am I avoiding `suppressHydrationWarning`?
- [ ] Are React components self-contained? (own their logic via hooks)
- [ ] Is JSX property order correct? (required → components → styling → handlers)
- [ ] Is conditional data extracted to variables before JSX?
- [ ] Does every interactive trigger use a semantic `<button type="button">` (or shared `Button`) with `cursor-pointer`? Never use `<div onClick>` or `<span onClick>`
- [ ] Are icon imports using Icon suffix? (`PlusIcon` not `Plus`)
- [ ] Is `clsx` used for conditional className?

## Common Standards Table

| Pattern                  | Find                                            | Replace With                                             |
| ------------------------ | ----------------------------------------------- | -------------------------------------------------------- |
| Enums                    | `enum Status` or `z.enum()`                     | `const STATUS_LIST` + `z.union([z.literal(...)])`        |
| Any types                | `: any`                                         | `: unknown` + schema validation                             |
| Manual JOINs             | `.leftJoin()`                                   | Relation-aware query API (ORM-specific)                  |
| Generic "item"           | `deleteItem`, `itemList`                        | `deleteProduct`, `productList`                           |
| Plural forms             | `users`, `products`                             | `userList`, `productList`                                |
| handle prefix            | `handleSubmit`                                  | `submitForm`                                             |
| on prefix (internal)     | `onSubmitForm`                                  | `submitForm`                                             |
| Generic destructuring    | `{ isLoading, create }`                         | `{ isLoading: isXLoading, create: createX }`             |
| Barrel files             | `index.ts` exports                              | Direct imports                                           |
| Namespace imports        | `import * as React`                             | Named imports                                            |
| suppressHydrationWarning | `suppressHydrationWarning`                      | Remove, fix root cause                                   |
| Mixed schema imports     | two schema libraries or import paths            | One library and import path per project                  |
| Raw types                | `type X = { ... }`                              | Schema + `z.infer<typeof Schema>`                        |
| JSX ordering             | `onClick` before `className`                    | Required → Components → className → style → Handlers     |
| Prop drilling            | `onSave={saveData}` from parent                 | Component owns logic via custom hook                     |
| Inline conditionals      | `{data ? format() : 'N/A'}`                     | Extract to variable: `const value = data ? ...`          |
| Clickable element        | `<div onClick={...}>` or missing pointer cursor | Use semantic `<button type="button">` + `cursor-pointer` |
| Lucide imports           | `import { Plus }`                               | `import { PlusIcon }`                                    |
| Tailwind conditionals    | `className={isActive ? 'bg-blue' : 'bg-gray'}`  | Use `clsx` for conditional classes                       |
| Hand-rolled forms        | `useState` + `safeParse` / custom `FormField`   | `@tanstack/react-form` + shadcn `Field*` (Standard Schema) |
| Phone number input       | Bare `<Input type="tel">`                        | `PhoneInput` (`InputGroup`, dial-code-only trigger `+62`, ISO in dropdown, `border-destructive` invalid, `h-10 md:h-9` mobile) |
| Binary data toggle       | `<Checkbox>` / custom `<button>` on-off         | shadcn Base UI `Switch` in `Field orientation="horizontal"` (invalid+checked uses `destructive` track) |

## References

- [TypeScript Patterns](REFERENCE.md#typescript-patterns)
- [API Contracts](REFERENCE.md#api-contracts)
- [ORM and Query Patterns](REFERENCE.md#orm-and-query-patterns)
- [UI Component Patterns (React example)](REFERENCE.md#react-component-patterns)
