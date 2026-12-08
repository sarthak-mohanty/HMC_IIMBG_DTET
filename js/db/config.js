// ============================================================
// Replacement for js/firebase-config.js: same exports (auth, db, storage,
// firebaseConfig), backed by Supabase. js/firebase-config.js is left as-is.
// ============================================================
import { initializeApp } from './app.js';
import { getAuth } from './auth.js';
import { getFirestore } from './firestore.js';
import { getStorage } from './storage.js';
import { supabaseConfig } from './supabase-config.js';

// Kept under the old name so code like initializeApp(firebaseConfig, "Secondary") still works.
export const firebaseConfig = { ...supabaseConfig };

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
export const storage = getStorage(app);
