import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import * as THREE from '../vendor/three.module.min.js';
import { DIR_E, DIR_W, LEVEL_H, TRAIN_SKIN_MAP } from '../js/constants.js';
import { WorldState } from '../js/worldState.js';
import { gridToWorld } from '../js/railGraph.js';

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

const {
  STATION_WAIT_TIMEOUT_SEC,
  createPossessionState,
  pickRideCarIndex,
  computeStopsToRide,
  findStationAlightRoadCell,
  evaluateStationStopAction,
  cycleRideAlightIntent,
  toggleRideViewMode,
  clampCabinLookOffsets,
  buildWanderRoute,
} = await import('../js/uxHelpers.js');

const {
  computeCabinSway,
  computeCabinCameraPose,
  TrainCabinRig,
} = await import('../js/trainCabinRig.js');

const { InkPostPipeline } = await import('../js/inkRenderer.js');
const { TrainAndLifeSystem } = await import('../js/trainSystem.js');
const { buildSceneContext, evaluateScenes } = await import('../js/sceneRules.js');

function makeBlankWorld() {
  const st = new WorldState('test_possession_riding');
  st.initBlank();
  return st;
}

test('STATION_WAIT_TIMEOUT_SEC and createPossessionState expose Phase 2 riding defaults', () => {
  assert.equal(STATION_WAIT_TIMEOUT_SEC, 18);

  const ps = createPossessionState(1);
  assert.equal(ps.villagerId, 1);
  assert.equal(ps.phase, 'walk');
  assert.deepEqual(ps.recentPois, []);
  assert.deepEqual(ps.route, []);
  assert.equal(ps.routeIdx, 0);
  assert.equal(ps.segFrac, 0);
  assert.equal(ps.waitTimer, 0);
  assert.equal(ps.yieldAtCrossing, false);
  assert.equal(ps.stationCell, null);
  assert.equal(ps.stationRoadCell, null);
  assert.equal(ps.stationWaitElapsed, 0);
  assert.equal(ps.rideTrainId, null);
  assert.equal(ps.rideCarIdx, 0);
  assert.equal(ps.rideViewMode, 'cabin');
  assert.equal(ps.alightIntent, 'auto');
  assert.equal(ps.stopsRemaining, 0);
  assert.equal(ps.boardedStopSeq, -1);
  assert.equal(ps.lastStopSeqSeen, -1);
  assert.equal(ps.alightElapsed, 0);
  assert.equal(ps.alightFrom, null);
  assert.equal(ps.alightTo, null);
});

test('pickRideCarIndex picks passenger coach for steam and clamped leadIdx for electric/sakura trains', () => {
  const steamLead0 = { skin: TRAIN_SKIN_MAP.steam, cars: [{}, {}], leadIdx: 0 };
  const steamLead1 = { skin: TRAIN_SKIN_MAP.steam, cars: [{}, {}], leadIdx: 1 };
  assert.equal(pickRideCarIndex(steamLead0), 1);
  assert.equal(pickRideCarIndex(steamLead1), 1);

  const enoden0 = { skin: TRAIN_SKIN_MAP.enoden, cars: [{}, {}], leadIdx: 0 };
  const enoden1 = { skin: TRAIN_SKIN_MAP.enoden, cars: [{}, {}], leadIdx: 1 };
  assert.equal(pickRideCarIndex(enoden0), 0);
  assert.equal(pickRideCarIndex(enoden1), 1);

  const starry0 = { skin: TRAIN_SKIN_MAP.starry, cars: [{}, {}], leadIdx: 0 };
  const starry1 = { skin: TRAIN_SKIN_MAP.starry, cars: [{}, {}], leadIdx: 1 };
  assert.equal(pickRideCarIndex(starry0), 0);
  assert.equal(pickRideCarIndex(starry1), 1);

  const sakura = { skin: TRAIN_SKIN_MAP.sakura, cars: [{}], leadIdx: 1 };
  assert.equal(pickRideCarIndex(sakura), 0);

  assert.equal(pickRideCarIndex(null), 0);
  assert.equal(pickRideCarIndex({ skin: TRAIN_SKIN_MAP.enoden, cars: [{}, {}], leadIdx: -3 }), 0);
  assert.equal(pickRideCarIndex({ skin: TRAIN_SKIN_MAP.enoden, cars: [{}, {}], leadIdx: 9 }), 1);
});

test('computeStopsToRide returns 1 for <= 1 stations and 1 or 2 via rng for >= 2 stations', () => {
  assert.equal(computeStopsToRide(0, () => 0.9), 1);
  assert.equal(computeStopsToRide(1, () => 0.9), 1);
  assert.equal(computeStopsToRide(-2, () => 0.9), 1);

  assert.equal(computeStopsToRide(2, () => 0.0), 1);
  assert.equal(computeStopsToRide(2, () => 0.499), 1);
  assert.equal(computeStopsToRide(2, () => 0.5), 2);
  assert.equal(computeStopsToRide(4, () => 0.95), 2);
});

test('evaluateStationStopAction guards boardedStopSeq, stays idempotent, and honors auto/next/stay + hasRoad', () => {
  // Never alight at the boarding stop even if intent is next or stopsRemaining is 0
  const psBoardNext = {
    alightIntent: 'next',
    stopsRemaining: 0,
    boardedStopSeq: 5,
    lastStopSeqSeen: -1,
  };
  assert.deepEqual(evaluateStationStopAction(psBoardNext, 5, true), {
    shouldAlight: false,
    nextStopsRemaining: 0,
    nextLastStopSeqSeen: -1,
  });

  const psBoardAutoZero = {
    alightIntent: 'auto',
    stopsRemaining: 0,
    boardedStopSeq: 5,
    lastStopSeqSeen: 5,
  };
  assert.deepEqual(evaluateStationStopAction(psBoardAutoZero, 5, true), {
    shouldAlight: false,
    nextStopsRemaining: 0,
    nextLastStopSeqSeen: 5,
  });

  // Invalid or negative stopSeq never triggers alight
  assert.deepEqual(evaluateStationStopAction(psBoardNext, -1, true), {
    shouldAlight: false,
    nextStopsRemaining: 0,
    nextLastStopSeqSeen: -1,
  });

  // Auto mode with 2 stops remaining: stop 6 -> 1 remaining (no alight), repeated stop 6 -> idempotent
  const psAuto = {
    alightIntent: 'auto',
    stopsRemaining: 2,
    boardedStopSeq: 5,
    lastStopSeqSeen: 5,
  };
  const stop6 = evaluateStationStopAction(psAuto, 6, true);
  assert.deepEqual(stop6, {
    shouldAlight: false,
    nextStopsRemaining: 1,
    nextLastStopSeqSeen: 6,
  });

  const psAfter6 = {
    ...psAuto,
    stopsRemaining: stop6.nextStopsRemaining,
    lastStopSeqSeen: stop6.nextLastStopSeqSeen,
  };
  // Repeated stopSeq === lastStopSeqSeen is idempotent
  assert.deepEqual(evaluateStationStopAction(psAfter6, 6, true), {
    shouldAlight: false,
    nextStopsRemaining: 1,
    nextLastStopSeqSeen: 6,
  });

  // Next new stop (7) decrements to 0 -> alights when hasRoad is true, skips when false
  assert.deepEqual(evaluateStationStopAction(psAfter6, 7, true), {
    shouldAlight: true,
    nextStopsRemaining: 0,
    nextLastStopSeqSeen: 7,
  });
  assert.deepEqual(evaluateStationStopAction(psAfter6, 7, false), {
    shouldAlight: false,
    nextStopsRemaining: 0,
    nextLastStopSeqSeen: 7,
  });

  // Stay mode never auto-alights and preserves stopsRemaining
  const psStay = {
    alightIntent: 'stay',
    stopsRemaining: 1,
    boardedStopSeq: 5,
    lastStopSeqSeen: 5,
  };
  assert.deepEqual(evaluateStationStopAction(psStay, 6, true), {
    shouldAlight: false,
    nextStopsRemaining: 1,
    nextLastStopSeqSeen: 6,
  });

  // Next mode alights on the next new stop only when hasRoad is true
  const psNext = {
    alightIntent: 'next',
    stopsRemaining: 2,
    boardedStopSeq: 5,
    lastStopSeqSeen: 5,
  };
  assert.deepEqual(evaluateStationStopAction(psNext, 6, true), {
    shouldAlight: true,
    nextStopsRemaining: 2,
    nextLastStopSeqSeen: 6,
  });
  assert.deepEqual(evaluateStationStopAction(psNext, 6, false), {
    shouldAlight: false,
    nextStopsRemaining: 2,
    nextLastStopSeqSeen: 6,
  });
});

test('findStationAlightRoadCell finds 4-adjacent walkable road within |Δlevel| <= 1 and prefers non-crossing', () => {
  const st = makeBlankWorld();
  const sx = 8;
  const sz = 8;
  st.getTile(sx, sz).level = 1;
  st.getTile(sx, sz).building = { type: 'station', color: 'wood', floors: 1, variant: 0 };

  // No adjacent road -> null
  assert.equal(findStationAlightRoadCell(st, { x: sx, z: sz }), null);

  // Sheer cliff |Δlevel| === 2 road ignored
  st.getTile(sx, sz - 1).level = 3;
  st.getTile(sx, sz - 1).road = true;
  assert.equal(findStationAlightRoadCell(st, { x: sx, z: sz }), null);

  // Crossing road at north (first in _UX_DIRS) is accepted when it's the only valid road
  st.getTile(sx, sz - 1).level = 1;
  st.getTile(sx, sz - 1).road = true;
  st.getTile(sx, sz - 1).trackMask = DIR_E | DIR_W;
  const crossingOnly = findStationAlightRoadCell(st, { x: sx, z: sz });
  assert.ok(crossingOnly);
  assert.equal(crossingOnly.x, sx);
  assert.equal(crossingOnly.z, sz - 1);

  // Non-crossing road at south (later in scan order) is preferred over crossing
  st.getTile(sx, sz + 1).level = 2;
  st.getTile(sx, sz + 1).road = true;
  st.getTile(sx, sz + 1).trackMask = 0;
  const preferred = findStationAlightRoadCell(st, { x: sx, z: sz });
  const expectedWorld = gridToWorld(sx, sz + 1);
  assert.deepEqual(preferred, {
    x: sx,
    z: sz + 1,
    wx: expectedWorld.wx,
    wz: expectedWorld.wz,
    y: 2 * LEVEL_H + 0.015,
  });
});

test('cycleRideAlightIntent, toggleRideViewMode, and clampCabinLookOffsets enforce exact contracts', () => {
  assert.equal(cycleRideAlightIntent('auto'), 'next');
  assert.equal(cycleRideAlightIntent('next'), 'stay');
  assert.equal(cycleRideAlightIntent('stay'), 'auto');
  assert.equal(cycleRideAlightIntent('unknown'), 'next');

  assert.equal(toggleRideViewMode('cabin'), 'exterior');
  assert.equal(toggleRideViewMode('exterior'), 'cabin');
  assert.equal(toggleRideViewMode('other'), 'cabin');

  assert.deepEqual(clampCabinLookOffsets(0, 0), { yaw: 0, pitch: 0 });
  assert.deepEqual(clampCabinLookOffsets(2.5, 0.5), { yaw: 2.5, pitch: 0.5 });
  assert.deepEqual(clampCabinLookOffsets(4.0, 1.2), { yaw: 2.6, pitch: 0.60 });
  assert.deepEqual(clampCabinLookOffsets(-4.0, -1.2), { yaw: -2.6, pitch: -0.38 });
  assert.deepEqual(clampCabinLookOffsets(Number.NaN, undefined), { yaw: 0, pitch: 0 });
});

test('buildWanderRoute doubles station POI weight when preferStations is true', () => {
  const st = makeBlankWorld();
  // Inland road (4,6)..(6,6) surrounded by land so no coast POIs interfere
  for (let x = 3; x <= 7; x++) {
    for (let z = 5; z <= 7; z++) {
      st.getTile(x, z).level = 1;
    }
  }
  for (let x = 4; x <= 6; x++) {
    st.getTile(x, 6).road = true;
  }
  // Exactly 2 reachable non-start POIs: shrine at (5,5) -> road (5,6), station at (6,5) -> road (6,6)
  st.getTile(5, 5).building = { type: 'shrine', color: 'vermilion', floors: 1, variant: 0 };
  st.getTile(6, 5).building = { type: 'station', color: 'wood', floors: 1, variant: 0 };

  const samples = 60;
  let stationDefault = 0;
  let stationPreferred = 0;
  for (let i = 0; i < samples; i++) {
    const r = (i + 0.5) / samples;
    const defRes = buildWanderRoute(st, 4, 6, { rng: () => r });
    if (defRes.poi?.kind === 'station') stationDefault++;
    const prefRes = buildWanderRoute(st, 4, 6, { rng: () => r, preferStations: true });
    if (prefRes.poi?.kind === 'station') stationPreferred++;
  }

  assert.equal(stationDefault, 30, 'default weighting should pick station 1/2 of the time');
  assert.equal(stationPreferred, 40, 'preferStations should pick station 2/3 of the time (2x weight)');
});

test('computeCabinSway stays finite and bounded under extremes and decays smoothly to 0 at rest', () => {
  // Responds to lateral centripetal acceleration
  let sway = { roll: 0, pitch: 0, velRoll: 0, velPitch: 0 };
  for (let i = 0; i < 30; i++) {
    sway = computeCabinSway(1.2, 1.4, 1 / 60, sway);
  }
  assert.ok(Number.isFinite(sway.roll) && Math.abs(sway.roll) > 0.05);
  assert.ok(sway.roll >= -0.38 && sway.roll <= 0.38);
  assert.ok(sway.pitch >= -0.24 && sway.pitch <= 0.24);

  // Extreme inputs remain finite and strictly clamped
  const extreme = computeCabinSway(1e6, 1e6, 5.0, sway);
  assert.ok(Number.isFinite(extreme.roll) && extreme.roll >= -0.38 && extreme.roll <= 0.38);
  assert.ok(Number.isFinite(extreme.pitch) && extreme.pitch >= -0.24 && extreme.pitch <= 0.24);
  assert.ok(Number.isFinite(extreme.velRoll) && Number.isFinite(extreme.velPitch));

  const badInput = computeCabinSway(Number.NaN, Infinity, -1, null);
  assert.ok(Number.isFinite(badInput.roll) && Number.isFinite(badInput.pitch));

  // Decays smoothly toward 0 when yawRate === 0 && speed === 0
  let rest = { roll: 0.32, pitch: 0.18, velRoll: 0.5, velPitch: -0.4 };
  for (let i = 0; i < 240; i++) {
    rest = computeCabinSway(0, 0, 1 / 60, rest);
  }
  assert.ok(Math.abs(rest.roll) < 0.005, `expected roll near 0 at rest, got ${rest.roll}`);
  assert.ok(Math.abs(rest.pitch) < 0.005, `expected pitch near 0 at rest, got ${rest.pitch}`);
});

test('computeCabinCameraPose aligns with travelYaw (including Math.PI reversal) and look offsets', () => {
  const carPos = { x: 2.0, y: 0.6, z: -1.5 };

  const fwd = computeCabinCameraPose(carPos, 0, 0, 0);
  assert.ok(Math.abs(fwd.eyeX - (2.0 - 0.045)) < 1e-6);
  assert.ok(Math.abs(fwd.eyeY - (0.6 + 0.275)) < 1e-6);
  assert.ok(Math.abs(fwd.eyeZ - (-1.5 - 0.05)) < 1e-6);
  const fwdDist = Math.hypot(fwd.lookX - fwd.eyeX, fwd.lookY - fwd.eyeY, fwd.lookZ - fwd.eyeZ);
  assert.ok(Math.abs(fwdDist - 4.0) < 1e-5);
  assert.ok(fwd.lookZ > fwd.eyeZ, 'at travelYaw=0 camera should look generally toward +Z');
  assert.ok(fwd.lookX > fwd.eyeX, 'default +0.30 rad gaze should angle toward +X');

  // Reversed travelYaw = Math.PI
  const rev = computeCabinCameraPose(carPos, Math.PI, 0, 0);
  assert.ok(Math.abs(rev.eyeX - (2.0 + 0.045)) < 1e-6);
  assert.ok(Math.abs(rev.eyeY - (0.6 + 0.275)) < 1e-6);
  assert.ok(Math.abs(rev.eyeZ - (-1.5 + 0.05)) < 1e-6);
  assert.ok(rev.lookZ < rev.eyeZ, 'at travelYaw=PI camera should look generally toward -Z');
  assert.ok(rev.lookX < rev.eyeX, 'at travelYaw=PI default +0.30 rad gaze mirrors to -X');

  // Responds to lookYaw and lookPitch (and clamps excessive lookPitch)
  const tilted = computeCabinCameraPose(carPos, 0, -0.8, 0.4);
  assert.ok(tilted.lookY > fwd.lookY + 1.0, 'positive lookPitch raises lookY');
  assert.ok(tilted.lookX < fwd.lookX, 'negative lookYaw turns gaze leftward');

  const clamped = computeCabinCameraPose(carPos, 0, 99, 99);
  const atLimit = computeCabinCameraPose(carPos, 0, 2.6, 0.60);
  assert.ok(Math.abs(clamped.lookX - atLimit.lookX) < 1e-6);
  assert.ok(Math.abs(clamped.lookY - atLimit.lookY) < 1e-6);
  assert.ok(Math.abs(clamped.lookZ - atLimit.lookZ) < 1e-6);
});

test('TrainCabinRig builds shadow-free scene, updates skin/lighting/pose/straps, and disposes cleanly', () => {
  const rig = new TrainCabinRig();
  assert.ok(rig.scene instanceof THREE.Scene);
  assert.ok(rig.root instanceof THREE.Group);
  assert.equal(rig.visible, false);
  assert.equal(rig.root.visible, false);

  let meshCount = 0;
  let hasHemi = false;
  let hasDir = false;
  let hasPoint = false;
  rig.scene.traverse(obj => {
    if (obj.isMesh) {
      meshCount++;
      assert.equal(obj.castShadow, false, 'cabin mesh must not cast shadows');
      assert.equal(obj.receiveShadow, false, 'cabin mesh must not receive shadows');
      assert.doesNotThrow(() => obj.raycast());
    }
    if (obj.isHemisphereLight) hasHemi = true;
    if (obj.isDirectionalLight) hasDir = true;
    if (obj.isPointLight) hasPoint = true;
  });
  assert.ok(meshCount >= 12, `expected detailed cabin meshes, got ${meshCount}`);
  assert.equal(hasHemi, true);
  assert.equal(hasDir, true);
  assert.equal(hasPoint, true);

  // setSkin updates interior colors cleanly
  rig.setSkin(TRAIN_SKIN_MAP.enoden);
  const enodenHex = rig._wainscotMat.color.getHexString();
  rig.setSkin(TRAIN_SKIN_MAP.starry);
  const starryHex = rig._wainscotMat.color.getHexString();
  assert.notEqual(enodenHex, starryHex, 'setSkin should change cabin wainscot tint per skin');

  // syncLighting keeps ceiling light off by day and glowing at night/tunnel
  rig.syncLighting({ currentNightAmt: 0, currentSunsetAmt: 0 }, 0);
  assert.equal(rig.cabinLight.intensity, 0);
  rig.syncLighting({ currentNightAmt: 1, currentSunsetAmt: 0 }, 0);
  assert.ok(rig.cabinLight.intensity > 0.3, 'night should turn on warm ceiling glow');
  rig.syncLighting({ currentNightAmt: 0, currentSunsetAmt: 0 }, 0.9);
  assert.ok(rig.cabinLight.intensity > 0.3, 'tunnel should turn on warm ceiling glow');

  // setVisible and updatePose animate root & straps without throwing
  rig.setVisible(true);
  assert.equal(rig.visible, true);
  assert.equal(rig.root.visible, true);
  for (let i = 0; i < 6; i++) {
    rig.updatePose({ x: 1.2, y: 0.6, z: -0.8 }, 0.75, 1.4, 1.5, 0.05);
  }
  assert.ok(Math.abs(rig.root.position.x - 1.2) < 1e-6);
  assert.ok(Math.abs(rig.root.position.y - 0.6) < 1e-6);
  assert.ok(Math.abs(rig.root.position.z - (-0.8)) < 1e-6);
  assert.ok(Math.abs(rig.root.rotation.y - 0.75) < 1e-6);
  assert.equal(rig._strapPivots.length, 4);
  assert.ok(
    rig._strapPivots.every(s => Number.isFinite(s.pivot.rotation.z) && Math.abs(s.pivot.rotation.z) > 0.02),
    'hanging straps should sway under lateral acceleration'
  );

  rig.dispose();
  assert.equal(rig.visible, false);
});

test('InkPostPipeline.render overlays opts.foregroundScene with clearDepth and restores autoClear on both paths', () => {
  const worldScene = new THREE.Scene();
  const fgScene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(50, 1.6, 0.05, 120);

  // 1) Fallback (!supported) path
  const fallbackOps = [];
  const fallbackRenderer = {
    capabilities: { isWebGL2: false, maxSamples: 0 },
    extensions: { get: () => null },
    autoClear: true,
    shadowMap: { enabled: true, autoUpdate: true, needsUpdate: false },
    setRenderTarget(rt) {
      fallbackOps.push({ op: 'rt', rt });
    },
    clear() {
      fallbackOps.push({ op: 'clear' });
    },
    clearDepth() {
      fallbackOps.push({ op: 'clearDepth', autoClear: this.autoClear });
    },
    render(sc, c) {
      fallbackOps.push({ op: 'render', scene: sc, camera: c, autoClear: this.autoClear });
    },
  };
  const fallbackPipe = new InkPostPipeline(fallbackRenderer, 320, 200);
  assert.equal(fallbackPipe.supported, false);
  fallbackPipe.render(worldScene, cam, { foregroundScene: fgScene });
  assert.equal(fallbackRenderer.autoClear, true, 'autoClear must be restored on fallback path');
  const fbClearIdx = fallbackOps.findIndex(e => e.op === 'clearDepth');
  const fbFgIdx = fallbackOps.findIndex(e => e.op === 'render' && e.scene === fgScene);
  assert.ok(fbClearIdx > 0, 'fallback path must call clearDepth');
  assert.equal(fallbackOps[fbClearIdx].autoClear, false, 'autoClear must be false during clearDepth');
  assert.ok(fbFgIdx > fbClearIdx, 'foregroundScene must render after clearDepth');
  assert.equal(fallbackOps[fbFgIdx].autoClear, false, 'autoClear must be false during foreground render');

  // 2) Supported RT path
  const rtOps = [];
  const rtRenderer = {
    capabilities: { isWebGL2: true, maxSamples: 0 },
    extensions: { get: () => true },
    autoClear: true,
    shadowMap: { enabled: true, autoUpdate: true, needsUpdate: false },
    setRenderTarget(rt) {
      rtOps.push({ op: 'rt', isScreen: rt === null });
    },
    clear() {
      rtOps.push({ op: 'clear' });
    },
    clearDepth() {
      rtOps.push({ op: 'clearDepth', autoClear: this.autoClear });
    },
    render(sc, c) {
      rtOps.push({ op: 'render', scene: sc, camera: c, autoClear: this.autoClear });
    },
  };
  const rtPipe = new InkPostPipeline(rtRenderer, 320, 200);
  assert.equal(rtPipe.supported, true);
  rtPipe.setDofEnabled(true);
  rtPipe.render(worldScene, cam, { foregroundScene: fgScene, cameraDist: 10 });
  assert.equal(rtRenderer.autoClear, true, 'autoClear must be restored on RT path');
  assert.equal(rtRenderer.shadowMap.enabled, true, 'shadowMap.enabled must be restored');
  const rtQuadIdx = rtOps.findIndex(e => e.op === 'render' && e.scene === rtPipe.quadScene && rtOps.slice(0, rtOps.indexOf(e)).some(x => x.op === 'rt' && x.isScreen));
  const rtClearIdx = rtOps.findIndex(e => e.op === 'clearDepth');
  const rtFgIdx = rtOps.findIndex(e => e.op === 'render' && e.scene === fgScene);
  assert.ok(rtQuadIdx >= 0, 'RT path must still render post-processed quad to screen');
  assert.ok(rtClearIdx > rtQuadIdx, 'clearDepth must run after screen quad composite');
  assert.equal(rtOps[rtClearIdx].autoClear, false);
  assert.ok(rtFgIdx > rtClearIdx, 'foregroundScene must render after clearDepth on RT path');
  assert.equal(rtOps[rtFgIdx].autoClear, false);

  // 3) autoClear is restored even if foregroundScene render throws
  const throwRenderer = {
    capabilities: { isWebGL2: false, maxSamples: 0 },
    extensions: { get: () => null },
    autoClear: true,
    setRenderTarget() {},
    clearDepth() {},
    render(sc) {
      if (sc === fgScene) throw new Error('boom');
    },
  };
  const throwPipe = new InkPostPipeline(throwRenderer, 160, 100);
  assert.throws(() => throwPipe.render(worldScene, cam, { foregroundScene: fgScene }), /boom/);
  assert.equal(throwRenderer.autoClear, true, 'autoClear must be restored in finally on throw');
  rtPipe.dispose();
});

function makeOvalRailAndStationsWorld() {
  const st = makeBlankWorld();
  // Build flat island x=4..12, z=5..10
  for (let z = 5; z <= 10; z++) {
    for (let x = 4; x <= 12; x++) {
      st.getTile(x, z).level = 1;
    }
  }
  // Straight horizontal rail on z=7 from x=5..11
  for (let x = 5; x < 11; x++) {
    st.connectTrack(x, 7, x + 1, 7);
  }
  // Station A at (6, 6) with road at (6, 5) and (5, 5)
  st.getTile(6, 6).building = { type: 'station', color: 'wood', floors: 1, variant: 0 };
  st.getTile(6, 5).road = true;
  st.getTile(5, 5).road = true;
  st.getTile(7, 5).road = true;

  // Station B at (10, 6) with road at (10, 5) and (11, 5)
  st.getTile(10, 6).building = { type: 'station', color: 'wood', floors: 1, variant: 0 };
  st.getTile(10, 5).road = true;
  st.getTile(11, 5).road = true;

  return st;
}

const _EMPTY_DYN_REFS = { crossings: [], lighthouses: [], onsens: [], trees: [], cats: [] };

test('Train station stop tracks pendingStationCell, stoppedStationCell, and increments stationStopSeq', () => {
  const st = makeOvalRailAndStationsWorld();
  const scene = new THREE.Scene();
  const trainSys = new TrainAndLifeSystem(scene);
  trainSys.ensureTrainCount(st, 1, 'enoden');
  const tr = trainSys.trains[0];
  assert.ok(tr && tr.active);
  assert.equal(tr.stationStopSeq, 0);
  assert.equal(tr.stoppedStationCell, null);

  // Place train entering rail cell (6, 7) adjacent to station (6, 6)
  tr.phase = 'inside';
  tr.gx = 6;
  tr.gz = 7;
  tr.entryDir = DIR_W;
  tr.exitDir = DIR_E;
  tr.t = 0.2;
  tr.stopTimer = 0;
  tr.lastStationKey = '';
  tr.checkStationArrival(st);

  assert.equal(tr.pendingStationStop, true);
  assert.deepEqual(tr.pendingStationCell, { x: 6, z: 6 });

  // Advance until t >= 0.42 triggers station stop
  for (let i = 0; i < 20 && tr.stopTimer <= 0; i++) {
    tr.update(0.05, st, 1.0, 0, null);
  }
  assert.ok(tr.stopTimer > 0, 'train should stop at station');
  assert.equal(tr.stationStopSeq, 1, 'stationStopSeq should increment on stop');
  assert.deepEqual(tr.stoppedStationCell, { x: 6, z: 6 });

  // Wait out stopTimer and advance off the station tile -> stoppedStationCell clears
  for (let i = 0; i < 80; i++) {
    tr.update(0.05, st, 1.0, 0, null);
    if (tr.gx !== 6) break;
  }
  assert.notEqual(tr.gx, 6, 'train should have moved off tile (6,7)');
  assert.equal(tr.stoppedStationCell, null, 'stoppedStationCell should clear after leaving tile');

  trainSys.dispose?.();
});

test('TrainAndLifeSystem full riding lifecycle: waitStation -> board (ride+cabin) -> stay on boardedStopSeq -> alight -> walk', () => {
  const st = makeOvalRailAndStationsWorld();
  const scene = new THREE.Scene();
  const trainSys = new TrainAndLifeSystem(scene);
  trainSys.ensureTrainCount(st, 1, 'enoden');
  trainSys.rebuildCritters(st, null);

  assert.ok(trainSys.villagers.length >= 2);
  const v = trainSys.villagers[0];
  assert.equal(trainSys.setPossessedVillager(v, st, null), true);

  // Put possessed villager into waitStation at Station A (6, 6)
  const ps = trainSys.possessState;
  ps.phase = 'waitStation';
  ps.stationCell = { x: 6, z: 6 };
  ps.stationRoadCell = { x: 6, z: 5 };
  ps.stationWaitElapsed = 0;

  // Position train stopped at Station A (6, 6)
  const tr = trainSys.trains[0];
  tr.phase = 'inside';
  tr.gx = 6;
  tr.gz = 7;
  tr.entryDir = DIR_W;
  tr.exitDir = DIR_E;
  tr.t = 0.5;
  tr.stopTimer = 2.0;
  tr.stationStopSeq = 3;
  tr.stoppedStationCell = { x: 6, z: 6 };
  tr.syncCars(0, 0);

  let boardedCount = 0;
  let alightedCount = 0;
  const cbs = {
    onBoardTrain: () => { boardedCount++; },
    onAlightTrain: () => { alightedCount++; },
  };

  // Step 1: should board immediately on matching stoppedStationCell
  trainSys.update(0.05, 1.0, st, _EMPTY_DYN_REFS, 0, cbs);
  assert.equal(boardedCount, 1, 'onBoardTrain should fire on boarding');
  assert.equal(ps.phase, 'ride');
  assert.equal(ps.rideTrainId, tr.id);
  assert.equal(ps.rideViewMode, 'cabin');
  assert.equal(ps.boardedStopSeq, 3);
  assert.equal(tr.cars[ps.rideCarIdx].group.visible, false, 'ridden car must be hidden in cabin view');
  assert.notEqual(trainSys.getPossessedCabinScene(), null, 'cabin scene must be exposed in ride+cabin');

  // Verify syncCars does NOT un-hide the ridden car while in cabin mode
  tr.syncCars(0, 0);
  assert.equal(tr.cars[ps.rideCarIdx].group.visible, false, 'syncCars must keep ridden car hidden in cabin view');

  // Step 2: staying stopped at boardedStopSeq === 3 must NOT alight even if intent is next
  ps.alightIntent = 'next';
  trainSys.update(0.05, 1.05, st, _EMPTY_DYN_REFS, 0, cbs);
  assert.equal(ps.phase, 'ride', 'must not alight at the boarding stop');
  assert.equal(alightedCount, 0);

  // Step 3: arrive at Station B (10, 6) with road at (10, 5), new stationStopSeq === 4
  tr.gx = 10;
  tr.gz = 7;
  tr.t = 0.5;
  tr.stopTimer = 2.0;
  tr.stationStopSeq = 4;
  tr.stoppedStationCell = { x: 10, z: 6 };
  trainSys.update(0.05, 2.0, st, _EMPTY_DYN_REFS, 0, cbs);

  assert.equal(alightedCount, 1, 'onAlightTrain should fire when alighting');
  assert.equal(ps.phase, 'alight', 'should transition to alight phase');
  assert.equal(tr.cars[0].group.visible, true, 'car must be restored visible immediately on alight');
  assert.equal(trainSys.getPossessedCabinScene(), null, 'cabin scene must be null once alighting');

  // Step 4: advance 0.65s through alight transition -> walk
  for (let i = 0; i < 14; i++) {
    trainSys.update(0.05, 2.05 + i * 0.05, st, _EMPTY_DYN_REFS, 0, cbs);
  }
  assert.equal(ps.phase, 'walk', 'should return to walk after 0.6s alight');
  assert.equal(trainSys.getPossessedCabinScene(), null);
  assert.ok(ps.recentPois.some(k => k.startsWith('station:')), 'alighted station should be added to recentPois');

  trainSys.dispose?.();
});

test('Review Focus #4: toggling view, switching villagers, clearing possession, or rebuildCritters restores ghost car immediately', () => {
  const st = makeOvalRailAndStationsWorld();
  const scene = new THREE.Scene();
  const trainSys = new TrainAndLifeSystem(scene);
  trainSys.ensureTrainCount(st, 1, 'enoden');
  trainSys.rebuildCritters(st, null);

  const enterCabinRide = (villager) => {
    assert.equal(trainSys.setPossessedVillager(villager, st, null), true);
    const ps = trainSys.possessState;
    ps.phase = 'waitStation';
    ps.stationCell = { x: 6, z: 6 };
    ps.stationRoadCell = { x: 6, z: 5 };
    const tr = trainSys.trains[0];
    tr.phase = 'inside';
    tr.gx = 6;
    tr.gz = 7;
    tr.entryDir = DIR_W;
    tr.exitDir = DIR_E;
    tr.t = 0.5;
    tr.stopTimer = 2.0;
    tr.stationStopSeq += 1;
    tr.stoppedStationCell = { x: 6, z: 6 };
    trainSys.update(0.05, 1.0, st, _EMPTY_DYN_REFS, 0, null);
    assert.equal(ps.phase, 'ride');
    assert.equal(tr.cars[ps.rideCarIdx].group.visible, false);
    assert.notEqual(trainSys.getPossessedCabinScene(), null);
    return { tr, carIdx: ps.rideCarIdx };
  };

  // Case 1: togglePossessedRideViewMode() cabin -> exterior -> cabin
  {
    const { tr, carIdx } = enterCabinRide(trainSys.villagers[0]);
    assert.equal(trainSys.togglePossessedRideViewMode(), 'exterior');
    assert.equal(tr.cars[carIdx].group.visible, true, 'car visible immediately on switch to exterior');
    assert.equal(trainSys.getPossessedCabinScene(), null);
    tr.syncCars(0, 0);
    assert.equal(tr.cars[carIdx].group.visible, true, 'syncCars keeps car visible in exterior');

    assert.equal(trainSys.togglePossessedRideViewMode(), 'cabin');
    assert.equal(tr.cars[carIdx].group.visible, false, 'car hidden again on switch back to cabin');
    assert.notEqual(trainSys.getPossessedCabinScene(), null);
  }

  // Case 2: switching villagers via setPossessedVillager
  {
    const { tr, carIdx } = enterCabinRide(trainSys.villagers[0]);
    const other = trainSys.villagers[1];
    assert.ok(other && other !== trainSys.villagers[0]);
    assert.equal(trainSys.setPossessedVillager(other, st, null), true);
    assert.equal(tr.cars[carIdx].group.visible, true, 'car restored immediately when switching villager');
    assert.equal(trainSys.getPossessedCabinScene(), null);
  }

  // Case 3: clearPossessedVillager (Esc)
  {
    const { tr, carIdx } = enterCabinRide(trainSys.villagers[0]);
    trainSys.clearPossessedVillager();
    assert.equal(tr.cars[carIdx].group.visible, true, 'car restored immediately on clearPossessedVillager');
    assert.equal(trainSys.getPossessedCabinScene(), null);
    tr.syncCars(0, 0);
    assert.equal(tr.cars[carIdx].group.visible, true);
  }

  // Case 4: rebuildCritters
  {
    const { tr, carIdx } = enterCabinRide(trainSys.villagers[0]);
    trainSys.rebuildCritters(st, null);
    assert.equal(tr.cars[carIdx].group.visible, true, 'car restored immediately on rebuildCritters');
    assert.equal(trainSys.getPossessedCabinScene(), null);
  }

  trainSys.dispose?.();
});

test('Review Focus #2: reversePushPull while riding keeps rideCarIdx valid and travelYaw finite & smoothly aligned', () => {
  const st = makeOvalRailAndStationsWorld();
  const scene = new THREE.Scene();
  const trainSys = new TrainAndLifeSystem(scene);
  trainSys.ensureTrainCount(st, 1, 'steam');
  trainSys.rebuildCritters(st, null);

  const tr = trainSys.trains[0];
  assert.equal(tr.cars.length, 2);
  // Move train slightly forward along straight East track to populate trail cleanly
  for (let i = 0; i < 12; i++) {
    tr.update(0.05, st, 1.0, 0, null);
  }

  assert.equal(trainSys.setPossessedVillager(trainSys.villagers[0], st, null), true);
  const ps = trainSys.possessState;
  ps.phase = 'waitStation';
  ps.stationCell = { x: 6, z: 6 };
  ps.stationRoadCell = { x: 6, z: 5 };
  tr.phase = 'inside';
  tr.gx = 6;
  tr.gz = 7;
  tr.stopTimer = 1.5;
  tr.stationStopSeq = 1;
  tr.stoppedStationCell = { x: 6, z: 6 };
  trainSys.update(0.05, 1.0, st, _EMPTY_DYN_REFS, 0, null);

  // Steam train picks passenger coach index 1
  assert.equal(ps.phase, 'ride');
  assert.equal(ps.rideCarIdx, 1);
  const poseBefore = trainSys.getPossessedPose();
  assert.ok(poseBefore && Number.isFinite(poseBefore.travelYaw));
  const yawBefore = poseBefore.travelYaw;

  // Trigger push-pull reversal (leadIdx flips 0 -> 1)
  const leadBefore = tr.leadIdx;
  tr.reversePushPull(st, 0.85);
  assert.equal(tr.leadIdx, 1 - leadBefore, 'leadIdx should flip on push-pull reversal');
  assert.equal(ps.rideCarIdx, 1, 'rideCarIdx stays bound to passenger coach');

  // First frame after reversal: travelYaw stays finite and does NOT snap 180° instantly
  trainSys.update(0.05, 1.05, st, _EMPTY_DYN_REFS, 0, null);
  const poseFirst = trainSys.getPossessedPose();
  assert.ok(poseFirst && Number.isFinite(poseFirst.travelYaw));
  const firstDelta = Math.abs(Math.atan2(Math.sin(poseFirst.travelYaw - yawBefore), Math.cos(poseFirst.travelYaw - yawBefore)));
  assert.ok(firstDelta < Math.PI * 0.85, `expected smooth yaw slerp instead of instant 180° snap, got delta=${firstDelta}`);

  // After ~1s of updates, travelYaw aligns smoothly with new train travel direction (tr.headYaw)
  for (let i = 0; i < 30; i++) {
    trainSys.update(0.05, 1.1 + i * 0.05, st, _EMPTY_DYN_REFS, 0, null);
  }
  const poseAfter = trainSys.getPossessedPose();
  assert.ok(poseAfter && Number.isFinite(poseAfter.travelYaw));
  const targetYaw = ps.rideCarIdx === tr.leadIdx ? tr.headYaw : tr.sampleTrailAt(tr.totalDist - 0.82).yaw;
  const alignedErr = Math.abs(Math.atan2(Math.sin(poseAfter.travelYaw - targetYaw), Math.cos(poseAfter.travelYaw - targetYaw)));
  assert.ok(alignedErr < 0.12, `expected travelYaw aligned with new motion direction, err=${alignedErr}`);

  trainSys.dispose?.();
});

test('setTrainSkin during ride rebinds cleanly, updates rideCarIdx/cabinRig skin, and keeps riding', () => {
  const st = makeOvalRailAndStationsWorld();
  const scene = new THREE.Scene();
  const trainSys = new TrainAndLifeSystem(scene);
  trainSys.ensureTrainCount(st, 1, 'enoden');
  trainSys.rebuildCritters(st, null);

  const tr = trainSys.trains[0];
  assert.equal(trainSys.setPossessedVillager(trainSys.villagers[0], st, null), true);
  const ps = trainSys.possessState;
  ps.phase = 'waitStation';
  ps.stationCell = { x: 6, z: 6 };
  ps.stationRoadCell = { x: 6, z: 5 };
  tr.phase = 'inside';
  tr.gx = 6;
  tr.gz = 7;
  tr.stopTimer = 1.5;
  tr.stationStopSeq = 1;
  tr.stoppedStationCell = { x: 6, z: 6 };
  trainSys.update(0.05, 1.0, st, _EMPTY_DYN_REFS, 0, null);
  assert.equal(ps.phase, 'ride');
  assert.equal(ps.rideCarIdx, 0);

  // Switch to steam (2 cars -> passenger coach 1)
  trainSys.setTrainSkin('steam', st);
  assert.equal(trainSys.possessedVillager, trainSys.villagers[0], 'possession must stay active');
  assert.equal(ps.phase, 'ride');
  assert.equal(ps.rideCarIdx, 1, 'steam skin must rebind rideCarIdx to coach 1');
  assert.equal(trainSys.cabinRig._skinId, 'steam');
  assert.equal(tr.cars[1].group.visible, false, 'new ridden car must be hidden in cabin view');
  assert.equal(tr.cars[0].group.visible, true, 'locomotive car 0 stays visible');
  assert.notEqual(trainSys.getPossessedCabinScene(), null);

  // Switch to sakura (1 car -> index 0)
  trainSys.setTrainSkin('sakura', st);
  assert.equal(ps.phase, 'ride');
  assert.equal(ps.rideCarIdx, 0, 'single-car sakura must rebind rideCarIdx to 0');
  assert.equal(trainSys.cabinRig._skinId, 'sakura');
  assert.equal(tr.cars[0].group.visible, false);

  trainSys.dispose?.();
});

test('waitStation timeout returns to walk with callback, and no-road station skip notifies callback', () => {
  const st = makeOvalRailAndStationsWorld();
  // Remove road around Station B (10, 6)
  st.getTile(10, 5).road = false;
  st.getTile(11, 5).road = false;

  const scene = new THREE.Scene();
  const trainSys = new TrainAndLifeSystem(scene);
  trainSys.ensureTrainCount(st, 1, 'enoden');
  trainSys.rebuildCritters(st, null);

  assert.equal(trainSys.setPossessedVillager(trainSys.villagers[0], st, null), true);
  const ps = trainSys.possessState;
  ps.phase = 'waitStation';
  ps.stationCell = { x: 6, z: 6 };
  ps.stationRoadCell = { x: 6, z: 5 };
  ps.stationWaitElapsed = 0;

  // Keep train away from Station A and not stopped
  const tr = trainSys.trains[0];
  tr.gx = 9;
  tr.gz = 7;
  tr.stopTimer = 0;
  tr.stoppedStationCell = null;

  let timedOut = 0;
  trainSys.update(STATION_WAIT_TIMEOUT_SEC + 0.1, 20.0, st, _EMPTY_DYN_REFS, 0, {
    onStationWaitTimeout: () => { timedOut++; },
  });
  assert.equal(timedOut, 1, 'onStationWaitTimeout should fire after 18s');
  assert.equal(ps.phase, 'walk', 'should return to walk on timeout');

  // Now board at Station A and stop at roadless Station B with alightIntent='next'
  ps.phase = 'waitStation';
  ps.stationCell = { x: 6, z: 6 };
  ps.stationRoadCell = { x: 6, z: 5 };
  ps.stationWaitElapsed = 0;
  tr.gx = 6;
  tr.gz = 7;
  tr.stopTimer = 2.0;
  tr.stationStopSeq = 10;
  tr.stoppedStationCell = { x: 6, z: 6 };
  trainSys.update(0.05, 21.0, st, _EMPTY_DYN_REFS, 0, null);
  assert.equal(ps.phase, 'ride');

  assert.equal(trainSys.cyclePossessedAlightIntent(), 'next');
  tr.gx = 10;
  tr.gz = 7;
  tr.stopTimer = 2.0;
  tr.stationStopSeq = 11;
  tr.stoppedStationCell = { x: 10, z: 6 };
  let skippedNoRoad = 0;
  trainSys.update(0.05, 22.0, st, _EMPTY_DYN_REFS, 0, {
    onAlightSkippedNoRoad: () => { skippedNoRoad++; },
  });
  assert.equal(skippedNoRoad, 1, 'onAlightSkippedNoRoad should fire when station lacks road');
  assert.equal(ps.phase, 'ride', 'passenger stays aboard when station has no adjacent road');

  trainSys.dispose?.();
});

test('rebuildCritters applies yukata themes on snowOnsenRoads and summonNearestVillagerToCell works', () => {
  const st = makeBlankWorld();
  for (let z = 6; z <= 10; z++) {
    for (let x = 6; x <= 10; x++) {
      st.getTile(x, z).level = 1;
    }
  }
  st.getTile(8, 8).building = { type: 'onsen', color: 'wood', floors: 1, variant: 0 };
  st.getTile(8, 9).road = true;
  st.getTile(7, 9).road = true;
  st.getTile(9, 9).road = true;
  st.getTile(7, 7).nature = { type: 'pine', seed: 1 };
  st.getTile(8, 7).nature = { type: 'pine', seed: 2 };
  st.getTile(9, 7).nature = { type: 'maple', seed: 3 };
  st.scenesUnlocked = true;

  const active = evaluateScenes(st);
  const ctx = buildSceneContext(active);
  assert.ok(ctx.snowOnsenRoads.has('8,9'));

  const scene = new THREE.Scene();
  const trainSys = new TrainAndLifeSystem(scene);
  trainSys.rebuildCritters(st, ctx);
  assert.ok(trainSys.villagers.some(v => v.archIdx >= 5 && v.archIdx <= 7), 'snow_onsen road villager should use yukata theme');
  assert.equal(trainSys.summonNearestVillagerToCell(8, 8, st), true, 'summonNearestVillagerToCell should summon villager to onsen');
  trainSys.dispose?.();
});
