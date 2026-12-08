// Design guard: run `node scripts/design-guard.mjs` before deploying.
// Fails if a page is missing the skin, or if new hardcoded colours were added
// to inline styles (use the tokens in css/hmc-skin.css instead).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const BASELINE = 79; // legacy colours left on purpose (white text, shadows, calendar legend). Never raise it.
const skip = new Set(['verify-setup.html']);
const pages = ['.', 'admin', 'events'].flatMap(d =>
  fs.readdirSync(path.join(ROOT, d)).filter(f => f.endsWith('.html') && !skip.has(f)).map(f => path.join(d, f)));
const sources = [...pages, ...fs.readdirSync(path.join(ROOT, 'js')).filter(f => f.endsWith('.js')).map(f => path.join('js', f))];

let failed = false;
for (const p of pages) {
  const s = fs.readFileSync(path.join(ROOT, p), 'utf8');
  if (!s.includes('hmc-skin.css') || !s.includes('hmc-skin.js')) { console.log(`✗ ${p} does not load css/hmc-skin.css + js/hmc-skin.js`); failed = true; }
}
let count = 0; const where = {};
for (const f of sources) {
  const s = fs.readFileSync(path.join(ROOT, f), 'utf8');
  for (const m of s.matchAll(/style\s*=\s*"([^"]*)"/g)) {
    const n = (m[1].match(/#[0-9a-fA-F]{6}\b|rgba?\(\s*\d/g) || []).length;
    if (n) { count += n; where[f] = (where[f] || 0) + n; }
  }
}
if (count > BASELINE) {
  console.log(`✗ ${count} hardcoded colours in inline styles (allowed: ${BASELINE}). Use var(--ink), var(--muted), var(--leaf)…`);
  Object.entries(where).sort((a, b) => b[1] - a[1]).slice(0, 8).forEach(([f, n]) => console.log(`   ${n}  ${f}`));
  failed = true;
}
console.log(failed ? '\nDesign guard failed.' : `✓ Design guard passed (${pages.length} pages, ${count} legacy inline colours).`);
process.exit(failed ? 1 : 0);
