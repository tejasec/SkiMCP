# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-17

### Added
- **Static & Multi-Format MCP Manifest Scanner:** Audits JSON, JSONL, YAML, and `claude_desktop_config.json` manifests across 11 rule families including prompt injection, shell execution, filesystem access, network egress, credential exposure, tool shadowing, Unicode/Base64 obfuscation, advisory blocklist matching, and opt-in resource/prompt template injection.
- **WebMCP Browser Auditing:** Parses `navigator.modelContext.registerTool(...)` JS snippets, `<script type="application/webmcp+json">` blocks, and structured WebMCP manifests, with dedicated rules for DOM/origin boundary validation, browser state exposure (cookies/storage/tokens), user-confirmation annotations, and strict schema validation.
- **SSRF-Safe Live URL Fetching (`POST /api/scan-url` & CLI):** Unified DNS-pinned HTTP/HTTPS and SSE `tools/list` probing with private/loopback/metadata IP blocking by default and opt-in `--allow-private` support in the CLI.
- **Opt-In Runtime Canary Probing:** Bounded, non-destructive `tools/call` inert probing (`--canary` in CLI, `canary: true` in `/api/scan-url`) normalized into standard scanner findings and risk scores.
- **SARIF v2.1.0 Output & GitHub Code Scanning Integration:** Added `--format=sarif` to the `skimcp` CLI and updated `action.yml` and `.github/workflows/mcp-security.yml` to support uploading SARIF results via `github/codeql-action/upload-sarif@v3`.
- **Permission Diff & Automated Hardening:** Structural `v1` vs `v2` capability diffing (`skimcp diff`, `POST /api/diff`) and one-click manifest sanitization (`skimcp harden`, `POST /api/harden`).
- **Cryptographic Fingerprinting & Curated Trust Directory:** Per-tool and manifest SHA-256 fingerprints (`toolFingerprint`, `manifestFingerprint`) and a 36-server Curated Trust Directory including WebMCP examples.
