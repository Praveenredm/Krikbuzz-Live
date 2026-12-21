import { Trophy } from 'lucide-react';
import type { LeaderboardEntry, User } from '../types';

interface LeaderboardPanelProps {
  leaderboard: LeaderboardEntry[];
  user: User | null;
}

export function LeaderboardPanel({ leaderboard, user }: LeaderboardPanelProps) {
  return (
    <section className="card" aria-label="Prediction leaderboard">
      <div className="card-header">
        <h2 className="card-title">
          <Trophy size={16} style={{ color: 'var(--amber)' }} aria-hidden="true" />
          Live Leaderboard
        </h2>
        <span style={{ fontSize: '0.72rem', color: 'var(--text-dim)' }}>{leaderboard.length} fans</span>
      </div>

      <div className="card-body">
        {leaderboard.length === 0 ? (
          <div className="empty-state">
            No predictions scored yet. Make the first prediction to top the board!
          </div>
        ) : (
          leaderboard.map((entry, idx) => {
            const rankClass = idx === 0 ? 'r1' : idx === 1 ? 'r2' : idx === 2 ? 'r3' : '';
            const isMe = user?.id === entry.userId;
            return (
              <div
                key={entry.userId}
                className="lb-row tabular"
                style={isMe ? { borderColor: 'rgba(16, 185, 129, 0.45)', background: 'rgba(16, 185, 129, 0.08)' } : undefined}
              >
                <div className={`lb-rank ${rankClass}`}>{idx + 1}</div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: '0.85rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {entry.userName} {isMe ? '(You)' : ''}
                  </div>
                  <div style={{ fontSize: '0.71rem', color: 'var(--text-dim)' }}>
                    {entry.exactHits} exact · {entry.closeHits} close · {entry.scoredPredictions}/{entry.totalPredictions} scored
                  </div>
                </div>
                <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: '1rem', color: '#34d399' }}>
                  {entry.points}
                  <span style={{ fontSize: '0.68rem', color: 'var(--text-dim)', marginLeft: 2 }}>pts</span>
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
