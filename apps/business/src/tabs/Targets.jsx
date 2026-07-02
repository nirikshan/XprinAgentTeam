import React, { useState } from 'react';
import { api } from '../api.js';
import { useAsync, Badge } from '../ui.jsx';

export default function TargetsTab({ businessId, companyId }) {
  const base = `/api/businesses/${businessId}/companies/${companyId}`;
  const targets = useAsync(() => api('GET', `${base}/targets`), [companyId]);
  const agents = useAsync(() => api('GET', `${base}/agents`), [companyId]);
  const [form, setForm] = useState({ name: '', metric: 'revenue', target_value: '', unit: '' });
  const [error, setError] = useState(null);

  const create = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await api('POST', `${base}/targets`, { ...form, target_value: Number(form.target_value) });
      setForm({ name: '', metric: 'revenue', target_value: '', unit: '' });
      targets.reload();
    } catch (err) { setError(err.message); }
  };

  const setEditors = async (target, agentId) => {
    const current = target.editable_by || [];
    const next = current.includes(agentId) ? current.filter((x) => x !== agentId) : [...current, agentId];
    await api('PATCH', `${base}/targets/${target.id}`, { editable_by: next });
    targets.reload();
  };

  const updateValue = async (target) => {
    const v = prompt(`Current value for "${target.name}"`, target.current_value);
    if (v === null) return;
    await api('PATCH', `${base}/targets/${target.id}`, { current_value: Number(v) });
    targets.reload();
  };

  return (
    <div>
      <div className="card">
        <h2>New target</h2>
        <div className="grid cols-4">
          <div><label>Name</label><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Reach NPR 10,000 revenue" /></div>
          <div><label>Metric</label>
            <select value={form.metric} onChange={(e) => setForm({ ...form, metric: e.target.value })}>
              {['revenue', 'mrr', 'arr', 'leads', 'followers', 'sales', 'commits', 'visitors', 'custom'].map((m) => <option key={m}>{m}</option>)}
            </select>
          </div>
          <div><label>Target value</label><input type="number" value={form.target_value} onChange={(e) => setForm({ ...form, target_value: e.target.value })} /></div>
          <div><label>Unit</label><input value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} placeholder="NPR" /></div>
        </div>
        {error && <div className="error">{error}</div>}
        <button onClick={create} disabled={!form.name || !form.target_value}>Create target</button>
      </div>

      {targets.data?.map((t) => {
        const pct = Math.min(100, Math.round((Number(t.current_value) / Math.max(1, Number(t.target_value))) * 100));
        return (
          <div className="card" key={t.id}>
            <div className="row">
              <h2>{t.name}</h2>
              <div className="spacer" />
              <Badge status={t.status} />
            </div>
            <div className="row">
              <div className="progressbar" style={{ flex: 1 }}><div style={{ width: `${pct}%` }} /></div>
              <span className="muted">{t.current_value} / {t.target_value} {t.unit} ({pct}%)</span>
              <button className="small ghost" onClick={() => updateValue(t)}>Update</button>
            </div>
            <div className="mt">
              <label>Agents authorized to update this target</label>
              <div className="row" style={{ flexWrap: 'wrap' }}>
                {agents.data?.map((a) => (
                  <button key={a.id}
                    className={`small ${t.editable_by?.includes(a.id) ? '' : 'ghost'}`}
                    onClick={() => setEditors(t, a.id)}>
                    {a.name}
                  </button>
                ))}
              </div>
            </div>
          </div>
        );
      })}
      {targets.data && !targets.data.length && <p className="muted">No targets yet.</p>}
    </div>
  );
}
