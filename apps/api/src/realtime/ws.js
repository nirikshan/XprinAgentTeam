import { WebSocketServer } from 'ws';
import { verifyToken } from '../middleware/auth.js';
import { db } from '../db/knex.js';
import { bus } from '../core/eventBus.js';

/**
 * Realtime layer for Monitor Operations.
 *
 * Clients connect to /ws?token=<jwt>&businessId=<id>. Membership is verified
 * on connect; afterwards every domain event for that business is pushed as
 * {kind:'event'|'notification', data}. One process = the in-memory bus; the
 * multi-instance path swaps the bus for Redis pub/sub without touching this
 * fan-out contract.
 */
export function attachWebSocket(server) {
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', async (socket, req) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const token = url.searchParams.get('token');
      const businessId = url.searchParams.get('businessId');
      const payload = verifyToken(token);
      const user = await db('users').where({ id: payload.sub, status: 'active' }).first();
      if (!user) throw new Error('no user');
      if (!user.is_super_admin) {
        const member = await db('business_users').where({ business_id: businessId, user_id: user.id }).first();
        if (!member) throw new Error('not a member');
      }
      socket.businessId = businessId;
      socket.send(JSON.stringify({ kind: 'hello', data: { businessId } }));
    } catch {
      socket.close(4001, 'unauthorized');
    }
  });

  const fan = (kind) => (payload) => {
    const msg = JSON.stringify({ kind, data: payload });
    for (const client of wss.clients) {
      if (client.readyState === 1 && client.businessId === payload.business_id) client.send(msg);
    }
  };
  bus.on('event', fan('event'));
  bus.on('notification', fan('notification'));
  console.log('[ws] realtime attached at /ws');
  return wss;
}
