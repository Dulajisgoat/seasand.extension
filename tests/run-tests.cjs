'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const root = path.resolve(__dirname, '..');
const backgroundSource = fs.readFileSync(path.join(root, 'background.js'), 'utf8');

function createBackgroundHarness(S) {
  let now = 1_800_000_000_000;
  let storage = {};
  let alarm = null;
  let messageListener = null;
  let alarmListener = null;
  let startupListener = null;
  const notifications = [];

  class FakeDate extends Date {
    static now() { return now; }
  }

  const chrome = {
    storage: {
      local: {
        async get(keys) {
          const result = {};
          for (const key of keys) {
            if (Object.prototype.hasOwnProperty.call(storage, key)) result[key] = structuredClone(storage[key]);
          }
          return result;
        },
        async set(values) {
          storage = { ...storage, ...structuredClone(values) };
        }
      }
    },
    alarms: {
      async clear(name) { if (alarm?.name === name) alarm = null; return true; },
      async create(name, info) { alarm = { name, ...info }; },
      onAlarm: { addListener(fn) { alarmListener = fn; } }
    },
    notifications: {
      async create(id, options) { notifications.push({ id, options }); return id; }
    },
    runtime: {
      getURL(pathname) { return `chrome-extension://test/${pathname}`; },
      onMessage: { addListener(fn) { messageListener = fn; } },
      onInstalled: { addListener() {} },
      onStartup: { addListener(fn) { startupListener = fn; } },
      async getContexts() { return []; },
      async sendMessage() { return { ok: true }; }
    },
    offscreen: { async createDocument() {}, async closeDocument() {} }
  };

  const testCore = { ...S, remainingMs: (timer) => S.remainingMs(timer, now) };
  const context = {
    chrome,
    console,
    crypto: crypto.webcrypto,
    Date: FakeDate,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Promise,
    JSON,
    Error,
    setTimeout,
    clearTimeout,
    structuredClone,
    SeasandShared: testCore
  };
  context.self = context;
  vm.createContext(context);
  const executableBackground = backgroundSource.replace("import * as S from './src/core.js';", 'const S = globalThis.SeasandShared;');
  vm.runInContext(executableBackground, context, { filename: 'background.js' });

  async function send(type, payload = {}) {
    return new Promise((resolve, reject) => {
      const keepChannelOpen = messageListener({ type, ...payload }, {}, (response) => {
        if (!response?.ok) reject(new Error(response?.error || 'no response'));
        else resolve(response.state);
      });
      assert.equal(keepChannelOpen, true, 'message listener should keep async response channel open');
    });
  }

  return {
    send,
    notifications,
    getStorage: () => structuredClone(storage),
    getAlarm: () => alarm,
    advance: (milliseconds) => { now += milliseconds; },
    now: () => now,
    fireAlarm: async () => { if (alarmListener && alarm) await alarmListener(alarm); },
    clearAlarm: () => { alarm = null; },
    fireStartup: async () => { if (startupListener) await startupListener(); }
  };
}

async function main() {
  const S = await import(pathToFileURL(path.join(root, 'src/core.js')).href);

  assert.equal(S.durationMs(S.cloneDefaults(), 'focus'), 25 * 60 * 1000);
  assert.equal(S.durationMs(S.cloneDefaults(), 'shortBreak'), 5 * 60 * 1000);
  assert.equal(S.durationMs(S.cloneDefaults(), 'longBreak'), 15 * 60 * 1000);
  assert.equal(S.sanitizeAppSettings({ durations: { focus: -4, shortBreak: 0, longBreak: 999 } }).durations.focus, 1);
  assert.equal(S.sanitizeAppSettings({ durations: { focus: -4, shortBreak: 0, longBreak: 999 } }).durations.longBreak, 90);
  assert.equal(S.formatTime(61_000), '01:01');
  assert.equal(S.formatTime(0), '00:00');
  assert.equal(S.nextMode('focus', 1, 4), 'shortBreak');
  assert.equal(S.nextMode('focus', 4, 4), 'longBreak');
  assert.equal(S.nextMode('shortBreak', 4, 4), 'focus');
  assert.equal(S.remainingMs({ status: 'running', endsAt: 10_000 }, 9_250), 750);
  assert.equal(S.remainingMs({ status: 'paused', remainingMs: 4_200 }, 9_250), 4_200);
  assert.equal(S.escapeHTML('<script>"&'), '&lt;script&gt;&quot;&amp;');
  assert.equal(S.createDefaultState(123).settings.focusMinutes, 25);
  assert.equal(S.makeTimer('shortBreak').durationSeconds, 300);
  assert.equal(S.sanitizeSettings({ focusMinutes: 42 }).focusMinutes, 42);
  console.log('✓ core helpers and input validation');

  const app = createBackgroundHarness(S);
  let state = await app.send('GET_STATE');
  assert.equal(state.timer.mode, 'focus');
  assert.equal(state.timer.status, 'idle');

  await app.send('SETTINGS_SAVE', { settings: {
    durations: { focus: 1, shortBreak: 1, longBreak: 2 },
    longBreakInterval: 4,
    notifications: true
  } });
  state = await app.send('TASK_ADD', { title: 'revise biology', targetSessions: 2 });
  const task = state.tasks[0];
  await app.send('TIMER_SET_TASK', { taskId: task.id });
  state = await app.send('TIMER_START');
  assert.equal(state.timer.status, 'running');
  assert.ok(app.getAlarm(), 'running timer should have an alarm');

  app.advance(20_000);
  state = await app.send('TIMER_PAUSE');
  assert.equal(state.timer.status, 'paused');
  assert.equal(state.timer.remainingMs, 40_000);
  const pausedRemaining = state.timer.remainingMs;
  app.advance(90_000);
  state = await app.send('TIMER_RESUME');
  assert.equal(state.timer.status, 'running');
  assert.equal(state.timer.remainingMs, pausedRemaining);
  assert.equal(state.timer.endsAt - app.now(), pausedRemaining);

  const originalEndAt = state.timer.endsAt;
  app.advance(10_000);
  app.clearAlarm(); // Chrome can clear alarms during a browser restart.
  await app.fireStartup();
  assert.ok(app.getAlarm(), 'startup should recreate an alarm for a still-running timer');
  state = await app.send('GET_STATE');
  assert.equal(state.timer.endsAt, originalEndAt, 'restart recovery must not shift the original end timestamp');
  assert.equal(S.remainingMs(state.timer, app.now()), 30_000);

  app.advance(50_000);
  state = await app.send('GET_STATE');
  assert.equal(state.timer.mode, 'shortBreak');
  assert.equal(state.timer.status, 'idle');
  assert.equal(state.stats.completedSessions, 1);
  assert.equal(state.stats.totalFocusMs, 60_000);
  assert.equal(state.tasks[0].completedSessions, 1);
  assert.equal(state.tasks[0].completed, false);
  assert.equal(state.stats.history[0].taskTitle, 'revise biology');
  assert.equal(app.notifications.length, 1);
  console.log('✓ persistent countdown, pause/resume, focus stats and task assignment');

  await app.send('TIMER_SET_MODE', { mode: 'focus' });
  await app.send('TIMER_START');
  app.advance(60_000);
  state = await app.send('GET_STATE');
  assert.equal(state.tasks[0].completedSessions, 2);
  assert.equal(state.tasks[0].completed, true);
  assert.equal(state.timer.currentTaskId, null);

  await app.send('TIMER_SET_MODE', { mode: 'focus' });
  await app.send('TIMER_START');
  app.advance(60_000);
  state = await app.send('GET_STATE');
  assert.equal(state.timer.mode, 'shortBreak');
  await app.send('TIMER_SET_MODE', { mode: 'focus' });
  await app.send('TIMER_START');
  app.advance(60_000);
  state = await app.send('GET_STATE');
  assert.equal(state.timer.mode, 'longBreak', 'four completed focus sessions should lead to a long break');
  assert.equal(state.stats.completedSessions, 4);
  assert.equal(state.stats.totalFocusMs, 240_000);
  console.log('✓ task completion and four-session long-break cadence');

  await app.send('SETTINGS_SAVE', { settings: { autoStartNext: true } });
  await app.send('TIMER_SET_MODE', { mode: 'focus' });
  await app.send('TIMER_START');
  app.advance(35 * 60 * 1000);
  state = await app.send('GET_STATE');
  assert.equal(state.timer.mode, 'shortBreak');
  assert.equal(state.timer.status, 'running');
  assert.equal(state.timer.endsAt - app.now(), 60_000);
  console.log('✓ automatic transition starts the next session when enabled');
  await app.send('SETTINGS_SAVE', { settings: { autoStartNext: false } });

  await app.send('TIMER_SET_MODE', { mode: 'focus' });
  await app.send('TIMER_RESET');
  state = await app.send('SETTINGS_SAVE', { settings: { durations: { focus: 35 } } });
  assert.equal(state.timer.remainingMs, 35 * 60 * 1000);
  console.log('✓ settings update and timer reset');

  await app.send('TIMER_SET_MODE', { mode: 'focus' });
  await app.send('TIMER_START');
  app.advance(35 * 60 * 1000);
  const beforeConcurrentCompletion = (await app.send('GET_STATE')).stats.completedSessions;
  await app.send('TIMER_SET_MODE', { mode: 'focus' });
  await app.send('TIMER_START');
  app.advance(35 * 60 * 1000);
  await Promise.all([app.send('GET_STATE'), app.fireAlarm()]);
  state = await app.send('GET_STATE');
  assert.equal(state.stats.completedSessions, beforeConcurrentCompletion + 1);
  console.log('✓ concurrent popup/alarm completion is serialized');

  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.permissions.includes('alarms'));
  assert.ok(manifest.permissions.includes('offscreen'));
  console.log('✓ MV3 manifest sanity');
}

main().catch((error) => {
  console.error('test failure:', error);
  process.exitCode = 1;
});
