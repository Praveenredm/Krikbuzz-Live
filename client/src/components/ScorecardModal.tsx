import { useState } from 'react';
import { X } from 'lucide-react';
import type { InningsState, MatchState } from '../types';

interface ScorecardModalProps {
  state: MatchState;
  onClose: () => void;
}

function InningsTable({ inn }: { inn: InningsState }) {
  const batters = inn.batters.filter((b) => b.balls > 0 || b.runs > 0 || b.isOut || b.name === inn.striker || b.name === inn.nonStriker);
  const bowlers = inn.bowlers.filter((b) => b.legalBalls > 0 || b.runs > 0 || b.wides > 0 || b.noBalls > 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <div style={{ fontWeight: 700, fontSize: '0.95rem' }}>{inn.battingTeamName}</div>
        <div className="tabular" style={{ fontWeight: 800, color: '#34d399', fontSize: '1.05rem' }}>
          {inn.runs}/{inn.wickets} ({inn.overs} ov · RR {inn.runRate})
        </div>
      </div>

      <table className="stats-table">
        <thead>
          <tr>
            <th>Batter</th>
            <th className="num">R</th>
            <th className="num">B</th>
            <th className="num">4s</th>
            <th className="num">6s</th>
            <th className="num">SR</th>
          </tr>
        </thead>
        <tbody>
          {batters.map((b) => (
            <tr key={b.name}>
              <td>
                <div style={{ fontWeight: 600 }}>
                  {b.name}
                  {b.name === inn.striker && !inn.isComplete ? '*' : ''}
                </div>
                <div style={{ fontSize: '0.68rem', color: 'var(--text-dim)' }}>{b.dismissal}</div>
              </td>
              <td className="num" style={{ fontWeight: 700 }}>{b.runs}</td>
              <td className="num">{b.balls}</td>
              <td className="num">{b.fours}</td>
              <td className="num">{b.sixes}</td>
              <td className="num">{b.strikeRate}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
        Extras: <strong>{inn.extras.total}</strong> (wd {inn.extras.wd}, nb {inn.extras.nb}, b {inn.extras.b}, lb {inn.extras.lb})
      </div>

      {inn.fallOfWickets.length > 0 && (
        <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', lineHeight: 1.5 }}>
          <strong style={{ color: 'var(--text)' }}>Fall of Wickets: </strong>
          {inn.fallOfWickets.map((w) => `${w.wicket}-${w.runs} (${w.batter}, ${w.overs})`).join(' · ')}
        </div>
      )}

      {bowlers.length > 0 && (
        <table className="stats-table">
          <thead>
            <tr>
              <th>Bowler</th>
              <th className="num">O</th>
              <th className="num">R</th>
              <th className="num">W</th>
              <th className="num">Econ</th>
            </tr>
          </thead>
          <tbody>
            {bowlers.map((bw) => (
              <tr key={bw.name}>
                <td style={{ fontWeight: 600 }}>{bw.name}</td>
                <td className="num">{bw.overs}</td>
                <td className="num">{bw.runs}</td>
                <td className="num" style={{ fontWeight: 700, color: '#34d399' }}>{bw.wickets}</td>
                <td className="num">{bw.economy}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export function ScorecardModal({ state, onClose }: ScorecardModalProps) {
  const [tab, setTab] = useState<1 | 2>(state.currentInnings === 2 ? 2 : 1);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Full match scorecard" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="card-header">
          <h2 className="card-title">Full Scorecard</h2>
          <button className="icon-btn" onClick={onClose} type="button" aria-label="Close scorecard">
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        <div className="card-body">
          <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
            <button
              type="button"
              className={`btn btn-sm ${tab === 1 ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setTab(1)}
            >
              {state.innings1.battingTeam} {state.innings1.runs}/{state.innings1.wickets}
            </button>
            <button
              type="button"
              className={`btn btn-sm ${tab === 2 ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setTab(2)}
            >
              {state.innings2.battingTeam} {state.innings2.runs}/{state.innings2.wickets}
            </button>
          </div>

          <InningsTable inn={tab === 1 ? state.innings1 : state.innings2} />
        </div>
      </div>
    </div>
  );
}
