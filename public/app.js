/* Chess Variants — browser client.
 *
 * Routes (hash based, so reloads keep your screen):
 *   #/        home: pick a variant + options, see/join the game on this server
 *   #/play    the online game hosted by server.js
 *   #/local   hot-seat game on this device (also works from file://)
 */
(() => {
  'use strict';

  const GC = window.GravityChess;
  const QC = window.QuantumChess;
  const GLYPH = { K: '♚', Q: '♛', R: '♜', B: '♝', N: '♞', P: '♟' };
  const VS = '︎'; // force text (not emoji) rendering
  const NAME = { w: 'White', b: 'Black' };
  const $ = (id) => document.getElementById(id);

  const FILE = location.protocol === 'file:';
  const LOCAL_KEY = 'chess-variants-local-game';
  const OPTS_KEY = 'chess-variants-options';
  const TOKEN_KEY = 'chess-variants-token';

  const ui = {
    selected: null, moves: [], flipped: false, message: '', cards: new Map(),
    undo: [], // hot-seat only: earlier local states (memory, not saved)
    // Quantum chess: chosen destination, its announcement options, the option being
    // hovered (board shows its result), a single board being previewed, thumbnails shown.
    q: { dest: null, options: [], hover: null, preview: null, thumbs: 24, dests: null, destsFor: null },
    // History browsing: null = the live game, k = the position after k moves (0 = start).
    view: null,
    past: { key: null, sig: [], states: [] }, // replayed positions, reused while stepping
  };
  const net = { token: null, you: null, seats: null, gameNo: 0, game: null, loaded: false, connected: false, unreachable: false, joinTried: false };
  let local = null;
  let route = 'home';
  let game = null; // the game shown on the game screen (local or online)

  // ---------- storage helpers (never let storage errors break the game) ----------
  const sget = (kind, k) => { try { return window[kind].getItem(k); } catch (e) { return null; } };
  const sset = (kind, k, v) => { try { window[kind].setItem(k, v); } catch (e) { /* ignore */ } };

  // ---------- small helpers ----------
  const isLocal = () => route === 'local';
  const glyph = (t) => GLYPH[t] + VS;
  const sqEl = (name) => document.querySelector(`.sq[data-sq="${name}"]`);
  const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const shareLink = () => location.origin + location.pathname + '#/play';
  const variantOf = (g) => GC.getVariant(g.variant) || GC.VARIANTS[0];
  const verbOf = (g) => variantOf(g).verb;                       // 'flips' | 'turns'
  const isQuantum = (g) => !!g && g.engine === 'quantum';
  const optionsSummary = (g) => isQuantum(g)
    ? plural(g.boards.length, 'board')
    : `${verbOf(g)} every ${plural(g.flipEvery, 'move')}`;

  // Gravity direction (board edge it pulls toward) → how it looks/reads.
  const ARROW = { right: '→', left: '←', up: '↑', down: '↓' };
  const GRAVITY_TEXT = { h: 'toward the h-file', a: 'toward the a-file', 8: 'toward rank 8', 1: 'toward rank 1' };
  const GRAVITY_SIDE = { h: 'kingside', a: 'queenside', 8: 'Black’s side', 1: 'White’s side' };
  /** Which way gravity `dir` points on screen, given who sits at the bottom. */
  function screenDir(dir) {
    const [dr, df] = GC.GRAVITY[dir];
    const s = bottomColor() === 'w' ? 1 : -1;
    if (df) return df * s > 0 ? 'right' : 'left';
    return dr * s > 0 ? 'up' : 'down';
  }
  /** White's-seat arrow for a direction (used where there is no board orientation). */
  const seatArrow = (dir) => ({ h: '→', a: '←', 8: '↑', 1: '↓' }[dir]);

  function bottomColor() {
    const base = !isLocal() && net.you === 'b' ? 'b' : 'w';
    return ui.flipped ? GC.other(base) : base;
  }
  function screenPos(name) {
    const [r, f] = GC.parse(name);
    return bottomColor() === 'w' ? { x: f, y: 7 - r } : { x: 7 - f, y: r };
  }
  const canMove = () => ui.view === null && !!game && game.status === 'playing' && (isLocal() || (net.game && net.you === game.turn));
  function clearSelection() {
    ui.selected = null; ui.moves = [];
    Object.assign(ui.q, { dest: null, options: [], hover: null, preview: null });
  }

  // ======================================================================
  // Routing
  // ======================================================================
  function parseRoute() {
    const h = location.hash.replace(/^#\/?/, '');
    if (h === 'play' && !FILE) return 'online';
    if (h === 'local') return 'local';
    return 'home';
  }

  function go(hash) {
    if (location.hash === hash) onRoute();
    else location.hash = hash;
  }

  function onRoute() {
    route = parseRoute();
    clearSelection();
    ui.view = null;
    ui.message = '';
    ui.flipped = false;
    if (route === 'local') {
      local = local || loadLocal();
      if (!local) { go('#/'); return; }
    }
    if (route === 'online') { net.joinTried = false; maybeJoin(); }
    closeModals();
    renderAll(false);
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', onRoute);

  // ======================================================================
  // Rendering — shared
  // ======================================================================
  function renderAll(animate) {
    $('home').hidden = route !== 'home';
    $('game').hidden = route === 'home';
    renderTopbar();
    if (route === 'home') renderHome();
    else renderGame(animate);
  }

  function renderTopbar() {
    const crumb = $('crumb');
    const meta = $('topbar-meta');
    meta.innerHTML = '';
    const chip = (text, cls) => {
      const c = document.createElement('span');
      c.className = 'chip' + (cls ? ' ' + cls : '');
      c.textContent = text;
      meta.appendChild(c);
    };
    if (route === 'home') {
      crumb.hidden = true;
      if (FILE) chip('offline file');
      else if (net.unreachable) chip('server offline');
      else chip(net.connected ? 'server connected' : 'connecting…');
      return;
    }
    const g = isLocal() ? local : net.game;
    const v = g && GC.getVariant(g.variant);
    crumb.hidden = !v;
    if (v) crumb.textContent = v.name;
    chip(isLocal() ? 'hot-seat' : 'online');
    if (g) chip(optionsSummary(g), 'opt');
  }

  // ======================================================================
  // Home screen
  // ======================================================================
  function renderHome() {
    if (!ui.cards.size) buildVariantCards();
    renderLobby();
    const locked = serverGameLocked();
    for (const [, card] of ui.cards) {
      const btn = card.querySelector('[data-act="online"]');
      const note = card.querySelector('.vc-note');
      if (note.dataset.sticky) continue;
      if (FILE) { btn.disabled = true; note.textContent = 'online play needs the server: run npm start and open localhost:3000'; }
      else if (net.unreachable) { btn.disabled = true; note.textContent = 'can’t reach the game server'; }
      else if (locked) { btn.disabled = true; note.textContent = 'a game is already being played on this server: join or watch it above'; }
      else { btn.disabled = false; note.textContent = ''; }
      note.classList.remove('error');
    }
  }

  function serverGameLocked() {
    const g = net.game;
    if (!g || g.status !== 'playing' || g.moveCount === 0 || !net.seats) return false;
    if (net.you) return true; // you're in it — resume instead
    return net.seats.w.online || net.seats.b.online;
  }

  function renderLobby() {
    const lobby = $('lobby');
    lobby.innerHTML = '';

    const g = net.game;
    if (!FILE && net.loaded && g) {
      const v = GC.getVariant(g.variant);
      const card = document.createElement('article');
      card.className = 'card lobby-card' + (g.status === 'playing' ? ' live' : '');
      const seatText = (c) => {
        const s = net.seats[c];
        const who = net.you === c ? 'you' : !s.taken ? 'open' : s.online ? 'online' : 'offline';
        return `${NAME[c].toLowerCase()}: ${who}`;
      };
      const state = g.status === 'over'
        ? (g.winner ? `${NAME[g.winner].toLowerCase()} won` : 'draw')
        : g.moveCount ? `move ${g.moveCount}` : 'not started';
      card.innerHTML = `
        <div class="lobby-info">
          <div class="card-label">on this server</div>
          <h3>${escapeHtml(v ? v.name : g.variant)}</h3>
          <div class="meta">${escapeHtml([optionsSummary(g), state, seatText('w'), seatText('b')].join(' · '))}</div>
        </div>
        <div class="lobby-actions"></div>`;
      const actions = card.querySelector('.lobby-actions');
      const btn = (label, primary) => {
        const b = document.createElement('button');
        b.textContent = label;
        if (primary) b.className = 'primary';
        b.onclick = () => go('#/play');
        actions.appendChild(b);
      };
      const openSeat = ['w', 'b'].find((c) => !net.seats[c].taken);
      if (net.you) btn(g.status === 'playing' ? 'resume' : 'view', true);
      else if (g.status === 'playing' && openSeat) btn(`join as ${NAME[openSeat].toLowerCase()}`, true);
      else btn(g.status === 'playing' ? 'watch' : 'view result');
      lobby.appendChild(card);
    }

    const saved = local || loadLocal();
    if (saved && saved.status === 'playing' && saved.moveCount > 0) {
      const v = GC.getVariant(saved.variant);
      const card = document.createElement('article');
      card.className = 'card lobby-card';
      card.innerHTML = `
        <div class="lobby-info">
          <div class="card-label">on this device</div>
          <h3>${escapeHtml(v ? v.name : 'Hot-seat game')}</h3>
          <div class="meta">${escapeHtml(`${optionsSummary(saved)} · move ${saved.moveCount} · ${NAME[saved.turn].toLowerCase()} to move`)}</div>
        </div>
        <div class="lobby-actions"><button>continue</button></div>`;
      card.querySelector('button').onclick = () => { local = saved; go('#/local'); };
      lobby.appendChild(card);
    }
  }

  // Little illustration: one rank after gravity has pulled pieces to the h-file.
  const ART = [null, null, 'wP', null, 'bN', 'wB', 'bQ', 'wK'];
  // Quantum: one rank of an overlay, some pieces only on some boards.
  const QART = [null, 'P', null, [['N', 50], ['P', 50]], null, [['q', 50]], 'K', [['b', 33], ['n', 33], ['r', 33]]];
  function vcArt(v) {
    if (v.engine === 'quantum') {
      const cell = (x) => {
        if (!x) return '<span></span>';
        if (typeof x === 'string') return `<span>${pieceHtml(x)}</span>`;
        if (x.length === 1) return `<span>${pieceHtml(x[0][0], x[0][1] / 100)}<span class="q-badge">${x[0][1]}%</span></span>`;
        return `<span><span class="q-mini">${x.map(([p, n]) => `<span>${pieceHtml(p, n / 100)}</span>`).join('')}</span></span>`;
      };
      return `<div class="vc-rank">${QART.map(cell).join('')}</div>`;
    }
    const art = ART.map((p) => `<span>${p ? `<span class="piece ${p[0]}">${glyph(p[1])}</span>` : ''}</span>`).join('');
    return `<div class="vc-rank">${art}</div>${vcArrows(v)}`;
  }
  const vcArrows = (v) => v.cycle.length === 2
    ? `<span class="vc-arrow">${seatArrow(v.cycle[0])}</span>`
    : `<span class="vc-arrow cycle" title="gravity cycle">${v.cycle.map(seatArrow).join(' ')}</span>`;

  function buildVariantCards() {
    const list = $('variant-list');
    list.innerHTML = '';
    for (const v of GC.VARIANTS) {
      const opts = loadOpts(v.id);
      const card = document.createElement('article');
      card.className = 'card variant-card';
      const fields = v.options.map((o) => `
        <div class="field">
          <label class="field-label" for="opt-${v.id}-${o.key}">${escapeHtml(o.label)}</label>
          <span class="stepper">
            <button type="button" data-step="-1" aria-label="Decrease">−</button>
            <input id="opt-${v.id}-${o.key}" data-key="${o.key}" type="number" inputmode="numeric" min="${o.min}" max="${o.max}" value="${opts[o.key]}">
            <button type="button" data-step="1" aria-label="Increase">+</button>
          </span>
          <span class="unit">${escapeHtml(o.unit)}</span>
        </div>`).join('');
      card.innerHTML = `
        <div class="vc-head">
          <h2>${escapeHtml(v.name)}</h2>
          <div class="chips">${v.tags.map((t) => `<span class="chip tag">${escapeHtml(t)}</span>`).join(' ')}</div>
        </div>
        <div class="vc-art" aria-hidden="true">${vcArt(v)}</div>
        <p class="vc-blurb">${escapeHtml(v.blurb)}</p>
        <details class="vc-rules"><summary>rules</summary><ul class="rules-list"></ul></details>
        ${fields ? `<div class="vc-options">${fields}</div>` : ''}
        <div class="vc-actions">
          <button class="primary" data-act="online">play online</button>
          <button data-act="local">play on this device</button>
        </div>
        <p class="vc-note meta"></p>`;

      const readOpts = () => {
        const raw = {};
        card.querySelectorAll('input[data-key]').forEach((i) => { raw[i.dataset.key] = i.value; });
        return GC.normalizeOptions(v.id, raw);
      };
      const refreshRules = () => {
        card.querySelector('.rules-list').innerHTML = v.rules(readOpts()).map((r) => `<li>${r}</li>`).join('');
      };
      const commit = () => {
        const o = readOpts();
        card.querySelectorAll('input[data-key]').forEach((i) => { i.value = o[i.dataset.key]; });
        saveOpts(v.id, o);
        refreshRules();
        return o;
      };

      card.querySelectorAll('.stepper').forEach((st) => {
        const input = st.querySelector('input');
        st.querySelectorAll('[data-step]').forEach((b) => {
          b.onclick = () => { input.value = (Number(input.value) || 0) + Number(b.dataset.step); commit(); };
        });
        input.addEventListener('input', refreshRules);
        input.addEventListener('change', commit);
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') commit(); });
      });

      card.querySelector('[data-act="local"]').onclick = () => {
        const o = commit();
        const saved = local || loadLocal();
        if (saved && saved.status === 'playing' && saved.moveCount > 0
          && !confirm('Start a new hot-seat game? Your unfinished one on this device will be replaced.')) return;
        local = GC.newGame(v.id, o);
        ui.undo = [];
        saveLocal();
        go('#/local');
      };

      card.querySelector('[data-act="online"]').onclick = async (e) => {
        const o = commit();
        const btn = e.currentTarget;
        const note = card.querySelector('.vc-note');
        btn.disabled = true;
        try {
          await post('api/create', { token: net.token, variant: v.id, options: o });
          go('#/play');
        } catch (err) {
          note.textContent = err.message.toLowerCase();
          note.classList.add('error');
          note.dataset.sticky = '1';
          setTimeout(() => { delete note.dataset.sticky; if (route === 'home') renderHome(); }, 4000);
        } finally {
          btn.disabled = false;
        }
      };

      refreshRules();
      ui.cards.set(v.id, card);
      list.appendChild(card);
    }
  }

  function loadOpts(id) {
    try {
      const all = JSON.parse(sget('localStorage', OPTS_KEY)) || {};
      return GC.normalizeOptions(id, all[id]);
    } catch (e) { return GC.normalizeOptions(id, {}); }
  }
  function saveOpts(id, o) {
    let all = {};
    try { all = JSON.parse(sget('localStorage', OPTS_KEY)) || {}; } catch (e) { /* ignore */ }
    all[id] = o;
    sset('localStorage', OPTS_KEY, JSON.stringify(all));
  }

  // ======================================================================
  // Game screen
  // ======================================================================
  const liveGame = () => (isLocal() ? local : (net.game || GC.newGame()));

  /** Signature of a history entry, to notice when the live history no longer matches the cache. */
  const sigOf = (h) => [h.color, h.san, h.from || '', h.to || '', h.promo || '', h.claim || ''].join(':');

  /** The position after the first k moves of `live`, rebuilt by replaying its history. */
  function stateAt(live, k) {
    const past = ui.past;
    const key = live.variant + JSON.stringify(live.options || {});
    if (past.key !== key) Object.assign(past, { key, sig: [], states: [GC.newGame(live.variant, live.options)] });
    let i = 0;
    while (i < k && i < past.sig.length && past.sig[i] === sigOf(live.history[i])) i++;
    past.sig.length = i;
    past.states.length = i + 1;
    for (; i < k; i++) {
      const res = GC.replayEntry(past.states[i], live.history[i]);
      if (!res.ok) return null;
      past.states.push(res.state);
      past.sig.push(sigOf(live.history[i]));
    }
    return past.states[k];
  }

  /** Show the position after k moves (null or the last move = live). */
  function setView(k) {
    const n = liveGame().history.length;
    const next = k === null || k >= n ? null : Math.max(0, k);
    if (next === ui.view) return;
    const forward = (next === null ? n : next) === (ui.view === null ? n : ui.view) + 1;
    clearSelection();
    ui.message = '';
    ui.view = next;
    renderGame(forward); // stepping forward one move animates it
    const cur = $('moves').querySelector('.viewing');
    if (cur) cur.scrollIntoView({ block: 'nearest' });
  }

  function renderGame(animate) {
    const live = liveGame();
    if (ui.view !== null && ui.view >= live.history.length) ui.view = null;
    game = ui.view === null ? live : stateAt(live, ui.view);
    if (!game) { ui.view = null; game = live; ui.message = 'Could not rebuild that position.'; }
    $('game').querySelector('.board-wrap').classList.toggle('viewing', ui.view !== null);
    const quantum = isQuantum(game);
    $('gravity-card').hidden = quantum;
    $('gravity-edge').hidden = quantum;
    $('quantum-card').hidden = !quantum;
    $('boards-card').hidden = !quantum;
    if (quantum) {
      renderTopbar(); // its chip shows the board count
      renderQuantumBoard();
      renderQuantumPanel();
    } else {
      $('q-popover').hidden = true;
      $('board').classList.remove('previewing');
      renderBoard();
      renderGravity(animate);
    }
    renderBars();
    renderStatus();
    renderMoves(live);
    renderButtons();
    if (animate && !quantum) animateLastMove(game.lastMove);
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
    const dir = game.gravity;
    const onScreen = screenDir(dir);
    $('gravity-arrow').textContent = ARROW[onScreen];
    $('gravity-edge').className = 'gravity-edge ' + onScreen;
    $('gravity-text').textContent = 'Pulling ' + GRAVITY_TEXT[dir];

    const every = game.flipEvery;
    const done = game.moveCount % every;
    const left = every - done;
    const verb = verbOf(game);
    const turning = variantOf(game).cycle.length > 2;
    const next = turning ? ` ${ARROW[screenDir(GC.nextGravity(game))]}` : '';
    $('flip-text').textContent = game.status !== 'playing'
      ? `${GRAVITY_SIDE[dir]} · ${optionsSummary(game)}`
      : `${GRAVITY_SIDE[dir]} · ` + (left === 1 ? `${verb}${next} after the next move!` : `${verb}${next} after ${left} more moves`);

    const meter = $('flip-meter');
    meter.innerHTML = '';
    if (every <= 14) {
      meter.className = 'flip-meter';
      for (let i = 0; i < every; i++) {
        const pip = document.createElement('div');
        pip.className = 'pip' + (i < done ? ' on' : i === done && game.status === 'playing' ? ' next' : '');
        meter.appendChild(pip);
      }
    } else {
      meter.className = 'flip-meter bar';
      const fill = document.createElement('div');
      fill.className = 'fill';
      fill.style.width = `${(done / every) * 100}%`;
      meter.appendChild(fill);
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
    tag.className = 'meta';
    if (!isLocal() && net.seats && net.game) {
      const seat = net.seats[color];
      if (net.you === color) tag.textContent = 'you';
      else if (!seat.taken) tag.textContent = 'waiting for player…';
      else if (!seat.online) { tag.textContent = 'offline'; tag.classList.add('off'); }
      else tag.textContent = net.you ? 'opponent' : 'player';
    }
    el.appendChild(tag);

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
    el.className = 'status';
    let text;
    if (ui.view !== null) {
      const n = liveGame().history.length;
      el.classList.add('viewing');
      el.textContent = ui.view === 0 ? `Start position · of ${plural(n, 'move')}` : `After move ${ui.view} of ${n}`;
      setHint();
      return;
    }
    if (!isLocal() && !net.loaded) text = net.unreachable ? 'Can’t reach the server' : 'Connecting…';
    else if (!isLocal() && !net.game) text = 'No game on this server yet';
    else if (game.status === 'over') {
      const why = game.reason === 'king captured' ? 'king captured' : game.reason === 'resignation' ? 'by resignation' : game.reason;
      if (!game.winner) text = `Draw: ${why}`;
      else if (!isLocal() && net.you) {
        const won = net.you === game.winner;
        text = won ? `You win: ${why}` : `You lose: ${why}`;
        el.classList.add(won ? 'win' : 'lose');
      } else {
        text = `${NAME[game.winner]} wins: ${why}`;
        el.classList.add('win');
      }
    } else if (isLocal()) text = `${NAME[game.turn]} to move`;
    else if (!net.you) text = `Watching · ${NAME[game.turn]} to move`;
    else if (!net.seats[GC.other(net.you)].taken) text = 'Waiting for your opponent';
    else if (net.you === game.turn) text = `Your move · ${NAME[net.you]}`;
    else text = `Opponent’s move · ${NAME[game.turn]}`;
    if (!isLocal() && net.loaded && !net.connected) text += ' · reconnecting…';
    el.textContent = text;
    setHint();
  }

  function setHint(html) {
    const el = $('hint');
    if (html) { el.innerHTML = html; return; }
    if (ui.message) { el.innerHTML = `<span class="error">${escapeHtml(ui.message)}</span>`; return; }
    if (ui.view !== null) {
      const h = liveGame().history[ui.view - 1];
      const what = h ? `${NAME[h.color]} played <strong>${escapeHtml(h.san)}</strong>. ` : '';
      el.innerHTML = `${what}You’re looking at the past: ← → step through moves, click any move, or press <strong>live</strong> to return.`;
      return;
    }
    if (!isLocal()) {
      if (!net.loaded) { el.textContent = net.unreachable ? 'Start it with npm start, or play on this device from the home screen.' : ''; return; }
      if (!net.game) { el.innerHTML = '<a href="#/">Pick a variant</a> to start one.'; return; }
      if (net.you && !net.seats[GC.other(net.you)].taken) {
        el.innerHTML = `Send your friend this link: <strong>${escapeHtml(shareLink())}</strong>
          <div class="inline-actions"><button data-copy>copy link</button></div>`;
        return;
      }
    }
    if (game.status === 'over') {
      el.innerHTML = isLocal() || net.you ? `Press <strong>${isLocal() ? 'restart' : 'rematch'}</strong> to play again.` : '';
      return;
    }
    if (isQuantum(game)) { el.innerHTML = quantumHint(); return; }
    if (canMove()) {
      el.textContent = ui.selected
        ? 'Hover a highlighted square to preview where gravity drops your piece.'
        : 'Click a piece, then a highlighted square.';
      return;
    }
    el.textContent = !net.you ? 'You’re watching this game.' : `Waiting for ${NAME[game.turn]} to move…`;
  }

  /** The moves list always shows the LIVE game; the entry being viewed is highlighted. */
  function renderMoves(live) {
    const ol = $('moves');
    ol.innerHTML = '';
    const n = live.history.length;
    const viewed = ui.view === null ? n : ui.view; // moves applied in what the board shows
    const nav = $('moves-nav');
    nav.querySelector('[data-nav="start"]').disabled = !n || viewed === 0;
    nav.querySelector('[data-nav="prev"]').disabled = !n || viewed === 0;
    nav.querySelector('[data-nav="next"]').disabled = ui.view === null;
    nav.querySelector('[data-nav="live"]').disabled = ui.view === null;
    nav.querySelector('[data-nav="live"]').classList.toggle('on', ui.view !== null);
    const mark = (li, k) => {
      li.dataset.k = k;
      if (ui.view !== null && k === viewed) li.classList.add('viewing');
    };
    if (n) {
      const start = document.createElement('li');
      start.className = 'start';
      start.innerHTML = '<span class="n">0.</span><span>start position</span>';
      mark(start, 0);
      ol.appendChild(start);
    }
    if (isQuantum(live)) {
      if (!n) ol.innerHTML = '<li class="empty">no moves yet</li>';
      live.history.forEach((h, i) => {
        const li = document.createElement('li');
        if (h.claim) li.classList.add('flip');
        li.innerHTML = `<span class="n">${h.n}.</span><span class="dot ${h.color}"></span><span>${escapeHtml(h.san)}</span><span class="fx">${escapeHtml(plural(h.boards, 'board'))}</span>`;
        mark(li, i + 1);
        ol.appendChild(li);
      });
      if (ui.view === null) ol.scrollTop = ol.scrollHeight;
      return;
    }
    if (!n) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = `no moves yet · gravity ${verbOf(live)} after move ${live.flipEvery}`;
      ol.appendChild(li);
      return;
    }
    for (const [i, h] of live.history.entries()) {
      const li = document.createElement('li');
      mark(li, i + 1);
      if (h.flipped) li.classList.add('flip');
      const fx = [];
      if (h.flipped) fx.push(variantOf(live).cycle.length > 2 ? `${ARROW[screenDir(h.gravityDir)]} turn` : '⇄ flip');
      if (h.gravity.length) fx.push('↯' + h.gravity.length);
      li.innerHTML = `<span class="n">${h.n}.</span><span class="dot ${h.color}"></span><span>${escapeHtml(h.san)}</span><span class="fx">${fx.join(' ')}</span>`;
      if (h.gravity.length) li.title = 'Gravity moved: ' + h.gravity.map((g) => `${g.from}→${g.to}`).join(', ');
      ol.appendChild(li);
    }
    if (ui.view === null) ol.scrollTop = ol.scrollHeight;
  }

  $('moves').addEventListener('click', (e) => {
    const li = e.target.closest('li[data-k]');
    if (li) setView(Number(li.dataset.k));
  });
  $('moves-nav').addEventListener('click', (e) => {
    const b = e.target.closest('[data-nav]');
    if (!b) return;
    const n = liveGame().history.length;
    const cur = ui.view === null ? n : ui.view;
    setView({ start: 0, prev: cur - 1, next: cur + 1, live: null }[b.dataset.nav]);
  });

  function renderButtons() {
    const hasGame = isLocal() || !!net.game;
    const seated = isLocal() || !!net.you;
    const playing = liveGame().status === 'playing';
    $('btn-resign').disabled = !hasGame || !seated || !playing;
    const btnNew = $('btn-new');
    btnNew.textContent = isLocal() ? 'Restart' : 'Rematch';
    btnNew.disabled = !hasGame || !seated || (!isLocal() && playing);
    btnNew.classList.toggle('primary', hasGame && seated && !playing);
    $('btn-rules').disabled = !hasGame;
    $('btn-undo').hidden = !isLocal();
    $('btn-undo').disabled = !ui.undo.length;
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
    if (rec.captured === 'K') parts.push('<strong>Captures the king: this wins!</strong>');
    else if (land !== to) parts.push(`Lands on <strong>${land}</strong> after gravity.`);
    else parts.push(`Stays on <strong>${land}</strong>.`);
    const others = rec.gravity.filter((g) => g.from !== rec.to).length;
    if (others) parts.push(`${plural(others, 'other piece')} will slide.`);
    if (rec.flipped) parts.push(`<strong>Gravity ${verbOf(game)} ${ARROW[screenDir(rec.gravityDir)]} on this move!</strong>`);
    setHint(parts.join(' '));
  }

  // ---------- input ----------
  function onSquareClick(name) {
    ui.message = '';
    if (isQuantum(game)) { onQuantumClick(name); return; }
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
    renderGame(false);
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
  }

  function openRules() {
    const g = isLocal() ? local : net.game;
    const v = g && GC.getVariant(g.variant);
    if (!v) return;
    $('rules-title').textContent = v.name;
    $('rules-list').innerHTML = v.rules(g.options || { flipEvery: g.flipEvery }).map((r) => `<li>${r}</li>`).join('');
    $('rules-tip').textContent = isQuantum(g)
      ? 'Tip: click a highlighted square, then hover an announcement to see the boards it leaves. Number keys pick an option; Esc cancels.'
      : 'Tip: hover a highlighted square to preview where your piece lands after gravity.';
    $('rules-modal').hidden = false;
  }

  function closeModals() {
    const promoOpen = !$('promo-modal').hidden;
    $('promo-modal').hidden = true;
    $('rules-modal').hidden = true;
    if (promoOpen) { clearSelection(); if (route !== 'home') renderGame(false); }
  }

  async function playMove(from, to, promo) {
    clearSelection();
    if (isLocal()) {
      const res = GC.applyMove(local, { from, to, promo });
      if (!res.ok) { ui.message = res.error; renderGame(false); return; }
      pushUndo();
      local = res.state;
      saveLocal();
      renderGame(true);
      return;
    }
    renderGame(false);
    try {
      await post('api/move', { token: net.token, from, to, promo });
    } catch (e) {
      ui.message = e.message;
      renderGame(false);
    }
  }

  $('board').addEventListener('click', (e) => {
    const sq = e.target.closest('.sq');
    if (sq) onSquareClick(sq.dataset.sq);
  });
  $('board').addEventListener('mouseover', (e) => {
    const sq = e.target.closest('.sq');
    if (!sq || route === 'home') return;
    if (isQuantum(game)) { if (!ui.q.dest) setHint(squareBreakdown(sq.dataset.sq)); return; }
    if (ui.selected) showPreview(sq.dataset.sq);
  });
  $('board').addEventListener('mouseleave', () => { clearPreview(); setHint(); });
  document.addEventListener('keydown', (e) => {
    if (route !== 'home' && isQuantum(game) && ui.q.dest && /^[1-9]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const opt = ui.q.options[Number(e.key) - 1];
      if (opt) { e.preventDefault(); playAnnouncement(opt); }
      return;
    }
    const typing = e.target.closest && e.target.closest('input, textarea, select');
    const modalOpen = !$('promo-modal').hidden || !$('rules-modal').hidden;
    if (route !== 'home' && !typing && !modalOpen && !e.ctrlKey && !e.metaKey && !e.altKey
      && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key) && !ui.q.dest) {
      const n = liveGame().history.length;
      const cur = ui.view === null ? n : ui.view;
      e.preventDefault();
      setView({ ArrowLeft: cur - 1, ArrowRight: cur + 1, Home: 0, End: null }[e.key]);
      return;
    }
    if (e.key !== 'Escape') return;
    closeModals();
    if (route !== 'home' && (ui.selected || ui.q.dest || ui.q.preview)) {
      if (ui.q.dest) Object.assign(ui.q, { dest: null, options: [], hover: null });
      else clearSelection();
      renderGame(false);
    }
  });
  document.querySelectorAll('.modal').forEach((m) => m.addEventListener('click', (e) => { if (e.target === m) closeModals(); }));
  $('rules-close').onclick = closeModals;

  $('hint').addEventListener('click', (e) => {
    const b = e.target.closest('[data-copy]');
    if (!b) return;
    const done = () => { b.textContent = 'copied'; setTimeout(() => { b.textContent = 'copy link'; }, 1600); };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(shareLink()).then(done, () => prompt('Copy this link:', shareLink()));
    else prompt('Copy this link:', shareLink());
  });

  $('btn-flip').onclick = () => { ui.flipped = !ui.flipped; renderGame(false); };
  /** Leave history browsing before acting on the game. */
  function toLive() { ui.view = null; game = liveGame(); }

  $('btn-undo').onclick = () => {
    if (!isLocal() || !ui.undo.length) return;
    toLive();
    local = ui.undo.pop();
    saveLocal();
    clearSelection();
    ui.message = '';
    renderGame(false);
  };
  function pushUndo() {
    ui.undo.push(local);
    if (ui.undo.length > 200) ui.undo.shift();
  }
  $('btn-rules').onclick = openRules;

  $('btn-resign').onclick = async () => {
    toLive();
    const who = isLocal() ? game.turn : net.you;
    if (!confirm(`Resign as ${NAME[who]}?`)) return;
    if (isLocal()) { pushUndo(); local = GC.resign(local, who); saveLocal(); clearSelection(); renderGame(false); return; }
    try { await post('api/resign', { token: net.token }); } catch (e) { ui.message = e.message; renderGame(false); }
  };

  $('btn-new').onclick = async () => {
    toLive();
    if (isLocal()) {
      if (local.status === 'playing' && local.moveCount > 0 && !confirm('Restart this game from the beginning?')) return;
      pushUndo();
      local = GC.newGame(local.variant, local.options);
      saveLocal();
      clearSelection();
      ui.message = '';
      renderGame(false);
      return;
    }
    try { await post('api/rematch', { token: net.token }); } catch (e) { ui.message = e.message; renderGame(false); }
  };

  // ======================================================================
  // Quantum chess screen
  // ======================================================================
  const pieceHtml = (letter, opacity) => {
    const c = letter === letter.toUpperCase() ? 'w' : 'b';
    const style = opacity !== undefined && opacity < 1 ? ` style="opacity:${(0.2 + 0.8 * opacity).toFixed(2)}"` : '';
    return `<span class="piece ${c}"${style}>${glyph(letter.toUpperCase())}</span>`;
  };
  const PIECE_NAME = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
  const pieceName = (l) => `${l === l.toUpperCase() ? 'White' : 'Black'} ${PIECE_NAME[l.toLowerCase()]}`;
  function percent(count, total) {
    const p = (count / total) * 100;
    if (p < 1) return '<1%';
    if (p > 99 && count < total) return '>99%';
    return `${Math.round(p)}%`;
  }

  /** Destinations for the current game state (cached: this walks every board). */
  function quantumDests() {
    if (ui.q.destsFor !== game.boards) {
      ui.q.dests = game.status === 'playing' ? QC.legalDestinations(game.boards) : new Set();
      ui.q.destsFor = game.boards;
    }
    return ui.q.dests;
  }
  const hoveredOption = () => (ui.q.hover !== null ? ui.q.options[ui.q.hover] : null);
  /** The boards the main board is currently drawing. */
  function shownBoards() {
    if (ui.q.preview) return [ui.q.preview];
    const h = hoveredOption();
    return h ? h.boards : game.boards;
  }

  function quantumSquare(info, total) {
    const { pieces } = info;
    if (!pieces.length) return '';
    if (pieces.length === 1) {
      const { piece, count } = pieces[0];
      if (count === total) return pieceHtml(piece);
      return pieceHtml(piece, count / total) + `<span class="q-badge">${percent(count, total)}</span>`;
    }
    const shown = pieces.length > 4 ? pieces.slice(0, 3) : pieces;
    const cells = shown.map(({ piece, count }) => `<span>${pieceHtml(piece, count / total)}<span class="q-pct">${percent(count, total)}</span></span>`);
    if (pieces.length > 4) cells.push(`<span class="q-more">+${pieces.length - 3}</span>`);
    return `<span class="q-mini">${cells.join('')}</span>`;
  }

  function renderQuantumBoard() {
    const boardEl = $('board');
    boardEl.classList.toggle('previewing', !!ui.q.preview);
    const bottom = bottomColor();
    const ov = QC.overlay(shownBoards());
    const dests = canMove() && !ui.q.preview ? quantumDests() : new Set();
    const h = hoveredOption();
    const lastTo = h ? h.to : game.lastMove && game.lastMove.to;
    const cells = [];
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const r = bottom === 'w' ? 7 - row : row;
        const f = bottom === 'w' ? col : 7 - col;
        const name = GC.sq(r, f);
        const cls = ['sq', (r + f) % 2 === 0 ? 'dark' : 'light'];
        if (dests.has(name)) cls.push('dest');
        if (name === ui.q.dest) cls.push('selected');
        else if (name === lastTo) cls.push('last-to');
        let html = quantumSquare(ov.squares[QC.sqIndex(name)], ov.total);
        if (col === 0) html += `<span class="coord rank">${r + 1}</span>`;
        if (row === 7) html += `<span class="coord file">${GC.FILES[f]}</span>`;
        cells.push(`<div class="${cls.join(' ')}" data-sq="${name}">${html}</div>`);
      }
    }
    boardEl.innerHTML = cells.join('');
    renderPopover();
  }

  function renderPopover() {
    const pop = $('q-popover');
    const dest = ui.q.dest;
    if (!dest || !ui.q.options.length) { pop.hidden = true; return; }
    const { x, y } = screenPos(dest);
    pop.style.left = x < 4 ? `${(x + 1) * 12.5}%` : '';
    pop.style.right = x < 4 ? '' : `${(8 - x) * 12.5}%`;
    pop.style.top = y < 4 ? `${y * 12.5}%` : '';
    pop.style.bottom = y < 4 ? '' : `${(7 - y) * 12.5}%`;
    const id = `${dest}|${game.moveCount}`;
    if (pop.dataset.for !== id) {
      pop.dataset.for = id;
      pop.innerHTML = `<div class="card-label">announce → ${dest}</div>` + ui.q.options.map((o, i) => `
        <button class="q-option" data-i="${i}">
          <kbd>${i + 1}</kbd>
          <span class="label">${escapeHtml(QC.flagLabel(o))} <span class="san">${escapeHtml(QC.notation(o))}</span></span>
          <span class="count">${escapeHtml(plural(o.boards.length, 'board'))}</span>
        </button>`).join('') + `<div class="meta">1–${ui.q.options.length} to play · esc to cancel</div>`;
    }
    pop.hidden = false;
  }

  $('q-popover').addEventListener('mouseover', (e) => {
    const b = e.target.closest('.q-option');
    const i = b ? Number(b.dataset.i) : null;
    if (i === ui.q.hover) return;
    ui.q.hover = i;
    renderQuantumBoard();
    renderQuantumPanel();
    setHint();
  });
  $('q-popover').addEventListener('mouseleave', () => {
    if (ui.q.hover === null) return;
    ui.q.hover = null;
    renderQuantumBoard();
    renderQuantumPanel();
    setHint();
  });
  $('q-popover').addEventListener('click', (e) => {
    const b = e.target.closest('.q-option');
    if (b) playAnnouncement(ui.q.options[Number(b.dataset.i)]);
  });

  function onQuantumClick(name) {
    if (ui.q.preview) { ui.q.preview = null; renderGame(false); return; }
    const dests = canMove() ? quantumDests() : new Set();
    if (dests.has(name) && name !== ui.q.dest) {
      ui.q.dest = name;
      ui.q.options = QC.optionsFor(game.boards, name);
    } else {
      Object.assign(ui.q, { dest: null, options: [] });
    }
    ui.q.hover = null;
    $('q-popover').dataset.for = '';
    renderGame(false);
  }

  const CLAIM_BUTTONS = [['stalemate', 'stalemate'], ['threefold', '3-fold'], ['fifty', '50-move']];

  function renderQuantumPanel() {
    const total = game.boards.length;
    $('q-count').textContent = plural(total, 'board');
    const h = hoveredOption();
    $('q-mode').textContent = ui.q.preview
      ? `previewing board #${game.boards.indexOf(ui.q.preview) + 1} · click it again or press esc`
      : h ? `preview after ${QC.notation(h)}: ${plural(h.boards.length, 'board')}`
      : total === 1 ? 'showing the only board' : 'all boards overlaid · % = share of boards';

    const claims = $('q-claims');
    claims.innerHTML = '';
    for (const [kind, label] of CLAIM_BUTTONS) {
      const n = game.status === 'playing' ? QC.claimBoards(game.boards, kind).length : 0;
      const b = document.createElement('button');
      b.innerHTML = `${label}${n ? ` <span class="n">${n.toLocaleString()}</span>` : ''}`;
      b.disabled = !n || !canMove();
      b.title = n
        ? `Claim ${QC.CLAIMS[kind].label}: collapse to the ${plural(n, 'board')} where it holds and draw`
        : `Claim ${QC.CLAIMS[kind].label}: no board allows it right now`;
      b.onclick = () => claimDraw(kind, n);
      claims.appendChild(b);
    }

    $('boards-note').textContent = `· ${total.toLocaleString()} · click to preview`;
    const flip = bottomColor() === 'b';
    const html = game.boards.slice(0, ui.q.thumbs).map((board, i) => {
      const b = QC.placement(board);
      const cells = [];
      for (let k = 0; k < 64; k++) {
        const idx = flip ? 63 - k : k;
        const dark = ((idx >> 3) + (idx & 7)) % 2 === 1;
        cells.push(`<span class="${dark ? 'd' : 'l'}">${b[idx] ? pieceHtml(b[idx]) : ''}</span>`);
      }
      const reps = QC.repetitions(board), clock = QC.fiftyClock(board);
      const extra = [reps > 1 ? `seen ${reps}×` : '', clock >= 20 ? `${Math.floor(clock / 2)}/50` : ''].filter(Boolean).join(' · ');
      return `<button class="thumb${board === ui.q.preview ? ' active' : ''}" data-i="${i}" title="Board #${i + 1}: position seen ${reps}× · ${clock} plies since a capture or pawn move">
        <span class="thumb-grid">${cells.join('')}</span><span class="thumb-label">#${i + 1}${extra ? ' · ' + extra : ''}</span></button>`;
    });
    if (total > ui.q.thumbs) html.push(`<button class="more">show more (${(total - ui.q.thumbs).toLocaleString()} hidden)</button>`);
    $('thumbs').innerHTML = html.join('');
  }

  $('thumbs').addEventListener('click', (e) => {
    if (e.target.closest('.more')) { ui.q.thumbs += 48; renderQuantumPanel(); return; }
    const t = e.target.closest('.thumb');
    if (!t) return;
    const board = game.boards[Number(t.dataset.i)];
    Object.assign(ui.q, { dest: null, options: [], hover: null, preview: ui.q.preview === board ? null : board });
    renderGame(false);
  });

  function squareBreakdown(name) {
    const ov = QC.overlay(shownBoards());
    const info = ov.squares[QC.sqIndex(name)];
    if (!info.pieces.length) return `<strong>${name}</strong> empty`;
    const parts = info.pieces.map((x) => `${pieceName(x.piece)} ${percent(x.count, ov.total)}`);
    if (info.empty) parts.push(`empty ${percent(info.empty, ov.total)}`);
    return `<strong>${name}</strong> ${escapeHtml(parts.join(' · '))}`;
  }

  function quantumHint() {
    const h = hoveredOption();
    if (h) {
      const parts = [`<strong>${escapeHtml(QC.notation(h))}</strong> leaves ${plural(h.boards.length, 'board')}.`];
      if (h.flag === 'checkmate') parts.push('<strong>Checkmate: this wins!</strong>');
      return parts.join(' ');
    }
    if (ui.message) return `<span class="error">${escapeHtml(ui.message)}</span>`;
    if (game.status === 'over') {
      return isLocal() || net.you ? `Press <strong>${isLocal() ? 'restart' : 'rematch'}</strong> to play again.` : '';
    }
    const check = game.lastMove && game.lastMove.flag === 'check'
      ? `<strong>Check!</strong> ${NAME[game.turn]} is in check on every board. ` : '';
    if (!canMove()) return check + (!net.you && !isLocal() ? 'You’re watching this game.' : `Waiting for ${NAME[game.turn]} to move…`);
    if (!quantumDests().size) return check + 'No legal move on any board: <strong>claim stalemate</strong>.';
    if (ui.q.dest) return check + 'Hover an announcement to see the boards it leaves, then click it.';
    return check + 'Click a highlighted square to announce a move there. Hover any square for its odds.';
  }

  async function playAnnouncement(opt) {
    const input = { to: opt.to, capture: opt.capture, flag: opt.flag };
    clearSelection();
    if (isLocal()) {
      const res = GC.applyMove(local, input);
      if (!res.ok) { ui.message = res.error; renderGame(false); return; }
      pushUndo();
      local = res.state;
      saveLocal();
      renderGame(false);
      return;
    }
    renderGame(false);
    try { await post('api/move', Object.assign({ token: net.token }, input)); }
    catch (e) { ui.message = e.message; renderGame(false); }
  }

  async function claimDraw(kind, n) {
    const c = QC.CLAIMS[kind];
    const total = game.boards.length;
    const msg = n < total
      ? `Claim ${c.label}? Only ${plural(n, 'board')} of ${total.toLocaleString()} qualify: the rest disappear and the game is drawn.`
      : `Claim ${c.label}? The game ends in a draw.`;
    if (!confirm(msg)) return;
    clearSelection();
    if (isLocal()) {
      const res = GC.claim(local, kind);
      if (!res.ok) { ui.message = res.error; renderGame(false); return; }
      pushUndo();
      local = res.state;
      saveLocal();
      renderGame(false);
      return;
    }
    try { await post('api/claim', { token: net.token, kind }); }
    catch (e) { ui.message = e.message; renderGame(false); }
  }

  // ======================================================================
  // Local (hot-seat) persistence
  // ======================================================================
  function saveLocal() { sset('localStorage', LOCAL_KEY, JSON.stringify(local)); }
  function loadLocal() {
    try {
      const g = JSON.parse(sget('localStorage', LOCAL_KEY));
      const boardsOk = g && (isQuantum(g) ? Array.isArray(g.boards) && g.boards.length > 0 : Array.isArray(g.board) && g.board.length === 8);
      if (boardsOk && g.turn && GC.getVariant(g.variant)) {
        if (typeof g.gravity === 'number') g.gravity = g.gravity > 0 ? 'h' : 'a'; // saved before directions were named
        return g;
      }
    } catch (e) { /* ignore */ }
    return null;
  }

  // ======================================================================
  // Online
  // ======================================================================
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

  async function maybeJoin() {
    if (route !== 'online' || !net.loaded || net.joinTried || !net.game || net.you) return;
    net.joinTried = true;
    try { await post('api/join', { token: net.token }); }
    catch (e) { ui.message = e.message; if (route === 'online') renderGame(false); }
  }

  function onSnapshot(msg) {
    const prev = net.game;
    const sameGame = net.loaded && msg.gameNo === net.gameNo;
    const isNextMove = !!(sameGame && prev && msg.game && msg.game.history.length === prev.history.length + 1);
    const changed = !sameGame || !prev || !msg.game
      || msg.game.history.length !== prev.history.length || msg.game.status !== prev.status;
    const youChanged = msg.you !== net.you;
    Object.assign(net, { you: msg.you, seats: msg.seats, gameNo: msg.gameNo, game: msg.game, loaded: true, unreachable: false });

    if (route === 'online') {
      if (!sameGame) ui.view = null; // a new game or rematch: browsing the old one makes no sense
      if (changed || youChanged) { clearSelection(); ui.message = ''; }
      if (changed || youChanged || !ui.selected) renderAll(isNextMove && ui.view === null);
      else { renderTopbar(); renderBars(); renderStatus(); renderButtons(); }
      maybeJoin();
    } else if (route === 'home') {
      renderTopbar();
      renderHome();
    }
  }

  function startOnline() {
    net.token = sget('sessionStorage', TOKEN_KEY);
    if (!net.token) {
      net.token = randomToken();
      sset('sessionStorage', TOKEN_KEY, net.token);
    }
    const es = new EventSource('api/events?token=' + encodeURIComponent(net.token));
    es.onopen = () => {
      net.connected = true;
      net.unreachable = false;
      if (net.you) post('api/join', { token: net.token }).catch(() => {}); // re-claim seat after reconnects
      renderTopbar();
    };
    es.onmessage = (e) => onSnapshot(JSON.parse(e.data));
    es.onerror = () => {
      net.connected = false;
      if (!net.loaded) net.unreachable = true;
      renderAll(false);
    };
  }

  // ---------- boot ----------
  if (!FILE) startOnline();
  onRoute();
})();
