#!/usr/bin/env node
/**
 * Render Rookery's two original soundtracks. Every note and instrument is
 * defined here; no samples are used. On macOS the result is encoded with the
 * built-in `afconvert`.
 *
 *   node scripts/compose-music.mjs [output-folder]
 *
 * Notes and echoes wrap around the loop, so the music is exactly periodic. Each
 * file holds a little more than one loop, and the player repeats exactly one
 * loop length from inside it. That hides the silence audio encoders add.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RATE = 44_100, TAU = Math.PI * 2;
const MARGIN = 0.5;
const pitch = (note) => 440 * 2 ** ((note - 69) / 12);

function random(seed) {
  let value = seed * 2_654_435_761 >>> 0 || 1;
  return () => { value ^= value << 13; value >>>= 0; value ^= value >>> 17; value ^= value << 5; value >>>= 0; return value / 2_147_483_648 - 1; };
}

/** A stereo loop that instruments write into; anything past the end wraps. */
function createLoop({ bpm, beats }) {
  const beat = 60 / bpm, frames = Math.round(beats * beat * RATE);
  const left = new Float32Array(frames), right = new Float32Array(frames);
  const add = (start, length, pan, sample) => {
    const first = Math.round(start * beat * RATE), count = Math.round(length * RATE), l = Math.sqrt((1 - pan) / 2), r = Math.sqrt((1 + pan) / 2);
    for (let offset = 0; offset < count; offset += 1) {
      const value = sample(offset / RATE), index = (first + offset) % frames;
      left[index] += value * l;
      right[index] += value * r;
    }
  };
  const fade = (time, length, tail) => Math.min(1, Math.max(0, length - time) / tail);
  const instruments = {
    pad(start, length, note, level, pan = 0, detune = 0) {
      const hz = pitch(note) * 2 ** (detune / 1200), seconds = length * beat;
      add(start, seconds, pan, (t) => (Math.sin(TAU * hz * t) + 0.22 * Math.sin(TAU * 2 * hz * t + 0.18) + 0.05 * Math.sin(TAU * 3 * hz * t)) / 1.27
        * Math.sin(Math.min(1, t / 0.55) * Math.PI / 2) * Math.sin(fade(t, seconds, 0.85) * Math.PI / 2) * (1 + 0.03 * Math.sin(TAU * 0.19 * t + note)) * level);
    },
    pluck(start, length, note, level, pan = 0, tone = 0.3) {
      const hz = pitch(note), seconds = length * beat;
      add(start, seconds, pan, (t) => (Math.sin(TAU * hz * t) + tone * Math.sin(TAU * 2 * hz * t) * Math.exp(-6 * t) + tone * 0.35 * Math.sin(TAU * 3 * hz * t) * Math.exp(-11 * t)) / 1.3 * Math.min(1, t / 0.007) * Math.exp(-4.4 * t / seconds) * fade(t, seconds, 0.03) * level);
    },
    lead(start, length, note, level, pan = 0) {
      const hz = pitch(note), seconds = length * beat;
      add(start, seconds, pan, (t) => (Math.sin(TAU * hz * t + 0.12 * Math.sin(TAU * 4.6 * t) * Math.min(1, t)) + 0.2 * Math.sin(TAU * 2 * hz * t)) / 1.2 * Math.min(1, t / 0.035) * Math.exp(-1.4 * t / seconds) * fade(t, seconds, 0.16) * level);
    },
    bell(start, length, note, level, pan = 0) {
      const hz = pitch(note), seconds = length * beat;
      add(start, seconds, pan, (t) => (Math.sin(TAU * hz * t) + 0.24 * Math.sin(TAU * 3.01 * hz * t) * Math.exp(-9 * t) + 0.1 * Math.sin(TAU * 5.4 * hz * t) * Math.exp(-22 * t)) / 1.25 * Math.min(1, t / 0.006) * Math.exp(-2.6 * t) * fade(t, seconds, 0.2) * level);
    },
    keys(start, length, note, level, pan = 0) {
      const hz = pitch(note), seconds = length * beat;
      // Two slightly detuned strings with a soft hammer, like a felt piano.
      add(start, seconds, pan, (t) => (Math.sin(TAU * hz * t) + 0.6 * Math.sin(TAU * hz * 1.0013 * t) + 0.3 * Math.sin(TAU * 2 * hz * t) * Math.exp(-3.4 * t) + 0.09 * Math.sin(TAU * 4 * hz * t) * Math.exp(-9 * t)) / 1.9 * Math.min(1, t / 0.016) * Math.exp(-1.05 * t) * fade(t, seconds, 0.4) * level);
    },
    bass(start, length, note, level) {
      const hz = pitch(note), seconds = length * beat;
      add(start, seconds, -0.04, (t) => (Math.sin(TAU * hz * t) + 0.18 * Math.sin(TAU * 2 * hz * t)) / 1.18 * Math.min(1, t / 0.022) * fade(t, seconds, 0.13) * level);
    },
    kick(start, level) { let phase = 0; add(start, 0.26, 0, (t) => { phase += TAU * (88 * Math.exp(-9 * t) + 42) / RATE; return Math.sin(phase) * Math.min(1, t / 0.004) * Math.exp(-15 * t) * level; }); },
    rim(start, seed, level, pan) { const noise = random(seed); let last = 0; add(start, 0.1, pan, (t) => { const now = noise(), high = now - last * 0.8; last = now; return (high * 0.32 + Math.sin(TAU * 1_120 * t) * 0.5) * Math.exp(-44 * t) * level; }); },
    shaker(start, seed, level, pan) { const noise = random(seed); let last = 0; add(start, 0.08, pan, (t) => { const now = noise(), high = now - last; last = now; return high * Math.min(1, t / 0.006) * Math.exp(-48 * t) * level; }); },
  };
  return { left, right, frames, beat, instruments };
}

const COURTYARD = {
  id: 'courtyard', title: 'Courtyard Beyond the Gate', bpm: 112, bars: 32, loudness: 0.075, cutoff: 6_800,
  character: 'The original exploration tune, remixed softer: gentler percussion and a rounder lead.',
  compose({ pad, pluck, lead, bass, kick, rim, shaker }) {
    const chords = [[54, 57, 61, 64], [52, 57, 59, 64], [50, 54, 57, 62], [47, 50, 54, 59], [50, 54, 57, 61], [52, 57, 61, 64], [52, 55, 59, 62], [52, 55, 59, 62]];
    const roots = [38, 33, 35, 31, 30, 33, 28, 33];
    const patterns = [[0, 2, 1, 3, 2, 1, 3, 2], [0, 1, 2, 3, 1, 2, 3, 2], [0, 2, 3, 1, 2, 3, 1, 2], [0, 1, 3, 2, 1, 3, 2, 3]];
    const melody = [
      [[0.5, 66, 0.5], [1, 69, 1], [2.5, 71, 0.5], [3, 69, 1]], [[0, 64, 0.75], [1, 66, 0.5], [2, 69, 1], [3.5, 66, 0.5]],
      [[0, 66, 0.5], [0.5, 69, 0.5], [1, 71, 1], [2.5, 74, 1.5]], [[0, 71, 0.5], [1, 69, 1], [2.5, 66, 1.5]],
      [[0, 69, 0.5], [1, 74, 1], [2.5, 73, 0.5], [3, 71, 1]], [[0, 69, 1], [1.5, 66, 0.5], [2, 64, 1], [3.5, 66, 0.5]],
      [[0, 67, 0.5], [1, 71, 1], [2.5, 69, 0.5], [3, 67, 1]], [[0, 64, 0.5], [1, 66, 0.5], [2, 69, 1], [3, 73, 1]],
    ];
    const echoed = (play, start, length, note, level, pan) => { play(start, length, note, level, pan); play(start + 0.75, length * 0.8, note, level * 0.17, -pan); play(start + 1.5, length * 0.6, note, level * 0.07, pan * 0.5); };
    for (let bar = 0; bar < 32; bar += 1) {
      const start = bar * 4, chord = chords[bar % 8], section = Math.floor(bar / 8), middle = section === 1 || section === 2;
      chord.forEach((note, voice) => pad(start, 4.7, note, middle ? 0.04 : 0.036, -0.68 + voice * 0.45, voice % 2 ? -4 : 4));
      patterns[(bar + section) % 4].forEach((tone, step) => echoed(pluck, start + step * 0.5, 0.8, chord[tone] + 12, middle ? 0.052 : 0.045, step % 2 ? 0.38 : -0.42));
      if (bar >= 2 && bar <= 29) {
        for (const [offset, up, length] of [[0, 0, 1.35], [2, 0, 0.9], [3, 7, 0.72]]) bass(start + offset, length, roots[bar % 8] + up, middle ? 0.088 : 0.072);
        kick(start, 0.085);
        kick(start + 2, 0.072);
        rim(start + 1, bar * 17 + 1, 0.028, -0.12);
        rim(start + 3, bar * 17 + 3, 0.031, 0.14);
        for (let step = 0; step < 8; step += 1) shaker(start + step * 0.5 + (step % 2 ? 0.035 : 0), bar * 101 + step + 1, step === 2 || step === 6 ? 0.011 : 0.007, step % 2 ? -0.34 : 0.34);
      }
      if (bar >= 4 && bar <= 29) for (const [offset, note, length] of melody[bar % 8]) echoed(lead, start + offset, length, note + (section === 2 && bar % 2 ? 12 : 0), section === 2 ? 0.066 : 0.064, bar % 2 ? 0.28 : -0.24);
    }
    [[124, 69], [125, 71], [126, 73], [127, 69]].forEach(([beat, note]) => echoed(lead, beat, 1.3, note, 0.042, 0.34));
  },
};

const STUDY = {
  id: 'study', title: 'Quiet Study', bpm: 66, bars: 24, loudness: 0.058, cutoff: 4_200,
  character: 'A slow felt-piano piece with a few garden bells and no drums, made for thinking.',
  compose({ pad, keys, bell, bass }) {
    const chords = [
      { root: 41, notes: [57, 60, 64, 67] }, { root: 38, notes: [53, 57, 60, 64] }, { root: 34, notes: [58, 62, 65, 69] }, { root: 36, notes: [55, 60, 62, 67] },
      { root: 33, notes: [55, 60, 64, 67] }, { root: 38, notes: [57, 60, 65, 69] }, { root: 43, notes: [58, 62, 65, 69] }, { root: 36, notes: [58, 60, 65, 67] },
    ];
    const tune = [
      [[0, 76, 1.5], [2, 72, 1.5]], [[1, 74, 1], [2.5, 76, 1.5]], [[0, 77, 2], [3, 74, 1]], [[0.5, 72, 3]],
      [[0, 79, 1.5], [2, 76, 1.5]], [[1, 77, 1], [2.5, 74, 1.5]], [[0, 74, 1], [1.5, 77, 2]], [[0.5, 72, 3]],
    ];
    const chime = (start, length, note, level, pan) => { bell(start, length, note, level, pan); bell(start + 1, length, note, level * 0.22, -pan); bell(start + 2, length, note, level * 0.08, pan); };
    for (let bar = 0; bar < 24; bar += 1) {
      const start = bar * 4, { root, notes } = chords[bar % 8], section = Math.floor(bar / 8);
      notes.slice(0, 3).forEach((note, voice) => pad(start, 4.8, note - 12, 0.03, -0.5 + voice * 0.5, voice % 2 ? -3 : 3));
      bass(start, 3.4, root, 0.06);
      // Chords are rolled gently instead of struck together.
      notes.forEach((note, voice) => keys(start + voice * 0.09, 4.4, note, 0.07 - voice * 0.006, -0.3 + voice * 0.2));
      if (section > 0) { keys(start + 2.5, 1.8, notes[1], 0.034, -0.2); keys(start + 3, 1.6, notes[2], 0.032, 0.22); }
      if (section !== 0 || bar >= 4) for (const [offset, note, length] of tune[bar % 8]) {
        if (section === 1 || bar % 2 === 0) chime(start + offset, length * 1.5, note, 0.05, bar % 2 ? 0.34 : -0.3);
        if (section === 2) keys(start + offset, length + 0.6, note - 12, 0.045, 0.1);
      }
    }
  },
};

/** Room, tone and level. Every stage is circular so the loop has no edge. */
function master({ left, right, frames }, { cutoff, loudness }) {
  const dryLeft = left.slice(), dryRight = right.slice();
  for (const [seconds, cross, same] of [[0.031, 0.1, 0.05], [0.173, 0.09, 0], [0.347, 0, 0.07], [0.523, 0.045, 0]]) {
    const delay = Math.round(seconds * RATE);
    for (let index = 0; index < frames; index += 1) {
      const from = (index - delay + frames) % frames;
      left[index] += dryRight[from] * cross + dryLeft[from] * same;
      right[index] += dryLeft[from] * cross + dryRight[from] * same;
    }
  }
  const blend = 1 - Math.exp(-TAU * cutoff / RATE);
  for (const channel of [left, right]) {
    // Run the filter in from the end of the loop so its first sample already fits.
    let state = 0;
    for (let index = frames - RATE; index < frames; index += 1) state += (channel[index] - state) * blend;
    for (let index = 0; index < frames; index += 1) { state += (channel[index] - state) * blend; channel[index] = state; }
  }
  let energy = 0;
  for (let index = 0; index < frames; index += 1) energy += left[index] ** 2 + right[index] ** 2;
  const gain = loudness / Math.sqrt(energy / (frames * 2));
  let peak = 0, after = 0;
  for (const channel of [left, right]) for (let index = 0; index < frames; index += 1) {
    channel[index] = Math.tanh(channel[index] * gain * 1.1) / 1.1;
    peak = Math.max(peak, Math.abs(channel[index]));
    after += channel[index] ** 2;
  }
  return { peak: Number(peak.toFixed(4)), rms: Number(Math.sqrt(after / (frames * 2)).toFixed(4)) };
}

function wavFile({ left, right, frames }) {
  const margin = Math.round(MARGIN * RATE), total = frames + margin * 2, data = Buffer.alloc(44 + total * 4);
  data.write('RIFF', 0); data.writeUInt32LE(36 + total * 4, 4); data.write('WAVEfmt ', 8); data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(2, 22);
  data.writeUInt32LE(RATE, 24); data.writeUInt32LE(RATE * 4, 28); data.writeUInt16LE(4, 32); data.writeUInt16LE(16, 34); data.write('data', 36); data.writeUInt32LE(total * 4, 40);
  for (let index = 0; index < total; index += 1) {
    const from = (index - margin + frames) % frames;
    data.writeInt16LE(Math.round(left[from] * 32_767), 44 + index * 4);
    data.writeInt16LE(Math.round(right[from] * 32_767), 46 + index * 4);
  }
  return data;
}

const folder = path.resolve(process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'music'));
mkdirSync(folder, { recursive: true });
const tracks = {};
for (const track of [COURTYARD, STUDY]) {
  const loop = createLoop({ bpm: track.bpm, beats: track.bars * 4 });
  track.compose(loop.instruments);
  const levels = master(loop, track), wav = path.join(tmpdir(), `rookery-${track.id}-${process.pid}.wav`), output = path.join(folder, `${track.id}.m4a`);
  writeFileSync(wav, wavFile(loop));
  try { execFileSync('/usr/bin/afconvert', ['-f', 'm4af', '-d', 'aac', '-b', '112000', '-q', '127', wav, output]); } finally { rmSync(wav, { force: true }); }
  tracks[track.id] = { title: track.title, character: track.character, bpm: track.bpm, bars: track.bars, loopStart: MARGIN / 2, loopSeconds: loop.frames / RATE, ...levels, bytes: statSync(output).size };
}
writeFileSync(path.join(folder, 'tracks.json'), `${JSON.stringify({ original: true, source: 'scripts/compose-music.mjs', sampleRate: RATE, tracks }, null, 2)}\n`);
console.log(JSON.stringify(tracks, null, 2));
