/**
 * seasand — statistics core.
 *
 * Pure functions over the persisted stats object:
 * {
 *   totalFocusMs: number,          // all-time focus time
 *   totalSessions: number,         // all-time completed focus sessions
 *   days: { 'YYYY-MM-DD': { focusMs, sessions } },
 *   history: [ { id, mode, ms, completed, at, task } ]  // newest first
 * }
 * @license MIT
 */

import { DAYS_CAP, HISTORY_CAP, MODES } from './constants.js';
import { dateKey, now } from './time.js';

export function emptyStats() {
  return { totalFocusMs: 0, totalSessions: 0, days: {}, history: [] };
}

export function normalizeStats(raw) {
  const base = emptyStats();
  if (!raw || typeof raw !== 'object') return base;
  const stats = {
    totalFocusMs: Math.max(0, Number(raw.totalFocusMs) || 0),
    totalSessions: Math.max(0, Math.round(Number(raw.totalSessions) || 0)),
    days: {},
    history: Array.isArray(raw.history) ? raw.history.slice(0, HISTORY_CAP) : [],
  };
  if (raw.days && typeof raw.days === 'object') {
    for (const [key, day] of Object.entries(raw.days)) {
      if (typeof day !== 'object' || day === null) continue;
      stats.days[key] = {
        focusMs: Math.max(0, Number(day.focusMs) || 0),
        sessions: Math.max(0, Math.round(Number(day.sessions) || 0)),
      };
    }
  }
  return stats;
}

let historySeq = 0;

/**
 * Fold one finished session into the stats.
 * @param {object} rec { mode, focusMs, completed, finishedAt, taskTitle?, breakMs? }
 */
export function recordSession(stats, rec) {
  const next = {
    ...stats,
    days: { ...stats.days },
    history: stats.history,
  };

  const finishedAt = Number(rec.finishedAt) || now();
  const key = dateKey(new Date(finishedAt));

  if (rec.mode === MODES.FOCUS) {
    const focusMs = Math.max(0, Number(rec.focusMs) || 0);
    next.totalFocusMs += focusMs;
    const day = { ...(next.days[key] || { focusMs: 0, sessions: 0 }) };
    day.focusMs += focusMs;
    if (rec.completed) {
      next.totalSessions += 1;
      day.sessions += 1;
    }
    next.days[key] = day;
  }

  const entry = {
    id: `${finishedAt}-${historySeq++}`,
    mode: rec.mode,
    ms: rec.mode === MODES.FOCUS
      ? Math.max(0, Number(rec.focusMs) || 0)
      : Math.max(0, Number(rec.breakMs) || 0),
    completed: rec.completed !== false,
    at: finishedAt,
    task: typeof rec.taskTitle === 'string' && rec.taskTitle ? rec.taskTitle : null,
  };
  next.history = [entry, ...stats.history].slice(0, HISTORY_CAP);

  return pruneDays(next);
}

export function dayStats(stats, key) {
  return stats.days[key] || { focusMs: 0, sessions: 0 };
}

/** Today's focus time and completed sessions. */
export function todayStats(stats, at = now()) {
  return dayStats(stats, dateKey(new Date(at)));
}

/** Last seven local days, oldest first. */
export function weekActivity(stats, at = now()) {
  const d = new Date(at);
  const out = [];
  for (let i = 6; i >= 0; i--) {
    const day = new Date(d.getFullYear(), d.getMonth(), d.getDate() - i);
    const key = dateKey(day);
    const st = dayStats(stats, key);
    out.push({
      key,
      label: day.toLocaleDateString('en-US', { weekday: 'short' }).slice(0, 1),
      focusMs: st.focusMs,
      sessions: st.sessions,
      isToday: i === 0,
    });
  }
  return out;
}

/**
 * Consecutive days with at least one completed focus session, counting
 * back from today (or yesterday when today has no session yet — the
 * streak is still alive and can be kept by focusing today).
 */
export function focusStreak(stats, at = now()) {
  const d = new Date(at);
  let day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  if (dayStats(stats, dateKey(day)).sessions === 0) {
    day = new Date(day.getFullYear(), day.getMonth(), day.getDate() - 1);
  }
  let streak = 0;
  while (dayStats(stats, dateKey(day)).sessions > 0) {
    streak += 1;
    day = new Date(day.getFullYear(), day.getMonth(), day.getDate() - 1);
  }
  return streak;
}

/** Drop day entries older than DAYS_CAP days. */
export function pruneDays(stats, at = now()) {
  const cutoff = new Date(at);
  cutoff.setDate(cutoff.getDate() - DAYS_CAP);
  const cutoffKey = dateKey(cutoff);
  const days = {};
  for (const [key, value] of Object.entries(stats.days)) {
    if (key >= cutoffKey) days[key] = value;
  }
  return { ...stats, days };
}

/** "12h 40m" / "45m" / "<1m" */
export function formatFocusDuration(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '0m';
  if (ms < 60_000) return '<1m';
  const mins = Math.round(ms / 60_000);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  return `${m}m`;
}
