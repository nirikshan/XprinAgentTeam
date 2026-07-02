import React, { useState } from 'react';
import { api } from '../api.js';
import { useAsync, fmtCredits } from '../ui.jsx';

export default function Plans() {
  const plans = useAsync(() => api('GET', '/api/admin/plans'), []);
  const [form, setForm] = useState({ name: '', monthly_price_usd: 0, monthly_credits: 0, max_companies: 1, max_agents: 5 });
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const create = async (e) => {
    e.preventDefault();
    await api('POST', '/api/admin/plans', form);
    setForm({ name: '', monthly_price_usd: 0, monthly_credits: 0, max_companies: 1, max_agents: 5 });
    plans.reload();
  };

  return (
    <div>
      <h1>Plans & Billing</h1>
      <div className="card">
        <table>
          <thead><tr><th>Plan</th><th>Price / mo</th><th>Credits / mo</th><th>Companies</th><th>Agents</th></tr></thead>
          <tbody>
            {plans.data?.map((p) => (
              <tr key={p.id}>
                <td style={{ fontWeight: 600 }}>{p.name}</td>
                <td>${p.monthly_price_usd}</td>
                <td>{fmtCredits(p.monthly_credits)}</td>
                <td>{p.max_companies}</td>
                <td>{p.max_agents}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="card">
        <h2>Create plan</h2>
        <div className="grid cols-4">
          <div><label>Name</label><input value={form.name} onChange={set('name')} /></div>
          <div><label>Price (USD/mo)</label><input type="number" value={form.monthly_price_usd} onChange={set('monthly_price_usd')} /></div>
          <div><label>Credits / mo</label><input type="number" value={form.monthly_credits} onChange={set('monthly_credits')} /></div>
          <div><label>Max agents</label><input type="number" value={form.max_agents} onChange={set('max_agents')} /></div>
        </div>
        <button onClick={create} disabled={!form.name}>Create plan</button>
      </div>
    </div>
  );
}
