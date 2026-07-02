import React, { useEffect, useState, useCallback } from 'react';

/** Tiny data hook: load() runs fn, exposes {data, error, loading, reload}. */
export function useAsync(fn, deps = []) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const reload = useCallback(() => {
    setState((s) => ({ ...s, loading: true }));
    fn().then(
      (data) => setState({ data, error: null, loading: false }),
      (error) => setState({ data: null, error, loading: false }),
    );
  }, deps); // eslint-disable-line
  useEffect(reload, [reload]);
  return { ...state, reload };
}

export const Stat = ({ label, value, sub }) => (
  <div className="stat">
    <div className="label">{label}</div>
    <div className="value">{value}</div>
    {sub ? <div className="muted" style={{ fontSize: 12 }}>{sub}</div> : null}
  </div>
);

export const Badge = ({ status }) => <span className={`badge ${status}`}>{status}</span>;

export const fmtTime = (t) => {
  if (!t) return '—';
  const d = new Date(t.replace(' ', 'T') + (t.includes('Z') ? '' : 'Z'));
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
};

export const fmtCredits = (n) => Number(n ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 });

/** Hash-based router: returns [path, navigate]. */
export function useHashRoute() {
  const [hash, setHash] = useState(window.location.hash || '#/');
  useEffect(() => {
    const onChange = () => setHash(window.location.hash || '#/');
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  const navigate = (to) => { window.location.hash = to; };
  return [hash.replace(/^#/, ''), navigate];
}
