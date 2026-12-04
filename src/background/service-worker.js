/**
 * seasand — background service worker (entry point).
 *
 * Wires extension events to the controller. The timer itself lives in
 * persisted state + chrome.alarms, so it survives service-worker
 * suspension and browser restarts.
 * @license MIT
 */

import {
  getState,
  handleCommand,
  onAlarm,
  onLifecycle,
  onStorageChanged,
} from './controller.js';
import { openPopupOnNotificationClick } from './notifications.js';
import { OFFSCREEN_TARGET } from '../shared/constants.js';

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Messages addressed to the offscreen document pass straight through.
  if (message && message.target === OFFSCREEN_TARGET) return false;

  handleCommand(message)
    .then((state) => sendResponse({ ok: true, state }))
    .catch((err) =>
      sendResponse({ ok: false, error: String(err && err.message ? err.message : err) }),
    );
  return true; // async response
});

chrome.alarms.onAlarm.addListener(onAlarm);

chrome.runtime.onStartup.addListener(onLifecycle);
chrome.runtime.onInstalled.addListener(onLifecycle);

chrome.storage.onChanged.addListener(onStorageChanged);

chrome.notifications.onClicked.addListener(openPopupOnNotificationClick);
