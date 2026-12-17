import test from 'node:test';
import assert from 'node:assert/strict';
import { DIR_E, DIR_W, LEVEL_H } from '../js/constants.js';
import { WorldState } from '../js/worldState.js';
import { evaluateScenes } from '../js/sceneRules.js';
import {
  POSSESSION_PHASES,
  createPossessionState,
  collectWanderPois,
  buildWanderRoute,
  shouldYieldAtCrossing,
} from '../js/uxHelpers.js';

function makeBlankWorld() {
  const st = new WorldState('test_wander_route');
  st.initBlank();
  return st;
}

test('POSSESSION_PHASES and createPossessionState expose frozen phase enum and clean defaults', () => {
  assert.deepEqual(POSSESSION_PHASES, ['walk', 'waitStation', 'ride', 'alight']);
  assert.equal(Object.isFrozen(POSSESSION_PHASES), true);

  const ps = createPossessionState(7);
  assert.deepEqual(ps, {
    villagerId: 7,
    phase: 'walk',
    recentPois: [],
    route: [],
    routeIdx: 0,
    segFrac: 0,
    waitTimer: 0,
    yieldAtCrossing: false,
    stationCell: null,
    stationRoadCell: null,
    stationWaitElapsed: 0,
    rideTrainId: null,
    rideCarIdx: 0,
    rideViewMode: 'cabin',
    alightIntent: 'auto',
    stopsRemaining: 0,
    boardedStopSeq: -1,
    lastStopSeqSeen: -1,
    alightElapsed: 0,
    alightFrom: null,
    alightTo: null,
  });
});

test('buildWanderRoute traverses crossings, stairs, and level-0 Taiko bridges with valid deck Y', () => {
  const st = makeBlankWorld();

  // Island A (level 1): (3,6) -> (4,6) [crossing] -> (5,6)
  // Taiko bridge (level 0): (6,6)
  // Island B (level 1 -> level 2 stairs): (7,6) [lv1] -> (8,6) [lv2] -> (9,6) [lv2]
  // Shrine at (9,5) [lv2]
  const roadSpec = [
    [3, 6, 1, 0],
    [4, 6, 1, DIR_E | DIR_W],
    [5, 6, 1, 0],
    [6, 6, 0, 0],
    [7, 6, 1, 0],
    [8, 6, 2, 0],
    [9, 6, 2, 0],
  ];
  for (const [x, z, level, trackMask] of roadSpec) {
    const t = st.getTile(x, z);
    t.level = level;
    t.road = true;
    t.trackMask = trackMask;
  }
  st.getTile(9, 5).level = 2;
  st.getTile(9, 5).building = { type: 'shrine', color: 'vermilion', floors: 1, variant: 0 };

  const res = buildWanderRoute(st, 3, 6, { rng: () => 0 });
  assert.ok(res.path.length >= 7, `expected route length >= 7, got ${res.path.length}`);
  assert.equal(res.path[0].x, 3);
  assert.equal(res.path[0].z, 6);

  const last = res.path[res.path.length - 1];
  assert.equal(last.x, 9);
  assert.equal(last.z, 6);
  assert.equal(res.poi?.kind, 'shrine');
  assert.equal(res.key, res.poi.key);

  const taikoNode = res.path.find(n => n.x === 6 && n.z === 6);
  assert.ok(taikoNode, 'route should include Taiko bridge cell (6,6)');
  assert.equal(taikoNode.isTaiko, true);
  assert.equal(taikoNode.isCrossing, false);
  assert.ok(taikoNode.y > LEVEL_H, `Taiko deck Y (${taikoNode.y}) must be > LEVEL_H (${LEVEL_H})`);

  const crossingNode = res.path.find(n => n.x === 4 && n.z === 6);
  assert.ok(crossingNode, 'route should include crossing cell (4,6)');
  assert.equal(crossingNode.isCrossing, true);
  assert.equal(crossingNode.isTaiko, false);
});

test('buildWanderRoute refuses |Δlevel| >= 2 sheer cliffs', () => {
  const st = makeBlankWorld();

  // Level-1 road (4,6)-(5,6) on inland ground adjacent to level-3 road (6,6) with shrine at (6,5)
  for (const [x, z] of [[3, 6], [4, 5], [4, 7], [5, 5], [5, 7]]) {
    st.getTile(x, z).level = 1;
  }
  for (const [x, z, level] of [
    [4, 6, 1],
    [5, 6, 1],
    [6, 6, 3],
  ]) {
    const t = st.getTile(x, z);
    t.level = level;
    t.road = true;
  }
  st.getTile(6, 5).level = 3;
  st.getTile(6, 5).building = { type: 'shrine', color: 'vermilion', floors: 1, variant: 0 };

  const res = buildWanderRoute(st, 4, 6, { rng: () => 0 });
  assert.ok(res.path.length >= 1);
  for (const node of res.path) {
    assert.notEqual(node.x, 6, 'must not climb sheer cliff |Δlevel| >= 2 to x=6');
  }
  assert.equal(res.poi, null);
  assert.equal(res.key, null);
});

test('buildWanderRoute excludes recentPois (last 3) before repeating', () => {
  const st = makeBlankWorld();

  // Road (3,6)..(8,6) at level 1, with 4 POIs at (5,6),(6,6),(7,6),(8,6)
  // Put surrounding level=1 ground along z=7 so coast does not interfere
  for (let x = 3; x <= 8; x++) {
    st.getTile(x, 6).level = 1;
    st.getTile(x, 6).road = true;
    st.getTile(x, 5).level = 1;
    st.getTile(x, 7).level = 1;
  }
  st.getTile(2, 6).level = 1;
  st.getTile(9, 6).level = 1;

  st.getTile(5, 5).building = { type: 'station', color: 'wood', floors: 1, variant: 0 };
  st.getTile(6, 5).building = { type: 'shrine', color: 'vermilion', floors: 1, variant: 0 };
  st.getTile(7, 5).building = { type: 'onsen', color: 'wood', floors: 1, variant: 0 };
  st.getTile(8, 5).building = { type: 'lighthouse', color: 'vermilion', floors: 1, variant: 0 };

  const pois = collectWanderPois(st);
  assert.equal(pois.length, 4);

  const recentPois = pois.slice(0, 3).map(p => p.key);
  const res = buildWanderRoute(st, 3, 6, { recentPois, rng: () => 0 });
  assert.equal(res.key, pois[3].key);
  assert.equal(res.poi?.key, pois[3].key);

  // Fallback when all reachable POIs are in recentPois
  const allRecent = pois.map(p => p.key);
  const fallback = buildWanderRoute(st, 3, 6, { recentPois: allRecent, rng: () => 0 });
  assert.ok(fallback.poi && allRecent.includes(fallback.key));
});

test('buildWanderRoute includes station and festival stall POIs and degrades safely when isolated', () => {
  const st = makeBlankWorld();
  st.scenesUnlocked = true;

  // 4-house festival street at z=6 (houses at z=5), plus station at (8,5)
  for (let x = 4; x <= 8; x++) {
    st.getTile(x, 6).level = 1;
    st.getTile(x, 6).road = true;
    st.getTile(x, 5).level = 1;
    st.getTile(x, 7).level = 1;
  }
  for (let x = 4; x <= 7; x++) {
    st.getTile(x, 5).building = { type: 'house', color: 'wood', floors: 1, variant: 0 };
  }
  st.getTile(8, 5).building = { type: 'station', color: 'slate', floors: 1, variant: 0 };

  const activeScenes = evaluateScenes(st);
  const pois = collectWanderPois(st, activeScenes);
  const kinds = new Set(pois.map(p => p.kind));
  assert.ok(kinds.has('stall'), 'expected collectWanderPois to include stall POIs');
  assert.ok(kinds.has('station'), 'expected collectWanderPois to include station POIs');

  // Non-road start returns empty route
  assert.deepEqual(buildWanderRoute(st, 2, 2, { activeScenes }), {
    path: [],
    poi: null,
    key: null,
  });

  // Invalid bounds return empty route
  assert.deepEqual(buildWanderRoute(st, -1, 6, { activeScenes }), {
    path: [],
    poi: null,
    key: null,
  });

  // Isolated 1-tile road returns single startNode safely
  st.getTile(12, 12).level = 1;
  st.getTile(12, 12).road = true;
  st.getTile(12, 11).level = 1;
  st.getTile(12, 13).level = 1;
  st.getTile(11, 12).level = 1;
  st.getTile(13, 12).level = 1;
  const iso = buildWanderRoute(st, 12, 12, { activeScenes });
  assert.equal(iso.path.length, 1);
  assert.equal(iso.path[0].x, 12);
  assert.equal(iso.path[0].z, 12);
  assert.equal(iso.poi, null);
  assert.equal(iso.key, null);
});

test('shouldYieldAtCrossing returns true when crossing gate closedAmt > 0.15 and false once lifted', () => {
  const crossings = [{ gx: 5, gz: 6, closedAmt: 0.4 }];
  assert.equal(shouldYieldAtCrossing({ x: 5, z: 6, isCrossing: true }, crossings), true);

  crossings[0].closedAmt = 0.1;
  assert.equal(shouldYieldAtCrossing({ x: 5, z: 6, isCrossing: true }, crossings), false);

  crossings[0].closedAmt = 0.15;
  assert.equal(shouldYieldAtCrossing({ x: 5, z: 6, isCrossing: true }, crossings), false);

  crossings[0].closedAmt = 0.8;
  assert.equal(shouldYieldAtCrossing({ x: 5, z: 6, isCrossing: false }, crossings), false);
  assert.equal(shouldYieldAtCrossing({ x: 4, z: 6, isCrossing: true }, crossings), false);
  assert.equal(shouldYieldAtCrossing(null, crossings), false);
  assert.equal(shouldYieldAtCrossing({ x: 5, z: 6, isCrossing: true }, []), false);
});

test('collectWanderPois detects coast and sakura_approach POIs with valid look targets', () => {
  const st = makeBlankWorld();
  st.scenesUnlocked = true;

  // Sakura approach: shrine at (8,4) lv2, stairs road (8,5) lv2 -> (8,6) lv1 -> (8,7) lv1 (coastal)
  st.getTile(8, 4).level = 2;
  st.getTile(8, 4).building = { type: 'shrine', color: 'vermilion', floors: 1, variant: 0 };
  for (const [x, z, lv] of [[8, 5, 2], [8, 6, 1], [8, 7, 1]]) {
    st.getTile(x, z).level = lv;
    st.getTile(x, z).road = true;
  }
  for (const [x, z, lv] of [[7, 5, 2], [9, 5, 2], [7, 6, 1], [9, 6, 1]]) {
    st.getTile(x, z).level = lv;
    st.getTile(x, z).nature = { type: 'sakura', seed: x * 13 + z };
  }
  // Put non-road land around (8,8) wait leave (8,8) as sea so (8,7) is coastal,
  // or add a separate coastal road tile (10,10) lv1 next to sea
  st.getTile(10, 10).level = 1;
  st.getTile(10, 10).road = true;

  const activeScenes = evaluateScenes(st);
  const pois = collectWanderPois(st, activeScenes);
  const kinds = new Set(pois.map(p => p.kind));
  assert.ok(kinds.has('sakura_approach'), 'expected sakura_approach POI');
  assert.ok(kinds.has('coast'), 'expected coast POI');
});

test('collectWanderPois emits harbor_market, snow_onsen, and starlight_cape POIs when active', () => {
  const st = makeBlankWorld();
  st.scenesUnlocked = true;

  // 1) harbor_market around (3..5, 4) road with sea at z=5 and 3 houses at z=3
  for (const x of [3, 4, 5]) {
    st.getTile(x, 4).level = 1;
    st.getTile(x, 4).road = true;
    st.getTile(x, 3).level = 1;
    st.getTile(x, 3).building = { type: 'house', color: 'wood', floors: 1, variant: 0 };
  }

  // 2) snow_onsen at (12, 4) with adjacent road (12, 5) and 3 pines within Chebyshev <= 2
  st.getTile(12, 4).level = 2;
  st.getTile(12, 4).building = { type: 'onsen', color: 'wood', floors: 1, variant: 0 };
  st.getTile(12, 5).level = 1;
  st.getTile(12, 5).road = true;
  for (const [x, z] of [[11, 3], [13, 3], [11, 5]]) {
    st.getTile(x, z).level = 1;
    st.getTile(x, z).nature = { type: 'pine', seed: x + z };
  }

  // 3) starlight_cape at (10, 12) with road (10, 11), flowers + pine, and open sea around z=13..14
  st.getTile(10, 12).level = 1;
  st.getTile(10, 12).building = { type: 'lighthouse', color: 'vermilion', floors: 1, variant: 0 };
  st.getTile(10, 11).level = 1;
  st.getTile(10, 11).road = true;
  st.getTile(9, 12).level = 1;
  st.getTile(9, 12).nature = { type: 'flowers', seed: 11 };
  st.getTile(11, 12).level = 1;
  st.getTile(11, 12).nature = { type: 'pine', seed: 12 };

  const activeScenes = evaluateScenes(st);
  assert.equal((activeScenes.get('harbor_market') || []).length, 1);
  assert.equal((activeScenes.get('snow_onsen') || []).length, 1);
  assert.equal((activeScenes.get('starlight_cape') || []).length, 1);

  const pois = collectWanderPois(st, activeScenes);
  const harborPois = pois.filter(p => p.kind === 'harbor_market');
  const onsenPois = pois.filter(p => p.kind === 'snow_onsen');
  const capePois = pois.filter(p => p.kind === 'starlight_cape');

  assert.ok(harborPois.length >= 1, 'expected harbor_market POI');
  assert.ok(onsenPois.length >= 1, 'expected snow_onsen POI');
  assert.equal(onsenPois[0].lookX, 12);
  assert.equal(onsenPois[0].lookZ, 4);
  assert.ok(capePois.length >= 1, 'expected starlight_cape POI');
  assert.equal(capePois[0].lookX, 10);
  assert.equal(capePois[0].lookZ, 12);
});
