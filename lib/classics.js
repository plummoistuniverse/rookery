const operaGame = Object.freeze({
  id: 'opera-game-1858',
  title: 'The Opera Game',
  white: 'Paul Morphy',
  black: 'Duke of Brunswick & Count Isouard',
  year: 1858,
  description: 'Morphy turns rapid development into an open-file attack, then gives up his queen so one rook can finish an economical mate.',
  sourceUrl: 'https://en.wikipedia.org/wiki/Opera_Game',
  pgn: `[Event "The Opera Game"]
[Site "Paris, France"]
[Date "1858.??.??"]
[Round "?"]
[White "Paul Morphy"]
[Black "Duke of Brunswick and Count Isouard"]
[Result "1-0"]
[ECO "C41"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6
7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7
12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7
16. Qb8+ Nxb8 17. Rd8# 1-0`,
});

const evergreenGame = Object.freeze({
  id: 'evergreen-game-1852',
  title: 'The Evergreen Game',
  white: 'Adolf Anderssen',
  black: 'Jean Dufresne',
  year: 1852,
  description: 'An Evans Gambit attack builds toward a rook offer, queen deflection and a forcing double-check sequence that ends in mate.',
  sourceUrl: 'https://en.wikipedia.org/wiki/Evergreen_Game',
  pgn: `[Event "The Evergreen Game"]
[Site "?"]
[Date "1852.??.??"]
[Round "?"]
[White "Adolf Anderssen"]
[Black "Jean Dufresne"]
[Result "1-0"]
[ECO "C52"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. b4 Bxb4 5. c3 Ba5 6. d4 exd4
7. O-O d3 8. Qb3 Qf6 9. e5 Qg6 10. Re1 Nge7 11. Ba3 b5
12. Qxb5 Rb8 13. Qa4 Bb6 14. Nbd2 Bb7 15. Ne4 Qf5 16. Bxd3 Qh5
17. Nf6+ gxf6 18. exf6 Rg8 19. Rad1 Qxf3 20. Rxe7+ Nxe7
21. Qxd7+ Kxd7 22. Bf5+ Ke8 23. Bd7+ Kf8 24. Bxe7# 1-0`,
});

const immortalGame = Object.freeze({
  id: 'immortal-game-1851',
  title: 'The Immortal Game',
  white: 'Adolf Anderssen',
  black: 'Lionel Kieseritzky',
  year: 1851,
  description: 'In the traditional full score, Anderssen gives up both rooks and his queen before three minor pieces complete the mating attack.',
  sourceUrl: 'https://de.chessbase.com/post/50-partien-anderssen-kieseritzky-unsterbliche',
  pgn: `[Event "The Immortal Game"]
[Site "London, England"]
[Date "1851.06.21"]
[Round "?"]
[White "Adolf Anderssen"]
[Black "Lionel Kieseritzky"]
[Result "1-0"]
[ECO "C33"]

1. e4 e5 2. f4 exf4 3. Bc4 Qh4+ 4. Kf1 b5 5. Bxb5 Nf6
6. Nf3 Qh6 7. d3 Nh5 8. Nh4 Qg5 9. Nf5 c6 10. g4 Nf6
11. Rg1 cxb5 12. h4 Qg6 13. h5 Qg5 14. Qf3 Ng8 15. Bxf4 Qf6
16. Nc3 Bc5 17. Nd5 Qxb2 18. Bd6 Bxg1 19. e5 Qxa1+ 20. Ke2 Na6
21. Nxg7+ Kd8 22. Qf6+ Nxf6 23. Be7# 1-0`,
});

/**
 * Read-only games shipped with Rookery. Importing this module never writes to
 * storage; the app decides whether a user explicitly adds one to their library.
 */
export const CLASSIC_GAMES = Object.freeze([operaGame, evergreenGame, immortalGame]);

export function getClassic(id) {
  return CLASSIC_GAMES.find((game) => game.id === id) || null;
}
