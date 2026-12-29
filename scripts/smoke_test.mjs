#!/usr/bin/env node
/**
 * Zero-dependency headless WebGL smoke test & chunked static-batch rebuild benchmark
 * for Shio-oto Diorama.
 *
 * Uses Node.js 22 built-ins (node:http, node:fs, node:path, node:os, node:child_process,
 * native WebSocket, fetch) and a local Chrome or Edge binary over Chrome DevTools Protocol.
 *
 * Usage:
 *   node scripts/smoke_test.mjs
 *   node scripts/smoke_test.mjs --standalone
 *   node scripts/smoke_test.mjs --standalone --strict-metrics
 *   node scripts/smoke_test.mjs --standalone --out tmp/smoke --no-metrics
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const FIXTURE_PATH = path.join(REPO_ROOT, 'tests', 'fixtures', 'smoke_island.json');
const MEASURE_SCRIPT = path.join(REPO_ROOT, 'scripts', 'measure_frame.py');
const STANDALONE_FILE = 'diorama_3d_standalone.html';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.m4a': 'audio/mp4',
  '.glb': 'model/gltf-binary',
};

const MIN_SCREENSHOT_BYTES = 15 * 1024;
const EXPECTED_SCENE_IDS = [
  'summer_festival',
  'sakura_approach',
  'harbor_market',
  'snow_onsen',
  'starlight_cape',
];

function parseCliArgs(argv) {
  const opts = {
    standalone: false,
    noMetrics: false,
    strictMetrics: false,
    outDir: path.join(REPO_ROOT, 'tmp', 'smoke'),
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--standalone') {
      opts.standalone = true;
    } else if (arg === '--no-metrics') {
      opts.noMetrics = true;
    } else if (arg === '--strict-metrics') {
      opts.strictMetrics = true;
    } else if (arg === '--out') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        throw new Error('Missing value for --out <dir>');
      }
      opts.outDir = path.isAbsolute(next) ? next : path.resolve(process.cwd(), next);
      i++;
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: node scripts/smoke_test.mjs [--standalone] [--out <dir>] [--no-metrics] [--strict-metrics]\n' +
          '  --standalone      Also smoke-test diorama_3d_standalone.html\n' +
          '  --out <dir>       Directory for PNG captures & metrics.json (default: tmp/smoke)\n' +
          '  --no-metrics      Skip Python visual QA frame metrics evaluation\n' +
          '  --strict-metrics  Fail smoke test if any visual QA metric gate warns'
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }
  if (opts.noMetrics && opts.strictMetrics) {
    throw new Error('Cannot combine --no-metrics and --strict-metrics');
  }
  return opts;
}

function findBrowserBinary() {
  const candidates = [];
  if (process.env.CHROME_PATH) {
    candidates.push(process.env.CHROME_PATH);
  }
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || '';
    candidates.push(
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      localAppData ? path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      localAppData ? path.join(localAppData, 'Microsoft', 'Edge', 'Application', 'msedge.exe') : ''
    );
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium'
    );
  } else {
    candidates.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/microsoft-edge'
    );
  }

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(
    'Could not find a local Chrome or Edge binary. Install Chrome/Edge or set CHROME_PATH to the executable.'
  );
}

function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
        let pathname = decodeURIComponent(reqUrl.pathname);
        if (pathname === '/') pathname = '/index.html';

        const resolved = path.resolve(rootDir, '.' + pathname);
        const rel = path.relative(rootDir, resolved);
        if (rel.startsWith('..') || path.isAbsolute(rel)) {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Forbidden');
          return;
        }

        fs.stat(resolved, (err, stat) => {
          if (err || !stat.isFile()) {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end(`Not Found: ${pathname}`);
            return;
          }
          const ext = path.extname(resolved).toLowerCase();
          const contentType = MIME_TYPES[ext] || 'application/octet-stream';
          res.writeHead(200, {
            'Content-Type': contentType,
            'Content-Length': stat.size,
            'Cache-Control': 'no-store',
          });
          if (req.method === 'HEAD') {
            res.end();
            return;
          }
          const stream = fs.createReadStream(resolved);
          stream.on('error', () => {
            if (!res.headersSent) res.writeHead(500);
            res.end();
          });
          stream.pipe(res);
        });
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(`Bad Request: ${e.message}`);
      }
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function killProcessTree(proc) {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return;
  const pid = proc.pid;
  if (!pid) return;
  if (process.platform === 'win32') {
    try {
      spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
        timeout: 8000,
      });
    } catch {
      try {
        proc.kill('SIGKILL');
      } catch {}
    }
  } else {
    try {
      proc.kill('SIGKILL');
    } catch {}
  }
}

function waitForProcessExit(proc, timeoutMs = 4000) {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) {
    return Promise.resolve();
  }
  return new Promise(resolve => {
    const timer = setTimeout(resolve, timeoutMs);
    proc.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function launchHeadlessBrowser(browserPath, userDataDir, onSpawn = null) {
  const args = [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu-sandbox',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--window-size=1280,800',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ];

  const proc = spawn(browserPath, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  proc.stdout?.resume();
  onSpawn?.(proc);

  return new Promise((resolve, reject) => {
    let stderrBuf = '';
    let settled = false;

    const detachListeners = () => {
      proc.stderr?.off('data', onStderr);
      proc.stderr?.resume();
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      detachListeners();
      killProcessTree(proc);
      reject(new Error(`Timed out waiting for DevTools endpoint from browser.\nStderr:\n${stderrBuf}`));
    }, 20000);

    const onStderr = chunk => {
      stderrBuf += chunk.toString('utf8');
      const match = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match && !settled) {
        settled = true;
        clearTimeout(timer);
        detachListeners();
        const browserWsUrl = match[1];
        const parsed = new URL(browserWsUrl);
        resolve({ proc, browserWsUrl, debugPort: Number(parsed.port) });
      }
    };

    proc.stderr.on('data', onStderr);
    proc.on('error', err => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      detachListeners();
      reject(err);
    });
    proc.on('exit', code => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      detachListeners();
      reject(new Error(`Browser exited early with code ${code}.\nStderr:\n${stderrBuf}`));
    });
  });
}

async function resolvePageTargetWsUrl(debugPort) {
  const listUrl = `http://127.0.0.1:${debugPort}/json/list`;
  for (let attempt = 0; attempt < 20; attempt++) {
    const res = await fetch(listUrl, { headers: { Connection: 'close' } });
    if (res.ok) {
      const targets = await res.json();
      const page = targets.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    }
    await new Promise(r => setTimeout(r, 150));
  }
  const createRes = await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, {
    method: 'PUT',
    headers: { Connection: 'close' },
  });
  if (createRes.ok) {
    const created = await createRes.json();
    if (created?.webSocketDebuggerUrl) return created.webSocketDebuggerUrl;
  }
  throw new Error(`Could not discover or create a page target on DevTools port ${debugPort}`);
}

class CdpClient {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.closed = false;

    ws.addEventListener('message', ev => {
      let msg;
      try {
        msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8'));
      } catch {
        return;
      }
      if (msg.id) {
        const entry = this.pending.get(msg.id);
        if (!entry) return;
        this.pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) {
          entry.reject(new Error(`CDP ${entry.method} failed: ${msg.error.message} (${msg.error.code})`));
        } else {
          entry.resolve(msg.result || {});
        }
      } else if (msg.method) {
        const set = this.listeners.get(msg.method);
        if (set) {
          for (const fn of [...set]) {
            try {
              fn(msg.params || {});
            } catch {}
          }
        }
      }
    });

    ws.addEventListener('close', () => {
      this.closed = true;
      for (const [, entry] of this.pending) {
        clearTimeout(entry.timer);
        entry.reject(new Error(`CDP WebSocket closed while waiting for ${entry.method}`));
      }
      this.pending.clear();
    });
  }

  static connect(wsUrl, timeoutMs = 15000) {
    if (typeof WebSocket !== 'function') {
      throw new Error('Global WebSocket is unavailable (requires Node.js 22+).');
    }
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        try {
          ws.close();
        } catch {}
        reject(new Error(`Timed out connecting to CDP WebSocket: ${wsUrl}`));
      }, timeoutMs);

      ws.addEventListener(
        'open',
        () => {
          clearTimeout(timer);
          resolve(new CdpClient(ws));
        },
        { once: true }
      );
      ws.addEventListener(
        'error',
        err => {
          clearTimeout(timer);
          reject(new Error(`CDP WebSocket error: ${err?.message || 'connection failed'}`));
        },
        { once: true }
      );
    });
  }

  on(method, fn) {
    let set = this.listeners.get(method);
    if (!set) {
      set = new Set();
      this.listeners.set(method, set);
    }
    set.add(fn);
    return () => set.delete(fn);
  }

  send(method, params = {}, timeoutMs = 30000) {
    if (this.closed) {
      return Promise.reject(new Error(`Cannot send CDP ${method}: connection closed`));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP command timed out after ${timeoutMs}ms: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression, { awaitPromise = true, timeoutMs = 30000 } = {}) {
    const res = await this.send(
      'Runtime.evaluate',
      {
        expression,
        awaitPromise,
        returnByValue: true,
        userGesture: true,
      },
      timeoutMs
    );
    if (res.exceptionDetails) {
      const ex = res.exceptionDetails;
      const desc = ex.exception?.description || ex.text || 'Unknown JS evaluation error';
      throw new Error(`Page evaluation error: ${desc}`);
    }
    return res.result?.value;
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    try {
      this.ws.close();
    } catch {}
  }
}

function createErrorTracker(cdp) {
  const tracker = {
    exceptions: [],
    consoleErrors: [],
    networkFailures: [],
    httpErrors: [],
    reset() {
      this.exceptions.length = 0;
      this.consoleErrors.length = 0;
      this.networkFailures.length = 0;
      this.httpErrors.length = 0;
    },
    total() {
      return (
        this.exceptions.length +
        this.consoleErrors.length +
        this.networkFailures.length +
        this.httpErrors.length
      );
    },
    formatReport() {
      const lines = [];
      for (const e of this.exceptions) lines.push(`  [Exception] ${e}`);
      for (const e of this.consoleErrors) lines.push(`  [ConsoleError] ${e}`);
      for (const e of this.networkFailures) lines.push(`  [NetworkFailed] ${e}`);
      for (const e of this.httpErrors) lines.push(`  [HttpError] ${e}`);
      return lines.join('\n');
    },
  };

  cdp.on('Runtime.exceptionThrown', params => {
    const d = params.exceptionDetails || {};
    const msg = d.exception?.description || d.text || 'Uncaught exception';
    const loc = d.url ? ` (${d.url}:${d.lineNumber ?? 0})` : '';
    tracker.exceptions.push(`${msg}${loc}`);
  });

  cdp.on('Runtime.consoleAPICalled', params => {
    if (params.type !== 'error') return;
    const args = (params.args || [])
      .map(a => a.description || (a.value !== undefined ? String(a.value) : a.type))
      .join(' ');
    tracker.consoleErrors.push(args || 'console.error');
  });

  cdp.on('Network.loadingFailed', params => {
    if (params.canceled || params.errorText === 'net::ERR_ABORTED') return;
    tracker.networkFailures.push(`${params.errorText || 'loadingFailed'} (${params.type || 'unknown'})`);
  });

  cdp.on('Network.responseReceived', params => {
    const resp = params.response || {};
    if (typeof resp.status !== 'number' || resp.status < 400) return;
    const url = resp.url || '';
    if (url.startsWith('http://127.0.0.1') || url.startsWith('http://localhost')) {
      tracker.httpErrors.push(`HTTP ${resp.status} ${url}`);
    }
  });

  return tracker;
}

function assert(cond, message) {
  if (!cond) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

async function waitFrames(cdp, count) {
  const frames = Math.max(1, Number(count) || 1);
  const timeoutMs = Math.max(60000, frames * 12000);
  await cdp.eval(
    `new Promise(resolve => {
      let n = ${frames};
      const step = () => {
        if (--n <= 0) resolve(true);
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    })`,
    { awaitPromise: true, timeoutMs }
  );
}

async function waitForAppBoot(cdp, minFrames = 8, timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const ready = await cdp.eval(`(() => {
      const app = window.__dioramaApp;
      if (!app || !app.renderer || !app.state || !app.trainSys) return null;
      if (!Array.isArray(app.tileGroups) || app.tileGroups.length !== 324) return null;
      const canvas = app.renderer.domElement;
      return {
        tileCount: app.tileGroups.length,
        canvasW: canvas ? canvas.width : 0,
        canvasH: canvas ? canvas.height : 0,
      };
    })()`);
    if (ready && ready.tileCount === 324) {
      await waitFrames(cdp, minFrames);
      return ready;
    }
    await new Promise(r => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for window.__dioramaApp boot after ${timeoutMs}ms`);
}

async function verifyCanvasAndCapture(cdp, outFilePath) {
  // Force one immediate render in the same JS turn before gl.readPixels because preserveDrawingBuffer is false
  const pixelStats = await cdp.eval(`(() => {
    const app = window.__dioramaApp;
    const canvas = app.renderer.domElement;
    const w = canvas.width;
    const h = canvas.height;
    if (!(w > 0 && h > 0)) {
      return { ok: false, reason: 'zero canvas dimensions', w, h };
    }
    app.renderSceneFrame();
    const gl = app.renderer.getContext();
    const cols = 20;
    const rows = 12;
    const px = new Uint8Array(4);
    let count = 0;
    let nonZero = 0;
    let sumR = 0, sumG = 0, sumB = 0;
    let sumR2 = 0, sumG2 = 0, sumB2 = 0;
    const distinctColors = new Set();

    for (let r = 0; r < rows; r++) {
      const y = Math.min(h - 1, Math.floor(((r + 0.5) / rows) * h));
      for (let c = 0; c < cols; c++) {
        const x = Math.min(w - 1, Math.floor(((c + 0.5) / cols) * w));
        gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        const R = px[0], G = px[1], B = px[2];
        count++;
        if (R > 2 || G > 2 || B > 2) nonZero++;
        sumR += R; sumG += G; sumB += B;
        sumR2 += R * R; sumG2 += G * G; sumB2 += B * B;
        distinctColors.add((R >> 3) + ',' + (G >> 3) + ',' + (B >> 3));
      }
    }
    const meanR = sumR / count;
    const meanG = sumG / count;
    const meanB = sumB / count;
    const varR = sumR2 / count - meanR * meanR;
    const varG = sumG2 / count - meanG * meanG;
    const varB = sumB2 / count - meanB * meanB;
    const totalVariance = varR + varG + varB;
    return {
      ok: true,
      w,
      h,
      nonZeroRatio: nonZero / count,
      distinctBuckets: distinctColors.size,
      totalVariance: Number(totalVariance.toFixed(1)),
    };
  })()`);

  assert(pixelStats && pixelStats.ok, `Canvas invalid: ${JSON.stringify(pixelStats)}`);
  assert(pixelStats.w > 0 && pixelStats.h > 0, `Canvas dimensions invalid: ${pixelStats.w}x${pixelStats.h}`);
  assert(
    pixelStats.nonZeroRatio > 0.25 && pixelStats.totalVariance > 10 && pixelStats.distinctBuckets >= 4,
    `WebGL canvas appears blank or flat: ${JSON.stringify(pixelStats)}`
  );

  const shot = await cdp.send('Page.captureScreenshot', { format: 'png' }, 60000);
  const buf = Buffer.from(shot.data || '', 'base64');
  assert(buf.length > MIN_SCREENSHOT_BYTES, `Screenshot too small (${buf.length} bytes <= ${MIN_SCREENSHOT_BYTES})`);
  // Verify PNG magic signature
  assert(
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47,
    'Captured buffer is not a valid PNG'
  );

  if (outFilePath) {
    fs.writeFileSync(outFilePath, buf);
  }
  return { pixelStats, bytes: buf.length };
}

async function capturePng(cdp, outFilePath) {
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png' }, 60000);
  const buf = Buffer.from(shot.data || '', 'base64');
  assert(
    buf.length > MIN_SCREENSHOT_BYTES,
    `Screenshot ${path.basename(outFilePath)} too small (${buf.length} bytes)`
  );
  assert(
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47,
    `Screenshot ${path.basename(outFilePath)} is not a valid PNG`
  );
  fs.writeFileSync(outFilePath, buf);
  return buf.length;
}

async function navigateAndWaitLoad(cdp, url) {
  let timer = null;
  let off = null;
  try {
    const loaded = new Promise((resolve, reject) => {
      off = cdp.on('Page.loadEventFired', () => {
        resolve();
      });
      timer = setTimeout(() => {
        reject(new Error(`Navigation timeout: ${url}`));
      }, 30000);
    });
    // Observe rejection upfront so a 30s timeout while Page.navigate is still pending
    // can never trigger Node 22's unhandled-rejection crash before `await loaded`.
    loaded.catch(() => {});
    await cdp.send('Page.navigate', { url });
    await loaded;
  } finally {
    if (timer !== null) clearTimeout(timer);
    if (typeof off === 'function') off();
  }
}

const EXPECTED_METRIC_KEYS = [
  'lumaP5',
  'lumaP50',
  'lumaP95',
  'lumaMean',
  'clipPct',
  'satMean',
  'greenPct',
  'shadowWarmth',
  'highlightWarmth',
  'cornerCentre',
  'focusCentre',
  'focusHeight',
  'peakBlur',
  'dofSpread',
];

function runVisualQaMetrics(outDir, moods, opts) {
  if (!fs.existsSync(MEASURE_SCRIPT)) {
    throw new Error(`Visual QA metrics script not found: ${MEASURE_SCRIPT}`);
  }

  const shots = [];
  for (const m of moods) {
    const pngPath = path.join(outDir, m.file);
    const res = spawnSync(
      'python',
      [MEASURE_SCRIPT, pngPath, '--profile', m.time, '--json', '-'],
      {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        windowsHide: true,
        timeout: 60000,
      }
    );

    if (res.error && res.error.code === 'ENOENT') {
      if (opts.strictMetrics) {
        throw new Error(
          'Visual QA metrics failed: "python" executable not found (ENOENT) with --strict-metrics enabled.'
        );
      }
      return {
        skipped: true,
        reason: 'python executable not found (ENOENT); skipping visual QA metrics',
      };
    }
    if (res.error) {
      throw new Error(`Visual QA metrics failed to spawn python for ${m.file}: ${res.error.message}`);
    }
    if (res.status !== 0) {
      throw new Error(
        `measure_frame.py exited with code ${res.status} on ${m.file} (${m.time}): ${(res.stderr || res.stdout || '').trim()}`
      );
    }

    let report;
    try {
      report = JSON.parse(res.stdout);
    } catch (err) {
      throw new Error(
        `Failed to parse JSON output from measure_frame.py on ${m.file}: ${err.message}`
      );
    }

    assert(report && typeof report === 'object' && report.metrics, `Invalid metrics report for ${m.file}`);
    for (const key of EXPECTED_METRIC_KEYS) {
      const val = report.metrics[key];
      assert(
        typeof val === 'number' && Number.isFinite(val),
        `Non-finite or missing metric "${key}" for ${m.file}: ${val}`
      );
    }
    assert(
      typeof report.warnCount === 'number' && Number.isFinite(report.warnCount),
      `Invalid warnCount in metrics report for ${m.file}`
    );
    shots.push(report);
  }

  const totalWarns = shots.reduce((sum, s) => sum + s.warnCount, 0);
  const combined = {
    generatedAt: new Date().toISOString(),
    outDir,
    strict: opts.strictMetrics,
    totalWarns,
    ok: totalWarns === 0,
    shots,
  };
  const metricsOutPath = path.join(outDir, 'metrics.json');
  fs.writeFileSync(metricsOutPath, JSON.stringify(combined, null, 2) + '\n', 'utf8');

  const summaryParts = shots.map(s => {
    const mt = s.metrics;
    return (
      `${s.profile}(lumaP50=${mt.lumaP50.toFixed(3)}, clipPct=${mt.clipPct.toFixed(2)}%, ` +
      `satMean=${mt.satMean.toFixed(3)}, greenPct=${mt.greenPct.toFixed(2)}%, ` +
      `dofSpread=${mt.dofSpread.toFixed(2)}, warns=${s.warnCount})`
    );
  });

  const warnDetails = [];
  for (const s of shots) {
    for (const [k, g] of Object.entries(s.gates || {})) {
      if (g && g.status !== 'PASS') {
        warnDetails.push(
          `  [WARN] ${s.profile}/${path.basename(s.file)} ${k}=${g.value} (expected [${g.min}, ${g.max}]) - ${g.hint}`
        );
      }
    }
  }

  return {
    skipped: false,
    metricsOutPath,
    totalWarns,
    ok: !opts.strictMetrics || totalWarns === 0,
    detail: summaryParts.join('; '),
    warnDetails,
    combined,
  };
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  const browserPath = findBrowserBinary();
  fs.mkdirSync(opts.outDir, { recursive: true });

  if (!fs.existsSync(FIXTURE_PATH)) {
    throw new Error(`Missing fixture file: ${FIXTURE_PATH}`);
  }
  const fixtureJson = JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8'));

  if (opts.standalone && !fs.existsSync(path.join(REPO_ROOT, STANDALONE_FILE))) {
    throw new Error(
      `--standalone requested but ${STANDALONE_FILE} was not found. Run "python build_standalone.py" first.`
    );
  }

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiooto-smoke-'));
  let server = null;
  let browserProc = null;
  let cdp = null;
  let cleanupPromise = null;

  const cleanup = () => {
    if (!cleanupPromise) {
      cleanupPromise = (async () => {
        try {
          cdp?.close();
        } catch {}
        if (browserProc) {
          killProcessTree(browserProc);
          await waitForProcessExit(browserProc, 4000);
          try {
            browserProc.stdout?.destroy();
            browserProc.stderr?.destroy();
            browserProc.unref?.();
          } catch {}
        }
        if (server) {
          await new Promise(resolve => {
            const closeTimer = setTimeout(resolve, 2000);
            closeTimer.unref?.();
            try {
              server.close(() => {
                clearTimeout(closeTimer);
                resolve();
              });
              server.closeIdleConnections?.();
              server.closeAllConnections?.();
              server.unref?.();
            } catch {
              clearTimeout(closeTimer);
              resolve();
            }
          });
        }
        try {
          fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 12, retryDelay: 250 });
        } catch {}
      })();
    }
    return cleanupPromise;
  };

  const onSignal = sig => {
    console.error(`\nReceived ${sig}, cleaning up browser and temp profile...`);
    cleanup().finally(() => process.exit(130));
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  const results = [];
  const recordStep = (name, ok, detail) => {
    results.push({ name, ok, detail });
    const mark = ok ? 'PASS' : 'FAIL';
    console.log(`  [${mark}] ${name}: ${detail}`);
  };

  let benchmarkSummary = null;

  try {
    console.log(`Browser: ${browserPath}`);
    console.log(`Output:  ${opts.outDir}`);

    const srv = await startStaticServer(REPO_ROOT);
    server = srv.server;
    console.log(`Server:  ${srv.baseUrl}`);

    const launched = await launchHeadlessBrowser(browserPath, userDataDir, proc => {
      browserProc = proc;
    });
    browserProc = launched.proc;
    const targetWsUrl = await resolvePageTargetWsUrl(launched.debugPort);
    cdp = await CdpClient.connect(targetWsUrl);

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    });

    const errors = createErrorTracker(cdp);

    // ------------------------------------------------------------------
    // Pass 1: /index.html#skipIntro=1
    // ------------------------------------------------------------------
    console.log('\n--- Pass 1: /index.html#skipIntro=1 ---');
    await navigateAndWaitLoad(cdp, `${srv.baseUrl}/index.html#skipIntro=1`);

    // 1. Wait for boot + 8 frames
    const bootInfo = await waitForAppBoot(cdp, 8);
    recordStep(
      '1. Boot & render frames',
      true,
      `tileGroups=${bootInfo.tileCount}, canvas=${bootInfo.canvasW}x${bootInfo.canvasH}`
    );

    // 2. Non-blank WebGL pixel & screenshot verification
    const initialCap = await verifyCanvasAndCapture(cdp, null);
    recordStep(
      '2. Non-blank WebGL canvas',
      true,
      `${initialCap.pixelStats.w}x${initialCap.pixelStats.h}, var=${initialCap.pixelStats.totalVariance}, buckets=${initialCap.pixelStats.distinctBuckets}, png=${(initialCap.bytes / 1024).toFixed(1)}KB`
    );

    // 3. Load smoke_island.json & assert 5 active scenes
    const loadInfo = await cdp.eval(`(async () => {
      const app = window.__dioramaApp;
      const fixture = ${JSON.stringify(fixtureJson)};
      const ok = app.state.deserialize(fixture);
      app.applyLoadedStateAndPrefs(true, { includeTiles: true, instantTravelers: true });
      app.dismissQuickControlsCard?.(true);
      return {
        ok,
        activeCount: app.activeScenes.size,
        activeIds: [...app.activeScenes.keys()],
      };
    })()`);
    await waitFrames(cdp, 5);
    assert(loadInfo.ok === true, 'app.state.deserialize(smoke_island.json) returned false');
    assert(loadInfo.activeCount === 5, `Expected 5 active scenes, got ${loadInfo.activeCount}: ${loadInfo.activeIds}`);
    for (const id of EXPECTED_SCENE_IDS) {
      assert(loadInfo.activeIds.includes(id), `Missing expected scene ID: ${id}`);
    }
    recordStep('3. Fixture load & 5 scenes', true, loadInfo.activeIds.join(', '));

    // 4. Chunked Rebuild Benchmark
    const bench = await cdp.eval(`(() => {
      const app = window.__dioramaApp;
      app.animatingTiles.clear();

      const tFull0 = performance.now();
      app.rebuildAllTiles();
      const fullMs = performance.now() - tFull0;
      const fullStats = app.staticBatchMgr.getStats();

      const tChunk0 = performance.now();
      app.rebuildAffectedRegion([[8, 8]]);
      app.refreshStaticWorldBatch();
      const chunkedMs = performance.now() - tChunk0;
      const chunkedStats = app.staticBatchMgr.getStats();

      return {
        fullMs: Number(fullMs.toFixed(2)),
        chunkedMs: Number(chunkedMs.toFixed(2)),
        fullStats,
        chunkedStats,
      };
    })()`);
    assert(bench.chunkedStats.totalChunks === 9, `Expected totalChunks === 9, got ${bench.chunkedStats.totalChunks}`);
    assert(
      bench.chunkedStats.lastRebuiltChunks >= 1 && bench.chunkedStats.lastRebuiltChunks <= 2,
      `Expected lastRebuiltChunks in [1, 2], got ${bench.chunkedStats.lastRebuiltChunks}`
    );
    const speedup = bench.chunkedMs > 0 ? (bench.fullMs / bench.chunkedMs).toFixed(2) : 'inf';
    benchmarkSummary = { ...bench, speedup };
    recordStep(
      '4. Chunked rebuild benchmark',
      true,
      `full=${bench.fullMs}ms (batch ${bench.fullStats.lastRebuildMs.toFixed(2)}ms, ${bench.fullStats.lastRebuiltChunks}/9 chunks) vs chunked=${bench.chunkedMs}ms (batch ${bench.chunkedStats.lastRebuildMs.toFixed(2)}ms, ${bench.chunkedStats.lastRebuiltChunks}/${bench.chunkedStats.totalChunks} chunks) [${speedup}x]`
    );

    // 5. Multi-Slot Save/Load Round-trip
    const slotRoundTrip = await cdp.eval(`(async () => {
      const app = window.__dioramaApp;
      const saved = await app.saveCurrentToSlot('slot_1');
      app.state.loadPreset('blank');
      app.applyLoadedStateAndPrefs(false, { includeTiles: true, instantTravelers: true });
      const blankScenes = app.activeScenes.size;
      const loaded = await app.loadWorldFromSlot('slot_1');
      const restoredScenes = app.activeScenes.size;
      const deleted = await app.deleteSavedSlot('slot_1');
      return { saved, blankScenes, loaded, restoredScenes, deleted };
    })()`);
    await waitFrames(cdp, 3);
    assert(slotRoundTrip.saved === true, 'saveCurrentToSlot(slot_1) failed');
    assert(slotRoundTrip.blankScenes === 0, `Expected 0 scenes on blank preset, got ${slotRoundTrip.blankScenes}`);
    assert(slotRoundTrip.loaded === true, 'loadWorldFromSlot(slot_1) failed');
    assert(slotRoundTrip.restoredScenes === 5, `Expected 5 scenes after slot load, got ${slotRoundTrip.restoredScenes}`);
    assert(slotRoundTrip.deleted === true, 'deleteSavedSlot(slot_1) failed');
    recordStep(
      '5. Multi-slot save/load round-trip',
      true,
      `saved -> blank(${slotRoundTrip.blankScenes}) -> loaded(${slotRoundTrip.restoredScenes}) -> deleted`
    );

    // 6. Atmosphere & Scene Captures
    const moods = [
      { file: '01_day_clear.png', time: 'day', weather: 'clear' },
      { file: '02_sunset_rain.png', time: 'sunset', weather: 'rain' },
      { file: '03_night_snow.png', time: 'night', weather: 'snow' },
    ];
    const moodSizes = [];
    for (const m of moods) {
      await cdp.eval(`(() => {
        const app = window.__dioramaApp;
        app.setTimeMode(${JSON.stringify(m.time)}, false);
        app.setWeatherMode(${JSON.stringify(m.weather)}, false);
      })()`);
      await waitFrames(cdp, 4);
      const outPath = path.join(opts.outDir, m.file);
      const bytes = await capturePng(cdp, outPath);
      moodSizes.push(`${m.file}=${(bytes / 1024).toFixed(1)}KB`);
    }
    recordStep('6. Atmosphere & scene captures', true, moodSizes.join(', '));

    // 7. Possession & Cabin Rig Check
    const possessInfo = await cdp.eval(`(() => {
      const app = window.__dioramaApp;
      app.setTimeMode('day', false);
      app.setWeatherMode('clear', false);
      const villagers = app.trainSys?.villagers || [];
      if (villagers.length === 0) return { ok: false, reason: 'no villagers spawned' };
      const v = villagers[0];
      const entered = app.enterPossessionMode(v);
      return { ok: entered, villagerCount: villagers.length };
    })()`);
    assert(possessInfo.ok === true, `Failed to enter possession mode: ${JSON.stringify(possessInfo)}`);
    await waitFrames(cdp, 4);

    const poseCheck = await cdp.eval(`(() => {
      const app = window.__dioramaApp;
      const hasPossessed = Boolean(app.possessedVillager);
      const pose = app.trainSys.getPossessedPose();
      const rig = app.trainSys.cabinRig;
      const hasCabinRig = Boolean(rig);
      let cabinRigOk = false;
      if (rig) {
        const prevVis = rig.visible;
        rig.setVisible(true);
        rig.syncLighting(app.atmosphere, 0.35);
        rig.updatePose({ x: 0, y: 0.2, z: 0 }, 0.4, 0.5, 1.2, 0.016);
        rig.setVisible(prevVis);
        cabinRigOk = true;
      }
      return {
        hasPossessed,
        phase: pose?.phase ?? pose?.mode ?? null,
        hasEyeCoords:
          Number.isFinite(pose?.eyeX) &&
          Number.isFinite(pose?.eyeY) &&
          Number.isFinite(pose?.eyeZ),
        hasCabinRig,
        cabinRigOk,
      };
    })()`);
    assert(poseCheck.hasPossessed === true, 'app.possessedVillager was not set');
    assert(poseCheck.hasEyeCoords === true, 'getPossessedPose() missing finite eye coordinates');
    assert(
      ['walk', 'waitStation', 'ride'].includes(poseCheck.phase),
      `Unexpected possessed pose phase: ${poseCheck.phase}`
    );
    assert(poseCheck.hasCabinRig && poseCheck.cabinRigOk, 'cabinRig check failed');

    const possessBytes = await capturePng(cdp, path.join(opts.outDir, '04_possession.png'));
    const exited = await cdp.eval(`(() => {
      const app = window.__dioramaApp;
      app.exitPossessionMode(null, { skipTween: true });
      return app.possessedVillager === null;
    })()`);
    assert(exited === true, 'Failed to exit possession mode cleanly');
    recordStep(
      '7. Possession & CabinRig check',
      true,
      `villagers=${possessInfo.villagerCount}, phase=${poseCheck.phase}, cabinRig=ok, 04_possession.png=${(possessBytes / 1024).toFixed(1)}KB`
    );

    // 8. Modals Check (Clue Library + Save Slots)
    const modalsInfo = await cdp.eval(`(async () => {
      const app = window.__dioramaApp;
      app.openAlbumModal('clues');
      const albumOpen = !document.getElementById('modal-album')?.classList.contains('hidden');
      const clueCards = document.querySelectorAll('#tab-clues .clue-card').length;
      document.getElementById('modal-album')?.classList.add('hidden');

      const worldModal = document.getElementById('modal-world');
      worldModal?.classList.remove('hidden');
      await app.renderSaveSlotsPanel();
      const saveSlotCards = document.querySelectorAll('#save-slots-grid .save-slot-card').length;
      worldModal?.classList.add('hidden');

      return { albumOpen, clueCards, saveSlotCards };
    })()`);
    assert(modalsInfo.albumOpen === true, 'Album modal failed to open');
    assert(modalsInfo.clueCards === 5, `Expected 5 clue cards, got ${modalsInfo.clueCards}`);
    assert(modalsInfo.saveSlotCards === 3, `Expected 3 .save-slot-card elements, got ${modalsInfo.saveSlotCards}`);
    recordStep(
      '8. Modals check (Clues & Slots)',
      true,
      `clueCards=${modalsInfo.clueCards}/5, saveSlotCards=${modalsInfo.saveSlotCards}/3`
    );

    // Assert zero errors on Pass 1
    if (errors.total() > 0) {
      throw new Error(`Pass 1 encountered ${errors.total()} runtime/network error(s):\n${errors.formatReport()}`);
    }
    recordStep('9. Zero errors (index.html)', true, '0 exceptions, 0 console errors, 0 failed/4xx+ requests');

    // ------------------------------------------------------------------
    // Pass 2 (optional): /diorama_3d_standalone.html#skipIntro=1
    // ------------------------------------------------------------------
    if (opts.standalone) {
      console.log('\n--- Pass 2: /diorama_3d_standalone.html#skipIntro=1 ---');
      errors.reset();
      await navigateAndWaitLoad(cdp, `${srv.baseUrl}/${STANDALONE_FILE}#skipIntro=1`);
      const stBoot = await waitForAppBoot(cdp, 8);
      const stCap = await verifyCanvasAndCapture(cdp, path.join(opts.outDir, '05_standalone.png'));
      if (errors.total() > 0) {
        throw new Error(
          `Standalone pass encountered ${errors.total()} runtime/network error(s):\n${errors.formatReport()}`
        );
      }
      recordStep(
        '10. Standalone bundle smoke',
        true,
        `tileGroups=${stBoot.tileCount}, var=${stCap.pixelStats.totalVariance}, 05_standalone.png=${(stCap.bytes / 1024).toFixed(1)}KB, 0 errors`
      );
    }

    // ------------------------------------------------------------------
    // Visual QA Metrics Gate (on Pass 1 mood captures)
    // ------------------------------------------------------------------
    if (opts.noMetrics) {
      console.log('\n--- Visual QA Metrics: skipped (--no-metrics) ---');
    } else {
      console.log('\n--- Visual QA Metrics ---');
      const metricsRes = runVisualQaMetrics(opts.outDir, moods, opts);
      if (metricsRes.skipped) {
        console.log(`  [INFO] Visual QA metrics skipped: ${metricsRes.reason}`);
      } else {
        for (const line of metricsRes.warnDetails) {
          console.log(line);
        }
        recordStep('Visual QA metrics', metricsRes.ok, metricsRes.detail);
        if (!metricsRes.ok) {
          throw new Error(
            `Visual QA metrics failed under --strict-metrics with ${metricsRes.totalWarns} warning(s) (see ${metricsRes.metricsOutPath}):\n${metricsRes.warnDetails.join('\n')}`
          );
        }
      }
    }

    // Print concise summary table
    console.log('\n================ SMOKE TEST SUMMARY ================');
    for (const r of results) {
      console.log(`  ${r.ok ? 'PASS' : 'FAIL'} | ${r.name.padEnd(32)} | ${r.detail}`);
    }
    if (benchmarkSummary) {
      console.log('----------------------------------------------------');
      console.log(
        `  Rebuild Benchmark: full=${benchmarkSummary.fullMs}ms (9 chunks) vs single-tile chunked=${benchmarkSummary.chunkedMs}ms (${benchmarkSummary.chunkedStats.lastRebuiltChunks}/9 chunks) -> ${benchmarkSummary.speedup}x`
      );
    }
    console.log('====================================================');
    console.log(`ALL ${results.length} CHECKS PASSED.`);
  } finally {
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
    await cleanup();
  }
}

main().catch(err => {
  console.error(`\nSMOKE TEST FAILED: ${err?.stack || err?.message || err}`);
  process.exit(1);
});
