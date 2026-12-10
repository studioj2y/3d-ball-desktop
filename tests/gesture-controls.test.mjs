import test from 'node:test';
import assert from 'node:assert/strict';
import { DIR_N, DIR_E, DIR_S, DIR_W } from '../js/constants.js';
import { PORTAL_WEST, PORTAL_EAST } from '../js/railGraph.js';
import { WorldState } from '../js/worldState.js';
import {
  HOLD_DEMOLISH_MS,
  HOLD_RING_DELAY_MS,
  canTileBeDemolished,
  computeHoldDemolishState,
} from '../js/uxHelpers.js';

test('canTileBeDemolished checks layers, open ocean, and protected portals', () => {
  const st = new WorldState('test_gesture');
  st.loadPreset('bottle');

  // Outside bottle is never demolishable
  assert.equal(canTileBeDemolished(st.getTile(0, 0), 0, 0), false);

  // Open ocean tile (level 0, empty) cannot be demolished
  assert.equal(canTileBeDemolished(st.getTile(8, 12), 8, 12), false);

  // Land / building / road / track inside bottle is demolishable
  const bTile = st.getTile(6, 7);
  assert.ok(bTile.building);
  assert.equal(canTileBeDemolished(bTile, 6, 7), true);

  // Portal tile with only its outward stub is protected, whereas inner connection can be demolished
  const pWest = st.getTile(PORTAL_WEST.gx, PORTAL_WEST.gz);
  pWest.level = 0;
  pWest.building = null;
  pWest.nature = null;
  pWest.road = false;
  pWest.trackMask = DIR_W;
  assert.equal(canTileBeDemolished(pWest, PORTAL_WEST.gx, PORTAL_WEST.gz), false);

  pWest.trackMask = DIR_W | DIR_E;
  assert.equal(canTileBeDemolished(pWest, PORTAL_WEST.gx, PORTAL_WEST.gz), true);

  const pEast = st.getTile(PORTAL_EAST.gx, PORTAL_EAST.gz);
  pEast.level = 0;
  pEast.trackMask = DIR_E;
  assert.equal(canTileBeDemolished(pEast, PORTAL_EAST.gx, PORTAL_EAST.gz), false);
});

test('computeHoldDemolishState handles grace delay, progress, remainingSec, and completion', () => {
  assert.equal(HOLD_DEMOLISH_MS, 1500);

  const beforeRing = computeHoldDemolishState(100);
  assert.equal(beforeRing.visible, false);
  assert.equal(beforeRing.completed, false);

  const atShow = computeHoldDemolishState(HOLD_RING_DELAY_MS);
  assert.equal(atShow.visible, true);
  assert.equal(atShow.completed, false);

  const half = computeHoldDemolishState(750);
  assert.equal(half.visible, true);
  assert.equal(half.completed, false);
  assert.ok(Math.abs(half.progress - 0.5) < 1e-6);
  assert.ok(Math.abs(half.remainingSec - 0.75) < 1e-6);

  const done = computeHoldDemolishState(1500);
  assert.equal(done.visible, false);
  assert.equal(done.completed, true);
  assert.equal(done.progress, 1);
  assert.equal(done.remainingSec, 0);
});

test('placeTrackAuto supports single-tap straight lines, curves, and 3-way switches', () => {
  const st = new WorldState('test_track_tap');
  st.loadPreset('empty');

  // Isolated cell -> defaults to E-W line
  st.placeTrackAuto(8, 8);
  assert.equal(st.getTile(8, 8).trackMask, DIR_E | DIR_W);

  // Single tap on adjacent north cell connects to (8, 8) -> turns/switches cleanly
  st.placeTrackAuto(8, 7);
  assert.ok(st.getTile(8, 7).trackMask & DIR_S);
  // Existing tile (8, 8) did NOT have DIR_N; tapping (8, 7) connected into (8, 8) creating a 3-way T switch!
  assert.equal(st.getTile(8, 8).trackMask, DIR_E | DIR_W | DIR_N);

  // Also test clicking directly on a track tile next to an unconnected neighbor adds the branch
  st.getTile(9, 10).trackMask = DIR_E | DIR_W;
  st.getTile(9, 9).trackMask = DIR_N | DIR_S;
  st.placeTrackAuto(9, 10);
  assert.equal(st.getTile(9, 10).trackMask, DIR_E | DIR_W | DIR_N);
});
