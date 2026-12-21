import { useState } from 'react';
import { X } from 'lucide-react';
import { api, saveAuth } from '../api';
import type { User } from '../types';

interface AuthModalProps {
  onClose: () => void;
  onAuthenticated: (user: User) => void;
}

export function AuthModal({ onClose, onAuthenticated }: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res =
        mode === 'signup'
          ? await api.signup(email, password, name)
          : await api.login(email, password);
      saveAuth(res.token, res.user);
      onAuthenticated(res.user);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Sign in or sign up" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="card-header">
          <h2 className="card-title">{mode === 'login' ? 'Sign in to Krikbuzz Live' : 'Create Fan Account'}</h2>
          <button className="icon-btn" onClick={onClose} type="button" aria-label="Close modal">
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="card-body">
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginBottom: 14 }}>
            <button
              type="button"
              className={`btn btn-sm ${mode === 'login' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => {
                setMode('login');
                setError('');
              }}
            >
              Log In
            </button>
            <button
              type="button"
              className={`btn btn-sm ${mode === 'signup' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => {
                setMode('signup');
                setError('');
              }}
            >
              Sign Up
            </button>
          </div>

          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {mode === 'signup' && (
              <div>
                <label htmlFor="auth-name" style={{ fontSize: '0.76rem', color: 'var(--text-muted)', display: 'block', marginBottom: 4 }}>
                  Display Name
                </label>
                <input
                  id="auth-name"
                  className="input"
                  required
                  minLength={2}
                  placeholder="e.g. Aarav"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
            )}

            <div>
              <label htmlFor="auth-email" style={{ fontSize: '0.76rem', color: 'var(--text-muted)', display: 'block', marginBottom: 4 }}>
                Email
              </label>
              <input
                id="auth-email"
                type="email"
                className="input"
                required
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>

            <div>
              <label htmlFor="auth-password" style={{ fontSize: '0.76rem', color: 'var(--text-muted)', display: 'block', marginBottom: 4 }}>
                Password
              </label>
              <input
                id="auth-password"
                type="password"
                className="input"
                required
                minLength={8}
                placeholder="At least 8 characters"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>

            {error && <div className="error-text" role="alert">{error}</div>}

            <button className="btn btn-primary" style={{ marginTop: 6 }} disabled={loading} type="submit">
              {loading ? 'Please wait...' : mode === 'login' ? 'Log In' : 'Create Account'}
            </button>
          </form>

          <p style={{ fontSize: '0.72rem', color: 'var(--text-dim)', marginTop: 12, textAlign: 'center' }}>
            Admin credentials are configured via <code>ADMIN_EMAIL</code> / <code>ADMIN_PASSWORD</code> or generated on first boot.
          </p>
        </div>
      </div>
    </div>
  );
}
