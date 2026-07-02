/**
 * In-memory sliding-window rate limiter — right-sized for a single node.
 * Swap for a Redis-backed limiter when the API runs multi-instance.
 */
const buckets = new Map();

export function rateLimit({ windowMs = 60_000, max = 300 } = {}) {
  return (req, res, next) => {
    const key = `${req.ip}:${req.baseUrl || req.path.split('/')[1]}`;
    const nowTs = Date.now();
    let bucket = buckets.get(key);
    if (!bucket || nowTs - bucket.start > windowMs) {
      bucket = { start: nowTs, count: 0 };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    if (bucket.count > max) {
      return res.status(429).json({ error: { code: 'rate_limited', message: 'Too many requests' } });
    }
    next();
  };
}

// prevent unbounded growth
setInterval(() => {
  const cutoff = Date.now() - 120_000;
  for (const [k, v] of buckets) if (v.start < cutoff) buckets.delete(k);
}, 60_000).unref();
