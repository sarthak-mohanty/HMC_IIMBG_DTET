# Notes for AI coding tools working on this repo

The visual design is owned by `css/hmc-skin.css` and `js/hmc-skin.js`. Read `DESIGN.md` before changing any UI.

- Do not edit, remove or reorder the `hmc-skin.css` / `hmc-skin.js` tags in page `<head>`s. Add them to every new page.
- Do not hardcode colours, fonts, shadows or gradients. Use the CSS variables from `DESIGN.md`.
- Reuse existing component classes (`.card`, `.btn`, `.badge`, `.form-control`, `.tabs`, `.modal`…) instead of new inline styles.
- Backend or data changes must not touch the two skin files.
- Run `node scripts/design-guard.mjs` after UI changes.
