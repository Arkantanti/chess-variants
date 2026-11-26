/*
 * Gravity Chess — rules engine.
 *
 * Shared by the browser (window.GravityChess) and the Node server (require).
 * Pure functions only: every call that changes the game returns a NEW state.
 *
 * Variant rules:
 *  - Standard chess movement, castling, en passant and promotion.
 *  - No check / checkmate. Moves that leave your king attacked are allowed.
 *    You win by CAPTURING the opponent's king.
 *  - After every move, gravity pulls every non-pawn piece (both colours)
 *    sideways along its rank until it hits another piece or the board edge.
 *    Pawns ignore gravity and act as walls.
 *  - Gravity starts pointing toward the h-file (kingside, "to the right" from
 *    White's seat). After every FLIP_EVERY moves (one move = one player's turn)
 *    it changes direction; the new gravity is applied immediately after that move.
 *
 * Variants differ only in the cycle of directions gravity goes through:
 *  - gravity-sideways-flip: h-file, a-file, repeat (pieces slide along ranks).
 *  - gravity-rotating:      h-file, rank 8, a-file, rank 1, repeat — i.e.
 *    right, up, left, down from White's seat. Vertical gravity slides pieces
 *    along their file; pawns still never fall and act as walls.
 *
 * Directions are named after the board edge they pull toward: 'h', '8', 'a', '1'.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./quantum.js'));
  else root.GravityChess = factory(root.QuantumChess);
})(typeof self !== 'undefined' ? self : this, function (QC) {
  'use strict';

  const FLIP_EVERY = 7;
  const FILES = 'abcdefgh';
  const PROMOS = ['Q', 'R', 'B', 'N'];

  const sq = (r, f) => FILES[f] + (r + 1);
  const parse = (s) => {
    if (typeof s !== 'string' || !/^[a-h][1-8]$/.test(s)) return null;
    return [parseInt(s[1], 10) - 1, FILES.indexOf(s[0])];
  };
  const inside = (r, f) => r >= 0 && r < 8 && f >= 0 && f < 8;
  const other = (c) => (c === 'w' ? 'b' : 'w');
  const clone = (o) => JSON.parse(JSON.stringify(o));

  const KNIGHT = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
  const KING = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const ORTHO = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];

  /** Gravity directions as [dRank, dFile], keyed by the edge they pull toward. */
  const GRAVITY = { h: [0, 1], 8: [1, 0], a: [0, -1], 1: [-1, 0] };

  /*
   * Variant registry. The home screen lists these; `options` become inputs.
   * Gravity variants run on the engine below and differ only in `cycle`.
   * A variant with `engine: 'quantum'` runs on public/quantum.js instead;
   * newGame / applyMove / claim / resign dispatch on state.engine.
   */
  const VARIANTS = [
    {
      id: 'gravity-sideways-flip',
      name: 'Gravity sideways flip',
      tags: ['gravity'],
      cycle: ['h', 'a'],  // directions gravity steps through (see GRAVITY)
      verb: 'flips',      // how the UI describes a change of direction
      blurb: 'After every move, pieces slide sideways along their rank. The pull flips every few moves. Capture the king to win.',
      options: [
        { key: 'flipEvery', label: 'Gravity flips every', unit: 'moves', min: 1, max: 99, default: FLIP_EVERY },
      ],
      rules: (o) => [
        'Normal chess moves, castling, en passant and promotion.',
        '<strong>Gravity:</strong> after every move, all pieces <em>except pawns</em> (both colours) slide sideways along their rank until they hit another piece or the edge. Pawns don’t fall and act as walls.',
        'Gravity starts pulling <strong>toward the h-file</strong> (kingside, “right” from White’s seat).',
        `Every <strong>${o.flipEvery} move${o.flipEvery === 1 ? '' : 's'}</strong> (one move = one player’s turn) it flips. The new direction applies right after that move.`,
        '<strong>No check, no checkmate.</strong> You may leave your king attacked. You win by <strong>capturing the enemy king</strong>.',
        'A king or rook that gravity has moved loses its castling right. You still can’t castle out of or through an attacked square.',
        'If the side to move has no moves at all, the game is a draw.',
      ],
    },
    {
      id: 'gravity-rotating',
      name: 'Gravity rotating',
      tags: ['gravity'],
      cycle: ['h', '8', 'a', '1'],
      verb: 'turns',
      blurb: 'After every move, pieces fall toward one edge of the board. Every few moves the pull turns: right, up, left, down. Capture the king to win.',
      options: [
        { key: 'flipEvery', label: 'Gravity turns every', unit: 'moves', min: 1, max: 99, default: FLIP_EVERY },
      ],
      rules: (o) => [
        'Normal chess moves, castling, en passant and promotion.',
        '<strong>Gravity:</strong> after every move, all pieces <em>except pawns</em> (both colours) fall toward the edge gravity points at, until they hit another piece or the edge. Pawns don’t fall and act as walls.',
        'Gravity starts pulling <strong>right</strong> (toward the h-file, from White’s seat).',
        `Every <strong>${o.flipEvery} move${o.flipEvery === 1 ? '' : 's'}</strong> (one move = one player’s turn) it turns to the next direction: <strong>right → up → left → down</strong>, then repeats. Up is toward rank 8 (Black’s side), down toward rank 1. The new direction applies right after that move.`,
        'With vertical gravity pieces slide along their file, so a piece can drop deep into enemy territory once a pawn gets out of the way.',
        '<strong>No check, no checkmate.</strong> You may leave your king attacked. You win by <strong>capturing the enemy king</strong>.',
        'A king or rook that gravity has moved loses its castling right. You still can’t castle out of or through an attacked square.',
        'If the side to move has no moves at all, the game is a draw.',
      ],
    },
    {
      id: 'quantum',
      name: 'Quantum chess',
      tags: ['quantum'],
      engine: 'quantum',
      blurb: 'You never say which piece moves, only where it lands. The game becomes a set of possible boards that splits and collapses with every announcement.',
      options: [],
      rules: () => [
        'The game is a <strong>set of ordinary chess boards</strong>, all with the same side to move. It starts as one board: the normal starting position. Everyone sees every board; nothing is random or hidden.',
        'On your turn you don’t name a piece. You announce the <strong>destination square</strong>, <strong>capture or not</strong> (en passant counts as a capture), and exactly one of <strong>quiet / check / checkmate</strong>. Castling is announced by the king’s destination.',
        'On every board, <strong>every</strong> legal move matching the announcement exactly makes a new board: a board where several pieces match <strong>splits</strong>, a board with no match <strong>disappears</strong>. You may only announce something that matches on at least one board.',
        'Flags are exact: <em>quiet</em> excludes check and mate, <em>check</em> means check but not mate. A promoting pawn becomes all four pieces, each on its own board.',
        'Identical boards merge. All boards count equally; the % on a piece is how many boards have it there.',
        'A valid <strong>checkmate</strong> announcement wins immediately.',
        '<strong>Draw claims</strong> (instead of moving): the set collapses to the boards where the claim holds, and if there is at least one the game is drawn. This works even if the claim fails on other boards.',
        '<em>Stalemate:</em> you have no legal move and aren’t in check. If you have no move on any board, this is your only option.',
        '<em>Threefold repetition:</em> the current position has occurred three times on that board. <em>50-move rule:</em> 50 moves by each side on that board without a capture or pawn move.',
        'Each board remembers its own history for these claims, so the same position reached by different routes can be several boards until a capture or pawn move resets the history.',
      ],
    },
  ];
  const DEFAULT_VARIANT = VARIANTS[0].id;

  function getVariant(id) {
    return VARIANTS.find((v) => v.id === id) || null;
  }

  const cycleOf = (state) => (getVariant(state.variant) || VARIANTS[0]).cycle;

  /** Gravity direction in effect after `moveCount` moves. */
  function gravityAt(state, moveCount) {
    const cycle = cycleOf(state);
    return cycle[Math.floor(moveCount / state.flipEvery) % cycle.length];
  }

  /** Direction gravity will take at the next change. */
  function nextGravity(state) {
    const cycle = cycleOf(state);
    return cycle[(cycle.indexOf(state.gravity) + 1) % cycle.length];
  }

  /** Clamp/complete user-supplied options against the variant's option spec. */
  function normalizeOptions(variantId, raw) {
    const v = getVariant(variantId) || getVariant(DEFAULT_VARIANT);
    const out = {};
    for (const spec of v.options) {
      let n = Math.round(Number(raw && raw[spec.key]));
      if (!Number.isFinite(n)) n = spec.default;
      out[spec.key] = Math.min(spec.max, Math.max(spec.min, n));
    }
    return out;
  }

  function newGame(variantId, rawOptions) {
    const variant = getVariant(variantId) ? variantId : DEFAULT_VARIANT;
    if (getVariant(variant).engine === 'quantum') return QC.newGame();
    const options = normalizeOptions(variant, rawOptions);
    const back = ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R'];
    const board = Array.from({ length: 8 }, () => Array(8).fill(null));
    for (let f = 0; f < 8; f++) {
      board[0][f] = { t: back[f], c: 'w', m: false };
      board[1][f] = { t: 'P', c: 'w', m: false };
      board[6][f] = { t: 'P', c: 'b', m: false };
      board[7][f] = { t: back[f], c: 'b', m: false };
    }
    return {
      variant,
      options,
      board,              // board[rank][file], rank 0 = rank "1", file 0 = "a"
      turn: 'w',
      moveCount: 0,       // number of single-player moves made so far
      gravity: getVariant(variant).cycle[0], // edge gravity pulls toward: 'h' | '8' | 'a' | '1'
      flipEvery: options.flipEvery,
      enPassant: null,    // square a pawn may capture onto en passant, e.g. "e3"
      status: 'playing',  // 'playing' | 'over'
      winner: null,       // 'w' | 'b' | null (draw)
      reason: null,
      history: [],
      lastMove: null,
    };
  }

  /** Is square (r,f) attacked by any piece of colour `by`? */
  function isAttacked(board, r, f, by) {
    const pawnDir = by === 'w' ? 1 : -1;
    for (const df of [-1, 1]) {
      const pr = r - pawnDir, pf = f + df;
      if (inside(pr, pf)) {
        const p = board[pr][pf];
        if (p && p.c === by && p.t === 'P') return true;
      }
    }
    for (const [dr, df] of KNIGHT) {
      const p = inside(r + dr, f + df) && board[r + dr][f + df];
      if (p && p.c === by && p.t === 'N') return true;
    }
    for (const [dr, df] of KING) {
      const p = inside(r + dr, f + df) && board[r + dr][f + df];
      if (p && p.c === by && p.t === 'K') return true;
    }
    const rays = (dirs, types) => {
      for (const [dr, df] of dirs) {
        let tr = r + dr, tf = f + df;
        while (inside(tr, tf)) {
          const p = board[tr][tf];
          if (p) {
            if (p.c === by && types.includes(p.t)) return true;
            break;
          }
          tr += dr; tf += df;
        }
      }
      return false;
    };
    return rays(ORTHO, ['R', 'Q']) || rays(DIAG, ['B', 'Q']);
  }

  /** All moves for the piece on (r,f). No check filtering — kings may be captured. */
  function pieceMoves(state, r, f) {
    const b = state.board;
    const p = b[r][f];
    if (!p) return [];
    const out = [];
    const from = sq(r, f);
    const add = (tr, tf, extra) => out.push(Object.assign({ from, to: sq(tr, tf) }, extra));

    if (p.t === 'P') {
      const dir = p.c === 'w' ? 1 : -1;
      const startRank = p.c === 'w' ? 1 : 6;
      const lastRank = p.c === 'w' ? 7 : 0;
      const addPawn = (tr, tf, extra) => {
        if (tr === lastRank) PROMOS.forEach((pr) => add(tr, tf, Object.assign({ promo: pr }, extra)));
        else add(tr, tf, extra);
      };
      if (inside(r + dir, f) && !b[r + dir][f]) {
        addPawn(r + dir, f);
        if (r === startRank && !b[r + 2 * dir][f]) add(r + 2 * dir, f, { double: true });
      }
      for (const df of [-1, 1]) {
        const tr = r + dir, tf = f + df;
        if (!inside(tr, tf)) continue;
        const t = b[tr][tf];
        if (t && t.c !== p.c) addPawn(tr, tf);
        else if (!t && state.enPassant === sq(tr, tf)) {
          const victim = b[r][tf];
          if (victim && victim.t === 'P' && victim.c !== p.c) add(tr, tf, { ep: true });
        }
      }
      return out;
    }

    const step = (dirs) => {
      for (const [dr, df] of dirs) {
        const tr = r + dr, tf = f + df;
        if (!inside(tr, tf)) continue;
        const t = b[tr][tf];
        if (!t || t.c !== p.c) add(tr, tf);
      }
    };
    const slide = (dirs) => {
      for (const [dr, df] of dirs) {
        let tr = r + dr, tf = f + df;
        while (inside(tr, tf)) {
          const t = b[tr][tf];
          if (!t) add(tr, tf);
          else { if (t.c !== p.c) add(tr, tf); break; }
          tr += dr; tf += df;
        }
      }
    };

    switch (p.t) {
      case 'N': step(KNIGHT); break;
      case 'B': slide(DIAG); break;
      case 'R': slide(ORTHO); break;
      case 'Q': slide(ORTHO); slide(DIAG); break;
      case 'K': {
        step(KING);
        // Castling: king and rook never moved (gravity counts as moving!),
        // squares between empty, king not passing through attacked squares.
        const home = p.c === 'w' ? 0 : 7;
        if (!p.m && r === home && f === 4) {
          const opp = other(p.c);
          const safe = (...files) => files.every((ff) => !isAttacked(b, home, ff, opp));
          const rookOk = (rf) => { const rk = b[home][rf]; return rk && rk.t === 'R' && rk.c === p.c && !rk.m; };
          if (rookOk(7) && !b[home][5] && !b[home][6] && safe(4, 5, 6)) add(home, 6, { castle: 'K' });
          if (rookOk(0) && !b[home][1] && !b[home][2] && !b[home][3] && safe(4, 3, 2)) add(home, 2, { castle: 'Q' });
        }
        break;
      }
    }
    return out;
  }

  /** Every move available to `color` (defaults to side to move). */
  function legalMoves(state, color) {
    if (state.status !== 'playing') return [];
    color = color || state.turn;
    const moves = [];
    for (let r = 0; r < 8; r++)
      for (let f = 0; f < 8; f++) {
        const p = state.board[r][f];
        if (p && p.c === color) moves.push(...pieceMoves(state, r, f));
      }
    return moves;
  }

  /** Moves for the piece on a square (only if it belongs to the side to move). */
  function movesFrom(state, square) {
    const pos = parse(square);
    if (!pos || state.status !== 'playing') return [];
    const p = state.board[pos[0]][pos[1]];
    if (!p || p.c !== state.turn) return [];
    return pieceMoves(state, pos[0], pos[1]);
  }

  /**
   * Pull all non-pawn pieces toward the edge `dir` ('h' | '8' | 'a' | '1') along
   * their rank (sideways) or file (vertical).
   * Pieces nearest the "floor" settle first so pieces stack up against each other.
   * Mutates `board`; returns the list of slides [{from, to}].
   */
  function applyGravity(board, dir) {
    const [dr, df] = GRAVITY[dir];
    const squares = [];
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) squares.push([r, f]);
    squares.sort((x, y) => (y[0] * dr + y[1] * df) - (x[0] * dr + x[1] * df)); // floor first
    const slides = [];
    for (const [r, f] of squares) {
      const p = board[r][f];
      if (!p || p.t === 'P') continue;
      let nr = r, nf = f;
      while (inside(nr + dr, nf + df) && !board[nr + dr][nf + df]) { nr += dr; nf += df; }
      if (nr !== r || nf !== f) {
        board[nr][nf] = p;
        board[r][f] = null;
        p.m = true;
        slides.push({ from: sq(r, f), to: sq(nr, nf) });
      }
    }
    return slides;
  }

  function notation(rec) {
    if (rec.castle) return rec.castle === 'K' ? 'O-O' : 'O-O-O';
    const letter = rec.piece === 'P' ? '' : rec.piece;
    let s = letter + rec.from + (rec.captured ? 'x' : '-') + rec.to;
    if (rec.ep) s += ' e.p.';
    if (rec.promo) s += '=' + rec.promo;
    if (rec.captured === 'K') s += ' #';
    return s;
  }

  /**
   * Play a move {from, to, promo?}. Returns {ok:true, state} or {ok:false, error}.
   * The returned state's lastMove describes what happened (incl. gravity slides).
   */
  function applyMove(state, input) {
    if (state.engine === 'quantum') return QC.applyMove(state, input);
    if (!input || state.status !== 'playing') return { ok: false, error: 'The game is over.' };
    const fromPos = parse(input.from), toPos = parse(input.to);
    if (!fromPos || !toPos) return { ok: false, error: 'Bad square.' };
    const p = state.board[fromPos[0]][fromPos[1]];
    if (!p) return { ok: false, error: 'No piece there.' };
    if (p.c !== state.turn) return { ok: false, error: 'Not your turn.' };

    const cands = pieceMoves(state, fromPos[0], fromPos[1]).filter((m) => m.to === input.to);
    if (!cands.length) return { ok: false, error: 'Illegal move.' };
    let mv = cands[0];
    if (mv.promo) {
      mv = cands.find((m) => m.promo === (input.promo || 'Q'));
      if (!mv) return { ok: false, error: 'Bad promotion piece.' };
    }

    const s = clone(state);
    const b = s.board;
    const [fr, ff] = fromPos;
    const [tr, tf] = toPos;
    const piece = b[fr][ff];
    let captured = b[tr][tf];
    b[fr][ff] = null;

    const rec = {
      n: s.moveCount + 1,
      color: piece.c,
      piece: piece.t,
      from: mv.from,
      to: mv.to,
      captured: null,
      promo: mv.promo || null,
      castle: mv.castle || null,
      ep: !!mv.ep,
      rook: null,          // {from, to} for castling
      flipped: false,
      gravity: [],         // slides applied after this move
      gravityDir: s.gravity,
    };

    if (mv.ep) {
      captured = b[fr][tf];
      b[fr][tf] = null;
    }
    if (mv.castle) {
      const rf = mv.castle === 'K' ? 7 : 0, rt = mv.castle === 'K' ? 5 : 3;
      b[fr][rt] = b[fr][rf];
      b[fr][rf] = null;
      b[fr][rt].m = true;
      rec.rook = { from: sq(fr, rf), to: sq(fr, rt) };
    }
    piece.m = true;
    if (mv.promo) piece.t = mv.promo;
    b[tr][tf] = piece;

    rec.captured = captured ? captured.t : null;
    s.enPassant = mv.double ? sq((fr + tr) / 2, ff) : null;
    s.moveCount += 1;

    if (captured && captured.t === 'K') {
      s.status = 'over';
      s.winner = piece.c;
      s.reason = 'king captured';
    } else {
      const g = gravityAt(s, s.moveCount);
      if (g !== s.gravity) {
        s.gravity = g;
        rec.flipped = true;
      }
      rec.gravityDir = s.gravity;
      rec.gravity = applyGravity(b, s.gravity);
      s.turn = other(s.turn);
      if (!legalMoves(s).length) {
        s.status = 'over';
        s.winner = null;
        s.reason = 'no moves available';
      }
    }

    rec.san = notation(rec);
    s.history.push(rec);
    s.lastMove = rec;
    return { ok: true, state: s };
  }

  /** Claim a draw (quantum only): 'stalemate' | 'threefold' | 'fifty'. */
  function claim(state, kind) {
    if (state.engine === 'quantum') return QC.claim(state, kind);
    return { ok: false, error: 'This variant has no draw claims.' };
  }

  /**
   * Re-play one history entry on `state`. Past positions are rebuilt this way
   * (from newGame) instead of being stored, so saved/online games stay small.
   * Returns {ok, state} like applyMove.
   */
  function replayEntry(state, h) {
    if (state.engine === 'quantum') {
      if (h.claim) return QC.claim(state, h.claim);
      const ann = QC.parseNotation(h.san);
      return ann ? QC.applyMove(state, ann) : { ok: false, error: 'Unreadable move.' };
    }
    return applyMove(state, { from: h.from, to: h.to, promo: h.promo || undefined });
  }

  function resign(state, color) {
    if (state.status !== 'playing') return state;
    const s = Object.assign({}, state);
    s.status = 'over';
    s.winner = other(color);
    s.reason = 'resignation';
    return s;
  }

  /** Square where the piece that just moved ended up after gravity. */
  function landingSquare(rec) {
    if (!rec) return null;
    const slide = rec.gravity.find((g) => g.from === rec.to);
    return slide ? slide.to : rec.to;
  }

  return {
    FLIP_EVERY, FILES, VARIANTS, DEFAULT_VARIANT, GRAVITY, sq, parse, other,
    getVariant, normalizeOptions, gravityAt, nextGravity, newGame, legalMoves, movesFrom, applyMove, claim, replayEntry, applyGravity, isAttacked, resign, landingSquare,
  };
});
