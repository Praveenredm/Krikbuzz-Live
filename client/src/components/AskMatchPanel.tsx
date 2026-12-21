import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Send, Sparkles } from 'lucide-react';
import { api } from '../api';

interface QAItem {
  id: string;
  question: string;
  answer: string;
}

const SUGGESTIONS = [
  'Who is the top scorer?',
  'Who has the most wickets?',
  'What is the run rate?',
  'Show recent balls',
  'What are the extras?',
  'What is the weather tomorrow?',
];

interface AskMatchPanelProps {
  matchId: string;
}

type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
};

export function AskMatchPanel({ matchId }: AskMatchPanelProps) {
  const [question, setQuestion] = useState('');
  const [items, setItems] = useState<QAItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const speechSupported =
    typeof window !== 'undefined' &&
    Boolean(
      (window as unknown as Record<string, unknown>).SpeechRecognition ||
        (window as unknown as Record<string, unknown>).webkitSpeechRecognition
    );

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [items.length, loading]);

  async function ask(qText: string) {
    const clean = qText.trim();
    if (!clean || loading) return;
    setError('');
    setLoading(true);
    setQuestion('');
    try {
      const { answer } = await api.askMatch(matchId, clean);
      setItems((prev) => [...prev, { id: `${Date.now()}`, question: clean, answer }]);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  function toggleVoice() {
    if (!speechSupported) {
      setError('Voice input is not supported in this browser.');
      return;
    }
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const SpeechCtor = (
      (window as unknown as Record<string, unknown>).SpeechRecognition ||
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition
    ) as new () => SpeechRecognitionLike;

    const rec = new SpeechCtor();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript || '';
      if (transcript) {
        setQuestion(transcript);
        ask(transcript);
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  }

  return (
    <section className="card" aria-label="Ask the match AI">
      <div className="card-header">
        <h2 className="card-title">
          <Sparkles size={16} style={{ color: 'var(--emerald)' }} aria-hidden="true" />
          Ask the Match
        </h2>
        <span style={{ fontSize: '0.7rem', color: '#34d399', fontWeight: 600 }}>Grounded data only</span>
      </div>

      <div className="card-body">
        <div className="chip-row" role="group" aria-label="Suggested questions">
          {SUGGESTIONS.map((s) => (
            <button key={s} className="suggest-chip" type="button" onClick={() => ask(s)} disabled={loading}>
              {s}
            </button>
          ))}
        </div>

        <div className="messages-scroll" style={{ height: 265 }} aria-live="polite">
          {items.length === 0 ? (
            <div className="empty-state">
              Ask any stat about this match — I answer strictly from stored ball-by-ball data and never invent a number.
            </div>
          ) : (
            items.map((item) => (
              <div key={item.id} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div className="ask-question">{item.question}</div>
                <div className="ask-answer">{item.answer}</div>
              </div>
            ))
          )}
          {loading && (
            <div className="ask-answer" style={{ color: 'var(--text-muted)', fontStyle: 'italic' }}>
              Checking stored match data...
            </div>
          )}
          <div ref={endRef} />
        </div>

        <form
          className="chat-form"
          onSubmit={(e) => {
            e.preventDefault();
            ask(question);
          }}
        >
          <input
            className="input"
            placeholder="Ask e.g. Who is the top scorer?"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            disabled={loading}
            aria-label="Ask a question about the match"
          />
          <button
            type="button"
            className={`icon-btn ${listening ? 'active' : ''}`}
            onClick={toggleVoice}
            title={
              !speechSupported
                ? 'Voice input unavailable in this browser (use Chrome or Edge)'
                : listening
                  ? 'Stop voice input'
                  : 'Ask by voice'
            }
            aria-label={
              !speechSupported
                ? 'Voice input unavailable in this browser'
                : listening
                  ? 'Stop voice input'
                  : 'Ask by voice'
            }
            style={{ width: 38, height: 38, flexShrink: 0, opacity: speechSupported ? 1 : 0.5 }}
          >
            {listening ? <MicOff size={16} aria-hidden="true" /> : <Mic size={16} aria-hidden="true" />}
          </button>
          <button className="btn btn-primary" disabled={loading || !question.trim()} type="submit" aria-label="Ask question">
            <Send size={15} aria-hidden="true" />
          </button>
        </form>

        {error && <div className="error-text" role="alert">{error}</div>}
      </div>
    </section>
  );
}
