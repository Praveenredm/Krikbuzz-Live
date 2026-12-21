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

const TOKEN_KEY = 'krikbuzz_token';
const USER_KEY = 'krikbuzz_user';
const CACHE_KEY = 'krikbuzz_cached_snapshot_v1';

export function getStoredToken(): string | null {
  return null;
}

export function getStoredUser(): User | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveAuth(_token: string, user: User) {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearAuth() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

export function saveOfflineSnapshot(match: MatchMeta | null, state: MatchState | null) {
  if (!state) return;
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ match, state, savedAt: new Date().toISOString() }));
  } catch {
    // ignore storage quota errors
  }
}

export function loadOfflineSnapshot(): { match: MatchMeta | null; state: MatchState; savedAt: string } | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  const res = await fetch(path, { ...options, headers, credentials: 'include' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`) as Error & {
      status?: number;
      moderated?: boolean;
      retryAfterSec?: number;
    };
    err.status = res.status;
    err.moderated = Boolean(data.moderated);
    err.retryAfterSec = data.retryAfterSec;
    throw err;
  }
  return data as T;
}

export const api = {
  signup(email: string, password: string, name: string) {
    return apiFetch<{ token: string; user: User }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email, password, name }),
    });
  },
  login(email: string, password: string) {
    return apiFetch<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },
  logout() {
    return apiFetch<{ status: string }>('/api/auth/logout', { method: 'POST' });
  },
  getMe() {
    return apiFetch<{ user: User }>('/api/auth/me');
  },
  getMatch(matchId = 'demo') {
    return apiFetch<{
      match: MatchMeta;
      state: MatchState;
      summaries: InningsSummary[];
      myPredictions: Prediction[];
      simulatorRunning: boolean;
    }>(`/api/matches/${encodeURIComponent(matchId)}`);
  },
  getBallsSince(matchId = 'demo', since = 0) {
    return apiFetch<{ balls: BallMessage[]; since: number; latestSeq: number }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`
    );
  },
  submitPrediction(matchId: string, innings: number, over: number, bucket: '0-5' | '6-10' | '11+') {
    return apiFetch<{ prediction: Prediction }>(`/api/matches/${encodeURIComponent(matchId)}/predictions`, {
      method: 'POST',
      body: JSON.stringify({ innings, over, bucket }),
    });
  },
  getMyPredictions(matchId = 'demo') {
    return apiFetch<{ predictions: Prediction[] }>(`/api/matches/${encodeURIComponent(matchId)}/predictions`);
  },
  getLeaderboard(matchId = 'demo') {
    return apiFetch<{ leaderboard: LeaderboardEntry[] }>(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`);
  },
  getChat(matchId = 'demo') {
    return apiFetch<{ messages: ChatMessage[] }>(`/api/matches/${encodeURIComponent(matchId)}/chat`);
  },
  sendChat(matchId: string, text: string) {
    return apiFetch<{ message: ChatMessage }>(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
      method: 'POST',
      body: JSON.stringify({ text }),
    });
  },
  askMatch(matchId: string, question: string) {
    return apiFetch<{ answer: string }>(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question }),
    });
  },
  simulate(matchId: string, payload: Record<string, unknown> = {}) {
    return apiFetch<{ status: string; ball?: BallMessage; state?: MatchState; running?: boolean }>(
      `/api/matches/${encodeURIComponent(matchId)}/simulate`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },
};
