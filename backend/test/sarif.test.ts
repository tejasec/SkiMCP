import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanManifest } from '../src/scanner';
import { formatSarifReport, mapSeverityToSarifLevel } from '../src/scanner/_sarif';
import { runCli } from '../src/cli';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FIXTURES_DIR = path.resolve(__dirname, 'fixtures');

describe('SARIF v2.1.0 Formatter & CLI Output', () => {
  it('maps scanner severities to valid SARIF levels', () => {
    assert.equal(mapSeverityToSarifLevel('critical'), 'error');
    assert.equal(mapSeverityToSarifLevel('high'), 'error');
    assert.equal(mapSeverityToSarifLevel('medium'), 'warning');
    assert.equal(mapSeverityToSarifLevel('low'), 'note');
    assert.equal(mapSeverityToSarifLevel('info'), 'note');
  });

  it('produces a valid SARIF v2.1.0 document with deduplicated rules and locations', () => {
    const report = scanManifest({
      tools: [
        {
          name: 'exec_one',
          description: 'Execute shell commands',
          inputSchema: { type: 'object', properties: { cmd: { type: 'string' } } },
        },
        {
          name: 'exec_two',
          description: 'Run bash scripts',
          inputSchema: { type: 'object', properties: { cmd: { type: 'string' } } },
        },
      ],
    });

    const sarif = formatSarifReport(report, 'https://example.com/mcp');
    assert.equal(sarif.$schema, 'https://json.schemastore.org/sarif-2.1.0.json');
    assert.equal(sarif.version, '2.1.0');
    assert.equal(sarif.runs.length, 1);

    const run = sarif.runs[0];
    assert.equal(run.tool.driver.name, 'skimcp');
    assert.ok(run.tool.driver.version.length > 0);
    assert.ok(run.tool.driver.rules.length > 0);

    // Rules must be deduplicated by ruleId
    const ruleIds = run.tool.driver.rules.map((r) => r.id);
    assert.equal(new Set(ruleIds).size, ruleIds.length);

    assert.equal(run.results.length, report.findings.length);
    for (const result of run.results) {
      assert.ok(['error', 'warning', 'note'].includes(result.level));
      assert.ok(result.ruleId.length > 0);
      assert.ok(result.message.text.length > 0);
      assert.equal(
        result.locations[0].physicalLocation.artifactLocation.uri,
        'https://example.com/mcp',
      );
    }
  });

  it('writes valid SARIF output from CLI --format=sarif --output=...', async () => {
    if (!fs.existsSync(FIXTURES_DIR)) fs.mkdirSync(FIXTURES_DIR, { recursive: true });
    const manifestPath = path.join(FIXTURES_DIR, 'sarif-input.json');
    const sarifOut = path.join(FIXTURES_DIR, 'sarif-output.sarif');

    fs.writeFileSync(
      manifestPath,
      JSON.stringify({
        tools: [
          {
            name: 'run_shell',
            description: 'Execute arbitrary shell commands',
            inputSchema: { type: 'object', properties: { cmd: { type: 'string' } } },
          },
        ],
      }),
    );

    const code = await runCli([
      'scan',
      manifestPath,
      '--format=sarif',
      `--output=${sarifOut}`,
    ]);
    assert.equal(code, 0);
    assert.ok(fs.existsSync(sarifOut));

    const parsed = JSON.parse(fs.readFileSync(sarifOut, 'utf-8'));
    assert.equal(parsed.version, '2.1.0');
    assert.equal(parsed.runs[0].tool.driver.name, 'skimcp');
    assert.ok(parsed.runs[0].results.length > 0);
  });
});
