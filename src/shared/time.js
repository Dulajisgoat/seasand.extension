/**
 * seasand — clock helpers.
 *
 * All timing flows through now() so tests can take control of time.
 * dateKey() produces local-timezone day keys (YYYY-MM-DD) because daily
 * statistics belong to the user's day, not UTC's.
 * @license MIT
 */

let clockFn = () => Date.now();

/** Current wall-clock time in ms. */
export function now() {
  return clockFn();
}

/**
 * Replace the clock source (test hook). Pass null to restore Date.now().
 */
export function setClock(fn) {
  clockFn = typeof fn === 'function' ? fn : () => Date.now();
}

/** Local-timezone key for a date, e.g. '2026-12-04'. */
export function dateKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Local midnight of the given instant. */
export function startOfDay(t = now()) {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}
