// ============================================================================
// Seed the Supabase project with dummy data for the HMC Portal (course project)
// ----------------------------------------------------------------------------
//   node scripts/seed-supabase.mjs
//
// • Creates 8 admin logins + 2 student logins through normal public sign-up
//   (anon key only, no secret keys). Passwords are generated once and saved to
//   supabase/.seed-logins.json + supabase/.seed-logins.md (both gitignored).
// • Fills every table with sample data, signed in as the first admin, so all
//   Row Level Security rules are enforced exactly as they are for the app.
// • Safe to re-run: fixed document ids, existing logins are reused.
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { supabaseConfig } from '../js/db/supabase-config.js';
import { HOSTELS, hostelOf, hostelDoc } from './hostels.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const LOGINS_JSON = path.join(ROOT, 'supabase/.seed-logins.json');
const LOGINS_MD = path.join(ROOT, 'supabase/.seed-logins.md');
const { url: URL_, anonKey: KEY } = supabaseConfig;

// ── People ──────────────────────────────────────────────────────────────────
const ADMINS = [
  { key: 'priyadarshini', name: 'Priyadarshini', post: 'Chairperson', category: 'hmc', hostelId: 'h3', roomNo: '105' },
  { key: 'rahul', name: 'Rahul Rai', post: 'Head', category: 'mess', hostelId: 'h1', roomNo: '112' },
  { key: 'shiv', name: 'Shiv', post: 'Head', category: 'hostel', hostelId: 'h2', roomNo: '204' },
  { key: 'shobit', name: 'Shobit', post: 'Head', category: 'laundry', hostelId: 'h1', roomNo: '118' },
  { key: 'aakib', name: 'Aakib', post: 'Head', category: 'maintenance', hostelId: 'h2', roomNo: '210' },
  { key: 'ahan', name: 'Ahan', post: 'Head', category: 'content', hostelId: 'h1', roomNo: '305' },
  { key: 'marshal', name: 'Marshal', post: 'Head', category: 'events', hostelId: 'h2', roomNo: '312' },
  { key: 'sneha', name: 'Sneha Rajput', post: 'Head', category: 'hmc', hostelId: 'h3', roomNo: '208' },
  { key: 'sarthak', name: 'Sarthak Mohanty', post: 'Head', category: 'hmc', hostelId: 'h1', roomNo: '220' },
];
const STUDENTS = [
  { key: 'dhairya', name: 'Dhairya', roll: 'MBA/9101/11', hostelId: 'h1', roomNo: '108' },
  { key: 'divyanshu', name: 'Divyanshu', roll: 'MBA/9102/11', hostelId: 'h2', roomNo: '115' },
];
// Real roll numbers (MBA/XXXX/11) for the demo people come from the gitignored
// supabase/.students.json when it exists; otherwise placeholders are used.
const STUDENTS_FILE = path.join(ROOT, 'supabase/.students.json');
const DEMO_ROLLS = fs.existsSync(STUDENTS_FILE) ? JSON.parse(fs.readFileSync(STUDENTS_FILE, 'utf8')).demoRolls || {} : {};
[...ADMINS, ...STUDENTS].forEach(p => { p.hostelName = hostelOf(p.hostelId).name; p.roll = DEMO_ROLLS[p.key] || p.roll; });
const emailOf = k => `${k}.demo@iimbg.ac.in`;
const GRAD = 2027;

// ── Helpers ─────────────────────────────────────────────────────────────────
const ts = iso => ({ __type: 'timestamp', value: new Date(iso).toISOString() });
const NOW = { __op: 'serverTimestamp' };
const daysAgo = n => new Date(Date.now() - n * 864e5);
const dateStr = d => d.toISOString().slice(0, 10);
// Passwords never live in this (public) repo:
//  • existing ones are reused from the gitignored supabase/.seed-logins.json
//  • set HMC_SEED_PASSWORD_SUFFIX to give everyone "<FirstName><suffix>" (easy to remember)
//  • otherwise new people get a random password
const PASSWORD_SUFFIX = process.env.HMC_SEED_PASSWORD_SUFFIX || '';
const passwordFor = (p, previous) => PASSWORD_SUFFIX ? `${p.name.split(' ')[0]}${PASSWORD_SUFFIX}`
  : previous || 'Hmc-' + crypto.randomBytes(6).toString('base64url') + '9';
const LOGINS_ONLY = process.argv.includes('--logins-only'); // update logins + add new people, keep all other data

async function api(pathname, { method = 'POST', body, token } = {}) {
  const r = await fetch(URL_ + pathname, {
    method,
    headers: { apikey: KEY, Authorization: `Bearer ${token || KEY}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json; try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { ok: r.ok, status: r.status, json };
}

// Signs up (new person) or signs in, then moves the account to `password` if it used an older one.
async function ensureLogin(email, password, previousPassword) {
  let r = await api('/auth/v1/signup', { body: { email, password } });
  if (r.ok && r.json?.access_token) return { uid: r.json.user.id, token: r.json.access_token, created: true };
  for (const pw of [password, previousPassword].filter(Boolean)) {
    r = await api('/auth/v1/token?grant_type=password', { body: { email, password: pw } });
    if (r.ok && r.json?.access_token) {
      const token = r.json.access_token;
      if (pw !== password) {
        const u = await api('/auth/v1/user', { method: 'PUT', token, body: { password } });
        if (!u.ok) throw new Error(`password change failed for ${email}: ${u.status} ${JSON.stringify(u.json)}`);
      }
      return { uid: r.json.user.id, token, created: false };
    }
  }
  throw new Error(`login failed for ${email}: ${r.status} ${JSON.stringify(r.json)}`);
}

async function commit(token, writes) {
  for (let i = 0; i < writes.length; i += 40) {
    const r = await api('/rest/v1/rpc/fs_commit', { token, body: { p_writes: writes.slice(i, i + 40), p_reads: [] } });
    if (!r.ok) throw new Error(`fs_commit failed: ${r.status} ${JSON.stringify(r.json)}`);
  }
}
const set = (table, id, data, parent = '') => ({ op: 'set', table, parent, id, data });

// ── 1. Logins ───────────────────────────────────────────────────────────────
const saved = fs.existsSync(LOGINS_JSON) ? JSON.parse(fs.readFileSync(LOGINS_JSON, 'utf8')) : {};
const people = {};
for (const p of [...ADMINS.map(a => ({ ...a, role: 'admin' })), ...STUDENTS.map(s => ({ ...s, role: 'student' }))]) {
  const email = emailOf(p.key);
  const password = passwordFor(p, saved[p.key]?.password);
  const { uid, token, created } = await ensureLogin(email, password, saved[p.key]?.password);
  people[p.key] = { ...p, email, password, uid, token, created };
  console.log(`login ok  ${p.role.padEnd(7)} ${email}${created ? '  (new)' : ''}`);
}
fs.writeFileSync(LOGINS_JSON, JSON.stringify(Object.fromEntries(
  Object.entries(people).map(([k, p]) => [k, { name: p.name, role: p.role, email: p.email, password: p.password, uid: p.uid }])), null, 2));
fs.writeFileSync(LOGINS_MD, [
  '# HMC Portal: dummy logins (local only, gitignored)', '',
  'Live site: https://hmc-iimbg-portal.netlify.app', '',
  '**Your login:** Sarthak Mohanty (HMC Head, admin), first row below.', '',
  '| Name | Role | Post / Roll | Email | Password |', '|---|---|---|---|---|',
  ...[people.sarthak, ...Object.values(people).filter(p => p.key !== 'sarthak')].map(p => `| ${p.name} | ${p.role} | ${p.post ? `${p.post} (${p.category})` : p.roll} | ${p.email} | \`${p.password}\` |`),
  '',
].join('\n'));

const admin = people.priyadarshini;
const A = ADMINS.map(a => people[a.key]);
const uidOf = k => people[k].uid;
const uniq = i => `#HMC_${String(GRAD).slice(-2)}_${String(i + 1).padStart(3, '0')}`;
A.forEach((a, i) => { a.uniqueId = uniq(i); });
const S = STUDENTS.map(s => people[s.key]);

// ── 2. Bootstrap: first admin profile + setup flag (allowed before setup exists) ──
const userDoc = (a, i) => ({
  uniqueId: a.uniqueId, name: a.name, email: a.email, role: 'admin', post: a.post, category: a.category,
  title: `${a.category === 'hmc' ? 'HMC' : a.category[0].toUpperCase() + a.category.slice(1)} ${a.post}`,
  dob: `2001-0${(i % 9) + 1}-1${i}`, contact: `+91 90000 000${String(i + 1).padStart(2, '0')}`,
  graduationYear: GRAD, supervisorId: i === 0 ? null : admin.uid, profilePicUrl: null,
  hostelName: a.hostelName, hostelId: a.hostelId, roomNo: a.roomNo,
  isCurrent: true, accessRevoked: false,
  trackRecord: { assigned: 3 + i, completed: 2 + (i % 3), avgRating: 4 + (i % 2) * 0.5, ratings: [4, 5] },
  createdAt: NOW,
});
if (!LOGINS_ONLY) {
  await commit(admin.token, [set('users', admin.uid, userDoc(admin, 0))]);
  await commit(admin.token, [set('meta', 'setup', { adminCreated: true, adminUid: admin.uid })]);
}

// ── 3. Everything else, as the admin ────────────────────────────────────────
const W = [];
A.forEach((a, i) => {
  if (i > 0) W.push(set('users', a.uid, userDoc(a, i)));
  W.push(set('uniqueids', a.uniqueId, { uid: a.uid, name: a.name }));
});
W.push(set('counters', String(GRAD), { count: A.length }));

S.forEach(s => W.push(set('users', s.uid, {
  name: s.name, email: s.email, roll: s.roll, graduationYear: GRAD, batch: GRAD - 2, role: 'student',
  hostelName: s.hostelName, hostelId: s.hostelId, roomNo: s.roomNo, profilePicUrl: null,
  accessRevoked: false, createdAt: NOW,
})));

// hostels + students
HOSTELS.forEach(h => W.push(set('hostels', h.id, hostelDoc(h, daysAgo(120).toISOString()))));
const HS = [
  ...S.map(s => ({ id: `hs_${s.key}`, hostelId: s.hostelId, roomNo: s.roomNo, rollNo: s.roll, name: s.name, email: s.email })),
  // every login is on the roster so their profile shows hostel + room
  ...A.map((a, i) => ({ id: `hs_${a.key}`, hostelId: a.hostelId, roomNo: a.roomNo, rollNo: a.roll || `MBA/${9001 + i}/11`, name: a.name, email: a.email })),
  { id: 'hs_aarav', hostelId: 'h1', roomNo: '109', rollNo: 'MBA/9201/11', name: 'Aarav Mehta', email: 'aarav.demo@iimbg.ac.in' },
  { id: 'hs_isha', hostelId: 'h3', roomNo: '207', rollNo: 'MBA/9202/11', name: 'Isha Verma', email: 'isha.demo@iimbg.ac.in' },
  { id: 'hs_kabir', hostelId: 'h2', roomNo: '116', rollNo: 'MBA/9203/11', name: 'Kabir Singh', email: 'kabir.demo@iimbg.ac.in' },
];
HS.forEach((h, i) => {
  const hostel = hostelOf(h.hostelId);
  W.push(set('hostel_students', h.id, { ...h, id: undefined, hostelName: hostel.name, hostelCode: hostel.code, batch: GRAD - 2, mobile: `+91 90000 1${String(i).padStart(2, '0')}`, importedAt: daysAgo(100).toISOString() }));
});

// meta (based on the real public meta docs)
W.push(set('meta', 'equipment_catalog', { items: [
  { id: 'speakers', name: 'Speakers / PA System', category: 'AV', stock: 5 }, { id: 'projector', name: 'Projector', category: 'AV', stock: 3 },
  { id: 'mic', name: 'Microphone Set', category: 'AV', stock: 6 }, { id: 'tables', name: 'Folding Tables', category: 'Furniture', stock: 20 },
  { id: 'chairs', name: 'Extra Chairs', category: 'Furniture', stock: 50 }, { id: 'extension', name: 'Extension Cords', category: 'Electrical', stock: 10 },
  { id: 'cricket', name: 'Cricket Kit', category: 'Sports', stock: 2 }, { id: 'football', name: 'Football', category: 'Sports', stock: 4 },
  { id: 'generator', name: 'Generator', category: 'Electrical', stock: 1 }, { id: 'camera', name: 'DSLR Camera', category: 'AV', stock: 1 },
] }));
W.push(set('meta', 'hostel', {
  hygieneAreas: ['Washroom / Toilet', 'Corridor', 'Common Room', 'Hostel Room', 'Staircase', 'Water Cooler Area', 'Mess / Dining', 'Entrance / Gate', 'Other'],
  blocks: ['Block A', 'Block B', 'Block C', 'Mess'], tdsThresholds: { excellent: 150, good: 300, fair: 500 },
}));
const MENU_CATS = {
  'Main Course': ['Paneer Butter Masala', 'Mix Veg Dry', 'Aloo Gobhi', 'Rajma Masala', 'Chole Masala', 'Kadhi Pakoda'],
  Daal: ['Moong Daal', 'Masoor Daal', 'Chana Daal', 'Toor Daal', 'Makhani Daal'],
  Rotis: ['Tandoori Roti', 'Butter Roti', 'Naan', 'Plain Chapati', 'Aloo Paratha'],
  Sides: ['Green Salad', 'Boondi Raita', 'Mixed Pickle', 'Papad'],
  Dessert: ['Kheer', 'Gulab Jamun', 'Rasgulla', 'Jalebi'],
  Beverages: ['Milk', 'Tea', 'Coffee', 'Butter Milk', 'Lemonade'],
};
W.push(set('meta', 'menu', {
  categories: MENU_CATS, feedbackStartDay: 20, feedbackEndDay: 24, feedbackMode: 'auto',
  currentMenuId: 'menu_dec', allowedDesigners: [uidOf('rahul')],
}));
W.push(set('meta', 'openings', { limits: { Chairperson: 1, 'Hmc Head': 2, 'Mess Head': 3, 'Mess Member': 10, 'Hostel Head': 3, 'Hostel Member': 10, 'Laundary Head': 2, 'Laundary Member': 10, 'Maintenance Head': 2, 'Maintenance Member': 10, 'Content Head': 2 } }));

// menus
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MEALS = ['Breakfast', 'Lunch', 'Snacks', 'Dinner'];
const pick = (arr, n) => arr[n % arr.length];
const grid = {};
DAYS.forEach((d, di) => MEALS.forEach((m, mi) => {
  grid[`${d.toLowerCase()}_${m.toLowerCase()}`] = m === 'Breakfast' ? [pick(MENU_CATS.Rotis, di + 4), pick(MENU_CATS.Beverages, di), 'Bread & Butter']
    : m === 'Snacks' ? ['Samosa', pick(MENU_CATS.Beverages, di + 1)]
    : [pick(MENU_CATS['Main Course'], di + mi), pick(MENU_CATS.Daal, di), pick(MENU_CATS.Rotis, di), 'Steamed Rice', pick(MENU_CATS.Sides, di + mi), ...(m === 'Dinner' ? [pick(MENU_CATS.Dessert, di)] : [])];
}));
W.push(set('menus', 'menu_dec', { name: 'December 2026 Menu', grid, createdByUid: uidOf('rahul'), createdByName: 'Rahul Rai', createdByUniqueId: uniq(1), createdAt: ts(daysAgo(10)) }));
S.forEach((s, i) => W.push(set('mess_feedback', `fb_${s.key}`, {
  userId: s.uid, name: s.name, batch: GRAD - 2, rollNo: s.roll, overallRating: 4 - i,
  cellFeedback: { monday_lunch: 'good', wednesday_dinner: i ? 'bad' : 'good' },
  suggestions: i ? 'Dinner rotis are often cold.' : 'Please add more fruit at breakfast.',
  menuId: 'menu_dec', menuName: 'December 2026 Menu', createdAt: daysAgo(2 + i).toISOString(),
})));
[0, 1, 2].forEach(i => W.push(set('food_assignments', `fa_${i}`, {
  date: dateStr(daysAgo(i)), day: DAYS[(daysAgo(i).getDay() + 6) % 7], meal: MEALS[i + 1],
  itemsToTest: [pick(MENU_CATS['Main Course'], i), pick(MENU_CATS.Daal, i)], status: i ? 'completed' : 'pending',
  testerName: A[i + 1].name, testerUid: A[i + 1].uid, testerUniqueId: A[i + 1].uniqueId, createdAt: daysAgo(i + 1).toISOString(),
})));

// categories
[['Mess', '#F97316'], ['Hostel', '#3B82F6'], ['Laundry', '#14B8A6'], ['Maintenance', '#EAB308'], ['Content', '#A855F7'], ['Events', '#EC4899']]
  .forEach(([name, color]) => W.push(set('categories', name.toLowerCase(), { name, color })));

// committee (public page)
A.forEach((a, i) => W.push(set('committee', `cm_${a.key}`, {
  name: a.name, designation: a.post === 'Chairperson' ? 'Chairperson' : `${a.category === 'hmc' ? 'HMC' : a.category[0].toUpperCase() + a.category.slice(1)} Head`,
  contactNumber: `+91 90000 000${String(i + 1).padStart(2, '0')}`, email: a.email,
  associatedProfessor: 'Prof. (Dummy) Faculty Advisor', profilePicUrl: null, batch: 'MBA 2025–27', order: i + 1, isCurrent: true, createdAt: NOW,
})));

// calendar events
[['Republic Day', '2027-01-26', 'holiday'], ['Holi', '2027-03-22', 'festival'], ['Mid-Term Exams', '2027-02-15', 'college'],
 ['Christmas', '2026-12-25', 'holiday'], ['HMC Town Hall', dateStr(daysAgo(-5)), 'college']]
  .forEach(([title, date, type], i) => W.push(set('events', `ev_${i}`, { title, date, endDate: null, type, description: `${title} (sample calendar entry)`, createdAt: NOW })));

// notices
[
  ['Mess timings during exams', 'mess', 'urgent', true, 'Dinner will be served till 11 PM during mid-terms.'],
  ['Water cooler maintenance in TILAK', 'hostel', 'normal', false, 'Coolers on the 2nd floor will be serviced on Saturday 10 AM–1 PM.'],
  ['Laundry collection rescheduled', 'laundry', 'normal', false, 'This week\'s laundry pickup moves to Thursday.'],
  ['HMC Town Hall', 'general', 'normal', true, 'All residents are invited to the HMC town hall in the auditorium.'],
].forEach(([title, category, priority, isPinned, content], i) => W.push(set('notices', `nt_${i}`, {
  title, category, priority, isPinned, content, status: 'published', attachments: [],
  author: { uid: A[i % 3].uid, name: A[i % 3].name, role: 'admin', email: A[i % 3].email },
  createdAt: daysAgo(i * 2 + 1).toISOString(), publishedAt: daysAgo(i * 2 + 1).toISOString(), updatedAt: daysAgo(i * 2 + 1).toISOString(),
})));

// complaints
[
  [S[0], 'complaint', 'mess', 'Food in the dinner line was cold on Monday.', 'unresolved'],
  [S[1], 'complaint', 'hostel', 'Tube light in room 115 is flickering.', 'resolved'],
  [S[0], 'feedback', 'laundry', 'Laundry was delivered on time, thank you!', 'resolved'],
  [S[1], 'complaint', 'maintenance', 'Water leakage near the 1st-floor washroom.', 'unresolved'],
].forEach(([s, type, category, description, status], i) => W.push(set('complaints', `cp_${i}`, {
  type, category, description, status, userUid: s.uid, userName: s.name, userRoll: s.roll, userEmail: s.email,
  dateStr: daysAgo(i + 1).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }),
  createdAt: ts(daysAgo(i + 1)), ...(status === 'resolved' ? { resolvedAt: ts(daysAgo(i)) } : {}),
})));

// tasks
[
  ['Prepare December menu feedback report', 'mess', 1, 'assigned'],
  ['Inspect PATEL water coolers', 'hostel', 2, 'in_progress'],
  ['Collect laundry vendor invoices', 'laundry', 3, 'completed'],
  ['Fix common-room projector', 'maintenance', 4, 'pending_verification'],
  ['Design poster for HMC Town Hall', 'content', 5, 'assigned'],
  ['Plan Annual Sports Meet logistics', 'events', 6, 'in_progress'],
].forEach(([title, category, ai, status], i) => W.push(set('tasks', `tk_${i}`, {
  title, description: `${title} (sample task).`, category, status,
  assignedByUid: admin.uid, assignedByName: admin.name, assignedByUniqueId: admin.uniqueId,
  assignedToUid: A[ai].uid, assignedToName: A[ai].name, assignedToUniqueId: A[ai].uniqueId,
  assignedDate: ts(daysAgo(6 - i)), deadline: dateStr(daysAgo(-3 - i)), doubts: [],
  ...(status === 'completed' ? { completedAt: ts(daysAgo(1)), qualityRating: 5 } : {}), createdAt: ts(daysAgo(6 - i)),
})));

// TDS / hygiene assignments + weekly sessions
const monday = (weeksAgo) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7) - 7 * weeksAgo); return d; };
W.push(set('tds_assignments', 'tds_h1', { assignedBy: admin.uid, assignedByName: admin.name, assignedDate: dateStr(daysAgo(-2)), assignedTo: uidOf('shiv'), memberName: 'Shiv', hostelId: 'h1', note: 'Weekly TDS check', status: 'assigned', createdAt: daysAgo(1).toISOString() }));
W.push(set('hygiene_assignments', 'hyg_h2', { assignedBy: admin.uid, assignedByName: admin.name, assignedDate: dateStr(daysAgo(-3)), assignedTo: uidOf('aakib'), memberName: 'Aakib', hostelId: 'h2', note: 'Weekly cleanliness audit', status: 'assigned', createdAt: daysAgo(1).toISOString() }));
const FLOORS = ['Ground Floor', '1st Floor', '2nd Floor', '3rd Floor'];
HOSTELS.slice(0, 2).forEach(h => [1, 2].forEach(w => {
  const creator = people.shiv;
  W.push(set('hostel_tds_sessions', `tds_${h.id}_w${w}`, {
    hostelId: h.id, hostelName: h.name, weekStart: monday(w).toISOString(), status: 'completed',
    readings: FLOORS.map((f, fi) => ({ floorIndex: fi, floorName: f, coolerCode: `${h.code}-C${fi + 1}`, ppm: 90 + fi * 60 + w * 15, statusLabel: (90 + fi * 60 + w * 15) <= 150 ? 'Excellent' : (90 + fi * 60 + w * 15) <= 300 ? 'Good' : 'Fair', notes: '', loggedAt: monday(w).toISOString() })),
    creatorUid: creator.uid, creatorName: creator.name, creatorUniqueId: creator.uniqueId, updatedAt: monday(w).toISOString(),
  }));
  W.push(set('hostel_hygiene_sessions', `hyg_${h.id}_w${w}`, {
    hostelId: h.id, hostelName: h.name, weekStart: monday(w).toISOString(), status: 'completed',
    inspections: FLOORS.map((f, fi) => ({ floorIndex: fi, floorName: f, area: ['Washroom / Toilet', 'Corridor', 'Common Room', 'Staircase'][fi], auditStatus: fi === 2 ? 'Needs Attention' : 'Clean', score: fi === 2 ? 6 : 9, details: fi === 2 ? 'Dustbins overflowing' : 'OK', loggedAt: monday(w).toISOString() })),
    creatorUid: people.aakib.uid, creatorName: 'Aakib', creatorUniqueId: people.aakib.uniqueId, updatedAt: monday(w).toISOString(),
  }));
}));

// electricity
[['Block A', 'Power Outage', 'Resolved', 'Power cut for 40 minutes, restored by campus electrician.'],
 ['Block B', 'Electrical Fault', 'Escalated', 'Sparking switchboard in room B-14.'],
 ['Mess', 'Routine Check', 'Resolved', 'Monthly wiring inspection done.'],
 ['Block C', 'Electrical Fault', 'Pending', 'Corridor lights not working on 2nd floor.']]
  .forEach(([block, type, status, desc], i) => W.push(set('hostel_electricity', `el_${i}`, {
    date: dateStr(daysAgo(i * 3)), block, type, status, desc,
    creatorUid: people.shiv.uid, creatorName: 'Shiv', creatorUniqueId: people.shiv.uniqueId, createdAt: daysAgo(i * 3).toISOString(),
  })));

// laundry
const month = new Date().toLocaleString('en-US', { month: 'long', year: 'numeric' });
W.push(set('laundry_groups', 'grp_A', { groupId: 'A', hostelIds: ['h1', 'h2', 'h4'], hostelNames: ['TILAK', 'PATEL', 'AZAD'], monthYear: month, createdAt: daysAgo(30).toISOString(), updatedAt: daysAgo(30).toISOString() }));
W.push(set('laundry_groups', 'grp_B', { groupId: 'B', hostelIds: ['h3'], hostelNames: ['ATRI'], monthYear: month, createdAt: daysAgo(30).toISOString(), updatedAt: daysAgo(30).toISOString() }));
[[7, 'Delivered'], [0, 'Scheduled']].forEach(([ago, status], i) => {
  const d = daysAgo(ago);
  W.push(set('laundry_schedules', `ls_${i}`, {
    groupId: 'A', groupName: 'A', hostelIds: ['h1', 'h2', 'h4'], hostelNames: ['TILAK', 'PATEL', 'AZAD'], hostelName: 'Group A (TILAK, PATEL, AZAD)',
    collectionId: `LND-${dateStr(d).replace(/-/g, '')}-A`, date: dateStr(d), deliveryDate: dateStr(daysAgo(ago - 2)),
    day: DAYS[(d.getDay() + 6) % 7], location: 'TILAK Ground Floor Lobby', status,
    roomEntries: status === 'Delivered' ? S.map(s => ({ hostelName: s.hostelName, roomNo: s.roomNo, studentName: s.name, studentEmail: s.email, clothesCount: 12, weight: 3.5, status: 'Delivered' })) : [],
    createdAt: daysAgo(ago + 1).toISOString(), ...(status === 'Delivered' ? { deliveredAt: daysAgo(ago - 2).toISOString() } : {}),
  }));
});

// campus events + subcollections
W.push(set('campus_events', 'ce_janmashtami', {
  title: 'Janmashtami', type: 'festival', status: 'draft', description: 'Campus celebration and organisation for Janmashtami.',
  startDate: '2026-09-04', endDate: '2026-09-04', venue: '', expectedAttendees: 0, budget: { allocated: 0, spent: 0 },
  features: { approvalPipeline: false, equipment: false, sponsorship: true, accommodation: false, mealPasses: true, fleaMarket: false },
  pocIds: [], pocNames: [], notifiedCategories: ['Content', 'Mess'], createdBy: admin.uid, createdByName: admin.name,
  permissions: [{ name: 'Fire', dept: 'fire/AAO', required: true, status: 'pending' }], createdAt: ts('2026-08-22T14:52:21Z'), updatedAt: ts('2026-08-22T14:52:21Z'),
}));
W.push(set('campus_events', 'ce_sports', {
  title: 'Annual Sports Meet', type: 'sports', status: 'approved', description: 'Inter-hostel cricket, football and badminton.',
  startDate: dateStr(daysAgo(-12)), endDate: dateStr(daysAgo(-10)), venue: 'Main Ground', expectedAttendees: 300,
  budget: { allocated: 50000, spent: 12000 },
  features: { approvalPipeline: true, equipment: true, sponsorship: false, accommodation: false, mealPasses: true, fleaMarket: false },
  pocIds: [uidOf('marshal')], pocNames: ['Marshal'], notifiedCategories: ['Events', 'Mess'], createdBy: uidOf('marshal'), createdByName: 'Marshal',
  permissions: [{ name: 'Sports Committee', dept: 'sports', required: true, status: 'approved' }], createdAt: ts(daysAgo(20)), updatedAt: ts(daysAgo(3)),
}));
S.forEach(s => W.push(set('campus_events__registrations', `reg_${s.key}`, { name: s.name, email: s.email, roll: s.roll, sport: s.key === 'dhairya' ? 'Cricket' : 'Football', createdAt: ts(daysAgo(4)) }, 'campus_events/ce_sports')));
W.push(set('campus_events__expenditures', 'exp_1', { date: dateStr(daysAgo(3)), category: 'Prizes', amount: 8000, description: 'Trophies and medals', paidBy: 'Marshal', refNo: 'INV-1042', status: 'approved', addedBy: uidOf('marshal'), addedAt: daysAgo(3).toISOString() }, 'campus_events/ce_sports'));
W.push(set('campus_events__expenditures', 'exp_2', { date: dateStr(daysAgo(2)), category: 'Food', amount: 4000, description: 'Refreshments', paidBy: 'Rahul Rai', refNo: 'INV-1043', status: 'pending', addedBy: uidOf('rahul'), addedAt: daysAgo(2).toISOString() }, 'campus_events/ce_sports'));
W.push(set('campus_events__equipment_requests', 'eq_1', { itemId: 'speakers', itemName: 'Speakers / PA System', qty: 2, status: 'approved', requestedBy: 'Marshal', createdAt: ts(daysAgo(5)) }, 'campus_events/ce_sports'));
W.push(set('event_permission_templates', 'tpl_sports', { name: 'Sports Event', permissions: [{ name: 'Sports Committee', dept: 'sports', required: true }, { name: 'Security', dept: 'security', required: false }], createdAt: NOW, updatedAt: NOW }));

// chat (HMC Global room)
W.push(set('chatrooms', 'global', { name: 'HMC Global', type: 'global', lastMessage: 'See you all at the town hall!', lastMessageTime: ts(daysAgo(0)), lastSender: 'Priyadarshini' }));
[[1, 'Menu for December is live, please check.'], [2, 'PATEL coolers serviced today.'], [6, 'Sports meet registrations are open!'], [0, 'See you all at the town hall!']]
  .forEach(([ai, content], i) => W.push(set('chatrooms__messages', `msg_${i}`, {
    content, senderUid: A[ai].uid, senderName: A[ai].name, senderUniqueId: A[ai].uniqueId, senderPicUrl: null,
    timestamp: ts(new Date(Date.now() - (4 - i) * 3600e3)), hasTags: false, targetUids: [],
  }, 'chatRooms/global')));

// audit logs
[['Menu Published', 'Mess', 'December 2026 Menu set as active', 1], ['Member Added', 'Administration', 'Added Sneha Rajput as HMC Head', 0], ['Notice Posted', 'Content', 'Posted "HMC Town Hall"', 5]]
  .forEach(([action, department, details, ai], i) => W.push(set('audit_logs', `log_${i}`, {
    action, department, details, userId: A[ai].uid, userName: A[ai].name, userUniqueId: A[ai].uniqueId, userRole: 'admin', userCategory: A[ai].category,
    timestamp: ts(daysAgo(i + 1)), createdAtIso: daysAgo(i + 1).toISOString(),
  })));

// Audit logs and chat messages can never be edited (same as firestore.rules), so on
// re-runs they are created only if missing; everything else is overwritten.
const CREATE_ONLY = new Set(['audit_logs', 'chatrooms__messages']);
let clean = JSON.parse(JSON.stringify(W)); // strips undefined values
if (LOGINS_ONLY) {
  // Only add records for people created in this run (+ the ID counter); leave all other data alone.
  const fresh = Object.values(people).filter(p => p.created);
  const ids = new Set(fresh.flatMap(p => [p.uid, p.uniqueId, `cm_${p.key}`, `hs_${p.key}`]));
  clean = clean.filter(w => w.table === 'counters' || ids.has(w.id));
  console.log(`logins-only: writing ${clean.length} records for ${fresh.map(p => p.name).join(', ') || 'nobody new'}`);
}
await commit(admin.token, clean.filter(w => !CREATE_ONLY.has(w.table)));
for (const w of clean.filter(w => CREATE_ONLY.has(w.table))) {
  try { await commit(admin.token, [{ ...w, op: 'create' }]); }
  catch (e) { if (!/already-exists/.test(e.message)) throw e; }
}
console.log(`\nseeded ${W.length + 2} documents`);
console.log(`logins saved to ${path.relative(ROOT, LOGINS_MD)}`);
