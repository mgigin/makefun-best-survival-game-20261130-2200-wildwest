// WILD WEST HUNT — screenshot tool over the Chrome DevTools Protocol:
// start headless Chrome, open each ?shot= URL from shots.json, collect console
// errors, wait for window.__shotReady, then save a 1280x720 JPEG.
// Usage: node tools/shoot.mjs [baseUrl] [shots.json] [outDir]
//   baseUrl defaults to http://127.0.0.1:8080/ (serve with `node serve.ts`).
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const base = process.argv[2] ?? 'http://127.0.0.1:8080/';
const shotsFile = process.argv[3] ?? 'shots.json';
const outDir = process.argv[4] ?? 'screenshots';
const port = 9336;

function findChrome() {
  if (process.env.CHROME_BIN) return process.env.CHROME_BIN;
  const candidates = [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  const playwright = join(process.env.HOME ?? '', '.cache', 'ms-playwright');
  if (existsSync(playwright)) {
    for (const entry of readdirSync(playwright).sort().reverse()) {
      if (!entry.startsWith('chromium-')) continue;
      for (const dir of ['chrome-linux64', 'chrome-linux']) {
        candidates.push(join(playwright, entry, dir, 'chrome'));
      }
    }
  }
  candidates.push('/opt/meta-chromium/chrome');
  const found = candidates.find((path) => existsSync(path));
  if (!found) throw new Error('No Chrome found: set CHROME_BIN to a Chrome or Chromium binary');
  return found;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const chrome = spawn(findChrome(), [
  '--headless=new',
  `--remote-debugging-port=${port}`,
  '--user-data-dir=/tmp/wildwest-chrome-profile',
  '--window-size=1280,720',
  '--hide-scrollbars',
  '--force-device-scale-factor=1',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
  '--no-sandbox',
  '--disable-dev-shm-usage',
  'about:blank',
], { stdio: 'ignore' });

let targetId = null;
let ws = null;
let nextId = 1;
const pending = new Map();
const consoleErrors = [];

function send(method, params) {
  return new Promise((resolve, reject) => {
    const id = nextId;
    nextId += 1;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params: params ?? {} }));
  });
}

async function waitReady(timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await send('Runtime.evaluate', { expression: 'window.__shotReady === true', returnByValue: true });
      if (res?.result?.value === true) return true;
    } catch {
      // Not ready yet.
    }
    await sleep(500);
  }
  return false;
}

async function main() {
  mkdirSync(outDir, { recursive: true });
  const shots = JSON.parse(readFileSync(shotsFile, 'utf8'));
  // Wait for the DevTools endpoint.
  let targets = null;
  for (let i = 0; i < 90; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      targets = await res.json();
      break;
    } catch {
      await sleep(500);
    }
  }
  if (targets === null) throw new Error('Chrome DevTools endpoint never came up');
  const page = targets.find((t) => t.type === 'page');
  if (!page) throw new Error('No page target found');
  targetId = page.id;
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      consoleErrors.push(msg.params.exceptionDetails?.text ?? JSON.stringify(msg.params.exceptionDetails));
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');
  // Force a 1280x720 viewport so captures are the full game view.
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  for (const shot of shots) {
    const url = base.replace(/\/$/, '') + '/' + shot.query;
    console.log(`shot ${shot.name} <- ${url}`);
    await send('Page.navigate', { url });
    await sleep(600);
    const ready = await waitReady(60000);
    if (!ready) console.log(`  WARNING: __shotReady never set for ${shot.name}`);
    await sleep(400);
    const res = await send('Page.captureScreenshot', { format: 'jpeg', quality: 82 });
    const bytes = Buffer.from(res.data, 'base64');
    writeFileSync(join(outDir, shot.name), bytes);
    console.log(`  wrote ${shot.name} (${bytes.length} bytes)`);
  }
  if (consoleErrors.length > 0) {
    console.log(`CONSOLE ERRORS (${consoleErrors.length}):`);
    for (const e of consoleErrors) console.log(`  ${e}`);
    process.exitCode = 2;
  } else {
    console.log('no console errors');
  }
}

try {
  await main();
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}
void targetId;
