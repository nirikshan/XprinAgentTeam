/**
 * End-to-end smoke test of the vertical slice, over real HTTP:
 *   register → starter-agent onboarding → goal decomposition (queue) →
 *   fire an agent → agent completes a task via the LLM funnel →
 *   credits reserved & settled → Monitor Operations shows it →
 *   Owner Chat answers from real state → approvals & isolation checks.
 *
 * Runs against a throwaway SQLite DB with the mock provider — zero keys.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Defaults to a throwaway SQLite DB; set DB_CLIENT=mariadb (+ DB_* vars,
// pointing at an EMPTY database) to exercise the production dialect.
process.env.DB_CLIENT = process.env.DB_CLIENT || 'sqlite';
if (process.env.DB_CLIENT === 'sqlite') {
  const dbFile = path.join(__dirname, 'smoke.sqlite');
  fs.rmSync(dbFile, { force: true });
  process.env.DB_FILE = dbFile;
}
process.env.PORT = '4999';

const { config } = await import('../src/config.js');
const { db } = await import('../src/db/knex.js');
const { migrate } = await import('../src/db/schema.js');
const { ensureBaseline } = await import('../src/db/seed.js');
const { createApp } = await import('../src/app.js');
const { registerHandler, startWorkers } = await import('../src/engines/queueEngine.js');
const { runAgent } = await import('../src/engines/agentEngine.js');
const { decomposeGoal } = await import('../src/engines/goalEngine.js');
const http = await import('node:http');

await migrate(db);
await ensureBaseline();
registerHandler('agent.run', (p) => runAgent(p));
registerHandler('goal.decompose', (p) => decomposeGoal(p));
const server = http.createServer(createApp());
await new Promise((r) => server.listen(config.port, r));
startWorkers();

const BASE = `http://localhost:${config.port}`;
let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? '✅' : '❌'} ${name}${extra ? ` — ${extra}` : ''}`);
  if (!cond) failures += 1;
};
const api = async (method, url, body, token) => {
  const res = await fetch(BASE + url, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
};
const waitFor = async (fn, timeoutMs = 20000) => {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 300));
  }
  return null;
};

// 1. register a business owner
const reg = await api('POST', '/api/auth/register', {
  email: 'owner@demo.io', password: 'password1', name: 'Demo Owner', businessName: 'Demo Ventures',
});
check('register returns 201 with tokens', reg.status === 201 && !!reg.json.accessToken);
const token = reg.json.accessToken;
const businessId = reg.json.businesses[0]?.id;
check('signup created a business with membership', !!businessId);

// 2. starter-agent onboarding scaffolds the company
const onboard = await api('POST', `/api/businesses/${businessId}/onboarding`, {
  vision: 'We build affordable ERP software for Nepali SMEs and want to become the market leader.',
}, token);
check('onboarding scaffolds a company', onboard.status === 201 && onboard.json.agents >= 4, JSON.stringify(onboard.json));
const companyId = onboard.json.companyId;

// 3. goal decomposition runs through the queue and creates tasks
const tasksReady = await waitFor(async () => {
  const t = await api('GET', `/api/businesses/${businessId}/companies/${companyId}/tasks`, null, token);
  return t.json.length >= 3 ? t.json : null;
});
check('goals decomposed into tasks via queue', !!tasksReady, `tasks: ${tasksReady?.length}`);

// 4. fire an agent that has an assigned task
const agents = (await api('GET', `/api/businesses/${businessId}/companies/${companyId}/agents`, null, token)).json;
const assigned = tasksReady?.find((t) => t.agent_id);
const agent = agents.find((a) => a.id === assigned?.agent_id) || agents[0];
const before = (await api('GET', `/api/businesses/${businessId}/credits`, null, token)).json;
const fire = await api('POST', `/api/businesses/${businessId}/companies/${companyId}/agents/${agent.id}/run`, {}, token);
check('agent fire returns 202 queued', fire.status === 202);

const done = await waitFor(async () => {
  const t = await api('GET', `/api/businesses/${businessId}/companies/${companyId}/tasks?agentId=${agent.id}&status=done`, null, token);
  return t.json.length ? t.json[0] : null;
});
check('agent completed a task with a work product', !!done && !!done.output, done?.title);

// 5. credits were reserved & settled (exact accounting)
const after = (await api('GET', `/api/businesses/${businessId}/credits`, null, token)).json;
check('credits deducted by agent work', after.balance < before.balance, `${before.balance} → ${after.balance}`);
const ledger = (await api('GET', `/api/businesses/${businessId}/credits/ledger`, null, token)).json;
const hasReserve = ledger.some((l) => l.type === 'reserve');
const hasSettle = ledger.some((l) => l.type === 'settle' && l.provider);
check('ledger shows reserve + settle pairs', hasReserve && hasSettle);

// 6. Monitor Operations shows the run
const ops = (await api('GET', `/api/businesses/${businessId}/companies/${companyId}/operations`, null, token)).json;
const types = ops.events.map((e) => e.type);
check('operations timeline has agent + llm events',
  types.includes('agent.completed') && types.includes('llm.completed'), types.slice(0, 6).join(','));
check('operations snapshot lists workforce', ops.agents.length >= 4);

// 7. Owner Chat answers grounded in state
const chat = await api('POST', `/api/businesses/${businessId}/companies/${companyId}/chat`, {
  question: 'What happened today and are we on budget?',
}, token);
check('owner chat answers with numbers', chat.status === 200 && /agents|Tasks|credits/i.test(chat.json.answer), (chat.json.answer || '').split('\n')[0]);

// 8. bounded autonomy: hard ceiling blocks spend BEFORE it happens
await db('agents').where({ id: agent.id }).update({ daily_credit_limit: 0.001 });
const blockedRun = await runAgent({ agentId: agent.id, trigger: 'test' });
check('agent blocked by credit ceiling pre-spend', !!blockedRun.blocked, blockedRun.blocked);
await db('agents').where({ id: agent.id }).update({ daily_credit_limit: 500 });

// 9. kill switch stops the company
await api('PATCH', `/api/businesses/${businessId}/companies/${companyId}`, { status: 'paused' }, token);
const killedRun = await runAgent({ agentId: agent.id, trigger: 'test' });
check('kill switch prevents agent runs', !!killedRun.skipped);
await api('PATCH', `/api/businesses/${businessId}/companies/${companyId}`, { status: 'running' }, token);

// 10. tenant isolation: a second business cannot see the first
const reg2 = await api('POST', '/api/auth/register', {
  email: 'other@demo.io', password: 'password1', name: 'Other', businessName: 'Other Corp',
});
const intruder = await api('GET', `/api/businesses/${businessId}/companies`, null, reg2.json.accessToken);
check('cross-tenant access is rejected', intruder.status === 403);

// 11. admin surface
const adminLogin = await api('POST', '/api/auth/login', { email: config.adminEmail, password: config.adminPassword });
const stats = await api('GET', '/api/admin/stats', null, adminLogin.json.accessToken);
check('admin platform stats', stats.status === 200 && stats.json.totalBusinesses >= 2, `businesses: ${stats.json.totalBusinesses}`);
const nonAdmin = await api('GET', '/api/admin/stats', null, token);
check('admin surface denied to tenants', nonAdmin.status === 403);

console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll smoke checks passed ✅');
server.close();
process.exit(failures ? 1 : 0);
