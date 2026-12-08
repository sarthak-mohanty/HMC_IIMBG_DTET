// ============================================================
// Drop-in replacement for firebase-storage.js, backed by Supabase Storage.
// One public bucket ("files"); download URLs are public like Firebase's.
// ============================================================
import { supabase, BUCKET, CompatError } from './supabase-client.js';

const STORAGE = { type: 'storage', bucket: BUCKET };
export function getStorage() { return STORAGE; }

class StorageReference {
  constructor(path) {
    this.fullPath = String(path || '').replace(/^\/+/, '');
    this.name = this.fullPath.split('/').pop();
    this.bucket = BUCKET;
    this.storage = STORAGE;
  }
  get parent() { const p = this.fullPath.split('/').slice(0, -1).join('/'); return p ? new StorageReference(p) : null; }
  toString() { return `supabase://${BUCKET}/${this.fullPath}`; }
}

export function ref(storageOrRef, path = '') {
  if (storageOrRef instanceof StorageReference) return new StorageReference([storageOrRef.fullPath, path].filter(Boolean).join('/'));
  if (typeof path === 'string' && /^https?:\/\//.test(path)) {
    const m = path.match(/\/object\/public\/[^/]+\/(.+)$/);
    return new StorageReference(m ? decodeURIComponent(m[1]) : path);
  }
  return new StorageReference(path);
}

function storageError(error) {
  const msg = error?.message || String(error);
  const code = /row-level security|unauthorized|403/i.test(msg + (error?.statusCode || '')) ? 'storage/unauthorized'
    : /not found|404/i.test(msg + (error?.statusCode || '')) ? 'storage/object-not-found' : 'storage/unknown';
  return new CompatError(code, msg);
}

export async function uploadBytes(storageRef, file, metadata = {}) {
  const contentType = metadata.contentType || file?.type || undefined;
  const { error } = await supabase.storage.from(BUCKET).upload(storageRef.fullPath, file, { upsert: true, contentType });
  if (error) throw storageError(error);
  return { ref: storageRef, metadata: { fullPath: storageRef.fullPath, name: storageRef.name, contentType, size: file?.size } };
}
export const uploadBytesResumable = uploadBytes;

export async function getDownloadURL(storageRef) {
  return supabase.storage.from(BUCKET).getPublicUrl(storageRef.fullPath).data.publicUrl;
}

export async function deleteObject(storageRef) {
  const { error } = await supabase.storage.from(BUCKET).remove([storageRef.fullPath]);
  if (error) throw storageError(error);
}
