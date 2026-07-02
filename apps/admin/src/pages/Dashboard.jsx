import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Stat, fmtCredits } from '../ui.jsx';

export default function Dashboard() {
  const [stats, setStats] = useState(null);
  useEffect(() => {
    const load = () => api('GET', '/api/admin/stats').then(setStats).catch(() => {});
    load();
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, []);

  if (!stats) return <p className="muted">Loading…</p>;
  const a = stats.agentsByStatus || {};
  const q = stats.queueByStatus || {};
  return (
    <div>
      <h1>Platform Health</h1>
      <div className="grid cols-4">
        <Stat label="Businesses" value={stats.totalBusinesses} />
        <Stat label="Requests today" value={stats.requestsToday} />
        <Stat label="Credits spent (month)" value={fmtCredits(stats.creditsSpentThisMonth)} />
        <Stat label="Credits purchased" value={fmtCredits(stats.creditsPurchasedAllTime)} />
      </div>
      <div className="grid cols-4 mt">
        <Stat label="Agents running" value={(a.running || 0) + (a.reporting || 0)} sub={`${a.idle || 0} idle`} />
        <Stat label="Agents failed/blocked" value={(a.failed || 0) + (a.blocked || 0)} />
        <Stat label="Queue pending" value={q.pending || 0} sub={`${q.running || 0} running · ${q.failed || 0} failed`} />
        <Stat label="Server" value={`${stats.memoryMb} MB`} sub={`up ${Math.floor(stats.uptimeSec / 60)} min`} />
      </div>
    </div>
  );
}
