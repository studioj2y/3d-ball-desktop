import test from 'node:test';
import assert from 'node:assert/strict';
import { DIR_N, DIR_S, LEVEL_H } from '../js/constants.js';
import { WorldState } from '../js/worldState.js';
import {
  FESTIVAL_MIN_SHOPS,
  SAKURA_APPROACH_MIN_TREES,
  SAKURA_APPROACH_MAX_DEPTH,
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
  assert.equal(SCENE_RULES.length, 2);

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
