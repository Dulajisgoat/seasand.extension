/**
 * seasand — timer core.
 *
 * Pure session-state machine. No chrome.* access: the service worker and
 * the popup both derive UI/behaviour from these functions, and the test
 * suite drives them directly.
 *
 * State shape (persisted at STORAGE_KEYS.TIMER):
 * {
 *   mode: 'focus' | 'short' | 'long',
 *   status: 'stopped' | 'running' | 'paused',
 *   endAt: number | null,     // epoch ms — while running
 *   remainMs: number,         // ms left — while paused/stopped
 *   durationMs: number,       // configured length of the current session
 *   cycleCount: number,       // focus sessions finished since last long break
 *   runId: number,            // increments per fresh session (idempotency guard)
 *   startedAt: number | null, // when the current session began
 * }
 * @license MIT
 */

import { MODES, clamp } from './constants.js';
import { now } from './time.js';

const MINUTE = 60_000;

export function durationMsFor(mode, settings) {
  switch (mode) {
    case MODES.FOCUS:
      return clamp(Math.round(settings.focusMinutes || 25), 1, 90) * MINUTE;
    case MODES.SHORT:
      return clamp(Math.round(settings.shortBreakMinutes || 5), 1, 60) * MINUTE;
    case MODES.LONG:
      return clamp(Math.round(settings.longBreakMinutes || 15), 1, 90) * MINUTE;
    default:
      return 25 * MINUTE;
  }
}

export function initialTimerState(settings) {
  const mode = MODES.FOCUS;
  const ms = durationMsFor(mode, settings);
  return {
    mode,
    status: 'stopped',
    endAt: null,
    remainMs: ms,
    durationMs: ms,
    cycleCount: 0,
    runId: 0,
    startedAt: null,
  };
}

/** Defensive merge of persisted state over a fresh one. */
export function normalizeTimerState(raw, settings) {
  const base = initialTimerState(settings);
  if (!raw || typeof raw !== 'object') return base;
  const state = { ...base, ...raw };
  if (![MODES.FOCUS, MODES.SHORT, MODES.LONG].includes(state.mode)) state.mode = MODES.FOCUS;
  if (!['stopped', 'running', 'paused'].includes(state.status)) state.status = 'stopped';
  if (typeof state.endAt !== 'number' || !Number.isFinite(state.endAt)) state.endAt = null;
  if (typeof state.remainMs !== 'number' || !Number.isFinite(state.remainMs) || state.remainMs < 0) {
    state.remainMs = base.remainMs;
  }
  if (typeof state.durationMs !== 'number' || state.durationMs <= 0) {
    state.durationMs = base.durationMs;
  }
  if (state.status === 'running' && state.endAt === null) state.status = 'stopped';
  state.cycleCount = Math.max(0, Math.round(Number(state.cycleCount) || 0));
  state.runId = Math.max(0, Math.round(Number(state.runId) || 0));
  return state;
}

/** Milliseconds left in the session at time `at`. */
export function remainingMs(state, at = now()) {
  if (state.status === 'running') return Math.max(0, state.endAt - at);
  return Math.max(0, state.remainMs);
}

/** Fraction of the session elapsed, 0..1. */
export function progress(state, at = now()) {
  const total = state.durationMs || 1;
  return clamp(1 - remainingMs(state, at) / total, 0, 1);
}

/** Time already invested in this session. */
export function elapsedMs(state, at = now()) {
  return Math.max(0, state.durationMs - remainingMs(state, at));
}

export function startTimer(state, settings, at = now()) {
  if (state.status === 'running') return state;
  const next = { ...state };
  if (state.status === 'paused') {
    next.endAt = at + state.remainMs;
  } else {
    next.durationMs = durationMsFor(state.mode, settings);
    next.remainMs = next.durationMs;
    next.endAt = at + next.durationMs;
    next.startedAt = at;
    next.runId = state.runId + 1;
  }
  next.status = 'running';
  return next;
}

export function pauseTimer(state, at = now()) {
  if (state.status !== 'running') return state;
  return { ...state, status: 'paused', remainMs: Math.max(0, state.endAt - at), endAt: null };
}

export function resetTimer(state, settings) {
  const ms = durationMsFor(state.mode, settings);
  return { ...state, status: 'stopped', endAt: null, remainMs: ms, durationMs: ms, startedAt: null };
}

/** Switch session type; abandons whatever is running (no partial credit). */
export function setMode(state, settings, mode) {
  if (![MODES.FOCUS, MODES.SHORT, MODES.LONG].includes(mode)) return state;
  const ms = durationMsFor(mode, settings);
  return { ...state, mode, status: 'stopped', endAt: null, remainMs: ms, durationMs: ms, startedAt: null };
}

/**
 * End the current session — either naturally (completed) or by skipping —
 * and derive the next state.
 *
 * @returns {{
 *   next: object,        // next timer state (possibly auto-started)
 *   record: object,      // stats record: { mode, focusMs, completed, finishedAt, runId }
 *   nextMode: string,
 *   autoStarted: boolean
 * }}
 */
export function endSession(state, settings, at = now(), { skipped = false } = {}) {
  const mode = state.mode;
  const completed = !skipped;
  const finishedAt = state.status === 'running' && state.endAt !== null
    ? Math.min(at, state.endAt)
    : at;
  const elapsed = elapsedMs(state, finishedAt);

  let next = { ...state };
  let nextMode;

  if (mode === MODES.FOCUS) {
    const interval = clamp(Math.round(settings.longBreakInterval || 4), 2, 8);
    const cycle = state.cycleCount + 1;
    if (cycle >= interval) {
      nextMode = MODES.LONG;
      next.cycleCount = 0;
    } else {
      nextMode = MODES.SHORT;
      next.cycleCount = cycle;
    }
  } else {
    nextMode = MODES.FOCUS;
  }

  const autoStart = nextMode === MODES.FOCUS
    ? settings.autoStartFocus === true
    : settings.autoStartBreaks === true;

  next.mode = nextMode;
  next.startedAt = null;

  if (autoStart) {
    next.status = 'stopped'; // startTimer() only launches from a non-running state
    next.remainMs = durationMsFor(nextMode, settings);
    next = startTimer(next, settings, at);
  } else {
    next.status = 'stopped';
    next.endAt = null;
    const ms = durationMsFor(nextMode, settings);
    next.remainMs = ms;
    next.durationMs = ms;
  }

  const record = mode === MODES.FOCUS
    ? { mode, focusMs: completed ? state.durationMs : elapsed, completed, finishedAt, runId: state.runId }
    : { mode, focusMs: 0, completed, finishedAt, runId: state.runId, breakMs: elapsed };

  return { next, record, nextMode, autoStarted: autoStart };
}

/**
 * Reconcile persisted state after the service worker restarts (browser
 * relaunch, extension update). If a session ended while the browser was
 * closed, it is settled once — at its scheduled end time — and the next
 * session is left ready but stopped (no surprise auto-chaining).
 *
 * @returns {{ state: object, missed: object|null }}
 */
export function restoreState(state, settings, at = now()) {
  if (state.status !== 'running') return { state, missed: null };
  if (state.endAt === null || state.endAt > at) return { state, missed: null };

  const finishedAt = state.endAt;
  const { next, record } = endSession(state, settings, finishedAt, { skipped: false });
  const settled = { ...next, status: 'stopped', endAt: null };
  const ms = durationMsFor(settled.mode, settings);
  settled.remainMs = ms;
  settled.durationMs = ms;
  return { state: settled, missed: { ...record, finishedAt } };
}

/**
 * Cycle info for the dots + hint. `completedInCycle` focus sessions are
 * done in the current cycle; the session in progress (or coming up next,
 * while on a break) is `current`. Works for long breaks too, because
 * cycleCount resets to 0 the moment a long break begins.
 */
export function cyclePosition(state, settings) {
  const interval = clamp(Math.round(settings.longBreakInterval || 4), 2, 8);
  const completedInCycle = Math.min(Math.max(0, state.cycleCount), interval - 1);
  return { interval, completedInCycle, current: completedInCycle + 1 };
}
