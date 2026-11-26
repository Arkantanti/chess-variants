# Chess Variants ♞↯

Chess with a twist. Pick a variant on the home screen, tune its options, and play on one device or online with a friend.

## Variants

### Gravity sideways flip · `gravity`

- Normal chess moves, castling, en passant and promotion.
- **After every move, gravity is applied:** every piece **except pawns** (both colours) slides along its rank until it hits another piece or the board edge. Pawns don't fall and act as walls.
- Gravity **starts pulling toward the h-file** (kingside — "to the right" from White's seat, toward the king).
- **Every N moves it flips** (one move = one player's turn; **N is chosen on the home screen, default 7**, range 1–99). The flipped gravity is applied right after move N, 2N, 3N…
- **No check, no checkmate.** You may leave your king attacked. You **win by capturing the enemy king**.
- A king or rook that gravity has moved loses its castling right. You still can't castle out of or through an attacked square.
- If the side to move has no moves at all, it's a draw.

### Gravity rotating · `gravity`

Same rules as *Gravity sideways flip*, except gravity doesn't just flip — it **turns**:

- Gravity starts pulling **right** (toward the h-file, from White's seat).
- **Every N moves it turns to the next direction: right → up → left → down**, then repeats (N chosen on the home screen, default 7, range 1–99). Up = toward rank 8 (Black's side), down = toward rank 1.
- With vertical gravity, non-pawn pieces fall along their **file** until they hit another piece or the edge. Pawns still never fall and act as walls, so a piece can drop deep into enemy territory once a pawn moves out of its way.

### Quantum chess · `quantum`

Ported from a standalone React prototype into this zero-dependency app (own move generator, no chess.js).

- The game is a **set of ordinary chess boards**, all with the same side to move. It starts as one board. Everyone sees every board; nothing is random or hidden.
- On your turn you announce only the **destination square**, **capture or not** (en passant counts) and exactly one of **quiet / check / checkmate**. Castling is announced by the king's destination.
- On every board, **every** legal move that matches exactly makes a new board: boards split when several pieces match and vanish when none do. The announcement must match on at least one board. A promoting pawn becomes all four pieces, one board each.
- Identical boards merge; all boards count equally (the % on a piece is its share of boards).
- A valid **checkmate** announcement wins.
- **Draw claims** (instead of moving) collapse the set to the boards where the claim holds and draw if at least one exists, even when it fails on other boards:
  - **stalemate**: no legal move and not in check (your only option if you have no move on any board);
  - **threefold repetition**: the current position has occurred 3 times on that board;
  - **50-move rule**: 100 plies on that board without a capture or pawn move.
- Each board carries its own claim history, so the same position reached by different routes stays several boards until a capture or pawn move resets the history.

The board shows all boards overlaid (faded pieces with %, a 2×2 grid when several pieces are possible; hover a square for the breakdown). Click a highlighted square to get the announcement menu, hover an option to preview what it leaves, click it or press its number. Thumbnails list every board (with repetition count and 50-move progress); click one to preview it.

Hot-seat games on every variant have an **undo** button.

**Browse past positions (every variant, hot-seat and online):** click any move in the moves list (or *start position*) to see the board as it was right after it, or step with the ⏮ ◀ ▶ buttons / ← → Home End keys. While you're looking at the past the board is read-only; **live** (or End) returns to the current position. Past positions are rebuilt by replaying the move history (`GC.replayEntry`), so nothing extra is stored or sent.

The UI previews where your piece will land (hover a highlighted square), shows the gravity direction, and counts down to the next flip.

**No dependencies.** Plain HTML/CSS/JS in the browser plus a small Node server (Node 18+). No `npm install` needed.

---

## Play on one computer (hot-seat)

Either:

- Open `public/index.html` directly in a browser (double-click it), **or**
- Run the server and open <http://localhost:3000>

Then pick a variant and press **play on this device**. An unfinished hot-seat game is offered under *on this device* when you come back.

## Play online with a friend

```bash
npm start            # same as: node server.js   (default port 3000, override with PORT=xxxx)
```

The server holds **one game at a time**:

1. The host opens the site, picks a variant + options and presses **play online**. The host plays **White**.
2. The game screen shows a link (`…/#/play`) with a **copy link** button. Send it to your friend — opening it seats them as **Black** straight away. (Opening the plain home page also works: the game shows up under *on this server* with a **join as black** button.)
3. Anyone else who opens it watches. When a game ends, **Rematch** replays the same variant and options with colours swapped. To change variant or options, go back to the home screen and start a new game.

A started game can't be replaced from the home screen while one of its players is still connected. Restarting the server resets everything.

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
public/game.js      Gravity rules engine + VARIANTS registry (pure functions). Used by BOTH the browser and the server.
                    newGame / applyMove / claim / resign dispatch quantum games to quantum.js.
public/quantum.js   Quantum chess engine: legal move generator, announcements, board sets, draw claims.
public/app.js       Browser UI: home/variant menu, board, hover preview, animations, online/local modes.
                    Routes: #/ home · #/play online game · #/local hot-seat game.
public/index.html   Page markup + rules text.
public/style.css    Styles.
server.js           Zero-dependency HTTP server: static files + JSON API + Server-Sent Events.
test/               node:test suites (engine rules + server API smoke test).
.devcontainer/      Codespaces config (Node 20, forwards port 3000).
```

### Server API (all JSON)

| Method | Path | Body | Notes |
|---|---|---|---|
| POST | `/api/create` | `{token, variant, options}` | Starts a game, creator sits as White. e.g. `{"variant":"gravity-sideways-flip","options":{"flipEvery":7}}`. 409 if a started game still has a player connected. |
| POST | `/api/join` | `{token}` | Claims a free seat. Returns `{color: "w"\|"b"\|null}` (`null` = spectator). 409 if no game exists. |
| GET | `/api/events?token=` | — | SSE stream; each message is the full snapshot `{game, gameNo, you, seats, spectators}` (`game` is `null` until one is created). |
| GET | `/api/state?token=` | — | Same snapshot, one-shot. |
| POST | `/api/move` | `{token, from, to, promo?}` | e.g. `{"from":"e2","to":"e4"}`; `promo` is `Q`/`R`/`B`/`N`. Validated server-side. Quantum chess sends `{token, to, capture, flag}` instead, e.g. `{"to":"h4","capture":false,"flag":"checkmate"}`. |
| POST | `/api/claim` | `{token, kind}` | Quantum chess draw claim: `stalemate`, `threefold` or `fifty`. |
| POST | `/api/resign` | `{token}` | |
| POST | `/api/rematch` | `{token}` | Only when the game is over. Same variant + options, colours swap. |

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
5. **Start the game:** one player opens the URL, picks the variant and options, presses **play online** (they become White) and sends the `…/#/play` link to the other player (who becomes Black). To do it headlessly: `curl -s -XPOST localhost:3000/api/create -H 'Content-Type: application/json' -d '{"token":"agent-setup-0001","variant":"gravity-sideways-flip","options":{"flipEvery":7}}'` — then *both* players can join via `/#/play` (White's seat frees up ~15 s after creation because the agent never connects).
6. **Quick health check:** `curl -s localhost:3000/api/state | head -c 200` should print JSON (`"game":null` until a game is created).

Rules live in `public/game.js` (gravity variants + registry) and `public/quantum.js` (quantum chess), and the server re-validates every move with them. The flip interval is already a per-game option (`options.flipEvery`). To add a **new variant**, add an entry to `VARIANTS` (id, name, tags, blurb, options spec, rules text) and branch on `state.variant` in `applyMove` / `pieceMoves`; the home screen builds its menu and option inputs from that list automatically. Add tests in `test/engine.test.js`.

Interpretation decisions already made (change only if the players ask):
- Gravity directions are stored as the board edge they pull toward: `'h'`, `'8'`, `'a'`, `'1'`. Each variant's `cycle` lists the order (`['h','a']` for sideways flip, `['h','8','a','1']` for rotating); the direction after `k` moves is `cycle[floor(k / N) % cycle.length]`.
- Gravity is applied after **every** move, including the move that flips it (with the default N = 7 the flip happens on moves 7, 14, 21… and the new direction is applied immediately).
- Pawns are walls; nothing is captured by falling — pieces just stop against the first piece in the way.
- On the move that captures a king the game ends immediately (no gravity applied).
- Castling: king and rook must never have moved (a gravity slide counts as moving); can't castle out of or through attacked squares.
- Gravity variants: no 50-move / threefold-repetition rules. Quantum chess has them as per-board claims (see above).
