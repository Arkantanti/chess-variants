/* Gravity Chess — browser client (online via server.js, or local hot-seat). */
(() => {
  'use strict';

  const GC = window.GravityChess;
  const GLYPH = { K: '♚', Q: '♛', R: '♜', B: '♝', N: '♞', P: '♟' };
  const VS = '︎'; // force text (not emoji) rendering
  const NAME = { w: 'White', b: 'Black' };
  const $ = (id) => document.getElementById(id);

  const params = new URLSearchParams(location.search);
  const LOCAL = params.has('local') || location.protocol === 'file:';
  const LOCAL_KEY = 'gravity-chess-local-game';

  const ui = { selected: null, moves: [], flipped: false, message: '' };
  const net = { token: null, you: null, seats: null, gameNo: 0, connected: false, spectators: 0, loaded: false };
  let game = GC.newGame();

  // ---------- storage helpers (never let storage errors break the game) ----------
  const storage = (kind) => { try { return window[kind]; } catch (e) { return null; } };
  const sget = (kind, k) => { try { return storage(kind).getItem(k); } catch (e) { return null; } };
  const sset = (kind, k, v) => { try { storage(kind).setItem(k, v); } catch (e) { /* ignore */ } };

  // ---------- helpers ----------
  const bottomColor = () => {
    const base = !LOCAL && net.you === 'b' ? 'b' : 'w';
    return ui.flipped ? GC.other(base) : base;
  };
  const screenPos = (name) => {
    const [r, f] = GC.parse(name);
    return bottomColor() === 'w' ? { x: f, y: 7 - r } : { x: 7 - f, y: r };
  };
  const canMove = () => game.status === 'playing' && (LOCAL ? true : net.loaded && net.you === game.turn);
  const glyph = (t) => GLYPH[t] + VS;
  const sqEl = (name) => document.querySelector(`.sq[data-sq="${name}"]`);

  function clearSelection() { ui.selected = null; ui.moves = []; }

  // ---------- rendering ----------
  function render(animate) {
    renderBoard();
    renderGravity(animate);
    renderBars();
    renderStatus();
    renderMoves();
    renderButtons();
    if (animate) animateLastMove(game.lastMove);
  }

  function renderBoard() {
    const boardEl = $('board');
    boardEl.innerHTML = '';
    const bottom = bottomColor();
    const last = game.lastMove;
    const landing = GC.landingSquare(last);
    const fellTo = new Set(last ? last.gravity.map((g) => g.to) : []);
    const targets = new Map();
    for (const m of ui.moves) targets.set(m.to, m);

    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const r = bottom === 'w' ? 7 - row : row;
        const f = bottom === 'w' ? col : 7 - col;
        const name = GC.sq(r, f);
        const el = document.createElement('div');
        el.className = 'sq ' + ((r + f) % 2 === 0 ? 'dark' : 'light');
        el.dataset.sq = name;
        const p = game.board[r][f];

        if (last && name === last.from) el.classList.add('last-from');
        if (name === landing) el.classList.add('last-to');
        else if (fellTo.has(name)) el.classList.add('fell');
        if (name === ui.selected) el.classList.add('selected');
        if (targets.has(name)) el.classList.add(p || targets.get(name).ep ? 'capture' : 'target');

        if (p) {
          const s = document.createElement('span');
          s.className = 'piece ' + p.c;
          s.textContent = glyph(p.t);
          el.appendChild(s);
        }
        if (col === 0) el.appendChild(coord('rank', String(r + 1)));
        if (row === 7) el.appendChild(coord('file', GC.FILES[f]));
        boardEl.appendChild(el);
      }
    }
  }

  function coord(cls, text) {
    const c = document.createElement('span');
    c.className = 'coord ' + cls;
    c.textContent = text;
    return c;
  }

  function renderGravity(animate) {
    const towardH = game.gravity > 0;
    const screenRight = towardH === (bottomColor() === 'w');
    $('gravity-arrow').textContent = screenRight ? '→' : '←';
    $('gravity-edge').className = 'gravity-edge ' + (screenRight ? 'right' : 'left');
    $('gravity-text').textContent = towardH ? 'Pulling toward the h-file (kingside)' : 'Pulling toward the a-file (queenside)';

    const every = game.flipEvery;
    const done = game.moveCount % every;
    const left = every - done;
    $('flip-text').textContent = game.status !== 'playing'
      ? `Flips every ${every} moves`
      : left === 1 ? 'Flips right after the next move!' : `Flips after ${left} more moves`;

    const meter = $('flip-meter');
    meter.innerHTML = '';
    for (let i = 0; i < every; i++) {
      const pip = document.createElement('div');
      pip.className = 'pip' + (i < done ? ' on' : i === done && game.status === 'playing' ? ' next' : '');
      meter.appendChild(pip);
    }

    if (animate && game.lastMove && game.lastMove.flipped) {
      const card = $('gravity-card');
      card.classList.remove('flash');
      void card.offsetWidth; // restart animation
      card.classList.add('flash');
    }
  }

  function renderBars() {
    const bottom = bottomColor();
    fillBar($('bar-bottom'), bottom);
    fillBar($('bar-top'), GC.other(bottom));
  }

  function fillBar(el, color) {
    el.innerHTML = '';
    el.classList.toggle('active', game.status === 'playing' && game.turn === color);
    const dot = document.createElement('span');
    dot.className = 'dot ' + color;
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = NAME[color];
    el.append(dot, name);

    const tag = document.createElement('span');
    tag.className = 'tag';
    if (!LOCAL && net.seats) {
      const seat = net.seats[color];
      if (net.you === color) tag.textContent = 'you';
      else if (!seat.taken) tag.textContent = 'waiting for player…';
      else if (!seat.online) { tag.textContent = 'offline'; tag.classList.add('off'); }
      else tag.textContent = net.you ? 'opponent' : 'player';
    }
    el.appendChild(tag);

    // pieces this colour has captured
    const caps = document.createElement('span');
    caps.className = 'captured';
    const order = 'QRBNP';
    const taken = game.history.filter((h) => h.color === color && h.captured).map((h) => h.captured);
    taken.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    caps.textContent = taken.map(glyph).join('');
    caps.style.color = color === 'w' ? '#8b958e' : '#e6e4d9';
    el.appendChild(caps);
  }

  function renderStatus() {
    const el = $('status');
    el.className = 'card status';
    let text;
    if (!LOCAL && !net.loaded) text = 'Connecting to server…';
    else if (game.status === 'over') {
      const why = game.reason === 'king captured' ? 'king captured!' : game.reason === 'resignation' ? 'by resignation' : game.reason;
      if (!game.winner) text = `Draw — ${why}`;
      else if (!LOCAL && net.you) {
        const won = net.you === game.winner;
        text = won ? `You win — ${why}` : `You lose — ${why}`;
        el.classList.add(won ? 'win' : 'lose');
      } else {
        text = `${NAME[game.winner]} wins — ${why}`;
        el.classList.add('win');
      }
    } else if (LOCAL) text = `${NAME[game.turn]} to move`;
    else if (!net.you) text = `Spectating — ${NAME[game.turn]} to move`;
    else if (!net.seats[GC.other(net.you)].taken) text = `You are ${NAME[net.you]}. Waiting for your opponent…`;
    else if (net.you === game.turn) text = `Your move (${NAME[net.you]})`;
    else text = `Opponent’s move (${NAME[game.turn]})`;
    if (!LOCAL && net.loaded && !net.connected) text += ' · reconnecting…';
    el.textContent = text;
    setHint();
  }

  function setHint(html) {
    const el = $('hint');
    if (html) { el.innerHTML = html; return; }
    if (ui.message) { el.innerHTML = `<span class="error">${escapeHtml(ui.message)}</span>`; return; }
    if (!LOCAL && net.you && net.seats && !net.seats[GC.other(net.you)].taken) {
      el.innerHTML = `Send your friend this page’s address: <strong>${escapeHtml(location.origin + location.pathname)}</strong>`;
      return;
    }
    if (game.status === 'over') { el.innerHTML = LOCAL || net.you ? 'Press <strong>New game</strong> to play again.' : ''; return; }
    if (canMove()) {
      el.innerHTML = ui.selected
        ? 'Hover a highlighted square to preview where gravity drops your piece.'
        : 'Click a piece, then a highlighted square.';
      return;
    }
    el.textContent = !LOCAL && !net.loaded ? ''
      : !LOCAL && !net.you ? 'You’re watching this game.'
      : `Waiting for ${NAME[game.turn]} to move…`;
  }

  function renderMoves() {
    const ol = $('moves');
    ol.innerHTML = '';
    if (!game.history.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'No moves yet. Gravity flips after move ' + game.flipEvery + '.';
      ol.appendChild(li);
      return;
    }
    for (const h of game.history) {
      const li = document.createElement('li');
      if (h.flipped) li.classList.add('flip');
      const fx = [];
      if (h.flipped) fx.push('⇄ flip');
      if (h.gravity.length) fx.push('↯' + h.gravity.length);
      li.innerHTML = `<span class="n">${h.n}.</span><span class="dot ${h.color}"></span><span>${escapeHtml(h.san)}</span><span class="fx">${fx.join(' ')}</span>`;
      if (h.gravity.length) li.title = 'Gravity moved: ' + h.gravity.map((g) => `${g.from}→${g.to}`).join(', ');
      ol.appendChild(li);
    }
    ol.scrollTop = ol.scrollHeight;
  }

  function renderButtons() {
    const seated = LOCAL || !!net.you;
    const playing = game.status === 'playing';
    $('btn-resign').disabled = !seated || !playing || (!LOCAL && !net.loaded);
    $('btn-resign').textContent = LOCAL && playing ? `Resign (${NAME[game.turn]})` : 'Resign';
    const btnNew = $('btn-new');
    btnNew.disabled = !seated || (!LOCAL && playing && game.moveCount > 0);
    btnNew.textContent = !LOCAL && game.status === 'over' ? 'Rematch (swap colours)' : 'New game';
    btnNew.classList.toggle('primary', game.status === 'over' && seated);
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // ---------- animation ----------
  function animateLastMove(rec) {
    if (!rec || !Element.prototype.animate) return;
    const slideFrom = new Map(rec.gravity.map((g) => [g.from, g.to]));
    const handled = new Set();
    const chain = (a, b) => {
      const c = slideFrom.get(b);
      if (c) { handled.add(b); return [a, b, c]; }
      return [a, b, b];
    };
    const paths = [chain(rec.from, rec.to)];
    if (rec.rook) paths.push(chain(rec.rook.from, rec.rook.to));
    for (const g of rec.gravity) if (!handled.has(g.from)) paths.push([g.from, g.from, g.to]);

    for (const [a, b, c] of paths) {
      const el = sqEl(c) && sqEl(c).querySelector('.piece');
      if (!el) continue;
      const end = screenPos(c);
      const off = (s) => {
        const p = screenPos(s);
        return `translate(${(p.x - end.x) * 100}%, ${(p.y - end.y) * 100}%)`;
      };
      el.classList.add('moving');
      const anim = el.animate(
        [
          { transform: off(a), easing: 'cubic-bezier(.25,.8,.35,1)' },
          { transform: off(b), offset: 0.45, easing: 'cubic-bezier(.6,0,1,.6)' }, // gravity accelerates
          { transform: 'translate(0, 0)' },
        ],
        { duration: 700 }
      );
      anim.onfinish = () => el.classList.remove('moving');
    }
  }

  // ---------- hover preview ----------
  function clearPreview() {
    document.querySelectorAll('.sq.landing, .sq.will-fall, .sq.fall-dest').forEach((el) =>
      el.classList.remove('landing', 'will-fall', 'fall-dest'));
  }

  function showPreview(to) {
    clearPreview();
    const cands = ui.moves.filter((m) => m.to === to);
    if (!ui.selected || !cands.length) { setHint(); return; }
    const res = GC.applyMove(game, { from: ui.selected, to, promo: cands[0].promo ? 'Q' : undefined });
    if (!res.ok) return;
    const rec = res.state.lastMove;
    const land = GC.landingSquare(rec);
    const lEl = sqEl(land);
    if (lEl) lEl.classList.add('landing');
    for (const g of rec.gravity) {
      if (g.from === rec.to) continue;
      const fromEl = sqEl(g.from), toEl = sqEl(g.to);
      if (fromEl) fromEl.classList.add('will-fall');
      if (toEl) toEl.classList.add('fall-dest');
    }
    const parts = [];
    if (rec.captured === 'K') parts.push('<strong>Captures the king — this wins!</strong>');
    else if (land !== to) parts.push(`Lands on <strong>${land}</strong> after gravity.`);
    else parts.push(`Stays on <strong>${land}</strong>.`);
    const others = rec.gravity.filter((g) => g.from !== rec.to).length;
    if (others) parts.push(`${others} other piece${others > 1 ? 's' : ''} will slide.`);
    if (rec.flipped) parts.push('<strong>Gravity flips on this move!</strong>');
    setHint(parts.join(' '));
  }

  // ---------- input ----------
  function onSquareClick(name) {
    ui.message = '';
    const cands = ui.moves.filter((m) => m.to === name);
    if (ui.selected && cands.length) {
      const from = ui.selected;
      if (cands[0].promo) askPromotion(game.turn, (promo) => playMove(from, name, promo));
      else playMove(from, name);
      return;
    }
    const pos = GC.parse(name);
    const p = game.board[pos[0]][pos[1]];
    if (p && canMove() && p.c === game.turn && name !== ui.selected) {
      ui.selected = name;
      ui.moves = GC.movesFrom(game, name);
    } else clearSelection();
    render(false);
  }

  function askPromotion(color, done) {
    const modal = $('promo-modal');
    const box = $('promo-choices');
    box.innerHTML = '';
    for (const t of ['Q', 'R', 'B', 'N']) {
      const b = document.createElement('button');
      b.className = 'promo-btn';
      b.innerHTML = `<span class="piece ${color}">${glyph(t)}</span>`;
      b.onclick = () => { modal.hidden = true; done(t); };
      box.appendChild(b);
    }
    modal.hidden = false;
    modal.onclick = (e) => { if (e.target === modal) { modal.hidden = true; clearSelection(); render(false); } };
  }

  async function playMove(from, to, promo) {
    clearSelection();
    if (LOCAL) {
      const res = GC.applyMove(game, { from, to, promo });
      if (!res.ok) { ui.message = res.error; render(false); return; }
      game = res.state;
      saveLocal();
      render(true);
      return;
    }
    render(false);
    try {
      await post('api/move', { token: net.token, from, to, promo });
    } catch (e) {
      ui.message = e.message;
      render(false);
    }
  }

  $('board').addEventListener('click', (e) => {
    const sq = e.target.closest('.sq');
    if (sq) onSquareClick(sq.dataset.sq);
  });
  $('board').addEventListener('mouseover', (e) => {
    const sq = e.target.closest('.sq');
    if (sq && ui.selected) showPreview(sq.dataset.sq);
  });
  $('board').addEventListener('mouseleave', () => { clearPreview(); setHint(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { $('promo-modal').hidden = true; clearSelection(); render(false); }
  });

  $('btn-flip').onclick = () => { ui.flipped = !ui.flipped; render(false); };

  $('btn-resign').onclick = async () => {
    const who = LOCAL ? game.turn : net.you;
    if (!confirm(`Resign as ${NAME[who]}?`)) return;
    if (LOCAL) { game = GC.resign(game, who); saveLocal(); clearSelection(); render(false); return; }
    try { await post('api/resign', { token: net.token }); } catch (e) { ui.message = e.message; render(false); }
  };

  $('btn-new').onclick = async () => {
    if (LOCAL) {
      if (game.status === 'playing' && game.moveCount > 0 && !confirm('Abandon this game and start a new one?')) return;
      game = GC.newGame();
      saveLocal();
      clearSelection();
      ui.message = '';
      render(false);
      return;
    }
    try { await post('api/newgame', { token: net.token }); } catch (e) { ui.message = e.message; render(false); }
  };

  // ---------- local (hot-seat) mode ----------
  function saveLocal() { sset('localStorage', LOCAL_KEY, JSON.stringify(game)); }
  function loadLocal() {
    try {
      const g = JSON.parse(sget('localStorage', LOCAL_KEY));
      if (g && Array.isArray(g.board) && g.board.length === 8 && g.turn) return g;
    } catch (e) { /* ignore */ }
    return null;
  }

  // ---------- online mode ----------
  async function post(path, body) {
    const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || `Server error (${r.status})`);
    return data;
  }

  function randomToken() {
    const a = new Uint8Array(16);
    crypto.getRandomValues(a);
    return Array.from(a, (x) => x.toString(16).padStart(2, '0')).join('');
  }

  function onSnapshot(msg) {
    const sameGame = net.loaded && msg.gameNo === net.gameNo;
    const isNextMove = sameGame && msg.game.history.length === game.history.length + 1;
    const changed = !sameGame || msg.game.history.length !== game.history.length || msg.game.status !== game.status;
    const youChanged = msg.you !== net.you;
    net.you = msg.you;
    net.seats = msg.seats;
    net.gameNo = msg.gameNo;
    net.spectators = msg.spectators;
    net.loaded = true;
    game = msg.game;
    if (changed || youChanged) { clearSelection(); ui.message = ''; }
    if (changed || youChanged || !ui.selected) render(isNextMove);
    else { renderBars(); renderStatus(); renderButtons(); }
  }

  async function startOnline() {
    net.token = sget('sessionStorage', 'gravity-chess-token');
    if (!net.token) {
      net.token = randomToken();
      sset('sessionStorage', 'gravity-chess-token', net.token);
    }
    try {
      await post('api/join', { token: net.token });
    } catch (e) {
      $('status').textContent = 'Could not reach the game server.';
      setHint('Start it with <strong>npm start</strong>, or <a href="?local">play hot-seat on this device</a>.');
      return;
    }
    const es = new EventSource('api/events?token=' + encodeURIComponent(net.token));
    es.onopen = () => {
      net.connected = true;
      post('api/join', { token: net.token }).catch(() => {}); // re-claim seat after reconnects
      if (net.loaded) renderStatus();
    };
    es.onmessage = (e) => onSnapshot(JSON.parse(e.data));
    es.onerror = () => { net.connected = false; if (net.loaded) renderStatus(); };
  }

  // ---------- boot ----------
  function modeSwitch() {
    const el = $('mode-switch');
    if (LOCAL) {
      $('mode-badge').textContent = 'Hot-seat · one device';
      el.innerHTML = location.protocol === 'file:'
        ? 'Opened as a file — hot-seat only. Run <strong>npm start</strong> to play online.'
        : '<a href="./">Play online against a friend instead</a>';
    } else {
      $('mode-badge').textContent = 'Online';
      el.innerHTML = '<a href="?local">Play hot-seat on one device instead</a>';
    }
  }

  modeSwitch();
  if (LOCAL) {
    game = loadLocal() || GC.newGame();
    render(false);
  } else {
    render(false);
    startOnline();
  }
})();
