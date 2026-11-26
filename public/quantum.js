/*
 * Quantum Chess — rules engine.
 *
 * Shared by the browser (window.QuantumChess) and the Node server (require).
 * Pure functions only: every call that changes the game returns a NEW state.
 *
 * The game state is a SET of ordinary chess boards, all with the same side to
 * move. A player never names a piece: they announce a destination square,
 * capture or not, and exactly one of quiet / check / checkmate. On every board,
 * every legal move matching the announcement exactly makes a new board; boards
 * with no match vanish. See VARIANTS in game.js for the player-facing rules.
 *
 * Boards. Each board is a string "<position>|<clock>|<history>":
 *  - position: the first four FEN fields (placement, side, castling, en passant).
 *  - clock:    plies since the last capture or pawn move (50-move rule).
 *  - history:  sorted hashes of the earlier positions since then that could
 *              still recur (threefold repetition).
 * Identical strings merge, so two boards only merge when the position AND the
 * history that matters for draw claims agree.
 *
 * Squares are indexed 0..63 in FEN order: 0 = a8, 7 = h8, 56 = a1, 63 = h1.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.QuantumChess = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const FILES = 'abcdefgh';
  const FLAGS = ['quiet', 'check', 'checkmate'];
  const START_KEY = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -';

  const KNIGHT = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
  const KING = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
  const ROOK = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  const BISHOP = [[-1, -1], [-1, 1], [1, -1], [1, 1]];

  const sqName = (i) => FILES[i & 7] + (8 - (i >> 3));
  const sqIndex = (s) => (8 - Number(s[1])) * 8 + FILES.indexOf(s[0]);
  const on = (r, c) => r >= 0 && r < 8 && c >= 0 && c < 8;
  const isWhite = (p) => p >= 'A' && p <= 'Z';
  const other = (c) => (c === 'w' ? 'b' : 'w');

  // ---------------------------------------------------------------------------
  // Positions
  // ---------------------------------------------------------------------------

  /** Position key -> { b: 64 pieces (FEN letters or null), turn, castling, ep }. */
  function parseKey(key) {
    const [place, turn, castling, ep] = key.split(' ');
    const b = new Array(64).fill(null);
    let i = 0;
    for (const ch of place) {
      if (ch === '/') continue;
      if (ch >= '1' && ch <= '8') i += Number(ch);
      else b[i++] = ch;
    }
    return { b, turn, castling: castling === '-' ? '' : castling, ep: ep && ep !== '-' ? sqIndex(ep) : -1 };
  }

  function makeKey(pos) {
    let place = '';
    for (let r = 0; r < 8; r++) {
      let empty = 0;
      for (let c = 0; c < 8; c++) {
        const p = pos.b[r * 8 + c];
        if (!p) { empty++; continue; }
        if (empty) { place += empty; empty = 0; }
        place += p;
      }
      if (empty) place += empty;
      if (r < 7) place += '/';
    }
    return `${place} ${pos.turn} ${pos.castling || '-'} ${pos.ep < 0 ? '-' : sqName(pos.ep)}`;
  }

  /** Accepts a key or a full FEN (move counters are dropped). */
  const normalizeFen = (fen) => fen.trim().split(/\s+/).slice(0, 4).join(' ');

  /** Is square i attacked by colour `by`? */
  function attacked(b, i, by) {
    const r = i >> 3, c = i & 7;
    const W = by === 'w';
    const P = W ? 'P' : 'p', N = W ? 'N' : 'n', B = W ? 'B' : 'b', R = W ? 'R' : 'r', Q = W ? 'Q' : 'q', K = W ? 'K' : 'k';
    const pr = W ? r + 1 : r - 1; // white pawns attack toward rank 8, so they sit one row below
    for (const dc of [-1, 1]) if (on(pr, c + dc) && b[pr * 8 + c + dc] === P) return true;
    for (const [dr, dc] of KNIGHT) if (on(r + dr, c + dc) && b[(r + dr) * 8 + c + dc] === N) return true;
    for (const [dr, dc] of KING) if (on(r + dr, c + dc) && b[(r + dr) * 8 + c + dc] === K) return true;
    const ray = (dirs, a, q) => {
      for (const [dr, dc] of dirs) {
        let rr = r + dr, cc = c + dc;
        while (on(rr, cc)) {
          const p = b[rr * 8 + cc];
          if (p) { if (p === a || p === q) return true; break; }
          rr += dr; cc += dc;
        }
      }
      return false;
    };
    return ray(ROOK, R, Q) || ray(BISHOP, B, Q);
  }

  const kingAt = (b, color) => b.indexOf(color === 'w' ? 'K' : 'k');
  function inCheck(pos) {
    const k = kingAt(pos.b, pos.turn);
    return k >= 0 && attacked(pos.b, k, other(pos.turn));
  }

  /** Moves that obey piece movement, ignoring whether the mover's king is left in check. */
  function pseudoMoves(pos) {
    const { b, turn } = pos;
    const W = turn === 'w';
    const own = (p) => !!p && isWhite(p) === W;
    const out = [];
    for (let i = 0; i < 64; i++) {
      const p = b[i];
      if (!own(p)) continue;
      const r = i >> 3, c = i & 7;
      const t = p.toLowerCase();
      const add = (to, extra) => out.push(Object.assign({ from: i, to, piece: t, capture: !!b[to] }, extra));

      if (t === 'p') {
        const d = W ? -1 : 1, start = W ? 6 : 1, last = W ? 0 : 7;
        const push = (to, extra) => {
          if ((to >> 3) === last) for (const promo of 'qrbn') add(to, Object.assign({ promo }, extra));
          else add(to, extra);
        };
        if (on(r + d, c) && !b[(r + d) * 8 + c]) {
          push((r + d) * 8 + c);
          if (r === start && !b[(r + 2 * d) * 8 + c]) add((r + 2 * d) * 8 + c, { double: true });
        }
        for (const dc of [-1, 1]) {
          if (!on(r + d, c + dc)) continue;
          const to = (r + d) * 8 + c + dc;
          const q = b[to];
          if (q && isWhite(q) !== W) push(to);
          else if (!q && to === pos.ep) add(to, { ep: true, capture: true });
        }
      } else if (t === 'n' || t === 'k') {
        for (const [dr, dc] of t === 'n' ? KNIGHT : KING) {
          if (!on(r + dr, c + dc)) continue;
          const to = (r + dr) * 8 + c + dc;
          if (!own(b[to])) add(to);
        }
        if (t === 'k') {
          // Castling: rights present, rook home, squares between empty, king not
          // starting on, passing through or landing on an attacked square.
          const home = W ? 60 : 4, opp = other(turn);
          const [kr, qr] = W ? ['K', 'Q'] : ['k', 'q'];
          const rook = W ? 'R' : 'r';
          const safe = (...sqs) => sqs.every((s) => !attacked(b, s, opp));
          if (i === home) {
            if (pos.castling.includes(kr) && b[home + 3] === rook && !b[home + 1] && !b[home + 2] && safe(home, home + 1, home + 2))
              add(home + 2, { castle: 'K' });
            if (pos.castling.includes(qr) && b[home - 4] === rook && !b[home - 1] && !b[home - 2] && !b[home - 3] && safe(home, home - 1, home - 2))
              add(home - 2, { castle: 'Q' });
          }
        }
      } else {
        const dirs = t === 'r' ? ROOK : t === 'b' ? BISHOP : ROOK.concat(BISHOP);
        for (const [dr, dc] of dirs) {
          let rr = r + dr, cc = c + dc;
          while (on(rr, cc)) {
            const to = rr * 8 + cc;
            if (own(b[to])) break;
            add(to);
            if (b[to]) break;
            rr += dr; cc += dc;
          }
        }
      }
    }
    return out;
  }

  const CORNER_RIGHT = { 63: 'K', 56: 'Q', 7: 'k', 0: 'q' };

  function makeMove(pos, m) {
    const b = pos.b.slice();
    const W = pos.turn === 'w';
    const p = b[m.from];
    b[m.from] = null;
    if (m.ep) b[m.to + (W ? 8 : -8)] = null;
    b[m.to] = m.promo ? (W ? m.promo.toUpperCase() : m.promo) : p;
    if (m.castle) {
      const [rf, rt] = m.castle === 'K' ? [m.from + 3, m.from + 1] : [m.from - 4, m.from - 1];
      b[rt] = b[rf];
      b[rf] = null;
    }
    let castling = pos.castling;
    if (m.piece === 'k') castling = castling.replace(W ? /[KQ]/g : /[kq]/g, '');
    for (const s of [m.from, m.to]) if (CORNER_RIGHT[s]) castling = castling.replace(CORNER_RIGHT[s], '');
    // The en passant square is only recorded when an enemy pawn could take there,
    // so positions that can't differ in practice compare equal.
    let ep = -1;
    if (m.double) {
      const enemyPawn = W ? 'p' : 'P', c = m.to & 7;
      if ((c > 0 && b[m.to - 1] === enemyPawn) || (c < 7 && b[m.to + 1] === enemyPawn)) ep = (m.from + m.to) / 2;
    }
    return { b, turn: other(pos.turn), castling, ep };
  }

  const leavesKingSafe = (pos, after) => {
    const k = kingAt(after.b, pos.turn);
    return k < 0 || !attacked(after.b, k, after.turn);
  };

  function hasLegalMove(pos) {
    return pseudoMoves(pos).some((m) => leavesKingSafe(pos, makeMove(pos, m)));
  }

  // ---------------------------------------------------------------------------
  // Classified moves per position (cached)
  // ---------------------------------------------------------------------------

  const MAX_CACHE = 200000;
  const moveCache = new Map();

  /** All legal moves on a position: [{to, capture, flag, after, reset}]. */
  function movesOf(key) {
    let moves = moveCache.get(key);
    if (moves) return moves;
    const pos = parseKey(key);
    moves = [];
    for (const m of pseudoMoves(pos)) {
      const after = makeMove(pos, m);
      if (!leavesKingSafe(pos, after)) continue;
      const k = kingAt(after.b, after.turn);
      const check = k >= 0 && attacked(after.b, k, pos.turn);
      moves.push({
        to: sqName(m.to),
        capture: m.capture,
        flag: check ? (hasLegalMove(after) ? 'check' : 'checkmate') : 'quiet',
        after: makeKey(after),
        reset: m.piece === 'p' || m.capture, // resets the 50-move clock and the repetition history
      });
    }
    if (moveCache.size >= MAX_CACHE) moveCache.clear();
    moveCache.set(key, moves);
    return moves;
  }

  // ---------------------------------------------------------------------------
  // Boards (position + draw-claim history)
  // ---------------------------------------------------------------------------

  /** Short stable hash of a position key (53-bit, base 36). */
  function hash(str) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }

  const makeBoard = (key, clock = 0, hist = []) => `${key}|${clock}|${hist.join(',')}`;
  const keyOf = (board) => board.slice(0, board.indexOf('|'));
  function parseBoard(board) {
    const [key, clock, hist] = board.split('|');
    return { key, clock: Number(clock), hist: hist ? hist.split(',') : [] };
  }

  /** The board that results from playing classified move `m` on `board`. */
  function stepBoard(board, m) {
    if (m.reset) return makeBoard(m.after, 0, []);
    const { key, clock, hist } = parseBoard(board);
    let next;
    // Castling rights only shrink, so once they change no earlier position can recur.
    if (key.split(' ')[2] !== m.after.split(' ')[2]) next = [];
    // A position with an en passant square only follows a pawn double step, which resets anyway.
    else if (key.split(' ')[3] !== '-') next = hist.slice();
    else next = hist.concat(hash(key));
    next.sort();
    return makeBoard(m.after, clock + 1, next);
  }

  /** How many times this board's current position has occurred (including now). */
  function repetitions(board) {
    const { key, hist } = parseBoard(board);
    const h = hash(key);
    return 1 + hist.filter((x) => x === h).length;
  }

  const fiftyClock = (board) => parseBoard(board).clock;

  // ---------------------------------------------------------------------------
  // Announcements
  // ---------------------------------------------------------------------------

  /** Squares that are a legal destination on at least one board. */
  function legalDestinations(boards) {
    const out = new Set();
    for (const board of boards) for (const m of movesOf(keyOf(board))) out.add(m.to);
    return out;
  }

  /** Every exactly-matching move on every board yields a board; identical boards merge. */
  function resolve(boards, ann) {
    const out = new Set();
    for (const board of boards) {
      for (const m of movesOf(keyOf(board))) {
        if (m.to === ann.to && m.capture === ann.capture && m.flag === ann.flag) out.add(stepBoard(board, m));
      }
    }
    return [...out];
  }

  /** Every announcement possible on a destination square, with the boards it leaves. */
  function optionsFor(boards, to) {
    const buckets = new Map();
    for (const board of boards) {
      for (const m of movesOf(keyOf(board))) {
        if (m.to !== to) continue;
        const id = `${m.flag}|${m.capture ? 1 : 0}`;
        if (!buckets.has(id)) buckets.set(id, new Set());
        buckets.get(id).add(stepBoard(board, m));
      }
    }
    const out = [];
    for (const flag of FLAGS) {
      for (const capture of [false, true]) {
        const set = buckets.get(`${flag}|${capture ? 1 : 0}`);
        if (set) out.push({ to, capture, flag, boards: [...set] });
      }
    }
    return out;
  }

  function notation(ann) {
    const suffix = ann.flag === 'checkmate' ? '#' : ann.flag === 'check' ? '+' : '';
    return `${ann.capture ? 'x' : ''}${ann.to}${suffix}`;
  }

  /** Inverse of notation(): "xh4#" -> {to: 'h4', capture: true, flag: 'checkmate'}; null if malformed. */
  function parseNotation(san) {
    const m = /^(x?)([a-h][1-8])([+#]?)$/.exec(san || '');
    if (!m) return null;
    return { to: m[2], capture: m[1] === 'x', flag: m[3] === '#' ? 'checkmate' : m[3] === '+' ? 'check' : 'quiet' };
  }

  /** "quiet", "capture + check", "mate", ... */
  function flagLabel(ann) {
    const f = ann.flag === 'checkmate' ? 'mate' : ann.flag;
    if (!ann.capture) return f;
    return ann.flag === 'quiet' ? 'capture' : `capture + ${f}`;
  }

  // ---------------------------------------------------------------------------
  // Draw claims
  // ---------------------------------------------------------------------------

  const CLAIMS = {
    stalemate: {
      label: 'stalemate',
      reason: 'stalemate',
      test: (board) => {
        const key = keyOf(board);
        return movesOf(key).length === 0 && !inCheck(parseKey(key));
      },
    },
    threefold: {
      label: 'threefold repetition',
      reason: 'threefold repetition',
      test: (board) => repetitions(board) >= 3,
    },
    fifty: {
      label: '50-move rule',
      reason: '50-move rule',
      test: (board) => fiftyClock(board) >= 100,
    },
  };
  const CLAIM_KINDS = Object.keys(CLAIMS);

  /** Boards on which claim `kind` holds for the side to move. */
  function claimBoards(boards, kind) {
    const c = CLAIMS[kind];
    return c ? boards.filter(c.test) : [];
  }

  // ---------------------------------------------------------------------------
  // Game
  // ---------------------------------------------------------------------------

  /** New game. `boards` (positions or full boards) is for tests and puzzles. */
  function newGame(boards) {
    const list = (boards && boards.length ? boards : [START_KEY])
      .map((b) => (b.includes('|') ? b : makeBoard(normalizeFen(b))));
    return {
      variant: 'quantum',
      engine: 'quantum',
      options: {},
      boards: list,
      turn: keyOf(list[0]).split(' ')[1],
      moveCount: 0,
      status: 'playing',   // 'playing' | 'over'
      winner: null,        // 'w' | 'b' | null (draw)
      reason: null,
      history: [],         // [{n, color, san, boards, claim?}]
      lastMove: null,      // the last announcement {to, capture, flag, san}
    };
  }

  const fail = (error) => ({ ok: false, error });

  /** Play an announcement {to, capture, flag}. Returns {ok, state} or {ok:false, error}. */
  function applyMove(state, input) {
    if (state.status !== 'playing') return fail('The game is over.');
    if (!input || typeof input.to !== 'string' || !/^[a-h][1-8]$/.test(input.to)) return fail('Bad square.');
    const ann = { to: input.to, capture: input.capture === true, flag: input.flag };
    if (!FLAGS.includes(ann.flag)) return fail('Announce quiet, check or checkmate.');
    const boards = resolve(state.boards, ann);
    const san = notation(ann);
    if (!boards.length) return fail(`Illegal announcement ${san}: it matches no board.`);
    const color = state.turn;
    const n = state.moveCount + 1;
    const s = Object.assign({}, state, {
      boards,
      turn: other(color),
      moveCount: n,
      lastMove: Object.assign({ san }, ann),
      history: state.history.concat({ n, color, san, boards: boards.length }),
    });
    if (ann.flag === 'checkmate') Object.assign(s, { status: 'over', winner: color, reason: 'checkmate' });
    return { ok: true, state: s };
  }

  /** Claim a draw ('stalemate' | 'threefold' | 'fifty'): collapse to the boards where it holds. */
  function claim(state, kind) {
    if (state.status !== 'playing') return fail('The game is over.');
    const c = CLAIMS[kind];
    if (!c) return fail('Unknown claim.');
    const boards = claimBoards(state.boards, kind);
    if (!boards.length) return fail(`No board allows a ${c.label} claim.`);
    const color = state.turn;
    return {
      ok: true,
      state: Object.assign({}, state, {
        boards,
        status: 'over',
        winner: null,
        reason: c.reason,
        lastMove: null,
        history: state.history.concat({ n: state.moveCount + 1, color, san: c.label, boards: boards.length, claim: kind }),
      }),
    };
  }

  // ---------------------------------------------------------------------------
  // Display helpers
  // ---------------------------------------------------------------------------

  /** Piece letters (FEN case) indexed 0..63; null = empty. */
  const placement = (keyOrBoard) => parseKey(keyOrBoard.includes('|') ? keyOf(keyOrBoard) : keyOrBoard).b;

  /** Per-square piece counts over all boards (all boards weighted equally). */
  function overlay(boards) {
    const counts = Array.from({ length: 64 }, () => new Map());
    for (const board of boards) {
      const b = placement(board);
      for (let i = 0; i < 64; i++) if (b[i]) counts[i].set(b[i], (counts[i].get(b[i]) || 0) + 1);
    }
    const total = boards.length;
    const squares = counts.map((m) => {
      const pieces = [...m].map(([piece, count]) => ({ piece, count }));
      pieces.sort((a, b) => b.count - a.count || a.piece.localeCompare(b.piece));
      const occupied = pieces.reduce((n, x) => n + x.count, 0);
      return { pieces, empty: total - occupied };
    });
    return { total, squares };
  }

  return {
    START_KEY, FLAGS, CLAIMS, CLAIM_KINDS,
    sqName, sqIndex, normalizeFen, makeBoard, keyOf, parseBoard, repetitions, fiftyClock,
    movesOf, legalDestinations, resolve, optionsFor, notation, parseNotation, flagLabel, claimBoards,
    newGame, applyMove, claim, placement, overlay,
  };
});
