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

const { WorldState, createDefaultPrefs } = await import('../js/worldState.js');
const { InkPostPipeline } = await import('../js/inkRenderer.js');
const { InteractiveWaterSystem } = await import('../js/waterSystem.js');
const { createDioramaBase } = await import('../js/meshDioramaBase.js');
const { AtmosphereSystem } = await import('../js/atmosphere.js');

test('WorldState defaults to crisp zero-blur (dofEnabled=false) and Studio backdrop, persisting studio/sky cleanly', () => {
  const def = createDefaultPrefs();
  assert.equal(def.dofEnabled, false, 'default prefs should disable tilt-shift blur for crisp MSAA rendering');
  assert.equal(def.backdropMode, 'studio', 'default backdropMode should be studio');

  const st = new WorldState('test_backdrop_prefs');
  st.initBlank();
  assert.equal(st.prefs.backdropMode, 'studio');
  st.prefs.backdropMode = 'sky';
  st.prefs.dofEnabled = true;

  const snap = st.serialize();
  const restored = new WorldState('test_backdrop_restored');
  restored.deserialize(snap);
  assert.equal(restored.prefs.backdropMode, 'sky');
  assert.equal(restored.prefs.dofEnabled, true);

  // Invalid backdropMode falls back cleanly to studio
  snap.prefs.backdropMode = 'invalid_mode';
  restored.deserialize(snap);
  assert.equal(restored.prefs.backdropMode, 'studio');
});

test('InkPostPipeline uses 1-pass direct MSAA bypass when DoF is off in daytime, and subtle non-grainy post when active', () => {
  const calls = [];
  const fakeRenderer = {
    capabilities: { isWebGL2: true, maxSamples: 4 },
    extensions: { get: () => true },
    shadowMap: { enabled: true, autoUpdate: false, needsUpdate: false },
    autoClear: true,
    setRenderTarget(rt) { calls.push({ op: 'rt', isNull: rt === null }); },
    clear() { calls.push({ op: 'clear' }); },
    clearDepth() { calls.push({ op: 'clearDepth' }); },
    render(scene) { calls.push({ op: 'render', scene }); },
  };

  const pipe = new InkPostPipeline(fakeRenderer, 1280, 800);
  assert.equal(typeof pipe.shouldBypassPost, 'function');

  // Crisp daytime mode (DoF off): bypasses offscreen RT and blur completely -> 1 direct pass!
  pipe.setDofEnabled(false);
  assert.equal(pipe.shouldBypassPost({ sunsetAmt: 0, nightAmt: 0 }), true);
  assert.equal(pipe.getSceneRenderTarget(), null, 'prewarm target must be null when daytime fast-path bypasses RT');

  calls.length = 0;
  const dummyScene = new THREE.Scene();
  const dummyCam = new THREE.PerspectiveCamera();
  pipe.render(dummyScene, dummyCam, { sunsetAmt: 0, nightAmt: 0 });
  const renderCalls = calls.filter(c => c.op === 'render');
  assert.equal(renderCalls.length, 1, 'daytime direct fast-path must perform exactly 1 scene render pass');
  assert.equal(calls.find(c => c.op === 'rt')?.isNull, true, 'direct fast-path must bind default framebuffer (null)');

  // When DoF or sunset/night is active, offscreen post engages cleanly without noisy grain or double-ink stomp
  assert.equal(pipe.shouldBypassPost({ sunsetAmt: 0.5, nightAmt: 0 }), false);
  assert.equal(pipe.shouldBypassPost({ sunsetAmt: 0, nightAmt: 0.5 }), false);

  pipe.setDofEnabled(true);
  assert.equal(pipe.shouldBypassPost({ sunsetAmt: 0, nightAmt: 0 }), false);
  assert.ok(pipe.getSceneRenderTarget() !== null);

  calls.length = 0;
  pipe.render(dummyScene, dummyCam, { sunsetAmt: 0, nightAmt: 0 });
  assert.ok(pipe.quadMat.uniforms.uInkStrength.value <= 0.20, 'screen-space ink must stay subtle so it never doubles geometric outlines');
  assert.equal(pipe.quadMat.uniforms.uPaperAmt.value, 0, 'noisy paper grain should be disabled for crisp illustrated clarity');

  pipe.dispose();
});

test('InteractiveWaterSystem v6 provides glassy translucent shallow water and sunlit caustic seabed attachment', () => {
  const ws = new InteractiveWaterSystem(null, 8.96);
  const waterMat = new THREE.MeshLambertMaterial({ color: '#ffffff', vertexColors: true });
  ws.attachToMaterial(waterMat);
  assert.equal(waterMat.customProgramCacheKey(), 'shiooto-interactive-water-v6');

  const fakeWaterShader = {
    uniforms: {},
    vertexShader: '#include <beginnormal_vertex>\n#include <begin_vertex>',
    fragmentShader: '#include <color_fragment>\n#include <normal_fragment_maps>\n#include <emissivemap_fragment>',
  };
  waterMat.onBeforeCompile(fakeWaterShader);
  assert.ok(
    fakeWaterShader.fragmentShader.includes('_wsGlassAlpha'),
    'water shader should compute smooth glassy transparency gradient (_wsGlassAlpha) to reveal sunlit seabed'
  );

  // Sunlit sandy seabed material attachment
  assert.equal(typeof ws.attachToSeabedMaterial, 'function');
  const seabedMat = new THREE.MeshLambertMaterial({ color: '#ffffff' });
  ws.attachToSeabedMaterial(seabedMat);
  assert.equal(seabedMat.customProgramCacheKey(), 'shiooto-sunlit-seabed-v1');
  const fakeBedShader = {
    uniforms: {},
    vertexShader: '#include <begin_vertex>',
    fragmentShader: '#include <color_fragment>',
  };
  seabedMat.onBeforeCompile(fakeBedShader);
  assert.ok(fakeBedShader.fragmentShader.includes('tShoreSdf'), 'seabed shader must sample tShoreSdf for sandy coastal shallows');
  assert.ok(fakeBedShader.fragmentShader.includes('_sbCaustic'), 'seabed shader must render refracted sunlight caustics on the seafloor');
  ws.dispose();
});

test('createDioramaBase exposes seabedMat so water system can drive sunlit shallow sand and underwater caustics', () => {
  const scene = new THREE.Scene();
  const rig = createDioramaBase(scene, null);
  assert.ok(rig.seabedMat, 'createDioramaBase should return seabedMat for sunlit seafloor shader attachment');
  assert.ok(rig.seabedMesh, 'createDioramaBase should return seabedMesh');
});

test('AtmosphereSystem.setBackdropMode toggles dark Studio architectural floor cleanly against Sky dome and clouds', () => {
  const scene = new THREE.Scene();
  const waterMat = new THREE.MeshLambertMaterial({ color: '#ffffff' });
  const assets = { mats: {}, setNightGlow() {} };
  const atmo = new AtmosphereSystem(scene, assets, waterMat);

  assert.equal(typeof atmo.setBackdropMode, 'function');
  assert.ok(atmo.studioFloorMesh, 'AtmosphereSystem should create a studio architectural floor mesh');

  // Switch to Studio mode
  atmo.setBackdropMode('studio', true);
  assert.equal(atmo.backdropMode, 'studio');
  assert.equal(atmo.studioFloorMesh.visible, true);
  assert.equal(atmo.skyDome.visible, false);
  assert.equal(atmo.cloudInst.visible, false, 'fluffy sky clouds should hide in clean Studio gallery mode');
  assert.ok(scene.background.r < 0.25 && scene.background.g < 0.25, 'Studio daytime backdrop must be deep neutral charcoal');

  // Switch back to Sky mode
  atmo.setBackdropMode('sky', true);
  assert.equal(atmo.backdropMode, 'sky');
  assert.equal(atmo.studioFloorMesh.visible, false);
  assert.equal(atmo.skyDome.visible, true);
  assert.equal(atmo.cloudInst.visible, true, 'sky clouds must reappear in Sky mode');
  assert.ok(scene.background.b > 0.45, 'Sky daytime backdrop must restore bright coastal sky color');
});
