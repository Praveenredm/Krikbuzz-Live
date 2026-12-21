import { Radio, Sparkles } from 'lucide-react';
import type { BallMessage, InningsSummary } from '../types';
import { getBallPillClass } from './Scoreboard';

interface BallFeedProps {
  balls: BallMessage[];
  summaries: InningsSummary[];
}

export function BallFeed({ balls, summaries }: BallFeedProps) {
  const ordered = [...balls].sort((a, b) => b.seq - a.seq);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {summaries.map((s) => (
        <section key={s.id} className="summary-card" aria-label={`Innings ${s.innings} summary`}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: '0.86rem', color: '#34d399' }}>
            <Sparkles size={15} aria-hidden="true" />
            AI Innings {s.innings} Summary
          </div>
          <p style={{ margin: '6px 0 0 0', fontSize: '0.83rem', lineHeight: 1.45 }}>{s.summary}</p>
          <ul>
            {s.highlights.map((h, i) => (
              <li key={i}>{h}</li>
            ))}
          </ul>
        </section>
      ))}

      <section className="card" aria-label="Ball-by-ball commentary feed">
        <div className="card-header">
          <h2 className="card-title">
            <Radio size={15} style={{ color: 'var(--emerald)' }} aria-hidden="true" />
            Ball-by-Ball Commentary
          </h2>
          <span className="tabular" style={{ fontSize: '0.73rem', color: 'var(--text-dim)' }}>
            {ordered.length} balls synced
          </span>
        </div>

        <div className="ball-feed-list" role="feed" aria-busy="false">
          {ordered.length === 0 ? (
            <div className="empty-state" role="article" aria-label="No deliveries yet">
              No deliveries bowled yet. Live commentary will stream here automatically.
            </div>
          ) : (
            ordered.map((ball) => (
              <article key={ball.seq} className="ball-item">
                <div className="ball-over tabular">
                  {ball.overLabel}
                  <div style={{ fontSize: '0.62rem', color: 'var(--text-dim)' }}>#{ball.seq}</div>
                </div>
                <span className={`ball-pill ${getBallPillClass(ball)}`}>{ball.label}</span>
                <div className="ball-content">
                  <div className="ball-headline">
                    {ball.bowler} to {ball.batter}
                    {ball.isWicket ? ' · OUT!' : ''}
                  </div>
                  <div className="ball-commentary">
                    {ball.commentary ? (
                      <>
                        <span className="ai-tag">
                          <Sparkles size={9} aria-hidden="true" />
                          AI
                        </span>
                        {ball.commentary}
                      </>
                    ) : (
                      <span style={{ color: 'var(--text-dim)', fontStyle: 'italic' }}>
                        Generating grounded commentary...
                      </span>
                    )}
                  </div>
                </div>
              </article>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
