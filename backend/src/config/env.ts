import 'dotenv/config';

function parsePositiveInt(raw: string | undefined, fallback: number, name: string): number {
  const value = raw ?? String(fallback);
  const parsed = Number.parseInt(value, 10);
  if (Number.isNaN(parsed) || parsed <= 0) {
    throw new Error(`Invalid ${name} value: ${value}`);
  }
  return parsed;
}

const port = parsePositiveInt(process.env.PORT, 8080, 'PORT');
const databaseUrl = process.env.DATABASE_URL ?? '';
const redisUrl = process.env.REDIS_URL ?? '';
const explicitStateless = process.env.STATELESS;

// Explicit STATELESS=true always forces stateless mode; otherwise default to stateless when DATABASE_URL is absent
const stateless =
  explicitStateless === 'true'
    ? true
    : explicitStateless === 'false'
      ? false
      : !databaseUrl;

export const env = {
  version: '0.1.0',
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port,
  frontendDist: process.env.FRONTEND_DIST ?? '',
  stateless,
  databaseUrl,
  redisUrl,
  corsOrigin: process.env.CORS_ORIGIN ?? '',
  rateLimitWindowMs: parsePositiveInt(
    process.env.RATE_LIMIT_WINDOW_MS,
    60_000,
    'RATE_LIMIT_WINDOW_MS',
  ),
  rateLimitScanUrlMax: parsePositiveInt(
    process.env.RATE_LIMIT_SCAN_URL_MAX,
    20,
    'RATE_LIMIT_SCAN_URL_MAX',
  ),
  rateLimitApiMax: parsePositiveInt(
    process.env.RATE_LIMIT_API_MAX,
    120,
    'RATE_LIMIT_API_MAX',
  ),
  logLevel:
    process.env.LOG_LEVEL ??
    (process.env.NODE_ENV === 'test' ? 'silent' : 'info'),
} as const;
