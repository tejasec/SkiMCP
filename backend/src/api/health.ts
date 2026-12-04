import type { Request, Response } from 'express';
import { env } from '../config/env';

export function healthHandler(_req: Request, res: Response) {
  res.json({
    ok: true,
    service: 'skimcp',
    version: env.version,
    mode: env.stateless ? 'stateless' : 'persistent',
    timestamp: new Date().toISOString(),
  });
}

export function readyHandler(_req: Request, res: Response) {
  const mode = env.stateless ? 'stateless' : 'persistent';

  if (env.stateless) {
    res.json({
      ready: true,
      mode,
      checks: {
        scanner: 'ok',
        database: 'disabled_stateless',
        redis: 'disabled_stateless',
      },
      timestamp: new Date().toISOString(),
    });
    return;
  }

  const dbConfigured = Boolean(env.databaseUrl);
  const redisConfigured = Boolean(env.redisUrl);
  const ready = dbConfigured && redisConfigured;

  res.status(ready ? 200 : 503).json({
    ready,
    mode,
    checks: {
      scanner: 'ok',
      database: dbConfigured ? 'configured' : 'missing',
      redis: redisConfigured ? 'configured' : 'missing',
    },
    timestamp: new Date().toISOString(),
  });
}
