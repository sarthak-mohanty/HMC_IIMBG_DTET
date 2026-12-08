// ============================================================================
// Switch the app's imports from Firebase to the Supabase compat layer (js/db/).
//   node scripts/switch-imports.mjs           → preview: lists every change, writes nothing
//   node scripts/switch-imports.mjs --apply   → rewrites the import lines
// Only import specifiers change; no other code is touched.
// js/firebase-config.js, firestore.rules, firebase.json stay as they are.
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const APPLY = process.argv.includes('--apply');

const files = [
  ...fs.readdirSync(path.join(ROOT, 'js')).filter(f => f.endsWith('.js')).map(f => `js/${f}`),
  ...fs.readdirSync(ROOT).filter(f => f.endsWith('.html')),
  ...['admin', 'events'].flatMap(d => fs.readdirSync(path.join(ROOT, d)).filter(f => f.endsWith('.html')).map(f => `${d}/${f}`)),
].filter(f => f !== 'js/firebase-config.js' && !f.startsWith('js/db/'));

const MODULES = { firestore: 'firestore.js', auth: 'auth.js', storage: 'storage.js', app: 'app.js' };

let total = 0;
const report = [];
for (const rel of files) {
  const abs = path.join(ROOT, rel);
  const src = fs.readFileSync(abs, 'utf8');
  const dir = path.posix.dirname(rel);
  const toDb = file => {
    let p = path.posix.relative(dir, `js/db/${file}`);
    return p.startsWith('.') ? p : `./${p}`;
  };
  const changes = [];
  let out = src.replace(/https:\/\/www\.gstatic\.com\/firebasejs\/[\d.]+\/firebase-(firestore|auth|storage|app)\.js/g, (m, mod) => {
    const to = toDb(MODULES[mod]); changes.push([m, to]); return to;
  });
  out = out.replace(/(['"])((?:\.\.?\/)+(?:js\/)?)firebase-config\.js\1/g, (m, q, prefix) => {
    const resolved = path.posix.normalize(path.posix.join(dir, prefix, 'firebase-config.js'));
    if (resolved !== 'js/firebase-config.js') return m;
    const to = q + toDb('config.js') + q; changes.push([m, to]); return to;
  });
  if (changes.length) {
    total += changes.length;
    report.push(`${rel}  (${changes.length})`);
    for (const [from, to] of changes) report.push(`    ${from.replace(/^['"]|['"]$/g, '')}  →  ${to.replace(/^['"]|['"]$/g, '')}`);
    if (APPLY) fs.writeFileSync(abs, out);
  }
}
console.log(report.join('\n'));
console.log(`\n${total} import specifiers in ${report.filter(l => !l.startsWith(' ')).length} files ${APPLY ? 'REWRITTEN' : 'would change (preview only, nothing written)'}`);
