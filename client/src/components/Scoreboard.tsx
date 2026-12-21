import { FileSpreadsheet, MapPin, Trophy } from 'lucide-react';
import type { BallMessage, MatchMeta, MatchState } from '../types';

export function getBallPillClass(ball: BallMessage): string {
  if (ball.isWicket) return 'wicket';
  if (ball.extraType === 'WD' || ball.extraType === 'NB' || ball.extraType === 'B' || ball.extraType === 'LB') {
    return 'extra';
  }
  if (ball.runsBat === 6) return 'six';
  if (ball.runsBat === 4) return 'four';
  if (ball.runsBat === 0) return 'dot';
  return 'run';
}

interface ScoreboardProps {
  match: MatchMeta | null;
  state: MatchState;
  onOpenScorecard: () => void;
}

export function Scoreboard({ match, state, onOpenScorecard }: ScoreboardProps) {
  const active = state.currentScore;
  const inn1 = state.innings1;
  const isIND = active.battingTeam === 'IND';
  const teamColor = isIND ? '#3b82f6' : '#eab308';

  const strikerStats = active.batters.find((b) => b.name === active.striker);
  const nonStrikerStats = active.batters.find((b) => b.name === active.nonStriker);
  const bowlerStats = active.bowlers.find((b) => b.name === active.currentBowler);

  return (
    <section className="scoreboard-card" aria-label="Live scoreboard">
      <div className="scoreboard-meta">
        <span className="match-venue">
          <MapPin size={13} aria-hidden="true" />
          {match?.venue || state.venue} · {state.totalOvers}-over T20
        </span>
        <button className="btn btn-secondary btn-sm" onClick={onOpenScorecard} type="button">
          <FileSpreadsheet size={14} aria-hidden="true" />
          Full Scorecard
        </button>
      </div>

      <div className="scoreboard-main">
        <div className="team-score-block">
          <div className="team-tag">
            <span className="team-dot" style={{ background: teamColor }} />
            {active.battingTeamName} ({active.battingTeam}) · Inn {state.currentInnings}
          </div>
          <div className="score-big tabular" aria-live="polite" aria-atomic="true">
            {active.runs}/{active.wickets}
            <span className="score-overs tabular">({active.overs} ov)</span>
          </div>
        </div>

        <div className="rates-block">
          <div className="rate-chip tabular">
            <span>CRR</span>
            <strong>{active.runRate}</strong>
          </div>
          {state.requiredRunRate !== null && !state.result && (
            <div className="rate-chip tabular">
              <span>RRR</span>
              <strong style={{ color: '#fbbf24' }}>{state.requiredRunRate}</strong>
            </div>
          )}
        </div>
      </div>

      {state.currentInnings === 2 && (
        <div className="prev-innings-row tabular">
          <span>
            1st Inn: <strong>{inn1.battingTeam} {inn1.runs}/{inn1.wickets}</strong> ({inn1.overs} ov)
          </span>
          <span>· Target {state.target}</span>
        </div>
      )}

      {state.result ? (
        <div className="result-line" role="status">
          <Trophy size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} aria-hidden="true" />
          {state.result}
        </div>
      ) : state.target !== null && state.runsNeeded !== null ? (
        <div className="chase-line tabular">
          {active.battingTeamName} need <strong>{state.runsNeeded}</strong> run{state.runsNeeded === 1 ? '' : 's'} in{' '}
          <strong>{state.remainingBalls}</strong> ball{state.remainingBalls === 1 ? '' : 's'}
        </div>
      ) : null}

      <div className="crease-grid">
        <div className="crease-box">
          <div className="crease-label">At the crease · P&apos;ship {active.partnership.runs} ({active.partnership.balls})</div>
          <div className="batter-row striker tabular">
            <strong>{active.striker}*</strong>
            <span>
              <strong>{strikerStats?.runs ?? 0}</strong> ({strikerStats?.balls ?? 0})
            </span>
          </div>
          <div className="batter-row tabular">
            <span>{active.nonStriker}</span>
            <span style={{ color: 'var(--text-muted)' }}>
              {nonStrikerStats?.runs ?? 0} ({nonStrikerStats?.balls ?? 0})
            </span>
          </div>
        </div>

        <div className="crease-box">
          <div className="crease-label">Bowling</div>
          <div className="batter-row tabular">
            <strong>{active.currentBowler}</strong>
            <span>
              <strong>{bowlerStats?.wickets ?? 0}/{bowlerStats?.runs ?? 0}</strong> ({bowlerStats?.overs ?? '0.0'})
            </span>
          </div>
          <div className="batter-row tabular" style={{ color: 'var(--text-muted)', fontSize: '0.74rem' }}>
            <span>Econ {bowlerStats?.economy ?? '0.00'}</span>
            <span>Extras {active.extras.total}</span>
          </div>
        </div>
      </div>

      <div className="this-over-strip" aria-label="Recent balls this over">
        <span className="this-over-label">This over</span>
        {active.recentBalls.length === 0 ? (
          <span style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>Waiting for next delivery...</span>
        ) : (
          active.recentBalls.map((b) => (
            <span
              key={b.seq}
              className={`ball-pill ${getBallPillClass(b)}`}
              title={`${b.overLabel}: ${b.batter} vs ${b.bowler} (${b.label})`}
            >
              {b.label}
            </span>
          ))
        )}
      </div>
    </section>
  );
}
