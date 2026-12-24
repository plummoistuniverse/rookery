# How Rookery analyses a game

Everything here happens inside the extension. No game, position, name or result is sent anywhere.

## The engine

Rookery runs Stockfish 19 Lite, a smaller and weaker network than full Stockfish, in up to four background workers (half the processor cores, at most four). Each position is searched to a fixed number of nodes, so the same game gets the same kind of review on a fast or a slow computer.

| Depth setting | Nodes per position | Depth limit | Lines kept |
| --- | --- | --- | --- |
| Quick | 60,000 | 16 | 2 |
| Standard | 200,000 | 20 | 3 |
| Deep | 800,000 | 26 | 3 |

A time limit per position exists only as a safety net for very slow machines. Scores are stored from White's point of view, and mate scores stay mate scores.

## Move labels

A label depends on how much **winning chance** a move gave away, not on how many pawns. Losing a pawn in an even game matters; losing one when you are a queen ahead barely does. Winning chance comes from the logistic curve Lichess publishes: `1 / (1 + e^(−0.00368208 × centipawns))`.

The thresholds are the ones Chess.com [publishes for its expected-points model](https://support.chess.com/en/articles/8572705-how-are-moves-classified-what-is-a-blunder-or-brilliant-etc):

| Label | Winning chance given away |
| --- | --- |
| Best | none: the engine's first choice, or a move that is just as good |
| Excellent | under 2 points |
| Good | 2 to 5 |
| Inaccuracy | 5 to 10 |
| Mistake | 10 to 20 |
| Blunder | 20 or more |

The other labels need evidence, and Rookery's rules for them are its own:

- **Brilliant**: a sound sacrifice of a piece that is also the best move or practically as good, in a position that is not lost afterwards and was not already trivially won. Trades and pieces that win their material straight back do not count.
- **Great**: every other move the engine compared would lose at least 18 points of winning chance. Recaptures and free captures do not count.
- **Tricky**: a *good* move, not the best one, that sets a concrete problem such as a fork or a mate threat.
- **Miss**: the opponent has just erred and the move hands the gift back, or a forced mate gets away.
- **Book**: the position is in the bundled opening list and the move does not lose 15 points or more.
- **Forced**: there was only one legal move.

One deliberate exception: a move that costs 20 to 30 points but loses nothing concrete (no material, no mate, no missed win of material) is called a mistake rather than a blunder.

## Accuracy

Each move's loss in centipawns is capped at 463 and averaged over the game:

```text
accuracy = 100 × e^( −(average loss / 171.6)^1.081 )
```

Chess.com does not publish its accuracy formula. These three numbers were fitted to 132 public Chess.com games (264 sides, ratings 246 to 2803, bullet to daily) for which Chess.com had reported an accuracy, analysed with Rookery's Standard setting.

| Measured on games the fit had not seen | Result |
| --- | --- |
| Average difference from Chess.com | 3.35 points |
| Half of the results are within | 2.5 points |
| Nine in ten are within | 7.7 points |
| Average bias | +0.3 points |

For comparison, Rookery 1.4 was on average **11.2 points too high** on the same games. By level, Rookery and Chess.com now average:

| Rating | Rookery | Chess.com |
| --- | --- | --- |
| under 1000 | 68.7 | 68.6 |
| 1000 to 1600 | 72.5 | 71.3 |
| 1600 to 2200 | 77.6 | 77.8 |
| 2200 and up | 82.5 | 82.2 |

A single game can still differ by several points. The numbers behind this table, without names or moves, are in `tests/fixtures/accuracy-sample.json`, and `tests/scoring.test.js` fails if the scoring drifts away from them.

## Game rating

A game rating is an estimate of how well someone played in one game. Rookery starts from the rating in the PGN and moves it by 26 points for each point of accuracy above or below what players of that rating usually score (`62.5 + 0.0078 × rating`), with less weight for short games. Over the sample it averages out to the players' real ratings: 708 against 686, 1270 against 1270, 1886 against 1874 and 2521 against 2508 in the four bands above.

- With only the opponent's rating, or none, the estimate is much rougher and its range is wider.
- Fewer than eight unforced moves, or a set-up starting position, gives no rating.
- Chess.com's own game ratings are not in its public data, so Rookery's **could not be checked against them**. Rookery 1.4 used `400 + 20 × accuracy` and gave about 1900 for a typical 1200 to 1500 game.

## Phases, openings and the coach

- The opening ends when pieces have left the back ranks or been traded; the endgame starts with six or fewer pieces other than kings and pawns.
- Opening names come from the [Lichess opening list](https://github.com/lichess-org/chess-openings) (CC0). They are matched by position, so a different move order still finds its name. `scripts/build-openings.mjs` rebuilds the bundled copy.
- Pip's explanations are written by fixed rules that check the board: loose pieces, forks, pins, discovered attacks, mates, and what the engine's line wins once captures have settled. When nothing concrete can be shown, Pip says so in general terms instead of inventing a reason. No language model is involved.

Reviews saved by Rookery 1.x are scored again from their saved evaluations. They contain only one engine line per position, so Great and Brilliant are found more reliably after running the review again.

## Exact dependencies

- `chess.js` 1.4.0, BSD-2-Clause: <https://github.com/jhlywa/chess.js/tree/v1.4.0>. Licence in `vendor/CHESS-JS-LICENSE.txt`.
- Stockfish.js 19.0.0 Lite, single-threaded, GPL-3.0: <https://github.com/nmrugg/stockfish.js/releases/tag/v19.0.0>. Licence in `vendor/STOCKFISH-COPYING.txt`.

The files can be fetched again with `npm pack chess.js@1.4.0` and `npm pack stockfish@19.0.0`. SHA-256 of the bundled copies, which are unmodified:

```text
76c7c34f0e2e9ab076521a5d6fe786a9cce537bb1b6f29d32a9c9970b5b232d2  vendor/chess.js
d3344124ab067fb0b90ee77873bb8e9fbf5fc01bc525fe714b0f942581e889e6  vendor/stockfish-19-lite-single.js
57ac2d72312aba346760e3f173f687a8c211208e97a87268436f7f0e10bb5387  vendor/stockfish-19-lite-single.wasm
```

Anyone redistributing Rookery must keep the notices, the GPL text and the source link, and meet the GPL's corresponding-source requirements.
