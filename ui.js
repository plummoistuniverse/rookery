import { iconSvg } from './art.js';

/** Small DOM helpers shared by every screen. Text is always set as text. */
export const $ = (id) => document.getElementById(id);
export const $$ = (query, root = document) => [...root.querySelectorAll(query)];

export function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined && content !== null) node.textContent = content;
  return node;
}

export function button(className, label, options = {}) {
  const node = element('button', className, label);
  node.type = 'button';
  if (options.icon) node.prepend(icon(options.icon));
  if (options.title) { node.title = options.title; node.setAttribute('aria-label', options.title); }
  for (const [key, value] of Object.entries(options.data || {})) node.dataset[key] = String(value);
  if (options.onClick) node.addEventListener('click', options.onClick);
  return node;
}

export function icon(name) {
  const node = element('span', 'icon');
  node.setAttribute('aria-hidden', 'true');
  node.innerHTML = iconSvg(name);
  return node;
}

/** Labels, symbols and colours for move verdicts. */
export const LABELS = Object.freeze({
  brilliant: { symbol: '!!', label: 'Brilliant', phrase: 'is brilliant', color: '#0c8480', ink: '#ffffff' },
  great: { symbol: '!', label: 'Great', phrase: 'is a great move', color: '#3269ba', ink: '#ffffff' },
  tricky: { symbol: '!?', label: 'Tricky', phrase: 'is tricky', color: '#8449c4', ink: '#ffffff' },
  best: { symbol: '★', label: 'Best', phrase: 'is best', color: '#3f8423', ink: '#ffffff' },
  excellent: { symbol: '✦', label: 'Excellent', phrase: 'is excellent', color: '#4f8a2a', ink: '#ffffff' },
  good: { symbol: '✓', label: 'Good', phrase: 'is good', color: '#5f7f49', ink: '#ffffff' },
  book: { symbol: '▤', label: 'Book', phrase: 'is a book move', color: '#94613a', ink: '#ffffff' },
  forced: { symbol: '→', label: 'Forced', phrase: 'was forced', color: '#6d6e88', ink: '#ffffff' },
  inaccuracy: { symbol: '?!', label: 'Inaccuracy', phrase: 'is an inaccuracy', color: '#f2bb30', ink: '#3b2a10' },
  mistake: { symbol: '?', label: 'Mistake', phrase: 'is a mistake', color: '#c95f14', ink: '#ffffff' },
  miss: { symbol: '✕', label: 'Miss', phrase: 'is a miss', color: '#d13f56', ink: '#ffffff' },
  blunder: { symbol: '??', label: 'Blunder', phrase: 'is a blunder', color: '#b8242f', ink: '#ffffff' },
});

export function badge(classification, className = 'badge') {
  const info = LABELS[classification], node = element('span', className, info?.symbol || '·');
  node.dataset.classification = classification;
  node.setAttribute('aria-hidden', 'true');
  return node;
}

export function resultLabel(value) {
  return { '1-0': '1–0', '0-1': '0–1', '1/2-1/2': '½–½', '*': 'Unfinished' }[value] || value;
}

export function clockLabel(seconds) {
  if (!Number.isFinite(seconds)) return '';
  const whole = Math.max(0, Math.floor(seconds)), hours = Math.floor(whole / 3600), minutes = Math.floor(whole % 3600 / 60), rest = String(whole % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

export function spentLabel(seconds) {
  if (!Number.isFinite(seconds)) return '';
  return seconds < 60 ? `${seconds < 10 ? Math.round(seconds * 10) / 10 : Math.round(seconds)}s` : `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`;
}

let toastTimer = 0;
export function toast(message, error = false) {
  const node = $('toast');
  clearTimeout(toastTimer);
  node.textContent = message;
  node.classList.toggle('error', error);
  node.hidden = false;
  toastTimer = setTimeout(() => { node.hidden = true; }, error ? 7_000 : 3_200);
}

export function clearToast() { clearTimeout(toastTimer); }

/** Render coach text. Marked words become buttons that point at the board. */
export function renderParts(host, parts, onMarks) {
  const nodes = parts.map((part) => {
    if (typeof part === 'string') return document.createTextNode(part);
    if (!part.marks?.length) return document.createTextNode(part.text);
    const node = element('button', `coach-word tone-${part.marks[0].tone}`, part.text);
    node.type = 'button';
    node.title = 'Show this on the board';
    let pinned = false;
    node.addEventListener('mouseenter', () => onMarks(part.marks));
    node.addEventListener('mouseleave', () => { if (!pinned) onMarks(null); });
    node.addEventListener('blur', () => { pinned = false; onMarks(null); });
    node.addEventListener('click', () => { pinned = !pinned; onMarks(pinned ? part.marks : null); });
    return node;
  });
  // Keep a full stop or comma on the same line as the word before it.
  nodes.forEach((node, index) => {
    const next = nodes[index + 1], [mark] = (next?.nodeType === 3 && node.nodeType === 1 && /^[.,;:)]/.exec(next.data)) || [];
    if (!mark) return;
    next.data = next.data.slice(1);
    const together = element('span', 'coach-keep');
    together.append(node, mark);
    nodes[index] = together;
  });
  host.replaceChildren(...nodes);
}
