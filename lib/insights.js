import { parsePgn } from './game.js';
import { CLASSIFICATIONS, detectOpening, phaseForPosition, upgradeReview } from './review.js';
import { canRescore, reviewIsUsable, reviewNeedsRescoring } from './review-compat.js';
import { accuracyForLosses } from './scoring.js';
import { diagnose, THEMES } from './coach.js';

const PHASES = Object.freeze([
  { key: 'opening', label: 'Opening' },
  { key: 'middlegame', label: 'Middlegame' },
  { key: 'endgame', label: 'Endgame' },
]);
const MAJOR_ERRORS = new Set(['inaccuracy', 'mistake', 'miss', 'blunder']);
const SERIOUS_ERRORS = new Set(['mistake', 'miss', 'blunder']);
const VALID_RESULTS = new Set(['1-0', '0-1', '1/2-1/2']);
const STANDARD_START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -';

function round(value, places = 1) {
  if (!Number.isFinite(value)) return null;
  const power = 10 ** places;
  return Math.round(value * power) / power;
}

function ratio(numerator, denominator) {
  return denominator ? round(numerator / denominator * 100, 1) : null;
}

function meaningful(value) {
  const text = typeof value === 'string' ? value.normalize('NFKC').trim().replace(/\s+/g, ' ') : '';
  return text && text !== '?' ? text : null;
}

export function normalizePlayerName(value) {
  return meaningful(value)?.toLowerCase() || '';
}

function canonicalPgn(value) {
  return String(value || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
}

function dateDetails(headers, record) {
  const match = /^(\d{4})[.\-/](\d{2})[.\-/](\d{2})$/.exec(meaningful(headers.Date) || '');
  if (match && !match.slice(1).some(part => part.includes('?'))) {
    const date = `${match[1]}-${match[2]}-${match[3]}`, timestamp = Date.parse(`${date}T00:00:00Z`);
    if (Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === date) return { date, timestamp, dateSource: 'pgn' };
  }
  const timestamp = Number(record.createdAt || record.updatedAt || 0);
  if (!Number.isFinite(timestamp) || timestamp <= 0) return { date: null, timestamp: 0, dateSource: null };
  return { date: new Date(timestamp).toISOString().slice(0, 10), timestamp, dateSource: 'saved' };
}

/** Openings are grouped by family, so every Sicilian counts as a Sicilian. */
function openingFor(game, review) {
  const reviewed = review?.summary?.opening, family = (name) => meaningful(String(name || '').split(':')[0]);
  if (meaningful(reviewed?.name) && reviewed.name !== 'Unnamed opening') return { name: family(reviewed.family || reviewed.name), eco: meaningful(reviewed.eco), source: 'review' };
  const headerName = family(game.headers.Opening);
  if (headerName) return { name: headerName, eco: meaningful(game.headers.ECO), source: 'header' };
  const detected = detectOpening(game);
  return { name: family(detected?.name) || 'Unclassified opening', eco: meaningful(detected?.eco), source: 'local' };
}

/** Reviews from older versions are put on today's scale before being compared. */
function comparableReview(record, game) {
  if (!reviewIsUsable(record.review, game)) return null;
  if (!reviewNeedsRescoring(record.review)) return record.review;
  return canRescore(record.review) ? upgradeReview(record.review, game) : null;
}

function playerFromHeader(value) {
  const name = meaningful(value);
  return name ? { key: normalizePlayerName(name), name } : null;
}

/** Parse one saved record into the stable local representation used by Insights. */
export function prepareInsightGame(record) {
  if (!record || typeof record !== 'object' || typeof record.pgn !== 'string') return null;
  let game;
  try { game = parsePgn(record.pgn); } catch { return null; }
  const white = playerFromHeader(game.headers.White), black = playerFromHeader(game.headers.Black);
  const ambiguous = Boolean(white?.key && white.key === black?.key);
  const review = comparableReview(record, game);
  return {
    id: typeof record.id === 'string' && record.id ? record.id : `unsaved-${canonicalPgn(record.pgn).length}`,
    title: meaningful(record.title) || game.title,
    pgn: canonicalPgn(record.pgn), game, white, black, ambiguous,
    result: VALID_RESULTS.has(game.result) ? game.result : '*',
    opening: openingFor(game, review), review, reviewed: Boolean(review),
    createdAt: Number(record.createdAt || 0) || 0,
    updatedAt: Number(record.updatedAt || record.createdAt || 0) || 0,
    ...dateDetails(game.headers, record),
  };
}

function preferredDuplicate(current, candidate) {
  if (candidate.reviewed !== current.reviewed) return candidate.reviewed ? candidate : current;
  if (candidate.updatedAt !== current.updatedAt) return candidate.updatedAt > current.updatedAt ? candidate : current;
  if (candidate.createdAt !== current.createdAt) return candidate.createdAt > current.createdAt ? candidate : current;
  return String(candidate.id).localeCompare(String(current.id)) < 0 ? candidate : current;
}

export function assembleInsightsDataset(prepared = []) {
  const byPgn = new Map(); let invalidCount = 0, duplicateCount = 0;
  for (const candidate of Array.isArray(prepared) ? prepared : []) {
    if (!candidate?.game || !candidate.pgn) { invalidCount += 1; continue; }
    const existing = byPgn.get(candidate.pgn);
    if (existing) { duplicateCount += 1;byPgn.set(candidate.pgn, preferredDuplicate(existing, candidate)); }
    else byPgn.set(candidate.pgn, candidate);
  }
  const games = [...byPgn.values()].sort((a, b) => b.timestamp - a.timestamp || b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
  const playerMap = new Map(); let ambiguousCount = 0;
  for (const entry of games) {
    if (entry.ambiguous) { ambiguousCount += 1;continue; }
    for (const player of [entry.white, entry.black]) {
      if (!player?.key) continue;
      let aggregate = playerMap.get(player.key);
      if (!aggregate) { aggregate = { key: player.key, name: player.name, games: 0, reviewed: 0, variants: new Map() };playerMap.set(player.key, aggregate); }
      aggregate.games += 1;if (entry.reviewed) aggregate.reviewed += 1;
      aggregate.variants.set(player.name, (aggregate.variants.get(player.name) || 0) + 1);
    }
  }
  const players = [...playerMap.values()].map(player => ({
    key: player.key,
    name: [...player.variants].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] || player.name,
    games: player.games, reviewed: player.reviewed,
  })).sort((a, b) => b.games - a.games || a.name.localeCompare(b.name));
  return { games, players, duplicateCount, invalidCount, ambiguousCount };
}

export function buildInsightsDataset(records = []) {
  return assembleInsightsDataset((Array.isArray(records) ? records : []).map(prepareInsightGame));
}

function sideFor(game, key) {
  if (game.ambiguous) return null;
  if (game.white?.key === key) return 'w';
  if (game.black?.key === key) return 'b';
  return null;
}

function outcomeFor(result, color) {
  if (!VALID_RESULTS.has(result)) return 'unfinished';
  if (result === '1/2-1/2') return 'draw';
  return (result === '1-0') === (color === 'w') ? 'win' : 'loss';
}

function emptyRecord() { return { games: 0, completed: 0, wins: 0, draws: 0, losses: 0, unfinished: 0, winRate: null, scoreRate: null }; }
function finishRecord(item) { return { ...item, winRate: ratio(item.wins, item.completed), scoreRate: ratio(item.wins + item.draws * .5, item.completed) }; }
function addOutcome(item, outcome) {
  item.games += 1;
  if (outcome === 'unfinished') item.unfinished += 1;
  else {
    item.completed += 1;
    if (outcome === 'win') item.wins += 1;
    else if (outcome === 'draw') item.draws += 1;
    else item.losses += 1;
  }
}

function ordinaryCentipawnLoss(reviewed, positions, index) {
  if (!Number.isFinite(reviewed?.loss) || reviewed.loss < 0) return null;
  const before = positions?.[index], after = positions?.[index + 1];
  if (Number.isFinite(before?.mate) || Number.isFinite(after?.mate)) return null;
  const kind = reviewed?.scoreChange?.kind;
  if (kind !== undefined && kind !== null) return kind === 'centipawn' ? reviewed.loss : null;
  return Number.isFinite(before?.cp) && Number.isFinite(after?.cp) ? reviewed.loss : null;
}

function selectedReviewMoves(entry, color) {
  if (!entry.review) return [];
  return entry.review.moves.map((reviewed, index) => {
    if (reviewed?.color !== color) return null;
    const original = entry.game.moves[index];if (!original) return null;
    const phase = PHASES.some(item => item.key === reviewed.phase) ? reviewed.phase : phaseForPosition(original.before, {
      standardStart: entry.game.initialFen.split(' ').slice(0, 4).join(' ') === STANDARD_START, ply: original.ply,
    });
    return { ...reviewed, ply: original.ply, color, phase,
      accuracy: Number.isFinite(reviewed.accuracy) && reviewed.accuracy >= 0 && reviewed.accuracy <= 100 ? reviewed.accuracy : null,
      scoredLoss: Number.isFinite(reviewed.loss) && reviewed.loss >= 0 ? reviewed.loss : null,
      loss: ordinaryCentipawnLoss(reviewed, entry.review.positions, index),
      classification: CLASSIFICATIONS.includes(reviewed.classification) ? reviewed.classification : null };
  }).filter(Boolean);
}

/** Accuracy of one game's moves, on the same scale as the game report. */
function accuracyOf(moves) { return accuracyForLosses(moves.map(move => move.scoredLoss).filter(Number.isFinite)); }

function qualityFor(entries) {
  const scored = entries.map(item => ({ moves: item.reviewMoves.filter(move => Number.isFinite(move.scoredLoss)) })).filter(item => item.moves.length);
  const losses = entries.flatMap(item => item.reviewMoves).filter(move => Number.isFinite(move.loss));
  // The average of each game's accuracy, so it matches the reports it comes from.
  return { score: scored.length ? round(scored.reduce((sum, item) => sum + accuracyOf(item.moves), 0) / scored.length, 1) : null,
    moves: scored.reduce((sum, item) => sum + item.moves.length, 0), games: scored.length,
    averageLoss: losses.length ? round(losses.reduce((sum, move) => sum + move.loss, 0) / losses.length, 1) : null,
    lossMoves: losses.length };
}

const opponentOf = entry => (entry.color === 'w' ? entry.game.black : entry.game.white)?.name || 'opponent';

/** Kinds of serious error that keep coming back, most costly first. */
function recurringThemes(entries) {
  const groups = new Map();
  for (const entry of entries.filter(item => item.game.review).slice(0, 60)) {
    for (const move of entry.reviewMoves) {
      if (!SERIOUS_ERRORS.has(move.classification)) continue;
      let theme;
      try { ({ theme } = diagnose(entry.game.game, entry.game.review, move.ply)); } catch { continue; }
      const group = groups.get(theme) || { theme, count: 0, cost: 0, games: new Set(), links: [] };
      group.count += 1; group.cost += move.points || 0; group.games.add(entry.game.id);
      group.links.push({ gameId: entry.game.id, ply: move.ply, label: `${move.san} vs ${opponentOf(entry)}` });
      groups.set(theme, group);
    }
  }
  return [...groups.values()].filter(group => group.games.size >= 2).sort((a, b) => b.cost - a.cost).slice(0, 3).map(group => ({
    key: `theme-${group.theme}`, title: THEMES[group.theme].label, value: `${group.count} times`,
    detail: `${THEMES[group.theme].advice} This cost you in ${group.games.size} games.`, evidence: { games: group.games.size, moves: group.count }, links: group.links.slice(0, 3),
  }));
}

function evaluationValue(evaluation) {
  if (Number.isFinite(evaluation?.mate)) return Math.sign(evaluation.mate) * 100_000;
  if (Number.isFinite(evaluation?.cp)) return evaluation.cp;
  return Number.isFinite(evaluation?.value) ? evaluation.value : null;
}

function swingEvidence(item) {
  let worse = null, ahead = null;
  for (const [index, evaluation] of (item.game.review?.positions || []).entries()) {
    const white = evaluationValue(evaluation);if (!Number.isFinite(white)) continue;
    const value = white * (item.color === 'w' ? 1 : -1);
    if (!worse || value < worse.value) worse = { value, ply: index };
    if (!ahead || value > ahead.value) ahead = { value, ply: index };
  }
  return { worse, ahead };
}

function notice(games, reviewed) {
  if (!games) return 'Choose a player with saved games to begin.';
  if (games < 3) return `Early look: ${games} saved game${games === 1 ? '' : 's'}. Patterns become more useful with at least 3 games.`;
  if (!reviewed) return `Results cover ${games} games. Review some to add accuracy and patterns.`;
  if (reviewed < 3) return `Results cover ${games} games; accuracy covers ${reviewed} reviewed game${reviewed === 1 ? '' : 's'}.`;
  return ``;
}

function emptyInsights(filters, player = null) {
  return {
    player, filters,
    coverage: { games: 0, completed: 0, reviewed: 0, reviewedMoves: 0, dated: 0, notice: notice(0, 0) },
    record: finishRecord(emptyRecord()), quality: { score: null, moves: 0, games: 0, averageLoss: null, lossMoves: 0 },
    phases: PHASES.map(phase => ({ ...phase, score: null, moves: 0, games: 0, errors: 0, errorsPer100: null })),
    openings: [],
    colors: ['w', 'b'].map(key => ({ key, label: key === 'w' ? 'As White' : 'As Black', ...finishRecord(emptyRecord()), quality: null, reviewedMoves: 0 })),
    classifications: CLASSIFICATIONS.map(key => ({ key, count: 0, rate: null })),
    trend: [], patterns: [], tips: [], games: [],
  };
}

function openingAggregates(entries) {
  const groups = new Map();
  for (const entry of entries) {
    const key = normalizePlayerName(entry.game.opening.name);
    let item = groups.get(key);
    if (!item) { item = { key, name: entry.game.opening.name, eco: entry.game.opening.eco, source: entry.game.opening.source, entries: [], ...emptyRecord() };groups.set(key, item); }
    item.entries.push(entry);addOutcome(item, entry.outcome);
    if (entry.game.opening.eco) { item.codes ??= new Set(); item.codes.add(entry.game.opening.eco); const codes = [...item.codes].sort(); item.eco = codes.length === 1 ? codes[0] : `${codes[0]}–${codes.at(-1)}`; }
    if (entry.game.opening.source === 'review') item.source = 'review';
  }
  return [...groups.values()].map(item => {
    const quality = qualityFor(item.entries), finished = finishRecord(item);
    return { key: item.key, name: item.name, eco: item.eco || null, source: item.source,
      games: finished.games, completed: finished.completed, wins: finished.wins, draws: finished.draws,
      losses: finished.losses, unfinished: finished.unfinished, winRate: finished.winRate, scoreRate: finished.scoreRate,
      reviewed: quality.games, quality: quality.score, reviewedMoves: quality.moves };
  }).sort((a, b) => b.games - a.games || a.name.localeCompare(b.name));
}

function patternsAndTips(entries, phases, openings, quality) {
  const patterns = recurringThemes(entries), tips = [];
  const castleGames = entries.filter(item => item.game.game.moves.some(move => move.color === item.color && (/^[kq]$/.test(move.flags) || /^O-O/.test(move.san))));
  if (entries.length) patterns.push({ key: 'castling', title: 'Castling', value: `${ratio(castleGames.length, entries.length)}%`,
    detail: `Castled in ${castleGames.length} of ${entries.length} saved games.`, evidence: { games: entries.length, moves: 0 },
    links: castleGames.slice(0, 3).map(item => ({ gameId: item.game.id, ply: item.game.game.moves.find(move => move.color === item.color && (/^[kq]$/.test(move.flags) || /^O-O/.test(move.san)))?.ply || 0, label: `vs ${opponentOf(item)}` })) });
  const weakestErrors = [...phases].filter(phase => phase.moves >= 3).sort((a, b) => (b.errorsPer100 || 0) - (a.errorsPer100 || 0))[0];
  if (weakestErrors?.errors) patterns.push({ key: 'error-phase', title: `${weakestErrors.label} needs the most care`, value: `${weakestErrors.errorsPer100} per 100`,
    detail: `${weakestErrors.errors} flagged moves across ${weakestErrors.moves} reviewed ${weakestErrors.label.toLowerCase()} moves.`,
    evidence: { games: weakestErrors.games, moves: weakestErrors.moves }, links: entries.flatMap(item => item.reviewMoves.filter(move => move.phase === weakestErrors.key && MAJOR_ERRORS.has(move.classification)).map(move => ({ gameId: item.game.id, ply: move.ply, label: `${move.san}, ${move.classification}` }))).slice(0, 3) });
  const swings = entries.filter(item => item.game.review).map(item => ({ item, ...swingEvidence(item) }));
  const comebackEligible = swings.filter(row => row.item.outcome === 'win' && row.worse);
  const comebacks = comebackEligible.filter(row => row.worse.value <= -200);
  if (comebackEligible.length) patterns.push({ key: 'comebacks', title: 'Wins after a difficult position', value: String(comebacks.length),
    detail: `${comebacks.length} of ${comebackEligible.length} reviewed wins came after being at least 2 pawns behind.`, evidence: { games: comebackEligible.length, moves: 0 },
    links: comebacks.slice(0, 3).map(row => ({ gameId: row.item.game.id, ply: row.worse.ply, label: `vs ${opponentOf(row.item)}` })) });
  const slipEligible = swings.filter(row => row.item.outcome === 'loss' && row.ahead);
  const slips = slipEligible.filter(row => row.ahead.value >= 200);
  if (slipEligible.length) patterns.push({ key: 'lost-advantages', title: 'Losses after an advantage', value: String(slips.length),
    detail: `${slips.length} of ${slipEligible.length} reviewed losses came after being at least 2 pawns ahead.`, evidence: { games: slipEligible.length, moves: 0 },
    links: slips.slice(0, 3).map(row => ({ gameId: row.item.game.id, ply: row.ahead.ply, label: `vs ${opponentOf(row.item)}` })) });
  if (entries.length < 3) tips.push({ key: 'sample', title: 'Build the sample', text: 'Save at least 3 games for steadier suggestions.', evidence: { games: entries.length, moves: quality.moves } });
  if (!quality.games) tips.push({ key: 'reviews', title: 'Review a few games', text: 'Reviewed games add accuracy, phases and recurring mistakes to this page.', evidence: { games: entries.length, moves: 0 } });
  if (entries.length >= 3 && quality.games >= 3) {
    const weakest = [...phases].filter(phase => phase.moves >= 5 && phase.score !== null).sort((a, b) => a.score - b.score)[0];
    if (weakest) tips.push({ key: `phase-${weakest.key}`, title: `Revisit the ${weakest.label.toLowerCase()}`, text: `Your ${weakest.label.toLowerCase()} accuracy is ${weakest.score}% across ${weakest.moves} reviewed moves, the lowest of the three phases.`, evidence: { games: weakest.games, moves: weakest.moves } });
    const opening = openings.filter(item => item.completed >= 3 && item.scoreRate !== null).sort((a, b) => a.scoreRate - b.scoreRate || b.games - a.games)[0];
    if (opening && opening.scoreRate < 50) tips.push({ key: `opening-${opening.key}`, title: `Study ${opening.name}`, text: `You scored ${opening.scoreRate}% across ${opening.completed} finished games. Look at where those games turned before changing your repertoire.`, evidence: { games: opening.games, moves: opening.reviewedMoves } });
  }
  return { patterns, tips };
}

/** Aggregate one player's saved-game statistics. Engine metrics use reviewed moves only. */
export function computePlayerInsights(dataset, playerKey, options = {}) {
  const key = normalizePlayerName(playerKey), color = ['w', 'b'].includes(options.color) ? options.color : 'all';
  const limit = [20, 50].includes(Number(options.limit)) ? Number(options.limit) : 'all';
  const opening = typeof options.opening === 'string' ? options.opening : '', filters = { color, limit, opening };
  const player = dataset?.players?.find(candidate => candidate.key === key) || null;
  if (!player) return emptyInsights(filters);
  let entries = (dataset.games || []).map(game => {
    const side = sideFor(game, key);if (!side) return null;
    return { game, color: side, outcome: outcomeFor(game.result, side), reviewMoves: selectedReviewMoves(game, side) };
  }).filter(Boolean);
  if (color !== 'all') entries = entries.filter(item => item.color === color);
  if (opening) entries = entries.filter(item => normalizePlayerName(item.game.opening.name) === opening);
  entries.sort((a, b) => b.game.timestamp - a.game.timestamp || b.game.updatedAt - a.game.updatedAt || a.game.id.localeCompare(b.game.id));
  if (limit !== 'all') entries = entries.slice(0, limit);
  const record = emptyRecord();for (const item of entries) addOutcome(record, item.outcome);
  const quality = qualityFor(entries);
  const phases = PHASES.map(phase => {
    const grouped = entries.map(entry => ({ entry, moves: entry.reviewMoves.filter(move => move.phase === phase.key) }));
    const moves = grouped.flatMap(item => item.moves).filter(move => Number.isFinite(move.scoredLoss));
    const errors = moves.filter(move => MAJOR_ERRORS.has(move.classification));
    // Weighted by moves: one good endgame move should not count as much as thirty.
    const weighted = grouped.map(item => item.moves.filter(move => Number.isFinite(move.scoredLoss))).filter(list => list.length).reduce((sum, list) => sum + accuracyOf(list) * list.length, 0);
    return { ...phase, score: moves.length ? round(weighted / moves.length, 1) : null,
      moves: moves.length, games: grouped.filter(item => item.moves.some(move => Number.isFinite(move.scoredLoss))).length,
      errors: errors.length, errorsPer100: ratio(errors.length, moves.length) };
  });
  const openings = openingAggregates(entries);
  const colors = ['w', 'b'].map(side => {
    const selected = entries.filter(item => item.color === side), sideRecord = emptyRecord();for (const item of selected) addOutcome(sideRecord, item.outcome);
    const sideQuality = qualityFor(selected);
    return { key: side, label: side === 'w' ? 'As White' : 'As Black', ...finishRecord(sideRecord), quality: sideQuality.score, reviewedMoves: sideQuality.moves };
  });
  const allMoves = entries.flatMap(item => item.reviewMoves).filter(move => move.classification);
  const classifications = CLASSIFICATIONS.map(classification => { const count = allMoves.filter(move => move.classification === classification).length;return { key: classification, count, rate: ratio(count, allMoves.length) }; });
  const games = entries.map(item => {
    const opponent = item.color === 'w' ? item.game.black?.name : item.game.white?.name, gameQuality = qualityFor([item]);
    return { id: item.game.id, title: item.game.title, opponent: opponent || 'Unknown opponent', color: item.color,
      result: item.game.result, outcome: item.outcome, date: item.game.date, timestamp: item.game.timestamp,
      opening: item.game.opening.name, openingKey: normalizePlayerName(item.game.opening.name), reviewed: item.game.reviewed,
      quality: gameQuality.score, plies: item.game.game.moves.length };
  });
  const trend = [...games].reverse().map(game => ({ gameId: game.id, date: game.date, timestamp: game.timestamp, label: game.opponent,
    outcome: game.outcome, score: game.outcome === 'win' ? 1 : game.outcome === 'draw' ? .5 : game.outcome === 'loss' ? 0 : null,
    quality: game.quality, opening: game.opening, color: game.color }));
  const suggestions = patternsAndTips(entries, phases, openings, quality), completed = finishRecord(record);
  return { player, filters,
    coverage: { games: entries.length, completed: completed.completed, reviewed: quality.games, reviewedMoves: quality.moves, dated: entries.filter(item => item.game.date).length, notice: notice(entries.length, quality.games) },
    record: completed, quality, phases, openings, colors, classifications, trend,
    patterns: suggestions.patterns, tips: suggestions.tips, games };
}
