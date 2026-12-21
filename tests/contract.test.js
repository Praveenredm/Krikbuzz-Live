import assert from 'node:assert/strict';
import WebSocket from '../server/node_modules/ws/index.js';
import { createServer } from '../server/src/index.js';
import { config } from '../server/src/config.js';

// Ensure contract tests never call real external LLM APIs
config.ai.geminiKey = '';
config.ai.groqKey = '';
config.ai.openrouterKey = '';
config.ai.openaiKey = '';

const PORT = 3991;
const BASE_HTTP = `http://127.0.0.1:${PORT}`;
const BASE_WS = `ws://127.0.0.1:${PORT}/ws`;

async function req(path, { method = 'GET', body, token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE_HTTP}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

function openWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages = [];
    ws.on('message', (raw) => {
      try {
        messages.push({ msg: JSON.parse(raw.toString()), ts: Date.now() });
      } catch {
        // ignore
      }
    });
    ws.once('open', () => resolve({ ws, messages }));
    ws.once('error', reject);
  });
}

async function run() {
  console.log('🧪 Running Krikbuzz Live contract & 50-client WebSocket test...\n');
  const srv = await createServer({ dbPath: ':memory:', autoSimulate: false });
  const adminPassword = srv.repo.generatedAdminPassword || config.adminPassword;
  await new Promise((resolve) => srv.server.listen(PORT, resolve));

  try {
    // 1. Health check
    const health = await req('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.status, 'ok');
    console.log('✅ GET /api/health → { status: "ok" }');

    // 2. Auth: signup (fan) + login (admin)
    const signup = await req('/api/auth/signup', {
      method: 'POST',
      body: { email: 'fan1@test.com', password: 'password123', name: 'Aarav', role: 'admin' },
    });
    assert.equal(signup.status, 201);
    assert.ok(signup.data.token);
    assert.equal(signup.data.user.role, 'fan', 'Server must ignore client-supplied role on signup');
    const fanToken = signup.data.token;

    const fanLogin = await req('/api/auth/login', {
      method: 'POST',
      body: { email: 'fan1@test.com', password: 'password123' },
    });
    assert.equal(fanLogin.status, 200);
    assert.ok(fanLogin.data.token);

    const cookieLoginResponse = await fetch(`${BASE_HTTP}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'fan1@test.com', password: 'password123' }),
    });
    const authCookie = cookieLoginResponse.headers.get('set-cookie') || '';
    assert.match(authCookie, /HttpOnly/i);
    assert.match(authCookie, /SameSite=Strict/i);
    const cookieMe = await fetch(`${BASE_HTTP}/api/auth/me`, { headers: { Cookie: authCookie.split(';')[0] } });
    assert.equal(cookieMe.status, 200, 'HttpOnly cookie authenticates API requests');
    assert.equal((await req('/api/auth/me', { token: fanLogin.data.token })).status, 200, 'Bearer fallback remains supported');
    const logoutResponse = await fetch(`${BASE_HTTP}/api/auth/logout`, {
      method: 'POST', headers: { Cookie: authCookie.split(';')[0] },
    });
    assert.match(logoutResponse.headers.get('set-cookie') || '', /Expires=Thu, 01 Jan 1970/i);
    const afterLogout = await fetch(`${BASE_HTTP}/api/auth/me`, {
      headers: { Cookie: (logoutResponse.headers.get('set-cookie') || '').split(';')[0] },
    });
    assert.equal(afterLogout.status, 401, 'Cleared cookie no longer authenticates');

    const adminLogin = await req('/api/auth/login', {
      method: 'POST',
      body: { email: config.adminEmail, password: adminPassword },
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.data.user.role, 'admin');
    const adminToken = adminLogin.data.token;
    console.log('✅ Auth cookies are HttpOnly/SameSite=Strict, logout clears them, and Bearer fallback works');

    // Task 3: password policy (min 8 chars) and login throttling (5 failed -> 429 with Retry-After)
    const shortPass = await req('/api/auth/signup', {
      method: 'POST',
      body: { email: 'short@test.com', password: 'short', name: 'Shorty' },
    });
    assert.equal(shortPass.status, 400);

    for (let i = 0; i < 5; i++) {
      const fail = await req('/api/auth/login', {
        method: 'POST',
        body: { email: 'throttle@test.com', password: 'wrongpassword' },
      });
      assert.equal(fail.status, 401);
    }
    const throttledRes = await fetch(`${BASE_HTTP}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'throttle@test.com', password: 'wrongpassword' }),
    });
    assert.equal(throttledRes.status, 429, '6th failed login must be throttled with 429');
    assert.ok(throttledRes.headers.get('retry-after'), '429 must include Retry-After header');
    console.log('✅ Auth signup/login + roles + password policy + login throttling (429)');

    // 3. Admin-only simulate enforcement
    const simNoAuth = await req('/api/matches/demo/simulate', { method: 'POST' });
    assert.equal(simNoAuth.status, 401);
    const simFan = await req('/api/matches/demo/simulate', { method: 'POST', token: fanToken });
    assert.equal(simFan.status, 403);
    console.log('✅ POST /api/matches/demo/simulate blocks unauth (401) and fan (403)');

    // 4. Matches list
    const matches = await req('/api/matches');
    assert.equal(matches.status, 200);
    assert.ok(matches.data.matches.some((m) => m.id === 'demo'));
    console.log('✅ GET /api/matches includes "demo"');

    // 5. Prediction before over 1 starts + future over rejected + duplicate check
    const predFuture = await req('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 3, bucket: '6-10' },
    });
    assert.equal(predFuture.status, 409, 'Prediction for non-next future over must be rejected');

    const pred1 = await req('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 1, bucket: '6-10' },
    });
    assert.equal(pred1.status, 201);

    const predDup = await req('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 1, bucket: '0-5' },
    });
    assert.equal(predDup.status, 409, 'Duplicate prediction for same over must be rejected');
    console.log('✅ Prediction accepted before over starts, duplicate rejected (409)');

    // 6. Simulate 6 legal balls (1 over of 8 runs: 4, 1, 0, 2, 1, 0)
    const runsPlan = [4, 1, 0, 2, 1, 0];
    for (const r of runsPlan) {
      const sim = await req('/api/matches/demo/simulate', {
        method: 'POST',
        token: adminToken,
        body: { runs: r },
      });
      assert.equal(sim.status, 200);
    }

    // Over 1 is now locked!
    const predLocked = await req('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 1, bucket: '0-5' },
    });
    assert.equal(predLocked.status, 409, 'Prediction for started/past over must be locked');

    // Check leaderboard scored (8 runs => bucket 6-10 => 10 pts exact!)
    const lb = await req('/api/matches/demo/leaderboard');
    assert.equal(lb.status, 200);
    assert.equal(lb.data.leaderboard[0].points, 10);
    assert.equal(lb.data.leaderboard[0].exactHits, 1);
    console.log('✅ Over prediction locked after start & scored on leaderboard (10 pts exact)');

    // 7. GET /api/matches/demo/balls?since=3
    const sinceRes = await req('/api/matches/demo/balls?since=3');
    assert.equal(sinceRes.status, 200);
    assert.deepEqual(sinceRes.data.balls.map((b) => b.seq), [4, 5, 6]);
    console.log('✅ GET /api/matches/demo/balls?since=3 returns [4, 5, 6]');

    // 8. Chat moderation (422) + rate limit (5 per 10s => 429 on 6th)
    const modUser = await req('/api/auth/signup', {
      method: 'POST',
      body: { email: 'modtest@test.com', password: 'password123', name: 'ModTest' },
    });
    const badChat = await req('/api/matches/demo/chat', {
      method: 'POST',
      token: modUser.data.token,
      body: { text: 'shut the fuck up loser' },
    });
    assert.equal(badChat.status, 422);

    for (let i = 1; i <= 5; i++) {
      const okChat = await req('/api/matches/demo/chat', {
        method: 'POST',
        token: fanToken,
        body: { text: `Great shot #${i}!` },
      });
      assert.equal(okChat.status, 201);
    }
    const limitedChat = await req('/api/matches/demo/chat', {
      method: 'POST',
      token: fanToken,
      body: { text: 'Too fast!' },
    });
    assert.equal(limitedChat.status, 429);
    console.log('✅ Fan chat AI moderation (422) + rate limit 5/10s (429)');

    // 9. Ask the match (grounded + refusal)
    const askTop = await req('/api/matches/demo/ask', {
      method: 'POST',
      body: { question: 'Who is the top scorer?' },
    });
    assert.equal(askTop.status, 200);
    assert.ok(askTop.data.answer.length > 5);

    const askOos = await req('/api/matches/demo/ask', {
      method: 'POST',
      body: { question: 'What is the weather forecast tomorrow?' },
    });
    assert.equal(askOos.status, 200);
    assert.match(askOos.data.answer, /don't have|stored live data/i);

    const askTooLong = await req('/api/matches/demo/ask', {
      method: 'POST',
      body: { question: 'a'.repeat(301) },
    });
    assert.equal(askTooLong.status, 400, 'Questions over 300 chars must return 400');
    console.log('✅ POST /api/matches/demo/ask grounded answer, refusal guardrail & 300-char cap');

    // 10. 50 concurrent WebSocket clients fan-out (< 1 second)
    const clients = await Promise.all(
      Array.from({ length: 50 }, () => openWs(`${BASE_WS}?matchId=demo`))
    );
    const t0 = Date.now();
    const sim7 = await req('/api/matches/demo/simulate', {
      method: 'POST',
      token: adminToken,
      body: { runs: 6 },
    });
    assert.equal(sim7.status, 200);
    const targetSeq = sim7.data.ball.seq;

    await Promise.all(
      clients.map(
        (c) =>
          new Promise((resolve, reject) => {
            const deadline = setTimeout(() => reject(new Error('Client timed out waiting for ball')), 1000);
            const check = () => {
              const found = c.messages.find((m) => m.msg.type === 'ball' && m.msg.seq === targetSeq);
              if (found) {
                clearTimeout(deadline);
                resolve(found.ts - t0);
              } else {
                setTimeout(check, 10);
              }
            };
            check();
          })
      )
    );
    const elapsedMs = Date.now() - t0;
    assert.ok(elapsedMs < 1000, `Expected < 1000ms fan-out, got ${elapsedMs}ms`);
    console.log(`✅ 50-client WebSocket fan-out received seq=${targetSeq} in ${elapsedMs}ms (< 1000ms)`);

    // 11. Reconnect replay test: client connects with since=2, expects seq 3..7 in order!
    const reconnecting = await openWs(`${BASE_WS}?matchId=demo&since=2`);
    await new Promise((r) => setTimeout(r, 150));
    const replayedSeqs = reconnecting.messages
      .filter((m) => m.msg.type === 'ball')
      .map((m) => m.msg.seq);
    assert.deepEqual(replayedSeqs, [3, 4, 5, 6, 7]);
    console.log(`✅ Reconnect replay with since=2 delivered exact order: [${replayedSeqs.join(', ')}]`);

    // 12. Task 1: Admin reset action resets lastSentSeq so new edition seq 1..5 are delivered
    const resetWatcher = await openWs(`${BASE_WS}?matchId=demo`);
    await new Promise((r) => setTimeout(r, 50));
    resetWatcher.messages.length = 0;

    const resetRes = await req('/api/matches/demo/simulate', {
      method: 'POST',
      token: adminToken,
      body: { action: 'reset' },
    });
    assert.equal(resetRes.status, 200);
    for (let i = 0; i < 5; i++) {
      await req('/api/matches/demo/simulate', {
        method: 'POST',
        token: adminToken,
        body: { runs: 1 },
      });
    }
    await new Promise((r) => setTimeout(r, 120));
    const afterAdminResetSeqs = resetWatcher.messages
      .filter((m) => m.msg.type === 'ball')
      .map((m) => m.msg.seq);
    assert.deepEqual(afterAdminResetSeqs, [1, 2, 3, 4, 5], 'Balls after admin reset must arrive starting at seq 1');
    console.log('✅ Admin reset delivered new edition seq [1, 2, 3, 4, 5] with no dropped balls');

    // 13. Task 1: Full edition rollover resets lastSentSeq automatically and delivers seq 1..N
    const rolloverWatcher = await openWs(`${BASE_WS}?matchId=demo`);
    await new Promise((r) => setTimeout(r, 50));
    // Play until current edition completes
    let safety = 0;
    let isDone = false;
    while (!isDone && safety < 150) {
      safety += 1;
      const step = await req('/api/matches/demo/simulate', {
        method: 'POST',
        token: adminToken,
        body: { isWicket: true },
      });
      assert.equal(step.status, 200);
      isDone = Boolean(step.data.state?.isMatchComplete);
    }
    assert.equal(isDone, true, 'Demo match should reach completion');
    rolloverWatcher.messages.length = 0;

    // Trigger new edition balls
    const newEditionCount = 6;
    for (let i = 0; i < newEditionCount; i++) {
      await req('/api/matches/demo/simulate', {
        method: 'POST',
        token: adminToken,
        body: { runs: 2 },
      });
    }
    await new Promise((r) => setTimeout(r, 120));
    const sawReset = rolloverWatcher.messages.some((m) => m.msg.type === 'match_reset');
    const newEditionSeqs = rolloverWatcher.messages
      .filter((m) => m.msg.type === 'ball')
      .map((m) => m.msg.seq);
    assert.equal(sawReset, true, 'Should receive match_reset before new edition balls');
    assert.deepEqual(newEditionSeqs, [1, 2, 3, 4, 5, 6], 'New edition after rollover must deliver seq 1..6 in order');
    console.log('✅ Full edition rollover delivered match_reset + seq [1..6] with no gaps');

    // 14. Task 8: 50 clients stay connected across 3 consecutive full editions (<1000ms/ball, no dupes, no gaps)
    const editionClients = await Promise.all(
      Array.from({ length: 50 }, () => openWs(`${BASE_WS}?matchId=demo`))
    );
    await new Promise((r) => setTimeout(r, 80));

    let totalBallChecks = 0;
    let maxFanoutMs = 0;
    for (let ed = 1; ed <= 3; ed++) {
      // Clear message buffers before each edition reset
      for (const c of editionClients) c.messages.length = 0;
      const rst = await req('/api/matches/demo/simulate', {
        method: 'POST',
        token: adminToken,
        body: { action: 'reset' },
      });
      assert.equal(rst.status, 200);
      await new Promise((r) => setTimeout(r, 40));

      const expectedSeqs = [];
      let edComplete = false;
      let edSafety = 0;
      while (!edComplete && edSafety < 100) {
        edSafety += 1;
        const tStart = Date.now();
        const step = await req('/api/matches/demo/simulate', {
          method: 'POST',
          token: adminToken,
          body: { isWicket: true },
        });
        assert.equal(step.status, 200);
        const seq = step.data.ball.seq;
        expectedSeqs.push(seq);
        edComplete = Boolean(step.data.state?.isMatchComplete);

        await Promise.all(
          editionClients.map(
            (c) =>
              new Promise((resolve, reject) => {
                const timer = setTimeout(
                  () => reject(new Error(`Edition ${ed} seq=${seq} timed out (>1000ms)`)),
                  1000
                );
                const check = () => {
                  const found = c.messages.find((m) => m.msg.type === 'ball' && m.msg.seq === seq);
                  if (found) {
                    clearTimeout(timer);
                    resolve(found.ts - tStart);
                  } else {
                    setTimeout(check, 5);
                  }
                };
                check();
              })
          )
        );
        const elapsed = Date.now() - tStart;
        maxFanoutMs = Math.max(maxFanoutMs, elapsed);
        totalBallChecks += 1;
      }
      assert.equal(edComplete, true, `Edition ${ed} should complete`);

      // Verify exact ordering, no duplicates, no gaps for every single one of the 50 clients
      for (let i = 0; i < editionClients.length; i++) {
        const seqs = editionClients[i].messages
          .filter((m) => m.msg.type === 'ball')
          .map((m) => m.msg.seq);
        assert.deepEqual(seqs, expectedSeqs, `Client ${i} in edition ${ed} had dupes/gaps`);
      }
    }

    // 15. Task 9: Verify AI innings summaries with 3 highlights are generated & exposed
    await new Promise((r) => setTimeout(r, 150));
    const matchDetail = await req('/api/matches/demo');
    assert.equal(matchDetail.status, 200);
    assert.ok(Array.isArray(matchDetail.data.summaries) && matchDetail.data.summaries.length >= 2, 'Expected 2 innings summaries');
    for (const s of matchDetail.data.summaries) {
      assert.equal(s.highlights.length, 3, 'Each innings summary must have 3 highlights');
    }
    console.log(`✅ 50 clients x 3 full editions (${totalBallChecks} balls, max ${maxFanoutMs}ms, 0 dupes, 0 gaps)`);
    console.log('✅ Innings summaries generated with 3 highlights each');

    // Clean up sockets
    for (const c of clients) c.ws.close();
    for (const c of editionClients) c.ws.close();
    reconnecting.ws.close();
    resetWatcher.ws.close();
    rolloverWatcher.ws.close();

    console.log('\n🎉 ALL CONTRACT & LOAD TESTS PASSED!\n');
  } finally {
    await srv.close();
  }
}

run().catch((err) => {
  console.error('❌ Contract test failed:', err);
  process.exit(1);
});
