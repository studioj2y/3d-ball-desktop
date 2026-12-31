import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import * as THREE from '../vendor/three.module.min.js';
import {
  AdaptiveQualityGovernor,
  detectInitialQualityTier,
  computeRenderScale,
  QUALITY_MODES,
  normalizeQualityMode,
} from '../js/motionAndQuality.js';
import { WorldState } from '../js/worldState.js';
import { GRID_SIZE } from '../js/constants.js';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'three') {
      return {
        url: new URL('../vendor/three.module.min.js', import.meta.url).href,
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

const { StaticWorldBatchManager } = await import('../js/staticWorldBatch.js');
const { AtmosphereSystem } = await import('../js/atmosphere.js');

test('detectInitialQualityTier selects Tier 2 for integrated/software GPUs and Tier 3 for discrete GPUs', () => {
  assert.equal(detectInitialQualityTier('ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11)'), 2);
  assert.equal(detectInitialQualityTier('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))'), 2);
  assert.equal(detectInitialQualityTier('ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11)'), 2);
  assert.equal(detectInitialQualityTier('ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11)'), 3);
  assert.equal(detectInitialQualityTier('', false), 3);
  assert.equal(detectInitialQualityTier('NVIDIA GeForce RTX 4070', true), 2);
});

test('computeRenderScale enforces both dprCap and maxPixels budget without dipping below floor', () => {
  const tier2 = { dprCap: 1.5, maxPixels: 2100000 };
  const s1080 = computeRenderScale(1904, 929, 1.5, tier2);
  assert.ok(s1080 <= 1.5 && s1080 >= 1.0, `1080p Tier 2 should stay crisp >=1.0, got ${s1080}`);
  assert.ok(1904 * s1080 * 929 * s1080 <= 2150000, `pixel count should respect budget, got scale=${s1080}`);

  const sSmall = computeRenderScale(640, 480, 2.0, tier2);
  assert.equal(sSmall, 1.5);

  const sHuge4k = computeRenderScale(3840, 2160, 2.0, { dprCap: 1.25, maxPixels: 1350000 });
  assert.equal(sHuge4k, 0.75);
});

test('AdaptiveQualityGovernor.resetSettle clears buffered frame window and delays demotion', () => {
  const gov = new AdaptiveQualityGovernor({ initialTier: 2, compactMode: false });
  gov.settleFrames = 0;
  for (let i = 0; i < 6; i++) gov.recordFrame(45);
  assert.equal(gov.windowFrames.length, 6);

  gov.resetSettle(16);
  assert.equal(gov.windowFrames.length, 0);
  assert.equal(gov.settleFrames, 16);

  for (let i = 0; i < 10; i++) {
    const res = gov.recordFrame(60);
    assert.equal(res.changed, false);
    assert.equal(res.tier, 2);
  }
});

test('AdaptiveQualityGovernor holds Tier 2 at 40fps, demotes only under sustained lag, and recovers at 60Hz VSync', () => {
  const gov = new AdaptiveQualityGovernor({ initialTier: 2, compactMode: false });
  gov.settleFrames = 0;

  // Smooth 40 FPS (25 ms) must NOT prematurely downgrade to Tier 1
  for (let i = 0; i < 24; i++) {
    const res = gov.recordFrame(25);
    assert.equal(res.tier, 2);
  }

  // Sustained lag (> 38 ms / < 26 FPS) demotes Tier 2 -> Tier 1
  let demoted = false;
  for (let i = 0; i < 16; i++) {
    const res = gov.recordFrame(46);
    if (res.changed && res.tier === 1) {
      demoted = true;
      break;
    }
  }
  assert.equal(demoted, true);

  // Steady 60Hz VSync (16.7 ms) recovers Tier 1 -> Tier 2 after cooldown
  gov.settleFrames = 0;
  gov.cooldownFrames = 10;
  let promoted = false;
  for (let i = 0; i < 30; i++) {
    const res = gov.recordFrame(16.7);
    if (res.changed && res.tier === 2) {
      promoted = true;
      break;
    }
  }
  assert.equal(promoted, true);
});

test('StaticWorldBatchManager.renderGroup collapses 3x3 chunk meshes into unified draw calls and disposes cleanly', () => {
  const matA = new THREE.MeshLambertMaterial({ color: '#88aa66' });
  const matB = new THREE.MeshLambertMaterial({ color: '#cc7755' });
  const tileGroups = [];
  for (let z = 0; z < GRID_SIZE; z++) {
    for (let x = 0; x < GRID_SIZE; x++) {
      const grp = new THREE.Group();
      grp.position.set(x - 8.5, 0, z - 8.5);
      const m1 = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.2, 0.9), matA);
      m1.castShadow = false;
      m1.receiveShadow = true;
      const m2 = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.4, 0.3), matB);
      m2.castShadow = true;
      m2.receiveShadow = true;
      m2.raycast = () => {};
      grp.add(m1, m2);
      tileGroups.push(grp);
    }
  }

  const mgr = new StaticWorldBatchManager(GRID_SIZE);
  mgr.rebuildAll(tileGroups);
  assert.equal(mgr.rootGroup.children.length, 9);
  const surfaceMeshes = mgr.renderGroup.children.filter(m => !m.userData?.isInkOutline);
  const outlineMeshes = mgr.renderGroup.children.filter(m => m.userData?.isInkOutline === true);
  assert.equal(surfaceMeshes.length, 2, '9 chunks x 2 buckets should collapse to 2 global surface draw calls');
  assert.equal(outlineMeshes.length, 1, 'shadow-casting solids across all chunks should collapse to 1 global ink outline draw call');
  assert.equal(mgr.getStats().renderDrawCalls, 3);

  const raycastable = mgr.renderGroup.children.filter(m => m.userData?.isStaticWorldBatch === true);
  assert.equal(raycastable.length, 1);

  mgr.dispose();
  assert.equal(mgr.renderGroup.children.length, 0);
  assert.equal(mgr.rootGroup.children.length, 0);
  matA.dispose();
  matB.dispose();
});

test('AtmosphereSystem.setShadowMapSize updates shadow resolution idempotently and skips PMREM on Lambert water', () => {
  const scene = new THREE.Scene();
  const waterMat = new THREE.MeshLambertMaterial({ color: '#ffffff' });
  const assets = { mats: {}, setNightGlow() {} };
  const atmo = new AtmosphereSystem(scene, assets, waterMat);

  assert.equal(atmo.dirLight.shadow.mapSize.width, 1536);
  assert.equal(atmo.setShadowMapSize(1536), false);
  assert.equal(atmo.setShadowMapSize(1024), true);
  assert.equal(atmo.dirLight.shadow.mapSize.width, 1024);
  assert.equal(atmo.dirLight.shadow.mapSize.height, 1024);

  atmo.initEnvironment({});
  assert.equal(waterMat.envMap, null);

  // 城镇点光源在所有时刻都必须保持 visible=true（仅通过 intensity 开关），避免切换昼夜触发着色器重编译卡顿
  assert.equal(atmo.townLights.length, 4);
  for (const pl of atmo.townLights) {
    assert.equal(pl.visible, true);
  }
  atmo.setTimeMode('night');
  atmo.update(0.5, 1.0);
  for (const pl of atmo.townLights) {
    assert.equal(pl.visible, true);
  }
  atmo.setTimeMode('day');
  atmo.update(2.0, 3.0);
  for (const pl of atmo.townLights) {
    assert.equal(pl.visible, true);
  }
});

test('normalizeQualityMode validates allowed modes and falls back to auto', () => {
  assert.deepEqual(QUALITY_MODES, ['auto', 'high', 'balanced', 'lite']);
  assert.equal(normalizeQualityMode('high'), 'high');
  assert.equal(normalizeQualityMode('balanced'), 'balanced');
  assert.equal(normalizeQualityMode('lite'), 'lite');
  assert.equal(normalizeQualityMode('auto'), 'auto');
  assert.equal(normalizeQualityMode('ultra'), 'auto');
  assert.equal(normalizeQualityMode(undefined), 'auto');
  assert.equal(normalizeQualityMode(null), 'auto');
});

test('AdaptiveQualityGovernor manual quality lock overrides recordFrame and compactMode, and resumes cleanly in auto', () => {
  const gov = new AdaptiveQualityGovernor({ initialTier: 2, compactMode: false });
  gov.settleFrames = 0;

  const lockedHigh = gov.setQualityMode('high');
  assert.equal(lockedHigh.changed, true);
  assert.equal(lockedHigh.tier, 3);
  assert.equal(lockedHigh.mode, 'high');
  assert.equal(lockedHigh.isManual, true);
  for (let i = 0; i < 24; i++) {
    const res = gov.recordFrame(75);
    assert.equal(res.changed, false);
    assert.equal(res.tier, 3);
  }

  const compactWhileLocked = gov.setCompactMode(true);
  assert.equal(compactWhileLocked.tier, 3);
  assert.equal(compactWhileLocked.isManual, true);

  const lockedLite = gov.setQualityMode('lite');
  assert.equal(lockedLite.changed, true);
  assert.equal(lockedLite.tier, 1);
  gov.cooldownFrames = 5;
  for (let i = 0; i < 30; i++) {
    const res = gov.recordFrame(12);
    assert.equal(res.changed, false);
    assert.equal(res.tier, 1);
  }

  const resumed = gov.setQualityMode('auto', 3);
  assert.equal(resumed.mode, 'auto');
  assert.equal(resumed.isManual, false);
  assert.equal(resumed.tier, 2);
});

test('WorldState.mergePrefs persists valid qualityMode and defaults missing legacy prefs to auto', () => {
  const st = new WorldState('test_quality_prefs');
  st.initBlank();
  assert.equal(st.prefs.qualityMode, 'auto');
  assert.equal(st.mergePrefs({}).qualityMode, 'auto');
  assert.equal(st.mergePrefs({ qualityMode: 'invalid' }).qualityMode, 'auto');
  assert.equal(st.mergePrefs({ qualityMode: 'high' }).qualityMode, 'high');
  assert.equal(st.mergePrefs({ qualityMode: 'lite' }).qualityMode, 'lite');
});
