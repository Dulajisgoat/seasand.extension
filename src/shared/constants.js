/**
 * seasand — shared constants.
 * @license MIT
 */

export const APP_NAME = 'seasand';
export const TAGLINE = 'find your rhythm. focus naturally.';

/** chrome.storage.local keys */
export const STORAGE_KEYS = {
  TIMER: 'seasand:timer',
  SETTINGS: 'seasand:settings',
  TASKS: 'seasand:tasks',
  STATS: 'seasand:stats',
};

/** Session modes */
export const MODES = {
  FOCUS: 'focus',
  SHORT: 'short',
  LONG: 'long',
};

export const MODE_META = {
  focus: { label: 'Focus', short: 'Focus' },
  short: { label: 'Short break', short: 'Break' },
  long: { label: 'Long break', short: 'Long break' },
};

export const THEMES = ['system', 'light', 'dark'];
export const AMBIENT_SOUNDS = ['none', 'waves', 'rain', 'wind'];

export const DEFAULT_SETTINGS = {
  focusMinutes: 25,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  longBreakInterval: 4,
  autoStartBreaks: true,
  autoStartFocus: false,
  notificationsEnabled: true,
  chimeEnabled: true,
  theme: 'system',
  dailyGoalMinutes: 120,
  ambientSound: 'none',
  ambientVolume: 0.7,
};

/** Inclusive [min, max] bounds for user-editable settings. */
export const LIMITS = {
  focusMinutes: [1, 90],
  shortBreakMinutes: [1, 60],
  longBreakMinutes: [1, 90],
  longBreakInterval: [2, 8],
  dailyGoalMinutes: [15, 480],
  ambientVolume: [0, 1],
};

/** Session history entries kept in storage. */
export const HISTORY_CAP = 200;
/** Daily activity map entries kept (about a year). */
export const DAYS_CAP = 400;

/** chrome.alarms names */
export const ALARMS = {
  END: 'seasand:session-end',
  MINUTE: 'seasand:minute-tick',
};

/** Message types exchanged between popup and service worker. */
export const MSG = {
  GET_STATE: 'GET_STATE',
  TIMER_START: 'TIMER_START',
  TIMER_PAUSE: 'TIMER_PAUSE',
  TIMER_RESUME: 'TIMER_RESUME',
  TIMER_RESET: 'TIMER_RESET',
  TIMER_SKIP: 'TIMER_SKIP',
  TIMER_SET_MODE: 'TIMER_SET_MODE',
  SESSION_CHECK: 'SESSION_CHECK',
  AMBIENT_SET: 'AMBIENT_SET',
  AMBIENT_VOLUME: 'AMBIENT_VOLUME',
};

/** Tag for messages forwarded to the offscreen audio document. */
export const OFFSCREEN_TARGET = 'offscreen';

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** Merge stored settings over defaults, clamped to sane bounds. */
export function normalizeSettings(raw) {
  const s = { ...DEFAULT_SETTINGS };
  if (!raw || typeof raw !== 'object') return s;
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (raw[key] !== undefined) s[key] = raw[key];
  }
  s.focusMinutes = Math.round(clamp(Number(s.focusMinutes) || 25, ...LIMITS.focusMinutes));
  s.shortBreakMinutes = Math.round(clamp(Number(s.shortBreakMinutes) || 5, ...LIMITS.shortBreakMinutes));
  s.longBreakMinutes = Math.round(clamp(Number(s.longBreakMinutes) || 15, ...LIMITS.longBreakMinutes));
  s.longBreakInterval = Math.round(clamp(Number(s.longBreakInterval) || 4, ...LIMITS.longBreakInterval));
  s.dailyGoalMinutes = Math.round(clamp(Number(s.dailyGoalMinutes) || 120, ...LIMITS.dailyGoalMinutes));
  s.ambientVolume = clamp(Number(s.ambientVolume) ?? 0.7, ...LIMITS.ambientVolume);
  s.ambientSound = AMBIENT_SOUNDS.includes(s.ambientSound) ? s.ambientSound : 'none';
  s.theme = THEMES.includes(s.theme) ? s.theme : 'system';
  for (const key of ['autoStartBreaks', 'autoStartFocus', 'notificationsEnabled', 'chimeEnabled']) {
    s[key] = s[key] !== false; // default true
  }
  return s;
}
