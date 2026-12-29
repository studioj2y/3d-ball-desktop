import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { registerHooks } from 'node:module';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const THREE_URL = pathToFileURL(path.join(ROOT, 'vendor', 'three.module.min.js')).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'three') {
      return { url: THREE_URL, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const THREE = await import('three');
const {
  parseGlbBinary,
  extractGlbTemplate,
  normalizeShiootoMaterialKey,
  resolveGlbMaterial,
  decodeBase64ToArrayBuffer,
} = await import('../js/glbAssetLoader.js');
const {
  registerModelBuffer,
  preloadInlineModels,
  preloadModelAssets,
  hasLoadedModelTemplate,
  clearModelRegistryForTest,
} = await import('../js/modelRegistry.js');
const {
  buildStationMesh,
  buildOnsenMesh,
  buildShrineMesh,
  buildLighthouseMesh,
} = await import('../js/meshBuildings.js');
const { disposeTileGroup, applyWatercolorToon } = await import('../js/meshMaterials.js');
const { buildStaticWorldBatch } = await import('../js/staticWorldBatch.js');
const { setEditionOverrideForTest } = await import('../js/editionConfig.js');

const MODELS_DIR = path.join(ROOT, 'assets', 'models');
const LIGHTHOUSE_GLB = path.join(MODELS_DIR, 'lighthouse.glb');
const ALL_HERO_MODELS = [
  { id: 'station', minTris: 600, maxHeight: 1.0, expectAnchor: null },
  { id: 'onsen', minTris: 800, maxHeight: 1.1, expectAnchor: 'SteamOrigin' },
  { id: 'shrine', minTris: 800, maxHeight: 0.9, expectAnchor: null },
  { id: 'lighthouse', minTris: 800, maxHeight: 1.75, expectAnchor: 'BeaconOrigin' },
];

function createMockAssets() {
  const mats = {};
  const colors = {
    stone: '#d4c7b4',
    roadStone: '#dfd9cd',
    roadTrim: '#bdb5a7',
    stoneDark: '#b3a596',
    white: '#f6f0e4',
    paperWhite: '#faf6ed',
    wallCream: '#fbf5e8',
    vermilion: '#e64f3e',
    roof_vermilion: '#eb5c48',
    roof_slate: '#4e84b0',
    roof_charcoal: '#414c5c',
    woodLight: '#d1b085',
    woodWarm: '#a67048',
    woodDark: '#6e4831',
    charcoal: '#3c3430',
    catenaryPole: '#5f6b75',
    copper: '#9c7846',
    yellowSign: '#f7c93e',
    seaMoss: '#6ca360',
    onsenWater: '#75ccd6',
    windowWarm: '#f4e8ce',
    lanternWarm: '#ff9c5e',
    lampWarm: '#ffdf93',
    stationSignMat: '#f5f5ef',
    vendingGlow: '#eef4fa',
    onsenNorenMat: '#e24c3b',
  };
  for (const [k, hex] of Object.entries(colors)) {
    const m = applyWatercolorToon(new THREE.MeshLambertMaterial({ color: hex }));
    if (k === 'lampWarm' || k === 'windowWarm') {
      m.emissive = new THREE.Color('#ffcf6c');
      m.emissiveIntensity = k === 'lampWarm' ? 0.65 : 0.16;
    }
    mats[k] = m;
  }
  return {
    mats,
    getPaletteRoofMat(colorId) {
      return mats[`roof_${colorId}`] || mats.roof_slate;
    },
    mat(key) {
      return mats[key] || mats.white;
    },
  };
}

test('四大核心地标 GLB（station/onsen/shrine/lighthouse）均符合 Shio-oto Blender 导出契约与低模预算', () => {
  for (const spec of ALL_HERO_MODELS) {
    const filePath = path.join(MODELS_DIR, `${spec.id}.glb`);
    assert.equal(fs.existsSync(filePath), true, `${spec.id}.glb 应存在`);
    const raw = fs.readFileSync(filePath);
    const ab = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);

    const { gltf } = parseGlbBinary(ab);
    assert.equal(gltf.asset?.version, '2.0');

    const tpl = extractGlbTemplate(ab);
    assert.ok(tpl.meshes.length >= 8, `${spec.id} 应包含按水彩材质分桶的网格`);
    assert.equal(tpl.meshes.some(m => /plane|floor|studio/i.test(m.name)), false, `${spec.id} 不应带入多余地板对象`);
    assert.ok(
      tpl.stats.triangleCount >= spec.minTris && tpl.stats.triangleCount <= 3500,
      `${spec.id} 三角面数应在低模预算内，实测 ${tpl.stats.triangleCount}`
    );

    for (const item of tpl.meshes) {
      assert.ok(item.geometry.attributes.position, `${spec.id}/${item.name} 缺少 position`);
      assert.ok(item.geometry.attributes.normal, `${spec.id}/${item.name} 缺少 normal`);
      assert.ok(item.geometry.attributes.uv, `${spec.id}/${item.name} 缺少 uv`);
      assert.equal(item.geometry.userData.shared, true, `${spec.id}/${item.name} 必须标记 shared`);
      assert.ok(normalizeShiootoMaterialKey(item.materialName).length > 0, `${spec.id}/${item.name} 材质名应遵循 shiooto_* 约定`);
    }

    const [minX, minY, minZ] = tpl.stats.bboxMin;
    const [maxX, maxY, maxZ] = tpl.stats.bboxMax;
    assert.ok(minX >= -0.50 && maxX <= 0.50, `${spec.id} X 占地超出一格: [${minX}, ${maxX}]`);
    assert.ok(minZ >= -0.50 && maxZ <= 0.50, `${spec.id} Z 占地超出一格: [${minZ}, ${maxZ}]`);
    assert.ok(Math.abs(minY) < 0.015, `${spec.id} 底面应贴齐 Y=0，实测 minY=${minY}`);
    assert.ok(maxY >= 0.5 && maxY <= spec.maxHeight, `${spec.id} 高度异常: maxY=${maxY}`);

    if (spec.expectAnchor) {
      assert.ok(Array.isArray(tpl.anchors[spec.expectAnchor]), `${spec.id} 应导出 ${spec.expectAnchor} 锚点`);
    }
  }
});

test('station/onsen/shrine GLB 正确支持调色板屋顶绑定、温泉热气引用与静态合批', () => {
  clearModelRegistryForTest();
  const assets = createMockAssets();
  for (const id of ['station', 'onsen', 'shrine']) {
    const raw = fs.readFileSync(path.join(MODELS_DIR, `${id}.glb`));
    registerModelBuffer(id, raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  }

  const customRoof = assets.getPaletteRoofMat('vermilion');

  // 1. station 支持调色板 roofMat 绑定
  const stGroup = new THREE.Group();
  buildStationMesh(stGroup, customRoof, assets, 5, 5);
  assert.ok(stGroup.children.some(m => m.material === customRoof), 'station 应将 shiooto_roof 绑定到当前调色板屋顶材质');

  // 2. onsen 保留 interactType=onsen、调色板 roofMat 与 dynamicRefs.onsens
  const onGroup = new THREE.Group();
  const refs = { onsens: [] };
  buildOnsenMesh(null, onGroup, customRoof, assets, 8, 8, 0.4, refs);
  assert.equal(refs.onsens.length, 1);
  assert.ok(onGroup.children.some(m => m.material === customRoof), 'onsen 应绑定当前调色板屋顶材质');
  assert.ok(onGroup.children.every(m => m.userData?.interactType === 'onsen'), 'onsen 网格应保留 interactType=onsen');

  // 3. shrine 正常实例化并三者共同进入 staticWorldBatch 零损耗合批
  const shGroup = new THREE.Group();
  buildShrineMesh(shGroup, assets, 10, 10);
  assert.ok(shGroup.children.length >= 10);

  const batch = buildStaticWorldBatch([stGroup, onGroup, shGroup]);
  assert.ok(batch.children.length >= 1);
  assert.ok(batch.userData.hiddenSources.length >= 20, '三座地标静态网格应被跨格合批合并');

  clearModelRegistryForTest();
});

test('resolveGlbMaterial 正确剥离 Blender .001 后缀并映射水彩材质，支持未知材质回退', () => {
  const assets = createMockAssets();
  assert.equal(normalizeShiootoMaterialKey('shiooto_vermilion.001'), 'vermilion');
  assert.equal(
    resolveGlbMaterial({ materialName: 'shiooto_vermilion.002' }, assets),
    assets.mats.vermilion
  );
  assert.equal(
    resolveGlbMaterial({ materialName: 'shiooto_roof_slate.001' }, assets),
    assets.mats.roof_slate
  );
  assert.equal(
    resolveGlbMaterial({ materialName: 'shiooto_roof_vermilion' }, assets),
    assets.mats.roof_vermilion
  );

  const customMat = resolveGlbMaterial(
    { materialName: 'CustomPBRMat', baseColorFactor: [0.3, 0.5, 0.7, 1], emissiveFactor: [0, 0, 0] },
    assets
  );
  assert.equal(customMat.isMeshLambertMaterial, true);
  assert.equal(customMat.userData?.wcToonApplied, true);
});

test('buildLighthouseMesh 在内联 GLB 加载后使用 Blender 模型并保留体积光束红线，且兼容静态合批与卸载保护', () => {
  clearModelRegistryForTest();
  const assets = createMockAssets();

  // 1. 注册前自动回退程序化几何体
  const procGroup = new THREE.Group();
  const procRefs = { lighthouses: [] };
  buildLighthouseMesh(procGroup, assets, 4, 5, 0.5, procRefs);
  assert.equal(procRefs.lighthouses.length, 1);
  assert.ok(procGroup.children.length > 5);

  // 2. 通过 Base64 内联通道同步水合 GLB
  const b64 = fs.readFileSync(LIGHTHOUSE_GLB).toString('base64');
  const prevInline = globalThis.__SHIOOTO_GLB_DATA__;
  try {
    globalThis.__SHIOOTO_GLB_DATA__ = { lighthouse: b64 };
    const loaded = preloadInlineModels();
    assert.deepEqual(loaded, ['lighthouse']);
    assert.equal(hasLoadedModelTemplate('lighthouse'), true);

    // 验证 decodeBase64ToArrayBuffer 与原始字节一致
    const decoded = decodeBase64ToArrayBuffer(b64);
    assert.equal(decoded.byteLength, fs.statSync(LIGHTHOUSE_GLB).size);

    const glbGroup = new THREE.Group();
    const glbRefs = { lighthouses: [] };
    buildLighthouseMesh(glbGroup, assets, 6, 7, 0.5, glbRefs);

    assert.equal(glbRefs.lighthouses.length, 1);
    const lhRef = glbRefs.lighthouses[0];
    // 校验探照光束锚点精确对齐 Blender BeaconOrigin
    assert.ok(Math.abs(lhRef.beamPivot.position.y - 1.166) < 0.03);
    assert.equal(lhRef.spotLight.visible, true, '灯塔聚光灯应保持常驻可见仅调 intensity，避免昼夜切换重编译着色器');
    // 校验体积光束红线：无阴影、无深度写入、无射线拾取、不参与合并
    assert.equal(lhRef.beamPivot.userData.noMerge, true);
    assert.equal(lhRef.beamMat.depthWrite, false);
    const beamMeshes = lhRef.beamPivot.children.filter(c => c.isMesh);
    assert.equal(beamMeshes.length, 2);
    for (const bm of beamMeshes) {
      assert.equal(bm.castShadow, false);
      assert.equal(bm.receiveShadow, false);
      assert.notEqual(bm.raycast, THREE.Mesh.prototype.raycast);
    }

    // 校验能被 staticWorldBatch 正常合批
    const batch = buildStaticWorldBatch([glbGroup]);
    assert.ok(batch.children.length >= 1, 'Blender 灯塔静态网格应可正常进入跨格静态合批');
    assert.ok(batch.userData.hiddenSources.length >= 8, '非发光建筑分桶网格应被合批合并');

    // 校验 disposeTileGroup 不会销毁共享 GLB 模板几何
    let disposedCount = 0;
    const sampleMesh = glbGroup.children.find(c => c.isMesh && c.geometry?.userData?.shared);
    assert.ok(sampleMesh);
    const origDispose = sampleMesh.geometry.dispose;
    sampleMesh.geometry.dispose = () => { disposedCount++; };
    disposeTileGroup(glbGroup);
    sampleMesh.geometry.dispose = origDispose;
    assert.equal(disposedCount, 0, '共享 GLB 几何体在销毁单个地块时绝不可被释放');
  } finally {
    globalThis.__SHIOOTO_GLB_DATA__ = prevInline;
    clearModelRegistryForTest();
  }
});

test('Demo 模式下 preloadModelAssets 跳过已锁定的第 3 章灯塔模型', async () => {
  clearModelRegistryForTest();
  let fetchCalled = 0;
  const origFetch = globalThis.fetch;
  try {
    setEditionOverrideForTest({ mode: 'demo', maxChapter: 1, lockedTools: ['onsen', 'shrine', 'lighthouse'] });
    globalThis.fetch = async () => {
      fetchCalled++;
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(0) };
    };
    const loaded = await preloadModelAssets(['lighthouse']);
    assert.deepEqual(loaded, []);
    assert.equal(fetchCalled, 0, 'Demo 版不应拉取锁定的灯塔 GLB');
  } finally {
    globalThis.fetch = origFetch;
    setEditionOverrideForTest(null);
    clearModelRegistryForTest();
  }
});
