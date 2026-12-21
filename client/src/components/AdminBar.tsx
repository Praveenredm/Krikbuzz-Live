import { useState } from 'react';
import { FastForward, Pause, Play, RotateCcw, Shield } from 'lucide-react';
import { api } from '../api';

interface AdminBarProps {
  matchId: string;
  simulatorRunning: boolean;
  onStatusChange: (running: boolean) => void;
}

export function AdminBar({ matchId, simulatorRunning, onStatusChange }: AdminBarProps) {
  const [busy, setBusy] = useState(false);

  async function run(payload: Record<string, unknown>) {
    setBusy(true);
    try {
      const res = await api.simulate(matchId, payload);
      if (typeof res.running === 'boolean') {
        onStatusChange(res.running);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="admin-bar" role="region" aria-label="Admin simulator controls">
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#fcd34d', fontWeight: 700 }}>
        <Shield size={14} aria-hidden="true" />
        Admin Controls
      </div>
      <div className="admin-actions">
        <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => run({ action: 'step' })} type="button">
          <FastForward size={13} aria-hidden="true" /> Bowl Ball
        </button>
        <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => run({ runs: 4 })} type="button">
          4
        </button>
        <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => run({ runs: 6 })} type="button">
          6
        </button>
        <button className="btn btn-danger btn-sm" disabled={busy} onClick={() => run({ isWicket: true })} type="button">
          W
        </button>
        <button
          className="btn btn-secondary btn-sm"
          disabled={busy}
          onClick={() => run({ action: simulatorRunning ? 'pause' : 'start' })}
          type="button"
        >
          {simulatorRunning ? <Pause size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
          {simulatorRunning ? 'Pause' : 'Resume'}
        </button>
        <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => run({ action: 'reset' })} type="button">
          <RotateCcw size={13} aria-hidden="true" /> Reset
        </button>
      </div>
    </div>
  );
}
