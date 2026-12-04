import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';

/**
 * Attaches an X-Request-Id correlation header and logs structured JSON request events.
 */
export function requestContextMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const incomingId = req.headers['x-request-id'];
  const requestId =
    typeof incomingId === 'string' &&
    incomingId.trim().length > 0 &&
    incomingId.trim().length <= 128
      ? incomingId.trim()
      : crypto.randomUUID();

  res.setHeader('x-request-id', requestId);
  const start = process.hrtime.bigint();

  res.on('finish', () => {
    if (env.logLevel === 'silent') return;
    const durationMs = Number(process.hrtime.bigint() - start) / 1_000_000;
    const entry = {
      ts: new Date().toISOString(),
      level:
        res.statusCode >= 500
          ? 'error'
          : res.statusCode >= 400
            ? 'warn'
            : 'info',
      requestId,
      method: req.method,
      path: req.originalUrl || req.path,
      status: res.statusCode,
      durationMs: Math.round(durationMs * 100) / 100,
      mode: env.stateless ? 'stateless' : 'persistent',
    };
    console.log(JSON.stringify(entry));
  });

  next();
}

/**
 * Configurable CORS middleware for split Vercel frontend -> Fly.io API deployments.
 */
export function createCorsMiddleware(corsOriginConfig: string = env.corsOrigin) {
  const allowedOrigins = corsOriginConfig
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return (req: Request, res: Response, next: NextFunction) => {
    const reqOrigin = req.headers.origin;
    if (allowedOrigins.length > 0 && reqOrigin) {
      if (allowedOrigins.includes('*')) {
        res.setHeader('access-control-allow-origin', '*');
      } else if (allowedOrigins.includes(reqOrigin)) {
        res.setHeader('access-control-allow-origin', reqOrigin);
        res.setHeader('vary', 'Origin');
      }
      res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
      res.setHeader(
        'access-control-allow-headers',
        'Content-Type, Authorization, X-Request-Id',
      );
      res.setHeader(
        'access-control-expose-headers',
        'X-Request-Id, X-RateLimit-Limit, X-RateLimit-Remaining, Retry-After',
      );
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    next();
  };
}
