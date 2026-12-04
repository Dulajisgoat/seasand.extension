/* MV3 service worker: the timer's source of truth lives in chrome.storage.local. */
import * as S from './src/core.js';

'use strict';
const TIMER_ALARM = 'seasand.timer.complete';
const NOTIFICATION_ID = 'seasand-session-complete';
const OFFSCREEN_PATH = 'offscreen.html';
let creatingOffscreen = null;
let operationQueue = Promise.resolve();


function enqueueOperation(operation) {
  const queued = operationQueue.then(operation, operation);
  operationQueue = queued.catch(() => undefined);
  return queued;
}

function blankTimer(settings) {
  return {
    status: 'idle',
    mode: 'focus',
    remainingMs: S.durationMs(settings, 'focus'),
    sessionDurationMs: S.durationMs(settings, 'focus'),
    endsAt: null,
    startedAt: null,
    pausedAt: null,
    focusSessionsInCycle: 0,
    currentTaskId: null,
    lastCompletion: null
  };
}

function blankStats() {
  return { totalFocusMs: 0, completedSessions: 0, days: {}, history: [] };
}

async function readAll() {
  const values = await chrome.storage.local.get([
    S.STORAGE_KEYS.settings,
    S.STORAGE_KEYS.timer,
    S.STORAGE_KEYS.tasks,
    S.STORAGE_KEYS.stats
  ]);
  const settings = S.sanitizeAppSettings(values[S.STORAGE_KEYS.settings]);
  const timer = values[S.STORAGE_KEYS.timer] || blankTimer(settings);
  const tasks = Array.isArray(values[S.STORAGE_KEYS.tasks]) ? values[S.STORAGE_KEYS.tasks] : [];
  const stats = values[S.STORAGE_KEYS.stats] || blankStats();
  return { settings, timer: normalizeTimer(timer, settings), tasks, stats: normalizeStats(stats) };
}

function normalizeTimer(timer, settings) {
  const modes = ['focus', 'shortBreak', 'longBreak'];
  const mode = modes.includes(timer.mode) ? timer.mode : 'focus';
  const status = ['idle', 'running', 'paused'].includes(timer.status) ? timer.status : 'idle';
  const remaining = Number(timer.remainingMs);
  const safeRemaining = Number.isFinite(remaining) && remaining >= 0 ? remaining : S.durationMs(settings, mode);
  return {
    status,
    mode,
    remainingMs: safeRemaining,
    sessionDurationMs: Number.isFinite(timer.sessionDurationMs) && timer.sessionDurationMs > 0 ? timer.sessionDurationMs : S.durationMs(settings, mode),
    endsAt: Number.isFinite(timer.endsAt) ? timer.endsAt : status === 'running' ? Date.now() + safeRemaining : null,
    startedAt: Number.isFinite(timer.startedAt) ? timer.startedAt : null,
    pausedAt: Number.isFinite(timer.pausedAt) ? timer.pausedAt : null,
    focusSessionsInCycle: Math.max(0, Number(timer.focusSessionsInCycle) || 0),
    currentTaskId: typeof timer.currentTaskId === 'string' ? timer.currentTaskId : null,
    lastCompletion: timer.lastCompletion && typeof timer.lastCompletion === 'object' ? timer.lastCompletion : null
  };
}

function normalizeStats(stats) {
  return {
    totalFocusMs: Math.max(0, Number(stats.totalFocusMs) || 0),
    completedSessions: Math.max(0, Number(stats.completedSessions) || 0),
    days: stats.days && typeof stats.days === 'object' ? stats.days : {},
    history: Array.isArray(stats.history) ? stats.history.slice(0, 250) : []
  };
}

async function saveState(state) {
  await chrome.storage.local.set({
    [S.STORAGE_KEYS.settings]: state.settings,
    [S.STORAGE_KEYS.timer]: state.timer,
    [S.STORAGE_KEYS.tasks]: state.tasks,
    [S.STORAGE_KEYS.stats]: state.stats
  });
}

async function scheduleTimer(timer) {
  await chrome.alarms.clear(TIMER_ALARM);
  if (timer.status === 'running' && Number.isFinite(timer.endsAt)) {
    await chrome.alarms.create(TIMER_ALARM, { when: Math.max(Date.now() + 250, timer.endsAt) });
  }
}

async function ensureTaskArray(tasks) {
  return tasks.map((task) => ({
    id: String(task.id || crypto.randomUUID()),
    title: String(task.title || 'untitled task').slice(0, 120),
    completed: Boolean(task.completed),
    targetSessions: Math.min(99, Math.max(1, Number(task.targetSessions) || 1)),
    completedSessions: Math.max(0, Number(task.completedSessions) || 0),
    createdAt: Number(task.createdAt) || Date.now(),
    updatedAt: Number(task.updatedAt) || Date.now()
  }));
}


async function ensureOffscreenDocument() {
  const documentUrl = chrome.runtime.getURL(OFFSCREEN_PATH);
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [documentUrl]
  });
  if (contexts.length) return;
  if (!creatingOffscreen) {
    creatingOffscreen = chrome.offscreen.createDocument({
      url: OFFSCREEN_PATH,
      reasons: ['AUDIO_PLAYBACK'],
      justification: 'Play the ambient sound selected by the user while the popup is closed.'
    });
  }
  try {
    await creatingOffscreen;
  } finally {
    creatingOffscreen = null;
  }
}

async function updateAmbientPlayback(settings) {
  const shouldPlay = settings.ambientSound !== 'off' && settings.volume > 0;
  const documentUrl = chrome.runtime.getURL(OFFSCREEN_PATH);
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [documentUrl]
  });

  if (!shouldPlay) {
    if (contexts.length) {
      try {
        await chrome.runtime.sendMessage({ target: 'offscreen', type: 'SOUND_STOP' });
      } catch (_) { /* the offscreen page may be closing already */ }
    }
    return;
  }

  if (contexts.length) {
    await chrome.runtime.sendMessage({
      target: 'offscreen', type: 'SOUND_UPDATE', sound: settings.ambientSound, volume: settings.volume
    });
  } else {
    await ensureOffscreenDocument();
    await chrome.runtime.sendMessage({
      target: 'offscreen', type: 'SOUND_PLAY', sound: settings.ambientSound, volume: settings.volume
    });
  }
}

async function issueNotification(title, message, settings) {
  if (!settings.notifications || !chrome.notifications) return;
  try {
    await chrome.notifications.create(NOTIFICATION_ID, {
      type: 'basic',
      iconUrl: 'assets/icon128.png',
      title,
      message,
      priority: 0
    });
  } catch (error) {
    console.warn('seasand notification was unavailable:', error);
  }
}

async function completeTimer(state) {
  const { timer, settings, tasks, stats } = state;
  if (timer.status !== 'running') return state;
  const now = Date.now();
  if (timer.endsAt && timer.endsAt > now + 50) {
    await scheduleTimer(timer);
    return state;
  }

  const completedMode = timer.mode;
  const completedDuration = Number(timer.sessionDurationMs) > 0 ? timer.sessionDurationMs : S.durationMs(settings, completedMode);
  let updatedTaskList = tasks;
  let updatedStats = stats;
  const completedTaskTitle = completedMode === 'focus'
    ? (tasks.find((task) => task.id === timer.currentTaskId)?.title || '')
    : '';

  if (completedMode === 'focus') {
    const day = S.dateKey(now);
    const dayStats = { ...(stats.days[day] || { focusMs: 0, sessions: 0 }) };
    dayStats.focusMs += completedDuration;
    dayStats.sessions += 1;
    updatedStats = {
      totalFocusMs: stats.totalFocusMs + completedDuration,
      completedSessions: stats.completedSessions + 1,
      days: { ...stats.days, [day]: dayStats },
      history: [{
        id: crypto.randomUUID(),
        mode: 'focus',
        durationMs: completedDuration,
        completedAt: now,
        taskId: timer.currentTaskId || null,
        taskTitle: completedTaskTitle || null
      }, ...stats.history].slice(0, 250)
    };

    updatedTaskList = tasks.map((task) => {
      if (task.id !== timer.currentTaskId || task.completed) return task;
      const completedSessions = task.completedSessions + 1;
      return {
        ...task,
        completedSessions,
        completed: completedSessions >= task.targetSessions,
        updatedAt: now
      };
    });
  } else {
    updatedStats = {
      ...stats,
      history: [{
        id: crypto.randomUUID(),
        mode: completedMode,
        durationMs: completedDuration,
        completedAt: now,
        taskId: null
      }, ...stats.history].slice(0, 250)
    };
  }

  const focusSessionsInCycle = completedMode === 'focus'
    ? timer.focusSessionsInCycle + 1
    : completedMode === 'longBreak' ? 0 : timer.focusSessionsInCycle;
  const followingMode = S.nextMode(completedMode, focusSessionsInCycle, settings.longBreakInterval);
  const followingDuration = S.durationMs(settings, followingMode);
  const autoStart = settings.autoStartNext;
  const nextTimer = {
    ...timer,
    status: autoStart ? 'running' : 'idle',
    mode: followingMode,
    remainingMs: followingDuration,
    sessionDurationMs: followingDuration,
    endsAt: autoStart ? now + followingDuration : null,
    startedAt: autoStart ? now : null,
    pausedAt: null,
    focusSessionsInCycle,
    currentTaskId: updatedTaskList.some((task) => task.id === timer.currentTaskId && !task.completed) ? timer.currentTaskId : null,
    lastCompletion: { mode: completedMode, at: now, taskTitle: completedTaskTitle || null }
  };

  const nextState = { settings, timer: nextTimer, tasks: updatedTaskList, stats: updatedStats };
  await saveState(nextState);
  await scheduleTimer(nextTimer);

  const title = completedMode === 'focus' ? 'focus session complete' : 'break is over';
  const message = completedMode === 'focus'
    ? (completedTaskTitle ? `nice work on “${completedTaskTitle}”. time to take a break.` : 'nice work. time to take a break.')
    : 'welcome back. ready for another focus session?';
  await issueNotification(title, message, settings);
  return nextState;
}

async function syncTimer() {
  let state = await readAll();
  if (state.timer.status === 'running' && state.timer.endsAt <= Date.now()) {
    state = await completeTimer(state);
  } else if (state.timer.status === 'running') {
    await scheduleTimer(state.timer);
  }
  return state;
}

async function setTimerMode(state, mode) {
  if (!['focus', 'shortBreak', 'longBreak'].includes(mode)) throw new Error('invalid timer mode');
  const timer = {
    ...state.timer,
    status: 'idle',
    mode,
    remainingMs: S.durationMs(state.settings, mode),
    sessionDurationMs: S.durationMs(state.settings, mode),
    endsAt: null,
    startedAt: null,
    pausedAt: null,
    lastCompletion: null
  };
  state.timer = timer;
  await saveState(state);
  await scheduleTimer(timer);
  return state;
}

async function handleMessage(message) {
  if (!message || typeof message.type !== 'string') throw new Error('invalid message');
  let state = await syncTimer();

  switch (message.type) {
    case 'GET_STATE':
      return state;

    case 'TIMER_START':
    case 'TIMER_RESUME': {
      if (state.timer.status === 'running') return state;
      const remaining = state.timer.status === 'paused'
        ? state.timer.remainingMs
        : S.durationMs(state.settings, state.timer.mode);
      state.timer = {
        ...state.timer,
        status: 'running',
        remainingMs: remaining,
        sessionDurationMs: state.timer.status === 'paused' ? (state.timer.sessionDurationMs || S.durationMs(state.settings, state.timer.mode)) : S.durationMs(state.settings, state.timer.mode),
        endsAt: Date.now() + remaining,
        startedAt: Date.now(),
        pausedAt: null,
        lastCompletion: null
      };
      await saveState(state);
      await scheduleTimer(state.timer);
      return state;
    }

    case 'TIMER_PAUSE': {
      if (state.timer.status !== 'running') return state;
      const remaining = S.remainingMs(state.timer);
      state.timer = { ...state.timer, status: 'paused', remainingMs: remaining, endsAt: null, pausedAt: Date.now() };
      await saveState(state);
      await scheduleTimer(state.timer);
      return state;
    }

    case 'TIMER_RESET': {
      state.timer = {
        ...state.timer,
        status: 'idle',
        remainingMs: S.durationMs(state.settings, state.timer.mode),
        sessionDurationMs: S.durationMs(state.settings, state.timer.mode),
        endsAt: null,
        startedAt: null,
        pausedAt: null,
        lastCompletion: null
      };
      await saveState(state);
      await scheduleTimer(state.timer);
      return state;
    }

    case 'TIMER_SET_MODE':
      return setTimerMode(state, message.mode);

    case 'TIMER_SET_TASK': {
      const taskId = typeof message.taskId === 'string' ? message.taskId : null;
      if (taskId && !state.tasks.some((task) => task.id === taskId && !task.completed)) {
        throw new Error('that task is no longer available');
      }
      state.timer = { ...state.timer, currentTaskId: taskId };
      await saveState(state);
      return state;
    }

    case 'TASK_ADD': {
      const title = String(message.title || '').trim().slice(0, 120);
      if (!title) throw new Error('add a task title first');
      const task = {
        id: crypto.randomUUID(),
        title,
        completed: false,
        targetSessions: Math.min(99, Math.max(1, Number(message.targetSessions) || 1)),
        completedSessions: 0,
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      state.tasks = [task, ...state.tasks];
      await saveState(state);
      return state;
    }

    case 'TASK_UPDATE': {
      const id = String(message.id || '');
      const title = String(message.title || '').trim().slice(0, 120);
      if (!title) throw new Error('a task needs a title');
      state.tasks = state.tasks.map((task) => task.id === id ? {
        ...task,
        title,
        targetSessions: Math.min(99, Math.max(task.completedSessions || 0, Number(message.targetSessions) || 1)),
        completed: (task.completedSessions || 0) >= Math.min(99, Math.max(task.completedSessions || 0, Number(message.targetSessions) || 1)),
        updatedAt: Date.now()
      } : task);
      await saveState(state);
      return state;
    }

    case 'TASK_TOGGLE': {
      const id = String(message.id || '');
      state.tasks = state.tasks.map((task) => task.id === id ? {
        ...task,
        completed: !task.completed,
        updatedAt: Date.now()
      } : task);
      if (state.timer.currentTaskId === id && state.tasks.find((task) => task.id === id)?.completed) {
        state.timer = { ...state.timer, currentTaskId: null };
      }
      await saveState(state);
      return state;
    }

    case 'TASK_DELETE': {
      const id = String(message.id || '');
      state.tasks = state.tasks.filter((task) => task.id !== id);
      if (state.timer.currentTaskId === id) state.timer = { ...state.timer, currentTaskId: null };
      await saveState(state);
      return state;
    }

    case 'SETTINGS_SAVE': {
      const previous = state.settings;
      state.settings = S.sanitizeAppSettings({ ...previous, ...(message.settings || {}), durations: {
        ...previous.durations,
        ...((message.settings && message.settings.durations) || {})
      } });
      const modeDurationChanged = previous.durations[state.timer.mode] !== state.settings.durations[state.timer.mode];
      if (state.timer.status !== 'running' && modeDurationChanged) {
        state.timer = { ...state.timer, remainingMs: S.durationMs(state.settings, state.timer.mode), sessionDurationMs: S.durationMs(state.settings, state.timer.mode) };
      }
      await saveState(state);
      await scheduleTimer(state.timer);
      const audioChanged = previous.ambientSound !== state.settings.ambientSound || previous.volume !== state.settings.volume;
      if (audioChanged) await updateAmbientPlayback(state.settings);
      return state;
    }

    case 'SOUND_LIVE_VOLUME': {
      const documentUrl = chrome.runtime.getURL(OFFSCREEN_PATH);
      const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [documentUrl] });
      if (contexts.length) await chrome.runtime.sendMessage({ target: 'offscreen', type: 'SOUND_VOLUME', volume: message.volume });
      return state;
    }

    case 'SETTINGS_RESET': {
      state.settings = S.cloneDefaults();
      if (state.timer.status !== 'running') {
        state.timer = { ...state.timer, remainingMs: S.durationMs(state.settings, state.timer.mode), sessionDurationMs: S.durationMs(state.settings, state.timer.mode) };
      }
      await saveState(state);
      await scheduleTimer(state.timer);
      await updateAmbientPlayback(state.settings);
      return state;
    }

    default:
      throw new Error(`unknown action: ${message.type}`);
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.target === 'offscreen') return false;
  enqueueOperation(() => handleMessage(message))
    .then((result) => sendResponse({ ok: true, state: result }))
    .catch((error) => sendResponse({ ok: false, error: error.message || 'something went wrong' }));
  return true;
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== TIMER_ALARM) return;
  return enqueueOperation(() => syncTimer()).catch((error) => console.error('seasand timer alarm failed:', error));
});

chrome.runtime.onInstalled.addListener(() => {
  return enqueueOperation(async () => {
    const existing = await chrome.storage.local.get([
      S.STORAGE_KEYS.settings, S.STORAGE_KEYS.timer, S.STORAGE_KEYS.tasks, S.STORAGE_KEYS.stats
    ]);
    const settings = S.sanitizeAppSettings(existing[S.STORAGE_KEYS.settings]);
    const timer = existing[S.STORAGE_KEYS.timer] || blankTimer(settings);
    const tasks = await ensureTaskArray(Array.isArray(existing[S.STORAGE_KEYS.tasks]) ? existing[S.STORAGE_KEYS.tasks] : []);
    const stats = normalizeStats(existing[S.STORAGE_KEYS.stats] || blankStats());
    await saveState({ settings, timer: normalizeTimer(timer, settings), tasks, stats });
    await syncTimer();
    if (settings.ambientSound !== 'off' && settings.volume > 0) {
      await updateAmbientPlayback(settings);
    }
  }).catch((error) => console.error('seasand install setup failed:', error));
});

chrome.runtime.onStartup.addListener(() => {
  return enqueueOperation(async () => {
    await syncTimer();
    const { settings } = await readAll();
    await updateAmbientPlayback(settings);
  }).catch((error) => console.warn('seasand startup restore failed:', error));
});
