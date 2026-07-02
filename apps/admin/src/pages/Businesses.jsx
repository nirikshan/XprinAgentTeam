import React from 'react';
import { api } from '../api.js';
import { useAsync, Badge, fmtCredits } from '../ui.jsx';

export default function Businesses() {
  const businesses = useAsync(() => api('GET', '/api/admin/businesses'), []);
  const plans = useAsync(() => api('GET', '/api/admin/plans'), []);

  const grantCredits = async (b) => {
    const amount = prompt(`Credits to grant to ${b.name} (negative to deduct)`, '1000');
    if (!amount) return;
    await api('POST', `/api/admin/businesses/${b.id}/credits`, { amount: Number(amount), reason: 'admin grant' });
    businesses.reload();
  };

  const toggleStatus = async (b) => {
    await api('PATCH', `/api/admin/businesses/${b.id}`, { status: b.status === 'active' ? 'suspended' : 'active' });
    businesses.reload();
  };

  const setPlan = async (b, planId) => {
    await api('PATCH', `/api/admin/businesses/${b.id}`, { plan_id: planId });
    businesses.reload();
  };

  const setCeiling = async (b) => {
    const v = prompt(`Daily credit ceiling for ${b.name} (blank = none)`, b.daily_credit_ceiling ?? '');
    await api('PATCH', `/api/admin/businesses/${b.id}`, { daily_credit_ceiling: v === '' ? null : Number(v) });
    businesses.reload();
  };

  return (
    <div>
      <h1>Businesses</h1>
      <div className="card">
        <table>
          <thead><tr><th>Business</th><th>Plan</th><th>Balance</th><th>Daily ceiling</th><th>Status</th><th /></tr></thead>
          <tbody>
            {businesses.data?.map((b) => (
              <tr key={b.id}>
                <td style={{ fontWeight: 600 }}>{b.name}<div className="muted" style={{ fontSize: 12 }}>{b.slug}</div></td>
                <td>
                  <select style={{ marginBottom: 0, width: 140 }} value={b.plan_id || ''} onChange={(e) => setPlan(b, e.target.value)}>
                    <option value="">—</option>
                    {plans.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </td>
                <td>{fmtCredits(b.credit_balance)}</td>
                <td className="muted">{b.daily_credit_ceiling ?? 'none'}</td>
                <td><Badge status={b.status} /></td>
                <td>
                  <div className="row">
                    <button className="small" onClick={() => grantCredits(b)}>+ Credits</button>
                    <button className="small ghost" onClick={() => setCeiling(b)}>Ceiling</button>
                    <button className={`small ${b.status === 'active' ? 'danger' : ''}`} onClick={() => toggleStatus(b)}>
                      {b.status === 'active' ? 'Suspend' : 'Activate'}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {businesses.data && !businesses.data.length && <p className="muted">No businesses yet — they appear when owners sign up.</p>}
      </div>
    </div>
  );
}
