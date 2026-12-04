/* Original procedural ambient audio. No external tracks or media assets are used. */
(() => {
  'use strict';

  let context = null;
  let source = null;
  let master = null;
  let oscillator = null;
  let modulation = null;
  let activeKind = 'ocean';

  function stop() {
    if (!context) return;
    const now = context.currentTime;
    try {
      if (master) master.gain.setTargetAtTime(0, now, 0.08);
      if (modulation) modulation.gain.setTargetAtTime(0, now, 0.08);
      const oldSource = source;
      const oldOscillator = oscillator;
      window.setTimeout(() => {
        try { oldSource?.stop(); } catch (_) { /* already stopped */ }
        try { oldOscillator?.stop(); } catch (_) { /* already stopped */ }
      }, 320);
    } catch (_) { /* audio graph is already stopped */ }
    source = null;
    master = null;
    oscillator = null;
    modulation = null;
  }

  async function play(kind, requestedVolume) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) throw new Error('audio playback is unavailable');
    if (!context || context.state === 'closed') context = new AudioContextClass();
    await context.resume();
    stop();

    const volume = Math.min(1, Math.max(0, Number(requestedVolume) || 0));
    const baseGain = volume * (kind === 'rain' ? 0.12 : 0.18);
    const bufferLength = context.sampleRate * 4;
    const buffer = context.createBuffer(1, bufferLength, context.sampleRate);
    const samples = buffer.getChannelData(0);
    let brownNoise = 0;
    for (let index = 0; index < bufferLength; index += 1) {
      const whiteNoise = Math.random() * 2 - 1;
      brownNoise = (brownNoise + 0.02 * whiteNoise) / 1.02;
      samples[index] = kind === 'rain' ? whiteNoise * 0.62 : kind === 'wind' ? brownNoise * 3.1 : brownNoise * 2.1;
    }

    const noise = context.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;
    const filter = context.createBiquadFilter();
    filter.type = kind === 'rain' ? 'bandpass' : 'lowpass';
    filter.frequency.value = kind === 'rain' ? 1450 : kind === 'wind' ? 360 : 520;
    filter.Q.value = kind === 'rain' ? 0.65 : 0.35;

    const output = context.createGain();
    output.gain.value = baseGain;
    const sway = context.createOscillator();
    const swayDepth = context.createGain();
    sway.type = 'sine';
    sway.frequency.value = kind === 'ocean' ? 0.085 : kind === 'wind' ? 0.045 : 0.17;
    swayDepth.gain.value = baseGain * 0.38;
    sway.connect(swayDepth);
    swayDepth.connect(output.gain);
    noise.connect(filter);
    filter.connect(output);
    output.connect(context.destination);

    noise.start();
    sway.start();
    source = noise;
    activeKind = kind;
    master = output;
    oscillator = sway;
    modulation = swayDepth;
  }

  function setVolume(requestedVolume) {
    if (!context || !master) return;
    const volume = Math.min(1, Math.max(0, Number(requestedVolume) || 0));
    const typeFactor = activeKind === 'rain' ? 0.12 : 0.18;
    const nextGain = volume * typeFactor;
    master.gain.setTargetAtTime(nextGain, context.currentTime, 0.08);
    if (modulation) modulation.gain.setTargetAtTime(nextGain * 0.38, context.currentTime, 0.08);
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.target !== 'offscreen') return false;
    if (message.type === 'SOUND_STOP') {
      stop();
      sendResponse({ ok: true });
      return false;
    }
    if (message.type === 'SOUND_VOLUME') {
      setVolume(message.volume);
      sendResponse({ ok: true });
      return false;
    }
    if (message.type === 'SOUND_UPDATE') {
      if (source && activeKind === message.sound) setVolume(message.volume);
      else {
        play(message.sound, message.volume)
          .then(() => sendResponse({ ok: true }))
          .catch((error) => sendResponse({ ok: false, error: error.message }));
        return true;
      }
      sendResponse({ ok: true });
      return false;
    }
    if (message.type === 'SOUND_PLAY') {
      play(message.sound, message.volume)
        .then(() => sendResponse({ ok: true }))
        .catch((error) => sendResponse({ ok: false, error: error.message }));
      return true;
    }
    return false;
  });
})();
