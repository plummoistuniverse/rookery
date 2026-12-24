export { pieceSvg, birdSvg, flowerSvg } from './sprites.js';

const safeClass = value => String(value || '')
  .split(/\s+/)
  .filter(token => /^[a-zA-Z0-9_-]+$/.test(token))
  .join(' ');

const ICONS = {
  rook: '<path d="M4 3h4v4h3V3h4v4h3V3h3v7h-3v7h2v4H4v-4h2v-7H3V3h1zm5 8v6h6v-6z"/>',
  knight: '<path d="M8 3h5v2h3v2h2v3h2v5h-5l-3-3-2 2H8v3h8l3 4H5v-4h2v-6l3-5H8z"/><path d="M14 7h2v2h-2z" fill="var(--icon-cut, #f8f3df)"/>',
  board: '<path d="M3 3h18v18H3zm3 3v5h5V6zm10 0h-5v5h5zm-10 10h5v-5H6zm10 0v-5h-5v5z" fill-rule="evenodd"/>',
  book: '<path d="M3 4h8c2 0 3 1 3 3v13c0-2-1-3-3-3H3zm18 0h-5c-2 0-3 1-3 3v13c0-2 1-3 3-3h5z"/>',
  chart: '<path d="M4 19V8h4v11zm6 0V4h4v15zm6 0v-8h4v8zM3 21h18v2H3z"/>',
  settings: '<path d="M10 2h4l1 3 3-1 2 3-2 3 3 2v4l-3 1 1 3-3 2-3-2-2 3H7l-1-3-3 1-2-3 2-3-3-2V9l3-1-1-3 3-2 3 2zm2 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6z" fill-rule="evenodd"/>',
  plus: '<path d="M10 3h4v7h7v4h-7v7h-4v-7H3v-4h7z"/>',
  upload: '<path d="M10 15h4V8h5l-7-7-7 7h5zm-6 2h4v3h8v-3h4v6H4z"/>',
  'arrow-left': '<path d="M10 4h4v4h7v8h-7v4L3 12z"/>',
  'arrow-right': '<path d="M10 4h4l7 8-7 8h-4v-4H3V8h7z"/>',
  play: '<path d="M6 3l15 9L6 21z"/>',
  pause: '<path d="M5 3h5v18H5zm9 0h5v18h-5z"/>',
  flip: '<path d="M4 4h11V1l6 5-6 5V8H8v5H4zm16 16H9v3l-6-5 6-5v3h7v-5h4z"/>',
  volume: '<path d="M3 9h5l6-6v18l-6-6H3zm14-2c3 3 3 7 0 10l-2-2c2-2 2-4 0-6zm3-3c5 5 5 11 0 16l-2-2c4-4 4-8 0-12z"/>',
  'volume-off': '<path d="M1 9h4l6-6v18l-6-6H1zM15 9l2-2 2.5 2.5L22 7l2 2-2.5 2.5L24 14l-2 2-2.5-2.5L17 16l-2-2 2.5-2.5z"/>',
  close: '<path d="M5 3l7 7 7-7 2 2-7 7 7 7-2 2-7-7-7 7-2-2 7-7-7-7z"/>',
  check: '<path d="M2 12l4-4 4 4L19 3l4 4-13 14z"/>',
  trash: '<path d="M7 2h10l1 3h4v3H2V5h4zm-2 8h14l-1 12H6zm4 2v7h2v-7zm4 0v7h2v-7z" fill-rule="evenodd"/>',
  download: '<path d="M10 3h4v8h5l-7 7-7-7h5zm-6 16h16v4H4z"/>',
  sparkle: '<path d="M10 1h4l1 7 7 2v4l-7 2-1 7h-4l-2-7-7-2v-4l7-2zm1 9v4h4v-4z" fill-rule="evenodd"/>',
  flag: '<path d="M4 2h4v2h12l-3 5 3 5H8v9H4zm4 5v4h7l-1-2 1-2z" fill-rule="evenodd"/>',
  search: '<path d="M10 2a8 8 0 1 1-5 14l-4 4 3 3 4-4a8 8 0 0 1 2-17zm0 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" fill-rule="evenodd"/>',
  'chevrons-left': '<path d="M10 4h4l-6 8 6 8h-4l-7-8zm8 0h4l-6 8 6 8h-4l-7-8z"/>',
  'chevrons-right': '<path d="M2 4h4l7 8-7 8H2l6-8zm8 0h4l7 8-7 8h-4l6-8z"/>',
  shield: '<path d="M12 2l9 3v7c0 6-4 9-9 11-5-2-9-5-9-11V5zm0 5L7 9v3c0 3 2 5 5 6 3-1 5-3 5-6V9z" fill-rule="evenodd"/>',
  heart: '<path d="M12 22C9 19 2 15 2 8c0-6 7-8 10-3 3-5 10-3 10 3 0 7-7 11-10 14z"/>',
  info: '<path d="M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zm-2 8v8h4v-8zm0-5v3h4V5z" fill-rule="evenodd"/>',
  note: '<path d="M8 3h13v14h-2v3h-6v-6h5V8h-7v11H9v3H3v-6h5z"/>',
  'note-off': '<path d="M5 3h9v4h-6v8H7v4H1v-5h4zM15 9l2-2 2.5 2.5L22 7l2 2-2.5 2.5L24 14l-2 2-2.5-2.5L17 16l-2-2 2.5-2.5z"/>',
  bulb: '<path d="M8 2h8v2h2v2h2v6h-2v2h-2v3H8v-3H6v-2H4V6h2V4h2zm0 17h8v2h-2v2h-4v-2H8z"/>',
  retry: '<path d="M10 2v4h6v2h3v3h2v7h-2v2h-3v2H6v-3h9v-2h2v-5h-2v-2h-5v4L3 8z"/>',
  target: '<path d="M7 2h10v2h3v3h2v10h-2v3h-3v2H7v-2H4v-3H2V7h2V4h3zm1 4v2H6v8h2v2h8v-2h2V8h-2V6zm2 4h4v4h-4z" fill-rule="evenodd"/>',
  flower: '<path d="M9 2h6v4h4v6h-4v3h-2v3h5v-3h3v4h-2v2h-6v2h-2v-2H5v-2H3v-4h3v3h5v-3H9v-3H5V6h4zm1 5v4h4V7z" fill-rule="evenodd"/>',
  share: '<path d="M10 9h4v7h-4zM5 9l7-8 7 8h-5zM3 13h4v6h10v-6h4v10H3z"/>',
  image: '<path d="M2 4h20v16H2zm3 3v7l4-4 5 5 2-2 3 3V7zm10 1h3v3h-3z" fill-rule="evenodd"/>',
  eye: '<path d="M8 5h8v2h3v2h3v2h1v2h-1v2h-3v2h-3v2H8v-2H5v-2H2v-2H1v-2h1V9h3V7h3zm2 4v6h4V9z" fill-rule="evenodd"/>',
  user: '<path d="M8 3h8v2h2v6h-2v2H8v-2H6V5h2zM5 15h14v2h2v5H3v-5h2z"/>',
  clock: '<path d="M7 2h10v2h3v3h2v10h-2v3h-3v2H7v-2H4v-3H2V7h2V4h3zm3 4v8h7v-3h-4V6z" fill-rule="evenodd"/>',
  copy: '<path d="M8 2h13v15h-4v5H3V7h5zm2 3v9h8V5zM6 10v9h8v-2H8v-7z" fill-rule="evenodd"/>',
  speech: '<path d="M2 3h20v14h-9l-5 5v-5H2zm4 4v3h12V7zm0 5v2h8v-2z" fill-rule="evenodd"/>',
};

/** Return a compact trusted pixel icon using currentColor. */
export function iconSvg(name, extraClass = '') {
  const key = Object.prototype.hasOwnProperty.call(ICONS, name) ? name : 'info';
  const classes = ['rookery-icon', safeClass(extraClass)].filter(Boolean).join(' ');
  return `<svg class="${classes}" viewBox="0 0 24 24" aria-hidden="true" focusable="false" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg"><g fill="currentColor">${ICONS[key]}</g></svg>`;
}
