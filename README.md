# Rookery

A private chess game review for Chrome. Paste a PGN, and Pip the rook-crowned bird walks you through the moments that mattered: what happened, why, and what to try next time. The engine is built in, so your games never leave your computer.

**[Get Rookery free on the Chrome Web Store](https://chromewebstore.google.com/detail/agdgddkelafcicpmakcdhcpkmmjjdfao)** · [Watch the promo video](https://youtu.be/ivmwrsysHFQ)

## Reviewing a game

- **Report**: accuracy, a game-rating estimate and a count of every move label for both players, grades for the opening, middlegame and endgame, the opening's name, time spent per move and what your mistakes had in common. Click any number to jump to those moves.
- **Key moments**: press **Next** to go from one important decision to the next. Rookery asks once which player is you, then focuses on your side. You can switch to your opponent or both.
- **Pip explains**: each comment names what the move really did. Coloured words draw their arrow on the board. Pip can read aloud if your computer has a voice installed.
- **Show the reply, Show best, Retry**: watch the punishment or the better line play out, or find the better move yourself with step-by-step hints.
- **Explore**: move any piece to test an idea. The engine evaluates it as you go, and your game stays untouched.
- **Threats**: one button shows what the other side would do if you passed.
- **Share**: save a picture card, copy a summary, or export a PGN with labels, evaluations, clocks and comments for other chess programs.

## Between games

- **Practice garden**: mistakes from your reviewed games come back as positions to solve. A clean solve grows the plant and brings the position back after 1, 3, 7, 16, then 35 days.
- **Insights**: results, accuracy, openings and recurring mistakes across your saved games, each linked to the games behind it.
- **Library**: every saved game with its result and accuracy, plus three famous games to try.
- **Backup**: save everything to one file and restore it later or on another computer.

## Sound

Two original soundtracks (*Courtyard Beyond the Gate* and the calmer *Quiet Study*) and wooden piece sounds, each with its own volume. Music dips under every move sound. Everything is off until you turn it on, and pauses when the tab is hidden.

## How close is it to Chess.com?

Labels use the winning-chance thresholds Chess.com publishes. Accuracy was fitted to 264 results Chess.com had reported, and lands within about 3 points on average. Chess.com keeps its accuracy and game-rating formulas private, so numbers will not match exactly. [ENGINE.md](ENGINE.md) has the method and the measured error.

Rookery is an independent project, not affiliated with Chess.com, Lichess or Stockfish.

## Install

The easy way: open [Rookery on the Chrome Web Store](https://chromewebstore.google.com/detail/agdgddkelafcicpmakcdhcpkmmjjdfao) and click **Add to Chrome**.

To install from source instead:

1. Download this repository and unzip it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Choose **Load unpacked** and select the folder that contains `manifest.json`.
4. Pin Rookery from the Extensions menu and click it to import a game.

## Keyboard

| Key | Action |
| --- | --- |
| `←` `→` | Previous or next move |
| `↑` `↓` | Previous or next key moment |
| `Home` `End` | Start or end of the game |
| `Space` | Play or pause |
| `B` | Show the best line |
| `R` | Retry this move |
| `T` | Show threats |
| `A` | Arrows on or off |
| `F` | Flip the board |
| `Esc` | Leave an idea or a retry |

## Limits

- One standard-chess game at a time, up to 150 KB and 800 half-moves. Set-up positions work; variants do not.
- Chrome gives an extension 10 MB of storage. A reviewed game takes about 60 KB, so there is room for roughly 150. Rookery tells you if it runs out. Save a backup in Preferences before you delete old games or remove the extension.
- The bundled engine is a compact one. A deeper engine can disagree about close moves.

## Development

There is no build step. The checks need Node.js 20 or newer; packaging needs Python 3; the browser checks need Chrome and Playwright.

```sh
npm test                                  # chess logic, storage, backup and sound
npm install --no-save playwright
npm run test:browser                      # the real extension in a throwaway Chrome profile
npm run preview                           # http://localhost:8427, without installing
python3 scripts/package.py --draft        # a ZIP for testing
```

`npm run icons` and `npm run music` redraw the icons and re-render the soundtracks from source. `scripts/make-scenes.py` draws the scenery and `scripts/build-openings.mjs` rebuilds the opening list. To publish your own version, choose a new name and icon, then run `scripts/set-details.py`.

## Privacy

Everything stays on your computer. See [PRIVACY.md](PRIVACY.md).

## Licence and credits

Rookery is free software under the [GNU General Public License, version 3](LICENSE.txt), with the name and icon reserved as described in [COPYRIGHT.txt](COPYRIGHT.txt). It includes:

- [Stockfish.js](https://github.com/nmrugg/stockfish.js/releases/tag/v19.0.0) 19.0.0 Lite, GPL-3.0
- [chess.js](https://github.com/jhlywa/chess.js/tree/v1.4.0) 1.4.0, BSD-2-Clause
- [Lichess opening names](https://github.com/lichess-org/chess-openings), CC0
- [Pixelify Sans](https://github.com/eifetx/Pixelify-Sans), SIL Open Font License 1.1

The pixel art, music, sounds and code are original to Rookery.
