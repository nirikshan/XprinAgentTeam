import { db, now, uid } from '../db/knex.js';
import { paymentRequired } from '../core/errors.js';

/**
 * Financial-grade credit accounting.
 *
 * Every entry is immutable and carries balance_after, so the ledger is
 * reconcilable end-to-end: purchases/grants add, reserves hold, settles
 * confirm actual spend, releases return unused holds. The business balance
 * column is a cache of the ledger tail, updated in the same transaction.
 *
 * Ceilings are enforced BEFORE spend (at reserve time), never after:
 *   - business balance must cover the hold
 *   - business daily ceiling (sum of today's settles + active holds)
 *   - department daily ceiling
 *   - agent daily limit
 */

class CeilingError extends Error {
  constructor(scope, msg) {
    super(msg);
    this.code = 'credit_ceiling';
    this.scope = scope;
  }
}

const today = () => new Date().toISOString().slice(0, 10);

async function spentToday(trx, where) {
  const row = await trx('credit_ledger')
    .where(where)
    .whereIn('type', ['reserve', 'settle'])
    .where('created_at', '>=', `${today()} 00:00:00`)
    .sum({ s: 'amount' })
    .first();
  // reserve entries are negative holds; settle entries are adjustments.
  return Math.abs(Number(row?.s || 0));
}

// SELECT … FOR UPDATE on MariaDB; SQLite serializes writers so a plain read is safe there.
function lockedBusiness(trx, businessId) {
  const q = trx('businesses').where({ id: businessId }).first();
  return db.client.config.client === 'mysql2' ? q.forUpdate() : q;
}

export async function reserve({ businessId, companyId, agentId, departmentId, amount, meta }) {
  return db.transaction(async (trx) => {
    const business = await lockedBusiness(trx, businessId);
    if (!business) throw new Error('business not found');
    const balance = Number(business.credit_balance);
    if (balance < amount) {
      throw paymentRequired(`Insufficient credits: balance ${balance.toFixed(2)}, need ${amount.toFixed(2)}`);
    }

    if (business.daily_credit_ceiling != null) {
      const used = await spentToday(trx, { business_id: businessId });
      if (used + amount > Number(business.daily_credit_ceiling)) {
        throw new CeilingError('business', `Business daily credit ceiling reached (${business.daily_credit_ceiling})`);
      }
    }
    if (departmentId) {
      const dept = await trx('departments').where({ id: departmentId }).first();
      if (dept?.daily_credit_ceiling != null) {
        const used = await spentToday(trx, { department_id: departmentId });
        if (used + amount > Number(dept.daily_credit_ceiling)) {
          throw new CeilingError('department', `Department "${dept.name}" daily ceiling reached`);
        }
      }
    }
    if (agentId) {
      const agent = await trx('agents').where({ id: agentId }).first();
      if (agent?.daily_credit_limit != null) {
        const used = await spentToday(trx, { agent_id: agentId });
        if (used + amount > Number(agent.daily_credit_limit)) {
          throw new CeilingError('agent', `Agent "${agent.name}" daily credit limit reached (${agent.daily_credit_limit})`);
        }
      }
    }

    const newBalance = Number((balance - amount).toFixed(4));
    const id = uid();
    await trx('credit_ledger').insert({
      id,
      business_id: businessId,
      company_id: companyId || null,
      agent_id: agentId || null,
      department_id: departmentId || null,
      type: 'reserve',
      amount: -amount,
      balance_after: newBalance,
      reservation_id: id,
      meta: meta ? JSON.stringify(meta) : null,
      created_at: now(),
    });
    await trx('businesses').where({ id: businessId }).update({ credit_balance: newBalance });
    return { id, amount, balanceAfter: newBalance };
  });
}

/** Settle a reservation with the actual cost; unused hold returns to balance. */
export async function settle({ reservationId, actual, provider, inputTokens, outputTokens, meta }) {
  return db.transaction(async (trx) => {
    const hold = await trx('credit_ledger').where({ id: reservationId, type: 'reserve' }).first();
    if (!hold) throw new Error('reservation not found');
    const held = Math.abs(Number(hold.amount));
    const delta = Number((held - actual).toFixed(4)); // positive = refund, negative = overrun
    const business = await lockedBusiness(trx, hold.business_id);
    const newBalance = Number((Number(business.credit_balance) + delta).toFixed(4));
    await trx('credit_ledger').insert({
      id: uid(),
      business_id: hold.business_id,
      company_id: hold.company_id,
      agent_id: hold.agent_id,
      department_id: hold.department_id,
      type: 'settle',
      amount: delta,
      balance_after: newBalance,
      reservation_id: reservationId,
      provider: provider || null,
      input_tokens: inputTokens ?? null,
      output_tokens: outputTokens ?? null,
      meta: meta ? JSON.stringify({ ...meta, actualCost: actual }) : JSON.stringify({ actualCost: actual }),
      created_at: now(),
    });
    await trx('businesses').where({ id: hold.business_id }).update({ credit_balance: newBalance });
    return { balanceAfter: newBalance, actual };
  });
}

/** Release the full hold (call failed before any provider succeeded). */
export async function release(reservationId, meta) {
  return db.transaction(async (trx) => {
    const hold = await trx('credit_ledger').where({ id: reservationId, type: 'reserve' }).first();
    if (!hold) return;
    const held = Math.abs(Number(hold.amount));
    const business = await lockedBusiness(trx, hold.business_id);
    const newBalance = Number((Number(business.credit_balance) + held).toFixed(4));
    await trx('credit_ledger').insert({
      id: uid(),
      business_id: hold.business_id,
      company_id: hold.company_id,
      agent_id: hold.agent_id,
      department_id: hold.department_id,
      type: 'release',
      amount: held,
      balance_after: newBalance,
      reservation_id: reservationId,
      meta: meta ? JSON.stringify(meta) : null,
      created_at: now(),
    });
    await trx('businesses').where({ id: hold.business_id }).update({ credit_balance: newBalance });
  });
}

/** Add credits (purchase / plan grant / admin adjustment). */
export async function grant({ businessId, amount, type = 'grant', meta }) {
  return db.transaction(async (trx) => {
    const business = await lockedBusiness(trx, businessId);
    if (!business) throw new Error('business not found');
    const newBalance = Number((Number(business.credit_balance) + amount).toFixed(4));
    await trx('credit_ledger').insert({
      id: uid(),
      business_id: businessId,
      type,
      amount,
      balance_after: newBalance,
      meta: meta ? JSON.stringify(meta) : null,
      created_at: now(),
    });
    await trx('businesses').where({ id: businessId }).update({ credit_balance: newBalance });
    return { balanceAfter: newBalance };
  });
}

/** Usage rollups for dashboards: today/month totals + per-agent/provider breakdowns. */
export async function usageSummary(businessId) {
  const month = new Date().toISOString().slice(0, 7);
  const spendWhere = (q) => q.where({ business_id: businessId }).whereIn('type', ['reserve', 'settle']);
  const [todayRow, monthRow] = await Promise.all([
    spendWhere(db('credit_ledger')).where('created_at', '>=', `${today()} 00:00:00`).sum({ s: 'amount' }).first(),
    spendWhere(db('credit_ledger')).where('created_at', '>=', `${month}-01 00:00:00`).sum({ s: 'amount' }).first(),
  ]);
  const perAgent = await spendWhere(db('credit_ledger'))
    .where('created_at', '>=', `${month}-01 00:00:00`)
    .whereNotNull('agent_id')
    .groupBy('agent_id')
    .select('agent_id')
    .sum({ s: 'amount' });
  const perProvider = await db('credit_ledger')
    .where({ business_id: businessId, type: 'settle' })
    .where('created_at', '>=', `${month}-01 00:00:00`)
    .whereNotNull('provider')
    .groupBy('provider')
    .select('provider')
    .count({ calls: 'id' })
    .sum({ in_tok: 'input_tokens' })
    .sum({ out_tok: 'output_tokens' });

  const spentToday = Math.abs(Number(todayRow?.s || 0));
  const spentMonth = Math.abs(Number(monthRow?.s || 0));
  const business = await db('businesses').where({ id: businessId }).first();
  const balance = Number(business?.credit_balance || 0);
  const dayOfMonth = new Date().getDate();
  const dailyAvg = spentMonth / Math.max(1, dayOfMonth);
  return {
    balance,
    spentToday,
    spentMonth,
    predictedMonthlySpend: Number((dailyAvg * 30).toFixed(2)),
    estimatedDaysRemaining: dailyAvg > 0 ? Math.floor(balance / dailyAvg) : null,
    perAgent: perAgent.map((r) => ({ agentId: r.agent_id, credits: Math.abs(Number(r.s)) })),
    perProvider,
  };
}
