import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const MEASURE_SCRIPT = path.join(REPO_ROOT, 'scripts', 'measure_frame.py');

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

function runPython(args) {
  return spawnSync('python', args, {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30000,
  });
}

function generateTestImages(dir) {
  const py = `
import os, sys
import numpy as np
from PIL import Image, ImageFilter

out_dir = sys.argv[1]
w, h = 640, 400

# 1. Neon plastic green image rgb(20, 240, 20)
neon = Image.new("RGB", (w, h), (20, 240, 20))
neon.save(os.path.join(out_dir, "neon_green.png"))

# 2. Pure white blown image rgb(255, 255, 255)
white = Image.new("RGB", (w, h), (255, 255, 255))
white.save(os.path.join(out_dir, "blown_white.png"))

# 3. Uniformly sharp high-frequency checkerboard/bars
yy, xx = np.mgrid[0:h, 0:w]
# 2-px checkerboard mixed with warm coastal tint so it's non-trivial RGB
checker = (((xx // 2) + (yy // 2)) % 2).astype(np.float64)
sharp_arr = np.zeros((h, w, 3), dtype=np.uint8)
sharp_arr[..., 0] = np.clip(90 + checker * 115, 0, 255).astype(np.uint8)
sharp_arr[..., 1] = np.clip(110 + checker * 105, 0, 255).astype(np.uint8)
sharp_arr[..., 2] = np.clip(130 + checker * 95, 0, 255).astype(np.uint8)
sharp_img = Image.fromarray(sharp_arr, mode="RGB")
sharp_img.save(os.path.join(out_dir, "uniform_sharp.png"))

# 4. Synthetic tilt-shift: crisp middle 40% (y in [30%, 70%]), Gaussian-blurred radius=6 top & bottom 30%
blurred_img = sharp_img.filter(ImageFilter.GaussianBlur(radius=6))
tilt_arr = np.array(blurred_img, dtype=np.uint8)
y0 = int(round(h * 0.30))
y1 = int(round(h * 0.70))
tilt_arr[y0:y1, :, :] = sharp_arr[y0:y1, :, :]
tilt_img = Image.fromarray(tilt_arr, mode="RGB")
tilt_img.save(os.path.join(out_dir, "tilt_shift.png"))
`;
  const res = runPython(['-c', py, dir]);
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`Failed to generate synthetic PNG fixtures: ${res.stderr || res.stdout}`);
  }
  return {
    neonGreen: path.join(dir, 'neon_green.png'),
    blownWhite: path.join(dir, 'blown_white.png'),
    uniformSharp: path.join(dir, 'uniform_sharp.png'),
    tiltShift: path.join(dir, 'tilt_shift.png'),
  };
}

function measureFrame(imagePath, extraArgs = []) {
  const res = runPython([MEASURE_SCRIPT, imagePath, ...extraArgs]);
  if (res.error) throw res.error;
  return res;
}

test('measure_frame.py: deterministic metrics, JSON schema, and --json output modes', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiooto-measure-det-'));
  try {
    const imgs = generateTestImages(tmpDir);
    const outFile = path.join(tmpDir, 'report.json');

    const r1 = measureFrame(imgs.tiltShift, ['--profile', 'day', '--json', '-']);
    assert.equal(r1.status, 0, `Expected exit 0, got ${r1.status}; stderr=${r1.stderr}`);
    const d1 = JSON.parse(r1.stdout);

    const r2 = measureFrame(imgs.tiltShift, ['--profile', 'day', '--json', outFile]);
    assert.equal(r2.status, 0, `Expected exit 0, got ${r2.status}; stderr=${r2.stderr}`);
    const d2 = JSON.parse(fs.readFileSync(outFile, 'utf8'));

    // Bitwise-identical metrics JSON across runs
    assert.equal(JSON.stringify(d1.metrics), JSON.stringify(d2.metrics));

    // Verify top-level schema
    assert.equal(d1.profile, 'day');
    assert.equal(d1.width, 640);
    assert.equal(d1.height, 400);
    assert.equal(typeof d1.file, 'string');
    assert.equal(typeof d1.warnCount, 'number');
    assert.equal(typeof d1.ok, 'boolean');
    assert.equal(typeof d1.gates, 'object');

    for (const key of EXPECTED_METRIC_KEYS) {
      assert.equal(typeof d1.metrics[key], 'number', `metrics.${key} should be number`);
      assert.ok(Number.isFinite(d1.metrics[key]), `metrics.${key} should be finite`);
    }

    // Check sunset & night profiles are accepted
    for (const prof of ['sunset', 'night']) {
      const rp = measureFrame(imgs.tiltShift, ['--profile', prof, '--json', '-']);
      assert.equal(rp.status, 0, `Profile ${prof} failed: ${rp.stderr}`);
      const dp = JSON.parse(rp.stdout);
      assert.equal(dp.profile, prof);
      assert.ok(Object.keys(dp.gates).length > 0);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('measure_frame.py: neon plastic green triggers greenPct WARN under day and exits 1 with --strict', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiooto-measure-green-'));
  try {
    const imgs = generateTestImages(tmpDir);

    const nonStrict = measureFrame(imgs.neonGreen, ['--profile', 'day', '--json', '-']);
    assert.equal(nonStrict.status, 0, `Non-strict run should exit 0, got ${nonStrict.status}; stderr=${nonStrict.stderr}`);
    const data = JSON.parse(nonStrict.stdout);
    assert.ok(data.metrics.greenPct > 90, `Expected greenPct > 90, got ${data.metrics.greenPct}`);
    assert.equal(data.gates.greenPct?.status, 'WARN', `Expected greenPct WARN, got ${JSON.stringify(data.gates.greenPct)}`);
    assert.ok(data.warnCount >= 1);
    assert.equal(data.ok, false);

    const strict = measureFrame(imgs.neonGreen, ['--profile', 'day', '--json', '-', '--strict']);
    assert.equal(strict.status, 1, `Strict run should exit 1 on WARN, got ${strict.status}`);
    const strictData = JSON.parse(strict.stdout);
    assert.equal(strictData.gates.greenPct?.status, 'WARN');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('measure_frame.py: pure white blown image triggers clipPct WARN and lumaP95 >= 0.99', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiooto-measure-white-'));
  try {
    const imgs = generateTestImages(tmpDir);

    const res = measureFrame(imgs.blownWhite, ['--profile', 'day', '--json', '-']);
    assert.equal(res.status, 0, `Expected exit 0 without --strict, got ${res.status}; stderr=${res.stderr}`);
    const data = JSON.parse(res.stdout);
    assert.ok(data.metrics.lumaP95 >= 0.99, `Expected lumaP95 >= 0.99, got ${data.metrics.lumaP95}`);
    assert.ok(data.metrics.clipPct >= 99, `Expected clipPct >= 99, got ${data.metrics.clipPct}`);
    assert.equal(data.gates.clipPct?.status, 'WARN', `Expected clipPct WARN, got ${JSON.stringify(data.gates.clipPct)}`);
    assert.equal(data.ok, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('measure_frame.py: synthetic tilt-shift yields strictly higher dofSpread than uniform sharp and focusCentre in [0.35, 0.65]', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiooto-measure-dof-'));
  try {
    const imgs = generateTestImages(tmpDir);

    const resSharp = measureFrame(imgs.uniformSharp, ['--profile', 'day', '--json', '-']);
    assert.equal(resSharp.status, 0, `Uniform sharp failed: ${resSharp.stderr}`);
    const sharpData = JSON.parse(resSharp.stdout);

    const resTilt = measureFrame(imgs.tiltShift, ['--profile', 'day', '--json', '-']);
    assert.equal(resTilt.status, 0, `Tilt-shift failed: ${resTilt.stderr}`);
    const tiltData = JSON.parse(resTilt.stdout);

    assert.ok(
      tiltData.metrics.dofSpread > sharpData.metrics.dofSpread,
      `Expected tilt-shift dofSpread (${tiltData.metrics.dofSpread}) > uniform sharp (${sharpData.metrics.dofSpread})`
    );
    assert.ok(
      tiltData.metrics.dofSpread > 1.2,
      `Expected tilt-shift dofSpread > 1.2, got ${tiltData.metrics.dofSpread}`
    );
    assert.equal(
      sharpData.gates.dofSpread?.status,
      'WARN',
      `Expected uniform sharp image to trigger dofSpread WARN, got ${JSON.stringify(sharpData.gates.dofSpread)}`
    );
    assert.equal(
      tiltData.gates.dofSpread?.status,
      'PASS',
      `Expected synthetic tilt-shift image to PASS dofSpread gate, got ${JSON.stringify(tiltData.gates.dofSpread)}`
    );
    assert.ok(
      tiltData.metrics.focusCentre >= 0.35 && tiltData.metrics.focusCentre <= 0.65,
      `Expected focusCentre in [0.35, 0.65], got ${tiltData.metrics.focusCentre}`
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('measure_frame.py: exits with code 2 on missing image or invalid CLI arguments', () => {
  const missing = measureFrame(path.join(os.tmpdir(), 'nonexistent_shiooto_frame_99999.png'));
  assert.equal(missing.status, 2, `Expected exit 2 for missing image, got ${missing.status}`);
  assert.doesNotMatch(missing.stderr, /can't open file/i);
  assert.match(missing.stderr, /not found|cannot open|unreadable|does not exist|no such file/i);

  const badProfile = measureFrame('dummy.png', ['--profile', 'midnight_invalid']);
  assert.equal(badProfile.status, 2, `Expected exit 2 for invalid profile, got ${badProfile.status}`);
  assert.match(badProfile.stderr, /invalid choice|profile/i);
});
