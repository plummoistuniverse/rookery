import test from 'node:test';
import assert from 'node:assert/strict';
import { visualSquare,squarePoint,piecesFromFen,evaluationLabel,evaluationBalance,moveLabel } from '../lib/board-data.js';
import { parsePgn } from '../lib/game.js';
import { CLASSIC_GAMES } from '../lib/classics.js';

test('both board orientations retain all 64 unique coordinates and round trip',()=>{
  for(const orientation of ['w','b']){
    const squares=Array.from({length:64},(_,index)=>visualSquare(index,orientation));
    assert.equal(new Set(squares).size,64);
    squares.forEach((square,index)=>{const point=squarePoint(square,orientation);assert.equal(point.y*8+point.x,index);});
  }
});
test('board material and custom-position move numbering follow legal PGN',()=>{
  const game=parsePgn(CLASSIC_GAMES[0].pgn);
  assert.equal(piecesFromFen(game.initialFen).size,32);
  assert.deepEqual(piecesFromFen(game.initialFen).get('e1'),{type:'k',color:'w'});
  assert.equal(moveLabel({before:'8/8/8/8/8/8/8/8 b - - 0 45',color:'b',san:'Kd7',ply:1}),'45… Kd7');
});
test('evaluation display distinguishes missing, equal, mate and actual checkmate',()=>{
  assert.equal(evaluationLabel(null),'—');assert.equal(evaluationLabel({cp:0,mate:null}),'0.00');
  assert.equal(evaluationLabel({cp:null,mate:-3}),'−M3');
  assert.equal(evaluationLabel({cp:null,mate:1,terminal:'checkmate'}),'#');
  assert.equal(evaluationBalance({cp:null,mate:-3}),0);assert.equal(evaluationBalance({cp:null,mate:3}),1);
  assert.equal(evaluationBalance({cp:0,mate:null}),.5);
});
