import { db, now, uid } from '../db/knex.js';
import { parseJson } from '../core/validate.js';
import * as llm from '../llm/index.js';
import { recordEvent } from '../services/monitorService.js';
import { notify } from '../services/notificationService.js';
import { requestApproval } from './approvalEngine.js';

/**
 * Agent runtime — one "work cycle" of an AI employee.
 *
 * Lifecycle: idle → scheduled → queued → running → reporting → idle
 *                                    ↘ blocked (budget/approval)  ↘ failed
 *
 * Every cycle:
 *   1. Guardrails: company kill switch, agent enabled, business active.
 *   2. Pick work: the assigned task, or the next eligible pending task.
 *   3. Assemble context: role, memory (short/long/shared), unread messages,
 *      authorized resources, editable targets.
 *   4. One LLM call through the credit funnel (ceilings enforced pre-spend).
 *   5. Apply the returned ACTIONS (a small, closed vocabulary — see below).
 *   6. Report to the manager, persist memory, emit observable events.
 *
 * The action vocabulary is deliberately closed and validated server-side;
 * an agent cannot invent capabilities the platform doesn't grant.
 */

const ACTION_SCHEMA = `Respond ONLY with JSON: {"actions":[...]}. Allowed actions:
 {"type":"complete_task","output":"<the finished work product>"}
 {"type":"progress_task","note":"<what was done>","percent":<0-100>}   // task continues next cycle
 {"type":"create_task","title":"...","description":"...","role":"<role of best assignee>","priority":1-9}
 {"type":"send_message","to":"<agent name>","message_type":"INFO_REQUEST|INFO_RESPONSE|REVIEW_REQUEST|ESCALATION","subject":"...","body":"..."}
 {"type":"update_target","target":"<target name>","value":<new current value>}
 {"type":"add_memory","content":"...","importance":1-10,"scope":"long|shared"}
 {"type":"request_approval","action_type":"publish|send_email|payment|deploy|external_post","description":"exactly what you want to do","reason":"why"}
 {"type":"report","summary":"<1-3 sentence status report to your manager>"}
Always include exactly one "report" action.`;

async function setStatus(agentId, status) {
  await db('agents').where({ id: agentId }).update({ status, last_active_at: now() });
}

/** Next eligible task: assigned to this agent, pending/assigned, deps done. */
async function pickTask(agent, taskId) {
  if (taskId) {
    const t = await db('tasks').where({ id: taskId, business_id: agent.business_id }).first();
    return t && ['pending', 'assigned', 'in_progress'].includes(t.status) ? t : null;
  }
  const candidates = await db('tasks')
    .where({ business_id: agent.business_id, company_id: agent.company_id, agent_id: agent.id })
    .whereIn('status', ['pending', 'assigned'])
    .orderBy([{ column: 'priority', order: 'asc' }, { column: 'created_at', order: 'asc' }])
    .limit(10);
  for (const t of candidates) {
    const deps = parseJson(t.depends_on, []);
    if (!deps.length) return t;
    const open = await db('tasks').whereIn('id', deps).whereNot('status', 'done').count({ c: 'id' }).first();
    if (Number(open?.c) === 0) return t;
  }
  return null;
}

async function gatherContext(agent, task) {
  const scope = { business_id: agent.business_id, company_id: agent.company_id };
  const [shortMem, longMem, sharedMem] = await Promise.all([
    db('agent_memories').where({ ...scope, agent_id: agent.id, scope: 'short' }).orderBy('created_at', 'desc').limit(5),
    db('agent_memories').where({ ...scope, agent_id: agent.id, scope: 'long' }).orderBy('importance', 'desc').limit(5),
    db('agent_memories').where({ ...scope, scope: 'shared' }).orderBy('importance', 'desc').limit(3),
  ]);
  const messages = await db('agent_messages')
    .where({ ...scope, to_agent: agent.id, is_read: false })
    .orderBy('created_at', 'asc')
    .limit(10);
  if (messages.length) {
    await db('agent_messages').whereIn('id', messages.map((m) => m.id)).update({ is_read: true });
  }
  // resource authorization: department-scoped unless resource is company-wide
  const resources = (await db('resources').where(scope).limit(20)).filter((r) => {
    const allowed = parseJson(r.allowed_departments);
    return !allowed || !allowed.length || allowed.includes(agent.department_id);
  }).slice(0, 6);
  const targets = await db('targets').where({ ...scope, status: 'active' }).limit(10);
  const editableTargets = targets.filter((t) => {
    const ids = parseJson(t.editable_by, []);
    return ids.includes(agent.id);
  });
  const peers = await db('agents').where(scope).where('is_system', false).whereNot('id', agent.id).select('name', 'role');
  return { shortMem, longMem, sharedMem, messages, resources, targets, editableTargets, peers };
}

function buildPrompt(agent, task, ctx) {
  const lines = [];
  lines.push('MODE: agent_actions');
  lines.push(`You are ${agent.name}, a ${agent.role} in the ${agent.tier} tier of an AI-run company.`);
  if (agent.personality) lines.push(`Personality: ${agent.personality}`);
  if (agent.responsibilities) lines.push(`Responsibilities: ${agent.responsibilities}`);
  lines.push(task
    ? `CURRENT TASK: "${task.title}"${task.description ? ` — ${task.description}` : ''}`
    : 'No task is assigned this cycle. Review your inbox and either create useful work or report status.');
  if (ctx.messages.length) {
    lines.push('INBOX (unread messages from colleagues):');
    for (const m of ctx.messages) lines.push(` - [${m.type}] from agent ${m.from_agent}: ${m.subject || ''} ${String(m.body || '').slice(0, 300)}`);
  }
  if (ctx.peers.length) lines.push(`COLLEAGUES: ${ctx.peers.map((p) => `${p.name} (${p.role})`).join(', ')}`);
  if (ctx.resources.length) lines.push(`AUTHORIZED RESOURCES: ${ctx.resources.map((r) => `${r.name} [${r.category || r.kind}]`).join('; ')}`);
  if (ctx.editableTargets.length) lines.push(`TARGETS YOU MAY UPDATE: ${ctx.editableTargets.map((t) => `"${t.name}" (${t.current_value}/${t.target_value} ${t.unit})`).join('; ')}`);
  const memLines = [...ctx.sharedMem.map((m) => `[org] ${m.content}`), ...ctx.longMem.map((m) => `[you] ${m.content}`), ...ctx.shortMem.map((m) => `[recent] ${m.content}`)];
  if (memLines.length) lines.push(`MEMORY:\n${memLines.slice(0, 10).map((l) => ' - ' + l).join('\n')}`);
  lines.push('Rules: do real, concrete work in "output"; never invent credentials; external/irreversible actions must go through request_approval.');
  lines.push(ACTION_SCHEMA);
  return lines.join('\n');
}

async function applyActions(agent, task, actions) {
  const scope = { business_id: agent.business_id, company_id: agent.company_id };
  const results = [];
  for (const action of actions.slice(0, 12)) {
    try {
      switch (action.type) {
        case 'complete_task': {
          if (!task) break;
          await db('tasks').where({ id: task.id }).update({
            status: 'done', output: String(action.output || '').slice(0, 20000), completed_at: now(),
          });
          await recordEvent({ businessId: agent.business_id, companyId: agent.company_id, agentId: agent.id, type: 'task.completed', payload: { taskId: task.id, title: task.title } });
          await rollupGoalProgress(task);
          results.push('task completed');
          break;
        }
        case 'progress_task': {
          if (!task) break;
          await db('tasks').where({ id: task.id }).update({ status: 'in_progress' });
          await db('agent_memories').insert({
            id: uid(), ...scope, agent_id: agent.id, scope: 'short',
            content: `Progress on "${task.title}": ${String(action.note || '').slice(0, 500)}`,
            importance: 4, created_at: now(),
          });
          await recordEvent({ businessId: agent.business_id, companyId: agent.company_id, agentId: agent.id, type: 'task.progress', payload: { taskId: task.id, percent: action.percent ?? null, note: action.note } });
          results.push('task progressed');
          break;
        }
        case 'create_task': {
          if (!action.title) break;
          const assignee = action.role
            ? await db('agents').where(scope).where('is_system', false)
                .whereRaw('LOWER(role) = ?', [String(action.role).toLowerCase()]).first()
            : null;
          const id = uid();
          await db('tasks').insert({
            id, ...scope,
            project_id: task?.project_id || null, goal_id: task?.goal_id || null,
            agent_id: assignee?.id || null, created_by_agent: agent.id,
            title: String(action.title).slice(0, 500), description: action.description || null,
            status: assignee ? 'assigned' : 'pending',
            priority: Math.min(9, Math.max(1, Number(action.priority) || 5)),
            created_at: now(),
          });
          await recordEvent({ businessId: agent.business_id, companyId: agent.company_id, agentId: agent.id, type: 'task.created', payload: { taskId: id, title: action.title, assignee: assignee?.name || null } });
          results.push(`task created${assignee ? ` → ${assignee.name}` : ''}`);
          break;
        }
        case 'send_message': {
          const to = await db('agents').where(scope).whereRaw('LOWER(name) = ?', [String(action.to || '').toLowerCase()]).first();
          const type = ['INFO_REQUEST', 'INFO_RESPONSE', 'REVIEW_REQUEST', 'REVIEW_RESULT', 'ESCALATION'].includes(action.message_type) ? action.message_type : 'INFO_REQUEST';
          await db('agent_messages').insert({
            id: uid(), ...scope, from_agent: agent.id, to_agent: to?.id || null,
            type, subject: String(action.subject || '').slice(0, 500), body: String(action.body || '').slice(0, 5000),
            ref_task_id: task?.id || null, created_at: now(),
          });
          await recordEvent({ businessId: agent.business_id, companyId: agent.company_id, agentId: agent.id, type: 'message.sent', payload: { to: to?.name || 'broadcast', messageType: type, subject: action.subject } });
          results.push(`message → ${to?.name || 'broadcast'}`);
          break;
        }
        case 'update_target': {
          const target = await db('targets').where(scope).whereRaw('LOWER(name) = ?', [String(action.target || '').toLowerCase()]).first();
          if (!target) break;
          const editable = parseJson(target.editable_by, []);
          if (!editable.includes(agent.id)) {
            results.push(`target update DENIED (not authorized): ${target.name}`);
            await recordEvent({ businessId: agent.business_id, companyId: agent.company_id, agentId: agent.id, type: 'target.denied', payload: { target: target.name } });
            break;
          }
          const value = Number(action.value);
          if (Number.isNaN(value)) break;
          const met = value >= Number(target.target_value);
          await db('targets').where({ id: target.id }).update({ current_value: value, status: met ? 'met' : 'active' });
          await recordEvent({ businessId: agent.business_id, companyId: agent.company_id, agentId: agent.id, type: 'target.updated', payload: { target: target.name, value, met } });
          results.push(`target "${target.name}" → ${value}`);
          break;
        }
        case 'add_memory': {
          if (!action.content) break;
          await db('agent_memories').insert({
            id: uid(), ...scope,
            agent_id: action.scope === 'shared' ? null : agent.id,
            scope: action.scope === 'shared' ? 'shared' : 'long',
            content: String(action.content).slice(0, 2000),
            importance: Math.min(10, Math.max(1, Number(action.importance) || 5)),
            created_at: now(),
          });
          results.push('memory saved');
          break;
        }
        case 'request_approval': {
          await requestApproval({
            businessId: agent.business_id, companyId: agent.company_id,
            agentId: agent.id, taskId: task?.id || null,
            actionType: String(action.action_type || 'external_action').slice(0, 50),
            payload: { description: action.description }, reason: action.reason,
          });
          if (task) await db('tasks').where({ id: task.id }).update({ status: 'awaiting_approval' });
          results.push('approval requested');
          break;
        }
        case 'report': {
          if (!action.summary) break;
          await db('agent_messages').insert({
            id: uid(), ...scope, from_agent: agent.id, to_agent: agent.reports_to || null,
            type: 'REPORT', subject: `Status report — ${agent.name}`,
            body: String(action.summary).slice(0, 3000), ref_task_id: task?.id || null, created_at: now(),
          });
          await recordEvent({ businessId: agent.business_id, companyId: agent.company_id, agentId: agent.id, type: 'agent.reported', payload: { summary: String(action.summary).slice(0, 500) } });
          results.push('reported');
          break;
        }
        default:
          results.push(`ignored unknown action "${action.type}"`);
      }
    } catch (err) {
      console.error(`[agent:${agent.name}] action ${action.type} failed:`, err.message);
      results.push(`action ${action.type} errored`);
    }
  }
  return results;
}

/** Roll task completion up into goal progress (% of done tasks under the goal). */
async function rollupGoalProgress(task) {
  if (!task.goal_id) return;
  const rows = await db('tasks').where({ goal_id: task.goal_id }).groupBy('status').select('status').count({ c: 'id' });
  const total = rows.reduce((s, r) => s + Number(r.c), 0);
  const done = Number(rows.find((r) => r.status === 'done')?.c || 0);
  const progress = Math.min(100, Math.round((done / Math.max(1, total)) * 100));
  await db('goals').where({ id: task.goal_id }).update({ progress, status: progress >= 100 ? 'done' : 'active' });
}

/** Trim short-term memory so context stays cheap — the "Memory Manager". */
async function pruneShortMemory(agent) {
  const keep = await db('agent_memories')
    .where({ agent_id: agent.id, scope: 'short' })
    .orderBy('created_at', 'desc').limit(20).select('id');
  await db('agent_memories')
    .where({ agent_id: agent.id, scope: 'short' })
    .whereNotIn('id', keep.map((r) => r.id))
    .delete();
}

export async function runAgent({ agentId, taskId = null, trigger = 'manual' }) {
  const agent = await db('agents').where({ id: agentId }).first();
  if (!agent) throw new Error('agent not found');
  const company = await db('companies').where({ id: agent.company_id }).first();
  const business = await db('businesses').where({ id: agent.business_id }).first();

  // hard guardrails — checked every cycle, before any spend
  if (!company || company.status !== 'running') { await setStatus(agentId, 'idle'); return { skipped: 'company not running (kill switch/pause)' }; }
  if (!business || business.status !== 'active') { await setStatus(agentId, 'idle'); return { skipped: 'business not active' }; }
  if (agent.status === 'disabled') return { skipped: 'agent disabled' };

  await setStatus(agentId, 'running');
  await recordEvent({ businessId: agent.business_id, companyId: agent.company_id, agentId, type: 'agent.started', payload: { agentName: agent.name, trigger } });

  const task = await pickTask(agent, taskId);
  if (task && task.status !== 'in_progress') {
    await db('tasks').where({ id: task.id }).update({ status: 'in_progress', attempts: task.attempts + 1 });
    await recordEvent({ businessId: agent.business_id, companyId: agent.company_id, agentId, type: 'task.started', payload: { taskId: task.id, title: task.title } });
  }

  try {
    const ctx = await gatherContext(agent, task);
    const prompt = buildPrompt(agent, task, ctx);
    const result = await llm.complete({
      businessId: agent.business_id, companyId: agent.company_id,
      agentId: agent.id, departmentId: agent.department_id,
      prompt, preferred: agent.preferred_provider, purpose: 'agent.run',
    });
    const parsed = llm.extractJson(result.text);
    const actions = Array.isArray(parsed?.actions) ? parsed.actions : [{ type: 'report', summary: result.text.slice(0, 500) }];

    await setStatus(agentId, 'reporting');
    const applied = await applyActions(agent, task, actions);
    await pruneShortMemory(agent);
    await setStatus(agentId, 'idle');
    await recordEvent({
      businessId: agent.business_id, companyId: agent.company_id, agentId,
      type: 'agent.completed',
      payload: { agentName: agent.name, credits: result.credits, provider: result.provider, actions: applied },
    });
    return { ok: true, actions: applied, credits: result.credits };
  } catch (err) {
    const isBudget = err.code === 'insufficient_credits' || err.code === 'credit_ceiling';
    await setStatus(agentId, isBudget ? 'blocked' : 'failed');
    if (task) {
      await db('tasks').where({ id: task.id }).update({
        status: task.attempts >= 3 && !isBudget ? 'failed' : 'pending',
      });
    }
    await recordEvent({
      businessId: agent.business_id, companyId: agent.company_id, agentId,
      type: isBudget ? 'agent.budget_blocked' : 'agent.failed',
      payload: { agentName: agent.name, error: err.message },
    });
    if (isBudget) {
      await notify({
        businessId: agent.business_id, level: 'warning',
        title: `Agent ${agent.name} blocked by budget`,
        body: err.message,
      });
      return { blocked: err.message };
    }
    throw err;
  }
}
