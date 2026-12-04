/* Core domain helpers. Kept framework- and browser-independent for tests. */

export const ALARM_NAME = 'seasand.timer.complete';
export const STORAGE_KEYS = Object.freeze({
  settings: 'seasand.settings',
  timer: 'seasand.timer',
  tasks: 'seasand.tasks',
  stats: 'seasand.stats'
});

/* The original flat settings contract is retained for callers of the starter core. */
export const DEFAULT_SETTINGS = Object.freeze({
  focusMinutes: 25,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  longBreakInterval: 4,
  autoStartNext: false,
  notifications: true,
  theme: 'system',
  dailyGoalMinutes: 120,
  sound: 'none',
  soundVolume: 35
});

export const APP_DEFAULT_SETTINGS = Object.freeze({
  theme: 'system',
  durations: Object.freeze({ focus: 25, shortBreak: 5, longBreak: 15 }),
  longBreakInterval: 4,
  autoStartNext: false,
  notifications: true,
  ambientSound: 'off',
  volume: 0.28,
  dailyGoalMinutes: 120
});

export const MODE_LABELS = Object.freeze({
  focus: 'focus',
  shortBreak: 'short break',
  longBreak: 'long break'
});

export function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

export function modeDuration(mode, settings = DEFAULT_SETTINGS) {
  const field = mode === 'shortBreak'
    ? 'shortBreakMinutes'
    : mode === 'longBreak'
      ? 'longBreakMinutes'
      : 'focusMinutes';
  return settings[field] * 60;
}

export function makeTimer(mode, settings = DEFAULT_SETTINGS, overrides = {}) {
  const durationSeconds = modeDuration(mode, settings);
  return {
    mode,
    status: 'idle',
    durationSeconds,
    remainingSeconds: durationSeconds,
    startedAt: null,
    endTime: null,
    currentTaskId: overrides.currentTaskId ?? null,
    sessionStartedAt: null
  };
}

export function getRemainingSeconds(timer, now = Date.now()) {
  if (timer.status !== 'running' || !Number.isFinite(timer.endTime)) {
    return Math.max(0, Math.ceil(timer.remainingSeconds || 0));
  }
  return Math.max(0, Math.ceil((timer.endTime - now) / 1000));
}

export function localDateKey(timestamp = Date.now()) {
  const date = new Date(timestamp);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getStatsSummary(stats, settings, now = Date.now()) {
  const history = Array.isArray(stats.history) ? stats.history : [];
  const focusHistory = history.filter((item) => item.mode === 'focus' && item.completedAt);
  const daily = new Map();
  for (const item of focusHistory) {
    const key = localDateKey(item.completedAt);
    daily.set(key, (daily.get(key) || 0) + (item.durationSeconds || 0));
  }

  const todayKey = localDateKey(now);
  const todaySeconds = daily.get(todayKey) || 0;
  const week = [];
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  for (let offset = 6; offset >= 0; offset -= 1) {
    const day = new Date(today);
    day.setDate(today.getDate() - offset);
    const key = localDateKey(day.getTime());
    week.push({
      key,
      label: day.toLocaleDateString(undefined, { weekday: 'short' }),
      seconds: daily.get(key) || 0
    });
  }

  const completedDates = new Set(daily.keys());
  let streak = 0;
  const cursor = new Date(today);
  if (!completedDates.has(todayKey)) cursor.setDate(cursor.getDate() - 1);
  while (streak < 366) {
    if (!completedDates.has(localDateKey(cursor.getTime()))) break;
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }

  return {
    totalFocusSeconds: Math.max(0, stats.totalFocusSeconds || 0),
    completedFocusSessions: Math.max(0, stats.completedFocusSessions || 0),
    todayFocusSeconds: todaySeconds,
    goalMinutes: settings.dailyGoalMinutes,
    goalProgress: settings.dailyGoalMinutes > 0
      ? Math.min(1, todaySeconds / (settings.dailyGoalMinutes * 60))
      : 0,
    streak,
    week,
    recent: [...history].slice(-12).reverse()
  };
}

/* Backwards-compatible settings sanitizer for the original flat starter model. */
export function sanitizeSettings(input = {}, base = DEFAULT_SETTINGS) {
  return {
    focusMinutes: clampNumber(input.focusMinutes ?? base.focusMinutes, 1, 180, base.focusMinutes),
    shortBreakMinutes: clampNumber(input.shortBreakMinutes ?? base.shortBreakMinutes, 1, 60, base.shortBreakMinutes),
    longBreakMinutes: clampNumber(input.longBreakMinutes ?? base.longBreakMinutes, 1, 90, base.longBreakMinutes),
    longBreakInterval: clampNumber(input.longBreakInterval ?? base.longBreakInterval, 2, 10, base.longBreakInterval),
    autoStartNext: Boolean(input.autoStartNext ?? base.autoStartNext),
    notifications: Boolean(input.notifications ?? base.notifications),
    theme: ['light', 'dark', 'system'].includes(input.theme) ? input.theme : base.theme,
    dailyGoalMinutes: clampNumber(input.dailyGoalMinutes ?? base.dailyGoalMinutes, 15, 720, base.dailyGoalMinutes),
    sound: ['none', 'waves', 'rain', 'wind'].includes(input.sound) ? input.sound : base.sound,
    soundVolume: clampNumber(input.soundVolume ?? base.soundVolume, 0, 100, base.soundVolume)
  };
}

export function cloneDefaults() {
  return {
    ...APP_DEFAULT_SETTINGS,
    durations: { ...APP_DEFAULT_SETTINGS.durations }
  };
}

export function sanitizeAppSettings(input) {
  const defaults = cloneDefaults();
  const value = input && typeof input === 'object' ? input : {};
  const durations = value.durations && typeof value.durations === 'object' ? value.durations : {};

  return {
    theme: ['light', 'dark', 'system'].includes(value.theme) ? value.theme : defaults.theme,
    durations: {
      focus: clampNumber(durations.focus, 1, 180, defaults.durations.focus),
      shortBreak: clampNumber(durations.shortBreak, 1, 60, defaults.durations.shortBreak),
      longBreak: clampNumber(durations.longBreak, 1, 90, defaults.durations.longBreak)
    },
    longBreakInterval: clampNumber(value.longBreakInterval, 2, 12, defaults.longBreakInterval),
    autoStartNext: Boolean(value.autoStartNext),
    notifications: value.notifications !== false,
    ambientSound: ['off', 'ocean', 'rain', 'wind'].includes(value.ambientSound) ? value.ambientSound : defaults.ambientSound,
    volume: Number.isFinite(Number(value.volume)) ? Math.min(1, Math.max(0, Number(value.volume))) : defaults.volume,
    dailyGoalMinutes: clampNumber(value.dailyGoalMinutes, 15, 720, defaults.dailyGoalMinutes)
  };
}

export function durationMs(settings, mode) {
  if (settings?.durations && Number.isFinite(Number(settings.durations[mode]))) {
    return Number(settings.durations[mode]) * 60 * 1000;
  }
  return modeDuration(mode, settings || DEFAULT_SETTINGS) * 1000;
}

export function nextMode(completedMode, focusSessionsInCycle, longBreakInterval) {
  const interval = Math.max(2, Number(longBreakInterval) || 4);
  if (completedMode === 'focus') {
    return focusSessionsInCycle % interval === 0 ? 'longBreak' : 'shortBreak';
  }
  return 'focus';
}

export function remainingMs(timer, now = Date.now()) {
  if (!timer || typeof timer !== 'object') return 0;
  if (timer.status === 'running' && Number.isFinite(timer.endsAt)) {
    return Math.max(0, timer.endsAt - (Number.isFinite(now) ? now : Date.now()));
  }
  return Math.max(0, Number(timer.remainingMs) || 0);
}

export function formatTime(milliseconds) {
  const totalSeconds = Math.max(0, Math.ceil((Number(milliseconds) || 0) / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function dateKey(date) {
  const value = date instanceof Date ? date : new Date(date || Date.now());
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
}

export function dateKeyOffset(offset, now = Date.now()) {
  const date = new Date(now);
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() + offset);
  return dateKey(date);
}

export function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

export function formatMinutes(milliseconds) {
  const minutes = Math.round((Number(milliseconds) || 0) / 60000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

export function createDefaultState(now = Date.now()) {
  return {
    version: 1,
    settings: { ...DEFAULT_SETTINGS },
    timer: makeTimer('focus', DEFAULT_SETTINGS),
    tasks: [],
    stats: {
      totalFocusSeconds: 0,
      completedFocusSessions: 0,
      history: [],
      lastCompletedDate: null
    },
    createdAt: now
  };
}
