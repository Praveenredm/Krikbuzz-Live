import { useState } from 'react';
import { CheckCircle2, Lock, Target } from 'lucide-react';
import { api } from '../api';
import type { MatchState, Prediction, User } from '../types';

const BUCKETS: Array<{ value: '0-5' | '6-10' | '11+'; sub: string }> = [
  { value: '0-5', sub: 'Tight over' },
  { value: '6-10', sub: 'Steady flow' },
  { value: '11+', sub: 'Big over' },
];

interface PredictionsPanelProps {
  matchId: string;
  state: MatchState;
  user: User | null;
  predictions: Prediction[];
  onPredictionCreated: (p: Prediction) => void;
  onRequireAuth: () => void;
}

export function getNextPredictableOverClient(state: MatchState): { innings: number; over: number } | null {
  if (state.isMatchComplete) return null;
  const activeInn = state.currentScore;
  const currentOverStarted =
    Object.keys(activeInn.overRuns || {}).map(Number).includes(state.currentOver) ||
    activeInn.legalBalls > state.currentOver * 6;

  let targetInnings = state.currentInnings;
  let targetOver = state.currentOver + (currentOverStarted ? 2 : 1);

  if (targetOver > state.totalOvers) {
    if (targetInnings === 1) {
      targetInnings = 2;
      targetOver = 1;
    } else {
      return null;
    }
  }
  return { innings: targetInnings, over: targetOver };
}

export function PredictionsPanel({
  matchId,
  state,
  user,
  predictions,
  onPredictionCreated,
  onRequireAuth,
}: PredictionsPanelProps) {
  const [selectedBucket, setSelectedBucket] = useState<'0-5' | '6-10' | '11+'>('6-10');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const nextOver = getNextPredictableOverClient(state);
  const noOversLeft = !nextOver;
  const targetInnings = nextOver?.innings ?? state.currentInnings;
  const targetOver = nextOver?.over ?? state.currentOver + 1;

  const alreadyPredicted = predictions.find(
    (p) => p.innings === targetInnings && p.over_num === targetOver
  );

  async function handleSubmit() {
    if (!user) {
      onRequireAuth();
      return;
    }
    setError('');
    setSuccess('');
    setSubmitting(true);
    try {
      const { prediction } = await api.submitPrediction(matchId, targetInnings, targetOver, selectedBucket);
      onPredictionCreated(prediction);
      setSuccess(`Locked in ${selectedBucket} for Inn ${targetInnings}, Over ${targetOver}!`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="card" aria-label="Over predictions">
      <div className="card-header">
        <h2 className="card-title">
          <Target size={16} style={{ color: 'var(--emerald)' }} aria-hidden="true" />
          Predict Next Over
        </h2>
        <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>10 exact · 3 adjacent</span>
      </div>

      <div className="card-body">
        {noOversLeft ? (
          <div className="notice-banner info">
            <Lock size={14} aria-hidden="true" />
            All overs are locked for this match. Next match resets automatically!
          </div>
        ) : (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.82rem' }}>
              <span>
                Target: <strong>Innings {targetInnings}, Over {targetOver}</strong>
              </span>
              {alreadyPredicted ? (
                <span style={{ color: '#34d399', fontSize: '0.75rem', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <CheckCircle2 size={13} aria-hidden="true" /> Predicted {alreadyPredicted.bucket}
                </span>
              ) : (
                <span style={{ color: '#fbbf24', fontSize: '0.74rem', fontWeight: 600 }}>Open until ball 1</span>
              )}
            </div>

            <div className="bucket-grid" role="radiogroup" aria-label="Runs bucket">
              {BUCKETS.map((b) => (
                <button
                  key={b.value}
                  type="button"
                  role="radio"
                  aria-checked={selectedBucket === b.value}
                  disabled={Boolean(alreadyPredicted) || submitting}
                  className={`bucket-btn ${selectedBucket === b.value ? 'selected' : ''}`}
                  onClick={() => setSelectedBucket(b.value)}
                >
                  <span className="bucket-val tabular">{b.value}</span>
                  <span className="bucket-sub">{b.sub}</span>
                </button>
              ))}
            </div>

            <button
              type="button"
              className="btn btn-primary"
              style={{ width: '100%' }}
              disabled={Boolean(alreadyPredicted) || submitting}
              onClick={handleSubmit}
            >
              {alreadyPredicted
                ? `Prediction locked (${alreadyPredicted.bucket})`
                : submitting
                  ? 'Locking prediction...'
                  : user
                    ? `Lock "${selectedBucket}" for Over ${targetOver}`
                    : 'Sign in to predict'}
            </button>
          </>
        )}

        {error && <div className="error-text" role="alert">{error}</div>}
        {success && (
          <div className="notice-banner success" style={{ marginTop: 10 }} role="status">
            {success}
          </div>
        )}

        <div style={{ marginTop: 14 }}>
          <div style={{ fontSize: '0.72rem', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-dim)', fontWeight: 700 }}>
            Your Predictions
          </div>
          {!user ? (
            <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: 6 }}>
              Log in to submit over predictions and climb the live leaderboard.
            </p>
          ) : predictions.length === 0 ? (
            <p style={{ fontSize: '0.8rem', color: 'var(--text-dim)', marginTop: 6 }}>
              No predictions yet for this match. Pick a bucket above!
            </p>
          ) : (
            <div className="pred-list">
              {predictions.map((p) => {
                const badgeClass =
                  p.status === 'pending'
                    ? 'pending'
                    : p.status === 'void'
                      ? 'miss'
                      : p.points_awarded === 10
                        ? 'exact'
                        : p.points_awarded === 3
                          ? 'close'
                          : 'miss';
                return (
                  <div key={p.id} className="pred-item tabular">
                    <div>
                      <strong>Inn {p.innings} · Ov {p.over_num}</strong>
                      <span style={{ color: 'var(--text-muted)', marginLeft: 8 }}>Picked {p.bucket}</span>
                      {p.status === 'scored' && (
                        <span style={{ color: 'var(--text-dim)', marginLeft: 6 }}>(Actual: {p.actual_runs})</span>
                      )}
                      {p.status === 'void' && (
                        <span style={{ color: 'var(--text-dim)', marginLeft: 6 }}>(Partial over)</span>
                      )}
                    </div>
                    <span className={`pts-badge ${badgeClass}`}>
                      {p.status === 'pending' ? 'Pending' : p.status === 'void' ? 'Void' : `+${p.points_awarded} pts`}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
