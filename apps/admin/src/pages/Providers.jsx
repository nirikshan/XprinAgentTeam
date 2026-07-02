import React, { useState } from 'react';
import { api } from '../api.js';
import { useAsync, Badge } from '../ui.jsx';

export default function Providers() {
  const providers = useAsync(() => api('GET', '/api/admin/providers'), []);
  const [form, setForm] = useState({ slug: '', name: '', default_model: '', api_key: '', usd_per_1k_input: 0.003, usd_per_1k_output: 0.015, priority: 50 });
  const [error, setError] = useState(null);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const create = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await api('POST', '/api/admin/providers', form);
      setForm({ ...form, slug: '', name: '', default_model: '', api_key: '' });
      providers.reload();
    } catch (err) { setError(err.message); }
  };

  const toggle = async (p) => { await api('PATCH', `/api/admin/providers/${p.id}`, { is_enabled: !p.is_enabled }); providers.reload(); };
  const rotate = async (p) => {
    const key = prompt(`New API key for ${p.name}`);
    if (!key) return;
    await api('PATCH', `/api/admin/providers/${p.id}`, { api_key: key });
    providers.reload();
  };

  return (
    <div>
      <h1>LLM Providers</h1>
      <div className="card">
        <table>
          <thead><tr><th>Provider</th><th>Model</th><th>$/1k in · out</th><th>Priority</th><th>Key</th><th>Status</th><th /></tr></thead>
          <tbody>
            {providers.data?.map((p) => (
              <tr key={p.id}>
                <td style={{ fontWeight: 600 }}>{p.name}<div className="muted" style={{ fontSize: 12 }}>{p.slug}</div></td>
                <td>{p.default_model}</td>
                <td className="muted">{p.usd_per_1k_input} · {p.usd_per_1k_output}</td>
                <td>{p.priority}</td>
                <td className="muted">{p.has_key ? 'encrypted ✓' : '—'}</td>
                <td><Badge status={p.is_enabled ? 'active' : 'failed'} /></td>
                <td>
                  <div className="row">
                    <button className="small ghost" onClick={() => toggle(p)}>{p.is_enabled ? 'Disable' : 'Enable'}</button>
                    <button className="small ghost" onClick={() => rotate(p)}>Rotate key</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card">
        <h2>Add provider</h2>
        <div className="grid cols-3">
          <div><label>Slug</label><input value={form.slug} onChange={set('slug')} placeholder="deepseek" /></div>
          <div><label>Name</label><input value={form.name} onChange={set('name')} placeholder="DeepSeek" /></div>
          <div><label>Default model</label><input value={form.default_model} onChange={set('default_model')} /></div>
          <div><label>API key</label><input type="password" value={form.api_key} onChange={set('api_key')} /></div>
          <div><label>$ per 1k input</label><input type="number" step="0.0001" value={form.usd_per_1k_input} onChange={set('usd_per_1k_input')} /></div>
          <div><label>$ per 1k output</label><input type="number" step="0.0001" value={form.usd_per_1k_output} onChange={set('usd_per_1k_output')} /></div>
        </div>
        {error && <div className="error">{error}</div>}
        <button onClick={create} disabled={!form.slug || !form.name || !form.default_model}>Add provider</button>
      </div>
    </div>
  );
}
