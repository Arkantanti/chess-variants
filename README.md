# Gravity Chess ♞↯

Chess where the board has **sideways gravity** — and it flips every 7 moves.

- Normal chess moves, castling, en passant and promotion.
- **After every move, gravity is applied:** every piece **except pawns** (both colours) slides along its rank until it hits another piece or the board edge. Pawns don't fall and act as walls.
- Gravity **starts pulling toward the h-file** (kingside — "to the right" from White's seat, toward the king).
- **Every 7 moves it flips** (one move = one player's turn). The flipped gravity is applied right after the 7th, 14th, 21st… move.
- **No check, no checkmate.** You may leave your king attacked. You **win by capturing the enemy king**.
- A king or rook that gravity has moved loses its castling right. You still can't castle out of or through an attacked square.
- If the side to move has no moves at all, it's a draw.

The UI previews where your piece will land (hover a highlighted square), shows the gravity direction, and counts down to the next flip.

**No dependencies.** Plain HTML/CSS/JS in the browser plus a small Node server (Node 18+). No `npm install` needed.

---

## Play on one computer (hot-seat)

Either:

- Open `public/index.html` directly in a browser (double-click it), **or**
- Run the server and open <http://localhost:3000/?local>

## Play online with a friend

```bash
npm start            # same as: node server.js   (default port 3000, override with PORT=xxxx)
```

The server holds **one game**. The **first browser** to open the page is **White**, the **second is Black**, anyone after that spectates. When a game ends, **Rematch** starts a new game with colours swapped. Restarting the server resets everything.

Your seat is remembered per browser tab (reloading is fine). If a player closes their tab, their seat frees up after ~15 s and the next visitor takes it.

The host and the friend both need to reach the server, so pick one of these:

### Option A — GitHub Codespaces (easiest, nothing to install)

1. On the GitHub repo page: **Code → Codespaces → Create codespace on main**.
2. In the codespace terminal:
   ```bash
   npm start
   ```
3. Open the **Ports** tab, right-click port **3000** → **Port Visibility → Public**.
   (Or in the terminal: `gh codespace ports visibility 3000:public -c $CODESPACE_NAME`)
4. Copy the forwarded address (looks like `https://<name>-3000.app.github.dev`), open it yourself and send it to your friend.
5. When you're done, stop the codespace (it bills/consumes free hours while running).

> If the friend sees a GitHub sign-in page, the port is still *Private* — redo step 3.

### Option B — host from your own computer with a tunnel

```bash
npm start
# in a second terminal, one of:
cloudflared tunnel --url http://localhost:3000     # prints https://<random>.trycloudflare.com
ngrok http 3000                                    # prints https://<random>.ngrok-free.app
```

Send the printed `https://…` URL to your friend. (Same Wi-Fi? Just use `http://<your-LAN-IP>:3000`.)

### Option C — any Node host

Anything that runs `node server.js` and sets `PORT` works (Render, Railway, Fly.io, a VPS…). Start command: `npm start`. It's a single long-lived process with in-memory state, so run exactly **one** instance.

---

## Project layout

```
public/game.js      Rules engine (pure functions). Used by BOTH the browser and the server.
public/app.js       Browser UI: board rendering, clicks, hover preview, animations, online/local modes.
public/index.html   Page markup + rules text.
public/style.css    Styles.
server.js           Zero-dependency HTTP server: static files + JSON API + Server-Sent Events.
test/               node:test suites (engine rules + server API smoke test).
.devcontainer/      Codespaces config (Node 20, forwards port 3000).
```

### Server API (all JSON)

| Method | Path | Body | Notes |
|---|---|---|---|
| POST | `/api/join` | `{token}` | Claims a seat. Returns `{color: "w"\|"b"\|null}` (`null` = spectator). |
| GET | `/api/events?token=` | — | SSE stream; each message is the full snapshot `{game, gameNo, you, seats, spectators}`. |
| GET | `/api/state?token=` | — | Same snapshot, one-shot. |
| POST | `/api/move` | `{token, from, to, promo?}` | e.g. `{"from":"e2","to":"e4"}`; `promo` is `Q`/`R`/`B`/`N`. Validated server-side. |
| POST | `/api/resign` | `{token}` | |
| POST | `/api/newgame` | `{token}` | Only when the game is over (or no moves yet). Swaps colours. |

The `token` is a random string each browser tab generates (stored in `sessionStorage`).

---

## Notes for an AI coding agent

You've been handed this repo so two people can play one game. Do this:

1. **Requirements:** Node ≥ 18. Nothing to install — there are no dependencies. Do **not** add a framework or bundler.
2. **Verify:** `npm test` → all tests must pass (engine rules + a server smoke test that spawns `server.js` on a random port).
3. **Run:** `npm start` (port 3000, or `PORT=xxxx npm start`). It binds `0.0.0.0` (override with `HOST`). Keep it running in the foreground or as a background process — the game state lives in memory, so restarting it resets the game.
4. **Expose it publicly** so the second player can connect:
   - In **GitHub Codespaces**: run `gh codespace ports visibility 3000:public -c $CODESPACE_NAME` (or tell the user to set port 3000 to *Public* in the Ports tab). The URL is `https://$CODESPACE_NAME-3000.$GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN`.
   - On a local machine: use `cloudflared tunnel --url http://localhost:3000` or `ngrok http 3000` if one is installed (ask the user before installing anything).
5. **Give both players the same URL.** First to open it = White, second = Black.
6. **Quick health check:** `curl -s localhost:3000/api/state | head -c 200` should print JSON containing `"turn":"w"`.

Rules live in exactly one place — `public/game.js` — and the server re-validates every move with it. If the players want to tweak a rule (e.g. flip every N moves), change it there: `FLIP_EVERY` at the top, or the logic in `applyMove` / `applyGravity`, then add a test in `test/engine.test.js`.

Interpretation decisions already made (change only if the players ask):
- Gravity is applied after **every** move, including the move that flips it (the flip happens on moves 7, 14, 21… and the new direction is applied immediately).
- Pawns are walls; nothing is captured by falling — pieces just stop against the first piece in the way.
- On the move that captures a king the game ends immediately (no gravity applied).
- Castling: king and rook must never have moved (a gravity slide counts as moving); can't castle out of or through attacked squares.
- No 50-move / threefold-repetition rules.
