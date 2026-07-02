import { db, now, uid } from '../db/knex.js';
import * as llm from '../llm/index.js';
import { parseJson } from '../core/validate.js';

/**
 * Owner Chat — "talk to the executive board".
 *
 * The answer is grounded in real system state, not model imagination: we
 * assemble a compact, factual JSON snapshot (workforce, tasks, spend,
 * targets, blockers, latest activity) and have the LLM synthesize an
 * executive answer strictly from it.
 */
async function systemState(businessId, companyId) {
  const scope = { business_id: businessId, company_id: companyId };
  const [agents, taskRows, targets, blocked, recentEvents, business] = await Promise.all([
    db('agents').where(scope).where('is_system', false).select('status'),
    db('tasks').where(scope).groupBy('status').select('status').count({ c: 'id' }),
    db('targets').where(scope).limit(10),
    db('tasks').where(scope).whereIn('status', ['awaiting_approval', 'failed']).limit(5).select('title', 'status'),
    db('events').where(scope).orderBy('created_at', 'desc').limit(8),
    db('businesses').where({ id: businessId }).first(),
  ]);
  const today = new Date().toISOString().slice(0, 10);
  const spentRow = await db('credit_ledger')
    .where({ business_id: businessId })
    .whereIn('type', ['reserve', 'settle'])
    .where('created_at', '>=', `${today} 00:00:00`)
    .sum({ s: 'amount' }).first();
  const tasksMap = Object.fromEntries(taskRows.map((r) => [r.status, Number(r.c)]));
  return {
    agents: {
      total: agents.length,
      running: agents.filter((a) => ['running', 'reporting', 'queued'].includes(a.status)).length,
      idle: agents.filter((a) => a.status === 'idle').length,
      blocked: agents.filter((a) => ['blocked', 'failed'].includes(a.status)).length,
    },
    tasks: {
      done: tasksMap.done || 0,
      in_progress: (tasksMap.in_progress || 0) + (tasksMap.assigned || 0),
      pending: tasksMap.pending || 0,
      failed: tasksMap.failed || 0,
    },
    creditsToday: Number(Math.abs(Number(spentRow?.s || 0)).toFixed(2)),
    balance: Number(Number(business?.credit_balance || 0).toFixed(2)),
    targets: targets.map((t) => ({
      name: t.name,
      current: Number(t.current_value),
      target: Number(t.target_value),
      unit: t.unit,
      pct: Math.min(100, Math.round((Number(t.current_value) / Math.max(1, Number(t.target_value))) * 100)),
      status: t.status,
    })),
    blocked,
    recent: recentEvents.map((e) => {
      const p = parseJson(e.payload, {});
      return `${e.type}${p.agentName ? ` (${p.agentName})` : ''}${p.title ? `: ${p.title}` : ''}`;
    }),
  };
}

export async function askCompany({ businessId, companyId, userId, conversationId, question }) {
  let convo = conversationId
    ? await db('conversations').where({ id: conversationId, business_id: businessId }).first()
    : null;
  if (!convo) {
    convo = {
      id: uid(), business_id: businessId, company_id: companyId, user_id: userId,
      title: question.slice(0, 120), created_at: now(),
    };
    await db('conversations').insert(convo);
  }
  await db('conversation_messages').insert({
    id: uid(), conversation_id: convo.id, business_id: businessId,
    role: 'user', content: question, created_at: now(),
  });

  const state = await systemState(businessId, companyId);
  const prompt = [
    'MODE: owner_chat',
    'You are the executive board of an AI-run company answering its owner.',
    'Answer ONLY from the state below. Be concrete, cite numbers, flag risks, suggest one next action.',
    `SYSTEM STATE (JSON): ${JSON.stringify(state)}`,
    `QUESTION: "${question}"`,
    'Respond with JSON: {"answer":"<your executive answer, plain text with line breaks>"}',
  ].join('\n');

  const result = await llm.complete({ businessId, companyId, prompt, purpose: 'owner.chat' });
  const parsed = llm.extractJson(result.text);
  const answer = parsed?.answer || result.text;

  await db('conversation_messages').insert({
    id: uid(), conversation_id: convo.id, business_id: businessId,
    role: 'company', content: answer,
    meta: JSON.stringify({ credits: result.credits, provider: result.provider }),
    created_at: now(),
  });
  return { conversationId: convo.id, answer, credits: result.credits };
}
