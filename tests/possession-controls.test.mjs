import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampPossessLookOffsets,
  clampCabinLookOffsets,
  stepPossessLookReturn,
  clampPossessFov,
  pickNextPossessionVillager,
  computeMiniatureDofParams,
  advancePossessLookDrag,
} from '../js/uxHelpers.js';

test('clampPossessLookOffsets clamps yaw to [-2.0, 2.0] and pitch to [-0.44, 0.78]', () => {
  assert.deepEqual(clampPossessLookOffsets(0, 0), { yaw: 0, pitch: 0 });
  assert.deepEqual(clampPossessLookOffsets(1.25, 0.35), { yaw: 1.25, pitch: 0.35 });
  assert.deepEqual(clampPossessLookOffsets(-1.8, -0.3), { yaw: -1.8, pitch: -0.3 });

  assert.deepEqual(clampPossessLookOffsets(3.5, 1.5), { yaw: 2.0, pitch: 0.78 });
  assert.deepEqual(clampPossessLookOffsets(-4.2, -1.2), { yaw: -2.0, pitch: -0.44 });
  assert.deepEqual(clampPossessLookOffsets(2.0, 0.78), { yaw: 2.0, pitch: 0.78 });
  assert.deepEqual(clampPossessLookOffsets(-2.0, -0.44), { yaw: -2.0, pitch: -0.44 });

  assert.deepEqual(clampPossessLookOffsets(Number.NaN, undefined), { yaw: 0, pitch: 0 });
});

test('stepPossessLookReturn keeps offsets unchanged while idleSec < 2.0 and eases exponentially after 2.0s', () => {
  assert.deepEqual(stepPossessLookReturn(1.2, -0.3, 0.0, 0.1), { yaw: 1.2, pitch: -0.3 });
  assert.deepEqual(stepPossessLookReturn(1.2, -0.3, 1.99, 0.1), { yaw: 1.2, pitch: -0.3 });

  const dt = 0.25;
  const expectedFactor = Math.exp(-2.8 * dt);
  const res = stepPossessLookReturn(1.0, -0.4, 2.0, dt);
  assert.ok(Math.abs(res.yaw - 1.0 * expectedFactor) < 1e-6);
  assert.ok(Math.abs(res.pitch - (-0.4) * expectedFactor) < 1e-6);

  // Repeated easing converges smoothly toward 0 without crossing zero
  let cur = { yaw: -1.6, pitch: 0.65 };
  for (let i = 0; i < 30; i++) {
    const next = stepPossessLookReturn(cur.yaw, cur.pitch, 3.0, 0.1);
    assert.ok(next.yaw <= 0 && next.yaw > cur.yaw);
    assert.ok(next.pitch >= 0 && next.pitch < cur.pitch);
    cur = next;
  }
  assert.ok(Math.abs(cur.yaw) < 1e-3 && Math.abs(cur.pitch) < 1e-3);
});

test('clampPossessFov clamps FOV strictly within [35, 70] and handles non-finite input', () => {
  assert.equal(clampPossessFov(50), 50);
  assert.equal(clampPossessFov(35), 35);
  assert.equal(clampPossessFov(70), 70);
  assert.equal(clampPossessFov(18), 35);
  assert.equal(clampPossessFov(95), 70);
  assert.equal(clampPossessFov(Number.NaN), 50);
  assert.equal(clampPossessFov(undefined), 50);
});

test('pickNextPossessionVillager selects nearest peer by 2D (px, pz), ignores self, and falls back cleanly', () => {
  assert.equal(pickNextPossessionVillager([], null), null);
  assert.equal(pickNextPossessionVillager([{ id: 0, px: 0, pz: 0 }], { id: 0, px: 0, pz: 0 }), null);
  assert.equal(pickNextPossessionVillager([{ id: 0, px: 0, pz: 0 }, null], { id: 0, px: 0, pz: 0 }), null);

  const v0 = { id: 0, px: 1.0, py: 0.5, pz: 1.0 };
  const v1 = { id: 1, px: 4.0, py: 0.5, pz: 4.0 };
  const v2 = { id: 2, px: 1.4, py: 1.6, pz: 1.3 }; // Closest in 2D despite higher py
  const v3 = { id: 3, px: 2.5, py: 0.5, pz: 2.5 };

  const picked = pickNextPossessionVillager([v0, v1, v2, v3], v0);
  assert.equal(picked, v2);

  // Fallback to index order when coords are missing
  const m0 = { id: 0 };
  const m1 = { id: 1 };
  const m2 = { id: 2 };
  assert.equal(pickNextPossessionVillager([m0, m1, m2], m0), m1);
  assert.equal(pickNextPossessionVillager([m0, m1, m2], m1), m2);
  assert.equal(pickNextPossessionVillager([m0, m1, m2], m2), m0);
  assert.equal(pickNextPossessionVillager([m0, m1, m2], null), m0);
});

test('computeMiniatureDofParams treats isMacro flag identically to macro close-up DoF preset', () => {
  const macro = computeMiniatureDofParams(4.0, { isMacro: true, tier: 3 });
  const follow = computeMiniatureDofParams(4.0, { followCam: true, tier: 3 });
  assert.deepEqual(macro, follow);
});

test('advancePossessLookDrag suppresses tap when touch <=12px or mouse 5-6px look-drag engages/rotates', () => {
  // Touch drag <= 12px (e.g. 8px): rotates camera and marks rotated=true so tap does not fire
  const touchDrag = {
    pointerType: 'touch',
    button: 0,
    startX: 100,
    startY: 100,
    lastX: 100,
    lastY: 100,
    active: true,
    activated: false,
    rotated: false,
  };
  // Zero-delta pointermove must not mark rotated
  const touchNoMove = advancePossessLookDrag(touchDrag, 100, 100, 0, 0);
  assert.equal(touchNoMove.rotated, false);
  assert.equal(touchDrag.rotated, false);

  const touchStep = advancePossessLookDrag(touchDrag, 108, 102, 0, 0);
  assert.equal(touchStep.rotated, true);
  assert.equal(touchDrag.rotated, true);
  assert.ok(touchStep.yaw > 0 && touchStep.pitch > 0);

  // Mouse drag in 5-6px window: <=5px stays inactive, >5px engages & rotates without allowing tap
  const mouseDrag = {
    pointerType: 'mouse',
    button: 0,
    startX: 200,
    startY: 200,
    lastX: 200,
    lastY: 200,
    active: false,
    activated: false,
    rotated: false,
  };
  const sub5 = advancePossessLookDrag(mouseDrag, 204, 200, 0, 0);
  assert.equal(sub5.active, false);
  assert.equal(sub5.rotated, false);
  assert.equal(sub5.suppressTap, false);

  const at55 = advancePossessLookDrag(mouseDrag, 205.5, 200, sub5.yaw, sub5.pitch);
  assert.equal(at55.active, true);
  assert.equal(at55.suppressTap, true);
  assert.equal(mouseDrag.activated, true);

  const at58 = advancePossessLookDrag(mouseDrag, 205.8, 200, at55.yaw, at55.pitch);
  assert.equal(at58.rotated, true);
  assert.equal(at58.suppressTap, true);
  assert.ok(at58.yaw > 0);
});

test('advancePossessLookDrag supports custom clampCabinLookOffsets (±2.6 yaw, -0.38..0.60 pitch)', () => {
  const drag = {
    pointerType: 'mouse',
    button: 2,
    startX: 100,
    startY: 100,
    lastX: 100,
    lastY: 100,
    active: true,
    activated: true,
    rotated: false,
  };
  // Drag far right & far up -> cabin clamp permits yaw up to 2.6 and caps pitch at 0.60
  const res = advancePossessLookDrag(drag, 900, 500, 0, 0, clampCabinLookOffsets);
  assert.equal(res.yaw, 2.6);
  assert.equal(res.pitch, 0.60);

  // Drag far left & far down -> cabin clamp caps yaw at -2.6 and pitch at -0.38
  const res2 = advancePossessLookDrag(drag, -1000, -500, res.yaw, res.pitch, clampCabinLookOffsets);
  assert.equal(res2.yaw, -2.6);
  assert.equal(res2.pitch, -0.38);
});
