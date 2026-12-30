#!/usr/bin/env node
/**
 * 离线超采样（2560x1440 -> 1920x1080）3D 微缩箱庭开场主视觉渲染脚本
 * - 直接从本项目真实 Three.js 引擎以 2K + 4x MSAA + 2048 阴影渲染高精封面
 * - 岛屿优雅置于画面右中（~63% 处），左侧留出通透晴空与轻云呼吸感以衬托开场菜单卡片
 * - 输出至 assets/intro/intro_hero_3d.jpg，供 pack_intro_art.py 打包进 js/introArtData.js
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
const OUT_RAW_PNG = path.join(REPO_ROOT, 'tmp', 'intro_hero_3d_2k.png');
const OUT_HERO_JPG = path.join(REPO_ROOT, 'assets', 'intro', 'intro_hero_3d.jpg');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.glb': 'model/gltf-binary',
  '.ico': 'image/x-icon',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
};

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error('Chrome/Edge not found');
}

function startServer() {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url || '/', 'http://127.0.0.1');
      let p = decodeURIComponent(u.pathname);
      if (p === '/') p = '/index.html';
      const full = path.resolve(REPO_ROOT, '.' + p);
      fs.stat(full, (err, st) => {
        if (err || !st.isFile()) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
        fs.createReadStream(full).pipe(res);
      });
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

async function main() {
  const { server, port } = await startServer();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiooto-hero-'));
  const chrome = findBrowser();

  const proc = spawn(chrome, [
    '--headless=new',
    '--no-sandbox',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--window-size=1920,1080',
    '--force-device-scale-factor=1',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });

  let ws;
  try {
    const wsUrl = await new Promise((resolve, reject) => {
      let buf = '';
      const t = setTimeout(() => reject(new Error('CDP timeout')), 15000);
      proc.stderr.on('data', d => {
        buf += d.toString();
        const m = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m) { clearTimeout(t); resolve(m[1]); }
      });
    });
    const listPort = new URL(wsUrl).port;
    const targets = await (await fetch(`http://127.0.0.1:${listPort}/json/list`, { headers: { Connection: 'close' } })).json();
    ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
    await new Promise(r => ws.addEventListener('open', r, { once: true }));

    let seq = 0;
    const pending = new Map();
    ws.addEventListener('message', ev => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) {
        const p = pending.get(m.id);
        pending.delete(m.id);
        m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
      }
    });
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
    const evalJs = async expr => {
      const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || ''));
      return r.result.value;
    };

    await send('Page.enable');
    // Render at crisp 2560x1440 via Emulation.setDeviceMetricsOverride for 2K supersampling
    await send('Emulation.setDeviceMetricsOverride', {
      width: 1920,
      height: 1080,
      deviceScaleFactor: 1.3333333,
      mobile: false,
    });
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/dist/web-preview/index.html?skipIntro=1` });
    await new Promise(r => setTimeout(r, 2500));

    for (let i = 0; i < 40; i++) {
      if (await evalJs('Boolean(window.__dioramaApp && window.__dioramaApp.renderer)')) break;
      await new Promise(r => setTimeout(r, 200));
    }

    const fixture = fs.readFileSync(FIXTURE_PATH, 'utf8');
    await evalJs(`(async () => {
      const app = window.__dioramaApp;
      const parsed = JSON.parse(${JSON.stringify(fixture)});
      if (!app.state.deserialize(parsed)) {
        throw new Error('Failed to deserialize smoke_island.json');
      }
      // 丰富町屋街区以在 2K 封面中完整呈现全部 16 套 Blender 原创微缩资产（4 地标 + 3 电车 + 4 町屋 + 5 装饰小件）
      const houseSpots = [
        [5, 6, 'wood', 2, 0],
        [6, 6, 'sakura', 1, 0],
        [7, 6, 'slate', 1, 1],
        [8, 6, 'vermilion', 1, 2],
      ];
      for (const [hx, hz, col, fl, vr] of houseSpots) {
        const ht = app.state.getTile(hx, hz);
        if (ht && ht.level >= 1 && !ht.trackMask && (!ht.building || ht.building.type === 'house')) {
          ht.road = false;
          ht.nature = null;
          ht.building = { type: 'house', color: col, floors: fl, variant: vr };
        }
      }
      app.applyLoadedStateAndPrefs(false);

      // Pause main loop so we compose the exact hero frame cleanly
      app._stopped = true;

      // Hide ALL UI overlays, bubbles, arrows, hints, rings, hover box
      document.body.classList.add('ui-hidden');
      for (const sel of ['#ui', '#traveler-bubbles', '#traveler-arrows', '#intro-overlay', '#controls-hint', '#btn-show-ui', '#compact-bar', '#grow-banner', '#toast-host', '.quick-controls-card']) {
        const el = document.querySelector(sel);
        if (el) el.style.display = 'none';
      }
      if (app.hoverBox) app.hoverBox.visible = false;
      if (app.guideHintsGroup) app.guideHintsGroup.visible = false;

      // Hide exclamation bubbles / traveler world sprites if any, keep villagers & trains
      if (app.travelerSys?.root) app.travelerSys.root.visible = false;

      // Studio-grade offline quality: 2560x1440 + 4x MSAA + 2048 shadow map
      app.renderer.setPixelRatio(1.3333333);
      app.renderer.setSize(1920, 1080);
      app.atmosphere.setShadowMapSize(2048);
      app.inkPipeline.setSize(1920, 1080, 1.3333333, false, 4);
      app.inkPipeline.setInkEnabled(true);
      app.inkPipeline.setDofEnabled(true);

      // Bright clear coastal morning with soft drifting sakura petals & warm sunlight
      app.setTimeMode('day', true);
      app.setWeatherMode('sakura', true);
      app.setSeasonMode?.('spring', false, true);

      // Step simulation forward until the tram glides nicely along the front coastal trestle bridge
      for (let i = 0; i < 240; i++) {
        const dt = 0.05;
        app.elapsedTime += dt;
        app.atmosphere.update(dt, app.elapsedTime, app.camera.position, app.state);
        app.sceneEffects?.update?.(dt, 'day', app.activeScenes, app.state, app.audio, 'sakura', app.camera.position);
        app.baseRig.updateBottleAmbient(app.elapsedTime, dt, 0, 0);
        app.trainSys.update(dt, app.elapsedTime, app.state, app.dynamicRefs, 0, { activeScenes: app.activeScenes });
        if (i % 4 === 0) {
          app.waterSys?.addDropWorld((Math.random() - 0.5) * 10, 4.5 + Math.random() * 2, 0.025, 0.07);
          app.waterSys?.step(0.034, app.elapsedTime, {
            sunPos: app.atmosphere.dirLight.position,
            sunColor: app.atmosphere.dirLight.color,
            skyMid: app.atmosphere.skyMat.uniforms.uMidColor.value,
            skyBot: app.atmosphere.skyMat.uniforms.uBotColor.value,
            nightAmt: 0, isSunset: false, isRain: false, lowPower: false,
          });
        }
        const tr = app.trainSys?.trains?.[0];
        if (i > 40 && tr && tr.active && tr.phase === 'inside' && tr.headPos.z > 2.2 && tr.headPos.x > -1.5 && tr.headPos.x < 3.5) {
          break;
        }
      }

      // Gently lift coastal sky clarity for hero key art (airy pastel sky blue -> warm sunlit cream horizon)
      if (app.atmosphere?.skyMat?.uniforms) {
        app.atmosphere.skyMat.uniforms.uTopColor.value.set('#5db4ee');
        app.atmosphere.skyMat.uniforms.uMidColor.value.set('#bde3fc');
        app.atmosphere.skyMat.uniforms.uBotColor.value.set('#fdf6e8');
      }

      // Frame hero shot: elevated 3/4 diorama angle, island shifted gracefully to right-center (~62%)
      // leaving clean pastel sky & clouds on the left 38% for #intro-panel
      app.camera.fov = 21.5;
      app.camera.aspect = 1920 / 1080;
      app.camera.updateProjectionMatrix();
      app.controls.target.set(-3.4, -0.5, 0.75);
      app.camera.position.set(-22.5, 14.0, 32.2);
      app.camera.lookAt(app.controls.target);
      app.camera.updateMatrixWorld(true);

      // Arrange atmospheric clouds gracefully around the bowl and soft left sky
      if (app.atmosphere?.clouds?.length >= 4) {
        const cl = app.atmosphere.clouds;
        cl[0].angle = 2.48; cl[0].dist = 19.5; cl[0].baseY = -7.6; cl[0].scale = 1.65;
        cl[1].angle = 1.88; cl[1].dist = 24.5; cl[1].baseY = 2.8;  cl[1].scale = 1.45;
        cl[2].angle = 0.65; cl[2].dist = 18.8; cl[2].baseY = -8.4; cl[2].scale = 1.55;
        app.atmosphere._cloudAccum = 1.0;
        app.atmosphere.update(0.016, app.elapsedTime, app.camera.position, app.state);
      }

      // Render hero frame with fresh 2048 shadow map
      app.renderer.shadowMap.needsUpdate = true;
      app.renderSceneFrame();
      app.renderer.shadowMap.needsUpdate = false;
      app.renderSceneFrame();
      return {
        canvas: [app.renderer.domElement.width, app.renderer.domElement.height],
        inkRT: [app.inkPipeline.rw, app.inkPipeline.rh, app.inkPipeline.samples],
        scenes: app.activeScenes.size,
      };
    })()`);

    await new Promise(r => setTimeout(r, 300));
    const shot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    fs.mkdirSync(path.dirname(OUT_RAW_PNG), { recursive: true });
    fs.writeFileSync(OUT_RAW_PNG, Buffer.from(shot.data, 'base64'));
    console.log('Captured raw 2K hero PNG:', OUT_RAW_PNG);

    // Downsample 2560x1440 -> crisp 1920x1080 high-quality JPEG via Python Pillow LANCZOS + gentle subtle warmth polish
    const pyCode = `
from PIL import Image, ImageEnhance
im = Image.open(r"${OUT_RAW_PNG}").convert("RGB")
im = im.resize((1920, 1080), Image.Resampling.LANCZOS)
im = ImageEnhance.Contrast(im).enhance(1.04)
im = ImageEnhance.Color(im).enhance(1.06)
im = ImageEnhance.Sharpness(im).enhance(1.08)
im.save(r"${OUT_HERO_JPG}", format="JPEG", quality=94, subsampling=0)
print(f"Saved crisp 1920x1080 hero JPG: {im.size}")
`;
    const pyRes = spawnSync('python', ['-c', pyCode], { encoding: 'utf8' });
    if (pyRes.status !== 0) throw new Error('Pillow resize failed: ' + pyRes.stderr);
    console.log(pyRes.stdout.trim());
  } finally {
    try { ws?.close(); } catch {}
    spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    server.close();
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
