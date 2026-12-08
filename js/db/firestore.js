// ============================================================
// Drop-in replacement for firebase-firestore.js, backed by Supabase.
// Documents live in one table per collection (see supabase/schema.sql);
// queries go through the fs_query RPC and every write through fs_commit,
// so Row Level Security applies exactly as the old firestore.rules did.
// ============================================================
import { supabase, CompatError } from './supabase-client.js';

// Tables published to Supabase Realtime (others fall back to polling)
const REALTIME_TABLES = new Set(['users', 'chatrooms__messages']);
const POLL_MS = 15000;

const DB = { type: 'firestore', app: { name: '[DEFAULT]' }, toJSON() { return { type: 'firestore' }; } };
export function getFirestore() { return DB; }
export const initializeFirestore = getFirestore;
export async function enableIndexedDbPersistence() { /* not needed */ }

class FirestoreError extends CompatError {}
function fsError(error) {
  const msg = error?.message || String(error);
  const code = /fs:permission-denied|row-level security|42501/.test(msg + (error?.code || '')) ? 'permission-denied'
    : /fs:not-found/.test(msg) ? 'not-found'
    : /fs:already-exists|duplicate key|23505/.test(msg + (error?.code || '')) ? 'already-exists'
    : /fs:aborted|40001/.test(msg + (error?.code || '')) ? 'aborted'
    : /fs:invalid-argument|fs:unknown-collection/.test(msg) ? 'invalid-argument'
    : /fetch|network/i.test(msg) ? 'unavailable' : 'unknown';
  const e = new FirestoreError(code, msg);
  return e;
}

// ── Paths & references ───────────────────────────────────────
const splitPath = parts => parts.flatMap(p => String(p).split('/')).filter(s => s.length);
const tableOf = collSegs => collSegs.filter((_, i) => i % 2 === 0).join('__').toLowerCase();

class CollectionReference {
  constructor(segs) { this.type = 'collection'; this._segs = segs; this.id = segs[segs.length - 1]; this.path = segs.join('/'); this.firestore = DB; }
  get parent() { return this._segs.length > 1 ? new DocumentReference(this._segs.slice(0, -1)) : null; }
  get _table() { return tableOf(this._segs); }
  get _parentPath() { return this._segs.slice(0, -1).join('/'); }
  withConverter() { return this; }
}
class DocumentReference {
  constructor(segs) { this.type = 'document'; this._segs = segs; this.id = segs[segs.length - 1]; this.path = segs.join('/'); this.firestore = DB; }
  get parent() { return new CollectionReference(this._segs.slice(0, -1)); }
  get _table() { return tableOf(this._segs.slice(0, -1)); }
  get _parentPath() { return this._segs.slice(0, -2).join('/'); }
  withConverter() { return this; }
}

function autoId() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  return Array.from(bytes, b => chars[b % chars.length]).join('');
}

export function collection(base, ...rest) {
  const segs = base && (base.type === 'document' || base.type === 'collection') ? [...base._segs, ...splitPath(rest)] : splitPath(rest);
  if (segs.length % 2 !== 1) throw new FirestoreError('invalid-argument', `Invalid collection path "${segs.join('/')}"`);
  return new CollectionReference(segs);
}
export function doc(base, ...rest) {
  let segs;
  if (base && base.type === 'collection') segs = rest.length ? [...base._segs, ...splitPath(rest)] : [...base._segs, autoId()];
  else if (base && base.type === 'document') segs = [...base._segs, ...splitPath(rest)];
  else segs = rest.length ? splitPath(rest) : null;
  if (!segs || segs.length % 2 !== 0) throw new FirestoreError('invalid-argument', `Invalid document path "${(segs || []).join('/')}"`);
  return new DocumentReference(segs);
}

// collectionGroup → table by subcollection name
const GROUP_TABLES = {
  registrations: 'campus_events__registrations', equipment_requests: 'campus_events__equipment_requests',
  meal_passes: 'campus_events__meal_passes', gate_passes: 'campus_events__gate_passes',
  stall_bookings: 'campus_events__stall_bookings', accommodation: 'campus_events__accommodation',
  external_requests: 'campus_events__external_requests', expenditures: 'campus_events__expenditures',
};
export function collectionGroup(_db, collectionId) {
  const table = GROUP_TABLES[collectionId] || collectionId.toLowerCase();
  return new Query({ table, parent: null, collectionId }, []);
}

// ── Values: Timestamp, sentinels, encoding ───────────────────
export class Timestamp {
  constructor(seconds, nanoseconds = 0) { this.seconds = seconds; this.nanoseconds = nanoseconds; }
  static now() { return Timestamp.fromMillis(Date.now()); }
  static fromDate(d) { return Timestamp.fromMillis(d.getTime()); }
  static fromMillis(ms) { const s = Math.floor(ms / 1000); return new Timestamp(s, Math.round((ms - s * 1000) * 1e6)); }
  toDate() { return new Date(this.toMillis()); }
  toMillis() { return this.seconds * 1000 + Math.floor(this.nanoseconds / 1e6); }
  isEqual(o) { return o instanceof Timestamp && o.seconds === this.seconds && o.nanoseconds === this.nanoseconds; }
  valueOf() { return String(this.seconds + 1e11).padStart(12, '0') + '.' + String(this.nanoseconds).padStart(9, '0'); }
  toString() { return `Timestamp(seconds=${this.seconds}, nanoseconds=${this.nanoseconds})`; }
  toJSON() { return { seconds: this.seconds, nanoseconds: this.nanoseconds }; }
}

class FieldValue { constructor(json) { this._json = json; } isEqual(o) { return JSON.stringify(o?._json) === JSON.stringify(this._json); } }
export const serverTimestamp = () => new FieldValue({ __op: 'serverTimestamp' });
export const increment = n => new FieldValue({ __op: 'increment', n });
export const arrayUnion = (...v) => new FieldValue({ __op: 'arrayUnion', v: v.map(encode) });
export const arrayRemove = (...v) => new FieldValue({ __op: 'arrayRemove', v: v.map(encode) });
export const deleteField = () => new FieldValue({ __op: 'delete' });
export const documentId = () => '__name__';

function encode(v) {
  if (v === undefined || v === null) return null;
  if (v instanceof FieldValue) return v._json;
  if (v instanceof Timestamp) return { __type: 'timestamp', value: v.toDate().toISOString() };
  if (v instanceof Date) return isNaN(v) ? null : { __type: 'timestamp', value: v.toISOString() };
  if (v instanceof DocumentReference) return { __type: 'ref', path: v.path };
  if (Array.isArray(v)) return v.map(encode);
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'object') {
    const out = {};
    for (const [k, x] of Object.entries(v)) if (x !== undefined) out[k] = encode(x);
    return out;
  }
  return v;
}
function decode(v) {
  if (Array.isArray(v)) return v.map(decode);
  if (v && typeof v === 'object') {
    if (v.__type === 'timestamp') return Timestamp.fromDate(new Date(v.value));
    if (v.__type === 'ref') return doc(DB, v.path);
    const out = {};
    for (const [k, x] of Object.entries(v)) out[k] = decode(x);
    return out;
  }
  return v;
}

// ── Snapshots ────────────────────────────────────────────────
const META = Object.freeze({ hasPendingWrites: false, fromCache: false, isEqual: () => true });
class DocumentSnapshot {
  constructor(ref, row) { this.ref = ref; this.id = ref.id; this._row = row || null; this.metadata = META; }
  exists() { return !!this._row; }
  data() { return this._row ? decode(this._row.data) : undefined; }
  get(field) {
    const d = this.data(); if (!d) return undefined;
    return String(field).split('.').reduce((o, k) => (o == null ? undefined : o[k]), d);
  }
}
class QueryDocumentSnapshot extends DocumentSnapshot { data() { return super.data() || {}; } }
class QuerySnapshot {
  constructor(query, docs, changes) {
    this.query = query; this.docs = docs; this.size = docs.length; this.empty = docs.length === 0;
    this.metadata = META; this._changes = changes;
  }
  forEach(cb, thisArg) { this.docs.forEach(cb, thisArg); }
  docChanges() { return this._changes; }
}

// ── Queries ──────────────────────────────────────────────────
class Query {
  constructor(source, constraints) { this.type = 'query'; this._source = source; this._constraints = constraints; this.firestore = DB; }
  withConverter() { return this; }
}
const sourceOf = base => base instanceof Query ? base._source
  : { table: base._table, parent: base._parentPath, collectionId: base.id, collSegs: base._segs };

export function query(base, ...constraints) {
  const prev = base instanceof Query ? base._constraints : [];
  return new Query(sourceOf(base), [...prev, ...constraints.flat().filter(Boolean)]);
}
export const where = (field, op, value) => ({ kind: 'where', f: String(field), op, v: value });
export const orderBy = (field, dir = 'asc') => ({ kind: 'orderBy', f: String(field), dir });
export const limit = n => ({ kind: 'limit', n });

async function runQuery(q) {
  const src = q._source;
  const filters = q._constraints.filter(c => c.kind === 'where').map(c => ({ f: c.f, op: c.op, v: encode(c.v) }));
  const orders = q._constraints.filter(c => c.kind === 'orderBy').map(c => ({ f: c.f, dir: c.dir }));
  const lim = q._constraints.filter(c => c.kind === 'limit').map(c => c.n).pop() ?? null;
  const { data, error } = await supabase.rpc('fs_query', {
    p_table: src.table, p_parent: src.parent, p_filters: filters, p_orders: orders, p_limit: lim,
  });
  if (error) throw fsError(error);
  return data || [];
}
function rowRef(src, row) {
  const parent = row.parent_path ? row.parent_path.split('/') : [];
  return new DocumentReference([...parent, src.collectionId, row.id]);
}

async function fetchRow(ref) {
  const { data, error } = await supabase.from(ref._table)
    .select('id,data,version').eq('parent_path', ref._parentPath).eq('id', ref.id).maybeSingle();
  if (error) throw fsError(error);
  return data;
}

export async function getDoc(ref) { return new DocumentSnapshot(ref, await fetchRow(ref)); }
export const getDocFromServer = getDoc;
export const getDocFromCache = getDoc;

export async function getDocs(q) {
  const qq = q instanceof Query ? q : query(q);
  const rows = await runQuery(qq);
  const docs = rows.map(r => new QueryDocumentSnapshot(rowRef(qq._source, r), r));
  return new QuerySnapshot(qq, docs, docs.map((d, i) => ({ type: 'added', doc: d, oldIndex: -1, newIndex: i })));
}
export const getDocsFromServer = getDocs;

export async function getCountFromServer(q) {
  const snap = await getDocs(q);
  return { data: () => ({ count: snap.size }) };
}

// ── Writes ───────────────────────────────────────────────────
const writeOp = (ref, op, data) => ({ op, table: ref._table, parent: ref._parentPath, id: ref.id, data: data === undefined ? null : encode(data) });
function updateData(args) {
  if (args.length === 1 && typeof args[0] === 'object') return args[0];
  const out = {};
  for (let i = 0; i < args.length; i += 2) out[String(args[i])] = args[i + 1];
  return out;
}
function setOp(ref, data, options) {
  if (options?.mergeFields) {
    const picked = {};
    for (const f of options.mergeFields) picked[String(f)] = String(f).split('.').reduce((o, k) => o?.[k], data);
    return writeOp(ref, 'update-or-merge', picked);
  }
  return writeOp(ref, options?.merge ? 'merge' : 'set', data);
}

async function commitWrites(writes, reads = []) {
  // 'update-or-merge' (mergeFields) is expressed as a merge
  const w = writes.map(x => x.op === 'update-or-merge' ? { ...x, op: 'merge' } : x);
  const { error } = await supabase.rpc('fs_commit', { p_writes: w, p_reads: reads });
  if (error) throw fsError(error);
  new Set(w.map(x => x.table)).forEach(t => notifyTable(t));
}

export async function setDoc(ref, data, options) { await commitWrites([setOp(ref, data, options)]); }
export async function updateDoc(ref, ...args) { await commitWrites([writeOp(ref, 'update', updateData(args))]); }
export async function deleteDoc(ref) { await commitWrites([writeOp(ref, 'delete')]); }
export async function addDoc(colRef, data) {
  const ref = doc(colRef);
  await commitWrites([writeOp(ref, 'create', data)]);
  return ref;
}

export function writeBatch() {
  const writes = [];
  const batch = {
    set(ref, data, options) { writes.push(setOp(ref, data, options)); return batch; },
    update(ref, ...args) { writes.push(writeOp(ref, 'update', updateData(args))); return batch; },
    delete(ref) { writes.push(writeOp(ref, 'delete')); return batch; },
    async commit() { if (writes.length) await commitWrites(writes); },
  };
  return batch;
}

export async function runTransaction(_db, updateFn, options = {}) {
  const maxAttempts = options.maxAttempts || 5;
  for (let attempt = 1; ; attempt++) {
    const reads = new Map();
    const writes = [];
    const tx = {
      async get(ref) {
        const row = await fetchRow(ref);
        reads.set(ref.path, { table: ref._table, parent: ref._parentPath, id: ref.id, version: row ? row.version : null });
        return new DocumentSnapshot(ref, row);
      },
      set(ref, data, opts) { writes.push(setOp(ref, data, opts)); return tx; },
      update(ref, ...args) { writes.push(writeOp(ref, 'update', updateData(args))); return tx; },
      delete(ref) { writes.push(writeOp(ref, 'delete')); return tx; },
    };
    const result = await updateFn(tx);
    try {
      await commitWrites(writes, [...reads.values()]);
      return result;
    } catch (e) {
      if (e.code === 'aborted' && attempt < maxAttempts) { await new Promise(r => setTimeout(r, 40 * attempt + Math.random() * 60)); continue; }
      throw e;
    }
  }
}

// ── Live listeners (onSnapshot) ──────────────────────────────
const tableListeners = new Map(); // table → Set<refresh fn>
function notifyTable(table) { (tableListeners.get(table) || []).forEach(fn => fn()); }
let channelSeq = 0;

export function onSnapshot(target, ...args) {
  if (args[0] && typeof args[0] === 'object' && typeof args[0] !== 'function' && !args[0].next) args.shift(); // options
  const observer = typeof args[0] === 'function' ? { next: args[0], error: args[1] } : (args[0] || {});
  const isDoc = target instanceof DocumentReference;
  const qq = isDoc ? null : (target instanceof Query ? target : query(target));
  const table = isDoc ? target._table : qq._source.table;

  let active = true, lastSig = null, prevDocs = new Map(), timer = null, inflight = false, again = false;
  const run = async () => {
    if (!active) return;
    if (inflight) { again = true; return; }
    inflight = true;
    try {
      if (isDoc) {
        const row = await fetchRow(target);
        const sig = JSON.stringify(row);
        if (sig !== lastSig) { lastSig = sig; active && observer.next?.(new DocumentSnapshot(target, row)); }
      } else {
        const rows = await runQuery(qq);
        const sig = JSON.stringify(rows.map(r => [r.parent_path, r.id, r.version]));
        if (sig !== lastSig) {
          lastSig = sig;
          const docs = rows.map(r => new QueryDocumentSnapshot(rowRef(qq._source, r), r));
          const next = new Map(rows.map((r, i) => [r.parent_path + '/' + r.id, { v: r.version, i, d: docs[i] }]));
          const changes = [];
          for (const [k, x] of prevDocs) if (!next.has(k)) changes.push({ type: 'removed', doc: x.d, oldIndex: x.i, newIndex: -1 });
          for (const [k, x] of next) {
            const p = prevDocs.get(k);
            if (!p) changes.push({ type: 'added', doc: x.d, oldIndex: -1, newIndex: x.i });
            else if (p.v !== x.v) changes.push({ type: 'modified', doc: x.d, oldIndex: p.i, newIndex: x.i });
          }
          prevDocs = next;
          active && observer.next?.(new QuerySnapshot(qq, docs, changes));
        }
      }
    } catch (e) {
      if (observer.error) observer.error(e); else console.error('onSnapshot error', e);
    } finally {
      inflight = false;
      if (again && active) { again = false; run(); }
    }
  };
  let debounce = null;
  const schedule = () => { clearTimeout(debounce); debounce = setTimeout(run, 120); };

  if (!tableListeners.has(table)) tableListeners.set(table, new Set());
  tableListeners.get(table).add(schedule);

  let channel = null;
  if (REALTIME_TABLES.has(table)) {
    const filter = isDoc ? `id=eq.${target.id}` : (qq._source.parent ? `parent_path=eq.${qq._source.parent}` : undefined);
    channel = supabase.channel(`fs-${table}-${++channelSeq}`)
      .on('postgres_changes', { event: '*', schema: 'public', table, ...(filter ? { filter } : {}) }, schedule)
      .subscribe();
  } else {
    timer = setInterval(run, POLL_MS);
  }
  run();

  return () => {
    active = false;
    clearTimeout(debounce);
    if (timer) clearInterval(timer);
    if (channel) supabase.removeChannel(channel);
    tableListeners.get(table)?.delete(schedule);
  };
}
