import React, { useState } from 'react';
import { API, setSession } from '../api.js';

export default function AuthPage() {
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ email: '', password: '', name: '', businessName: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const res = await fetch(`${API}/api/auth/${mode === 'login' ? 'login' : 'register'}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(form),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || 'Failed');
      setSession(json);
      window.location.hash = '#/';
      window.location.reload();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth">
      <div className="card">
        <h1>Xprin<span style={{ color: 'var(--accent)' }}>AgentTeam</span></h1>
        <p className="muted">Your AI company, working 24/7.</p>
        <form onSubmit={submit}>
          {mode === 'register' && (
            <>
              <label>Your name</label>
              <input value={form.name} onChange={set('name')} required />
              <label>Business name</label>
              <input value={form.businessName} onChange={set('businessName')} required />
            </>
          )}
          <label>Email</label>
          <input type="email" value={form.email} onChange={set('email')} required />
          <label>Password</label>
          <input type="password" value={form.password} onChange={set('password')} minLength={8} required />
          {error && <div className="error">{error}</div>}
          <button disabled={busy}>{mode === 'login' ? 'Sign in' : 'Create account'}</button>
        </form>
        <p className="mt muted">
          {mode === 'login' ? (
            <>New here? <a onClick={() => setMode('register')} style={{ cursor: 'pointer' }}>Create a business</a></>
          ) : (
            <>Already registered? <a onClick={() => setMode('login')} style={{ cursor: 'pointer' }}>Sign in</a></>
          )}
        </p>
      </div>
    </div>
  );
}
