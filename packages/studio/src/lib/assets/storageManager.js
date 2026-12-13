// Browser-only. Bind before mounting the signed-in shell. Never adopt ownerless browser records.
let active;
export function bindMemberStorage(identityKey) {
  if (typeof window === "undefined" || typeof identityKey !== "string" || !identityKey.trim()) throw new Error("A signed-in member is required");
  const prefix = "creator:" + encodeURIComponent(identityKey) + ":";
  const scoped = {
    getItem: key => window.localStorage.getItem(prefix + key),
    setItem: (key, value) => window.localStorage.setItem(prefix + key, value),
    removeItem: key => window.localStorage.removeItem(prefix + key),
  };
  active = scoped;
  return () => { if (active === scoped) active = undefined; };
}
function memberStorage() {
  return typeof window === "undefined" ? globalThis.localStorage : active;
}

export function readJson(key, fallback = null, storage = memberStorage()) {
  if (!key || !storage) return fallback;
  try {
    const raw = storage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (err) {
    console.warn(`[storageManager] Failed to read ${key}:`, err);
    return fallback;
  }
}

export function writeJson(key, value, storage = memberStorage()) {
  if (!key || !storage) return false;
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch (err) {
    console.warn(`[storageManager] Failed to write ${key}:`, err);
    return false;
  }
}

export function removeItem(key, storage = memberStorage()) {
  if (!key || !storage) return false;
  try {
    storage.removeItem(key);
    return true;
  } catch (err) {
    console.warn(`[storageManager] Failed to remove ${key}:`, err);
    return false;
  }
}
