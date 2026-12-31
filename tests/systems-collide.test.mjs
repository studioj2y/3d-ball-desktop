import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import * as THREE from '../vendor/three.module.min.js';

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

const ux = await import('../js/uxHelpers.js');
const { WorldState } = await import('../js/worldState.js');
const { TrainAndLifeSystem } = await import('../js/trainSystem.js');
const { gridToWorld } = await import('../js/railGraph.js');

test('findNearbyTreesForWave picks trees within radius respecting per-tree cooldown regardless of coordinates', () => {
  assert.equal(typeof ux.findNearbyTreesForWave, 'function');
  const trees = [
    { gx: 4, gz: 4, wx: 1.0, wy: 1.0, wz: 1.0, isSakura: true, _lastWaveTime: -10 },
    { gx: 5, gz: 4, wx: 2.2, wy: 1.0, wz: 1.1, isSakura: false, _lastWaveTime: -10 },
    { gx: 12, gz: 12, wx: 8.5, wy: 1.0, wz: 8.5, isSakura: true, _lastWaveTime: -10 },
    { gx: 4, gz: 5, wx: 1.3, wy: 1.0, wz: 1.4, isSakura: true, _lastWaveTime: 9.5 },
  ];

  // At t=10.0 with cooldown 2.5s, tree #3 (lastWaveTime=9.5) is skipped and far tree #2 is skipped
  const hit = ux.findNearbyTreesForWave(1.1, 1.1, trees, { radius: 2.0, nowSec: 10.0, cooldownSec: 2.5 });
  assert.equal(hit.length, 2);
  assert.equal(hit[0].gx, 4);
  assert.equal(hit[0].isSakura, true);
  assert.equal(hit[1].gx, 5);

  // Shorter cooldown (0.4s for player horn) includes tree #3
  const hornHit = ux.findNearbyTreesForWave(1.1, 1.1, trees, { radius: 2.0, nowSec: 10.0, cooldownSec: 0.4 });
  assert.equal(hornHit.length, 3);
});

test('pickHornReactingVillagers selects up to maxCount nearby non-possessed villagers facing train with contextual emojis', () => {
  assert.equal(typeof ux.pickHornReactingVillagers, 'function');
  const possessed = { rawX: 0.5, rawZ: 0.5, py: 0.5, scaleY: 1 };
  const villagers = [
    possessed,
    { rawX: 1.0, rawZ: 0.0, py: 0.5, scaleY: 1 },
    { rawX: 0.0, rawZ: 2.0, py: 0.5, scaleY: 1 },
    { rawX: -1.5, rawZ: -0.5, py: 0.5, scaleY: 1 },
    { rawX: 10.0, rawZ: 10.0, py: 0.5, scaleY: 1 },
  ];

  const picked = ux.pickHornReactingVillagers(0, 0, villagers, {
    radius: 3.5,
    maxCount: 2,
    excludeVillager: possessed,
    context: { nearFestivalNight: true },
  });
  assert.equal(picked.length, 2);
  assert.notEqual(picked[0].villager, possessed);
  assert.notEqual(picked[1].villager, possessed);
  // Nearest villager at (1, 0) looking at train (0, 0) should face -X (yaw ≈ -PI/2)
  assert.ok(Math.abs(picked[0].cheerYaw - (-Math.PI / 2)) < 1e-4);
  assert.equal(picked[0].emoji, '🎆');

  const sakuraPicked = ux.pickHornReactingVillagers(0, 0, villagers, {
    radius: 3.5,
    maxCount: 2,
    excludeVillager: possessed,
    context: { nearSakura: true },
  });
  assert.equal(sakuraPicked[0].emoji, '🌸');
});

test('computeWeatherEcoMultipliers thickens steam loco puffs in winter/snow and onsen steam in rain/snow', () => {
  assert.equal(typeof ux.computeWeatherEcoMultipliers, 'function');
  const warmClear = ux.computeWeatherEcoMultipliers({ weatherMode: 'clear', seasonMode: 'spring' });
  const coldSnow = ux.computeWeatherEcoMultipliers({ weatherMode: 'snow', seasonMode: 'winter' });
  const rainy = ux.computeWeatherEcoMultipliers({ weatherMode: 'rain', seasonMode: 'autumn' });

  assert.equal(warmClear.steamScale, 1.0);
  assert.equal(warmClear.steamIntervalMult, 1.0);
  assert.ok(coldSnow.steamScale >= 1.3, 'winter/snow should make steam locomotive plumes visibly thicker');
  assert.ok(coldSnow.steamIntervalMult <= 0.75, 'winter/snow should emit steam puffs more frequently');
  assert.ok(coldSnow.onsenInterval <= 0.30, 'cold snow should intensify onsen bathhouse steam');
  assert.ok(rainy.onsenInterval <= 0.32 && rainy.onsenSteamScale >= 1.2, 'rain should make onsen steam noticeably cozier');
});

test('evaluateSceneResonance detects emergent festival firework, starlight fireflies, and onsen steam near train', () => {
  assert.equal(typeof ux.evaluateSceneResonance, 'function');
  const cell = gridToWorld(8, 8);
  const activeScenes = [
    { id: 'summer_festival', roadCells: [[8, 8]], cells: [[8, 8]] },
    { id: 'starlight_cape', cells: [[8, 9]] },
  ];
  const onsens = [{ gx: 8, gz: 8, wx: cell.wx + 0.5, wy: 0.7, wz: cell.wz }];

  const nightRes = ux.evaluateSceneResonance({
    wx: cell.wx,
    wz: cell.wz,
    timeMode: 'night',
    activeScenes,
    onsens,
    radius: 3.5,
  });
  assert.equal(nightRes.triggerFestivalFirework, true);
  assert.equal(nightRes.triggerCapeFireflies, true);
  assert.equal(nightRes.nearbyOnsens.length, 1);

  // Daytime suppresses night fireworks & fireflies while still allowing cozy onsen steam
  const dayRes = ux.evaluateSceneResonance({
    wx: cell.wx,
    wz: cell.wz,
    timeMode: 'day',
    activeScenes,
    onsens,
    radius: 3.5,
  });
  assert.equal(dayRes.triggerFestivalFirework, false);
  assert.equal(dayRes.triggerCapeFireflies, false);
  assert.equal(dayRes.nearbyOnsens.length, 1);

  // Real runtime activeScenes shape: Map<sceneId, Array<{ sceneId, roadCells: [{x,z,level}], lighthouseCell }>>
  const runtimeMap = new Map([
    ['summer_festival', [{ sceneId: 'summer_festival', roadCells: [{ x: 8, z: 8, level: 1 }] }]],
    ['starlight_cape', [{ sceneId: 'starlight_cape', lighthouseCell: { x: 8, z: 9, level: 1 }, roadCells: [] }]],
  ]);
  const mapRes = ux.evaluateSceneResonance({
    wx: cell.wx,
    wz: cell.wz,
    timeMode: 'night',
    activeScenes: runtimeMap,
    onsens,
    radius: 3.5,
  });
  assert.equal(mapRes.triggerFestivalFirework, true, 'must support real runtime Map activeScenes for summer_festival');
  assert.equal(mapRes.triggerCapeFireflies, true, 'must support real runtime Map activeScenes for starlight_cape');
  assert.ok(mapRes.festivalAnchor && mapRes.capeAnchor);
});

test('TrainAndLifeSystem.triggerHornWave and passing train slipstream drive trees, cats, seagulls, villagers, water, and scenes', () => {
  const scene = new THREE.Scene();
  const state = new WorldState('test_collide');
  state.loadPreset('bottle');
  const sys = new TrainAndLifeSystem(scene);
  sys.ensureTrainCount(state, 1, 'enoden');
  sys.revalidateAllTrains(state);
  sys.rebuildCritters(state, null);

  assert.equal(typeof sys.triggerHornWave, 'function');
  const tr = sys.getActiveTrain();
  for (let k = 0; k < 40 && tr.phase !== 'inside'; k++) {
    tr.update(0.2, state, 1.0, 0, null);
  }
  assert.equal(tr.phase, 'inside', 'train should reach inside phase on bottle preset');
  const baseHx = tr.headPos.x;
  const baseHz = tr.headPos.z;

  const treeObj = {
    gx: 9, gz: 9, wx: baseHx + 0.6, wy: 1.0, wz: baseHz + 0.2,
    isSakura: true, shakeTimer: 0, _lastWaveTime: -10,
    mesh: new THREE.Group(),
  };
  const catTile = { gx: tr.gx, gz: tr.gz };
  const catPos = gridToWorld(catTile.gx, catTile.gz);
  const catObj = {
    gx: catTile.gx, gz: catTile.gz, baseY: 1.0, bounceTimer: 0,
    mesh: new THREE.Group(),
  };
  const onsenObj = { gx: tr.gx, gz: tr.gz, wx: baseHx + 0.8, wy: 0.7, wz: baseHz - 0.4, timer: 0 };
  const dynRefs = {
    crossings: [],
    lighthouses: [],
    onsens: [onsenObj],
    trees: [treeObj],
    cats: [catObj],
  };

  // Place a villager right beside the live train
  if (sys.villagers.length > 0) {
    sys.villagers[0].rawX = baseHx + 0.9;
    sys.villagers[0].rawZ = baseHz + 0.4;
    sys.villagers[0].py = 0.5;
  }

  const events = { petals: 0, emotes: 0, fireworks: 0, fireflies: 0, onsenBursts: 0, splashes: 0 };
  const res = sys.triggerHornWave(tr, state, dynRefs, 12.0, {
    timeMode: 'night',
    weatherMode: 'clear',
    activeScenes: [
      { id: 'summer_festival', roadCells: [[tr.gx, tr.gz]], cells: [[tr.gx, tr.gz]] },
      { id: 'starlight_cape', cells: [[tr.gx, tr.gz]] },
    ],
    onSakuraPetalBurst: () => { events.petals++; },
    onVillagerEmote: () => { events.emotes++; },
    onFestivalFirework: () => { events.fireworks++; },
    onCapeFireflies: () => { events.fireflies++; },
    onOnsenBurst: () => { events.onsenBursts++; },
    onWaterSplash: () => { events.splashes++; },
  });

  assert.ok(treeObj.shakeTimer > 0.3, 'horn wave should shake nearby trees');
  assert.ok(events.petals >= 1, 'horn wave near sakura should burst petals');
  assert.ok(Math.hypot(catPos.wx - baseHx, catPos.wz - baseHz) < 4.5 && catObj.bounceTimer > 0.2, 'horn wave should make nearby rooftop cat hop');
  assert.ok(sys.seagulls.some(g => g.boostTimer > 1.0), 'horn wave should excite seagulls into a swoop');
  assert.ok(events.fireworks === 1, 'horn near night festival should launch a celebratory firework');
  assert.ok(events.fireflies === 1, 'horn near night starlight cape should swirl fireflies');
  assert.ok(events.onsenBursts === 1, 'horn near onsen should puff bathhouse steam');
  if (sys.villagers.length > 0) {
    assert.ok(sys.villagers[0]._cheerTimer > 0.5, 'nearby villager should cheer and hop on horn');
    assert.ok(events.emotes >= 1, 'nearby villager should emit cheer emoji');
  }
  assert.ok(res && res.treesShaken >= 1);

  // Passing train slipstream: advance train onto valid inside track, place tree beside live headPos -> shakes & bursts petals once
  for (let k = 0; k < 20 && tr.phase !== 'inside'; k++) {
    tr.update(0.2, state, 1.0, 0, null);
  }
  tr.stopTimer = 0;
  treeObj.wx = tr.headPos.x + 0.5;
  treeObj.wz = tr.headPos.z + 0.2;
  treeObj.shakeTimer = 0;
  treeObj._lastWaveTime = 0;
  const beforePetals = events.petals;
  sys.update(0.016, 15.0, state, dynRefs, 0.0, {
    envMood: { timeMode: 'day', weatherMode: 'clear', seasonMode: 'spring' },
    onSakuraPetalBurst: () => { events.petals++; },
  });
  assert.ok(treeObj.shakeTimer > 0.2, 'passing train should shake nearby sakura tree');
  assert.equal(events.petals, beforePetals + 1, 'passing train should burst sakura petals once');

  // Immediate next frame inside cooldown must NOT spam petals again
  sys.update(0.016, 15.1, state, dynRefs, 0.0, {
    envMood: { timeMode: 'day', weatherMode: 'clear', seasonMode: 'spring' },
    onSakuraPetalBurst: () => { events.petals++; },
  });
  assert.equal(events.petals, beforePetals + 1, 'passing train cooldown must prevent per-frame petal spam');

  sys.dispose();
});
