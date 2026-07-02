import React from 'react';
import { api } from '../api.js';
import { useAsync, Badge, fmtTime } from '../ui.jsx';

export default function ApprovalsTab({ businessId }) {
  const base = `/api/businesses/${businessId}`;
  const approvals = useAsync(() => api('GET', `${base}/approvals`), []);

  const decide = async (id, approve) => {
    await api('POST', `${base}/approvals/${id}/decide`, { approve });
    approvals.reload();
  };

  const pending = approvals.data?.filter((a) => a.status === 'pending') || [];
  const decided = approvals.data?.filter((a) => a.status !== 'pending') || [];

  return (
    <div>
      <div className="card">
        <h2>Waiting for your approval</h2>
        <p className="muted">Agents cannot publish, pay, deploy, or message externally without a human decision. This is the bounded-autonomy gate.</p>
        {pending.map((a) => (
          <div className="agentcard mt" key={a.id}>
            <div className="row">
              <span className="name">{a.action_type}</span>
              <div className="spacer" />
              <span className="muted">{fmtTime(a.created_at)}</span>
            </div>
            <p>{a.payload?.description || JSON.stringify(a.payload)}</p>
            {a.reason && <p className="muted">Why: {a.reason}</p>}
            <div className="row">
              <button className="small" onClick={() => decide(a.id, true)}>Approve</button>
              <button className="small danger" onClick={() => decide(a.id, false)}>Reject</button>
            </div>
          </div>
        ))}
        {!pending.length && <p className="muted">Nothing pending.</p>}
      </div>

      <div className="card">
        <h2>History</h2>
        <table>
          <thead><tr><th>Action</th><th>Description</th><th>Status</th><th>When</th></tr></thead>
          <tbody>
            {decided.map((a) => (
              <tr key={a.id}>
                <td>{a.action_type}</td>
                <td className="muted">{(a.payload?.description || '').slice(0, 100)}</td>
                <td><Badge status={a.status} /></td>
                <td className="muted">{fmtTime(a.decided_at || a.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
