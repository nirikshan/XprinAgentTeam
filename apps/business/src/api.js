export const API = import.meta.env.VITE_API_URL || 'http://localhost:4000';

const store = {
  get session() {
    try { return JSON.parse(localStorage.getItem('xprin.session') || 'null'); } catch { return null; }
  },
  set session(v) {
    if (v) localStorage.setItem('xprin.session', JSON.stringify(v));
    else localStorage.removeItem('xprin.session');
  },
};

export const getSession = () => store.session;
export const setSession = (s) => { store.session = s; };
export const clearSession = () => { store.session = null; };

async function rawFetch(method, path, body) {
  const session = store.session;
  const res = await fetch(API + path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(session?.accessToken ? { authorization: `Bearer ${session.accessToken}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res;
}

export async function api(method, path, body) {
  let res = await rawFetch(method, path, body);
  if (res.status === 401 && store.session?.refreshToken) {
    // one refresh attempt, then replay
    const r = await fetch(API + '/api/auth/refresh', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken: store.session.refreshToken }),
    });
    if (r.ok) {
      store.session = await r.json();
      res = await rawFetch(method, path, body);
    } else {
      clearSession();
      window.location.hash = '#/login';
    }
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.error?.message || `Request failed (${res.status})`);
  return json;
}

export function openSocket(businessId, onMessage) {
  const session = store.session;
  if (!session) return null;
  const wsUrl = API.replace(/^http/, 'ws') + `/ws?token=${session.accessToken}&businessId=${businessId}`;
  const ws = new WebSocket(wsUrl);
  ws.onmessage = (e) => {
    try { onMessage(JSON.parse(e.data)); } catch { /* ignore */ }
  };
  return ws;
}
