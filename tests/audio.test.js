import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createChessAudio, renderSound, soundKind, soundKinds } from '../audio.js';

class FakeNode {
  constructor() { this.connections = []; this.disconnected = false; }
  connect(node) { this.connections.push(node); return node; }
  disconnect() { this.disconnected = true; }
}

class FakeGain extends FakeNode { constructor() { super(); this.gain = { value: 1 }; } }

class FakeSource extends FakeNode {
  constructor(owner) { super(); this.owner = owner; this.playbackRate = { value: 1 }; this.stops = 0; }
  start(time) { this.at = time; this.owner.starts.push(this); }
  stop() { this.stops += 1; }
}

class FakeAudioContext {
  static instances = [];
  constructor() {
    this.state = FakeAudioContext.initialState;
    this.currentTime = 2;
    this.destination = new FakeNode();
    this.gains = [];
    this.starts = [];
    this.closed = false;
    this.resumePromise = null;
    FakeAudioContext.instances.push(this);
  }
  createBufferSource() { return new FakeSource(this); }
  createBuffer(channels, length, rate) { return { length, duration: length / rate, copyToChannel(samples) { this.samples = samples; } }; }
  createGain() { const node = new FakeGain(); this.gains.push(node); return node; }
  resume() {
    if (FakeAudioContext.resumeError) return Promise.reject(FakeAudioContext.resumeError);
    if (FakeAudioContext.resumeDeferred) {
      this.resumePromise ||= new Promise((resolve) => { this.resolveResume = () => { this.state = 'running'; resolve(); }; });
      return this.resumePromise;
    }
    this.state = 'running';
    return Promise.resolve();
  }
  close() { this.state = 'closed'; this.closed = true; return Promise.resolve(); }
}
FakeAudioContext.initialState = 'running';
FakeAudioContext.resumeDeferred = false;
FakeAudioContext.resumeError = null;

const originalAudioContext = globalThis.AudioContext;
const originalDocument = globalThis.document;

function setup({ state = 'running', deferred = false } = {}) {
  FakeAudioContext.instances = [];
  FakeAudioContext.initialState = state;
  FakeAudioContext.resumeDeferred = deferred;
  FakeAudioContext.resumeError = null;
  globalThis.AudioContext = FakeAudioContext;
  globalThis.document = { hidden: false };
}

function restore() {
  if (originalAudioContext === undefined) delete globalThis.AudioContext;
  else globalThis.AudioContext = originalAudioContext;
  if (originalDocument === undefined) delete globalThis.document;
  else globalThis.document = originalDocument;
}

test.afterEach(restore);

const loudness = (samples) => 20 * Math.log10(Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length));

test('soundKind picks the main event of every kind of move', () => {
  assert.equal(soundKind({ piece: 'p', san: 'e4' }), 'move');
  assert.equal(soundKind({ piece: 'n', san: 'Nf3' }), 'knight');
  assert.equal(soundKind({ piece: 'p', captured: 'p', san: 'exd5' }), 'capture');
  assert.equal(soundKind({ piece: 'k', flags: 'k', san: 'O-O' }), 'castle');
  assert.equal(soundKind({ piece: 'p', promotion: 'q', san: 'e8=Q+' }), 'promotion');
  assert.equal(soundKind({ piece: 'b', san: 'Bb5+' }), 'check');
  assert.equal(soundKind({ piece: 'q', captured: 'p', san: 'Qxf7#' }), 'checkmate');
});

test('every sound is distinct, repeatable, unclipped and ends in silence', () => {
  const seen = new Set();
  for (const kind of soundKinds) {
    const samples = renderSound(kind), peak = samples.reduce((top, value) => Math.max(top, Math.abs(value)), 0);
    assert.ok(samples.every(Number.isFinite), kind);
    assert.ok(peak > 0.2 && peak < 0.7, `${kind} peak ${peak}`);
    assert.ok(Math.abs(samples.at(-1)) < 1e-6, `${kind} clicks at the end`);
    assert.ok(samples.length / 44_100 < 1.6, `${kind} is too long`);
    assert.deepEqual(samples, renderSound(kind));
    seen.add(`${samples.length}:${samples.slice(0, 400).join()}`);
  }
  assert.equal(seen.size, soundKinds.length);
});

test('move sounds sit clearly above the music at the review desk', () => {
  const { tracks } = JSON.parse(fs.readFileSync(new URL('../assets/music/tracks.json', import.meta.url)));
  for (const track of Object.values(tracks)) {
    // Default volumes (sound 80%, music 65%) on the same loudness curve as the players.
    const music = 20 * Math.log10(track.rms * 0.65 ** 1.5 * 0.9);
    for (const kind of ['move', 'knight', 'capture', 'castle']) {
      const samples = renderSound(kind), effect = loudness(samples.slice(0, 4_410)) + 20 * Math.log10(0.8 ** 1.5);
      assert.ok(effect - music > 4, `${kind} over ${track.title}: ${(effect - music).toFixed(1)} dB`);
      assert.ok(effect - music < 20, `${kind} is not a jump scare over ${track.title}`);
    }
  }
});

test('nothing is created while sounds are off, hidden or at zero volume', () => {
  setup();
  let enabled = false, volume = 0.8;
  const audio = createChessAudio({ isEnabled: () => enabled, getVolume: () => volume });
  audio.playMove({ san: 'e4', piece: 'p' });
  enabled = true;
  globalThis.document.hidden = true;
  audio.playMove({ san: 'Nf3', piece: 'n' });
  assert.equal(FakeAudioContext.instances.length, 0);
  globalThis.document.hidden = false;
  volume = 0;
  audio.playMove({ san: 'Nf3', piece: 'n' });
  assert.equal(FakeAudioContext.instances[0].starts.length, 0);
  volume = 0.5;
  audio.preview();
  assert.equal(FakeAudioContext.instances[0].starts.length, 1);
  assert.ok(Math.abs(FakeAudioContext.instances[0].gains.at(-1).gain.value - 0.5 ** 1.5) < 1e-9);
  audio.destroy();
  assert.equal(FakeAudioContext.instances[0].closed, true);
});

test('checks and brilliant moves add an accent, and the music is told how long to dip', () => {
  setup();
  const lengths = [];
  const audio = createChessAudio({ onSound: (seconds) => lengths.push(seconds) });
  audio.playMove({ san: 'Bxf7+', piece: 'b', captured: 'p' }, 'brilliant');
  const [context] = FakeAudioContext.instances;
  assert.deepEqual(context.starts.map((source) => source.buffer.samples), ['capture', 'check', 'sparkle'].map((kind) => renderSound(kind)));
  assert.equal(lengths.length, 3);
  assert.ok(lengths.every((seconds) => seconds > 0.1 && seconds < 2));
  audio.playMove({ san: 'e4', piece: 'p' }, 'best');
  assert.equal(context.starts.length, 4);
  for (let index = 0; index < 10; index += 1) audio.playMove({ san: 'e4', piece: 'p' });
  assert.ok(context.starts.filter((source) => !source.stops && !source.disconnected).length <= 6, 'overlapping sounds stay limited');
  audio.stop();
  assert.ok(context.starts.every((source) => source.disconnected));
});

test('stop invalidates a pending suspended resume so delayed sound cannot leak', async () => {
  setup({ state: 'suspended', deferred: true });
  const audio = createChessAudio({ isEnabled: () => true });
  audio.playMove({ san: 'e4', piece: 'p' });
  const context = FakeAudioContext.instances[0];
  assert.equal(context.starts.length, 0);
  audio.stop();
  context.resolveResume();
  await context.resumePromise;
  await Promise.resolve();
  assert.equal(context.starts.length, 0);
  audio.destroy();
});

test('resume rejection and missing Web Audio remain harmless; destroy is idempotent', async () => {
  setup({ state: 'suspended' });
  FakeAudioContext.resumeError = new Error('gesture required');
  const audio = createChessAudio({ isEnabled: () => true });
  assert.doesNotThrow(() => audio.playMove({ san: 'Bb5+', piece: 'b' }));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(FakeAudioContext.instances[0].starts.length, 0);
  assert.doesNotThrow(() => { audio.destroy(); audio.destroy(); audio.playMove({ san: 'e4' }); });
  assert.equal(FakeAudioContext.instances[0].closed, true);

  delete globalThis.AudioContext;
  assert.doesNotThrow(() => {
    const unsupported = createChessAudio({ isEnabled: () => true });
    unsupported.preview();
    unsupported.destroy();
  });
});
