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
  MODEL_ASSET_MANIFEST,
  registerModelBuffer,
  preloadInlineModels,
  preloadModelAssets,
  hasLoadedModelTemplate,
  clearModelRegistryForTest,
} = await import('../js/modelRegistry.js');
const {
  buildStationMesh,
  buildHouseMesh,
  resolveHouseModelId,
  buildOnsenMesh,
  buildShrineMesh,
  buildLighthouseMesh,
} = await import('../js/meshBuildings.js');
const { disposeTileGroup, applyWatercolorToon, mergeStaticGroupByMaterial, addCastShadow } = await import('../js/meshMaterials.js');
const { buildStaticWorldBatch, StaticWorldBatchManager } = await import('../js/staticWorldBatch.js');
const { setEditionOverrideForTest } = await import('../js/editionConfig.js');
const { TRAIN_SKIN_MAP } = await import('../js/constants.js');
const { createCarMesh, setCarAlpha } = await import('../js/trainModels.js');
const { WorldState } = await import('../js/worldState.js');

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
    // 校验探照光束锚点精确对齐 Blender BeaconOrigin，且灯塔自身不挂载动态 SpotLight（改由场景固定池接管，防止建造触发 5 秒重编译）
    assert.ok(Math.abs(lhRef.beamPivot.position.y - 1.166) < 0.03);
    let embeddedSpot = 0;
    glbGroup.traverse(o => { if (o.isSpotLight) embeddedSpot++; });
    assert.equal(embeddedSpot, 0, '灯塔地块网格不得内置动态 SpotLight，必须由固定池统一接管');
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

test('Demo 模式下 preloadModelAssets 跳过已锁定的第 3 章灯塔与第 2 章蒸汽机车模型', async () => {
  clearModelRegistryForTest();
  let fetchCalled = 0;
  const origFetch = globalThis.fetch;
  try {
    setEditionOverrideForTest({ mode: 'demo', maxChapter: 1, lockedTools: ['onsen', 'shrine', 'lighthouse'] });
    globalThis.fetch = async () => {
      fetchCalled++;
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(0) };
    };
    const loaded = await preloadModelAssets(['lighthouse', 'train_steam_loco']);
    assert.deepEqual(loaded, []);
    assert.equal(fetchCalled, 0, 'Demo 版不应拉取锁定的灯塔或蒸汽机车 GLB');
  } finally {
    globalThis.fetch = origFetch;
    setEditionOverrideForTest(null);
    clearModelRegistryForTest();
  }
});

test('P2 原创海滨电车与复古蒸汽机车 3 套 Blender GLB 满足尺寸/面数/锚点与全涂装契约', () => {
  clearModelRegistryForTest();
  const trainModels = [
    { id: 'train_tram_car', minTris: 1500, maxHeight: 0.54, expectAnchor: 'HeadlightOrigin' },
    { id: 'train_tram_single', minTris: 1800, maxHeight: 0.54, expectAnchor: 'HeadlightOrigin' },
    { id: 'train_steam_loco', minTris: 1500, maxHeight: 0.50, expectAnchor: 'SmokeOrigin' },
  ];

  const inlineMap = {};
  for (const spec of trainModels) {
    const glbPath = path.join(MODELS_DIR, `${spec.id}.glb`);
    assert.equal(fs.existsSync(glbPath), true, `缺少电车资产: ${spec.id}.glb`);
    const rawBuf = fs.readFileSync(glbPath);
    const ab = rawBuf.buffer.slice(rawBuf.byteOffset, rawBuf.byteOffset + rawBuf.byteLength);
    const tpl = extractGlbTemplate(ab);
    assert.ok(tpl.stats.triangleCount >= spec.minTris, `${spec.id} 面数偏低 (${tpl.stats.triangleCount})`);
    assert.ok(Math.abs(tpl.stats.bboxMin[0]) <= 0.20 && Math.abs(tpl.stats.bboxMax[0]) <= 0.20, `${spec.id} 车宽越界`);
    assert.ok(tpl.stats.bboxMin[1] >= -0.005, `${spec.id} 车轮底面不应低于轨顶`);
    assert.ok(tpl.stats.bboxMax[1] <= spec.maxHeight, `${spec.id} 车高超隧道净空 (${tpl.stats.bboxMax[1]})`);
    assert.ok(tpl.anchors[spec.expectAnchor], `${spec.id} 缺少锚点 ${spec.expectAnchor}`);
    inlineMap[spec.id] = rawBuf.toString('base64');
  }

  const prevInline = globalThis.__SHIOOTO_GLB_DATA__;
  try {
    globalThis.__SHIOOTO_GLB_DATA__ = inlineMap;
    const loaded = preloadInlineModels();
    assert.deepEqual(loaded.sort(), ['train_steam_loco', 'train_tram_car', 'train_tram_single']);

    // 1. 原创松绿双节电车（id 兼容 enoden，UI 名称已去江之电化）
    assert.equal(TRAIN_SKIN_MAP.enoden.name, '潮音松绿号');
    const tramLead = createCarMesh(TRAIN_SKIN_MAP.enoden, true, 0, { hasCab: true, dualCab: false });
    assert.equal(tramLead.shadowMeshes.length, 1, 'GLB 电车车身应合并为单一顶点色 Mesh');
    assert.equal(tramLead.frontEnd.zDir, 1, '车头灯组应记录朝向由场景固定聚光灯池统一驱动');
    let carSpot = 0;
    tramLead.group.traverse(o => { if (o.isSpotLight) carSpot++; });
    assert.equal(carSpot, 0, '单节车厢不得内置动态 SpotLight，防止换肤/加车重编译着色器');
    assert.equal(tramLead.rearEnd, null);
    const electricVerts = tramLead.shadowMeshes[0].geometry.attributes.position.count;
    assert.ok(electricVerts > 5000, '应使用 Blender 电车高精度拓扑');

    // 2. 单节双头海风樱花号（双端车灯）
    const sakuraCar = createCarMesh(TRAIN_SKIN_MAP.sakura, true, 1, { hasCab: true, dualCab: true });
    assert.ok(sakuraCar.frontEnd && sakuraCar.rearEnd, '单节双头车应挂载前后两端车灯');
    setCarAlpha(sakuraCar, 0.45);
    assert.equal(sakuraCar.fadeMats.every(m => m.transparent && Math.abs(m.opacity - 0.45) < 1e-6), true);
    assert.equal(sakuraCar.shadowMeshes[0].castShadow, false);
    setCarAlpha(sakuraCar, 1.0);
    assert.equal(sakuraCar.shadowMeshes[0].castShadow, true);

    // 3. 夕阳复古蒸汽：前节为小蒸机，后节为去受电弓客厢且车灯按客厢高度对齐
    const steamLoco = createCarMesh(TRAIN_SKIN_MAP.steam, true, 2, { hasCab: true, dualCab: false });
    const steamCoach = createCarMesh(TRAIN_SKIN_MAP.steam, false, 2, { hasCab: true, dualCab: false });
    const coachVerts = steamCoach.shadowMeshes[0].geometry.attributes.position.count;
    assert.ok(coachVerts < electricVerts, '蒸汽后节客厢应自动剔除 Pantograph 受电弓');
    const steamHeadSphere = steamLoco.group.children.find(c => c.isMesh && c.material === steamLoco.frontEnd.headlightMat);
    const coachHeadSphere = steamCoach.group.children.find(c => c.isMesh && c.material === steamCoach.frontEnd.headlightMat);
    assert.ok(Math.abs(steamHeadSphere.position.y - 0.25) < 1e-4, '蒸汽机车头灯高度应为 0.25');
    assert.ok(Math.abs(coachHeadSphere.position.y - 0.17) < 1e-4, '蒸汽客厢头灯高度应为 0.17');

    // 4. 银河夜行电车：双节涂装顶点色应与松绿不同
    const starryCar = createCarMesh(TRAIN_SKIN_MAP.starry, true, 3, { hasCab: true, dualCab: false });
    const cGreen = tramLead.shadowMeshes[0].geometry.attributes.color.array;
    const cStarry = starryCar.shadowMeshes[0].geometry.attributes.color.array;
    let diffFound = false;
    for (let i = 0; i < Math.min(cGreen.length, cStarry.length); i++) {
      if (Math.abs(cGreen[i] - cStarry[i]) > 0.05) { diffFound = true; break; }
    }
    assert.equal(diffFound, true, '不同皮肤应动态染色到 Blender GLB 顶点色');
  } finally {
    globalThis.__SHIOOTO_GLB_DATA__ = prevInline;
    clearModelRegistryForTest();
  }
});

test('mergeStaticGroupByMaterial 合并同材质共享 GLB 几何时绝不误释放 userData.shared', () => {
  const sharedGeo = new THREE.BoxGeometry(0.2, 0.2, 0.2);
  sharedGeo.userData.shared = true;
  let disposed = 0;
  const origDispose = sharedGeo.dispose;
  sharedGeo.dispose = () => { disposed++; };

  const mat = new THREE.MeshLambertMaterial({ color: 0xdddddd });
  const grp = new THREE.Group();
  const m1 = new THREE.Mesh(sharedGeo, mat);
  const m2 = new THREE.Mesh(sharedGeo, mat);
  m2.position.x = 0.3;
  grp.add(m1, m2);

  mergeStaticGroupByMaterial(grp, { gx: 1, gz: 1 });
  sharedGeo.dispose = origDispose;
  assert.equal(disposed, 0, '共享几何体在单格合批后不得被 dispose');
  sharedGeo.dispose();
  mat.dispose();
});

test('P1 四套町屋变体与两套海边小件 GLB 严格满足面数红线、_NoCast 阴影剔除与 40 栋合批预算', () => {
  clearModelRegistryForTest();
  const houseIds = ['house_machiya_2f', 'house_cafe', 'house_fishshop', 'house_bookstore'];
  const propIds = ['prop_coastal_bench', 'prop_fishing_boat'];
  const inlineMap = {};

  for (const id of [...houseIds, ...propIds]) {
    const glbPath = path.join(MODELS_DIR, `${id}.glb`);
    assert.equal(fs.existsSync(glbPath), true, `缺少 P1 资产: ${id}.glb`);
    const rawBuf = fs.readFileSync(glbPath);
    const ab = rawBuf.buffer.slice(rawBuf.byteOffset, rawBuf.byteOffset + rawBuf.byteLength);
    const tpl = extractGlbTemplate(ab);
    const isHouse = id.startsWith('house_');
    assert.ok(
      tpl.stats.triangleCount <= (isHouse ? 950 : 320),
      `${id} 总面数超预算 (${tpl.stats.triangleCount})`
    );
    assert.ok(tpl.stats.bboxMin[1] >= -0.005, `${id} 底面不应穿地`);
    if (isHouse) {
      assert.ok(tpl.anchors.CatOrigin, `${id} 缺少 CatOrigin 屋脊猫锚点`);
      assert.ok(
        tpl.meshes.some(m => m.name.includes('_NoCast')),
        `${id} 必须拆分 _NoCast 细件以控制阴影开销`
      );
    }
    inlineMap[id] = rawBuf.toString('base64');
  }

  const prevInline = globalThis.__SHIOOTO_GLB_DATA__;
  try {
    globalThis.__SHIOOTO_GLB_DATA__ = inlineMap;
    const loaded = preloadInlineModels();
    assert.equal(loaded.length, 6);

    assert.equal(resolveHouseModelId({ floors: 2, variant: 0 }), 'house_machiya_2f');
    assert.equal(resolveHouseModelId({ floors: 1, variant: 0 }), 'house_cafe');
    assert.equal(resolveHouseModelId({ floors: 1, variant: 1 }), 'house_fishshop');
    assert.equal(resolveHouseModelId({ floors: 1, variant: 2 }), 'house_bookstore');

    const assets = createMockAssets();
    const state = new WorldState();
    const dynamicRefs = { cats: [] };
    const tileGroups = new Array(18 * 18).fill(null);

    // 40 栋混搭町屋压力验证：校验每栋阴影面 <= 200，总阴影面 < 6,000，静态合批零误差
    let placed = 0;
    for (let z = 3; z < 15 && placed < 40; z++) {
      for (let x = 3; x < 15 && placed < 40; x++) {
        const floors = placed % 4 === 0 ? 2 : 1;
        const variant = placed % 3;
        const b = { type: 'house', color: 'slate', floors, variant };
        const roofMat = assets.getPaletteRoofMat('slate');
        const g = new THREE.Group();
        g.position.set(x - 8.5, 0, z - 8.5);
        buildHouseMesh(state, x, z, b, g, roofMat, assets, dynamicRefs, 1, null);
        addCastShadow(g);
        mergeStaticGroupByMaterial(g, { gx: x, gz: z });

        let castTris = 0;
        let hasDynamicRoof = false;
        g.traverse(o => {
          if (o.isMesh && o.geometry) {
            const t = o.geometry.index ? o.geometry.index.count / 3 : o.geometry.attributes.position.count / 3;
            if (o.castShadow) castTris += t;
            if (o.material === roofMat) hasDynamicRoof = true;
          }
        });
        assert.ok(castTris <= 200, `第 ${placed} 栋 (${resolveHouseModelId(b)}) 阴影面超红线: ${castTris}`);
        assert.equal(hasDynamicRoof, true, '町屋主屋顶应正确绑定动态调色板 roofMat');
        tileGroups[z * 18 + x] = g;
        placed++;
      }
    }

    const mgr = new StaticWorldBatchManager(18);
    mgr.rebuildAll(tileGroups);
    let totalShadowTris = 0;
    let totalRenderTris = 0;
    for (const m of mgr.renderGroup.children) {
      const tris = m.geometry.attributes.position.count / 3;
      totalRenderTris += tris;
      if (m.castShadow) totalShadowTris += tris;
    }
    assert.ok(totalShadowTris <= 6000, `40 栋 Blender 町屋总阴影面应 <= 6000 (实测 ${totalShadowTris})`);
    assert.ok(totalRenderTris <= 34000, `40 栋 Blender 町屋总渲染面应 <= 34000 (实测 ${totalRenderTris})`);
    assert.ok(mgr.getStats().renderDrawCalls <= 20, `40 栋混搭町屋静态合批 Draw Call 应 <= 20 (实测 ${mgr.getStats().renderDrawCalls})`);
    assert.ok(Number.isFinite(mgr.getStats().lastRebuildMs) && mgr.getStats().lastRebuildMs >= 0);
    mgr.dispose();
  } finally {
    globalThis.__SHIOOTO_GLB_DATA__ = prevInline;
    clearModelRegistryForTest();
  }
});

test('P1 新增 3 套微缩装饰小件 GLB（邮筒/小钓台/山道石地藏）满足全 _NoCast 零阴影面与低模预算', () => {
  const newPropSpecs = [
    { id: 'prop_corner_postbox', maxTris: 260, minTris: 48 },
    { id: 'prop_fishing_pier', maxTris: 280, minTris: 56 },
    { id: 'prop_hillside_jizo', maxTris: 260, minTris: 48 },
  ];

  for (const spec of newPropSpecs) {
    assert.ok(MODEL_ASSET_MANIFEST[spec.id], `MODEL_ASSET_MANIFEST 缺少 ${spec.id}`);
    assert.equal(Boolean(MODEL_ASSET_MANIFEST[spec.id].demoLocked), false, `${spec.id} 应在 Ch1/Demo 同样开放`);

    const glbPath = path.join(MODELS_DIR, `${spec.id}.glb`);
    assert.ok(fs.existsSync(glbPath), `缺少资产文件 ${glbPath}`);
    const raw = fs.readFileSync(glbPath);
    assert.ok(raw.byteLength <= 45 * 1024, `${spec.id}.glb 体积过大: ${raw.byteLength} bytes (应 <= 45 KB)`);
    const ab = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
    const tpl = extractGlbTemplate(ab);

    assert.ok(
      tpl.stats.triangleCount >= spec.minTris && tpl.stats.triangleCount <= spec.maxTris,
      `${spec.id} 面数超预算: ${tpl.stats.triangleCount} (预期 ${spec.minTris}..${spec.maxTris})`
    );
    assert.ok(tpl.meshes.length >= 2, `${spec.id} 应至少包含 2 个水彩材质桶`);

    for (const item of tpl.meshes) {
      assert.ok(
        item.name.includes('_NoCast'),
        `${spec.id}/${item.name} 必须标记 _NoCast 以保证 0 额外阴影面`
      );
      assert.equal(item.geometry.userData.shared, true);
      assert.ok(normalizeShiootoMaterialKey(item.materialName).length > 0);
    }
  }
});
