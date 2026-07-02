import React from 'react';
import { getSession, clearSession } from './api.js';
import { useHashRoute } from './ui.jsx';
import AuthPage from './pages/Auth.jsx';
import HomePage from './pages/Home.jsx';
import CompanyPage from './pages/Company.jsx';

export default function App() {
  const [path, navigate] = useHashRoute();
  const session = getSession();

  if (!session) return <AuthPage />;

  const businessId = session.businesses?.[0]?.id;
  if (!businessId) {
    return (
      <div className="auth card">
        <h1>No business found</h1>
        <p className="muted">Your account has no business membership.</p>
        <button onClick={() => { clearSession(); navigate('/login'); }}>Sign out</button>
      </div>
    );
  }

  const companyMatch = path.match(/^\/company\/([^/]+)(?:\/([^/]+))?/);

  return (
    <div className="app">
      <nav className="sidebar">
        <div className="brand">Xprin<span>AgentTeam</span></div>
        <a className={`navlink ${!companyMatch ? 'active' : ''}`} href="#/">Dashboard</a>
        <div className="spacer" />
        <div className="navlink" style={{ cursor: 'default' }}>
          <div style={{ fontWeight: 600, color: 'var(--text)' }}>{session.user.name}</div>
          <div style={{ fontSize: 12 }}>{session.businesses[0].name}</div>
        </div>
        <a className="navlink" onClick={() => { clearSession(); window.location.hash = '#/login'; window.location.reload(); }}>Sign out</a>
      </nav>
      <main className="main">
        {companyMatch
          ? <CompanyPage businessId={businessId} companyId={companyMatch[1]} tab={companyMatch[2] || 'monitor'} />
          : <HomePage businessId={businessId} />}
      </main>
    </div>
  );
}
