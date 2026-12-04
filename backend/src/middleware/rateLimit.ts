import type { NextFunction, Request, Response } from 'express';

export interface RateLimiterOptions {
  windowMs: number;
  max: number;
  keyPrefix: string;
}

interface Bucket {
  count: number;
  resetAt: number;
}

/**
 * Lightweight fixed-window in-memory rate limiter for API routes (e.g. /api/scan-url).
 * Keeps zero external dependencies so stateless mode stays self-contained; Phase 1
 * can swap the backing store to Redis without changing route wiring.
 */
export function createRateLimiter(options: RateLimiterOptions) {
  const { windowMs, max, keyPrefix } = options;
  const buckets = new Map<string, Bucket>();

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();

    // Prune expired buckets opportunistically to keep memory bounded
    if (buckets.size > 1000) {
      for (const [k, b] of buckets.entries()) {
        if (b.resetAt <= now) buckets.delete(k);
      }
    }

    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${keyPrefix}:${clientIp}`;
    let bucket = buckets.get(key);

    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, max - bucket.count);
    const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));

    res.setHeader('x-ratelimit-limit', String(max));
    res.setHeader('x-ratelimit-remaining', String(remaining));

    if (bucket.count > max) {
      res.setHeader('retry-after', String(retryAfterSeconds));
      res.status(429).json({
        error: 'rate_limit_exceeded',
        message: `Rate limit exceeded for ${keyPrefix}. Try again in ${retryAfterSeconds}s.`,
        retryAfterSeconds,
      });
      return;
    }

    next();
  };
}
