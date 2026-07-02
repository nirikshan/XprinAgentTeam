import { db, now, uid } from '../db/knex.js';
import { recordEvent } from '../services/monitorService.js';
import { notify } from '../services/notificationService.js';
import { notFound, conflict } from '../core/errors.js';

/**
 * Human-approval gates — bounded autonomy in practice.
 *
 * Agents cannot perform irreversible or external-facing actions directly.
 * They file an approval describing exactly what will happen; the owner
 * approves or rejects in the dashboard. Only on approval does the platform
 * execute the action (via connectors) or unblock the task.
 */
export async function requestApproval({ businessId, companyId, agentId, taskId, actionType, payload, reason }) {
  const id = uid();
  await db('approvals').insert({
    id,
    business_id: businessId,
    company_id: companyId,
    agent_id: agentId,
    task_id: taskId || null,
    action_type: actionType,
    payload: JSON.stringify(payload || {}),
    reason: reason || null,
    status: 'pending',
    created_at: now(),
  });
  await recordEvent({ businessId, companyId, agentId, type: 'approval.requested', payload: { approvalId: id, actionType, reason } });
  await notify({
    businessId,
    level: 'warning',
    title: `Approval needed: ${actionType}`,
    body: reason || JSON.stringify(payload || {}).slice(0, 300),
  });
  return id;
}

export async function decide({ businessId, approvalId, userId, approve }) {
  const approval = await db('approvals').where({ id: approvalId, business_id: businessId }).first();
  if (!approval) throw notFound('Approval not found');
  if (approval.status !== 'pending') throw conflict('Approval already decided');
  const status = approve ? 'approved' : 'rejected';
  await db('approvals').where({ id: approvalId }).update({ status, decided_by: userId, decided_at: now() });
  if (approval.task_id) {
    await db('tasks').where({ id: approval.task_id }).update({ status: approve ? 'assigned' : 'cancelled' });
  }
  await recordEvent({
    businessId,
    companyId: approval.company_id,
    agentId: approval.agent_id,
    type: `approval.${status}`,
    payload: { approvalId, actionType: approval.action_type },
  });
  return { status };
}
