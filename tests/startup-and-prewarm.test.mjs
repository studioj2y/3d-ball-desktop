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

const { WorldState } = await import('../js/worldState.js');
const {
  WC_TONE_PROFILES,
  applyWatercolorToon,
  _getStaticFlatMat,
  _getStaticTintTexMat,
  buildShaderPrewarmSignature,
} = await import('../js/meshMaterials.js');
const { TrainAndLifeSystem } = await import('../js/trainSystem.js');
const { createCarMesh, setCarAlpha } = await import('../js/trainModels.js');
const { TRAIN_SKIN_MAP } = await import('../js/constants.js');
const trainInstMod = await import('../js/trainInstance.js');
const computePortalCarAlpha = trainInstMod.computePortalCarAlpha;
const { AudioEngine } = await import('../js/audioEngine.js');
const { InkPostPipeline } = await import('../js/inkRenderer.js');
const { buildLighthouseMesh } = await import('../js/meshBuildings.js');
const modelReg = await import('../js/modelRegistry.js');
const preloadInlineModelsChunk = modelReg.preloadInlineModelsChunk;

test('applyWatercolorToon uses a single unified program cache key with per-material uniforms', () => {
  const stdMat = applyWatercolorToon(new THREE.MeshLambertMaterial({ color: '#cccccc' }), {
    toneProfile: 'default',
    vibrant: false,
  });
  const foliageMat = applyWatercolorToon(new THREE.MeshLambertMaterial({ color: '#5c9a63' }), {
    toneProfile: 'foliage',
    vibrant: false,
  });
  const grassMat = applyWatercolorToon(new THREE.MeshLambertMaterial({ color: '#92c46e' }), {
    toneProfile: 'foliage',
    grassMode: true,
  });
  const roofMat = applyWatercolorToon(new THREE.MeshLambertMaterial({ color: '#4e84b0' }), {
    toneProfile: 'default',
    vibrant: true,
    sheen: 0.28,
    gloss: 24.0,
  });
  const steelMat = applyWatercolorToon(new THREE.MeshLambertMaterial({ color: '#c4cdd6' }), {
    toneProfile: 'stone',
    sheen: 0.48,
    gloss: 36.0,
  });

  // All watercolor toon variants share ONE unified shader program key (prevents 16x shader explosion)
  const key = stdMat.customProgramCacheKey();
  assert.equal(foliageMat.customProgramCacheKey(), key);
  assert.equal(grassMat.customProgramCacheKey(), key);
  assert.equal(roofMat.customProgramCacheKey(), key);
  assert.equal(steelMat.customProgramCacheKey(), key);

  // Per-material uniforms still carry distinct tone profiles, grass flag, vibrancy, and sheen
  const uFoliage = foliageMat.userData.wcUniforms;
  const uSteel = steelMat.userData.wcUniforms;
  const uGrass = grassMat.userData.wcUniforms;
  const uRoof = roofMat.userData.wcUniforms;
  assert.ok(uFoliage && uSteel && uGrass && uRoof, 'wcUniforms should be attached to userData');

  assert.deepEqual(
    [uFoliage.uWcShadowTint.value.x, uFoliage.uWcShadowTint.value.y, uFoliage.uWcShadowTint.value.z],
    WC_TONE_PROFILES.foliage.shadowTint
  );
  assert.deepEqual(
    [uSteel.uWcShadowTint.value.x, uSteel.uWcShadowTint.value.y, uSteel.uWcShadowTint.value.z],
    WC_TONE_PROFILES.stone.shadowTint
  );
  assert.equal(uGrass.uWcMode.value.x, 1); // grassMode = 1
  assert.equal(uRoof.uWcMode.value.x, 0); // grassMode = 0
  assert.ok(uRoof.uWcMode.value.y > 1.0, 'vibrant material should have satFactor > 1');
  assert.ok(Math.abs(uRoof.uWcMode.value.z - 0.28) < 1e-5);
  assert.ok(Math.abs(uSteel.uWcMode.value.w - 36.0) < 1e-5);

  // Compiling the shader binds uniforms without throwing
  const fakeShader = {
    uniforms: {},
    vertexShader: '#include <project_vertex>',
    fragmentShader: '#include <color_fragment>\n#include <lights_fragment_end>',
  };
  roofMat.onBeforeCompile(fakeShader);
  assert.equal(fakeShader.uniforms.uWcShadowTint, uRoof.uWcShadowTint);
  assert.equal(fakeShader.uniforms.uWcLitTint, uRoof.uWcLitTint);
  assert.equal(fakeShader.uniforms.uWcMode, uRoof.uWcMode);
  assert.ok(fakeShader.fragmentShader.includes('uniform vec4 uWcMode;'));
});

test('static batch flat and tint-tex materials inherit unified watercolor program key', () => {
  const flatA = _getStaticFlatMat('foliage', false);
  const flatB = _getStaticFlatMat('wood', true);
  assert.equal(flatA.customProgramCacheKey(), flatB.customProgramCacheKey());
  assert.notEqual(
    flatA.userData.wcUniforms.uWcShadowTint.value.x,
    flatB.userData.wcUniforms.uWcShadowTint.value.x
  );

  const sampleTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  const sampleA = applyWatercolorToon(new THREE.MeshLambertMaterial({ map: sampleTex }), {
    toneProfile: 'foliage',
    grassMode: true,
  });
  sampleA.userData.tintMapKey = 'test_grass_unified';
  const sampleB = applyWatercolorToon(new THREE.MeshLambertMaterial({ map: sampleTex }), {
    toneProfile: 'wood',
    vibrant: false,
  });
  sampleB.userData.tintMapKey = 'test_wood_unified';
  const tintA = _getStaticTintTexMat(sampleA);
  const tintB = _getStaticTintTexMat(sampleB);
  assert.equal(tintA.customProgramCacheKey(), tintB.customProgramCacheKey());
});

test('TrainAndLifeSystem.rebuildCritters caches and reuses critter materials instead of disposing/recompiling', () => {
  const scene = new THREE.Scene();
  const state = new WorldState();
  state.loadPreset('bottle');
  const sys = new TrainAndLifeSystem(scene);

  sys.rebuildCritters(state, null);
  const collectMats = () => {
    const mats = new Set();
    sys.crittersGroup.traverse(o => {
      if (o.material) {
        const list = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of list) mats.add(m);
      }
    });
    return mats;
  };
  const firstMats = collectMats();
  assert.ok(firstMats.size >= 4, 'expected villager/prop/boat/gull materials on bottle preset');

  // Track dispose() calls during second rebuildCritters
  let disposedDuringRebuild = 0;
  for (const m of firstMats) {
    const orig = m.dispose.bind(m);
    m.dispose = () => {
      disposedDuringRebuild++;
      return orig();
    };
  }

  sys.rebuildCritters(state, null);
  const secondMats = collectMats();

  assert.equal(disposedDuringRebuild, 0, 'cached critter materials must NOT be disposed on rebuildCritters()');
  // Core shared materials (villager, prop, shadow, umbrella, footprint, boat, gull) must be identical instances
  for (const m of secondMats) {
    if (!m.isSpriteMaterial) {
      assert.ok(firstMats.has(m), 'rebuildCritters must reuse cached non-sprite material instances');
    }
  }

  // dispose() should cleanly dispose cached materials
  sys.dispose();
  assert.ok(disposedDuringRebuild >= 4, 'TrainAndLifeSystem.dispose() must dispose cached critter materials');
});

test('AudioEngine.setSetting supports silent mode during boot without unlocking AudioContext', () => {
  const audio = new AudioEngine();
  let unlockCalls = 0;
  audio.unlock = () => { unlockCalls++; };

  audio.setSetting('sfxVol', 0.55, { silent: true });
  audio.setSetting('musicEnabled', true, { silent: true });
  assert.equal(audio.settings.sfxVol, 0.55);
  assert.equal(audio.settings.musicEnabled, true);
  assert.equal(unlockCalls, 0, 'silent setSetting during boot must NOT call unlock()');

  audio.setSetting('sfxVol', 0.72);
  assert.equal(unlockCalls, 1, 'interactive setSetting must still unlock AudioContext');
});

test('preloadInlineModelsChunk processes pending inline entries in bounded steps', () => {
  assert.equal(typeof preloadInlineModelsChunk, 'function');
  const res = preloadInlineModelsChunk({ maxCount: 2, maxMs: 8 });
  assert.equal(typeof res.done, 'boolean');
  assert.ok(Array.isArray(res.loaded));
  assert.equal(typeof res.remaining, 'number');
});

test('buildShaderPrewarmSignature deduplicates identical unified shader variants while distinguishing real GLSL axes', () => {
  assert.equal(typeof buildShaderPrewarmSignature, 'function');
  const mWood = applyWatercolorToon(new THREE.MeshLambertMaterial({ color: '#6e4831' }), { toneProfile: 'wood' });
  const mStone = applyWatercolorToon(new THREE.MeshLambertMaterial({ color: '#7e8e94' }), { toneProfile: 'stone', sheen: 0.48 });
  const mVcol = applyWatercolorToon(new THREE.MeshLambertMaterial({ vertexColors: true }), { toneProfile: 'foliage' });
  const tex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  const mMap = applyWatercolorToon(new THREE.MeshLambertMaterial({ map: tex }), { toneProfile: 'wood' });

  // Same GLSL axes (no map, no vcol, non-instanced, receiveShadow=true) collapse to 1 signature
  assert.equal(
    buildShaderPrewarmSignature(mWood, false, true),
    buildShaderPrewarmSignature(mStone, false, true)
  );
  // Distinct GLSL axes (vertexColors, map, instancing, receiveShadow) stay distinct
  assert.notEqual(
    buildShaderPrewarmSignature(mWood, false, true),
    buildShaderPrewarmSignature(mVcol, false, true)
  );
  assert.notEqual(
    buildShaderPrewarmSignature(mWood, false, true),
    buildShaderPrewarmSignature(mMap, false, true)
  );
  assert.notEqual(
    buildShaderPrewarmSignature(mVcol, false, true),
    buildShaderPrewarmSignature(mVcol, true, true)
  );
  assert.notEqual(
    buildShaderPrewarmSignature(mWood, false, true),
    buildShaderPrewarmSignature(mWood, false, false)
  );
  // Distinct ShaderMaterials (e.g. skyMat vs studioFloorMat vs beamMat) must never collide on empty cacheKey
  const smA = new THREE.ShaderMaterial({ vertexShader: 'void main(){}', fragmentShader: 'void main(){}' });
  const smB = new THREE.ShaderMaterial({ vertexShader: 'void main(){}', fragmentShader: 'void main(){}' });
  assert.notEqual(
    buildShaderPrewarmSignature(smA, false, false),
    buildShaderPrewarmSignature(smB, false, false),
    'distinct ShaderMaterials must get distinct prewarm signatures'
  );
  smA.dispose();
  smB.dispose();
});

test('computePortalCarAlpha keeps cars fully opaque inside bottle & sea trestle until golden portal ring', () => {
  assert.equal(typeof computePortalCarAlpha, 'function');
  // Inside bottle and on coastal sea trestle (18x18 portal ring is at |x| ≈ 9.0)
  assert.equal(computePortalCarAlpha(0), 1);
  assert.equal(computePortalCarAlpha(-7.5), 1);
  assert.equal(computePortalCarAlpha(8.5), 1);
  assert.equal(computePortalCarAlpha(-8.95), 1);
  // Outside portal ring smoothly fades toward 0 over 3.0 units
  const mid = computePortalCarAlpha(-10.45);
  assert.ok(mid > 0.45 && mid < 0.55, `expected ~0.5 mid-fade outside portal, got ${mid}`);
  assert.equal(computePortalCarAlpha(12.2), 0);
});

test('setCarAlpha uses depth-only prepass while fading so interior/upper-body faces cannot overdraw roof', () => {
  const car = createCarMesh(TRAIN_SKIN_MAP.enoden, true, 0, { hasCab: true, dualCab: false });
  assert.ok(car.depthPrepassMesh, 'car should include a depth-only prepass mesh for clean alpha fading');
  assert.equal(car.depthPrepassMesh.visible, false, 'depth prepass stays hidden while car is opaque');
  assert.equal(car.depthPrepassMesh.material.colorWrite, false);
  assert.equal(car.depthPrepassMesh.material.depthWrite, true);
  assert.equal(car.depthPrepassMesh.material.transparent, true);
  assert.equal(car.depthPrepassMesh.castShadow, false);
  assert.equal(car.depthPrepassMesh.receiveShadow, false);

  setCarAlpha(car, 0.6);
  assert.equal(car.depthPrepassMesh.visible, true);
  assert.ok(
    car.depthPrepassMesh.renderOrder < car.shadowMeshes[0].renderOrder,
    'depth prepass must render strictly before translucent bodyMesh'
  );
  assert.equal(car.fadeMats[0].depthFunc, THREE.LessEqualDepth);
  assert.equal(car.fadeMats[0].transparent, true);
  assert.equal(car.fadeMats[0].depthWrite, false);

  setCarAlpha(car, 1.0);
  assert.equal(car.depthPrepassMesh.visible, false);
  assert.equal(car.fadeMats[0].transparent, false);
  assert.equal(car.fadeMats[0].depthWrite, true);
});

test('Fixed scene SpotLight pool prevents NUM_SPOT_LIGHTS changes on lighthouse build, train count, and skin swaps', () => {
  const scene = new THREE.Scene();
  const state = new WorldState();
  state.loadPreset('bottle');
  const sys = new TrainAndLifeSystem(scene);

  const countSpotLights = root => {
    let n = 0;
    root.traverse(o => { if (o.isSpotLight) n++; });
    return n;
  };

  // Fixed pool of 4 always-visible scene SpotLights (2 train + 2 lighthouse) from frame 0
  assert.equal(countSpotLights(scene), 4, 'scene should own a fixed pool of exactly 4 SpotLights');
  assert.equal(sys.trainSpotPool?.length, 2);
  assert.equal(sys.lighthouseSpotPool?.length, 2);
  for (const sl of [...sys.trainSpotPool, ...sys.lighthouseSpotPool]) {
    assert.equal(sl.visible, true);
    assert.equal(sl.castShadow, false);
    assert.equal(sl.intensity, 0);
  }

  // Adding trains or switching dual-cab skins must NOT change total SpotLight count in scene
  sys.ensureTrainCount(state, 1, 'enoden');
  assert.equal(countSpotLights(scene), 4);
  sys.ensureTrainCount(state, 2, 'sakura');
  assert.equal(countSpotLights(scene), 4, 'adding 2nd dual-cab train must NOT add SpotLights (prevents 5.7s shader recompile)');
  sys.ensureTrainCount(state, 3, 'steam');
  assert.equal(countSpotLights(scene), 4);

  // Building a lighthouse must NOT add any SpotLight to the tile group either
  const lhGroup = new THREE.Group();
  const dynRefs = { crossings: [], lighthouses: [], onsens: [], trees: [], cats: [] };
  const matCache = new Map();
  const fakeAssets = {
    mat: (k, f) => {
      if (!matCache.has(k)) matCache.set(k, typeof f === 'function' ? f() : new THREE.MeshLambertMaterial({ color: '#ddd' }));
      return matCache.get(k);
    },
    geo: (k, f) => f(),
    getPaletteRoofMat: () => new THREE.MeshLambertMaterial({ color: '#4e84b0' }),
    emissiveWindows: [],
    emissiveLanterns: [],
  };
  buildLighthouseMesh(lhGroup, fakeAssets, 6, 12, 0.5, dynRefs);
  scene.add(lhGroup);
  assert.equal(countSpotLights(lhGroup), 0, 'lighthouse tile mesh must NOT embed a dynamic SpotLight');
  assert.equal(countSpotLights(scene), 4, 'building a lighthouse must keep scene SpotLight count strictly fixed at 4');

  // At night, pooled lighthouse spotlight tracks beamPivot and lights up; in daytime it stays 0
  sys.update(0.016, 1.0, state, dynRefs, 0.9, null);
  assert.ok(sys.lighthouseSpotPool[0].intensity > 1.0, 'pooled lighthouse SpotLight should illuminate at night');
  assert.equal(sys.lighthouseSpotPool[1].intensity, 0, 'unused 2nd lighthouse slot must stay 0');

  sys.update(0.016, 1.1, state, dynRefs, 0.0, null);
  assert.equal(sys.lighthouseSpotPool[0].intensity, 0, 'pooled lighthouse SpotLight should stay 0 in daytime');

  sys.dispose();
  assert.equal(countSpotLights(scene), 0, 'dispose() must remove pooled SpotLights cleanly');
});

test('InkPostPipeline exposes getOffscreenRenderTarget() for background srgb-linear shader prewarm while daytime bypass is active', () => {
  const fakeRenderer = {
    capabilities: { isWebGL2: true, maxSamples: 4 },
    extensions: { get: () => true },
    shadowMap: { enabled: true, autoUpdate: false, needsUpdate: false },
    autoClear: true,
    setRenderTarget() {},
    clear() {},
    clearDepth() {},
    render() {},
  };
  const pipe = new InkPostPipeline(fakeRenderer, 640, 400);
  pipe.setDofEnabled(false);
  assert.equal(pipe.getSceneRenderTarget(), null, 'active daytime target is null (direct screen)');
  assert.equal(typeof pipe.getOffscreenRenderTarget, 'function');
  assert.ok(pipe.getOffscreenRenderTarget() !== null, 'offscreen RT must still be retrievable for silent background sunset/night/DoF prewarm');
  pipe.dispose();
});
