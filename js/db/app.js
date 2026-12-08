// Drop-in replacement for firebase-app.js (only what the HMC Portal uses).
const apps = new Map();

export function initializeApp(options = {}, name = '[DEFAULT]') {
  if (!apps.has(name)) apps.set(name, { name, options, automaticDataCollectionEnabled: false });
  return apps.get(name);
}

export function getApp(name = '[DEFAULT]') {
  return apps.get(name) || initializeApp({}, name);
}

export function getApps() { return [...apps.values()]; }
