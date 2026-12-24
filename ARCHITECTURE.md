# Krikbuzz Live — Architecture

This document explains how **Krikbuzz Live** is structured, how realtime replay and match resets work, how AI outputs stay grounded and safe, and how the system evolves to handle 100,000+ concurrent fans.

For setup, API contract, tests, and run commands, see [README.md](README.md).

---

## 1. High-Level System Architecture

```mermaid
flowchart LR
  subgraph Client["Mobile-First React 19 + Vite PWA"]
    UI["Scoreboard / BallFeed / Predictions / Leaderboard / Chat / Ask AI"]
    WSClient["useMatchSocket (auto-reconnect + since=lastSeq)"]
    SW["Service Worker (sw.js) + localStorage snapshot"]
  end

  subgraph Server["Node.js 22+ Server (Express 5 + ws)"]
    API["REST API (routes.js)"]
    Auth["Auth Middleware (auth.js: HttpOnly cookie + Bearer JWT)"]
    RL["Sliding-Window Rate Limiter (rateLimiter.js)"]
    Sim["Demo Ball Simulator (simulator.js)"]
    Engine["Pure Scoring Engine (engine.js)"]
    Hub["WebSocket Hub (wsHub.js)"]
    PubSub["Pub/Sub Adapter (pubsub.js)"]
    AI["AI Layer (ai.js: commentary, moderation, Q&A, summary)"]
  end

  subgraph Data["Persistence & Optional Scale-Out"]
    DB[("SQLite WAL (db.js)")]
    Redis[("Redis (optional: pub/sub + Lua rate limit)")]
    LLM["External LLM (Gemini / Groq / OpenRouter / OpenAI)"]
  end

  UI -->|HTTPS / same-origin cookie or Bearer| API
  WSClient <-->|/ws?matchId=demo&since=seq| Hub
  UI --> SW

  API --> Auth
  API --> RL
  API --> Engine
  API --> AI
  API --> DB
  API --> PubSub

  Sim --> Engine
  Sim --> DB
  Sim --> Hub
  Sim -.->|async non-blocking| AI

  Hub <--> PubSub
  PubSub <-->|REDIS_URL set| Redis
  RL <-->|REDIS_URL set| Redis
  AI -.->|optional + timeout + post-check| LLM
```

### Module Responsibilities

| File | Responsibility |
| --- | --- |
| `server/src/index.js` | Wires HTTP server, WebSocket hub, rate limiters, static client serving, and `demo` auto-simulation. |
| `server/src/config.js` | Loads `.env`, enforces non-default `JWT_SECRET` in production, generates ephemeral secret in dev, configures limits & AI keys. |
| `server/src/db.js` | SQLite (`node:sqlite`, WAL mode) schema, idempotent `demo` match & random one-time admin seeding, query helpers. |
| `server/src/auth.js` | `scrypt` password hashing, `HS256` JWT signing/verification, `HttpOnly; SameSite=Strict` cookie + `Authorization: Bearer` fallback, role guards. |
| `server/src/engine.js` | Pure deterministic cricket engine: legal-ball overs, CRR/RRR, extras, strike rotation, fall of wickets, next-over eligibility, bucket scoring. |
| `server/src/simulator.js` | Loops the always-live `demo` match (`SIM_INTERVAL_MS`, default `2.5s`), broadcasts balls immediately, scores completed overs, voids partial overs, triggers async commentary & innings summaries. |
| `server/src/wsHub.js` | Manages per-match WebSocket rooms, replay-before-live buffering, `seq` deduplication, `match_reset` handling, and heartbeat pings. |
| `server/src/pubsub.js` | Abstraction over in-process `EventEmitter` (default) and Redis Pub/Sub (`REDIS_URL`) for multi-instance fan-out (G1). |
| `server/src/rateLimiter.js` | Sliding-window rate limiter behind one interface: in-memory (default) and atomic Redis Lua `EVAL` (`REDIS_URL`) for chat, Ask AI, and login throttling. |
| `server/src/ai.js` | Non-blocking ball commentary, normalized word-boundary moderation with LRU LLM cache (fail-closed), grounded Ask the Match with post-check, and 3-highlight innings summaries (G2). |
| `server/src/routes.js` | REST API contract implementation (`/api/health`, auth, matches, balls, predictions, leaderboard, chat, ask, admin-only simulate). |

---

## 2. Data Model

```mermaid
erDiagram
  users {
    text id PK
    text email UK
    text password_hash
    text name
    text role "fan | admin"
    text created_at
  }

  matches {
    text id PK "demo"
    text title
    text team_a
    text team_b
    text venue
    integer total_overs
    text status
    integer edition
    text created_at
    text updated_at
  }

  balls {
    integer id PK
    text match_id FK
    integer seq "UNIQUE(match_id, seq)"
    integer innings
    integer over_num
    integer ball_in_over
    integer is_legal
    integer runs_bat
    text extra_type "WD | NB | B | LB | null"
    integer extra_runs
    integer total_runs
    integer is_wicket
    text wicket_type
    text dismissed_batter
    text batter
    text bowler
    text label
    text commentary
    text created_at
  }

  predictions {
    text id PK
    text match_id FK
    text user_id FK
    text user_name
    integer innings
    integer over_num
    text bucket "0-5 | 6-10 | 11+"
    integer actual_runs
    integer points_awarded
    text status "pending | scored | void"
    text created_at
    text scored_at
  }

  chat_messages {
    text id PK
    text match_id FK
    text user_id FK
    text user_name
    text user_role
    text text
    text created_at
  }

  innings_summaries {
    text id PK
    text match_id FK
    integer innings "UNIQUE(match_id, innings)"
    text summary_text
    text highlights_json
    text created_at
  }

  matches ||--o{ balls : contains
  matches ||--o{ predictions : scores
  matches ||--o{ chat_messages : hosts
  matches ||--o{ innings_summaries : summarizes
  users ||--o{ predictions : submits
  users ||--o{ chat_messages : posts
```

---

## 3. Realtime Delivery, Replay & Match Reset

Every delivery is persisted with a strictly increasing integer `seq` before being broadcast. Scoreboards are reconstructed deterministically from the persisted ball log (`computeMatchState`).

### Reconnect Replay-Before-Live Flow

```mermaid
sequenceDiagram
  participant C as Client (lastSeq=10)
  participant H as wsHub.js
  participant DB as SQLite

  C->>H: Connect /ws?matchId=demo&since=10
  Note over H: entry.replaying = true<br/>entry.lastSentSeq = 10
  H->>DB: SELECT * FROM balls WHERE match_id='demo' AND seq > 10 ORDER BY seq ASC
  Note over H: Any live ball (e.g. seq=13)<br/>is queued in entry.buffer
  H-->>C: welcome { latestSeq, replayedCount }
  H-->>C: ball seq=11 (replay)
  H-->>C: ball seq=12 (replay)
  H-->>C: score snapshot
  Note over H: Flush entry.buffer, skip seq <= lastSentSeq
  H-->>C: ball seq=13 (live)
  Note over H: entry.replaying = false
```

### Match Reset Handling (Preventing Dropped New-Edition Balls)
When the `demo` match finishes or an admin triggers `POST /api/matches/demo/simulate { action: "reset" }`:
1. The database resets the match edition and restarts `seq` at `1`.
2. `simulator.js` broadcasts `{ type: "match_reset", matchId, edition, state }`.
3. `wsHub.js` resets `entry.lastSentSeq = 0` for **every** connection in that match room (both live sockets and sockets currently in replay flush).
4. `useMatchSocket.ts` resets `lastSeqRef` and `App.tsx` clears old state and re-syncs via `GET /api/matches/demo/balls?since=0`.

---

## 4. Prediction Lifecycle

1. **Eligibility:** `getNextPredictableOver(state)` computes the **single next unlocked over of the active innings**. Predictions for started, past, or further-future overs return `409 Conflict`.
2. **Uniqueness:** SQLite `UNIQUE(match_id, user_id, innings, over_num)` rejects duplicate submissions with `409 Conflict`.
3. **Scoring:** When the 6th legal ball of an over is bowled (wides/no-balls do not count as legal balls):
   - Exact bucket match (`0-5`, `6-10`, `11+`): **10 pts**
   - Adjacent bucket: **3 pts**
   - Otherwise: **0 pts**
4. **Partial Overs:** If an innings ends mid-over (all out or target chased), pending predictions for that incomplete over (and any remaining overs of that innings) are marked `status = 'void'`, `0` points, and **excluded from the leaderboard**.

---

## 5. AI Safety, Grounding & Moderation

### Ask the Match Guardrails
```mermaid
flowchart TD
  Q["POST /api/matches/:id/ask { question }"] --> RL["Per-IP rate limit (20/min → 429)"]
  RL --> Len["Length check (≤ 300 chars → 400)"]
  Len --> Facts["Build MATCH_FACTS from SQLite balls"]
  Facts --> OOS{"Out-of-scope pattern?"}
  OOS -->|Yes| Refuse["Refuse deterministically (no LLM call)"]
  OOS -->|No| Provider{"LLM key configured?"}
  Provider -->|No| Local["Deterministic local answer from MATCH_FACTS"]
  Provider -->|Yes| LLM["Call LLM (temperature=0, MATCH_FACTS only)"]
  LLM --> Check{"verifyGroundedAnswer()<br/>Numbers & 2-word names in MATCH_FACTS?"}
  Check -->|Pass| ReturnLLM["Return LLM answer"]
  Check -->|Fail / Timeout| Local
```

### Non-Blocking Commentary
`simulator.js` persists and broadcasts each `ball` and `score` event **first**. One-line commentary is generated asynchronously afterwards and delivered as a `{ type: "commentary", seq, commentary }` patch, so slow or failing LLM calls never delay the live feed.

### Chat Moderation
- **Normalization:** Lowercases, decodes leetspeak (`0→o, 1→i, 3→e, 4→a, 5→s, 7→t, @→a, $→s`, context-aware `!→i`), strips punctuation, collapses spaced-out letters (`f u c k` → `fuck`), and collapses repeated characters.
- **Word-boundary list:** Reviewed list avoids false positives on short ambiguous tokens (`bc`, `mc`).
- **Cached LLM + fail-closed:** When an LLM key is configured, verdicts are cached in an LRU map (500 entries) keyed by normalized text. If the LLM times out or errors, the message is blocked (`422`) rather than failing open.

---

## 6. Auth & Security Model

- Passwords hashed with `crypto.scryptSync` + 16-byte random salt, verified with `crypto.timingSafeEqual`.
- `HS256` JWTs issued in `HttpOnly; SameSite=Strict` cookies (`Secure` in production) for browsers, and also returned in JSON for Bearer-token API clients.
- Production startup (`NODE_ENV=production`) fails fast if `JWT_SECRET` is missing or uses a placeholder.
- First-boot admin password is randomly generated and printed once to stdout if `ADMIN_PASSWORD` is unset.
- Login throttling limits failed attempts to `5` per `email + IP` per `15` minutes (`429` + `Retry-After`), shared via Redis when `REDIS_URL` is configured.
- Signup always assigns role `fan`; `POST /api/matches/:id/simulate` strictly enforces `admin`.

---

## 7. Scaling to 100,000+ Concurrent Fans

### What Breaks First on a Single Node
1. **WebSocket fan-out & file descriptors / memory:** 100k concurrent open sockets on one Node process saturates event-loop CPU, memory buffers, and OS limits.
2. **SQLite single-writer lock:** Burst writes from chat, predictions, and balls serialize on a single file writer.
3. **In-memory per-instance state:** Requires Redis for cross-instance pub/sub and rate limiting (already implemented via `REDIS_URL`).

### Evolution Path
- **Database:** Move from SQLite to **PostgreSQL** with connection pooling and read replicas for historical/ball-replay reads.
- **Realtime Tier:** Run a horizontally scaled fleet of stateless WebSocket edge nodes behind an L7 load balancer, sharding rooms by `matchId` and fanning out via **Redis Streams / Pub-Sub** (or Kafka).
- **Caching:** Cache hot `score` and `leaderboard` snapshots in Redis with short TTL or event-driven invalidation.
- **CDN & Assets:** Serve the built React PWA shell and static assets via CDN; keep WebSocket traffic isolated on dedicated edge endpoints.
- **Rate Limiting & Moderation:** Keep sliding-window chat/ask/login limiters in Redis (already using atomic Lua `EVAL`); queue LLM commentary and moderation asynchronously with backpressure.
