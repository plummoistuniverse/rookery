'use strict';

/*
 * Real-browser checks of the unpacked extension.
 *
 *     node tests/browser.cjs                          # this folder
 *     ROOKERY_ROOT=dist/rookery-2.0.0 node tests/browser.cjs
 *     node tests/browser.cjs journey review           # only some groups
 *
 * Every group gets its own throwaway Chrome profile, so the groups run side by
 * side and never touch your own browser. Set ROOKERY_SHOTS to a folder to keep
 * screenshots. Needs Playwright (npm install --no-save playwright) and Chrome;
 * ROOKERY_PLAYWRIGHT can point at a copy installed elsewhere.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(process.env.ROOKERY_PLAYWRIGHT || 'playwright');

const root = path.resolve(process.env.ROOKERY_ROOT || path.join(__dirname, '..'));
const shots = process.env.ROOKERY_SHOTS;
const SHORT = '[Event "Lunch game"]\n[White "Robin"]\n[Black "Kaya"]\n[Result "1-0"]\n[WhiteElo "1100"]\n[BlackElo "1090"]\n[TimeControl "600"]\n\n1. e4 {[%clk 0:09:58]} e5 {[%clk 0:09:57]} 2. Bc4 {[%clk 0:09:50]} Nc6 {[%clk 0:09:51]} 3. Qh5 {[%clk 0:09:41]} Nf6 {[%clk 0:09:49]} 4. Qxf7# {[%clk 0:09:38]} 1-0';
const GAMES = [
  ['Robin', 'Kaya', '0-1', '2026.05.01', '1. e4 e5 2. Nf3 Nc6 3. Bc4 Nd4 4. Nxe5 Qg5 5. Nxf7 Qxg2 6. Rf1 Qxe4+ 7. Be2 Nf3#'],
  ['Kaya', 'Robin', '1-0', '2026.05.02', '1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 g6 6. Be3 Nd5 7. exd5 a6 8. Be2 Bg7 9. O-O Nc6 10. dxc6 bxc6'],
  ['Ivo', 'Robin', '0-1', '2026.05.03', '1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Nbd7 5. cxd5 exd5 6. Nxd5 Nxd5 7. Bxd8 Bb4+ 8. Qd2 Bxd2+ 9. Kxd2 Kxd8'],
  ['Ivo', 'Robin', '1/2-1/2', '2026.05.04', '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O 9. h3 Bb7 10. d4 Re8'],
];

/** Where two saved values first differ, short enough to read in a failure. */
function firstDifference(a, b, at = '') {
  if (a === b) return null;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return `${at}: ${JSON.stringify(a)?.slice(0, 80)} became ${JSON.stringify(b)?.slice(0, 80)}`;
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) { const found = firstDifference(a[key], b[key], `${at}/${key}`); if (found) return found; }
  return null;
}

const groups = {
  async journey({ check, page, open, errors, id, context }) {
    await check('a first visit shows the castle and a full, unnamed board', async () => {
      await open('index.html');
      assert.equal(await page.locator('body.world-entered').count(), 0);
      await page.click('#enter-courtyard');
      await page.waitForFunction(() => document.body.classList.contains('world-entered'));
      assert.equal(await page.locator('#board [data-square]').count(), 64);
      assert.equal(await page.locator('#board .piece svg, #board .piece-shell svg').count(), 32);
      assert.deepEqual([await page.textContent('#top-player-name'), await page.textContent('#bottom-player-name')], ['', ''], 'no player names before a game is loaded');
      assert.equal(await page.textContent('#library-count'), '0');
    });
    let review;
    await check('the popup imports a pasted game and the engine reviews it', async () => {
      const popup = await context.newPage();
      popup.on('pageerror', (error) => errors.push(`popup: ${error.message}`));
      popup.on('console', (message) => { if (message.type() === 'error') errors.push(`popup: ${message.text()}`); });
      await popup.setViewportSize({ width: 380, height: 600 });
      await popup.goto(`chrome-extension://${id}/popup.html`);
      await popup.fill('#pgn-input', 'not a chess game');
      await popup.waitForFunction(() => /error|bad/.test(document.querySelector('#status').className) || /could not|Expected/i.test(document.querySelector('#status').textContent));
      assert.equal(await popup.isDisabled('#review-button'), true);
      await popup.fill('#pgn-input', SHORT);
      await popup.waitForSelector('#review-button:not([disabled])');
      assert.equal(await popup.textContent('#white-name'), 'Robin');
      const opened = context.waitForEvent('page');
      await popup.click('#review-button');
      review = await opened;
      review.on('pageerror', (error) => errors.push(`review: ${error.message}`));
      await review.waitForFunction(() => window.ROOKERY_READY && document.body.classList.contains('world-entered'), null, { timeout: 15_000 });
      await review.waitForSelector('#pane-summary .summary-content > *', { timeout: 60_000 });
      if (!popup.isClosed()) await popup.close();
      const saved = await review.evaluate(async () => { const { listGames } = await import('/lib/store.js'); return listGames(); });
      assert.equal(saved.length, 1);
      assert.equal(saved[0].review.analysisVersion, 3);
      assert.equal(saved[0].review.moves[5].classification, 'blunder', '3... Nf6 allows mate');
      assert.equal(saved[0].review.positions.at(-1).terminal, 'checkmate');
      assert.ok(saved[0].review.positions[0].lines.length >= 2);
    });
    await check('it asks who you are once and remembers the answer', async () => {
      await review.click('#identity-white');
      await review.waitForFunction(async () => { const { getSettings } = await import('/lib/store.js'); return (await getSettings()).playerNames.includes('Robin'); });
      await review.reload();
      await review.waitForFunction(() => window.ROOKERY_READY);
      assert.equal(await review.isHidden('#identity-ask'), true);
      assert.match(await review.textContent('#summary-content'), /You/);
      assert.match(await review.textContent('#coach-text'), /You won/);
    });
    await check('importing the same game again reopens its review', async () => {
      await review.click('#new-game');
      await review.fill('#pgn-input', SHORT);
      await review.waitForSelector('#import-submit:not([disabled])');
      await review.click('#import-submit');
      await review.waitForFunction(() => /already had a review/.test(document.querySelector('#toast').textContent));
      assert.equal(await review.textContent('#library-count'), '1');
    });
    await check('stopping a review leaves the game usable', async () => {
      await review.click('#new-game');
      await review.fill('#pgn-input', '[White "A"]\n[Black "B"]\n[Result "*"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O 9. h3 Nb8 10. d4 Nbd7 *');
      await review.waitForSelector('#import-submit:not([disabled])');
      await review.click('#import-submit');
      await review.waitForSelector('#review-progress:not([hidden])');
      await review.click('#cancel-review');
      await review.waitForSelector('#review-start:not([hidden])');
      await review.click('#last-move');
      assert.match(await review.textContent('#move-counter'), /10/);
      await review.close();
    });
  },

  async review({ check, page, open, seed, shot }) {
    const ids = await seed({ names: ['Robin'] });
    await open(`index.html?game=${ids[1]}`);
    const title = () => page.textContent('#coach-title');
    const play = async (uci) => { await page.click(`#board [data-square=${uci.slice(0, 2)}]`); await page.click(`#board [data-square=${uci.slice(2, 4)}]`); };
    const stored = (index) => page.evaluate(async (id) => { const { getGame } = await import('/lib/store.js'); return getGame(id); }, ids[index]);
    await check('Next walks through every key moment for your side', async () => {
      const dots = await page.locator('#moment-dots button').count();
      assert.ok(dots >= 2);
      const seen = [];
      for (let index = 0; index < dots; index += 1) { await page.click('#next-moment'); await page.waitForTimeout(80); seen.push(await page.textContent('#move-counter')); }
      assert.equal(new Set(seen).size, dots);
      await shot('review-moment');
    });
    await check('retry gives hints, rejects a weak move and accepts the best one', async () => {
      const { review } = await stored(1), error = review.moves.find((move) => move.color === 'b' && ['blunder', 'mistake', 'miss'].includes(move.classification));
      await page.click('#tab-moves');
      await page.click(`#move-list [data-ply="${error.ply}"]`);
      await page.click('[data-coach-action=retry]');
      await page.click('[data-coach-action=hint]');
      assert.match(await page.textContent('#coach-text'), /./);
      await play(error.bestMove);
      await page.waitForFunction(() => /First try|That’s it/.test(document.querySelector('#coach-title').textContent), null, { timeout: 15_000 });
      const wrong = await page.evaluate(async ({ fen, best }) => { const { Chess } = await import('/lib/game.js'); const moves = new Chess(fen).moves({ verbose: true }); const pick = moves.find((move) => move.piece === 'p' && `${move.from}${move.to}` !== best && !move.captured && /^[ah]/.test(move.from)); return `${pick.from}${pick.to}`; }, { fen: review.positions[error.ply - 1].fen, best: error.bestMove });
      await page.keyboard.press('Escape');
      await page.click('[data-coach-action=retry]');
      await play(wrong);
      await page.waitForFunction(() => document.querySelector('[data-coach-action=again]'), null, { timeout: 15_000 });
      await page.click('[data-coach-action=solution]');
      assert.match(await title(), /was the move/);
      await page.keyboard.press('Escape');
    });
    await check('your own ideas are evaluated live, by click and by drag', async () => {
      await page.keyboard.press('Home');
      await play('d2d4');
      await page.waitForFunction(() => /^d4/.test(document.querySelector('#coach-title').textContent) && !/Checking/.test(document.querySelector('#coach-text').textContent), null, { timeout: 15_000 });
      const box = async (square) => { const { x, y, width, height } = await page.locator(`#board [data-square=${square}]`).boundingBox(); return [x + width / 2, y + height / 2]; };
      const [fromX, fromY] = await box('d7'), [toX, toY] = await box('d5');
      await page.mouse.move(fromX, fromY);
      await page.mouse.down();
      await page.mouse.move((fromX + toX) / 2, (fromY + toY) / 2, { steps: 4 });
      await page.mouse.move(toX, toY, { steps: 4 });
      await page.mouse.up();
      await page.waitForFunction(() => /d5/.test(document.querySelector('#coach-title').textContent), null, { timeout: 5_000 }).catch(async () => assert.fail(`after dragging: ${await title()} / ${await page.textContent('#move-counter')}`));
      await page.click('[data-coach-action=back]');
      assert.match(await page.textContent('#move-counter'), /Start/);
    });
    await check('keyboard, autoplay, flip and threats respond', async () => {
      await page.keyboard.press('ArrowRight');
      assert.match(await page.textContent('#move-counter'), /1\. e4/);
      const corner = () => page.locator('#board [data-square]').first().getAttribute('data-square');
      const before = await corner();
      await page.keyboard.press('f');
      assert.notEqual(await corner(), before);
      await page.keyboard.press('t');
      assert.equal(await page.getAttribute('#toggle-threats', 'aria-pressed'), 'true');
      await page.keyboard.press('t');
      await page.keyboard.press('Home');
      await page.click('#autoplay');
      await page.waitForFunction(() => /2\./.test(document.querySelector('#move-counter').textContent), null, { timeout: 8_000 });
      await page.click('#autoplay');
      await page.keyboard.press('End');
      assert.match(await page.textContent('#move-counter'), /10… bxc6/);
      await page.keyboard.press('Home');
      await page.keyboard.press('ArrowDown');
      assert.equal(await page.locator('#moment-dots .current').count(), 1);
    });
    await check('the report links to moves and can follow either side', async () => {
      await page.click('#tab-summary');
      await page.locator('#summary-content [data-count-class]:not([disabled])').first().click();
      assert.equal(await page.getAttribute('#tab-moves', 'aria-selected'), 'true');
      await page.click('#tab-summary');
      const mine = await page.locator('#moment-dots button').count();
      await page.click('#summary-content [data-focus=both]');
      await page.waitForFunction((count) => document.querySelectorAll('#moment-dots button').length >= count, mine);
      await page.click('#summary-content [data-focus=you]');
      const report = await page.textContent('#summary-content');
      for (const words of ['Accuracy', 'Game rating', 'Key moments', 'Opening', 'Sicilian Defense']) assert.match(report, new RegExp(words));
      await shot('review-report');
    });
    await check('shared files are a real PNG and a PGN that reads back', async () => {
      await page.click('#share-review');
      await page.waitForTimeout(500);
      const save = async (button) => { const [download] = await Promise.all([page.waitForEvent('download'), page.click(button)]); return { name: download.suggestedFilename(), data: fs.readFileSync(await download.path()) }; };
      const image = await save('#share-image'), pgn = await save('#share-pgn');
      assert.match(image.name, /\.png$/);
      assert.equal(image.data.readUInt32BE(16), 960);
      assert.match(pgn.name, /\.pgn$/);
      const moves = await page.evaluate(async (text) => { const { parsePgn } = await import('/lib/game.js'); return parsePgn(text).moves.length; }, pgn.data.toString());
      assert.equal(moves, 20);
      await page.locator('#share-dialog [data-close-dialog]').first().click();
    });
    await check('a promotion asks which piece you want', async () => {
      await page.click('#new-game');
      await page.fill('#pgn-input', '[White "P"]\n[Black "Q"]\n[Result "*"]\n[SetUp "1"]\n[FEN "7k/P7/8/8/8/8/8/K7 w - - 0 1"]\n\n1. Kb2 Kg7 *');
      await page.waitForSelector('#import-submit:not([disabled])');
      await page.click('#import-submit');
      await page.waitForSelector('#review-progress', { state: 'hidden', timeout: 30_000 });
      await page.keyboard.press('Home');
      await play('a7a8');
      await page.click('#promotion-choices button >> nth=3');
      await page.waitForFunction(() => /a8=N/.test(document.querySelector('#coach-title').textContent), null, { timeout: 15_000 });
    });
  },

  async library({ check, page, open, seed, shot }) {
    const ids = await seed({ names: ['Robin'], oldReview: 3 });
    await open('index.html?view=library');
    await check('reviews from Rookery 1.4 are re-scored, not lost', async () => {
      await page.waitForFunction(() => /Updated the scores of 1 older review/.test(document.querySelector('#toast').textContent), null, { timeout: 10_000 });
      const record = await page.evaluate(async (id) => { const { getGame } = await import('/lib/store.js'); return getGame(id); }, ids[3]);
      assert.equal(record.review.analysisVersion, 3);
      assert.equal(record.review.rescored, true);
    });
    await check('the library shows outcomes, searches and opens famous games', async () => {
      assert.equal(await page.locator('.library-card').count(), 4);
      assert.deepEqual((await page.locator('.outcome-tag').allTextContents()).sort(), ['Drew', 'Lost', 'Lost', 'Won']);
      await page.fill('#library-search', 'sicilian');
      assert.equal(await page.locator('.library-card').count(), 1);
      await page.fill('#library-search', '');
      await shot('library');
      await page.locator('[data-classic-id]').first().click();
      assert.match(await page.textContent('#game-title'), /Morphy/);
      assert.equal(await page.textContent('#library-count'), '4');
    });
    await check('practice grows a plant for a clean solve and remembers it', async () => {
      await page.click('[data-view=practice]');
      await page.waitForSelector('.garden-pot');
      const best = await page.evaluate(async () => { const { buildDeck } = await import('/lib/practice.js'); const { listGames } = await import('/lib/store.js'); return buildDeck(await listGames(), { names: ['Robin'] })[0].bestMove; });
      const due = Number(await page.textContent('#practice-count'));
      await page.locator('.garden-pot').first().click();
      await page.click(`#practice-board [data-square=${best.slice(0, 2)}]`);
      await page.click(`#practice-board [data-square=${best.slice(2, 4)}]`);
      await page.waitForFunction(() => /First try/.test(document.querySelector('.practice-panel h2')?.textContent || ''), null, { timeout: 15_000 });
      await shot('practice');
      await open('index.html?view=practice');
      await page.waitForSelector('.garden-pot');
      assert.equal(await page.textContent('#practice-count').then(Number), due - 1);
      assert.match(await page.textContent('#view-practice'), /Growing/);
    });
    await check('insights follow your games and link back to them', async () => {
      await page.click('[data-view=insights]');
      await page.waitForFunction(() => document.querySelector('#view-insights').dataset.insightsReady === 'true', null, { timeout: 15_000 });
      const words = await page.textContent('#view-insights');
      for (const expected of ['Results', 'Accuracy', 'Openings', 'Sicilian Defense', 'Patterns']) assert.match(words, new RegExp(expected));
      await shot('insights');
      await page.locator('#view-insights button', { hasText: 'Open review' }).first().click();
      await page.waitForFunction(() => !document.querySelector('#view-review').hidden && /Robin/.test(document.querySelector('#game-title').textContent));
    });
    await check('preferences apply at once and survive a reload', async () => {
      await page.click('#settings-button');
      await page.locator('#setting-theme button').nth(2).click();
      await page.selectOption('#setting-soundtrack', 'study');
      await page.locator('#setting-names').fill('Robin; Bobby');
      await page.locator('#setting-names').blur();
      await page.waitForTimeout(150);
      await page.reload();
      await page.waitForFunction(() => window.ROOKERY_READY);
      const settings = await page.evaluate(async () => { const { getSettings } = await import('/lib/store.js'); return getSettings(); });
      assert.deepEqual([settings.boardTheme, settings.soundtrack, settings.playerNames], ['plum', 'study', ['Robin', 'Bobby']]);
      assert.equal(await page.getAttribute('body', 'data-theme'), 'plum');
    });
    await check('a backup file brings the whole library back after it is cleared', async () => {
      const snapshot = () => page.evaluate(async () => {
        const { listGames, getPractice } = await import('/lib/store.js');
        const records = (await listGames()).map(({ updatedAt, ...record }) => record).sort((a, b) => a.id.localeCompare(b.id));
        return JSON.stringify([records, await getPractice()]);
      });
      await open('index.html?view=library');
      const before = await snapshot();
      await page.click('#settings-button');
      const [download] = await Promise.all([page.waitForEvent('download'), page.click('#backup-save')]);
      assert.match(download.suggestedFilename(), /^rookery-backup-\d{4}-\d\d-\d\d\.json$/);
      const file = path.join(os.tmpdir(), `rookery-check-${process.pid}.json`);
      await download.saveAs(file);
      try {
        await page.click('#clear-library');
        await page.click('#confirm-yes');
        await page.waitForFunction(() => document.querySelector('#library-count').textContent === '0');
        await page.setInputFiles('#backup-file', file);
        await page.waitForFunction(() => /Added 4 games\./.test(document.querySelector('#backup-status').textContent), null, { timeout: 15_000 });
        assert.equal(firstDifference(JSON.parse(before), JSON.parse(await snapshot())), null);
        assert.equal(await page.locator('.library-card').count(), 4);
        await page.setInputFiles('#backup-file', file);
        await page.waitForFunction(() => /No new games to add\. 4 games were already here\./.test(document.querySelector('#backup-status').textContent), null, { timeout: 15_000 });
        await page.setInputFiles('#backup-file', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":1}') });
        await page.waitForFunction(() => /not a Rookery backup/.test(document.querySelector('#backup-status').textContent));
        await shot('backup');
      } finally { fs.rmSync(file, { force: true }); }
    });
    await check('the guide credits every part and its licence files open', async () => {
      await open('index.html?view=guide');
      await page.locator('#credits').scrollIntoViewIfNeeded();
      const words = await page.textContent('#credits');
      for (const expected of ['GNU General Public License, version 3', 'no warranty', 'Stockfish', 'chess.js', 'Lichess', 'Pixelify Sans', 'not affiliated']) assert.match(words, new RegExp(expected));
      const files = await page.$$eval('#credits a:not([href^=http])', (links) => links.map((link) => link.getAttribute('href')));
      assert.equal(files.length, 5);
      for (const name of files) assert.ok(await page.evaluate(async (url) => { const answer = await fetch(url); return answer.ok && (await answer.text()).length > 500; }, name), name);
      const publisher = await page.evaluate(async () => (await import('/publisher.js')).PUBLISHER);
      const links = await page.$$eval('#help-links a', (nodes) => nodes.map((node) => node.href));
      assert.equal(links.length, (publisher.source ? 3 : 0) + (publisher.email ? 1 : 0));
      await shot('guide');
    });
    await check('deleting and clearing ask first, then really delete', async () => {
      await open('index.html?view=library');
      await page.locator('[data-delete-game]').first().click();
      await page.click('#confirm-no');
      assert.equal(await page.locator('.library-card').count(), 4);
      await page.locator('[data-delete-game]').first().click();
      await page.click('#confirm-yes');
      await page.waitForFunction(() => document.querySelectorAll('.library-card').length === 3);
      await page.click('#settings-button');
      await page.click('#clear-library');
      await page.click('#confirm-yes');
      await page.waitForFunction(() => document.querySelector('#library-count').textContent === '0');
      const left = await page.evaluate(async () => Object.keys(await chrome.storage.local.get(null)).filter((key) => /game\.|review\.|practice/.test(key)));
      assert.deepEqual(left, []);
    });
  },

  async layout({ check, page, open, seed, shot }) {
    const ids = await seed({ names: ['Robin'] });
    const urls = [`index.html?game=${ids[1]}`, 'index.html?view=library', 'index.html?view=practice', 'index.html?view=insights', 'index.html?view=guide'];
    for (const [width, height] of [[360, 740], [768, 1024], [1000, 760], [1280, 720], [1920, 1080]]) {
      await check(`nothing spills sideways at ${width} by ${height}`, async () => {
        await page.setViewportSize({ width, height });
        for (const url of urls) {
          await open(url);
          await page.waitForTimeout(250);
          const { scroll, view, wide } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, view: document.documentElement.clientWidth, wide: [...document.querySelectorAll('main *')].filter((node) => node.getClientRects().length && node.getBoundingClientRect().right > innerWidth + 1 && !node.closest('.moves-table,.insights-table-wrap,svg,[class*=table]')).slice(0, 3).map((node) => node.className || node.tagName) }));
          assert.ok(scroll <= view, `${url}: ${scroll} > ${view} (${wide})`);
          await shot(`layout-${width}-${url.replace(/.*[=]/, '').slice(0, 8)}`);
        }
      });
    }
    await check('the whole board and its controls fit a laptop screen', async () => {
      await page.setViewportSize({ width: 1280, height: 720 });
      await open(urls[0]);
      const bottom = await page.evaluate(() => document.querySelector('.board-controls').getBoundingClientRect().bottom - innerHeight);
      assert.ok(bottom <= 0, `controls end ${bottom}px below the screen`);
      for (const [width, height] of [[1024, 640], [1100, 700], [1280, 720], [1366, 768]]) {
        await page.setViewportSize({ width, height });
        await page.evaluate(() => { document.querySelector('#move-counter').textContent = '34… Qxf7+'; });
        const spill = await page.evaluate(() => document.querySelector('#flip-board').getBoundingClientRect().right - document.querySelector('.board-column').getBoundingClientRect().right);
        assert.ok(spill <= 4, `buttons run ${spill}px past the board at ${width} by ${height}`);
      }
    });
    await check('every button and field has a name for screen readers', async () => {
      for (const url of urls) {
        await open(url);
        const nameless = await page.evaluate(() => [...document.querySelectorAll('button,input,select,textarea,a[href]')].filter((node) => node.getClientRects().length).filter((node) => !(node.textContent.trim() || node.getAttribute('aria-label') || node.title || node.labels?.length || node.getAttribute('aria-labelledby'))).map((node) => node.outerHTML.slice(0, 120)));
        assert.deepEqual(nameless, [], url);
      }
    });
    await check('reduced motion removes the walk, the dissolve and the sliding pieces', async () => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await open('index.html');
      await page.click('#enter-courtyard');
      await page.waitForFunction(() => document.body.classList.contains('world-entered'), null, { timeout: 1_500 });
      await open(urls[0]);
      await page.click('#next-move');
      const moving = await page.evaluate(() => document.getAnimations().filter((animation) => animation.playState === 'running' && (animation.effect?.getComputedTiming().duration || 0) > 1).length);
      assert.equal(moving, 0);
      await page.emulateMedia({ reducedMotion: null });
    });
  },

  async sound({ check, page, open }) {
    await page.addInitScript(() => {
      const Native = window.AudioContext;
      window.audioContexts = [];
      window.AudioContext = class extends Native { constructor(...args) { super(...args); window.audioContexts.push(this); } };
    });
    await check('nothing audible is created until sound is switched on', async () => {
      await open('index.html');
      await page.click('#enter-courtyard');
      await page.waitForFunction(() => document.body.classList.contains('world-entered'));
      await page.click('#board [data-square=e2]');
      assert.equal(await page.evaluate(() => window.audioContexts.length), 0);
    });
    await check('music starts from the button and stops from it', async () => {
      await page.click('#music-toggle-main');
      await page.waitForFunction(() => window.audioContexts[0]?.state === 'running', null, { timeout: 10_000 });
      assert.equal(await page.getAttribute('#music-toggle-main', 'aria-pressed'), 'true');
      await page.waitForTimeout(500);
      await page.click('#music-toggle-main');
      assert.equal(await page.getAttribute('#music-toggle-main', 'aria-pressed'), 'false');
    });
    await check('both tracks decode in Chrome and loop without a seam', async () => {
      const results = await page.evaluate(async () => {
        const { TRACKS } = await import('/music.js'), out = {};
        for (const [name, track] of Object.entries(TRACKS)) {
          const buffer = await new OfflineAudioContext(2, 1, 44_100).decodeAudioData(await (await fetch(track.url)).arrayBuffer());
          const data = buffer.getChannelData(0), rate = buffer.sampleRate, start = Math.round(track.loopStart * rate), end = Math.round((track.loopStart + track.loopSeconds) * rate), window_ = Math.round(0.2 * rate);
          // The audio after the loop end must match the audio after the loop start.
          let ab = 0, aa = 0, bb = 0, jump = 0, step = 0;
          for (let index = 0; index < window_ && end + index < data.length; index += 1) { const a = data[start + index], b = data[end + index]; ab += a * b; aa += a * a; bb += b * b; }
          jump = Math.abs(data[end - 1] - data[start]);
          for (let index = 1; index < window_; index += 1) step = Math.max(step, Math.abs(data[end - index] - data[end - index - 1]));
          out[name] = { seconds: buffer.duration, needed: track.loopStart + track.loopSeconds, match: ab / Math.sqrt(aa * bb), jump, step, channels: buffer.numberOfChannels };
        }
        return out;
      });
      for (const [name, track] of Object.entries(results)) {
        assert.ok(track.seconds >= track.needed, `${name} is long enough to loop`);
        assert.equal(track.channels, 2);
        assert.ok(track.match > 0.9, `${name} continues smoothly (${track.match.toFixed(3)})`);
        assert.ok(track.jump <= track.step * 2 + 0.004, `${name} has no click (${track.jump.toFixed(4)})`);
      }
    });
  },
};

async function run(name) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), `rookery-${name}-`)), results = [], errors = [], outside = [];
  let context;
  try {
    context = await chromium.launchPersistentContext(profile, {
      headless: true, executablePath: process.env.ROOKERY_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      ignoreDefaultArgs: ['--disable-extensions'], args: ['--enable-unsafe-extension-debugging'], viewport: { width: 1440, height: 900 }, acceptDownloads: true,
    });
    const client = await context.browser().newBrowserCDPSession(), { id } = await client.send('Extensions.loadUnpacked', { path: root });
    context.on('request', (request) => { if (!/^(chrome-extension|data|blob):/.test(request.url())) outside.push(request.url()); });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    const open = async (url) => { await page.goto(`chrome-extension://${id}/${url}`); await page.waitForFunction(() => window.ROOKERY_READY === true, null, { timeout: 15_000 }); };
    const shot = async (label) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${label}.png`) }); } };
    const check = async (label, body) => {
      const started = Date.now();
      try { await body(); results.push(true); console.log(`PASS  ${name}: ${label} (${((Date.now() - started) / 1000).toFixed(1)}s)`); } catch (error) { results.push(false); console.log(`FAIL  ${name}: ${label}\n      ${String(error.message).split('\n').slice(0, 6).join('\n      ')}`); await shot(`fail-${name}-${results.length}`); }
    };
    /** Save games with made-up but repeatable evaluations, so no engine time is needed. */
    const seed = async (options) => {
      await open('index.html');
      return page.evaluate(async ({ games, names, oldReview }) => {
        const [{ Chess, parsePgn }, { buildReview }, { loadOpenings }, tactics, { saveGame, saveReview, setSettings }, { terminalEvaluation }] = await Promise.all(['/lib/game.js', '/lib/review.js', '/lib/openings.js', '/lib/tactics.js', '/lib/store.js', '/lib/engine.js'].map((file) => import(file)));
        await loadOpenings();
        // A one-move lookahead that only counts material: enough to make errors look like errors.
        const settled = (fen) => tactics.materialBalance(tactics.readBoard(fen)) * 110 + (fen.split(' ')[1] === 'w' ? 1 : -1) * (tactics.winningCaptures(fen, 1)[0]?.gain || 0) * 100;
        const evaluate = (fen, next) => {
          const mover = fen.split(' ')[1] === 'w' ? 1 : -1, chess = new Chess(fen);
          if (chess.isGameOver()) return terminalEvaluation(fen);
          const lines = chess.moves({ verbose: true }).map((move) => ({ move: move.lan, cp: Math.round(settled(move.after)), mate: null, pv: [move.lan] })).sort((one, two) => mover * (two.cp - one.cp) || Number(two.move === next?.lan) - Number(one.move === next?.lan)).slice(0, 3);
          return { cp: lines[0].cp, mate: null, bestMove: lines[0].move, pv: lines[0].pv, depth: 14, lines: lines.slice(0, 3) };
        };
        const ids = [];
        for (const [index, [white, black, result, date, moves]] of games.entries()) {
          const game = parsePgn(`[Event "Club night"]\n[White "${white}"]\n[Black "${black}"]\n[Result "${result}"]\n[Date "${date}"]\n[WhiteElo "1200"]\n[BlackElo "1250"]\n\n${moves} ${result}`);
          const review = buildReview(game, game.positions.map((fen, ply) => evaluate(fen, game.moves[ply] && { lan: `${game.moves[ply].from}${game.moves[ply].to}${game.moves[ply].promotion || ''}` })));
          if (index === oldReview) { review.analysisVersion = 2; for (const position of review.positions) delete position.lines; for (const move of review.moves) { move.classification = 'best'; move.accuracy = 99; } }
          const record = await saveGame(game);
          await saveReview(record.id, review);
          ids.push(record.id);
        }
        await setSettings({ playerNames: names, askIdentity: false });
        return ids;
      }, { games: GAMES, ...options });
    };
    await groups[name]({ check, page, open, seed, shot, errors, id, context });
    await check('no script errors, and nothing leaves the extension', async () => { assert.deepEqual(errors, []); assert.deepEqual(outside, []); });
  } catch (error) {
    results.push(false);
    console.log(`FAIL  ${name}: stopped early\n      ${error.stack.split('\n').slice(0, 5).join('\n      ')}`);
  } finally {
    await context?.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
  return results;
}

(async () => {
  const wanted = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(groups), unknown = wanted.filter((name) => !groups[name]);
  if (unknown.length) throw new Error(`Unknown group: ${unknown.join(', ')}. Choose from ${Object.keys(groups).join(', ')}.`);
  const results = (await Promise.all(wanted.map(run))).flat(), failed = results.filter((passed) => !passed).length;
  console.log(`\n${results.length - failed} passed, ${failed} failed (${path.relative(process.cwd(), root) || 'this folder'})`);
  process.exitCode = failed ? 1 : 0;
})().catch((error) => { console.error(error); process.exitCode = 1; });
