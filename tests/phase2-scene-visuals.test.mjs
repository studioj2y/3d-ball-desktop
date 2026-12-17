import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import * as THREE from '../vendor/three.module.min.js';
import { WorldState } from '../js/worldState.js';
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
  buildTileGroup,
  buildStaticWorldBatch,
  disposeStaticWorldBatch,
  applyWatercolorToon,
  resolveMaterialToneProfile,
} = await import('../js/meshBuilder.js');

function makeBlankWorld() {
  const st = new WorldState('test_phase2_scene_visuals');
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
        } else if (key === 'harborBlue') {
          const m = new THREE.MeshLambertMaterial({ color: '#4d7ea8' });
          applyWatercolorToon(m, { toneProfile: resolveMaterialToneProfile(key) });
          mats.set(key, m);
        } else if (key === 'harborCream') {
          const m = new THREE.MeshLambertMaterial({ color: '#f5f1e6' });
          applyWatercolorToon(m, { toneProfile: resolveMaterialToneProfile(key) });
          mats.set(key, m);
        } else {
          const m = new THREE.MeshLambertMaterial({ color: '#ccbba8' });
          applyWatercolorToon(m, { toneProfile: resolveMaterialToneProfile(key) });
          mats.set(key, m);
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
    currentTime: 20.0,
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
  };
  return { ctx, createdOscs, createdFilters, createdGains };
}

test('Phase 2 static scene decorations build harbor_market, snow_onsen, and starlight_cape props and batch cleanly', () => {
  const st = makeBlankWorld();
  st.scenesUnlocked = true;

  // 1. Harbor market: coastal road at z=6 (x=4..6) bordering water at z=7, houses at z=5 (x=4..6)
  for (let x = 4; x <= 6; x++) {
    st.getTile(x, 6).level = 1;
    st.getTile(x, 6).road = true;
    st.getTile(x, 5).level = 1;
    st.getTile(x, 5).building = { type: 'house', color: 'slate', floors: 1, variant: 0 };
  }

  // 2. Snow onsen: onsen at (10, 6) with road at (10, 7) and 3 pines around
  st.getTile(10, 6).level = 1;
  st.getTile(10, 6).building = { type: 'onsen', color: 'wood', floors: 1, variant: 0 };
  st.getTile(10, 7).level = 1;
  st.getTile(10, 7).road = true;
  for (const [px, pz] of [[9, 6], [11, 6], [10, 5]]) {
    st.getTile(px, pz).level = 1;
    st.getTile(px, pz).nature = { type: 'pine', seed: px + pz };
  }

  // 3. Starlight cape: lighthouse at (13, 10) with coastal road at (12, 10), 2 flowers, open water adjacent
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

  const sceneContext = buildSceneContext(active);
  const assets = makeTestAssets();
  const makeDyn = () => ({ crossings: [], lighthouses: [], onsens: [], trees: [], cats: [] });

  // Verify harbor_market house stall (normal + popHinge)
  const harborHouseGrp = buildTileGroup(st, 5, 5, assets, makeDyn(), { sceneContext });
  const harborHouseMeshes = [];
  harborHouseGrp.traverse(o => {
    if (o.isMesh && o.userData?.interactType === 'harbor_market') harborHouseMeshes.push(o);
  });
  assert.ok(harborHouseMeshes.length >= 2, 'harbor house should produce harbor_market stall meshes');
  assert.ok(harborHouseMeshes.every(m => m.userData.harborStall === true), 'harbor house stall meshes must set userData.harborStall = true');
  assert.ok(harborHouseMeshes.every(m => m.castShadow === false), 'harbor stall meshes must keep castShadow=false');
  assert.equal(resolveMaterialToneProfile('harborBlue'), 'wood');
  assert.equal(resolveMaterialToneProfile('harborCream'), 'wood');

  const harborHousePop = buildTileGroup(st, 5, 5, assets, makeDyn(), { popHinge: true, sceneContext });
  const harborPopMeshes = [];
  harborHousePop.traverse(o => {
    if (o.isMesh && o.userData?.harborStall === true) harborPopMeshes.push(o);
  });
  assert.ok(harborPopMeshes.length >= 2, 'popHinge harbor house should also produce harborStall meshes');
  assert.ok(harborPopMeshes.every(m => m.castShadow === false));

  // Verify harbor_market coastal road crates & baskets
  const harborRoadGrp = buildTileGroup(st, 5, 6, assets, makeDyn(), { sceneContext });
  const harborRoadMeshes = [];
  harborRoadGrp.traverse(o => {
    if (o.isMesh && o.userData?.interactType === 'harbor_market') harborRoadMeshes.push(o);
  });
  assert.ok(harborRoadMeshes.length >= 1, 'harbor coastal road should produce harbor_market meshes');
  assert.ok(harborRoadMeshes.every(m => m.castShadow === false));

  // Verify snow_onsen bamboo fence, warm courtyard paper lanterns, and bath stool/bucket
  const snowOnsenGrp = buildTileGroup(st, 10, 6, assets, makeDyn(), { sceneContext });
  const snowOnsenMeshes = [];
  const lanternWarmMat = assets.mat('lanternWarm');
  const lampWarmMat = assets.mat('lampWarm');
  let hasGlowLantern = false;
  snowOnsenGrp.traverse(o => {
    if (o.isMesh && o.userData?.interactType === 'snow_onsen') {
      snowOnsenMeshes.push(o);
      if (o.material === lanternWarmMat || o.material === lampWarmMat) {
        hasGlowLantern = true;
      }
    }
  });
  assert.ok(snowOnsenMeshes.length >= 2, 'snow_onsen tile should produce snow_onsen courtyard meshes');
  assert.ok(hasGlowLantern, 'snow_onsen should attach warm courtyard paper lanterns using emissive lantern material');
  assert.ok(snowOnsenMeshes.every(m => m.castShadow === false));

  // Verify starlight_cape road railing posts & cape bench
  const capeRoadGrp = buildTileGroup(st, 12, 10, assets, makeDyn(), { sceneContext });
  const capeRoadMeshes = [];
  capeRoadGrp.traverse(o => {
    if (o.isMesh && o.userData?.interactType === 'starlight_cape') capeRoadMeshes.push(o);
  });
  assert.ok(capeRoadMeshes.length >= 1, 'starlight_cape road should produce starlight_cape viewing railing & bench meshes');
  assert.ok(capeRoadMeshes.every(m => m.castShadow === false));

  // Verify buildStaticWorldBatch merges all new decorations cleanly without throwing
  const batch = buildStaticWorldBatch([harborHouseGrp, harborRoadGrp, snowOnsenGrp, capeRoadGrp]);
  assert.ok(batch.children.length > 0, 'buildStaticWorldBatch should produce merged static meshes');
  disposeStaticWorldBatch(batch);
});

test('Review Focus #3: festivalStall takes precedence over harborStall on overlapping house cell (zero harborStall meshes)', () => {
  const st = makeBlankWorld();
  st.getTile(6, 5).level = 1;
  st.getTile(6, 5).building = { type: 'house', color: 'wood', floors: 1, variant: 0 };
  st.getTile(6, 6).level = 1;
  st.getTile(6, 6).road = true;

  const overlapCtx = {
    festivalStalls: new Set(['6,5']),
    festivalRoads: new Set(['6,6']),
    sakuraApproachRoads: new Set(),
    sakuraApproachTrees: new Set(),
    harborStalls: new Set(['6,5']),
    harborCoastRoads: new Set(['6,6']),
    snowOnsenCells: new Set(),
    snowOnsenRoads: new Set(),
    starlightCapeRoads: new Set(),
    starlightCapeFlora: new Set(),
  };

  const assets = makeTestAssets();
  for (const popHinge of [false, true]) {
    const dyn = { crossings: [], lighthouses: [], onsens: [], trees: [], cats: [] };
    const grp = buildTileGroup(st, 6, 5, assets, dyn, { popHinge, sceneContext: overlapCtx });
    let festivalCount = 0;
    let harborStallCount = 0;
    let harborInteractCount = 0;
    grp.traverse(o => {
      if (!o.isMesh) return;
      if (o.userData?.interactType === 'festival_stall') festivalCount++;
      if (o.userData?.harborStall) harborStallCount++;
      if (o.userData?.interactType === 'harbor_market') harborInteractCount++;
    });
    assert.ok(festivalCount >= 1, `expected festival_stall meshes (popHinge=${popHinge})`);
    assert.equal(harborStallCount, 0, `harborStall count MUST be 0 when festivalStall overlaps (popHinge=${popHinge})`);
    assert.equal(harborInteractCount, 0, `harbor_market meshes MUST NOT be attached on overlapping house (popHinge=${popHinge})`);
  }

  // Control check: removing festivalStalls from same house cell lets harborStall attach cleanly
  overlapCtx.festivalStalls.clear();
  const ctrlDyn = { crossings: [], lighthouses: [], onsens: [], trees: [], cats: [] };
  const ctrlGrp = buildTileGroup(st, 6, 5, assets, ctrlDyn, { sceneContext: overlapCtx });
  let ctrlHarborStall = 0;
  ctrlGrp.traverse(o => {
    if (o.isMesh && o.userData?.harborStall === true) ctrlHarborStall++;
  });
  assert.ok(ctrlHarborStall >= 2, 'removing festival overlap should restore harborStall meshes on house tile');

  // Overlapping coastal road (harborCoastRoads + starlightCapeRoads) and Taiko bridge batch cleanly
  const stBridge = makeBlankWorld();
  stBridge.getTile(8, 7).level = 1;
  stBridge.getTile(8, 7).road = true;
  stBridge.getTile(8, 8).level = 0;
  stBridge.getTile(8, 8).road = true;
  stBridge.getTile(8, 9).level = 1;
  stBridge.getTile(8, 9).road = true;
  const multiRoadCtx = {
    festivalStalls: new Set(),
    festivalRoads: new Set(),
    sakuraApproachRoads: new Set(),
    sakuraApproachTrees: new Set(),
    harborStalls: new Set(),
    harborCoastRoads: new Set(['8,7', '8,8']),
    snowOnsenCells: new Set(),
    snowOnsenRoads: new Set(),
    starlightCapeRoads: new Set(['8,7', '8,8']),
    starlightCapeFlora: new Set(),
  };
  const makeDyn = () => ({ crossings: [], lighthouses: [], onsens: [], trees: [], cats: [] });
  const landMultiGrp = buildTileGroup(stBridge, 8, 7, assets, makeDyn(), { sceneContext: multiRoadCtx });
  const bridgeMultiGrp = buildTileGroup(stBridge, 8, 8, assets, makeDyn(), { sceneContext: multiRoadCtx });
  for (const grp of [landMultiGrp, bridgeMultiGrp]) {
    let hasHarbor = false;
    let hasCape = false;
    grp.traverse(o => {
      if (o.isMesh && o.userData?.interactType === 'harbor_market') hasHarbor = true;
      if (o.isMesh && o.userData?.interactType === 'starlight_cape') hasCape = true;
    });
    assert.ok(hasHarbor && hasCape, 'overlapping harbor + cape road/bridge should attach both prop groups cleanly');
  }
  const multiBatch = buildStaticWorldBatch([landMultiGrp, bridgeMultiGrp]);
  assert.ok(multiBatch.children.length > 0);
  disposeStaticWorldBatch(multiBatch);
});

test('AudioEngine exposes playStationChime, playSeagull, and playFireflyChime with safe Node no-op and cooldowns', () => {
  const audio = new AudioEngine();
  assert.equal(typeof audio.playStationChime, 'function');
  assert.equal(typeof audio.playSeagull, 'function');
  assert.equal(typeof audio.playFireflyChime, 'function');

  // Safe no-op in Node (no AudioContext)
  assert.doesNotThrow(() => audio.playStationChime());
  assert.doesNotThrow(() => audio.playSeagull());
  assert.doesNotThrow(() => audio.playFireflyChime());

  // Wire mock AudioContext and verify behavior + cooldowns
  const mock = makeMockAudioContext();
  audio.ctx = mock.ctx;
  audio.sfxGain = { kind: 'sfxGain', connect() {} };

  // playStationChime: gentle two-tone E5 -> C5 (659.25 -> 523.25)
  audio.playStationChime();
  assert.equal(mock.createdOscs.length, 2, 'playStationChime should emit gentle two-tone E5 -> C5');
  assert.ok(Math.abs(mock.createdOscs[0].frequency.events[0].v - 659.25) < 1.0, 'first station chime note should be E5');
  assert.ok(Math.abs(mock.createdOscs[1].frequency.events[0].v - 523.25) < 1.0, 'second station chime note should be C5');

  // playSeagull: emits soft call and obeys ~1.2s cooldown
  const beforeGull = mock.createdOscs.length;
  audio.playSeagull();
  const afterFirstGull = mock.createdOscs.length;
  assert.ok(afterFirstGull > beforeGull, 'playSeagull should synthesize gull call');

  mock.ctx.currentTime += 0.5;
  audio.playSeagull();
  assert.equal(mock.createdOscs.length, afterFirstGull, 'playSeagull within 1.2s cooldown must be skipped');

  mock.ctx.currentTime += 0.8; // total +1.3s
  audio.playSeagull();
  assert.ok(mock.createdOscs.length > afterFirstGull, 'playSeagull after 1.2s cooldown should play again');

  // playFireflyChime: delicate sparkle chime and obeys ~0.8s cooldown
  const beforeFirefly = mock.createdOscs.length;
  audio.playFireflyChime();
  const afterFirstFirefly = mock.createdOscs.length;
  assert.ok(afterFirstFirefly > beforeFirefly, 'playFireflyChime should synthesize sparkle notes');

  mock.ctx.currentTime += 0.4;
  audio.playFireflyChime();
  assert.equal(mock.createdOscs.length, afterFirstFirefly, 'playFireflyChime within 0.8s cooldown must be skipped');

  mock.ctx.currentTime += 0.5; // total +0.9s
  audio.playFireflyChime();
  assert.ok(mock.createdOscs.length > afterFirstFirefly, 'playFireflyChime after 0.8s cooldown should play again');

  // Disabled sfx -> safe no-op
  const beforeDisabled = mock.createdOscs.length;
  audio.settings.sfxEnabled = false;
  audio.playStationChime();
  mock.ctx.currentTime += 5.0;
  audio.playSeagull();
  audio.playFireflyChime();
  assert.equal(mock.createdOscs.length, beforeDisabled);
});
