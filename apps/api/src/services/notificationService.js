import { db, now, uid } from '../db/knex.js';
import { bus } from '../core/eventBus.js';

export async function notify({ businessId, userId = null, level = 'info', title, body = null }) {
  const n = {
    id: uid(),
    business_id: businessId,
    user_id: userId,
    level,
    title,
    body,
    is_read: false,
    created_at: now(),
  };
  await db('notifications').insert(n);
  bus.emit('notification', n);
  return n;
}
