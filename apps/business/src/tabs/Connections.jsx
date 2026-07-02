import React, { useState } from 'react';
import { api } from '../api.js';
import { useAsync, Badge, fmtTime } from '../ui.jsx';

export default function ConnectionsTab({ businessId, companyId }) {
  const base = `/api/businesses/${businessId}`;
  const catalogue = useAsync(() => api('GET', `${base}/connectors`), []);
  const connections = useAsync(() => api('GET', `${base}/connections`), []);
  const [provider, setProvider] = useState('');
  const [name, setName] = useState('');
  const [creds, setCreds] = useState({});
  const [error, setError] = useState(null);

  const selected = catalogue.data?.find((c) => c.slug === provider);

  const create = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await api('POST', `${base}/connections`, { provider, name, credentials: creds, company_id: companyId });
      setProvider(''); setName(''); setCreds({});
      connections.reload();
    } catch (err) { setError(err.message); }
  };

  return (
    <div>
      <div className="card">
        <h2>Connect a service</h2>
        <p className="muted">Agents act through connections. Actions that publish or send externally always require your approval first.</p>
        <div className="grid cols-3">
          <div>
            <label>Service</label>
            <select value={provider} onChange={(e) => { setProvider(e.target.value); setCreds({}); }}>
              <option value="">— choose —</option>
              {catalogue.data?.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
            </select>
          </div>
          <div><label>Label</label><input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Main repo" /></div>
        </div>
        {selected?.credentialFields.map((f) => (
          <div key={f}>
            <label>{f}</label>
            <input type="password" value={creds[f] || ''} onChange={(e) => setCreds({ ...creds, [f]: e.target.value })} />
          </div>
        ))}
        {selected && (
          <p className="muted">
            Actions: {selected.actions.map((a) => `${a.action}${a.risky ? ' 🔒(approval)' : ''}`).join(' · ')}
          </p>
        )}
        {error && <div className="error">{error}</div>}
        <button onClick={create} disabled={!provider || !name}>Connect</button>
      </div>

      <div className="card">
        <h2>Connected services</h2>
        <table>
          <thead><tr><th>Service</th><th>Label</th><th>Status</th><th>Credentials</th><th>Since</th><th /></tr></thead>
          <tbody>
            {connections.data?.map((c) => (
              <tr key={c.id}>
                <td style={{ fontWeight: 600 }}>{c.provider}</td>
                <td>{c.name}</td>
                <td><Badge status={c.status} /></td>
                <td className="muted">{c.has_credentials ? 'stored (encrypted)' : 'none'}</td>
                <td className="muted">{fmtTime(c.created_at)}</td>
                <td><button className="small danger" onClick={async () => { await api('DELETE', `${base}/connections/${c.id}`); connections.reload(); }}>Disconnect</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        {connections.data && !connections.data.length && <p className="muted">No connections yet.</p>}
      </div>
    </div>
  );
}
