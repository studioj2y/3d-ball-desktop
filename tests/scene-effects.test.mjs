import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import * as THREE from '../vendor/three.module.min.js';
import { DIR_E, DIR_W, LEVEL_H } from '../js/constants.js';
import { WorldState } from '../js/worldState.js';
import { gridToWorld } from '../js/railGraph.js';
import { evaluateScenes, buildSceneContext } from '../js/sceneRules.js';
import { AudioEngine } from '../js/audioEngine.js';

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
  computeFireworkInterval,
  findNearestSeaWorldPos,
  canLaunchManualFirework,
  computeSeagullCountForTime,
  computeOnsenSteamRate,
  shouldShowCapeFireflies,
  SceneEffectsSystem,
} = await import('../js/sceneEffects.js');
const { buildTileGroup, buildStaticWorldBatch, disposeStaticWorldBatch } = await import('../js/meshBuilder.js');
const { TrainAndLifeSystem, _TS_VILLAGER_THEMES } = await import('../js/trainSystem.js');

function makeBlankWorld() {
  const st = new WorldState('test_scene_effects');
  st.initBlank();
  return st;
}

function makeTestAssets() {
  const mats = new Map();
  const geos = new Map();
  return {
    mat(key) {
      if (!mats.has(key)) {
        if (key === 'lanternWarm') {
          mats.set(key, new THREE.MeshLambertMaterial({ color: '#ff9c5e', emissive: '#ff7b3b', emissiveIntensity: 0.55 }));
        } else if (key === 'lampWarm') {
          mats.set(key, new THREE.MeshLambertMaterial({ color: '#fff1c4', emissive: '#ffd573', emissiveIntensity: 0.65 }));
        } else if (key === 'contactShadow' || key === 'edgeAo') {
          mats.set(key, new THREE.MeshBasicMaterial({ color: '#241a14', transparent: true, opacity: 0.25, depthWrite: false }));
        } else if (key === 'foam') {
          mats.set(key, new THREE.MeshLambertMaterial({ color: '#f2fafc', transparent: true, opacity: 0.78 }));
        } else {
          mats.set(key, new THREE.MeshLambertMaterial({ color: '#ccbba8' }));
        }
      }
      return mats.get(key);
    },
    geo(key, factory) {
      if (!geos.has(key)) {
        const g = factory();
        g.userData = { ...(g.userData || {}), shared: true };
        geos.set(key, g);
      }
      return geos.get(key);
    },
    getPaletteRoofMat(colorId) {
      return this.mat(`roof_${colorId || 'slate'}`);
    },
  };
}

function makeMockAudioContext() {
  const createdOscs = [];
  const createdFilters = [];
  const createdSources = [];
  const createdGains = [];

  const makeParam = (initVal = 0) => {
    const events = [];
    return {
      value: initVal,
      events,
      setValueAtTime(v, t) {
        this.value = v;
        events.push({ op: 'set', v, t });
      },
      linearRampToValueAtTime(v, t) {
        events.push({ op: 'linear', v, t });
      },
      exponentialRampToValueAtTime(v, t) {
        events.push({ op: 'exp', v, t });
      },
      setTargetAtTime(v, t, tc) {
        events.push({ op: 'target', v, t, tc });
      },
    };
  };

  const ctx = {
    state: 'running',
    currentTime: 10.0,
    sampleRate: 44100,
    destination: { kind: 'dest' },
    createGain() {
      const g = { gain: makeParam(1), connect() {}, disconnect() {} };
      createdGains.push(g);
      return g;
    },
    createOscillator() {
      const o = {
        type: 'sine',
        frequency: makeParam(440),
        startedAt: null,
        stoppedAt: null,
        connect() {},
        start(t = 0) { this.startedAt = t; },
        stop(t = 0) { this.stoppedAt = t; },
      };
      createdOscs.push(o);
      return o;
    },
    createBiquadFilter() {
      const f = {
        type: 'lowpass',
        frequency: makeParam(1000),
        Q: makeParam(1),
        connect() {},
      };
      createdFilters.push(f);
      return f;
    },
    createBufferSource() {
      const s = {
        buffer: null,
        startedAt: null,
        stoppedAt: null,
        connect() {},
        start(t = 0) { this.startedAt = t; },
        stop(t = 0) { this.stoppedAt = t; },
      };
      createdSources.push(s);
      return s;
    },
  };
  return { ctx, createdOscs, createdFilters, createdSources, createdGains };
}

test('computeFireworkInterval returns null in day, 8..12s in sunset, 2..4s in night', () => {
  assert.equal(computeFireworkInterval('day'), null);
  assert.equal(computeFireworkInterval('day', () => 0.5), null);

  assert.equal(computeFireworkInterval('sunset', () => 0), 8);
  assert.equal(computeFireworkInterval('sunset', () => 0.5), 10);
  const sunsetHi = computeFireworkInterval('sunset', () => 0.9999);
  assert.ok(sunsetHi >= 8 && sunsetHi <= 12, `sunset interval ${sunsetHi} out of [8,12]`);

  assert.equal(computeFireworkInterval('night', () => 0), 2);
  assert.equal(computeFireworkInterval('night', () => 0.5), 3);
  const nightHi = computeFireworkInterval('night', () => 0.9999);
  assert.ok(nightHi >= 2 && nightHi <= 4, `night interval ${nightHi} out of [2,4]`);
});

test('findNearestSeaWorldPos picks closest level-0 water tile to festival road cells and handles empty/landfall fallback', () => {
  const st = makeBlankWorld();
  // Create a 4-cell land street at z=6, x=4..7, with land also at z=5 so z=7 is nearest sea
  const roadCells = [];
  for (let x = 4; x <= 7; x++) {
    st.getTile(x, 6).level = 1;
    st.getTile(x, 6).road = true;
    st.getTile(x, 5).level = 1;
    roadCells.push({ x, z: 6, level: 1 });
  }
  const nearest = findNearestSeaWorldPos(st, roadCells);
  // Nearest water tiles are at z=7 (adjacent to z=6 road)
  const expectedZ = gridToWorld(5, 7).wz;
  assert.ok(Math.abs(nearest.wz - expectedZ) < 1e-6, `expected wz=${expectedZ}, got ${nearest.wz}`);
  assert.ok(nearest.wx >= gridToWorld(4, 7).wx - 1e-6 && nearest.wx <= gridToWorld(7, 7).wx + 1e-6);

  // Fallback when there are zero water tiles inside bottle
  for (let z = 0; z < st.size; z++) {
    for (let x = 0; x < st.size; x++) {
      st.getTile(x, z).level = 1;
    }
  }
  const fb = findNearestSeaWorldPos(st, [], { wx: 1.5, wz: -2.0 });
  assert.ok(Number.isFinite(fb.wx) && Number.isFinite(fb.wz));

  const zeroFb = findNearestSeaWorldPos(null, []);
  assert.deepEqual(zeroFb, { wx: 0, wz: 0 });
});

test('canLaunchManualFirework respects 1.5s cooldown and blocks daytime launches', () => {
  assert.equal(canLaunchManualFirework('day', -Infinity, 10), false);
  assert.equal(canLaunchManualFirework('day', 0, 100), false);

  assert.equal(canLaunchManualFirework('sunset', -Infinity, 0), true);
  assert.equal(canLaunchManualFirework('sunset', 10.0, 11.49), false);
  assert.equal(canLaunchManualFirework('sunset', 10.0, 11.5), true);

  assert.equal(canLaunchManualFirework('night', 5.0, 5.5), false);
  assert.equal(canLaunchManualFirework('night', 5.0, 6.5), true);
  assert.equal(canLaunchManualFirework('night', 5.0, 7.0, 2.5), false);
  assert.equal(canLaunchManualFirework('night', 5.0, 7.5, 2.5), true);
});

test('SceneEffectsSystem obeys render invariants, pools particles/petals, and drives fireworks & sakura stream', () => {
  const scene = new THREE.Scene();
  const sys = new SceneEffectsSystem(scene);

  // Check group attached to scene and render invariants on every mesh/points
  assert.ok(scene.children.includes(sys.group));
  assert.ok(sys.fireworkPoints && sys.fireworkPoints.isPoints);
  assert.equal(sys.fireworkPoints.castShadow, false);
  assert.equal(sys.fireworkPoints.receiveShadow, false);
  assert.equal(sys.fireworkPoints.frustumCulled, false);
  assert.equal(sys.fireworkPoints.material.depthWrite, false);
  assert.equal(sys.fireworkPoints.material.transparent, true);
  assert.equal(sys.fireworkPoints.material.blending, THREE.AdditiveBlending);
  assert.equal(sys.fireworkPoints.material.vertexColors, true);
  assert.ok(sys.fireworkGeo.attributes.position.count <= 260);

  assert.ok(sys.petalInst && sys.petalInst.isInstancedMesh);
  assert.equal(sys.petalInst.castShadow, false);
  assert.equal(sys.petalInst.receiveShadow, false);
  assert.equal(sys.petalInst.frustumCulled, false);
  assert.equal(sys.petalInst.material.depthWrite, false);
  assert.equal(sys.petalInst.material.transparent, true);
  assert.ok(sys.petalInst.instanceMatrix.count <= 120);

  // Manual firework blocked during day, allowed at night with cooldown
  const audioCalls = [];
  const mockAudio = { playFirework: s => audioCalls.push(s) };

  assert.equal(sys.launchManualFirework(2, -2, 'day', mockAudio, 10), false);
  assert.equal(audioCalls.length, 0);

  assert.equal(sys.launchManualFirework(2, -2, 'night', mockAudio, 10), true);
  assert.deepEqual(audioCalls, [1.0]);
  assert.equal(sys.launchManualFirework(2, -2, 'night', mockAudio, 10.6), false);
  assert.equal(sys.launchManualFirework(2, -2, 'night', mockAudio, 11.6), true);
  assert.deepEqual(audioCalls, [1.0, 1.0]);

  sys.update(0.05, 'night', new Map(), null, mockAudio);
  assert.ok(sys.fireworkPoints.visible, 'fireworkPoints should be visible while particles active');

  // Step until rocket bursts (0.25s) and verify active drawRange > 10
  for (let i = 0; i < 6; i++) sys.update(0.05, 'day', new Map(), null, mockAudio);
  assert.ok(sys.fireworkGeo.drawRange.count > 10, `expected burst particles > 10, got ${sys.fireworkGeo.drawRange.count}`);

  // Burst approach petals emits ~24 petals
  sys.burstApproachPetals(1, 1.2, 1);
  sys.update(0.016, 'day', new Map(), null, null);
  assert.ok(sys.petalInst.visible);
  assert.ok(sys.petalInst.count >= 20, `expected >= 20 burst petals, got ${sys.petalInst.count}`);

  // Active sakura_approach streams downhill petals along stairEdges; active summer_festival schedules fireworks in night
  const st = makeBlankWorld();
  st.scenesUnlocked = true;
  for (let x = 4; x <= 7; x++) {
    st.getTile(x, 6).level = 1;
    st.getTile(x, 6).road = true;
    st.getTile(x, 5).level = 1;
    st.getTile(x, 5).building = { type: 'house', color: 'wood', floors: 1, variant: 0 };
  }
  st.getTile(10, 5).level = 2;
  st.getTile(10, 5).building = { type: 'shrine', color: 'vermilion', floors: 1, variant: 0 };
  st.getTile(10, 6).level = 2;
  st.getTile(10, 6).road = true;
  st.getTile(10, 7).level = 1;
  st.getTile(10, 7).road = true;
  for (const [sx, sz, slv] of [[9, 6, 2], [11, 6, 2], [9, 7, 1], [11, 7, 1]]) {
    st.getTile(sx, sz).level = slv;
    st.getTile(sx, sz).nature = { type: 'sakura', seed: sx + sz };
  }
  const activeScenes = evaluateScenes(st);
  assert.equal((activeScenes.get('summer_festival') || []).length, 1);
  assert.equal((activeScenes.get('sakura_approach') || []).length, 1);

  audioCalls.length = 0;
  for (let i = 0; i < 90; i++) {
    sys.update(0.05, 'night', activeScenes, st, mockAudio); // 4.5s total -> >= 1 auto firework
  }
  assert.ok(audioCalls.length >= 1, 'expected automatic festival firework in night mode');
  assert.ok(sys.petalInst.count > 0, 'expected continuous sakura petal stream along stairEdges');

  let petalInstDisposed = 0;
  const origPetalDispose = sys.petalInst.dispose.bind(sys.petalInst);
  sys.petalInst.dispose = () => {
    petalInstDisposed++;
    origPetalDispose();
  };

  sys.dispose();
  assert.equal(scene.children.includes(sys.group), false);
  assert.equal(petalInstDisposed, 1, 'SceneEffectsSystem.dispose should dispose petalInst');
});

test('AudioEngine.playFirework emits muted low sine thump followed ~220ms later by bandpass noise crackle', () => {
  const audio = new AudioEngine();
  const mock = makeMockAudioContext();
  audio.ctx = mock.ctx;
  audio.sfxGain = { kind: 'sfxGain', connect() {} };
  audio.noiseBuffer = { duration: 3 };

  audio.playFirework(0.8);
  assert.equal(mock.createdOscs.length, 1);
  const osc = mock.createdOscs[0];
  assert.equal(osc.type, 'sine');
  assert.equal(osc.frequency.events[0].v, 110);
  assert.equal(osc.frequency.events[1].v, 48);

  assert.equal(mock.createdSources.length, 1);
  const src = mock.createdSources[0];
  assert.ok(Math.abs((src.startedAt - 10.0) - 0.22) < 0.03, `expected ~220ms burst delay, got ${src.startedAt - 10.0}`);

  const bp = mock.createdFilters.find(f => f.type === 'bandpass');
  assert.ok(bp, 'expected bandpass filter for firework crackle');

  for (const g of mock.createdGains) {
    for (const ev of g.gain.events) {
      assert.ok(ev.v <= 0.18 * 0.8 + 1e-6, `gain ${ev.v} exceeded subtle cap`);
    }
  }

  // Disabled sfx -> silent no-op
  audio.settings.sfxEnabled = false;
  audio.playFirework(1.0);
  assert.equal(mock.createdOscs.length, 1);
});

test('meshBuilder threads opts.sceneContext through normal and popHinge buildTileGroup for stalls and lanterns', () => {
  const st = makeBlankWorld();
  st.scenesUnlocked = true;

  // Festival street at z=6 (x=4..7), houses at z=5 (x=4..7) covering all 4 stall goods variants (0..3)
  for (let x = 4; x <= 7; x++) {
    st.getTile(x, 6).level = 1;
    st.getTile(x, 6).road = true;
    st.getTile(x, 5).level = 1;
    st.getTile(x, 5).building = { type: 'house', color: 'wood', floors: 1, variant: 0 };
  }
  // Sakura approach at x=10, z=5..7
  st.getTile(10, 5).level = 2;
  st.getTile(10, 5).building = { type: 'shrine', color: 'vermilion', floors: 1, variant: 0 };
  st.getTile(10, 6).level = 2;
  st.getTile(10, 6).road = true;
  st.getTile(10, 7).level = 1;
  st.getTile(10, 7).road = true;
  for (const [sx, sz, slv] of [[9, 6, 2], [11, 6, 2], [9, 7, 1], [11, 7, 1]]) {
    st.getTile(sx, sz).level = slv;
    st.getTile(sx, sz).nature = { type: 'sakura', seed: sx + sz };
  }

  const active = evaluateScenes(st);
  const sceneContext = buildSceneContext(active);
  const assets = makeTestAssets();

  // Check normal and popHinge branches on festival stall house tiles
  const countsNormal = [];
  for (const x of [4, 5, 6, 7]) {
    const dyn = { crossings: [], lighthouses: [], onsens: [], trees: [], cats: [] };
    const grp = buildTileGroup(st, x, 5, assets, dyn, { popHinge: false, sceneContext });
    const stallMeshes = [];
    grp.traverse(o => {
      if (o.isMesh && o.userData?.interactType === 'festival_stall') stallMeshes.push(o);
    });
    assert.ok(stallMeshes.length >= 1, `house (${x},5) should produce festival_stall meshes`);
    for (const m of stallMeshes) {
      assert.equal(m.castShadow, false);
      assert.equal(m.userData.gx, x);
      assert.equal(m.userData.gz, 5);
    }
    countsNormal.push(stallMeshes.length);

    // PopHinge branch MUST also thread sceneContext and keep castShadow=false
    const dynPop = { crossings: [], lighthouses: [], onsens: [], trees: [], cats: [] };
    const popGrp = buildTileGroup(st, x, 5, assets, dynPop, { popHinge: true, sceneContext });
    const popStalls = [];
    popGrp.traverse(o => {
      if (o.isMesh && o.userData?.interactType === 'festival_stall') popStalls.push(o);
    });
    assert.ok(popStalls.length >= 1, `popHinge house (${x},5) should also produce festival_stall meshes`);
    for (const m of popStalls) {
      assert.equal(m.castShadow, false, 'popHinge stall mesh must keep castShadow=false after outer addCastShadow');
    }
  }

  // Verify festival road adds lanternWarm meshes with castShadow=false
  const dynRoad = { crossings: [], lighthouses: [], onsens: [], trees: [], cats: [] };
  const festRoadGrp = buildTileGroup(st, 4, 6, assets, dynRoad, { sceneContext });
  const lanternWarmMat = assets.mat('lanternWarm');
  const festLanterns = [];
  festRoadGrp.traverse(o => {
    if (o.isMesh && o.material === lanternWarmMat) festLanterns.push(o);
  });
  assert.ok(festLanterns.length >= 1, 'festival road tile should have lanternWarm meshes');
  for (const m of festLanterns) assert.equal(m.castShadow, false);

  // Verify sakura approach road adds lampWarm meshes tagged with sakura_approach and castShadow=false
  const dynSakura = { crossings: [], lighthouses: [], onsens: [], trees: [], cats: [] };
  const approachGrp = buildTileGroup(st, 10, 6, assets, dynSakura, { sceneContext });
  const approachMeshes = [];
  approachGrp.traverse(o => {
    if (o.isMesh && o.userData?.interactType === 'sakura_approach') approachMeshes.push(o);
  });
  assert.ok(approachMeshes.length >= 1, 'sakura approach road should produce sakura_approach tagged meshes');
  for (const m of approachMeshes) assert.equal(m.castShadow, false);

  // Verify static world batch merges cleanly without errors
  const batch = buildStaticWorldBatch([festRoadGrp, approachGrp]);
  assert.ok(batch.children.length > 0);
  disposeStaticWorldBatch(batch);
});

test('meshBuilder omits stone lanterns on Taiko bridges and offsets approach lanterns away from festival poles on overlapping roads', () => {
  const assets = makeTestAssets();

  // 1. Level-0 Taiko bridge in sakuraApproachRoads must NOT attach floating sakura_approach stone lanterns
  const stBridge = makeBlankWorld();
  stBridge.getTile(8, 7).level = 1;
  stBridge.getTile(8, 7).road = true;
  stBridge.getTile(8, 8).level = 0;
  stBridge.getTile(8, 8).road = true;
  stBridge.getTile(8, 9).level = 1;
  stBridge.getTile(8, 9).road = true;

  const bridgeSceneCtx = {
    festivalStalls: new Set(),
    festivalRoads: new Set(),
    sakuraApproachRoads: new Set(['8,7', '8,8', '8,9']),
    sakuraApproachTrees: new Set(),
  };
  const dynBridge = { crossings: [], lighthouses: [], onsens: [], trees: [], cats: [] };
  const bridgeGrp = buildTileGroup(stBridge, 8, 8, assets, dynBridge, { sceneContext: bridgeSceneCtx });
  const bridgeApproachMeshes = [];
  bridgeGrp.traverse(o => {
    if (o.isMesh && o.userData?.interactType === 'sakura_approach') bridgeApproachMeshes.push(o);
  });
  assert.equal(bridgeApproachMeshes.length, 0, 'level-0 Taiko bridge must not attach floating sakura_approach lanterns');

  // 2. Overlapping festival + sakura_approach land road on even parity (gx + gz) % 2 === 0 (both E-W and N-S)
  for (const isNsCase of [false, true]) {
    const stOverlap = makeBlankWorld();
    const cx = 6;
    const cz = 6; // 6 + 6 = 12 (even parity -> festival road builds poles at (0, ..., ±0.35))
    stOverlap.getTile(cx, cz).level = 1;
    stOverlap.getTile(cx, cz).road = true;
    if (isNsCase) {
      stOverlap.getTile(cx, cz - 1).level = 1;
      stOverlap.getTile(cx, cz - 1).road = true;
      stOverlap.getTile(cx, cz + 1).level = 1;
      stOverlap.getTile(cx, cz + 1).road = true;
    } else {
      stOverlap.getTile(cx - 1, cz).level = 1;
      stOverlap.getTile(cx - 1, cz).road = true;
      stOverlap.getTile(cx + 1, cz).level = 1;
      stOverlap.getTile(cx + 1, cz).road = true;
    }
    const overlapCtx = {
      festivalStalls: new Set(),
      festivalRoads: new Set([`${cx},${cz}`]),
      sakuraApproachRoads: new Set([`${cx},${cz}`]),
      sakuraApproachTrees: new Set(),
    };
    const dynOverlap = { crossings: [], lighthouses: [], onsens: [], trees: [], cats: [] };
    const overlapGrp = buildTileGroup(stOverlap, cx, cz, assets, dynOverlap, { sceneContext: overlapCtx });
    overlapGrp.updateMatrixWorld(true);

    const woodDarkMat = assets.mat('woodDark');
    const tileY = LEVEL_H + 0.015;
    const poleVerts = [];
    const approachVerts = [];
    const tmp = new THREE.Vector3();
    const invGroup = new THREE.Matrix4().copy(overlapGrp.matrixWorld).invert();
    const toLocal = new THREE.Matrix4();
    overlapGrp.traverse(o => {
      if (!o.isMesh || !o.geometry?.attributes?.position) return;
      toLocal.multiplyMatrices(invGroup, o.matrixWorld);
      const pos = o.geometry.attributes.position;
      if (o.material === woodDarkMat) {
        for (let i = 0; i < pos.count; i++) {
          tmp.fromBufferAttribute(pos, i).applyMatrix4(toLocal);
          if (tmp.y < tileY + 0.30) {
            poleVerts.push({ x: tmp.x, z: tmp.z });
          }
        }
      }
      if (o.userData?.interactType === 'sakura_approach') {
        for (let i = 0; i < pos.count; i++) {
          tmp.fromBufferAttribute(pos, i).applyMatrix4(toLocal);
          approachVerts.push({ x: tmp.x, z: tmp.z });
        }
      }
    });

    assert.ok(poleVerts.length >= 12, 'expected festival pole vertices on even-parity overlapping road');
    assert.ok(approachVerts.length >= 16, 'expected sakura_approach stone lantern vertices');
    for (const p of poleVerts) {
      for (const a of approachVerts) {
        const dist = Math.hypot(p.x - a.x, p.z - a.z);
        assert.ok(dist >= 0.12, `approach lantern vertex (${a.x.toFixed(3)},${a.z.toFixed(3)}) overlaps festival pole vertex (${p.x.toFixed(3)},${p.z.toFixed(3)}), dist=${dist.toFixed(3)}`);
      }
    }
  }
});

test('trainSystem adds 3 yukata themes, exposes raycastable villagerArchInsts, and summons nearest villager to stall', () => {
  assert.equal(_TS_VILLAGER_THEMES.length, 8);
  for (const idx of [5, 6, 7]) {
    assert.ok(_TS_VILLAGER_THEMES[idx].obi, `yukata theme ${idx} should define obi color`);
  }
  assert.equal(_TS_VILLAGER_THEMES[7].hatStyle, 'hachimaki');

  const st = makeBlankWorld();
  st.scenesUnlocked = true;
  for (let x = 4; x <= 8; x++) {
    st.getTile(x, 6).level = 1;
    st.getTile(x, 6).road = true;
    if (x <= 7) {
      st.getTile(x, 5).level = 1;
      st.getTile(x, 5).building = { type: 'house', color: 'wood', floors: 1, variant: 0 };
    }
  }
  const active = evaluateScenes(st);
  const sceneContext = buildSceneContext(active);

  const scene = new THREE.Scene();
  const trainSys = new TrainAndLifeSystem(scene);
  trainSys.rebuildCritters(st, sceneContext);

  assert.ok(trainSys.villagers.length > 0);
  const hitMeshes = trainSys.getVillagerHitMeshes();
  assert.ok(hitMeshes.length > 0);
  for (const inst of hitMeshes) {
    assert.equal(inst.raycast, THREE.InstancedMesh.prototype.raycast);
    assert.ok(Array.isArray(inst.userData._villagerBucket));
    assert.equal(inst.userData._villagerBucket.length, inst.count);
  }
  assert.ok(trainSys.villagers.some(v => v.inFestival && v.archIdx >= 5 && v.archIdx <= 7));

  // Step once so collisions separate any co-located spawns, then verify Raycaster maps back via resolveVillagerFromHit
  const dynRefs = { crossings: [], lighthouses: [], onsens: [], trees: [], cats: [] };
  trainSys.update(0.016, 0, st, dynRefs, 0, {});
  const targetV = trainSys.villagers[0];
  const ray = new THREE.Raycaster(
    new THREE.Vector3(targetV.px, targetV.py + 0.10, targetV.pz + 1.0),
    new THREE.Vector3(0, 0, -1)
  );
  const hits = ray.intersectObjects(hitMeshes, false);
  assert.ok(hits.length > 0, 'raycaster should hit villager InstancedMesh');
  const resolved0 = trainSys.resolveVillagerFromHit(hits[0]);
  assert.ok(resolved0 && trainSys.villagers.includes(resolved0), 'resolved hit should map to a villager');
  assert.equal(resolved0.id, hits[0].object.userData._villagerBucket[hits[0].instanceId].id);
  assert.ok(
    hits.some(h => trainSys.resolveVillagerFromHit(h)?.id === targetV.id),
    'ray aimed at targetV should include targetV in resolved hits'
  );
  assert.equal(trainSys.resolveVillagerFromHit(null), null);

  // Trigger boundingSphere caching on every hitMesh, then move villagers 100 frames (5.0s)
  // and verify raycasting STILL hits every moved villager (no stale boundingSphere early-out)
  ray.set(new THREE.Vector3(0, 0.7, 5), new THREE.Vector3(0, 0, -1));
  ray.intersectObjects(hitMeshes, false);

  for (let step = 1; step <= 100; step++) {
    trainSys.update(0.05, step * 0.05, st, dynRefs, 0, {});
  }
  for (const v of trainSys.villagers) {
    ray.set(new THREE.Vector3(v.px, v.py + 0.10, v.pz + 1.0), new THREE.Vector3(0, 0, -1));
    const movedHits = ray.intersectObjects([v.inst], false);
    assert.ok(
      movedHits.some(h => trainSys.resolveVillagerFromHit(h)?.id === v.id),
      `moved villager id=${v.id} (archIdx=${v.archIdx}) at (${v.px.toFixed(2)},${v.pz.toFixed(2)}) must remain raycastable`
    );
  }

  // Summon nearest villager to stall (7, 5) and step update until arrival + emote
  const summoned = trainSys.summonNearestFestivalVillagerToStall(7, 5, st);
  assert.equal(summoned, true);
  const goalV = trainSys.villagers.find(v => v.forcedGoal);
  assert.ok(goalV, 'expected one villager to receive forcedGoal');

  const emotes = [];
  for (let step = 101; step < 220; step++) {
    trainSys.update(0.05, step * 0.05, st, dynRefs, 0, {
      onVillagerEmote: (_x, _y, _z, emoji) => emotes.push(emoji),
    });
  }
  assert.ok(
    emotes.some(e => e === '🍡' || e === '🏮' || e === '🍧'),
    `expected happy stall emote in ['🍡','🏮','🍧'], got ${JSON.stringify(emotes)}`
  );
});

test('Phase 2 scene effect helpers: computeSeagullCountForTime, computeOnsenSteamRate, shouldShowCapeFireflies', () => {
  assert.equal(computeSeagullCountForTime('day'), 6);
  assert.equal(computeSeagullCountForTime('sunset'), 3);
  assert.equal(computeSeagullCountForTime('night'), 0);

  const snowRate = computeOnsenSteamRate('snow');
  const clearRate = computeOnsenSteamRate('clear');
  const rainRate = computeOnsenSteamRate('rain');
  assert.equal(snowRate, 12);
  assert.equal(clearRate, 5.5);
  assert.equal(rainRate, 5.5);
  assert.ok(snowRate > clearRate && clearRate > 0);

  assert.equal(shouldShowCapeFireflies('day'), false);
  assert.equal(shouldShowCapeFireflies('sunset'), true);
  assert.equal(shouldShowCapeFireflies('night'), true);
});

test('SceneEffectsSystem exposes pooled seagullInst, onsenSteamInst, capeFireflyPoints, capeStarPoints with render invariants, lifecycle, and interactions', () => {
  const scene = new THREE.Scene();
  const sys = new SceneEffectsSystem(scene);

  // Verify render invariants on all 4 new dynamic pools
  for (const [label, obj] of [
    ['seagullInst', sys.seagullInst],
    ['onsenSteamInst', sys.onsenSteamInst],
    ['capeFireflyPoints', sys.capeFireflyPoints],
    ['capeStarPoints', sys.capeStarPoints],
  ]) {
    assert.ok(obj, `${label} must exist on SceneEffectsSystem`);
    assert.equal(obj.castShadow, false, `${label}.castShadow must be false`);
    assert.equal(obj.receiveShadow, false, `${label}.receiveShadow must be false`);
    assert.equal(obj.frustumCulled, false, `${label}.frustumCulled must be false`);
    assert.equal(obj.material.depthWrite, false, `${label}.material.depthWrite must be false`);
    assert.notEqual(obj.raycast, THREE.Mesh.prototype.raycast, `${label}.raycast must be disabled`);
    assert.notEqual(obj.raycast, THREE.InstancedMesh.prototype.raycast, `${label}.raycast must be disabled`);
    assert.notEqual(obj.raycast, THREE.Points.prototype.raycast, `${label}.raycast must be disabled`);
  }

  assert.ok(sys.seagullInst.isInstancedMesh && sys.seagullInst.instanceMatrix.count <= 12);
  assert.ok(sys.onsenSteamInst.isInstancedMesh && sys.onsenSteamInst.instanceMatrix.count <= 48);
  assert.ok(sys.capeFireflyPoints.isPoints && sys.capeFireflyPoints.geometry.attributes.position.count <= 80);
  assert.equal(sys.capeFireflyPoints.material.blending, THREE.AdditiveBlending);
  assert.ok(sys.capeStarPoints.isPoints && sys.capeStarPoints.geometry.attributes.position.count <= 60);
  assert.equal(sys.capeStarPoints.material.blending, THREE.AdditiveBlending);

  // Build world with harbor_market, snow_onsen, and starlight_cape
  const st = makeBlankWorld();
  st.scenesUnlocked = true;

  // Harbor market at z=6 (road) / z=5 (houses), z=7 water
  for (let x = 4; x <= 6; x++) {
    st.getTile(x, 6).level = 1;
    st.getTile(x, 6).road = true;
    st.getTile(x, 5).level = 1;
    st.getTile(x, 5).building = { type: 'house', color: 'slate', floors: 1, variant: 0 };
  }
  // Snow onsen at (10, 6)
  st.getTile(10, 6).level = 1;
  st.getTile(10, 6).building = { type: 'onsen', color: 'wood', floors: 1, variant: 0 };
  st.getTile(10, 7).level = 1;
  st.getTile(10, 7).road = true;
  for (const [px, pz] of [[9, 6], [11, 6], [10, 5]]) {
    st.getTile(px, pz).level = 1;
    st.getTile(px, pz).nature = { type: 'pine', seed: px + pz };
  }
  // Starlight cape at (13, 10)
  st.getTile(13, 10).level = 1;
  st.getTile(13, 10).building = { type: 'lighthouse', color: 'slate', floors: 1, variant: 0 };
  st.getTile(12, 10).level = 1;
  st.getTile(12, 10).road = true;
  st.getTile(13, 9).level = 1;
  st.getTile(13, 9).nature = { type: 'flowers', seed: 1 };
  st.getTile(12, 9).level = 1;
  st.getTile(12, 9).nature = { type: 'pine', seed: 2 };

  const active = evaluateScenes(st);
  assert.equal((active.get('harbor_market') || []).length, 1);
  assert.equal((active.get('snow_onsen') || []).length, 1);
  assert.equal((active.get('starlight_cape') || []).length, 1);

  const audioCalls = { gull: 0, firefly: 0 };
  const mockAudio = {
    playSeagull() { audioCalls.gull++; },
    playFireflyChime() { audioCalls.firefly++; },
  };

  // Daytime: seagulls = 6, cape fireflies & stars hidden, onsen steam rising
  for (let i = 0; i < 12; i++) {
    sys.update(0.08, 'day', active, st, mockAudio, 'clear');
  }
  assert.equal(sys.seagullInst.visible, true);
  assert.equal(sys.seagullInst.count, 6);
  assert.equal(sys.onsenSteamInst.visible, true);
  assert.ok(sys.onsenSteamInst.count > 0);
  const clearSteamCount = sys.onsenSteamInst.count;
  assert.equal(sys.capeFireflyPoints.visible, false);
  assert.equal(sys.capeStarPoints.visible, false);

  // Sunset: seagulls = 3, cape fireflies & stars visible
  sys.update(0.08, 'sunset', active, st, mockAudio, 'clear');
  assert.equal(sys.seagullInst.visible, true);
  assert.equal(sys.seagullInst.count, 3);
  assert.equal(sys.capeFireflyPoints.visible, true);
  assert.ok(sys.capeFireflyPoints.geometry.drawRange.count > 0);
  assert.equal(sys.capeStarPoints.visible, true);
  assert.ok(sys.capeStarPoints.geometry.drawRange.count > 0);

  // Night + snow weather: seagulls hidden (0), snow steam denser, cape fireflies & stars active
  for (let i = 0; i < 16; i++) {
    sys.update(0.08, 'night', active, st, mockAudio, 'snow');
  }
  assert.equal(sys.seagullInst.visible, false);
  assert.equal(sys.seagullInst.count, 0);
  assert.ok(sys.onsenSteamInst.count >= clearSteamCount, 'snow steam should be at least as dense as clear');
  assert.equal(sys.capeFireflyPoints.visible, true);
  assert.equal(sys.capeStarPoints.visible, true);

  // Interactive methods:
  // 1. scatterHarborGulls during daytime excites gulls and triggers audio.playSeagull
  sys.update(0.05, 'day', active, st, mockAudio, 'clear');
  const harborCenter = gridToWorld(5, 7);
  sys.scatterHarborGulls(harborCenter.wx, harborCenter.wz, mockAudio);
  assert.equal(audioCalls.gull, 1);
  sys.update(0.05, 'day', active, st, mockAudio, 'clear');
  assert.equal(sys.seagullInst.visible, true);

  // 2. burstOnsenSteam bursts puffs even when scene absent
  sys.update(0.05, 'day', new Map(), st, mockAudio, 'clear');
  const onsenPos = gridToWorld(10, 6);
  sys.burstOnsenSteam(onsenPos.wx, 0.8, onsenPos.wz, 14);
  sys.update(0.02, 'day', new Map(), st, mockAudio, 'clear');
  assert.equal(sys.onsenSteamInst.visible, true);
  assert.ok(sys.onsenSteamInst.count >= 12);

  // 3. burstCapeFireflies returns false in day (no chime), true in night (chime + visible)
  const capePos = gridToWorld(13, 10);
  assert.equal(sys.burstCapeFireflies(capePos.wx, 0.8, capePos.wz, mockAudio, 'day'), false);
  assert.equal(audioCalls.firefly, 0);
  assert.equal(sys.burstCapeFireflies(capePos.wx, 0.8, capePos.wz, mockAudio, 'night'), true);
  assert.equal(audioCalls.firefly, 1);
  sys.update(0.02, 'night', new Map(), st, mockAudio, 'clear');
  assert.equal(sys.capeFireflyPoints.visible, true);
  assert.ok(sys.capeFireflyPoints.geometry.drawRange.count >= 10);

  // Absence of scenes hides seagulls and cape stars immediately; switching to day hides fireflies
  sys.update(0.05, 'day', new Map(), st, mockAudio, 'clear');
  assert.equal(sys.seagullInst.visible, false);
  assert.equal(sys.capeFireflyPoints.visible, false);
  assert.equal(sys.capeStarPoints.visible, false);

  // Pool cap check: 3 harbor_market instances in daytime clamp seagulls to max 12
  const multiHarborMap = new Map([
    ['harbor_market', [
      { waterCells: [{ x: 4, z: 7, level: 0 }] },
      { waterCells: [{ x: 8, z: 7, level: 0 }] },
      { waterCells: [{ x: 12, z: 7, level: 0 }] },
    ]],
  ]);
  sys.update(0.05, 'day', multiHarborMap, st, mockAudio, 'clear');
  assert.equal(sys.seagullInst.count, 12, 'multiple harbor instances must clamp gull count to pool max 12');

  // Dispose cleans up new InstancedMeshes as well
  let gullDisposed = 0;
  let steamDisposed = 0;
  const origGullDisp = sys.seagullInst.dispose.bind(sys.seagullInst);
  const origSteamDisp = sys.onsenSteamInst.dispose.bind(sys.onsenSteamInst);
  sys.seagullInst.dispose = () => { gullDisposed++; origGullDisp(); };
  sys.onsenSteamInst.dispose = () => { steamDisposed++; origSteamDisp(); };
  sys.dispose();
  assert.equal(gullDisposed, 1);
  assert.equal(steamDisposed, 1);
});

test('SceneEffectsSystem aligns active seagull world forward (+Z) with orbital horizontal displacement across consecutive updates', () => {
  const scene = new THREE.Scene();
  const sys = new SceneEffectsSystem(scene);
  const st = makeBlankWorld();
  st.scenesUnlocked = true;
  for (let x = 4; x <= 6; x++) {
    st.getTile(x, 6).level = 1;
    st.getTile(x, 6).road = true;
    st.getTile(x, 5).level = 1;
    st.getTile(x, 5).building = { type: 'house', color: 'slate', floors: 1, variant: 0 };
  }
  const active = evaluateScenes(st);

  // Step 1: initialize active gulls
  sys.update(0.016, 'day', active, st, null, 'clear');
  assert.equal(sys.seagullInst.count, 6);

  const m0 = new THREE.Matrix4();
  const p0List = [];
  for (let i = 0; i < sys.seagullInst.count; i++) {
    sys.seagullInst.getMatrixAt(i, m0);
    p0List.push(new THREE.Vector3().setFromMatrixPosition(m0));
  }

  // Step 2: advance by small dt and check forward alignment + inward banking + dummy Euler order reset
  sys.update(0.016, 'day', active, st, null, 'clear');
  assert.equal(sys._dummy.rotation.order, 'XYZ', '_dummy.rotation.order must be reset to XYZ after gull updates');

  const m1 = new THREE.Matrix4();
  const p1 = new THREE.Vector3();
  const q1 = new THREE.Quaternion();
  const s1 = new THREE.Vector3();
  const worldForward = new THREE.Vector3();
  const worldUp = new THREE.Vector3();
  const harborCenter = gridToWorld(5, 7);

  for (let i = 0; i < sys.seagullInst.count; i++) {
    sys.seagullInst.getMatrixAt(i, m1);
    m1.decompose(p1, q1, s1);

    const dx = p1.x - p0List[i].x;
    const dz = p1.z - p0List[i].z;
    const dispLen = Math.hypot(dx, dz);
    assert.ok(dispLen > 1e-4, `gull ${i} must move horizontally over dt`);

    worldForward.set(0, 0, 1).applyQuaternion(q1);
    const fwdLen = Math.hypot(worldForward.x, worldForward.z);
    assert.ok(fwdLen > 0.5, `gull ${i} world forward should have strong horizontal component`);

    const dotXZ = (worldForward.x / fwdLen) * (dx / dispLen) + (worldForward.z / fwdLen) * (dz / dispLen);
    assert.ok(dotXZ > 0.9, `gull ${i} world forward XZ dot displacement = ${dotXZ.toFixed(4)} (expected > 0.9)`);

    // Verify inward banking toward harbor orbit center
    worldUp.set(0, 1, 0).applyQuaternion(q1);
    const toCenterX = harborCenter.wx - p1.x;
    const toCenterZ = harborCenter.wz - p1.z;
    const bankInward = worldUp.x * toCenterX + worldUp.z * toCenterZ;
    assert.ok(bankInward > 0, `gull ${i} should bank inward toward orbit center (got ${bankInward.toFixed(4)})`);
  }

  sys.dispose();
});
