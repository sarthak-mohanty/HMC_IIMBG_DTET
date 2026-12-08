// ============================================================
// Drop-in replacement for firebase-auth.js, backed by Supabase Auth.
// Only the functions the HMC Portal uses are implemented.
// ============================================================
import { supabase, getSecondaryClient, readStoredUser, setPersistenceMode, CompatError } from './supabase-client.js';

// ── User objects shaped like Firebase's ──────────────────────
function wrapUser(u, auth) {
  if (!u) return null;
  return {
    uid: u.id,
    email: u.email,
    emailVerified: !!(u.email_confirmed_at || u.confirmed_at),
    displayName: u.user_metadata?.name || null,
    phoneNumber: u.phone || null,
    photoURL: null,
    providerId: 'firebase',
    providerData: [{ providerId: 'password', uid: u.email, email: u.email }],
    metadata: { creationTime: u.created_at, lastSignInTime: u.last_sign_in_at },
    _auth: auth,
    async getIdToken() { const { data } = await auth._client.auth.getSession(); return data.session?.access_token || null; },
    async reload() { const { data } = await auth._client.auth.getUser(); if (data?.user) Object.assign(this, { emailVerified: !!data.user.email_confirmed_at }); },
    async delete() { return deleteUser(this); },
    toJSON() { return { uid: this.uid, email: this.email, emailVerified: this.emailVerified }; },
  };
}

function mapAuthError(error) {
  const msg = (error?.message || '').toLowerCase();
  const status = error?.status;
  let code = 'auth/internal-error';
  if (msg.includes('invalid login credentials')) code = 'auth/invalid-credential';
  else if (msg.includes('already registered') || msg.includes('already been registered')) code = 'auth/email-already-in-use';
  else if (msg.includes('password should be') || msg.includes('weak password')) code = 'auth/weak-password';
  else if (msg.includes('invalid email') || msg.includes('unable to validate email')) code = 'auth/invalid-email';
  else if (msg.includes('email not confirmed')) code = 'auth/email-not-verified';
  else if (status === 429 || msg.includes('rate limit')) code = 'auth/too-many-requests';
  else if (msg.includes('user not found')) code = 'auth/user-not-found';
  else if (msg.includes('fetch') || msg.includes('network')) code = 'auth/network-request-failed';
  return new CompatError(code, `Auth error (${code}): ${error?.message || 'unknown error'}`);
}

// ── Auth instances ───────────────────────────────────────────
class CompatAuth {
  constructor(app, client, isMain) {
    this.app = app || { name: '[DEFAULT]' };
    this.name = this.app.name;
    this._client = client;
    this._isMain = isMain;
    this._listeners = new Set();
    this._ready = !isMain;
    this._notifiedUid = undefined;
    this.currentUser = null;
    this.languageCode = null;
  }
  // Firebase Auth instance methods
  authStateReady() { return this._isMain ? mainReady : Promise.resolve(); }
  onAuthStateChanged(next, error) { return onAuthStateChanged(this, next, error); }
  signOut() { return signOut(this); }
  _setUser(u, notify) {
    this.currentUser = wrapUser(u, this);
    const uid = this.currentUser?.uid || null;
    if (notify && (notify === 'force' || this._notifiedUid !== uid)) {
      this._notifiedUid = uid;
      for (const cb of this._listeners) { try { cb(this.currentUser); } catch (e) { console.error(e); } }
    }
  }
}

const mainAuth = new CompatAuth({ name: '[DEFAULT]' }, supabase, true);
mainAuth.currentUser = wrapUser(readStoredUser(), mainAuth);
let readyResolve;
const mainReady = new Promise(r => { readyResolve = r; });
supabase.auth.onAuthStateChange((event, session) => {
  // A restored session can arrive as SIGNED_IN before INITIAL_SESSION. Listeners are
  // told once per user change (like Firebase), so the second event doesn't re-run page setup.
  if (event === 'INITIAL_SESSION') {
    mainAuth._ready = true;
    mainAuth._setUser(session?.user || null, true);
    readyResolve();
  } else if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'USER_DELETED') {
    mainAuth._ready = true;
    mainAuth._setUser(session?.user || null, true);
    readyResolve();
  } else if (event === 'USER_UPDATED' || event === 'TOKEN_REFRESHED') {
    mainAuth._setUser(session?.user || null, false);
  }
});

const secondaryAuths = new Map();
export function getAuth(app) {
  if (!app || app.name === '[DEFAULT]') return mainAuth;
  if (!secondaryAuths.has(app.name)) {
    const a = new CompatAuth(app, null, false);
    // Create the extra Supabase client only when the secondary auth is actually used
    Object.defineProperty(a, '_client', { get: () => getSecondaryClient(app.name), configurable: true });
    secondaryAuths.set(app.name, a);
  }
  return secondaryAuths.get(app.name);
}
export const initializeAuth = getAuth;

export function onAuthStateChanged(auth, next, _error) {
  const cb = typeof next === 'function' ? next : next?.next?.bind(next);
  auth._listeners.add(cb);
  if (auth._isMain) {
    // Before the session is restored, INITIAL_SESSION notifies every listener once.
    if (auth._ready) queueMicrotask(() => { if (auth._listeners.has(cb)) cb(auth.currentUser); });
  } else {
    queueMicrotask(() => cb(auth.currentUser));
  }
  return () => auth._listeners.delete(cb);
}

// ── Sign in / sign up / sign out ─────────────────────────────
export async function signInWithEmailAndPassword(auth, email, password) {
  const { data, error } = await auth._client.auth.signInWithPassword({ email: String(email).trim(), password });
  if (error) throw mapAuthError(error);
  auth._setUser(data.user, !auth._isMain);
  return { user: auth.currentUser, providerId: 'password', operationType: 'signIn' };
}

export async function createUserWithEmailAndPassword(auth, email, password) {
  const { data, error } = await auth._client.auth.signUp({ email: String(email).trim(), password });
  if (error) throw mapAuthError(error);
  if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    throw new CompatError('auth/email-already-in-use', 'Auth error (auth/email-already-in-use)');
  }
  if (data.session) auth._setUser(data.user, !auth._isMain);
  return { user: wrapUser(data.user, auth), providerId: 'password', operationType: 'signIn' };
}

export async function signOut(auth) {
  await auth._client.auth.signOut({ scope: 'local' });
  auth._setUser(null, !auth._isMain);
}

// ── Persistence ("remember me") ──────────────────────────────
export const browserLocalPersistence = { type: 'LOCAL' };
export const browserSessionPersistence = { type: 'SESSION' };
export const inMemoryPersistence = { type: 'NONE' };
export async function setPersistence(_auth, persistence) {
  setPersistenceMode(persistence?.type === 'SESSION' ? 'session' : 'local');
}

// ── Email + password management ──────────────────────────────
export async function sendPasswordResetEmail(auth, email) {
  const redirectTo = (globalThis.location?.origin || '') + '/index.html';
  const { error } = await auth._client.auth.resetPasswordForEmail(String(email).trim(), redirectTo ? { redirectTo } : undefined);
  if (error) throw mapAuthError(error);
}

export async function sendEmailVerification(user) {
  if (!user || user.emailVerified) return; // "Confirm email" is off: accounts are verified on sign-up
  const { error } = await user._auth._client.auth.resend({ type: 'signup', email: user.email });
  if (error) throw mapAuthError(error);
}

export async function updatePassword(user, newPassword) {
  const { error } = await user._auth._client.auth.updateUser({ password: newPassword });
  if (error) throw mapAuthError(error);
}

export const EmailAuthProvider = {
  PROVIDER_ID: 'password',
  credential(email, password) { return { providerId: 'password', email, password }; },
};

export async function reauthenticateWithCredential(user, credential) {
  const { data, error } = await user._auth._client.auth.signInWithPassword({ email: credential.email, password: credential.password });
  if (error) {
    const e = mapAuthError(error);
    if (e.code === 'auth/invalid-credential') e.code = 'auth/wrong-password';
    throw e;
  }
  return { user: wrapUser(data.user, user._auth), providerId: 'password', operationType: 'reauthenticate' };
}

// Deletes the signed-in user's own login (RPC delete_own_account, see schema.sql)
export async function deleteUser(user) {
  const client = user._auth._client;
  const { error } = await client.rpc('delete_own_account');
  if (error) throw new CompatError('auth/requires-recent-login', error.message);
  await client.auth.signOut({ scope: 'local' });
  user._auth._setUser(null, !user._auth._isMain);
}

export function waitForAuthReady() { return mainReady; }
