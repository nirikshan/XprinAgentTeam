import { db, now, uid } from '../db/knex.js';
import * as llm from '../llm/index.js';
import { recordEvent } from '../services/monitorService.js';

/**
 * Goal Engine: a plain-language goal decomposes into projects → tasks,
 * assigned to agents by role match, with risk notes. Runs as a queue job
 * so a slow LLM call never blocks the request path.
 */
export async function decomposeGoal({ goalId }) {
  const goal = await db('goals').where({ id: goalId }).first();
  if (!goal || goal.status !== 'active') return;
  const agents = await db('agents')
    .where({ business_id: goal.business_id, company_id: goal.company_id, is_system: false })
    .select('id', 'name', 'role');

  const prompt = [
    'MODE: goal_decomposition',
    `You are the planning function of an AI-run company.`,
    `GOAL: "${goal.title}"${goal.description ? ` — ${goal.description}` : ''}`,
    `AVAILABLE ROLES: ${agents.map((a) => a.role).join(', ') || 'none yet'}`,
    'Break the goal into 1-3 projects, each with 2-5 concrete, deliverable tasks.',
    'Respond ONLY with JSON: {"projects":[{"name":"...","tasks":[{"title":"...","description":"...","role":"<best role from the list>","priority":1-9}]}],"risks":["..."]}',
  ].join('\n');

  const result = await llm.complete({
    businessId: goal.business_id,
    companyId: goal.company_id,
    prompt,
    purpose: 'goal.decompose',
  });
  const plan = llm.extractJson(result.text);
  if (!plan?.projects?.length) throw new Error('goal decomposition returned no projects');

  const byRole = new Map(agents.map((a) => [a.role.toLowerCase(), a]));
  let taskCount = 0;
  for (const p of plan.projects.slice(0, 5)) {
    const projectId = uid();
    await db('projects').insert({
      id: projectId,
      business_id: goal.business_id,
      company_id: goal.company_id,
      goal_id: goal.id,
      name: String(p.name).slice(0, 255),
      description: p.description || null,
      status: 'active',
      created_at: now(),
    });
    for (const t of (p.tasks || []).slice(0, 8)) {
      const assignee = byRole.get(String(t.role || '').toLowerCase()) || null;
      await db('tasks').insert({
        id: uid(),
        business_id: goal.business_id,
        company_id: goal.company_id,
        project_id: projectId,
        goal_id: goal.id,
        agent_id: assignee?.id || null,
        title: String(t.title).slice(0, 500),
        description: t.description || null,
        status: assignee ? 'assigned' : 'pending',
        priority: Math.min(9, Math.max(1, Number(t.priority) || 5)),
        created_at: now(),
      });
      taskCount += 1;
    }
  }
  if (plan.risks?.length) {
    await db('goals').where({ id: goal.id }).update({ risk_notes: plan.risks.join('\n') });
  }
  await recordEvent({
    businessId: goal.business_id,
    companyId: goal.company_id,
    type: 'goal.decomposed',
    payload: { goalId: goal.id, title: goal.title, projects: plan.projects.length, tasks: taskCount, credits: result.credits },
  });
  return { projects: plan.projects.length, tasks: taskCount };
}
