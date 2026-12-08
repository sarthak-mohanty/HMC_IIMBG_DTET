// ============================================================
// Supabase client(s) shared by the Firebase-compat modules.
//   • the "main" client keeps the logged-in session (local or session
//     storage, switchable like Firebase setPersistence)
//   • secondary clients (named apps) keep their session in memory only, so an
//     admin can create accounts without being logged out (same trick the app
//     used with a secondary Firebase app)
// ============================================================
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
import { supabaseConfig } from './supabase-config.js';

export const config = supabaseConfig;
export const BUCKET = supabaseConfig.storageBucket || 'files';

// ── Storage adapter with switchable persistence ──────────────
const memory = new Map();
const MODE_KEY = 'hmc-auth-persistence';
function safe(store) {
  try { const s = globalThis[store]; if (!s) return null; s.getItem('__t'); return s; } catch { return null; }
}
function currentMode() {
  const ls = safe('localStorage');
  try { return (ls && ls.getItem(MODE_KEY)) || 'local'; } catch { return 'local'; }
}
export function setPersistenceMode(mode) {
  const ls = safe('localStorage');
  try { ls && ls.setItem(MODE_KEY, mode); } catch { /* ignore */ }
}
const switchableStorage = {
  getItem(key) {
    for (const name of ['sessionStorage', 'localStorage']) {
      const s = safe(name);
      try { const v = s && s.getItem(key); if (v != null) return v; } catch { /* ignore */ }
    }
    return memory.has(key) ? memory.get(key) : null;
  },
  setItem(key, value) {
    const primary = safe(currentMode() === 'session' ? 'sessionStorage' : 'localStorage');
    const other = safe(currentMode() === 'session' ? 'localStorage' : 'sessionStorage');
    try { other && other.removeItem(key); } catch { /* ignore */ }
    try { if (primary) { primary.setItem(key, value); return; } } catch { /* ignore */ }
    memory.set(key, value);
  },
  removeItem(key) {
    for (const name of ['sessionStorage', 'localStorage']) {
      const s = safe(name);
      try { s && s.removeItem(key); } catch { /* ignore */ }
    }
    memory.delete(key);
  },
};

export const supabase = createClient(supabaseConfig.url, supabaseConfig.anonKey, {
  auth: { storage: switchableStorage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

// Read the persisted session synchronously so auth.currentUser is available
// immediately on page load (Firebase restores it before onAuthStateChanged).
export function readStoredUser() {
  try {
    const ref = new URL(supabaseConfig.url).hostname.split('.')[0];
    const raw = switchableStorage.getItem(`sb-${ref}-auth-token`);
    if (!raw) return null;
    const s = JSON.parse(raw);
    return s?.user || s?.currentSession?.user || null;
  } catch { return null; }
}

const secondary = new Map();
export function getSecondaryClient(name) {
  if (!secondary.has(name)) {
    secondary.set(name, createClient(supabaseConfig.url, supabaseConfig.anonKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: `sb-secondary-${name}` },
    }));
  }
  return secondary.get(name);
}

// ── Firebase-style errors ────────────────────────────────────
export class CompatError extends Error {
  constructor(code, message) { super(message || code); this.code = code; this.name = 'FirebaseError'; }
}
