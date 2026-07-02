import { db, now, uid } from '../db/knex.js';
import * as llm from '../llm/index.js';
import { enqueue } from './queueEngine.js';
import { recordEvent } from '../services/monitorService.js';

/**
 * Starter Agent — onboarding that assembles the company from a vision.
 *
 * The owner describes the business in plain language; one structured LLM
 * call produces the whole scaffold (departments, agents with reporting
 * lines, goals, targets), which we persist. Every generated element is a
 * normal row afterward — fully editable. Goals are queued for decomposition
 * so the company starts with real work in the pipeline.
 */
export async function scaffoldCompany({ businessId, userId, vision, companyName }) {
  const prompt = [
    'MODE: onboarding_scaffold',
    'You are the Starter Agent of an AI-company platform. Design a lean AI workforce for this business.',
    `VISION: "${vision.slice(0, 2000)}"`,
    'Respond ONLY with JSON:',
    '{"company":{"name":"...","mission":"..."},"departments":["..."],',
    ' "agents":[{"name":"...","role":"...","tier":"executive|business|engineering|creative|research|general","department":"...","reportsTo":"<agent name or null>","personality":"..."}],',
    ' "goals":[{"title":"...","description":"..."}],',
    ' "targets":[{"name":"...","metric":"revenue|leads|followers|custom","target_value":123,"unit":"..."}]}',
    'Keep it lean: 4-8 agents, 2-3 goals, 2-4 targets.',
  ].join('\n');

  const result = await llm.complete({ businessId, prompt, purpose: 'onboarding.scaffold', maxTokens: 3000 });
  const plan = llm.extractJson(result.text);
  if (!plan?.agents?.length) throw new Error('Starter Agent returned no scaffold');

  const companyId = uid();
  await db('companies').insert({
    id: companyId,
    business_id: businessId,
    name: companyName || plan.company?.name || 'HQ',
    mission: plan.company?.mission || vision.slice(0, 500),
    status: 'running',
    created_at: now(),
  });

  const deptIds = new Map();
  for (const d of (plan.departments || []).slice(0, 10)) {
    const id = uid();
    deptIds.set(String(d).toLowerCase(), id);
    await db('departments').insert({
      id, business_id: businessId, company_id: companyId, name: String(d).slice(0, 100), created_at: now(),
    });
  }

  // two passes so reportsTo can reference agents in any order
  const agentIds = new Map();
  for (const a of plan.agents.slice(0, 12)) {
    const id = uid();
    agentIds.set(String(a.name).toLowerCase(), id);
    await db('agents').insert({
      id, business_id: businessId, company_id: companyId,
      department_id: deptIds.get(String(a.department || '').toLowerCase()) || null,
      name: String(a.name).slice(0, 100),
      role: String(a.role).slice(0, 100),
      tier: ['executive', 'business', 'engineering', 'creative', 'research', 'general'].includes(a.tier) ? a.tier : 'general',
      personality: a.personality || null,
      responsibilities: a.responsibilities || null,
      status: 'idle',
      schedule: JSON.stringify({ intervalMinutes: 30 }),
      created_at: now(),
    });
  }
  for (const a of plan.agents.slice(0, 12)) {
    const managerId = agentIds.get(String(a.reportsTo || '').toLowerCase());
    if (managerId) {
      await db('agents').where({ id: agentIds.get(String(a.name).toLowerCase()) }).update({ reports_to: managerId });
    }
  }

  // default working schedules: every agent gets a 30-minute cycle
  for (const id of agentIds.values()) {
    await db('schedules').insert({
      id: uid(), business_id: businessId, company_id: companyId, agent_id: id,
      interval_minutes: 30,
      next_run_at: new Date(Date.now() + 60_000).toISOString().slice(0, 19).replace('T', ' '),
      is_enabled: true, created_at: now(),
    });
  }

  const goalIds = [];
  for (const g of (plan.goals || []).slice(0, 5)) {
    const id = uid();
    goalIds.push(id);
    await db('goals').insert({
      id, business_id: businessId, company_id: companyId,
      title: String(g.title).slice(0, 500), description: g.description || null,
      status: 'active', created_at: now(),
    });
    await enqueue({ businessId, type: 'goal.decompose', payload: { goalId: id } });
  }

  for (const t of (plan.targets || []).slice(0, 6)) {
    await db('targets').insert({
      id: uid(), business_id: businessId, company_id: companyId,
      name: String(t.name).slice(0, 255),
      metric: String(t.metric || 'custom').slice(0, 50),
      target_value: Number(t.target_value) || 0,
      unit: String(t.unit || '').slice(0, 20),
      status: 'active', created_at: now(),
    });
  }

  await recordEvent({
    businessId, companyId, type: 'company.scaffolded',
    payload: { agents: plan.agents.length, departments: plan.departments?.length || 0, goals: goalIds.length, credits: result.credits, by: userId },
  });
  return { companyId, agents: plan.agents.length, departments: plan.departments?.length || 0, goals: goalIds.length, targets: plan.targets?.length || 0, credits: result.credits };
}
