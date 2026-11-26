#!/usr/bin/env node
/*
 * Chess Variants — tiny multiplayer server. Zero npm dependencies (Node >= 18).
 *
 *   node server.js            -> http://localhost:3000
 *   PORT=8080 node server.js  -> custom port
 *
 * Holds ONE game in memory. Someone picks a variant on the home screen
 * (POST /api/create) and sits as White; the next player to join is Black;
 * anyone else spectates. Moves are validated server-side with
 * the same engine the browser uses (public/game.js). Updates are pushed with
 * Server-Sent Events, so it works through Codespaces / tunnels / proxies.
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const GC = require('./public/game.js');

const PORT = process.env.PORT !== undefined ? Number(process.env.PORT) : 3000;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const SEAT_TIMEOUT_MS = 15000; // a seat whose player is offline this long can be taken

let game = null;   // created from the home screen via POST /api/create
let gameNo = 0;
const seats = { w: null, b: null }; // { token, lastSeen }
const clients = new Set();           // { res, token }

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
};

const validToken = (t) => typeof t === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(t);
const colorOf = (token) => (seats.w && seats.w.token === token ? 'w' : seats.b && seats.b.token === token ? 'b' : null);
const isOnline = (token) => [...clients].some((c) => c.token === token);

function seatInfo(c) {
  const s = seats[c];
  return { taken: !!s, online: !!s && isOnline(s.token) };
}

function snapshot(token) {
  return {
    game,
    gameNo,
    you: colorOf(token),
    seats: { w: seatInfo('w'), b: seatInfo('b') },
    spectators: [...clients].filter((c) => !colorOf(c.token)).length,
  };
}

function broadcast() {
  for (const c of clients) c.res.write(`data: ${JSON.stringify(snapshot(c.token))}\n\n`);
}

function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 10000) { reject(new Error('too large')); req.destroy(); }
    });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

function seatFree(c) {
  const s = seats[c];
  if (!s) return true;
  return !isOnline(s.token) && Date.now() - s.lastSeen > SEAT_TIMEOUT_MS;
}

// A game that has started and still has a player around must not be replaced.
function gameLocked() {
  if (!game || game.status !== 'playing' || game.moveCount === 0) return false;
  return !(seatFree('w') && seatFree('b'));
}

function join(token) {
  const mine = colorOf(token);
  if (mine) { seats[mine].lastSeen = Date.now(); return mine; }
  for (const c of ['w', 'b']) {
    if (seatFree(c)) {
      seats[c] = { token, lastSeen: Date.now() };
      return c;
    }
  }
  return null; // spectator
}

const api = {
  // Start a game of a variant with options. The creator sits as White.
  async 'POST /api/create'(body) {
    if (!validToken(body.token)) return [400, { error: 'Bad token.' }];
    if (!GC.getVariant(body.variant)) return [400, { error: 'Unknown variant.' }];
    if (gameLocked()) return [409, { error: 'A game is already being played on this server. Join or watch it instead.' }];
    game = GC.newGame(body.variant, body.options);
    gameNo += 1;
    seats.w = { token: body.token, lastSeen: Date.now() };
    seats.b = null;
    broadcast();
    return [200, { color: 'w' }];
  },

  async 'POST /api/join'(body) {
    if (!validToken(body.token)) return [400, { error: 'Bad token.' }];
    if (!game) return [409, { error: 'No game has been started on this server yet.' }];
    const color = join(body.token);
    broadcast();
    return [200, { color }];
  },

  async 'POST /api/move'(body) {
    if (!game) return [409, { error: 'No game in progress.' }];
    const color = colorOf(body.token);
    if (!color) return [403, { error: 'You are spectating.' }];
    if (game.turn !== color) return [409, { error: 'Not your turn.' }];
    // Gravity variants send {from, to, promo}; quantum sends {to, capture, flag}.
    const res = GC.applyMove(game, { from: body.from, to: body.to, promo: body.promo, capture: body.capture, flag: body.flag });
    if (!res.ok) return [400, { error: res.error }];
    game = res.state;
    broadcast();
    return [200, { ok: true }];
  },

  // Quantum chess draw claims: {kind: 'stalemate' | 'threefold' | 'fifty'}.
  async 'POST /api/claim'(body) {
    if (!game) return [409, { error: 'No game in progress.' }];
    const color = colorOf(body.token);
    if (!color) return [403, { error: 'You are spectating.' }];
    if (game.turn !== color) return [409, { error: 'Not your turn.' }];
    const res = GC.claim(game, body.kind);
    if (!res.ok) return [400, { error: res.error }];
    game = res.state;
    broadcast();
    return [200, { ok: true }];
  },

  async 'POST /api/resign'(body) {
    if (!game) return [409, { error: 'No game in progress.' }];
    const color = colorOf(body.token);
    if (!color) return [403, { error: 'You are spectating.' }];
    game = GC.resign(game, color);
    broadcast();
    return [200, { ok: true }];
  },

  // Same variant and options again; players swap colours.
  async 'POST /api/rematch'(body) {
    if (!game) return [409, { error: 'No game to rematch.' }];
    const color = colorOf(body.token);
    if (!color) return [403, { error: 'You are spectating.' }];
    if (game.status !== 'over') return [409, { error: 'Finish or resign the current game first.' }];
    const w = seats.w; seats.w = seats.b; seats.b = w;
    game = GC.newGame(game.variant, game.options);
    gameNo += 1;
    broadcast();
    return [200, { ok: true }];
  },
};

function serveEvents(req, res, url) {
  const token = url.searchParams.get('token') || '';
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 2000\n\n');
  const client = { res, token };
  clients.add(client);
  broadcast(); // everyone sees the new online status
  const ping = setInterval(() => {
    res.write(': ping\n\n');
    const c = colorOf(token);
    if (c) seats[c].lastSeen = Date.now();
  }, 15000);
  req.on('close', () => {
    clearInterval(ping);
    clients.delete(client);
    const c = colorOf(token);
    if (c) seats[c].lastSeen = Date.now();
    broadcast();
  });
}

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'GET' && url.pathname === '/api/events') return serveEvents(req, res, url);
    if (req.method === 'GET' && url.pathname === '/api/state') return send(res, 200, snapshot(url.searchParams.get('token')));
    const handler = api[`${req.method} ${url.pathname}`];
    if (handler) {
      const body = await readJson(req);
      const [code, payload] = await handler(body);
      return send(res, code, payload);
    }
    if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res, url);
    send(res, 404, { error: 'Not found' });
  } catch (e) {
    send(res, 400, { error: 'Bad request' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Chess Variants running on http://localhost:${server.address().port}`);
  console.log('Pick a variant and press "play online", then send the /#/play link to your friend.');
});
