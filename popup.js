import { parsePgn } from './lib/game.js';
import { birdSvg, pieceSvg } from './art.js';
import { getDraft, listGames, saveGame, setDraft, getSettings } from './lib/store.js';

const $ = selector => document.querySelector(selector);
const input = $('#pgn-input');
const fileInput = $('#pgn-file');
const reviewButton = $('#review-button');
const preview = $('#game-preview');
const status = $('#status');
const draftState = $('#draft-state');
const MAX_FILE_BYTES = 150 * 1024;

let validGame = null;
let draftTimer = 0;
let busy = false;

function setBusy(nextBusy) {
  busy = Boolean(nextBusy);
  input.readOnly = busy;
  fileInput.disabled = busy;
  $('#clear-button').disabled = busy;
  $('#open-dashboard').disabled = busy;
  $('#shelf-button').disabled = busy;
  for (const button of document.querySelectorAll('.recent-game')) button.disabled = busy;
  reviewButton.disabled = busy || !validGame;
}

function setStatus(message, kind = '') {
  status.textContent = message;
  status.className = `status${kind ? ` is-${kind}` : ''}`;
}

function humanDate(timestamp) {
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(timestamp);
}

async function openDashboard(params = '') {
  const target = `index.html${params}`;
  try {
    if (globalThis.chrome?.tabs?.create && globalThis.chrome?.runtime?.getURL) {
      await globalThis.chrome.tabs.create({ url: globalThis.chrome.runtime.getURL(target) });
      window.close();
    } else window.open(target, '_blank', 'noopener');
  } catch (error) {
    setStatus(`Rookery could not open: ${error.message}`, 'error');
    throw error;
  }
}

function renderPreview(game) {
  $('#white-name').textContent = game.white || 'White';
  $('#black-name').textContent = game.black || 'Black';
  $('#game-result').textContent = { '1-0': '1–0', '0-1': '0–1', '1/2-1/2': '½–½' }[game.result] || 'vs';
  $('#game-result').setAttribute('aria-label', `Game result ${game.result || 'unknown'}`);
  const fullMoves = Math.ceil((game.moves?.length || 0) / 2);
  const event = game.headers?.Event && game.headers.Event !== '?' ? game.headers.Event : 'Imported game';
  $('#game-details').textContent = `${event}, ${fullMoves} ${fullMoves === 1 ? 'move' : 'moves'}`;
  preview.hidden = false;
  reviewButton.disabled = busy;
}

function clearPreview() {
  validGame = null;
  preview.hidden = true;
  reviewButton.disabled = true;
}

function validate() {
  const value = input.value.trim();
  if (!value) {
    clearPreview();
    setStatus('Paste a PGN or open a file to begin.');
    return;
  }
  try {
    validGame = parsePgn(value);
    renderPreview(validGame);
    const warnings = validGame.warnings?.length ? ` ${validGame.warnings.join(' ')}` : '';
    setStatus(`Ready to review.${warnings}`, 'ready');
  } catch (error) {
    clearPreview();
    setStatus(error?.message || 'This PGN could not be read. Check the moves and try again.', 'error');
  }
}

function scheduleInputWork() {
  if (busy) return;
  window.clearTimeout(draftTimer);
  clearPreview();
  draftState.classList.remove('is-visible');
  validate();
  draftTimer = window.setTimeout(async () => {
    try {
      await setDraft(input.value);
      draftState.textContent = input.value ? 'Draft saved' : 'Cleared';
      draftState.classList.add('is-visible');
    } catch (error) {
      setStatus(error.message, 'error');
    }
  }, 520);
}

async function refreshLibrary() {
  try {
    const games = await listGames();
    $('#library-count').textContent = games.length
      ? `All ${games.length} saved`
      : 'Library';
    const list = $('#recent-games');
    list.replaceChildren();
    for (const game of games.slice(0, 3)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'recent-game';
      button.dataset.gameId = game.id;
      button.disabled = busy;
      const title = document.createElement('span');
      title.textContent = `${game.white} vs ${game.black}`;
      const meta = document.createElement('small');
      meta.textContent = game.review ? 'Reviewed' : `Added ${humanDate(game.createdAt)}`;
      button.append(title, meta);
      button.addEventListener('click', () => {
        if (busy) return;
        void openDashboard(`?game=${encodeURIComponent(game.id)}`).catch(() => {});
      });
      list.append(button);
    }
  } catch (error) {
    $('#library-count').textContent = 'Library unavailable';
    setStatus(error.message, 'error');
  }
}

function decorate() {
  $('#white-piece').innerHTML = pieceSvg('k', 'w');
  $('#black-piece').innerHTML = pieceSvg('k', 'b');
  $('#popup-bird').innerHTML = birdSvg('idle');
}

input.addEventListener('input', scheduleInputWork);

fileInput.addEventListener('change', async () => {
  if (busy) {
    fileInput.value = '';
    return;
  }
  const file = fileInput.files?.[0];
  if (!file) return;
  window.clearTimeout(draftTimer);
  clearPreview();
  if (file.size > MAX_FILE_BYTES) {
    clearPreview();
    setStatus('That file is larger than 150 KB. Choose a file with one game.', 'error');
    fileInput.value = '';
    return;
  }
  try {
    input.value = await file.text();
    await setDraft(input.value);
    validate();
    draftState.textContent = `${file.name} loaded`;
    draftState.classList.add('is-visible');
  } catch (error) {
    setStatus(`The file could not be opened: ${error.message}`, 'error');
  } finally {
    fileInput.value = '';
  }
});

$('#clear-button').addEventListener('click', async () => {
  if (busy) return;
  try {
    window.clearTimeout(draftTimer);
    input.value = '';
    validate();
    input.focus();
    await setDraft('');
  } catch (error) {
    setStatus(error.message, 'error');
  }
});

reviewButton.addEventListener('click', async () => {
  if (busy) return;
  window.clearTimeout(draftTimer);
  validate();
  if (!validGame) return;
  const gameToSave = validGame;
  setBusy(true);
  reviewButton.textContent = 'Opening your review…';
  setStatus('Saving the game on this device…');
  try {
    const record = await saveGame(gameToSave);
    await setDraft('');
    await openDashboard(`?game=${encodeURIComponent(record.id)}&analyze=1`);
  } catch (error) {
    const message = error.message || 'This game could not be saved. Try again.';
    reviewButton.textContent = 'Review this game';
    setBusy(false);
    validate();
    setStatus(message, 'error');
  }
});

$('#open-dashboard').addEventListener('click', () => {
  if (busy) return;
  void openDashboard().catch(() => {});
});
$('#shelf-button').addEventListener('click', () => {
  if (busy) return;
  void openDashboard('?view=library').catch(() => {});
});

async function start() {
  const [draft, settings] = await Promise.all([getDraft(), getSettings(), refreshLibrary(), decorate()]);
  document.body.classList.toggle('no-motion', !settings.animations);
  if (draft) {
    input.value = draft;
    validate();
  }
}

void start().catch(error => setStatus(error.message || 'Rookery could not start. Reopen the popup to retry.', 'error'));

