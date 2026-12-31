# Tactile Design Quick Rules and Checklist

Detailed tables extracted from `SKILL.md` so the primary skill stays at or below 8 KB. See also [tokens.md](tokens.md), [buttons-and-controls.md](buttons-and-controls.md), [surfaces-and-layering.md](surfaces-and-layering.md), [layout-and-hierarchy.md](layout-and-hierarchy.md), [motion.md](motion.md), [mobile.md](mobile.md), and [decisions.md](decisions.md).

## Tactile Treatment

| Part | Light | Dark |
| --- | --- | --- |
| Fill | `--surface-top` | parent + 2 steps for controls, + 1 for cards |
| Edge | 1px `rgb(ink / .08)` ring (`.07` on cards/modals) | solid 0.5px outline three steps above fill |
| Drop | `0 1px 2px 0 rgb(ink / .12)` | `0 1px 2px 0 rgb(0 0 0 / .5)` |
| Badge edge | 1px ring at 14% + drop at 16% of text colour | solid 0.5px `color-mix(in srgb, currentColor 34%, #000)` + black drop |

- Shadows stay crisp: card `0 3px 4px -2px`, menu `0 4px 8px -4px`, modal `0 6px 8px -4px`.
- Secondary buttons, utility pills (28px), badges (round, hue-3 fill / hue-11 text), copy actions (tick immediately, no toast), destructive triggers (white + red-11; confirm dialog uses solid red-9).

## Type, Controls, Surfaces, and Layout

- Heights: 36px desktop, 44px phone, 32 compact, 28 pills, 24 inline, 22 row icons, 20 badges.
- Floor: 14px minimum across all screens (15px body/controls and 16px fields on touch/phone).
- Radius: `--radius-tactile: max(var(--radius), 0.25rem)`; `full` for pills/badges.
- Focus: 2px `--focus-ring` (ink-10) meeting 3:1 contrast.
- Press: `scale(.97)` 150ms (`.92` at 22px, `.99` on cards).
- Columns: 800px read, 1200px data, 440px form/flow. Lists cap at 5-6 rows before pager/"View all".
- Tables: 38px rows, 0.5px dividers, `--shadow-table`, left-aligned, tabular figures.
- Motion (opt-in only): `cubic-bezier(.23, 1, .32, 1)`, 150-300ms, exits faster than entrances, reduced-motion crossfade.

## Never Ship Checklist

- More than one primary button per surface, or destructive styled as primary.
- Dark mode changing padding, height, radius, or border width; lit top edge or glow shadow in dark.
- Double borders, structural lines thicker than 0.5px, or contrast below 4.5:1 on actionable text.
- Actions placed below the data they act on (paging excepted), fake data, or layout jumps on load.
- Eyebrow labels, "Step 1 of 4" over progress bars, Title Case labels, em dashes, or toast on copy.
- `transition: all`, ease-in on UI, scaling from 0, hover-only information, or missing reduced-motion path.
- Touch targets under 44pt or fields under 16px on touch devices.
