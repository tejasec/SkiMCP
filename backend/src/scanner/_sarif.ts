import fs from 'node:fs';
import path from 'node:path';
import type { ScanReport, Severity } from './types';

export type SarifLevel = 'error' | 'warning' | 'note';

export interface SarifLog {
  $schema: string;
  version: '2.1.0';
  runs: Array<{
    tool: {
      driver: {
        name: string;
        informationUri: string;
        version: string;
        rules: Array<{
          id: string;
          name: string;
          shortDescription: { text: string };
          fullDescription: { text: string };
          help: { text: string };
          defaultConfiguration: { level: SarifLevel };
        }>;
      };
    };
    results: Array<{
      ruleId: string;
      level: SarifLevel;
      message: { text: string };
      locations: Array<{
        physicalLocation: {
          artifactLocation: {
            uri: string;
          };
        };
      }>;
    }>;
  }>;
}

function getPackageVersion(): string {
  const candidates = [
    path.resolve(__dirname, '../../../package.json'),
    path.resolve(__dirname, '../../package.json'),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        const pkg = JSON.parse(fs.readFileSync(candidate, 'utf-8'));
        if (typeof pkg.version === 'string' && pkg.version.trim()) {
          return pkg.version.trim();
        }
      }
    } catch {
      // Ignore and try next candidate
    }
  }
  return '0.1.0';
}

export function mapSeverityToSarifLevel(severity: Severity | 'info'): SarifLevel {
  if (severity === 'critical' || severity === 'high') return 'error';
  if (severity === 'medium') return 'warning';
  return 'note';
}

function normalizeArtifactUri(target: string): string {
  if (target.startsWith('http://') || target.startsWith('https://')) {
    return target;
  }
  const resolved = path.resolve(process.cwd(), target);
  const rel = path.relative(process.cwd(), resolved).replace(/\\/g, '/');
  return rel || target;
}

/**
 * Format a SkiMCP ScanReport into a SARIF v2.1.0 document for GitHub Code Scanning.
 */
export function formatSarifReport(report: ScanReport, target: string): SarifLog {
  const artifactUri = normalizeArtifactUri(target);
  const ruleMap = new Map<
    string,
    {
      id: string;
      name: string;
      shortDescription: { text: string };
      fullDescription: { text: string };
      help: { text: string };
      defaultConfiguration: { level: SarifLevel };
    }
  >();

  for (const f of report.findings) {
    if (!ruleMap.has(f.ruleId)) {
      ruleMap.set(f.ruleId, {
        id: f.ruleId,
        name: f.title,
        shortDescription: { text: f.title },
        fullDescription: { text: f.description },
        help: { text: f.remediation },
        defaultConfiguration: { level: mapSeverityToSarifLevel(f.severity) },
      });
    }
  }

  const results = report.findings.map((f) => ({
    ruleId: f.ruleId,
    level: mapSeverityToSarifLevel(f.severity),
    message: {
      text: `[${f.toolName}] ${f.title}: ${f.description} Evidence: ${f.evidence}`,
    },
    locations: [
      {
        physicalLocation: {
          artifactLocation: {
            uri: artifactUri,
          },
        },
      },
    ],
  }));

  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'skimcp',
            informationUri: 'https://github.com/tejasec/SkiMCP',
            version: getPackageVersion(),
            rules: Array.from(ruleMap.values()),
          },
        },
        results,
      },
    ],
  };
}
