# Krikbuzz Live

A real-time, mobile-first cricket match centre with AI ball-by-ball commentary, over predictions, live leaderboard, moderated fan chat, grounded match Q&A, offline PWA scorecard, wicket push notifications, and voice "Ask the Match".

For system diagrams, data model, replay/reset internals, AI guardrails, and the 100k-fan scaling plan, see [ARCHITECTURE.md](ARCHITECTURE.md).

## Quick Start

**Prerequisites:** Node.js `>= 22.5.0` (uses built-in `node:sqlite`).

```bash
# 1. Install dependencies
npm run install:all

# 2. Development mode (separate terminals)
npm run dev:server     # API + WebSocket + demo simulator on http://localhost:3001
npm run dev:client     # Vite web client on http://localhost:5173 (proxies /api & /ws)

# 3. Production mode (single server)
npm run build
npm start              # Serves built UI + API + WS on http://localhost:3001
```

## Required API Contract

| Endpoint | Method | Auth | Description |
| --- | --- | --- | --- |
| `/api/health` | GET | — | `{ "status": "ok", ai, pubsub, ws, simulatorRunning }` |
| `/api/auth/signup` | POST | — | `{ email, password, name }` → `201 { token, user }` (always role `fan`, min 8-char password) |
| `/api/auth/login` | POST | — | `{ email, password }` → `200 { token, user }` (throttled: 5 failed / email+IP / 15m → `429`) |
| `/api/matches` | GET | — | Lists matches including always-live `demo` |
| `/api/matches/:id` | GET | Optional | Full match state, `summaries` (3 highlights/innings), `myPredictions` |
| `/api/matches/:id/balls?since=<seq>` | GET | — | `{ balls: [...] }` every ball with `seq > since` in ascending order |
| `/ws?matchId=<id>&since=<seq>` | WS | — | Replays missed balls in order before live `{ type: "ball", seq }` |
| `/api/matches/:id/predictions` | POST | Bearer | `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`) — next unlocked over only |
| `/api/matches/:id/leaderboard` | GET | — | Live prediction standings (excludes `void` partial-over predictions) |
| `/api/matches/:id/chat` | POST | Bearer | `{ text }` (5/10s rate limit → `429`, moderation → `422`) |
| `/api/matches/:id/ask` | POST | — | `{ question }` (max 300 chars, 20/min per IP → `429`) → `{ answer }` |
| `/api/matches/:id/simulate` | POST | Admin | Bowls a delivery (`401` unauth, `403` non-admin); `{ action: "step" \| "start" \| "pause" \| "reset" }` |

## Auth Model
- **Password hashing:** `crypto.scryptSync` with 16-byte random salt per user, verified via `crypto.timingSafeEqual`.
- **Browser sessions:** HMAC-SHA256 JWT (`HS256`), default expiry `7` days (`JWT_EXPIRES_IN_SEC`), issued as an `HttpOnly; SameSite=Strict` cookie on signup and login (`Secure` in production). The browser sends it with same-origin API requests; the JWT is not read from or stored in `localStorage`.
- **API clients:** Signup and login continue returning the JWT in the response body, and server auth accepts `Authorization: Bearer <token>` for contract tests and external clients. `POST /api/auth/logout` expires the browser cookie.
- **Secret management:** In production (`NODE_ENV=production`), startup **fails fast** if `JWT_SECRET` is missing or equals a placeholder. In development, an ephemeral random secret is generated per process with a warning.
- **Admin seeding:** Never uses a hardcoded default password. If `ADMIN_PASSWORD` is unset, a random password is generated and printed **once** to stdout on first database boot.
- **Roles:** Server-enforced (`fan` default on signup; client-sent `role` is ignored). Only `admin` may call `POST /api/matches/:id/simulate`.
- **Password policy & throttling:** Minimum `8` characters. Login throttles after `5` failed attempts per `email + IP` within `15` minutes (`429` + `Retry-After`); throttling is shared through Redis when `REDIS_URL` is set and uses in-memory storage otherwise.

## Prediction Rules
- Fans predict the runs bucket for the **next unlocked over of the active innings** only: `0-5`, `6-10`, or `11+`. Predictions for started, past, or further-future overs return `409 Conflict`.
- One prediction per fan per `(match_id, innings, over_num)` enforced by a SQLite `UNIQUE` constraint (`409` on duplicate).
- **Completed overs:** Scored immediately when the 6th legal ball completes (`10` pts exact bucket, `3` pts adjacent bucket, `0` otherwise).
- **Mid-over innings end (partial overs):** When an innings ends mid-over (all out or target reached), pending predictions for that partial over (and any remaining overs of that innings) are marked **`status = 'void'`, `0` points, and excluded from the leaderboard** so fans are never unfairly scored on incomplete overs.

## Moderation Rules
- **Mode:** Rule-based when no LLM key is configured; hybrid `rule-based + cached LLM` when a key is set (`GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, or `OPENAI_API_KEY`).
- **Normalization:** Lowercases input, decodes leetspeak (`0→o, 1→i, 3→e, 4→a, 5→s, 7→t, @→a, $→s`, and context-aware `!→i`), strips punctuation, collapses spaced-out single letters (`f u c k` → `fuck`), and collapses repeated characters (`fuuuuuck` → `fuck`).
- **Reviewed list & false positives:** Uses strict word boundaries (`\b`). Short ambiguous tokens like `bc` and `mc` are **excluded** so banter like `"bc that was a huge six!"` and `"mc Dhoni"` are allowed.
- **LLM caching & fail-closed:** LLM moderation verdicts are cached in an LRU map (500 entries) keyed by normalized text. If an LLM key is configured and the moderation API times out or fails, the request **fails closed** (`422` asking the user to retry).

## AI Guardrails
- **Non-blocking commentary:** One-line commentary runs asynchronously after the ball is broadcast to WebSocket clients, using only that single ball's facts.
- **Ask the Match (`POST /api/matches/:id/ask`):**
  - Per-IP sliding-window rate limit (`20` req/min → `429`) and `300`-char cap (`400`).
  - Out-of-scope questions (weather, career records, predictions, trivia) are refused deterministically **before** invoking any LLM.
  - LLM receives only the structured `MATCH_FACTS` JSON derived from SQLite.
  - Post-check (`verifyGroundedAnswer`) rejects any LLM answer containing numbers or two-word capitalized player names absent from `MATCH_FACTS`, falling back to the deterministic local answer engine.
- **Innings summary (G2):** Generates 1 summary sentence + 3 grounded highlights when each innings finishes.

## Realtime Measurement Method & Limits
- `npm run test:contract` connects **50 WebSocket clients** to `/ws?matchId=demo` over loopback and drives **3 consecutive full editions** (60 balls, 3,000 deliveries), verifying:
  - Every client receives every ball within `< 1000 ms` (measured max fan-out: **29 ms** on loopback).
  - Exact ascending `seq` ordering across resets with `0` duplicates and `0` gaps.
  - Reconnect replay (`since=<seq>`) delivers missed balls before live ones.
- Standalone benchmark against a live server:
  ```bash
  ADMIN_EMAIL=admin@krikbuzz.live ADMIN_PASSWORD=<pw> node tests/load.js
  ```
  Prints `p50`, `p95`, `max`, and worst per-ball max latency.
- **Measurement limits:** Loopback tests measure server serialization, SQLite write, and local socket dispatch—not mobile carrier RTT, TLS handshakes, cellular packet loss, or multi-core GC pauses. Real-world 100k-fan deployments require a load balancer, stateless WS edge nodes, and Postgres/Redis.

## Scaling Across 2 Instances (G1)
`server/src/pubsub.js` and `server/src/rateLimiter.js` both switch automatically to Redis when `REDIS_URL` is set (`redis` is listed in `server/package.json` `optionalDependencies`):

```bash
npm --prefix server ci        # installs the locked Redis optional dependency

# Instance 1 (primary with simulator)
PORT=3001 REDIS_URL=redis://localhost:6379 AUTO_SIMULATE=true npm start

# Instance 2 (subscriber only)
PORT=3002 REDIS_URL=redis://localhost:6379 AUTO_SIMULATE=false npm start
```

Chat and login rate limiting use an atomic Redis Lua sorted-set sliding window (`EVAL`) shared across instances.

Run the two-instance Redis rate limiter integration test locally with Redis running:

```bash
REDIS_URL=redis://localhost:6379 npm test
```

Without `REDIS_URL`, the Redis integration test is skipped and the in-memory limiter tests still run. CI starts a `redis:7` service and runs the integration test against it.

## Tests
```bash
npm test               # 41 unit tests plus the optional Redis integration test
npm run test:contract  # Contract + 50-client x 3-edition WS proof + innings summaries
npm --prefix client test # Vitest + React Testing Library client tests
npx playwright install chromium
npm run test:e2e       # Production client + server fan journey, axe check, and bonus checks
npm run build          # TypeScript check + Vite production build
```

The Playwright report is written to `playwright-report/`; CI uploads it as an artifact. CI also installs Chromium with `npx playwright install --with-deps chromium`.

## Known Limitations
- **SQLite single-writer lock:** Ideal for a single node / demo scale; migrate to Postgres with read replicas for 100k+ concurrent fans with heavy chat/prediction writes.
- **Public network load evidence:** The 50-client contract proof runs on loopback. A public deployment benchmark has not been run because this workspace has no deployment provider credentials or public URL; see [the realtime report](docs/realtime-report.md).

## Bonus evidence

The Chromium E2E suite verifies offline scorecard caching, wicket notifications, innings highlights, and the Voice Ask fallback. Screenshots from those passing runs are committed here:

- [PWA offline scoreboard and scorecard](docs/bonus/offline-scorecard.png)
- [Wicket notification](docs/bonus/wicket-notification.png)
- [Three-highlight innings summary](docs/bonus/innings-summary.png)
- [Voice Ask fallback](docs/bonus/voice-fallback.png)

The [public realtime report](docs/realtime-report.md) records the not-run status and exact command to use after deployment.
