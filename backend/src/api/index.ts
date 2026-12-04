import type { Express } from 'express';
import { healthHandler, readyHandler } from './health';
import { scanHandler } from './scan';
import { scanUrlHandler } from './scanUrl';
import { diffHandler } from './diff';
import { hardenHandler } from './harden';
import { env } from '../config/env';
import { createRateLimiter } from '../middleware/rateLimit';

export interface RouteOptions {
  apiMax?: number;
  scanUrlMax?: number;
  windowMs?: number;
}

export function registerRoutes(app: Express, options: RouteOptions = {}) {
  const windowMs = options.windowMs ?? env.rateLimitWindowMs;
  const apiLimiter = createRateLimiter({
    windowMs,
    max: options.apiMax ?? env.rateLimitApiMax,
    keyPrefix: 'api',
  });
  const scanUrlLimiter = createRateLimiter({
    windowMs,
    max: options.scanUrlMax ?? env.rateLimitScanUrlMax,
    keyPrefix: 'scan-url',
  });

  app.get('/api/health', healthHandler);
  app.get('/api/ready', readyHandler);
  app.post('/api/scan', apiLimiter, scanHandler);
  app.post('/api/scan-url', apiLimiter, scanUrlLimiter, scanUrlHandler);
  app.post('/api/diff', apiLimiter, diffHandler);
  app.post('/api/harden', apiLimiter, hardenHandler);
}
