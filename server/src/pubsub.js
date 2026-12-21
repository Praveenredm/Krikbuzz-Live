import { EventEmitter } from 'node:events';
import { config } from './config.js';

/**
 * Pub/Sub abstraction for WebSocket fan-out.
 * - Default: in-process EventEmitter (zero extra infra).
 * - Horizontal scaling (G1): set REDIS_URL to fan out across 2+ server instances
 *   using Redis PUBLISH/SUBSCRIBE (requires optional `redis` package).
 */
export async function createPubSub() {
  const emitter = new EventEmitter();
  emitter.setMaxListeners(100);

  if (config.redisUrl) {
    try {
      const redis = await import('redis');
      const pub = redis.createClient({ url: config.redisUrl });
      const sub = pub.duplicate();
      pub.on('error', (err) => console.error('[redis-pub]', err.message));
      sub.on('error', (err) => console.error('[redis-sub]', err.message));
      await Promise.all([pub.connect(), sub.connect()]);

      const channel = 'krikbuzz:events';
      await sub.subscribe(channel, (raw) => {
        try {
          const msg = JSON.parse(raw);
          emitter.emit('message', msg);
        } catch {
          // ignore malformed event
        }
      });

      console.log(`[pubsub] Redis pub/sub connected (${config.instanceId})`);
      return {
        mode: 'redis',
        publish(payload) {
          pub.publish(channel, JSON.stringify(payload)).catch((err) => {
            console.error('[redis-publish-err]', err.message);
          });
        },
        onMessage(handler) {
          emitter.on('message', handler);
          return () => emitter.off('message', handler);
        },
        async close() {
          await Promise.all([pub.quit(), sub.quit()]);
        },
      };
    } catch (err) {
      console.warn(`[pubsub] REDIS_URL set but unavailable (${err.message}); falling back to in-memory hub.`);
    }
  }

  return {
    mode: 'memory',
    publish(payload) {
      emitter.emit('message', payload);
    },
    onMessage(handler) {
      emitter.on('message', handler);
      return () => emitter.off('message', handler);
    },
    async close() {},
  };
}
