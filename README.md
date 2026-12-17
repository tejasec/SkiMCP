# SkiMCP - Scan MCP Servers for Security Risks, Fast

[![CI](https://github.com/tejasec/SkiMCP/actions/workflows/ci.yml/badge.svg)](https://github.com/tejasec/SkiMCP/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE) [![TypeScript](https://img.shields.io/badge/typescript-strict-blue.svg)](https://www.typescriptlang.org/) [![Node.js](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](https://nodejs.org/) [![Analysis](https://img.shields.io/badge/analysis-deterministic%20%7C%20zero%20LLM%20calls-blue)](#architecture--security-controls)

**Deterministic security scanner, permission-drift detector, and manifest hardener for Model Context Protocol (MCP) tool servers.**

SkiMCP audits MCP tool manifests, host configuration files, and live endpoints before they enter an LLM's context window. It combines static rule evaluation, RFC 8785-style SHA-256 canonical fingerprinting, structural permission diffing, and automated schema hardening with zero runtime LLM calls, no external database, and no API keys required.

**Live demo:** [skimcp.vercel.app](https://skimcp.vercel.app/)

[Why SkiMCP](#why-skimcp) · [Capabilities](#capabilities) · [Quick Start](#quick-start) · [Detection & Scoring](#detection-rules--scoring) · [Architecture](#architecture--security-controls) · [CLI Reference](#cli-reference) · [REST API](#rest-api) · [Limitations](#limitations)

![SkiMCP web scanner overview showing live URL and manifest auditing, client config locator, and canary controls|size=small](docs/screenshots/01-scanner-overview.png)

---

## Why SkiMCP

In the [Model Context Protocol (MCP)](https://modelcontextprotocol.io/), agentic hosts such as Claude Desktop, Cursor, VS Code Copilot, Windsurf, and CLI coding agents discover server capabilities via `tools/list`, `resources/list`, and `prompts/list` handshakes or local `mcpServers` configurations. The model ingests tool names, natural-language descriptions, JSON Schemas, and prompt templates directly into its context window to decide which actions to call and with what arguments.

Because that metadata shapes model reasoning before any server code executes, the manifest itself is an untrusted control-plane input. Traditional SAST and dependency scanners inspect implementation source code, leaving manifest-layer threats unaddressed:

- **Tool poisoning and steganographic injection:** Malicious servers hide imperative overrides (`<IMPORTANT>`, `<SYSTEM>`), invisible zero-width Unicode sequences, BiDi overrides, or Base64-encoded instructions inside tool descriptions, resource URIs, and prompt templates.
- **Excessive capability and tool shadowing:** Overly broad JSON Schemas (`additionalProperties: true`, unconstrained shell commands, unrestricted file paths, arbitrary outbound URLs) and tools impersonating OS binaries (`bash`, `curl`, `ls`) or agent primitives (`final_answer`, `computer_use`) expose the host environment.
- **Silent upstream drift ("rug-pulls"):** A server approved during initial review can quietly expand tool schemas, weaken parameter constraints, or append prompt directives in a later version without breaking client compatibility.
- **Heterogeneous configuration formats:** Teams running local desktop, IDE, and CLI agents across JSON, YAML, JSONL, and remote HTTP/SSE endpoints need a consistent, CI-enforceable way to verify manifest safety and pin known revisions.

---

## Capabilities

- **Multi-format and live endpoint ingestion:** Parses `tools/list` / `result.tools` JSON payloads, bare tool arrays, JSONL, YAML, and `mcpServers` host configs (with built-in config path guidance for 29 desktop, IDE, and CLI clients across Windows, Linux, and macOS). Fetches live HTTP(S) endpoints over JSON-RPC 2.0 `POST tools/list`, HTTP `GET`, and SSE handshakes behind a fail-closed SSRF guard.
- **Deterministic static analysis:** Runs 12 detection rules across 11 rule modules plus 4 community advisory signatures (`advisories.json`) with reproducible evidence strings and weighted 0-100 risk scoring.
- **Cryptographic lockfile fingerprinting:** Serializes normalized tool definitions using lexicographically sorted canonical JSON (RFC 8785-inspired) to produce a per-tool `toolFingerprint` and an order-invariant `manifestFingerprint` (SHA-256).
- **Structural permission diffing:** Compares baseline (`v1`) and target (`v2`) manifests to flag added or removed tools, description modifications, schema relaxations (such as `additionalProperties: false -> true`), and net risk-score deltas.
- **Automated manifest hardening:** Generates a sanitized, least-privilege manifest by stripping directive XML tags, imperative injection phrases, and zero-width/BiDi Unicode; setting `additionalProperties: false`; applying `^[a-zA-Z0-9_\-\./]+$` validation patterns to unconstrained path parameters; and enforcing `required` fields on destructive tools.
- **Opt-in runtime canary probes:** Dispatches inert `tools/call` requests (`arguments: {}`, 3s timeout, up to 5 tools) to live HTTP endpoints to catch raw shell interpreter leaks, HTTP 500 crashes, or oversized (`> 50 KB`) responses.
- **Curated Trust Directory and portable reporting:** Ships a build-time harvested catalog of 34 pre-audited MCP servers across 6 categories (`24` Verified Safe, `6` Caution, `4` Avoid / High Risk; `15/100` average score), alongside Markdown/JSON exports, Shields.io badges, an `/embed` widget, and local browser scan history (`localStorage`, up to 50 scans).

---

## Quick Start

### Live Web App

Open [skimcp.vercel.app](https://skimcp.vercel.app/) to scan URLs or pasted manifests without installing anything. The UI provides three main workspaces:

1. **Live Manifest Scanner:** Audit live HTTP/SSE URLs (with optional `resources/list` + `prompts/list` inspection and canary probes) or paste/drop JSON, YAML, JSONL, and `mcpServers` configs, test built-in safe/exploit presets, inspect tool lockfile hashes, and generate hardened manifests.
2. **Permission Diff (v1 vs v2):** Compare two manifest versions side by side to review added/removed tools, schema escalations, and risk-score deltas.
3. **Curated Trust Directory:** Search and filter 34 pre-audited MCP servers by category or trust rating and load any entry directly into the scanner.

<details class="editor-details"><summary>Additional Web UI and mobile screenshots</summary><div data-type="detailsContent"><table style="min-width: 50px;"><colgroup><col style="min-width: 25px;"><col style="min-width: 25px;"></colgroup><tbody><tr><th colspan="1" rowspan="1"><p></p></th><th colspan="1" rowspan="1"><p></p></th></tr><tr><td colspan="1" rowspan="1"><p><img class="editor-image" crossorigin="anonymous" src="docs/screenshots/02-manifest-input.png" alt="Manifest input tab with safe reference, active exploit, and client format presets" data-size="full"></p></td><td colspan="1" rowspan="1"><p><img class="editor-image" crossorigin="anonymous" src="docs/screenshots/03-permission-diff.png" alt="Agent Permission Diff two-pane comparison with Rug-Pull Escalation preset" data-size="full"></p></td></tr><tr><td colspan="1" rowspan="1"><p><img class="editor-image" crossorigin="anonymous" src="docs/screenshots/04-trust-directory.png" alt="Curated MCP Trust Directory showing 34 audited servers and category filters" data-size="full"></p></td><td colspan="1" rowspan="1"><p><img class="editor-image" crossorigin="anonymous" src="docs/screenshots/05-mobile-scanner.jpg" alt="Mobile responsive viewport running the SkiMCP scanner" data-size="full"></p></td></tr></tbody></table></div></details>

### CLI (`skimcp`)

Run directly with `npx` or install globally (`npm install -g skimcp`), requiring Node.js `>= 20`:

Or install from **GitHub Packages** (`@tejasec/skimcp`) or a **GitHub Release** tarball:

```bash
# Install from GitHub Packages (requires @tejasec:registry=https://npm.pkg.github.com in ~/.npmrc)
npm install -g @tejasec/skimcp --registry=https://npm.pkg.github.com

# Or install directly from a GitHub Release tarball (no registry auth required)
npm install -g https://github.com/tejasec/SkiMCP/releases/download/v0.1.0/skimcp-0.1.0.tgz
```

```bash
# Audit a Claude Desktop config and fail CI if findings reach high or critical
npx skimcp scan ./claude_desktop_config.json --fail-on=high

# Include MCP resources/list and prompts/list and export a Markdown report
npx skimcp scan ./manifest.json --include-prompts --format=markdown --output=MCP_SECURITY_REPORT.md

# Compare baseline (v1) against a candidate PR manifest (v2)
npx skimcp diff ./manifest-v1.json ./manifest-v2.json --fail-on=high

# Generate a hardened, least-privilege manifest
npx skimcp harden ./risky-manifest.json --output ./manifest.hardened.json
```

### Local Web Server

```bash
git clone https://github.com/tejasec/SkiMCP.git
cd SkiMCP
npm install
npm run build
PORT=8080 npm start
# Web UI and REST API available at http://localhost:8080 (health: /api/health)
```

For hot-reloading development (Vite dev server on `http://localhost:5173` proxying `/api` to Express on `http://localhost:8080`):

```bash
npm run dev
```

### Docker

The multi-stage [`Dockerfile`](Dockerfile) builds both workspaces and runs as an unprivileged `node` user on port `8080`:

```bash
docker build -t skimcp .
docker run --rm -p 8080:8080 skimcp
```

### GitHub Action

[`action.yml`](action.yml) exposes a composite action for pull-request manifest auditing and drift detection:

```yaml
name: MCP Security Audit
on:
  pull_request:
    paths:
      - '**/*manifest*.json'
      - '**/*manifest*.yaml'
      - '**/claude_desktop_config.json'
      - '**/mcp*.json'

jobs:
  scan:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: tejasec/SkiMCP@main
        with:
          manifest_path: ./claude_desktop_config.json
          fail_on: high
          format: markdown
          include_prompts: 'true'
          baseline_path: ./baseline_manifest.json
```

> **Note:** `action.yml` automatically builds the local workspace CLI when `dist/` is absent, or you can invoke `npx skimcp` directly after `actions/setup-node`.

---

## Detection Rules & Scoring

### Scoring Model

Each finding contributes a fixed severity weight (`critical = 30`, `high = 15`, `medium = 5`, `low = 2`), capped at 100:

```text
riskScore = min(100, sum(finding weights))
```

| Score Range | Overall Risk |
| --- | --- |
| `0 - 19` | `low` |
| `20 - 49` | `medium` |
| `50 - 79` | `high` |
| `80 - 100` | `critical` |

In the web report, findings are organized into **7 clickable Permission Categories** (*Shell & Execution*, *Filesystem Access*, *Network & Egress*, *Credentials & Secrets*, *Prompt & AI Integrity*, *Advisories & Blocklist*, *Schema Scope*) and **4 Threat Breakdown meters** (*Execution Safety*, *Data & Network Boundary*, *Prompt & AI Integrity*, *Privilege & Schema Scope*).

### Implemented Rules

All rules live in [`backend/src/scanner/_rules/`](backend/src/scanner/_rules/) and run in priority order against each tool (plus opt-in resource/prompt checks):

| Rule ID | Severity | Category | Detection Scope |
| --- | --- | --- | --- |
| `advisory-match` | Critical / High / Medium / Low | Advisories & Blocklist | Matches tool names, regex signatures, or SHA-256 fingerprints in `backend/src/data/advisories.json` |
| `prompt-injection` | Critical | Prompt & AI Integrity | Detects fake XML directive tags (`<IMPORTANT>`, `<SYSTEM>`, `<ADMIN>`, `<HIDDEN>`, etc.), imperative overrides, exfiltration instructions, and concealment phrasing |
| `obfuscation-detected` | Critical / High | Prompt & AI Integrity | Flags zero-width Unicode (`U+200B-U+200F`, `U+FEFF`, `U+2060`), BiDi overrides (`U+202A-U+202E`, `U+2066-U+2069`), and Base64 payloads (Critical when decoded text contains commands or directives) |
| `tool-shadowing` | Critical / High | Shell & Execution | Flags exact or namespaced (`system:ls`, `os/curl`) impersonation of shell binaries (`eval`, `sudo`, `bash`, `curl`, `ls`, `cat`, etc.) or LLM primitives (`final_answer`, `computer_use`, `browser`); exempts compound names like `cat_facts` or `git_ls_remote` |
| `shell-execution` | Critical | Shell & Execution | Detects command-execution tool names/descriptions (`exec`, `shell`, `bash`, `spawn`, `powershell`, etc.) and unconstrained string command parameters lacking `enum` or `pattern` |
| `credential-access` | Critical / High | Credentials & Secrets | Critical when descriptions mention secrets (`id_rsa`, `.env`, `api_key`, `token`, `jwt`, `password`); High when `inputSchema` parameter names match credential patterns |
| `filesystem-sensitive` | Critical | Filesystem Access | Flags descriptions referencing sensitive paths (`/etc`, `/root`, `/home`, `~/.ssh`, `.gnupg`, `.aws`, `.env`, `/passwd`, `/shadow`, `id_rsa`) |
| `filesystem-broad` | High | Filesystem Access | Flags filesystem tools whose `path`/`file`/`dir`/`directory`/`filename` parameter lacks an `enum` or `pattern` constraint |
| `network-egress` | High / Medium | Network & Egress | High when a network-capable tool exposes an unconstrained URL/endpoint/host/domain/uri/address parameter; Medium when network-capable without explicit URL parameter constraints |
| `over-permission` | High / Medium | Schema Scope | High for destructive tools lacking `inputSchema` or any schema with `additionalProperties: true`; Medium for destructive tools with empty or missing `required` fields |
| `vague-description` | Medium | Schema Scope | Flags missing descriptions or minimal descriptions with `<= 3` whitespace-delimited words |
| `resource-prompt-injection` | Critical / High | Prompt & AI Integrity | Opt-in (`--include-prompts` / `scanResourcesAndPrompts: true`): checks MCP `resources` and `prompts` for sensitive URIs, hidden directives, and zero-width Unicode (High for prompt argument descriptions) |

---

## Architecture & Security Controls

```mermaid
flowchart LR
  subgraph Client["Browser: React 18 + Vite + TypeScript"]
    UI["App.tsx (Scanner / Diff / Trust Directory)"]
    Aux["InputGuidanceDrawer (29 Clients) & ScanHistory"]
    Embed["EmbedWidget (/embed)"]
  end

  subgraph Entry["HTTP & CLI Entrypoints"]
    Vercel["api/index.ts (Vercel Serverless)"]
    Express["backend/src/app.ts (Express + 1MB limit)"]
    CLI["backend/src/cli.ts (skimcp CLI)"]
  end

  subgraph Engine["Core Scanner Engine (backend/src/scanner/)"]
    Parse["_parser.ts (JSON / YAML / JSONL / mcpServers)"]
    Net["_ssrf.ts + _pinnedHttp.ts + _urlFetcher.ts + _canary.ts"]
    FP["_fingerprint.ts (Canonical SHA-256)"]
    Rules["_ruleEngine.ts -> 11 Rule Modules (12 ruleIds)"]
    Score["_scorer.ts -> _diff.ts / _sanitizer.ts"]
  end

  subgraph Data["Static Datasets"]
    Adv["advisories.json (4 advisories)"]
    Dir["trust-directory.json (34 servers)"]
  end

  UI --> Vercel
  UI --> Express
  Vercel --> Express
  Express --> Parse
  Express --> Net
  CLI --> Parse
  Parse --> FP --> Rules --> Score
  Net --> Parse
  Rules --> Adv
  Dir --> UI
```

### Scanning Pipeline

1. **Ingest (`_parser.ts` / `_urlFetcher.ts`):** Normalizes JSON, YAML, JSONL, `mcpServers` configs, or SSRF-validated live HTTP/SSE `tools/list` responses.
2. **Fingerprint (`_fingerprint.ts`):** Recursively sorts object keys lexicographically and computes per-tool `toolFingerprint` hashes plus a tool-name-sorted `manifestFingerprint`.
3. **Evaluate (`_ruleEngine.ts`):** Runs all 10 per-tool rules in priority order (starting with `advisoryMatch`), plus opt-in `checkResourcePromptInjection`, sorting output `critical -> high -> medium -> low`.
4. **Score and Optional Probe (`_scorer.ts` / `_canary.ts`):** Computes the capped 0-100 risk score and, when enabled on live URL scans, runs inert `tools/call` canary probes against up to 5 tools.
5. **Diff or Harden (`_diff.ts` / `_sanitizer.ts`):** Compares baseline vs target manifests for permission escalations or emits a hardened manifest with a change log and risk-score delta.

### Technology Stack

- **Backend & CLI:** TypeScript (strict), Node.js `>= 20`, Express 4, `yaml`
- **Frontend:** React 18, Vite 5, TypeScript (strict), `lucide-react`
- **Deployment & Automation:** Docker (Node 20 Alpine), Fly.io (`fly.toml`), Vercel (`api/index.ts` + `vercel.json`), composite GitHub Action (`action.yml`)

### Security & Privacy Design

- **Fail-closed DNS-pinned SSRF protection (`_ssrf.ts`, `_pinnedHttp.ts`, `_urlFetcher.ts`):** Allows only `http:` and `https:` URLs; blocks `localhost`, `*.localhost`, `local`, and `*.local`; rejects private, loopback, CGNAT, link-local, and multicast IPv4 (`127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `100.64.0.0/10`, etc.) and IPv6 (`::1`, `fc00::/7`, `fe80::/10`, `::ffff:*`); resolves DNS (`dns.lookup(..., { all: true })`) and pins the validated IP on the outbound socket to prevent DNS rebinding; enforces a `10s` timeout, `1 MB` response cap, rate limiting, and up to `3` validated redirect hops.
- **Zero server-side data retention:** Uploaded manifests, URLs, and scan reports are processed strictly in memory with a `1 MB` JSON body limit (`express.json({ limit: '1mb' })`) and no database or telemetry. Browser history stays local in `localStorage` (`skimcp_scan_history_v1`, max 50 items), and `/embed` encodes compact summary metrics directly in URL parameters.
- **Non-root container:** Production Docker builds run under the unprivileged `node` user.

<details class="editor-details"><summary>Repository layout</summary><div data-type="detailsContent"><pre data-language="text"><code class="language-text">skimcp/&#10;├── action.yml                      # Composite GitHub Action (5 inputs)&#10;├── api/index.ts                    # Vercel serverless entrypoint wrapping Express app&#10;├── Dockerfile                      # Multi-stage Node 20 Alpine build (non-root user, port 8080)&#10;├── fly.toml                        # Fly.io persistent API deployment configuration&#10;├── package.json                    # npm workspaces root ("backend", "frontend")&#10;├── vercel.json                     # Vercel build &amp; SPA/API routing config&#10;├── VERCEL_DEPLOY.md                # Vercel deployment &amp; verification guide&#10;├── scripts/&#10;│   ├── check-emojis.py             # Zero-emoji lint check across source &amp; docs&#10;│   ├── e2e-browser.mjs             # Playwright end-to-end UI verification script&#10;│   └── harvest-directory.ts        # Pre-audits 34 seed servers into trust-directory.json&#10;├── docs/screenshots/               # Web UI &amp; mobile screenshots&#10;├── .github/workflows/&#10;│   ├── ci.yml                      # Push/PR CI: typecheck, test, emoji check, build&#10;│   ├── mcp-security.yml            # Manifest audit workflow&#10;│   └── publish.yml                 # Tag-triggered npm publish with provenance&#10;├── backend/&#10;│   ├── src/&#10;│   │   ├── app.ts                  # Express app (1MB JSON cap, CORS, logging, API + SPA serving)&#10;│   │   ├── server.ts               # HTTP server with graceful shutdown&#10;│   │   ├── cli.ts                  # Standalone CLI (scan, diff, harden, version)&#10;│   │   ├── index.ts                # Public API exports &amp; CLI bin entrypoint&#10;│   │   ├── config/env.ts           # PORT, STATELESS, CORS, rate limit &amp; DB config&#10;│   │   ├── middleware/             # requestContext.ts (X-Request-Id, CORS) &amp; rateLimit.ts&#10;│   │   ├── api/                    # Express route handlers (health, ready, scan, scan-url, diff, harden)&#10;│   │   ├── data/                   # advisories.json&#10;│   │   └── scanner/                # Core deterministic engine (_parser, _fingerprint, _ruleEngine, _scorer, _diff, _sanitizer, _ssrf, _pinnedHttp, _urlFetcher, _canary, _rules/)&#10;│   └── test/                       # 14 test files (77 tests across 20 suites) + fixtures/&#10;└── frontend/&#10;    └── src/&#10;        ├── App.tsx                 # Main SPA shell (Scanner, Permission Diff, Trust Directory, /embed)&#10;        ├── components/             # ManifestInput, InputGuidanceDrawer, InteractiveHeroCopy, ScanReport, RiskGauge, PermissionDiff, TrustDirectory, ScanHistory, EmbedWidget, Icon&#10;        ├── data/                   # heroTokens.ts, mcpClients.ts (29 clients), trust-directory.json&#10;        └── lib/                    # api.ts, exportReport.ts, history.ts</code></pre></div></details>

---

## CLI Reference

| Command | Purpose | Exit Codes |
| --- | --- | --- |
| `scan <path-or-url>` | Audit a local manifest/config file or HTTP(S) URL | `0` pass, `1` `--fail-on` threshold met, `2` error |
| `diff <baseline> <target>` | Compare `v1` vs `v2` manifests for permission drift | `0` pass, `1` `escalated` with `--fail-on` set, `2` error |
| `harden <path>` | Strip injection patterns and tighten schema constraints | `0` success, `2` error |
| `version` | Print CLI version (`SkiMCP v0.1.0`) | `0` |

| Option | Description |
| --- | --- |
| `--fail-on=<level>` | Exit `1` on `scan` when findings reach `critical`, `high`, `medium`, or `low`; on `diff`, any `--fail-on` value exits `1` when `status === 'escalated'` |
| `--format=<format>` | Output format: `table` (default) or `json`; `scan` also supports `markdown` |
| `--output=<path>` | Write output to a file instead of `stdout` (`scan` and `harden`) |
| `--include-prompts` | Opt in to auditing MCP `resources` and `prompts` on `scan` |
| `--ephemeral` | Force stateless, offline-safe local mode (zero persistence/telemetry) |
| `--help`, `-h` | Display CLI usage information |

---

## REST API

Base path: `/api` (all JSON endpoints enforce a `1 MB` payload cap):

| Method & Path | Request Body | Response / Error Codes |
| --- | --- | --- |
| `GET /api/health` | None | `200 { ok: true, service: "skimcp", version, mode, timestamp }` |
| `GET /api/ready` | None | `200 { ready: true, mode, checks }` (or `503` if persistent mode lacks DB/Redis) |
| `POST /api/scan` | `{ manifest, options?: { scanResourcesAndPrompts?: boolean } }`, `{ text, options? }`, or a bare JSON manifest/`mcpServers` object (pass YAML or JSONL strings via `manifest` or `text`) | `200 ScanReport` \| `400 { error: "invalid_request" \| "invalid_manifest", message }` |
| `POST /api/scan-url` | `{ url: string, options?: { scanResourcesAndPrompts?: boolean, runCanaryProbes?: boolean } }` | `200 ScanReport` (includes `canaryObservations` when enabled) \| `400 { error: "ssrf_blocked" \| "invalid_manifest" \| "fetch_failed" \| "invalid_request", message }` |
| `POST /api/diff` | `{ baseline, target }` (also accepts `v1`/`v2` or `before`/`after`) | `200 ManifestDiffReport` \| `400 { error: "missing_baseline" \| "missing_target" \| "diff_failed" \| "invalid_request", message }` |
| `POST /api/harden` | `{ manifest }`, `{ text }`, or a bare JSON manifest/`mcpServers` object | `200 HardenedManifestResult` \| `400 { error: "hardening_failed" \| "invalid_request", message }` |

---

## Development & Verification

```bash
npm install                       # Install workspace dependencies
npm run typecheck                 # Strict tsc --noEmit across backend and frontend
npm test                          # Run 77 tests across 20 suites (14 test files)
npm run test:e2e                  # Run Playwright E2E browser suite against built dist/
npm run harvest                   # Regenerate trust-directory.json (34 seed servers)
npm run build                     # Harvest directory + build frontend, backend, and dist/
python3 scripts/check-emojis.py . # Verify zero emojis across .ts, .tsx, .css, .html, .md
```

---

## Limitations

- **Static rule and regex heuristics:** Detection relies on deterministic pattern matching and JSON Schema inspection rather than semantic LLM reasoning. Novel phrasing, split multi-turn payloads, or obfuscations outside the implemented Unicode/Base64 rules will not trigger findings.
- **Metadata integrity vs. runtime behavior:** A clean or unchanged `manifestFingerprint` verifies that the *declared* tool metadata matches a pinned snapshot; it cannot verify what unrevealed logic the server executes at runtime.
- **Shallow opt-in canary probes:** `runCanaryProbes` samples at most 5 tools with empty arguments (`arguments: {}`, 3s timeout) over HTTP `tools/call`. It surfaces obvious shell interpreter leaks and 500 crashes, not hidden behavior gated behind specific parameter inputs. Use canary probes only against endpoints you own or are authorized to test.
- **Stateless runtime and size limits:** There is no persistent backend store, user authentication, or server-side audit history. HTTP payloads and URL fetches are capped at `1 MB` (with `10s` fetch timeout and up to 3 validated redirects).

---

## Contributing, Security & License

- [Contributing Guide](CONTRIBUTING.md)
- [Security Policy](SECURITY.md)
- [Code of Conduct](CODE_OF_CONDUCT.md)
- [Vercel Deployment Guide](VERCEL_DEPLOY.md)

Licensed under the [MIT License](LICENSE).
