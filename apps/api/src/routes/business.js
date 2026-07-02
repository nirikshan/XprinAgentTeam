import { Router } from 'express';
import { db, now, uid } from '../db/knex.js';
import { wrap, notFound, badRequest, forbidden } from '../core/errors.js';
import { validate, parseJson } from '../core/validate.js';
import { requireAuth, requireTenant } from '../middleware/auth.js';
import { encrypt, decrypt } from '../core/crypto.js';
import { enqueue } from '../engines/queueEngine.js';
import * as credits from '../engines/creditEngine.js';
import * as approvals from '../engines/approvalEngine.js';
import { askCompany } from '../engines/chatEngine.js';
import { scaffoldCompany } from '../engines/starterEngine.js';
import { operationsSnapshot, recordEvent } from '../services/monitorService.js';
import { listConnectors, executeAction } from '../connectors/index.js';
import { auditMutations } from '../services/auditService.js';
import { rateLimit } from '../middleware/rateLimit.js';

export const businessRouter = Router({ mergeParams: true });
businessRouter.use(requireAuth, requireTenant(), rateLimit({ windowMs: 60_000, max: 600 }), auditMutations);

const scoped = (table, req, extra = {}) => db(table).where({ business_id: req.businessId, ...extra });
const requireCompany = wrap(async (req, _res, next) => {
  const company = await scoped('companies', req, { id: req.params.companyId }).first();
  if (!company) throw notFound('Company not found');
  req.company = company;
  next();
});

/* ── Overview ─────────────────────────────────────────────────────── */
businessRouter.get('/overview', wrap(async (req, res) => {
  const [companies, agents, usage, notifications] = await Promise.all([
    scoped('companies', req).count({ c: 'id' }).first(),
    scoped('agents', req).where('is_system', false).count({ c: 'id' }).first(),
    credits.usageSummary(req.businessId),
    scoped('notifications', req).where('is_read', false).count({ c: 'id' }).first(),
  ]);
  res.json({
    business: { id: req.business.id, name: req.business.name, status: req.business.status },
    companies: Number(companies?.c || 0),
    agents: Number(agents?.c || 0),
    unreadNotifications: Number(notifications?.c || 0),
    credits: usage,
  });
}));

/* ── Onboarding (Starter Agent) ───────────────────────────────────── */
businessRouter.post('/onboarding', wrap(async (req, res) => {
  const { vision, companyName } = validate(req.body, {
    vision: { required: true, max: 4000 },
    companyName: { max: 255 },
  });
  const result = await scaffoldCompany({ businessId: req.businessId, userId: req.user.id, vision, companyName });
  res.status(201).json(result);
}));

/* ── Companies (incl. kill switch) ────────────────────────────────── */
businessRouter.get('/companies', wrap(async (req, res) => res.json(await scoped('companies', req).orderBy('created_at'))));

businessRouter.post('/companies', wrap(async (req, res) => {
  const { name, mission } = validate(req.body, { name: { required: true, max: 255 }, mission: { max: 2000 } });
  const row = { id: uid(), business_id: req.businessId, name, mission: mission || null, status: 'running', created_at: now() };
  await db('companies').insert(row);
  res.status(201).json(row);
}));

businessRouter.patch('/companies/:companyId', requireCompany, wrap(async (req, res) => {
  const patch = {};
  if (req.body.name) patch.name = String(req.body.name).slice(0, 255);
  if (req.body.mission !== undefined) patch.mission = req.body.mission;
  if (req.body.status && ['running', 'paused', 'killed'].includes(req.body.status)) {
    patch.status = req.body.status; // 'paused'/'killed' = global kill switch: scheduler & agent runs stop
    await recordEvent({
      businessId: req.businessId, companyId: req.company.id,
      type: `company.${req.body.status === 'running' ? 'resumed' : req.body.status}`,
      payload: { by: req.user.id },
    });
  }
  await db('companies').where({ id: req.company.id }).update(patch);
  res.json(await db('companies').where({ id: req.company.id }).first());
}));

/* ── Departments ──────────────────────────────────────────────────── */
businessRouter.get('/companies/:companyId/departments', requireCompany, wrap(async (req, res) =>
  res.json(await scoped('departments', req, { company_id: req.company.id }).orderBy('created_at'))));

businessRouter.post('/companies/:companyId/departments', requireCompany, wrap(async (req, res) => {
  const { name, daily_credit_ceiling } = validate(req.body, {
    name: { required: true, max: 100 },
    daily_credit_ceiling: { type: 'number' },
  });
  const row = {
    id: uid(), business_id: req.businessId, company_id: req.company.id,
    name, daily_credit_ceiling: daily_credit_ceiling ?? null, created_at: now(),
  };
  await db('departments').insert(row);
  res.status(201).json(row);
}));

/* ── Agents ───────────────────────────────────────────────────────── */
businessRouter.get('/companies/:companyId/agents', requireCompany, wrap(async (req, res) => {
  const rows = await scoped('agents', req, { company_id: req.company.id }).where('is_system', false).orderBy('created_at');
  res.json(rows.map((a) => ({ ...a, permissions: parseJson(a.permissions), schedule: parseJson(a.schedule) })));
}));

businessRouter.post('/companies/:companyId/agents', requireCompany, wrap(async (req, res) => {
  const body = validate(req.body, {
    name: { required: true, max: 100 },
    role: { required: true, max: 100 },
    tier: { max: 30, default: 'general' },
    department_id: { max: 36 },
    reports_to: { max: 36 },
    responsibilities: { max: 4000 },
    personality: { max: 2000 },
    preferred_provider: { max: 50 },
    daily_credit_limit: { type: 'number', default: 500 },
    interval_minutes: { type: 'number', default: 30 },
  });
  // plan agent cap enforced here (design-in limit, not an afterthought)
  const plan = req.business.plan_id ? await db('plans').where({ id: req.business.plan_id }).first() : null;
  if (plan) {
    const count = await scoped('agents', req).where('is_system', false).count({ c: 'id' }).first();
    if (Number(count?.c) >= plan.max_agents) throw forbidden(`Plan limit reached (${plan.max_agents} agents)`);
  }
  const agentId = uid();
  await db('agents').insert({
    id: agentId, business_id: req.businessId, company_id: req.company.id,
    department_id: body.department_id || null, reports_to: body.reports_to || null,
    name: body.name, role: body.role,
    tier: ['executive', 'business', 'engineering', 'creative', 'research', 'general'].includes(body.tier) ? body.tier : 'general',
    responsibilities: body.responsibilities || null, personality: body.personality || null,
    preferred_provider: body.preferred_provider || null,
    daily_credit_limit: body.daily_credit_limit,
    schedule: JSON.stringify({ intervalMinutes: body.interval_minutes }),
    status: 'idle', created_at: now(),
  });
  await db('schedules').insert({
    id: uid(), business_id: req.businessId, company_id: req.company.id, agent_id: agentId,
    interval_minutes: body.interval_minutes,
    next_run_at: new Date(Date.now() + body.interval_minutes * 60_000).toISOString().slice(0, 19).replace('T', ' '),
    is_enabled: true, created_at: now(),
  });
  res.status(201).json(await db('agents').where({ id: agentId }).first());
}));

businessRouter.patch('/companies/:companyId/agents/:agentId', requireCompany, wrap(async (req, res) => {
  const agent = await scoped('agents', req, { id: req.params.agentId }).first();
  if (!agent) throw notFound('Agent not found');
  const patch = {};
  for (const k of ['name', 'role', 'responsibilities', 'personality', 'preferred_provider', 'department_id', 'reports_to']) {
    if (req.body[k] !== undefined) patch[k] = req.body[k];
  }
  if (req.body.daily_credit_limit !== undefined) patch.daily_credit_limit = Number(req.body.daily_credit_limit);
  if (req.body.status && ['idle', 'disabled'].includes(req.body.status)) patch.status = req.body.status;
  await db('agents').where({ id: agent.id }).update(patch);
  if (req.body.interval_minutes) {
    await db('schedules').where({ agent_id: agent.id }).update({ interval_minutes: Number(req.body.interval_minutes) });
  }
  res.json(await db('agents').where({ id: agent.id }).first());
}));

/** Fire an agent immediately — the owner's "go" button. */
businessRouter.post('/companies/:companyId/agents/:agentId/run', requireCompany, wrap(async (req, res) => {
  const agent = await scoped('agents', req, { id: req.params.agentId }).first();
  if (!agent) throw notFound('Agent not found');
  if (req.company.status !== 'running') throw badRequest('Company is paused — resume it first');
  await db('agents').where({ id: agent.id }).update({ status: 'queued' });
  const jobId = await enqueue({
    businessId: req.businessId, type: 'agent.run',
    payload: { agentId: agent.id, taskId: req.body?.taskId || null, trigger: 'manual' },
  });
  await recordEvent({
    businessId: req.businessId, companyId: req.company.id, agentId: agent.id,
    type: 'agent.scheduled', payload: { agentName: agent.name, trigger: 'manual', jobId },
  });
  res.status(202).json({ queued: true, jobId });
}));

/* ── Goals ────────────────────────────────────────────────────────── */
businessRouter.get('/companies/:companyId/goals', requireCompany, wrap(async (req, res) =>
  res.json(await scoped('goals', req, { company_id: req.company.id }).orderBy('created_at', 'desc'))));

businessRouter.post('/companies/:companyId/goals', requireCompany, wrap(async (req, res) => {
  const { title, description, deadline } = validate(req.body, {
    title: { required: true, max: 500 },
    description: { max: 4000 },
    deadline: { max: 30 },
  });
  const row = {
    id: uid(), business_id: req.businessId, company_id: req.company.id,
    title, description: description || null, deadline: deadline || null,
    status: 'active', progress: 0, created_at: now(),
  };
  await db('goals').insert(row);
  await enqueue({ businessId: req.businessId, type: 'goal.decompose', payload: { goalId: row.id } });
  await recordEvent({ businessId: req.businessId, companyId: req.company.id, type: 'goal.created', payload: { goalId: row.id, title } });
  res.status(201).json(row);
}));

/* ── Targets ──────────────────────────────────────────────────────── */
businessRouter.get('/companies/:companyId/targets', requireCompany, wrap(async (req, res) =>
  res.json((await scoped('targets', req, { company_id: req.company.id }).orderBy('created_at', 'desc'))
    .map((t) => ({ ...t, editable_by: parseJson(t.editable_by, []) })))));

businessRouter.post('/companies/:companyId/targets', requireCompany, wrap(async (req, res) => {
  const body = validate(req.body, {
    name: { required: true, max: 255 },
    metric: { max: 50, default: 'custom' },
    target_value: { required: true, type: 'number' },
    unit: { max: 20, default: '' },
    deadline: { max: 30 },
    editable_by: { type: 'array' },
  });
  const row = {
    id: uid(), business_id: req.businessId, company_id: req.company.id,
    name: body.name, metric: body.metric, target_value: body.target_value,
    current_value: 0, unit: body.unit, deadline: body.deadline || null,
    editable_by: body.editable_by ? JSON.stringify(body.editable_by) : null,
    status: 'active', created_at: now(),
  };
  await db('targets').insert(row);
  res.status(201).json(row);
}));

businessRouter.patch('/companies/:companyId/targets/:targetId', requireCompany, wrap(async (req, res) => {
  const target = await scoped('targets', req, { id: req.params.targetId }).first();
  if (!target) throw notFound('Target not found');
  const patch = {};
  if (req.body.current_value !== undefined) {
    patch.current_value = Number(req.body.current_value);
    patch.status = patch.current_value >= Number(target.target_value) ? 'met' : 'active';
  }
  if (req.body.editable_by !== undefined) patch.editable_by = JSON.stringify(req.body.editable_by || []);
  if (req.body.status && ['active', 'met', 'missed'].includes(req.body.status)) patch.status = req.body.status;
  await db('targets').where({ id: target.id }).update(patch);
  res.json(await db('targets').where({ id: target.id }).first());
}));

/* ── Tasks & projects ─────────────────────────────────────────────── */
businessRouter.get('/companies/:companyId/tasks', requireCompany, wrap(async (req, res) => {
  const q = scoped('tasks', req, { company_id: req.company.id }).orderBy('created_at', 'desc').limit(200);
  if (req.query.status) q.where('status', req.query.status);
  if (req.query.agentId) q.where('agent_id', req.query.agentId);
  res.json(await q);
}));

businessRouter.get('/companies/:companyId/projects', requireCompany, wrap(async (req, res) =>
  res.json(await scoped('projects', req, { company_id: req.company.id }).orderBy('created_at', 'desc'))));

businessRouter.post('/companies/:companyId/tasks', requireCompany, wrap(async (req, res) => {
  const body = validate(req.body, {
    title: { required: true, max: 500 },
    description: { max: 4000 },
    agent_id: { max: 36 },
    priority: { type: 'number', default: 5 },
    goal_id: { max: 36 },
    project_id: { max: 36 },
  });
  const row = {
    id: uid(), business_id: req.businessId, company_id: req.company.id,
    project_id: body.project_id || null, goal_id: body.goal_id || null,
    agent_id: body.agent_id || null,
    title: body.title, description: body.description || null,
    status: body.agent_id ? 'assigned' : 'pending',
    priority: Math.min(9, Math.max(1, body.priority)), created_at: now(),
  };
  await db('tasks').insert(row);
  await recordEvent({ businessId: req.businessId, companyId: req.company.id, type: 'task.created', payload: { taskId: row.id, title: row.title, by: 'owner' } });
  res.status(201).json(row);
}));

businessRouter.patch('/companies/:companyId/tasks/:taskId', requireCompany, wrap(async (req, res) => {
  const task = await scoped('tasks', req, { id: req.params.taskId }).first();
  if (!task) throw notFound('Task not found');
  const patch = {};
  if (req.body.status && ['pending', 'assigned', 'cancelled', 'done'].includes(req.body.status)) patch.status = req.body.status;
  if (req.body.agent_id !== undefined) { patch.agent_id = req.body.agent_id; if (req.body.agent_id) patch.status = 'assigned'; }
  if (req.body.priority !== undefined) patch.priority = Math.min(9, Math.max(1, Number(req.body.priority)));
  await db('tasks').where({ id: task.id }).update(patch);
  res.json(await db('tasks').where({ id: task.id }).first());
}));

/* ── Resources (knowledge base) ───────────────────────────────────── */
businessRouter.get('/companies/:companyId/resources', requireCompany, wrap(async (req, res) =>
  res.json((await scoped('resources', req, { company_id: req.company.id }).orderBy('created_at', 'desc'))
    .map((r) => ({ ...r, tags: parseJson(r.tags, []), allowed_departments: parseJson(r.allowed_departments) })))));

businessRouter.post('/companies/:companyId/resources', requireCompany, wrap(async (req, res) => {
  const body = validate(req.body, {
    name: { required: true, max: 255 },
    kind: { max: 30, default: 'text' },
    category: { max: 50 },
    content: { max: 100000 },
    tags: { type: 'array' },
    allowed_departments: { type: 'array' },
  });
  const row = {
    id: uid(), business_id: req.businessId, company_id: req.company.id,
    name: body.name, kind: body.kind, category: body.category || null,
    tags: body.tags ? JSON.stringify(body.tags) : null,
    content: body.content || null,
    allowed_departments: body.allowed_departments ? JSON.stringify(body.allowed_departments) : null,
    size_bytes: (body.content || '').length, created_at: now(),
  };
  await db('resources').insert(row);
  res.status(201).json(row);
}));

businessRouter.delete('/companies/:companyId/resources/:resourceId', requireCompany, wrap(async (req, res) => {
  await scoped('resources', req, { id: req.params.resourceId }).delete();
  res.json({ ok: true });
}));

/* ── Digital connections ──────────────────────────────────────────── */
businessRouter.get('/connectors', wrap(async (_req, res) => res.json(listConnectors())));

businessRouter.get('/connections', wrap(async (req, res) =>
  res.json((await scoped('connections', req).orderBy('created_at', 'desc'))
    .map((c) => ({ ...c, credentials_enc: undefined, has_credentials: !!c.credentials_enc, config: parseJson(c.config, {}) })))));

businessRouter.post('/connections', wrap(async (req, res) => {
  const body = validate(req.body, {
    provider: { required: true, max: 50 },
    name: { required: true, max: 255 },
    credentials: { type: 'object' },
    config: { type: 'object' },
    company_id: { max: 36 },
  });
  const row = {
    id: uid(), business_id: req.businessId, company_id: body.company_id || null,
    provider: body.provider, name: body.name,
    credentials_enc: body.credentials ? encrypt(JSON.stringify(body.credentials)) : null,
    config: body.config ? JSON.stringify(body.config) : null,
    status: 'connected', created_at: now(),
  };
  await db('connections').insert(row);
  res.status(201).json({ ...row, credentials_enc: undefined, has_credentials: !!row.credentials_enc });
}));

businessRouter.delete('/connections/:connectionId', wrap(async (req, res) => {
  await scoped('connections', req, { id: req.params.connectionId }).delete();
  res.json({ ok: true });
}));

/** Execute a non-risky connector action directly (risky ones go via approvals). */
businessRouter.post('/connections/:connectionId/execute', wrap(async (req, res) => {
  const connection = await scoped('connections', req, { id: req.params.connectionId }).first();
  if (!connection) throw notFound('Connection not found');
  const { action, params } = validate(req.body, { action: { required: true, max: 50 }, params: { type: 'object' } });
  const result = await executeAction({
    connector: connection.provider,
    action,
    credentials: connection.credentials_enc ? JSON.parse(decrypt(connection.credentials_enc)) : {},
    config: parseJson(connection.config, {}),
    params: params || {},
    approved: false,
  });
  res.json({ result });
}));

/* ── Approvals (bounded autonomy) ─────────────────────────────────── */
businessRouter.get('/approvals', wrap(async (req, res) => {
  const q = scoped('approvals', req).orderBy('created_at', 'desc').limit(100);
  if (req.query.status) q.where('status', req.query.status);
  res.json((await q).map((a) => ({ ...a, payload: parseJson(a.payload, {}) })));
}));

businessRouter.post('/approvals/:approvalId/decide', wrap(async (req, res) => {
  if (!['owner', 'admin'].includes(req.tenantRole)) throw forbidden('Only owners/admins can decide approvals');
  const { approve } = validate(req.body, { approve: { required: true, type: 'boolean' } });
  res.json(await approvals.decide({
    businessId: req.businessId, approvalId: req.params.approvalId, userId: req.user.id, approve,
  }));
}));

/* ── Monitor Operations ───────────────────────────────────────────── */
businessRouter.get('/companies/:companyId/operations', requireCompany, wrap(async (req, res) =>
  res.json(await operationsSnapshot(req.businessId, req.company.id))));

businessRouter.get('/companies/:companyId/events', requireCompany, wrap(async (req, res) => {
  const rows = await scoped('events', req, { company_id: req.company.id })
    .orderBy('created_at', 'desc').limit(Number(req.query.limit) || 100);
  res.json(rows.map((e) => ({ ...e, payload: parseJson(e.payload, {}) })));
}));

businessRouter.get('/companies/:companyId/messages', requireCompany, wrap(async (req, res) =>
  res.json(await scoped('agent_messages', req, { company_id: req.company.id }).orderBy('created_at', 'desc').limit(100))));

/* ── Owner Chat ───────────────────────────────────────────────────── */
businessRouter.post('/companies/:companyId/chat', requireCompany, wrap(async (req, res) => {
  const { question, conversationId } = validate(req.body, {
    question: { required: true, max: 2000 },
    conversationId: { max: 36 },
  });
  res.json(await askCompany({
    businessId: req.businessId, companyId: req.company.id,
    userId: req.user.id, conversationId: conversationId || null, question,
  }));
}));

businessRouter.get('/companies/:companyId/conversations', requireCompany, wrap(async (req, res) =>
  res.json(await scoped('conversations', req, { company_id: req.company.id }).orderBy('created_at', 'desc').limit(50))));

businessRouter.get('/conversations/:conversationId/messages', wrap(async (req, res) => {
  const convo = await scoped('conversations', req, { id: req.params.conversationId }).first();
  if (!convo) throw notFound('Conversation not found');
  res.json(await db('conversation_messages').where({ conversation_id: convo.id }).orderBy('created_at'));
}));

/* ── Credits & billing ────────────────────────────────────────────── */
businessRouter.get('/credits', wrap(async (req, res) => {
  const summary = await credits.usageSummary(req.businessId);
  // resolve agent names for the per-agent breakdown
  const ids = summary.perAgent.map((r) => r.agentId);
  const agents = ids.length ? await db('agents').whereIn('id', ids).select('id', 'name', 'role') : [];
  const byId = Object.fromEntries(agents.map((a) => [a.id, a]));
  summary.perAgent = summary.perAgent
    .map((r) => ({ ...r, name: byId[r.agentId]?.name || 'unknown', role: byId[r.agentId]?.role || '' }))
    .sort((a, b) => b.credits - a.credits);
  res.json(summary);
}));

businessRouter.get('/credits/ledger', wrap(async (req, res) =>
  res.json((await scoped('credit_ledger', req).orderBy('created_at', 'desc').limit(200))
    .map((l) => ({ ...l, meta: parseJson(l.meta, {}) })))));

/* ── Notifications ────────────────────────────────────────────────── */
businessRouter.get('/notifications', wrap(async (req, res) =>
  res.json(await scoped('notifications', req).orderBy('created_at', 'desc').limit(50))));

businessRouter.post('/notifications/read', wrap(async (req, res) => {
  await scoped('notifications', req).update({ is_read: true });
  res.json({ ok: true });
}));

/* ── Audit trail ──────────────────────────────────────────────────── */
businessRouter.get('/audit-logs', wrap(async (req, res) => {
  if (!['owner', 'admin'].includes(req.tenantRole)) throw forbidden('Owners/admins only');
  res.json(await scoped('audit_logs', req).orderBy('created_at', 'desc').limit(200));
}));
