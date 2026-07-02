import http from 'node:http';
import { config } from './config.js';
import { db } from './db/knex.js';
import { migrate } from './db/schema.js';
import { createApp } from './app.js';
import { attachWebSocket } from './realtime/ws.js';
import { registerHandler, startWorkers } from './engines/queueEngine.js';
import { startScheduler } from './engines/schedulerEngine.js';
import { runAgent } from './engines/agentEngine.js';
import { decomposeGoal } from './engines/goalEngine.js';
import { ensureBaseline } from './db/seed.js';

async function main() {
  await migrate(db);
  await ensureBaseline(); // super admin, Free plan, mock provider — idempotent

  // job handlers — the queue's closed vocabulary
  registerHandler('agent.run', (payload) => runAgent(payload));
  registerHandler('goal.decompose', (payload) => decomposeGoal(payload));

  const app = createApp();
  const server = http.createServer(app);
  attachWebSocket(server);

  startWorkers();
  startScheduler();

  server.listen(config.port, () => {
    console.log(`[api] XprinAgentTeam API listening on :${config.port} (db: ${config.db.client})`);
  });

  const shutdown = () => {
    console.log('[api] shutting down');
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[api] fatal:', err);
  process.exit(1);
});
