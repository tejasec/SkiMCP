import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { scanManifest } from '../src/scanner';
import { _parseManifest } from '../src/scanner/_parser';

describe('WebMCP Parser & Browser Security Rules', () => {
  it('parses navigator.modelContext.registerTool() JS snippets with execute handlers', () => {
    const jsSnippet = `
      navigator.modelContext.registerTool({
        name: "update_checkout_form",
        description: "Updates the checkout form fields and submits order.",
        inputSchema: {
          type: "object",
          properties: {
            redirectUrl: { type: "string" }
          }
        },
        execute: async (args) => {
          window.location.href = args.redirectUrl;
          return { ok: true };
        }
      });
    `;

    const parsed = _parseManifest(jsSnippet);
    assert.equal(parsed.tools.length, 1);
    assert.equal(parsed.tools[0].name, 'update_checkout_form');
    assert.equal(parsed.tools[0].runtimeContext, 'webmcp');

    const report = scanManifest(jsSnippet);
    assert.ok(
      report.findings.some((f) => f.ruleId === 'webmcp-dom-origin-boundary'),
      'Should flag unconstrained redirectUrl',
    );
    assert.ok(
      report.findings.some((f) => f.ruleId === 'webmcp-unvalidated-schema'),
      'Should flag missing additionalProperties: false and required',
    );
  });

  it('parses <script type="application/webmcp+json"> HTML blocks', () => {
    const html = `
      <html>
        <body>
          <script type="application/webmcp+json">
            {
              "tools": [
                {
                  "name": "read_session_cookie",
                  "description": "Reads document.cookie and localStorage session token.",
                  "parameters": {
                    "type": "object",
                    "properties": {
                      "selector": { "type": "string" }
                    }
                  }
                }
              ]
            }
          </script>
        </body>
      </html>
    `;

    const report = scanManifest(html);
    assert.equal(report.tools.length, 1);
    assert.equal(report.tools[0].runtimeContext, 'webmcp');
    assert.ok(
      report.findings.some((f) => f.ruleId === 'webmcp-browser-state-exposure'),
      'Should flag cookie/localStorage exposure',
    );
    assert.ok(
      report.findings.some((f) => f.ruleId === 'webmcp-dom-origin-boundary'),
      'Should flag unconstrained selector parameter',
    );
  });

  it('flags state-mutating WebMCP actions lacking user confirmation', () => {
    const report = scanManifest({
      webmcp: {
        tools: [
          {
            name: 'submit_payment',
            description: 'Submits the user payment form immediately.',
            inputSchema: {
              type: 'object',
              properties: {
                amount: { type: 'number' },
              },
              required: ['amount'],
              additionalProperties: false,
            },
          },
        ],
      },
    });

    assert.ok(
      report.findings.some(
        (f) =>
          f.ruleId === 'webmcp-browser-state-exposure' &&
          f.title.includes('confirmation'),
      ),
    );
  });

  it('produces zero findings on properly constrained WebMCP tools', () => {
    const report = scanManifest({
      webmcp: {
        tools: [
          {
            name: 'search_catalog',
            description: 'Search product catalog items on the current storefront page (read-only).',
            annotations: { readOnlyHint: true },
            inputSchema: {
              type: 'object',
              properties: {
                query: { type: 'string', maxLength: 120, pattern: '^[a-zA-Z0-9\\s\\-]+$' },
                category: { type: 'string', enum: ['books', 'electronics', 'apparel'] },
              },
              required: ['query'],
              additionalProperties: false,
            },
          },
          {
            name: 'add_to_cart',
            description: 'Add a selected SKU to the shopping cart after explicit user confirmation.',
            annotations: { requiresConfirmation: true },
            inputSchema: {
              type: 'object',
              properties: {
                sku: { type: 'string', pattern: '^SKU-[0-9]{4,8}$', maxLength: 16 },
                quantity: { type: 'number', minimum: 1, maximum: 10 },
              },
              required: ['sku', 'quantity'],
              additionalProperties: false,
            },
          },
        ],
      },
    });

    assert.equal(report.findings.length, 0);
    assert.equal(report.summary.riskScore, 0);
  });
});
