import WebSocket from '../server/node_modules/ws/index.js';

/**
 * Standalone realtime load benchmark against a running Krikbuzz Live server.
 *
 * Usage:
 *   BASE_HTTP=http://127.0.0.1:3001 ADMIN_EMAIL=admin@krikbuzz.live ADMIN_PASSWORD=... node tests/load.js
 *
 * Options:
 *   CLIENTS=50        Number of concurrent WebSocket clients
 *   EDITIONS=3        Number of consecutive editions to drive
 *   BALLS_PER_ED=12   Number of balls to bowl per edition (after reset)
 */

const BASE_HTTP = process.env.BASE_HTTP || 'http://127.0.0.1:3001';
const BASE_WS = BASE_HTTP.replace(/^http/, 'ws') + '/ws?matchId=demo';
const CLIENTS = Number(process.env.CLIENTS || 50);
const EDITIONS = Number(process.env.EDITIONS || 3);
const BALLS_PER_ED = Number(process.env.BALLS_PER_ED || 12);
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@krikbuzz.live';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

function openClient(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const waiters = new Map();
    const seen = new Set();
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'match_reset') {
          seen.clear();
          return;
        }
        if (msg.type === 'ball') {
          const ts = Date.now();
          if (seen.has(msg.seq)) {
            console.error(`Duplicate seq=${msg.seq} detected!`);
          }
          seen.add(msg.seq);
          const fn = waiters.get(msg.seq);
          if (fn) {
            waiters.delete(msg.seq);
            fn(ts);
          }
        }
      } catch {
        // ignore
      }
    });
    ws.once('open', () => resolve({ ws, waiters, seen }));
    ws.once('error', reject);
  });
}

async function main() {
  if (!ADMIN_PASSWORD) {
    console.error('Set ADMIN_PASSWORD env var to run tests/load.js against a live server.');
    process.exit(1);
  }

  const loginRes = await fetch(`${BASE_HTTP}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  });
  const login = await loginRes.json();
  if (!loginRes.ok || !login.token) {
    console.error('Admin login failed:', login);
    process.exit(1);
  }
  const token = login.token;

  console.log(`Connecting ${CLIENTS} WebSocket clients to ${BASE_WS}...`);
  const clients = await Promise.all(Array.from({ length: CLIENTS }, () => openClient(BASE_WS)));
  const allLatencies = [];
  const perBallMax = [];

  for (let ed = 1; ed <= EDITIONS; ed++) {
    await fetch(`${BASE_HTTP}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ action: 'reset' }),
    });
    await new Promise((r) => setTimeout(r, 80));

    for (let b = 1; b <= BALLS_PER_ED; b++) {
      const t0 = Date.now();
      const waiters = clients.map(
        (c) =>
          new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(`Timeout ed=${ed} seq=${b}`)), 1000);
            c.waiters.set(b, (ts) => {
              clearTimeout(timer);
              resolve(ts - t0);
            });
          })
      );

      await fetch(`${BASE_HTTP}/api/matches/demo/simulate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ runs: b % 7 === 0 ? 6 : b % 4 === 0 ? 4 : 1 }),
      });

      const ballLatencies = await Promise.all(waiters);
      allLatencies.push(...ballLatencies);
      perBallMax.push(Math.max(...ballLatencies));
    }
    console.log(`Edition ${ed}/${EDITIONS} complete (${BALLS_PER_ED} balls x ${CLIENTS} clients)`);
  }

  for (const c of clients) c.ws.close();

  allLatencies.sort((a, b) => a - b);
  perBallMax.sort((a, b) => a - b);
  console.log('\nLatency summary (ms, loopback):');
  console.log(`  Total deliveries: ${allLatencies.length}`);
  console.log(`  p50: ${percentile(allLatencies, 50)} ms`);
  console.log(`  p95: ${percentile(allLatencies, 95)} ms`);
  console.log(`  max: ${allLatencies[allLatencies.length - 1]} ms`);
  console.log(`  Worst per-ball max: ${perBallMax[perBallMax.length - 1]} ms`);
}

main().catch((err) => {
  console.error('Load test failed:', err);
  process.exit(1);
});
