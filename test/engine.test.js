'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const GC = require('../public/game.js');

/** Build a position from {square: 'wK'} etc. Pieces are marked unmoved. */
function setup(pieces, opts = {}) {
  const s = GC.newGame();
  s.board = Array.from({ length: 8 }, () => Array(8).fill(null));
  for (const [square, code] of Object.entries(pieces)) {
    const [r, f] = GC.parse(square);
    s.board[r][f] = { c: code[0], t: code[1], m: false };
  }
  return Object.assign(s, opts);
}
const at = (s, square) => { const [r, f] = GC.parse(square); const p = s.board[r][f]; return p ? p.c + p.t : null; };
function play(s, ...moves) {
  for (const m of moves) {
    const [from, to, promo] = m.split(/[-=]/);
    const res = GC.applyMove(s, { from, to, promo });
    assert.ok(res.ok, `${m}: ${res.error}`);
    s = res.state;
  }
  return s;
}

test('starting position: gravity points toward h-file and nothing slides yet', () => {
  const s = GC.newGame();
  assert.equal(s.gravity, 1);
  assert.equal(s.turn, 'w');
  assert.equal(GC.legalMoves(s).length, 20);
});

test('gravity after Ng1-f3 pulls the whole back rank and the knight toward h', () => {
  const s = play(GC.newGame(), 'g1-f3');
  assert.equal(at(s, 'h3'), 'wN', 'knight falls from f3 to h3');
  assert.equal(GC.landingSquare(s.lastMove), 'h3');
  assert.deepEqual(['a1', 'b1', 'c1', 'd1', 'e1', 'f1', 'g1', 'h1'].map((q) => at(s, q)),
    [null, 'wR', 'wN', 'wB', 'wQ', 'wK', 'wB', 'wR']);
  assert.equal(at(s, 'e2'), 'wP', 'pawns do not move');
});

test('pawns ignore gravity and act as walls', () => {
  let s = setup({ a4: 'wR', e4: 'wP', h1: 'wK', h8: 'bK', a8: 'bR' }, { turn: 'b' });
  s = play(s, 'a8-b8'); // any move triggers gravity
  assert.equal(at(s, 'd4'), 'wR');
  assert.equal(at(s, 'e4'), 'wP');
  assert.equal(at(s, 'g8'), 'bR', 'rook stacks against the king on h8');
});

test('gravity flips after the 7th move and applies immediately', () => {
  let s = play(GC.newGame(), 'a2-a3', 'a7-a6', 'b2-b3', 'b7-b6', 'c2-c3', 'c7-c6');
  assert.equal(s.gravity, 1);
  s = play(s, 'g1-f3'); // 7th move
  assert.equal(s.gravity, -1);
  assert.equal(s.lastMove.flipped, true);
  assert.equal(at(s, 'd3'), 'wN', 'knight falls left onto the c3 pawn');
  assert.equal(at(s, 'g1'), 'wR', 'h1 rook falls left into the gap');
  assert.equal(at(s, 'h1'), null);
  // flips back after move 14
  s = play(s, 'h7-h6', 'h2-h3', 'g7-g6', 'g2-g3', 'f7-f6', 'f2-f3');
  assert.equal(s.moveCount, 13);
  assert.equal(s.gravity, -1);
  s = play(s, 'e7-e6');
  assert.equal(s.gravity, 1);
});

test('no check: you may move into attack, and capturing the king wins', () => {
  let s = setup({ h1: 'wK', a2: 'bR', e2: 'wR', e8: 'bK' });
  assert.ok(GC.applyMove(s, { from: 'h1', to: 'h2' }).ok, 'king may step onto an attacked square');
  s = play(s, 'e2-e8');
  assert.equal(s.status, 'over');
  assert.equal(s.winner, 'w');
  assert.equal(s.reason, 'king captured');
  assert.equal(GC.legalMoves(s).length, 0);
});

test('en passant works', () => {
  let s = setup({ e5: 'wP', d7: 'bP', h1: 'wK', h8: 'bK' }, { turn: 'b' });
  s = play(s, 'd7-d5', 'e5-d6');
  assert.equal(at(s, 'd6'), 'wP');
  assert.equal(at(s, 'd5'), null);
  assert.equal(s.lastMove.ep, true);
});

test('promoted piece is affected by gravity', () => {
  let s = setup({ a7: 'wP', h1: 'wK', h8: 'bK' });
  s = play(s, 'a7-a8=N');
  assert.equal(at(s, 'g8'), 'wN');
  assert.equal(GC.landingSquare(s.lastMove), 'g8');
});

test('castling works, then gravity acts on king and rook', () => {
  let s = setup({ e1: 'wK', h1: 'wR', a8: 'bK' });
  const castle = GC.movesFrom(s, 'e1').find((m) => m.castle === 'K');
  assert.ok(castle);
  s = play(s, 'e1-g1');
  assert.equal(at(s, 'h1'), 'wK');
  assert.equal(at(s, 'g1'), 'wR');
});

test('a king moved by gravity loses castling rights', () => {
  let s = setup({ e1: 'wK', a1: 'wR', h8: 'bK', a7: 'bP' }, { turn: 'b' });
  s = play(s, 'a7-a6'); // gravity pulls e1 king to h1, rook a1 next to it
  assert.equal(at(s, 'h1'), 'wK');
  assert.ok(!GC.legalMoves(s).some((m) => m.castle));
});

test('cannot castle through an attacked square', () => {
  const s = setup({ e1: 'wK', h1: 'wR', f8: 'bR', a8: 'bK' });
  assert.ok(!GC.movesFrom(s, 'e1').some((m) => m.castle));
});

test('flip interval is a variant option and is clamped', () => {
  assert.equal(GC.newGame().flipEvery, 7);
  assert.equal(GC.newGame('gravity-sideways-flip', { flipEvery: 3 }).flipEvery, 3);
  assert.equal(GC.newGame('gravity-sideways-flip', { flipEvery: 0 }).flipEvery, 1);
  assert.equal(GC.newGame('gravity-sideways-flip', { flipEvery: 500 }).flipEvery, 99);
  assert.equal(GC.newGame('gravity-sideways-flip', { flipEvery: 'x' }).flipEvery, 7);
  let s = play(GC.newGame('gravity-sideways-flip', { flipEvery: 2 }), 'a2-a3');
  assert.equal(s.gravity, 1);
  s = play(s, 'a7-a6');
  assert.equal(s.gravity, -1, 'flips after move 2');
  s = play(s, 'b2-b3', 'b7-b6');
  assert.equal(s.gravity, 1, 'flips back after move 4');
});

test('rejects illegal and out-of-turn moves', () => {
  const s = GC.newGame();
  assert.equal(GC.applyMove(s, { from: 'e7', to: 'e5' }).ok, false);
  assert.equal(GC.applyMove(s, { from: 'e2', to: 'e5' }).ok, false);
  assert.equal(GC.applyMove(s, { from: 'zz', to: 'e5' }).ok, false);
});
