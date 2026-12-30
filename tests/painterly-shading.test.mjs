import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import * as THREE from '../vendor/three.module.min.js';
import { WorldState } from '../js/worldState.js';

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
  WC_TONE_PROFILES,
  resolveMaterialToneProfile,
  computeBakedFoliageVertexColor,
  applyWatercolorToon,
  buildTileGroup,
  buildStaticWorldBatch,
  disposeStaticWorldBatch,
} = await import('../js/meshBuilder.js');

function makeShadedTestAssets() {
  const mats = new Map();
  const geos = new Map();
  return {
    mat(key, factory) {
      if (!mats.has(key)) {
        const m = typeof factory === 'function'
          ? factory()
          : (key === 'treeVertexCol'
            ? new THREE.MeshLambertMaterial({ vertexColors: true })
            : new THREE.MeshLambertMaterial({ color: '#92c46e' }));
        if (m.isMeshLambertMaterial && !m.transparent) {
          applyWatercolorToon(m, {
            toneProfile: resolveMaterialToneProfile(key),
            vibrant: key === 'treeVertexCol' || key.startsWith('meadowFlower'),
          });
        }
        mats.set(key, m);
      }
      return mats.get(key);
    },
    geo(key, factory) {
      if (!geos.has(key)) {
        const g = factory();
        g.userData = { ...(g.userData || {}), shared: true };
        geos.set(key, g);
      }
      return geos.get(key);
    },
    getPaletteRoofMat() {
      return this.mat('roof_slate');
    },
  };
}

test('resolveMaterialToneProfile classifies foliage, stone, wood, and default materials', () => {
  assert.equal(resolveMaterialToneProfile('grass1'), 'foliage');
  assert.equal(resolveMaterialToneProfile('treeVertexCol'), 'foliage');
  assert.equal(resolveMaterialToneProfile('meadowFern'), 'foliage');
  assert.equal(resolveMaterialToneProfile('meadowFlowerCream'), 'foliage');

  assert.equal(resolveMaterialToneProfile('stone'), 'stone');
  assert.equal(resolveMaterialToneProfile('stoneDark'), 'stone');
  assert.equal(resolveMaterialToneProfile('seaRock'), 'stone');
  assert.equal(resolveMaterialToneProfile('tetrapodConcrete'), 'stone');

  assert.equal(resolveMaterialToneProfile('woodDark'), 'wood');
  assert.equal(resolveMaterialToneProfile('trunk'), 'wood');
  assert.equal(resolveMaterialToneProfile('sleeper'), 'wood');

  assert.equal(resolveMaterialToneProfile('wallCream'), 'default');
  assert.equal(resolveMaterialToneProfile('roof_slate'), 'default');

  for (const name of ['default', 'foliage', 'stone', 'wood']) {
    const p = WC_TONE_PROFILES[name];
    assert.ok(p && p.shadowTint.length === 3 && p.litTint.length === 3);
  }
});

test('applyWatercolorToon uses unified cache key with distinct uniforms and survives buildStaticWorldBatch', () => {
  const foliageMat = applyWatercolorToon(new THREE.MeshLambertMaterial({ color: '#5c9a63' }), {
    toneProfile: 'foliage',
    vibrant: false,
  });
  const stoneMat = applyWatercolorToon(new THREE.MeshLambertMaterial({ color: '#7e8e94' }), {
    toneProfile: 'stone',
    vibrant: false,
  });

  assert.equal(foliageMat.userData.wcToneProfile, 'foliage');
  assert.equal(stoneMat.userData.wcToneProfile, 'stone');
  assert.equal(foliageMat.customProgramCacheKey(), stoneMat.customProgramCacheKey());
  assert.notEqual(
    foliageMat.userData.wcUniforms.uWcShadowTint.value.x,
    stoneMat.userData.wcUniforms.uWcShadowTint.value.x
  );

  const g1 = new THREE.Group();
  const m1 = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), foliageMat);
  const m2 = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), stoneMat);
  g1.add(m1, m2);

  const batch = buildStaticWorldBatch([g1]);
  const profiles = new Set();
  for (const ch of batch.children) {
    assert.equal(ch.material.userData?.wcToonApplied, true);
    profiles.add(ch.material.userData?.wcToneProfile);
  }
  assert.ok(profiles.has('foliage'));
  assert.ok(profiles.has('stone'));
  disposeStaticWorldBatch(batch);
});

test('computeBakedFoliageVertexColor shifts smoothly from cool shadow to warm highlight', () => {
  const shadow = new THREE.Color('#255d53');
  const mid = new THREE.Color('#4f9169');
  const highlight = new THREE.Color('#b2d984');

  const lowCol = computeBakedFoliageVertexColor(mid, shadow, highlight, -0.8, 0.1, new THREE.Color());
  const midCol = computeBakedFoliageVertexColor(mid, shadow, highlight, 0.0, 0.6, new THREE.Color());
  const topCol = computeBakedFoliageVertexColor(mid, shadow, highlight, 1.0, 1.0, new THREE.Color());

  const luma = c => c.r * 0.299 + c.g * 0.587 + c.b * 0.114;
  assert.ok(luma(lowCol) < luma(midCol));
  assert.ok(luma(midCol) < luma(topCol));
  // Cool shadow has higher B/R ratio than warm yellow-green highlight
  assert.ok((lowCol.b / Math.max(0.001, lowCol.r)) > (topCol.b / Math.max(0.001, topCol.r)));
  // Clamping handles extreme inputs without NaN
  const clamped = computeBakedFoliageVertexColor(mid, shadow, highlight, 99, -5, new THREE.Color());
  assert.ok(Number.isFinite(clamped.r) && Number.isFinite(clamped.g) && Number.isFinite(clamped.b));
});

test('buildTileGroup bakes multi-tone vertex AO on trees/bushes and scatters meadow ferns', () => {
  const st = new WorldState('test_painterly_ao');
  st.initBlank();
  const assets = makeShadedTestAssets();

  for (const natureType of ['sakura', 'maple', 'pine', 'bush']) {
    const t = st.getTile(8, 8);
    t.level = 1;
    t.nature = { type: natureType, seed: 13 };
    const grp = buildTileGroup(st, 8, 8, assets, { trees: [], gates: [], sails: [], beams: [], lights: [] });
    let colAttr = null;
    grp.traverse(o => {
      if (o.isMesh && o.geometry?.attributes?.color && o.userData?.interactType === 'sakura') {
        colAttr = o.geometry.attributes.color;
      }
    });
    assert.ok(colAttr && colAttr.count > 20, `expected vertex-colored nature mesh for ${natureType}`);
    const uniqueTriplets = new Set();
    for (let i = 0; i < colAttr.count; i++) {
      uniqueTriplets.add(`${colAttr.getX(i).toFixed(3)},${colAttr.getY(i).toFixed(3)},${colAttr.getZ(i).toFixed(3)}`);
    }
    assert.ok(
      uniqueTriplets.size > 15,
      `expected smooth per-vertex AO gradient for ${natureType}, got only ${uniqueTriplets.size} unique colors`
    );
  }

  // Empty meadow tiles should scatter both fern blades and wildflowers across a 4x4 patch
  let fernTileCount = 0;
  let flowerTileCount = 0;
  for (let gx = 4; gx < 10; gx++) {
    for (let gz = 4; gz < 10; gz++) {
      const t = st.getTile(gx, gz);
      t.level = 1;
      t.nature = null;
      const grp = buildTileGroup(st, gx, gz, assets, { trees: [], gates: [], sails: [], beams: [], lights: [] });
      let hasFern = false;
      let hasFlower = false;
      grp.traverse(o => {
        if (!o.isMesh) return;
        if (o.material === assets.mat('meadowFern')) hasFern = true;
        if (
          o.material === assets.mat('meadowFlowerCream') ||
          o.material === assets.mat('meadowFlowerGold') ||
          o.material === assets.mat('meadowFlowerPink') ||
          o.material === assets.mat('meadowFlowerSky')
        ) {
          hasFlower = true;
        }
      });
      if (hasFern) fernTileCount++;
      if (hasFlower) flowerTileCount++;
    }
  }
  assert.ok(fernTileCount >= 4, `expected scattered meadow ferns across patch, got ${fernTileCount}`);
  assert.ok(flowerTileCount >= 4, `expected scattered wildflowers across patch, got ${flowerTileCount}`);
});
