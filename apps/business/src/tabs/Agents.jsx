import React, { useState } from 'react';
import { api } from '../api.js';
import { useAsync, Badge } from '../ui.jsx';

const TIERS = ['executive', 'business', 'engineering', 'creative', 'research', 'general'];

export default function AgentsTab({ businessId, companyId }) {
  const base = `/api/businesses/${businessId}/companies/${companyId}`;
  const agents = useAsync(() => api('GET', `${base}/agents`), [companyId]);
  const departments = useAsync(() => api('GET', `${base}/departments`), [companyId]);
  const [form, setForm] = useState({ name: '', role: '', tier: 'general', personality: '', daily_credit_limit: 500, interval_minutes: 30 });
  const [error, setError] = useState(null);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const create = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await api('POST', `${base}/agents`, form);
      setForm({ ...form, name: '', role: '', personality: '' });
      agents.reload();
    } catch (err) { setError(err.message); }
  };

  const fire = async (id) => {
    try { await api('POST', `${base}/agents/${id}/run`, {}); agents.reload(); }
    catch (err) { setError(err.message); }
  };

  const toggle = async (agent) => {
    await api('PATCH', `${base}/agents/${agent.id}`, { status: agent.status === 'disabled' ? 'idle' : 'disabled' });
    agents.reload();
  };

  const deptName = (id) => departments.data?.find((d) => d.id === id)?.name || '—';
  const agentName = (id) => agents.data?.find((a) => a.id === id)?.name || '—';

  return (
    <div>
      {error && <div className="error">{error}</div>}
      <div className="card">
        <h2>AI Employees</h2>
        <table>
          <thead><tr><th>Name</th><th>Role</th><th>Department</th><th>Reports to</th><th>Status</th><th>Daily limit</th><th>Cycle</th><th /></tr></thead>
          <tbody>
            {agents.data?.map((a) => (
              <tr key={a.id}>
                <td style={{ fontWeight: 600 }}>{a.name}</td>
                <td>{a.role}<div className="muted" style={{ fontSize: 12 }}>{a.tier}</div></td>
                <td>{deptName(a.department_id)}</td>
                <td>{agentName(a.reports_to)}</td>
                <td><Badge status={a.status} /></td>
                <td>{a.daily_credit_limit} cr</td>
                <td>{a.schedule?.intervalMinutes || '—'} min</td>
                <td>
                  <div className="row">
                    <button className="small" onClick={() => fire(a.id)} disabled={a.status === 'disabled'}>▶ Fire now</button>
                    <button className="small ghost" onClick={() => toggle(a)}>{a.status === 'disabled' ? 'Enable' : 'Disable'}</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card">
        <h2>Hire a custom agent</h2>
        <div className="grid cols-3">
          <div><label>Name</label><input value={form.name} onChange={set('name')} /></div>
          <div><label>Role</label><input value={form.role} onChange={set('role')} placeholder="e.g. Social Media Manager" /></div>
          <div><label>Tier</label>
            <select value={form.tier} onChange={set('tier')}>{TIERS.map((t) => <option key={t}>{t}</option>)}</select>
          </div>
        </div>
        <label>Personality / instructions</label>
        <input value={form.personality} onChange={set('personality')} placeholder="Tone, priorities, working style…" />
        <div className="grid cols-3">
          <div><label>Daily credit limit</label><input type="number" value={form.daily_credit_limit} onChange={set('daily_credit_limit')} /></div>
          <div><label>Work cycle (minutes)</label><input type="number" value={form.interval_minutes} onChange={set('interval_minutes')} /></div>
          <div style={{ display: 'flex', alignItems: 'flex-end' }}><button onClick={create} disabled={!form.name || !form.role}>Hire agent</button></div>
        </div>
      </div>
    </div>
  );
}
