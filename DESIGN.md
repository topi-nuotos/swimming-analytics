# Aqua Insights design system

Light-mode only. One family (Inter). Blue carries identity and interaction; teal carries aquatic energy and positive movement. Every value below lives in `:root` in `web/styles.css`; nothing outside `:root` uses a colour literal, and charts read the same tokens through `web/charts/theme.js`.

## Colour

### Blue ramp (identity and interaction)

| Token | Value | Use |
|---|---|---|
| `--brand-deep` | `#0a3a72` | sidebar rail, gradient start, `theme-color` |
| `--accent` | `#0d4f96` | primary actions, active chips, links, focus ring, focus chart series |
| `--accent-hover` | `#0b4382` | hover on filled accent controls |
| `--accent-ink` | `#072a57` | text on `--accent-soft`, active pill text |
| `--accent-soft` | `#dceaf8` | selected rows, row hover, empty states |
| `--blue-mid` | `#2f7fd6` | secondary chart series |

### Teal ramp (aquatic energy)

| Token | Value | Use |
|---|---|---|
| `--accent-teal` | `#0a6f84` | section labels, positive deltas (text) |
| `--teal-line` | `#0a8aa3` | teal strokes |
| `--teal-bright` | `#14b8cf` | chart bands and area fills (always at low alpha) |
| `--accent-teal-soft` | `#daf2f6` | positive delta pill background |

### Neutrals (blue-tinted)

| Token | Value | Use |
|---|---|---|
| `--bg` | `#f4f8fc` | page background |
| `--surface` | `#ffffff` | cards, panels, dialog |
| `--surface-2` | `#f8fbfe` | even table rows |
| `--surface-sunken` | `#eef4fb` | sticky table headers, segmented-control track, hover wells |
| `--line` | `#d4dde8` | control borders, table header rule, chart axis |
| `--line-soft` | `#e6edf5` | card hairlines, row rules, chart grid |
| `--ink` | `#0e1b2e` | body text |
| `--muted` | `#46566c` | secondary text, labels, chart ticks, median line |
| `--muted-2` | `#5b6b80` | tertiary text, placeholders |
| `--band` / `--band-2` | `#e3ebf4` / `#edf2f8` | neutral bars, skeleton shimmer |
| `--text` / `--border` | aliases of `--ink` / `--line` | older call sites |

### On-brand (text and controls on the rail and gradient header)

| Token | Value |
|---|---|
| `--on-brand` | `#ffffff` |
| `--on-brand-soft` | white 86% (inactive nav item) |
| `--on-brand-muted` | white 78% (group labels, logo subtitle) |
| `--on-brand-line` | white 16% (rail dividers) |
| `--on-brand-hover` / `--on-brand-press` | white 12% / 18% |
| `--ctl-on-brand`, `--ctl-on-brand-hover`, `--ctl-on-brand-press` | deep blue 28% / 40% / 50% (header pills) |
| `--ctl-on-brand-line`, `--ctl-on-brand-line-2` | white 24% / 45% (header pill borders) |

### State

| Token | Value | Use |
|---|---|---|
| `--ok` | `#0f7a4a` | records, positive status text |
| `--warn` | `#b45309` | warnings, negative chart bars |
| `--warn-ink` | `#92400e` | text on `--warn-soft`, negative delta text |
| `--warn-soft` | `#fdf0dc` | warning banners, negative delta pill |
| `--warn-line` | `#f2c98a` | warning borders |
| `--danger` | `#c0352b` | destructive hover |
| `--pin` / `--pin-soft` | `#c2410c` / `#fde6d3` | pinned swimmer marker |

### Chart series

Charts never hard-code colours: `web/charts/theme.js` reads these through `tokenPalette()`, so a token change restyles every chart.

| Token | Value | Use |
|---|---|---|
| `--series-1` … `--series-5` | `#0d4f96`, `#0e9fb5`, `#2f7fd6`, `#0a6f84`, `#072a57` | compared clubs and swimmers, in order. Slots 3 to 5 also get a dash pattern (`PALETTE_DASH`), so neighbouring blues stay apart without relying on hue; legends draw the same dash. |
| `--cohort-1` … `--cohort-8` | `#0d4f96`, `#0e9fb5`, `#d08a12`, `#6b4fbb`, `#2f9e5b`, `#c2417a`, `#2f7fd6`, `#5b6b80` | birth-year cohorts on Ikäryhmävertailu, which can show eight at once and so needs hues beyond the blue family |
| `--series-women` / `--series-men` | `#46566c` / `#a9b8c8` | gender split bars |

Area fills and the national percentile band use `--teal-bright` at low alpha. The focus line gets an area fill only when nothing else is drawn under it (no band, no comparisons), so the band's white interior stays white.

### Overlay

`--scrim: rgba(7, 42, 87, 0.48)` behind the enlarged-chart dialog.

### Gradient

`--grad-hero: linear-gradient(118deg, #0a3a72 0%, #0d4f96 50%, #0e7f99 100%)`. Used only on the page header. The end stop is `#0e7f99`, not the brighter teal, so white text holds AA across the whole band.

### Verified contrast pairs (WCAG AA)

| Foreground | Background | Ratio |
|---|---|---|
| `--ink` | `--bg` | 16.2:1 |
| `--muted` | `--surface` | 7.5:1 |
| `--muted` | `--bg` | 7.0:1 |
| `--muted-2` | `--surface` | 5.4:1 |
| `--accent` | `--surface` | 8.2:1 |
| `--accent-ink` | `--accent-soft` | 11.6:1 |
| `--accent-teal` | `--accent-teal-soft` | 5.0:1 |
| `--warn-ink` | `--warn-soft` | 6.3:1 |
| white | `--brand-deep` | 11.3:1 |
| white | `#0e7f99` (gradient end) | 4.7:1 |
| white 78% | `--brand-deep` | 7.5:1 |

## Elevation

Border at rest **or** shadow when floating, never both.

| Token | Value | Use |
|---|---|---|
| `--shadow-1` | `0 1px 3px` blue 10% | active segment, small lifts |
| `--shadow-2` (`--shadow`) | `0 6px 12px` blue 14% + `0 1px 3px` blue 8% | dropdowns, tooltips, chart dialog |

Resting cards use a 1px `--line-soft` border and no shadow. Nothing pairs a border with a blur of 16px or more.

## Shape

`--radius` 12px (cards), `--radius-sm` 8px (controls, nav items), `--radius-xs` 6px (inputs, tooltips). Chips and pills are fully rounded. No card exceeds 16px (the dialog uses 16px).

## Layout

`--rail-w` 232px (72px collapsed, always collapsed below 900px). `--header-h` 72px: the gradient page header and the rail's brand row share it so their bottom edges line up. At 900px and up the data pages fit one screen (tables and lists scroll inside their card). Below 900px they release that fixed height: the stats card stacks above the content, charts go one per row, filter chips wrap, and the page scrolls. Below 600px the header wraps and the title drops to `--fs-h2`. Layering: `--z-sticky` 10, `--z-dropdown` 20, `--z-tooltip` 60.

## Type

Inter. Fixed rem scale (no `clamp()` on headings), `text-wrap: balance` on h1 to h3.

| Token | Size | Use |
|---|---|---|
| `--fs-title` | 1.5rem | page title in the header |
| `--fs-h2` | 1.25rem | dialog title |
| `--fs-h3` | 1.0625rem | card titles |
| `--fs-body` | 0.9375rem | body |
| `--fs-md` | 0.875rem | nav items, sub-tabs, dense body |
| `--fs-sm` | 0.8125rem | controls, table cells, descriptions |
| `--fs-xs` | 0.75rem | compact table cells, legends, pills |
| `--fs-label` | 0.6875rem | uppercase labels (600, 0.06em tracking, four words or fewer) |
| `--fs-kpi` | 2.25rem | KPI values (700, tabular numerals) |

## Motion

| Token | Value |
|---|---|
| `--dur-fast` | 120ms (hover, press) |
| `--dur` | 180ms (state changes, popovers) |
| `--dur-slow` | 240ms (page enter, rail collapse, sub-tab underline) |
| `--ease-out` | `cubic-bezier(0.22, 1, 0.36, 1)` |

Content is visible by default; motion only enhances it. Page and KPI reveals go through `safeAnimate()` in `web/ui/shell.js`, which skips animation in hidden tabs and force-finishes after the expected end. Charts draw in once (about 600ms) on creation, never on in-place updates. One `prefers-reduced-motion: reduce` block removes every animation and transition.
