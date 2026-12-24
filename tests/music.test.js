import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createMusic, TRACKS } from '../music.js';

class FakeParam {
  constructor() { this.events = []; this.value = 0; }
  setValueAtTime(value, time) { this.value = value; this.events.push(['set', value, time]); }
  linearRampToValueAtTime(value, time) { this.value = value; this.events.push(['linear', value, time]); }
  cancelScheduledValues(time) { this.events.push(['cancel', time]); }
}

class FakeNode {
  constructor() { this.connections = []; this.disconnected = false; }
  connect(node) { this.connections.push(node); return node; }
  disconnect() { this.disconnected = true; }
}

class FakeGain extends FakeNode {
  constructor() { super(); this.gain = new FakeParam(); }
}

class FakeBufferSource extends FakeNode {
  constructor(owner) {
    super();
    this.owner = owner;
    this.buffer = null;
    this.loop = false;
    this.starts = [];
    this.stops = [];
    this.onended = null;
  }
  start(when, offset) { this.starts.push([when, offset]); this.owner.started.push(this); }
  stop(when) { this.stops.push(when); }
}

class FakeAudioContext {
  static instances = [];
  static state = 'running';
  static deferredResume = false;
  static rejectResume = false;
  static rejectDecode = false;
  static rejectPlayback = false;

  constructor() {
    this.state = FakeAudioContext.state;
    this.currentTime = 10;
    this.destination = new FakeNode();
    this.gains = [];
    this.sources = [];
    this.started = [];
    this.decodeCalls = [];
    this.closed = false;
    FakeAudioContext.instances.push(this);
  }
  createGain() { const node = new FakeGain(); this.gains.push(node); return node; }
  createBufferSource() {
    if (FakeAudioContext.rejectPlayback) throw new Error('source failed');
    const node = new FakeBufferSource(this); this.sources.push(node); return node;
  }
  decodeAudioData(encoded) {
    this.decodeCalls.push(encoded);
    if (FakeAudioContext.rejectDecode) return Promise.reject(new Error('decode failed'));
    return Promise.resolve({ duration: 90, numberOfChannels: 2, sampleRate: 44_100 });
  }
  resume() {
    if (FakeAudioContext.rejectResume) return Promise.reject(new Error('gesture required'));
    if (FakeAudioContext.deferredResume) {
      this.pendingResume ||= new Promise((resolve) => {
        this.finishResume = () => { this.state = 'running'; resolve(); };
      });
      return this.pendingResume;
    }
    this.state = 'running';
    return Promise.resolve();
  }
  close() { this.state = 'closed'; this.closed = true; return Promise.resolve(); }
}

const originals = {
  AudioContext: globalThis.AudioContext,
  webkitAudioContext: globalThis.webkitAudioContext,
  document: globalThis.document,
  fetch: globalThis.fetch,
};

let fetchCalls;
let deferredFetch;
let failFetch;

function setup({ state = 'running', deferredResume = false, fetchDeferred = false } = {}) {
  FakeAudioContext.instances = [];
  FakeAudioContext.state = state;
  FakeAudioContext.deferredResume = deferredResume;
  FakeAudioContext.rejectResume = false;
  FakeAudioContext.rejectDecode = false;
  FakeAudioContext.rejectPlayback = false;
  globalThis.AudioContext = FakeAudioContext;
  globalThis.document = { hidden: false };
  fetchCalls = [];
  deferredFetch = fetchDeferred;
  failFetch = false;
  globalThis.fetch = (url, options = {}) => {
    const call = { url: String(url), options, aborted: false };
    fetchCalls.push(call);
    if (failFetch) return Promise.reject(new Error('local read failed'));
    if (!deferredFetch) return Promise.resolve({ ok: true, arrayBuffer: async () => new ArrayBuffer(32) });
    return new Promise((resolve, reject) => {
      call.resolve = () => resolve({ ok: true, arrayBuffer: async () => new ArrayBuffer(32) });
      call.reject = reject;
      options.signal?.addEventListener('abort', () => {
        call.aborted = true;
        reject(new Error('aborted'));
      }, { once: true });
    });
  };
}

async function settle() {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
}

// The player creates the ducking gain first and the volume gain second.
const DUCKER = 0, MASTER = 1;
function lastRamp(context, gain = MASTER) {
  return context.gains[gain].gain.events.filter(([type]) => type === 'linear').at(-1)?.[1];
}

function restore() {
  for (const [key, value] of Object.entries(originals)) {
    if (value === undefined) delete globalThis[key]; else globalThis[key] = value;
  }
}

test.afterEach(restore);

const curve = (volume) => volume ** 1.5;
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);

test('both soundtracks are bundled, small, and match the player settings', () => {
  const { tracks, original } = JSON.parse(fs.readFileSync(new URL('../assets/music/tracks.json', import.meta.url)));
  assert.equal(original, true);
  assert.deepEqual(Object.keys(tracks), Object.keys(TRACKS));
  for (const [id, track] of Object.entries(TRACKS)) {
    const file = fs.readFileSync(new URL(track.url));
    assert.equal(file.toString('ascii', 4, 8), 'ftyp', 'an AAC file in an MP4 container');
    assert.equal(file.length, tracks[id].bytes);
    assert.ok(file.length < 1.5 * 1024 * 1024);
    assert.equal(tracks[id].title, track.title);
    assert.equal(tracks[id].loopStart, track.loopStart);
    near(tracks[id].loopSeconds, track.loopSeconds);
    assert.ok(track.loopSeconds > 60, 'long enough not to nag');
    assert.ok(tracks[id].peak < 0.5 && tracks[id].rms > 0.03 && tracks[id].rms < 0.1, 'audible, soft and unclipped');
  }
  assert.ok(tracks.study.rms < tracks.courtyard.rms, 'the study track is the quieter one');
});

test('music stays lazy until enabled unlock, then loops one local file', async () => {
  setup();
  let enabled = false;
  const music = createMusic({ isEnabled: () => enabled });
  music.sync();
  music.unlock();
  assert.equal(FakeAudioContext.instances.length, 0);
  assert.equal(fetchCalls.length, 0);
  enabled = true;
  music.unlock();
  await settle();
  const [context] = FakeAudioContext.instances, [source] = context.sources;
  assert.equal(fetchCalls.length, 1);
  assert.match(fetchCalls[0].url, /assets\/music\/courtyard\.m4a$/);
  assert.equal(source.loop, true);
  assert.deepEqual(source.starts, [[0, 0.25]]);
  near(source.loopEnd - source.loopStart, TRACKS.courtyard.loopSeconds);
  near(lastRamp(context), curve(0.65));
  music.destroy();
  assert.equal(context.closed, true);
  assert.equal(source.stops.length, 1);
});

test('scene and volume changes keep one source and one playhead', async () => {
  setup();
  let volume = 0.65;
  const music = createMusic({ getVolume: () => volume });
  music.unlock();
  await settle();
  const [context] = FakeAudioContext.instances;
  music.setScene('courtyard');
  near(lastRamp(context), curve(0.65) * 0.9);
  volume = 1.8;
  music.sync();
  near(lastRamp(context), 0.9);
  volume = -2;
  music.sync();
  assert.equal(lastRamp(context), 0);
  music.sync();
  assert.equal(context.sources.length, 1);
  assert.equal(fetchCalls.length, 1);
  assert.throws(() => music.setScene('volcano'), /Unknown music scene/);
  music.destroy();
});

test('the music dips under a board sound and comes back', async () => {
  setup();
  const music = createMusic();
  assert.doesNotThrow(() => music.duck(0.2), 'ducking before any music is harmless');
  music.unlock();
  await settle();
  const [context] = FakeAudioContext.instances;
  music.duck(0.3);
  const ramps = context.gains[DUCKER].gain.events.filter(([type]) => type === 'linear');
  assert.equal(ramps.length, 2);
  assert.ok(ramps[0][1] < 0.5, 'less than half as loud during the sound');
  assert.ok(ramps[0][2] - context.currentTime < 0.05, 'out of the way before the knock is over');
  assert.equal(ramps[1][1], 1);
  music.destroy();
});

test('switching soundtrack loads the other file and remembers both places', async () => {
  setup();
  let track = 'courtyard';
  const music = createMusic({ getTrack: () => track });
  music.unlock();
  await settle();
  const [context] = FakeAudioContext.instances;
  context.currentTime += 12;
  track = 'study';
  music.sync();
  await settle();
  assert.equal(context.sources.length, 2);
  assert.equal(context.sources[0].stops.length, 1);
  assert.match(fetchCalls[1].url, /study\.m4a$/);
  near(context.sources[1].loopEnd - context.sources[1].loopStart, TRACKS.study.loopSeconds);
  track = 'courtyard';
  music.sync();
  await settle();
  near(context.sources[2].starts[0][1], 12.25);
  music.destroy();
});

test('visibility and setting sync pause immediately and resume the same playhead', async () => {
  setup();
  let enabled = true;
  const music = createMusic({ isEnabled: () => enabled });
  music.unlock();
  await settle();
  const context = FakeAudioContext.instances[0];
  const first = context.sources[0];
  context.currentTime = 22.5;
  globalThis.document.hidden = true;
  music.sync();
  assert.equal(first.stops.length, 1);
  assert.equal(context.gains[MASTER].gain.value, 0);
  globalThis.document.hidden = false;
  music.sync();
  await settle();
  assert.equal(context.sources.length, 2);
  assert.ok(Math.abs(context.sources[1].starts[0][1] - 12.75) < 1e-9, 'resume uses elapsed playhead offset');
  enabled = false;
  music.sync();
  assert.equal(context.sources[1].stops.length, 1);
  enabled = true;
  music.sync();
  await settle();
  assert.equal(context.sources.length, 3);
  assert.equal(FakeAudioContext.instances.length, 1);
  music.destroy();
});

test('stop invalidates a suspended resume and destroy cleans every resource', async () => {
  setup({ state: 'suspended', deferredResume: true });
  const music = createMusic({ isEnabled: () => true });
  music.unlock();
  const context = FakeAudioContext.instances[0];
  assert.equal(fetchCalls.length, 0);
  music.stop();
  context.finishResume();
  await context.pendingResume;
  await settle();
  assert.equal(fetchCalls.length, 0);
  assert.equal(context.sources.length, 0);
  music.sync();
  await settle();
  assert.equal(context.sources.length, 1);
  music.destroy();
  assert.equal(context.closed, true);
  assert.equal(context.sources[0].stops.length, 1);
  assert.doesNotThrow(() => music.destroy());
});

test('hiding the page while loading stays silent, and a failed load can be retried', async () => {
  setup({ fetchDeferred: true });
  const messages = [];
  const music = createMusic({ onError: (message) => messages.push(message) });
  music.unlock();
  globalThis.document.hidden = true;
  music.sync();
  fetchCalls[0].resolve();
  await settle();
  assert.equal(FakeAudioContext.instances[0].sources.length, 0, 'nothing starts on a hidden page');
  globalThis.document.hidden = false;
  music.sync();
  await settle();
  assert.equal(FakeAudioContext.instances[0].sources.length, 1);
  assert.equal(fetchCalls.length, 1, 'the finished download is reused');
  assert.deepEqual(messages, []);
  music.destroy();

  setup();
  failFetch = true;
  const retry = createMusic({ onError: (message) => messages.push(message) });
  retry.unlock();
  await settle();
  assert.equal(messages.length, 1);
  assert.match(messages[0], /soundtrack could not be opened/);
  failFetch = false;
  retry.sync();
  await settle();
  assert.equal(FakeAudioContext.instances[0].sources.length, 1);
  assert.equal(messages.length, 1);
  retry.destroy();
});

test('blocked playback, a damaged file and missing Web Audio never break the page', async () => {
  const run = async (prepare) => {
    setup({ state: prepare === 'rejectResume' ? 'suspended' : 'running' });
    FakeAudioContext[prepare] = true;
    const messages = [], music = createMusic({ onError: (message) => messages.push(message) });
    assert.doesNotThrow(() => music.unlock());
    await settle();
    assert.doesNotThrow(() => { music.stop(); music.destroy(); music.destroy(); });
    return messages;
  };
  assert.match((await run('rejectResume')).join(), /still blocking music/);
  assert.match((await run('rejectDecode')).join(), /could not be opened/);
  assert.match((await run('rejectPlayback')).join(), /could not be opened/);
  delete globalThis.AudioContext;
  delete globalThis.webkitAudioContext;
  const messages = [], unsupported = createMusic({ onError: (message) => messages.push(message) });
  unsupported.unlock();
  unsupported.sync();
  unsupported.destroy();
  assert.deepEqual(messages, ['This browser cannot play music.']);
});
