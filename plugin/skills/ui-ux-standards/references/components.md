# UI Component & Overlay Reference Details

Extended component-level specifications referenced by `plugin/skills/ui-ux-standards/SKILL.md` so the core skill stays comfortably below the 8 KB (`8192`-byte) cap.

## Forms and Validation (`@tanstack/react-form` + shadcn `Field*`)

- Follow the official shadcn/ui TanStack Form guide (`https://ui.shadcn.com/docs/forms/tanstack-form`) and `base-lyra` `field` conventions.
- Build forms with `@tanstack/react-form` (`useForm`, `form.Field`, `validators: { onSubmit | onChange | onBlur }`) passing `zod/v4-mini` schemas directly via Standard Schema with no separate adapter.
- Compose inputs using official shadcn/ui primitives: `Field`, `FieldGroup`, `FieldLabel`, `FieldDescription`, `FieldError`, `FieldContent`, `FieldSet`, `FieldLegend`, `FieldSeparator`, and `FieldTitle`.
- Set `data-invalid` on `Field` and `aria-invalid` on the control when invalid. Avoid hand-rolled `useState` + `safeParse` forms or custom `FormField` wrappers.
- Keep `FormErrorAlert` strictly for form-level server or banner errors.
- Preserve `FormDrawer` `formId` submit wiring between the drawer footer submit trigger and `<form id={formId}>`.

## Phone Number Input (`PhoneInput`)

- Follow `https://ui.shadcn.com/docs/components/base/input-group`: wrap in `InputGroup` with `InputGroupInput` placed **before** `InputGroupAddon align="inline-start"` in DOM order.
- Multi-country apps use a searchable `Combobox` (searchable by country name, ISO code, or dial code) inside the addon; single-country apps use `InputGroupText` (for example `+62`).
- Keep the closed prefix trigger compact: display **dial code only** (for example `+62`, without ISO country code `ID`), while keeping the ISO code inside dropdown options (`Indonesia (ID) +62`).
- Use `border-destructive` / `ring-destructive/25` semantic tokens for invalid borders across `Input`, `Textarea`, `Select`, `Combobox`, `InputGroup`, and `DateRangePicker`.
- Ensure mobile trigger sizing is at least `h-10 md:h-9` (or `h-11` where `44px` tap target is required).

## Binary Data Toggles (`Switch`)

- Follow `https://ui.shadcn.com/docs/components/base/switch` (Base UI `Switch`) inside `Field` with `orientation="horizontal"`.
- Never build active/inactive or on/off data toggles with `<Checkbox>`, custom `<button>`, or hand-rolled pills.
- When a `Switch` is both invalid and checked, style its track with destructive tokens (`aria-invalid:data-checked:bg-destructive dark:aria-invalid:data-checked:border-destructive dark:aria-invalid:data-checked:bg-destructive`).

## Overlays: `Dialog`, `FormDrawer`, and `NestedFormDrawer`

- Use responsive Base UI drawers (`FormDrawer`: right-side on desktop/tablet `>= 768px`, bottom sheet with swipe handle on mobile `< 768px`; `NestedFormDrawer` for multi-step flows) for forms and detail panels.
- Reserve `Dialog` for alerts and confirmations (`role="alertdialog"`).
- **No redundant close controls:** Omit top-right `×` on **both** footer-driven `Dialog`s **and** footer-driven `FormDrawer`s (provide an explicit `showCloseButton` override only when no footer dismiss action exists). Conversely, omit redundant footer close buttons on header-dismissible informational dialogs.
- **Dialog signal emphasis pattern:** Use concentric signal rings (`data-slot="dialog-signal-pattern"`) and subtle static soda-bubble dots (`data-slot="dialog-signal-bubbles"`) calmly across both `centered` and `default` confirmation/summary layouts.
- **Narrow label+value pairs:** Inside compact dialogs (`<= max-w-md`), narrow cards, or mobile viewports, stack long descriptive labels above `shrink-0` figures or actions (`flex-col`) instead of squeezing them side-by-side.

## Scroll Fade & Collapsed Sidebar

- Apply shadcn `scroll-fade-y` or `scroll-fade-x` (`https://ui.shadcn.com/docs/utils/scroll-fade`) to scrollable lists, tables, drawers, dialogs, selects, comboboxes, and audit-log containers.
- Keep collapsed icon-mode sidebars scrollable (`overflow-y-auto overflow-x-hidden scroll-fade-y`) rather than switching to `overflow-visible` or `scroll-fade-none`.
- Render collapsed-sidebar hover tooltips through a **portal** `Tooltip` (`side="right"`), never clipped CSS `absolute left-full` spans inside an `overflow-y-auto` / `scroll-fade-y` container.
- Preserve the active menu indicator bar when collapsed (with optical centering) and adjust account popover `sideOffset` in collapsed mode so it clears the sidebar rail cleanly.

## Public HTTP Error Pages & Theme Hydration

- Design HTTP status error pages (`404`, `500`, etc.) with calm, theme-aware status layout (such as a dashed-wave SVG ribbon, bold status numeral, clear message, and pill CTAs) wired across root, app, onboarding, and access error boundaries.
- Hydrate the persisted theme storage key at the **root route** (`__root.tsx`) so public error boundaries (`404`/`500`) respect dark mode without flashing light mode.
