export function rateLimit(limiter) {
  return async (req, res, next) => {
    const key = req.auth?.keyId ?? `ip:${req.ip}`;
    try {
      const rl = await limiter.consume(key, 1);
      res.set({
        'X-RateLimit-Limit': String(limiter.points),
        'X-RateLimit-Remaining': String(rl.remainingPoints),
        'X-RateLimit-Reset': String(Math.ceil(rl.msBeforeNext / 1000)),
      });
      next();
    } catch (rlRes) {
      if (rlRes instanceof Error) {
        console.error('[ratelimit] failing open:', rlRes.message);
        return next();
      }
      const retryAfter = Math.ceil(rlRes.msBeforeNext / 1000);
      res.set('Retry-After', String(retryAfter));
      res.status(429).json({
        error: {
          code: 'rate_limit_exceeded',
          message: `Rate limit exceeded. Try again in ${retryAfter}s.`,
          retry_after_seconds: retryAfter,
        },
      });
    }
  };
}
