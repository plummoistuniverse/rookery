import { evaluationBalance, evaluationLabel, moveLabel, moveNumber } from './lib/board-data.js';
import { SIDE } from './lib/coach.js';
import { lessonsFor } from './lib/story.js';
import { badge, button, element, icon, LABELS, resultLabel, spentLabel } from './ui.js';
import { pieceSvg } from './art.js';

const NS = 'http://www.w3.org/2000/svg';
const ORDER = ['brilliant', 'great', 'tricky', 'best', 'excellent', 'good', 'book', 'forced', 'inaccuracy', 'mistake', 'miss', 'blunder'];
const shape = (name, attributes, parent) => {
  const node = document.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  parent?.append(node);
  return node;
};

/** Evaluation graph. White's share fills from the bottom; dots mark key moments. */
export function renderGraph(host, { game, positions, review, ply, moments = [] }) {
  const width = 600, height = 96, count = positions.length;
  const x = (index) => (count > 1 ? index / (count - 1) * width : 0);
  const known = positions.map((evaluation, index) => (evaluation ? { index, x: x(index), y: (1 - evaluationBalance(evaluation)) * height } : null)).filter(Boolean);
  const svg = shape('svg', { viewBox: `0 0 ${width} ${height}`, preserveAspectRatio: 'none', role: 'group', 'aria-label': 'Evaluation graph from White’s side. Choose a point to visit that move.' });
  shape('rect', { x: 0, y: 0, width, height, class: 'graph-black' }, svg);
  if (known.length) {
    // Step the outline so the graph sits on the same pixel grid as the art.
    let line = `M${known[0].x.toFixed(1)} ${known[0].y.toFixed(1)}`;
    for (const point of known.slice(1)) line += ` L${point.x.toFixed(1)} ${point.y.toFixed(1)}`;
    shape('path', { d: `${line} L${known.at(-1).x.toFixed(1)} ${height} L${known[0].x.toFixed(1)} ${height} Z`, class: 'graph-white' }, svg);
    shape('path', { d: line, class: 'graph-line' }, svg);
  }
  shape('line', { x1: 0, x2: width, y1: height / 2, y2: height / 2, class: 'graph-middle' }, svg);
  const wrap = element('div', 'graph-inner');
  wrap.append(svg);
  if (review) {
    const cursor = element('i', 'graph-cursor');
    cursor.style.left = `${x(ply) / width * 100}%`;
    wrap.append(cursor);
    const step = width / Math.max(1, count - 1);
    positions.forEach((evaluation, index) => {
      const hit = shape('rect', { x: Math.max(0, x(index) - step / 2), y: 0, width: Math.max(2, step), height, class: 'graph-hit', role: 'button', tabindex: index === ply ? 0 : -1, 'data-ply': index }, svg);
      const label = `${index ? moveLabel(game.moves[index - 1]) : 'Start'}, ${evaluationLabel(evaluation)}`;
      hit.setAttribute('aria-label', label);
      shape('title', {}, hit).textContent = label;
    });
    for (const moment of moments) {
      const evaluation = positions[moment.ply], dot = element('i', 'graph-dot');
      dot.dataset.classification = moment.classification;
      dot.style.left = `${Math.max(1, Math.min(99, x(moment.ply) / width * 100))}%`;
      dot.style.top = `${Math.max(9, Math.min(91, (1 - evaluationBalance(evaluation)) * 100))}%`;
      wrap.append(dot);
    }
  }
  host.replaceChildren(wrap);
}

function heading(text, note) {
  const node = element('div', 'report-heading');
  node.append(element('h3', '', text));
  if (note) node.append(element('span', '', note));
  return node;
}

function scoreboard({ game, review, playerColor }) {
  const table = element('div', 'scoreboard'), { white, black } = review.summary;
  const names = element('div', 'score-row score-names');
  for (const [side, name, color] of [[white, game.white, 'w'], [black, game.black, 'b']]) {
    const cell = element('div', 'score-player');
    const avatar = element('span', 'score-avatar');
    avatar.innerHTML = pieceSvg('k', color);
    cell.append(avatar, element('strong', '', name));
    if (playerColor === color) cell.append(element('span', 'you-tag', 'You'));
    names.append(cell);
    if (color === 'w') names.append(element('span', 'score-result', resultLabel(game.result)));
    void side;
  }
  const row = (label, left, right, className = '', title = '') => {
    const node = element('div', `score-row ${className}`.trim());
    node.append(left, element('span', 'score-label', label), right);
    if (title) node.title = title;
    return node;
  };
  const number = (value, className) => element('strong', className, value);
  const accuracy = row('Accuracy', number(Number.isFinite(white.accuracy) ? white.accuracy.toFixed(1) : '–', 'score-accuracy'), number(Number.isFinite(black.accuracy) ? black.accuracy.toFixed(1) : '–', 'score-accuracy'), 'score-main', 'How close each player’s moves were to the engine’s best');
  const ratingCell = ({ performance }) => {
    const cell = element('div', 'score-rating');
    cell.append(element('strong', '', Number.isFinite(performance?.estimate) ? String(performance.estimate) : '–'));
    if (Number.isFinite(performance?.estimate)) cell.append(element('small', '', `${performance.low}–${performance.high}`));
    cell.title = performance?.note || '';
    return cell;
  };
  table.append(names, accuracy, row('Game rating', ratingCell(white), ratingCell(black), 'score-main'));
  return table;
}

function countsTable({ review }) {
  const table = element('div', 'counts-table');
  for (const key of ORDER) {
    const white = review.summary.white.counts[key] || 0, black = review.summary.black.counts[key] || 0;
    if (!white && !black && ['tricky', 'forced', 'brilliant'].includes(key)) continue;
    const row = element('div', 'count-row');
    row.dataset.classification = key;
    const middle = element('span', 'count-label');
    middle.append(badge(key), element('span', '', LABELS[key].label));
    const cell = (value, color) => {
      const node = button(`count-value${value ? '' : ' is-zero'}`, String(value), { data: { countClass: key, countColor: color } });
      node.disabled = !value;
      node.setAttribute('aria-label', `${SIDE[color]}: ${value} ${LABELS[key].label}${value ? '. Show them' : ''}`);
      return node;
    };
    row.append(cell(white, 'w'), middle, cell(black, 'b'));
    table.append(row);
  }
  return table;
}

function phaseTable({ review }) {
  const table = element('div', 'phase-table');
  for (const [key, label] of [['opening', 'Opening'], ['middlegame', 'Middlegame'], ['endgame', 'Endgame']]) {
    const row = element('div', 'phase-row');
    const cell = (phase) => {
      const node = element('span', 'phase-cell');
      if (!phase?.count) { node.append(element('span', 'phase-none', '–')); node.title = 'Not reached'; return node; }
      node.append(badge(phase.classification), element('span', '', `${Math.round(phase.accuracy)}%`));
      node.title = `${phase.count} moves at ${phase.accuracy.toFixed(1)}% accuracy`;
      return node;
    };
    row.append(cell(review.summary.white.phases[key]), element('span', 'score-label', label), cell(review.summary.black.phases[key]));
    table.append(row);
  }
  return table;
}

function timeChart({ review }) {
  const timed = review.moves.filter((move) => Number.isFinite(move.spent));
  if (timed.length < 8) return null;
  const section = element('section', 'report-section'), longest = Math.max(...timed.map((move) => move.spent));
  section.append(heading('Time per move', `Longest: ${spentLabel(longest)}`));
  const chart = element('div', 'time-chart');
  chart.setAttribute('role', 'group');
  chart.setAttribute('aria-label', 'Time spent on each move. White above, Black below.');
  for (const move of review.moves) {
    const node = button(`time-bar ${move.color === 'w' ? 'white' : 'black'}`, '', { data: { ply: move.ply } });
    node.style.setProperty('--time', String(Number.isFinite(move.spent) ? Math.max(0.03, Math.sqrt(move.spent / Math.max(1, longest))) : 0));
    if (['mistake', 'miss', 'blunder'].includes(move.classification)) node.dataset.classification = move.classification;
    node.title = `${moveNumber({ ply: move.ply })}${move.color === 'w' ? '.' : '…'} ${move.san}: ${spentLabel(move.spent) || 'no clock'}`;
    node.setAttribute('aria-label', node.title);
    chart.append(node);
  }
  section.append(chart, element('p', 'report-note', 'White above, Black below. Coloured bars are serious errors.'));
  return section;
}

/** The full report shown when a review finishes. */
export function renderReport(host, context) {
  const { game, review, moments, colors, playerColor, openingRecord, identityUnknown } = context;
  const fragment = document.createDocumentFragment();
  fragment.append(scoreboard(context));
  if (review.rescored) fragment.append(element('p', 'report-note', 'This older review was re-scored with Rookery 2’s new scale. Review it again for deeper alternatives.'));
  fragment.append(countsTable(context));

  const focus = element('div', 'focus-switch');
  focus.setAttribute('role', 'group');
  focus.setAttribute('aria-label', 'Whose key moments to follow');
  const options = playerColor ? [['you', 'You'], ['opponent', 'Opponent'], ['both', 'Both']] : [['w', 'White'], ['b', 'Black'], ['both', 'Both']];
  for (const [value, label] of options) {
    const node = button('', label, { data: { focus: value } });
    node.setAttribute('aria-pressed', String(context.focus === value));
    focus.append(node);
  }
  const momentSection = element('section', 'report-section');
  const momentHeading = heading('Key moments');
  momentHeading.append(focus);
  momentSection.append(momentHeading);
  const list = element('div', 'moment-list');
  for (const moment of moments) {
    const move = game.moves[moment.ply - 1], node = button('moment-button', '', { data: { ply: moment.ply, classification: moment.classification } });
    const note = moment.kind === 'opening' ? 'End of the known opening' : moment.kind === 'finish' ? 'How it ended' : LABELS[moment.classification].label;
    node.append(badge(moment.classification), element('strong', '', moveLabel(move)), element('span', '', note));
    list.append(node);
  }
  if (!moments.length) list.append(element('p', 'report-note', 'No big swings for this side. That is a good sign.'));
  momentSection.append(list);
  fragment.append(momentSection);

  const phases = element('section', 'report-section');
  phases.append(heading('Phase by phase'), phaseTable(context));
  fragment.append(phases);

  const lessons = lessonsFor(game, review, colors);
  if (lessons.length) {
    const section = element('section', 'report-section');
    section.append(heading('Worth working on', colors.length === 1 ? (playerColor === colors[0] ? 'From your moves' : `From ${SIDE[colors[0]]}’s moves`) : 'From both sides'));
    for (const lesson of lessons) {
      const card = element('article', 'lesson');
      card.append(element('strong', '', lesson.label), element('p', '', lesson.advice));
      const links = element('div', 'lesson-links');
      for (const ply of lesson.plies.slice(0, 4)) links.append(button('text-button', moveLabel(game.moves[ply - 1]), { data: { ply } }));
      card.append(links);
      section.append(card);
    }
    fragment.append(section);
  }

  const opening = review.summary.opening;
  if (opening && !opening.custom) {
    const section = element('section', 'report-section');
    section.append(heading('Opening', opening.eco || ''));
    section.append(element('strong', 'opening-title', opening.name));
    const facts = [opening.bookPlies ? `Both players followed known moves through move ${Math.ceil(opening.bookPlies / 2)}.` : 'This game left known openings right away.'];
    if (openingRecord?.games) facts.push(`In your other reviewed games with the ${opening.family}: ${openingRecord.wins} won, ${openingRecord.draws} drawn, ${openingRecord.losses} lost.`);
    section.append(element('p', '', facts.join(' ')));
    fragment.append(section);
  }
  const time = timeChart(context);
  if (time) fragment.append(time);
  if (identityUnknown) fragment.append(element('p', 'report-note', 'Tell Rookery your player name in Preferences to focus reviews on your moves.'));
  fragment.append(element('p', 'report-note report-honesty', 'Accuracy and game rating are Rookery’s own estimates, not official scores.'));
  host.replaceChildren(fragment);
}

export function renderEmptyReport(host, loaded) {
  const node = element('div', 'summary-empty');
  node.append(icon('chart'), element('p', '', loaded ? 'Run the review to see accuracy, key moments and what to work on.' : 'Import a game to see its report here.'));
  host.replaceChildren(node);
}

export function renderMoveList(host, { game, review, ply, variation, highlight, showClocks }) {
  const fragment = document.createDocumentFragment();
  let row = null, previousNumber = null;
  for (const move of game.moves) {
    const number = moveNumber(move), reviewed = review?.moves[move.ply - 1];
    if (!row || number !== previousNumber || move.color === 'w') {
      row = element('div', 'move-row');
      row.append(element('span', 'move-number', `${number}.`));
      if (move.color === 'b') row.append(element('span', 'move-placeholder', '…'));
      fragment.append(row);
      previousNumber = number;
    }
    const node = button('move-button', '', { data: { ply: move.ply } });
    if (reviewed) { node.dataset.classification = reviewed.classification; node.append(badge(reviewed.classification, 'badge move-class')); }
    node.append(element('span', 'move-san', move.san));
    if (showClocks && Number.isFinite(move.spent)) node.append(element('small', 'move-time', spentLabel(move.spent)));
    node.classList.toggle('selected', !variation && move.ply === ply);
    if (highlight) node.classList.toggle('dimmed', !(reviewed?.classification === highlight.classification && (!highlight.color || highlight.color === move.color)));
    node.setAttribute('aria-label', `${moveLabel(move)}${reviewed ? `, ${LABELS[reviewed.classification].label}` : ''}`);
    row.append(node);
  }
  if (!game.moves.length) fragment.append(element('p', 'empty-moves', 'Moves will appear here.'));
  host.replaceChildren(fragment);
}
