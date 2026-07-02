import React, { useState } from 'react';
import { API, getSession, setSession, clearSession } from './api.js';
import { useHashRoute } from './ui.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Providers from './pages/Providers.jsx';
import Businesses from './pages/Businesses.jsx';
import Plans from './pages/Plans.jsx';

function Login() {
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState(null);
  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await fetch(`${API}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(form),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || 'Login failed');
      if (!json.user.isSuperAdmin) throw new Error('This console is for super admins only');
      setSession(json);
      window.location.reload();
    } catch (err) { setError(err.message); }
  };
  return (
    <div className="auth">
      <div className="card">
        <h1>Xprin<span style={{ color: 'var(--accent)' }}>AgentTeam</span> · Admin</h1>
        <form onSubmit={submit}>
          <label>Email</label>
          <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
          <label>Password</label>
          <input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required />
          {error && <div className="error">{error}</div>}
          <button>Sign in</button>
        </form>
      </div>
    </div>
  );
}

const PAGES = [
  ['/', 'Platform Health', Dashboard],
  ['/providers', 'LLM Providers', Providers],
  ['/businesses', 'Businesses', Businesses],
  ['/plans', 'Plans & Billing', Plans],
];

export default function App() {
  const [path] = useHashRoute();
  const session = getSession();
  if (!session) return <Login />;
  const Active = (PAGES.find(([p]) => p === path) || PAGES[0])[2];

  return (
    <div className="app">
      <nav className="sidebar">
        <div className="brand">Xprin<span>Admin</span></div>
        {PAGES.map(([p, label]) => (
          <a key={p} className={`navlink ${path === p ? 'active' : ''}`} href={`#${p}`}>{label}</a>
        ))}
        <div className="spacer" />
        <div className="navlink" style={{ cursor: 'default' }}>
          <div style={{ fontWeight: 600, color: 'var(--text)' }}>{session.user.name}</div>
          <div style={{ fontSize: 12 }}>super admin</div>
        </div>
        <a className="navlink" onClick={() => { clearSession(); window.location.reload(); }}>Sign out</a>
      </nav>
      <main className="main"><Active /></main>
    </div>
  );
}
