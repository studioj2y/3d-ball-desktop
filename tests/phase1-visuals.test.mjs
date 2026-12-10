import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldState } from '../js/worldState.js';
import {
  pickTownLightPositions,
  computeMiniatureDofParams,
  buildVillagerWalkPath,
  pickVillagerProfile,
  computeVillagerLaneOffset,
  stepVillagerBehavior,
} from '../js/uxHelpers.js';

test('pickTownLightPositions returns <= 6 well-spaced lamp positions prioritized over buildings', () => {
  const st = new WorldState('test_lights');
  st.loadPreset('bottle');

  const lamps = pickTownLightPositions(st, 6, 2.6);
  assert.ok(lamps.length >= 1 && lamps.length <= 6);
  assert.ok(lamps.length >= 2);
  for (const lp of lamps) {
    assert.ok(Number.isFinite(lp.x) && Number.isFinite(lp.y) && Number.isFinite(lp.z));
    assert.ok(lp.y > 0.5);
  }

  for (let z = 3; z <= 12; z++) {
    for (let x = 3; x <= 12; x++) {
      const t = st.getTile(x, z);
      if (t && t.level > 0 && !t.building) {
        t.building = { type: 'house', color: 'wood', floors: 1, variant: 0 };
      }
    }
  }
  const denseLamps = pickTownLightPositions(st, 6, 2.6);
  assert.equal(denseLamps.length, 6);
});

test('computeMiniatureDofParams returns wide horizontal tilt-shift band and tier-1 blur throttling', () => {
  const overview = computeMiniatureDofParams(34, { followCam: false, roamMode: false, tier: 3 });
  assert.equal(overview.focalDistance, 34);
  assert.ok(overview.radialInner > 0 && overview.radialOuter > overview.radialInner);
  assert.ok(overview.ellipseAspect < 1.0 && overview.blurSpread >= 2.0);
  assert.ok(overview.bandInnerY >= 0.23 && overview.bandInnerY <= 0.26);
  assert.ok(overview.bandOuterY > overview.bandInnerY);
  assert.ok(overview.bandInnerX >= 0.39 && overview.bandOuterX > overview.bandInnerX);
  assert.ok(overview.edgeBlurX > 0 && overview.edgeBlurX <= 0.85);

  const follow = computeMiniatureDofParams(8, { followCam: true, roamMode: false, tier: 3 });
  assert.equal(follow.focalDistance, 8);
  assert.ok(follow.radialInner < overview.radialInner);
  assert.ok(follow.bandInnerY < overview.bandInnerY && follow.bandInnerX < overview.bandInnerX);
  assert.ok(follow.blurSpread > overview.blurSpread);

  const lowTier = computeMiniatureDofParams(34, { followCam: false, roamMode: false, tier: 1 });
  assert.ok(lowTier.blurSpread < overview.blurSpread);
});

test('buildVillagerWalkPath traverses connected stone roads and handles isolated or invalid cells', () => {
  const st = new WorldState('test_walk');
  st.loadPreset('bottle');

  // Bottle preset has road at (5,6)-(6,6)-(7,6)
  const path = buildVillagerWalkPath(st, 5, 6, 4);
  assert.ok(path.length >= 3, `expected >= 3 connected road cells, got ${path.length}`);
  assert.equal(path[0].x, 5);
  assert.equal(path[0].z, 6);

  // Isolated road tile returns single waypoint
  st.getTile(3, 4).level = 1;
  st.getTile(3, 4).road = true;
  const single = buildVillagerWalkPath(st, 3, 4, 4);
  assert.equal(single.length, 1);

  // Non-road cell returns empty array
  assert.deepEqual(buildVillagerWalkPath(st, 8, 12, 4), []);
});

test('WorldState defaults inkOutline to false, migrates legacy saves, and persists opt-in true', () => {
  const fresh = new WorldState('test_ink_fresh');
  fresh.loadPreset('bottle');
  assert.equal(fresh.prefs.inkOutline, false);
  assert.equal(fresh.prefs.inkDefaultV2Migrated, true);

  // Legacy save without inkDefaultV2Migrated should migrate inkOutline -> false once
  const legacyRaw = fresh.serialize();
  legacyRaw.prefs.inkOutline = true;
  delete legacyRaw.prefs.inkDefaultV2Migrated;
  const migrated = new WorldState('test_ink_migrated');
  migrated.deserialize(legacyRaw);
  assert.equal(migrated.prefs.inkOutline, false);
  assert.equal(migrated.prefs.inkDefaultV2Migrated, true);

  // Explicit opt-in after v2 migration should persist cleanly
  migrated.prefs.inkOutline = true;
  const optedIn = new WorldState('test_ink_optin');
  optedIn.deserialize(migrated.serialize());
  assert.equal(optedIn.prefs.inkOutline, true);
});

test('WorldState persists dofEnabled preference cleanly with true default', () => {
  const st = new WorldState('test_dof_pref');
  st.loadPreset('bottle');
  assert.equal(st.prefs.dofEnabled, true);

  st.prefs.dofEnabled = false;
  const saved = st.serialize();
  const restored = new WorldState('test_dof_pref2');
  restored.deserialize(saved);
  assert.equal(restored.prefs.dofEnabled, false);
});

test('pickVillagerProfile assigns child minority, adult majority, and off-center laneMag', () => {
  const profiles = Array.from({ length: 12 }, (_, i) => pickVillagerProfile(i));
  const children = profiles.filter(p => p.isChild);
  const adults = profiles.filter(p => !p.isChild);

  assert.equal(children.length, 3);
  assert.equal(adults.length, 9);
  for (const c of children) {
    assert.equal(c.archIdx, 4);
    assert.ok(c.scaleY < 0.7 && c.scaleXZ < 0.7);
    assert.ok(c.hopFreq > 7.5);
  }
  for (const p of profiles) {
    assert.ok(p.laneMag >= 0.14 && p.laneMag <= 0.215);
    assert.ok(p.laneSign === 1 || p.laneSign === -1);
  }
});

test('computeVillagerLaneOffset pushes villagers perpendicularly off road centerline', () => {
  const right = computeVillagerLaneOffset(1, 0, 1, 0.16, 0, 0);
  const left = computeVillagerLaneOffset(1, 0, -1, 0.16, 0, 0);
  assert.equal(Math.abs(right.ox) < 1e-6, true);
  assert.ok(Math.abs(right.oz - 0.16) < 1e-6);
  assert.ok(Math.abs(left.oz + 0.16) < 1e-6);

  const bounded = computeVillagerLaneOffset(3, 4, 1, 0.5, 1, 0);
  assert.ok(Math.hypot(bounded.ox, bounded.oz) <= 0.2151);
});

test('stepVillagerBehavior pauses walkDist during photo/drink/emote, triggers flash, and recovers', () => {
  const prof = pickVillagerProfile(0);
  const v = {
    isChild: prof.isChild,
    speed: prof.speed,
    walkDist: 1.0,
    action: 'walk',
    actionAge: 0,
    actionDur: 0.2,
    actionTimer: 0.1,
    lastAction: null,
    flashTimer: 0,
    flashDone: false,
    flash2Done: false,
    photoDoubleSnap: false,
    emoteSent: false,
    walkEmoteCooldown: 99,
    lookSide: 1,
  };

  // Trigger transition into 'photo' (rng=0.1 picks photo)
  stepVillagerBehavior(v, 0.2, 1.0, { timeMode: 'day', weatherMode: 'sakura' }, () => 0.1);
  assert.equal(v.action, 'photo');
  const pausedDist = v.walkDist;

  // Step to flash timing (actionAge >= 0.85) and full photo completion (2.5-3.1s)
  let sawFlash = false;
  let sawEmoji = false;
  for (let i = 0; i < 36; i++) {
    const res = stepVillagerBehavior(v, 0.1, 1.2 + i * 0.1, { timeMode: 'day', weatherMode: 'sakura' }, () => 0.2);
    if (res.flashTriggered) sawFlash = true;
    if (res.emoteEmoji) sawEmoji = true;
    if (v.action === 'photo') {
      assert.equal(v.walkDist, pausedDist);
    }
    if (v.action === 'walk') break;
  }
  assert.equal(sawFlash, true);
  assert.equal(sawEmoji, true);
  assert.equal(v.action, 'walk');
  assert.equal(v.walkDist, pausedDist);
});
