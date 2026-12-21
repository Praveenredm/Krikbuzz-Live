import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { useMatchSocket } from '../src/hooks/useMatchSocket';
import { PredictionsPanel } from '../src/components/PredictionsPanel';
import type { MatchState, Prediction, User } from '../src/types';

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  static CLOSED = 3;
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) { MockWebSocket.instances.push(this); }
  close() { this.readyState = MockWebSocket.CLOSED; this.onclose?.(); }
  send(data: unknown) { this.onmessage?.({ data: JSON.stringify(data) }); }
}

const handlerSet = () => ({
  onBall: vi.fn(), onCommentary: vi.fn(), onScore: vi.fn(), onChat: vi.fn(),
  onPredictionScored: vi.fn(), onInningsSummary: vi.fn(), onMatchReset: vi.fn(),
});

beforeEach(() => {
  vi.useFakeTimers();
  MockWebSocket.instances = [];
  vi.stubGlobal('WebSocket', MockWebSocket);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('useMatchSocket', () => {
  it('reconnects with since equal to the last received sequence', () => {
    const lastSeqRef = { current: 7 };
    const handlers = handlerSet();
    const { unmount } = renderHook(() => useMatchSocket('demo', lastSeqRef, handlers));
    expect(MockWebSocket.instances[0].url).toContain('since=7');
    act(() => MockWebSocket.instances[0].close());
    act(() => vi.advanceTimersByTime(900));
    expect(MockWebSocket.instances[1].url).toContain('since=7');
    unmount();
  });

  it('resets the sequence and asks the app to resync on match_reset', () => {
    const lastSeqRef = { current: 14 };
    const handlers = handlerSet();
    const { unmount } = renderHook(() => useMatchSocket('demo', lastSeqRef, handlers));
    act(() => MockWebSocket.instances[0].send({ type: 'match_reset', state: { lastSeq: 0 } }));
    expect(lastSeqRef.current).toBe(0);
    expect(handlers.onMatchReset).toHaveBeenCalledOnce();
    unmount();
  });

  it('ignores duplicate sequence numbers', () => {
    const lastSeqRef = { current: 3 };
    const handlers = handlerSet();
    const { unmount } = renderHook(() => useMatchSocket('demo', lastSeqRef, handlers));
    act(() => {
      MockWebSocket.instances[0].send({ type: 'ball', seq: 3 });
      MockWebSocket.instances[0].send({ type: 'ball', seq: 4 });
    });
    expect(handlers.onBall).toHaveBeenCalledTimes(1);
    expect(lastSeqRef.current).toBe(4);
    unmount();
  });
});

function matchState(): MatchState {
  const innings = {
    innings: 1, battingTeam: 'IND', battingTeamName: 'India', bowlingTeam: 'AUS', bowlingTeamName: 'Australia',
    runs: 4, wickets: 0, legalBalls: 1, overs: '0.1', runRate: '24.00',
    extras: { total: 0, wd: 0, nb: 0, b: 0, lb: 0 }, striker: 'Rohit Sharma', nonStriker: 'Virat Kohli',
    currentBowler: 'Mitchell Starc', partnership: { runs: 4, balls: 1 }, isComplete: false,
    fallOfWickets: [], overRuns: { '0': 4 }, batters: [], bowlers: [], recentBalls: [],
  };
  return {
    matchId: 'demo', title: 'India vs Australia', venue: 'Wankhede', status: 'live', totalOvers: 2,
    lastSeq: 1, currentInnings: 1, currentOver: 0, nextBallInOver: 2, target: null, runsNeeded: null,
    remainingBalls: 11, requiredRunRate: null, result: null, isMatchComplete: false,
    innings1: innings, innings2: { ...innings, innings: 2, isComplete: false }, currentScore: innings, updatedAt: '',
  };
}

describe('PredictionsPanel', () => {
  const user: User = { id: 'fan-1', email: 'fan@example.com', name: 'Fan', role: 'fan' };

  it('targets only the next unlocked over and shows an existing prediction as locked', () => {
    const state = matchState();
    const props = {
      matchId: 'demo', state, user, onPredictionCreated: vi.fn(), onRequireAuth: vi.fn(),
    };
    const { rerender } = render(<PredictionsPanel {...props} predictions={[]} />);
    expect(screen.getByText('Innings 1, Over 2')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Lock "6-10" for Over 2' }).hasAttribute('disabled')).toBe(false);

    const prediction = {
      id: 'p-1', match_id: 'demo', user_id: user.id, user_name: user.name, innings: 1, over_num: 2,
      bucket: '6-10', actual_runs: null, points_awarded: null, status: 'pending', created_at: '', scored_at: null,
    } satisfies Prediction;
    rerender(<PredictionsPanel {...props} predictions={[prediction]} />);
    expect(screen.getByRole('button', { name: 'Prediction locked (6-10)' }).hasAttribute('disabled')).toBe(true);
  });
});
