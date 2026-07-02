import React, { useState } from 'react';
import { api } from '../api.js';
import { useAsync, Stat, fmtCredits } from '../ui.jsx';

export default function HomePage({ businessId }) {
  const overview = useAsync(() => api('GET', `/api/businesses/${businessId}/overview`), [businessId]);
  const companies = useAsync(() => api('GET', `/api/businesses/${businessId}/companies`), [businessId]);
  const [vision, setVision] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const onboard = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const result = await api('POST', `/api/businesses/${businessId}/onboarding`, { vision, companyName });
      window.location.hash = `#/company/${result.companyId}/monitor`;
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const o = overview.data;
  return (
    <div>
      <h1>Dashboard</h1>
      {o && (
        <div className="grid cols-4">
          <Stat label="Companies" value={o.companies} />
          <Stat label="AI Employees" value={o.agents} />
          <Stat label="Credit balance" value={fmtCredits(o.credits.balance)} sub={`~${o.credits.estimatedDaysRemaining ?? '∞'} days left`} />
          <Stat label="Spend today" value={fmtCredits(o.credits.spentToday)} sub={`month: ${fmtCredits(o.credits.spentMonth)}`} />
        </div>
      )}

      <div className="card mt">
        <h2>Your companies</h2>
        {companies.data?.length ? (
          <table>
            <thead><tr><th>Name</th><th>Mission</th><th>Status</th><th /></tr></thead>
            <tbody>
              {companies.data.map((c) => (
                <tr key={c.id}>
                  <td style={{ fontWeight: 600 }}>{c.name}</td>
                  <td className="muted">{(c.mission || '').slice(0, 90)}</td>
                  <td><span className={`badge ${c.status}`}>{c.status}</span></td>
                  <td><a href={`#/company/${c.id}/monitor`}>Open →</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="muted">No companies yet — describe your vision below and the Starter Agent will assemble one.</p>
        )}
      </div>

      <div className="card">
        <h2>Start a new company (Starter Agent)</h2>
        <p className="muted">Describe your business, products, goals and budget in plain language. The Starter Agent designs the whole organization — departments, AI employees, goals, and targets. Everything is editable afterward.</p>
        <form onSubmit={onboard}>
          <label>Company name (optional)</label>
          <input value={companyName} onChange={(e) => setCompanyName(e.target.value)} placeholder="e.g. Xprin Technology" />
          <label>Your vision</label>
          <textarea value={vision} onChange={(e) => setVision(e.target.value)} required minLength={20}
            placeholder="We build affordable ERP software for Nepali SMEs. This year we want to launch V2, reach NPR 10,00,000 revenue, and grow our social presence…" />
          {error && <div className="error">{error}</div>}
          <button disabled={busy}>{busy ? 'Assembling your company…' : 'Build my company'}</button>
        </form>
      </div>
    </div>
  );
}
