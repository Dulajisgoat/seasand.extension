/**
 * seasand — offscreen audio engine.
 *
 * All sounds are synthesized live with the Web Audio API: no samples, no
 * network, no licensing questions. The document is created by the service
 * worker and stays alive while any ambient track is playing.
 * @license MIT
 */

/* eslint-disable no-undef */

let ctx = null;
let master = null;
const buffers = new Map();
let current = null; // { name, engine, timers: [] }

async function ensureContext() {
  if (!ctx) {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = 1;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') {
    try {
      await ctx.resume();
    } catch {
      // will retry on the next command
    }
  }
  return ctx;
}

function setVolume(v) {
  const t = Number(v);
  if (!Number.isFinite(t)) return;
  if (master) master.gain.setTargetAtTime(Math.max(0, Math.min(1, t)) ** 1.5, ctx.currentTime, 0.05);
}

/* ------------------------------------------------------------------ */
/* Noise buffers                                                       */
/* ------------------------------------------------------------------ */

function noiseBuffer(kind, seconds = 4) {
  const key = `${kind}:${seconds}`;
  if (buffers.has(key)) return buffers.get(key);
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  if (kind === 'white') {
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  } else if (kind === 'pink') {
    // Paul Kellet's economical pink noise filter
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
    }
  } else {
    // brown / red noise — deep ocean rumble
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      last = (last + 0.02 * w) / 1.02;
      data[i] = last * 3.2;
    }
  }
  buffers.set(key, buf);
  return buf;
}

function loopSource(kind, seconds = 4, playbackRate = 1) {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(kind, seconds);
  src.loop = true;
  src.playbackRate.value = playbackRate;
  return src;
}

function lfo(freq, depth, param) {
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.value = freq;
  const amp = ctx.createGain();
  amp.gain.value = depth;
  osc.connect(amp);
  amp.connect(param);
  osc.start();
  return osc;
}

function startNode(node) {
  if (node.start) node.start();
}

/* ------------------------------------------------------------------ */
/* Engines — each returns { nodes: [], timers: [], stop() }             */
/* ------------------------------------------------------------------ */

/** Ocean waves — brown noise swells + a whisper of foam on the crest. */
function wavesEngine() {
  const nodes = [];

  const deep = loopSource('brown', 6, 0.92);
  const deepLp = ctx.createBiquadFilter();
  deepLp.type = 'lowpass';
  deepLp.frequency.value = 460;
  deepLp.Q.value = 0.7;
  const swell = ctx.createGain();
  swell.gain.value = 0.34;
  lfo(0.07, 0.24, swell.gain);

  const roll = loopSource('brown', 6, 1.06);
  const rollLp = ctx.createBiquadFilter();
  rollLp.type = 'lowpass';
  rollLp.frequency.value = 900;
  rollLp.Q.value = 0.5;
  const rollGain = ctx.createGain();
  rollGain.gain.value = 0.16;
  lfo(0.113, 0.12, rollGain.gain);

  const foam = loopSource('white', 4, 1);
  const foamBp = ctx.createBiquadFilter();
  foamBp.type = 'bandpass';
  foamBp.frequency.value = 1600;
  foamBp.Q.value = 0.35;
  const foamGain = ctx.createGain();
  foamGain.gain.value = 0.02;
  lfo(0.072, 0.018, foamGain.gain);

  deep.connect(deepLp).connect(swell).connect(master);
  roll.connect(rollLp).connect(rollGain).connect(master);
  foam.connect(foamBp).connect(foamGain).connect(master);

  nodes.push(deep, roll, foam);
  return { nodes, timers: [] };
}

/** Gentle rain — steady filtered noise with sparse soft droplets. */
function rainEngine() {
  const nodes = [];
  const timers = [];

  const bed = loopSource('pink', 4, 1);
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 450;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 6500;
  const bedGain = ctx.createGain();
  bedGain.gain.value = 0.24;
  lfo(0.21, 0.02, bedGain.gain);

  bed.connect(hp).connect(lp).connect(bedGain).connect(master);
  nodes.push(bed);

  let running = true;
  const droplet = () => {
    if (!running) return;
    const t = ctx.currentTime + 0.02;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const f = 1400 + Math.random() * 3800;
    osc.frequency.setValueAtTime(f, t);
    osc.frequency.exponentialRampToValueAtTime(f * 0.82, t + 0.05);
    const g = ctx.createGain();
    const peak = 0.006 + Math.random() * 0.02;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09 + Math.random() * 0.05);
    osc.connect(g).connect(master);
    osc.start(t);
    osc.stop(t + 0.2);
    timers.push(setTimeout(droplet, 90 + Math.random() * 320));
  };
  timers.push(setTimeout(droplet, 120));

  return {
    nodes,
    timers,
    stop() {
      running = false;
    },
  };
}

/** Soft wind — slow filtered brown noise with wandering gusts. */
function windEngine() {
  const nodes = [];
  const timers = [];

  const bed = loopSource('brown', 5, 1);
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 320;
  lp.Q.value = 0.9;
  const bedGain = ctx.createGain();
  bedGain.gain.value = 0.42;
  lfo(0.045, 95, lp.frequency);
  lfo(0.031, 0.1, bedGain.gain);

  const whisper = loopSource('pink', 4, 1);
  const whisperBp = ctx.createBiquadFilter();
  whisperBp.type = 'bandpass';
  whisperBp.frequency.value = 2600;
  whisperBp.Q.value = 0.3;
  const whisperGain = ctx.createGain();
  whisperGain.gain.value = 0.012;
  lfo(0.038, 0.008, whisperGain.gain);

  bed.connect(lp).connect(bedGain).connect(master);
  whisper.connect(whisperBp).connect(whisperGain).connect(master);
  nodes.push(bed, whisper);

  let running = true;
  const gust = () => {
    if (!running) return;
    const t = ctx.currentTime;
    const up = 2 + Math.random() * 2.5;
    bedGain.gain.setTargetAtTime(0.42 + Math.random() * 0.2, t, up / 3);
    bedGain.gain.setTargetAtTime(0.42, t + up, 2.2);
    timers.push(setTimeout(gust, (up + 3 + Math.random() * 6) * 1000));
  };
  timers.push(setTimeout(gust, 2500));

  return {
    nodes,
    timers,
    stop() {
      running = false;
    },
  };
}

const ENGINES = { waves: wavesEngine, rain: rainEngine, wind: windEngine };

/* ------------------------------------------------------------------ */
/* Transport                                                           */
/* ------------------------------------------------------------------ */

function stopCurrent() {
  if (!current) return;
  if (current.engine.stop) current.engine.stop();
  for (const id of current.engine.timers) clearTimeout(id);
  for (const node of current.engine.nodes) {
    try {
      node.stop();
    } catch {
      // already stopped
    }
    try {
      node.disconnect();
    } catch {
      // already disconnected
    }
  }
  current = null;
}

async function playAmbient(sound, volume) {
  await ensureContext();
  if (!ENGINES[sound]) return;
  if (current && current.name === sound) {
    setVolume(volume);
    return;
  }
  stopCurrent();
  setVolume(volume);
  const engine = ENGINES[sound]();
  for (const node of engine.nodes) startNode(node);
  current = { name: sound, engine };
}

/* ------------------------------------------------------------------ */
/* Chime — a soft three-note swell (C5 · E5 · G5)                      */
/* ------------------------------------------------------------------ */

function playChime() {
  const t = ctx.currentTime + 0.02;
  const notes = [
    { f: 523.25, at: 0.0, g: 0.28 },
    { f: 659.25, at: 0.16, g: 0.22 },
    { f: 783.99, at: 0.32, g: 0.18 },
  ];
  for (const { f, at, g } of notes) {
    const start = t + at;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = f;
    const partial = ctx.createOscillator();
    partial.type = 'sine';
    partial.frequency.value = f * 2;
    const partialGain = ctx.createGain();
    partialGain.gain.value = 0.14;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, start);
    env.gain.linearRampToValueAtTime(g, start + 0.025);
    env.gain.exponentialRampToValueAtTime(0.0001, start + 1.7);
    partial.connect(partialGain).connect(env);
    osc.connect(env).connect(master);
    osc.start(start);
    partial.start(start);
    osc.stop(start + 1.8);
    partial.stop(start + 1.8);
  }
}

/* ------------------------------------------------------------------ */
/* Message pump                                                        */
/* ------------------------------------------------------------------ */

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target !== 'offscreen') return false;
  (async () => {
    try {
      await ensureContext();
      switch (message.type) {
        case 'AMBIENT_PLAY':
          await playAmbient(message.sound, message.volume);
          break;
        case 'AMBIENT_VOLUME':
          if (master) setVolume(message.volume);
          break;
        case 'AMBIENT_STOP':
          stopCurrent();
          break;
        case 'CHIME':
          playChime();
          break;
        default:
          break;
      }
      sendResponse({ ok: true });
    } catch (err) {
      sendResponse({ ok: false, error: String(err) });
    }
  })();
  return true;
});
