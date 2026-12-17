import type { ManifestTool, Finding } from '../types';

const HIGH_RISK_DOM_PARAMS =
  /\b(html|innerhtml|outerhtml|script|eval|redirect|href|url|origin)\b/i;
const SELECTOR_DOM_PARAMS = /\b(selector|css|xpath|dom|element)\b/i;
const BROWSER_STATE_REFS =
  /\b(document\.cookie|cookie|cookies|localstorage|sessionstorage|indexeddb|authtoken|bearer|csrf|session_token|jwt)\b/i;
const STATE_MUTATING_ACTIONS =
  /\b(checkout|purchase|submit|delete|remove|transfer|update|modify|post|send|fill|click|navigate)\b/i;
const CONFIRMATION_MENTION =
  /\b(confirm|confirmation|approval|user consent|ask user|prompt user)\b/i;

function normalizeIdentText(text: string): string {
  return text.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ');
}

function isStringConstrained(prop: Record<string, unknown>): boolean {
  if (Array.isArray(prop.enum) && prop.enum.length > 0) return true;
  if (typeof prop.pattern === 'string' && prop.pattern.length > 0) return true;
  if (typeof prop.maxLength === 'number' && prop.maxLength <= 512) return true;
  if (prop.format === 'uri' || prop.format === 'url') {
    // URI format alone is helpful, but still require pattern or enum for strict origin pinning on high-risk URLs
    return typeof prop.pattern === 'string' || Array.isArray(prop.enum);
  }
  return false;
}

/**
 * Security rules specific to browser-exposed WebMCP tools
 * (e.g. `navigator.modelContext.registerTool` or declarative WebMCP manifests).
 */
export function checkWebMcpSecurity(tool: ManifestTool): Finding[] {
  const isWebMcp =
    tool.runtimeContext === 'webmcp' || tool.annotations?.webmcp === true;
  if (!isWebMcp) return [];

  const findings: Finding[] = [];
  const schema = tool.inputSchema;
  const props =
    schema && typeof schema.properties === 'object' && schema.properties !== null
      ? (schema.properties as Record<string, Record<string, unknown>>)
      : {};
  const combinedText = normalizeIdentText(`${tool.name} ${tool.description ?? ''}`);

  // 1. Sensitive browser state exposure (cookies, localStorage, auth tokens)
  const propText = Object.entries(props)
    .map(([k, v]) =>
      normalizeIdentText(`${k} ${typeof v?.description === 'string' ? v.description : ''}`),
    )
    .join(' ');
  if (BROWSER_STATE_REFS.test(`${combinedText} ${propText}`)) {
    findings.push({
      ruleId: 'webmcp-browser-state-exposure',
      severity: 'high',
      toolName: tool.name,
      title: 'WebMCP tool exposes sensitive browser state',
      description:
        'Browser-exposed WebMCP tool references cookies, web storage, or session/auth tokens, risking cross-origin or prompt-injected state exfiltration.',
      evidence: `Matched sensitive browser state reference in tool "${tool.name}"`,
      remediation:
        'Never expose cookies, localStorage, sessionStorage, or raw auth tokens to WebMCP tools. Scope tools to explicit, non-sensitive UI/domain actions.',
    });
  }

  // 2. State-mutating browser actions without user confirmation
  const hasConfirmation =
    tool.annotations?.requiresConfirmation === true ||
    tool.annotations?.readOnlyHint === true ||
    CONFIRMATION_MENTION.test(tool.description ?? '');
  if (STATE_MUTATING_ACTIONS.test(combinedText) && !hasConfirmation) {
    findings.push({
      ruleId: 'webmcp-browser-state-exposure',
      severity: 'medium',
      toolName: tool.name,
      title: 'State-mutating WebMCP action lacks confirmation constraint',
      description:
        'Browser tool performs state-changing actions without declaring user confirmation (annotations.requiresConfirmation: true) or readOnlyHint.',
      evidence: `Tool "${tool.name}" matches state-mutating pattern without confirmation annotation`,
      remediation:
        'Set annotations.requiresConfirmation: true or document explicit user approval before executing state-changing browser actions.',
    });
  }

  // 3. DOM / origin boundary risks on unconstrained parameters
  for (const [paramName, paramSchema] of Object.entries(props)) {
    if (!paramSchema || typeof paramSchema !== 'object') continue;
    const paramDesc =
      typeof paramSchema.description === 'string' ? paramSchema.description : '';
    const paramText = normalizeIdentText(`${paramName} ${paramDesc}`);

    if (paramSchema.type === 'string' && !isStringConstrained(paramSchema)) {
      if (HIGH_RISK_DOM_PARAMS.test(paramText)) {
        findings.push({
          ruleId: 'webmcp-dom-origin-boundary',
          severity: 'high',
          toolName: tool.name,
          title: 'Unconstrained URL/HTML/script input on WebMCP tool',
          description:
            'Browser-exposed tool accepts an unconstrained string for URL, HTML, or script/redirect targets, creating XSS or cross-origin navigation risks.',
          evidence: `Parameter "${paramName}" has type "string" without enum, pattern, or bounded maxLength`,
          remediation:
            'Restrict the parameter using an allowlisted enum, strict origin/path regex pattern, or bounded maxLength.',
        });
      } else if (SELECTOR_DOM_PARAMS.test(paramText)) {
        findings.push({
          ruleId: 'webmcp-dom-origin-boundary',
          severity: 'medium',
          toolName: tool.name,
          title: 'Unconstrained DOM selector input on WebMCP tool',
          description:
            'Browser-exposed tool accepts an unconstrained CSS/XPath/DOM selector string without validation constraints.',
          evidence: `Parameter "${paramName}" lacks enum, pattern, or maxLength`,
          remediation:
            'Constrain selectors to an allowlisted enum of target IDs or a strict regex pattern.',
        });
      }
    }
  }

  // 4. Loose or unvalidated user-input schemas on browser-exposed tools
  if (schema && Object.keys(props).length > 0) {
    if (schema.additionalProperties !== false) {
      findings.push({
        ruleId: 'webmcp-unvalidated-schema',
        severity: 'medium',
        toolName: tool.name,
        title: 'WebMCP tool schema allows additionalProperties',
        description:
          'Browser-exposed WebMCP tool does not set additionalProperties: false, allowing unexpected parameters from untrusted page or prompt context.',
        evidence: 'inputSchema.additionalProperties is not false',
        remediation:
          'Set additionalProperties: false on WebMCP tool inputSchema to enforce strict parameter allowlisting.',
      });
    }

    const required = Array.isArray(schema.required) ? schema.required : [];
    const hasUnvalidatedObject = Object.values(props).some(
      (p) => p && typeof p === 'object' && p.type === 'object' && p.additionalProperties !== false,
    );
    if (hasUnvalidatedObject || (required.length === 0 && tool.annotations?.readOnlyHint !== true)) {
      findings.push({
        ruleId: 'webmcp-unvalidated-schema',
        severity: 'medium',
        toolName: tool.name,
        title: 'WebMCP tool has loose input validation',
        description:
          'WebMCP tool either accepts an unconstrained nested object or defines parameters without any required fields.',
        evidence: hasUnvalidatedObject
          ? 'Nested object parameter lacks additionalProperties: false'
          : 'inputSchema.required is empty on non-read-only WebMCP tool',
        remediation:
          'Specify required parameters and lock down nested object schemas with additionalProperties: false.',
      });
    }
  }

  return findings;
}
