/**
 * seasand — popup entry point.
 *
 * Owns the shared app state object, the view router, the completion
 * watcher (toast + pulse) and the second-level tick. All timer commands
 * are sent to the service worker; the popup renders from persisted state.
 * @license MIT
 */

import {
  MODES,
  MSG,
  STORAGE_KEYS,
  normalizeSettings,
} from '../shared/constants.js';
import * as timerCore from '../shared/timer-core.js';
import * as statsCore from '../shared/stats-core.js';
import * as tasksCore from '../shared/tasks-core.js';
import { $, $$ } from './js/dom.js';
import { applyTheme, initThemeSystem } from './js/theme.js';
import {
  initTimerView,
  renderTimerView,
  tickTimerView,
  pulseTide,
  handleSpaceToggle,
} from './js/views/timer-view.js';
import { initTasksView, renderTasksView } from './js/views/tasks-view.js';
import { initStatsView, renderStatsView, streakFor } from './js/views/stats-view.js';
import { initSoundsView, renderSoundsView } from './js/views/sounds-view.js';
import { initSettingsView, renderSettingsView } from './js/views/settings-view.js';

/* ------------------------------------------------------------------ */
/* App shell                                                           */
/* ------------------------------------------------------------------ */

const app = {
  state: null,
  view: 'timer',
  toastTimer: null,

  async send(type, extra = {}) {
    try {
      const res = await chrome.runtime.sendMessage({ type, ...extra });
      if (res && res.ok && res.state) {
        applyState(res.state);
        return res.state;
      }
      if (res && !res.ok) console.warn('[seasand] command failed:', res.error);
    } catch (err) {
      console.warn('[seasand] message error:', err);
    }
    return null;
  },

  switchView(name) {
    if (!VIEWS[name]) return;
    app.view = name;
    $$('.view').forEach((v) => {
      v.hidden = v.id !== `view-${name}`;
    });
    $$('.tab').forEach((tab) => {
      const active = tab.dataset.view === name;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    });
    // re-run the entry animation
    const view = $(`#view-${name}`);
    if (view) {
      view.style.animation = 'none';
      void view.offsetWidth;
      view.style.animation = '';
    }
  },

  toast(message) {
    const node = $('#toast');
    node.textContent = message;
    node.hidden = false;
    clearTimeout(app.toastTimer);
    app.toastTimer = setTimeout(() => {
      node.hidden = true;
    }, 2800);
  },

  renderAll() {
    renderHeader();
    renderTimerView();
    renderTasksView();
    renderStatsView();
    renderSoundsView();
    renderSettingsView();
  },
};

const VIEWS = { timer: true, tasks: true, stats: true, sounds: true, settings: true };

function applyState(state) {
  if (!state) return;
  const prevHistoryId = app.state ? app.state.stats.history[0]?.id : null;
  app.state = {
    timer: state.timer,
    settings: state.settings,
    tasks: state.tasks,
    stats: state.stats,
  };
  app.renderAll();
  watchCompletion(prevHistoryId);
}

function renderHeader() {
  const chip = $('#streakChip');
  const value = $('#streakChipValue');
  const streak = streakFor(app.state.stats);
  const show = streak >= 2;
  chip.hidden = !show;
  if (show) value.textContent = String(streak);
}

/* ------------------------------------------------------------------ */
/* Completion watcher — toast, tide pulse, live region                 */
/* ------------------------------------------------------------------ */

/**
 * A new entry at the head of the stats history means a session just
 * settled (the service worker suppresses OS notifications while this
 * popup is open, so the toast + pulse are the completion feedback).
 */
function watchCompletion(prevHistoryId) {
  const latest = app.state.stats.history[0];
  if (!latest || latest.id === prevHistoryId) return;

  const isFocus = latest.mode === MODES.FOCUS;
  let message;
  if (isFocus) {
    message = latest.completed ? 'Focus complete — time for a break' : 'Session skipped';
  } else {
    message = latest.completed ? 'Break finished — ready to focus' : 'Break skipped';
  }
  const task = app.state.tasks.list.find((t) => t.id === app.state.tasks.currentId);
  if (isFocus && latest.completed && task && task.estimated > 0) {
    message += ` · ${task.completedSessions}/${task.estimated} sessions`;
  }
  app.toast(message);
  pulseTide();
  $('#liveRegion').textContent = message;
}

/* ------------------------------------------------------------------ */
/* Storage sync                                                        */
/* ------------------------------------------------------------------ */

function onStorageChanged(changes, area) {
  if (area !== 'local') return;
  let themeChanged = false;

  if (changes[STORAGE_KEYS.TIMER]) {
    app.state.timer = timerCore.normalizeTimerState(
      changes[STORAGE_KEYS.TIMER].newValue,
      app.state.settings,
    );
  }
  if (changes[STORAGE_KEYS.SETTINGS]) {
    app.state.settings = normalizeSettings(changes[STORAGE_KEYS.SETTINGS].newValue);
    themeChanged = true;
  }
  if (changes[STORAGE_KEYS.TASKS]) {
    app.state.tasks = tasksCore.normalizeTasks(changes[STORAGE_KEYS.TASKS].newValue);
  }
  if (changes[STORAGE_KEYS.STATS]) {
    const prevHistoryId = app.state.stats.history[0]?.id;
    app.state.stats = statsCore.normalizeStats(changes[STORAGE_KEYS.STATS].newValue);
    app.renderAll();
    watchCompletion(prevHistoryId);
    return;
  }

  if (themeChanged) applyTheme(app.state.settings);
  app.renderAll();
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

async function loadState() {
  const stored = await chrome.storage.local.get([
    STORAGE_KEYS.TIMER,
    STORAGE_KEYS.SETTINGS,
    STORAGE_KEYS.TASKS,
    STORAGE_KEYS.STATS,
  ]);
  const settings = normalizeSettings(stored[STORAGE_KEYS.SETTINGS]);
  return {
    timer: timerCore.normalizeTimerState(stored[STORAGE_KEYS.TIMER], settings),
    settings,
    tasks: tasksCore.normalizeTasks(stored[STORAGE_KEYS.TASKS]),
    stats: statsCore.normalizeStats(stored[STORAGE_KEYS.STATS]),
  };
}

function initTabs() {
  $$('.tab').forEach((tab) => {
    tab.addEventListener('click', () => app.switchView(tab.dataset.view));
  });

  const tabbar = $('#tabbar');
  tabbar.addEventListener('keydown', (e) => {
    const tabs = $$('.tab');
    const index = tabs.findIndex((t) => t.dataset.view === app.view);
    let next = -1;
    if (e.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    if (next >= 0) {
      e.preventDefault();
      app.switchView(tabs[next].dataset.view);
      tabs[next].focus();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && !e.repeat) {
      const target = e.target;
      const interactive =
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'BUTTON' ||
          target.isContentEditable);
      if (!interactive) {
        e.preventDefault();
        handleSpaceToggle();
      }
    }
  });
}

async function boot() {
  app.state = await loadState();

  applyTheme(app.state.settings);
  initThemeSystem(() => applyTheme(app.state.settings));

  initTabs();
  initTimerView(app);
  initTasksView(app);
  initStatsView(app);
  initSoundsView(app);
  initSettingsView(app);
  app.renderAll();

  chrome.storage.onChanged.addListener(onStorageChanged);
  setInterval(tickTimerView, 500);

  // Test hook (test/visual fixture): open a specific view on load.
  if (window.__SEASAND_VIEW__ && VIEWS[window.__SEASAND_VIEW__]) {
    app.switchView(window.__SEASAND_VIEW__);
  }
}

boot().catch((err) => {
  console.error('[seasand] failed to boot', err);
});
