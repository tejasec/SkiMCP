import http from 'node:http';
import https from 'node:https';
import type { LookupFunction } from 'node:net';
import type { ResolvedSafeTarget } from './_ssrf';

export interface PinnedRequestOptions {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}

export interface PinnedResponse {
  status: number;
  statusText: string;
  ok: boolean;
  headers: Record<string, string>;
  readText: (maxBytes?: number) => Promise<string>;
  readJson: <T = unknown>(maxBytes?: number) => Promise<T>;
  streamTextChunks: () => AsyncIterable<string>;
  close: () => void;
}

function createPinnedLookup(target: ResolvedSafeTarget): LookupFunction {
  return (_hostname, options, callback) => {
    if (options && options.all) {
      callback(null, [{ address: target.address, family: target.family }]);
      return;
    }
    callback(null, target.address, target.family);
  };
}

function normalizeHeaders(raw: http.IncomingHttpHeaders): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string') {
      out[k.toLowerCase()] = v;
    } else if (Array.isArray(v)) {
      out[k.toLowerCase()] = v.join(', ');
    }
  }
  return out;
}

/**
 * Opens an HTTP/HTTPS request whose socket connection is pinned strictly to the
 * SSRF-validated IP address, closing the DNS-rebinding TOCTOU window.
 * Redirects are never followed automatically so callers can re-validate each hop.
 */
export function openPinnedRequest(
  target: ResolvedSafeTarget,
  options: PinnedRequestOptions = {},
): Promise<PinnedResponse> {
  const { method = 'GET', headers = {}, body, timeoutMs = 10000 } = options;
  const isHttps = target.url.protocol === 'https:';
  const transport = isHttps ? https : http;

  return new Promise((resolve, reject) => {
    let settled = false;
    let timedOut = false;

    const reqHeaders: Record<string, string> = {
      ...headers,
    };
    if (body !== undefined && reqHeaders['content-length'] === undefined) {
      reqHeaders['content-length'] = String(Buffer.byteLength(body, 'utf8'));
    }

    const requestOptions: https.RequestOptions = {
      protocol: target.url.protocol,
      hostname: target.url.hostname,
      port: target.url.port ? Number(target.url.port) : isHttps ? 443 : 80,
      path: `${target.url.pathname}${target.url.search}`,
      method,
      headers: reqHeaders,
      lookup: createPinnedLookup(target),
      ...(isHttps ? { servername: target.url.hostname } : {}),
    };

    const req = transport.request(requestOptions, (res) => {
      if (settled) {
        res.resume();
        return;
      }
      settled = true;

      const status = res.statusCode ?? 0;
      const statusText = res.statusMessage ?? '';
      const respHeaders = normalizeHeaders(res.headers);

      const close = () => {
        clearTimeout(timer);
        if (!res.destroyed) res.destroy();
        if (!req.destroyed) req.destroy();
      };

      const readText = (maxBytes = 1024 * 1024): Promise<string> =>
        new Promise((resolveBody, rejectBody) => {
          const contentLenHeader = respHeaders['content-length'];
          if (contentLenHeader) {
            const declared = Number.parseInt(contentLenHeader, 10);
            if (!Number.isNaN(declared) && declared > maxBytes) {
              close();
              rejectBody(
                `Response exceeded maximum permitted size of ${Math.round(maxBytes / (1024 * 1024))}MB (${declared} bytes).`,
              );
              return;
            }
          }

          const chunks: Buffer[] = [];
          let totalBytes = 0;
          let bodySettled = false;

          res.on('data', (chunk: Buffer | string) => {
            if (bodySettled) return;
            const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
            totalBytes += buf.length;
            if (totalBytes > maxBytes) {
              bodySettled = true;
              close();
              rejectBody(
                `Response exceeded maximum permitted size of ${Math.round(maxBytes / (1024 * 1024))}MB (${totalBytes} bytes).`,
              );
              return;
            }
            chunks.push(buf);
          });

          res.on('end', () => {
            if (bodySettled) return;
            bodySettled = true;
            clearTimeout(timer);
            resolveBody(Buffer.concat(chunks).toString('utf8'));
          });

          res.on('error', (err) => {
            if (bodySettled) return;
            bodySettled = true;
            clearTimeout(timer);
            rejectBody(err);
          });
        });

      const readJson = async <T = unknown>(maxBytes = 1024 * 1024): Promise<T> => {
        const text = await readText(maxBytes);
        return JSON.parse(text) as T;
      };

      async function* streamTextChunks(): AsyncIterable<string> {
        const decoder = new TextDecoder();
        try {
          for await (const chunk of res) {
            const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : (chunk as Buffer);
            yield decoder.decode(buf, { stream: true });
          }
          const trailing = decoder.decode();
          if (trailing) yield trailing;
        } finally {
          close();
        }
      }

      resolve({
        status,
        statusText,
        ok: status >= 200 && status < 300,
        headers: respHeaders,
        readText,
        readJson,
        streamTextChunks,
        close,
      });
    });

    const timer = setTimeout(() => {
      timedOut = true;
      const err = new Error(`Request aborted due to timeout after ${timeoutMs}ms`);
      err.name = 'AbortError';
      req.destroy(err);
    }, timeoutMs);

    req.on('error', (err) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      if (timedOut) {
        const abortErr = new Error(`Request aborted due to timeout after ${timeoutMs}ms`);
        abortErr.name = 'AbortError';
        reject(abortErr);
        return;
      }
      reject(err);
    });

    if (body !== undefined) {
      req.write(body);
    }
    req.end();
  });
}
