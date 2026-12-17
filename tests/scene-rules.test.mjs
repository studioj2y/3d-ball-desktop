import test from 'node:test';
import assert from 'node:assert/strict';
import { DIR_N, DIR_S, LEVEL_H } from '../js/constants.js';
import { WorldState } from '../js/worldState.js';
import { SCENE_ART_DATA } from '../js/travelerArtData.js';
import {
  FESTIVAL_MIN_SHOPS,
  SAKURA_APPROACH_MIN_TREES,
  SAKURA_APPROACH_MAX_DEPTH,
  HARBOR_MIN_HOUSES,
  HARBOR_MIN_COAST_ROADS,
  SNOW_ONSEN_MIN_TREES,
  CAPE_MIN_FLORA,
  CAPE_MIN_WATER,
  SCENE_RULES,
  isWalkableRoadTile,
  getRoadWalkLevel,
  canStepBetweenRoadTiles,
  sampleRoadSurfaceY,
  isSceneMechanicUnlocked,
  evaluateScenes,
  diffActiveScenes,
  getClueStage,
  buildSceneContext,
} from '../js/sceneRules.js';

function makeBlankWorld() {
  const st = new WorldState('test_scene_rules');
  st.initBlank();
  return st;
}

function buildFestivalStreet(st, xStart, zRoad, zHouse, level = 1, houseCount = 4) {
  for (let i = 0; i < 4; i++) {
    const x = xStart + i;
    st.getTile(x, zRoad).level = level;
    st.getTile(x, zRoad).road = true;
    if (i < houseCount) {
      st.getTile(x, zHouse).level = level;
      st.getTile(x, zHouse).building = { type: 'house', color: 'wood', floors: 1, variant: 0 };
    }
  }
}

test('evaluateScenes locks all scenes before unlock and unlocks summer_festival once wish_summer_festival is heard', () => {
  assert.equal(FESTIVAL_MIN_SHOPS, 4);
  assert.equal(SAKURA_APPROACH_MIN_TREES, 4);
  assert.equal(SAKURA_APPROACH_MAX_DEPTH, 4);
  assert.equal(HARBOR_MIN_HOUSES, 3);
  assert.equal(HARBOR_MIN_COAST_ROADS, 2);
  assert.equal(SNOW_ONSEN_MIN_TREES, 3);
  assert.equal(CAPE_MIN_FLORA, 2);
  assert.equal(CAPE_MIN_WATER, 2);
  assert.equal(SCENE_RULES.length, 5);

  const st = makeBlankWorld();
  buildFestivalStreet(st, 4, 8, 7, 1, 4);

  assert.equal(isSceneMechanicUnlocked(st, 'summer_festival'), false);
  assert.equal(isSceneMechanicUnlocked(st, 'sakura_approach'), false);
  assert.equal(evaluateScenes(st).size, 0);

  st.heardWishes.add('wish_summer_festival');
  assert.equal(isSceneMechanicUnlocked(st, 'summer_festival'), true);
  assert.equal(isSceneMechanicUnlocked(st, 'sakura_approach'), false);

  const active = evaluateScenes(st);
  const festivals = active.get('summer_festival') || [];
  assert.equal(festivals.length, 1);
  assert.equal(festivals[0].roadCells.length, 4);
  assert.equal(festivals[0].stallCells.length, 4);

  const ctx = buildSceneContext(active);
  assert.equal(ctx.festivalStalls.size, 4);
  assert.equal(ctx.festivalRoads.size, 4);
  assert.equal(ctx.sakuraApproachRoads.size, 0);

  st.heardWishes.clear();
  st.prefs.freeBuild = true;
  assert.equal(isSceneMechanicUnlocked(st, 'summer_festival'), true);
  assert.equal(isSceneMechanicUnlocked(st, 'sakura_approach'), true);
  assert.equal((evaluateScenes(st).get('summer_festival') || []).length, 1);

  st.prefs.freeBuild = false;
  assert.equal((evaluateScenes(st, { ignoreLock: true }).get('summer_festival') || []).length, 1);
});

test('summer_festival requires 4 same-level houses on connected road, supports crossings/stairs, splits separate streets, and clears on demolish', () => {
  const st = makeBlankWorld();
  st.scenesUnlocked = true;

  // 3 same-level houses -> 0
  buildFestivalStreet(st, 3, 8, 7, 1, 3);
  assert.equal((evaluateScenes(st).get('summer_festival') || []).length, 0);

  // 4th house at level 2 next to level-1 road -> still 0 (level mismatch)
  st.getTile(6, 7).level = 2;
  st.getTile(6, 7).building = { type: 'house', color: 'wood', floors: 1, variant: 0 };
  assert.equal((evaluateScenes(st).get('summer_festival') || []).length, 0);

  // Reset and test crossing + stair bridging to level-2 house on level-2 road
  const st2 = makeBlankWorld();
  st2.scenesUnlocked = true;
  // Road: (3,8)[lv1] - (4,8)[lv1 crossing] - (5,8)[lv1] - (6,8)[lv2 stair]
  for (const [x, z, lv, mask] of [
    [3, 8, 1, 0],
    [4, 8, 1, DIR_N | DIR_S],
    [5, 8, 1, 0],
    [6, 8, 2, 0],
  ]) {
    const t = st2.getTile(x, z);
    t.level = lv;
    t.road = true;
    t.trackMask = mask;
  }
  // Houses: 3 on level 1 + 1 on level 2 next to (6,8)
  for (const [x, z, lv] of [
    [3, 7, 1],
    [4, 9, 1],
    [5, 7, 1],
    [6, 7, 2],
  ]) {
    const t = st2.getTile(x, z);
    t.level = lv;
    t.building = { type: 'house', color: 'sakura', floors: 1, variant: 0 };
  }
  assert.equal((evaluateScenes(st2).get('summer_festival') || []).length, 1);

  // Jump level 1 -> level 3 splits component -> 0 if 2+2
  const st3 = makeBlankWorld();
  st3.scenesUnlocked = true;
  for (const [x, z, lv] of [
    [3, 8, 1],
    [4, 8, 1],
    [5, 8, 3],
    [6, 8, 3],
  ]) {
    const t = st3.getTile(x, z);
    t.level = lv;
    t.road = true;
  }
  for (const [x, z, lv] of [
    [3, 7, 1],
    [4, 7, 1],
    [5, 7, 3],
    [6, 7, 3],
  ]) {
    const t = st3.getTile(x, z);
    t.level = lv;
    t.building = { type: 'house', color: 'slate', floors: 1, variant: 0 };
  }
  assert.equal((evaluateScenes(st3).get('summer_festival') || []).length, 0);

  // Taiko bridge (level 0, road, no track) does NOT bridge two 2-house land streets into summer_festival
  const stBridge = makeBlankWorld();
  stBridge.scenesUnlocked = true;
  for (const [x, z, lv] of [
    [3, 8, 1],
    [4, 8, 1],
    [5, 8, 0],
    [6, 8, 1],
    [7, 8, 1],
  ]) {
    stBridge.getTile(x, z).level = lv;
    stBridge.getTile(x, z).road = true;
  }
  for (const x of [3, 4, 6, 7]) {
    stBridge.getTile(x, 7).level = 1;
    stBridge.getTile(x, 7).building = { type: 'house', color: 'wood', floors: 1, variant: 0 };
  }
  assert.equal((evaluateScenes(stBridge).get('summer_festival') || []).length, 0);

  // Two disconnected qualifying streets -> 2; demolish 1 house -> 1 & diffActiveScenes returns ended + dirtyCells
  const stTwo = makeBlankWorld();
  stTwo.scenesUnlocked = true;
  buildFestivalStreet(stTwo, 3, 5, 4, 1, 4);
  buildFestivalStreet(stTwo, 3, 12, 13, 1, 4);

  const prev = evaluateScenes(stTwo);
  assert.equal((prev.get('summer_festival') || []).length, 2);

  // Demolish 1 house on second street
  stTwo.getTile(6, 13).building = null;
  const next = evaluateScenes(stTwo);
  assert.equal((next.get('summer_festival') || []).length, 1);

  const diff = diffActiveScenes(prev, next);
  assert.deepEqual(diff.started, []);
  assert.ok(diff.ended.includes('summer_festival'));
  assert.ok(diff.dirtyCells.length >= 7);
  assert.ok(diff.dirtyCells.some(([x, z]) => x === 6 && z === 13));
});

test('sakura_approach requires unlocked state, same-level shrine entry, >=1 stair edge within depth 4, and >=4 adjacent sakura', () => {
  const st = makeBlankWorld();
  st.scenesUnlocked = true;

  // Shrine at (8,5) level 2; flat level-2 road (8,6)..(8,9) with 4 adjacent sakura, no stair -> 0
  st.getTile(8, 5).level = 2;
  st.getTile(8, 5).building = { type: 'shrine', color: 'vermilion', floors: 1, variant: 0 };
  for (let z = 6; z <= 9; z++) {
    st.getTile(8, z).level = 2;
    st.getTile(8, z).road = true;
    st.getTile(7, z).level = 2;
    st.getTile(7, z).nature = { type: 'sakura', seed: z };
  }
  assert.equal((evaluateScenes(st).get('sakura_approach') || []).length, 0);

  // Convert (8,8) and (8,9) to level 1 (stair edge between (8,7)[lv2] and (8,8)[lv1]), keep only 3 sakura -> 0
  st.getTile(8, 8).level = 1;
  st.getTile(8, 9).level = 1;
  st.getTile(7, 9).nature = null;
  assert.equal((evaluateScenes(st).get('sakura_approach') || []).length, 0);

  // Add 4th sakura -> still 0 if locked (even with wish_summer_festival heard)
  st.getTile(9, 8).level = 1;
  st.getTile(9, 8).nature = { type: 'sakura', seed: 99 };
  st.scenesUnlocked = false;
  st.heardWishes.add('wish_summer_festival');
  assert.equal((evaluateScenes(st).get('sakura_approach') || []).length, 0);

  // Unlock -> 1 instance with shrineCell, roadCells, stairEdges, sakuraCells
  st.scenesUnlocked = true;
  const active = evaluateScenes(st);
  const approaches = active.get('sakura_approach') || [];
  assert.equal(approaches.length, 1);
  assert.deepEqual(approaches[0].shrineCell, { x: 8, z: 5, level: 2 });
  assert.equal(approaches[0].roadCells.length, 4);
  assert.equal(approaches[0].sakuraCells.length, 4);
  assert.equal(approaches[0].stairEdges.length, 1);
  assert.equal(approaches[0].stairEdges[0].from.level, 2);
  assert.equal(approaches[0].stairEdges[0].to.level, 1);

  const ctx = buildSceneContext(active);
  assert.equal(ctx.sakuraApproachRoads.size, 4);
  assert.equal(ctx.sakuraApproachTrees.size, 4);
});

test('getClueStage prioritizes realized > heard > vague', () => {
  const st = makeBlankWorld();
  assert.equal(getClueStage(st, 'sakura_approach'), 'vague');

  st.heardSceneHints.add('sakura_approach');
  assert.equal(getClueStage(st, 'sakura_approach'), 'heard');

  st.discoveredScenes.add('sakura_approach');
  assert.equal(getClueStage(st, 'sakura_approach'), 'realized');

  st.heardSceneHints.delete('sakura_approach');
  assert.equal(getClueStage(st, 'sakura_approach'), 'realized');
});

test('sampleRoadSurfaceY returns arched deck height > LEVEL_H for Taiko bridges', () => {
  const taiko = { road: true, level: 0, trackMask: 0 };
  const seaTrackRoad = { road: true, level: 0, trackMask: DIR_N | DIR_S };
  const landRoad = { road: true, level: 1, trackMask: 0 };
  const hillRoad = { road: true, level: 2, trackMask: 0 };

  assert.equal(isWalkableRoadTile(taiko), true);
  assert.equal(isWalkableRoadTile(seaTrackRoad), false);
  assert.equal(isWalkableRoadTile(landRoad), true);
  assert.equal(getRoadWalkLevel(taiko), 1);
  assert.equal(getRoadWalkLevel(hillRoad), 2);
  assert.equal(canStepBetweenRoadTiles(taiko, landRoad), true);
  assert.equal(canStepBetweenRoadTiles(taiko, hillRoad), true);
  assert.equal(canStepBetweenRoadTiles(taiko, { road: true, level: 3, trackMask: 0 }), false);

  const midY = sampleRoadSurfaceY(taiko, 0.5);
  assert.ok(midY > LEVEL_H + 0.05);
  assert.ok(Math.abs(midY - (LEVEL_H + 0.1)) < 1e-6);
  assert.ok(Math.abs(sampleRoadSurfaceY(taiko, 0) - (LEVEL_H + 0.02)) < 1e-6);
  assert.ok(Math.abs(sampleRoadSurfaceY(landRoad) - (LEVEL_H + 0.015)) < 1e-6);
  assert.ok(Math.abs(sampleRoadSurfaceY(hillRoad) - (2 * LEVEL_H + 0.015)) < 1e-6);
});

test('SCENE_RULES exposes 5 data-driven rules with complete toast and clue metadata', () => {
  assert.equal(SCENE_RULES.length, 5);
  assert.deepEqual(
    SCENE_RULES.map(r => r.id),
    ['summer_festival', 'sakura_approach', 'harbor_market', 'snow_onsen', 'starlight_cape']
  );

  for (const rule of SCENE_RULES) {
    assert.ok(typeof rule.title === 'string' && rule.title.length > 0, `${rule.id} missing title`);
    assert.ok(typeof rule.icon === 'string' && rule.icon.length > 0, `${rule.id} missing icon`);
    assert.ok(typeof rule.vagueHint === 'string' && rule.vagueHint.length > 0, `${rule.id} missing vagueHint`);
    assert.ok(typeof rule.clearHint === 'string' && rule.clearHint.length > 0, `${rule.id} missing clearHint`);
    assert.ok(typeof rule.desc === 'string' && rule.desc.length > 0, `${rule.id} missing desc`);
    assert.ok(typeof rule.postcardId === 'string' && rule.postcardId.length > 0, `${rule.id} missing postcardId`);
    assert.ok(typeof rule.startToast === 'string' && rule.startToast.length > 0, `${rule.id} missing startToast`);
    assert.ok(typeof rule.endToast === 'string' && rule.endToast.length > 0, `${rule.id} missing endToast`);
    assert.ok(typeof rule.clueSpeaker === 'string' && rule.clueSpeaker.length > 0, `${rule.id} missing clueSpeaker`);
    assert.ok(typeof rule.clueDialog === 'string' && rule.clueDialog.length > 0, `${rule.id} missing clueDialog`);
    assert.equal(typeof rule.detect, 'function', `${rule.id} missing detect`);
  }
});

test('harbor_market activates with 2+ coastal roads/Taiko bridges + 3 same-level houses (1+ coastal-adjacent), rejects inland stems, overlaps summer_festival, and clears on demolish', () => {
  // 1) 2 coastal roads + 3 same-level houses (at least 1 adjacent to coastal road) -> activates
  const st = makeBlankWorld();
  st.scenesUnlocked = true;
  // Road along z=8: (5,8), (6,8), (7,8) with open sea at z=9 (so all 3 are coastal roads)
  for (const x of [5, 6, 7]) {
    st.getTile(x, 8).level = 1;
    st.getTile(x, 8).road = true;
    st.getTile(x, 7).level = 1;
    st.getTile(x, 7).building = { type: 'house', color: 'wood', floors: 1, variant: 0 };
  }
  const active = evaluateScenes(st);
  const harbors = active.get('harbor_market') || [];
  assert.equal(harbors.length, 1);
  assert.equal(harbors[0].marketHouseCells.length, 3);
  assert.ok(harbors[0].coastRoadCells.length >= 2);
  assert.ok(harbors[0].waterCells.length >= 2);
  assert.equal((active.get('summer_festival') || []).length, 0);

  const ctx = buildSceneContext(active);
  assert.equal(ctx.harborStalls.size, 3);
  assert.equal(ctx.harborCoastRoads.size, 3);

  // Removing 1 house -> deactivates harbor_market and populates diffActiveScenes().ended & dirtyCells
  st.getTile(7, 7).building = null;
  const afterRemove = evaluateScenes(st);
  assert.equal((afterRemove.get('harbor_market') || []).length, 0);
  const diff = diffActiveScenes(active, afterRemove);
  assert.deepEqual(diff.started, []);
  assert.ok(diff.ended.includes('harbor_market'));
  assert.ok(diff.dirtyCells.some(([x, z]) => x === 7 && z === 7));

  // 2) Only 1 coastal road with 3 houses -> does NOT activate
  const stOneCoast = makeBlankWorld();
  stOneCoast.scenesUnlocked = true;
  // Fill surrounding land so only (5,8) touches sea at (4,8)
  for (let z = 6; z <= 10; z++) {
    for (let x = 5; x <= 9; x++) {
      stOneCoast.getTile(x, z).level = 1;
    }
  }
  for (const x of [5, 6, 7]) {
    stOneCoast.getTile(x, 8).road = true;
    stOneCoast.getTile(x, 7).building = { type: 'house', color: 'wood', floors: 1, variant: 0 };
  }
  assert.equal((evaluateScenes(stOneCoast).get('harbor_market') || []).length, 0);

  // 3) Pure inland 3 houses connected via a long non-coastal stem with NO house adjacent to coastal road -> does NOT activate
  const stInland = makeBlankWorld();
  stInland.scenesUnlocked = true;
  for (let z = 4; z <= 10; z++) {
    for (let x = 4; x <= 12; x++) {
      stInland.getTile(x, z).level = 1;
    }
  }
  // Coastal roads at z=10: (6,10) and (7,10) touch sea at z=11
  stInland.getTile(6, 10).road = true;
  stInland.getTile(7, 10).road = true;
  // Non-coastal stem north: (6,9) -> (6,8) -> (6,7) -> (6,6) -> (7,6) -> (8,6)
  for (const [x, z] of [[6, 9], [6, 8], [6, 7], [6, 6], [7, 6], [8, 6]]) {
    stInland.getTile(x, z).road = true;
  }
  // 3 inland houses along z=5, far from coastal roads (6,10)/(7,10)
  for (const x of [6, 7, 8]) {
    stInland.getTile(x, 5).building = { type: 'house', color: 'wood', floors: 1, variant: 0 };
  }
  assert.equal((evaluateScenes(stInland).get('harbor_market') || []).length, 0);

  // 4) Taiko bridges count as walk-level-1 coastal roads: 3 level-1 houses adjacent ONLY to Taiko bridges (no land road) -> activates
  const stTaiko = makeBlankWorld();
  stTaiko.scenesUnlocked = true;
  for (const x of [5, 6, 7]) {
    stTaiko.getTile(x, 8).level = 0;
    stTaiko.getTile(x, 8).road = true;
    stTaiko.getTile(x, 7).level = 1;
    stTaiko.getTile(x, 7).building = { type: 'house', color: 'wood', floors: 1, variant: 0 };
  }
  const taikoHarbors = evaluateScenes(stTaiko).get('harbor_market') || [];
  assert.equal(taikoHarbors.length, 1);
  assert.equal(taikoHarbors[0].marketHouseCells.length, 3);
  assert.equal(taikoHarbors[0].coastRoadCells.length, 3);
  // Level-2 house next to Taiko bridge (walkLevel 1) does not match -> drops to 2 houses -> 0
  stTaiko.getTile(7, 7).level = 2;
  assert.equal((evaluateScenes(stTaiko).get('harbor_market') || []).length, 0);

  // 5) 4 coastal houses activates BOTH summer_festival and harbor_market
  const stBoth = makeBlankWorld();
  stBoth.scenesUnlocked = true;
  buildFestivalStreet(stBoth, 4, 8, 7, 1, 4);
  const bothActive = evaluateScenes(stBoth);
  assert.equal((bothActive.get('summer_festival') || []).length, 1);
  assert.equal((bothActive.get('harbor_market') || []).length, 1);
});

test('snow_onsen activates with onsen + adjacent walkable road (|Δlevel| <= 1) + >=3 pine/maple within Chebyshev <= 2', () => {
  const st = makeBlankWorld();
  st.scenesUnlocked = true;

  // Onsen at (8,8) lv2
  st.getTile(8, 8).level = 2;
  st.getTile(8, 8).building = { type: 'onsen', color: 'wood', floors: 1, variant: 0 };

  // 3 pine/maple within Chebyshev distance <= 2 (no road yet -> 0)
  st.getTile(6, 6).level = 1;
  st.getTile(6, 6).nature = { type: 'pine', seed: 1 };
  st.getTile(10, 7).level = 2;
  st.getTile(10, 7).nature = { type: 'maple', seed: 2 };
  st.getTile(8, 10).level = 3;
  st.getTile(8, 10).nature = { type: 'pine', seed: 3 };
  assert.equal((evaluateScenes(st).get('snow_onsen') || []).length, 0);

  // Add adjacent walkable road at (8,7) lv1 (|Δlevel| = 1 <= 1) -> activates!
  st.getTile(8, 7).level = 1;
  st.getTile(8, 7).road = true;
  const active = evaluateScenes(st);
  const onsens = active.get('snow_onsen') || [];
  assert.equal(onsens.length, 1);
  assert.deepEqual(onsens[0].onsenCell, { x: 8, z: 8, level: 2 });
  assert.equal(onsens[0].roadCells.length, 1);
  assert.equal(onsens[0].treeCells.length, 3);

  const ctx = buildSceneContext(active);
  assert.equal(ctx.snowOnsenCells.has('8,8'), true);
  assert.equal(ctx.snowOnsenRoads.has('8,7'), true);

  // Replace 1 pine with sakura -> only 2 pine/maple -> does NOT activate
  st.getTile(8, 10).nature = { type: 'sakura', seed: 4 };
  assert.equal((evaluateScenes(st).get('snow_onsen') || []).length, 0);

  // Pine at Chebyshev distance 3 does NOT count
  st.getTile(8, 11).level = 1;
  st.getTile(8, 11).nature = { type: 'pine', seed: 5 };
  assert.equal((evaluateScenes(st).get('snow_onsen') || []).length, 0);

  // Restore 3rd pine, test locked state -> 0
  st.getTile(8, 10).nature = { type: 'pine', seed: 6 };
  st.scenesUnlocked = false;
  st.heardWishes.add('wish_summer_festival');
  assert.equal((evaluateScenes(st).get('snow_onsen') || []).length, 0);
});

test('starlight_cape activates with lighthouse + within Chebyshev <= 2: walkable road, >=2 flowers/pine, >=2 open water', () => {
  const st = makeBlankWorld();
  st.scenesUnlocked = true;

  // Fill 5x5 around (8,8) with land first so we control open water precisely
  for (let z = 6; z <= 10; z++) {
    for (let x = 6; x <= 10; x++) {
      st.getTile(x, z).level = 1;
    }
  }
  st.getTile(8, 8).level = 2;
  st.getTile(8, 8).building = { type: 'lighthouse', color: 'vermilion', floors: 1, variant: 0 };

  // Add walkable road (10,8), 2 flora: flowers at (7,7) and pine at (9,7)
  st.getTile(10, 8).road = true;
  st.getTile(7, 7).nature = { type: 'flowers', seed: 1 };
  st.getTile(9, 7).nature = { type: 'pine', seed: 2 };

  // 0 open water -> does NOT activate
  assert.equal((evaluateScenes(st).get('starlight_cape') || []).length, 0);

  // 1 open water -> does NOT activate
  st.getTile(6, 10).level = 0;
  assert.equal((evaluateScenes(st).get('starlight_cape') || []).length, 0);

  // 2nd water cell has a Taiko road -> NOT open water -> still 0
  st.getTile(7, 10).level = 0;
  st.getTile(7, 10).road = true;
  assert.equal((evaluateScenes(st).get('starlight_cape') || []).length, 0);

  // Clear road on (7,10) so it's open water -> activates!
  st.getTile(7, 10).road = false;
  const active = evaluateScenes(st);
  const capes = active.get('starlight_cape') || [];
  assert.equal(capes.length, 1);
  assert.deepEqual(capes[0].lighthouseCell, { x: 8, z: 8, level: 2 });
  assert.equal(capes[0].roadCells.length, 1);
  assert.equal(capes[0].floraCells.length, 2);
  assert.equal(capes[0].waterCells.length, 2);

  const ctx = buildSceneContext(active);
  assert.equal(ctx.starlightCapeRoads.has('10,8'), true);
  assert.equal(ctx.starlightCapeFlora.has('7,7'), true);
  assert.equal(ctx.starlightCapeFlora.has('9,7'), true);

  // Remove road -> 0
  st.getTile(10, 8).road = false;
  assert.equal((evaluateScenes(st).get('starlight_cape') || []).length, 0);

  // Restore road, swap flowers to sakura -> only 1 valid flora -> 0
  st.getTile(10, 8).road = true;
  st.getTile(7, 7).nature = { type: 'sakura', seed: 3 };
  assert.equal((evaluateScenes(st).get('starlight_cape') || []).length, 0);
});

test('SCENE_ART_DATA provides valid embedded WebP 3d postcard art for every SCENE_RULES entry', () => {
  assert.equal(SCENE_RULES.length, 5);
  for (const rule of SCENE_RULES) {
    const key = rule.postcardId || rule.id;
    const entry = SCENE_ART_DATA[key];
    assert.ok(entry, `missing SCENE_ART_DATA entry for ${key}`);
    assert.equal(typeof entry['3d'], 'string', `${key} missing 3d art string`);
    assert.ok(
      entry['3d'].startsWith('data:image/webp;base64,'),
      `${key} 3d art must be a data:image/webp;base64, URI`
    );
    assert.ok(entry['3d'].length > 500, `${key} 3d art data URI unexpectedly short (${entry['3d'].length})`);
  }
});
