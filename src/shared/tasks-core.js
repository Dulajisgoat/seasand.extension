/**
 * seasand — task core.
 *
 * Pure helpers over the persisted tasks object:
 * {
 *   list: [ { id, title, done, estimated, completedSessions, createdAt, completedAt } ],
 *   currentId: string | null   // the task the user is focusing on
 * }
 * @license MIT
 */

import { now } from './time.js';

export function emptyTasks() {
  return { list: [], currentId: null };
}

export function normalizeTasks(raw) {
  const base = emptyTasks();
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.list)) return base;
  const seen = new Set();
  const list = [];
  for (const item of raw.list) {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string') continue;
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    list.push({
      id: item.id,
      title: String(item.title ?? '').slice(0, 200).trim() || 'Untitled task',
      done: item.done === true,
      estimated: Math.max(0, Math.round(Number(item.estimated) || 0)),
      completedSessions: Math.max(0, Math.round(Number(item.completedSessions) || 0)),
      createdAt: Number(item.createdAt) || now(),
      completedAt: Number(item.completedAt) || null,
    });
  }
  return { list, currentId: typeof raw.currentId === 'string' ? raw.currentId : null };
}

function uid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createTask(tasks, title, estimated = 0) {
  const clean = String(title ?? '').trim().slice(0, 200);
  if (!clean) return tasks;
  const task = {
    id: uid(),
    title: clean,
    done: false,
    estimated: Math.max(0, Math.round(Number(estimated) || 0)),
    completedSessions: 0,
    createdAt: now(),
    completedAt: null,
  };
  return { ...tasks, list: [task, ...tasks.list] };
}

export function updateTask(tasks, id, patch) {
  return {
    ...tasks,
    list: tasks.list.map((t) => {
      if (t.id !== id) return t;
      const merged = { ...t, ...patch };
      if (typeof patch.title === 'string') {
        merged.title = patch.title.trim().slice(0, 200) || t.title;
      }
      if (patch.done === true && !t.done) merged.completedAt = now();
      if (patch.done === false) merged.completedAt = null;
      return merged;
    }),
  };
}

export function deleteTask(tasks, id) {
  return {
    list: tasks.list.filter((t) => t.id !== id),
    currentId: tasks.currentId === id ? null : tasks.currentId,
  };
}

export function setCurrentTask(tasks, id) {
  if (id === null) return { ...tasks, currentId: null };
  const exists = tasks.list.some((t) => t.id === id);
  return { ...tasks, currentId: exists ? id : null };
}

export function currentTask(tasks) {
  return tasks.list.find((t) => t.id === tasks.currentId && !t.done) || null;
}

/** Active tasks first, completed tasks at the bottom (stable within groups). */
export function sortedTasks(tasks) {
  const active = tasks.list.filter((t) => !t.done);
  const done = tasks.list.filter((t) => t.done);
  return [...active, ...done];
}
