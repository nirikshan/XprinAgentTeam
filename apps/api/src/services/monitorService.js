import { db, now, uid } from '../db/knex.js';
import { bus } from '../core/eventBus.js';

/**
 * Monitor Operations backbone: every meaningful domain event is persisted
 * (the timeline) and pushed onto the bus (the live view). The WebSocket
 * layer fans bus events out to subscribed dashboards.
 */
export async function recordEvent({ businessId, companyId = null, agentId = null, type, payload = {} }) {
  const event = {
    id: uid(),
    business_id: businessId,
    company_id: companyId,
    agent_id: agentId,
    type,
    payload: JSON.stringify(payload),
    created_at: now(),
  };
  await db('events').insert(event);
  bus.emit('event', { ...event, payload });
  return event;
}

/** Live operations snapshot for a company — the Monitor Operations data model. */
export async function operationsSnapshot(businessId, companyId) {
  const scope = { business_id: businessId, company_id: companyId };
  const [agents, taskCounts, queueCounts, recentEvents, recentMessages] = await Promise.all([
    db('agents').where(scope).where('is_system', false).orderBy('created_at'),
    db('tasks').where(scope).groupBy('status').select('status').count({ c: 'id' }),
    db('jobs').where({ business_id: businessId }).groupBy('status').select('status').count({ c: 'id' }),
    db('events').where(scope).orderBy('created_at', 'desc').limit(50),
    db('agent_messages').where(scope).orderBy('created_at', 'desc').limit(30),
  ]);
  const tasksByAgent = await db('tasks')
    .where(scope)
    .whereIn('status', ['assigned', 'in_progress', 'review'])
    .select('agent_id', 'id', 'title', 'status');
  const toMap = (rows) => Object.fromEntries(rows.map((r) => [r.status, Number(r.c)]));
  return {
    agents: agents.map((a) => ({
      id: a.id, name: a.name, role: a.role, tier: a.tier, status: a.status,
      departmentId: a.department_id, reportsTo: a.reports_to, lastActiveAt: a.last_active_at,
      activeTasks: tasksByAgent.filter((t) => t.agent_id === a.id),
    })),
    tasks: toMap(taskCounts),
    queue: toMap(queueCounts),
    events: recentEvents.map((e) => ({ ...e, payload: JSON.parse(e.payload || '{}') })),
    messages: recentMessages,
  };
}

/** Platform-wide health for the Admin dashboard. */
export async function platformSnapshot() {
  const [businesses, agents, jobs, eventsToday, ledgerMonth] = await Promise.all([
    db('businesses').count({ c: 'id' }).first(),
    db('agents').groupBy('status').select('status').count({ c: 'id' }),
    db('jobs').groupBy('status').select('status').count({ c: 'id' }),
    db('events').where('created_at', '>=', `${new Date().toISOString().slice(0, 10)} 00:00:00`).count({ c: 'id' }).first(),
    db('credit_ledger').whereIn('type', ['reserve', 'settle'])
      .where('created_at', '>=', `${new Date().toISOString().slice(0, 7)}-01 00:00:00`)
      .sum({ s: 'amount' }).first(),
  ]);
  return {
    totalBusinesses: Number(businesses?.c || 0),
    agentsByStatus: Object.fromEntries(agents.map((r) => [r.status, Number(r.c)])),
    queueByStatus: Object.fromEntries(jobs.map((r) => [r.status, Number(r.c)])),
    requestsToday: Number(eventsToday?.c || 0),
    creditsSpentThisMonth: Math.abs(Number(ledgerMonth?.s || 0)),
    uptimeSec: Math.floor(process.uptime()),
    memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
  };
}
