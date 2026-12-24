import { birdSvg, iconSvg } from './art.js';
import { LABELS } from './ui.js';
import { getPlayerBookmarks, togglePlayerBookmark } from './lib/store.js';
import { prepareInsightGame, assembleInsightsDataset, computePlayerInsights } from './lib/insights.js';

const CLASS_LABELS = Object.freeze(Object.fromEntries(Object.entries(LABELS).map(([key, info]) => [key, info.label])));

const yieldToPage = () => new Promise(resolve => setTimeout(resolve, 0));

function element(tag, className, text) {
  const value = document.createElement(tag);
  if (className) value.className = className;
  if (text !== undefined) value.textContent = text;
  return value;
}

function button(className, text, action) {
  const value = element('button', className, text);
  value.type = 'button';
  if (action) value.dataset.insightsAction = action;
  return value;
}

function icon(name) {
  const value = element('span', 'insights-icon');
  value.innerHTML = iconSvg(name);
  return value;
}

function normalizePlayerKey(value) {
  return String(value || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

function finite(value) {
  return Number.isFinite(value) ? Number(value) : null;
}

function percent(value, places = 0) {
  const number = finite(value);
  return number === null ? '—' : `${number.toFixed(places)}%`;
}

function sharePercent(part, total, places = 0) {
  return total > 0 ? percent(part / total * 100, places) : '—';
}

function quality(value) {
  const number = finite(value);
  return number === null ? '—' : number.toFixed(1);
}

function dateLabel(value) {
  if (!value) return 'Date unknown';
  const calendarDate = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
  const parsed = calendarDate
    ? new Date(Number(calendarDate[1]), Number(calendarDate[2]) - 1, Number(calendarDate[3]))
    : new Date(value);
  if (Number.isNaN(parsed.getTime())) return String(value);
  return parsed.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function section(title, note) {
  const card = element('section', 'insights-card');
  const heading = element('div', 'insights-card-heading');
  heading.append(element('h2', '', title));
  if (note) heading.append(element('p', '', note));
  card.append(heading);
  return card;
}

function emptyBlock(title, copy, actionText, action) {
  const block = element('div', 'insights-empty');
  const piece = element('span', 'insights-empty-piece');
  piece.innerHTML = birdSvg('think');
  block.append(piece, element('h2', '', title), element('p', '', copy));
  if (actionText) block.append(button('button button-primary', actionText, action));
  return block;
}

function metric(label, value, detail, className = '') {
  const card = element('article', `insights-metric ${className}`.trim());
  card.append(element('small', '', label), element('strong', '', value));
  if (detail) card.append(element('span', '', detail));
  return card;
}

function addCell(row, tag, text, className = '') {
  row.append(element(tag, className, text));
}

function makeTable(headers, label) {
  const wrap = element('div', 'insights-table-wrap');
  const table = element('table', 'insights-table');
  table.setAttribute('aria-label', label);
  const head = element('thead');
  const row = element('tr');
  for (const header of headers) addCell(row, 'th', header);
  head.append(row);
  const body = element('tbody');
  table.append(head, body);
  wrap.append(table);
  return { wrap, table, body };
}

function renderRecordOverview(insight) {
  const record = insight.record;
  const card = section('Results', `${record.completed} finished of ${record.games} saved games`);
  const layout = element('div', 'insights-record-layout');
  const completed = Math.max(0, Number(record.completed || 0));
  const wins = Math.max(0, Number(record.wins || 0));
  const draws = Math.max(0, Number(record.draws || 0));
  const losses = Math.max(0, Number(record.losses || 0));
  const winAngle = completed ? wins / completed * 360 : 0;
  const drawAngle = completed ? (wins + draws) / completed * 360 : winAngle;
  const donut = element('div', 'insights-donut');
  donut.classList.toggle('empty', !completed);
  donut.style.setProperty('--win-angle', `${winAngle}deg`);
  donut.style.setProperty('--draw-angle', `${drawAngle}deg`);
  donut.setAttribute('role', 'img');
  donut.setAttribute('aria-label', completed ? `${wins} wins, ${draws} draws and ${losses} losses across ${completed} completed games` : 'No completed saved games in this selection');
  donut.append(element('strong', '', percent(record.scoreRate)), element('span', '', 'score'));
  const metrics = element('div', 'insights-wdl');
  metrics.append(metric('Wins', String(wins), completed ? sharePercent(wins, completed) : 'No finished games', 'wins'), metric('Draws', String(draws), completed ? sharePercent(draws, completed) : 'No finished games', 'draws'), metric('Losses', String(losses), completed ? sharePercent(losses, completed) : 'No finished games', 'losses'));
  layout.append(donut, metrics);
  card.append(layout);
  if (record.unfinished) card.append(element('p', 'insights-footnote', `${record.unfinished} unfinished game${record.unfinished === 1 ? '' : 's'} left out of the percentages.`));
  return card;
}

function renderCoverage(insight) {
  if (!insight.coverage.notice) return null;
  const banner = element('div', 'insights-coverage');
  banner.append(icon('info'), element('p', '', insight.coverage.notice));
  return banner;
}

function renderLibraryNotice(dataset) {
  const notices = [];
  if (dataset.duplicateCount) notices.push(`${dataset.duplicateCount} duplicate PGN${dataset.duplicateCount === 1 ? '' : 's'} counted once`);
  if (dataset.invalidCount) notices.push(`${dataset.invalidCount} unreadable saved record${dataset.invalidCount === 1 ? '' : 's'} skipped`);
  if (dataset.ambiguousCount) notices.push(`${dataset.ambiguousCount} game${dataset.ambiguousCount === 1 ? '' : 's'} with the same name on both sides excluded from player totals`);
  const unnamedCount = (dataset.games || []).filter(game => !game.ambiguous && !game.white?.key && !game.black?.key).length;
  if (unnamedCount) notices.push(`${unnamedCount} game${unnamedCount === 1 ? '' : 's'} without usable player names excluded from player totals`);
  if (!notices.length) return null;
  const note = element('p', 'insights-library-notice', notices.join(' · '));
  note.setAttribute('role', 'note');
  return note;
}

function renderQuality(insight) {
  const card = section('Accuracy', 'The average of your reviewed games');
  const qualityData = insight.quality;
  const score = finite(qualityData.score);
  const gauge = element('div', 'insights-quality-gauge');
  gauge.classList.toggle('empty', score === null);
  gauge.style.setProperty('--quality', `${score ?? 0}%`);
  gauge.setAttribute('role', 'img');
  gauge.setAttribute('aria-label', score === null ? 'Accuracy is unavailable because none of these games has a review' : `Average accuracy ${score.toFixed(1)} percent from ${qualityData.moves} reviewed moves in ${qualityData.games} games`);
  gauge.append(element('strong', '', quality(score)), element('span', '', score === null ? 'Not reviewed yet' : 'average accuracy'));
  const evidence = element('div', 'insights-quality-evidence');
  evidence.append(metric('Reviewed moves', String(qualityData.moves || 0), `${qualityData.games || 0} games`), metric('Average loss per move', finite(qualityData.averageLoss) === null ? '—' : `${(qualityData.averageLoss / 100).toFixed(2)}`, finite(qualityData.averageLoss) === null ? 'No scored moves' : 'pawns'));
  card.append(gauge, evidence);
  return card;
}

function renderOpenings(insight) {
  const card = section('Openings', 'Choose one to filter the whole page');
  if (!insight.openings.length) {
    card.append(element('p', 'insights-card-empty', 'No opening could be identified in this selection.'));
    return card;
  }
  const table = makeTable(['Opening', 'Games', 'W–D–L', 'Score', 'Accuracy'], 'Opening repertoire results');
  for (const [index, opening] of insight.openings.entries()) {
    const row = element('tr');
    row.hidden = index >= 10;
    const nameCell = element('td');
    const choose = button('insights-opening-button', opening.name, 'opening');
    choose.dataset.openingKey = opening.key;
    choose.title = `Filter insights to ${opening.name}`;
    nameCell.append(choose);
    if (opening.eco) nameCell.append(element('small', '', opening.eco));
    row.append(nameCell);
    addCell(row, 'td', String(opening.games));
    addCell(row, 'td', `${opening.wins}–${opening.draws}–${opening.losses}`);
    addCell(row, 'td', percent(opening.scoreRate));
    addCell(row, 'td', finite(opening.quality) === null ? '—' : quality(opening.quality));
    table.body.append(row);
  }
  card.append(table.wrap);
  if (insight.openings.length > 10) {
    const more = button('text-button', `Show all ${insight.openings.length} openings`);
    more.addEventListener('click', () => { for (const row of table.body.children) row.hidden = false; more.remove(); });
    card.append(more);
  }
  return card;
}

function renderPhases(insight) {
  const card = section('Phases', 'Accuracy, and errors per 100 moves');
  const list = element('div', 'insights-phase-list');
  for (const phase of insight.phases) {
    const row = element('article', 'insights-phase');
    const heading = element('div', 'insights-phase-title');
    heading.append(element('strong', '', phase.label), element('span', '', `${phase.moves} moves`));
    const bar = element('div', 'insights-bar');
    const fill = element('i');
    fill.style.width = `${Math.max(0, Math.min(100, finite(phase.score) ?? 0))}%`;
    bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', finite(phase.score) === null ? `${phase.label}: no reviewed moves` : `${phase.label}: ${quality(phase.score)} accuracy from ${phase.moves} moves`);
    bar.append(fill);
    row.append(heading, bar, element('b', '', quality(phase.score)), element('small', '', finite(phase.errorsPer100) === null ? 'No reviewed moves' : `${phase.errorsPer100.toFixed(1)} errors per 100 moves`));
    list.append(row);
  }
  card.append(list);
  return card;
}

function renderTrend(insight) {
  const card = section('Accuracy over time', 'One point per reviewed game, oldest first');
  const points = insight.trend.filter(item => finite(item.quality) !== null);
  if (!points.length) {
    card.append(element('p', 'insights-card-empty', 'Review a game to start this chart.'));
    return card;
  }
  const plot = element('div', 'insights-trend-plot');
  plot.setAttribute('role', 'group');
  plot.setAttribute('aria-label', `Accuracy across ${points.length} reviewed games`);
  const namespace = 'http://www.w3.org/2000/svg';
  const graph = element('div', 'insights-trend-graph');
  const svg = document.createElementNS(namespace, 'svg');
  svg.setAttribute('viewBox', '0 0 600 180');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  for (const y of [20, 90, 160]) {
    const line = document.createElementNS(namespace, 'line');
    line.setAttribute('x1', '0'); line.setAttribute('x2', '600'); line.setAttribute('y1', String(y)); line.setAttribute('y2', String(y));
    svg.append(line);
  }
  const coordinates = points.map((point, index) => ({ x: points.length === 1 ? 300 : 20 + index / (points.length - 1) * 560, y: 160 - finite(point.quality) * 1.4 }));
  const path = document.createElementNS(namespace, 'path');
  path.setAttribute('d', coordinates.map((point, index) => `${index ? 'L' : 'M'} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' '));
  svg.append(path);
  graph.append(svg);
  points.forEach((point, index) => {
    const marker = button('insights-trend-point', '', 'open-game');
    marker.dataset.gameId = point.gameId;
    marker.style.left = `${coordinates[index].x / 6}%`;
    marker.style.top = `${coordinates[index].y / 1.8}%`;
    marker.title = `${point.label} · ${dateLabel(point.date)} · ${quality(point.quality)}% accuracy`;
    marker.setAttribute('aria-label', marker.title);
    graph.append(marker);
  });
  plot.append(graph);
  card.append(plot);
  const details = element('details', 'insights-data-details');
  details.append(element('summary', '', 'Show as a table'));
  const table = makeTable(['Game', 'Date', 'Outcome', 'Accuracy'], 'Accuracy by game');
  for (const point of points) {
    const row = element('tr');
    const game = button('insights-table-link', point.label, 'open-game'); game.dataset.gameId = point.gameId;
    const cell = element('td'); cell.append(game); row.append(cell);
    addCell(row, 'td', dateLabel(point.date)); addCell(row, 'td', point.outcome || 'Unfinished'); addCell(row, 'td', quality(point.quality));
    table.body.append(row);
  }
  details.append(table.wrap); card.append(details);
  return card;
}

function renderColors(insight) {
  const card = section('White and Black', 'Wins, draws and losses');
  const grid = element('div', 'insights-color-grid');
  for (const color of insight.colors) {
    const item = element('article', `insights-color-card ${color.color === 'b' || color.key === 'b' ? 'black' : 'white'}`);
    const label = color.color === 'b' || color.key === 'b' ? 'Black pieces' : 'White pieces';
    item.append(element('small', '', label), element('strong', '', `${color.wins}–${color.draws}–${color.losses}`), element('span', '', `${percent(color.scoreRate)} score in ${color.completed} finished`), element('b', '', `${quality(color.quality?.score ?? color.quality)} accuracy`));
    grid.append(item);
  }
  card.append(grid);
  return card;
}

function renderClassifications(insight) {
  const card = section('Move labels', 'Share of reviewed moves');
  const maximum = Math.max(1, ...insight.classifications.map(item => item.count || 0));
  const list = element('div', 'insights-classifications');
  for (const item of insight.classifications) {
    const row = element('div', 'insights-classification');
    row.dataset.classification = item.key;
    const name = element('strong', '', CLASS_LABELS[item.key] || item.key);
    const bar = element('div', 'insights-classification-bar');
    const fill = element('i'); fill.style.width = `${item.count / maximum * 100}%`; bar.append(fill);
    bar.setAttribute('role', 'img'); bar.setAttribute('aria-label', `${CLASS_LABELS[item.key] || item.key}: ${item.count} moves, ${percent(item.rate, 1)} of reviewed moves`);
    row.append(name, bar, element('span', '', `${item.count} · ${percent(item.rate, 1)}`)); list.append(row);
  }
  card.append(list);
  return card;
}

function renderPatterns(insight) {
  const card = section('Patterns', 'What keeps coming back, with the games it came from');
  if (!insight.patterns.length && !insight.tips.length) {
    card.append(element('p', 'insights-card-empty', 'Review a few more games to see patterns here.'));
    return card;
  }
  const grid = element('div', 'insights-pattern-grid');
  for (const pattern of insight.patterns) {
    const item = element('article', 'insights-pattern');
    item.append(element('small', '', `${pattern.evidence.games} game${pattern.evidence.games === 1 ? '' : 's'}${pattern.evidence.moves ? `, ${pattern.evidence.moves} moves` : ''}`), element('h3', '', pattern.title));
    if (pattern.value !== null && pattern.value !== undefined) item.append(element('strong', '', String(pattern.value)));
    item.append(element('p', '', pattern.detail));
    if (pattern.links?.length) {
      const links = element('div', 'insights-evidence-links');
      for (const link of pattern.links.slice(0, 4)) {
        const open = button('text-button', link.label || 'Open evidence', 'open-game');
        open.dataset.gameId = link.gameId;
        if (Number.isInteger(link.ply)) open.dataset.ply = String(link.ply);
        links.append(open);
      }
      item.append(links);
    }
    grid.append(item);
  }
  for (const tip of insight.tips) {
    const item = element('article', 'insights-pattern tip');
    const evidence = tip.evidence && typeof tip.evidence === 'object'
      ? `${tip.evidence.games || 0} game${tip.evidence.games === 1 ? '' : 's'}${tip.evidence.moves ? `, ${tip.evidence.moves} moves` : ''}`
      : tip.evidence || 'From this selection';
    item.append(element('small', '', evidence), element('h3', '', tip.title), element('p', '', tip.text));
    grid.append(item);
  }
  card.append(grid);
  return card;
}

function renderGames(insight) {
  const card = section('Games', `${insight.games.length} in this selection`);
  if (!insight.games.length) {
    card.append(element('p', 'insights-card-empty', 'No saved games match these filters.'));
    return card;
  }
  const list = element('div', 'insights-game-list');
  for (const game of insight.games) {
    const row = element('article', 'insights-game-row');
    const result = element('span', `insights-game-outcome ${game.outcome || 'unfinished'}`, game.outcome === 'win' ? 'W' : game.outcome === 'draw' ? 'D' : game.outcome === 'loss' ? 'L' : '·');
    const copy = element('div');
    copy.append(element('strong', '', `vs ${game.opponent}`), element('span', '', [game.color === 'w' ? 'White' : 'Black', dateLabel(game.date), game.opening, `${Math.ceil(game.plies / 2)} moves`, finite(game.quality) === null ? 'not reviewed' : `${quality(game.quality)}% accuracy`].join(' · ')));
    const open = button('button button-small', game.reviewed ? 'Open review' : 'Review game', 'open-game');
    open.dataset.gameId = game.id;
    row.append(result, copy, open); list.append(row);
  }
  card.append(list);
  return card;
}

export function mountInsights({ root, onOpenGame = () => {}, onImport = () => {}, onToast = () => {}, getPlayerNames = () => [] }) {
  if (!(root instanceof Element)) throw new TypeError('Insights needs its dashboard section.');
  let destroyed = false;
  let visible = false;
  let dirty = false;
  let pendingRecords = [];
  let refreshToken = 0;
  let renderToken = 0;
  let dataset = null;
  let bookmarks = [];
  let selectedKey = '';
  let chosen = false;
  let color = 'all';
  let limit = 'all';
  let opening = '';
  const cache = new Map();
  const bookmarkBusy = new Set();

  root.classList.add('insights-page');
  root.dataset.insightsReady = 'false';
  root.replaceChildren();
  const header = element('header', 'insights-observatory');
    const headerCopy = element('div', 'insights-observatory-copy');
  headerCopy.append(element('h1', '', 'Insights'), element('p', '', 'What your saved games have in common: openings, phases and the mistakes that keep coming back.'));
  header.append(headerCopy);

  const controls = element('section', 'insights-controls'); controls.setAttribute('aria-label', 'Insights filters');
  const playerField = element('label', 'insights-player-field');
  playerField.append(element('span', '', 'Player'));
  const inputRow = element('div', 'insights-input-row');
  inputRow.append(icon('search'));
  const playerInput = document.createElement('input'); playerInput.id = 'insights-player'; playerInput.type = 'search'; playerInput.autocomplete = 'off'; playerInput.placeholder = 'Choose a saved player…'; playerInput.setAttribute('list', 'rookery-insights-players'); playerInput.setAttribute('aria-label', 'Choose a player from locally saved games');
  const playerList = document.createElement('datalist'); playerList.id = 'rookery-insights-players';
  inputRow.append(playerInput, playerList); playerField.append(inputRow);
  const bookmarkButton = button('insights-bookmark-button', '☆ Save player', 'toggle-bookmark'); bookmarkButton.id = 'insights-bookmark'; bookmarkButton.setAttribute('aria-pressed', 'false');
  const playerGroup = element('div', 'insights-player-group'); playerGroup.append(playerField, bookmarkButton);
  const bookmarkShelf = element('div', 'insights-bookmarks'); bookmarkShelf.setAttribute('aria-label', 'Saved player bookmarks');

  const filterGroup = element('div', 'insights-filter-group');
  const colorGroup = element('div', 'insights-segmented'); colorGroup.id = 'insights-color-filter'; colorGroup.setAttribute('role', 'group'); colorGroup.setAttribute('aria-label', 'Filter games by color');
  for (const [value, label] of [['all', 'All games'], ['w', 'As White'], ['b', 'As Black']]) { const item = button('', label, 'color'); item.dataset.value = value; item.setAttribute('aria-pressed', String(value === color)); colorGroup.append(item); }
  const scopeLabel = element('label', 'insights-select-label'); scopeLabel.append(element('span', '', 'Scope'));
  const scopeSelect = document.createElement('select'); scopeSelect.id = 'insights-scope'; scopeSelect.setAttribute('aria-label', 'Number of recent games');
  for (const [value, label] of [['all', 'All saved games'], ['20', 'Last 20'], ['50', 'Last 50']]) { const option = element('option', '', label); option.value = value; scopeSelect.append(option); }
  scopeLabel.append(scopeSelect);
  const openingLabel = element('label', 'insights-select-label'); openingLabel.append(element('span', '', 'Opening'));
  const openingSelect = document.createElement('select'); openingSelect.id = 'insights-opening'; openingSelect.setAttribute('aria-label', 'Filter by opening'); openingSelect.append(Object.assign(element('option', '', 'All openings'), { value: '' })); openingLabel.append(openingSelect);
  filterGroup.append(colorGroup, scopeLabel, openingLabel);
  controls.append(playerGroup, bookmarkShelf, filterGroup);
  const status = element('div', 'insights-status', 'Open Insights to examine your local library.'); status.id = 'insights-status'; status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
  const content = element('div', 'insights-content'); content.id = 'insights-content';
  root.append(header, controls, status, content);

  const playerByKey = key => dataset?.players?.find(player => player.key === key) || bookmarks.find(bookmark => bookmark.key === key) || null;
  const renderPlayerControls = () => {
    playerList.replaceChildren();
    for (const player of dataset?.players || []) { const option = document.createElement('option'); option.value = player.name; option.label = `${player.games} saved · ${player.reviewed} reviewed`; playerList.append(option); }
    bookmarkShelf.replaceChildren();
    if (bookmarks.length) bookmarkShelf.append(element('span', 'insights-bookmark-label', 'Saved players'));
    for (const bookmark of bookmarks) {
      const chip = element('span', `insights-bookmark-chip${bookmark.key === selectedKey ? ' active' : ''}`);
      const choose = button('', bookmark.name, 'select-bookmark'); choose.dataset.playerKey = bookmark.key;
      const remove = button('', '×', 'remove-bookmark'); remove.dataset.playerKey = bookmark.key; remove.setAttribute('aria-label', `Remove ${bookmark.name} bookmark`);
      remove.disabled = bookmarkBusy.has(bookmark.key);
      chip.append(choose, remove); bookmarkShelf.append(chip);
    }
    const selected = playerByKey(selectedKey);
    playerInput.value = selected?.name || '';
    const marked = bookmarks.some(bookmark => bookmark.key === selectedKey);
    bookmarkButton.disabled = !selectedKey || bookmarkBusy.has(selectedKey);
    bookmarkButton.setAttribute('aria-pressed', String(marked));
    bookmarkButton.textContent = marked ? '★ Player saved' : '☆ Save player';
    for (const item of colorGroup.querySelectorAll('button')) item.setAttribute('aria-pressed', String(item.dataset.value === color));
    scopeSelect.value = String(limit);
  };

  const renderCurrent = async () => {
    const token = ++renderToken;
    root.dataset.insightsReady = 'false';
    try {
    renderPlayerControls();
    const replaceWithEmpty = block => {
      const fragment = document.createDocumentFragment();
      const notice = dataset ? renderLibraryNotice(dataset) : null;
      if (notice) fragment.append(notice);
      fragment.append(block);
      content.replaceChildren(fragment);
      root.dataset.insightsReady = 'true';
    };
    if (!dataset?.games?.length) {
      if (dataset?.invalidCount) {
        status.textContent = `${dataset.invalidCount} locally stored record${dataset.invalidCount === 1 ? '' : 's'} could not be read.`;
        replaceWithEmpty(emptyBlock('Saved records could not be read.', 'Rookery found local records, but they could not be parsed as chess games. Import a valid PGN to begin Insights; the existing records were not changed.', 'Import a game', 'import'));
      } else {
        status.textContent = 'No locally saved games yet.';
        replaceWithEmpty(emptyBlock('No games yet', 'Import a game to begin. Insights only ever uses games saved on this device.', 'Import a game', 'import'));
      }
      return;
    }
    if (!dataset.players?.length) {
      status.textContent = `${dataset.games.length} saved game${dataset.games.length === 1 ? '' : 's'} found, but no selectable player names.`;
      replaceWithEmpty(emptyBlock('Player names could not be identified.', 'These saved games have missing player names or use the same name for both sides, so player statistics would be misleading. Import a PGN with distinct White and Black headers.', 'Import a game', 'import'));
      return;
    }
    if (!selectedKey) {
      status.textContent = `${dataset.games.length} saved games found. Choose a player.`;
      replaceWithEmpty(emptyBlock('Choose someone from your library.', 'Player names come only from PGNs already saved on this device.', '', ''));
      return;
    }
    const player = playerByKey(selectedKey);
    const savedPlayer = dataset.players.find(item => item.key === selectedKey);
    if (!savedPlayer) {
      status.textContent = `${player?.name || 'This saved player'} has no matching games in the current library.`;
      replaceWithEmpty(emptyBlock('No local games for this bookmark.', 'The bookmark is still saved and can be removed above. Import a matching PGN to populate it.', 'Import a game', 'import'));
      return;
    }
    status.textContent = 'Calculating local insights…';
    await yieldToPage();
    const modelLimit = limit === 'all' ? 'all' : Number(limit);
    const base = await Promise.resolve(computePlayerInsights(dataset, selectedKey, { color, limit: modelLimit, opening: '' }));
    if (destroyed || token !== renderToken) return;
    openingSelect.replaceChildren(Object.assign(element('option', '', 'All openings'), { value: '' }));
    for (const item of base.openings) { const option = element('option', '', `${item.name} (${item.games})`); option.value = item.key; openingSelect.append(option); }
    if (opening && !base.openings.some(item => item.key === opening)) opening = '';
    openingSelect.value = opening;
    const insight = opening ? await Promise.resolve(computePlayerInsights(dataset, selectedKey, { color, limit: modelLimit, opening })) : base;
    if (destroyed || token !== renderToken) return;
    status.textContent = `${insight.player.name}: ${insight.coverage.games} saved game${insight.coverage.games === 1 ? '' : 's'}, ${insight.coverage.reviewed} reviewed`;
    const fragment = document.createDocumentFragment();
    const coverage = renderCoverage(insight);
    if (coverage) fragment.append(coverage);
    const libraryNotice = renderLibraryNotice(dataset);
    if (libraryNotice) fragment.append(libraryNotice);
    const overview = element('div', 'insights-overview-grid'); overview.append(renderRecordOverview(insight), renderQuality(insight)); fragment.append(overview);
    const analysisGrid = element('div', 'insights-analysis-grid'), stack = element('div', 'insights-stack');
    stack.append(renderPhases(insight), renderColors(insight), renderClassifications(insight));
    analysisGrid.append(renderOpenings(insight), stack);
    fragment.append(renderPatterns(insight), analysisGrid, renderTrend(insight), renderGames(insight));
    content.replaceChildren(fragment);
    root.dataset.insightsReady = 'true';
    } catch (error) {
      if (destroyed || token !== renderToken) return;
      status.textContent = 'Insights could not be calculated. Your saved games were not changed.';
      content.replaceChildren(emptyBlock('That did not work', 'Rookery could not calculate this view. Try again, or change a filter.', 'Try again', 'retry'));
      root.dataset.insightsReady = 'error';
      onToast(error instanceof Error ? error.message : 'Insights could not be calculated.', true);
    }
  };

  const processPending = async () => {
    if (!visible || !dirty || destroyed) return;
    const token = ++refreshToken;
    dirty = false;
    root.dataset.insightsReady = 'false';
    try {
    const records = pendingRecords;
    status.textContent = `Reading ${records.length} locally saved game${records.length === 1 ? '' : 's'}…`;
    const savedKeys = new Set(records.map(record => String(record?.id || '')).filter(Boolean));
    for (const key of cache.keys()) if (!savedKeys.has(key)) cache.delete(key);
    const prepared = [];
    for (let index = 0; index < records.length; index += 1) {
      if (destroyed || token !== refreshToken || !visible) { dirty = true; return; }
      const record = records[index];
      const key = String(record?.id || '');
      const updatedAt = Number(record?.updatedAt || 0);
      const analysisVersion = Number(record?.review?.analysisVersion || 0);
      const cached = key ? cache.get(key) : null;
      let value;
      if (cached && cached.pgn === record?.pgn && cached.updatedAt === updatedAt && cached.analysisVersion === analysisVersion) value = cached.prepared;
      else {
        try { value = await Promise.resolve(prepareInsightGame(record)); }
        catch { value = null; }
        if (key) cache.set(key, { pgn: record?.pgn, updatedAt, analysisVersion, prepared: value });
      }
      prepared.push(value);
      if ((index + 1) % 12 === 0) await yieldToPage();
    }
    const [nextDataset, nextBookmarks] = await Promise.all([Promise.resolve(assembleInsightsDataset(prepared)), getPlayerBookmarks()]);
    if (destroyed || token !== refreshToken || !visible) { dirty = true; return; }
    dataset = nextDataset;
    bookmarks = nextBookmarks;
    const available = new Set([...(dataset.players || []).map(player => player.key), ...bookmarks.map(item => item.key)]);
    const own = getPlayerNames().map(normalizePlayerKey).find(key => available.has(key));
    if (!chosen && own) selectedKey = own;
    if (!available.has(selectedKey)) selectedKey = dataset.players?.[0]?.key || bookmarks[0]?.key || '';
    renderPlayerControls();
    await renderCurrent();
    } catch (error) {
      if (destroyed || token !== refreshToken) return;
      dirty = true;
      status.textContent = 'The local library could not be read. Your saved games were not changed.';
      content.replaceChildren(emptyBlock('Your games could not be read', 'Try again in a moment.', 'Try again', 'retry'));
      root.dataset.insightsReady = 'error';
      onToast(error instanceof Error ? error.message : 'Local Insights data could not be read.', true);
    }
  };

  const selectPlayerFromInput = () => {
    const key = normalizePlayerKey(playerInput.value);
    const selected = dataset?.players?.find(player => player.key === key) || bookmarks.find(item => item.key === key);
    if (!selected) { onToast('Choose a player name from your locally saved games.', true); return; }
    selectedKey = selected.key; chosen = true; opening = ''; void renderCurrent();
  };

  const onChange = event => {
    if (event.target === playerInput) selectPlayerFromInput();
    else if (event.target === scopeSelect) { limit = event.target.value === 'all' ? 'all' : Number(event.target.value); opening = ''; void renderCurrent(); }
    else if (event.target === openingSelect) { opening = event.target.value; void renderCurrent(); }
  };
  const onKeydown = event => { if (event.target === playerInput && event.key === 'Enter') { event.preventDefault(); selectPlayerFromInput(); } };
  const onClick = async event => {
    if (!(event.target instanceof Element)) return;
    const target = event.target.closest('[data-insights-action]');
    if (!target || !root.contains(target)) return;
    const action = target.dataset.insightsAction;
    if (action === 'import') { onImport(); return; }
    if (action === 'retry') { dirty = true; void processPending(); return; }
    if (action === 'open-game') { onOpenGame(target.dataset.gameId, target.dataset.ply ? Number(target.dataset.ply) : undefined); return; }
    if (action === 'color') { color = target.dataset.value; opening = ''; void renderCurrent(); return; }
    if (action === 'opening') { opening = target.dataset.openingKey; void renderCurrent(); return; }
    if (action === 'select-bookmark') { selectedKey = target.dataset.playerKey; chosen = true; opening = ''; void renderCurrent(); return; }
    if (action === 'toggle-bookmark') {
      const key = selectedKey; const player = playerByKey(key); if (!player || bookmarkBusy.has(key)) return;
      bookmarkBusy.add(key); renderPlayerControls();
      try { const next = await togglePlayerBookmark({ key, name: player.name }); if (!destroyed) bookmarks = next; }
      catch (error) { if (!destroyed) onToast(error instanceof Error ? error.message : 'The player bookmark could not be saved.', true); }
      finally { bookmarkBusy.delete(key); if (!destroyed) renderPlayerControls(); }
      return;
    }
    if (action === 'remove-bookmark') {
      const key = target.dataset.playerKey; const saved = bookmarks.find(item => item.key === key); if (!saved || bookmarkBusy.has(key)) return;
      bookmarkBusy.add(key); renderPlayerControls();
      try {
        const next = await togglePlayerBookmark(saved); if (destroyed) return; bookmarks = next;
        if (selectedKey === saved.key && !dataset?.players?.some(player => player.key === saved.key)) { selectedKey = dataset?.players?.[0]?.key || bookmarks[0]?.key || ''; await renderCurrent(); }
      } catch (error) { if (!destroyed) onToast(error instanceof Error ? error.message : 'The player bookmark could not be removed.', true); }
      finally { bookmarkBusy.delete(key); if (!destroyed) renderPlayerControls(); }
    }
  };
  const onRootClick = event => { void onClick(event); };
  root.addEventListener('change', onChange);
  root.addEventListener('keydown', onKeydown);
  root.addEventListener('click', onRootClick);

  return {
    async refresh(records) {
      if (destroyed) return;
      pendingRecords = Array.isArray(records) ? [...records] : [];
      dirty = true;
      if (visible) await processPending();
    },
    show() {
      if (destroyed) return;
      visible = true; root.hidden = false; root.classList.add('is-visible');
      if (dirty) void processPending(); else void renderCurrent();
    },
    hide() {
      visible = false; root.hidden = true; root.classList.remove('is-visible');
      renderToken += 1; refreshToken += 1;
    },
    destroy() {
      if (destroyed) return;
      destroyed = true; visible = false; refreshToken += 1; renderToken += 1; cache.clear(); bookmarkBusy.clear();
      root.removeEventListener('change', onChange); root.removeEventListener('keydown', onKeydown); root.removeEventListener('click', onRootClick);
      root.replaceChildren(); root.classList.remove('insights-page', 'is-visible');
      delete root.dataset.insightsReady;
    },
  };
}
