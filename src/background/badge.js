/**
 * seasand — toolbar badge.
 *
 * Shows the minutes left while a session is running (dimmed when paused).
 * The service worker refreshes it once a minute via a repeating alarm,
 * which is precise enough for a badge; the popup always renders the exact
 * time from the persisted endAt timestamp.
 * @license MIT
 */

import { remainingMs } from '../shared/timer-core.js';

const RUNNING_COLOR = '#3F5858'; // deep sea — white badge text stays legible
const PAUSED_COLOR = '#8B7C67'; // muted sand

export async function updateBadge(timerState) {
  try {
    if (timerState.status === 'stopped') {
      await chrome.action.setBadgeText({ text: '' });
      return;
    }
    const ms = remainingMs(timerState);
    const minutes = Math.max(1, Math.ceil(ms / 60_000));
    await chrome.action.setBadgeText({ text: String(minutes) });
    await chrome.action.setBadgeBackgroundColor({
      color: timerState.status === 'running' ? RUNNING_COLOR : PAUSED_COLOR,
    });
  } catch {
    // badge is cosmetic — never let it break the timer flow
  }
}
