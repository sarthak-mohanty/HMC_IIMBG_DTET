# HMC Portal design system

The portal's look lives in two files that load last on every page:

| File | What it does |
|---|---|
| `css/hmc-skin.css` | Fonts, colour tokens, every component style, light and dark themes, mobile rules |
| `js/hmc-skin.js` | Presentation only: page entrance, "Good morning" greeting, highlights for the current meal and today's menu row |

Nothing else in the app depends on them, and they depend on nothing but class names. Backend, database and logic changes (Supabase, `js/db/*`, page scripts) cannot break the look as long as the rules below are followed.

## Direction

Calm, exact, everyday. Ink on paper with one green accent. The interface steps back so the day's information (meals, laundry, notices, tasks) is what you see.

**Signature:** green always means *now*. The current or next meal, today's row in the menu, the page you are on, a completed task. Nothing else is green.

## Tokens

| Token | Light | Dark | Use |
|---|---|---|---|
| `--paper` | `#F2F3EF` | `#0E100E` | page background |
| `--surface` | `#FCFCFA` | `#161816` | panels |
| `--surface-2` | `#EAEBE6` | `#1E211E` | wells, tracks, chips |
| `--ink` | `#161816` | `#ECEDE8` | text, primary buttons, active nav |
| `--ink-2` | `#454943` | `#C3C7BE` | secondary text |
| `--muted` | `#6B7068` | `#979C93` | labels, meta (≥4.5:1) |
| `--line` / `--line-2` | `#E0E2DB` / `#CDD0C6` | `#262A25` / `#353A33` | borders |
| `--leaf` | `#8ED852` | `#9BE05A` | the accent fill (ink text on it) |
| `--leaf-ink` | `#2F6E18` | `#A9E873` | accent as text |
| `--bad`, `--warn` | red / amber | red / amber | errors and warnings only |

Old names (`--brand-primary`, `--text-muted`, `--bg-surface`…) still work and point at these.

- **Type:** Onest (self-hosted, `assets/fonts`), one family for everything. JetBrains Mono only for IDs like `#HMC_27_001`. Numbers use tabular figures.
- **Shape:** panels 18–20px, fields 12px, buttons, tabs, chips and badges are full pills.
- **Depth:** panels are separated by tone and a 1px line, not shadows. Only menus, modals and toasts float.
- **Labels:** sentence case. No uppercase micro-labels, no letter-spaced eyebrows.
- **Motion:** one soft rise when a page opens (≤520ms, ease-out), a crossfade between pages, 140–220ms state changes. All of it switches off under "reduce motion".
- **Logo:** the committee's own badge (`assets/hmc-logo.png` / `.jpg`), always shown whole on its white disc.
- **Login background:** `assets/media/login-ambient.*`, a 12-second loop of window-blind light on a wall (rendered for this project, ~115 KB). It sits behind a solid sign-in card, is muted, never shows under "reduce motion", and is swapped for its still poster on slow data-saver connections.
- **Theme switch:** a 1-second "blinds" reveal of the new theme (View Transitions API), echoing the login video. Browsers without support switch instantly.

## Rules for future changes (people and AI tools)

1. Never hardcode a colour. Use a token: `color: var(--muted)`, `background: var(--surface)`.
2. Build new UI from existing classes: `.card`, `.btn .btn-primary|secondary|danger|success`, `.badge`, `.form-control`, `.form-label`, `.tabs/.tab`, `.tab-btn`, `.table-wrapper`, `.modal-overlay/.modal`, `.empty-state`. They are styled automatically.
3. Every new page needs these two lines at the end of `<head>`:
   ```html
   <link rel="stylesheet" href="css/hmc-skin.css">
   <script type="module" src="js/hmc-skin.js"></script>
   ```
4. Page-specific styling goes at the bottom of `css/hmc-skin.css` under a "Page sections" heading, scoped to that page's IDs.
5. Before deploying, run `node scripts/design-guard.mjs`. It fails if a page is missing the skin or new hardcoded colours appear.
