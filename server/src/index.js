import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { config, ROOT_DIR } from './config.js';
import { createDatabase } from './db.js';
import { createPubSub } from './pubsub.js';
import { createWsHub } from './wsHub.js';
import { createMatchEngine } from './simulator.js';
import { createApiRouter } from './routes.js';
import { createRateLimiter } from './rateLimiter.js';
import { getAIStatus } from './ai.js';

export async function createServer(options = {}) {
  const dbPath = options.dbPath ?? config.dbPath;
  const autoSimulate = options.autoSimulate ?? config.autoSimulate;

  const repo = createDatabase(dbPath);
  const pubsub = await createPubSub();
  const chatRateLimiter =
    options.chatRateLimiter ??
    (await createRateLimiter({
      max: config.chatRateLimitMax,
      windowMs: config.chatRateLimitWindowMs,
      prefix: 'krikbuzz:rl:chat:',
    }));
  const askRateLimiter =
    options.askRateLimiter ??
    (await createRateLimiter({
      max: config.askRateLimitMax,
      windowMs: config.askRateLimitWindowMs,
      prefix: 'krikbuzz:rl:ask:',
    }));
  const loginRateLimiter = options.loginRateLimiter ?? (await createRateLimiter({
    max: config.loginThrottleMax,
    windowMs: config.loginThrottleWindowMs,
    prefix: 'krikbuzz:rl:login:',
  }));
  const app = express();

  app.use(cors());
  app.use(express.json({ limit: '256kb' }));

  const server = http.createServer(app);
  const wsHub = createWsHub({ server, repo, pubsub });
  const matchEngine = createMatchEngine({ repo, wsHub });

  app.use('/api', createApiRouter({ repo, wsHub, matchEngine, pubsub, chatRateLimiter, askRateLimiter, loginRateLimiter }));

  // Serve built frontend in production if present
  const clientDist = path.join(ROOT_DIR, 'client', 'dist');
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get('/{*splat}', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
        return next();
      }
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  // Error handler
  app.use((err, _req, res, _next) => {
    console.error('[api-error]', err);
    res.status(500).json({ error: 'Internal server error' });
  });

  if (autoSimulate) {
    // Seed a couple of balls on fresh empty DB so new fans see live context immediately
    const existingBalls = repo.getBalls('demo');
    if (existingBalls.length === 0) {
      matchEngine.stepBall('demo', { runs: 4 });
      matchEngine.stepBall('demo', { runs: 1 });
      matchEngine.stepBall('demo', { runs: 0 });
    }
    matchEngine.startSimulator('demo');
  }

  async function close() {
    matchEngine.stopAll();
    wsHub.close();
    await pubsub.close();
    if (!options.chatRateLimiter) await chatRateLimiter.close();
    if (!options.askRateLimiter) await askRateLimiter.close();
    if (!options.loginRateLimiter) await loginRateLimiter.close();
    await new Promise((resolve) => server.close(resolve));
    try {
      repo.raw.close();
    } catch {
      // ignore
    }
  }

  return { app, server, repo, wsHub, matchEngine, pubsub, close };
}

// Start directly when executed as main module
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  createServer().then(({ server, pubsub }) => {
    server.listen(config.port, '0.0.0.0', () => {
      const ai = getAIStatus();
      console.log(`\n🏏 Krikbuzz Live server running on http://0.0.0.0:${config.port}`);
      console.log(`   WS endpoint:  ws://localhost:${config.port}/ws?matchId=demo&since=0`);
      console.log(`   Pub/Sub mode: ${pubsub.mode} (${config.instanceId})`);
      console.log(`   AI mode:      ${ai.provider}`);
      console.log(`   DB path:      ${config.dbPath}`);
      console.log(`   Admin email:  ${config.adminEmail} (password set via ADMIN_PASSWORD or generated on first boot)\n`);
    });
  });
}

// Lazy serverless handler export for platforms that import this module instead of running CMD
let serverlessAppPromise = null;
export default async function handler(req, res) {
  if (!serverlessAppPromise) {
    serverlessAppPromise = createServer({ autoSimulate: false }).then((srv) => srv.app);
  }
  const app = await serverlessAppPromise;
  return app(req, res);
}
