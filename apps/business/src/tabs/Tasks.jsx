import React, { useState } from 'react';
import { api } from '../api.js';
import { useAsync, Badge, fmtTime } from '../ui.jsx';

export default function TasksTab({ businessId, companyId }) {
  const base = `/api/businesses/${businessId}/companies/${companyId}`;
  const tasks = useAsync(() => api('GET', `${base}/tasks`), [companyId]);
  const agents = useAsync(() => api('GET', `${base}/agents`), [companyId]);
  const [filter, setFilter] = useState('all');
  const [expanded, setExpanded] = useState(null);
  const [form, setForm] = useState({ title: '', agent_id: '' });

  const agentName = (id) => agents.data?.find((a) => a.id === id)?.name || 'unassigned';
  const rows = (tasks.data || []).filter((t) => filter === 'all' || t.status === filter);

  const create = async (e) => {
    e.preventDefault();
    await api('POST', `${base}/tasks`, { title: form.title, agent_id: form.agent_id || undefined });
    setForm({ title: '', agent_id: '' });
    tasks.reload();
  };

  return (
    <div>
      <div className="card">
        <h2>Assign a task</h2>
        <div className="grid cols-3">
          <div style={{ gridColumn: 'span 2' }}><label>Task</label><input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></div>
          <div><label>Assignee</label>
            <select value={form.agent_id} onChange={(e) => setForm({ ...form, agent_id: e.target.value })}>
              <option value="">— auto —</option>
              {agents.data?.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.role})</option>)}
            </select>
          </div>
        </div>
        <button onClick={create} disabled={!form.title}>Create task</button>
      </div>

      <div className="card">
        <div className="row">
          <h2>Tasks</h2>
          <div className="spacer" />
          <select style={{ width: 180, marginBottom: 0 }} value={filter} onChange={(e) => setFilter(e.target.value)}>
            {['all', 'pending', 'assigned', 'in_progress', 'awaiting_approval', 'done', 'failed'].map((s) => <option key={s}>{s}</option>)}
          </select>
        </div>
        <table>
          <thead><tr><th>Task</th><th>Assignee</th><th>Priority</th><th>Status</th><th>Created</th></tr></thead>
          <tbody>
            {rows.map((t) => (
              <React.Fragment key={t.id}>
                <tr onClick={() => setExpanded(expanded === t.id ? null : t.id)} style={{ cursor: 'pointer' }}>
                  <td>{t.title}</td>
                  <td>{agentName(t.agent_id)}</td>
                  <td>P{t.priority}</td>
                  <td><Badge status={t.status} /></td>
                  <td className="muted">{fmtTime(t.created_at)}</td>
                </tr>
                {expanded === t.id && (t.output || t.description) && (
                  <tr><td colSpan={5}>
                    {t.description && <p className="muted">{t.description}</p>}
                    {t.output && <div><h3>Work product</h3><p style={{ whiteSpace: 'pre-wrap' }}>{t.output}</p></div>}
                  </td></tr>
                )}
              </React.Fragment>
            ))}
          </tbody>
        </table>
        {!rows.length && <p className="muted">No tasks match.</p>}
      </div>
    </div>
  );
}
