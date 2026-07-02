import React from 'react';
import { api } from '../api.js';
import { useAsync, Stat, fmtCredits, fmtTime } from '../ui.jsx';

export default function CreditsTab({ businessId }) {
  const base = `/api/businesses/${businessId}`;
  const summary = useAsync(() => api('GET', `${base}/credits`), []);
  const ledger = useAsync(() => api('GET', `${base}/credits/ledger`), []);
  const s = summary.data;

  return (
    <div>
      {s && (
        <div className="grid cols-4">
          <Stat label="Balance" value={fmtCredits(s.balance)} />
          <Stat label="Spent today" value={fmtCredits(s.spentToday)} />
          <Stat label="Predicted monthly" value={fmtCredits(s.predictedMonthlySpend)} sub={`this month so far: ${fmtCredits(s.spentMonth)}`} />
          <Stat label="Days remaining" value={s.estimatedDaysRemaining ?? '∞'} sub="at current burn rate" />
        </div>
      )}

      <div className="grid cols-2 mt">
        <div className="card">
          <h2>Top spenders (this month)</h2>
          <table>
            <thead><tr><th>Agent</th><th>Role</th><th>Credits</th></tr></thead>
            <tbody>
              {s?.perAgent.slice(0, 10).map((r) => (
                <tr key={r.agentId}><td>{r.name}</td><td className="muted">{r.role}</td><td>{fmtCredits(r.credits)}</td></tr>
              ))}
            </tbody>
          </table>
          {s && !s.perAgent.length && <p className="muted">No agent spend yet.</p>}
        </div>
        <div className="card">
          <h2>By provider</h2>
          <table>
            <thead><tr><th>Provider</th><th>Calls</th><th>Tokens in/out</th></tr></thead>
            <tbody>
              {s?.perProvider.map((r) => (
                <tr key={r.provider}><td>{r.provider}</td><td>{r.calls}</td><td className="muted">{r.in_tok || 0} / {r.out_tok || 0}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <h2>Ledger (financial-grade, reconcilable)</h2>
        <table>
          <thead><tr><th>Time</th><th>Type</th><th>Amount</th><th>Balance after</th><th>Provider</th><th>Tokens</th></tr></thead>
          <tbody>
            {ledger.data?.slice(0, 50).map((l) => (
              <tr key={l.id}>
                <td className="muted">{fmtTime(l.created_at)}</td>
                <td><span className="badge">{l.type}</span></td>
                <td style={{ color: Number(l.amount) < 0 ? 'var(--red)' : 'var(--green)' }}>{fmtCredits(l.amount)}</td>
                <td>{fmtCredits(l.balance_after)}</td>
                <td className="muted">{l.provider || '—'}</td>
                <td className="muted">{l.input_tokens != null ? `${l.input_tokens}/${l.output_tokens}` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
