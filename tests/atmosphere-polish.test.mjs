import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import * as THREE from '../vendor/three.module.min.js';
import { LEVEL_H, WATER_Y } from '../js/constants.js';
import { WorldState } from '../js/worldState.js';
import { gridToWorld, BOTTLE_RADIUS } from '../js/railGraph.js';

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

const {
  computeNearCameraScale,
  computeCloudShadowOpacity,
  computeChimneySmokeOpacity,
  pickChimneyPositions,
  AtmosphereSystem,
} = await import('../js/atmosphere.js');
const { SceneEffectsSystem } = await import('../js/sceneEffects.js');

function makeMockAssets() {
  return {
    mats: {},
    setNightGlow() {},
  };
}

function makeBlankWorld() {
  const st = new WorldState('test_atmosphere_polish');
  st.initBlank();
  return st;
}

function extractMatrixScaleNorm(inst, idx) {
  const m = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scl = new THREE.Vector3();
  inst.getMatrixAt(idx, m);
  m.decompose(pos, quat, scl);
  return { pos, quat, scl, maxScale: Math.max(Math.abs(scl.x), Math.abs(scl.y), Math.abs(scl.z)) };
}

test('pure helpers: computeNearCameraScale, computeCloudShadowOpacity, computeChimneySmokeOpacity', () => {
  const cam = { x: 1, y: 2, z: 3 };
  // Null or non-finite returns 1
  assert.equal(computeNearCameraScale(1, 2, 3, null), 1);
  assert.equal(computeNearCameraScale(1, 2, 3, undefined), 1);
  assert.equal(computeNearCameraScale(NaN, 2, 3, cam), 1);
  assert.equal(computeNearCameraScale(1, 2, 3, { x: Infinity, y: 2, z: 3 }), 1);

  // Inside innerDist -> 0, outside outerDist -> 1, smoothstep in between
  assert.equal(computeNearCameraScale(1, 2, 3, cam, 0.75, 1.65), 0);
  assert.equal(computeNearCameraScale(1 + 0.75, 2, 3, cam, 0.75, 1.65), 0);
  assert.equal(computeNearCameraScale(1 + 1.65, 2, 3, cam, 0.75, 1.65), 1);
  assert.equal(computeNearCameraScale(1 + 4.0, 2, 3, cam, 0.75, 1.65), 1);
  const mid = computeNearCameraScale(1 + 1.2, 2, 3, cam, 0.75, 1.65);
  assert.ok(Math.abs(mid - 0.5) < 1e-6, `expected 0.5 at midpoint, got ${mid}`);
  const q1 = computeNearCameraScale(1 + 0.95, 2, 3, cam, 0.75, 1.65);
  const q3 = computeNearCameraScale(1 + 1.45, 2, 3, cam, 0.75, 1.65);
  assert.ok(q1 > 0 && q1 < mid && mid < q3 && q3 < 1);

  // Cloud shadow opacity: daytime ~0.115, sunset & night -> 0
  assert.ok(Math.abs(computeCloudShadowOpacity(0, 0) - 0.115) < 1e-6);
  assert.equal(computeCloudShadowOpacity(0.45, 1.0), 0);
  assert.equal(computeCloudShadowOpacity(1.0, 0), 0);
  const partialCs = computeCloudShadowOpacity(0.1, 0.1);
  assert.ok(partialCs > 0 && partialCs < 0.115);

  // Chimney smoke opacity: daytime ~0.42, dusk gentle > 0, night -> 0
  assert.ok(Math.abs(computeChimneySmokeOpacity(0, 0) - 0.42) < 1e-6);
  const duskSm = computeChimneySmokeOpacity(0.45, 1.0);
  assert.ok(duskSm > 0.15 && duskSm < 0.42, `expected gentle dusk opacity, got ${duskSm}`);
  assert.equal(computeChimneySmokeOpacity(1.0, 0), 0);
});

test('pickChimneyPositions deterministically picks spaced house/onsen rooftops inside bottle', () => {
  const st = makeBlankWorld();
  // Eligible buildings
  const t1 = st.getTile(6, 6);
  t1.level = 1;
  t1.building = { type: 'house', floors: 1 };

  // Too close to (6, 6) -> distance 1.0 < 2.2, should be skipped
  const tClose = st.getTile(7, 6);
  tClose.level = 1;
  tClose.building = { type: 'house', floors: 2 };

  // Well-spaced 2-floor house on level 2
  const t2 = st.getTile(10, 6);
  t2.level = 2;
  t2.building = { type: 'house', floors: 2 };

  // Well-spaced onsen on level 1
  const t3 = st.getTile(6, 10);
  t3.level = 1;
  t3.building = { type: 'onsen' };

  // Ineligible: station, water level 0, outside bottle corner (0, 0)
  const tStation = st.getTile(10, 10);
  tStation.level = 1;
  tStation.building = { type: 'station' };

  const tWater = st.getTile(12, 10);
  tWater.level = 0;
  tWater.building = { type: 'house', floors: 1 };

  const tOutside = st.getTile(0, 0);
  tOutside.level = 1;
  tOutside.building = { type: 'house', floors: 1 };

  const picksA = pickChimneyPositions(st, 6);
  const picksB = pickChimneyPositions(st, 6);
  assert.deepEqual(picksA, picksB, 'pickChimneyPositions must be deterministic');
  assert.equal(picksA.length, 3);

  const w1 = gridToWorld(6, 6);
  assert.ok(Math.abs(picksA[0].wx - (w1.wx + 0.14)) < 1e-6);
  assert.ok(Math.abs(picksA[0].wy - (1 * LEVEL_H + 0.64)) < 1e-6);
  assert.ok(Math.abs(picksA[0].wz - (w1.wz - 0.12)) < 1e-6);

  const w2 = gridToWorld(10, 6);
  assert.ok(Math.abs(picksA[1].wy - (2 * LEVEL_H + 0.88)) < 1e-6);
  assert.ok(Math.abs(picksA[1].wx - (w2.wx + 0.14)) < 1e-6);

  const w3 = gridToWorld(6, 10);
  assert.ok(Math.abs(picksA[2].wy - (1 * LEVEL_H + 0.62)) < 1e-6);
  assert.ok(Math.abs(picksA[2].wz - (w3.wz - 0.12)) < 1e-6);

  // Verify minimum spacing >= 2.2 between all pairs
  for (let i = 0; i < picksA.length; i++) {
    for (let j = i + 1; j < picksA.length; j++) {
      const d = Math.hypot(picksA[i].wx - picksA[j].wx, picksA[i].wz - picksA[j].wz);
      assert.ok(d >= 2.2 - 1e-6, `chimneys too close: ${d}`);
    }
  }

  // Respects maxChimneys cap
  assert.equal(pickChimneyPositions(st, 2).length, 2);
});

test('AtmosphereSystem invariants, headless safety, daytime sea cloud shadows, and day/night gating', () => {
  const scene = new THREE.Scene();
  const waterMat = new THREE.MeshLambertMaterial({ color: '#ffffff' });
  const atm = new AtmosphereSystem(scene, makeMockAssets(), waterMat);

  // Render invariants on new meshes
  for (const inst of [atm.cloudShadowInst, atm.chimneySmokeInst]) {
    assert.ok(inst && inst.isInstancedMesh);
    assert.equal(inst.castShadow, false);
    assert.equal(inst.receiveShadow, false);
    assert.equal(inst.frustumCulled, false);
    assert.equal(inst.material.depthWrite, false);
    assert.equal(inst.material.transparent, true);
    assert.equal(typeof inst.raycast, 'function');
    assert.equal(inst.raycast(), undefined);
  }
  assert.equal(atm.cloudShadowInst.renderOrder, 1);
  assert.equal(atm.cloudShadows.length, 5);
  assert.equal(atm.chimneyPuffs.length, 24);

  // 2-arg backward-compatible update in daytime
  const beforeX = atm.cloudShadows[0].x;
  const beforeZ = atm.cloudShadows[0].z;
  atm.update(0.05, 0.05);
  assert.equal(atm.cloudShadowInst.visible, true);
  assert.ok(Math.abs(atm.cloudShadowMat.opacity - 0.115) < 1e-4);
  assert.ok(atm.cloudShadows[0].x > beforeX || atm.cloudShadows[0].z > beforeZ, 'cloud shadow should drift along wind');

  // Drift for a long time and ensure blotches wrap cleanly inside BOTTLE_RADIUS - 1.6 at WATER_Y + 0.025
  for (let i = 0; i < 120; i++) {
    atm.update(0.25, i * 0.25);
  }
  const bound = BOTTLE_RADIUS - 1.6;
  for (let i = 0; i < atm.cloudShadows.length; i++) {
    const cs = atm.cloudShadows[i];
    const r = Math.hypot(cs.x, cs.z);
    assert.ok(r <= bound + 0.05, `cloud shadow ${i} exceeded bound: r=${r} > ${bound}`);
    const { pos } = extractMatrixScaleNorm(atm.cloudShadowInst, i);
    assert.ok(Math.abs(pos.y - (WATER_Y + 0.025)) < 1e-4, `expected y=${WATER_Y + 0.025}, got ${pos.y}`);
  }

  // Switch to sunset -> cloud shadows fade to invisible
  atm.setTimeMode('sunset');
  for (let i = 0; i < 40; i++) atm.update(0.1, 30 + i * 0.1);
  assert.equal(atm.cloudShadowInst.visible, false);
  assert.equal(atm.cloudShadowMat.opacity, 0);

  // Switch to night -> cloud shadows stay invisible
  atm.setTimeMode('night');
  for (let i = 0; i < 40; i++) atm.update(0.1, 40 + i * 0.1);
  assert.equal(atm.cloudShadowInst.visible, false);
  assert.equal(atm.cloudShadowMat.opacity, 0);
});

test('AtmosphereSystem chimney smoke syncs via syncTownLights, rises in day, hides at night, and culls near camera', () => {
  const scene = new THREE.Scene();
  const waterMat = new THREE.MeshLambertMaterial({ color: '#ffffff' });
  const atm = new AtmosphereSystem(scene, makeMockAssets(), waterMat);
  const st = makeBlankWorld();

  st.getTile(8, 8).level = 1;
  st.getTile(8, 8).building = { type: 'house', floors: 1 };
  st.getTile(11, 8).level = 1;
  st.getTile(11, 8).building = { type: 'onsen' };

  atm.syncTownLights(st);
  assert.equal(atm.chimneyAnchors.length, 2);

  // Advance daytime ~2.4s -> smoke puffs spawn and rise
  for (let i = 0; i < 48; i++) {
    atm.update(0.05, i * 0.05, { x: 20, y: 15, z: 20 }, st);
  }
  assert.equal(atm.chimneySmokeInst.visible, true);
  assert.ok(atm.chimneySmokeInst.count >= 2, `expected >= 2 puffs, got ${atm.chimneySmokeInst.count}`);

  // Near-camera cull on active puff 0
  const firstActive = atm.chimneyPuffs.find(p => p.active);
  assert.ok(firstActive);
  atm.update(0.016, 2.5, { x: firstActive.x, y: firstActive.y, z: firstActive.z }, st);
  const { maxScale } = extractMatrixScaleNorm(atm.chimneySmokeInst, 0);
  assert.ok(maxScale < 1e-5, `expected chimney puff near camera to cull to 0, got ${maxScale}`);

  // Switch to night -> chimney smoke becomes invisible with count 0
  atm.setTimeMode('night');
  for (let i = 0; i < 40; i++) {
    atm.update(0.1, 3 + i * 0.1, { x: 20, y: 15, z: 20 }, st);
  }
  assert.equal(atm.chimneySmokeInst.visible, false);
  assert.equal(atm.chimneySmokeInst.count, 0);
  assert.equal(atm.chimneySmokeMat.opacity, 0);
});

test('AtmosphereSystem resting petals/snow, weather switch reset to rain, and near-camera culling across particles', () => {
  const scene = new THREE.Scene();
  const waterMat = new THREE.MeshLambertMaterial({ color: '#ffffff' });
  const atm = new AtmosphereSystem(scene, makeMockAssets(), waterMat);
  const st = makeBlankWorld();
  const { wx, wz } = gridToWorld(8, 8);
  st.getTile(8, 8).level = 2;
  const expectedSurfY = 2 * LEVEL_H + 0.03;

  // Place particle 0 just above level-2 tile in sakura mode
  atm.setWeatherMode('sakura');
  const p0 = atm.weatherParticles[0];
  p0.x = wx;
  p0.z = wz;
  p0.y = expectedSurfY + 0.01;
  p0.restTimer = 0;

  atm.update(0.05, 0.05, { x: 20, y: 15, z: 20 }, st);
  assert.ok(p0.restTimer > 0, 'sakura petal should enter resting state upon hitting surfY');
  assert.ok(Math.abs(p0.y - expectedSurfY) < 1e-5, `expected restY=${expectedSurfY}, got ${p0.y}`);

  // While resting, placing camera right on p0 scales matrix to 0
  atm.update(0.05, 0.10, { x: p0.x, y: p0.y, z: p0.z }, st);
  const nearRest = extractMatrixScaleNorm(atm.weatherMesh, 0);
  assert.ok(nearRest.maxScale < 1e-5, `expected near-camera resting petal scale 0, got ${nearRest.maxScale}`);

  // Exhaust restTimer -> recycles back to sky
  p0.restTimer = 0.02;
  atm.update(0.05, 0.15, { x: 20, y: 15, z: 20 }, st);
  assert.equal(p0.restTimer, 0);
  assert.ok(p0.y >= 6.5, `expected recycled petal in sky, got y=${p0.y}`);

  // Snow also rests on ground
  atm.setWeatherMode('snow');
  p0.x = wx;
  p0.z = wz;
  p0.y = expectedSurfY + 0.01;
  atm.update(0.05, 0.20, { x: 20, y: 15, z: 20 }, st);
  assert.ok(p0.restTimer > 0, 'snowflake should rest on surfY');

  // Switching to rain resets all restTimers immediately and rain never rests
  atm.setWeatherMode('rain');
  assert.ok(atm.weatherParticles.every(p => p.restTimer === 0 && p.restDuration === 0));
  p0.x = wx;
  p0.z = wz;
  p0.y = 0.5;
  atm.update(0.05, 0.25, { x: 20, y: 15, z: 20 }, st);
  assert.equal(p0.restTimer, 0, 'rain must never rest');
  assert.ok(p0.y >= 6.5, `raindrop below 0.2 should recycle to sky, got y=${p0.y}`);

  // Raindrop near camera scales to 0 so it never smears across the lens
  p0.x = wx;
  p0.z = wz;
  p0.y = 3.0;
  atm.update(0.05, 0.30, { x: wx - 1.0 * 0.05, y: 3.0 - 7.8 * 0.05, z: wz }, st);
  const nearRain = extractMatrixScaleNorm(atm.weatherMesh, 0);
  assert.ok(nearRain.maxScale < 1e-5, `expected rain near camera to cull to 0, got ${nearRain.maxScale}`);

  // FX buckets & fireflies near-camera cull
  atm.spawnSteam(2, 1.5, 2, 1.0);
  atm.burstPetals(2, 1.5, 2, 1);
  atm.burstDust(2, 1.5, 2);
  atm.update(0.016, 0.30, { x: 2, y: 1.5, z: 2 }, st);
  assert.ok(extractMatrixScaleNorm(atm.steamInst, 0).maxScale < 1e-5);
  assert.ok(extractMatrixScaleNorm(atm.petalFxInst, 0).maxScale < 1e-5);
  assert.ok(extractMatrixScaleNorm(atm.dustInst, 0).maxScale < 1e-5);

  // Fireflies at night near-camera cull
  atm.setTimeMode('night');
  for (let i = 0; i < 40; i++) atm.update(0.1, 1 + i * 0.1, { x: 20, y: 15, z: 20 }, st);
  const f0 = atm.fireflies[0];
  const tNow = 5.2;
  const fx = f0.bx + Math.sin(tNow * 0.8 + f0.phase) * 0.45;
  const fy = f0.by + Math.sin(tNow * 1.3 + f0.phase) * 0.25;
  const fz = f0.bz + Math.cos(tNow * 0.7 + f0.phase) * 0.45;
  atm.update(0.016, tNow, { x: fx, y: fy, z: fz }, st);
  assert.ok(extractMatrixScaleNorm(atm.fireflyMesh, 0).maxScale < 1e-5);
});

test('SceneEffectsSystem near-camera culling and resting sakura stream petals', () => {
  const scene = new THREE.Scene();
  const sys = new SceneEffectsSystem(scene);
  const st = makeBlankWorld();
  const { wx, wz } = gridToWorld(8, 8);
  st.getTile(8, 8).level = 1;
  const surfY = 1 * LEVEL_H + 0.03;

  // Backward-compatible 6-arg call still works
  sys.burstOnsenSteam(wx, 1.2, wz, 1);
  sys.update(0.05, 'day', new Map(), st, null, 'clear');
  assert.equal(sys.onsenSteamInst.visible, true);
  assert.ok(extractMatrixScaleNorm(sys.onsenSteamInst, 0).maxScale > 0.05);

  // 7th arg cameraPos right at steam puff scales it to 0
  const activeSteam = sys._steamPool.find(s => s.active);
  assert.ok(activeSteam);
  sys.update(0.016, 'day', new Map(), st, null, 'clear', {
    x: activeSteam.x,
    y: activeSteam.y,
    z: activeSteam.z,
  });
  assert.ok(extractMatrixScaleNorm(sys.onsenSteamInst, 0).maxScale < 1e-5);

  // Sakura stream petal lands at surfY, rests ~1.5s flat, culls near camera, then expires
  const slot = sys._petalPool[0];
  slot.active = true;
  slot.isBurst = false;
  slot.x = wx;
  slot.y = surfY + 0.01;
  slot.z = wz;
  slot.vx = 0;
  slot.vy = -0.5;
  slot.vz = 0;
  slot.swayAmp = 0;
  slot.age = 0.3;
  slot.life = 2.0;
  slot.restTimer = 0;
  slot.restDuration = 0;

  sys.update(0.05, 'day', new Map(), st, null, 'clear', { x: 20, y: 15, z: 20 });
  assert.ok(slot.active && slot.restTimer > 0.9, `expected stream petal to rest ~1.5s, got restTimer=${slot.restTimer}`);
  assert.ok(Math.abs(slot.y - surfY) < 1e-5);
  assert.ok(extractMatrixScaleNorm(sys.petalInst, 0).maxScale > 0.5);

  // Near camera on resting stream petal -> scale 0
  sys.update(0.05, 'day', new Map(), st, null, 'clear', { x: slot.x, y: slot.y, z: slot.z });
  assert.ok(extractMatrixScaleNorm(sys.petalInst, 0).maxScale < 1e-5);

  // Final 0.5s shrinks gently, then deactivates after rest ends
  slot.restTimer = 0.25;
  sys.update(0.05, 'day', new Map(), st, null, 'clear', { x: 20, y: 15, z: 20 });
  const fading = extractMatrixScaleNorm(sys.petalInst, 0);
  assert.ok(fading.maxScale > 0 && fading.maxScale < 0.6, `expected fading scale < 0.6, got ${fading.maxScale}`);

  slot.restTimer = 0.02;
  sys.update(0.05, 'day', new Map(), st, null, 'clear', { x: 20, y: 15, z: 20 });
  assert.equal(slot.active, false);

  sys.dispose();
});
