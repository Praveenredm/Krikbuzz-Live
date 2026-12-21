import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  LogOut,
  MessageSquare,
  Radio,
  Sparkles,
  Target,
  Trophy,
  Users,
  WifiOff,
} from 'lucide-react';
import {
  api,
  clearAuth,
  getStoredUser,
  loadOfflineSnapshot,
  saveOfflineSnapshot,
} from './api';
import { useMatchSocket } from './hooks/useMatchSocket';
import { Scoreboard } from './components/Scoreboard';
import { BallFeed } from './components/BallFeed';
import { PredictionsPanel } from './components/PredictionsPanel';
import { LeaderboardPanel } from './components/LeaderboardPanel';
import { ChatPanel } from './components/ChatPanel';
import { AskMatchPanel } from './components/AskMatchPanel';
import { ScorecardModal } from './components/ScorecardModal';
import { AuthModal } from './components/AuthModal';
import { AdminBar } from './components/AdminBar';
import type {
  BallMessage,
  ChatMessage,
  InningsSummary,
  LeaderboardEntry,
  MatchMeta,
  MatchState,
  Prediction,
  User,
} from './types';

type TabKey = 'live' | 'predict' | 'board' | 'chat' | 'ask';
type RightTabKey = 'predict' | 'board' | 'chat' | 'ask';

const MATCH_ID = 'demo';

export default function App() {
  const [user, setUser] = useState<User | null>(() => getStoredUser());
  const [match, setMatch] = useState<MatchMeta | null>(null);
  const [matchState, setMatchState] = useState<MatchState | null>(null);
  const [balls, setBalls] = useState<BallMessage[]>([]);
  const [summaries, setSummaries] = useState<InningsSummary[]>([]);
  const [predictions, setPredictions] = useState<Prediction[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [simulatorRunning, setSimulatorRunning] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [usingOfflineCache, setUsingOfflineCache] = useState(false);

  const [mobileTab, setMobileTab] = useState<TabKey>('live');
  const [rightTab, setRightTab] = useState<RightTabKey>('predict');
  const [showAuth, setShowAuth] = useState(false);
  const [showScorecard, setShowScorecard] = useState(false);
  const [toast, setToast] = useState<{ text: string; kind: 'info' | 'wicket' | 'success' } | null>(null);
  const [notifEnabled, setNotifEnabled] = useState(() => {
    try {
      return localStorage.getItem('krikbuzz_wicket_notifs') === 'true';
    } catch {
      return false;
    }
  });

  const lastSeqRef = useRef<number>(0);
  const notifRef = useRef<boolean>(notifEnabled);
  notifRef.current = notifEnabled;

  const showToast = useCallback((text: string, kind: 'info' | 'wicket' | 'success' = 'info') => {
    setToast({ text, kind });
    window.setTimeout(() => {
      setToast((curr) => (curr?.text === text ? null : curr));
    }, 3500);
  }, []);

  const loadInitialData = useCallback(async () => {
    setLoadError('');
    try {
      const [matchRes, ballsRes, lbRes, chatRes] = await Promise.all([
        api.getMatch(MATCH_ID),
        api.getBallsSince(MATCH_ID, 0),
        api.getLeaderboard(MATCH_ID),
        api.getChat(MATCH_ID),
      ]);

      setMatch(matchRes.match);
      setMatchState(matchRes.state);
      setSummaries(matchRes.summaries || []);
      setPredictions(matchRes.myPredictions || []);
      setSimulatorRunning(matchRes.simulatorRunning);
      setBalls(ballsRes.balls || []);
      setLeaderboard(lbRes.leaderboard || []);
      setChatMessages(chatRes.messages || []);
      lastSeqRef.current = matchRes.state.lastSeq || ballsRes.latestSeq || 0;
      setUsingOfflineCache(false);
      saveOfflineSnapshot(matchRes.match, matchRes.state);
    } catch (err) {
      const cached = loadOfflineSnapshot();
      if (cached) {
        setMatch(cached.match);
        setMatchState(cached.state);
        setUsingOfflineCache(true);
      } else {
        setLoadError((err as Error).message || 'Unable to connect to match server.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadInitialData();
  }, [loadInitialData]);

  // Refresh user predictions when auth state changes
  useEffect(() => {
    if (!user) {
      setPredictions([]);
      return;
    }
    api
      .getMyPredictions(MATCH_ID)
      .then((res) => setPredictions(res.predictions || []))
      .catch(() => {});
  }, [user]);

  const wsHandlers = {
    onBall: (ball: BallMessage, isReplay: boolean) => {
      setBalls((prev) => {
        if (prev.some((b) => b.seq === ball.seq)) return prev;
        return [...prev, ball].sort((a, b) => a.seq - b.seq);
      });
      if (!isReplay && ball.isWicket) {
        const msg = `WICKET! ${ball.dismissedBatter || ball.batter} out (${ball.wicketType || 'wicket'}) by ${ball.bowler}`;
        showToast(msg, 'wicket');
        if (notifRef.current && 'Notification' in window && Notification.permission === 'granted') {
          try {
            new Notification('Krikbuzz Live · WICKET!', { body: msg, icon: '/icon.svg' });
          } catch {
            // ignore notification errors
          }
        }
      }
    },
    onCommentary: (seq: number, commentary: string) => {
      setBalls((prev) => prev.map((b) => (b.seq === seq ? { ...b, commentary } : b)));
    },
    onScore: (state: MatchState) => {
      setMatchState(state);
      setUsingOfflineCache(false);
      saveOfflineSnapshot(match, state);
      if (state.lastSeq > lastSeqRef.current) {
        lastSeqRef.current = state.lastSeq;
      }
    },
    onChat: (msg: ChatMessage) => {
      setChatMessages((prev) => {
        if (prev.some((m) => m.id === msg.id)) return prev;
        return [...prev.slice(-79), msg];
      });
    },
    onPredictionScored: (payload: {
      innings: number;
      over: number;
      actualRuns: number;
      leaderboard: LeaderboardEntry[];
    }) => {
      setLeaderboard(payload.leaderboard);
      showToast(`Over ${payload.over} complete (${payload.actualRuns} runs) — predictions scored!`, 'success');
      if (user) {
        api
          .getMyPredictions(MATCH_ID)
          .then((res) => setPredictions(res.predictions || []))
          .catch(() => {});
      }
    },
    onInningsSummary: (summary: InningsSummary) => {
      setSummaries((prev) => {
        const filtered = prev.filter((s) => s.innings !== summary.innings);
        return [...filtered, summary].sort((a, b) => a.innings - b.innings);
      });
      showToast(`Innings ${summary.innings} complete — AI highlights ready!`, 'info');
    },
    onMatchReset: (state: MatchState) => {
      setBalls([]);
      setSummaries([]);
      setPredictions([]);
      setLeaderboard([]);
      setMatchState(state);
      lastSeqRef.current = 0;
      api
        .getBallsSince(MATCH_ID, 0)
        .then((res) => {
          if (res.balls && res.balls.length > 0) {
            setBalls(res.balls);
            lastSeqRef.current = Math.max(lastSeqRef.current, res.latestSeq || 0);
          }
        })
        .catch(() => {});
      showToast('New live match started!', 'info');
    },
  };

  const { status: wsStatus, replayedCount, viewers, catchingUp, lastSeq } = useMatchSocket(MATCH_ID, lastSeqRef, wsHandlers);

  async function toggleNotifications() {
    if (!('Notification' in window)) {
      showToast('Browser notifications are not supported on this device.', 'info');
      return;
    }
    if (notifEnabled) {
      setNotifEnabled(false);
      localStorage.setItem('krikbuzz_wicket_notifs', 'false');
      showToast('Wicket alerts muted', 'info');
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      setNotifEnabled(true);
      localStorage.setItem('krikbuzz_wicket_notifs', 'true');
      showToast('Wicket push notifications enabled!', 'success');
    } else {
      showToast('Notification permission denied in browser settings.', 'info');
    }
  }

  function handleLogout() {
    api.logout().catch(() => {});
    clearAuth();
    setUser(null);
    showToast('Signed out', 'info');
  }

  const activeRightTab: RightTabKey = mobileTab === 'live' ? rightTab : mobileTab;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <div className="brand-mark" aria-hidden="true">
              <Radio size={18} color="#052e16" strokeWidth={2.5} />
            </div>
            <div>
              <div className="brand-title">Krikbuzz Live</div>
              <div className="brand-sub">
                <span>{match?.title || 'IND vs AUS · Live T20'}</span>
              </div>
            </div>
          </div>

          <div className="topbar-actions">
            <span
              className={`status-pill tabular ${catchingUp ? 'reconnecting' : wsStatus}`}
              aria-live="polite"
              title={`Connection: ${wsStatus} · Last seq: #${lastSeq}`}
            >
              <span className="pulse-dot" />
              {catchingUp ? 'Catching up' : wsStatus === 'live' ? `Live · #${lastSeq}` : wsStatus}
            </span>

            <span
              className="status-pill tabular mobile-hide"
              style={{ color: 'var(--text-muted)' }}
              title="Connected fans"
            >
              <Users size={12} aria-hidden="true" />
              {viewers}
            </span>

            <button
              type="button"
              className={`icon-btn ${notifEnabled ? 'active' : ''}`}
              onClick={toggleNotifications}
              title={notifEnabled ? 'Wicket alerts ON' : 'Enable wicket push alerts'}
              aria-label={notifEnabled ? 'Disable wicket notifications' : 'Enable wicket notifications'}
            >
              {notifEnabled ? <Bell size={15} aria-hidden="true" /> : <BellOff size={15} aria-hidden="true" />}
            </button>

            {user ? (
              <div className="user-chip">
                <span className="user-avatar" aria-hidden="true">{user.name.slice(0, 1).toUpperCase()}</span>
                <span className="mobile-hide">{user.name}</span>
                {user.role === 'admin' && <span className="role-badge">Admin</span>}
                <button
                  type="button"
                  onClick={handleLogout}
                  title="Sign out"
                  aria-label="Sign out"
                  style={{ color: 'var(--text-muted)', display: 'grid', placeItems: 'center', marginLeft: 2 }}
                >
                  <LogOut size={13} aria-hidden="true" />
                </button>
              </div>
            ) : (
              <button className="btn btn-primary btn-sm" onClick={() => setShowAuth(true)} type="button">
                Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      {toast && (
        <div className={`toast ${toast.kind}`} role="status" aria-live="polite">
          {toast.text}
        </div>
      )}

      <main className="main-container">
        {loading ? (
          <div className="card" style={{ gridColumn: '1 / -1', padding: 40, textAlign: 'center' }}>
            <div style={{ fontWeight: 700, marginBottom: 6 }}>Connecting to Krikbuzz Live...</div>
            <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
              Loading scorecard and catching up on missed deliveries.
            </div>
          </div>
        ) : loadError && !matchState ? (
          <div className="card" style={{ gridColumn: '1 / -1', padding: 36, textAlign: 'center' }}>
            <WifiOff size={28} style={{ color: 'var(--red)', marginBottom: 8 }} aria-hidden="true" />
            <div style={{ fontWeight: 700, marginBottom: 6 }}>Could not reach live match server</div>
            <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', marginBottom: 14 }}>{loadError}</div>
            <button className="btn btn-primary btn-sm" onClick={loadInitialData} type="button">
              Retry Connection
            </button>
          </div>
        ) : matchState ? (
          <>
            <div className="col-left">
              {usingOfflineCache && (
                <div className="notice-banner warn" role="status">
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <WifiOff size={14} aria-hidden="true" />
                    Offline mode — showing cached scorecard snapshot
                  </span>
                </div>
              )}

              {replayedCount > 0 && wsStatus === 'live' && (
                <div className="notice-banner info" role="status">
                  Reconnected cleanly — replayed {replayedCount} missed ball{replayedCount === 1 ? '' : 's'} in order.
                </div>
              )}

              {user?.role === 'admin' && (
                <AdminBar
                  matchId={MATCH_ID}
                  simulatorRunning={simulatorRunning}
                  onStatusChange={setSimulatorRunning}
                />
              )}

              <Scoreboard
                match={match}
                state={matchState}
                onOpenScorecard={() => setShowScorecard(true)}
              />

              <div className={mobileTab === 'live' ? '' : 'mobile-hide'}>
                <BallFeed balls={balls} summaries={summaries} />
              </div>
            </div>

            <div className="col-right">
              <div className="desktop-tabs" role="tablist" aria-label="Match panels">
                <button
                  type="button"
                  role="tab"
                  aria-selected={rightTab === 'predict'}
                  className={`tab-btn ${rightTab === 'predict' ? 'active' : ''}`}
                  onClick={() => setRightTab('predict')}
                >
                  <Target size={14} aria-hidden="true" /> Predict
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={rightTab === 'board'}
                  className={`tab-btn ${rightTab === 'board' ? 'active' : ''}`}
                  onClick={() => setRightTab('board')}
                >
                  <Trophy size={14} aria-hidden="true" /> Board
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={rightTab === 'chat'}
                  className={`tab-btn ${rightTab === 'chat' ? 'active' : ''}`}
                  onClick={() => setRightTab('chat')}
                >
                  <MessageSquare size={14} aria-hidden="true" /> Chat
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={rightTab === 'ask'}
                  className={`tab-btn ${rightTab === 'ask' ? 'active' : ''}`}
                  onClick={() => setRightTab('ask')}
                >
                  <Sparkles size={14} aria-hidden="true" /> Ask AI
                </button>
              </div>

              <div className={mobileTab === 'live' ? 'mobile-hide' : ''}>
                <div style={{ width: '100%' }}>
                  {activeRightTab === 'predict' && (
                    <PredictionsPanel
                      matchId={MATCH_ID}
                      state={matchState}
                      user={user}
                      predictions={predictions}
                      onPredictionCreated={(p) => setPredictions((prev) => [p, ...prev])}
                      onRequireAuth={() => setShowAuth(true)}
                    />
                  )}
                  {activeRightTab === 'board' && (
                    <LeaderboardPanel leaderboard={leaderboard} user={user} />
                  )}
                  {activeRightTab === 'chat' && (
                    <ChatPanel
                      matchId={MATCH_ID}
                      messages={chatMessages}
                      user={user}
                      onRequireAuth={() => setShowAuth(true)}
                    />
                  )}
                  {activeRightTab === 'ask' && <AskMatchPanel matchId={MATCH_ID} />}
                </div>
              </div>
            </div>
          </>
        ) : null}
      </main>

      <nav className="mobile-nav" aria-label="Mobile navigation">
        {(
          [
            { key: 'live', label: 'Live', Icon: Radio },
            { key: 'predict', label: 'Predict', Icon: Target },
            { key: 'board', label: 'Board', Icon: Trophy },
            { key: 'chat', label: 'Chat', Icon: MessageSquare },
            { key: 'ask', label: 'Ask AI', Icon: Sparkles },
          ] as const
        ).map(({ key, label, Icon }) => (
          <button
            key={key}
            type="button"
            className={`mobile-nav-btn ${mobileTab === key ? 'active' : ''}`}
            onClick={() => {
              setMobileTab(key);
              if (key !== 'live') setRightTab(key);
            }}
          >
            <Icon size={18} aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      {showAuth && <AuthModal onClose={() => setShowAuth(false)} onAuthenticated={setUser} />}
      {showScorecard && matchState && (
        <ScorecardModal state={matchState} onClose={() => setShowScorecard(false)} />
      )}
    </div>
  );
}
