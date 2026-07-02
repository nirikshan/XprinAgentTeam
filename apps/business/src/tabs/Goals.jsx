import React, { useState } from 'react';
import { api } from '../api.js';
import { useAsync, Badge } from '../ui.jsx';

export default function GoalsTab({ businessId, companyId }) {
  const base = `/api/businesses/${businessId}/companies/${companyId}`;
  const goals = useAsync(() => api('GET', `${base}/goals`), [companyId]);
  const [form, setForm] = useState({ title: '', description: '' });
  const [error, setError] = useState(null);

  const create = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await api('POST', `${base}/goals`, form);
      setForm({ title: '', description: '' });
      goals.reload();
    } catch (err) { setError(err.message); }
  };

  return (
    <div>
      <div className="card">
        <h2>Set a goal in plain language</h2>
        <p className="muted">Goals decompose automatically into projects and tasks, assigned to the right agents with risk analysis.</p>
        <form onSubmit={create}>
          <label>Goal</label>
          <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })}
            placeholder="e.g. Become the leading ERP company in Nepal" required />
          <label>Context (optional)</label>
          <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          {error && <div className="error">{error}</div>}
          <button>Set goal</button>
        </form>
      </div>

      {goals.data?.map((g) => (
        <div className="card" key={g.id}>
          <div className="row">
            <h2>{g.title}</h2>
            <div className="spacer" />
            <Badge status={g.status} />
          </div>
          {g.description && <p className="muted">{g.description}</p>}
          <div className="row">
            <div className="progressbar" style={{ flex: 1 }}><div style={{ width: `${g.progress}%` }} /></div>
            <span className="muted">{g.progress}%</span>
          </div>
          {g.risk_notes && (
            <div className="mt">
              <h3>Risks</h3>
              {g.risk_notes.split('\n').map((r, i) => <div key={i} className="muted">⚠ {r}</div>)}
            </div>
          )}
        </div>
      ))}
      {goals.data && !goals.data.length && <p className="muted">No goals yet.</p>}
    </div>
  );
}
