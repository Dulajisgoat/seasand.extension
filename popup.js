import * as S from './src/core.js';

(() => {
  'use strict';
  const CIRCUMFERENCE = 2 * Math.PI * 111;
  const $ = (selector, scope = document) => scope.querySelector(selector);
  const $$ = (selector, scope = document) => [...scope.querySelectorAll(selector)];

  let state = null;
  let activeView = 'focus';
  let syncInFlight = false;
  let toastTimer = null;
  let lastCompletionSeen;

  const el = {
    app: $('#app'),
    ring: $('#ring-progress'),
    time: $('#timer-time'),
    modeLabel: $('#timer-mode-label'),
    timerKicker: $('#timer-kicker'),
    timerSubtitle: $('#timer-subtitle'),
    timerStatus: $('#timer-status'),
    statusDot: $('#status-dot'),
    startPause: $('#start-pause'),
    startLabel: $('#start-label'),
    startIcon: $('#start-icon'),
    cycleCount: $('#cycle-count'),
    cycleTotal: $('#cycle-total'),
    currentTaskTitle: $('#current-task-title'),
    todayFocus: $('#today-focus'),
    todayGoal: $('#today-goal'),
    todayLabel: $('#today-label'),
    taskList: $('#task-list'),
    taskOpenCount: $('#task-open-count'),
    taskCompleteCount: $('#task-complete-count'),
    weeklyChart: $('#weekly-chart'),
    sessionHistory: $('#session-history'),
    toast: $('#toast')
  };

  function send(type, payload = {}) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ type, ...payload }, (response) => {
        const runtimeError = chrome.runtime.lastError;
        if (runtimeError) {
          reject(new Error(runtimeError.message));
          return;
        }
        if (!response || !response.ok) {
          reject(new Error(response?.error || 'the action could not be completed'));
          return;
        }
        state = response.state;
        renderAll();
        resolve(state);
      });
    });
  }

  function showToast(message) {
    el.toast.textContent = message;
    el.toast.classList.add('show');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => el.toast.classList.remove('show'), 2200);
  }

  function setView(view) {
    if (!['focus', 'tasks', 'insights', 'settings'].includes(view)) return;
    activeView = view;
    $$('.tab-button').forEach((button) => {
      const active = button.dataset.view === view;
      button.classList.toggle('active', active);
      button.setAttribute('aria-current', active ? 'page' : 'false');
    });
    $$('.view').forEach((section) => {
      const active = section.id === `view-${view}`;
      section.classList.toggle('active', active);
      section.hidden = !active;
    });
    if (view === 'settings' && state) populateSettings();
  }

  function resolvedTheme() {
    const preference = state?.settings?.theme || 'system';
    if (preference !== 'system') return preference;
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function applyTheme() {
    el.app.dataset.theme = resolvedTheme();
    const button = $('#quick-theme');
    if (button) {
      button.setAttribute('aria-label', `Switch to ${resolvedTheme() === 'dark' ? 'light' : 'dark'} theme`);
      button.title = `Switch to ${resolvedTheme() === 'dark' ? 'light' : 'dark'} theme`;
    }
  }

  function modeDuration(mode) {
    if (mode === state.timer.mode && Number(state.timer.sessionDurationMs) > 0) return state.timer.sessionDurationMs;
    return S.durationMs(state.settings, mode);
  }

  function getRemaining() {
    return S.remainingMs(state.timer);
  }

  function renderTimer() {
    if (!state) return;
    const timer = state.timer;
    const completionAt = timer.lastCompletion?.at ?? null;
    if (lastCompletionSeen === undefined) {
      lastCompletionSeen = completionAt;
    } else if (completionAt && completionAt !== lastCompletionSeen) {
      lastCompletionSeen = completionAt;
      const card = $('.timer-card');
      card.classList.remove('completion-pop');
      void card.offsetWidth;
      card.classList.add('completion-pop');
      window.setTimeout(() => card.classList.remove('completion-pop'), 760);
      showToast(timer.lastCompletion.mode === 'focus' ? 'focus session complete. well done.' : 'break complete. welcome back.');
    } else if (!completionAt) {
      lastCompletionSeen = null;
    }
    const remaining = getRemaining();
    const total = modeDuration(timer.mode);
    const progress = total > 0 ? Math.min(1, Math.max(0, 1 - remaining / total)) : 0;
    const offset = CIRCUMFERENCE * (1 - progress);
    el.ring.style.strokeDasharray = String(CIRCUMFERENCE);
    el.ring.style.strokeDashoffset = String(offset);
    el.time.textContent = S.formatTime(remaining);
    const modeName = S.MODE_LABELS[timer.mode] || 'focus';
    el.modeLabel.textContent = `${modeName} session`;
    el.timerKicker.textContent = timer.mode === 'focus' ? 'FOCUS' : timer.mode === 'shortBreak' ? 'BREATHE' : 'RESET';
    el.timerSubtitle.textContent = timer.status === 'running'
      ? (timer.mode === 'focus' ? 'one thing at a time' : 'let your mind wander')
      : timer.status === 'paused' ? 'paused, right where you left it' : 'a little progress, steadily';
    el.statusDot.classList.toggle('running', timer.status === 'running');
    el.timerStatus.textContent = timer.status === 'running'
      ? 'in your focus flow'
      : timer.status === 'paused' ? 'taking a small pause' : 'ready when you are';
    el.startLabel.textContent = timer.status === 'running'
      ? 'pause session' : timer.status === 'paused' ? 'resume session' : timer.mode === 'focus' ? 'start focus' : 'start break';
    el.startIcon.textContent = timer.status === 'running' ? 'Ⅱ' : '▶';
    el.startPause.setAttribute('aria-label', timer.status === 'running' ? 'Pause timer' : timer.status === 'paused' ? 'Resume timer' : 'Start timer');
    $$('.mode-button').forEach((button) => {
      const selected = button.dataset.mode === timer.mode;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
      const mode = button.dataset.mode;
      const label = button.firstChild;
      const duration = state.settings.durations[mode];
      button.innerHTML = `${mode === 'focus' ? 'focus' : mode === 'shortBreak' ? 'short' : 'long'} <span>${duration}</span>`;
      if (label && !selected) button.setAttribute('aria-label', `${modeName} ${duration} minutes`);
    });
    el.cycleCount.textContent = String(timer.focusSessionsInCycle);
    el.cycleTotal.textContent = `/ ${state.settings.longBreakInterval}`;
    const currentTask = state.tasks.find((task) => task.id === timer.currentTaskId && !task.completed);
    el.currentTaskTitle.textContent = currentTask ? currentTask.title : 'choose a task';
    el.currentTaskTitle.title = currentTask ? currentTask.title : 'choose a task';
  }

  function renderToday() {
    const today = S.dateKey(Date.now());
    const day = state.stats.days[today] || { focusMs: 0, sessions: 0 };
    const goal = state.settings.dailyGoalMinutes * 60000;
    el.todayFocus.textContent = S.formatMinutes(day.focusMs);
    el.todayGoal.textContent = `${Math.round(day.focusMs / 60000)}m / ${S.formatMinutes(goal)}`;
    const date = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'short', day: 'numeric' }).format(new Date());
    el.todayLabel.textContent = date.toLowerCase();
  }

  function renderTasks() {
    const tasks = [...state.tasks].sort((a, b) => Number(a.completed) - Number(b.completed) || b.createdAt - a.createdAt);
    const openCount = tasks.filter((task) => !task.completed).length;
    const completeCount = tasks.length - openCount;
    el.taskOpenCount.textContent = `${openCount} open`;
    el.taskCompleteCount.textContent = `${completeCount} completed`;
    if (!tasks.length) {
      el.taskList.innerHTML = '<div class="empty-state"><span class="empty-mark">＋</span><strong>a clean slate.</strong><span>add a task and make a little progress.</span></div>';
      return;
    }
    el.taskList.innerHTML = tasks.map((task) => {
      const selected = state.timer.currentTaskId === task.id;
      const progress = Math.min(task.targetSessions, task.completedSessions);
      return `<article class="task-row ${task.completed ? 'completed' : ''}" data-task-id="${S.escapeHTML(task.id)}">
        <input class="task-check" type="checkbox" data-action="toggle" aria-label="Mark ${S.escapeHTML(task.title)} ${task.completed ? 'incomplete' : 'complete'}" ${task.completed ? 'checked' : ''}>
        <div class="task-main"><span class="task-title" title="${S.escapeHTML(task.title)}">${S.escapeHTML(task.title)}</span><span class="task-meta">${progress} / ${task.targetSessions} focus ${task.targetSessions === 1 ? 'session' : 'sessions'}</span></div>
        <div class="task-actions">
          ${!task.completed ? `<button class="task-select ${selected ? 'current' : ''}" data-action="focus" type="button">${selected ? 'selected' : 'focus'}</button>` : ''}
          <button class="task-action" data-action="edit" type="button" aria-label="Edit ${S.escapeHTML(task.title)}" title="Edit">···</button>
          <button class="task-action" data-action="delete" type="button" aria-label="Delete ${S.escapeHTML(task.title)}" title="Delete">×</button>
        </div>
      </article>`;
    }).join('');
  }

  function calculateStreak(days) {
    let offset = days[S.dateKeyOffset(0)]?.sessions > 0 ? 0 : -1;
    if (offset === -1 && !(days[S.dateKeyOffset(-1)]?.sessions > 0)) return 0;
    let streak = 0;
    while (days[S.dateKeyOffset(offset)]?.sessions > 0 && streak < 3660) {
      streak += 1;
      offset -= 1;
    }
    return streak;
  }

  function renderInsights() {
    const todayKey = S.dateKey(Date.now());
    const today = state.stats.days[todayKey] || { focusMs: 0, sessions: 0 };
    const goalMinutes = state.settings.dailyGoalMinutes;
    $('#stat-total-focus').textContent = S.formatMinutes(state.stats.totalFocusMs);
    $('#stat-sessions').textContent = String(state.stats.completedSessions);
    $('#stat-streak').innerHTML = `${calculateStreak(state.stats.days)} <small>days</small>`;
    $('#stat-today').textContent = S.formatMinutes(today.focusMs);
    $('#stat-goal-foot').textContent = `${Math.min(100, Math.round(today.focusMs / 60000 / goalMinutes * 100))}% of ${goalMinutes}m goal`;

    const week = Array.from({ length: 7 }, (_, index) => {
      const offset = index - 6;
      const key = S.dateKeyOffset(offset);
      const day = state.stats.days[key] || { focusMs: 0, sessions: 0 };
      const date = new Date();
      date.setDate(date.getDate() + offset);
      return { key, label: new Intl.DateTimeFormat(undefined, { weekday: 'narrow' }).format(date), minutes: Math.round(day.focusMs / 60000), isToday: offset === 0 };
    });
    const max = Math.max(30, ...week.map((day) => day.minutes));
    el.weeklyChart.innerHTML = week.map((day) => {
      const height = Math.max(day.minutes > 0 ? 4 : 2, Math.round(day.minutes / max * 70));
      return `<div class="chart-day ${day.isToday ? 'today' : ''}" title="${day.minutes} focused minutes"><div class="chart-track"><div class="chart-bar" style="height:${height}px"></div></div><label>${S.escapeHTML(day.label)}</label></div>`;
    }).join('');

    const history = state.stats.history.slice(0, 7);
    $('#history-count').textContent = `${state.stats.history.length} ${state.stats.history.length === 1 ? 'entry' : 'entries'}`;
    if (!history.length) {
      el.sessionHistory.innerHTML = '<div class="empty-history">your completed sessions will appear here.</div>';
      return;
    }
    el.sessionHistory.innerHTML = history.map((entry) => {
      const isFocus = entry.mode === 'focus';
      const task = entry.taskTitle || state.tasks.find((item) => item.id === entry.taskId)?.title;
      const title = isFocus ? (task || 'focus session') : entry.mode === 'shortBreak' ? 'short break' : 'long break';
      const date = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(entry.completedAt));
      return `<div class="history-row"><div class="history-main"><span class="history-title">${S.escapeHTML(title)}</span><span class="history-sub">${S.escapeHTML(date)}</span></div><span class="history-duration">${Math.round(entry.durationMs / 60000)} min</span></div>`;
    }).join('');
  }

  function populateSettings() {
    if (!state) return;
    const form = $('#settings-form');
    form.elements.focus.value = state.settings.durations.focus;
    form.elements.shortBreak.value = state.settings.durations.shortBreak;
    form.elements.longBreak.value = state.settings.durations.longBreak;
    form.elements.longBreakInterval.value = state.settings.longBreakInterval;
    form.elements.theme.value = state.settings.theme;
    form.elements.dailyGoalMinutes.value = state.settings.dailyGoalMinutes;
    form.elements.autoStartNext.checked = state.settings.autoStartNext;
    form.elements.notifications.checked = state.settings.notifications;
  }

  function renderSoundControls() {
    const sound = state.settings.ambientSound;
    $$('.sound-option').forEach((button) => {
      button.classList.toggle('active', button.dataset.sound === sound);
      button.setAttribute('aria-pressed', String(button.dataset.sound === sound));
    });
    const volume = Math.round(state.settings.volume * 100);
    $('#sound-volume').value = String(volume);
    $('#volume-value').textContent = `${volume}%`;
  }

  function renderAll() {
    if (!state) return;
    applyTheme();
    renderTimer();
    renderToday();
    renderTasks();
    renderInsights();
    renderSoundControls();
    if (activeView === 'settings') populateSettings();
  }

  async function refreshState() {
    try {
      await send('GET_STATE');
    } catch (error) {
      showToast(error.message);
    }
  }

  async function toggleTimer() {
    try {
      if (state.timer.status === 'running') await send('TIMER_PAUSE');
      else await send(state.timer.status === 'paused' ? 'TIMER_RESUME' : 'TIMER_START');
    } catch (error) {
      showToast(error.message);
    }
  }

  async function selectMode(mode) {
    if (state.timer.mode === mode) return;
    try {
      await send('TIMER_SET_MODE', { mode });
    } catch (error) {
      showToast(error.message);
    }
  }

  async function addTask(event) {
    event.preventDefault();
    const titleInput = $('#new-task-title');
    const sessionsInput = $('#new-task-sessions');
    const title = titleInput.value.trim();
    if (!title) return;
    try {
      await send('TASK_ADD', { title, targetSessions: Number(sessionsInput.value) || 1 });
      titleInput.value = '';
      sessionsInput.value = '1';
      titleInput.focus();
      showToast('a little intention added.');
    } catch (error) {
      showToast(error.message);
    }
  }

  async function handleTaskAction(event) {
    const target = event.target.closest('[data-action]');
    if (!target) return;
    const row = target.closest('[data-task-id]');
    if (!row) return;
    const id = row.dataset.taskId;
    const task = state.tasks.find((item) => item.id === id);
    if (!task) return;
    const action = target.dataset.action;
    try {
      if (action === 'toggle') {
        await send('TASK_TOGGLE', { id });
      } else if (action === 'focus') {
        await send('TIMER_SET_TASK', { taskId: id });
        setView('focus');
        showToast('task set for your next focus session.');
      } else if (action === 'edit') {
        const title = window.prompt('edit task name', task.title);
        if (title === null) return;
        const sessions = window.prompt('planned focus sessions', String(task.targetSessions));
        if (sessions === null) return;
        await send('TASK_UPDATE', { id, title, targetSessions: Number(sessions) || 1 });
        showToast('task updated.');
      } else if (action === 'delete') {
        if (!window.confirm(`delete “${task.title}”?`)) return;
        await send('TASK_DELETE', { id });
        showToast('task removed.');
      }
    } catch (error) {
      showToast(error.message);
    }
  }

  async function updateSound(kind) {
    try {
      await send('SETTINGS_SAVE', { settings: { ambientSound: kind } });
      showToast(kind === 'off' ? 'quiet mode on.' : `${kind} sounds are on.`);
    } catch (error) {
      showToast(error.message);
    }
  }

  async function updateVolume(value) {
    const volume = Math.min(1, Math.max(0, Number(value) / 100));
    try {
      await send('SETTINGS_SAVE', { settings: { volume } });
    } catch (error) {
      showToast(error.message);
    }
  }

  async function saveSettings(event) {
    event.preventDefault();
    const form = $('#settings-form');
    const settings = {
      durations: {
        focus: Number(form.elements.focus.value),
        shortBreak: Number(form.elements.shortBreak.value),
        longBreak: Number(form.elements.longBreak.value)
      },
      longBreakInterval: Number(form.elements.longBreakInterval.value),
      theme: form.elements.theme.value,
      dailyGoalMinutes: Number(form.elements.dailyGoalMinutes.value),
      autoStartNext: form.elements.autoStartNext.checked,
      notifications: form.elements.notifications.checked
    };
    try {
      await send('SETTINGS_SAVE', { settings });
      $('#settings-feedback').textContent = 'preferences saved.';
      showToast('your preferences are saved.');
    } catch (error) {
      $('#settings-feedback').textContent = error.message;
    }
  }

  async function resetSettings() {
    if (!window.confirm('reset your preferences to the seasand defaults?')) return;
    try {
      await send('SETTINGS_RESET');
      populateSettings();
      $('#settings-feedback').textContent = 'back to the defaults.';
      showToast('preferences reset.');
    } catch (error) {
      showToast(error.message);
    }
  }

  function attachEvents() {
    $$('.tab-button').forEach((button) => button.addEventListener('click', () => setView(button.dataset.view)));
    $('#start-pause').addEventListener('click', toggleTimer);
    $('#reset-timer').addEventListener('click', async () => {
      try { await send('TIMER_RESET'); } catch (error) { showToast(error.message); }
    });
    $$('.mode-button').forEach((button) => button.addEventListener('click', () => selectMode(button.dataset.mode)));
    $('#task-form').addEventListener('submit', addTask);
    el.taskList.addEventListener('click', handleTaskAction);
    el.taskList.addEventListener('change', handleTaskAction);
    $('#current-task-button').addEventListener('click', () => setView('tasks'));
    $$('.sound-option').forEach((button) => button.addEventListener('click', () => updateSound(button.dataset.sound)));
    $('#sound-volume').addEventListener('input', (event) => {
      $('#volume-value').textContent = `${event.target.value}%`;
      chrome.runtime.sendMessage({ type: 'SOUND_LIVE_VOLUME', volume: Number(event.target.value) / 100 }, () => void chrome.runtime.lastError);
    });
    $('#sound-volume').addEventListener('change', (event) => updateVolume(event.target.value));
    $('#settings-form').addEventListener('submit', saveSettings);
    $('#reset-settings').addEventListener('click', resetSettings);
    $('#quick-theme').addEventListener('click', async () => {
      const next = resolvedTheme() === 'dark' ? 'light' : 'dark';
      try { await send('SETTINGS_SAVE', { settings: { theme: next } }); } catch (error) { showToast(error.message); }
    });
  }

  function tick() {
    if (!state) return;
    if (state.timer.status === 'running') {
      const remaining = getRemaining();
      if (remaining <= 0 && !syncInFlight) {
        syncInFlight = true;
        refreshState().finally(() => { syncInFlight = false; });
      } else if (activeView === 'focus') {
        el.time.textContent = S.formatTime(remaining);
        const total = modeDuration(state.timer.mode);
        const progress = total > 0 ? Math.min(1, Math.max(0, 1 - remaining / total)) : 0;
        el.ring.style.strokeDashoffset = String(CIRCUMFERENCE * (1 - progress));
      }
    }
  }

  async function init() {
    attachEvents();
    try {
      await refreshState();
      if (!state) return;
      setView('focus');
      window.setInterval(tick, 250);
      const media = window.matchMedia?.('(prefers-color-scheme: dark)');
      media?.addEventListener?.('change', () => { if (state?.settings?.theme === 'system') applyTheme(); });
    } catch (error) {
      showToast(`seasand could not load: ${error.message}`);
    }
  }

  document.addEventListener('DOMContentLoaded', init, { once: true });
})();
