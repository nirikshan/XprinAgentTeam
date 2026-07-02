import React, { useState } from 'react';
import { api } from '../api.js';
import { useAsync, fmtTime } from '../ui.jsx';

const CATEGORIES = ['legal', 'sales', 'finance', 'engineering', 'marketing', 'other'];
const KINDS = ['text', 'url', 'pdf', 'word', 'excel', 'image', 'video', 'audio'];

export default function ResourcesTab({ businessId, companyId }) {
  const base = `/api/businesses/${businessId}/companies/${companyId}`;
  const resources = useAsync(() => api('GET', `${base}/resources`), [companyId]);
  const departments = useAsync(() => api('GET', `${base}/departments`), [companyId]);
  const [form, setForm] = useState({ name: '', kind: 'text', category: 'other', content: '', tags: '', allowed: [] });

  const create = async (e) => {
    e.preventDefault();
    await api('POST', `${base}/resources`, {
      name: form.name, kind: form.kind, category: form.category, content: form.content,
      tags: form.tags ? form.tags.split(',').map((t) => t.trim()) : [],
      allowed_departments: form.allowed.length ? form.allowed : undefined,
    });
    setForm({ ...form, name: '', content: '', tags: '' });
    resources.reload();
  };

  const toggleDept = (id) => setForm((f) => ({
    ...f, allowed: f.allowed.includes(id) ? f.allowed.filter((x) => x !== id) : [...f.allowed, id],
  }));

  const deptNames = (ids) => !ids || !ids.length
    ? 'all departments'
    : ids.map((id) => departments.data?.find((d) => d.id === id)?.name || '?').join(', ');

  return (
    <div>
      <div className="card">
        <h2>Add knowledge</h2>
        <div className="grid cols-3">
          <div><label>Name</label><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
          <div><label>Type</label><select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>{KINDS.map((k) => <option key={k}>{k}</option>)}</select></div>
          <div><label>Category</label><select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></div>
        </div>
        <label>Content / URL / extracted text</label>
        <textarea value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} />
        <label>Tags (comma separated)</label>
        <input value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} placeholder="brand, contract, q3" />
        <label>Visible to (none selected = all departments)</label>
        <div className="row" style={{ flexWrap: 'wrap', marginBottom: 8 }}>
          {departments.data?.map((d) => (
            <button key={d.id} type="button" className={`small ${form.allowed.includes(d.id) ? '' : 'ghost'}`} onClick={() => toggleDept(d.id)}>{d.name}</button>
          ))}
        </div>
        <button onClick={create} disabled={!form.name}>Add resource</button>
      </div>

      <div className="card">
        <h2>Knowledge base</h2>
        <table>
          <thead><tr><th>Name</th><th>Type</th><th>Category</th><th>Tags</th><th>Access</th><th>Added</th><th /></tr></thead>
          <tbody>
            {resources.data?.map((r) => (
              <tr key={r.id}>
                <td style={{ fontWeight: 600 }}>{r.name}</td>
                <td>{r.kind}</td>
                <td>{r.category || '—'}</td>
                <td className="muted">{(r.tags || []).join(', ')}</td>
                <td className="muted">{deptNames(r.allowed_departments)}</td>
                <td className="muted">{fmtTime(r.created_at)}</td>
                <td><button className="small danger" onClick={async () => { await api('DELETE', `${base}/resources/${r.id}`); resources.reload(); }}>Delete</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        {resources.data && !resources.data.length && <p className="muted">Upload contracts, brand assets, docs — agents only see what their department is authorized for.</p>}
      </div>
    </div>
  );
}
