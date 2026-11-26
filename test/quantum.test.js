'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const QC = require('../public/quantum.js');

const ann = (to, flag = 'quiet', capture = false) => ({ to, capture, flag });
const at = (board, sq) => QC.placement(board)[QC.sqIndex(sq)];
const keys = (boards) => boards.map(QC.keyOf);
function play(s, ...anns) {
  for (const a of anns) {
    const res = QC.applyMove(s, a);
    assert.ok(res.ok, `${QC.notation(a)}: ${res.error}`);
    s = res.state;
  }
  return s;
}
const resolveKeys = (positions, a) => keys(QC.resolve(positions.map((p) => QC.makeBoard(QC.normalizeFen(p))), a));

// ---------------------------------------------------------------- opening
test('"f3 quiet" gives 2 boards: pawn f2-f3 and knight g1-f3', () => {
  const boards = QC.resolve([QC.makeBoard(QC.START_KEY)], ann('f3'));
  assert.equal(boards.length, 2);
  assert.deepEqual(boards.map((b) => at(b, 'f3')).sort(), ['N', 'P']);
});

test('"e4 quiet" gives 1 board and 16 destinations exist at the start', () => {
  assert.equal(QC.resolve([QC.makeBoard(QC.START_KEY)], ann('e4')).length, 1);
  assert.equal(QC.legalDestinations([QC.makeBoard(QC.START_KEY)]).size, 16);
});

// ---------------------------------------------------------------- fool's mate
const fools = () => play(QC.newGame(), ann('f3'), ann('e5'), ann('g4'));

test("fool's mate: both boards survive 1. f3 e5 2. g4", () => {
  const s = fools();
  assert.deepEqual(s.history.map((e) => e.boards), [2, 2, 2]);
  assert.equal(s.turn, 'b');
});

test('"h4 checkmate" collapses to the pawn-f3 board and black wins', () => {
  const s = play(fools(), ann('h4', 'checkmate'));
  assert.equal(s.boards.length, 1);
  assert.equal(at(s.boards[0], 'f3'), 'P');
  assert.equal(at(s.boards[0], 'h4'), 'q');
  assert.equal(s.status, 'over');
  assert.equal(s.winner, 'b');
  assert.equal(s.reason, 'checkmate');
  assert.equal(s.history.at(-1).san, 'h4#');
  assert.equal(QC.applyMove(s, ann('a3')).ok, false);
});

test('on the knight-f3 board Qh4 is quiet; "h4 check" matches nothing', () => {
  const s = play(fools(), ann('h4'));
  assert.equal(s.boards.length, 1);
  assert.equal(at(s.boards[0], 'f3'), 'N');
  assert.match(QC.applyMove(fools(), ann('h4', 'check')).error, /matches no board/);
  assert.deepEqual(QC.optionsFor(fools().boards, 'h4').map((o) => [QC.notation(o), o.boards.length]), [['h4', 1], ['h4#', 1]]);
});

test('exact check flag: check but not mate', () => {
  const s = play(QC.newGame(), ann('f3'), ann('e5'), ann('f2'));
  assert.equal(s.boards.length, 1);
  assert.equal(QC.resolve(s.boards, ann('h4', 'check')).length, 1);
  assert.equal(QC.resolve(s.boards, ann('h4')).length, 0);
  assert.equal(QC.resolve(s.boards, ann('h4', 'checkmate')).length, 0);
});

// ---------------------------------------------------------------- special moves
test('promotion goes to all four pieces and the check flag filters them', () => {
  const key = 'k7/4P3/8/8/8/8/8/4K3 w - - 0 1';
  const all = QC.optionsFor([QC.makeBoard(QC.normalizeFen(key))], 'e8').flatMap((o) => o.boards);
  assert.deepEqual(all.map((b) => at(b, 'e8')).sort(), ['B', 'N', 'Q', 'R']);
  assert.deepEqual(resolveKeys([key], ann('e8', 'check')).map((k) => at(k, 'e8')).sort(), ['Q', 'R']);
  assert.deepEqual(resolveKeys([key], ann('e8')).map((k) => at(k, 'e8')).sort(), ['B', 'N']);
  assert.deepEqual(resolveKeys([key], ann('e8', 'checkmate')), []);
});

test('castling is announced by the king destination and can split with a rook move', () => {
  const boards = resolveKeys(['4k3/8/8/8/8/8/8/4K2R w K - 0 1'], ann('g1'));
  assert.equal(boards.length, 2);
  assert.deepEqual(boards.map((b) => at(b, 'g1')).sort(), ['K', 'R']);
});

test('cannot castle through check', () => {
  assert.deepEqual(resolveKeys(['4kr2/8/8/8/8/8/8/4K2R w K - 0 1'], ann('g1')).map((b) => at(b, 'g1')), ['R']);
});

test('en passant counts as a capture', () => {
  const key = '4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1';
  const boards = resolveKeys([key], ann('d6', 'quiet', true));
  assert.equal(boards.length, 1);
  assert.equal(at(boards[0], 'd5'), null);
  assert.deepEqual(resolveKeys([key], ann('d6')), []);
});

test('pinned pieces cannot move', () => {
  // Bishop on e2 is pinned by the rook on e8.
  assert.ok(!QC.legalDestinations([QC.makeBoard('4r2k/8/8/8/8/8/4B3/4K3 w - -')]).has('d3'));
});

// ---------------------------------------------------------------- merging
test('identical boards merge when their draw history agrees', () => {
  // Captures reset the history, so Rxa8 from a1 and from a7 give one board.
  const a = 'n7/8/8/7k/8/8/8/R3K3 w - - 0 1';
  const b = 'n7/R7/8/7k/8/8/8/4K3 w - - 0 1';
  assert.deepEqual(resolveKeys([a, b], ann('a8', 'quiet', true)), ['R7/8/8/7k/8/8/8/4K3 b - -']);
  // Quiet moves from different positions keep different histories: two boards, one position.
  const quiet = resolveKeys(['8/8/8/7k/8/8/8/R3K3 w - - 0 1', '8/R7/8/7k/8/8/8/4K3 w - - 0 1'], ann('a8'));
  assert.deepEqual(quiet, ['R7/8/8/7k/8/8/8/4K3 b - -', 'R7/8/8/7k/8/8/8/4K3 b - -']);
});

test('same position with a different draw history stays a separate board until a reset', () => {
  // {P,N}c3 x {P,N}f3 in either order: same four positions, but the knight routes
  // have different repetition histories, so they do not merge…
  const x = play(QC.newGame(), ann('c3'), ann('e5'), ann('f3'));
  const y = play(QC.newGame(), ann('f3'), ann('e5'), ann('c3'));
  assert.equal(x.boards.length, 4);
  assert.deepEqual(new Set(keys(x.boards)), new Set(keys(y.boards)));
  const both = [...new Set([...x.boards, ...y.boards])];
  assert.ok(both.length > 4);
  // …until a pawn move wipes the history on every board.
  assert.equal(QC.resolve(both, ann('d5')).length, 4);
});

// ---------------------------------------------------------------- claims
test('stalemate claim collapses to the stalemated boards, even with moves elsewhere', () => {
  const stale = '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1';
  const free = '7k/8/8/8/8/8/8/K7 b - - 0 1';
  const res = QC.claim(QC.newGame([stale, free]), 'stalemate');
  assert.ok(res.ok);
  assert.deepEqual(keys(res.state.boards), [QC.normalizeFen(stale)]);
  assert.equal(res.state.status, 'over');
  assert.equal(res.state.winner, null);
  assert.equal(res.state.reason, 'stalemate');
  assert.equal(QC.claim(QC.newGame([free]), 'stalemate').ok, false);
  assert.equal(QC.claim(QC.newGame(), 'stalemate').ok, false);
  assert.equal(QC.claim(QC.newGame(['7k/6Q1/6K1/8/8/8/8/8 b - - 0 1']), 'stalemate').ok, false, 'mate is not stalemate');
});

const shuffle = [ann('a2'), ann('a7'), ann('a1'), ann('a8')]; // kings step out and back

test('threefold repetition can be claimed once the position occurs a third time', () => {
  let s = QC.newGame(['k7/8/8/8/8/8/8/K7 w - - 0 1']);
  assert.equal(QC.repetitions(s.boards[0]), 1);
  s = play(s, ...shuffle);
  assert.equal(QC.repetitions(s.boards[0]), 2);
  assert.equal(QC.claim(s, 'threefold').ok, false);
  s = play(s, ...shuffle);
  assert.equal(QC.repetitions(s.boards[0]), 3);
  const res = QC.claim(s, 'threefold');
  assert.ok(res.ok);
  assert.equal(res.state.reason, 'threefold repetition');
  assert.equal(res.state.history.at(-1).claim, 'threefold');
});

test('threefold claim collapses to the boards where the position repeated', () => {
  // Two boards: one only shuffles kings, the other has a pawn that keeps the
  // a-file busy… simpler: start one board two repetitions ahead.
  const pos = QC.normalizeFen('k7/8/8/8/8/8/8/K7 w - - 0 1');
  const fresh = QC.makeBoard(pos);
  const s0 = play(QC.newGame([pos]), ...shuffle, ...shuffle);
  const repeated = s0.boards[0];
  const s = Object.assign(QC.newGame([pos]), { boards: [fresh, repeated] });
  const res = QC.claim(s, 'threefold');
  assert.ok(res.ok);
  assert.deepEqual(res.state.boards, [repeated]);
});

test('repetition history resets on a pawn move, a capture or lost castling rights', () => {
  let s = play(QC.newGame(['k7/7p/8/8/8/8/8/K7 w - - 0 1']), ...shuffle);
  assert.equal(QC.repetitions(s.boards[0]), 2);
  s = play(s, ann('a2'), ann('h6'));
  assert.equal(QC.parseBoard(s.boards[0]).clock, 0);
  assert.deepEqual(QC.parseBoard(s.boards[0]).hist, []);

  // Rook move that drops a castling right clears earlier positions but not the clock.
  let c = play(QC.newGame(['k7/8/8/8/8/8/8/4K2R w K - 0 1']), ann('h2'));
  const p = QC.parseBoard(c.boards[0]);
  assert.equal(p.clock, 1);
  assert.deepEqual(p.hist, []);
});

test('50-move rule: claimable once 100 plies pass without a capture or pawn move', () => {
  const pos = QC.normalizeFen('k7/8/8/8/8/8/8/K7 w - - 0 1');
  let s = Object.assign(QC.newGame([pos]), { boards: [QC.makeBoard(pos, 99, [])] });
  assert.equal(QC.claim(s, 'fifty').ok, false);
  s = play(s, ann('a2'));
  assert.equal(QC.fiftyClock(s.boards[0]), 100);
  const res = QC.claim(s, 'fifty');
  assert.ok(res.ok);
  assert.equal(res.state.reason, '50-move rule');
  assert.equal(res.state.winner, null);
});

test('50-move claim keeps only the boards whose clock reached 100', () => {
  const pos = QC.normalizeFen('k7/8/8/8/8/8/8/K7 b - - 0 1');
  const old = QC.makeBoard(pos, 100, []);
  const young = QC.makeBoard(pos, 12, []);
  const res = QC.claim(Object.assign(QC.newGame([pos]), { boards: [young, old] }), 'fifty');
  assert.deepEqual(res.state.boards, [old]);
});

// ---------------------------------------------------------------- misc
test('rejects malformed and illegal announcements', () => {
  const s = QC.newGame();
  assert.equal(QC.applyMove(s, ann('e4', 'quiet', true)).ok, false);
  assert.equal(QC.applyMove(s, ann('e5')).ok, false);
  assert.equal(QC.applyMove(s, ann('e4', 'check')).ok, false);
  assert.equal(QC.applyMove(s, ann('z9')).ok, false);
  assert.equal(QC.applyMove(s, { to: 'e4', flag: 'loud' }).ok, false);
  assert.equal(QC.claim(s, 'nope').ok, false);
});

test('overlay reports per-square piece counts', () => {
  const o = QC.overlay(QC.resolve([QC.makeBoard(QC.START_KEY)], ann('f3')));
  const sq = (name) => o.squares[QC.sqIndex(name)];
  assert.equal(o.total, 2);
  assert.deepEqual(sq('f3').pieces, [{ piece: 'N', count: 1 }, { piece: 'P', count: 1 }]);
  assert.deepEqual(sq('g1'), { pieces: [{ piece: 'N', count: 1 }], empty: 1 });
  assert.deepEqual(sq('e4'), { pieces: [], empty: 2 });
});

test('perft sanity: move counts from the start match standard chess', () => {
  // Depth-2 and depth-3 node counts (20, 400, 8902) check the move generator.
  const perft = (key, d) => (d === 0 ? 1 : QC.movesOf(key).reduce((n, m) => n + perft(m.after, d - 1), 0));
  assert.equal(perft(QC.START_KEY, 1), 20);
  assert.equal(perft(QC.START_KEY, 2), 400);
  assert.equal(perft(QC.START_KEY, 3), 8902);
  // "Kiwipete": castling, en passant, promotions, pins.
  assert.equal(perft(QC.normalizeFen('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq -'), 2), 2039);
});
