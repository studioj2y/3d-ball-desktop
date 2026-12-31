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

const cabinMod = await import('../js/trainCabinRig.js');
const { TrainCabinRig } = cabinMod;
const evaluateWalkInTransition = cabinMod.evaluateWalkInTransition;
const computeQuadBezierPoint = cabinMod.computeQuadBezierPoint;
const computeTrainLocalPoint = cabinMod.computeTrainLocalPoint;

const { WorldState } = await import('../js/worldState.js');
const { TrainAndLifeSystem } = await import('../js/trainSystem.js');

test('evaluateWalkInTransition produces smooth monotonic curves and overlapping interior/exterior crossfade', () => {
  assert.equal(typeof evaluateWalkInTransition, 'function');

  // Walk-In ('in'): exterior -> interior
  const inStart = evaluateWalkInTransition(0, 'in');
  const inMid = evaluateWalkInTransition(0.55, 'in');
  const inEnd = evaluateWalkInTransition(1, 'in');

  assert.equal(inStart.posT, 0);
  assert.equal(inStart.carOpacity, 1);
  assert.equal(inStart.cabinOpacity, 0);
  assert.equal(inStart.cabinMuffle, 0);

  // Mid-transition must overlap both car and cabin opacities (zero pop / zero blank frame)
  assert.ok(inMid.posT > 0.3 && inMid.posT < 0.85);
  assert.ok(inMid.lookT >= inMid.posT, 'lookT should lead posT slightly for natural walk-in gaze');
  assert.ok(inMid.carOpacity > 0 && inMid.carOpacity < 1, `expected partial carOpacity at t=0.55, got ${inMid.carOpacity}`);
  assert.ok(inMid.cabinOpacity > 0 && inMid.cabinOpacity < 1, `expected partial cabinOpacity at t=0.55, got ${inMid.cabinOpacity}`);

  assert.equal(inEnd.posT, 1);
  assert.equal(inEnd.lookT, 1);
  assert.equal(inEnd.fovT, 1);
  assert.equal(inEnd.carOpacity, 0);
  assert.equal(inEnd.cabinOpacity, 1);
  assert.ok(inEnd.cabinMuffle > 0.15 && inEnd.cabinMuffle <= 0.4);

  // Walk-Out ('out'): interior -> exterior (mirror symmetry)
  const outStart = evaluateWalkInTransition(0, 'out');
  const outMid = evaluateWalkInTransition(0.45, 'out');
  const outEnd = evaluateWalkInTransition(1, 'out');

  assert.equal(outStart.cabinOpacity, 1);
  assert.equal(outStart.carOpacity, 0);
  assert.ok(outMid.cabinOpacity > 0 && outMid.cabinOpacity < 1);
  assert.ok(outMid.carOpacity > 0 && outMid.carOpacity < 1);
  assert.equal(outEnd.cabinOpacity, 0);
  assert.equal(outEnd.carOpacity, 1);
  assert.equal(outEnd.cabinMuffle, 0);
});

test('computeQuadBezierPoint and computeTrainLocalPoint evaluate curved side-window approach paths', () => {
  assert.equal(typeof computeQuadBezierPoint, 'function');
  assert.equal(typeof computeTrainLocalPoint, 'function');

  const p0 = new THREE.Vector3(0, 0, 0);
  const via = new THREE.Vector3(0, 4, 2);
  const p2 = new THREE.Vector3(4, 0, 0);
  const at0 = computeQuadBezierPoint(p0, via, p2, 0);
  const atHalf = computeQuadBezierPoint(p0, via, p2, 0.5);
  const at1 = computeQuadBezierPoint(p0, via, p2, 1);

  assert.ok(at0.distanceTo(p0) < 1e-6);
  assert.ok(at1.distanceTo(p2) < 1e-6);
  assert.ok(Math.abs(atHalf.x - 1.0) < 1e-5 && Math.abs(atHalf.y - 2.0) < 1e-5 && Math.abs(atHalf.z - 1.0) < 1e-5);

  // At travelYaw = 0 (facing +Z): localRight = (-1, 0, 0) or (+1, 0, 0) perpendicular to +Z
  const w0 = computeTrainLocalPoint({ x: 2, y: 1, z: 3 }, 0, 0.6, 0.35, -0.2);
  assert.ok(Math.abs(w0.y - 1.35) < 1e-5);
  assert.ok(Math.abs(w0.z - 2.8) < 1e-5);
  assert.ok(Math.abs(Math.abs(w0.x - 2) - 0.6) < 1e-5);

  // At travelYaw = Math.PI / 2 (facing +X): forward is +X, side is ±Z
  const w90 = computeTrainLocalPoint({ x: 2, y: 1, z: 3 }, Math.PI / 2, 0.6, 0.35, 0.5);
  assert.ok(Math.abs(w90.x - 2.5) < 1e-5);
  assert.ok(Math.abs(Math.abs(w90.z - 3) - 0.6) < 1e-5);
});

test('TrainCabinRig.setOpacity fades all cabin materials cleanly with depthWrite kept on and resets on hide', () => {
  const rig = new TrainCabinRig();
  rig.setVisible(true);
  assert.equal(typeof rig.setOpacity, 'function');

  rig.setOpacity(0.5);
  assert.ok(Math.abs(rig.opacity - 0.5) < 1e-5);
  let checked = 0;
  rig.scene.traverse(obj => {
    if (obj.isMesh && obj.material) {
      checked++;
      assert.equal(obj.material.transparent, true);
      assert.equal(obj.material.depthWrite, true);
      assert.ok(Math.abs(obj.material.opacity - 0.5) < 1e-5);
    }
  });
  assert.ok(checked >= 10, 'expected all cabin rig meshes to receive opacity');

  rig.setOpacity(1.0);
  rig.scene.traverse(obj => {
    if (obj.isMesh && obj.material) {
      assert.equal(obj.material.transparent, false);
      assert.equal(obj.material.opacity, 1);
    }
  });

  // setVisible(false) resets strap pivot angles and restores full opacity
  rig.updatePose({ x: 0, y: 0.5, z: 0 }, 0, 2.5, 1.5, 0.05);
  rig.setOpacity(0.35);
  rig.setVisible(false);
  assert.equal(rig.opacity, 1);
  for (const item of rig._strapPivots) {
    assert.equal(item.pivot.rotation.x, 0);
    assert.equal(item.pivot.rotation.z, 0);
  }
  rig.dispose();
});

test('TrainAndLifeSystem.setCabinTransitionBlend smoothly crossfades ridden car and cabinRig without breaking exterior restore', () => {
  const scene = new THREE.Scene();
  const state = new WorldState();
  state.loadPreset('bottle');
  const sys = new TrainAndLifeSystem(scene);
  sys.ensureTrainCount(state, 1, 'enoden');
  sys.rebuildCritters(state, null);

  assert.equal(typeof sys.setCabinTransitionBlend, 'function');
  const v = sys.villagers[0];
  assert.ok(v, 'bottle preset must spawn villagers');
  sys.setPossessedVillager(v, state, null);

  const tr = sys.trains[0];
  const ps = sys.possessState;
  ps.phase = 'ride';
  ps.rideTrainId = tr.id;
  ps.rideCarIdx = 0;
  ps.rideViewMode = 'cabin';
  sys._syncRideState(v, ps, tr, 0, true);

  // Mid-walk-in blend: both exterior car and cabinRig partially visible simultaneously
  sys.setCabinTransitionBlend(0.6, 0.45);
  assert.equal(sys.cabinRig.visible, true);
  assert.ok(Math.abs(sys.cabinRig.opacity - 0.6) < 1e-5);
  assert.notEqual(sys.getPossessedCabinScene(), null);
  assert.equal(tr.cars[0].group.visible, true);
  assert.ok(Math.abs(tr.cars[0].fadeMats[0].opacity - 0.45) < 1e-5);

  // Syncing cars during transition preserves the suppressed car alpha override
  tr.syncCars(0, 0);
  assert.equal(tr.cars[0].group.visible, true);
  assert.ok(Math.abs(tr.cars[0].fadeMats[0].opacity - 0.45) < 1e-5);

  // End of walk-in: cabin fully opaque, exterior car hidden
  sys.setCabinTransitionBlend(1.0, 0.0);
  assert.equal(sys.cabinRig.visible, true);
  assert.equal(sys.cabinRig.opacity, 1);
  assert.equal(tr.cars[0].group.visible, false);

  // End of walk-out (switched to exterior): cabin hidden, exterior car restored opaque
  ps.rideViewMode = 'exterior';
  sys.setCabinTransitionBlend(0.0, 1.0);
  assert.equal(sys.cabinRig.visible, false);
  assert.equal(sys.getPossessedCabinScene(), null);
  assert.equal(tr.cars[0].group.visible, true);
  assert.equal(tr.cars[0].fadeMats[0].opacity, 1);

  sys.dispose();
});
