import { db, now } from '../db/knex.js';
import { config } from '../config.js';
import { enqueue } from './queueEngine.js';
import { recordEvent } from '../services/monitorService.js';

/**
 * Durable scheduler — the deterministic "Scheduler" system agent.
 *
 * Schedules live in the DB with next_run_at, so restarts never lose a
 * firing. Every tick: find due, enabled schedules → enqueue agent.run →
 * advance next_run_at. Misfires (server down past a slot) fire once on
 * recovery rather than stampeding.
 *
 * Deliberately plain code, not an LLM agent: firing on time must be cheap,
 * fast, and deterministic. Reasoning about WHAT to do happens inside the
 * agent run, not in the scheduler.
 */
let timer = null;

async function tick() {
  const due = await db('schedules')
    .where({ is_enabled: true })
    .where('next_run_at', '<=', now())
    .limit(50);

  for (const s of due) {
    const agent = await db('agents').where({ id: s.agent_id }).first();
    const company = agent ? await db('companies').where({ id: agent.company_id }).first() : null;
    const nextRun = new Date(Date.now() + s.interval_minutes * 60_000)
      .toISOString().slice(0, 19).replace('T', ' ');
    await db('schedules').where({ id: s.id }).update({ next_run_at: nextRun, last_run_at: now() });

    if (!agent || agent.status === 'disabled') continue;
    if (!company || company.status !== 'running') continue; // kill switch / pause respected here

    await db('agents').where({ id: agent.id }).update({ status: 'queued' });
    await enqueue({
      businessId: s.business_id,
      type: 'agent.run',
      payload: { agentId: agent.id, trigger: 'schedule', scheduleId: s.id },
    });
    await recordEvent({
      businessId: s.business_id,
      companyId: s.company_id,
      agentId: agent.id,
      type: 'agent.scheduled',
      payload: { agentName: agent.name, trigger: 'schedule' },
    });
  }
}

export function startScheduler() {
  if (timer) return;
  timer = setInterval(() => tick().catch((e) => console.error('[scheduler]', e.message)), config.scheduler.tickMs);
  timer.unref();
  console.log('[scheduler] started');
}

export function stopScheduler() {
  clearInterval(timer);
  timer = null;
}
