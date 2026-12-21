# Changelog

All notable hardening and reliability improvements are tracked by task number.

## Task 1 — Fix match-reset realtime bug
- Fixed `server/src/wsHub.js` to reset `entry.lastSentSeq = 0` for every socket in the match room whenever `match_reset` is delivered (both live and queued during replay).
- Updated `client/src/App.tsx` and `client/src/hooks/useMatchSocket.ts` to reset `lastSeqRef` and re-sync via `GET /api/matches/:id/balls?since=0` on `match_reset`.
- Added contract tests for both admin reset and automatic full-edition rollover confirming `seq 1..N` arrive in order with no drops or gaps.

## Task 2 — Server-enforced prediction rules & partial-over voiding
- Added `getNextPredictableOver(state)` in `server/src/engine.js` and enforced in `POST /api/matches/:id/predictions` that only the **next unlocked over of the active innings** is accepted (`409` otherwise).
- Updated `server/src/db.js` and `server/src/simulator.js` so pending predictions on partial overs (innings ends mid-over due to all out or target chased) are marked `status = 'void'`, `0` points, and excluded from the leaderboard.
- Updated `PredictionsPanel.tsx` to share the same next-over logic and render `Void (Partial over)` cleanly.
- Added unit tests for both rules plus chase mid-over voiding.

## Task 3 — Auth hardening
- Updated `server/src/config.js`: refuses to start when `NODE_ENV=production` if `JWT_SECRET` is missing or equals the placeholder default; generates a random ephemeral secret with a console warning in development.
- Removed silent hardcoded admin password seeding; generates a random one-time admin password printed once on first boot if `ADMIN_PASSWORD` is unset.
- Cleaned `.env.example` to placeholders only and removed hardcoded admin credentials from `AuthModal.tsx` and startup logs.
- Added login throttling (`5` failed attempts per `email+IP` per `15` minutes → HTTP `429` with `Retry-After`).
- Raised minimum password length from `6` to `8` characters on both server and client.

## Task 4 — Moderation normalization, false-positive fixes, and LLM caching
- Rebuilt moderation in `server/src/ai.js` with reviewed word-boundary lists and normalization (leetspeak decoding, context-aware `!` handling, punctuation stripping, spaced-out letter collapsing, repeated-character collapsing).
- Removed ambiguous abbreviations (`bc`, `mc`) so `"bc that was a huge six!"` and `"mc Dhoni"` are allowed.
- Added bounded LRU cache (500 entries) keyed by normalized message for LLM verdicts, with explicit **fail-closed** behavior on LLM timeout/error.
- Added unit tests covering 12 cricket banter examples (allowed), 12 spaced/leetspeak abuse examples (blocked), caching, and fail-closed fallback.

## Task 5 — Distributed chat rate limiter
- Extracted rate limiting into `server/src/rateLimiter.js` with two implementations behind a single interface: in-memory sliding window (default) and atomic Redis Lua sliding window (when `REDIS_URL` is set).
- Added `redis` as an optional dependency in `server/package.json`.
- Added unit tests simulating 2 instances sharing a limiter, per-user isolation, expiry, and reset.

## Task 6 — AI endpoint hardening
- Added per-IP rate limiting (`20` requests/min → `429` with `Retry-After`) and a `300`-char input length cap (`400`) on `POST /api/matches/:id/ask`.
- Added `verifyGroundedAnswer(answer, facts)` post-check rejecting LLM outputs that contain numbers or two-word player names absent from `MATCH_FACTS`, falling back to the deterministic engine.
- Added mocked-LLM unit tests covering valid grounded output, hallucinated number rejection, hallucinated player name rejection, and pre-LLM out-of-scope refusal.

## Task 7 — Engineering quality
- Initialized Git repository with clean `.gitignore` and per-task commits; removed runtime artifacts (`.dist/`, `data/krikbuzz.db*`, `client/tsconfig.tsbuildinfo`).
- Replaced absolute Windows path in `how to run.txt` with a short relative pointer to `README.md`.
- Pinned exact `vite` (`6.4.6`) and `typescript` (`5.9.3`) versions in `client/package.json`.
- Added `.github/workflows/ci.yml` running `npm ci`, `npm test`, `npm run test:contract`, and `npm run build` on Node 22.
- Expanded unit suite to **36 passing unit tests**.

## Task 8 — Realtime proof & load benchmark
- Extended `tests/contract.test.js` with **50 concurrent WebSocket clients across 3 consecutive full editions** (60 balls, 3,000 deliveries, max fan-out `29 ms`, `0` duplicates, `0` gaps).
- Added standalone `tests/load.js` benchmark reporting `p50 / p95 / max` latency per ball against a live server.

## Task 9 & 10 — Bonus verification & UX polish
- Added contract assertion verifying both innings summaries with `3` highlights are generated and exposed in `GET /api/matches/demo`.
- Added visible `Live · #<seq>` and `Catching up` status pill in the header.
- Updated Voice "Ask the Match" button to show a graceful fallback message when `SpeechRecognition` is unavailable.

## Requested rubric tasks 1-10

### Task 1 — Clean install lockfile
- Synced the server lockfile with the optional Redis dependency. `npm --prefix server ci` succeeds.

### Task 2 — Moderation regressions
- Restored standalone word-boundary blocking for `idiot`; added `kys` blocking after spaced-letter normalization. Added the five requested cases; existing cricket banter allow examples still pass.

### Task 3 — Cross-instance Redis proof
- Added a Redis 7 service to CI and an integration test that creates two independent Redis clients and verifies the sixth shared chat request is denied. The test skips when `REDIS_URL` is unset.

### Task 4 — Client tests
- Added pinned Vitest, jsdom, and React Testing Library dependencies and CI coverage for socket replay/reset/deduplication and prediction locking. Duplicate ball sequences are ignored by the socket hook.

### Task 5 — Playwright live journey
- Added a production server/client E2E harness, signup/prediction/leaderboard/chat/wicket/reset continuity coverage, and an axe scan that fails on serious or critical violations. CI runs Chromium and uploads the HTML report.
- Fixed the empty ball feed’s ARIA feed structure after axe identified a critical violation.

### Task 6 — Bonus evidence
- Added Chromium assertions and committed screenshots for offline scoreboard/scorecard use, wicket notifications, the three-highlight innings summary, and the missing SpeechRecognition fallback.
- Updated the service worker to precache generated JS and CSS bundles so offline reload works after the first page load.

### Task 7 — Deployment and realtime report
- Added a Docker deployment definition with secrets supplied through environment variables. The public load measurement is marked not run in `docs/realtime-report.md` because no deployment credentials or public URL were available.

### Task 8 — Cookie auth
- Browser auth now uses an HttpOnly, SameSite Strict cookie with a production Secure flag. Added logout cookie expiry and Redis-backed login throttling when `REDIS_URL` is configured. Bearer tokens remain supported.

### Task 9 — Scoring boundaries
- Added unit tests for extras before the sixth legal ball, innings 2 completing on an over’s last legal ball, and innings 2 prediction eligibility before and after the innings transition.

### Task 10 — Documentation and report
- Updated the auth, Redis, E2E, bonus evidence, and realtime sections in `README.md`; this changelog tracks the task outcomes. The final rubric evidence and commit map are provided in the completion report.
