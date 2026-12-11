import test from 'node:test';
import assert from 'node:assert/strict';
import { GRID_SIZE, TOOLS, WISHES } from '../js/constants.js';
import { BOTTLE_RADIUS, PORTAL_WEST, PORTAL_EAST } from '../js/railGraph.js';
import { WorldState } from '../js/worldState.js';
import { inspectWorldMetrics, getWishChecklist, checkWishCondition } from '../js/discoveryAndWishes.js';
import { encodeShareCode, decodeShareCode } from '../js/shareCodec.js';
import { planThemedTown, TOWN_CHARACTERS } from '../js/townGrower.js';

test('TOOLS preserves interact and adds unlock cadence', () => {
  assert.equal(TOOLS.length, 11);
  assert.equal(TOOLS[0].id, 'interact');
  const byId = Object.fromEntries(TOOLS.map(t => [t.id, t]));
  assert.deepEqual(byId.house.unlock, { wishes: 1 });
  assert.deepEqual(byId.onsen.unlock, { wishes: 3 });
  assert.deepEqual(byId.shrine.unlock, { wishes: 3 });
  assert.deepEqual(byId.lighthouse.unlock, { wishes: 3 });
  for (const id of ['terrain', 'track', 'road', 'station', 'nature', 'erase']) {
    assert.equal(byId[id].unlock, undefined);
  }
});

test('WorldState serializes new fields and migrates legacy saves safely', () => {
  const fresh = new WorldState('test_key');
  fresh.loadPreset('bottle');
  assert.equal(fresh.unlockedTools.size, 0);
  assert.equal(fresh.heardWishes.size, 0);
  assert.equal(fresh.prefs.freeBuild, false);
  assert.equal(fresh.prefs.onboardingDone, false);

  // New save round-trip must NOT trigger legacy building scan on bottle's decorative (8,5) house
  const freshPayload = fresh.serialize();
  assert.equal(freshPayload.schemaVersion, 3);
  assert.deepEqual(freshPayload.unlockedTools, []);
  assert.deepEqual(freshPayload.heardWishes, []);
  const roundTripped = new WorldState('test_key');
  assert.equal(roundTripped.deserialize(freshPayload), true);
  assert.equal(roundTripped.unlockedTools.has('house'), false);
  assert.equal(roundTripped.prefs.onboardingDone, false);

  // Legacy save (no unlockedTools/heardWishes fields, 1 completed wish, 1 onsen on island)
  const legacyPayload = fresh.serialize();
  delete legacyPayload.unlockedTools;
  delete legacyPayload.heardWishes;
  delete legacyPayload.prefs.freeBuild;
  delete legacyPayload.prefs.onboardingDone;
  legacyPayload.completedWishes = ['wish_loop_bridge'];
  legacyPayload.tiles[fresh.idx(6, 5)].building = { type: 'onsen', color: 'wood', floors: 1, variant: 0 };

  const restored = new WorldState('test_key');
  assert.equal(restored.deserialize(legacyPayload), true);
  assert.equal(restored.unlockedTools.has('onsen'), true);
  assert.equal(restored.unlockedTools.has('house'), true);
  assert.equal(restored.prefs.onboardingDone, true);
  assert.equal(restored.heardWishes.has('wish_crossing_sakura'), true);
  assert.equal(restored.heardWishes.has('wish_first_switch'), false);

  // Legacy save in Chapter 2 marks all uncompleted Chapter 2 wishes as heard
  const ch2Legacy = fresh.serialize();
  delete ch2Legacy.unlockedTools;
  delete ch2Legacy.heardWishes;
  ch2Legacy.completedWishes = ['wish_loop_bridge', 'wish_crossing_sakura', 'wish_first_switch', 'wish_tunnel_sea'];
  const ch2Restored = new WorldState('test_key');
  assert.equal(ch2Restored.deserialize(ch2Legacy), true);
  assert.equal(ch2Restored.heardWishes.has('wish_ramen_station'), true);
  assert.equal(ch2Restored.heardWishes.has('wish_onsen_lighthouse'), true);
  assert.equal(ch2Restored.heardWishes.has('wish_dual_loop'), false);

  // Legacy save with completedWishes: [] and totalTrips: 5 (missing unlockedTools/heardWishes/onboardingDone)
  const tripsOnlyLegacy = fresh.serialize();
  delete tripsOnlyLegacy.unlockedTools;
  delete tripsOnlyLegacy.heardWishes;
  delete tripsOnlyLegacy.prefs.onboardingDone;
  tripsOnlyLegacy.completedWishes = [];
  tripsOnlyLegacy.totalTrips = 5;
  const tripsOnlyRestored = new WorldState('test_key');
  assert.equal(tripsOnlyRestored.deserialize(tripsOnlyLegacy), true);
  assert.equal(tripsOnlyRestored.prefs.onboardingDone, true);
  assert.equal(tripsOnlyRestored.heardWishes.has('wish_loop_bridge'), true);

  // deserialize filters empty/non-string entries in unlockedTools and heardWishes
  const dirtyPayload = fresh.serialize();
  dirtyPayload.unlockedTools = ['house', '', null, 42];
  dirtyPayload.heardWishes = ['wish_loop_bridge', '', undefined, 7];
  const dirtyRestored = new WorldState('test_key');
  assert.equal(dirtyRestored.deserialize(dirtyPayload), true);
  assert.deepEqual([...dirtyRestored.unlockedTools], ['house']);
  assert.deepEqual([...dirtyRestored.heardWishes], ['wish_loop_bridge']);
});

test('WorldState preserves freeBuild and onboardingDone prefs across serialize/deserialize', () => {
  const st = new WorldState('test_key');
  st.prefs.freeBuild = true;
  st.prefs.onboardingDone = true;
  st.unlockedTools.add('house');
  st.heardWishes.add('wish_loop_bridge');

  const payload = st.serialize();
  const st2 = new WorldState('test_key');
  assert.equal(st2.deserialize(payload), true);
  assert.equal(st2.prefs.freeBuild, true);
  assert.equal(st2.prefs.onboardingDone, true);
  assert.equal(st2.unlockedTools.has('house'), true);
  assert.equal(st2.heardWishes.has('wish_loop_bridge'), true);
});

test('Every checklist item in WISHES carries guide metadata', () => {
  const st = new WorldState('test_key');
  st.loadPreset('bottle');
  const metrics = inspectWorldMetrics(st, 1);
  assert.equal(metrics.missingFloraType, 'maple');
  for (const w of WISHES) {
    assert.ok(typeof w.introGreeting === 'string' && w.introGreeting.trim().length > 10, `missing introGreeting on ${w.id}`);
    assert.ok(typeof w.guideTip === 'string' && w.guideTip.trim().length > 10, `missing guideTip on ${w.id}`);
    assert.ok(typeof w.outroReflection === 'string' && w.outroReflection.trim().length > 10, `missing outroReflection on ${w.id}`);
    const items = getWishChecklist(w.id, metrics, 0);
    assert.ok(items.length > 0, `empty checklist for ${w.id}`);
    for (const item of items) {
      assert.ok(item.guide && typeof item.guide.tip === 'string' && item.guide.tip.length > 0, `missing guide on ${w.id}:${item.label}`);
    }
  }

  // When all 4 flora types exist, missingFloraType is null
  st.getTile(6, 9).nature = { type: 'maple', seed: 99 };
  const fullMetrics = inspectWorldMetrics(st, 1);
  assert.equal(fullMetrics.missingFloraType, null);
});

test('18x18 world dimensions, presets, and themed towns match GRID_SIZE=18', () => {
  assert.equal(GRID_SIZE, 18);
  assert.equal(BOTTLE_RADIUS, 8.85);
  assert.deepEqual({ gx: PORTAL_WEST.gx, gz: PORTAL_WEST.gz }, { gx: 0, gz: 8 });
  assert.deepEqual({ gx: PORTAL_EAST.gx, gz: PORTAL_EAST.gz }, { gx: 17, gz: 8 });

  for (const preset of ['blank', 'valley', 'bottle', 'starter']) {
    const st = new WorldState('test_dim');
    st.loadPreset(preset);
    assert.equal(st.tiles.length, 324);
  }
  for (const ch of TOWN_CHARACTERS) {
    const plan = planThemedTown(ch.id, 12345);
    assert.equal(plan.finalTiles.length, 324);
  }
});

test('Legacy 14x14 save migrates centered (+2,+2) into 18x18 with extended portals and resetAllToFresh', () => {
  const legacyTiles = Array.from({ length: 14 * 14 }, () => ({
    level: 0,
    trackMask: 0,
    switchIdx: 0,
    road: false,
    building: null,
    nature: null,
  }));
  // Old portal (0,6) & (13,6) connected inward, plus Lv2 shrine at (7,3)
  legacyTiles[6 * 14 + 0].level = 1;
  legacyTiles[6 * 14 + 0].trackMask = 8 | 2; // DIR_W | DIR_E
  legacyTiles[6 * 14 + 13].level = 1;
  legacyTiles[6 * 14 + 13].trackMask = 8 | 2;
  legacyTiles[3 * 14 + 7].level = 2;
  legacyTiles[3 * 14 + 7].building = { type: 'shrine', color: 'vermilion', floors: 1, variant: 0 };

  const migrated = new WorldState('test_mig');
  assert.equal(migrated.deserialize({
    presetName: 'bottle',
    tiles: legacyTiles,
    completedWishes: ['wish_loop_bridge'],
    finaleShown: false,
  }), true);

  assert.equal(migrated.tiles.length, 324);
  // Shifted (7+2, 3+2) = (9, 5)
  assert.equal(migrated.getTile(9, 5).level, 2);
  assert.equal(migrated.getTile(9, 5).building?.type, 'shrine');
  // Extended portals at (0,8)->(1,8)->(2,8) and (15,8)->(16,8)->(17,8)
  assert.ok((migrated.getTile(0, 8).trackMask & (8 | 2)) === (8 | 2));
  assert.ok((migrated.getTile(1, 8).trackMask & (8 | 2)) === (8 | 2));
  assert.ok((migrated.getTile(16, 8).trackMask & (8 | 2)) === (8 | 2));
  assert.ok((migrated.getTile(17, 8).trackMask & (8 | 2)) === (8 | 2));

  migrated.finaleShown = true;
  migrated.capturedMoods.add('time_sunset');
  migrated.resetAllToFresh();
  assert.equal(migrated.finaleShown, false);
  assert.equal(migrated.completedWishes.length, 0);
  assert.equal(migrated.capturedMoods.size, 0);
  assert.equal(migrated.prefs.onboardingDone, false);
  assert.equal(migrated.presetName, 'bottle');
});

test('SH2- encode/decode round-trip preserves vertical stacks and decodes legacy SH1- codes', () => {
  const st = new WorldState('test_sc');
  st.loadPreset('bottle');
  st.prefs.timeMode = 'sunset';
  st.prefs.weatherMode = 'snow';
  // Lv.2 vertical stack: tunnel + shrine at (10, 4)
  st.getTile(10, 4).level = 2;
  st.connectTrack(9, 4, 10, 4);
  st.connectTrack(10, 4, 11, 4);
  st.getTile(10, 4).building = { type: 'shrine', color: 'vermilion', floors: 1, variant: 0 };

  const code = encodeShareCode(st);
  assert.ok(code.startsWith('SH2-'));
  const decoded = decodeShareCode(code);
  assert.equal(decoded.ok, true);
  assert.equal(decoded.tiles.length, 324);
  assert.equal(decoded.timeMode, 'sunset');
  assert.equal(decoded.weatherMode, 'snow');
  const stackTile = decoded.tiles[4 * 18 + 10];
  assert.equal(stackTile.level, 2);
  assert.ok(stackTile.trackMask > 0);
  assert.equal(stackTile.building?.type, 'shrine');

  // Craft a minimal valid SH1- (14x14 all-empty + portal at (0,6)) code and verify migration
  const sh1Bytes = [0x53, 0x48, 0x01, 0x11]; // bottle/day/sakura
  // 14*6 = 84 empty tiles -> (0,6) non-empty -> remaining 111 empty tiles
  sh1Bytes.push(0x00, 84);
  sh1Bytes.push((1 << 6) | 10); // level=1, trackMask=DIR_W|DIR_E (8|2=10)
  sh1Bytes.push(0x00, 111);
  let h = 0x811c9dc5;
  for (const b of sh1Bytes) {
    h ^= b;
    h = Math.imul(h, 0x01000193);
  }
  const csum = h >>> 0;
  sh1Bytes.push(csum & 0xff, (csum >>> 8) & 0xff, (csum >>> 16) & 0xff, (csum >>> 24) & 0xff);
  const sh1Code = `SH1-${Buffer.from(sh1Bytes).toString('base64url')}`;
  const dec1 = decodeShareCode(sh1Code);
  assert.equal(dec1.ok, true);
  assert.equal(dec1.tiles.length, 324);
  assert.equal(dec1.tiles[8 * 18 + 2].level, 1);
  assert.ok((dec1.tiles[8 * 18 + 0].trackMask & 10) === 10);
});

test('Lv.2+ vertical tunnel stacking and postcard photo mood criteria', () => {
  const st = new WorldState('test_vert');
  st.loadPreset('bottle');
  // Place shrine on (10, 4) (level=2), then tunnel tracks underneath via connectTrack
  st.getTile(10, 4).building = { type: 'shrine', color: 'vermilion', floors: 1, variant: 0 };
  st.connectTrack(9, 4, 10, 4);
  st.connectTrack(10, 4, 11, 4);
  assert.equal(st.getTile(10, 4).building?.type, 'shrine', 'connectTrack on lv>=2 must keep rooftop shrine');
  assert.ok(st.getTile(10, 4).trackMask > 0);

  // Also test tree & road on lv>=2 tunnel (11, 4)
  st.getTile(11, 4).nature = { type: 'sakura', seed: 7 };
  st.connectTrack(11, 4, 12, 4);
  assert.equal(st.getTile(11, 4).nature?.type, 'sakura');

  const m0 = inspectWorldMetrics(st, 2);
  assert.equal(m0.tunnelTopCount >= 2, true);
  assert.equal(m0.tunnelTopBuildingCount >= 1, true);
  assert.equal(m0.hasSunsetPhoto, false);

  // Photo mood conditions
  st.capturedMoods.add('time_sunset');
  st.capturedMoods.add('photo_combo_sunset_sakura');
  st.capturedMoods.add('weather_sakura');
  st.capturedMoods.add('photo_skin_night_starry');
  st.capturedMoods.add('photo_combo_night_sakura');
  st.capturedMoods.add('photo_combo_day_snow');

  const m1 = inspectWorldMetrics(st, 2);
  assert.equal(m1.hasSunsetPhoto, true);
  assert.equal(m1.hasNightSpecialPhoto, true);
  assert.equal(m1.hasSeasonPhoto, true);
  assert.equal(m1.capturedMoodComboCount, 3);

  // Populate remaining world fixtures for wishes 5..9
  st.connectTrack(6, 8, 6, 9);
  st.getTile(5, 7).building = { type: 'house', color: 'wood', floors: 2, variant: 0 };
  st.getTile(7, 7).building = { type: 'house', color: 'slate', floors: 2, variant: 1 };
  st.getTile(8, 7).building = { type: 'house', color: 'matcha', floors: 1, variant: 2 };
  st.getTile(9, 7).building = { type: 'house', color: 'wood', floors: 1, variant: 0 };
  st.getTile(8, 5).building = { type: 'onsen', color: 'wood', floors: 1, variant: 0 };
  st.getTile(2, 11).building = { type: 'lighthouse', color: 'vermilion', floors: 1, variant: 0 };
  st.getTile(8, 4).level = 1;
  st.getTile(8, 4).road = true;
  st.getTile(9, 4).road = true;

  const m2 = inspectWorldMetrics(st, 2);
  assert.equal(checkWishCondition('wish_ramen_station', m2, 10), true);
  assert.equal(checkWishCondition('wish_onsen_lighthouse', m2, 10), true);
  assert.equal(checkWishCondition('wish_grand_town', m2, 10), true);
});

test('WorldState migrates legacy saves for scenesUnlocked, discoveredScenes, and heardSceneHints', () => {
  const base = new WorldState('test_scene_save');
  base.loadPreset('bottle');
  assert.equal(base.scenesUnlocked, false);
  assert.equal(base.discoveredScenes.size, 0);
  assert.equal(base.heardSceneHints.size, 0);

  // Legacy save with finaleShown: true and missing scene fields -> scenesUnlocked migrates to true
  const legacyFinale = base.serialize();
  delete legacyFinale.scenesUnlocked;
  delete legacyFinale.discoveredScenes;
  delete legacyFinale.heardSceneHints;
  legacyFinale.finaleShown = true;

  const restoredFinale = new WorldState('test_scene_save');
  assert.equal(restoredFinale.deserialize(legacyFinale), true);
  assert.equal(restoredFinale.scenesUnlocked, true);
  assert.equal(restoredFinale.discoveredScenes.size, 0);
  assert.equal(restoredFinale.heardSceneHints.size, 0);

  // Legacy save with finaleShown: false and missing scene fields -> scenesUnlocked remains false
  const legacyPreFinale = base.serialize();
  delete legacyPreFinale.scenesUnlocked;
  delete legacyPreFinale.discoveredScenes;
  delete legacyPreFinale.heardSceneHints;
  legacyPreFinale.finaleShown = false;

  const restoredPre = new WorldState('test_scene_save');
  assert.equal(restoredPre.deserialize(legacyPreFinale), true);
  assert.equal(restoredPre.scenesUnlocked, false);
  assert.equal(restoredPre.discoveredScenes.size, 0);
  assert.equal(restoredPre.heardSceneHints.size, 0);

  // Round-trip serialize/deserialize preserves all 3 fields and filters invalid entries
  const active = new WorldState('test_scene_save');
  active.scenesUnlocked = true;
  active.discoveredScenes.add('summer_festival');
  active.heardSceneHints.add('sakura_approach');
  const payload = active.serialize();
  assert.equal(payload.scenesUnlocked, true);
  assert.deepEqual(payload.discoveredScenes, ['summer_festival']);
  assert.deepEqual(payload.heardSceneHints, ['sakura_approach']);

  const roundTripped = new WorldState('test_scene_save');
  assert.equal(roundTripped.deserialize(payload), true);
  assert.equal(roundTripped.scenesUnlocked, true);
  assert.deepEqual([...roundTripped.discoveredScenes], ['summer_festival']);
  assert.deepEqual([...roundTripped.heardSceneHints], ['sakura_approach']);

  roundTripped.resetAllToFresh();
  assert.equal(roundTripped.scenesUnlocked, false);
  assert.equal(roundTripped.discoveredScenes.size, 0);
  assert.equal(roundTripped.heardSceneHints.size, 0);
});

test('wish_summer_festival checks festival layout + dusk/night photo', () => {
  assert.equal(WISHES.length, 10);
  const festIdx = WISHES.findIndex(w => w.id === 'wish_summer_festival');
  const grandIdx = WISHES.findIndex(w => w.id === 'wish_grand_town');
  assert.equal(festIdx, 8);
  assert.equal(grandIdx, 9);

  const st = new WorldState('test_fest_wish');
  st.initBlank();
  for (let x = 4; x <= 7; x++) {
    st.getTile(x, 8).level = 1;
    st.getTile(x, 8).road = true;
    st.getTile(x, 7).level = 1;
    st.getTile(x, 7).building = { type: 'house', color: 'wood', floors: 1, variant: 0 };
  }

  // Festival street built, but no photo yet
  const m0 = inspectWorldMetrics(st, 1);
  assert.equal(m0.hasSummerFestival, true);
  assert.equal(m0.hasFestivalNightPhoto, false);
  assert.equal(checkWishCondition('wish_summer_festival', m0), false);

  // Generic earlier time_sunset / time_night photos must NOT satisfy festival_night_photo
  st.capturedMoods.add('time_sunset');
  st.capturedMoods.add('time_night');
  const m1 = inspectWorldMetrics(st, 1);
  assert.equal(m1.hasFestivalNightPhoto, false);
  assert.equal(checkWishCondition('wish_summer_festival', m1), false);

  // Adding festival_night_photo completes the wish
  st.capturedMoods.add('festival_night_photo');
  const m2 = inspectWorldMetrics(st, 1);
  assert.equal(m2.hasSummerFestival, true);
  assert.equal(m2.hasFestivalNightPhoto, true);
  assert.equal(checkWishCondition('wish_summer_festival', m2), true);

  // Demolishing 1 house breaks festival street even with photo
  st.getTile(7, 7).building = null;
  const m3 = inspectWorldMetrics(st, 1);
  assert.equal(m3.hasSummerFestival, false);
  assert.equal(checkWishCondition('wish_summer_festival', m3), false);

  // Direct boolean metrics override works cleanly for unit checks
  assert.equal(checkWishCondition('wish_summer_festival', { hasSummerFestival: true, hasFestivalNightPhoto: true }), true);
  assert.equal(checkWishCondition('wish_summer_festival', { hasSummerFestival: true, hasFestivalNightPhoto: false }), false);
});
