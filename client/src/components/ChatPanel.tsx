import { useEffect, useRef, useState } from 'react';
import { MessageSquare, Send, ShieldAlert } from 'lucide-react';
import { api } from '../api';
import type { ChatMessage, User } from '../types';

interface ChatPanelProps {
  matchId: string;
  messages: ChatMessage[];
  user: User | null;
  onRequireAuth: () => void;
}

export function ChatPanel({ matchId, messages, user, onRequireAuth }: ChatPanelProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [moderated, setModerated] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    const clean = text.trim();
    if (!clean) return;

    setError('');
    setModerated(false);
    setSending(true);
    try {
      await api.sendChat(matchId, clean);
      setText('');
    } catch (err) {
      const e2 = err as Error & { status?: number; moderated?: boolean };
      setError(e2.message);
      setModerated(e2.status === 422 || Boolean(e2.moderated));
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="card" aria-label="Fan chat">
      <div className="card-header">
        <h2 className="card-title">
          <MessageSquare size={16} style={{ color: 'var(--blue)' }} aria-hidden="true" />
          Fan Chat
        </h2>
        <span style={{ fontSize: '0.7rem', color: 'var(--text-dim)' }}>AI moderated · 5/10s limit</span>
      </div>

      <div className="card-body">
        <div className="messages-scroll" role="log" aria-live="polite">
          {messages.length === 0 ? (
            <div className="empty-state">
              Stadium is warming up! Send the first message to kick off the banter.
            </div>
          ) : (
            messages.map((m) => {
              const isMine = user?.id === m.user_id;
              return (
                <div key={m.id} className={`chat-bubble ${isMine ? 'mine' : ''}`}>
                  <div className="chat-meta">
                    <span style={{ fontWeight: 700, color: isMine ? '#6ee7b7' : 'var(--text)' }}>
                      {m.user_name}
                      {m.user_role === 'admin' && (
                        <span className="role-badge" style={{ marginLeft: 5 }}>Admin</span>
                      )}
                    </span>
                    <span className="tabular">
                      {new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  <div style={{ wordBreak: 'break-word', lineHeight: 1.4 }}>{m.text}</div>
                </div>
              );
            })
          )}
          <div ref={endRef} />
        </div>

        <form className="chat-form" onSubmit={handleSubmit}>
          <label htmlFor="chat-input" className="sr-only" style={{ position: 'absolute', left: -9999 }}>
            Chat message
          </label>
          <input
            id="chat-input"
            className="input"
            placeholder={user ? 'Drop your match reaction...' : 'Sign in to join fan chat...'}
            value={text}
            maxLength={400}
            onChange={(e) => setText(e.target.value)}
            disabled={sending}
          />
          <button className="btn btn-primary" disabled={sending || (Boolean(user) && !text.trim())} type="submit" aria-label="Send message">
            <Send size={15} aria-hidden="true" />
          </button>
        </form>

        {error && (
          <div className="error-text" role="alert" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {moderated && <ShieldAlert size={14} aria-hidden="true" />}
            {error}
          </div>
        )}
      </div>
    </section>
  );
}
