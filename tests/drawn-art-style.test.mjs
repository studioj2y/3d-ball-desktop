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

const meshMatMod = await import('../js/meshMaterials.js');
const { StaticWorldBatchManager } = await import('../js/staticWorldBatch.js');
const { createCarMesh, setCarAlpha } = await import('../js/trainModels.js');
const { TRAIN_SKIN_MAP, GRID_SIZE } = await import('../js/constants.js');
const { InteractiveWaterSystem } = await import('../js/waterSystem.js');
const { createDioramaBase } = await import('../js/meshDioramaBase.js');

test('computeClosedOutlineNormals averages coincident box corner normals and applies weight', () => {
  assert.equal(typeof meshMatMod.computeClosedOutlineNormals, 'function');
  const box = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
  const pos = box.attributes.position.array;
  const nrm = box.attributes.normal.array;

  const out = meshMatMod.computeClosedOutlineNormals(pos, nrm, 1.0);
  assert.equal(out.length, pos.length);

  // Every corner vertex of a unit cube sits at (+-0.5, +-0.5, +-0.5) where 3 orthogonal faces meet;
  // averaging those 3 normals must yield (+-1/sqrt(3), +-1/sqrt(3), +-1/sqrt(3)) so corners seal cleanly.
  const invSqrt3 = 1 / Math.sqrt(3);
  for (let i = 0; i < pos.length / 3; i++) {
    const px = pos[i * 3];
    const py = pos[i * 3 + 1];
    const pz = pos[i * 3 + 2];
    const ox = out[i * 3];
    const oy = out[i * 3 + 1];
    const oz = out[i * 3 + 2];
    assert.ok(Math.abs(ox - Math.sign(px) * invSqrt3) < 1e-4, `corner X normal not averaged at vertex ${i}`);
    assert.ok(Math.abs(oy - Math.sign(py) * invSqrt3) < 1e-4, `corner Y normal not averaged at vertex ${i}`);
    assert.ok(Math.abs(oz - Math.sign(pz) * invSqrt3) < 1e-4, `corner Z normal not averaged at vertex ${i}`);
  }

  // Weight scaling packs per-part line width into the vector length
  const weighted = meshMatMod.computeClosedOutlineNormals(pos, nrm, 0.5);
  const len = Math.hypot(weighted[0], weighted[1], weighted[2]);
  assert.ok(Math.abs(len - 0.5) < 1e-4, `expected outline vector length ~0.5, got ${len}`);
  box.dispose();
});

test('getSharedInkOutlineMaterial returns singleton BackSide ShaderMaterial synced by setInkOutlineUniforms', () => {
  assert.equal(typeof meshMatMod.getSharedInkOutlineMaterial, 'function');
  assert.equal(typeof meshMatMod.setInkOutlineUniforms, 'function');

  const m1 = meshMatMod.getSharedInkOutlineMaterial();
  const m2 = meshMatMod.getSharedInkOutlineMaterial();
  assert.strictEqual(m1, m2, 'ink outline material must be a singleton to share 1 WebGL program');
  assert.equal(m1.side, THREE.BackSide);
  assert.equal(m1.userData?.shared, true);
  assert.equal(m1.depthWrite, true);
  assert.equal(m1.transparent, false);

  meshMatMod.setInkOutlineUniforms({ enabled: false, nightAmt: 0, sunsetAmt: 0 });
  assert.equal(m1.visible, false);

  meshMatMod.setInkOutlineUniforms({ enabled: true, nightAmt: 0, sunsetAmt: 0 });
  assert.equal(m1.visible, true);
  const dayCol = m1.uniforms.uInkColor.value.clone();
  assert.ok(dayCol.b > dayCol.g, 'daytime illustrated ink should carry deep cool indigo tint');

  meshMatMod.setInkOutlineUniforms({ enabled: true, nightAmt: 1.0, sunsetAmt: 0 });
  const nightCol = m1.uniforms.uInkColor.value.clone();
  assert.ok(nightCol.r < dayCol.r, 'night ink should darken relative to day ink');
});

test('StaticWorldBatchManager adds 1 merged inverted-hull outline mesh in renderGroup for shadow-casting non-grass solids', () => {
  const tileGroups = new Array(GRID_SIZE * GRID_SIZE).fill(null);
  const houseMat = meshMatMod.applyWatercolorToon(new THREE.MeshLambertMaterial({ color: '#fff4e2' }), {
    toneProfile: 'default',
  });
  const grassMat = meshMatMod.applyWatercolorToon(new THREE.MeshLambertMaterial({ color: '#8db56a' }), {
    toneProfile: 'foliage',
    grassMode: true,
  });

  const grp = new THREE.Group();
  const house = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.5, 0.6), houseMat);
  house.castShadow = true;
  house.receiveShadow = true;
  const lawn = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.2, 1.0), grassMat);
  lawn.castShadow = false;
  lawn.receiveShadow = true;
  grp.add(house, lawn);
  tileGroups[8 * GRID_SIZE + 8] = grp;

  const mgr = new StaticWorldBatchManager(GRID_SIZE);
  mgr.rebuildAll(tileGroups);

  const outlineMeshes = mgr.renderGroup.children.filter(ch => ch.userData?.isInkOutline);
  assert.equal(outlineMeshes.length, 1, 'renderGroup should contain exactly 1 merged static ink outline mesh');
  const om = outlineMeshes[0];
  assert.equal(om.castShadow, false);
  assert.equal(om.receiveShadow, false);
  assert.notEqual(om.raycast, THREE.Mesh.prototype.raycast);
  assert.ok(om.geometry.attributes.aOutlineNormal, 'outline mesh must provide smoothed aOutlineNormal attribute');
  // Must only include the house box (36 verts), NOT the flat grass lawn
  assert.equal(om.geometry.attributes.position.count, 36);

  mgr.dispose();
});

test('createCarMesh attaches inverted-hull outlineMesh that hides cleanly during portal/walk-in alpha fade', () => {
  const car = createCarMesh(TRAIN_SKIN_MAP.enoden, true, 0, { hasCab: true, dualCab: false });
  assert.ok(car.outlineMesh, 'train car should have an inverted-hull outlineMesh');
  assert.equal(car.outlineMesh.userData?.isInkOutline, true);
  assert.equal(car.outlineMesh.material.side, THREE.BackSide);
  assert.equal(car.outlineMesh.castShadow, false);
  assert.equal(car.outlineMesh.visible, true);

  setCarAlpha(car, 0.6);
  assert.equal(car.outlineMesh.visible, false, 'opaque BackSide outline must hide during translucent car fade');

  setCarAlpha(car, 1.0);
  assert.equal(car.outlineMesh.visible, true, 'outline must reappear when car is fully opaque');
});

test('applyWatercolorToon uses crisp cel ramp with brush noise, cool-indigo shadow split, and sunlit rim', () => {
  const mat = meshMatMod.applyWatercolorToon(new THREE.MeshLambertMaterial({ color: '#f2cf96' }), {
    toneProfile: 'default',
  });
  const fakeShader = {
    uniforms: {},
    vertexShader: '#include <project_vertex>',
    fragmentShader: '#include <color_fragment>\n#include <lights_fragment_end>',
  };
  mat.onBeforeCompile(fakeShader);

  // Must carry crisp cel transition + brush noise + viewer-fill/rim lighting
  assert.ok(fakeShader.fragmentShader.includes('_wcCelT'), 'expected crisp cel transition variable _wcCelT');
  assert.ok(fakeShader.fragmentShader.includes('_wcRim'), 'expected sunlit rim highlight in unified cel shader');
  // Cool indigo shadow tint should have noticeably stronger B-over-R separation than legacy gray
  const def = meshMatMod.WC_TONE_PROFILES.default;
  assert.ok(def.shadowTint[2] - def.shadowTint[0] >= 0.18, 'default shadow tint should be decisively cool indigo');
});

test('InteractiveWaterSystem compiles illustrated cel-band + white ribbon swirl water shader', () => {
  const ws = new InteractiveWaterSystem(null, 8.96);
  const waterMat = new THREE.MeshLambertMaterial({ color: '#ffffff', vertexColors: true });
  ws.attachToMaterial(waterMat);
  assert.equal(waterMat.customProgramCacheKey(), 'shiooto-interactive-water-v5');

  const fakeShader = {
    uniforms: {},
    vertexShader: '#include <beginnormal_vertex>\n#include <begin_vertex>',
    fragmentShader: '#include <color_fragment>\n#include <normal_fragment_maps>\n#include <emissivemap_fragment>',
  };
  waterMat.onBeforeCompile(fakeShader);
  assert.ok(fakeShader.fragmentShader.includes('_wsSwirlRibbon'), 'expected illustrated white ribbon-swirl wave contour');
  ws.dispose();
});

test('createDioramaBase builds smooth-shaded stratified rock underside with inverted-hull outline', () => {
  const scene = new THREE.Scene();
  const rig = createDioramaBase(scene, null);

  let rockMesh = null;
  let outlineCount = 0;
  rig.baseGroup.traverse(obj => {
    if (!obj.isMesh) return;
    if (obj.userData?.isInkOutline) {
      outlineCount++;
    } else if (obj.userData?.isDioramaRockBase) {
      rockMesh = obj;
    }
  });

  assert.ok(rockMesh, 'expected sculpted rock underside tagged with isDioramaRockBase');
  assert.equal(rockMesh.material.flatShading, false, 'rock underside should use smooth cel shading rather than harsh low-poly flat facets');
  assert.ok(outlineCount >= 1, 'diorama base should include geometric inverted-hull outline');
});
