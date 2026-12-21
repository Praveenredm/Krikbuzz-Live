import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeMatchState,
  formatOvers,
  formatRunRate,
  getBucketForRuns,
  getNextPredictableOver,
  isNextPredictableOver,
  isOverLocked,
  scorePrediction,
} from '../server/src/engine.js';
import { createDatabase } from '../server/src/db.js';
import { createMatchEngine } from '../server/src/simulator.js';
import { createInMemoryRateLimiter, createRedisRateLimiter } from '../server/src/rateLimiter.js';
import { hashPassword, verifyPassword, signToken, verifyToken } from '../server/src/auth.js';
import {
  moderateChatMessage,
  normalizeModerationText,
  clearModerationCache,
  buildGroundedCommentary,
  answerMatchQuestion,
  verifyGroundedAnswer,
  setLLMCaller,
  resetLLMCaller,
} from '../server/src/ai.js';
import { resolveJwtSecret, DEFAULT_JWT_SECRET_PLACEHOLDER } from '../server/src/config.js';

import { config } from '../server/src/config.js';

// Ensure unit tests never make real external LLM API calls
config.ai.geminiKey = '';
config.ai.groqKey = '';
config.ai.openrouterKey = '';
config.ai.openaiKey = '';

const DEMO_MATCH = {
  id: 'demo',
  title: 'IND vs AUS · Test',
  team_a: 'IND',
  team_b: 'AUS',
  venue: 'Wankhede Stadium, Mumbai',
  total_overs: 2,
  status: 'live',
  toss: 'India won the toss and elected to bat',
};

test('formatOvers counts legal balls only', () => {
  assert.equal(formatOvers(0), '0.0');
  assert.equal(formatOvers(1), '0.1');
  assert.equal(formatOvers(5), '0.5');
  assert.equal(formatOvers(6), '1.0');
  assert.equal(formatOvers(11), '1.5');
  assert.equal(formatOvers(12), '2.0');
});

test('formatRunRate computes accurate runs per over', () => {
  assert.equal(formatRunRate(0, 0), '0.00');
  assert.equal(formatRunRate(6, 6), '6.00');
  assert.equal(formatRunRate(10, 4), '15.00');
  assert.equal(formatRunRate(15, 12), '7.50');
});

test('computeMatchState handles wides, no-balls, wickets, and strike rotation', () => {
  const balls = [
    { seq: 1, innings: 1, over_num: 0, ball_in_over: 1, is_legal: 1, runs_bat: 4, extra_type: null, extra_runs: 0, total_runs: 4, is_wicket: 0, batter: 'Rohit Sharma', bowler: 'Mitchell Starc', label: '4' },
    { seq: 2, innings: 1, over_num: 0, ball_in_over: 2, is_legal: 0, runs_bat: 0, extra_type: 'WD', extra_runs: 1, total_runs: 1, is_wicket: 0, batter: 'Rohit Sharma', bowler: 'Mitchell Starc', label: 'WD' },
    { seq: 3, innings: 1, over_num: 0, ball_in_over: 2, is_legal: 0, runs_bat: 2, extra_type: 'NB', extra_runs: 1, total_runs: 3, is_wicket: 0, batter: 'Rohit Sharma', bowler: 'Mitchell Starc', label: '2+nb' },
    { seq: 4, innings: 1, over_num: 0, ball_in_over: 2, is_legal: 1, runs_bat: 0, extra_type: null, extra_runs: 0, total_runs: 0, is_wicket: 1, wicket_type: 'Bowled', dismissed_batter: 'Rohit Sharma', batter: 'Rohit Sharma', bowler: 'Mitchell Starc', label: 'W' },
  ];

  const state = computeMatchState(DEMO_MATCH, balls);
  assert.equal(state.innings1.runs, 8);
  assert.equal(state.innings1.wickets, 1);
  assert.equal(state.innings1.legalBalls, 2); // WD and NB did not increment legal balls!
  assert.equal(state.innings1.overs, '0.2');
  assert.equal(state.innings1.runRate, '24.00');
  assert.equal(state.innings1.extras.total, 2);
  assert.equal(state.innings1.extras.wd, 1);
  assert.equal(state.innings1.extras.nb, 1);
  assert.equal(state.innings1.fallOfWickets.length, 1);
  assert.equal(state.innings1.striker, 'Virat Kohli');
});

test('prediction buckets and scoring award 10 exact, 3 adjacent, 0 otherwise', () => {
  assert.equal(getBucketForRuns(0), '0-5');
  assert.equal(getBucketForRuns(5), '0-5');
  assert.equal(getBucketForRuns(6), '6-10');
  assert.equal(getBucketForRuns(10), '6-10');
  assert.equal(getBucketForRuns(11), '11+');
  assert.equal(getBucketForRuns(24), '11+');

  assert.equal(scorePrediction('0-5', 3), 10);
  assert.equal(scorePrediction('0-5', 7), 3);
  assert.equal(scorePrediction('0-5', 14), 0);
  assert.equal(scorePrediction('6-10', 8), 10);
  assert.equal(scorePrediction('6-10', 2), 3);
  assert.equal(scorePrediction('6-10', 15), 3);
  assert.equal(scorePrediction('11+', 12), 10);
  assert.equal(scorePrediction('11+', 6), 3);
  assert.equal(scorePrediction('11+', 4), 0);
});

test('isOverLocked locks current/past overs and allows future overs', () => {
  const emptyState = computeMatchState(DEMO_MATCH, []);
  assert.equal(isOverLocked(emptyState, 1, 1), false);
  assert.equal(isOverLocked(emptyState, 1, 2), false);

  const balls = [
    { seq: 1, innings: 1, over_num: 0, ball_in_over: 1, is_legal: 1, runs_bat: 1, extra_type: null, extra_runs: 0, total_runs: 1, is_wicket: 0, batter: 'Rohit Sharma', bowler: 'Mitchell Starc', label: '1' },
  ];
  const startedState = computeMatchState(DEMO_MATCH, balls);
  assert.equal(isOverLocked(startedState, 1, 1), true);
  assert.equal(isOverLocked(startedState, 1, 2), false);
});

test('auth password hashing and JWT verification work securely', () => {
  const hash = hashPassword('supersecret');
  assert.ok(hash.includes(':'));
  assert.equal(verifyPassword('supersecret', hash), true);
  assert.equal(verifyPassword('wrongpass', hash), false);

  const token = signToken({ sub: 'u123', role: 'fan' }, 'test-secret', 60);
  const payload = verifyToken(token, 'test-secret');
  assert.equal(payload.sub, 'u123');
  assert.equal(payload.role, 'fan');
  assert.equal(verifyToken(token, 'wrong-secret'), null);
});

test('AI moderation blocks abuse and allows normal cricket chat', async () => {
  const clean = await moderateChatMessage('What a massive six by Kohli!');
  assert.equal(clean.allowed, true);

  const abusive = await moderateChatMessage('you are a fucking idiot');
  assert.equal(abusive.allowed, false);
  assert.match(abusive.reason, /moderation/i);

  const spam = await moderateChatMessage('aaaaaaaaaaaaaa');
  assert.equal(spam.allowed, false);
});

test('grounded commentary and Ask the Match never invent stats and refuse out-of-scope questions', async () => {
  const balls = [
    { seq: 1, innings: 1, over_num: 0, ball_in_over: 1, is_legal: 1, runs_bat: 6, extra_type: null, extra_runs: 0, total_runs: 6, is_wicket: 0, batter: 'Rohit Sharma', bowler: 'Mitchell Starc', label: '6' },
  ];
  const state = computeMatchState(DEMO_MATCH, balls);
  const line = buildGroundedCommentary(balls[0], state);
  assert.match(line, /Rohit Sharma/);
  assert.match(line, /Mitchell Starc/);
  assert.match(line, /6\/0/);

  const topScorer = await answerMatchQuestion({
    question: 'Who is the top scorer?',
    match: DEMO_MATCH,
    state,
    balls,
    summaries: [],
  });
  assert.match(topScorer, /Rohit Sharma/);
  assert.match(topScorer, /6/);

  const weatherRefusal = await answerMatchQuestion({
    question: 'What is the weather tomorrow in Mumbai?',
    match: DEMO_MATCH,
    state,
    balls,
    summaries: [],
  });
  assert.match(weatherRefusal, /don't have that information|stored live data/i);
});

test('getNextPredictableOver returns only the next unlocked over of the active innings', () => {
  const emptyState = computeMatchState(DEMO_MATCH, []);
  assert.deepEqual(getNextPredictableOver(emptyState), { innings: 1, over: 1 });

  const oneBall = [
    { seq: 1, innings: 1, over_num: 0, ball_in_over: 1, is_legal: 1, runs_bat: 1, extra_type: null, extra_runs: 0, total_runs: 1, is_wicket: 0, batter: 'Rohit Sharma', bowler: 'Mitchell Starc', label: '1' },
  ];
  assert.deepEqual(getNextPredictableOver(computeMatchState(DEMO_MATCH, oneBall)), { innings: 1, over: 2 });

  // After over 1 starts in a 2-over match, over 2 is next; once over 2 starts, next is innings 2 over 1
  const sevenBalls = Array.from({ length: 7 }, (_, i) => ({
    seq: i + 1,
    innings: 1,
    over_num: Math.floor(i / 6),
    ball_in_over: (i % 6) + 1,
    is_legal: 1,
    runs_bat: 1,
    extra_type: null,
    extra_runs: 0,
    total_runs: 1,
    is_wicket: 0,
    batter: 'Rohit Sharma',
    bowler: 'Mitchell Starc',
    label: '1',
  }));
  assert.deepEqual(getNextPredictableOver(computeMatchState(DEMO_MATCH, sevenBalls)), { innings: 2, over: 1 });
});

test('prediction eligibility rejects innings 2 during innings 1 and opens it when innings 2 is active', () => {
  const inningsOneRunning = computeMatchState(DEMO_MATCH, [{
    seq: 1, innings: 1, over_num: 0, ball_in_over: 1, is_legal: 1, runs_bat: 0,
    extra_type: null, extra_runs: 0, total_runs: 0, is_wicket: 0,
    batter: 'Rohit Sharma', bowler: 'Mitchell Starc', label: '0',
  }]);
  assert.equal(isNextPredictableOver(inningsOneRunning, 2, 1), false);

  const firstInningsCompleteBalls = Array.from({ length: 12 }, (_, i) => ({
    seq: i + 1, innings: 1, over_num: Math.floor(i / 6), ball_in_over: (i % 6) + 1,
    is_legal: 1, runs_bat: 0, extra_type: null, extra_runs: 0, total_runs: 0,
    is_wicket: 0, batter: 'Rohit Sharma', bowler: 'Mitchell Starc', label: '0',
  }));
  const inningsTwoActive = computeMatchState(DEMO_MATCH, firstInningsCompleteBalls);
  assert.equal(inningsTwoActive.currentInnings, 2);
  assert.equal(isNextPredictableOver(inningsTwoActive, 2, 1), true);
});

test('extras do not complete an over before its sixth legal ball scores the prediction', () => {
  const repo = createDatabase(':memory:');
  const events = [];
  const engine = createMatchEngine({ repo, wsHub: { broadcast: (_m, message) => events.push(message) } });
  const fan = repo.createUser({ email: 'extras-over@test.com', passwordHash: 'x:y', name: 'Extras Fan', role: 'fan' });
  const prediction = repo.createPrediction({
    matchId: 'demo', userId: fan.id, userName: fan.name, innings: 1, overNum: 1, bucket: '0-5',
  });
  for (let i = 0; i < 5; i += 1) engine.stepBall('demo', { runs: 0 });
  engine.stepBall('demo', { extraType: 'WD', extraRuns: 1 });
  assert.equal(repo.getUserPredictions('demo', fan.id)[0].status, 'pending');
  engine.stepBall('demo', { runs: 0 });
  const scored = repo.getUserPredictions('demo', fan.id).find((p) => p.id === prediction.id);
  assert.equal(scored.status, 'scored');
  assert.equal(scored.actual_runs, 1);
  assert.equal(scored.points_awarded, 10);
  assert.ok(events.some((event) => event.type === 'prediction_scored' && event.actualRuns === 1));
  repo.raw.close();
});

test('innings 2 can complete exactly on the sixth and final ball of the over', () => {
  const firstInnings = Array.from({ length: 36 }, (_, i) => ({
    seq: i + 1, innings: 1, over_num: Math.floor(i / 6), ball_in_over: (i % 6) + 1,
    is_legal: 1, runs_bat: i === 0 ? 5 : 0, extra_type: null, extra_runs: 0,
    total_runs: i === 0 ? 5 : 0, is_wicket: 0, batter: 'Rohit Sharma', bowler: 'Mitchell Starc', label: String(i === 0 ? 5 : 0),
  }));
  const secondInnings = Array.from({ length: 36 }, (_, i) => ({
    seq: i + 37, innings: 2, over_num: Math.floor(i / 6), ball_in_over: (i % 6) + 1,
    is_legal: 1, runs_bat: i === 35 ? 6 : 0, extra_type: null, extra_runs: 0,
    total_runs: i === 35 ? 6 : 0, is_wicket: 0, batter: 'David Warner', bowler: 'Jasprit Bumrah', label: String(i === 35 ? 6 : 0),
  }));
  const state = computeMatchState({ ...DEMO_MATCH, total_overs: 6 }, [...firstInnings, ...secondInnings]);
  assert.equal(state.innings2.isComplete, true);
  assert.equal(state.innings2.legalBalls, 36);
  assert.equal(state.innings2.overs, '6.0');
  assert.equal(state.isMatchComplete, true);
});

test('mid-over innings end voids pending predictions instead of scoring partial runs', () => {
  const repo = createDatabase(':memory:');
  const events = [];
  const fakeHub = { broadcast: (_m, p) => events.push(p) };
  const engine = createMatchEngine({ repo, wsHub: fakeHub });
  const fan = repo.createUser({ email: 'void@test.com', passwordHash: 'x:y', name: 'VoidFan', role: 'fan' });

  // Bowl 1 full over (6 balls of 1 run) so innings 1 over 2 is open
  for (let i = 0; i < 6; i++) {
    engine.stepBall('demo', { runs: 1 });
  }
  const pred = repo.createPrediction({
    matchId: 'demo',
    userId: fan.id,
    userName: fan.name,
    innings: 1,
    overNum: 2,
    bucket: '0-5',
  });
  assert.equal(pred.status, 'pending');

  // Take 10 wickets mid-over (before over 2 reaches 6 legal balls? Wait: take 5 wickets in over 2 = not enough, so bowl 6 wickets in over 2? Use 4 wickets in over 1 first!)
  repo.resetMatch('demo');
  for (let i = 0; i < 6; i++) {
    engine.stepBall('demo', { isWicket: true });
  }
  const pred2 = repo.createPrediction({
    matchId: 'demo',
    userId: fan.id,
    userName: fan.name,
    innings: 1,
    overNum: 2,
    bucket: '0-5',
  });
  // Take remaining 4 wickets -> all out at 1.4 (mid-over!)
  for (let i = 0; i < 4; i++) {
    engine.stepBall('demo', { isWicket: true });
  }

  const after = repo.getUserPredictions('demo', fan.id).find((p) => p.id === pred2.id);
  assert.equal(after.status, 'void', 'Pending prediction on partial over must be voided');
  assert.equal(after.points_awarded, 0);
  const lb = repo.getLeaderboard('demo');
  assert.equal(lb.length, 0, 'Voided predictions must be excluded from leaderboard');
  assert.ok(events.some((e) => e.type === 'prediction_voided'));
  repo.raw.close();
});

test('moderation allows 10+ cricket banter examples including bc/mc false positives', async () => {
  const banter = [
    'bc that was a huge six!',
    'mc Dhoni would have finished this off',
    'What a cracking cover drive by Kohli!',
    'Bumrah is absolute class today, unplayable yorkers.',
    'Sixer!! Into the top tier at Wankhede!',
    'Australia need to tighten up their bowling in the death.',
    'Classic Rohit pull shot over mid-wicket!',
    'LBW appeal looks close, umpire says not out.',
    'Give me 11+ runs this over, lets go!',
    'Well played mate, great spell of bowling.',
    'Unbelievable catch at deep square leg!',
    'The pitch is assisting spinners nicely.',
  ];
  for (const msg of banter) {
    const res = await moderateChatMessage(msg);
    assert.equal(res.allowed, true, `Expected banter to be ALLOWED: "${msg}" (got: ${res.reason})`);
  }
});

test('moderation blocks 10+ spaced-out, repeated, and leetspeak abusive messages', async () => {
  const abusive = [
    'f u c k you',
    's h i t bowler',
    'f@ck this umpire',
    'fuuuuuck off',
    'sh1t fielding',
    'b!tch please',
    'a$$hole fans',
    'k!ll yourself',
    'm0therfucker',
    's t f u bro',
    'b@stard move',
    'c h u t i y a',
  ];
  for (const msg of abusive) {
    const res = await moderateChatMessage(msg);
    assert.equal(res.allowed, false, `Expected abuse to be BLOCKED: "${msg}"`);
  }
});

test('moderation blocks idiot and collapsed kys phrases', async () => {
  for (const msg of ['Shut up you idiot', 'idiot', 'k y s', 'kys', 'go kys']) {
    const res = await moderateChatMessage(msg);
    assert.equal(res.allowed, false, `Expected abuse to be BLOCKED: "${msg}"`);
  }
});

test('moderation caches LLM verdicts and fails closed on LLM timeout/error', async () => {
  clearModerationCache();
  let calls = 0;
  setLLMCaller(async () => {
    calls += 1;
    return 'ALLOW';
  });
  try {
    const r1 = await moderateChatMessage('Lovely shot through extra cover!');
    const r2 = await moderateChatMessage('lovely shot through extra cover');
    assert.equal(r1.allowed, true);
    assert.equal(r2.allowed, true);
    assert.equal(r2.cached, true);
    assert.equal(calls, 1, 'Second normalized identical message should hit cache');

    // Fail-closed when LLM returns null (timeout / outage)
    setLLMCaller(async () => null);
    const r3 = await moderateChatMessage('Fresh uncached message during outage');
    assert.equal(r3.allowed, false);
    assert.equal(r3.source, 'llm-fail-closed');
  } finally {
    resetLLMCaller();
    clearModerationCache();
  }
});

test('normalizeModerationText collapses leetspeak, punctuation, and spacing', () => {
  assert.equal(normalizeModerationText('F.U.C.K!!!'), 'fuck');
  assert.equal(normalizeModerationText('sh1t'), 'shit');
  assert.equal(normalizeModerationText('fuuuuuck'), 'fuck');
});

test('rate limiter enforces sliding window across two simulated instances sharing state', async () => {
  let fakeNow = 1000;
  const shared = createInMemoryRateLimiter({ max: 5, windowMs: 10_000, clock: () => fakeNow });
  // Simulate 2 instances calling the same shared limiter interface (like Redis)
  assert.equal((await shared.check('user-1')).allowed, true); // inst A
  assert.equal((await shared.check('user-1')).allowed, true); // inst B
  assert.equal((await shared.check('user-1')).allowed, true); // inst A
  assert.equal((await shared.check('user-1')).allowed, true); // inst B
  assert.equal((await shared.check('user-1')).allowed, true); // inst A
  const blocked = await shared.check('user-1'); // inst B
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 1);

  // Advance clock past window -> allowed again
  fakeNow += 10_001;
  assert.equal((await shared.check('user-1')).allowed, true);
});

test('Redis rate limiter shares chat quota across independent instances', {
  skip: !process.env.REDIS_URL && 'REDIS_URL is not configured',
}, async () => {
  const prefix = `krikbuzz:test:${process.pid}:${Date.now()}:`;
  const instanceA = await createRedisRateLimiter({ url: process.env.REDIS_URL, prefix, max: 5, windowMs: 10_000 });
  const instanceB = await createRedisRateLimiter({ url: process.env.REDIS_URL, prefix, max: 5, windowMs: 10_000 });
  try {
    const results = [];
    for (let i = 0; i < 6; i += 1) {
      results.push(await (i % 2 ? instanceB : instanceA).check('shared-chat-user'));
    }
    assert.deepEqual(results.map((result) => result.allowed), [true, true, true, true, true, false]);
    assert.ok(results[5].retryAfterSec >= 1);
  } finally {
    await Promise.all([instanceA.close(), instanceB.close()]);
  }
});

test('Ask the Match mocked LLM accepts grounded answer, blocks hallucinated number/name, and refuses OOS', async () => {
  const balls = [
    { seq: 1, innings: 1, over_num: 0, ball_in_over: 1, is_legal: 1, runs_bat: 4, extra_type: null, extra_runs: 0, total_runs: 4, is_wicket: 0, batter: 'Rohit Sharma', bowler: 'Mitchell Starc', label: '4' },
  ];
  const state = computeMatchState(DEMO_MATCH, balls);

  try {
    // 1. Valid grounded LLM answer passes post-check
    setLLMCaller(async () => 'Rohit Sharma leads with 4 runs from 1 ball.');
    const okAns = await answerMatchQuestion({
      question: 'Who is the top scorer?',
      match: DEMO_MATCH,
      state,
      balls,
      summaries: [],
    });
    assert.equal(okAns, 'Rohit Sharma leads with 4 runs from 1 ball.');

    // 2. Hallucinated number (999) is caught and replaced by deterministic fallback
    setLLMCaller(async () => 'Rohit Sharma scored 999 runs today.');
    const numGuard = await answerMatchQuestion({
      question: 'Who is the top scorer?',
      match: DEMO_MATCH,
      state,
      balls,
      summaries: [],
    });
    assert.ok(!numGuard.includes('999'), 'Hallucinated number 999 must be rejected');
    assert.match(numGuard, /Rohit Sharma/);
    assert.match(numGuard, /4/);

    // 3. Hallucinated player name (Sachin Tendulkar) is caught and replaced by fallback
    setLLMCaller(async () => 'Sachin Tendulkar leads with 4 runs.');
    const nameGuard = await answerMatchQuestion({
      question: 'Who is the top scorer?',
      match: DEMO_MATCH,
      state,
      balls,
      summaries: [],
    });
    assert.ok(!nameGuard.includes('Sachin Tendulkar'), 'Hallucinated name must be rejected');
    assert.match(nameGuard, /Rohit Sharma/);

    // 4. Out-of-scope question refuses without calling LLM
    let llmCalled = false;
    setLLMCaller(async () => {
      llmCalled = true;
      return 'It will rain tomorrow.';
    });
    const oosAns = await answerMatchQuestion({
      question: 'What is the weather tomorrow?',
      match: DEMO_MATCH,
      state,
      balls,
      summaries: [],
    });
    assert.equal(llmCalled, false, 'OOS question should be refused before invoking LLM');
    assert.match(oosAns, /stored live data/i);
  } finally {
    resetLLMCaller();
  }
});

// ---- Expanded unit tests (Task 7: target 30+ tests) ----

test('resolveJwtSecret refuses missing or default secret in production', () => {
  assert.throws(() => resolveJwtSecret({ NODE_ENV: 'production' }), /FATAL/);
  assert.throws(
    () => resolveJwtSecret({ NODE_ENV: 'production', JWT_SECRET: DEFAULT_JWT_SECRET_PLACEHOLDER }),
    /FATAL/
  );
  assert.equal(
    resolveJwtSecret({ NODE_ENV: 'production', JWT_SECRET: 'a-very-strong-prod-secret-value-123456' }),
    'a-very-strong-prod-secret-value-123456'
  );
});

test('resolveJwtSecret generates unique ephemeral secret in dev when missing', () => {
  const s1 = resolveJwtSecret({ NODE_ENV: 'development' });
  const s2 = resolveJwtSecret({ NODE_ENV: 'development' });
  assert.ok(s1.length >= 32);
  assert.notEqual(s1, s2);
});

test('computeMatchState handles byes and leg-byes as legal balls without batter credit', () => {
  const balls = [
    { seq: 1, innings: 1, over_num: 0, ball_in_over: 1, is_legal: 1, runs_bat: 0, extra_type: 'B', extra_runs: 2, total_runs: 2, is_wicket: 0, batter: 'Rohit Sharma', bowler: 'Mitchell Starc', label: '2b' },
    { seq: 2, innings: 1, over_num: 0, ball_in_over: 2, is_legal: 1, runs_bat: 0, extra_type: 'LB', extra_runs: 1, total_runs: 1, is_wicket: 0, batter: 'Rohit Sharma', bowler: 'Mitchell Starc', label: '1lb' },
  ];
  const st = computeMatchState(DEMO_MATCH, balls);
  assert.equal(st.innings1.runs, 3);
  assert.equal(st.innings1.legalBalls, 2);
  assert.equal(st.innings1.extras.b, 2);
  assert.equal(st.innings1.extras.lb, 1);
  assert.equal(st.innings1.extras.total, 3);
  const rohit = st.innings1.batters.find((b) => b.name === 'Rohit Sharma');
  assert.equal(rohit.runs, 0);
  assert.equal(rohit.balls, 2);
});

test('computeMatchState rotates strike on odd runs and at end of over', () => {
  const balls = Array.from({ length: 6 }, (_, i) => ({
    seq: i + 1,
    innings: 1,
    over_num: 0,
    ball_in_over: i + 1,
    is_legal: 1,
    runs_bat: 0,
    extra_type: null,
    extra_runs: 0,
    total_runs: 0,
    is_wicket: 0,
    batter: 'Rohit Sharma',
    bowler: 'Mitchell Starc',
    label: '0',
  }));
  const st = computeMatchState(DEMO_MATCH, balls);
  assert.equal(st.innings1.striker, 'Yashasvi Jaiswal', 'Strike must swap at end of over');
  assert.equal(st.innings1.overs, '1.0');
});

test('computeMatchState detects tie result when both innings finish equal', () => {
  const oneOverMatch = { ...DEMO_MATCH, total_overs: 1 };
  const balls = [
    ...Array.from({ length: 6 }, (_, i) => ({
      seq: i + 1, innings: 1, over_num: 0, ball_in_over: i + 1, is_legal: 1, runs_bat: 1, extra_type: null, extra_runs: 0, total_runs: 1, is_wicket: 0, batter: 'Rohit Sharma', bowler: 'Mitchell Starc', label: '1',
    })),
    ...Array.from({ length: 6 }, (_, i) => ({
      seq: i + 7, innings: 2, over_num: 0, ball_in_over: i + 1, is_legal: 1, runs_bat: 1, extra_type: null, extra_runs: 0, total_runs: 1, is_wicket: 0, batter: 'Travis Head', bowler: 'Jasprit Bumrah', label: '1',
    })),
  ];
  const st = computeMatchState(oneOverMatch, balls);
  assert.equal(st.isMatchComplete, true);
  assert.equal(st.result, 'Match tied!');
});

test('computeMatchState detects chase win by wickets', () => {
  const oneOverMatch = { ...DEMO_MATCH, total_overs: 1 };
  const balls = [
    ...Array.from({ length: 6 }, (_, i) => ({
      seq: i + 1, innings: 1, over_num: 0, ball_in_over: i + 1, is_legal: 1, runs_bat: 0, extra_type: null, extra_runs: 0, total_runs: 0, is_wicket: 0, batter: 'Rohit Sharma', bowler: 'Mitchell Starc', label: '0',
    })),
    { seq: 7, innings: 2, over_num: 0, ball_in_over: 1, is_legal: 1, runs_bat: 4, extra_type: null, extra_runs: 0, total_runs: 4, is_wicket: 0, batter: 'Travis Head', bowler: 'Jasprit Bumrah', label: '4' },
  ];
  const st = computeMatchState(oneOverMatch, balls);
  assert.equal(st.isMatchComplete, true);
  assert.equal(st.result, 'Australia won by 10 wickets');
});

test('computeMatchState detects defending team win by runs', () => {
  const oneOverMatch = { ...DEMO_MATCH, total_overs: 1 };
  const balls = [
    ...Array.from({ length: 6 }, (_, i) => ({
      seq: i + 1, innings: 1, over_num: 0, ball_in_over: i + 1, is_legal: 1, runs_bat: 2, extra_type: null, extra_runs: 0, total_runs: 2, is_wicket: 0, batter: 'Rohit Sharma', bowler: 'Mitchell Starc', label: '2',
    })),
    ...Array.from({ length: 6 }, (_, i) => ({
      seq: i + 7, innings: 2, over_num: 0, ball_in_over: i + 1, is_legal: 1, runs_bat: 1, extra_type: null, extra_runs: 0, total_runs: 1, is_wicket: 0, batter: 'Travis Head', bowler: 'Jasprit Bumrah', label: '1',
    })),
  ];
  const st = computeMatchState(oneOverMatch, balls);
  assert.equal(st.isMatchComplete, true);
  assert.equal(st.result, 'India won by 6 runs');
});

test('isOverLocked rejects past innings and allows future innings when unlocked', () => {
  const balls = Array.from({ length: 12 }, (_, i) => ({
    seq: i + 1, innings: 1, over_num: Math.floor(i / 6), ball_in_over: (i % 6) + 1, is_legal: 1, runs_bat: 1, extra_type: null, extra_runs: 0, total_runs: 1, is_wicket: 0, batter: 'Rohit Sharma', bowler: 'Mitchell Starc', label: '1',
  }));
  const st = computeMatchState(DEMO_MATCH, balls);
  assert.equal(isOverLocked(st, 1, 1), true);
  assert.equal(isOverLocked(st, 1, 2), true);
  assert.equal(isOverLocked(st, 2, 1), false);
});

test('prediction scoring boundary checks at 5/6 and 10/11', () => {
  assert.equal(scorePrediction('0-5', 5), 10);
  assert.equal(scorePrediction('0-5', 6), 3);
  assert.equal(scorePrediction('6-10', 6), 10);
  assert.equal(scorePrediction('6-10', 10), 10);
  assert.equal(scorePrediction('6-10', 11), 3);
  assert.equal(scorePrediction('11+', 11), 10);
  assert.equal(scorePrediction('11+', 5), 0);
});

test('target chased mid-over voids pending predictions for innings 2 partial over', () => {
  const repo = createDatabase(':memory:');
  const engine = createMatchEngine({ repo, wsHub: { broadcast: () => {} } });
  const fan = repo.createUser({ email: 'chase@test.com', passwordHash: 'x:y', name: 'ChaseFan', role: 'fan' });

  // Complete innings 1 (6 overs * 6 balls of 0 runs => target 1)
  for (let i = 0; i < 36; i++) {
    engine.stepBall('demo', { runs: 0 });
  }
  const pred = repo.createPrediction({
    matchId: 'demo',
    userId: fan.id,
    userName: fan.name,
    innings: 2,
    overNum: 1,
    bucket: '0-5',
  });
  // Chase target on very first ball of innings 2 over 1 -> partial over!
  engine.stepBall('demo', { runs: 4 });
  const updated = repo.getUserPredictions('demo', fan.id).find((p) => p.id === pred.id);
  assert.equal(updated.status, 'void');
  assert.equal(updated.points_awarded, 0);
  assert.equal(repo.getLeaderboard('demo').length, 0);
  repo.raw.close();
});

test('rate limiter isolates different users independently', async () => {
  const rl = createInMemoryRateLimiter({ max: 2, windowMs: 10_000 });
  assert.equal((await rl.check('alice')).allowed, true);
  assert.equal((await rl.check('alice')).allowed, true);
  assert.equal((await rl.check('alice')).allowed, false);
  assert.equal((await rl.check('bob')).allowed, true);
});

test('rate limiter reset clears single key or all keys', async () => {
  const rl = createInMemoryRateLimiter({ max: 1, windowMs: 10_000 });
  assert.equal((await rl.check('u1')).allowed, true);
  assert.equal((await rl.check('u1')).allowed, false);
  rl.reset('u1');
  assert.equal((await rl.check('u1')).allowed, true);
});

test('verifyGroundedAnswer allows valid subset of facts numbers and rejects invented decimals', () => {
  const facts = { topScorer: { name: 'Virat Kohli', runs: 28, balls: 14, strikeRate: '200.0' } };
  assert.equal(verifyGroundedAnswer('Virat Kohli has 28 runs off 14 balls (SR 200.0).', facts), true);
  assert.equal(verifyGroundedAnswer('Virat Kohli has 28 runs at SR 250.5.', facts), false);
});

test('verifyGroundedAnswer rejects unknown two-word player names', () => {
  const facts = { topScorer: { name: 'Rohit Sharma', runs: 12 } };
  assert.equal(verifyGroundedAnswer('Rohit Sharma leads with 12 runs.', facts), true);
  assert.equal(verifyGroundedAnswer('Brian Lara leads with 12 runs.', facts), false);
});

test('moderation rejects empty messages and messages over 400 chars', async () => {
  assert.equal((await moderateChatMessage('   ')).allowed, false);
  assert.equal((await moderateChatMessage('x'.repeat(401))).allowed, false);
});

test('signToken expires properly when ttl has passed', () => {
  const expired = signToken({ sub: 'u1', role: 'fan' }, 'sec', -10);
  assert.equal(verifyToken(expired, 'sec'), null);
});

test('verifyToken rejects malformed tokens', () => {
  assert.equal(verifyToken('', 'sec'), null);
  assert.equal(verifyToken('a.b', 'sec'), null);
  assert.equal(verifyToken('not.a.validjwt', 'sec'), null);
});

test('db enforces unique prediction per user per match per innings per over', () => {
  const repo = createDatabase(':memory:');
  const fan = repo.createUser({ email: 'dup@test.com', passwordHash: 'x:y', name: 'DupFan', role: 'fan' });
  repo.createPrediction({ matchId: 'demo', userId: fan.id, userName: fan.name, innings: 1, overNum: 1, bucket: '0-5' });
  assert.throws(() => {
    repo.createPrediction({ matchId: 'demo', userId: fan.id, userName: fan.name, innings: 1, overNum: 1, bucket: '6-10' });
  }, /UNIQUE/);
  repo.raw.close();
});

test('db getBallsSince returns strictly ascending balls after seq', () => {
  const repo = createDatabase(':memory:');
  const engine = createMatchEngine({ repo, wsHub: { broadcast: () => {} } });
  for (let i = 0; i < 5; i++) engine.stepBall('demo', { runs: 1 });
  const after2 = repo.getBallsSince('demo', 2);
  assert.deepEqual(after2.map((b) => b.seq), [3, 4, 5]);
  repo.raw.close();
});

test('buildGroundedCommentary covers wicket, wide, no-ball, leg-bye, four, six, dot', () => {
  const st = computeMatchState(DEMO_MATCH, []);
  st.currentScore.runs = 10;
  st.currentScore.wickets = 1;
  const base = { seq: 1, over_num: 0, ball_in_over: 1, batter: 'A', bowler: 'B', runs_bat: 0, extra_type: null, extra_runs: 0, is_wicket: 0 };
  assert.match(buildGroundedCommentary({ ...base, is_wicket: 1, wicket_type: 'Bowled', dismissed_batter: 'A' }, st), /WICKET|Gone|breakthrough/i);
  assert.match(buildGroundedCommentary({ ...base, extra_type: 'WD', extra_runs: 1 }, st), /Wide/i);
  assert.match(buildGroundedCommentary({ ...base, extra_type: 'NB', extra_runs: 1 }, st), /No-ball/i);
  assert.match(buildGroundedCommentary({ ...base, extra_type: 'LB', extra_runs: 1 }, st), /leg bye/i);
  assert.match(buildGroundedCommentary({ ...base, runs_bat: 4 }, st), /FOUR|boundary|fence/i);
  assert.match(buildGroundedCommentary({ ...base, runs_bat: 6 }, st), /SIX|Maximum|Huge/i);
  assert.match(buildGroundedCommentary({ ...base, runs_bat: 0 }, st), /Dot|No run/i);
});
