import { useEffect, useRef, useState } from 'react';
import type { BallMessage, ChatMessage, InningsSummary, LeaderboardEntry, MatchState } from '../types';

export type ConnectionStatus = 'connecting' | 'live' | 'reconnecting' | 'offline';

interface Handlers {
  onBall: (ball: BallMessage, isReplay: boolean) => void;
  onCommentary: (seq: number, commentary: string) => void;
  onScore: (state: MatchState) => void;
  onChat: (msg: ChatMessage) => void;
  onPredictionScored: (payload: {
    innings: number;
    over: number;
    actualRuns: number;
    leaderboard: LeaderboardEntry[];
  }) => void;
  onInningsSummary: (summary: InningsSummary) => void;
  onMatchReset: (state: MatchState) => void;
}

export function useMatchSocket(matchId: string, lastSeqRef: React.MutableRefObject<number>, handlers: Handlers) {
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [replayedCount, setReplayedCount] = useState(0);
  const [viewers, setViewers] = useState(1);
  const [catchingUp, setCatchingUp] = useState(false);
  const [lastSeq, setLastSeq] = useState(lastSeqRef.current || 0);
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    let disposed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    function buildUrl() {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const host = window.location.host;
      const since = lastSeqRef.current || 0;
      return `${protocol}//${host}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;
    }

    function connect() {
      if (disposed) return;
      setStatus(attempt === 0 ? 'connecting' : 'reconnecting');

      try {
        ws = new WebSocket(buildUrl());
      } catch {
        scheduleReconnect();
        return;
      }

      let isReplayingWindow = true;

      ws.onopen = () => {
        if (disposed) return;
        attempt = 0;
        setStatus('live');
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }

        switch (msg.type) {
          case 'welcome': {
            const count = Number(msg.replayedCount || 0);
            if (count > 0) {
              setReplayedCount(count);
              setCatchingUp(true);
            }
            if (msg.connectedClients) setViewers(Number(msg.connectedClients));
            break;
          }
          case 'ball': {
            const ball = msg as unknown as BallMessage;
            if (ball.seq <= lastSeqRef.current) break;
            lastSeqRef.current = ball.seq;
            setLastSeq(ball.seq);
            handlersRef.current.onBall(ball, isReplayingWindow);
            break;
          }
          case 'score': {
            isReplayingWindow = false;
            setCatchingUp(false);
            const st = msg.state as MatchState;
            if (st?.lastSeq > lastSeqRef.current) {
              lastSeqRef.current = st.lastSeq;
              setLastSeq(st.lastSeq);
            }
            handlersRef.current.onScore(st);
            break;
          }
          case 'commentary': {
            handlersRef.current.onCommentary(Number(msg.seq), String(msg.commentary || ''));
            break;
          }
          case 'chat': {
            handlersRef.current.onChat(msg.message as ChatMessage);
            break;
          }
          case 'prediction_scored': {
            handlersRef.current.onPredictionScored({
              innings: Number(msg.innings),
              over: Number(msg.over),
              actualRuns: Number(msg.actualRuns),
              leaderboard: (msg.leaderboard as LeaderboardEntry[]) || [],
            });
            break;
          }
          case 'innings_summary': {
            handlersRef.current.onInningsSummary(msg.summary as InningsSummary);
            break;
          }
          case 'match_reset': {
            lastSeqRef.current = 0;
            setLastSeq(0);
            setReplayedCount(0);
            setCatchingUp(false);
            handlersRef.current.onMatchReset(msg.state as MatchState);
            break;
          }
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        setStatus(navigator.onLine ? 'reconnecting' : 'offline');
        scheduleReconnect();
      };

      ws.onerror = () => {
        ws?.close();
      };
    }

    function scheduleReconnect() {
      if (disposed) return;
      attempt += 1;
      const delay = Math.min(8000, 600 * Math.pow(1.5, Math.min(attempt, 6)));
      reconnectTimer = window.setTimeout(connect, delay);
    }

    const onOnline = () => {
      if (!ws || ws.readyState === WebSocket.CLOSED) {
        attempt = 1;
        connect();
      }
    };
    const onOffline = () => setStatus('offline');

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      ws?.close();
    };
  }, [matchId, lastSeqRef]);

  return { status, replayedCount, viewers, catchingUp, lastSeq };
}
