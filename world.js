import { birdSvg } from './art.js';

const COLUMNS = 32, ROWS = 20, ENTERED = 0.995, NS = 'http://www.w3.org/2000/svg';

/** Square tiles that switch off one by one, so the garden dissolves into the board. */
function createPixelMask() {
  const svg = document.createElementNS(NS, 'svg'), mask = document.createElementNS(NS, 'mask'), tiles = [];
  svg.setAttribute('class', 'world-mask');
  svg.setAttribute('aria-hidden', 'true');
  mask.id = 'rookery-intro-mask';
  for (const [name, value] of [['maskUnits', 'objectBoundingBox'], ['maskContentUnits', 'objectBoundingBox'], ['x', 0], ['y', 0], ['width', 1], ['height', 1]]) mask.setAttribute(name, value);
  for (let row = 0; row < ROWS; row += 1) {
    for (let column = 0; column < COLUMNS; column += 1) {
      const tile = document.createElementNS(NS, 'rect');
      for (const [name, value] of [['x', column / COLUMNS], ['y', row / ROWS], ['width', 1 / COLUMNS + 0.0006], ['height', 1 / ROWS + 0.0006], ['fill', 'white']]) tile.setAttribute(name, value);
      const noise = (column * 17 + row * 7 + column * row * 3) % 29 / 28;
      mask.append(tile);
      tiles.push({ tile, limit: 0.04 + (1 - row / (ROWS - 1)) * 0.68 + noise * 0.24, shown: true });
    }
  }
  svg.append(mask);
  return {
    svg,
    update(progress) {
      for (const item of tiles) {
        const shown = progress < item.limit;
        if (shown !== item.shown) { item.shown = shown; item.tile.setAttribute('fill', shown ? 'white' : 'black'); }
      }
    },
  };
}

/**
 * The garden at the gate. Scrolling, or the button, walks the visitor into the
 * app. Returns a cleanup function that also carries `.enter(options)`.
 */
export function mountWorld({ arrival = false, onSceneChange = () => {}, onEnter = () => {} } = {}) {
  const intro = document.getElementById('intro'), app = document.querySelector('.app-shell'), enterButton = document.getElementById('enter-courtyard');
  if (!intro || !app || !enterButton) return Object.assign(() => {}, { enter() {} });
  const message = document.getElementById('arrival-message'), main = document.getElementById('main'), skip = document.querySelector('.skip-link');
  const query = new URLSearchParams(location.search), media = matchMedia('(prefers-reduced-motion: reduce)');
  const still = () => media.matches || document.body.classList.contains('no-motion');

  const stage = document.createElement('div'), mask = createPixelMask(), original = [...intro.childNodes];
  stage.className = 'intro-stage';
  stage.append(...original);
  intro.append(stage, mask.svg);

  let frame = 0, blinkTimer = 0, arrivalTimer = 0, waiting = arrival, remaining = 1_400, startedAt = 0, scene = '', introHeight = intro.offsetHeight, cleaned = false;
  const call = (callback, value) => { try { callback(value); } catch (error) { console.error(error); } };

  function scale() {
    // Whole-number scaling keeps every painted pixel square.
    const px = Math.max(2, Math.ceil(Math.max(innerWidth / 480, innerHeight / 300)));
    document.documentElement.style.setProperty('--px', innerWidth < 620 ? 2 : Math.min(px, 6));
  }

  function update() {
    frame = 0;
    const raw = Math.max(0, Math.min(1, (scrollY - intro.offsetTop) / Math.max(1, intro.offsetHeight)));
    const progress = still() ? (raw >= ENTERED ? 1 : 0) : raw, entered = progress >= ENTERED, leaving = progress > 0.08;
    intro.dataset.progress = progress.toFixed(3);
    intro.dataset.sceneState = entered ? 'courtyard' : progress > 0.04 ? 'transition' : 'intro';
    stage.style.setProperty('--walk', progress.toFixed(3));
    mask.update(progress);
    // The mask costs a little to paint, so it is only attached while needed.
    stage.style.mask = !still() && progress > 0.001 && !entered ? 'url(#rookery-intro-mask)' : '';
    if (leaving && stage.contains(document.activeElement)) main.focus({ preventScroll: true });
    stage.inert = leaving;
    intro.setAttribute('aria-hidden', String(leaving));
    stage.classList.toggle('scene-gone', entered);
    document.body.classList.toggle('world-entered', entered);
    const next = progress >= 0.68 ? 'courtyard' : 'intro';
    if (next !== scene) { scene = next; call(onSceneChange, next); }
  }
  const request = () => { if (!frame) frame = requestAnimationFrame(update); };

  function stopArrival() { waiting = false; clearTimeout(arrivalTimer); arrivalTimer = 0; message.hidden = true; }
  function pauseArrival() {
    if (!arrivalTimer) return;
    remaining = Math.max(0, remaining - (performance.now() - startedAt));
    clearTimeout(arrivalTimer);
    arrivalTimer = 0;
  }
  function startArrival() {
    if (!waiting || document.hidden || arrivalTimer) return;
    message.hidden = false;
    startedAt = performance.now();
    arrivalTimer = setTimeout(() => { arrivalTimer = 0; if (waiting) enter({ focus: false, automatic: true }); }, remaining);
  }

  function enter({ focus = true, instant = false, automatic = false, trusted = false } = {}) {
    stopArrival();
    call(onEnter, { automatic, instant, focus, trusted });
    if (focus) main.focus({ preventScroll: true });
    scrollTo({ top: Math.max(0, app.getBoundingClientRect().top + scrollY), behavior: instant || still() ? 'instant' : 'smooth' });
    request();
  }

  function blink() {
    clearTimeout(blinkTimer);
    blinkTimer = setTimeout(() => {
      if (!document.hidden && !still()) {
        const birds = [...document.querySelectorAll('[data-bird="idle"], .coach-bird[data-mood="idle"]')];
        for (const bird of birds) bird.innerHTML = birdSvg('blink');
        setTimeout(() => { for (const bird of birds) if ((bird.dataset.bird || bird.dataset.mood) === 'idle') bird.innerHTML = birdSvg('idle'); }, 150);
      }
      blink();
    }, 3_200 + Math.random() * 3_000);
  }

  const onClick = (event) => enter({ trusted: event.isTrusted });
  const onSkip = (event) => { event.preventDefault(); enter({ trusted: event.isTrusted, instant: true }); };
  const onFocus = (event) => { if (!document.body.classList.contains('world-entered') && event.target.closest?.('.sidebar,.topbar')) enter({ focus: false, instant: true }); };
  const onResize = () => {
    scale();
    const height = intro.offsetHeight;
    if (scrollY >= introHeight - 2) scrollBy({ top: height - introHeight, behavior: 'instant' });
    introHeight = height;
    request();
  };
  const onVisibility = () => { document.body.classList.toggle('world-motion-paused', document.hidden); if (document.hidden) pauseArrival(); else startArrival(); };
  const touches = ['wheel', 'touchstart', 'pointerdown', 'keydown'], motionObserver = new MutationObserver(request);

  enterButton.addEventListener('click', onClick);
  skip?.addEventListener('click', onSkip);
  document.addEventListener('focusin', onFocus);
  document.addEventListener('visibilitychange', onVisibility);
  addEventListener('scroll', request, { passive: true });
  addEventListener('resize', onResize, { passive: true });
  for (const type of touches) addEventListener(type, stopArrival, { passive: true, capture: true });
  media.addEventListener('change', request);
  motionObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  scale();
  onVisibility();
  update();
  blink();
  if (!arrival && (query.has('game') || location.hash === '#main')) requestAnimationFrame(() => { if (!cleaned) enter({ focus: false, instant: true }); });

  function cleanup() {
    if (cleaned) return;
    cleaned = true;
    cancelAnimationFrame(frame);
    clearTimeout(blinkTimer);
    stopArrival();
    enterButton.removeEventListener('click', onClick);
    skip?.removeEventListener('click', onSkip);
    document.removeEventListener('focusin', onFocus);
    document.removeEventListener('visibilitychange', onVisibility);
    removeEventListener('scroll', request);
    removeEventListener('resize', onResize);
    for (const type of touches) removeEventListener(type, stopArrival, { capture: true });
    media.removeEventListener('change', request);
    motionObserver.disconnect();
    intro.replaceChildren(...original);
    intro.removeAttribute('aria-hidden');
    delete intro.dataset.progress;
    delete intro.dataset.sceneState;
    document.body.classList.remove('world-entered', 'world-motion-paused');
  }
  // Calls from code never count as a user gesture, so they cannot start audio.
  cleanup.enter = (options = {}) => enter({ ...options, trusted: false });
  return cleanup;
}
