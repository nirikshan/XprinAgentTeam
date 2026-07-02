import { db, now, uid } from '../db/knex.js';
import { config } from '../config.js';
import { recordEvent } from '../services/monitorService.js';

/**
 * Durable DB-backed job queue.
 *
 * Day-one choice: jobs live in the `jobs` table, workers poll and claim with
 * an atomic compare-and-set update, retries use exponential backoff. This
 * survives restarts (unlike setTimeout) and needs zero extra infrastructure.
 * Scale-up path: keep enqueue() / handler signatures identical and back them
 * with BullMQ + Redis once sustained throughput crosses ~50 jobs/sec or the
 * API goes multi-instance with heavy contention.
 */

const handlers = new Map();

export function registerHandler(type, fn) {
  handlers.set(type, fn);
}

export async function enqueue({ businessId = null, type, payload = {}, runAt = null, maxAttempts = 3 }) {
  const id = uid();
  await db('jobs').insert({
    id,
    business_id: businessId,
    type,
    payload: JSON.stringify(payload),
    status: 'pending',
    run_at: runAt || now(),
    max_attempts: maxAttempts,
    created_at: now(),
  });
  return id;
}

/** Atomically claim one due job: only the winner's UPDATE matches. */
async function claimNext() {
  const job = await db('jobs')
    .where({ status: 'pending' })
    .where('run_at', '<=', now())
    .orderBy('run_at', 'asc')
    .first();
  if (!job) return null;
  const claimed = await db('jobs')
    .where({ id: job.id, status: 'pending' })
    .update({ status: 'running', started_at: now(), attempts: job.attempts + 1 });
  if (!claimed) return null; // another worker won the race
  return { ...job, attempts: job.attempts + 1 };
}

async function runJob(job) {
  const handler = handlers.get(job.type);
  const payload = JSON.parse(job.payload || '{}');
  try {
    if (!handler) throw new Error(`no handler for job type "${job.type}"`);
    await handler(payload, job);
    await db('jobs').where({ id: job.id }).update({ status: 'done', finished_at: now() });
  } catch (err) {
    const willRetry = job.attempts < job.max_attempts && err.code !== 'insufficient_credits' && err.code !== 'credit_ceiling';
    const backoffSec = Math.min(300, 5 * 2 ** job.attempts);
    const retryAt = new Date(Date.now() + backoffSec * 1000).toISOString().slice(0, 19).replace('T', ' ');
    await db('jobs').where({ id: job.id }).update({
      status: willRetry ? 'pending' : 'failed',
      run_at: willRetry ? retryAt : job.run_at,
      last_error: String(err.message).slice(0, 1000),
      finished_at: willRetry ? null : now(),
    });
    if (job.business_id) {
      await recordEvent({
        businessId: job.business_id,
        type: willRetry ? 'job.retrying' : 'job.failed',
        payload: { jobId: job.id, jobType: job.type, error: err.message, attempt: job.attempts },
      }).catch(() => {});
    }
    if (!willRetry) console.error(`[queue] job ${job.type}#${job.id} failed permanently:`, err.message);
  }
}

let running = false;
let inFlight = 0;

export function startWorkers() {
  if (running) return;
  running = true;
  const tick = async () => {
    while (running && inFlight < config.queue.concurrency) {
      const job = await claimNext().catch((e) => (console.error('[queue] claim error', e.message), null));
      if (!job) break;
      inFlight += 1;
      runJob(job).finally(() => { inFlight -= 1; });
    }
  };
  const interval = setInterval(() => tick().catch(() => {}), config.queue.tickMs);
  interval.unref();
  // recover jobs stuck in "running" from a previous crash
  db('jobs').where({ status: 'running' }).update({ status: 'pending' }).catch(() => {});
  console.log('[queue] workers started');
}

export function stopWorkers() {
  running = false;
}
