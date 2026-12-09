// ============================================================================
// Add the batch's students to the hostel roster (hostel_students) with random
// hostel, room, email and mobile. No logins are created.
// ----------------------------------------------------------------------------
//   node scripts/seed-students.mjs
//
// • Names, roll numbers (MBA/XXXX/11) and gender come from the gitignored
//   supabase/.students.json, so real names never land in this public repo.
// • Boys are spread across TILAK / PATEL / AZAD, girls go to ATRI. Rooms the
//   demo logins already use (seed-supabase.mjs) are left free for them.
// • Same output every run (fixed random seed). Students no longer in the file
//   are removed from the roster. Run seed-supabase.mjs first.
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { supabaseConfig } from '../js/db/supabase-config.js';
import { HOSTELS, roomsOf, hostelDoc } from './hostels.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const STUDENTS_FILE = path.join(ROOT, 'supabase/.students.json');
const LOGINS_JSON = path.join(ROOT, 'supabase/.seed-logins.json');
const { url: URL_, anonKey: KEY } = supabaseConfig;
const BATCH = 2025;
const ID_PREFIX = 'stu_';

if (!fs.existsSync(STUDENTS_FILE)) throw new Error('supabase/.students.json not found');
const { students } = JSON.parse(fs.readFileSync(STUDENTS_FILE, 'utf8'));
const logins = JSON.parse(fs.readFileSync(LOGINS_JSON, 'utf8'));

async function api(pathname, { method = 'POST', body, token } = {}) {
  const r = await fetch(URL_ + pathname, {
    method,
    headers: { apikey: KEY, Authorization: `Bearer ${token || KEY}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json; try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  if (!r.ok) throw new Error(`${pathname}: ${r.status} ${typeof json === 'string' ? json : JSON.stringify(json)}`);
  return json;
}
async function commit(token, writes) {
  for (let i = 0; i < writes.length; i += 40) {
    await api('/rest/v1/rpc/fs_commit', { token, body: { p_writes: writes.slice(i, i + 40), p_reads: [] } });
  }
}

// Deterministic random numbers so re-runs give everyone the same room.
let seed = 20252027;
const rand = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

// ── Sign in as the first admin ──────────────────────────────────────────────
const admin = logins.priyadarshini;
const { access_token: token } = await api('/auth/v1/token?grant_type=password', { body: { email: admin.email, password: admin.password } });

// ── Current roster: keep rooms used by the demo people, find old student rows ─
const existing = await api('/rest/v1/hostel_students?select=id,data', { method: 'GET', token });
const taken = new Set(existing.filter(r => !r.id.startsWith(ID_PREFIX)).map(r => `${r.data.hostelId}|${r.data.roomNo}`));
const demoEmails = new Set(existing.filter(r => !r.id.startsWith(ID_PREFIX)).map(r => r.data.email));

// ── Assign hostels and rooms ────────────────────────────────────────────────
const free = Object.fromEntries(HOSTELS.map(h => [h.id, shuffle(roomsOf(h).filter(r => !taken.has(`${h.id}|${r}`)))]));
const boysHostels = HOSTELS.filter(h => h.gender === 'M');
const girlsHostel = HOSTELS.find(h => h.gender === 'F');
const usedEmails = new Set(demoEmails);
const emailFor = name => {
  const parts = name.toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter(Boolean);
  const base = parts.length > 1 ? `${parts[0]}.${parts[parts.length - 1]}` : parts[0];
  let email = `${base}.demo@iimbg.ac.in`, n = 2;
  while (usedEmails.has(email)) email = `${base}${n++}.demo@iimbg.ac.in`;
  usedEmails.add(email);
  return email;
};

let boyTurn = 0;
const writes = shuffle([...students]).map(s => {
  const hostel = s.gender === 'F' ? girlsHostel : boysHostels[boyTurn++ % boysHostels.length];
  const roomNo = free[hostel.id].pop();
  if (!roomNo) throw new Error(`${hostel.name} is full: add floors in scripts/hostels.mjs`);
  const mobile = `+91 ${6 + Math.floor(rand() * 4)}${String(Math.floor(rand() * 1e4)).padStart(4, '0')} ${String(Math.floor(rand() * 1e5)).padStart(5, '0')}`;
  return {
    op: 'set', table: 'hostel_students', parent: '', id: ID_PREFIX + s.reg.replace(/\//g, '_'),
    data: {
      hostelId: hostel.id, hostelName: hostel.name, hostelCode: hostel.code, roomNo,
      rollNo: s.reg, name: s.name, email: emailFor(s.name), batch: BATCH, mobile,
      importedAt: new Date('2025-07-01T09:00:00Z').toISOString(),
    },
  };
});

// Old student rows that are no longer in the file
const keep = new Set(writes.map(w => w.id));
const stale = existing.filter(r => r.id.startsWith(ID_PREFIX) && !keep.has(r.id))
  .map(r => ({ op: 'delete', table: 'hostel_students', parent: '', id: r.id }));

const hostelWrites = HOSTELS.map(h => ({ op: 'set', table: 'hostels', parent: '', id: h.id, data: hostelDoc(h, new Date('2025-06-01T00:00:00Z').toISOString()) }));

await commit(token, [...hostelWrites, ...writes, ...stale]);

const count = id => writes.filter(w => w.data.hostelId === id).length;
console.log(`roster: ${writes.length} students written, ${stale.length} old rows removed`);
HOSTELS.forEach(h => console.log(`  ${h.name.padEnd(6)} ${String(count(h.id)).padStart(3)} students + ${[...taken].filter(t => t.startsWith(h.id + '|')).length} demo, ${h.rooms} rooms`));
