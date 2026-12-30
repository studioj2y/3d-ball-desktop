import * as THREE from 'three';
import {
  LEVEL_H,
  WATER_Y,
  RAIL_Y,
  DIR_N,
  DIR_E,
  DIR_S,
  DIR_W,
  DIRS,
  DIR_INFO,
} from './constants.js';
import {
  gridToWorld,
  maskToDirs,
  getVisualSegments,
  sampleTileSegment,
  isSeaBridge,
  isTunnelTile,
  isCrossingTile,
  isSwitchTile,
  isInsideBottle,
} from './railGraph.js';
import {
  addCastShadow,
  mergeStaticGroupByMaterial,
} from './meshMaterials.js';
import { buildBuildingPart } from './meshBuildings.js';
import { buildNaturePart } from './meshNature.js';
import { instantiateModelIntoGroup } from './modelRegistry.js';

export {
  WC_TONE_PROFILES,
  resolveMaterialToneProfile,
  computeBakedFoliageVertexColor,
  applyWatercolorToon,
  buildShaderPrewarmSignature,
  createVolumetricBeamMaterial,
  SceneAssets,
  _getStaticFlatMat,
  addCastShadow,
  addContactShadow,
  mergeStaticGroupByMaterial,
  _mbMergeToVertexColoredMesh,
  disposeTileGroup,
} from './meshMaterials.js';
export {
  STATIC_BATCH_CHUNK_SIZE,
  getChunkKeyForTile,
  StaticWorldBatchManager,
  buildStaticWorldBatch,
  disposeStaticWorldBatch,
} from './staticWorldBatch.js';
export {
  createPlaqueTexture,
  createDioramaBase,
} from './meshDioramaBase.js';
export {
  buildBuildingPart,
  buildGabledJapaneseRoof,
  buildFramedWindow,
  buildSlidingWoodDoor,
  buildStationMesh,
  buildHouseMesh,
  buildOnsenMesh,
  buildShrineMesh,
  buildLighthouseMesh,
} from './meshBuildings.js';
export { buildNaturePart } from './meshNature.js';

/**
 * 根据世界状态生成单个格子 3D 组合体，同时注册动态动画引用
 */
export function buildTileGroup(state, gx, gz, assets, dynamicRefs, opts = {}) {
  const tile = state.getTile(gx, gz);
  const group = new THREE.Group();
  const { wx, wz } = gridToWorld(gx, gz);
  group.position.set(wx, 0, wz);
  group.userData = { gx, gz };

  if (!tile || !isInsideBottle(gx, gz)) return group;

  const isTunnel = isTunnelTile(tile);

  const sceneContext = opts?.sceneContext || null;

  // 1. 地形与海岸白浪
  buildTerrainPart(state, gx, gz, tile, isTunnel, group, assets);

  // 2. 铁轨 / 海上栈桥 / 隧道拱门 / 道岔扳手 / 道口踏切
  if (tile.trackMask > 0) {
    buildTrackPart(state, gx, gz, tile, isTunnel, group, assets, dynamicRefs);
  }

  // 3. 石板路 / 朱红太鼓水桥 / 爬坡石阶（含夏日祭灯笼与樱花参道石灯）
  if (tile.road) {
    buildRoadPart(state, gx, gz, tile, group, assets, sceneContext);
  }

  // 4 & 5. 建筑与自然植被（如果启用立体书折页铰链，则挂在以地表为轴心的 popPivot 下）
  const hasStandup = Boolean(tile.building || tile.nature);
  if (hasStandup && opts?.popHinge) {
    const topY = tile.level === 0 ? WATER_Y : tile.level * LEVEL_H;
    const popPivot = new THREE.Group();
    popPivot.position.set(0, topY, 0);
    popPivot.userData.noMerge = true;

    const popContent = new THREE.Group();
    popContent.position.set(0, -topY, 0);
    popPivot.add(popContent);

    if (tile.building) buildBuildingPart(state, gx, gz, tile, popContent, assets, dynamicRefs, sceneContext);
    if (tile.nature) buildNaturePart(gx, gz, tile, popContent, assets, dynamicRefs);

    addCastShadow(popContent);
    mergeStaticGroupByMaterial(popContent, { gx, gz });
    group.add(popPivot);
    group.userData.popPivot = popPivot;
  } else {
    if (tile.building) buildBuildingPart(state, gx, gz, tile, group, assets, dynamicRefs, sceneContext);
    if (tile.nature) buildNaturePart(gx, gz, tile, group, assets, dynamicRefs);
  }

  addCastShadow(group);
  mergeStaticGroupByMaterial(group, { gx, gz });
  return group;
}

const _MB_FLOWER_MAT_KEYS = [
  'meadowFlowerCream',
  'meadowFlowerGold',
  'meadowFlowerPink',
  'meadowFlowerCream',
  'meadowFlowerSky',
];

function _mbScatterMeadowFlowers(gx, gz, tile, topY, group, assets) {
  if (!tile || tile.level < 1 || tile.building || tile.road || tile.trackMask || tile.nature) return;
  const fHash = ((gx * 73 + gz * 151 + tile.level * 37) % 100 + 100) % 100;
  if (fHash >= 38) return;

  // 1. 贴地蕨类/草簇破形（薄扁斜向叶片，自动进入 foliage 静态合批，零额外 Draw Call）
  if (fHash < 24) {
    const bladeGeo = assets.geo('meadow_fern_blade', () => {
      const g = new THREE.BoxGeometry(0.028, 0.008, 0.115);
      g.translate(0, 0.004, 0.048);
      return g;
    });
    const fernMat = assets.mat('meadowFern');
    const tuftCount = fHash < 9 ? 2 : 1;
    for (let t = 0; t < tuftCount; t++) {
      const fx = (((gx * 47 + gz * 83 + t * 61) % 74) / 100) - 0.37;
      const fz = (((gx * 89 + gz * 29 + t * 53) % 74) / 100) - 0.37;
      const baseYaw = ((gx * 19 + gz * 41 + t * 37) % 12) * (Math.PI / 6);
      const bladeScale = 0.85 + ((fHash + t * 5) % 4) * 0.12;
      for (let b = 0; b < 3; b++) {
        const blade = new THREE.Mesh(bladeGeo, fernMat);
        blade.position.set(fx, topY + 0.006, fz);
        blade.rotation.set(-0.24 - (b % 2) * 0.08, baseYaw + b * ((Math.PI * 2) / 3) + 0.18 * t, 0);
        blade.scale.set(bladeScale, 1.0, bladeScale);
        blade.userData = { noCastShadow: true, interactType: 'terrain', gx, gz };
        group.add(blade);
      }
    }
  }

  // 2. 高明度低饱和乳白/浅金为主的零星野花，夹杂海岸粉与天蓝点缀
  if (fHash >= 8) {
    const dotGeo = assets.geo('meadow_dot', () => new THREE.SphereGeometry(0.025, 5, 4));
    const count = 2 + (fHash % 3);
    for (let i = 0; i < count; i++) {
      const sx = (((gx * 31 + gz * 97 + i * 53) % 76) / 100) - 0.38;
      const sz = (((gx * 67 + gz * 43 + i * 89) % 76) / 100) - 0.38;
      const matKey = _MB_FLOWER_MAT_KEYS[(fHash + i * 2) % _MB_FLOWER_MAT_KEYS.length];
      const sc = 0.88 + ((fHash + i * 7) % 4) * 0.12;
      const dot = new THREE.Mesh(dotGeo, assets.mat(matKey));
      dot.position.set(sx, topY + 0.011 + (i % 2) * 0.004, sz);
      dot.scale.set(1.18 * sc, 0.52 * sc, 1.18 * sc);
      dot.userData = { noCastShadow: true, interactType: 'terrain', gx, gz };
      group.add(dot);
    }
  }
}

function _mbAddCliffFootAo(state, gx, gz, lv, topY, group, assets) {
  const aoMat = assets.mat('edgeAo');
  if (!aoMat) return;
  const aoGeo = assets.geo('cliff_ao_strip', () => {
    const g = new THREE.PlaneGeometry(1.0, 0.36);
    g.rotateX(-Math.PI / 2);
    return g;
  });
  for (const dir of DIRS) {
    const info = DIR_INFO[dir];
    const nb = state.getTile(gx + info.dx, gz + info.dz);
    if (!nb || nb.level <= lv) continue;
    const strip = new THREE.Mesh(aoGeo, aoMat);
    strip.position.set(info.dx * 0.32, topY + 0.006, info.dz * 0.32);
    if (dir === DIR_S) strip.rotation.y = Math.PI;
    else if (dir === DIR_E) strip.rotation.y = -Math.PI / 2;
    else if (dir === DIR_W) strip.rotation.y = Math.PI / 2;
    strip.userData = { noCastShadow: true };
    strip.raycast = () => {};
    group.add(strip);
  }
}

function _mbCoastalRand(gx, gz, salt) {
  let n = (Math.imul(gx + 37, 374761393) ^ Math.imul(gz + 91, 668265263) ^ Math.imul(salt + 17, 2246822519)) >>> 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function _mbBuildTetrapodGeometry() {
  const parts = [];
  const hubBase = new THREE.DodecahedronGeometry(0.048, 0);
  const hub = hubBase.index ? hubBase.toNonIndexed() : hubBase;
  hub.computeVertexNormals();
  parts.push(hub);
  if (hubBase !== hub) hubBase.dispose();

  const legDirs = [
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(0.9428, -0.3333, 0).normalize(),
    new THREE.Vector3(-0.4714, -0.3333, 0.8165).normalize(),
    new THREE.Vector3(-0.4714, -0.3333, -0.8165).normalize(),
  ];
  const up = new THREE.Vector3(0, 1, 0);
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3(1, 1, 1);
  const p = new THREE.Vector3();
  const m4 = new THREE.Matrix4();

  for (const dir of legDirs) {
    const rawLeg = new THREE.CylinderGeometry(0.025, 0.044, 0.135, 6);
    const leg = rawLeg.index ? rawLeg.toNonIndexed() : rawLeg;
    if (rawLeg !== leg) rawLeg.dispose();
    q.setFromUnitVectors(up, dir);
    p.copy(dir).multiplyScalar(0.062);
    m4.compose(p, q, s);
    leg.applyMatrix4(m4);
    leg.computeVertexNormals();
    parts.push(leg);
  }

  let totalVerts = 0;
  for (const g of parts) totalVerts += g.attributes.position.count;
  const posArr = new Float32Array(totalVerts * 3);
  const normArr = new Float32Array(totalVerts * 3);
  let off = 0;
  for (const g of parts) {
    const cnt = g.attributes.position.count;
    posArr.set(g.attributes.position.array.subarray(0, cnt * 3), off * 3);
    normArr.set(g.attributes.normal.array.subarray(0, cnt * 3), off * 3);
    off += cnt;
    g.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
  merged.computeBoundingSphere();
  return merged;
}

function _mbAddCoastalShoreDecor(state, gx, gz, landDirs, group, assets) {
  if (!landDirs || landDirs.length === 0) return;
  // 仅约 1/3 的近岸海面地块生出礁石或防波堤，留足舒朗水面白空间
  const rSpawn = _mbCoastalRand(gx, gz, 1);
  if (rSpawn >= 0.34) return;

  const dir = landDirs[Math.floor(_mbCoastalRand(gx, gz, 2) * landDirs.length)];
  const info = DIR_INFO[dir];
  const nb = state.getTile(gx + info.dx, gz + info.dz);
  const tx = -info.dz;
  const tz = info.dx;
  const rType = _mbCoastalRand(gx, gz, 3);

  // 分支 0（约 15% 且紧邻 1 级平缓海岸）：系泊和风木质小渔船（静态合批 + 仅船壳 66 阴影面）
  if (nb && nb.level === 1 && !state.getTile(gx, gz)?.road && rType >= 0.50 && rType < 0.65) {
    const boatGrp = new THREE.Group();
    const boatRes = instantiateModelIntoGroup('prop_fishing_boat', boatGrp, assets, {
      interactType: '',
      disableRaycast: true,
    });
    if (boatRes.ok) {
      const shoreOff = 0.14 + _mbCoastalRand(gx, gz, 31) * 0.14;
      const tOff = (_mbCoastalRand(gx, gz, 32) - 0.5) * 0.24;
      boatGrp.position.set(info.dx * shoreOff + tx * tOff, WATER_Y + 0.004, info.dz * shoreOff + tz * tOff);
      const baseYaw = dir === DIR_S ? Math.PI * 0.5 : (dir === DIR_N ? -Math.PI * 0.5 : (dir === DIR_E ? 0 : Math.PI));
      boatGrp.rotation.y = baseYaw + (_mbCoastalRand(gx, gz, 33) - 0.5) * 0.52;
      group.add(boatGrp);
      return;
    }
  }

  // 分支 0B（约 10% 且紧邻 1 级平缓海岸）：临海木质小钓台（全 _NoCast 零阴影面）
  if (nb && nb.level === 1 && !state.getTile(gx, gz)?.road && rType >= 0.39 && rType < 0.49) {
    const pierGrp = new THREE.Group();
    const pierRes = instantiateModelIntoGroup('prop_fishing_pier', pierGrp, assets, {
      interactType: '',
      disableRaycast: true,
    });
    if (pierRes.ok) {
      pierGrp.position.set(info.dx * 0.30, WATER_Y + 0.004, info.dz * 0.30);
      // 栈板沿局部 +Z/-Z 延伸，朝向远离岸边海面伸出
      pierGrp.rotation.y = dir === DIR_S ? Math.PI : (dir === DIR_N ? 0 : (dir === DIR_E ? -Math.PI * 0.5 : Math.PI * 0.5));
      group.add(pierGrp);
      return;
    }
  }

  // 分支 A（约 50%）：随机分布位置与随机大小的海蚀礁石
  if (rType < 0.65) {
    const rockGeo = assets.geo('sea_rock_poly', () => new THREE.DodecahedronGeometry(0.14, 0));
    const shore = 0.06 + _mbCoastalRand(gx, gz, 4) * 0.36;
    const tOff = (_mbCoastalRand(gx, gz, 5) - 0.5) * 0.72;
    const sizeBase = 0.55 + _mbCoastalRand(gx, gz, 6) * 1.10;
    const sx = sizeBase * (0.75 + _mbCoastalRand(gx, gz, 7) * 0.55);
    const sy = sizeBase * (0.45 + _mbCoastalRand(gx, gz, 8) * 0.75);
    const sz = sizeBase * (0.75 + _mbCoastalRand(gx, gz, 9) * 0.55);

    const main = new THREE.Mesh(
      rockGeo,
      assets.mat(_mbCoastalRand(gx, gz, 13) < 0.30 ? 'seaRockDark' : 'seaRock')
    );
    main.position.set(info.dx * shore + tx * tOff, WATER_Y + 0.012 + sy * 0.032, info.dz * shore + tz * tOff);
    main.scale.set(sx, sy, sz);
    main.rotation.set(
      _mbCoastalRand(gx, gz, 14) * Math.PI,
      _mbCoastalRand(gx, gz, 15) * Math.PI * 2,
      _mbCoastalRand(gx, gz, 16) * Math.PI
    );
    main.raycast = () => {};
    group.add(main);

    if (sy > 0.72 && _mbCoastalRand(gx, gz, 11) < 0.45) {
      const moss = new THREE.Mesh(rockGeo, assets.mat('seaMoss'));
      moss.position.set(info.dx * shore + tx * tOff, WATER_Y + 0.032 + sy * 0.072, info.dz * shore + tz * tOff);
      moss.scale.set(sx * 0.56, sy * 0.24, sz * 0.54);
      moss.rotation.copy(main.rotation);
      moss.userData = { noCastShadow: true };
      moss.raycast = () => {};
      group.add(moss);
    }

    const extraCount = Math.floor(_mbCoastalRand(gx, gz, 10) * 3); // 0 ~ 2 颗伴生礁石
    for (let k = 0; k < extraCount; k++) {
      const eShore = Math.max(0.02, Math.min(0.42, shore + (_mbCoastalRand(gx, gz, 20 + k * 7) - 0.5) * 0.32));
      const eTOff = Math.max(-0.42, Math.min(0.42, tOff + (_mbCoastalRand(gx, gz, 21 + k * 7) - 0.5) * 0.48));
      const eScale = 0.32 + _mbCoastalRand(gx, gz, 22 + k * 7) * 0.56;
      const eSy = eScale * (0.50 + _mbCoastalRand(gx, gz, 23 + k * 7) * 0.60);
      const sub = new THREE.Mesh(
        rockGeo,
        assets.mat(_mbCoastalRand(gx, gz, 24 + k * 7) < 0.6 ? 'seaRockDark' : 'seaRock')
      );
      sub.position.set(info.dx * eShore + tx * eTOff, WATER_Y + 0.006 + eSy * 0.024, info.dz * eShore + tz * eTOff);
      sub.scale.set(
        eScale * (0.78 + _mbCoastalRand(gx, gz, 25 + k * 7) * 0.48),
        eSy,
        eScale * (0.78 + _mbCoastalRand(gx, gz, 26 + k * 7) * 0.48)
      );
      sub.rotation.set(
        _mbCoastalRand(gx, gz, 27 + k * 7) * Math.PI,
        _mbCoastalRand(gx, gz, 28 + k * 7) * Math.PI * 2,
        _mbCoastalRand(gx, gz, 29 + k * 7) * Math.PI
      );
      sub.userData = { noCastShadow: true };
      sub.raycast = () => {};
      group.add(sub);
    }
    return;
  }

  // 分支 B（35%）：防波堤消波块（固定三个一组贴紧海岸边缘互锁排布）
  if (!nb || nb.level < 1) return;
  const tetraGeo = assets.geo('breakwater_tetrapod', _mbBuildTetrapodGeometry);
  const tAnchor = (_mbCoastalRand(gx, gz, 12) - 0.5) * 0.34;
  const units = [
    {
      shore: 0.40 + _mbCoastalRand(gx, gz, 40) * 0.03,
      t: tAnchor - 0.145,
      y: WATER_Y + 0.068,
      scale: 0.94 + _mbCoastalRand(gx, gz, 41) * 0.16,
      mat: 'tetrapodConcrete',
      salt: 50,
    },
    {
      shore: 0.39 + _mbCoastalRand(gx, gz, 42) * 0.03,
      t: tAnchor + 0.145,
      y: WATER_Y + 0.064,
      scale: 0.92 + _mbCoastalRand(gx, gz, 43) * 0.16,
      mat: 'tetrapodConcreteDark',
      salt: 60,
    },
    {
      shore: 0.27 + _mbCoastalRand(gx, gz, 44) * 0.04,
      t: tAnchor + (_mbCoastalRand(gx, gz, 45) - 0.5) * 0.08,
      y: WATER_Y + 0.056,
      scale: 0.96 + _mbCoastalRand(gx, gz, 46) * 0.18,
      mat: 'tetrapodConcrete',
      salt: 70,
    },
  ];
  for (let u = 0; u < units.length; u++) {
    const spec = units[u];
    const tetra = new THREE.Mesh(tetraGeo, assets.mat(spec.mat));
    tetra.position.set(info.dx * spec.shore + tx * spec.t, spec.y, info.dz * spec.shore + tz * spec.t);
    tetra.scale.setScalar(spec.scale);
    tetra.rotation.set(
      (_mbCoastalRand(gx, gz, spec.salt + 1) - 0.5) * 0.44,
      _mbCoastalRand(gx, gz, spec.salt + 2) * Math.PI * 2,
      (_mbCoastalRand(gx, gz, spec.salt + 3) - 0.5) * 0.44
    );
    if (u === 2) tetra.userData = { noCastShadow: true };
    tetra.raycast = () => {};
    group.add(tetra);
  }
}

function buildTerrainPart(state, gx, gz, tile, isTunnel, group, assets) {
  const lv = tile.level;
  if (lv === 0) {
    // 碧海边缘若相邻陆地，则生出柔和白浪泡沫边，并点缀自然海岸礁石与木系泊桩
    const landDirs = [];
    for (const dir of DIRS) {
      const info = DIR_INFO[dir];
      const nb = state.getTile(gx + info.dx, gz + info.dz);
      if (nb && nb.level >= 1) {
        landDirs.push(dir);
        const foam = new THREE.Mesh(
          assets.geo('foam_edge', () => new THREE.BoxGeometry(0.92, 0.03, 0.14)),
          assets.mat('foam')
        );
        foam.position.set(info.dx * 0.43, WATER_Y + 0.012, info.dz * 0.43);
        foam.userData.noCastShadow = true;
        if (dir === DIR_E || dir === DIR_W) foam.rotation.y = Math.PI / 2;
        group.add(foam);
      }
    }
    if (landDirs.length > 0 && !tile.trackMask && !tile.building && isInsideBottle(gx, gz)) {
      _mbAddCoastalShoreDecor(state, gx, gz, landDirs, group, assets);
    }
    return;
  }

  const topY = lv * LEVEL_H;
  // 检测是否紧邻水面，添一层细腻沙滩护岸与柔化草坪缘口
  const touchesSea = DIRS.some(d => {
    const info = DIR_INFO[d];
    const nb = state.getTile(gx + info.dx, gz + info.dz);
    return !nb || nb.level === 0;
  });

  if (lv === 1) {
    if (touchesSea) {
      const beach = new THREE.Mesh(
        assets.geo('lv1_beach', () => new THREE.BoxGeometry(1.0, 0.34, 1.0)),
        assets.mat('sand')
      );
      beach.position.y = 0.17;
      beach.userData = { interactType: 'terrain', gx, gz, noCastShadow: true };
      group.add(beach);

      const grass = new THREE.Mesh(
        assets.geo('lv1_grass_coast', () => new THREE.BoxGeometry(1.0, 0.22, 1.0)),
        assets.mat('grass1')
      );
      grass.position.y = 0.34 + 0.11;
      grass.userData = { interactType: 'terrain', gx, gz, noCastShadow: true };
      group.add(grass);

      // 岸线微收边：柔化海陆90°直角硬边界（仅向瓶内水面伸展，绝不越过浮空岛外框）
      const lipGeo = assets.geo('coast_grass_lip', () => new THREE.BoxGeometry(0.96, 0.068, 0.095));
      const stepGeo = assets.geo('coast_sand_step', () => new THREE.BoxGeometry(0.92, 0.11, 0.14));
      for (const dir of DIRS) {
        const info = DIR_INFO[dir];
        const nx = gx + info.dx;
        const nz = gz + info.dz;
        const nb = state.getTile(nx, nz);
        if (nb && nb.level === 0 && isInsideBottle(nx, nz)) {
          const lip = new THREE.Mesh(lipGeo, assets.mat('grass1'));
          lip.position.set(info.dx * 0.495, topY - 0.036, info.dz * 0.495);
          if (dir === DIR_E || dir === DIR_W) lip.rotation.y = Math.PI / 2;
          lip.userData = { noCastShadow: true };
          lip.raycast = () => {};
          group.add(lip);

          if (!nb.trackMask) {
            const step = new THREE.Mesh(stepGeo, assets.mat('sand'));
            step.position.set(info.dx * 0.51, WATER_Y + 0.015, info.dz * 0.51);
            if (dir === DIR_E || dir === DIR_W) step.rotation.y = Math.PI / 2;
            step.userData = { noCastShadow: true };
            step.raycast = () => {};
            group.add(step);
          }
        }
      }
    } else {
      const body = new THREE.Mesh(
        assets.geo('lv1_grass_full', () => new THREE.BoxGeometry(1.0, LEVEL_H, 1.0)),
        assets.mat('grass1')
      );
      body.position.y = topY * 0.5;
      body.userData = { interactType: 'terrain', gx, gz, noCastShadow: true };
      group.add(body);
    }
    _mbAddCliffFootAo(state, gx, gz, lv, topY, group, assets);
    _mbScatterMeadowFlowers(gx, gz, tile, topY, group, assets);
    return;
  }

  // lv >= 2 的高丘：如果不铺轨则是实心山体；如果铺轨则中空挖出真正能通行小电车的山腹隧道！
  if (!isTunnel) {
    const stoneH = topY - 0.16;
    const baseStone = new THREE.Mesh(
      assets.geo(`hill_stone_${lv}`, () => new THREE.BoxGeometry(1.0, stoneH, 1.0)),
      assets.mat('stone')
    );
    baseStone.position.y = stoneH * 0.5;
    baseStone.userData = { interactType: 'terrain', gx, gz };
    group.add(baseStone);

    const grassTop = new THREE.Mesh(
      assets.geo('hill_grass_cap', () => new THREE.BoxGeometry(1.0, 0.17, 1.0)),
      lv === 3 ? assets.mat('grass3') : assets.mat('grass2')
    );
    grassTop.position.y = topY - 0.08;
    grassTop.userData = { interactType: 'terrain', gx, gz };
    group.add(grassTop);
    _mbAddCliffFootAo(state, gx, gz, lv, topY + 0.005, group, assets);
    _mbScatterMeadowFlowers(gx, gz, tile, topY + 0.004, group, assets);
  } else {
    // 隧道山体：轨道以下做实心地基，内部砌暖暗砖衬壁与穹顶肋，顶部盖草丘
    const baseH = LEVEL_H - 0.02;
    const base = new THREE.Mesh(
      assets.geo('tun_base', () => new THREE.BoxGeometry(1.0, baseH, 1.0)),
      assets.mat('stone')
    );
    base.position.y = baseH * 0.5;
    group.add(base);

    const boreTopY = RAIL_Y + 0.46;
    const roofThick = topY - boreTopY;
    const roofY = boreTopY + roofThick * 0.5;
    if (roofThick > 0.14) {
      const capH = Math.max(0.06, roofThick - 0.12);
      const capStone = new THREE.Mesh(
        assets.geo(`tun_cap_stone_${lv}`, () => new THREE.BoxGeometry(1.0, capH, 1.0)),
        assets.mat('stone')
      );
      capStone.position.y = roofY - 0.03;
      group.add(capStone);
    }
    const capGrassH = roofThick > 0.14 ? 0.16 : 0.07;
    const capGrass = new THREE.Mesh(
      assets.geo(`tun_cap_grass_${capGrassH}`, () => new THREE.BoxGeometry(1.0, capGrassH, 1.0)),
      lv === 3 ? assets.mat('grass3') : assets.mat('grass2')
    );
    capGrass.position.y = roofThick > 0.14 ? (topY - capGrassH * 0.5 + 0.015) : (topY - 0.01);
    group.add(capGrass);

    // 隧道内顶深色衬板（保证车头钻入山腹时抬头看不到草面或天空漏缝）
    const ceilLiner = new THREE.Mesh(
      assets.geo('tun_ceil', () => new THREE.BoxGeometry(0.96, 0.04, 0.96)),
      assets.mat('tunnelDark')
    );
    ceilLiner.position.y = boreTopY - 0.02;
    ceilLiner.userData.noCastShadow = true;
    group.add(ceilLiner);

    const mask = tile.trackMask;
    const pillarH = boreTopY - baseH + 0.02;
    const pillarY = baseH + pillarH * 0.5;
    // 四个角立柱永远存在，保证斜角与弯道封闭不穿空
    const cornerGeo = assets.geo('tun_corner', () => new THREE.BoxGeometry(0.24, pillarH, 0.24));
    for (const [cx, cz] of [[-0.38, -0.38], [0.38, -0.38], [-0.38, 0.38], [0.38, 0.38]]) {
      const p = new THREE.Mesh(cornerGeo, assets.mat('stoneDark'));
      p.position.set(cx, pillarY, cz);
      group.add(p);
    }

    const addTunnelSide = (wx, wz, lx, lz, sx, sz, wallRotY) => {
      const wall = new THREE.Mesh(
        new THREE.BoxGeometry(wx, pillarH, wz),
        assets.mat('stone')
      );
      wall.position.set(lx, pillarY, lz);
      group.add(wall);

      const liner = new THREE.Mesh(
        new THREE.BoxGeometry(sx, pillarH - 0.02, sz),
        assets.mat('tunnelLiner')
      );
      liner.position.set(
        lx === 0 ? 0 : lx - Math.sign(lx) * 0.125,
        pillarY,
        lz === 0 ? 0 : lz - Math.sign(lz) * 0.125
      );
      liner.userData.noCastShadow = true;
      group.add(liner);

      // 洞壁温暖壁灯（仅留出净空 [-0.22, +0.22]，绝不遮挡镜头与车厢）
      const sconcePos = {
        x: lx === 0 ? 0 : lx - Math.sign(lx) * 0.145,
        y: RAIL_Y + 0.31,
        z: lz === 0 ? 0 : lz - Math.sign(lz) * 0.145,
      };
      const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.025, 0.03), assets.mat('charcoal'));
      bracket.position.set(sconcePos.x, sconcePos.y - 0.02, sconcePos.z);
      bracket.rotation.y = wallRotY;
      bracket.userData.noCastShadow = true;
      group.add(bracket);

      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.028, 6, 6), assets.mat('tunnelLamp'));
      lamp.position.set(sconcePos.x, sconcePos.y + 0.006, sconcePos.z);
      lamp.userData.noCastShadow = true;
      group.add(lamp);
    };

    if (!(mask & DIR_N)) addTunnelSide(0.6, 0.22, 0, -0.39, 0.54, 0.03, 0);
    if (!(mask & DIR_S)) addTunnelSide(0.6, 0.22, 0, 0.39, 0.54, 0.03, Math.PI);
    if (!(mask & DIR_E)) addTunnelSide(0.22, 0.6, 0.39, 0, 0.03, 0.54, -Math.PI / 2);
    if (!(mask & DIR_W)) addTunnelSide(0.22, 0.6, -0.39, 0, 0.03, 0.54, Math.PI / 2);

    // 洞顶横向砖拱肋，车头穿越时产生鲜明纵深速度感
    const alongEW = Boolean(mask & (DIR_E | DIR_W)) && !(mask & (DIR_N | DIR_S));
    const ribGeo = alongEW
      ? new THREE.BoxGeometry(0.055, 0.03, 0.54)
      : new THREE.BoxGeometry(0.54, 0.03, 0.055);
    for (const off of [-0.24, 0.24]) {
      const rib = new THREE.Mesh(ribGeo, assets.mat('tunnelLiner'));
      rib.position.set(alongEW ? off : 0, boreTopY - 0.024, alongEW ? 0 : off);
      rib.userData.noCastShadow = true;
      group.add(rib);
    }
  }
}

function buildTrackPart(state, gx, gz, tile, isTunnel, group, assets, dynamicRefs) {
  const seaBridge = isSeaBridge(tile);
  const segments = getVisualSegments(tile.trackMask);
  const { wx: baseWx, wz: baseWz } = gridToWorld(gx, gz);

  // 1. 若为海上栈桥，先架木梁、水底桥墩、X型木桁架斜撑与栈桥弯臂夜灯
  if (seaBridge) {
    const pierGeo = new THREE.CylinderGeometry(0.055, 0.068, RAIL_Y + 0.05, 8);
    for (const [px, pz] of [[-0.28, -0.28], [0.28, -0.28], [-0.28, 0.28], [0.28, 0.28]]) {
      const pier = new THREE.Mesh(pierGeo, assets.mat('woodDark'));
      pier.position.set(px, (RAIL_Y - 0.02) * 0.5, pz);
      group.add(pier);
    }
    // 水面以上 X 型木桁架斜撑（大幅削弱单柱枯燥感）
    const braceH = (RAIL_Y - WATER_Y) * 0.85;
    const braceLen = Math.hypot(0.54, braceH);
    const braceAng = Math.atan2(braceH, 0.54);
    const braceGeo = new THREE.BoxGeometry(braceLen, 0.026, 0.028);
    const braceY = WATER_Y + braceH * 0.48;
    for (const sideZ of [-0.28, 0.28]) {
      for (const tilt of [-1, 1]) {
        const br = new THREE.Mesh(braceGeo, assets.mat('woodWarm'));
        br.position.set(0, braceY, sideZ);
        br.rotation.z = tilt * braceAng;
        br.userData.noCastShadow = true;
        group.add(br);
      }
    }
    // 横向木横梁
    for (const sideZ of [-0.28, 0.28]) {
      const capBeam = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.045, 0.065), assets.mat('woodDark'));
      capBeam.position.set(0, RAIL_Y - 0.055, sideZ);
      group.add(capBeam);
    }
    // 栈桥精致弯臂灯伞夜灯（间隔一格点亮）
    if ((gx + gz) % 2 === 0) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.26, 6), assets.mat('charcoal'));
      post.position.set(0.35, RAIL_Y + 0.13, 0.35);
      group.add(post);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.018, 0.018), assets.mat('charcoal'));
      arm.position.set(0.32, RAIL_Y + 0.26, 0.35);
      arm.userData.noCastShadow = true;
      group.add(arm);
      const hood = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.032, 8), assets.mat('charcoal'));
      hood.position.set(0.29, RAIL_Y + 0.245, 0.35);
      hood.userData.noCastShadow = true;
      group.add(hood);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.034, 8, 8), assets.mat('lampWarm'));
      bulb.position.set(0.29, RAIL_Y + 0.225, 0.35);
      bulb.userData.noCastShadow = true;
      group.add(bulb);
    }
  }

  // 2. 绘制每一条平滑轨段（道床/栈桥板 + 枕木 + 左右双铁轨）
  for (const [entryDir, exitDir] of segments) {
    const steps = exitDir === 0 ? 5 : 9;
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const s = sampleTileSegment(gx, gz, entryDir, exitDir, t);
      pts.push({
        lx: s.wx - baseWx,
        lz: s.wz - baseWz,
        tx: s.tx,
        tz: s.tz,
      });
    }

    const railGauge = 0.12; // 半轨距
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const yaw = Math.atan2(p.tx, p.tz);
      // 枕木或栈桥木板
      if (seaBridge) {
        const deck = new THREE.Mesh(
          new THREE.BoxGeometry(0.62, 0.045, 0.16),
          assets.mat('woodWarm')
        );
        deck.position.set(p.lx, RAIL_Y - 0.032, p.lz);
        deck.rotation.y = yaw;
        group.add(deck);
      } else {
        const ballast = new THREE.Mesh(
          new THREE.BoxGeometry(0.46, 0.035, 0.16),
          assets.mat(isTunnel ? 'tunnelDark' : 'ballast')
        );
        ballast.position.set(p.lx, RAIL_Y - 0.035, p.lz);
        ballast.rotation.y = yaw;
        ballast.userData.noCastShadow = true;
        group.add(ballast);

        const sleeper = new THREE.Mesh(
          new THREE.BoxGeometry(0.34, 0.025, 0.055),
          assets.mat('sleeper')
        );
        sleeper.position.set(p.lx, RAIL_Y - 0.015, p.lz);
        sleeper.rotation.y = yaw;
        sleeper.userData.noCastShadow = true;
        group.add(sleeper);
      }

      // 分段连接钢轨（以及海上栈桥两翼栏杆）
      if (i < pts.length - 1) {
        const q = pts[i + 1];
        const mx = (p.lx + q.lx) * 0.5;
        const mz = (p.lz + q.lz) * 0.5;
        const dx = q.lx - p.lx;
        const dz = q.lz - p.lz;
        const segLen = Math.hypot(dx, dz) + 0.014;
        const segYaw = Math.atan2(dx, dz);
        // 垂直方向单位向量（右法线）
        const nx = Math.cos(segYaw);
        const nz = -Math.sin(segYaw);

        for (const side of [-1, 1]) {
          const rail = new THREE.Mesh(
            new THREE.BoxGeometry(0.028, 0.028, segLen),
            assets.mat('steel')
          );
          rail.position.set(mx + nx * railGauge * side, RAIL_Y + 0.008, mz + nz * railGauge * side);
          rail.rotation.y = segYaw;
          rail.userData.noCastShadow = true;
          group.add(rail);

          if (seaBridge) {
            const handRail = new THREE.Mesh(
              new THREE.BoxGeometry(0.024, 0.024, segLen),
              assets.mat('woodLight')
            );
            handRail.position.set(mx + nx * 0.28 * side, RAIL_Y + 0.085, mz + nz * 0.28 * side);
            handRail.rotation.y = segYaw;
            group.add(handRail);
          }
        }

        // 露天区间上方拉起细柔高架接触网导线（净高 RAIL_Y + 0.555，紧贴电车菱形集电弓上方）
        if (!isTunnel && !tile.building) {
          const wire = new THREE.Mesh(
            new THREE.BoxGeometry(0.011, 0.010, segLen),
            assets.mat('catenaryWire')
          );
          wire.position.set(mx, RAIL_Y + 0.555, mz);
          wire.rotation.y = segYaw;
          wire.userData.noCastShadow = true;
          wire.raycast = () => {};
          group.add(wire);
        }
      }
    }

    // 单端铁轨止冲挡木
    if (exitDir === 0) {
      const endP = pts[pts.length - 1];
      const yaw = Math.atan2(endP.tx, endP.tz);
      const bumper = new THREE.Group();
      bumper.position.set(endP.lx, RAIL_Y, endP.lz);
      bumper.rotation.y = yaw;
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.06, 0.05), assets.mat('vermilion'));
      bar.position.y = 0.08;
      bumper.add(bar);
      for (const sx of [-0.12, 0.12]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.1, 0.04), assets.mat('woodDark'));
        leg.position.set(sx, 0.04, 0);
        bumper.add(leg);
      }
      group.add(bumper);
    }
  }

  // 3. 山丘隧道：在连向非隧道相邻格的入口边上建立红砖拱门！
  if (isTunnel) {
    for (const dir of maskToDirs(tile.trackMask)) {
      const info = DIR_INFO[dir];
      const nb = state.getTile(gx + info.dx, gz + info.dz);
      if (!isTunnelTile(nb)) {
        const portal = buildTunnelPortalMesh(assets);
        portal.position.set(info.dx * 0.45, RAIL_Y - 0.02, info.dz * 0.45);
        // 让门正面朝外
        if (dir === DIR_S) portal.rotation.y = 0;
        else if (dir === DIR_N) portal.rotation.y = Math.PI;
        else if (dir === DIR_E) portal.rotation.y = Math.PI / 2;
        else if (dir === DIR_W) portal.rotation.y = -Math.PI / 2;
        group.add(portal);
      }
    }
  }

  // 4. 分岔路口：加入可点击换轨的道岔扳手盒
  if (isSwitchTile(tile)) {
    const swGroup = new THREE.Group();
    swGroup.position.set(0.34, RAIL_Y, 0.34);
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.07, 0.11), assets.mat('charcoal'));
    box.position.y = 0.035;
    box.userData = { interactType: 'switch', gx, gz };
    swGroup.add(box);

    const lever = new THREE.Mesh(
      new THREE.CylinderGeometry(0.015, 0.015, 0.2, 6),
      assets.mat('vermilion')
    );
    lever.position.y = 0.12;
    lever.rotation.z = (tile.switchIdx % 2 === 0) ? 0.35 : -0.35;
    lever.userData = { interactType: 'switch', gx, gz };
    swGroup.add(lever);

    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 8), assets.mat('yellowSign'));
    knob.position.set(Math.sin(-lever.rotation.z) * 0.09, 0.21, 0);
    knob.userData = { interactType: 'switch', gx, gz };
    swGroup.add(knob);
    group.add(swGroup);
  }

  // 5. 樱花叮当道口（踏切）：轨道与石板路在平地交叉
  if (isCrossingTile(tile)) {
    buildCrossingPart(gx, gz, tile, group, assets, dynamicRefs);
  }

  // 6. 复古江之电沿海高架电线杆与悬臂绝缘瓷瓶（每隔 3 格直线立柱，避开山腹隧道、建筑、道口与道岔）
  _mbAddCatenaryPole(state, gx, gz, tile, isTunnel, seaBridge, group, assets);
}

function _mbAddCatenaryPole(state, gx, gz, tile, isTunnel, seaBridge, group, assets) {
  if (isTunnel || tile.building || isCrossingTile(tile) || isSwitchTile(tile)) return;
  if (gx < 2 || gx > state.size - 3 || gz < 2 || gz > state.size - 3) return;
  const isEW = tile.trackMask === (DIR_E | DIR_W);
  const isNS = tile.trackMask === (DIR_N | DIR_S);
  if (!isEW && !isNS) return;
  if ((gx + gz) % 3 !== 0) return;

  // 默认立在远景一侧 (-1)；海桥上立在夜灯(+0.35)对侧；陆地若负向紧邻建筑或高崖则自动换向正侧
  let side = -1;
  if (!seaBridge) {
    const negNb = isEW ? state.getTile(gx, gz - 1) : state.getTile(gx - 1, gz);
    const posNb = isEW ? state.getTile(gx, gz + 1) : state.getTile(gx + 1, gz);
    const negCrowded = Boolean(negNb && (negNb.building || negNb.level > tile.level));
    const posCrowded = Boolean(posNb && (posNb.building || posNb.level > tile.level));
    if (negCrowded && !posCrowded) side = 1;
  }

  const offset = seaBridge ? 0.34 : 0.38;
  const zOff = side * offset;
  const poleGrp = new THREE.Group();
  poleGrp.rotation.y = isEW ? 0 : Math.PI / 2;

  const plinthMat = assets.mat(seaBridge ? 'charcoal' : 'stoneDark');
  const plinth = new THREE.Mesh(
    assets.geo('cat_plinth', () => new THREE.BoxGeometry(0.058, 0.056, 0.058)),
    plinthMat
  );
  plinth.position.set(0, RAIL_Y + 0.015, zOff);
  plinth.userData = { noCastShadow: true };
  plinth.raycast = () => {};
  poleGrp.add(plinth);

  const mastH = seaBridge ? 0.72 : 0.67;
  const mastY = RAIL_Y + (seaBridge ? 0.31 : 0.335);
  const mast = new THREE.Mesh(
    assets.geo(seaBridge ? 'cat_mast_bridge' : 'cat_mast_land', () => new THREE.CylinderGeometry(0.017, 0.024, mastH, 6)),
    assets.mat('catenaryPole')
  );
  mast.position.set(0, mastY, zOff);
  mast.userData = { noCastShadow: true };
  mast.raycast = () => {};
  poleGrp.add(mast);

  const arm = new THREE.Mesh(
    assets.geo(seaBridge ? 'cat_arm_bridge' : 'cat_arm_land', () => new THREE.BoxGeometry(0.014, 0.014, offset + 0.07)),
    assets.mat('catenaryPole')
  );
  arm.position.set(0, RAIL_Y + 0.625, side * (offset * 0.5 - 0.02));
  arm.userData = { noCastShadow: true };
  arm.raycast = () => {};
  poleGrp.add(arm);

  const strut = new THREE.Mesh(
    assets.geo('cat_strut', () => new THREE.BoxGeometry(0.010, 0.010, 0.34)),
    assets.mat('catenaryPole')
  );
  strut.position.set(0, RAIL_Y + 0.545, side * (offset * 0.52));
  strut.rotation.x = side * 0.40;
  strut.userData = { noCastShadow: true };
  strut.raycast = () => {};
  poleGrp.add(strut);

  const insulator = new THREE.Mesh(
    assets.geo('cat_insulator', () => new THREE.CylinderGeometry(0.014, 0.014, 0.036, 6)),
    assets.mat('paperWhite')
  );
  insulator.position.set(0, RAIL_Y + 0.592, 0);
  insulator.userData = { noCastShadow: true };
  insulator.raycast = () => {};
  poleGrp.add(insulator);

  const dropper = new THREE.Mesh(
    assets.geo('cat_dropper', () => new THREE.CylinderGeometry(0.006, 0.006, 0.040, 5)),
    assets.mat('catenaryWire')
  );
  dropper.position.set(0, RAIL_Y + 0.568, 0);
  dropper.userData = { noCastShadow: true };
  dropper.raycast = () => {};
  poleGrp.add(dropper);

  group.add(poleGrp);
}

function buildTunnelPortalMesh(assets) {
  const g = new THREE.Group();
  // 左右红砖柱与底部石础（加宽至 ±0.30 与山腹隧道内径对齐，保障车头镜头畅通）
  for (const sx of [-0.30, 0.30]) {
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.07, 0.19), assets.mat('stoneDark'));
    plinth.position.set(sx, 0.035, 0);
    g.add(plinth);

    const col = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.36, 0.17), assets.mat('brick'));
    col.position.set(sx, 0.25, 0);
    g.add(col);
  }
  // 门楣砖墙 + 顶檐压石
  const upperWall = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.11, 0.17), assets.mat('brick'));
  upperWall.position.set(0, 0.47, 0);
  g.add(upperWall);

  const coping = new THREE.Mesh(new THREE.BoxGeometry(0.80, 0.04, 0.21), assets.mat('stone'));
  coping.position.set(0, 0.535, 0);
  g.add(coping);

  // 7 块放射状半圆砖拱券 + 中心拱心石
  for (let i = 0; i < 7; i++) {
    const ang = -Math.PI * 0.38 + (i / 6) * (Math.PI * 0.76);
    const isKey = i === 3;
    const archBlock = new THREE.Mesh(
      new THREE.BoxGeometry(isKey ? 0.10 : 0.082, isKey ? 0.11 : 0.088, 0.20),
      isKey ? assets.mat('stone') : assets.mat('brick')
    );
    archBlock.position.set(Math.sin(ang) * 0.245, 0.33 + Math.cos(ang) * 0.165, 0.01);
    archBlock.rotation.z = -ang;
    g.add(archBlock);
  }

  // 洞顶带铁艺圆灯罩的暖灯
  const hood = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.03, 8), assets.mat('charcoal'));
  hood.position.set(0, 0.495, 0.115);
  hood.userData.noCastShadow = true;
  g.add(hood);
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 8), assets.mat('lampWarm'));
  lamp.position.set(0, 0.475, 0.115);
  lamp.userData.noCastShadow = true;
  g.add(lamp);

  return g;
}

function buildCrossingPart(gx, gz, tile, group, assets, dynamicRefs) {
  // 判断轨道主方向（若主要是南北向，道口栏杆立在东西两侧；反之立在南北两侧）
  const nsTrack = (tile.trackMask & (DIR_N | DIR_S)) !== 0 && (tile.trackMask & (DIR_E | DIR_W)) === 0;
  const crossRot = nsTrack ? 0 : Math.PI / 2;

  const crossGroup = new THREE.Group();
  crossGroup.rotation.y = crossRot;

  const armPivots = [];
  const alertMats = [];

  for (const side of [-1, 1]) {
    // 黄色警告柱
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.03, 0.44, 8), assets.mat('yellowSign'));
    post.position.set(side * 0.36, RAIL_Y + 0.2, side * 0.3);
    post.userData = { interactType: 'crossing', gx, gz };
    crossGroup.add(post);

    // 交叉警示 X 牌
    for (const ang of [0.65, -0.65]) {
      const sign = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.032, 0.02), assets.mat('white'));
      sign.position.set(side * 0.36, RAIL_Y + 0.38, side * 0.3 + side * 0.02);
      sign.rotation.z = ang;
      crossGroup.add(sign);
    }

    // 独立闪烁红灯材质（轻量 Lambert 替代 PBR Standard，避免首建道口触发重型着色器编译）
    const redMat = new THREE.MeshLambertMaterial({
      color: '#5a1815',
      emissive: '#ff2b2b',
      emissiveIntensity: 0.1,
    });
    alertMats.push(redMat);
    const lightBox = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.055, 0.04), assets.mat('charcoal'));
    lightBox.position.set(side * 0.36, RAIL_Y + 0.28, side * 0.3);
    crossGroup.add(lightBox);

    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.028, 8, 8), redMat);
    bulb.position.set(side * 0.36, RAIL_Y + 0.28, side * 0.3 + side * 0.025);
    bulb.userData = { noMerge: true, noCastShadow: true };
    crossGroup.add(bulb);

    // 可动画抬落的道口栏杆臂
    const pivot = new THREE.Group();
    pivot.userData.noMerge = true;
    pivot.position.set(side * 0.33, RAIL_Y + 0.13, side * 0.3);
    // 默认抬起 75 度
    pivot.rotation.z = side > 0 ? 1.28 : -1.28;

    const arm = new THREE.Mesh(
      new THREE.BoxGeometry(0.56, 0.028, 0.028),
      assets.mat('yellowSign')
    );
    arm.position.x = -side * 0.28;
    pivot.add(arm);

    const stripe = new THREE.Mesh(
      new THREE.BoxGeometry(0.2, 0.032, 0.032),
      assets.mat('charcoal')
    );
    stripe.position.x = -side * 0.28;
    pivot.add(stripe);

    crossGroup.add(pivot);
    armPivots.push({ pivot, side });
  }

  group.add(crossGroup);
  const { wx, wz } = gridToWorld(gx, gz);
  dynamicRefs.crossings.push({
    gx,
    gz,
    wx,
    wz,
    armPivots,
    alertMats,
    closedAmt: 0,
    lastBellTime: -10,
  });
}

function _mbAttachFestivalRoadLanterns(group, y, isNS, gx, gz, hasTrack, assets) {
  const fest = new THREE.Group();
  if (isNS) fest.rotation.y = Math.PI / 2;

  if ((gx + gz) % 2 === 0) {
    for (const pz of [-0.35, 0.35]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.014, 0.52, 6), assets.mat('woodDark'));
      pole.position.set(0, y + 0.26, pz);
      pole.userData = { noCastShadow: true };
      fest.add(pole);
    }
  }

  if (!hasTrack) {
    const cord = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.010, 0.70), assets.mat('woodDark'));
    cord.position.set(0, y + 0.50, 0);
    cord.userData = { noCastShadow: true };
    fest.add(cord);

    for (const [lx, lz] of [[-0.08, -0.17], [0.08, 0.17]]) {
      const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.036, 7, 7), assets.mat('lanternWarm'));
      lantern.scale.set(0.85, 1.25, 0.85);
      lantern.position.set(lx, y + 0.44, lz);
      lantern.userData = { noCastShadow: true };
      fest.add(lantern);

      for (const cy of [y + 0.48, y + 0.40]) {
        const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.010, 6), assets.mat('charcoal'));
        cap.position.set(lx, cy, lz);
        cap.userData = { noCastShadow: true };
        fest.add(cap);
      }
    }
  } else {
    for (const sz of [-0.34, 0.34]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.010, 0.012), assets.mat('woodDark'));
      arm.position.set(0, y + 0.50, sz);
      arm.userData = { noCastShadow: true };
      fest.add(arm);

      const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.034, 7, 7), assets.mat('lanternWarm'));
      lantern.scale.set(0.85, 1.25, 0.85);
      lantern.position.set(sz > 0 ? 0.10 : -0.10, y + 0.44, sz);
      lantern.userData = { noCastShadow: true };
      fest.add(lantern);
    }
  }

  group.add(fest);
}

function _mbAttachApproachLanterns(group, y, isNS, gx, gz, assets, offsetForFestivalPole = false) {
  const appGroup = new THREE.Group();
  if (isNS) appGroup.rotation.y = Math.PI / 2;

  const coords = offsetForFestivalPole
    ? [[-0.24, 0.35], [0.24, -0.35]]
    : [[0, -0.35], [0, 0.35]];
  for (const [lx, lz] of coords) {
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.084, 0.036, 0.084), assets.mat('stone'));
    base.position.set(lx, y + 0.018, lz);
    appGroup.add(base);

    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.024, 0.105, 6), assets.mat('stoneDark'));
    post.position.set(lx, y + 0.088, lz);
    appGroup.add(post);

    const firebox = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.070, 0.062), assets.mat('lampWarm'));
    firebox.position.set(lx, y + 0.174, lz);
    appGroup.add(firebox);

    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.074, 0.045, 4), assets.mat('stoneDark'));
    cap.position.set(lx, y + 0.232, lz);
    cap.rotation.y = Math.PI / 4;
    appGroup.add(cap);
  }

  appGroup.traverse(o => {
    if (o.isMesh) {
      o.userData = { interactType: 'sakura_approach', gx, gz, noCastShadow: true };
    }
  });
  group.add(appGroup);
}

function _mbDirToYaw(dir) {
  if (dir === DIR_S) return 0;
  if (dir === DIR_E) return Math.PI / 2;
  if (dir === DIR_N) return Math.PI;
  return -Math.PI / 2;
}

function _mbPickWaterSideDir(state, gx, gz, isNS, excludeDir = null) {
  let fallbackWater = null;
  for (const dir of DIRS) {
    const info = DIR_INFO[dir];
    const nb = state.getTile(gx + info.dx, gz + info.dz);
    if (nb && nb.level === 0 && !nb.road && !nb.building) {
      if (dir !== excludeDir) return dir;
      fallbackWater = dir;
    }
  }
  if (fallbackWater) return fallbackWater;

  // 次优先：非道路/非建筑的临空一侧，按距离最近水面的方向排序
  let bestDir = null;
  let bestDist = Infinity;
  let fallbackOpen = null;
  for (const dir of DIRS) {
    const info = DIR_INFO[dir];
    const nb = state.getTile(gx + info.dx, gz + info.dz);
    if (!nb || nb.road || nb.building) continue;
    if (dir === excludeDir) {
      if (!fallbackOpen) fallbackOpen = dir;
      continue;
    }
    let minWaterD2 = 99;
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        const wt = state.getTile(gx + dx, gz + dz);
        if (wt && wt.level === 0 && !wt.road && !wt.building) {
          const tx = dx - info.dx;
          const tz = dz - info.dz;
          const d2 = tx * tx + tz * tz;
          if (d2 < minWaterD2) minWaterD2 = d2;
        }
      }
    }
    if (minWaterD2 < bestDist) {
      bestDist = minWaterD2;
      bestDir = dir;
    }
  }
  if (bestDir) return bestDir;
  if (fallbackOpen) return fallbackOpen;

  const perpPrimary = isNS ? DIR_E : DIR_S;
  const perpAlt = isNS ? DIR_W : DIR_N;
  return excludeDir === perpPrimary ? perpAlt : perpPrimary;
}

function _mbAttachHarborCoastRoadProps(group, y, edgeDir, gx, gz, assets, shiftX = 0) {
  const dockGroup = new THREE.Group();
  dockGroup.rotation.y = _mbDirToYaw(edgeDir);

  // 临海边缘木渔箱 + 银鱼 + 编织鱼篓（保持道路中心 |z| < 0.25 畅通）
  const crateX = shiftX !== 0 ? shiftX - 0.06 : -0.24;
  const basketX = shiftX !== 0 ? shiftX + 0.09 : -0.08;
  const edgeZ = 0.42;

  const crate = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.085, 0.10), assets.mat('woodWarm'));
  crate.position.set(crateX, y + 0.056, edgeZ);
  dockGroup.add(crate);

  const crateRim = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.016, 0.11), assets.mat('woodDark'));
  crateRim.position.set(crateX, y + 0.096, edgeZ);
  dockGroup.add(crateRim);

  for (const fx of [-0.032, 0.028]) {
    const fish = new THREE.Mesh(new THREE.SphereGeometry(0.016, 6, 5), assets.mat('harborFish'));
    fish.scale.set(1.6, 0.55, 0.72);
    fish.position.set(crateX + fx, y + 0.106, edgeZ);
    fish.rotation.y = fx < 0 ? 0.28 : -0.22;
    dockGroup.add(fish);
  }

  const basket = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.042, 0.072, 8), assets.mat('harborBasket'));
  basket.position.set(basketX, y + 0.050, edgeZ + 0.01);
  dockGroup.add(basket);

  const basketRim = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.054, 0.014, 8), assets.mat('woodDark'));
  basketRim.position.set(basketX, y + 0.086, edgeZ + 0.01);
  dockGroup.add(basketRim);

  dockGroup.traverse(o => {
    if (o.isMesh) {
      o.userData = { interactType: 'harbor_market', gx, gz, noCastShadow: true };
    }
  });
  group.add(dockGroup);
}

function _mbAttachStarlightCapeRoadProps(group, y, edgeDir, gx, gz, assets, shareEdgeWithHarbor = false, hasPoleConflict = false) {
  const capeGroup = new THREE.Group();
  capeGroup.rotation.y = _mbDirToYaw(edgeDir);

  // 低矮木制观景护栏立柱与横木（沿临海边缘 z = 0.455）
  const railZ = 0.455;
  const postXs = shareEdgeWithHarbor ? [0.02, 0.19, 0.36] : [-0.34, 0.0, 0.34];
  const railSpan = shareEdgeWithHarbor ? 0.38 : 0.74;
  const railCenterX = shareEdgeWithHarbor ? 0.19 : 0.0;

  for (const px of postXs) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.16, 0.026), assets.mat('woodDark'));
    post.position.set(px, y + 0.095, railZ);
    capeGroup.add(post);
  }
  const topRail = new THREE.Mesh(new THREE.BoxGeometry(railSpan, 0.022, 0.028), assets.mat('woodWarm'));
  topRail.position.set(railCenterX, y + 0.165, railZ);
  capeGroup.add(topRail);

  const midRail = new THREE.Mesh(new THREE.BoxGeometry(railSpan, 0.014, 0.020), assets.mat('woodLight'));
  midRail.position.set(railCenterX, y + 0.10, railZ);
  capeGroup.add(midRail);

  // 小巧海岬观景木长椅（避开道路中央与祭典/樱花石灯柱）
  const benchX = shareEdgeWithHarbor ? 0.21 : (hasPoleConflict ? 0.23 : 0.14);
  const benchZ = 0.345;
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.020, 0.092), assets.mat('woodWarm'));
  seat.position.set(benchX, y + 0.072, benchZ);
  capeGroup.add(seat);

  const backrest = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.056, 0.016), assets.mat('woodLight'));
  backrest.position.set(benchX, y + 0.112, benchZ - 0.042);
  capeGroup.add(backrest);

  for (const lx of [-0.085, 0.085]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.020, 0.058, 0.076), assets.mat('woodDark'));
    leg.position.set(benchX + lx, y + 0.042, benchZ);
    capeGroup.add(leg);
  }

  capeGroup.traverse(o => {
    if (o.isMesh) {
      o.userData = { interactType: 'starlight_cape', gx, gz, noCastShadow: true };
    }
  });
  group.add(capeGroup);
}

function _mbAttachBridgeSceneProps(bridge, deckY, gx, gz, assets, hasHarborCoast, hasStarlightCape) {
  if (hasHarborCoast) {
    const hGroup = new THREE.Group();
    const shelf = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.024, 0.24), assets.mat('woodDark'));
    shelf.position.set(0.33, deckY + 0.05, 0);
    hGroup.add(shelf);
    const crate = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.068, 0.10), assets.mat('woodWarm'));
    crate.position.set(0.335, deckY + 0.095, -0.05);
    hGroup.add(crate);
    const basket = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.036, 0.060, 8), assets.mat('harborBasket'));
    basket.position.set(0.335, deckY + 0.092, 0.065);
    hGroup.add(basket);
    hGroup.traverse(o => {
      if (o.isMesh) {
        o.userData = { interactType: 'harbor_market', gx, gz, noCastShadow: true };
      }
    });
    bridge.add(hGroup);
  }

  if (hasStarlightCape) {
    const cGroup = new THREE.Group();
    const sideX = hasHarborCoast ? -0.33 : 0.33;
    const ledge = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.022, 0.28), assets.mat('woodDark'));
    ledge.position.set(sideX, deckY + 0.05, 0);
    cGroup.add(ledge);
    const bench = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.020, 0.20), assets.mat('woodWarm'));
    bench.position.set(sideX, deckY + 0.095, 0);
    cGroup.add(bench);
    for (const pz of [-0.11, 0.11]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.13, 0.022), assets.mat('woodDark'));
      post.position.set(sideX + (sideX > 0 ? 0.035 : -0.035), deckY + 0.115, pz);
      cGroup.add(post);
    }
    cGroup.traverse(o => {
      if (o.isMesh) {
        o.userData = { interactType: 'starlight_cape', gx, gz, noCastShadow: true };
      }
    });
    bridge.add(cGroup);
  }
}

function buildRoadPart(state, gx, gz, tile, group, assets, sceneContext = null) {
  const cellKey = `${gx},${gz}`;
  // 有铁轨时地面铺石板底即可，不抢铁道造型；无铁轨且 level=0 则升起朱红太鼓水桥！
  const isBridge = tile.level === 0 && !tile.trackMask;
  if (isBridge) {
    // 判断桥走向（优先顺应南北或东西相连的路/陆地）
    const nRoad = (state.getTile(gx, gz - 1)?.road || state.getTile(gx, gz - 1)?.level >= 1);
    const sRoad = (state.getTile(gx, gz + 1)?.road || state.getTile(gx, gz + 1)?.level >= 1);
    const eRoad = (state.getTile(gx + 1, gz)?.road || state.getTile(gx + 1, gz)?.level >= 1);
    const wRoad = (state.getTile(gx - 1, gz)?.road || state.getTile(gx - 1, gz)?.level >= 1);
    const ns = (nRoad || sRoad) && !(eRoad && wRoad);

    const bridge = new THREE.Group();
    if (!ns) bridge.rotation.y = Math.PI / 2;

    // 拱形桥板（三段折线凑出精致弧度）
    const deckY = LEVEL_H + 0.02;
    const mid = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.06, 0.44), assets.mat('woodWarm'));
    mid.position.set(0, deckY + 0.08, 0);
    bridge.add(mid);

    for (const s of [-1, 1]) {
      const ramp = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.055, 0.34), assets.mat('woodWarm'));
      ramp.position.set(0, deckY + 0.025, s * 0.34);
      ramp.rotation.x = s * 0.25;
      bridge.add(ramp);

      // 木墩立入海中
      const pier = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, LEVEL_H, 8), assets.mat('woodDark'));
      pier.position.set(0, LEVEL_H * 0.5, s * 0.28);
      bridge.add(pier);
    }

    // 左右朱红太鼓栏杆
    for (const rx of [-0.27, 0.27]) {
      const topRail = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 0.96), assets.mat('vermilion'));
      topRail.position.set(rx, deckY + 0.24, 0);
      bridge.add(topRail);
      for (const pz of [-0.42, 0, 0.42]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.24, 0.055), assets.mat('vermilion'));
        post.position.set(rx, deckY + 0.14, pz);
        bridge.add(post);
        if (pz === 0) {
          const cap = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 8), assets.mat('yellowSign'));
          cap.position.set(rx, deckY + 0.28, pz);
          bridge.add(cap);
        }
      }
    }
    const bridgeHarbor = Boolean(sceneContext?.harborCoastRoads?.has(cellKey));
    const bridgeCape = Boolean(sceneContext?.starlightCapeRoads?.has(cellKey));
    if (bridgeHarbor || bridgeCape) {
      _mbAttachBridgeSceneProps(bridge, deckY, gx, gz, assets, bridgeHarbor, bridgeCape);
    }
    group.add(bridge);
    return;
  }

  if (tile.level === 0) return;

  const y = tile.level * LEVEL_H + 0.015;
  // 中心石板广场块
  const centerPad = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.03, 0.52), assets.mat('roadStone'));
  centerPad.position.y = y;
  centerPad.userData.noCastShadow = true;
  group.add(centerPad);

  // 自动向相邻道路或不同高度山坡延伸石板与石阶
  for (const dir of DIRS) {
    const info = DIR_INFO[dir];
    const nb = state.getTile(gx + info.dx, gz + info.dz);
    if (!nb) continue;
    if (nb.road || (nb.building && tile.level === nb.level)) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.028, 0.34), assets.mat('roadStone'));
      arm.position.set(info.dx * 0.34, y, info.dz * 0.34);
      if (dir === DIR_E || dir === DIR_W) arm.rotation.y = Math.PI / 2;
      arm.userData.noCastShadow = true;
      group.add(arm);

      // 如果邻格高度比自己高 1 级且也有路，自动在交界处生成石阶！
      if (nb.road && nb.level === tile.level + 1) {
        const stairs = new THREE.Group();
        for (let st = 0; st < 3; st++) {
          const step = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.14, 0.14), assets.mat('roadTrim'));
          step.position.set(0, y + 0.08 + st * 0.16, 0.28 + st * 0.1);
          stairs.add(step);
        }
        if (dir === DIR_N) stairs.rotation.y = Math.PI;
        else if (dir === DIR_E) stairs.rotation.y = Math.PI / 2;
        else if (dir === DIR_W) stairs.rotation.y = -Math.PI / 2;
        group.add(stairs);
      }
    }
  }

  const nConn = Boolean(state.getTile(gx, gz - 1)?.road);
  const sConn = Boolean(state.getTile(gx, gz + 1)?.road);
  const eConn = Boolean(state.getTile(gx + 1, gz)?.road);
  const wConn = Boolean(state.getTile(gx - 1, gz)?.road);
  const isNS = (nConn || sConn) && !(eConn || wConn);

  const hasFestival = Boolean(sceneContext?.festivalRoads?.has(cellKey));
  const hasSakuraApproach = Boolean(sceneContext?.sakuraApproachRoads?.has(cellKey));
  if (hasFestival) {
    _mbAttachFestivalRoadLanterns(group, y, isNS, gx, gz, tile.trackMask > 0, assets);
  }
  if (hasSakuraApproach) {
    const offsetForFestivalPole = hasFestival && (gx + gz) % 2 === 0;
    _mbAttachApproachLanterns(group, y, isNS, gx, gz, assets, offsetForFestivalPole);
  }

  const hasHarborCoast = Boolean(sceneContext?.harborCoastRoads?.has(cellKey));
  const hasStarlightCape = Boolean(sceneContext?.starlightCapeRoads?.has(cellKey));
  if (hasHarborCoast || hasStarlightCape) {
    const hasPoleConflict = hasFestival || hasSakuraApproach;
    let harborDir = null;
    let capeDir = null;
    if (hasHarborCoast) {
      harborDir = _mbPickWaterSideDir(state, gx, gz, isNS, null);
    }
    if (hasStarlightCape) {
      capeDir = _mbPickWaterSideDir(state, gx, gz, isNS, harborDir);
    }
    const sharedEdge = Boolean(hasHarborCoast && hasStarlightCape && harborDir === capeDir);
    if (hasHarborCoast) {
      _mbAttachHarborCoastRoadProps(group, y, harborDir, gx, gz, assets, sharedEdge ? -0.22 : (hasPoleConflict ? -0.24 : 0));
    }
    if (hasStarlightCape) {
      _mbAttachStarlightCapeRoadProps(group, y, capeDir, gx, gz, assets, sharedEdge, hasPoleConflict);
    }
  } else if (!hasFestival && !hasSakuraApproach && !tile.trackMask) {
    const rRoadProp = _mbCoastalRand(gx, gz, 88);
    // 1. 宁静海滨石板路海侧（约 36%）：观景木长椅 + 复古鹅颈海岸路灯（全 _NoCast）
    let seaDir = null;
    for (const dir of DIRS) {
      const info = DIR_INFO[dir];
      const nb = state.getTile(gx + info.dx, gz + info.dz);
      if (!nb || nb.level === 0) {
        seaDir = dir;
        break;
      }
    }
    if (seaDir && rRoadProp < 0.36) {
      const benchGrp = new THREE.Group();
      const benchRes = instantiateModelIntoGroup('prop_coastal_bench', benchGrp, assets, {
        interactType: '',
        disableRaycast: true,
      });
      if (benchRes.ok) {
        const sInfo = DIR_INFO[seaDir];
        benchGrp.position.set(sInfo.dx * 0.34, y + 0.015, sInfo.dz * 0.34);
        benchGrp.rotation.y = seaDir === DIR_S ? 0 : (seaDir === DIR_N ? Math.PI : (seaDir === DIR_E ? Math.PI * 0.5 : -Math.PI * 0.5));
        group.add(benchGrp);
        return;
      }
    }

    // 2. 高地山道（Lv.2 / Lv.3 安静石板路，约 28%）：苔藓石地藏小龛（全 _NoCast）
    if (tile.level >= 2 && rRoadProp >= 0.42 && rRoadProp < 0.70) {
      let sideDir = null;
      for (const dir of DIRS) {
        const info = DIR_INFO[dir];
        const nb = state.getTile(gx + info.dx, gz + info.dz);
        if (nb && nb.level >= tile.level && !nb.road && !nb.trackMask) {
          sideDir = dir;
          break;
        }
      }
      if (sideDir) {
        const jizoGrp = new THREE.Group();
        const jizoRes = instantiateModelIntoGroup('prop_hillside_jizo', jizoGrp, assets, {
          interactType: '',
          disableRaycast: true,
        });
        if (jizoRes.ok) {
          const jInfo = DIR_INFO[sideDir];
          jizoGrp.position.set(jInfo.dx * 0.34, y + 0.015, jInfo.dz * 0.34);
          // 面向路中央
          jizoGrp.rotation.y = sideDir === DIR_S ? Math.PI : (sideDir === DIR_N ? 0 : (sideDir === DIR_E ? -Math.PI * 0.5 : Math.PI * 0.5));
          group.add(jizoGrp);
          return;
        }
      }
    }

    // 3. 町屋/车站旁安静街角石板路（约 26%）：昭和圆筒红邮筒 + 绣球木花槽（全 _NoCast）
    if (tile.level === 1 && rRoadProp >= 0.54 && rRoadProp < 0.80) {
      let buildingDir = null;
      for (const dir of DIRS) {
        const info = DIR_INFO[dir];
        const nb = state.getTile(gx + info.dx, gz + info.dz);
        if (nb && nb.level === tile.level && nb.building && (nb.building.type === 'house' || nb.building.type === 'station')) {
          buildingDir = dir;
          break;
        }
      }
      if (buildingDir) {
        const postGrp = new THREE.Group();
        const postRes = instantiateModelIntoGroup('prop_corner_postbox', postGrp, assets, {
          interactType: '',
          disableRaycast: true,
        });
        if (postRes.ok) {
          const pInfo = DIR_INFO[buildingDir];
          const tx = -pInfo.dz;
          const tz = pInfo.dx;
          postGrp.position.set(pInfo.dx * 0.32 + tx * 0.24, y + 0.015, pInfo.dz * 0.32 + tz * 0.24);
          postGrp.rotation.y = buildingDir === DIR_S ? Math.PI : (buildingDir === DIR_N ? 0 : (buildingDir === DIR_E ? -Math.PI * 0.5 : Math.PI * 0.5));
          group.add(postGrp);
        }
      }
    }
  }
}
