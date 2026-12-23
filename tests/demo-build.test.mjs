import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');

test('build_standalone.py --edition demo prunes ch2/ch3 art, injects demo config, and produces clean standalone HTML', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiooto-demo-build-'));
  const outHtml = path.join(tmpDir, 'index.html');
  try {
    const r = spawnSync(
      'python',
      ['build_standalone.py', '--edition', 'demo', '--version', 'demo-v0.1.0', '--out', outHtml],
      { cwd: ROOT, encoding: 'utf8' }
    );
    assert.equal(r.status, 0, r.stderr || r.stdout);
    const html = fs.readFileSync(outHtml, 'utf8');

    assert.match(html, /"mode":"demo"/);
    assert.match(html, /"version":"demo-v0\.1\.0"/);
    assert.match(html, /"savePrefix":"shiooto_demo_"/);
    assert.match(html, /<title>潮音电车箱 · 试玩版 Demo<\/title>/);

    // Ch1 traveler art must be present
    assert.match(html, /"wish_loop_bridge"\s*:\s*\{/);
    assert.match(html, /"wish_crossing_sakura"\s*:\s*\{/);
    assert.match(html, /"wish_first_switch"\s*:\s*\{/);

    // Ch2/Ch3 traveler portraits & hidden scene art must be physically stripped from Demo HTML
    assert.doesNotMatch(html, /"wish_onsen_lighthouse"\s*:\s*\{\s*"3d"/);
    assert.doesNotMatch(html, /"wish_grand_town"\s*:\s*\{\s*"3d"/);
    assert.doesNotMatch(html, /"starlight_cape"\s*:\s*\{\s*"3d"/);
    assert.doesNotMatch(html, /"harbor_market"\s*:\s*\{\s*"3d"/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('desktop_app.py isolates Demo %APPDATA% save directory when web_bundle/edition.json marks demo', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiooto-desktop-edition-'));
  try {
    fs.writeFileSync(path.join(tmpDir, 'edition.json'), JSON.stringify({ mode: 'demo', version: 'demo-v0.1.0' }), 'utf8');
    const py = [
      'import sys, pathlib',
      'from desktop_app import detect_bundle_edition, get_default_save_dir',
      `ed = detect_bundle_edition(pathlib.Path(${JSON.stringify(tmpDir)}))`,
      'd_demo = str(get_default_save_dir(ed))',
      'd_full = str(get_default_save_dir({"mode": "full"}))',
      'assert ed.get("mode") == "demo", ed',
      'assert d_demo.endswith("ShiootoDioramaDemo"), d_demo',
      'assert d_full.endswith("ShiootoDiorama"), d_full',
      'print("OK", d_demo)',
    ].join('; ');
    const r = spawnSync('python', ['-c', py], { cwd: ROOT, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr || r.stdout);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
