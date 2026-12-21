import express from 'express';
import { hashPassword, verifyPassword, signToken, createAuthMiddleware } from './auth.js';
import { computeMatchState, isValidBucket, isOverLocked, getNextPredictableOver, isNextPredictableOver } from './engine.js';
import { moderateChatMessage, answerMatchQuestion, getAIStatus } from './ai.js';
import { formatBallMessage } from './wsHub.js';
import { config } from './config.js';

export function createApiRouter({ repo, wsHub, matchEngine, pubsub, chatRateLimiter, askRateLimiter, loginRateLimiter }) {
  const router = express.Router();
  const { authenticate, optionalAuth, requireAdmin } = createAuthMiddleware((id) => repo.getUserById(id));
  const AUTH_COOKIE = 'krikbuzz_token';

  function setAuthCookie(res, token) {
    res.cookie(AUTH_COOKIE, token, {
      httpOnly: true,
      sameSite: 'strict',
      secure: config.nodeEnv === 'production',
      path: '/',
      maxAge: config.jwtExpiresInSec * 1000,
    });
  }

  function getLoginThrottleKey(email, req) {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    return `${email}::${ip}`;
  }
  function checkChatRateLimit(userId) {
    return chatRateLimiter.check(userId);
  }

  // Health check (required contract)
  router.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      uptimeSec: Math.round(process.uptime()),
      ai: getAIStatus(),
      pubsub: pubsub.mode,
      ws: wsHub.getStats(),
      simulatorRunning: matchEngine.isRunning('demo'),
    });
  });

  // Auth: Signup (always assigns role 'fan')
  router.post('/auth/signup', (req, res) => {
    const { email, password, name } = req.body || {};
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanName = String(name || '').trim();
    const cleanPass = String(password || '');

    if (!cleanEmail || !cleanEmail.includes('@')) {
      return res.status(400).json({ error: 'A valid email address is required' });
    }
    if (cleanPass.length < config.minPasswordLength) {
      return res.status(400).json({ error: `Password must be at least ${config.minPasswordLength} characters` });
    }
    if (!cleanName || cleanName.length < 2) {
      return res.status(400).json({ error: 'Name must be at least 2 characters' });
    }

    const existing = repo.getUserByEmail(cleanEmail);
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists' });
    }

    const user = repo.createUser({
      email: cleanEmail,
      passwordHash: hashPassword(cleanPass),
      name: cleanName.slice(0, 60),
      role: 'fan',
    });

    const token = signToken({ sub: user.id, role: user.role, name: user.name });
    setAuthCookie(res, token);
    return res.status(201).json({
      token,
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
    });
  });

  // Auth: Login (with failed-attempt throttling: 5 per email+IP per 15 min)
  router.post('/auth/login', async (req, res) => {
    const { email, password } = req.body || {};
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanPass = String(password || '');

    if (!cleanEmail || !cleanPass) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const throttleKey = getLoginThrottleKey(cleanEmail, req);
    const throttle = await loginRateLimiter.check(throttleKey);
    if (!throttle.allowed) {
      res.set('Retry-After', String(throttle.retryAfterSec));
      return res.status(429).json({
        error: 'Too many failed login attempts. Please try again later.',
        retryAfterSec: throttle.retryAfterSec,
      });
    }

    const user = repo.getUserByEmail(cleanEmail);
    if (!user || !verifyPassword(cleanPass, user.password_hash)) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    await loginRateLimiter.reset(throttleKey);
    const token = signToken({ sub: user.id, role: user.role, name: user.name });
    setAuthCookie(res, token);
    return res.json({
      token,
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
    });
  });

  router.post('/auth/logout', (_req, res) => {
    res.clearCookie(AUTH_COOKIE, {
      httpOnly: true,
      sameSite: 'strict',
      secure: config.nodeEnv === 'production',
      path: '/',
    });
    res.json({ status: 'ok' });
  });

  router.get('/auth/me', authenticate, (req, res) => {
    res.json({ user: req.user });
  });

  // Matches list
  router.get('/matches', (_req, res) => {
    const rows = repo.listMatches();
    const matches = rows.map((m) => {
      const balls = repo.getBalls(m.id);
      const state = computeMatchState(m, balls);
      return {
        id: m.id,
        title: m.title,
        teamA: m.team_a,
        teamB: m.team_b,
        venue: m.venue,
        toss: m.toss,
        totalOvers: m.total_overs,
        status: state.status,
        edition: m.edition,
        lastSeq: state.lastSeq,
        currentScore: {
          battingTeam: state.currentScore.battingTeam,
          runs: state.currentScore.runs,
          wickets: state.currentScore.wickets,
          overs: state.currentScore.overs,
          runRate: state.currentScore.runRate,
        },
        result: state.result,
      };
    });
    res.json({ matches });
  });

  // Single match full state + summaries
  router.get('/matches/:id', optionalAuth, (req, res) => {
    const match = repo.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });

    const balls = repo.getBalls(match.id);
    const state = computeMatchState(match, balls);
    const summaries = repo.getInningsSummaries(match.id);
    const myPredictions = req.user ? repo.getUserPredictions(match.id, req.user.id) : [];

    res.json({
      match: {
        id: match.id,
        title: match.title,
        teamA: match.team_a,
        teamB: match.team_b,
        venue: match.venue,
        toss: match.toss,
        totalOvers: match.total_overs,
        status: state.status,
        edition: match.edition,
      },
      state,
      summaries,
      myPredictions,
      simulatorRunning: matchEngine.isRunning(match.id),
    });
  });

  // Balls since seq (required contract)
  router.get('/matches/:id/balls', (req, res) => {
    const match = repo.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });

    const since = Math.max(0, Number(req.query.since || 0) || 0);
    const rows = repo.getBallsSince(match.id, since);
    const balls = rows.map(formatBallMessage);
    res.json({ balls, since, latestSeq: balls.length ? balls[balls.length - 1].seq : since });
  });

  // Predictions: GET my predictions
  router.get('/matches/:id/predictions', authenticate, (req, res) => {
    const match = repo.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });

    const predictions = repo.getUserPredictions(match.id, req.user.id);
    res.json({ predictions });
  });

  // Predictions: POST (required contract)
  router.post('/matches/:id/predictions', authenticate, (req, res) => {
    const match = repo.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });

    const { innings, over, bucket } = req.body || {};
    const innNum = Number(innings);
    const overNum = Number(over);

    if (![1, 2].includes(innNum)) {
      return res.status(400).json({ error: 'innings must be 1 or 2' });
    }
    if (!Number.isInteger(overNum) || overNum < 1 || overNum > match.total_overs) {
      return res.status(400).json({ error: `over must be an integer between 1 and ${match.total_overs}` });
    }
    if (!isValidBucket(bucket)) {
      return res.status(400).json({ error: 'bucket must be one of "0-5", "6-10", or "11+"' });
    }

    const balls = repo.getBalls(match.id);
    const state = computeMatchState(match, balls);

    if (isOverLocked(state, innNum, overNum)) {
      return res.status(409).json({
        error: `Predictions for innings ${innNum}, over ${overNum} are locked because the over has already started.`,
      });
    }

    const nextOpen = getNextPredictableOver(state);
    if (!isNextPredictableOver(state, innNum, overNum)) {
      return res.status(409).json({
        error: nextOpen
          ? `Predictions are only accepted for the next unlocked over (innings ${nextOpen.innings}, over ${nextOpen.over}).`
          : 'No more overs are open for predictions in this match.',
        nextOpen,
      });
    }

    try {
      const prediction = repo.createPrediction({
        matchId: match.id,
        userId: req.user.id,
        userName: req.user.name,
        innings: innNum,
        overNum,
        bucket,
      });
      return res.status(201).json({ prediction });
    } catch (err) {
      if (String(err.message).includes('UNIQUE')) {
        return res.status(409).json({
          error: `You have already submitted a prediction for innings ${innNum}, over ${overNum}.`,
        });
      }
      throw err;
    }
  });

  // Leaderboard (required contract)
  router.get('/matches/:id/leaderboard', (req, res) => {
    const match = repo.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });

    const leaderboard = repo.getLeaderboard(match.id);
    res.json({ leaderboard });
  });

  // Chat: history
  router.get('/matches/:id/chat', (req, res) => {
    const match = repo.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });

    const messages = repo.getRecentChat(match.id, 60);
    res.json({ messages });
  });

  // Chat: POST (required contract, rate limited 5/10s, AI moderation 422)
  router.post('/matches/:id/chat', authenticate, async (req, res) => {
    const match = repo.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });

    const text = String(req.body?.text || '').trim();
    if (!text) {
      return res.status(400).json({ error: 'Message text is required' });
    }

    const rate = await checkChatRateLimit(req.user.id);
    if (!rate.allowed) {
      res.set('Retry-After', String(rate.retryAfterSec));
      return res.status(429).json({
        error: `Rate limit exceeded: max ${config.chatRateLimitMax} messages per ${config.chatRateLimitWindowMs / 1000} seconds.`,
        retryAfterSec: rate.retryAfterSec,
      });
    }

    const moderation = await moderateChatMessage(text);
    if (!moderation.allowed) {
      return res.status(422).json({
        error: moderation.reason || 'Message blocked by AI moderation',
        moderated: true,
      });
    }

    const saved = repo.insertChatMessage({
      matchId: match.id,
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      text,
    });

    wsHub.broadcast(match.id, {
      type: 'chat',
      matchId: match.id,
      message: saved,
    });

    return res.status(201).json({ message: saved });
  });

  // Ask the match (required contract, per-IP rate limit 20/min, 300-char cap)
  router.post('/matches/:id/ask', async (req, res) => {
    const match = repo.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });

    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const rate = await askRateLimiter.check(`ask:${ip}`);
    if (!rate.allowed) {
      res.set('Retry-After', String(rate.retryAfterSec));
      return res.status(429).json({
        error: `Rate limit exceeded: max ${config.askRateLimitMax} questions per minute.`,
        retryAfterSec: rate.retryAfterSec,
      });
    }

    const question = String(req.body?.question || '').trim();
    if (!question) {
      return res.status(400).json({ error: 'question is required' });
    }
    if (question.length > 300) {
      return res.status(400).json({ error: 'question must be 300 characters or fewer' });
    }

    const balls = repo.getBalls(match.id);
    const state = computeMatchState(match, balls);
    const summaries = repo.getInningsSummaries(match.id);

    const answer = await answerMatchQuestion({ question, match, state, balls, summaries });
    return res.json({ answer });
  });

  // Simulate (required contract: ADMIN ONLY)
  router.post('/matches/:id/simulate', authenticate, requireAdmin, (req, res) => {
    const match = repo.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });

    const body = req.body || {};
    const action = body.action || 'step';

    if (action === 'start') {
      matchEngine.startSimulator(match.id);
      return res.json({ status: 'started', running: true });
    }
    if (action === 'pause' || action === 'stop') {
      matchEngine.stopSimulator(match.id);
      return res.json({ status: 'paused', running: false });
    }
    if (action === 'reset') {
      const result = matchEngine.resetDemo(match.id);
      return res.json({ status: 'reset', state: result.state });
    }

    const override = {};
    if (body.runs !== undefined) override.runs = Number(body.runs);
    if (body.extraType !== undefined) override.extraType = body.extraType;
    if (body.extraRuns !== undefined) override.extraRuns = Number(body.extraRuns);
    if (body.isWicket !== undefined) override.isWicket = Boolean(body.isWicket);
    if (body.wicketType !== undefined) override.wicketType = body.wicketType;

    const result = matchEngine.stepBall(match.id, override);
    return res.json({ status: 'ok', ball: result.ball, state: result.state });
  });

  return router;
}
