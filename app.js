import { Chess, parsePgn } from './lib/game.js';
import { analyzeGame, phaseForPosition, upgradeReview } from './lib/review.js';
import { canRescore, reviewIsUsable, reviewNeedsRescoring } from './lib/review-compat.js';
import { loadOpenings } from './lib/openings.js';
import { keyMoments, focusColors } from './lib/moments.js';
import { explainMove, explainAttempt, moveFrom, plainText, purposeOf, standing, threatsAgainst, SIDE } from './lib/coach.js';
import { gameStory } from './lib/story.js';
import { expectedPoints } from './lib/scoring.js';
import { annotatedPgn, reviewText } from './lib/export.js';
import { playerColorIn } from './lib/practice.js';
import { normalizePlayerName } from './lib/insights.js';
import { MAX_BACKUP_BYTES, makeBackup, readBackup, unpackGame } from './lib/backup.js';
import { PUBLISHER } from './publisher.js';
import { clearGames, deleteGame, getDraft, getGame, getPlayerBookmarks, getPractice, getSettings, listGames, restoreGames, saveGame, saveReview, setDraft, setSettings, subscribe } from './lib/store.js';
import { CLASSIC_GAMES, getClassic } from './lib/classics.js';
import { evaluationBalance, evaluationLabel, moveLabel, PIECE_NAMES } from './lib/board-data.js';
import { birdSvg, iconSvg, pieceSvg } from './art.js';
import { createBoard } from './board-ui.js';
import { createLiveEngine } from './live.js';
import { renderEmptyReport, renderGraph, renderMoveList, renderReport } from './report-ui.js';
import { mountPractice } from './practice-ui.js';
import { mountInsights } from './insights-ui.js';
import { mountWorld } from './world.js';
import { createChessAudio } from './audio.js';
import { createMusic } from './music.js';
import { drawShareCard, downloadBlob, fileName } from './share.js';
import { $, $$, badge, button, clearToast, clockLabel, element, icon, LABELS, renderParts, resultLabel, toast } from './ui.js';

const VIEWS = { review: 'Review', practice: 'Practice', library: 'Library', insights: 'Insights', guide: 'Guide' };
const THEMES = { sage: 'Meadow', walnut: 'Walnut', plum: 'Lavender', sky: 'Sky', coral: 'Coral' };
const GOOD = new Set(['brilliant', 'great', 'best', 'excellent', 'tricky']);
const BAD = new Set(['mistake', 'miss', 'blunder']);
const RETRYABLE = new Set(['inaccuracy', 'mistake', 'miss', 'blunder', 'good', 'tricky']);

const state = {
  game: null, record: null, review: null, settings: null, games: [], ply: 0, view: 'review', panel: 'moves', orientation: 'w',
  playerColor: null, side: 'both', moments: [], variation: null, retry: null, hover: null, arrows: true, threats: false, highlight: null,
  playing: null, running: false, run: 0, controller: null, partial: null,
};
let board, live, chessAudio, music, insights, practice, voice;
let cleanupScene = () => {}, unsubscribe = () => {};
let inputTimer = 0, storageTimer = 0, volumePreview = null, soundPreview = null, scriptTimer = 0;
const told = new Map();

const text = (id, value) => { $(id).textContent = value ?? ''; };
const hidden = (id, value) => { $(id).hidden = Boolean(value); };
const hasGame = () => Boolean(state.game?.moves.length);

function decorate(root = document) {
  for (const node of $$('[data-icon]', root)) { node.classList.add('icon'); node.setAttribute('aria-hidden', 'true'); node.innerHTML = iconSvg(node.dataset.icon); }
  for (const node of $$('[data-piece]', root)) node.innerHTML = pieceSvg(node.dataset.piece, node.dataset.color || 'w');
  for (const node of $$('[data-bird]', root)) node.innerHTML = birdSvg(node.dataset.bird);
}

function emptyGame() {
  const initialFen = new Chess().fen();
  return { pgn: '', headers: {}, title: '', white: 'White', black: 'Black', result: '*', initialFen, positions: [initialFen], moves: [], warnings: [], hasClocks: false };
}

/* ---------- What is on the board right now ---------- */

function currentFen() {
  if (state.retry) return state.retry.attempt?.after || state.retry.fen;
  if (state.variation) return state.variation.positions[state.variation.index];
  return state.game.positions[state.ply];
}

function currentMove() {
  if (state.retry) return state.retry.attempt || state.game.moves[state.retry.ply - 2] || null;
  if (state.variation) return state.variation.moves[state.variation.index - 1] || state.game.moves[state.variation.rootPly - 1] || null;
  return state.game.moves[state.ply - 1] || null;
}

function currentEvaluation() {
  if (state.retry) return state.retry.evaluation || (state.retry.attempt ? null : state.review.positions[state.retry.ply - 1]);
  if (state.variation) return state.variation.evaluations[state.variation.index] || null;
  return (state.review?.positions || state.partial)?.[state.ply] || null;
}

const reviewedMove = () => (!state.variation && !state.retry ? state.review?.moves[state.ply - 1] || null : null);

function explain(ply) {
  if (!told.has(ply)) told.set(ply, explainMove(state.game, state.review, ply));
  return told.get(ply);
}

function marksForBoard() {
  if (state.hover) return state.hover;
  if (state.retry) return state.retry.marks || [];
  if (state.threats) return threatsAgainst(currentFen()).marks;
  const setting = state.arrows ? state.settings.arrows : 'none';
  if (setting === 'none') return [];
  if (state.variation) {
    const best = state.variation.evaluations[state.variation.index]?.bestMove;
    return best && setting !== 'coach' && !state.variation.script ? [{ type: 'arrow', from: best.slice(0, 2), to: best.slice(2, 4), tone: 'info' }] : [];
  }
  const reviewed = reviewedMove();
  if (!reviewed || reviewed.classification === 'book') return [];
  const marks = [], best = reviewed.bestMove, played = state.game.moves[state.ply - 1];
  if (setting !== 'coach' && best && !['best', 'brilliant', 'great', 'forced'].includes(reviewed.classification) && reviewed.bestSan !== played.san) {
    marks.push({ type: 'arrow', from: best.slice(0, 2), to: best.slice(2, 4), tone: 'good' });
  }
  if (setting !== 'best' && (BAD.has(reviewed.classification) || GOOD.has(reviewed.classification))) {
    const wanted = BAD.has(reviewed.classification) ? 'bad' : 'good';
    const coach = explain(state.ply).parts.flatMap((part) => part.marks || []).filter((mark) => mark.tone === wanted && !(mark.type === 'arrow' && mark.from === played.from && mark.to === played.to));
    marks.push(...coach.slice(0, 3));
  }
  return marks;
}

/* ---------- Board, players and evaluation bar ---------- */

function renderPlayers() {
  const cursor = state.variation ? state.variation.rootPly : state.retry ? state.retry.ply - 1 : state.ply;
  const fen = currentFen(), turn = fen.split(' ')[1];
  for (const [place, color] of [['bottom', state.orientation], ['top', state.orientation === 'w' ? 'b' : 'w']]) {
    const name = color === 'w' ? state.game.white : state.game.black, rating = state.game.headers[color === 'w' ? 'WhiteElo' : 'BlackElo'];
    text(`${place}-player-name`, hasGame() ? name : '');
    text(`${place}-player-detail`, rating && rating !== '?' ? rating : '');
    $(`${place}-player`).querySelector('.player-avatar').innerHTML = pieceSvg('k', color);
    $(`${place}-player`).classList.toggle('to-move', hasGame() && turn === color);
    const taken = state.game.moves.slice(0, cursor);
    if (state.variation) taken.push(...state.variation.moves.slice(0, state.variation.index));
    $(`${place}-captures`).innerHTML = taken.filter((move) => move.color === color && move.captured).map((move) => move.captured).sort((a, b) => 'pnbrq'.indexOf(a) - 'pnbrq'.indexOf(b)).map((type) => pieceSvg(type, color === 'w' ? 'b' : 'w')).join('');
    const timed = state.game.moves.slice(0, cursor).filter((move) => move.color === color && Number.isFinite(move.clock)).at(-1);
    const clock = timed?.clock ?? state.game.timeControl?.base;
    hidden(`${place}-clock`, !state.game.hasClocks || !state.settings.showClocks || !Number.isFinite(clock));
    text(`${place}-clock`, clockLabel(clock));
  }
}

function renderEvalBar() {
  const evaluation = currentEvaluation(), balance = evaluationBalance(evaluation), meter = $('eval-meter');
  meter.classList.toggle('is-idle', !evaluation);
  meter.classList.toggle('flipped', state.orientation === 'b');
  $('eval-white').style.height = `${balance * 100}%`;
  const label = $('eval-number');
  label.textContent = evaluation ? evaluationLabel(evaluation).replace(/^[+−-]/, '').replace(/(\.\d)\d$/, '$1') : '';
  label.dataset.side = balance >= 0.5 ? 'white' : 'black';
  meter.setAttribute('aria-label', evaluation ? `Evaluation ${evaluationLabel(evaluation)}. ${standing(evaluation)}` : 'Position not analyzed');
}

function renderBoard(animate = false) {
  document.body.classList.toggle('empty-game', !hasGame());
  const reviewed = reviewedMove(), move = currentMove();
  const verdict = reviewed ? { square: move.to, classification: reviewed.classification, show: state.settings.boardLabels } : null;
  board.render({
    fen: currentFen(), orientation: state.orientation, lastMove: move, verdict, marks: marksForBoard(), animations: state.settings.animations,
    interactive: hasGame() && !(state.retry && ['checking', 'solved', 'shown'].includes(state.retry.status)) && !state.variation?.script,
  }, { animate });
  if (animate && move) chessAudio?.playMove(move, reviewed?.classification);
  renderPlayers();
  renderEvalBar();
  const cursor = state.variation ? state.variation.index : state.ply, limit = state.variation ? state.variation.moves.length : state.game.moves.length;
  text('move-counter', !hasGame() ? '' : state.retry ? 'Your turn' : state.variation ? `Line ${cursor} of ${limit}` : cursor ? moveLabel(state.game.moves[cursor - 1]) : 'Start');
  const locked = !hasGame() || Boolean(state.retry);
  for (const id of ['first-move', 'previous-move']) $(id).disabled = locked || cursor === 0;
  for (const id of ['next-move', 'last-move']) $(id).disabled = locked || cursor === limit;
  $('autoplay').disabled = locked;
  $('export-pgn').disabled = !hasGame();
  $('toggle-threats').setAttribute('aria-pressed', String(state.threats));
  $('toggle-arrows').setAttribute('aria-pressed', String(state.arrows && state.settings.arrows !== 'none'));
}

function onMarks(marks) { state.hover = marks; board.setMarks(marksForBoard()); }

/* ---------- The coach ---------- */

function coach({ mood = 'idle', title, parts = [], classification = 'neutral', evaluation = null, actions = [], speak = false }) {
  const avatar = $('coach-avatar');
  if (avatar.dataset.mood !== mood || !avatar.firstChild) { avatar.dataset.mood = mood; avatar.innerHTML = birdSvg(mood); }
  $('coach-card').dataset.classification = classification;
  $('coach-badge').replaceChildren(...(LABELS[classification] ? [badge(classification)] : []));
  text('coach-title', title);
  renderParts($('coach-text'), Array.isArray(parts) ? parts : [parts], onMarks);
  hidden('coach-eval', !evaluation);
  if (evaluation) { text('coach-eval', evaluationLabel(evaluation)); $('coach-eval').dataset.side = evaluationBalance(evaluation) >= 0.5 ? 'white' : 'black'; }
  $('coach-actions').replaceChildren(...actions.map((action) => button(`button button-small${action.primary ? ' button-primary' : ''}`, action.label, { icon: action.icon, onClick: action.run, data: { coachAction: action.id || action.label } })));
  hidden('coach-actions', !actions.length);
  if (speak) say(`${title}. ${plainText(Array.isArray(parts) ? parts : [parts])}`);
}

function renderCoach({ speak = false } = {}) {
  const reviewed = reviewedMove(), hasReview = Boolean(state.review);
  hidden('empty-actions', hasGame());
  hidden('review-start', !hasGame() || state.running || hasReview || Boolean(state.variation));
  hidden('review-progress', !state.running);
  hidden('rerun-review', !hasReview || state.running);
  hidden('identity-ask', !needsIdentity());
  if (needsIdentity()) { text('identity-white', state.game.white); text('identity-black', state.game.black); }
  renderMomentNav();
  if (!hasGame()) { coach({ title: 'Hello! I’m Pip.', parts: 'Import a game and I’ll walk you through it, or warm up with a famous one.' }); return; }
  if (state.retry) { renderRetry({ speak }); return; }
  if (state.variation) { renderVariation(); return; }
  if (state.running) { coach({ mood: 'think', title: 'Let me look at this…', parts: 'I’m checking every position. You can click through the game while I work.' }); return; }
  if (!hasReview) {
    coach({ title: state.playerColor ? `${state.playerColor === 'w' ? 'White' : 'Black'} pieces, got it.` : 'Ready when you are.', parts: `${state.game.moves.length > 1 ? `${Math.ceil(state.game.moves.length / 2)} moves` : 'One move'}${resultLabel(state.game.result) === 'Unfinished' ? '' : `, ${resultLabel(state.game.result)}`}. I’ll find the moments that mattered.` });
    return;
  }
  if (!reviewed) {
    const story = gameStory(state.game, state.review, state.playerColor), first = state.moments[0];
    coach({ mood: 'happy', title: 'Your review is ready', parts: story, speak, actions: first ? [{ id: 'start', label: 'Start review', icon: 'play', primary: true, run: () => goToMoment(1) }] : [] });
    return;
  }
  const move = state.game.moves[state.ply - 1], info = LABELS[reviewed.classification], said = explain(state.ply);
  const actions = said.shows.map((show) => ({ id: show.id, label: show.label, icon: show.id === 'best' ? 'target' : 'eye', run: () => showLine(show) }));
  if (RETRYABLE.has(reviewed.classification) && reviewed.bestMove && reviewed.points > 0) actions.push({ id: 'retry', label: 'Retry', icon: 'retry', run: () => startRetry(state.ply) });
  const parts = [...said.parts];
  if (!['best', 'excellent', 'good', 'book'].includes(reviewed.classification)) parts.unshift(`${said.title}. `);
  coach({ mood: BAD.has(reviewed.classification) ? 'oops' : GOOD.has(reviewed.classification) ? 'happy' : 'idle', title: `${move.san} ${info.phrase}`, parts, classification: reviewed.classification, evaluation: currentEvaluation(), actions, speak });
}

function renderVariation() {
  const { variation } = state, evaluation = variation.evaluations[variation.index], back = { id: 'back', label: 'Back to the game', icon: 'arrow-left', primary: !variation.script, run: leaveVariation };
  if (variation.script) {
    const played = variation.moves.slice(0, variation.index).map((move) => move.san).join(' ');
    coach({ mood: 'think', title: variation.title, parts: played || 'Watch the board.', evaluation, actions: [back] });
    return;
  }
  const line = variation.moves.slice(0, variation.index).map((move) => move.san).join(' ');
  if (!evaluation) { coach({ mood: 'think', title: line || 'Trying an idea', parts: 'Checking this position…', actions: [back] }); return; }
  const fen = currentFen(), best = moveFrom(fen, evaluation.bestMove), purpose = best && purposeOf(best, phaseForPosition(fen));
  const parts = [standing(evaluation)];
  if (best) parts.push(` ${SIDE[best.color]}’s best move is `, { text: best.san, marks: [{ type: 'arrow', from: best.from, to: best.to, tone: 'info' }] }, ...(purpose ? [', which ', ...purpose.parts, '.'] : ['.']));
  coach({ title: line || 'Trying an idea', parts, evaluation, actions: [back] });
}

/* ---------- Key moments ---------- */

function followedColors() {
  if (state.playerColor) return focusColors({ playerColor: state.playerColor, focus: state.settings.focus });
  return state.side === 'both' ? ['w', 'b'] : [state.side];
}

function refreshMoments() {
  told.clear();
  state.moments = state.review ? keyMoments(state.review, followedColors()) : [];
}

function renderMomentNav() {
  const show = Boolean(state.review && state.moments.length && !state.running);
  hidden('moment-nav', !show);
  if (!show) return;
  const at = state.retry ? state.retry.ply : state.variation ? state.variation.rootPly : state.ply;
  $('moment-dots').replaceChildren(...state.moments.map((moment, index) => {
    const node = button('moment-dot', '', { title: `Key moment ${index + 1}: ${moveLabel(state.game.moves[moment.ply - 1])}`, data: { ply: moment.ply, classification: moment.classification }, onClick: () => visit(moment.ply) });
    node.classList.toggle('current', moment.ply === at);
    node.classList.toggle('done', moment.ply < at);
    return node;
  }));
  $('previous-moment').disabled = !state.moments.some((moment) => moment.ply < at) && at === 0;
  const next = state.moments.some((moment) => moment.ply > at), label = $('next-moment');
  label.replaceChildren(document.createTextNode(at === 0 ? 'First key moment' : next ? 'Next key moment' : 'Back to the report'), icon(next || at === 0 ? 'arrow-right' : 'chart'));
}

function goToMoment(direction) {
  if (!state.review) return;
  const at = state.retry ? state.retry.ply : state.variation ? state.variation.rootPly : state.ply;
  const list = direction > 0 ? state.moments : [...state.moments].reverse();
  const target = list.find((moment) => (direction > 0 ? moment.ply > at : moment.ply < at));
  if (target) { visit(target.ply); return; }
  visit(0, { animate: false });
  if (direction > 0) setPanel('summary');
}

/** Go to a move, playing it from the position before so the change is visible. */
function visit(ply, { animate = true } = {}) {
  state.variation = null;
  state.retry = null;
  if (animate && ply > 0 && state.ply !== ply - 1) { state.ply = ply - 1; renderBoard(false); }
  goTo(ply, { animate, speak: true });
  keepBoardInView();
}

/** On narrow screens the panel sits below the board, so bring the board back. */
function keepBoardInView() {
  if (state.view !== 'review' || !document.body.classList.contains('world-entered') || !matchMedia('(max-width: 1000px)').matches) return;
  const top = document.querySelector('.topbar').offsetHeight + 8, edge = $('top-player').getBoundingClientRect().top;
  if (edge < top - 4 || edge > innerHeight * 0.4) scrollBy({ top: edge - top, behavior: 'instant' });
}

/* ---------- Retry ---------- */

function startRetry(ply) {
  if (!state.review?.moves[ply - 1]) return;
  stopPlayback();
  state.variation = null;
  state.ply = ply;
  state.retry = { ply, fen: state.game.positions[ply - 1], color: state.game.moves[ply - 1].color, status: 'waiting', hint: 0, tries: 0, attempt: null, evaluation: null, marks: [] };
  renderAll({ list: false });
  keepBoardInView();
}

function renderRetry() {
  const { retry } = state, played = state.game.moves[retry.ply - 1], reviewed = state.review.moves[retry.ply - 1];
  const leave = { id: 'leave', label: 'Leave retry', run: () => visit(retry.ply, { animate: false }) };
  const again = { id: 'again', label: 'Try again', icon: 'retry', primary: retry.status === 'wrong', run: resetRetry };
  const solution = { id: 'solution', label: 'Show the move', icon: 'target', run: revealRetry };
  const hint = { id: 'hint', label: retry.hint ? 'Another hint' : 'Hint', icon: 'bulb', run: giveHint };
  if (retry.status === 'checking') { coach({ mood: 'think', title: retry.attempt.san, parts: 'Checking your idea…' }); return; }
  if (retry.status === 'solved') {
    const next = state.moments.some((moment) => moment.ply > retry.ply);
    coach({ mood: 'happy', title: retry.tries === 1 && !retry.hint ? 'First try!' : 'That’s it!', parts: [...retry.said, ` You would have kept ${Math.round(expectedPoints(retry.evaluation, retry.color) * 100)}% winning chances instead of ${Math.round(expectedPoints(state.review.positions[retry.ply], retry.color) * 100)}%.`], classification: 'best', evaluation: retry.evaluation, actions: [{ id: 'continue', label: next ? 'Next key moment' : 'Back to the report', icon: 'arrow-right', primary: true, run: () => goToMoment(1) }, again] });
    return;
  }
  if (retry.status === 'wrong') { coach({ mood: 'oops', title: retry.close ? `${retry.attempt.san} is close` : `Not ${retry.attempt.san}`, parts: retry.said, evaluation: retry.evaluation, actions: [again, hint, solution, leave] }); return; }
  if (retry.status === 'shown') { coach({ title: `${reviewed.bestSan} was the move`, parts: retry.said, classification: 'best', evaluation: state.review.positions[retry.ply - 1], actions: [{ id: 'continue', label: 'Continue', icon: 'arrow-right', primary: true, run: () => goToMoment(1) }, again] }); return; }
  coach({ title: `Find a better move for ${SIDE[retry.color]}`, parts: retry.hintText || `${played.san} was played here. What would you do instead?`, actions: [hint, solution, leave] });
}

function resetRetry() {
  Object.assign(state.retry, { status: 'waiting', attempt: null, evaluation: null, marks: [], said: null, hintText: state.retry.hintText || null });
  renderAll({ list: false });
}

function giveHint() {
  const { retry } = state, best = moveFrom(retry.fen, state.review.moves[retry.ply - 1].bestMove);
  if (!best) return;
  retry.hint += 1;
  retry.status = 'waiting';
  retry.attempt = null;
  retry.evaluation = null;
  const purpose = purposeOf(best, state.review.moves[retry.ply - 1].phase);
  const clue = { mate: 'There is a checkmate here.', fork: 'One move attacks two things at once.', 'free-capture': 'Something is undefended.', 'winning-capture': 'There is a capture that wins material.', 'mate-threat': 'You can threaten checkmate.', escape: 'One of your pieces is in danger.', defend: 'Something of yours needs protecting.', discovered: 'Moving one piece opens a line for another.', pin: 'You can pin a piece.', threat: 'You can attack something that is not well protected.' }[purpose?.key];
  if (retry.hint === 1 && clue) { retry.hintText = clue; retry.marks = []; }
  else {
    retry.hintText = `Look at your ${PIECE_NAMES[best.piece]} on ${best.from}.`;
    retry.marks = [{ type: 'square', square: best.from, tone: 'info' }];
  }
  renderAll({ list: false });
}

function revealRetry() {
  const { retry } = state, reviewed = state.review.moves[retry.ply - 1], best = moveFrom(retry.fen, reviewed.bestMove);
  if (!best) return;
  const purpose = purposeOf(best, reviewed.phase);
  Object.assign(retry, { status: 'shown', attempt: best, evaluation: state.review.positions[retry.ply - 1], marks: [], said: [purpose ? `${best.san} ` : `${best.san} is the engine’s first choice.`, ...(purpose ? [...purpose.parts, '.'] : [])] });
  renderBoardFrom(retry.fen, true);
}

function renderBoardFrom(fen, animate) {
  // Put the starting position back on screen first so the move is animated.
  board.render({ fen, orientation: state.orientation, lastMove: null, marks: [], interactive: false, animations: false });
  renderAll({ list: false, animate });
}

async function tryRetry(move) {
  const { retry } = state, attempt = moveFrom(retry.fen, `${move.from}${move.to}${move.promotion || ''}`), reviewed = state.review.moves[retry.ply - 1];
  if (!attempt) return;
  Object.assign(retry, { status: 'checking', attempt, evaluation: null, marks: [], tries: retry.tries + 1 });
  renderAll({ list: false, animate: true });
  try {
    const evaluation = await live.evaluate(attempt.after);
    if (!evaluation || state.retry !== retry || retry.attempt !== attempt) return;
    const uci = `${attempt.from}${attempt.to}${attempt.promotion || ''}`;
    const said = explainAttempt({ fen: retry.fen, uci, evaluation, bestUci: reviewed.bestMove, had: expectedPoints(state.review.positions[retry.ply - 1], retry.color), phase: reviewed.phase });
    Object.assign(retry, { status: said.solved ? 'solved' : 'wrong', evaluation, said: said.parts, close: said.close });
    chessAudio?.play(said.solved ? 'success' : 'retry');
    renderAll({ list: false });
  } catch (error) { if (state.retry === retry) { toast(error.message, true); resetRetry(); } }
}

/* ---------- Variations ---------- */

function leaveVariation() {
  clearTimeout(scriptTimer);
  const ply = state.variation?.returnPly ?? state.ply;
  state.variation = null;
  goTo(ply, { animate: false });
}

function showLine(show) {
  stopPlayback();
  const ply = state.ply, rootPly = show.base === 'before' ? ply - 1 : ply, fen = state.game.positions[rootPly], chess = new Chess(fen);
  const moves = [], positions = [fen], known = state.review.positions[rootPly];
  for (const uci of show.line.slice(0, Math.max(1, show.upTo || 4))) {
    try { const move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' }); moves.push({ ...move }); positions.push(chess.fen()); } catch { break; }
  }
  if (!moves.length) return;
  const single = show.id === 'best' && moves.length === 1;
  state.variation = { rootPly, returnPly: ply, positions, moves, evaluations: positions.map((_, index) => (index === 0 || show.id === 'best' ? known : null)), index: 0, script: true, title: show.id === 'best' ? `Better was ${moves[0].san}` : show.label };
  renderAll({ list: false });
  const step = () => {
    const { variation } = state;
    if (!variation?.script) return;
    if (variation.index < variation.moves.length) {
      variation.index += 1;
      renderAll({ list: false, animate: true });
      scriptTimer = setTimeout(step, 950);
    } else { variation.script = false; void evaluateVariation(); renderAll({ list: false }); }
  };
  scriptTimer = setTimeout(step, single ? 250 : 450);
}

async function evaluateVariation() {
  const { variation } = state;
  if (!variation || variation.script) return;
  const { index } = variation, fen = variation.positions[index];
  if (variation.evaluations[index]) return;
  try {
    const evaluation = await live.evaluate(fen);
    if (!evaluation || variation.positions[index] !== fen) return;
    variation.evaluations[index] = evaluation;
    if (state.variation === variation && variation.index === index) { renderEvalBar(); board.setMarks(marksForBoard()); renderVariation(); }
  } catch (error) { if (state.variation === variation) toast(error.message, true); }
}

function onBoardMove(move) {
  if (state.retry) { void tryRetry(move); return; }
  stopPlayback();
  const fen = currentFen(), next = state.variation ? null : state.game.moves[state.ply];
  if (next && next.from === move.from && next.to === move.to && (next.promotion || undefined) === move.promotion) { goTo(state.ply + 1); return; }
  const chess = new Chess(fen), made = chess.move({ from: move.from, to: move.to, promotion: move.promotion || 'q' });
  if (!state.variation) state.variation = { rootPly: state.ply, returnPly: state.ply, positions: [fen], moves: [], evaluations: [state.review?.positions[state.ply] || null], index: 0 };
  const { variation } = state;
  variation.moves = [...variation.moves.slice(0, variation.index), { ...made }];
  variation.positions = [...variation.positions.slice(0, variation.index + 1), chess.fen()];
  variation.evaluations = [...variation.evaluations.slice(0, variation.index + 1), null];
  variation.index += 1;
  renderAll({ list: false, animate: true });
  void evaluateVariation();
}

/* ---------- Moving through the game ---------- */

function renderAll({ list = true, animate = false, speak = false } = {}) {
  state.hover = null;
  renderBoard(animate);
  renderCoach({ speak });
  renderGraphCard();
  if (list) renderMoves(); else markSelected();
}

function markSelected() {
  for (const node of $$('#move-list .move-button')) node.classList.toggle('selected', !state.variation && !state.retry && Number(node.dataset.ply) === state.ply);
  const selected = $('move-list').querySelector('.selected'), pane = $('pane-moves');
  if (selected && !pane.hidden) {
    const box = pane.getBoundingClientRect(), row = selected.getBoundingClientRect();
    if (row.top < box.top + 44 || row.bottom > box.bottom - 44) pane.scrollTop += row.top - box.top - box.height / 2;
  }
}

function goTo(ply, { animate = true, keepPlaying = false, speak = false } = {}) {
  if (!keepPlaying) stopPlayback();
  clearTimeout(scriptTimer);
  state.threats = false;
  if (state.variation) { state.variation.script = false; state.variation.index = Math.max(0, Math.min(state.variation.moves.length, ply)); } else {
    state.retry = null;
    state.ply = Math.max(0, Math.min(state.game.moves.length, ply));
  }
  renderAll({ list: false, animate, speak });
  if (state.variation) void evaluateVariation();
}

function stopPlayback() {
  clearTimeout(state.playing);
  state.playing = null;
  $('autoplay').querySelector('[data-icon]').innerHTML = iconSvg('play');
  $('autoplay').setAttribute('aria-label', 'Play moves');
  $('autoplay').setAttribute('aria-pressed', 'false');
}

function togglePlayback() {
  if (!hasGame() || state.retry) return;
  if (state.playing) { stopPlayback(); return; }
  const place = () => (state.variation ? [state.variation.index, state.variation.moves.length] : [state.ply, state.game.moves.length]);
  if (place()[0] >= place()[1]) goTo(0, { animate: false });
  $('autoplay').querySelector('[data-icon]').innerHTML = iconSvg('pause');
  $('autoplay').setAttribute('aria-label', 'Pause moves');
  $('autoplay').setAttribute('aria-pressed', 'true');
  const tick = () => {
    const [index, total] = place();
    if (index >= total) { stopPlayback(); return; }
    state.playing = setTimeout(tick, state.settings.autoplayDelay);
    goTo(index + 1, { keepPlaying: true });
  };
  state.playing = setTimeout(tick, 200);
}

/* ---------- Panels ---------- */

function renderGraphCard() {
  const positions = state.review?.positions || state.partial;
  hidden('graph-card', !hasGame() || !positions);
  if (hasGame() && positions) renderGraph($('eval-chart'), { game: state.game, positions, review: state.review, ply: state.variation ? state.variation.rootPly : state.ply, moments: state.moments });
}

function renderMoves() {
  renderMoveList($('move-list'), { game: state.game, review: state.review, ply: state.ply, variation: state.variation || state.retry, highlight: state.highlight, showClocks: state.settings.showClocks && state.game.hasClocks });
  text('opening-name', state.review ? state.review.summary.opening?.name : hasGame() ? 'Not reviewed yet' : '');
  text('game-result', hasGame() ? resultLabel(state.game.result) : '');
  text('analysis-depth', state.review ? `${state.review.engine?.name || 'Engine'}, ${state.review.quality} depth` : '');
  hidden('move-filter', !state.highlight);
  if (state.highlight) $('move-filter').replaceChildren(element('span', '', `Showing ${state.highlight.color ? `${SIDE[state.highlight.color]}: ` : ''}${LABELS[state.highlight.classification].label}`), button('text-button', 'Show all moves', { onClick: () => { state.highlight = null; renderMoves(); } }));
  markSelected();
}

function openingRecord() {
  const family = state.review?.summary.opening?.family;
  if (!family || !state.settings.playerNames.length) return null;
  const totals = { games: 0, wins: 0, draws: 0, losses: 0 };
  for (const record of state.games) {
    if (record.id === state.record?.id || record.review?.summary?.opening?.family !== family) continue;
    const color = playerColorIn({ headers: { White: record.white, Black: record.black } }, state.settings.playerNames);
    if (!color || !['1-0', '0-1', '1/2-1/2'].includes(record.result)) continue;
    totals.games += 1;
    if (record.result === '1/2-1/2') totals.draws += 1;
    else if ((record.result === '1-0') === (color === 'w')) totals.wins += 1;
    else totals.losses += 1;
  }
  return totals;
}

function renderSummary() {
  hidden('share-review', !state.review);
  if (!state.review) { renderEmptyReport($('summary-content'), hasGame()); return; }
  renderReport($('summary-content'), {
    game: state.game, review: state.review, moments: state.moments, colors: followedColors(), playerColor: state.playerColor,
    focus: state.playerColor ? state.settings.focus : state.side, openingRecord: openingRecord(), identityUnknown: !state.playerColor && !state.settings.playerNames.length && !isClassic(),
  });
}

function isClassic() { return Boolean(state.record?.sample) || (!state.record && hasGame()); }

function renderGame() {
  const { game } = state, event = game.headers.Event && game.headers.Event !== '?' ? game.headers.Event : '';
  text('game-title', hasGame() ? `${game.white} vs ${game.black}` : 'Your board is ready');
  const date = game.headers.Date && !game.headers.Date.includes('?') ? game.headers.Date.replaceAll('.', '-') : '';
  text('game-subtitle', hasGame() ? [event, date, game.timeControl?.speed ? game.timeControl.speed[0].toUpperCase() + game.timeControl.speed.slice(1) : '', resultLabel(game.result)].filter(Boolean).join(' · ') : 'Import a game to review it.');
  text('saved-status', !hasGame() ? '' : state.record ? 'Saved on this device' : 'Not saved');
  hidden('review-error', true);
  renderAll();
  renderSummary();
  document.title = hasGame() ? `${game.white} vs ${game.black} · Rookery` : 'Rookery';
}

function setPanel(panel) {
  state.panel = panel;
  for (const name of ['summary', 'moves']) { $(`tab-${name}`).setAttribute('aria-selected', String(name === panel)); hidden(`pane-${name}`, name !== panel); }
  if (panel === 'moves') markSelected();
}

function setView(view) {
  if (!VIEWS[view]) return;
  state.view = view;
  stopPlayback();
  document.body.dataset.view = view;
  for (const name of Object.keys(VIEWS)) hidden(`view-${name}`, name !== view);
  for (const node of $$('[data-view]')) {
    const active = node.dataset.view === view;
    node.classList.toggle('active', active);
    if (active) node.setAttribute('aria-current', 'page'); else node.removeAttribute('aria-current');
  }
  text('page-name', VIEWS[view]);
  if (view === 'insights') insights?.show(); else insights?.hide();
  if (view === 'practice') practice?.show(); else practice?.hide();
  if (view !== 'review') void refreshLibrary();
}

/* ---------- Who is the player? ---------- */

function namedSides() { return ['White', 'Black'].map((key) => state.game?.headers[key]).filter((name) => name && name !== '?'); }

function needsIdentity() {
  if (!hasGame() || isClassic() || state.playerColor || state.retry || state.variation || !state.settings.askIdentity || state.settings.playerNames.length) return false;
  const names = namedSides();
  return names.length === 2 && normalizePlayerName(names[0]) !== normalizePlayerName(names[1]);
}

async function chooseIdentity(color) {
  if (!color) { await changeSettings({ askIdentity: false }); toast('No problem. You can add your name in Preferences.'); renderCoach(); return; }
  const name = state.game.headers[color === 'w' ? 'White' : 'Black'].trim().slice(0, 100);
  await changeSettings({ playerNames: [...state.settings.playerNames, name].slice(-8) });
  toast(`Nice to meet you, ${name}. I’ll remember.`);
}

function applyIdentity({ orient = true } = {}) {
  state.playerColor = hasGame() ? playerColorIn(state.game, state.settings.playerNames) : null;
  if (orient) state.orientation = state.playerColor || state.settings.orientation;
  refreshMoments();
}

/* ---------- Reviewing ---------- */

function setProgress(progress) {
  text('progress-message', progress.completed ? `Position ${progress.completed} of ${progress.total}` : 'Waking up the chess engine…');
  text('progress-percent', `${progress.percent}%`);
  $('progress-fill').style.width = `${progress.percent}%`;
  $('review-progress').querySelector('[role=progressbar]').setAttribute('aria-valuenow', String(progress.percent));
}

function cancelAnalysis(announce = false) {
  if (!state.running) return;
  state.controller?.abort();
  Object.assign(state, { run: state.run + 1, running: false, controller: null, partial: null });
  renderCoach();
  renderGraphCard();
  if (announce) toast('Review stopped. Your game is still here.');
}

async function startReview() {
  if (state.running || !hasGame()) return;
  stopPlayback();
  Object.assign(state, { variation: null, retry: null, highlight: null });
  const { game } = state, token = ++state.run, controller = new AbortController(), quality = $('review-quality').value;
  Object.assign(state, { controller, running: true, partial: new Array(game.positions.length).fill(null) });
  hidden('review-error', true);
  setProgress({ completed: 0, percent: 0 });
  renderCoach();
  let painted = 0;
  try {
    const record = state.record || await saveGame(game, { sample: isClassicPgn(game.pgn) });
    if (token !== state.run) return;
    state.record = record;
    setUrl(record.id);
    text('saved-status', 'Saved on this device');
    const review = await analyzeGame(game, {
      quality, signal: controller.signal,
      onProgress: (progress) => {
        if (token !== state.run) return;
        setProgress(progress);
        if (Number.isInteger(progress.index)) state.partial[progress.index] = progress.evaluation;
        if (performance.now() - painted > 180) { painted = performance.now(); if (!state.review) { renderGraphCard(); renderEvalBar(); } }
      },
    });
    if (token !== state.run) return;
    state.review = review;
    let failure = null;
    try {
      const saved = await saveReview(record.id, review);
      if (token !== state.run) return;
      state.record = saved;
    } catch (error) { if (token !== state.run) return; failure = error; }
    Object.assign(state, { running: false, controller: null, partial: null, ply: 0 });
    refreshMoments();
    setPanel('summary');
    renderGame();
    chessAudio?.play('ready');
    say(`Your review is ready. ${gameStory(game, review, state.playerColor)}`);
    void refreshLibrary();
    if (failure) { text('review-error', `The review finished but could not be saved. ${failure.message}`); hidden('review-error', false); text('saved-status', 'Review not saved'); }
  } catch (error) {
    if (token !== state.run) return;
    Object.assign(state, { running: false, controller: null, partial: null });
    renderCoach();
    renderGraphCard();
    if (error.name !== 'AbortError') { text('review-error', `${error.message} You can try the review again.`); hidden('review-error', false); }
  }
}

/** Bring reviews from Rookery 1.x onto the new scale, using their saved evaluations. */
async function upgradeOldReviews() {
  let upgraded = 0;
  for (const record of state.games) {
    if (!record.review || !reviewNeedsRescoring(record.review)) continue;
    try {
      const game = parsePgn(record.pgn);
      if (!reviewIsUsable(record.review, game) || !canRescore(record.review)) continue;
      await saveReview(record.id, upgradeReview(record.review, game), { touch: false });
      upgraded += 1;
      await new Promise((resolve) => setTimeout(resolve, 30));
    } catch { /* The old review stays exactly as it was. */ }
  }
  if (!upgraded) return;
  await refreshLibrary();
  toast(`Updated the scores of ${upgraded} older review${upgraded === 1 ? '' : 's'} to the new, stricter scale.`);
}

/* ---------- Games and library ---------- */

const isClassicPgn = (pgn) => CLASSIC_GAMES.some((classic) => parsePgn(classic.pgn).pgn === pgn);

function setUrl(id) {
  const url = new URL(location.href);
  url.search = '';
  if (id) url.searchParams.set('game', id);
  history.replaceState(null, '', url);
}

function readReview(record, game) {
  if (!record?.review || !reviewIsUsable(record.review, game)) return null;
  if (!reviewNeedsRescoring(record.review)) return record.review;
  if (!canRescore(record.review)) return null;
  const review = upgradeReview(record.review, game);
  void saveReview(record.id, review, { touch: false }).catch(() => {});
  return review;
}

function loadParsedGame(game, record = null) {
  cancelAnalysis();
  stopPlayback();
  clearTimeout(scriptTimer);
  live?.cancel();
  Object.assign(state, { game, record, ply: 0, variation: null, retry: null, hover: null, threats: false, highlight: null, partial: null, side: 'both', review: readReview(record, game) });
  if (record?.review && !state.review) toast('This saved review needs to be run again. Your PGN is intact.');
  applyIdentity();
  setPanel(state.review ? 'summary' : 'moves');
  setView('review');
  renderGame();
}

function openClassic(id) {
  const classic = getClassic(id);
  if (!classic) return;
  loadParsedGame(parsePgn(classic.pgn));
  setUrl(null);
  cleanupScene.enter?.({ focus: false });
}

async function openRecord(id, ply = 0) {
  try {
    const record = await getGame(id);
    if (!record) throw new Error('That game is no longer in your library.');
    loadParsedGame(parsePgn(record.pgn), record);
    setUrl(id);
    if (ply > 0) visit(ply, { animate: false });
    cleanupScene.enter?.({ instant: true, focus: false });
  } catch (error) { toast(error.message, true); }
}

async function refreshLibrary() {
  try {
    state.games = await listGames();
    text('library-count', state.games.length);
    if (state.view === 'library') renderLibrary();
    void insights?.refresh(state.games);
    practice?.refresh(state.games, state.settings.playerNames);
  } catch (error) { toast(error.message, true); }
}

function renderLibrary() {
  const query = $('library-search').value.trim().toLowerCase(), grid = $('library-grid');
  const matches = (record) => [record.title, record.white, record.black, record.review?.summary?.opening?.name].join(' ').toLowerCase().includes(query);
  const games = state.games.filter(matches);
  grid.replaceChildren();
  for (const record of games) {
    const card = element('article', 'library-card'), body = element('div', 'library-card-body'), color = playerColorIn({ headers: { White: record.white, Black: record.black } }, state.settings.playerNames);
    const outcome = !color || record.result === '*' ? null : record.result === '1/2-1/2' ? 'draw' : (record.result === '1-0') === (color === 'w') ? 'win' : 'loss';
    const top = element('div', 'library-card-top');
    top.append(element('span', `outcome-tag ${outcome || ''}`, outcome ? { win: 'Won', draw: 'Drew', loss: 'Lost' }[outcome] : resultLabel(record.result)), element('time', '', new Date(record.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })));
    body.append(top, element('h3', '', `${record.white} vs ${record.black}`), element('p', 'library-opening', record.review?.summary?.opening?.name || (record.review ? '' : 'Not reviewed yet')));
    if (record.review) {
      const scores = element('div', 'library-scores');
      for (const [side, label] of [['white', 'White'], ['black', 'Black']]) {
        const cell = element('span');
        cell.append(element('small', '', label), element('strong', '', Number.isFinite(record.review.summary?.[side]?.accuracy) ? record.review.summary[side].accuracy.toFixed(1) : '–'));
        scores.append(cell);
      }
      body.append(scores);
    }
    const actions = element('div', 'library-card-actions');
    actions.append(button('button button-small', record.review ? 'Open review' : 'Open game', { data: { openGame: record.id } }), button('icon-button', '', { icon: 'trash', title: `Delete ${record.white} vs ${record.black}`, data: { deleteGame: record.id } }));
    body.append(actions);
    card.append(body);
    grid.append(card);
  }
  if (!games.length) {
    const empty = element('div', 'library-empty'), bird = element('span', 'empty-bird');
    bird.innerHTML = birdSvg('think');
    empty.append(bird, element('p', '', query ? 'No saved games match that search.' : 'Games you import are saved here. Import your first one to get started.'));
    grid.append(empty);
  }
  const classics = $('classics-grid');
  classics.replaceChildren(...CLASSIC_GAMES.filter((classic) => `${classic.title} ${classic.white} ${classic.black}`.toLowerCase().includes(query)).map((classic) => {
    const card = element('article', 'classic-card'), body = element('div');
    body.append(element('h3', '', classic.title), element('p', 'classic-players', `${classic.white} vs ${classic.black}, ${classic.year}`), element('p', '', classic.description), button('button button-small', 'Open game', { data: { classicId: classic.id } }));
    card.append(body);
    return card;
  }));
  if (!classics.children.length) classics.append(element('p', 'quiet-note', 'No famous games match that search.'));
}

/* ---------- Backup ---------- */

async function saveBackup() {
  try {
    const records = await listGames();
    if (!records.length) { text('backup-status', 'There are no games to back up yet.'); return; }
    const backup = makeBackup({ records, practice: await getPractice(), bookmarks: await getPlayerBookmarks(), playerNames: state.settings.playerNames });
    downloadBlob(new Blob([JSON.stringify(backup)], { type: 'application/json' }), `rookery-backup-${new Date().toLocaleDateString('en-CA')}.json`);
    text('backup-status', `Saved ${countOf(records.length, 'game')} to your downloads.`);
  } catch (error) { text('backup-status', error.message); }
}

const countOf = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;

async function restoreBackup(file) {
  const input = $('backup-file');
  input.disabled = true;
  $('backup-save').disabled = true;
  try {
    if (file.size > MAX_BACKUP_BYTES) throw new Error('That file is too large to be a Rookery backup.');
    const backup = readBackup(await file.text()), items = [];
    let unreadable = 0, reviewsLost = 0;
    for (const [index, entry] of backup.games.entries()) {
      text('backup-status', `Checking game ${index + 1} of ${backup.games.length}…`);
      // Give the page a moment between games so it stays responsive.
      await new Promise((resolve) => setTimeout(resolve));
      try {
        const item = unpackGame(entry);
        reviewsLost += Number(item.reviewLost);
        items.push(item);
      } catch { unreadable += 1; }
    }
    const { added, reviewed, kept } = await restoreGames(items, { practice: backup.practice, bookmarks: backup.bookmarks });
    const names = backup.playerNames.filter((name) => typeof name === 'string' && name.trim() && name.length <= 100).map((name) => name.trim()).slice(0, 8);
    if (names.length && !state.settings.playerNames.length) await changeSettings({ playerNames: names });
    await refreshLibrary();
    text('backup-status', [
      added ? `Added ${countOf(added, 'game')}.` : 'No new games to add.',
      reviewed ? `Added a review to ${countOf(reviewed, 'game')}.` : '',
      kept ? `${countOf(kept, 'game')} ${kept === 1 ? 'was' : 'were'} already here.` : '',
      reviewsLost ? `${countOf(reviewsLost, 'review')} could not be read, so ${reviewsLost === 1 ? 'that game needs' : 'those games need'} a new one.` : '',
      unreadable ? `${countOf(unreadable, 'game')} could not be read.` : '',
    ].filter(Boolean).join(' '));
  } catch (error) { text('backup-status', error.message); } finally {
    input.disabled = false;
    input.value = '';
    $('backup-save').disabled = false;
  }
}

function confirmAction(title, description, label) {
  const dialog = $('confirm-dialog');
  text('confirm-title', title);
  text('confirm-text', description);
  text('confirm-yes', label);
  return new Promise((resolve) => {
    let accepted = false;
    const yes = () => { accepted = true; dialog.close(); }, no = () => dialog.close();
    const close = () => { $('confirm-yes').removeEventListener('click', yes); $('confirm-no').removeEventListener('click', no); dialog.removeEventListener('close', close); resolve(accepted); };
    $('confirm-yes').addEventListener('click', yes);
    $('confirm-no').addEventListener('click', no);
    dialog.addEventListener('close', close);
    dialog.showModal();
    $('confirm-no').focus();
  });
}

async function removeGame(id) {
  if (!await confirmAction('Delete this game?', 'This removes the game and its review from this device. Export the PGN first if you want to keep a copy.', 'Delete game')) return;
  try {
    if (state.record?.id === id) { loadParsedGame(emptyGame()); setUrl(null); setView('library'); }
    await deleteGame(id);
    await refreshLibrary();
    toast('Game deleted.');
  } catch (error) { toast(error.message, true); }
}

function choosePromotion(color) {
  const dialog = $('promotion-dialog');
  return new Promise((resolve) => {
    let chosen = null;
    const close = () => { dialog.removeEventListener('close', close); resolve(chosen); };
    dialog.addEventListener('close', close);
    $('promotion-choices').replaceChildren(...['q', 'r', 'b', 'n'].map((type) => {
      const node = button('', '', { title: `Promote to ${PIECE_NAMES[type]}`, onClick: () => { chosen = type; dialog.close(); } });
      node.innerHTML = pieceSvg(type, color);
      return node;
    }));
    dialog.showModal();
  });
}

/* ---------- Settings, sound and voice ---------- */

function localVoice() { return globalThis.speechSynthesis?.getVoices().filter((item) => item.localService && /^en/i.test(item.lang)).sort((a, b) => Number(b.default) - Number(a.default))[0] || null; }
function say(words) {
  if (!state.settings?.voice || !globalThis.speechSynthesis || document.hidden) return;
  speechSynthesis.cancel();
  voice = localVoice();
  if (!voice) return;
  const speech = new SpeechSynthesisUtterance(words.replace(/([a-h])([1-8])/g, '$1 $2').replace(/O-O-O/g, 'castles long').replace(/O-O/g, 'castles').replace(/x/g, ' takes ').replace(/\b([KQRBN])(?=[a-h ])/g, (piece) => `${PIECE_NAMES[piece.toLowerCase()]} `).replace(/[+#]/g, ''));
  Object.assign(speech, { voice, lang: voice.lang, rate: 1.02, volume: Math.min(1, 0.35 + state.settings.soundVolume * 0.65) });
  speechSynthesis.speak(speech);
}

function applySettings() {
  const { settings } = state;
  if (!settings.animations) board?.clearMotion();
  if (!settings.sound) chessAudio?.stop();
  if (!settings.voice) globalThis.speechSynthesis?.cancel();
  music?.sync();
  document.body.classList.toggle('no-motion', !settings.animations);
  document.body.dataset.theme = settings.boardTheme;
  const values = { 'setting-focus': settings.focus, 'setting-soundtrack': settings.soundtrack, 'setting-arrows': settings.arrows, 'setting-autoplay': String(settings.autoplayDelay), 'setting-quality': settings.quality, 'review-quality': settings.quality, 'setting-music-volume': String(Math.round(settings.musicVolume * 100)), 'setting-sound-volume': String(Math.round(settings.soundVolume * 100)) };
  for (const [id, value] of Object.entries(values)) $(id).value = value;
  const checks = { 'setting-sound': 'sound', 'setting-music': 'music', 'setting-voice': 'voice', 'setting-labels': 'boardLabels', 'setting-clocks': 'showClocks', 'setting-animations': 'animations' };
  for (const [id, key] of Object.entries(checks)) $(id).checked = settings[key];
  text('music-volume-value', `${values['setting-music-volume']}%`);
  text('sound-volume-value', `${values['setting-sound-volume']}%`);
  if (document.activeElement !== $('setting-names')) $('setting-names').value = settings.playerNames.join('; ');
  for (const node of $$('#setting-theme button')) node.setAttribute('aria-checked', String(node.dataset.theme === settings.boardTheme));
  for (const [id, key, on, off, art] of [['music-toggle-main', 'music', 'Turn music off', 'Turn music on', ['note', 'note-off']], ['sound-toggle-main', 'sound', 'Turn move sounds off', 'Turn move sounds on', ['volume', 'volume-off']]]) {
    const node = $(id), active = settings[key];
    node.setAttribute('aria-pressed', String(active));
    node.setAttribute('aria-label', active ? on : off);
    node.title = active ? on : off;
    node.querySelector('.icon').innerHTML = iconSvg(active ? art[0] : art[1]);
  }
  for (const [id, key, name] of [['intro-music', 'music', 'Music'], ['intro-sound', 'sound', 'Sounds']]) { $(id).setAttribute('aria-pressed', String(settings[key])); text(id, `${name} ${settings[key] ? 'on' : 'off'}`); }
}

async function changeSettings(patch) {
  const before = { ...state.settings };
  const apply = () => {
    applySettings();
    if ('playerNames' in patch) applyIdentity({ orient: true });
    if ('focus' in patch) refreshMoments();
    if (state.game) { renderAll(); renderSummary(); }
  };
  state.settings = { ...state.settings, ...patch };
  apply();
  if (patch.sound === true || 'soundVolume' in patch) chessAudio?.preview();
  if (patch.music === true || 'soundtrack' in patch) music?.unlock();
  if (patch.voice === true) say('Hello, I’m Pip.');
  try {
    await setSettings(patch);
    if ('playerNames' in patch) practice?.refresh(state.games, state.settings.playerNames);
  } catch (error) { state.settings = before; apply(); toast(error.message, true); }
}

/* ---------- Import, export, share ---------- */

function validateImport() {
  const { value } = $('pgn-input'), status = $('pgn-status');
  status.className = 'field-status';
  $('import-submit').disabled = true;
  if (!value.trim()) { status.textContent = 'One standard game at a time.'; return null; }
  try {
    const game = parsePgn(value);
    status.textContent = `${game.white} vs ${game.black}, ${Math.ceil(game.moves.length / 2)} moves, ${resultLabel(game.result)}${game.hasClocks ? ', with clock times' : ''}`;
    status.classList.add('valid');
    $('import-submit').disabled = false;
    return game;
  } catch (error) { status.textContent = error.message; status.classList.add('error'); return null; }
}

async function openImport() {
  try { $('pgn-input').value = await getDraft(); } catch (error) { toast(error.message, true); }
  validateImport();
  $('import-dialog').showModal();
  $('pgn-input').focus();
}

async function importGame(event) {
  event.preventDefault();
  clearTimeout(inputTimer);
  const game = validateImport();
  if (!game) return;
  $('import-submit').disabled = true;
  try {
    const record = await saveGame(game, { sample: isClassicPgn(game.pgn) });
    await setDraft('');
    $('import-dialog').close();
    loadParsedGame(game, record);
    setUrl(record.id);
    void refreshLibrary();
    if (state.review) toast('This game already had a review, so I opened it.');
    else void startReview();
  } catch (error) { text('pgn-status', error.message); $('pgn-status').className = 'field-status error'; $('import-submit').disabled = false; }
}

function exportGame(annotated) {
  if (!hasGame()) return;
  try {
    const pgn = annotated && state.review ? annotatedPgn(state.game, state.review) : state.game.pgn;
    downloadBlob(new Blob([pgn], { type: 'application/x-chess-pgn;charset=utf-8' }), fileName(state.game, annotated ? 'review.pgn' : 'pgn'));
    toast(annotated ? 'Annotated PGN saved.' : 'PGN saved.');
  } catch (error) { toast(`The PGN could not be exported: ${error.message}`, true); }
}

async function openShare() {
  if (!state.review) return;
  $('share-dialog').showModal();
  await drawShareCard($('share-card'), { game: state.game, review: state.review });
}

/* ---------- Wiring ---------- */

function bindEvents() {
  const on = (id, type, listener) => $(id).addEventListener(type, listener);
  for (const node of $$('[data-view]')) node.addEventListener('click', () => { setView(node.dataset.view); scrollToTop(); });
  for (const node of $$('[data-close-dialog]')) node.addEventListener('click', () => node.closest('dialog').close());
  for (const id of ['new-game', 'empty-import']) on(id, 'click', () => void openImport());
  on('empty-library', 'click', () => { $('library-search').value = ''; setView('library'); cleanupScene.enter?.({ focus: false }); });
  on('classics-grid', 'click', (event) => { const node = event.target.closest('[data-classic-id]'); if (node) openClassic(node.dataset.classicId); });
  for (const id of ['intro-music', 'music-toggle-main']) on(id, 'click', () => void changeSettings({ music: !state.settings.music }));
  for (const id of ['intro-sound', 'sound-toggle-main']) on(id, 'click', () => void changeSettings({ sound: !state.settings.sound }));
  for (const id of ['settings-button', 'settings-button-mobile']) on(id, 'click', () => $('settings-dialog').showModal());

  on('identity-white', 'click', () => void chooseIdentity('w'));
  on('identity-black', 'click', () => void chooseIdentity('b'));
  on('identity-neither', 'click', () => void chooseIdentity(null));
  on('analyze-game', 'click', () => void startReview());
  on('rerun-review', 'click', () => void startReview());
  on('cancel-review', 'click', () => cancelAnalysis(true));
  on('previous-moment', 'click', () => goToMoment(-1));
  on('next-moment', 'click', () => goToMoment(1));

  on('first-move', 'click', () => goTo(0, { animate: false }));
  on('last-move', 'click', () => goTo(Infinity, { animate: false }));
  on('previous-move', 'click', () => goTo((state.variation ? state.variation.index : state.ply) - 1));
  on('next-move', 'click', () => goTo((state.variation ? state.variation.index : state.ply) + 1));
  on('autoplay', 'click', togglePlayback);
  on('flip-board', 'click', flipBoard);
  on('toggle-arrows', 'click', toggleArrows);
  on('toggle-threats', 'click', toggleThreats);

  on('move-list', 'click', (event) => { const node = event.target.closest('[data-ply]'); if (node) { state.variation = null; state.retry = null; goTo(Number(node.dataset.ply), { speak: true }); } });
  on('eval-chart', 'click', (event) => { const node = event.target.closest('[data-ply]'); if (node) { state.variation = null; state.retry = null; goTo(Number(node.dataset.ply), { animate: false }); } });
  on('eval-chart', 'keydown', (event) => { const node = event.target.closest('[data-ply]'); if (node && ['Enter', ' '].includes(event.key)) { event.preventDefault(); goTo(Number(node.dataset.ply), { animate: false }); } });
  on('summary-content', 'click', (event) => {
    const focus = event.target.closest('[data-focus]'), count = event.target.closest('[data-count-class]'), ply = event.target.closest('[data-ply]');
    if (focus) {
      if (state.playerColor) void changeSettings({ focus: focus.dataset.focus });
      else { state.side = focus.dataset.focus; refreshMoments(); renderAll({ list: false }); renderSummary(); }
    } else if (count) {
      state.highlight = { classification: count.dataset.countClass, color: count.dataset.countColor };
      setPanel('moves');
      renderMoves();
      const first = state.review.moves.find((move) => move.classification === state.highlight.classification && move.color === state.highlight.color);
      if (first) visit(first.ply);
    } else if (ply) visit(Number(ply.dataset.ply));
  });
  for (const node of $$('[data-panel]')) node.addEventListener('click', () => setPanel(node.dataset.panel));

  on('export-pgn', 'click', () => exportGame(false));
  on('share-review', 'click', () => void openShare());
  on('share-pgn', 'click', () => exportGame(true));
  on('share-image', 'click', () => $('share-card').toBlob((blob) => { if (blob) { downloadBlob(blob, fileName(state.game, 'png')); toast('Image saved.'); } else toast('The image could not be made.', true); }, 'image/png'));
  on('share-text', 'click', async () => { try { await navigator.clipboard.writeText(reviewText(state.game, state.review)); toast('Summary copied.'); } catch { toast('The browser blocked copying. Try the annotated PGN instead.', true); } });

  on('import-form', 'submit', (event) => void importGame(event));
  on('pgn-input', 'input', () => { clearTimeout(inputTimer); $('import-submit').disabled = true; inputTimer = setTimeout(() => { validateImport(); void setDraft($('pgn-input').value).catch((error) => toast(error.message, true)); }, 220); });
  on('pgn-file', 'change', async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      if (file.size > 150 * 1024) throw new Error('Choose one PGN smaller than 150 KB.');
      $('pgn-input').value = await file.text();
      validateImport();
      await setDraft($('pgn-input').value);
    } catch (error) { text('pgn-status', error.message); $('pgn-status').className = 'field-status error'; } finally { event.target.value = ''; }
  });

  on('library-search', 'input', renderLibrary);
  on('library-grid', 'click', (event) => { const open = event.target.closest('[data-open-game]'), remove = event.target.closest('[data-delete-game]'); if (open) void openRecord(open.dataset.openGame); if (remove) void removeGame(remove.dataset.deleteGame); });

  for (const [id, key] of [['setting-sound', 'sound'], ['setting-music', 'music'], ['setting-voice', 'voice'], ['setting-labels', 'boardLabels'], ['setting-clocks', 'showClocks'], ['setting-animations', 'animations']]) on(id, 'change', (event) => void changeSettings({ [key]: event.target.checked }));
  for (const [id, key] of [['setting-focus', 'focus'], ['setting-soundtrack', 'soundtrack'], ['setting-arrows', 'arrows'], ['setting-quality', 'quality']]) on(id, 'change', (event) => void changeSettings({ [key]: event.target.value }));
  on('setting-autoplay', 'change', (event) => void changeSettings({ autoplayDelay: Number(event.target.value) }));
  on('setting-names', 'change', (event) => {
    const seen = new Set(), names = event.target.value.split(';').map((name) => name.trim().slice(0, 100)).filter((name) => name && !seen.has(normalizePlayerName(name)) && seen.add(normalizePlayerName(name))).slice(0, 8);
    void changeSettings({ playerNames: names });
  });
  on('setting-music-volume', 'input', (event) => { volumePreview = Number(event.target.value) / 100; text('music-volume-value', `${event.target.value}%`); music?.sync(); });
  on('setting-music-volume', 'change', (event) => { volumePreview = null; void changeSettings({ musicVolume: Number(event.target.value) / 100 }); });
  on('setting-sound-volume', 'input', (event) => { soundPreview = Number(event.target.value) / 100; text('sound-volume-value', `${event.target.value}%`); });
  on('setting-sound-volume', 'change', (event) => { soundPreview = null; void changeSettings({ soundVolume: Number(event.target.value) / 100 }); });
  on('backup-save', 'click', () => void saveBackup());
  on('backup-file', 'change', (event) => { const [file] = event.target.files; if (file) void restoreBackup(file); });
  on('clear-library', 'click', async () => {
    if (!await confirmAction('Clear your saved library?', 'Every saved game, review and practice result on this device will be deleted. This cannot be undone. Your preferences stay.', 'Clear library')) return;
    try { await clearGames(); loadParsedGame(emptyGame()); setUrl(null); await refreshLibrary(); toast('Your library is empty.'); } catch (error) { toast(error.message, true); }
  });

  document.addEventListener('keydown', onKey);
  document.addEventListener('pointerdown', unlockMusic);
  document.addEventListener('visibilitychange', onVisibility);
  addEventListener('pagehide', cleanUp);
}

function flipBoard() {
  state.orientation = state.orientation === 'w' ? 'b' : 'w';
  if (!state.playerColor) void changeSettings({ orientation: state.orientation });
  else renderBoard();
}
function toggleArrows() {
  if (state.settings.arrows === 'none') { state.arrows = true; void changeSettings({ arrows: 'both' }); return; }
  state.arrows = !state.arrows;
  renderBoard();
}
function toggleThreats() {
  if (!hasGame()) return;
  state.threats = !state.threats;
  renderBoard();
  if (!state.threats) { renderCoach(); return; }
  const { notes } = threatsAgainst(currentFen()), turn = currentFen().split(' ')[1], foe = SIDE[turn === 'w' ? 'b' : 'w'];
  coach({ mood: notes.length ? 'think' : 'idle', title: notes.length ? `What ${foe} threatens` : 'No immediate threat', parts: notes.length ? `If ${SIDE[turn]} did nothing, ${foe} could play ${notes.join(', or ')}.` : `${foe} has no capture or checkmate ready to go here.`, actions: [{ id: 'hide-threats', label: 'Hide threats', run: toggleThreats }] });
}

function scrollToTop() { const shell = document.querySelector('.app-shell'); if (document.body.classList.contains('world-entered')) scrollTo({ top: shell.offsetTop, behavior: 'instant' }); }

function onKey(event) {
  if (event.isTrusted && state.settings.music) music?.unlock();
  if (event.ctrlKey || event.metaKey || event.altKey || event.target.closest?.('input,textarea,select,[contenteditable]') || document.querySelector('dialog[open]') || state.view !== 'review') return;
  if (!document.body.classList.contains('world-entered') && !event.target.closest?.('.app-shell')) return;
  const index = state.variation ? state.variation.index : state.ply, onControl = event.target.closest?.('button,a,[role=button],[role=tab]');
  const reviewed = reviewedMove(), key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  const run = {
    ArrowRight: () => !state.retry && goTo(index + 1), ArrowLeft: () => !state.retry && goTo(index - 1), ArrowDown: () => goToMoment(1), ArrowUp: () => goToMoment(-1),
    Home: () => goTo(0, { animate: false }), End: () => goTo(Infinity, { animate: false }), f: flipBoard, a: toggleArrows, t: toggleThreats,
    r: () => reviewed && RETRYABLE.has(reviewed.classification) && reviewed.points > 0 && startRetry(state.ply),
    b: () => { const show = reviewed && explain(state.ply).shows.find((item) => item.id === 'best'); if (show) showLine(show); },
    Escape: () => { if (state.variation) leaveVariation(); else if (state.retry) visit(state.retry.ply, { animate: false }); },
  }[key];
  if (key === ' ' && !onControl) { event.preventDefault(); togglePlayback(); return; }
  if (!run || !hasGame()) return;
  event.preventDefault();
  run();
}

function unlockMusic(event) { if (event.isTrusted && state.settings.music) music?.unlock(); }
function onVisibility() { if (document.hidden) { stopPlayback(); chessAudio?.stop(); globalThis.speechSynthesis?.cancel(); } music?.sync(); }
function cleanUp() {
  state.controller?.abort();
  stopPlayback();
  clearTimeout(scriptTimer);
  clearTimeout(inputTimer);
  clearTimeout(storageTimer);
  clearToast();
  cleanupScene();
  board?.destroy();
  live?.destroy();
  practice?.destroy();
  insights?.destroy();
  unsubscribe();
  chessAudio?.destroy();
  music?.destroy();
  globalThis.speechSynthesis?.cancel();
}

function buildStaticContent() {
  $('setting-theme').replaceChildren(...Object.entries(THEMES).map(([key, name]) => {
    const node = button('theme-swatch', '', { title: name, data: { theme: key }, onClick: () => void changeSettings({ boardTheme: key }) });
    node.setAttribute('role', 'radio');
    node.append(...Array.from({ length: 4 }, () => element('i')));
    return node;
  }));
  const meanings = { brilliant: 'A sound sacrifice that is also the best move.', great: 'The only move that keeps or turns the game.', tricky: 'Not quite best, but it sets a real problem.', best: 'The engine’s first choice.', excellent: 'Gives up less than 2% winning chance.', good: 'Gives up 2 to 5%.', book: 'A known opening move.', forced: 'The only legal move.', inaccuracy: 'Gives up 5 to 10%.', mistake: 'Gives up 10% or more.', miss: 'Lets the opponent’s mistake go unpunished.', blunder: 'Gives up 20% or more, usually by losing material or allowing mate.' };
  $('guide-labels').replaceChildren(...Object.entries(meanings).map(([key, meaning]) => {
    const row = element('div'), term = element('dt');
    term.append(badge(key), document.createTextNode(LABELS[key].label));
    row.append(term, element('dd', '', meaning));
    return row;
  }));
  text('scoring-explanation', 'Accuracy comes from the average amount each move gave away, measured in hundredths of a pawn and capped so one disaster does not decide everything. The curve was fitted to 264 public results that Chess.com had scored. In testing it landed within about 3 points of Chess.com’s number on average, and within 8 points nine times out of ten. Chess.com does not publish its own formula, so the two will not match exactly.');
  text('rating-explanation', 'If the PGN includes ratings, the estimate starts from the player’s rating and moves up or down depending on how this game compares with what players of that level usually score. One game is a small sample, so treat it as a mood, not a measurement.');
  const links = [];
  const link = (label, href) => { const node = element('a', '', label); node.href = href; node.target = '_blank'; node.rel = 'noopener noreferrer'; links.push(node); };
  if (PUBLISHER.source) { link('Privacy policy', `${PUBLISHER.source}/blob/main/PRIVACY.md`); link('Source code', PUBLISHER.source); link('Report a problem', `${PUBLISHER.source}/issues`); }
  if (PUBLISHER.email) link(`Email ${PUBLISHER.email}`, `mailto:${PUBLISHER.email}`);
  $('help-links').replaceChildren(...links);
  hidden('help-links', !links.length);
  if (PUBLISHER.author) text('copyright', `Copyright 2026 ${PUBLISHER.author}.`);
  const voices = globalThis.speechSynthesis;
  const checkVoice = () => { const available = Boolean(localVoice()); $('setting-voice').disabled = !available; text('voice-note', available ? 'Uses a voice installed on this computer.' : 'No voice is installed on this computer.'); };
  checkVoice();
  voices?.addEventListener?.('voiceschanged', checkVoice);
}

async function init() {
  decorate();
  state.settings = await getSettings();
  await loadOpenings();
  state.game = emptyGame();
  live = createLiveEngine();
  chessAudio = createChessAudio({ isEnabled: () => Boolean(state.settings.sound), getVolume: () => soundPreview ?? state.settings.soundVolume, onSound: (seconds) => music?.duck(seconds) });
  music = createMusic({ isEnabled: () => Boolean(state.settings.music), getVolume: () => volumePreview ?? state.settings.musicVolume, getTrack: () => state.settings.soundtrack, onError: (message) => toast(message, true) });
  board = createBoard({ board: $('board'), arrows: $('board-arrows'), effect: $('board-effect'), promotion: choosePromotion, onMove: onBoardMove });
  insights = mountInsights({ root: $('view-insights'), onOpenGame: (id, ply) => openRecord(id, Number.isInteger(ply) ? ply : 0), onImport: () => void openImport(), onToast: toast, getPlayerNames: () => state.settings.playerNames });
  practice = mountPractice({
    root: $('view-practice'), live, promotion: choosePromotion, getSettings: () => state.settings, onOpenGame: openRecord, onImport: () => void openImport(),
    onSound: (kind, move) => (move ? chessAudio?.playMove(move) : chessAudio?.play(kind)),
    onCount: (due) => { text('practice-count', due > 99 ? '99+' : due); hidden('practice-count', !due); },
  });
  buildStaticContent();
  applySettings();
  bindEvents();

  const params = new URLSearchParams(location.search), id = params.get('game'), arriving = params.get('analyze') === '1';
  let record = null;
  if (id) { try { record = await getGame(id); if (!record) toast('That game was deleted. You can import it again.', true); } catch (error) { toast(error.message, true); } }
  if (record) {
    try { loadParsedGame(parsePgn(record.pgn), record); } catch (error) { toast(`Could not reopen the game: ${error.message}`, true); loadParsedGame(emptyGame()); setUrl(null); }
  } else { loadParsedGame(emptyGame()); if (id) setUrl(null); }
  cleanupScene = mountWorld({ arrival: Boolean(record && arriving), onSceneChange: (scene) => { document.body.dataset.musicScene = scene; music.setScene(scene); }, onEnter: ({ trusted }) => { if (trusted) chessAudio?.preview(); } });
  if (params.get('view') in VIEWS && params.get('view') !== 'review') { setView(params.get('view')); cleanupScene.enter?.({ instant: true, focus: false }); }
  await refreshLibrary();
  unsubscribe = subscribe((changes) => { if (Object.keys(changes).every((key) => key === 'rookery.draft' || key.startsWith('rookery.setting.'))) return; clearTimeout(storageTimer); storageTimer = setTimeout(() => void refreshLibrary(), 120); });
  if (record && arriving) { setUrl(record.id); if (!state.review) void startReview(); }
  window.ROOKERY_READY = true;
  void upgradeOldReviews();
}

init().catch((error) => {
  const node = $('boot-error');
  node.hidden = false;
  node.textContent = `Rookery couldn’t open: ${error.message}. Reload the page and try again.`;
  console.error(error);
});

