import React, { useEffect, useRef, useState } from 'react';
import { api, openSocket } from '../api.js';
import { Stat, Badge, fmtTime } from '../ui.jsx';

const eventDetail = (e) => {
  const p = e.payload || {};
  return p.title || p.summary || p.agentName || p.reason ||
    (p.credits != null ? `${p.credits} credits (${p.provider || ''})` : '') ||
    (p.error ? `error: ${p.error}` : '') || '';
};

/**
 * Monitor Operations — watch the company work in real time.
 * Snapshot on load; WebSocket events stream in live and refresh the
 * workforce grid, so agents visibly go idle → queued → running → reporting.
 */
export default function MonitorTab({ businessId, companyId }) {
  const [snapshot, setSnapshot] = useState(null);
  const [live, setLive] = useState([]);
  const [connected, setConnected] = useState(false);
  const wsRef = useRef(null);
  const refreshTimer = useRef(null);

  const load = () =>
    api('GET', `/api/businesses/${businessId}/companies/${companyId}/operations`).then(setSnapshot);

  useEffect(() => {
    load();
    const ws = openSocket(businessId, (msg) => {
      if (msg.kind === 'hello') setConnected(true);
      if (msg.kind === 'event' && msg.data.company_id === companyId) {
        setLive((prev) => [msg.data, ...prev].slice(0, 100));
        // debounce a snapshot refresh so statuses/counters stay current
        clearTimeout(refreshTimer.current);
        refreshTimer.current = setTimeout(load, 800);
      }
    });
    if (ws) {
      ws.onclose = () => setConnected(false);
      wsRef.current = ws;
    }
    const poll = setInterval(load, 15000); // fallback if WS drops
    return () => { ws?.close(); clearInterval(poll); clearTimeout(refreshTimer.current); };
  }, [businessId, companyId]);

  if (!snapshot) return <p className="muted">Loading operations…</p>;
  const events = [...live, ...snapshot.events.filter((e) => !live.some((l) => l.id === e.id))].slice(0, 100);
  const t = snapshot.tasks || {};
  const q = snapshot.queue || {};

  return (
    <div>
      <div className="grid cols-4">
        <Stat label="Agents working" value={snapshot.agents.filter((a) => ['running', 'reporting', 'queued'].includes(a.status)).length} sub={`${snapshot.agents.length} total`} />
        <Stat label="Tasks done" value={t.done || 0} sub={`${(t.in_progress || 0) + (t.assigned || 0)} active · ${t.pending || 0} waiting`} />
        <Stat label="Queue" value={q.pending || 0} sub={`${q.running || 0} running · ${q.failed || 0} failed`} />
        <Stat label="Live feed" value={connected ? 'LIVE' : 'polling'} sub={connected ? 'WebSocket connected' : 'reconnecting…'} />
      </div>

      <div className="grid cols-2 mt">
        <div className="card">
          <h2>Workforce</h2>
          <div className="grid cols-2">
            {snapshot.agents.map((a) => (
              <div className="agentcard" key={a.id}>
                <div className="row">
                  <span className="name">{a.name}</span>
                  <div className="spacer" />
                  <Badge status={a.status} />
                </div>
                <div className="role">{a.role} · {a.tier}</div>
                {a.activeTasks.length > 0 && (
                  <div className="tasks">
                    {a.activeTasks.slice(0, 2).map((task) => <div key={task.id}>▸ {task.title.slice(0, 60)}</div>)}
                  </div>
                )}
                <div className="tasks">last active: {fmtTime(a.lastActiveAt)}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <h2>Live timeline</h2>
          <div className="timeline">
            {events.map((e) => (
              <div className="event" key={e.id}>
                <span className="time">{fmtTime(e.created_at)}</span>
                <span className="type">{e.type}</span>
                <span className="detail">{eventDetail(e)}</span>
              </div>
            ))}
            {!events.length && <p className="muted">No activity yet — fire an agent from the Agents tab.</p>}
          </div>
        </div>
      </div>

      <div className="card">
        <h2>Agent communication</h2>
        <table>
          <thead><tr><th>Time</th><th>Type</th><th>Subject</th><th>Body</th></tr></thead>
          <tbody>
            {snapshot.messages.slice(0, 15).map((m) => (
              <tr key={m.id}>
                <td className="muted">{fmtTime(m.created_at)}</td>
                <td><span className="badge">{m.type}</span></td>
                <td>{m.subject}</td>
                <td className="muted">{(m.body || '').slice(0, 120)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!snapshot.messages.length && <p className="muted">Inter-agent messages will appear here.</p>}
      </div>
    </div>
  );
}
