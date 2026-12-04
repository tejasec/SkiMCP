import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

async function loadPlaywright() {
  try {
    return await import('playwright');
  } catch {
    const globalPath = '/usr/lib/node_modules/playwright/index.mjs';
    if (fs.existsSync(globalPath)) {
      return await import(pathToFileURL(globalPath).href);
    }
    throw new Error('Playwright package not found locally or globally.');
  }
}

async function waitForHealth(url, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for server at ${url}`);
}

async function findChromiumExecutable() {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  }
  const candidates = ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  const cacheDir = path.join(process.env.HOME || '', '.cache/ms-playwright');
  if (fs.existsSync(cacheDir)) {
    for (const entry of fs.readdirSync(cacheDir)) {
      const bin = path.join(cacheDir, entry, 'chrome-linux64/chrome');
      if (fs.existsSync(bin)) return bin;
    }
  }
  return undefined;
}

async function main() {
  const serverEntry = path.resolve(ROOT_DIR, 'backend/dist/server.js');
  const frontendDist = path.resolve(ROOT_DIR, 'frontend/dist');
  assert.ok(fs.existsSync(serverEntry), 'Run npm run build before test:e2e');
  assert.ok(fs.existsSync(path.join(frontendDist, 'index.html')), 'Frontend dist missing');

  const port = 18080 + Math.floor(Math.random() * 1000);
  const baseUrl = `http://127.0.0.1:${port}`;

  const child = spawn(process.execPath, [serverEntry], {
    cwd: path.resolve(ROOT_DIR, 'backend'),
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      STATELESS: 'true',
      LOG_LEVEL: 'silent',
      FRONTEND_DIST: frontendDist,
    },
    stdio: 'pipe',
  });

  let browser;
  try {
    await waitForHealth(baseUrl);
    const pw = await loadPlaywright();
    const executablePath = await findChromiumExecutable();
    browser = await pw.chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
    });
    const page = await browser.newPage();

    // 1. Load home page
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: /Scan MCP Tool Manifests/i }).waitFor();

    // 2. Switch to Manifest mode, load Poisoned Fetcher preset, scan, and test hardening modal
    await page.getByRole('button', { name: /Manifest \(JSON/i }).click();
    await page.getByRole('button', { name: 'Poisoned Fetcher' }).click();
    await page.getByRole('button', { name: /Scan Manifest/i }).click();
    await page.getByRole('heading', { name: /Security Audit Results/i }).waitFor();
    await page.getByRole('button', { name: /Generate Hardened Manifest/i }).click();
    await page.getByRole('heading', { name: /Automated Hardened Manifest/i }).waitFor();
    await page.getByRole('button', { name: /Close hardened modal/i }).click();

    // 3. Switch to Permission Diff tab and run comparison
    await page.getByRole('button', { name: /Permission Diff \(v1 vs v2\)/i }).click();
    await page.getByRole('button', { name: /Compare Manifests & Compute Risk Delta/i }).click();
    await page.getByText(/ESCALATED/i).first().waitFor();

    // 4. Switch to Curated Trust Directory and filter
    await page.getByRole('button', { name: /Curated Trust Directory/i }).click();
    const searchInput = page.getByPlaceholder(/Search servers by name/i);
    await searchInput.fill('brave');
    await page.getByText('Brave Web & News Search').waitFor();

    // 5. Verify /embed route
    await page.goto(`${baseUrl}/embed`, { waitUntil: 'networkidle' });
    await page.getByText('Audited by SkiMCP').waitFor();

    console.log('[PASS] Playwright E2E browser workflow verified across Scanner, Hardening, Diff, Directory, and /embed.');
  } finally {
    if (browser) await browser.close();
    child.kill('SIGTERM');
  }
}

main().catch((err) => {
  console.error('[FAIL] E2E verification failed:', err);
  process.exit(1);
});
