import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';

const SUGGESTIONS = [
  'What happened today?',
  'What are we working on?',
  "What's blocked?",
  'How much have we spent?',
  'Are we on track for our targets?',
];

export default function ChatTab({ businessId, companyId }) {
  const base = `/api/businesses/${businessId}/companies/${companyId}`;
  const [messages, setMessages] = useState([]);
  const [conversationId, setConversationId] = useState(null);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const bottomRef = useRef(null);

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages]);

  const ask = async (question) => {
    if (!question.trim() || busy) return;
    setBusy(true);
    setMessages((m) => [...m, { role: 'user', content: question }]);
    setInput('');
    try {
      const res = await api('POST', `${base}/chat`, { question, conversationId });
      setConversationId(res.conversationId);
      setMessages((m) => [...m, { role: 'company', content: res.answer, credits: res.credits }]);
    } catch (err) {
      setMessages((m) => [...m, { role: 'company', content: `⚠ ${err.message}` }]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card chat">
      <h2>Talk to your company</h2>
      <p className="muted">Answers are synthesized from live system state — workforce, tasks, spend, targets and blockers.</p>
      <div className="messages">
        {!messages.length && (
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {SUGGESTIONS.map((s) => <button key={s} className="small ghost" onClick={() => ask(s)}>{s}</button>)}
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`msg ${m.role}`}>
            <div className="bubble">{m.content}</div>
            {m.credits != null && <div className="muted" style={{ fontSize: 11 }}>{m.credits} credits</div>}
          </div>
        ))}
        {busy && <div className="msg company"><div className="bubble muted">The board is reviewing the state…</div></div>}
        <div ref={bottomRef} />
      </div>
      <form className="composer" onSubmit={(e) => { e.preventDefault(); ask(input); }}>
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask your company anything…" />
        <button disabled={busy || !input.trim()}>Send</button>
      </form>
    </div>
  );
}
