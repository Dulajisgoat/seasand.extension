/**
 * seasand — session notifications.
 *
 * Native notifications fire only when the popup is closed (while the popup
 * is open it shows its own completion state), and only when the user has
 * enabled them.
 * @license MIT
 */

import { MODES } from '../shared/constants.js';

async function isPopupOpen() {
  try {
    const contexts = await chrome.runtime.getContexts({ contextTypes: ['POPUP'] });
    return contexts.length > 0;
  } catch {
    return false;
  }
}

function buildNotification({ record, nextMode }) {
  const long = nextMode === MODES.LONG;
  if (record.mode === MODES.FOCUS) {
    return record.completed
      ? {
          title: 'Focus session complete',
          message: long
            ? 'Nice work — you earned a long break.'
            : 'Nice work — time for a short break.',
        }
      : {
          title: 'Focus session skipped',
          message: long
            ? 'Moving on — take a long break.'
            : 'Moving on — take a short break.',
        };
  }
  return record.completed
    ? { title: 'Break finished', message: 'Ready to dive back in?' }
    : { title: 'Break skipped', message: 'Back to focus whenever you are ready.' };
}

export async function notifySession({ record, nextMode, settings }) {
  if (!settings.notificationsEnabled) return;
  if (await isPopupOpen()) return;
  const { title, message } = buildNotification({ record, nextMode });
  try {
    await chrome.notifications.create({
      type: 'basic',
      iconUrl: chrome.runtime.getURL('assets/icons/icon128.png'),
      title,
      message,
      priority: 2,
      requireInteraction: false,
    });
  } catch {
    // notification failures (e.g. macOS Do Not Disturb) must not break flow
  }
}

/** Clicking a notification opens the popup when Chrome allows it. */
export async function openPopupOnNotificationClick() {
  try {
    await chrome.action.openPopup();
  } catch {
    // openPopup() needs a user-gesture context on some platforms; ignore.
  }
}
