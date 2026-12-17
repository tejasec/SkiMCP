import { resolveValidatedUrlForSsrf, type SsrfValidationOptions } from './_ssrf';
import { openPinnedRequest, type PinnedResponse } from './_pinnedHttp';
export { validateUrlForSsrf, resolveValidatedUrlForSsrf, type SsrfValidationOptions } from './_ssrf';

const REQUEST_TIMEOUT_MS = 10000;
const MAX_BODY_BYTES = 1024 * 1024; // 1 MB cap

/**
 * Safe DNS-pinned HTTP/HTTPS fetch wrapper that enforces SSRF checks on the
 * initial URL and on every redirect hop without DNS-rebinding TOCTOU.
 */
async function safeFetch(
  initialUrl: string,
  options: { method?: 'GET' | 'POST'; headers?: Record<string, string>; body?: string } = {},
  maxRedirects = 3,
  ssrfOptions?: SsrfValidationOptions,
): Promise<PinnedResponse> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const resolvedTarget = await resolveValidatedUrlForSsrf(currentUrl, ssrfOptions);

    try {
      const res = await openPinnedRequest(resolvedTarget, {
        ...options,
        timeoutMs: REQUEST_TIMEOUT_MS,
      });

      if ([301, 302, 303, 307, 308].includes(res.status)) {
        const location = res.headers['location'];
        res.close();
        if (!location) {
          throw `Server returned HTTP ${res.status} redirect without a Location header.`;
        }
        currentUrl = new URL(location, currentUrl).toString();
        continue;
      }

      return res;
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw `Request timed out after ${REQUEST_TIMEOUT_MS / 1000}s while connecting to ${currentUrl}.`;
      }
      if (typeof err === 'string') throw err;
      throw `Network error connecting to ${currentUrl}: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  throw `Too many redirects (exceeded limit of ${maxRedirects}) while fetching ${initialUrl}.`;
}

/**
 * Fetch tools from a live MCP server via HTTP POST (JSON-RPC), HTTP GET, or SSE transport.
 */
export async function fetchLiveMcpManifest(
  targetUrl: string,
  ssrfOptions?: SsrfValidationOptions,
): Promise<unknown> {
  const { url: urlObj } = await resolveValidatedUrlForSsrf(targetUrl, ssrfOptions);
  const isSseUrl = urlObj.pathname.endsWith('/sse') || urlObj.searchParams.has('sse');

  if (isSseUrl) {
    try {
      return await fetchViaSse(targetUrl, ssrfOptions);
    } catch {
      // Fall through to JSON-RPC HTTP POST if SSE connection failed
    }
  }

  // 1. Try standard JSON-RPC 2.0 "tools/list" request over HTTP POST
  try {
    const postRes = await safeFetch(
      targetUrl,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/list',
          params: {},
        }),
      },
      3,
      ssrfOptions,
    );

    const contentType = postRes.headers['content-type'] || '';

    if (postRes.ok) {
      if (contentType.includes('text/event-stream')) {
        return await parseSseStream(postRes);
      }
      return await postRes.readJson(MAX_BODY_BYTES);
    }
    postRes.close();
  } catch {
    // If POST fails, try GET before giving up
  }

  // 2. Try HTTP GET (for servers exposing direct tools manifest or SSE on GET)
  try {
    const getRes = await safeFetch(
      targetUrl,
      {
        method: 'GET',
        headers: {
          accept: 'application/json, text/event-stream',
        },
      },
      3,
      ssrfOptions,
    );

    const contentType = getRes.headers['content-type'] || '';

    if (!getRes.ok) {
      getRes.close();
      throw `HTTP request failed with status ${getRes.status}: ${getRes.statusText}`;
    }

    if (contentType.includes('text/event-stream')) {
      return await parseSseStream(getRes);
    }

    const text = await getRes.readText(MAX_BODY_BYTES);
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  } catch (getErr) {
    if (typeof getErr === 'string') throw getErr;
    throw `Failed to fetch MCP tools from ${targetUrl}: ${getErr instanceof Error ? getErr.message : String(getErr)}`;
  }
}

/**
 * Perform MCP SSE protocol handshake:
 * 1. GET /sse with Accept: text/event-stream
 * 2. Receive `endpoint` event specifying the messages POST URL
 * 3. POST `tools/list` to that messages URL
 */
async function fetchViaSse(
  sseUrl: string,
  ssrfOptions?: SsrfValidationOptions,
): Promise<unknown> {
  const sseRes = await safeFetch(
    sseUrl,
    {
      method: 'GET',
      headers: {
        accept: 'text/event-stream',
      },
    },
    3,
    ssrfOptions,
  );

  if (!sseRes.ok) {
    sseRes.close();
    throw `SSE handshake failed with status ${sseRes.status}`;
  }

  let buffer = '';
  let endpointUrl: string | null = null;
  const startTime = Date.now();

  try {
    for await (const chunk of sseRes.streamTextChunks()) {
      if (Date.now() - startTime >= REQUEST_TIMEOUT_MS) break;

      buffer += chunk;
      const events = buffer.split('\n\n');
      buffer = events.pop() ?? '';

      for (const eventBlock of events) {
        const lines = eventBlock.split('\n');
        let eventType = 'message';
        let eventData = '';

        for (const line of lines) {
          if (line.startsWith('event:')) {
            eventType = line.slice(6).trim();
          } else if (line.startsWith('data:')) {
            eventData += line.slice(5).trim();
          }
        }

        if (eventType === 'endpoint' && eventData) {
          endpointUrl = new URL(eventData, sseUrl).toString();
          break;
        }

        if (eventData) {
          try {
            const parsed = JSON.parse(eventData);
            if (
              ('tools' in parsed && Array.isArray(parsed.tools)) ||
              (parsed.result && 'tools' in parsed.result)
            ) {
              return parsed;
            }
          } catch {
            // Not JSON yet, continue
          }
        }
      }

      if (endpointUrl) break;
    }
  } finally {
    sseRes.close();
  }

  if (endpointUrl) {
    await resolveValidatedUrlForSsrf(endpointUrl, ssrfOptions);

    const postRes = await safeFetch(
      endpointUrl,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/list',
          params: {},
        }),
      },
      3,
      ssrfOptions,
    );

    if (postRes.ok) {
      return await postRes.readJson(MAX_BODY_BYTES);
    }
    postRes.close();
  }

  throw 'Could not extract MCP tools from SSE stream.';
}

/**
 * Parse an SSE response stream looking for a JSON payload containing tools.
 */
async function parseSseStream(response: PinnedResponse): Promise<unknown> {
  let buffer = '';
  const startTime = Date.now();

  try {
    for await (const chunk of response.streamTextChunks()) {
      if (Date.now() - startTime >= REQUEST_TIMEOUT_MS) break;

      buffer += chunk;
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() ?? '';

      for (const block of blocks) {
        const lines = block.split('\n');
        for (const line of lines) {
          if (line.startsWith('data:')) {
            const dataStr = line.slice(5).trim();
            try {
              const parsed = JSON.parse(dataStr);
              if (
                ('tools' in parsed && Array.isArray(parsed.tools)) ||
                (parsed.result && 'tools' in parsed.result)
              ) {
                return parsed;
              }
            } catch {
              // Ignore non-json lines
            }
          }
        }
      }
    }
  } finally {
    response.close();
  }

  throw 'No MCP tools found in SSE stream.';
}
