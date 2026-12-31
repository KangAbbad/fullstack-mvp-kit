---
name: tactile-design
description: Design-engineering rules and the decision process behind tactile, layered, quiet product UI. Use when building, restyling or reviewing product interfaces such as dashboards, settings pages, onboarding flows, forms, modals and bottom sheets, menus, tables, cards, toasts, buttons and motion; when deciding primary versus secondary actions, how much data to show, where controls go or how hierarchy should read; when making UI feel tactile and layered in both light and dark mode; or when adapting this system to any typeface, brand colours and data.
---

# Tactile design

Interfaces built with this skill feel physical and quiet: soft ground, crisp raised white surfaces, one black primary action, controls that squeeze on press, and hierarchy driven by contrast steps instead of bold or colour. Remap roles (`ink-N`, `hue-N`) in [tokens.md](references/tokens.md) to match the project palette and typeface.

## Operating posture

- **Smallest change that fixes it.** Move in 2px, one ink step, or 5% opacity/scale.
- **Reuse before inventing.** Match existing role constants and keep stock library primitives and default animations intact unless custom styling or motion is requested.
- **Remove before adding.** Strip extra borders, containers, separators, icons, and decoration.
- **Match the neighbour.** Siblings share height, padding, radius, text size, and ink.
- **Borrow from the parent.** A control's fill, edge, and drop derive from the surface beneath it.
- **Light first, dark on purpose.** Design elevation per theme; sizes, spacing, and shapes never fork.
- **Show only what this state needs.** Never show fake data.
- **White on white** gets its edge from ring and drop, never from a fill change.
- **Check at zoom.** Inspect 4-8x in both themes with worst-case data.

## Decision order

1. **Hierarchy:** One primary action (ink-12 fill, ink-1 text); rank secondary (raised white), utility (pill/icon), tertiary (ghost/text). Destructive is never primary.
2. **Amount of data:** Fewest facts that answer the question; cap lists at 5-6 rows before pager or "View all".
3. **Placement:** 800px read, 1200px data, 440px form/flow. Actions sit right of the section title, above the data; paging sits below outside the card.
4. **Component:** Inline first; modal only for focused tasks or confirms (bottom sheet on phone); toast only for unseen results (never copy).
5. **Surface and layer:** Light raised = white + 1px ring + crisp 1px drop. Dark raised = 1-2 steps lighter + solid 0.5px outline + tight black drop. Fields are ink-3 wells.
6. **Type and spacing:** One weight, contrast steps (ink-12, 11, 10), 14px minimum floor across screens, 4px grid.
7. **Colour roles:** Neutral carries structure; hue carries status or identity (`-3` tint, `-11` text) and red-9 destructive confirm only.
8. **Motion gate (opt-in only):** Keep framework default animations. Never import custom motion libraries (`framer-motion`, `gsap`, `motion/react`) unless the user explicitly asks (`edit-guard.mjs`).
9. **Phone:** 44pt targets, 15px text floor (16px fields), 20px gutters, full-width stacked actions, dialogs as sheets.
10. **Review:** Catch 1px seams, double borders, wrapped labels, layout jumps, and unmatched siblings.

## References

- [rules-at-a-glance.md](references/rules-at-a-glance.md): full treatment tables, sizing, and Never Ship checklist.
- [tokens.md](references/tokens.md): role-based token system, surface step-shift, contrast gates, remapping.
- [buttons-and-controls.md](references/buttons-and-controls.md): button roles, states, fields, toggles, badges.
- [surfaces-and-layering.md](references/surfaces-and-layering.md): shadows, light/dark elevation, modals, sheets, tables.
- [layout-and-hierarchy.md](references/layout-and-hierarchy.md): columns, rhythm, empty/loading states, copy.
- [motion.md](references/motion.md): opt-in motion values, curves, springs, reduced motion.
- [mobile.md](references/mobile.md): breakpoints, touch targets, sheets, phone tables.
- [decisions.md](references/decisions.md): recurring decisions, pitfalls, worked example.
