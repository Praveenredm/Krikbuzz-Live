import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '../..');

function loadEnvFile(envPath) {
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let val = line.slice(eqIndex + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadEnvFile(path.join(ROOT_DIR, '.env'));

export const DEFAULT_JWT_SECRET_PLACEHOLDER = 'change-this-secret-in-production';

export function resolveJwtSecret(env = process.env) {
  const isProd = env.NODE_ENV === 'production';
  const provided = (env.JWT_SECRET || '').trim();

  if (isProd) {
    if (!provided || provided === DEFAULT_JWT_SECRET_PLACEHOLDER || provided === 'krikbuzz-dev-secret-change-me-in-prod') {
      throw new Error('FATAL: JWT_SECRET must be set to a strong non-default value when NODE_ENV=production.');
    }
    return provided;
  }

  if (!provided || provided === DEFAULT_JWT_SECRET_PLACEHOLDER) {
    const generated = crypto.randomBytes(32).toString('hex');
    console.warn('[auth] WARNING: JWT_SECRET not set — generated ephemeral random secret for this dev process. Tokens will invalidate on restart.');
    return generated;
  }

  return provided;
}

const resolvedJwtSecret = resolveJwtSecret(process.env);
const envAdminPassword = (process.env.ADMIN_PASSWORD || '').trim();

const defaultDbPath = process.env.VERCEL
  ? path.join('/tmp', 'krikbuzz.db')
  : path.join(ROOT_DIR, 'data', 'krikbuzz.db');

export const config = {
  port: Number(process.env.PORT || 3001),
  nodeEnv: process.env.NODE_ENV || 'development',
  jwtSecret: resolvedJwtSecret,
  jwtExpiresInSec: Number(process.env.JWT_EXPIRES_IN_SEC || 60 * 60 * 24 * 7),
  dbPath: process.env.DB_PATH
    ? path.resolve(ROOT_DIR, process.env.DB_PATH)
    : defaultDbPath,
  adminEmail: (process.env.ADMIN_EMAIL || 'admin@krikbuzz.live').toLowerCase(),
  adminPassword: envAdminPassword || null, // null triggers random one-time generation on first DB seed
  adminName: process.env.ADMIN_NAME || 'Match Admin',
  minPasswordLength: 8,
  loginThrottleMax: Number(process.env.LOGIN_THROTTLE_MAX || 5),
  loginThrottleWindowMs: Number(process.env.LOGIN_THROTTLE_WINDOW_MS || 15 * 60 * 1000),
  askRateLimitMax: Number(process.env.ASK_RATE_LIMIT_MAX || 20),
  askRateLimitWindowMs: Number(process.env.ASK_RATE_LIMIT_WINDOW_MS || 60 * 1000),
  simIntervalMs: Math.max(500, Number(process.env.SIM_INTERVAL_MS || 2500)),
  demoOvers: Math.max(2, Number(process.env.DEMO_OVERS || 6)),
  autoSimulate: process.env.AUTO_SIMULATE !== 'false',
  redisUrl: process.env.REDIS_URL || '',
  instanceId: process.env.INSTANCE_ID || `inst-${process.pid}`,
  chatRateLimitMax: Number(process.env.CHAT_RATE_LIMIT_MAX || 5),
  chatRateLimitWindowMs: Number(process.env.CHAT_RATE_LIMIT_WINDOW_MS || 10_000),
  ai: {
    geminiKey: process.env.GEMINI_API_KEY || '',
    geminiModel: process.env.GEMINI_MODEL || 'gemini-2.0-flash',
    groqKey: process.env.GROQ_API_KEY || '',
    groqModel: process.env.GROQ_MODEL || 'llama-3.1-8b-instant',
    openrouterKey: process.env.OPENROUTER_API_KEY || '',
    openrouterModel: process.env.OPENROUTER_MODEL || 'google/gemini-2.0-flash-001',
    openaiKey: process.env.OPENAI_API_KEY || '',
    openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
  },
};
