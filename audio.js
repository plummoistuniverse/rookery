/**
 * Rookery's board sounds: small wooden knocks and a few soft marimba notes,
 * calculated here instead of loaded from files.
 */
const RATE = 44_100, TAU = Math.PI * 2, MAX_VOICES = 6;

// A knock is a few short, damped vibrations plus the click of contact.
const knock = (at, pitch = 1, level = 1) => ({ at, length: 0.16, level, sample: (t, noise) => (
  Math.sin(TAU * 176 * pitch * t) * 0.55 * Math.exp(-46 * t)
  + Math.sin(TAU * 452 * pitch * t) * 0.62 * Math.exp(-62 * t)
  + Math.sin(TAU * 1_130 * pitch * t) * 0.3 * Math.exp(-105 * t)
  + Math.sin(TAU * 2_410 * pitch * t) * 0.12 * Math.exp(-190 * t)
  + noise() * 0.34 * Math.exp(-420 * t)) });
const marimba = (at, hz, level = 1, length = 0.55) => ({ at, length, level, sample: (t) => (
  (Math.sin(TAU * hz * t) + 0.26 * Math.sin(TAU * 3.93 * hz * t) * Math.exp(-24 * t) + 0.08 * Math.sin(TAU * 9.2 * hz * t) * Math.exp(-70 * t))
  * Math.min(1, t / 0.003) * Math.exp(-7.5 * t) * Math.min(1, (length - t) / 0.05)) });

const SOUNDS = Object.freeze({
  move: { peak: 0.5, parts: [knock(0)] },
  knight: { peak: 0.5, parts: [knock(0, 1.16, 0.55), knock(0.075, 0.96)] },
  capture: { peak: 0.62, parts: [knock(0, 1.32, 0.9), knock(0.048, 0.8), knock(0.108, 1.5, 0.22)] },
  castle: { peak: 0.52, parts: [knock(0, 0.94), knock(0.13, 1.08, 0.9)] },
  promotion: { peak: 0.5, parts: [knock(0), marimba(0.07, 523.25, 0.6), marimba(0.15, 659.25, 0.6), marimba(0.23, 783.99, 0.75)] },
  check: { peak: 0.5, parts: [knock(0), marimba(0.05, 880, 0.42, 0.4), marimba(0.13, 659.25, 0.36, 0.4)] },
  checkmate: { peak: 0.56, parts: [knock(0, 0.8), marimba(0.1, 392, 0.62), marimba(0.22, 523.25, 0.62), marimba(0.34, 659.25, 0.62), marimba(0.5, 783.99, 0.8, 0.9)] },
  sparkle: { peak: 0.26, parts: [marimba(0, 1_046.5, 0.8, 0.4), marimba(0.07, 1_318.5, 0.8, 0.4), marimba(0.14, 1_568, 1, 0.6)] },
  success: { peak: 0.42, parts: [marimba(0, 659.25, 0.85), marimba(0.11, 987.77, 1, 0.7)] },
  retry: { peak: 0.36, parts: [marimba(0, 311.13, 1, 0.4), marimba(0.12, 261.63, 0.9, 0.5)] },
  ready: { peak: 0.4, parts: [marimba(0, 523.25, 0.8), marimba(0.12, 659.25, 0.8), marimba(0.24, 880, 1, 0.8)] },
});

/** The main audible event in one legal chess move. */
export function soundKind(move = {}) {
  const san = String(move.san || ''), flags = String(move.flags || '');
  if (san.endsWith('#')) return 'checkmate';
  if (move.promotion || /=[QRBN][+#]?$/.test(san)) return 'promotion';
  if (/[kq]/.test(flags) || /^O-O(?:-O)?[+#]?$/.test(san)) return 'castle';
  if (move.captured || /[ce]/.test(flags) || san.includes('x')) return 'capture';
  if (san.endsWith('+')) return 'check';
  if (move.piece === 'n' || san.startsWith('N')) return 'knight';
  return 'move';
}

/** Calculate one sound as samples between -1 and 1. Same input, same result. */
export function renderSound(kind, rate = RATE) {
  const { peak, parts } = SOUNDS[kind] || SOUNDS.move;
  const samples = new Float32Array(Math.ceil(Math.max(...parts.map((part) => part.at + part.length)) * rate));
  let seed = 20_260_101;
  const noise = () => { seed = (seed * 48_271) % 2_147_483_647; return seed / 1_073_741_823.5 - 1; };
  for (const part of parts) {
    const start = Math.round(part.at * rate), count = Math.floor(part.length * rate);
    for (let index = 0; index < count && start + index < samples.length; index += 1) samples[start + index] += part.sample(index / rate, noise) * part.level;
  }
  let loudest = 0;
  for (const value of samples) loudest = Math.max(loudest, Math.abs(value));
  // End on silence so nothing clicks.
  const tail = Math.min(samples.length, Math.round(0.012 * rate));
  for (let index = 0; index < samples.length; index += 1) samples[index] *= peak / loudest * Math.min(1, (samples.length - 1 - index) / tail);
  return samples;
}

export const soundKinds = Object.freeze(Object.keys(SOUNDS));

/**
 * Play board sounds. Nothing is created until a sound is asked for while
 * sounds are on. `onSound` reports how long each one lasts so music can dip.
 */
export function createChessAudio({ isEnabled = () => true, getVolume = () => 0.8, onSound = () => {} } = {}) {
  let context = null, output = null, destroyed = false, generation = 0;
  const buffers = new Map(), voices = new Set();

  const enabled = () => !destroyed && Boolean(isEnabled()) && !globalThis.document?.hidden;
  const volume = () => { const value = Number(getVolume()); return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0.8; };

  function open() {
    if (context && context.state !== 'closed') return context;
    const Constructor = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Constructor) return null;
    try {
      context = new Constructor({ latencyHint: 'interactive' });
      output = context.createGain();
      output.connect(context.destination);
      buffers.clear();
    } catch { context = null; }
    return context;
  }

  function bufferFor(kind) {
    if (!buffers.has(kind)) {
      const samples = renderSound(kind), buffer = context.createBuffer(1, samples.length, RATE);
      buffer.copyToChannel(samples, 0);
      buffers.set(kind, buffer);
    }
    return buffers.get(kind);
  }

  function release(voice) {
    voices.delete(voice);
    for (const node of [voice.source, voice.gain]) { try { node.disconnect(); } catch { /* already released */ } }
  }

  function start(kind, delay, expected) {
    if (!context || context.state !== 'running' || generation !== expected || !enabled() || volume() === 0) return;
    while (voices.size >= MAX_VOICES) { const [oldest] = voices; try { oldest.source.stop(); } catch { /* finished */ } release(oldest); }
    const buffer = bufferFor(kind), voice = { source: context.createBufferSource(), gain: context.createGain() };
    voice.source.buffer = buffer;
    // A touch of variation keeps repeated moves from sounding mechanical.
    voice.source.playbackRate.value = ['move', 'knight', 'capture', 'castle'].includes(kind) ? 0.97 + Math.random() * 0.06 : 1;
    // Volume follows a square curve, which matches how loudness is heard.
    voice.gain.gain.value = volume() ** 1.5;
    voice.source.connect(voice.gain);
    voice.gain.connect(output);
    voice.source.onended = () => release(voice);
    voices.add(voice);
    voice.source.start(context.currentTime + delay);
    try { onSound(delay + buffer.duration); } catch { /* music is optional */ }
  }

  function play(kind, delay = 0) {
    if (!SOUNDS[kind] || !enabled()) return;
    const audio = open(), expected = generation;
    if (!audio) return;
    if (audio.state === 'running') { start(kind, delay, expected); return; }
    if (audio.state !== 'suspended') return;
    try { Promise.resolve(audio.resume()).then(() => start(kind, delay, expected)).catch(() => {}); } catch { /* the browser refused; the board still works */ }
  }

  function playMove(move, classification) {
    const kind = soundKind(move);
    play(kind);
    if (!['check', 'checkmate'].includes(kind) && String(move?.san || '').endsWith('+')) play('check', 0.03);
    if (['brilliant', 'great'].includes(classification)) play('sparkle', 0.2);
  }

  function stop() {
    generation += 1;
    for (const voice of [...voices]) { try { voice.source.stop(); } catch { /* finished */ } release(voice); }
  }

  return {
    play, playMove, stop,
    preview: () => play('knight'),
    destroy() {
      if (destroyed) return;
      stop();
      destroyed = true;
      try { Promise.resolve(context?.close()).catch(() => {}); } catch { /* already closed */ }
      context = null;
    },
  };
}
