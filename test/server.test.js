'use strict';
// Starts the real server on a random port and plays a couple of moves over HTTP.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

function startServer() {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
      env: { ...process.env, PORT: '0', HOST: '127.0.0.1' },
    });
    proc.stdout.on('data', (d) => {
      const m = String(d).match(/localhost:(\d+)/);
      if (m) resolve({ proc, base: `http://127.0.0.1:${m[1]}` });
    });
    proc.on('error', reject);
    setTimeout(() => reject(new Error('server did not start')), 5000);
  });
}

test('two players join, move, and a spectator cannot move', async () => {
  const { proc, base } = await startServer();
  try {
    const post = async (p, body) => {
      const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return { status: r.status, data: await r.json() };
    };
    const white = 'whitetoken123', black = 'blacktoken456', spec = 'spectator789';
    assert.equal((await post('/api/join', { token: black })).status, 409, 'no game yet');
    assert.equal((await post('/api/create', { token: white, variant: 'nope' })).status, 400);
    const created = await post('/api/create', { token: white, variant: 'gravity-sideways-flip', options: { flipEvery: 3 } });
    assert.equal(created.data.color, 'w');
    assert.equal((await post('/api/join', { token: black })).data.color, 'b');
    assert.equal((await post('/api/join', { token: spec })).data.color, null);

    assert.equal((await post('/api/move', { token: black, from: 'e7', to: 'e5' })).status, 409);
    assert.equal((await post('/api/move', { token: white, from: 'e2', to: 'e4' })).status, 200);
    assert.equal((await post('/api/move', { token: spec, from: 'e7', to: 'e5' })).status, 403);
    assert.equal((await post('/api/move', { token: black, from: 'e7', to: 'e5' })).status, 200);

    const state = await (await fetch(`${base}/api/state?token=${white}`)).json();
    assert.equal(state.you, 'w');
    assert.equal(state.game.moveCount, 2);
    assert.equal(state.game.flipEvery, 3);

    // a started game with players around can't be replaced; rematch needs a finished game
    assert.equal((await post('/api/create', { token: spec, variant: 'gravity-sideways-flip' })).status, 409);
    assert.equal((await post('/api/rematch', { token: white })).status, 409);
    assert.equal((await post('/api/resign', { token: black })).status, 200);
    assert.equal((await post('/api/rematch', { token: white })).status, 200);
    const after = await (await fetch(`${base}/api/state?token=${white}`)).json();
    assert.equal(after.you, 'b', 'colours swap on rematch');
    assert.equal(after.game.flipEvery, 3, 'rematch keeps options');
    assert.equal(after.game.moveCount, 0);

    const page = await fetch(base + '/');
    assert.equal(page.status, 200);
    assert.equal((await fetch(base + '/../server.js')).status !== 200, true);
  } finally {
    proc.kill();
  }
});

test('quantum chess over HTTP: announcements, illegal claims, checkmate', async () => {
  const { proc, base } = await startServer();
  try {
    const post = async (p, body) => {
      const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return { status: r.status, data: await r.json() };
    };
    const white = 'qwhitetoken1', black = 'qblacktoken2';
    assert.equal((await post('/api/create', { token: white, variant: 'quantum' })).status, 200);
    assert.equal((await post('/api/join', { token: black })).data.color, 'b');
    const say = (token, to, flag = 'quiet', capture = false) => post('/api/move', { token, to, flag, capture });

    assert.equal((await say(white, 'f3')).status, 200);
    let state = await (await fetch(`${base}/api/state?token=${white}`)).json();
    assert.equal(state.game.boards.length, 2, 'pawn and knight boards');
    assert.equal((await post('/api/claim', { token: black, kind: 'threefold' })).status, 400);
    assert.equal((await post('/api/claim', { token: white, kind: 'stalemate' })).status, 409, 'not your turn');
    assert.equal((await say(black, 'e5')).status, 200);
    assert.equal((await say(white, 'e4', 'check')).status, 400, 'matches no board');
    assert.equal((await say(white, 'g4')).status, 200);
    assert.equal((await say(black, 'h4', 'checkmate')).status, 200);
    state = await (await fetch(`${base}/api/state?token=${white}`)).json();
    assert.equal(state.game.status, 'over');
    assert.equal(state.game.winner, 'b');
    assert.equal((await post('/api/rematch', { token: white })).status, 200);
    state = await (await fetch(`${base}/api/state?token=${white}`)).json();
    assert.equal(state.game.variant, 'quantum');
    assert.equal(state.game.boards.length, 1);
  } finally {
    proc.kill();
  }
});
