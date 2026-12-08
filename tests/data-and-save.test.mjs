import test from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS, WISHES } from '../js/constants.js';
import { WorldState } from '../js/worldState.js';
import { inspectWorldMetrics, getWishChecklist } from '../js/discoveryAndWishes.js';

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
    const items = getWishChecklist(w.id, metrics, 0);
    assert.ok(items.length > 0, `empty checklist for ${w.id}`);
    for (const item of items) {
      assert.ok(item.guide && typeof item.guide.tip === 'string' && item.guide.tip.length > 0, `missing guide on ${w.id}:${item.label}`);
    }
  }

  // When all 4 flora types exist, missingFloraType is null
  st.getTile(5, 5).nature = { type: 'maple', seed: 99 };
  const fullMetrics = inspectWorldMetrics(st, 1);
  assert.equal(fullMetrics.missingFloraType, null);
});
