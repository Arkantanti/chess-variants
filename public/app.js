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
  const GLYPH = { K: '♚', Q: '♛', R: '♜', B: '♝', N: '♞', P: '♟' };
  const VS = '︎'; // force text (not emoji) rendering
  const NAME = { w: 'White', b: 'Black' };
  const $ = (id) => document.getElementById(id);

  const FILE = location.protocol === 'file:';
  const LOCAL_KEY = 'chess-variants-local-game';
  const OPTS_KEY = 'chess-variants-options';
  const TOKEN_KEY = 'chess-variants-token';

  const ui = { selected: null, moves: [], flipped: false, message: '', cards: new Map() };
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
  const optionsSummary = (g) => `${verbOf(g)} every ${plural(g.flipEvery, 'move')}`;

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
  const canMove = () => !!game && game.status === 'playing' && (isLocal() || (net.game && net.you === game.turn));
  function clearSelection() { ui.selected = null; ui.moves = []; }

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
      const art = ART.map((p) => `<span>${p ? `<span class="piece ${p[0]}">${glyph(p[1])}</span>` : ''}</span>`).join('');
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
        <div class="vc-art" aria-hidden="true"><div class="vc-rank">${art}</div>${vcArrows(v)}</div>
        <p class="vc-blurb">${escapeHtml(v.blurb)}</p>
        <details class="vc-rules"><summary>rules</summary><ul class="rules-list"></ul></details>
        <div class="vc-options">${fields}</div>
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
  function renderGame(animate) {
    game = isLocal() ? local : (net.game || GC.newGame());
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
    if (canMove()) {
      el.textContent = ui.selected
        ? 'Hover a highlighted square to preview where gravity drops your piece.'
        : 'Click a piece, then a highlighted square.';
      return;
    }
    el.textContent = !net.you ? 'You’re watching this game.' : `Waiting for ${NAME[game.turn]} to move…`;
  }

  function renderMoves() {
    const ol = $('moves');
    ol.innerHTML = '';
    if (!game.history.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = `no moves yet · gravity ${verbOf(game)} after move ${game.flipEvery}`;
      ol.appendChild(li);
      return;
    }
    for (const h of game.history) {
      const li = document.createElement('li');
      if (h.flipped) li.classList.add('flip');
      const fx = [];
      if (h.flipped) fx.push(variantOf(game).cycle.length > 2 ? `${ARROW[screenDir(h.gravityDir)]} turn` : '⇄ flip');
      if (h.gravity.length) fx.push('↯' + h.gravity.length);
      li.innerHTML = `<span class="n">${h.n}.</span><span class="dot ${h.color}"></span><span>${escapeHtml(h.san)}</span><span class="fx">${fx.join(' ')}</span>`;
      if (h.gravity.length) li.title = 'Gravity moved: ' + h.gravity.map((g) => `${g.from}→${g.to}`).join(', ');
      ol.appendChild(li);
    }
    ol.scrollTop = ol.scrollHeight;
  }

  function renderButtons() {
    const hasGame = isLocal() || !!net.game;
    const seated = isLocal() || !!net.you;
    const playing = game.status === 'playing';
    $('btn-resign').disabled = !hasGame || !seated || !playing;
    const btnNew = $('btn-new');
    btnNew.textContent = isLocal() ? 'Restart' : 'Rematch';
    btnNew.disabled = !hasGame || !seated || (!isLocal() && playing);
    btnNew.classList.toggle('primary', hasGame && seated && !playing);
    $('btn-rules').disabled = !hasGame;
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
    if (sq && ui.selected) showPreview(sq.dataset.sq);
  });
  $('board').addEventListener('mouseleave', () => { clearPreview(); setHint(); });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    closeModals();
    if (route !== 'home' && ui.selected) { clearSelection(); renderGame(false); }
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
  $('btn-rules').onclick = openRules;

  $('btn-resign').onclick = async () => {
    const who = isLocal() ? game.turn : net.you;
    if (!confirm(`Resign as ${NAME[who]}?`)) return;
    if (isLocal()) { local = GC.resign(local, who); saveLocal(); clearSelection(); renderGame(false); return; }
    try { await post('api/resign', { token: net.token }); } catch (e) { ui.message = e.message; renderGame(false); }
  };

  $('btn-new').onclick = async () => {
    if (isLocal()) {
      if (local.status === 'playing' && local.moveCount > 0 && !confirm('Restart this game from the beginning?')) return;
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
  // Local (hot-seat) persistence
  // ======================================================================
  function saveLocal() { sset('localStorage', LOCAL_KEY, JSON.stringify(local)); }
  function loadLocal() {
    try {
      const g = JSON.parse(sget('localStorage', LOCAL_KEY));
      if (g && Array.isArray(g.board) && g.board.length === 8 && g.turn && GC.getVariant(g.variant)) {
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
      if (changed || youChanged) { clearSelection(); ui.message = ''; }
      if (changed || youChanged || !ui.selected) renderAll(isNextMove);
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
