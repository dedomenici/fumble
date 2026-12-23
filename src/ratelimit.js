// Small in-memory rate limiter (fixed window) keyed by client IP and/or user.
// No dependencies. Counters live in memory, so they reset when the server restarts.
function createLimiter({ windowMs, max, message }) {
  const hits = new Map();
  let lastSweep = Date.now();
  function sweep(now) {
    if (now - lastSweep < windowMs && hits.size < 5000) return;
    lastSweep = now;
    for (const [k, v] of hits) if (now - v.start >= windowMs) hits.delete(k);
  }
  function check(key) {
    const now = Date.now();
    sweep(now);
    let h = hits.get(key);
    if (!h || now - h.start >= windowMs) { h = { n: 0, start: now }; hits.set(key, h); }
    h.n++;
    if (h.n > max) return Math.max(1, Math.ceil((h.start + windowMs - now) / 1000));
    return 0;
  }
  return { check, reset: () => hits.clear(), windowMs, max, message };
}

// Express middleware. `keyFn` returns the bucket key (defaults to client IP, which respects trust proxy).
function limitBy(limiter, keyFn = req => 'ip:' + req.ip) {
  return (req, res, next) => {
    const retry = limiter.check(keyFn(req));
    if (!retry) return next();
    res.set('Retry-After', String(retry));
    res.status(429).json({ error: limiter.message || 'Too many requests. Please wait a bit and try again.' });
  };
}

module.exports = { createLimiter, limitBy };
