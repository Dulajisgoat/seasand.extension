/**
 * seasand — offscreen audio controller.
 *
 * Ambient sounds and the completion chime are synthesized with the Web
 * Audio API inside an offscreen document (the MV3 way to keep audio
 * playing after the popup closes). This module owns that document's
 * lifecycle: it is created on demand and closed when no sound is active.
 * @license MIT
 */

import { OFFSCREEN_TARGET } from '../shared/constants.js';

const OFFSCREEN_URL = 'src/offscreen/offscreen.html';
const CREATE_JUSTIFICATION =
  'seasand plays synthesized ambient focus sounds and a gentle session chime.';

let creating = null;

async function hasOffscreen() {
  try {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
    });
    return contexts.length > 0;
  } catch {
    return false;
  }
}

async function ensureOffscreen() {
  if (await hasOffscreen()) return;
  creating ??= chrome.offscreen
    .createDocument({
      url: OFFSCREEN_URL,
      reasons: ['AUDIO_PLAYBACK'],
      justification: CREATE_JUSTIFICATION,
    })
    .finally(() => {
      creating = null;
    });
  await creating;
}

async function closeOffscreen() {
  if (!(await hasOffscreen())) return;
  try {
    await chrome.offscreen.closeDocument();
  } catch {
    // already closing — fine
  }
}

/** Send a command to the offscreen document, retrying while it boots. */
async function sendToOffscreen(message, attempts = 4) {
  for (let i = 0; i < attempts; i++) {
    try {
      await ensureOffscreen();
      await chrome.runtime.sendMessage({ ...message, target: OFFSCREEN_TARGET });
      return;
    } catch (err) {
      if (i === attempts - 1) throw err;
      await new Promise((r) => setTimeout(r, 250));
    }
  }
}

/**
 * Switch the ambient track. 'none' closes the offscreen document entirely
 * so the extension consumes no resources while silent.
 */
export async function setAmbient(sound, volume) {
  if (sound === 'none' || sound === undefined || sound === null) {
    await closeOffscreen();
    return;
  }
  await sendToOffscreen({ type: 'AMBIENT_PLAY', sound, volume });
}

export async function setVolume(volume) {
  if (!(await hasOffscreen())) return;
  await sendToOffscreen({ type: 'AMBIENT_VOLUME', volume });
}

export async function playChime() {
  await sendToOffscreen({ type: 'CHIME' });
}
