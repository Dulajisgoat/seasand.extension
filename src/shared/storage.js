/**
 * seasand — persistence layer over chrome.storage.local.
 * @license MIT
 */

/**
 * Read several keys at once, falling back to defaults for missing ones.
 * @param {Record<string, *>} spec map of storage key -> fallback value
 * @returns {Promise<Record<string, *>>}
 */
export async function readAll(spec) {
  const stored = await chrome.storage.local.get(Object.keys(spec));
  const out = {};
  for (const key of Object.keys(spec)) {
    out[key] = stored[key] === undefined ? spec[key] : stored[key];
  }
  return out;
}

/** Read a single key with a fallback. */
export async function readKey(key, fallback) {
  const out = await readAll({ [key]: fallback });
  return out[key];
}

/** Write a single key. */
export async function writeKey(key, value) {
  await chrome.storage.local.set({ [key]: value });
}

/** Write several keys at once. */
export async function writeAll(entries) {
  await chrome.storage.local.set(entries);
}
