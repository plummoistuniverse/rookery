export const FILES = 'abcdefgh';
export const PIECE_NAMES = Object.freeze({p:'pawn',n:'knight',b:'bishop',r:'rook',q:'queen',k:'king'});

export function visualSquare(index, orientation = 'w') {
  const row = Math.floor(index / 8), col = index % 8;
  return orientation === 'b' ? `${FILES[7-col]}${row+1}` : `${FILES[col]}${8-row}`;
}

export function squarePoint(square, orientation = 'w') {
  if (!/^[a-h][1-8]$/.test(square || '')) return null;
  const file = FILES.indexOf(square[0]), rank = Number(square[1]);
  return orientation === 'b' ? {x:7-file,y:rank-1} : {x:file,y:8-rank};
}

export function piecesFromFen(fen) {
  const rows = String(fen).split(' ')[0].split('/');
  const pieces = new Map();
  rows.forEach((row, index) => {
    let file = 0;
    for (const token of row) {
      if (/[1-8]/.test(token)) file += Number(token);
      else {
        if (!/^[prnbqkPRNBQK]$/.test(token) || file > 7) throw new Error('Invalid board position.');
        pieces.set(`${FILES[file]}${8-index}`, {type:token.toLowerCase(),color:token === token.toUpperCase() ? 'w' : 'b'});
        file++;
      }
    }
  });
  return pieces;
}

export function evaluationLabel(evaluation) {
  if (!evaluation) return '—';
  if (evaluation.terminal === 'checkmate') return '#';
  if (Number.isFinite(evaluation.mate)) {
    if (evaluation.mate === 0) return '#';
    return `${evaluation.mate > 0 ? '+' : '−'}M${Math.abs(evaluation.mate)}`;
  }
  if (!Number.isFinite(evaluation.cp)) return '—';
  const score = evaluation.cp / 100;
  return `${score > 0 ? '+' : ''}${score.toFixed(2)}`;
}

export function evaluationBalance(evaluation) {
  if (!evaluation) return .5;
  if (Number.isFinite(evaluation.mate)) {
    if (evaluation.mate === 0) return evaluation.value > 0 ? 1 : 0;
    return evaluation.mate > 0 ? 1 : 0;
  }
  return Number.isFinite(evaluation.cp) ? 1 / (1 + Math.exp(-evaluation.cp / 220)) : .5;
}

export function moveNumber(move) {
  return Number(String(move?.before || '').split(' ')[5]) || Math.ceil((move?.ply || 1) / 2);
}

export function moveLabel(move) {
  return `${moveNumber(move)}${move.color === 'b' ? '…' : '.'} ${move.san}`;
}
