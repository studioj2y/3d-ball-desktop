import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import * as THREE from '../vendor/three.module.min.js';
import { DIR_E, DIR_W } from '../js/constants.js';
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
  AUDIO_FOOTSTEP_SURFACES,
  computeSpatialAttenuation,
  pickFootstepSurface,
  computeSoftKneeSample,
  computeFootstepPitchFactor,
  AudioEngine,
} = await import('../js/audioEngine.js');

const { TrainAndLifeSystem } = await import('../js/trainSystem.js');

function makeRichMockAudioContext() {
  const nodes = {
    gains: [],
    shapers: [],
    panners: [],
    filters: [],
    oscs: [],
    sources: [],
    edges: [],
  };

  const makeParam = (initVal = 0) => {
    const events = [];
    return {
      value: initVal,
      events,
      setValueAtTime(v, t) {
        this.value = v;
        events.push({ op: 'set', v, t });
      },
      linearRampToValueAtTime(v, t) {
        events.push({ op: 'linear', v, t });
      },
      exponentialRampToValueAtTime(v, t) {
        events.push({ op: 'exp', v, t });
      },
      setTargetAtTime(v, t, tc) {
        events.push({ op: 'target', v, t, tc });
      },
      cancelScheduledValues(t) {
        events.push({ op: 'cancel', t });
      },
    };
  };

  const attachConnect = (node) => {
    node.outputs = [];
    node.connect = (target) => {
      node.outputs.push(target);
      nodes.edges.push([node, target]);
      return target;
    };
    node.disconnect = () => {};
    return node;
  };

  class MockAudioContext {
    constructor() {
      this.state = 'running';
      this.currentTime = 12.0;
      this.sampleRate = 44100;
      this.destination = { kind: 'destination' };
      this.closed = false;
    }

    resume() {
      this.state = 'running';
      return Promise.resolve();
    }

    close() {
      this.closed = true;
      this.state = 'closed';
      return Promise.resolve();
    }

    createGain() {
      const g = attachConnect({ kind: 'gain', gain: makeParam(1) });
      nodes.gains.push(g);
      return g;
    }

    createWaveShaper() {
      const ws = attachConnect({ kind: 'waveshaper', curve: null, oversample: 'none' });
      nodes.shapers.push(ws);
      return ws;
    }

    createStereoPanner() {
      const sp = attachConnect({ kind: 'panner', pan: makeParam(0) });
      nodes.panners.push(sp);
      return sp;
    }

    createBiquadFilter() {
      const f = attachConnect({
        kind: 'biquad',
        type: 'lowpass',
        frequency: makeParam(1000),
        Q: makeParam(1),
      });
      nodes.filters.push(f);
      return f;
    }

    createOscillator() {
      const o = attachConnect({
        kind: 'osc',
        type: 'sine',
        frequency: makeParam(440),
        startedAt: null,
        stoppedAt: null,
        onended: null,
        start(t = 0) { this.startedAt = t; },
        stop(t = 0) { this.stoppedAt = t; },
      });
      nodes.oscs.push(o);
      return o;
    }

    createBuffer(channels, length, sampleRate) {
      const ch = new Float32Array(length);
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        duration: length / sampleRate,
        getChannelData() { return ch; },
      };
    }

    createBufferSource() {
      const s = attachConnect({
        kind: 'bufferSource',
        buffer: null,
        loop: false,
        playbackRate: makeParam(1),
        startedAt: null,
        startOffset: null,
        startDuration: null,
        stoppedAt: null,
        onended: null,
        start(t = 0, offset = 0, duration = null) {
          this.startedAt = t;
          this.startOffset = offset;
          this.startDuration = duration;
        },
        stop(t = 0) { this.stoppedAt = t; },
      });
      nodes.sources.push(s);
      return s;
    }
  }

  return { MockAudioContext, nodes };
}

test('AUDIO_FOOTSTEP_SURFACES and pickFootstepSurface classify bridge wood, stone path, grass, and water', () => {
  assert.deepEqual(Object.keys(AUDIO_FOOTSTEP_SURFACES).sort(), ['grass', 'path', 'water', 'wood']);
  assert.deepEqual(AUDIO_FOOTSTEP_SURFACES.grass, { bedHz: 1100, bedQ: 0.6, modes: [700, 1300], lpHz: 1700, knock: 0, gain: 0.9 });
  assert.deepEqual(AUDIO_FOOTSTEP_SURFACES.path, { bedHz: 1400, bedQ: 0.6, modes: [900, 1700], lpHz: 2100, knock: 0, gain: 1.0 });
  assert.deepEqual(AUDIO_FOOTSTEP_SURFACES.wood, { bedHz: 800, bedQ: 0.7, modes: [420, 950], lpHz: 1600, knock: 0.5, gain: 1.0 });
  assert.deepEqual(AUDIO_FOOTSTEP_SURFACES.water, { bedHz: 900, bedQ: 0.6, modes: [650, 1300], lpHz: 1700, knock: 0, gain: 0.6 });

  assert.equal(pickFootstepSurface(null), 'water');
  assert.equal(pickFootstepSurface(undefined), 'water');
  assert.equal(pickFootstepSurface({ road: true, level: 0 }), 'wood');
  assert.equal(pickFootstepSurface({ road: true, level: 1 }), 'path');
  assert.equal(pickFootstepSurface({ road: true, level: 2 }), 'path');
  assert.equal(pickFootstepSurface({ road: false, level: 1 }), 'grass');
  assert.equal(pickFootstepSurface({ road: false, level: 2 }), 'grass');
  assert.equal(pickFootstepSurface({ road: false, level: 0 }), 'water');
});

test('computeSpatialAttenuation applies quartic falloff, 0.03 audibility cutoff, air absorption, and clamping', () => {
  assert.deepEqual(computeSpatialAttenuation(0, 9), { gain: 1, air: 0, audible: true });
  assert.deepEqual(computeSpatialAttenuation(-4, 9), { gain: 1, air: 0, audible: true });
  assert.deepEqual(computeSpatialAttenuation(NaN, 0), { gain: 1, air: 0, audible: true });

  const mid = computeSpatialAttenuation(9, 9);
  assert.equal(mid.gain, 0.5);
  assert.equal(mid.air, 0.5);
  assert.equal(mid.audible, true);

  const nearCutoff = computeSpatialAttenuation(2.3 * 9, 9);
  assert.equal(nearCutoff.audible, true);
  assert.ok(nearCutoff.gain >= 0.03 && nearCutoff.gain < 0.04);
  assert.equal(nearCutoff.air, 1);

  const far = computeSpatialAttenuation(2.5 * 9, 9);
  assert.equal(far.audible, false);
  assert.equal(far.gain, 0);
  assert.equal(far.air, 1);

  const fallbackFalloff = computeSpatialAttenuation(9, -3);
  assert.equal(fallbackFalloff.gain, 0.5);
});

test('computeSoftKneeSample is linear inside knee, smoothly compressed outside, odd-symmetric, and safe on non-finite inputs', () => {
  assert.equal(computeSoftKneeSample(NaN), 0);
  assert.equal(computeSoftKneeSample(Infinity), 0);
  assert.equal(computeSoftKneeSample(-Infinity), 0);

  for (const x of [-0.6, -0.3, 0, 0.25, 0.6]) {
    assert.equal(computeSoftKneeSample(x, 0.6), x);
  }

  let prev = -2;
  for (let i = -20; i <= 20; i++) {
    const x = i * 0.15;
    const y = computeSoftKneeSample(x, 0.6);
    const yNeg = computeSoftKneeSample(-x, 0.6);
    assert.ok(Math.abs(y + yNeg) < 1e-12, `odd symmetry broken at x=${x}`);
    assert.ok(y >= prev - 1e-12, `non-monotonic at x=${x}`);
    assert.ok(Math.abs(y) <= 1, `output exceeded 1 at x=${x}: ${y}`);
    prev = y;
  }

  const hot = computeSoftKneeSample(1.5, 0.6);
  assert.ok(hot > 0.6 && hot < 1.0, `expected soft knee compression in (0.6, 1.0), got ${hot}`);
  assert.ok(Math.abs(computeSoftKneeSample(10, 0.6)) <= 1);
});

test('computeFootstepPitchFactor is deterministic, bounded to [0.85, 1.15], and alternates feet', () => {
  assert.equal(computeFootstepPitchFactor(0, 7), computeFootstepPitchFactor(0, 7));
  assert.equal(computeFootstepPitchFactor(1, 7), computeFootstepPitchFactor(1, 7));

  let evenSum = 0;
  let oddSum = 0;
  const distinct = new Set();
  for (let seed = 0; seed < 80; seed++) {
    const pEven = computeFootstepPitchFactor(0, seed);
    const pOdd = computeFootstepPitchFactor(1, seed);
    assert.ok(pEven >= 0.85 && pEven <= 1.15, `even pitch out of range: ${pEven}`);
    assert.ok(pOdd >= 0.85 && pOdd <= 1.15, `odd pitch out of range: ${pOdd}`);
    evenSum += pEven;
    oddSum += pOdd;
    distinct.add(pEven.toFixed(5));
  }
  assert.ok(distinct.size > 20, 'expected deterministic jitter variation across seeds');
  assert.ok(evenSum / 80 < oddSum / 80, 'even foot (-0.5 st) should average lower than odd foot (+0.5 st)');
});

test('AudioEngine routes SFX through soft-knee sfxLimiter, keeps music/ambient isolated, enforces voice cap, and synthesizes footsteps', () => {
  const prevWindow = globalThis.window;
  const { MockAudioContext, nodes } = makeRichMockAudioContext();
  globalThis.window = { AudioContext: MockAudioContext };

  try {
    const audio = new AudioEngine();
    audio.settings.musicEnabled = false; // prevent async BGM fetch during unit test
    assert.equal(audio.sfxBus, null);
    assert.equal(audio.sfxLimiter, null);
    assert.equal(audio._activeSfxVoices, 0);
    assert.equal(audio.maxSfxVoices, 10);

    // Before unlock, playFootstep is a safe no-op returning false
    assert.equal(audio.playFootstep('path', 0, 1), false);

    audio.unlock();

    // Verify SFX limiter bus topology: sfxBus -> sfxLimiter -> sfxGain -> masterGain -> destination
    assert.ok(audio.sfxBus, 'sfxBus must be created on unlock');
    assert.ok(audio.sfxLimiter, 'sfxLimiter WaveShaperNode must be created on unlock');
    assert.equal(audio.sfxLimiter.oversample, 'none');
    assert.ok(audio.sfxLimiter.curve instanceof Float32Array);
    assert.equal(audio.sfxLimiter.curve.length, 1025);
    assert.equal(audio.sfxLimiter.curve[512], 0);
    for (let i = 0; i < audio.sfxLimiter.curve.length; i++) {
      assert.ok(Math.abs(audio.sfxLimiter.curve[i]) <= 0.855 + 1e-6, `limiter peak exceeded ceiling at ${i}`);
      if (i > 0) {
        assert.ok(audio.sfxLimiter.curve[i] >= audio.sfxLimiter.curve[i - 1] - 1e-6, 'limiter curve must be monotonic');
      }
    }

    assert.ok(audio.sfxBus.outputs.includes(audio.sfxLimiter), 'sfxBus must connect to sfxLimiter');
    assert.ok(audio.sfxLimiter.outputs.includes(audio.sfxGain), 'sfxLimiter must connect to sfxGain');
    assert.ok(audio.sfxGain.outputs.includes(audio.masterGain), 'sfxGain must connect to masterGain');

    // Music & ambient MUST bypass sfxLimiter and connect directly to masterGain
    assert.ok(audio.musicGain.outputs.includes(audio.masterGain), 'musicGain must connect directly to masterGain');
    assert.ok(!audio.musicGain.outputs.includes(audio.sfxLimiter), 'musicGain must not route through sfxLimiter');
    assert.ok(audio.bgmFilter.outputs.includes(audio.musicGain), 'bgmFilter must connect to musicGain');
    assert.ok(audio.ambientGain.outputs.includes(audio.masterGain), 'ambientGain must connect directly to masterGain');
    assert.ok(!audio.ambientGain.outputs.includes(audio.sfxLimiter), 'ambientGain must not route through sfxLimiter');

    // Regular SFX (e.g. playStationChime) routes into sfxBus rather than bypassing sfxLimiter
    const gainsBeforeChime = nodes.gains.length;
    audio.playStationChime();
    const chimeGains = nodes.gains.slice(gainsBeforeChime);
    assert.ok(chimeGains.length >= 2);
    for (const g of chimeGains) {
      assert.ok(g.outputs.includes(audio.sfxBus), 'station chime must connect into sfxBus');
      assert.ok(!g.outputs.includes(audio.sfxGain), 'station chime must not bypass sfxLimiter into sfxGain');
    }

    // Footstep on 'path' (even foot -> left pan -0.035, no wood knock osc)
    const oscsBeforePath = nodes.oscs.length;
    const sourcesBeforePath = nodes.sources.length;
    const pannersBeforePath = nodes.panners.length;
    const filtersBeforePath = nodes.filters.length;
    const gainsBeforePath = nodes.gains.length;

    assert.equal(audio.playFootstep('path', 0, 1), true);
    assert.equal(audio._activeSfxVoices, 1);
    assert.equal(nodes.oscs.length, oscsBeforePath, 'path surface should not emit wood knock oscillator');
    assert.equal(nodes.sources.length, sourcesBeforePath + 1);
    assert.equal(nodes.panners.length, pannersBeforePath + 1);
    assert.equal(nodes.panners[pannersBeforePath].pan.value, -0.035);
    assert.ok(nodes.panners[pannersBeforePath].outputs.includes(audio.sfxBus), 'footstep panner must route to sfxBus');

    const pathFilters = nodes.filters.slice(filtersBeforePath);
    assert.deepEqual(pathFilters.map(f => f.type), ['highpass', 'bandpass', 'lowpass']);
    assert.equal(pathFilters[0].frequency.value, 300);

    const pathGain = nodes.gains[gainsBeforePath];
    const peakEvent = pathGain.gain.events.find(e => e.op === 'linear');
    assert.ok(peakEvent && peakEvent.v <= 0.025, `footstep peak gain should stay subtle (<=0.025), got ${peakEvent?.v}`);

    // Footstep on 'wood' (odd foot -> right pan +0.035, adds hollow knock osc)
    const oscsBeforeWood = nodes.oscs.length;
    const pannersBeforeWood = nodes.panners.length;
    assert.equal(audio.playFootstep('wood', 1, 2), true);
    assert.equal(audio._activeSfxVoices, 2);
    assert.equal(nodes.oscs.length, oscsBeforeWood + 1, 'wood surface must add hollow knock oscillator');
    assert.equal(nodes.panners[pannersBeforeWood].pan.value, 0.035);

    // Voice cap: fill up to maxSfxVoices (10), then 11th must be rejected
    const activeSources = [nodes.sources[sourcesBeforePath], nodes.sources[sourcesBeforePath + 1]];
    for (let i = 2; i < 10; i++) {
      const idx = nodes.sources.length;
      assert.equal(audio.playFootstep('grass', i & 1, i + 1), true);
      activeSources.push(nodes.sources[idx]);
    }
    assert.equal(audio._activeSfxVoices, 10);

    const sourcesBeforeCapped = nodes.sources.length;
    assert.equal(audio.playFootstep('path', 0, 99), false);
    assert.equal(nodes.sources.length, sourcesBeforeCapped, 'capped footstep must not allocate audio nodes');

    // Releasing via onended is idempotent and opens a slot
    activeSources[0].onended();
    assert.equal(audio._activeSfxVoices, 9);
    activeSources[0].onended();
    assert.equal(audio._activeSfxVoices, 9, 'onended release callback must be idempotent');
    assert.equal(audio.playFootstep('water', 1, 100), true);
    assert.equal(audio._activeSfxVoices, 10);

    // Disabled SFX returns false
    audio.settings.sfxEnabled = false;
    assert.equal(audio.playFootstep('path', 0, 101), false);

    // dispose() cleans up bus, limiter, cooldowns, and active voice count
    audio.dispose();
    assert.equal(audio._activeSfxVoices, 0);
    assert.equal(audio.sfxBus, null);
    assert.equal(audio.sfxLimiter, null);
    assert.equal(audio._lastSeagullAt, -Infinity);
    assert.equal(audio._lastFireflyAt, -Infinity);
  } finally {
    if (prevWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = prevWindow;
    }
  }
});

test('TrainAndLifeSystem fires onPossessFootstep only during active possession walking and never in overview/wait/yield/ride', () => {
  const st = new WorldState('test_audio_footsteps');
  st.initBlank();

  // Horizontal road along z=8 from x=4..10; x=7 is a level-0 Taiko wooden bridge over water
  for (let x = 4; x <= 10; x++) {
    const t = st.getTile(x, 8);
    t.level = x === 7 ? 0 : 1;
    t.road = true;
  }
  // Track along z=6 with a station at (8, 6) adjacent to road if needed
  for (let x = 4; x <= 10; x++) {
    const t = st.getTile(x, 6);
    t.level = 1;
    t.trackMask = DIR_E | DIR_W;
  }

  const scene = new THREE.Scene();
  const sys = new TrainAndLifeSystem(scene);
  sys.rebuildCritters(st);
  assert.ok(sys.villagers.length > 0, 'expected villagers spawned on road');

  const dyn = { crossings: [], lighthouses: [], onsens: [], trees: [], cats: [] };
  const steps = [];
  const callbacks = {
    onPossessFootstep: (surface, foot, seed) => steps.push({ surface, foot, seed }),
  };

  // 1. Overview mode (not possessing): zero footsteps
  for (let i = 0; i < 40; i++) {
    sys.update(0.05, i * 0.05, st, dyn, 0, callbacks);
  }
  assert.equal(steps.length, 0, 'overview mode must never fire possession footsteps');

  // 2. Enter possession mode and place explicit stone+bridge route
  const v = sys.villagers[0];
  assert.equal(sys.setPossessedVillager(v, st), true);
  assert.equal(sys.possessState.stepAccum, 0);
  assert.equal(sys.possessState.stepIndex, 0);

  const makeNode = (x, z, isTaiko = false, isCrossing = false) => ({
    x,
    z,
    ...gridToWorld(x, z),
    y: isTaiko ? 0.25 : 0.565,
    isTaiko,
    isCrossing,
  });

  // Walk across stone road (5,8)->(6,8)->bridge (7,8)->(8,8)->(9,8)
  sys.possessState.route = [
    makeNode(5, 8, false),
    makeNode(6, 8, false),
    makeNode(7, 8, true),
    makeNode(8, 8, false),
    makeNode(9, 8, false),
  ];
  sys.possessState.routeIdx = 0;
  sys.possessState.segFrac = 0;
  sys.possessState.waitTimer = 0;
  sys.possessState.phase = 'walk';
  v.rawX = sys.possessState.route[0].wx;
  v.rawZ = sys.possessState.route[0].wz;
  v.px = v.rawX;
  v.pz = v.rawZ;

  let simTime = 2.0;
  for (let i = 0; i < 160; i++) {
    simTime += 0.05;
    sys.update(0.05, simTime, st, dyn, 0, callbacks);
  }

  assert.ok(steps.length >= 4, `expected multiple footsteps along walk route, got ${steps.length}`);
  assert.ok(steps.some(s => s.surface === 'path'), 'expected stone path footsteps');
  assert.ok(steps.some(s => s.surface === 'wood'), 'expected Taiko bridge wood footsteps');
  for (let i = 0; i < steps.length; i++) {
    assert.equal(steps[i].foot, i & 1, `foot must alternate left/right at step ${i}`);
    assert.equal(steps[i].seed, i + 1, `seed must increment monotonically at step ${i}`);
  }

  // 3. Yielding at closed crossing: zero footsteps
  const countBeforeYield = steps.length;
  sys.possessState.phase = 'walk';
  sys.possessState.waitTimer = 0;
  sys.possessState.route = [makeNode(5, 8, false, false), makeNode(6, 8, false, true), makeNode(7, 8, true, false)];
  sys.possessState.routeIdx = 0;
  sys.possessState.segFrac = 0.1;
  const closedDyn = {
    crossings: [{
      gx: 6,
      gz: 8,
      wx: sys.possessState.route[1].wx,
      wz: sys.possessState.route[1].wz,
      closedAmt: 1.0,
      armPivots: [],
      alertMats: [{ emissiveIntensity: 0 }, { emissiveIntensity: 0 }],
      lastBellTime: 9999,
    }],
    lighthouses: [],
    onsens: [],
    trees: [],
    cats: [],
  };
  for (let i = 0; i < 40; i++) {
    simTime += 0.05;
    // Keep closedAmt high since no train is present
    closedDyn.crossings[0].closedAmt = 1.0;
    sys.update(0.05, simTime, st, closedDyn, 0, callbacks);
  }
  assert.equal(sys.possessState.yieldAtCrossing, true, 'crossing gate must actually put villager in yieldAtCrossing state');
  assert.equal(steps.length, countBeforeYield, 'yielding at crossing must not fire footsteps');

  // 4. Stopped for photo/emote (waitTimer > 0): zero footsteps
  const countBeforeStop = steps.length;
  sys.possessState.phase = 'walk';
  sys.possessState.waitTimer = 3.0;
  v.action = 'photo';
  for (let i = 0; i < 30; i++) {
    simTime += 0.05;
    sys.update(0.05, simTime, st, dyn, 0, callbacks);
  }
  assert.equal(steps.length, countBeforeStop, 'stopped photo/emote state must not fire footsteps');

  // 5. Waiting at station: zero footsteps
  const countBeforeWait = steps.length;
  sys.possessState.phase = 'waitStation';
  sys.possessState.stationWaitElapsed = 0;
  sys.possessState.stationRoadCell = { x: 6, z: 8 };
  sys.possessState.stationCell = { x: 6, z: 7 };
  sys.trains = [{ id: 0, active: true, phase: 'inside', stopTimer: 0, gx: 4, gz: 6, update() {} }];
  for (let i = 0; i < 30; i++) {
    simTime += 0.05;
    sys.update(0.05, simTime, st, dyn, 0, callbacks);
  }
  assert.equal(steps.length, countBeforeWait, 'waitStation phase must not fire footsteps');

  // 6. Riding train: zero footsteps
  const countBeforeRide = steps.length;
  sys.possessState.phase = 'ride';
  sys.possessState.rideTrainId = 0;
  sys.possessState.rideCarIdx = 0;
  sys.trains = [{
    id: 0,
    active: true,
    phase: 'inside',
    stopTimer: 0,
    leadIdx: 0,
    headPos: { x: 0, y: 0.6, z: 0 },
    headYaw: 0,
    cars: [{ group: { position: { y: 0.6 }, visible: true } }],
    update() {},
  }];
  for (let i = 0; i < 30; i++) {
    simTime += 0.05;
    sys.update(0.05, simTime, st, dyn, 0, callbacks);
  }
  assert.equal(steps.length, countBeforeRide, 'ride phase must not fire footsteps');

  sys.dispose();
});
