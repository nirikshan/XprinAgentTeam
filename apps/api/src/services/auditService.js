import { db, now, uid } from '../db/knex.js';

const SECRET_KEYS = /password|secret|token|api_key|credential|authorization/i;

function strip(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  const out = Array.isArray(obj) ? [] : {};
  for (const [k, v] of Object.entries(obj)) {
    out[k] = SECRET_KEYS.test(k) ? '[redacted]' : typeof v === 'object' && v ? strip(v) : v;
  }
  return out;
}

export async function audit({ businessId, userId, agentId, action, entity, entityId, meta, ip }) {
  await db('audit_logs').insert({
    id: uid(),
    business_id: businessId || null,
    user_id: userId || null,
    agent_id: agentId || null,
    action: String(action).slice(0, 500),
    entity: entity || null,
    entity_id: entityId || null,
    meta: meta ? JSON.stringify(strip(meta)) : null,
    ip: ip || null,
    created_at: now(),
  });
}

/** Express middleware: audit every successful mutating request. */
export function auditMutations(req, res, next) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  res.on('finish', () => {
    if (res.statusCode >= 400) return;
    audit({
      businessId: req.businessId,
      userId: req.user?.id,
      action: `${req.method} ${req.originalUrl.split('?')[0]}`,
      meta: req.body && Object.keys(req.body).length ? req.body : null,
      ip: req.ip,
    }).catch((e) => console.error('[audit]', e.message));
  });
  next();
}
