/**
 * seasand — service worker controller.
 *
 * Single source of truth for timer transitions. The popup sends commands;
 * this module applies them to the persisted state, syncs alarms/badge and
 * emits notifications. Written chrome-aware but framework-free so the test
 * suite can drive it against a mock chrome namespace.
 * @license MIT
 */

import {
  ALARMS,
  MODES,
  MSG,
  STORAGE_KEYS,
  normalizeSettings,
} from '../shared/constants.js';
import { readAll, writeAll } from '../shared/storage.js';
import * as timerCore from '../shared/timer-core.js';
import * as statsCore from '../shared/stats-core.js';
import * as tasksCore from '../shared/tasks-core.js';
import { now } from '../shared/time.js';
import { updateBadge } from './badge.js';
import { notifySession } from './notifications.js';
import { setAmbient, setVolume, playChime } from './audio-ctl.js';

/** @type {{timer: object, settings: object, tasks: object, stats: object} | null} */
let cache = null;
let settling = null;

async function loadAll() {
  const data = await readAll({
    [STORAGE_KEYS.TIMER]: null,
    [STORAGE_KEYS.SETTINGS]: null,
    [STORAGE_KEYS.TASKS]: null,
    [STORAGE_KEYS.STATS]: null,
  });
  const settings = normalizeSettings(data[STORAGE_KEYS.SETTINGS]);
  cache = {
    timer: timerCore.normalizeTimerState(data[STORAGE_KEYS.TIMER], settings),
    settings,
    tasks: tasksCore.normalizeTasks(data[STORAGE_KEYS.TASKS]),
    stats: statsCore.normalizeStats(data[STORAGE_KEYS.STATS]),
  };
  return cache;
}

function snapshot() {
  if (!cache) return null;
  return {
    timer: cache.timer,
    settings: cache.settings,
    tasks: cache.tasks,
    stats: cache.stats,
  };
}

/** Map of storage key -> cache property on the state object. */
const KEY_TO_PROP = {
  [STORAGE_KEYS.TIMER]: 'timer',
  [STORAGE_KEYS.SETTINGS]: 'settings',
  [STORAGE_KEYS.TASKS]: 'tasks',
  [STORAGE_KEYS.STATS]: 'stats',
};

async function persist(...keys) {
  if (!cache) return;
  const entries = {};
  for (const key of keys) entries[key] = cache[KEY_TO_PROP[key]];
  await writeAll(entries);
}

async function syncAlarms(timerState) {
  try {
    if (timerState.status === 'running') {
      await chrome.alarms.create(ALARMS.END, { when: timerState.endAt });
      await chrome.alarms.create(ALARMS.MINUTE, { periodInMinutes: 1 });
    } else {
      await chrome.alarms.clear(ALARMS.END);
      await chrome.alarms.clear(ALARMS.MINUTE);
    }
  } catch {
    // alarms are best-effort; storage state remains authoritative
  }
  await updateBadge(timerState);
}

/* ------------------------------------------------------------------ */
/* Session completion                                                  */
/* ------------------------------------------------------------------ */

async function settleSession({ skipped = false, expectedRunId = null } = {}) {
  if (!cache) await loadAll();
  const timerState = cache.timer;
  if (timerState.status === 'stopped') return snapshot();

  // A stale END alarm must not cut a newer session short.
  if (timerState.status === 'running' && !skipped && now() < timerState.endAt - 1000) {
    return snapshot();
  }
  if (expectedRunId !== null && expectedRunId !== timerState.runId) {
    return snapshot();
  }

  const at = skipped ? now() : Math.max(now(), timerState.endAt ?? now());
  const { next, record, nextMode } = timerCore.endSession(
    timerState,
    cache.settings,
    at,
    { skipped },
  );

  // Update in-memory state synchronously; persistence follows.
  cache.timer = next;

  const task = tasksCore.currentTask(cache.tasks);
  if (record.mode === MODES.FOCUS && task && record.completed) {
    cache.tasks = tasksCore.updateTask(cache.tasks, task.id, {
      completedSessions: task.completedSessions + 1,
    });
  }
  cache.stats = statsCore.recordSession(cache.stats, {
    ...record,
    taskTitle: task ? task.title : null,
  });

  await persist(STORAGE_KEYS.TIMER, STORAGE_KEYS.TASKS, STORAGE_KEYS.STATS);
  await syncAlarms(next);

  notifySession({ record, nextMode, settings: cache.settings }).catch(() => {});
  if (cache.settings.chimeEnabled) {
    playChime().catch(() => {});
  }
  return snapshot();
}

/** Mutex so overlapping expiry events settle exactly one session. */
function settleSessionSafe(opts) {
  settling ??= settleSession(opts).finally(() => {
    settling = null;
  });
  return settling;
}

/* ------------------------------------------------------------------ */
/* Commands                                                            */
/* ------------------------------------------------------------------ */

export async function getState() {
  if (!cache) await loadAll();
  return snapshot();
}

export async function handleCommand(message) {
  if (!cache) await loadAll();
  const msg = message || {};
  const s = cache.settings;

  switch (msg.type) {
    case MSG.GET_STATE:
      return snapshot();

    case MSG.TIMER_START:
    case MSG.TIMER_RESUME: {
      cache.timer = timerCore.startTimer(cache.timer, s, now());
      break;
    }
    case MSG.TIMER_PAUSE: {
      cache.timer = timerCore.pauseTimer(cache.timer, now());
      break;
    }
    case MSG.TIMER_RESET: {
      cache.timer = timerCore.resetTimer(cache.timer, s);
      break;
    }
    case MSG.TIMER_SET_MODE: {
      cache.timer = timerCore.setMode(cache.timer, s, msg.mode);
      break;
    }
    case MSG.TIMER_SKIP: {
      return settleSessionSafe({ skipped: true });
    }
    case MSG.SESSION_CHECK: {
      const t = cache.timer;
      if (t.status === 'running' && now() >= t.endAt) {
        return settleSessionSafe({ skipped: false, expectedRunId: t.runId });
      }
      break;
    }
    case MSG.AMBIENT_SET: {
      cache.settings = normalizeSettings({ ...cache.settings, ambientSound: msg.sound });
      await persist(STORAGE_KEYS.SETTINGS);
      await setAmbient(cache.settings.ambientSound, cache.settings.ambientVolume);
      break;
    }
    case MSG.AMBIENT_VOLUME: {
      cache.settings = normalizeSettings({ ...cache.settings, ambientVolume: msg.volume });
      await persist(STORAGE_KEYS.SETTINGS);
      await setVolume(cache.settings.ambientVolume);
      break;
    }
    default:
      return snapshot();
  }

  await persist(STORAGE_KEYS.TIMER);
  await syncAlarms(cache.timer);
  return snapshot();
}

/* ------------------------------------------------------------------ */
/* Alarm + lifecycle hooks                                             */
/* ------------------------------------------------------------------ */

export async function onAlarm(alarm) {
  if (!cache) await loadAll();
  if (alarm.name === ALARMS.END) {
    return settleSessionSafe({ skipped: false });
  }
  if (alarm.name === ALARMS.MINUTE) {
    await updateBadge(cache.timer);
  }
  return snapshot();
}

/**
 * Runs on browser startup and on extension install/update. Reconciles any
 * session that ended while the browser was closed and restores ambient
 * sound the user had left on.
 */
export async function onLifecycle() {
  await loadAll();
  const { state, missed } = timerCore.restoreState(cache.timer, cache.settings, now());
  cache.timer = state;
  if (missed) {
    const task = tasksCore.currentTask(cache.tasks);
    if (missed.mode === MODES.FOCUS && task && missed.completed) {
      cache.tasks = tasksCore.updateTask(cache.tasks, task.id, {
        completedSessions: task.completedSessions + 1,
      });
    }
    cache.stats = statsCore.recordSession(cache.stats, {
      ...missed,
      taskTitle: task ? task.title : null,
    });
    await persist(STORAGE_KEYS.TASKS, STORAGE_KEYS.STATS);
  }
  await persist(STORAGE_KEYS.TIMER);
  await syncAlarms(state);
  if (cache.settings.ambientSound !== 'none') {
    setAmbient(cache.settings.ambientSound, cache.settings.ambientVolume).catch(() => {});
  }
  return snapshot();
}

/**
 * The popup writes settings and tasks directly to storage; keep the local
 * cache in step so session transitions use fresh values.
 */
export function onStorageChanged(changes, area) {
  if (area !== 'local' || !cache) return;
  if (changes[STORAGE_KEYS.SETTINGS]) {
    cache.settings = normalizeSettings(changes[STORAGE_KEYS.SETTINGS].newValue);
  }
  if (changes[STORAGE_KEYS.TASKS]) {
    cache.tasks = tasksCore.normalizeTasks(changes[STORAGE_KEYS.TASKS].newValue);
  }
}

/**
 * Test hook: drop cached state so each test case starts from a clean
 * controller against a fresh mock chrome namespace.
 */
export function __resetForTests() {
  cache = null;
  settling = null;
}
