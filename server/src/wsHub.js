import { WebSocketServer, WebSocket } from 'ws';
import { computeMatchState } from './engine.js';

export function formatBallMessage(ball) {
  return {
    type: 'ball',
    matchId: ball.match_id,
    seq: ball.seq,
    innings: ball.innings,
    over: ball.over_num,
    ballInOver: ball.ball_in_over,
    overLabel: `${ball.over_num}.${ball.ball_in_over}`,
    isLegal: Boolean(ball.is_legal),
    runsBat: ball.runs_bat,
    extraType: ball.extra_type,
    extraRuns: ball.extra_runs,
    totalRuns: ball.total_runs,
    isWicket: Boolean(ball.is_wicket),
    wicketType: ball.wicket_type,
    dismissedBatter: ball.dismissed_batter,
    batter: ball.batter,
    bowler: ball.bowler,
    label: ball.label,
    commentary: ball.commentary || null,
    createdAt: ball.created_at,
  };
}

export function createWsHub({ server, repo, pubsub }) {
  const wss = new WebSocketServer({ noServer: true });
  // Map<matchId, Set<ClientEntry>>
  const rooms = new Map();

  function getRoom(matchId) {
    if (!rooms.has(matchId)) {
      rooms.set(matchId, new Set());
    }
    return rooms.get(matchId);
  }

  function safeSend(ws, raw) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(raw);
    }
  }

  function deliverToRoom(matchId, payload) {
    const room = rooms.get(matchId);
    if (!room || room.size === 0) return;
    const raw = JSON.stringify(payload);
    for (const entry of room) {
      if (entry.ws.readyState !== WebSocket.OPEN) continue;
      if (payload.type === 'match_reset') {
        entry.lastSentSeq = 0;
        if (entry.replaying) {
          entry.buffer.push({ payload, raw });
        } else {
          entry.ws.send(raw);
        }
        continue;
      }
      if (entry.replaying) {
        entry.buffer.push({ payload, raw });
      } else {
        if (payload.type === 'ball' && payload.seq <= entry.lastSentSeq) {
          continue;
        }
        if (payload.type === 'ball') {
          entry.lastSentSeq = payload.seq;
        }
        entry.ws.send(raw);
      }
    }
  }

  // Subscribe to pub/sub (in-memory or Redis for multi-instance G1)
  const unsubscribe = pubsub.onMessage((msg) => {
    if (msg && msg.matchId && msg.payload) {
      deliverToRoom(msg.matchId, msg.payload);
    }
  });

  function broadcast(matchId, payload) {
    pubsub.publish({ matchId, payload });
  }

  function handleUpgrade(req, socket, head) {
    let url;
    try {
      url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    } catch {
      socket.destroy();
      return;
    }

    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }

    const matchId = url.searchParams.get('matchId') || 'demo';
    const sinceParam = url.searchParams.get('since');
    const sinceSeq = sinceParam !== null && sinceParam !== '' ? Math.max(0, Number(sinceParam) || 0) : null;

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req, { matchId, sinceSeq });
    });
  }

  server.on('upgrade', handleUpgrade);

  wss.on('connection', (ws, _req, { matchId, sinceSeq }) => {
    const match = repo.getMatch(matchId);
    if (!match) {
      safeSend(ws, JSON.stringify({ type: 'error', error: `Match '${matchId}' not found` }));
      ws.close(1008, 'Match not found');
      return;
    }

    const room = getRoom(matchId);
    const entry = {
      ws,
      matchId,
      replaying: true,
      buffer: [],
      lastSentSeq: sinceSeq !== null ? sinceSeq : 0,
      isAlive: true,
    };
    room.add(entry);

    ws.on('pong', () => {
      entry.isAlive = true;
    });

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg.type === 'ping') {
          safeSend(ws, JSON.stringify({ type: 'pong', ts: Date.now() }));
        }
      } catch {
        // ignore invalid client frames
      }
    });

    ws.on('close', () => {
      room.delete(entry);
      if (room.size === 0) rooms.delete(matchId);
    });

    ws.on('error', () => {
      room.delete(entry);
    });

    // Replay-before-live guarantee
    try {
      const replaySince = sinceSeq !== null ? sinceSeq : 0;
      const missedBalls = sinceSeq !== null ? repo.getBallsSince(matchId, replaySince) : [];
      const allBalls = repo.getBalls(matchId);
      const state = computeMatchState(match, allBalls);

      safeSend(
        ws,
        JSON.stringify({
          type: 'welcome',
          matchId,
          since: sinceSeq,
          latestSeq: state.lastSeq,
          replayedCount: missedBalls.length,
          connectedClients: room.size,
        })
      );

      // Send missed balls strictly in ascending seq order
      for (const ball of missedBalls) {
        if (ball.seq <= entry.lastSentSeq) continue;
        safeSend(ws, JSON.stringify(formatBallMessage(ball)));
        entry.lastSentSeq = ball.seq;
      }

      // Send current score snapshot
      safeSend(ws, JSON.stringify({ type: 'score', matchId, state }));

      // If fresh connection without since, remember current latestSeq so we don't duplicate
      if (sinceSeq === null) {
        entry.lastSentSeq = Math.max(entry.lastSentSeq, state.lastSeq);
      }

      // Flush buffered live events that arrived during replay, deduplicating by seq
      while (entry.buffer.length > 0) {
        const item = entry.buffer.shift();
        if (item.payload.type === 'match_reset') {
          entry.lastSentSeq = 0;
          safeSend(ws, item.raw);
          continue;
        }
        if (item.payload.type === 'ball') {
          if (item.payload.seq <= entry.lastSentSeq) continue;
          entry.lastSentSeq = item.payload.seq;
        }
        safeSend(ws, item.raw);
      }
      entry.replaying = false;
    } catch (err) {
      entry.replaying = false;
      console.error('[ws-replay-error]', err);
    }
  });

  // Heartbeat every 30s to clean up dead sockets
  const heartbeat = setInterval(() => {
    for (const room of rooms.values()) {
      for (const entry of room) {
        if (!entry.isAlive) {
          entry.ws.terminate();
          room.delete(entry);
          continue;
        }
        entry.isAlive = false;
        if (entry.ws.readyState === WebSocket.OPEN) {
          entry.ws.ping();
        }
      }
    }
  }, 30_000);
  heartbeat.unref();

  return {
    broadcast,
    getStats() {
      const counts = {};
      let total = 0;
      for (const [mId, set] of rooms.entries()) {
        counts[mId] = set.size;
        total += set.size;
      }
      return { totalClients: total, rooms: counts };
    },
    close() {
      clearInterval(heartbeat);
      unsubscribe();
      wss.close();
    },
  };
}
