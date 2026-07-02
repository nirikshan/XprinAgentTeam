import { Router } from 'express';
import { db, now, uid } from '../db/knex.js';
import { wrap, notFound } from '../core/errors.js';
import { validate } from '../core/validate.js';
import { requireAuth, requireSuperAdmin } from '../middleware/auth.js';
import { encrypt } from '../core/crypto.js';
import { platformSnapshot } from '../services/monitorService.js';
import * as credits from '../engines/creditEngine.js';
import { auditMutations } from '../services/auditService.js';

export const adminRouter = Router();
adminRouter.use(requireAuth, requireSuperAdmin, auditMutations);

/* ── Platform monitoring ─────────────────────────────────────────── */
adminRouter.get('/stats', wrap(async (_req, res) => {
  const snapshot = await platformSnapshot();
  const revenueRow = await db('credit_ledger').where({ type: 'purchase' }).sum({ s: 'amount' }).first();
  res.json({ ...snapshot, creditsPurchasedAllTime: Number(revenueRow?.s || 0) });
}));

adminRouter.get('/audit-logs', wrap(async (req, res) => {
  const rows = await db('audit_logs').orderBy('created_at', 'desc').limit(200);
  res.json(rows);
}));

/* ── LLM provider management ─────────────────────────────────────── */
const providerPublic = (p) => ({ ...p, api_key_enc: undefined, has_key: !!p.api_key_enc });

adminRouter.get('/providers', wrap(async (_req, res) => {
  res.json((await db('providers').orderBy('priority')).map(providerPublic));
}));

adminRouter.post('/providers', wrap(async (req, res) => {
  const body = validate(req.body, {
    slug: { required: true, max: 50 },
    name: { required: true, max: 100 },
    default_model: { required: true, max: 100 },
    api_key: { max: 500 },
    usd_per_1k_input: { type: 'number', default: 0.003 },
    usd_per_1k_output: { type: 'number', default: 0.015 },
    rate_limit_rpm: { type: 'number', default: 60 },
    priority: { type: 'number', default: 100 },
    supports_vision: { type: 'boolean', default: false },
  });
  const row = {
    id: uid(),
    slug: body.slug.toLowerCase(),
    name: body.name,
    default_model: body.default_model,
    api_key_enc: body.api_key ? encrypt(body.api_key) : null,
    usd_per_1k_input: body.usd_per_1k_input,
    usd_per_1k_output: body.usd_per_1k_output,
    rate_limit_rpm: body.rate_limit_rpm,
    priority: body.priority,
    supports_vision: body.supports_vision,
    is_enabled: true,
    created_at: now(),
  };
  await db('providers').insert(row);
  res.status(201).json(providerPublic(row));
}));

adminRouter.patch('/providers/:id', wrap(async (req, res) => {
  const provider = await db('providers').where({ id: req.params.id }).first();
  if (!provider) throw notFound('Provider not found');
  const patch = {};
  for (const k of ['name', 'default_model', 'usd_per_1k_input', 'usd_per_1k_output', 'rate_limit_rpm', 'priority']) {
    if (req.body[k] !== undefined) patch[k] = req.body[k];
  }
  if (req.body.is_enabled !== undefined) patch.is_enabled = !!req.body.is_enabled;
  if (req.body.api_key) patch.api_key_enc = encrypt(req.body.api_key); // key rotation
  await db('providers').where({ id: provider.id }).update(patch);
  res.json(providerPublic(await db('providers').where({ id: provider.id }).first()));
}));

adminRouter.delete('/providers/:id', wrap(async (req, res) => {
  await db('providers').where({ id: req.params.id }).delete();
  res.json({ ok: true });
}));

/* ── Plans ────────────────────────────────────────────────────────── */
adminRouter.get('/plans', wrap(async (_req, res) => res.json(await db('plans').orderBy('monthly_price_usd'))));

adminRouter.post('/plans', wrap(async (req, res) => {
  const body = validate(req.body, {
    name: { required: true, max: 100 },
    monthly_price_usd: { type: 'number', default: 0 },
    monthly_credits: { type: 'number', default: 0 },
    max_companies: { type: 'number', default: 1 },
    max_agents: { type: 'number', default: 5 },
    max_storage_mb: { type: 'number', default: 512 },
    allowed_providers: { type: 'array' },
  });
  const row = {
    id: uid(),
    ...body,
    allowed_providers: body.allowed_providers ? JSON.stringify(body.allowed_providers) : null,
    is_active: true,
    created_at: now(),
  };
  await db('plans').insert(row);
  res.status(201).json(row);
}));

/* ── Business governance ─────────────────────────────────────────── */
adminRouter.get('/businesses', wrap(async (_req, res) => {
  const rows = await db('businesses').orderBy('created_at', 'desc');
  res.json(rows);
}));

adminRouter.post('/businesses/:id/credits', wrap(async (req, res) => {
  const { amount, reason } = validate(req.body, {
    amount: { required: true, type: 'number' },
    reason: { max: 255, default: 'admin grant' },
  });
  const result = await credits.grant({
    businessId: req.params.id,
    amount,
    type: amount >= 0 ? 'purchase' : 'adjustment',
    meta: { reason, by: req.user.id },
  });
  res.json(result);
}));

adminRouter.patch('/businesses/:id', wrap(async (req, res) => {
  const business = await db('businesses').where({ id: req.params.id }).first();
  if (!business) throw notFound('Business not found');
  const patch = {};
  if (req.body.status) patch.status = req.body.status; // active | suspended
  if (req.body.plan_id !== undefined) patch.plan_id = req.body.plan_id;
  if (req.body.daily_credit_ceiling !== undefined) patch.daily_credit_ceiling = req.body.daily_credit_ceiling;
  await db('businesses').where({ id: business.id }).update(patch);
  res.json(await db('businesses').where({ id: business.id }).first());
}));
