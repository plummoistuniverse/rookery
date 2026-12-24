/** Two original looping soundtracks, played from files inside the extension. */
export const TRACKS = Object.freeze({
  courtyard: Object.freeze({ title: 'Courtyard Beyond the Gate', url: new URL('./assets/music/courtyard.m4a', import.meta.url).href, loopStart: 0.25, loopSeconds: 68.57142857142857 }),
  study: Object.freeze({ title: 'Quiet Study', url: new URL('./assets/music/study.m4a', import.meta.url).href, loopStart: 0.25, loopSeconds: 87.27272108843538 }),
});

// The review desk is quieter than the garden, so thinking comes first.
const SCENES = Object.freeze({ intro: 1, courtyard: 0.9 });
const DUCK = 0.42;

/**
 * Create the music player. It stays silent until `unlock()` is called from a
 * real user gesture with music turned on, and pauses while the page is hidden.
 */
export function createMusic({ isEnabled = () => true, getVolume = () => 0.65, getTrack = () => 'courtyard', onError = () => {} } = {}) {
  let context = null, master = null, ducker = null, source = null, decoded = null;
  let playing = null, startedAt = 0, scene = 'intro', unlocked = false, destroyed = false, generation = 0, loading = null, resuming = null;
  const position = new Map();

  const wanted = () => (TRACKS[getTrack()] ? getTrack() : 'courtyard');
  const allowed = () => !destroyed && unlocked && Boolean(isEnabled()) && !globalThis.document?.hidden;
  const level = () => { const value = Number(getVolume()); return (Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0.65) ** 1.5 * SCENES[scene]; };
  const report = (error, message) => { if (!destroyed && error?.name !== 'AbortError') { try { onError(message); } catch { /* a notice must never stop the page */ } } };

  function open() {
    if (context && context.state !== 'closed') return context;
    const Constructor = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Constructor) { report(new Error('unsupported'), 'This browser cannot play music.'); return null; }
    try {
      context = new Constructor();
      ducker = context.createGain();
      master = context.createGain();
      master.gain.value = 0;
      ducker.connect(master);
      master.connect(context.destination);
    } catch (error) { context = null; report(error, 'Music could not start on this device.'); }
    return context;
  }

  function fadeTo(value, seconds) {
    const now = context.currentTime, { gain } = master;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(gain.value, now);
    gain.linearRampToValueAtTime(value, now + seconds);
  }

  /** Dip the music for a moment so a board sound stands clear of it. */
  function duck(seconds = 0.2) {
    if (!source || !ducker) return;
    const now = context.currentTime, { gain } = ducker;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(gain.value, now);
    gain.linearRampToValueAtTime(DUCK, now + 0.02);
    gain.setValueAtTime(DUCK, now + 0.02 + Math.min(1.2, Math.max(0.08, seconds)));
    gain.linearRampToValueAtTime(1, now + 0.45 + Math.min(1.2, Math.max(0.08, seconds)));
  }

  function load(id) {
    if (decoded?.id === id) return Promise.resolve(decoded.buffer);
    if (loading?.id === id) return loading.promise;
    loading?.controller.abort();
    const controller = new AbortController(), audio = context;
    const promise = (async () => {
      const response = await fetch(TRACKS[id].url, { signal: controller.signal });
      if (!response.ok) throw new Error(`Soundtrack request failed (${response.status})`);
      const buffer = await audio.decodeAudioData(await response.arrayBuffer());
      // Decoded music is large, so only the current track is kept.
      if (!destroyed) decoded = { id, buffer };
      return buffer;
    })();
    loading = { id, promise, controller };
    const done = () => { if (loading?.promise === promise) loading = null; };
    promise.then(done, done);
    return promise;
  }

  function halt(fade = 0) {
    generation += 1;
    if (!source) { if (context && master) fadeTo(0, 0); return; }
    const old = source, { loopSeconds } = TRACKS[playing];
    position.set(playing, ((position.get(playing) || 0) + Math.max(0, context.currentTime - startedAt)) % loopSeconds);
    source = null;
    playing = null;
    fadeTo(0, fade);
    try { old.stop(context.currentTime + fade); } catch { /* already stopped */ }
  }

  function begin(id, buffer, token) {
    if (token !== generation || source || !allowed() || context.state !== 'running' || wanted() !== id) return;
    const { loopStart, loopSeconds } = TRACKS[id], next = context.createBufferSource();
    next.buffer = buffer;
    next.loop = true;
    next.loopStart = loopStart;
    next.loopEnd = loopStart + loopSeconds;
    next.connect(ducker);
    next.onended = () => { try { next.disconnect(); } catch { /* released */ } };
    source = next;
    playing = id;
    startedAt = context.currentTime;
    next.start(0, loopStart + (position.get(id) || 0));
    fadeTo(level(), 0.6);
  }

  function sync() {
    if (destroyed || !unlocked) return;
    if (!allowed()) { halt(0.05); return; }
    if (!context || context.state === 'closed') return;
    if (source && playing === wanted()) { fadeTo(level(), 0.15); return; }
    if (source) halt(0.25);
    const id = wanted(), token = generation;
    const prepare = () => load(id).then((buffer) => begin(id, buffer, token)).catch((error) => { if (token === generation) report(error, 'The soundtrack could not be opened. Reload Rookery and try again.'); });
    if (context.state === 'running') { void prepare(); return; }
    if (resuming || context.state !== 'suspended') return;
    resuming = Promise.resolve(context.resume()).then(() => { resuming = null; if (token === generation) sync(); }, (error) => { resuming = null; report(error, 'The browser is still blocking music. Press the music button again.'); });
  }

  return {
    sync, duck,
    unlock() { if (destroyed || !isEnabled() || globalThis.document?.hidden) return; unlocked = true; if (open()) sync(); },
    setScene(next) { if (!(next in SCENES)) throw new TypeError(`Unknown music scene: ${next}`); scene = next; if (source && allowed()) fadeTo(level(), 0.8); else sync(); },
    stop() { if (context) halt(0); position.clear(); },
    destroy() {
      if (destroyed) return;
      if (context) halt(0);
      destroyed = true;
      loading?.controller.abort();
      decoded = null;
      try { Promise.resolve(context?.close()).catch(() => {}); } catch { /* already closed */ }
      context = null;
    },
  };
}
