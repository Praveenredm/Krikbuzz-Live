import crypto from 'node:crypto';
import { config } from './config.js';

/**
 * Atomic Redis sliding-window rate limiter using Lua script.
 * KEYS[1]: sorted-set key
 * ARGV[1]: now (ms)
 * ARGV[2]: windowStart (ms)
 * ARGV[3]: maxRequests
 * ARGV[4]: windowMs
 * ARGV[5]: unique member id
 * Returns { allowed (1|0), retryAfterSec }
 */
const SLIDING_WINDOW_LUA = `
  local key = KEYS[1]
  local now = tonumber(ARGV[1])
  local windowStart = tonumber(ARGV[2])
  local maxReq = tonumber(ARGV[3])
  local windowMs = tonumber(ARGV[4])
  local member = ARGV[5]

  redis.call('ZREMRANGEBYSCORE', key, '-inf', windowStart)
  local count = redis.call('ZCARD', key)
  if count >= maxReq then
    local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
    local oldestTs = now
    if oldest and oldest[2] then
      oldestTs = tonumber(oldest[2])
    end
    local retryAfterSec = math.max(1, math.ceil((oldestTs + windowMs - now) / 1000))
    return {0, retryAfterSec}
  end

  redis.call('ZADD', key, now, member)
  redis.call('PEXPIRE', key, windowMs)
  return {1, 0}
`;

export function createInMemoryRateLimiter({ max, windowMs, clock = () => Date.now() }) {
  const buckets = new Map();

  return {
    mode: 'memory',
    async check(key) {
      const now = clock();
      const windowStart = now - windowMs;
      const existing = (buckets.get(key) || []).filter((ts) => ts > windowStart);
      if (existing.length >= max) {
        const retryAfterSec = Math.max(1, Math.ceil((existing[0] + windowMs - now) / 1000));
        buckets.set(key, existing);
        return { allowed: false, retryAfterSec, remaining: 0 };
      }
      existing.push(now);
      buckets.set(key, existing);
      return { allowed: true, retryAfterSec: 0, remaining: Math.max(0, max - existing.length) };
    },
    reset(key) {
      if (key) buckets.delete(key);
      else buckets.clear();
    },
    async close() {},
  };
}

export async function createRedisRateLimiter({ url, prefix = 'krikbuzz:rl:', max, windowMs }) {
  const redis = await import('redis');
  const client = redis.createClient({ url });
  client.on('error', (err) => console.error('[redis-ratelimit]', err.message));
  await client.connect();

  return {
    mode: 'redis',
    async check(key) {
      const now = Date.now();
      const windowStart = now - windowMs;
      const member = `${now}-${crypto.randomUUID()}`;
      const result = await client.eval(SLIDING_WINDOW_LUA, {
        keys: [`${prefix}${key}`],
        arguments: [String(now), String(windowStart), String(max), String(windowMs), member],
      });
      const allowed = Number(result?.[0]) === 1;
      const retryAfterSec = Number(result?.[1] || 0);
      return { allowed, retryAfterSec };
    },
    async reset(key) {
      if (key) await client.del(`${prefix}${key}`);
    },
    async close() {
      await client.quit();
    },
  };
}

export async function createRateLimiter({ max, windowMs, prefix = 'krikbuzz:rl:', redisUrl = config.redisUrl }) {
  if (redisUrl) {
    try {
      const limiter = await createRedisRateLimiter({ url: redisUrl, prefix, max, windowMs });
      console.log(`[ratelimit] Redis sliding-window limiter enabled (${prefix})`);
      return limiter;
    } catch (err) {
      console.warn(`[ratelimit] REDIS_URL unavailable (${err.message}); falling back to in-memory limiter.`);
    }
  }
  return createInMemoryRateLimiter({ max, windowMs });
}
