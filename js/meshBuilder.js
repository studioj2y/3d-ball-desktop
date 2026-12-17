import * as THREE from 'three';
import {
  GRID_SIZE,
  HALF_GRID,
  TILE_SIZE,
  LEVEL_H,
  WATER_Y,
  RAIL_Y,
  DIR_N,
  DIR_E,
  DIR_S,
  DIR_W,
  DIRS,
  DIR_INFO,
  PALETTE_MAP,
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
  getNearestFacingAngle,
  isInsideBottle,
  BOTTLE_RADIUS,
  PORTAL_WEST,
  PORTAL_EAST,
} from './railGraph.js';
import {
  createRoofTileTextures,
  createPlasterTextures,
  createWoodPlankTextures,
  createStoneMasonryTextures,
  createGroundTextures,
  createWindowGridTextures,
  createStationSignTexture,
  createOnsenNorenTexture,
  createVendingTexture,
  createContactShadowTexture,
  createEdgeAoTexture,
} from './proceduralTextures.js';

// 3D 版专属吉卜力梦幻晴空屋顶色板（不影响 SS 版共享常量）
const GHIBLI_ROOF_HEX = {
  slate: '#4e84b0',
  vermilion: '#eb5c48',
  wood: '#d28648',
  matcha: '#5fb06a',
  sakura: '#f795b6',
};

/**
 * 按材质与交互属性合并静态子网格（大幅削减 Draw Call，跳过带 noMerge 的动态组）
 */
export function mergeStaticGroupByMaterial(rootGroup, tileMeta = null) {
  rootGroup.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(rootGroup.matrixWorld).invert();
  const meshes = [];
  const protectedGeos = new Set();

  const walk = (obj, inNoMerge) => {
    const blocked = inNoMerge || Boolean(obj.userData?.noMerge);
    if (obj.isMesh && obj.geometry) {
      if (blocked) {
        protectedGeos.add(obj.geometry);
      } else if (!Array.isArray(obj.material)) {
        meshes.push(obj);
      }
    }
    if (obj.children) {
      for (const ch of obj.children) walk(ch, blocked);
    }
  };
  walk(rootGroup, false);

  const buckets = new Map();
  for (const m of meshes) {
    const it = m.userData?.interactType || '';
    const hs = m.userData?.harborStall ? '1' : '0';
    const fs = m.userData?.festivalStall ? '1' : '0';
    const noRay = m.raycast !== THREE.Mesh.prototype.raycast ? '1' : '0';
    const key = `${m.material.uuid}|${m.castShadow ? 1 : 0}|${m.receiveShadow ? 1 : 0}|${it}|${hs}|${fs}|${noRay}`;
    let arr = buckets.get(key);
    if (!arr) {
      arr = [];
      buckets.set(key, arr);
    }
    arr.push(m);
  }

  const relMat = new THREE.Matrix4();
  const toPruneParents = new Set();

  for (const groupMeshes of buckets.values()) {
    if (groupMeshes.length < 2) continue;

    const prepared = [];
    let totalVerts = 0;
    for (const m of groupMeshes) {
      const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      relMat.multiplyMatrices(invRoot, m.matrixWorld);
      g.applyMatrix4(relMat);
      if (!g.attributes.normal) g.computeVertexNormals();
      const count = g.attributes.position.count;
      if (count > 0) {
        prepared.push(g);
        totalVerts += count;
      } else {
        g.dispose();
      }
    }
    if (totalVerts === 0) continue;

    const posArr = new Float32Array(totalVerts * 3);
    const normArr = new Float32Array(totalVerts * 3);
    const uvArr = new Float32Array(totalVerts * 2);
    let vOff = 0;

    for (const g of prepared) {
      const pAttr = g.attributes.position;
      const nAttr = g.attributes.normal;
      const uAttr = g.attributes.uv;
      const count = pAttr.count;
      posArr.set(pAttr.array.subarray(0, count * 3), vOff * 3);
      normArr.set(nAttr.array.subarray(0, count * 3), vOff * 3);
      if (uAttr) {
        uvArr.set(uAttr.array.subarray(0, count * 2), vOff * 2);
      }
      vOff += count;
      g.dispose();
    }

    const mergedGeo = new THREE.BufferGeometry();
    mergedGeo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
    mergedGeo.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
    mergedGeo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
    mergedGeo.computeBoundingSphere();

    const sample = groupMeshes[0];
    const mergedMesh = new THREE.Mesh(mergedGeo, sample.material);
    mergedMesh.castShadow = sample.castShadow;
    mergedMesh.receiveShadow = sample.receiveShadow;
    if (sample.raycast !== THREE.Mesh.prototype.raycast) {
      mergedMesh.raycast = () => {};
    }
    const it = sample.userData?.interactType;
    const keepNoCast = Boolean(sample.userData?.noCastShadow);
    const keepNoShadow = Boolean(sample.userData?.noShadow);
    const keepHarborStall = Boolean(sample.userData?.harborStall);
    const keepFestivalStall = Boolean(sample.userData?.festivalStall);
    if (it || keepNoCast || keepNoShadow || keepHarborStall || keepFestivalStall) {
      const nextUd = {};
      if (it) {
        nextUd.interactType = it;
        if (tileMeta) {
          nextUd.gx = tileMeta.gx;
          nextUd.gz = tileMeta.gz;
        }
      }
      if (keepNoCast) nextUd.noCastShadow = true;
      if (keepNoShadow) nextUd.noShadow = true;
      if (keepHarborStall) nextUd.harborStall = true;
      if (keepFestivalStall) nextUd.festivalStall = true;
      mergedMesh.userData = nextUd;
    }
    rootGroup.add(mergedMesh);

    for (const m of groupMeshes) {
      if (m.parent) {
        if (m.parent !== rootGroup) toPruneParents.add(m.parent);
        m.parent.remove(m);
      }
      if (!protectedGeos.has(m.geometry)) {
        m.geometry.dispose();
      }
    }
  }

  for (const p of toPruneParents) {
    if (p.children.length === 0 && !p.userData?.noMerge && p.parent) {
      p.parent.remove(p);
    }
  }
  return rootGroup;
}

/**
 * 将同组多颜色静态子网格烘焙为单个带顶点色的高效 Mesh（大幅减少 Draw Call 与材质切换）
 */
function _mbMergeToVertexColoredMesh(rootGroup, material, opts = {}) {
  const {
    preserveRelative = true,
    keepTag = false,
  } = opts;
  rootGroup.updateMatrixWorld(true);
  const invRoot = preserveRelative ? new THREE.Matrix4().copy(rootGroup.matrixWorld).invert() : null;
  const relMat = new THREE.Matrix4();
  const children = [];
  rootGroup.traverse(obj => {
    if (obj.isMesh && obj.geometry) children.push(obj);
  });
  if (children.length === 0) return null;

  const prepared = [];
  let totalVerts = 0;
  let firstTag = null;
  const _tmpColA = new THREE.Color();
  const _tmpColB = new THREE.Color();
  const _tmpColC = new THREE.Color();
  const _tmpOut = new THREE.Color();
  for (const m of children) {
    if (!firstTag && m.userData?.interactType) {
      firstTag = m.userData;
    }
    const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
    if (invRoot) {
      relMat.multiplyMatrices(invRoot, m.matrixWorld);
      g.applyMatrix4(relMat);
    } else {
      g.applyMatrix4(m.matrixWorld);
    }
    if (!g.attributes.normal) g.computeVertexNormals();
    const count = g.attributes.position?.count || 0;
    if (count > 0) {
      const col = m.userData?.bakeColor ? new THREE.Color(m.userData.bakeColor) : m.material?.color;
      prepared.push({
        g,
        count,
        r: col ? col.r : 1,
        gg: col ? col.g : 1,
        b: col ? col.b : 1,
        bakeAo: m.userData?.bakeAo || null,
      });
      totalVerts += count;
    } else {
      g.dispose();
    }
  }
  if (totalVerts === 0) return null;

  const posArr = new Float32Array(totalVerts * 3);
  const normArr = new Float32Array(totalVerts * 3);
  const colArr = new Float32Array(totalVerts * 3);
  let vOff = 0;
  for (const item of prepared) {
    const { g, count, r, gg, b, bakeAo } = item;
    const pSub = g.attributes.position.array;
    const nSub = g.attributes.normal.array;
    posArr.set(pSub.subarray(0, count * 3), vOff * 3);
    normArr.set(nSub.subarray(0, count * 3), vOff * 3);
    if (bakeAo) {
      _tmpColA.set(bakeAo.shadowHex);
      _tmpColB.setRGB(r, gg, b);
      _tmpColC.set(bakeAo.highlightHex);
      const minY = (bakeAo.centerY ?? 0.5) - (bakeAo.spanY ?? 0.4) * 0.5;
      const invSpanY = 1 / Math.max(0.001, bakeAo.spanY ?? 0.4);
      const cx = bakeAo.centerX ?? 0;
      const cz = bakeAo.centerZ ?? 0;
      const invMaxR = 1 / Math.max(0.001, bakeAo.maxR ?? 0.34);
      const mode = bakeAo.mode || 'crown';
      for (let i = 0; i < count; i++) {
        const si = i * 3;
        const vx = pSub[si];
        const vy = pSub[si + 1];
        const vz = pSub[si + 2];
        const ny = nSub[si + 1];
        const hT = Math.max(0, Math.min(1, (vy - minY) * invSpanY));
        const rT = Math.max(0, Math.min(1, Math.hypot(vx - cx, vz - cz) * invMaxR));
        let ao;
        if (mode === 'trunk') {
          ao = Math.max(0.12, Math.min(1, 0.82 - hT * 0.58 + Math.max(0, ny) * 0.14));
        } else if (mode === 'pine') {
          ao = Math.max(0, Math.min(1, 0.16 + hT * 0.64 + rT * 0.20));
        } else {
          ao = Math.max(0, Math.min(1, 0.18 + hT * 0.58 + rT * 0.24));
        }
        computeBakedFoliageVertexColor(_tmpColB, _tmpColA, _tmpColC, ny, ao, _tmpOut);
        const idx = (vOff + i) * 3;
        colArr[idx] = _tmpOut.r;
        colArr[idx + 1] = _tmpOut.g;
        colArr[idx + 2] = _tmpOut.b;
      }
    } else {
      for (let i = 0; i < count; i++) {
        const idx = (vOff + i) * 3;
        colArr[idx] = r;
        colArr[idx + 1] = gg;
        colArr[idx + 2] = b;
      }
    }
    vOff += count;
    g.dispose();
  }

  const mergedGeo = new THREE.BufferGeometry();
  mergedGeo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  mergedGeo.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
  mergedGeo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
  mergedGeo.computeBoundingSphere();

  for (const m of children) {
    if (m.parent) m.parent.remove(m);
    if (m.geometry && !m.geometry.userData?.shared) m.geometry.dispose();
  }

  const mergedMesh = new THREE.Mesh(mergedGeo, material);
  if (keepTag && firstTag) {
    mergedMesh.userData = { ...firstTag };
  }
  rootGroup.add(mergedMesh);
  return mergedMesh;
}

const _MB_STATIC_FLAT_CACHE = new Map();

function _getStaticFlatMat(toneProfile = 'default', vibrant = false, side = THREE.FrontSide) {
  const prof = WC_TONE_PROFILES[toneProfile] ? toneProfile : 'default';
  const vib = vibrant ? 1 : 0;
  const cacheKey = `${prof}|${vib}|${side}`;
  let mat = _MB_STATIC_FLAT_CACHE.get(cacheKey);
  if (!mat) {
    mat = applyWatercolorToon(
      new THREE.MeshLambertMaterial({ vertexColors: true, side }),
      { toneProfile: prof, vibrant: Boolean(vibrant) }
    );
    _MB_STATIC_FLAT_CACHE.set(cacheKey, mat);
  }
  return mat;
}

/**
 * 跨格子全岛静态合批：将所有非动画静态网格（含地形、接触阴影、静止建筑与道岔）跨 14×14 地块按材质合并，
 * 大幅削减全岛 Draw Call（所有无贴图纯色材质自动合并为统一顶点色合批网格）
 */
export function buildStaticWorldBatch(tileGroups, excludedIndices = new Set()) {
  const batchGroup = new THREE.Group();
  batchGroup.userData.hiddenSources = [];
  const buckets = new Map();

  for (let i = 0; i < tileGroups.length; i++) {
    if (excludedIndices && excludedIndices.has(i)) continue;
    const grp = tileGroups[i];
    if (!grp) continue;
    grp.updateMatrixWorld(true);

    const walk = (obj, blocked) => {
      const isBlocked = blocked || Boolean(obj.userData?.noMerge);
      if (obj.isMesh && obj.geometry && obj.visible) {
        if (!isBlocked && !Array.isArray(obj.material)) {
          const mat = obj.material;
          const isRaycastable = obj.raycast === THREE.Mesh.prototype.raycast ? 1 : 0;
          const isFlatCol = Boolean(
            mat.isMeshLambertMaterial &&
            !mat.map &&
            !mat.transparent &&
            (!mat.emissive || mat.emissive.getHex() === 0)
          );
          const flatProfile = mat.userData?.wcToneProfile || 'default';
          const flatVibrant = mat.userData?.wcVibrant ? 1 : 0;
          const key = isFlatCol
            ? `flat|${obj.castShadow ? 1 : 0}|${obj.receiveShadow ? 1 : 0}|${isRaycastable}|${mat.side}|${flatProfile}|${flatVibrant}`
            : `mat|${mat.uuid}|${obj.castShadow ? 1 : 0}|${obj.receiveShadow ? 1 : 0}|${isRaycastable}|${obj.geometry.attributes.color ? 1 : 0}`;
          let arr = buckets.get(key);
          if (!arr) {
            arr = { isFlatCol, flatProfile, flatVibrant: Boolean(flatVibrant), list: [] };
            buckets.set(key, arr);
          }
          arr.list.push(obj);
        }
      }
      if (obj.children) {
        for (const ch of obj.children) walk(ch, isBlocked);
      }
    };
    walk(grp, false);
  }

  for (const bucket of buckets.values()) {
    const { isFlatCol, flatProfile, flatVibrant, list } = bucket;
    if (!isFlatCol && list.length < 2) continue;
    if (list.length === 0) continue;
    const sample = list[0];
    const isRaycastable = sample.raycast === THREE.Mesh.prototype.raycast;
    const hasSrcColor = Boolean(sample.geometry.attributes.color);
    const needColor = isFlatCol || hasSrcColor;
    const prepared = [];
    let totalVerts = 0;

    for (const m of list) {
      const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      g.applyMatrix4(m.matrixWorld);
      if (!g.attributes.normal) g.computeVertexNormals();
      const cnt = g.attributes.position?.count || 0;
      if (cnt > 0) {
        const mc = m.material?.color;
        prepared.push({ g, cnt, r: mc ? mc.r : 1, gg: mc ? mc.g : 1, b: mc ? mc.b : 1 });
        totalVerts += cnt;
      } else {
        g.dispose();
      }
    }
    if (totalVerts === 0) continue;

    const posArr = new Float32Array(totalVerts * 3);
    const normArr = new Float32Array(totalVerts * 3);
    const uvArr = !isFlatCol ? new Float32Array(totalVerts * 2) : null;
    const colArr = needColor ? new Float32Array(totalVerts * 3) : null;
    let vOff = 0;

    for (const item of prepared) {
      const { g, cnt, r, gg, b } = item;
      const pAttr = g.attributes.position;
      const nAttr = g.attributes.normal;
      const uAttr = g.attributes.uv;
      const cAttr = g.attributes.color;
      posArr.set(pAttr.array.subarray(0, cnt * 3), vOff * 3);
      normArr.set(nAttr.array.subarray(0, cnt * 3), vOff * 3);
      if (uvArr && uAttr) {
        uvArr.set(uAttr.array.subarray(0, cnt * 2), vOff * 2);
      }
      if (colArr) {
        if (cAttr) {
          const ca = cAttr.array;
          for (let i = 0; i < cnt; i++) {
            const si = i * 3;
            const di = (vOff + i) * 3;
            colArr[di] = ca[si] * r;
            colArr[di + 1] = ca[si + 1] * gg;
            colArr[di + 2] = ca[si + 2] * b;
          }
        } else {
          for (let i = 0; i < cnt; i++) {
            const di = (vOff + i) * 3;
            colArr[di] = r;
            colArr[di + 1] = gg;
            colArr[di + 2] = b;
          }
        }
      }
      vOff += cnt;
      g.dispose();
    }

    const mergedGeo = new THREE.BufferGeometry();
    mergedGeo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
    mergedGeo.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
    if (uvArr) {
      mergedGeo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
    }
    if (colArr) {
      mergedGeo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
    }
    mergedGeo.computeBoundingSphere();

    const mergedMat = isFlatCol
      ? _getStaticFlatMat(flatProfile, flatVibrant, sample.material.side)
      : sample.material;
    const mergedMesh = new THREE.Mesh(mergedGeo, mergedMat);
    mergedMesh.castShadow = sample.castShadow;
    mergedMesh.receiveShadow = sample.receiveShadow;
    mergedMesh.matrixAutoUpdate = false;
    if (!isRaycastable) {
      mergedMesh.raycast = () => {};
    } else {
      mergedMesh.userData.isStaticWorldBatch = true;
    }
    batchGroup.add(mergedMesh);

    for (const m of list) {
      m.visible = false;
      batchGroup.userData.hiddenSources.push(m);
    }
  }

  return batchGroup;
}

export function disposeStaticWorldBatch(batchGroup) {
  if (!batchGroup) return;
  const hidden = batchGroup.userData?.hiddenSources;
  if (Array.isArray(hidden)) {
    for (const m of hidden) {
      if (m) m.visible = true;
    }
    hidden.length = 0;
  }
  for (const ch of batchGroup.children) {
    if (ch.isMesh && ch.geometry && !ch.geometry.userData?.shared) {
      ch.geometry.dispose();
    }
  }
  if (batchGroup.parent) {
    batchGroup.parent.remove(batchGroup);
  }
}

export function disposeTileGroup(group) {
  if (!group) return;
  group.traverse(obj => {
    if (obj.isMesh && obj.geometry && !obj.geometry.userData?.shared) {
      obj.geometry.dispose();
    }
  });
}

/**
 * 柔和边缘与轴向渐隐体积光锥材质（永不投射阴影、无硬切面）
 */
export function createVolumetricBeamMaterial(colorHex, initialOpacity = 0.03) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: initialOpacity },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        float axial = smoothstep(0.0, 0.88, vUv.y) * smoothstep(1.0, 0.88, vUv.y);
        float fresnelEdge = pow(abs(dot(normalize(vNormalView), normalize(vViewDir))), 2.15);
        float alpha = clamp(uOpacity * axial * fresnelEdge, 0.0, 1.0);
        vec3 coreTint = mix(uColor, vec3(1.0, 0.96, 0.84), smoothstep(0.55, 0.96, vUv.y) * 0.45);
        gl_FragColor = vec4(coreTint, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

/**
 * 分材质冷暗部 → 暖亮部色相偏移配置（吸收绘本/水彩笔触冷暖偏移原则，适配高明度海岸箱庭）
 */
export const WC_TONE_PROFILES = {
  default: {
    shadowTint: [0.94, 0.91, 1.05],
    shadowStrength: 0.52,
    litTint: [1.02, 1.01, 0.98],
    litStrength: 0.45,
  },
  foliage: {
    // 绿植/草地/树冠：背光微偏冷青绿，受光面偏暖黄绿，通透而不闷暗
    shadowTint: [0.85, 0.97, 1.04],
    shadowStrength: 0.56,
    litTint: [1.06, 1.04, 0.91],
    litStrength: 0.50,
  },
  stone: {
    // 石材/崖壁/石灯笼/道床：背光偏冷蓝灰，受光面偏暖米石
    shadowTint: [0.88, 0.93, 1.05],
    shadowStrength: 0.56,
    litTint: [1.05, 1.02, 0.93],
    litStrength: 0.48,
  },
  wood: {
    // 木构/树干/暖砖：背光偏炭紫阴翳，受光面偏暖赭黄
    shadowTint: [0.91, 0.88, 1.04],
    shadowStrength: 0.54,
    litTint: [1.06, 1.01, 0.92],
    litStrength: 0.48,
  },
};

const _WC_FOLIAGE_KEYS = new Set([
  'grass1', 'grass2', 'grass3',
  'treeVertexCol', 'pine', 'shrub', 'seaMoss', 'meadowFern',
  'sakura1', 'sakura2', 'maple1', 'maple2',
  'meadowFlowerPink', 'meadowFlowerGold', 'meadowFlowerSky', 'meadowFlowerCream',
]);
const _WC_STONE_KEYS = new Set([
  'stone', 'stoneDark', 'roadStone', 'roadTrim', 'ballast',
  'seaRock', 'seaRockDark', 'tetrapodConcrete', 'tetrapodConcreteDark',
]);
const _WC_WOOD_KEYS = new Set([
  'woodDark', 'woodWarm', 'woodLight', 'sleeper', 'trunk', 'brick', 'charcoal',
  'harborBlue', 'harborCream', 'harborFish', 'harborBasket',
]);

export function resolveMaterialToneProfile(key) {
  if (_WC_FOLIAGE_KEYS.has(key)) return 'foliage';
  if (_WC_STONE_KEYS.has(key)) return 'stone';
  if (_WC_WOOD_KEYS.has(key)) return 'wood';
  return 'default';
}

/**
 * 旋转无关的树冠/植被三段式 AO 顶点色烘焙（冷暗部 → 基础中调 → 暖受光面）
 * 适配昼/黄昏/夜动态光照及随机朝向旋转，不产生错位死光。
 */
export function computeBakedFoliageVertexColor(baseCol, shadowCol, highlightCol, normY, aoFactor, target = new THREE.Color()) {
  const ny = Math.max(-1, Math.min(1, Number(normY) || 0));
  const ao = Math.max(0, Math.min(1, Number(aoFactor) || 0));
  const t = Math.max(0, Math.min(1, (0.5 * ny + 0.5) * (0.38 + 0.62 * ao)));
  if (t < 0.5) {
    const k = t * 2.0;
    target.setRGB(
      shadowCol.r + (baseCol.r - shadowCol.r) * k,
      shadowCol.g + (baseCol.g - shadowCol.g) * k,
      shadowCol.b + (baseCol.b - shadowCol.b) * k
    );
  } else {
    const k = (t - 0.5) * 2.0;
    target.setRGB(
      baseCol.r + (highlightCol.r - baseCol.r) * k,
      baseCol.g + (highlightCol.g - baseCol.g) * k,
      baseCol.b + (highlightCol.b - baseCol.b) * k
    );
  }
  return target;
}

/**
 * 为 MeshLambertMaterial 注入三阶水彩卡通着色（分材质冷暖色相偏移、微手绘斜纹 + 草地世界空间渐变斑驳）
 */
export function applyWatercolorToon(mat, opts = {}) {
  if (!mat || !mat.isMeshLambertMaterial || mat.userData?.wcToonApplied) return mat;
  const grassMode = Boolean(opts.grassMode);
  const vibrant = Boolean(opts.vibrant);
  const sheen = Math.max(0, Number(opts.sheen) || 0);
  const gloss = Math.max(4, Number(opts.gloss) || 28);
  const toneProfile = WC_TONE_PROFILES[opts.toneProfile] ? opts.toneProfile : 'default';
  const profile = WC_TONE_PROFILES[toneProfile];
  mat.userData = {
    ...(mat.userData || {}),
    wcToonApplied: true,
    wcGrassMode: grassMode,
    wcVibrant: vibrant,
    wcSheen: sheen,
    wcToneProfile: toneProfile,
  };
  mat.customProgramCacheKey = () =>
    grassMode
      ? `wc_toon_${toneProfile}_grass_v7`
      : (sheen > 0
          ? `wc_toon_${toneProfile}_sheen_${Math.round(sheen * 100)}_${Math.round(gloss)}_v7`
          : (vibrant ? `wc_toon_${toneProfile}_vibrant_v7` : `wc_toon_${toneProfile}_std_v7`));

  const shVec = `vec3(${profile.shadowTint[0].toFixed(3)}, ${profile.shadowTint[1].toFixed(3)}, ${profile.shadowTint[2].toFixed(3)})`;
  const shStr = profile.shadowStrength.toFixed(3);
  const litVec = `vec3(${profile.litTint[0].toFixed(3)}, ${profile.litTint[1].toFixed(3)}, ${profile.litTint[2].toFixed(3)})`;
  const litStr = profile.litStrength.toFixed(3);

  mat.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec3 vWcWorldPos;\n' + shader.vertexShader.replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      vec4 _wcWp = vec4( transformed, 1.0 );
      #ifdef USE_INSTANCING
        _wcWp = instanceMatrix * _wcWp;
      #endif
      _wcWp = modelMatrix * _wcWp;
      vWcWorldPos = _wcWp.xyz;`
    );

    const fragHelpers = /* glsl */ `
varying vec3 vWcWorldPos;
float _wcHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}
float _wcNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(_wcHash(i), _wcHash(i + vec2(1.0, 0.0)), u.x),
    mix(_wcHash(i + vec2(0.0, 1.0)), _wcHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
`;
    let frag = fragHelpers + shader.fragmentShader;

    if (grassMode) {
      frag = frag.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float _wcG1 = _wcNoise(vWcWorldPos.xz * 0.38);
        float _wcG2 = _wcNoise(vWcWorldPos.xz * 1.15 + vec2(4.3, -2.7));
        float _wcMeadow = clamp(_wcG1 * 0.68 + _wcG2 * 0.32, 0.0, 1.0);
        vec3 _wcGrassTint = mix(vec3(0.94, 0.98, 0.93), vec3(1.05, 1.04, 0.93), _wcMeadow);
        diffuseColor.rgb *= _wcGrassTint;
        float _wcBaseL = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(_wcBaseL), 0.09);`
      );
    } else if (vibrant) {
      frag = frag.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float _wcBaseL = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
        diffuseColor.rgb = max(vec3(0.0), mix(vec3(_wcBaseL), diffuseColor.rgb, 1.07));`
      );
    } else {
      frag = frag.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float _wcBaseL = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(_wcBaseL), 0.09);`
      );
    }

    frag = frag.replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>
      vec3 _wcAlbedo = max(diffuseColor.rgb, vec3(0.03));
      vec3 _wcDirRatio = reflectedLight.directDiffuse / _wcAlbedo;
      float _wcLuma = dot(_wcDirRatio, vec3(0.299, 0.587, 0.114));
      vec3 _wcLightHue = _wcDirRatio / max(_wcLuma, 0.001);
      float _wcGain = 0.14 + smoothstep(0.06, 0.24, _wcLuma) * 0.42 + smoothstep(0.36, 0.58, _wcLuma) * 0.44;
      float _wcNightScale = smoothstep(0.0, 0.45, _wcLuma);
      float _wcToonMag = mix(_wcLuma, _wcGain * mix(0.36, 0.74, _wcNightScale), 0.44);
      float _wcFinalMag = _wcLuma > 0.76 ? _wcLuma * 0.98 : _wcToonMag;
      reflectedLight.directDiffuse = _wcAlbedo * _wcLightHue * _wcFinalMag;

      float _wcShadowAmt = 1.0 - smoothstep(0.06, 0.28, _wcLuma);
      float _wcHatch = 0.985 + 0.015 * sin((vWcWorldPos.x + vWcWorldPos.z + vWcWorldPos.y) * 18.0);
      vec3 _wcShadowTint = mix(vec3(1.0), ${shVec} * _wcHatch, _wcShadowAmt * ${shStr});
      reflectedLight.indirectDiffuse *= _wcShadowTint;

      float _wcLitAmt = smoothstep(0.42, 0.64, _wcLuma);
      reflectedLight.directDiffuse *= mix(vec3(1.0), ${litVec}, _wcLitAmt * ${litStr});${sheen > 0 ? `
      #if NUM_DIR_LIGHTS > 0
        vec3 _wcV = normalize(vViewPosition);
        vec3 _wcH = normalize(directionalLights[0].direction + _wcV);
        float _wcSpec = pow(max(dot(normal, _wcH), 0.0), ${gloss.toFixed(1)});
        float _wcRim = pow(1.0 - max(dot(normal, _wcV), 0.0), 3.2);
        float _wcSpecMask = smoothstep(0.08, 0.32, _wcLuma);
        reflectedLight.directDiffuse += directionalLights[0].color * (_wcSpec * ${(sheen * 0.42).toFixed(3)} + _wcRim * ${(sheen * 0.14).toFixed(3)}) * _wcSpecMask;
      #endif` : ''}`
    );

    shader.fragmentShader = frag;
  };
  mat.needsUpdate = true;
  return mat;
}

/**
 * 共享材质库与动态引用管理器
 */
export class SceneAssets {
  constructor() {
    this.mats = {};
    this.geos = {};
    this.emissiveWindows = []; // 夜晚自动点亮的窗户/灯箱
    this.emissiveLanterns = []; // 暖红/橙灯笼与桥灯
    this.createSharedMaterials();
  }

  mat(key, factory) {
    if (!this.mats[key] && typeof factory === 'function') {
      const m = factory();
      if (m && m.isMeshLambertMaterial && !m.transparent && key !== 'tunnelDark' && key !== 'tunnelLiner') {
        const isRoof = key.startsWith('roof_');
        const isAccent =
          key === 'vermilion' ||
          key === 'yellowSign' ||
          key === 'redAlert' ||
          key === 'onsenNorenMat' ||
          key === 'catOrange' ||
          key === 'treeVertexCol' ||
          key === 'meadowFlowerPink' ||
          key === 'meadowFlowerGold' ||
          key === 'meadowFlowerSky' ||
          key === 'meadowFlowerCream' ||
          isRoof;
        applyWatercolorToon(m, {
          grassMode: key === 'grass1' || key === 'grass2' || key === 'grass3',
          vibrant: isAccent,
          sheen: isRoof ? 0.28 : 0,
          gloss: 24.0,
          toneProfile: resolveMaterialToneProfile(key),
        });
      }
      this.mats[key] = m;
    }
    return this.mats[key];
  }

  geo(key, factory) {
    if (!this.geos[key]) {
      const g = factory();
      if (!g.userData) g.userData = {};
      g.userData.shared = true;
      this.geos[key] = g;
    }
    return this.geos[key];
  }

  createSharedMaterials() {
    // 1. 程序化绘本纹理集合（哑光卡纸/黏土采用轻量 Lambert 材质，跳过无用 bumpMap 开销）
    const texOpts = { bump: false };
    const grassTex1 = createGroundTextures('#92c46e', 'grass', texOpts);
    const grassTex2 = createGroundTextures('#80b563', 'grass', texOpts);
    const grassTex3 = createGroundTextures('#a6d280', 'grass', texOpts);
    const sandTex = createGroundTextures('#f7e8c4', 'sand', texOpts);
    const ballastTex = createGroundTextures('#88827a', 'ballast', texOpts);

    const cliffTex = createStoneMasonryTextures('#d4c7b4', 'cliffStone', texOpts);
    const cliffDarkTex = createStoneMasonryTextures('#b3a596', 'cliffStone', texOpts);
    const cobbleTex = createStoneMasonryTextures('#dfd9cd', 'cobble', texOpts);
    const cobbleTrimTex = createStoneMasonryTextures('#bdb5a7', 'cobble', texOpts);
    const brickTex = createStoneMasonryTextures('#bf5b48', 'brick', texOpts);

    const woodDarkTex = createWoodPlankTextures('#6e4831', 6, false, texOpts);
    const woodWarmTex = createWoodPlankTextures('#a67048', 6, false, texOpts);
    const woodLightTex = createWoodPlankTextures('#dab186', 6, true, texOpts);
    const sleeperTex = createWoodPlankTextures('#644632', 4, false, texOpts);
    const trunkTex = createWoodPlankTextures('#745240', 8, true, texOpts);

    const creamTex = createPlasterTextures('#fbf5e8', texOpts);
    const plasterTex = createPlasterTextures('#f7efe0', texOpts);
    const whiteTex = createPlasterTextures('#f6f0e4', texOpts);
    const winTex = createWindowGridTextures();
    const vendTex = createVendingTexture();

    // 地形与自然材质（纸艺哑光底，让建筑与绿意主色更突出）
    this.mat('grass1', () => new THREE.MeshLambertMaterial({ map: grassTex1.map }));
    this.mat('grass2', () => new THREE.MeshLambertMaterial({ map: grassTex2.map }));
    this.mat('grass3', () => new THREE.MeshLambertMaterial({ map: grassTex3.map }));
    this.mat('sand', () => new THREE.MeshLambertMaterial({ map: sandTex.map }));
    this.mat('stone', () => new THREE.MeshLambertMaterial({ map: cliffTex.map }));
    this.mat('stoneDark', () => new THREE.MeshLambertMaterial({ map: cliffDarkTex.map }));
    this.mat('foam', () => new THREE.MeshLambertMaterial({ color: '#f2fafc', transparent: true, opacity: 0.78 }));
    this.mat('seaRock', () => new THREE.MeshLambertMaterial({ color: '#7e8e94' }));
    this.mat('seaRockDark', () => new THREE.MeshLambertMaterial({ color: '#617178' }));
    this.mat('seaMoss', () => new THREE.MeshLambertMaterial({ color: '#6ca360' }));
    this.mat('tetrapodConcrete', () => new THREE.MeshLambertMaterial({ color: '#cbc8c0' }));
    this.mat('tetrapodConcreteDark', () => new THREE.MeshLambertMaterial({ color: '#b4b2aa' }));
    this.mat('contactShadow', () => new THREE.MeshBasicMaterial({
      map: createContactShadowTexture(),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }));

    // 铁轨、道床、隧道、桥木材质（仅金属铁轨保留 Standard+IBL 高光）
    this.mat('ballast', () => new THREE.MeshLambertMaterial({ map: ballastTex.map }));
    this.mat('sleeper', () => new THREE.MeshLambertMaterial({ map: sleeperTex.map }));
    this.mat('steel', () => new THREE.MeshStandardMaterial({ color: '#c4cdd6', metalness: 0.64, roughness: 0.36 }));
    this.mat('woodDark', () => new THREE.MeshLambertMaterial({ map: woodDarkTex.map }));
    this.mat('woodWarm', () => new THREE.MeshLambertMaterial({ map: woodWarmTex.map }));
    this.mat('woodLight', () => new THREE.MeshLambertMaterial({ map: woodLightTex.map }));
    this.mat('brick', () => new THREE.MeshLambertMaterial({ map: brickTex.map }));
    this.mat('catenaryPole', () => new THREE.MeshLambertMaterial({ color: '#5f6b75' }));
    this.mat('catenaryWire', () => new THREE.MeshLambertMaterial({ color: '#3d434a' }));
    this.mat('tunnelDark', () => new THREE.MeshLambertMaterial({ color: '#241c18' }));
    this.mat('tunnelLiner', () => new THREE.MeshLambertMaterial({ color: '#422d26' }));
    this.mat('tunnelLamp', () => new THREE.MeshStandardMaterial({ color: '#ffe5a8', emissive: '#ffbe55', emissiveIntensity: 1.85, roughness: 0.3 }));

    // 道路与红桥
    this.mat('roadStone', () => new THREE.MeshLambertMaterial({ map: cobbleTex.map }));
    this.mat('roadTrim', () => new THREE.MeshLambertMaterial({ map: cobbleTrimTex.map }));
    this.mat('vermilion', () => new THREE.MeshLambertMaterial({ color: '#e64f3e' }));
    this.mat('yellowSign', () => new THREE.MeshLambertMaterial({ color: '#f7c93e' }));
    this.mat('redAlert', () => new THREE.MeshLambertMaterial({ color: '#ea4338' }));

    // 建筑通用材质与专用装饰贴图（仅铜/水面/窗贴图保留 Standard+IBL）
    this.mat('wallCream', () => new THREE.MeshLambertMaterial({ map: creamTex.map }));
    this.mat('wallPlaster', () => new THREE.MeshLambertMaterial({ map: plasterTex.map }));
    this.mat('white', () => new THREE.MeshLambertMaterial({ map: whiteTex.map }));
    this.mat('charcoal', () => new THREE.MeshLambertMaterial({ color: '#3c3430' }));
    const charcoalRoofTex = createRoofTileTextures('#414c5c', texOpts);
    this.mat('roof_charcoal', () => new THREE.MeshLambertMaterial({ map: charcoalRoofTex.map }));
    this.mat('copper', () => new THREE.MeshStandardMaterial({ color: '#9c7846', metalness: 0.56, roughness: 0.38 }));
    this.mat('paperWhite', () => new THREE.MeshLambertMaterial({ color: '#faf6ed', side: THREE.DoubleSide }));
    this.mat('onsenWater', () => new THREE.MeshStandardMaterial({ color: '#75ccd6', roughness: 0.22, metalness: 0.1 }));
    this.mat('catOrange', () => new THREE.MeshLambertMaterial({ color: '#f29b42' }));
    this.mat('harborBlue', () => new THREE.MeshLambertMaterial({ color: '#4d7ea8' }));
    this.mat('harborCream', () => new THREE.MeshLambertMaterial({ color: '#f5f1e6' }));
    this.mat('harborFish', () => new THREE.MeshLambertMaterial({ color: '#b4c6d4' }));
    this.mat('harborBasket', () => new THREE.MeshLambertMaterial({ color: '#c9a36a' }));

    this.mat('stationSignMat', () => new THREE.MeshStandardMaterial({ map: createStationSignTexture(), roughness: 0.58, metalness: 0.1 }));
    this.mat('onsenNorenMat', () => new THREE.MeshLambertMaterial({ map: createOnsenNorenTexture('#e24c3b'), side: THREE.DoubleSide }));

    // 植物色（明快点缀色 + 草坡零星野花高饱和点缀）
    this.mat('trunk', () => new THREE.MeshLambertMaterial({ map: trunkTex.map }));
    this.mat('sakura1', () => new THREE.MeshLambertMaterial({ color: '#ff9fc0' }));
    this.mat('sakura2', () => new THREE.MeshLambertMaterial({ color: '#f584ae' }));
    this.mat('maple1', () => new THREE.MeshLambertMaterial({ color: '#f26538' }));
    this.mat('maple2', () => new THREE.MeshLambertMaterial({ color: '#ffa33d' }));
    this.mat('pine', () => new THREE.MeshLambertMaterial({ color: '#3e8558' }));
    this.mat('shrub', () => new THREE.MeshLambertMaterial({ color: '#64ad54' }));
    this.mat('meadowFlowerPink', () => new THREE.MeshLambertMaterial({ color: '#ff8ab4' }));
    this.mat('meadowFlowerGold', () => new THREE.MeshLambertMaterial({ color: '#f2d36b' }));
    this.mat('meadowFlowerSky', () => new THREE.MeshLambertMaterial({ color: '#78bdf5' }));
    this.mat('meadowFlowerCream', () => new THREE.MeshLambertMaterial({ color: '#f4efe0' }));
    this.mat('meadowFern', () => new THREE.MeshLambertMaterial({ color: '#5c9a63' }));
    this.mat('treeVertexCol', () => new THREE.MeshLambertMaterial({ vertexColors: true }));
    this.mat('satVertexCol', () => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    this.mat('edgeAo', () => new THREE.MeshBasicMaterial({
      map: createEdgeAoTexture(),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }));

    // 发光材质（支持木格栅透暖光与昼夜强弱调节）
    const winMat = new THREE.MeshStandardMaterial({
      map: winTex.map,
      emissive: '#ffce6e',
      emissiveMap: winTex.emissiveMap,
      emissiveIntensity: 0.16,
      roughness: 0.35,
    });
    this.mats['windowWarm'] = winMat;
    this.emissiveWindows.push(winMat);

    const lanternMat = new THREE.MeshLambertMaterial({
      color: '#ff9c5e',
      emissive: '#ff7b3b',
      emissiveIntensity: 0.55,
    });
    this.mats['lanternWarm'] = lanternMat;
    this.emissiveLanterns.push(lanternMat);

    const lampMat = new THREE.MeshLambertMaterial({
      color: '#fff1c4',
      emissive: '#ffd573',
      emissiveIntensity: 0.65,
    });
    this.mats['lampWarm'] = lampMat;
    this.emissiveLanterns.push(lampMat);

    const vendMat = new THREE.MeshStandardMaterial({
      map: vendTex.map,
      emissive: '#ffffff',
      emissiveMap: vendTex.emissiveMap,
      emissiveIntensity: 0.42,
      roughness: 0.35,
    });
    this.mats['vendingGlow'] = vendMat;
    this.emissiveWindows.push(vendMat);
  }

  getPaletteRoofMat(colorId) {
    const p = PALETTE_MAP[colorId] || PALETTE_MAP.slate;
    const roofHex = GHIBLI_ROOF_HEX[p.id] || p.hex;
    return this.mat(`roof_${p.id}`, () => {
      const { map } = createRoofTileTextures(roofHex, { bump: false });
      return new THREE.MeshLambertMaterial({ map });
    });
  }

  setNightGlow(nightAmount) {
    // nightAmount: 0 (白天), 0.55 (黄昏), 1.0 (夜晚)
    for (const m of this.emissiveWindows) {
      m.emissiveIntensity = 0.12 + nightAmount * 1.45;
    }
    for (const m of this.emissiveLanterns) {
      m.emissiveIntensity = 0.45 + nightAmount * 1.65;
    }
  }
}

/**
 * 制作黄铜铭牌 CanvasTexture
 */
function createPlaqueTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  // 黄铜拉丝底色
  const grad = ctx.createLinearGradient(0, 0, 512, 128);
  grad.addColorStop(0, '#d7b25a');
  grad.addColorStop(0.5, '#f0d484');
  grad.addColorStop(1, '#b88f3b');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 128);

  // 边框与铆钉
  ctx.strokeStyle = '#6f511c';
  ctx.lineWidth = 6;
  ctx.strokeRect(10, 10, 492, 108);
  ctx.fillStyle = '#5e4214';
  for (const [rx, ry] of [[24, 24], [488, 24], [24, 104], [488, 104]]) {
    ctx.beginPath();
    ctx.arc(rx, ry, 5, 0, Math.PI * 2);
    ctx.fill();
  }

  // 文字
  ctx.fillStyle = '#3b2809';
  ctx.font = 'bold 34px "Microsoft YaHei", "PingFang SC", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('潮音电车箱 · SHIO-OTO', 256, 52);
  ctx.font = '600 18px Georgia, serif';
  ctx.fillStyle = '#593d12';
  ctx.fillText('SEASIDE MINIATURE RAILWAY DIORAMA', 256, 88);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 构建 3D 「瓶中浮空站台」圆形浮空岛底座、深锥岩底、碧海、穿球门环与透明玻璃球
 */
export function createDioramaBase(scene, assets) {
  const baseGroup = new THREE.Group();
  const radiusWater = BOTTLE_RADIUS + 0.11; // 8.96 for 18x18
  const sphereR = radiusWater + 0.99;       // 9.95
  const sphereCenterY = 0.25;
  const rockTopR = radiusWater + 0.12;      // 9.08
  const rockHeight = 6.8;
  const rimR = radiusWater + 0.09;          // 9.05
  const skyStartX = radiusWater + 0.04;     // 9.00
  const baseScale = radiusWater / 6.96;

  const brassMat = new THREE.MeshStandardMaterial({ color: '#d9b563', metalness: 0.66, roughness: 0.32 });
  const portalLampMat = new THREE.MeshStandardMaterial({
    color: '#fff2ba',
    emissive: '#ffd86b',
    emissiveIntensity: 0.75,
    roughness: 0.3,
  });
  const seabedMat = applyWatercolorToon(new THREE.MeshLambertMaterial({ color: '#2b6a8a' }));
  const stoneRimHiMat = assets?.mat('stone') || applyWatercolorToon(new THREE.MeshLambertMaterial({ color: '#c4b9a8' }));
  const mossMat = new THREE.MeshLambertMaterial({ color: '#68b256', flatShading: true });
  const mossDeepMat = new THREE.MeshLambertMaterial({ color: '#4f914a', flatShading: true });
  const mossBrightMat = new THREE.MeshLambertMaterial({ color: '#84c466', flatShading: true });
  const mossMergedMat =
    assets?.mat('mossVertexCol', () => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true })) ||
    applyWatercolorToon(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));

  // 1. 深邃 3D 浮空岛雕塑感层状海岸岩锥（阶状节理 + 暖陶红至暮紫水彩岩层色带）
  const rockGeo = new THREE.CylinderGeometry(rockTopR, 0.22, rockHeight, 44, 14, false);
  const rPos = rockGeo.attributes.position;
  const rCols = new Float32Array(rPos.count * 3);
  const cTop = new THREE.Color('#ebb998');
  const cUpper = new THREE.Color('#de9482');
  const cLower = new THREE.Color('#bf8192');
  const cTip = new THREE.Color('#927b9e');
  const tmpCol = new THREE.Color();
  const rockHalfH = rockHeight * 0.5;

  for (let i = 0; i < rPos.count; i++) {
    const x = rPos.getX(i);
    const y = rPos.getY(i);
    const z = rPos.getZ(i);
    const horizR = Math.hypot(x, z);
    const tDown = Math.max(0, Math.min(1, (rockHalfH - y) / rockHeight));
    let ledgeWave = 0;

    if (horizR > 0.08 && tDown > 0.03) {
      const theta = Math.atan2(z, x);
      const prof = Math.pow(Math.max(0, 1 - Math.pow(tDown, 1.42)), 0.64);
      const baseTargetR = Math.max(0.20, rockTopR * prof);
      const strataMask = Math.sin(tDown * Math.PI);
      ledgeWave = Math.sin(tDown * Math.PI * 5.0 + Math.sin(theta * 3.0) * 0.45);
      const crag = tDown < 0.95
        ? (
            Math.sin(theta * 5 + tDown * 3.8) * 0.56 +
            Math.cos(theta * 9 - tDown * 2.6) * 0.36 +
            Math.sin(theta * 14 + tDown * 6.0) * 0.16 +
            ledgeWave * 0.18
          ) * (0.72 * strataMask)
        : 0;
      const targetR = Math.max(0.18, baseTargetR + crag);
      const scale = targetR / horizR;
      rPos.setX(i, x * scale);
      rPos.setZ(i, z * scale);
    }

    if (tDown < 0.30) {
      tmpCol.lerpColors(cTop, cUpper, tDown / 0.30);
    } else if (tDown < 0.68) {
      tmpCol.lerpColors(cUpper, cLower, (tDown - 0.30) / 0.38);
    } else {
      tmpCol.lerpColors(cLower, cTip, (tDown - 0.68) / 0.32);
    }
    const creviceShade = Math.max(0.90, 1.0 - Math.max(0, -ledgeWave) * 0.08);
    tmpCol.multiplyScalar(creviceShade);
    rCols[i * 3] = tmpCol.r;
    rCols[i * 3 + 1] = tmpCol.g;
    rCols[i * 3 + 2] = tmpCol.b;
  }
  rockGeo.setAttribute('color', new THREE.BufferAttribute(rCols, 3));
  rockGeo.computeVertexNormals();

  const rockMat = applyWatercolorToon(new THREE.MeshLambertMaterial({
    vertexColors: true,
    flatShading: true,
  }), { toneProfile: 'stone' });
  const rockMesh = new THREE.Mesh(rockGeo, rockMat);
  rockMesh.position.y = WATER_Y - rockHalfH - 0.05;
  rockMesh.castShadow = true;
  rockMesh.receiveShadow = true;
  baseGroup.add(rockMesh);

  // 1b. 7 处错落海蚀岩台与副岩柱（替换旧版 3 根呆板尖刺，合并单 Draw Call）
  const spireGroup = new THREE.Group();
  const spireUpperMat = applyWatercolorToon(new THREE.MeshLambertMaterial({ color: '#e0a68f', flatShading: true }));
  const spireMidMat = applyWatercolorToon(new THREE.MeshLambertMaterial({ color: '#c28696', flatShading: true }));
  const spireTipMat = applyWatercolorToon(new THREE.MeshLambertMaterial({ color: '#9a81a2', flatShading: true }));
  const buttressSpecs = [
    { angle: 0.72, radial: 5.55 * baseScale, topY: -0.75, h: 2.8, topR: 1.35, botR: 0.28, segs: 7 },
    { angle: 1.48, radial: 5.20 * baseScale, topY: -1.10, h: 3.1, topR: 1.05, botR: 0.22, segs: 6 },
    { angle: 2.24, radial: 5.40 * baseScale, topY: -0.95, h: 3.6, topR: 1.42, botR: 0.26, segs: 7 },
    { angle: 3.25, radial: 5.65 * baseScale, topY: -0.82, h: 2.6, topR: 1.18, botR: 0.25, segs: 6 },
    { angle: 4.18, radial: 5.05 * baseScale, topY: -1.25, h: 3.9, topR: 1.34, botR: 0.22, segs: 7 },
    { angle: 5.02, radial: 5.75 * baseScale, topY: -0.88, h: 2.4, topR: 1.08, botR: 0.26, segs: 6 },
    { angle: 5.80, radial: 5.25 * baseScale, topY: -1.02, h: 3.2, topR: 1.24, botR: 0.22, segs: 7 },
  ];
  for (let i = 0; i < buttressSpecs.length; i++) {
    const sp = buttressSpecs[i];
    const cx = Math.cos(sp.angle) * sp.radial;
    const cz = Math.sin(sp.angle) * sp.radial;
    const capShelf = new THREE.Mesh(
      new THREE.CylinderGeometry(sp.topR, sp.topR * 0.82, sp.h * 0.28, sp.segs),
      spireUpperMat
    );
    capShelf.position.set(cx, sp.topY - sp.h * 0.14, cz);
    capShelf.rotation.y = sp.angle;
    spireGroup.add(capShelf);

    const spireBody = new THREE.Mesh(
      new THREE.CylinderGeometry(sp.topR * 0.80, sp.botR, sp.h * 0.72, sp.segs),
      i % 2 === 0 ? spireMidMat : spireTipMat
    );
    spireBody.position.set(cx * 0.96, sp.topY - sp.h * 0.64, cz * 0.96);
    spireBody.rotation.y = sp.angle + 0.35;
    spireGroup.add(spireBody);
  }
  const mergedSpires = _mbMergeToVertexColoredMesh(spireGroup, rockMat);
  if (mergedSpires) {
    mergedSpires.castShadow = true;
    mergedSpires.receiveShadow = true;
    mergedSpires.raycast = () => {};
    baseGroup.add(mergedSpires);
  }
  spireUpperMat.dispose();
  spireMidMat.dispose();
  spireTipMat.dispose();

  const portalZ = (PORTAL_WEST.gz - HALF_GRID) * TILE_SIZE; // -0.5

  // 1c. 24 簇蓬松双色海岸垂苔与细藤蔓（合并单 Draw Call）
  const mossGroup = new THREE.Group();
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2 + 0.16;
    const vx = Math.cos(a) * (radiusWater - 0.01);
    const vz = Math.sin(a) * (radiusWater - 0.01);
    if (Math.abs(vz - portalZ) < 0.74 && Math.abs(vx) > radiusWater - 1.2) continue;
    if (vz > radiusWater - 0.65 && Math.abs(vx) < 0.95) continue;

    const cushionMat = i % 3 === 0 ? mossBrightMat : i % 2 === 0 ? mossMat : mossDeepMat;
    const rMain = 0.25 + (i % 3) * 0.05;
    const domeA = new THREE.Mesh(new THREE.IcosahedronGeometry(rMain, 1), cushionMat);
    domeA.scale.set(1.2, 0.72, 1.0);
    domeA.position.set(vx * 0.985, WATER_Y - 0.14, vz * 0.985);
    mossGroup.add(domeA);

    const sideA = a + (i % 2 === 0 ? 0.045 : -0.045);
    const domeB = new THREE.Mesh(new THREE.IcosahedronGeometry(rMain * 0.78, 0), i % 2 === 0 ? mossDeepMat : mossBrightMat);
    domeB.scale.set(1.05, 0.85, 0.95);
    domeB.position.set(Math.cos(sideA) * (radiusWater - 0.02), WATER_Y - 0.28, Math.sin(sideA) * (radiusWater - 0.02));
    mossGroup.add(domeB);

    const vineLen = 0.48 + (i % 4) * 0.22;
    const vine = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.012, vineLen, 5), mossDeepMat);
    vine.position.set(vx * 0.975, WATER_Y - 0.26 - vineLen * 0.5, vz * 0.975);
    mossGroup.add(vine);
  }
  const mergedMoss = _mbMergeToVertexColoredMesh(mossGroup, mossMergedMat);
  if (mergedMoss) {
    mergedMoss.castShadow = false;
    mergedMoss.receiveShadow = true;
    mergedMoss.raycast = () => {};
    baseGroup.add(mergedMoss);
  }
  mossMat.dispose();
  mossDeepMat.dispose();
  mossBrightMat.dispose();

  // 1d. 5 块绕浮空锥体缓慢上下呼吸的层状悬浮小岩岛（每块合并单 Draw Call）
  const satellites = [];
  const satDefs = [
    { x: -4.9 * baseScale, y: -2.7, z: 3.6 * baseScale, r: 0.48, grass: true, phase: 0.3 },
    { x: 5.2 * baseScale, y: -3.4, z: 2.9 * baseScale, r: 0.50, grass: true, phase: 1.9 },
    { x: -3.8 * baseScale, y: -2.9, z: -4.5 * baseScale, r: 0.40, grass: true, phase: 3.4 },
    { x: 4.3 * baseScale, y: -4.3, z: -4.2 * baseScale, r: 0.44, grass: true, phase: 4.9 },
    { x: -1.1 * baseScale, y: -4.7, z: 4.9 * baseScale, r: 0.36, grass: false, phase: 5.7 },
  ];
  const satRockUpperMat = new THREE.MeshLambertMaterial({ color: '#e0a68f', flatShading: true });
  const satRockTipMat = new THREE.MeshLambertMaterial({ color: '#9e85a6', flatShading: true });
  const satGrassMat = new THREE.MeshLambertMaterial({ color: '#92c46e', flatShading: true });
  const satMergedMat =
    assets?.mat('satVertexCol') ||
    applyWatercolorToon(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
  for (const sd of satDefs) {
    const g = new THREE.Group();
    const topSlab = new THREE.Mesh(new THREE.CylinderGeometry(sd.r * 1.05, sd.r * 0.92, sd.r * 0.42, 7), satRockUpperMat);
    topSlab.position.y = sd.r * 0.25;
    g.add(topSlab);

    const botCone = new THREE.Mesh(new THREE.CylinderGeometry(sd.r * 0.88, sd.r * 0.14, sd.r * 0.95, 7), satRockTipMat);
    botCone.position.y = -sd.r * 0.42;
    botCone.rotation.y = 0.45;
    g.add(botCone);

    if (sd.grass) {
      const cap = new THREE.Mesh(new THREE.IcosahedronGeometry(sd.r * 0.92, 0), satGrassMat);
      cap.scale.set(1.12, 0.36, 1.04);
      cap.position.y = sd.r * 0.52;
      g.add(cap);
    }
    const mergedSat = _mbMergeToVertexColoredMesh(g, satMergedMat);
    if (mergedSat) {
      mergedSat.castShadow = false;
      mergedSat.receiveShadow = false;
      mergedSat.raycast = () => {};
    }
    g.position.set(sd.x, sd.y, sd.z);
    baseGroup.add(g);
    satellites.push({ group: g, baseY: sd.y, phase: sd.phase });
  }
  satRockUpperMat.dispose();
  satRockTipMat.dispose();
  satGrassMat.dispose();

  // 2. 圆形石碗护岸堤（合并为单个 Mesh，在东西穿球门与南瀑布处自动留出豁口）
  const rimGroup = new THREE.Group();
  const rimSegs = 80;
  for (let i = 0; i < rimSegs; i++) {
    const a = ((i + 0.5) / rimSegs) * Math.PI * 2;
    const rx = Math.cos(a) * rimR;
    const rz = Math.sin(a) * rimR;
    if (Math.abs(rz - portalZ) < 0.38 && Math.abs(rx) > radiusWater - 0.8) continue; // 东西铁路出口
    if (rz > radiusWater - 0.5 && Math.abs(rx) < 0.4) continue; // 南缘瀑布出口
    const segLen = (Math.PI * 2 * rimR) / rimSegs + 0.04;
    const stoneSeg = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, segLen), stoneRimHiMat);
    stoneSeg.position.set(rx, WATER_Y + 0.04, rz);
    stoneSeg.rotation.y = -a;
    stoneSeg.castShadow = true;
    stoneSeg.receiveShadow = true;
    rimGroup.add(stoneSeg);
  }
  mergeStaticGroupByMaterial(rimGroup);
  baseGroup.add(rimGroup);

  // 3. 圆形海底深盆与动态极坐标碧海圆盘
  const seabed = new THREE.Mesh(new THREE.CircleGeometry(radiusWater - 0.01, 56), seabedMat);
  seabed.rotation.x = -Math.PI / 2;
  seabed.position.y = 0.02;
  seabed.receiveShadow = true;
  baseGroup.add(seabed);

  const hitPlane = new THREE.Mesh(
    new THREE.CircleGeometry(radiusWater - 0.01, 56),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  hitPlane.rotation.x = -Math.PI / 2;
  hitPlane.position.y = WATER_Y;
  hitPlane.name = 'gridHitPlane';
  baseGroup.add(hitPlane);

  // 极坐标圆盘水体几何体，提升密格密度以承载交互式水波高度场与着色器涟漪
  const rings = 32;
  const sectors = 72;
  const vertCount = 1 + rings * sectors;
  const wPositions = new Float32Array(vertCount * 3);
  const wColors = new Float32Array(vertCount * 3);
  const shallowCol = new THREE.Color('#82ecec');
  const midCol = new THREE.Color('#42b8dc');
  const deepCol = new THREE.Color('#247cb5');
  const wColTmp = new THREE.Color();

  wPositions[0] = 0;
  wPositions[1] = 0;
  wPositions[2] = 0;
  wColors[0] = shallowCol.r;
  wColors[1] = shallowCol.g;
  wColors[2] = shallowCol.b;

  let vIdx = 1;
  for (let ri = 1; ri <= rings; ri++) {
    const frac = ri / rings;
    const rad = frac * radiusWater;
    if (frac < 0.62) wColTmp.lerpColors(shallowCol, midCol, frac / 0.62);
    else wColTmp.lerpColors(midCol, deepCol, (frac - 0.62) / 0.38);

    for (let si = 0; si < sectors; si++) {
      const th = (si / sectors) * Math.PI * 2;
      const vx = Math.cos(th) * rad;
      const vz = Math.sin(th) * rad;
      wPositions[vIdx * 3] = vx;
      wPositions[vIdx * 3 + 1] = 0;
      wPositions[vIdx * 3 + 2] = vz;
      wColors[vIdx * 3] = wColTmp.r;
      wColors[vIdx * 3 + 1] = wColTmp.g;
      wColors[vIdx * 3 + 2] = wColTmp.b;
      vIdx++;
    }
  }

  const wIndices = [];
  for (let si = 0; si < sectors; si++) {
    const next = (si + 1) % sectors;
    wIndices.push(0, 1 + next, 1 + si);
  }
  for (let ri = 1; ri < rings; ri++) {
    const rowA = 1 + (ri - 1) * sectors;
    const rowB = 1 + ri * sectors;
    for (let si = 0; si < sectors; si++) {
      const next = (si + 1) % sectors;
      const a = rowA + si;
      const b = rowA + next;
      const c = rowB + si;
      const d = rowB + next;
      wIndices.push(a, b, c, b, d, c);
    }
  }

  const waterGeo = new THREE.BufferGeometry();
  waterGeo.setAttribute('position', new THREE.BufferAttribute(wPositions, 3));
  waterGeo.setAttribute('color', new THREE.BufferAttribute(wColors, 3));
  waterGeo.setIndex(wIndices);
  waterGeo.computeVertexNormals();

  const waterUniforms = { uWaterTime: { value: 0 } };
  const waterMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    vertexColors: true,
    roughness: 0.16,
    metalness: 0.14,
    transparent: true,
    opacity: 0.86,
    depthWrite: false,
  });
  waterMat.onBeforeCompile = shader => {
    shader.uniforms.uWaterTime = waterUniforms.uWaterTime;
    shader.vertexShader = 'uniform float uWaterTime;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <beginnormal_vertex>',
      `float _wArgX = position.x * 1.1 + uWaterTime * 1.7;
      float _wArgZ = position.z * 1.3 + uWaterTime * 1.3;
      vec3 objectNormal = normalize(vec3(-0.0165 * cos(_wArgX), 1.0, 0.0156 * sin(_wArgZ)));`
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `vec3 transformed = vec3(position);
      transformed.y += sin(_wArgX) * 0.015 + cos(_wArgZ) * 0.012;`
    );
  };
  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.position.y = WATER_Y;
  waterMesh.receiveShadow = true;
  baseGroup.add(waterMesh);

  // 4. 南侧拱形溢流云瀑（流动 GLSL 着色器水纹 + 拉长落水条纹 + 翻涌底部云雾，depthWrite:false 免描边）
  const fallH = WATER_Y + 4.8;
  const fallSegsX = 8;
  const fallSegsY = 22;
  const fallVerts = [];
  const fallUvs = [];
  const fallIndices = [];

  for (let iy = 0; iy <= fallSegsY; iy++) {
    const ty = iy / fallSegsY; // 0=缺口顶部, 1=底部云雾
    const archCurve = 1.0 - Math.pow(1.0 - ty, 2.6);
    const wy = ty < 0.12
      ? WATER_Y + Math.sin((ty / 0.12) * Math.PI) * 0.025 - ty * 0.45
      : WATER_Y - 0.054 - ((ty - 0.12) / 0.88) * (fallH - 0.054);
    const wz = radiusWater - 0.12 + archCurve * 0.34;
    const halfW = 0.28 + ty * 0.16;
    for (let ix = 0; ix <= fallSegsX; ix++) {
      const tx = ix / fallSegsX;
      const wx = (tx - 0.5) * 2.0 * halfW;
      const bowZ = (1.0 - Math.abs(tx - 0.5) * 2.0) * 0.045;
      fallVerts.push(wx, wy, wz + bowZ);
      fallUvs.push(tx, ty);
    }
  }
  for (let iy = 0; iy < fallSegsY; iy++) {
    for (let ix = 0; ix < fallSegsX; ix++) {
      const a = iy * (fallSegsX + 1) + ix;
      const b = a + 1;
      const c = a + (fallSegsX + 1);
      const d = c + 1;
      fallIndices.push(a, c, b, b, c, d);
    }
  }

  const fallGeo = new THREE.BufferGeometry();
  fallGeo.setAttribute('position', new THREE.Float32BufferAttribute(fallVerts, 3));
  fallGeo.setAttribute('uv', new THREE.Float32BufferAttribute(fallUvs, 2));
  fallGeo.setIndex(fallIndices);
  fallGeo.computeVertexNormals();

  const fallMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uNightAmt: { value: 0 },
      uSunsetAmt: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uNightAmt;
      uniform float uSunsetAmt;
      varying vec2 vUv;

      float wfHash(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.17);
        return fract(p.x * p.y);
      }

      float wfNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(wfHash(i), wfHash(i + vec2(1.0, 0.0)), f.x),
          mix(wfHash(i + vec2(0.0, 1.0)), wfHash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      void main() {
        float edgeFeather = smoothstep(0.0, 0.22, vUv.x) * smoothstep(1.0, 0.78, vUv.x);
        float bottomFade = 1.0 - smoothstep(0.76, 1.0, vUv.y);
        float s1 = wfNoise(vec2(vUv.x * 11.0, vUv.y * 5.2 - uTime * 1.85));
        float s2 = wfNoise(vec2(vUv.x * 19.0 + 3.7, vUv.y * 8.4 - uTime * 2.55));
        float streaks = pow(clamp(s1 * 0.55 + s2 * 0.55, 0.0, 1.0), 1.45);
        float crestFoam = (1.0 - smoothstep(0.0, 0.16, vUv.y)) * (0.65 + 0.35 * s2);
        float foam = clamp(streaks * 0.85 + crestFoam, 0.0, 1.0);

        vec3 dayBase = vec3(0.56, 0.87, 0.96);
        vec3 sunsetBase = vec3(0.92, 0.69, 0.58);
        vec3 nightBase = vec3(0.30, 0.45, 0.69);
        vec3 waterCol = mix(dayBase, sunsetBase, clamp(uSunsetAmt, 0.0, 1.0));
        waterCol = mix(waterCol, nightBase, clamp(uNightAmt, 0.0, 1.0));

        vec3 foamCol = mix(vec3(0.95, 0.99, 1.0), vec3(1.0, 0.91, 0.82), clamp(uSunsetAmt, 0.0, 1.0) * 0.8);
        foamCol = mix(foamCol, vec3(0.72, 0.84, 0.98), clamp(uNightAmt, 0.0, 1.0) * 0.82);

        vec3 col = mix(waterCol, foamCol, foam * 0.78);
        float alpha = edgeFeather * bottomFade * (0.58 + foam * 0.32);
        if (alpha <= 0.02) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const fallRibbon = new THREE.Mesh(fallGeo, fallMat);
  fallRibbon.castShadow = false;
  fallRibbon.receiveShadow = false;
  fallRibbon.userData.noShadow = true;
  fallRibbon.raycast = () => {};
  baseGroup.add(fallRibbon);

  // 顶部溢口细白浪花条
  const crestMat = new THREE.MeshBasicMaterial({ color: '#f3fcff', transparent: true, opacity: 0.74, depthWrite: false });
  const crestMesh = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.045, 0.14), crestMat);
  crestMesh.position.set(0, WATER_Y + 0.016, radiusWater - 0.02);
  crestMesh.castShadow = false;
  crestMesh.userData.noShadow = true;
  crestMesh.raycast = () => {};
  baseGroup.add(crestMesh);

  // 28 条加速下落水丝粒子（随重力拉伸）
  const waterfallDrops = [];
  const dropGeo = new THREE.CylinderGeometry(0.018, 0.032, 0.14, 5);
  const dropMat = new THREE.MeshBasicMaterial({ color: '#eefcff', transparent: true, opacity: 0.70, depthWrite: false });
  const dropInst = new THREE.InstancedMesh(dropGeo, dropMat, 28);
  dropInst.castShadow = false;
  dropInst.receiveShadow = false;
  dropInst.raycast = () => {};
  dropInst.frustumCulled = false;
  baseGroup.add(dropInst);
  const dropDummy = new THREE.Object3D();
  for (let i = 0; i < 28; i++) {
    waterfallDrops.push({
      age: (i / 28) * 1.45,
      life: 1.45,
      ox: (Math.random() - 0.5) * 0.54,
      oz: radiusWater + 0.14 + Math.random() * 0.14,
    });
  }

  // 9 团在瀑布底端缓慢翻涌扩散的半透明云雾
  const mistMat = new THREE.MeshBasicMaterial({ color: '#f2fbff', transparent: true, opacity: 0.34, depthWrite: false });
  const mistPuffs = [];
  const mistGeo = new THREE.IcosahedronGeometry(0.36, 1);
  const mistInst = new THREE.InstancedMesh(mistGeo, mistMat, 9);
  mistInst.castShadow = false;
  mistInst.receiveShadow = false;
  mistInst.raycast = () => {};
  mistInst.frustumCulled = false;
  baseGroup.add(mistInst);
  for (let i = 0; i < 9; i++) {
    mistPuffs.push({
      age: (i / 9) * 2.2,
      life: 2.2,
      ox: ((i % 3) - 1) * 0.32,
      oz: radiusWater + 0.20 + (Math.floor(i / 3) - 1) * 0.16,
    });
  }
  const dropColDay = new THREE.Color('#eefcff');
  const dropColSunset = new THREE.Color('#ffe7d1');
  const dropColNight = new THREE.Color('#b6cff5');
  const mistColTmp = new THREE.Color();

  // 5. 东西金色穿球门环（去除发白玻璃球罩与赤道框，提升浮空海岛通透度）
  const portalRingGeo = new THREE.TorusGeometry(0.68, 0.055, 10, 24);
  const portalGroup = new THREE.Group();

  for (const pxPos of [-rimR, rimR]) {
    const pRing = new THREE.Mesh(portalRingGeo, brassMat);
    pRing.position.set(pxPos, RAIL_Y + 0.24, portalZ);
    pRing.rotation.y = Math.PI / 2;
    pRing.castShadow = false;
    pRing.raycast = () => {};
    portalGroup.add(pRing);

    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.085, 8, 8), portalLampMat);
    lamp.position.set(pxPos, RAIL_Y + 0.94, portalZ);
    lamp.castShadow = false;
    lamp.raycast = () => {};
    portalGroup.add(lamp);
  }
  mergeStaticGroupByMaterial(portalGroup);
  baseGroup.add(portalGroup);

  // 6. 球外渐隐天际轨道栈桥 (|x| = skyStartX..skyStartX+4.2) — 合并为单个 ShaderMesh
  const skyGroup = new THREE.Group();
  const sleeperBaseGeo = new THREE.BoxGeometry(0.06, 0.024, 0.34);
  const railBaseGeo = new THREE.BoxGeometry(0.30, 0.026, 0.026);
  const sleeperColMat = new THREE.MeshBasicMaterial({ color: '#6c4932' });
  const railColMat = new THREE.MeshBasicMaterial({ color: '#dce4ec' });
  for (const side of [-1, 1]) {
    for (let i = 0; i < 14; i++) {
      const frac = i / 14;
      const op = 0.85 * Math.pow(1 - frac, 1.35);
      if (op <= 0.03) continue;
      const wx = side * (skyStartX + (i + 0.5) * 0.3);

      const sl = new THREE.Mesh(sleeperBaseGeo, sleeperColMat);
      sl.position.set(wx, RAIL_Y - 0.02, portalZ);
      skyGroup.add(sl);

      for (const rzSide of [-0.12, 0.12]) {
        const rail = new THREE.Mesh(railBaseGeo, railColMat);
        rail.position.set(wx, RAIL_Y + 0.008, portalZ + rzSide);
        skyGroup.add(rail);
      }
    }
  }
  const skyFadeMat = new THREE.ShaderMaterial({
    vertexShader: `
      varying vec3 vColor;
      varying float vAbsX;
      void main() {
        vColor = color;
        vAbsX = abs(position.x);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vColor;
      varying float vAbsX;
      void main() {
        float frac = clamp((vAbsX - ${skyStartX.toFixed(2)}) / 4.2, 0.0, 1.0);
        float alpha = 0.85 * pow(max(0.0, 1.0 - frac), 1.35);
        if (alpha <= 0.02) discard;
        gl_FragColor = vec4(vColor, alpha);
      }
    `,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
  });
  const skyMesh = _mbMergeToVertexColoredMesh(skyGroup, skyFadeMat, { preserveRelative: false });
  if (skyMesh) {
    skyMesh.castShadow = false;
    skyMesh.receiveShadow = false;
    skyMesh.raycast = () => {};
    baseGroup.add(skyMesh);
  }
  sleeperBaseGeo.dispose();
  railBaseGeo.dispose();
  sleeperColMat.dispose();
  railColMat.dispose();

  scene.add(baseGroup);
  return {
    baseGroup,
    hitPlane,
    waterMesh,
    waterMat,
    radiusWater,
    updateWater(time) {
      waterUniforms.uWaterTime.value = time;
    },
    updateBottleAmbient(time, dt, nightAmt, sunsetAmt = 0) {
      portalLampMat.emissiveIntensity = 0.5 + sunsetAmt * 0.8 + nightAmt * 1.6;
      fallMat.uniforms.uTime.value = time;
      fallMat.uniforms.uNightAmt.value = nightAmt;
      fallMat.uniforms.uSunsetAmt.value = sunsetAmt;

      mistColTmp.copy(dropColDay).lerp(dropColSunset, Math.max(0, Math.min(1, sunsetAmt)));
      mistColTmp.lerp(dropColNight, Math.max(0, Math.min(1, nightAmt)));
      dropMat.color.copy(mistColTmp);
      mistMat.color.copy(mistColTmp);
      crestMat.color.copy(mistColTmp);

      for (const sat of satellites) {
        sat.group.position.y = sat.baseY + Math.sin(time * 1.4 + sat.phase) * 0.14;
      }
      for (let i = 0; i < waterfallDrops.length; i++) {
        const wd = waterfallDrops[i];
        wd.age += dt;
        if (wd.age >= wd.life) {
          wd.age = 0;
          wd.ox = (Math.random() - 0.5) * 0.54;
        }
        const prog = wd.age / wd.life;
        const accelY = prog * prog * 0.45 + prog * 0.55;
        dropDummy.position.set(wd.ox * (1 + prog * 0.35), WATER_Y - 0.12 - accelY * 4.85, wd.oz);
        dropDummy.rotation.set(0, 0, 0);
        dropDummy.scale.set(0.85 - prog * 0.25, 0.9 + prog * 2.1, 0.85 - prog * 0.25);
        dropDummy.updateMatrix();
        dropInst.setMatrixAt(i, dropDummy.matrix);
      }
      dropInst.instanceMatrix.needsUpdate = true;

      for (let i = 0; i < mistPuffs.length; i++) {
        const mp = mistPuffs[i];
        mp.age += dt;
        if (mp.age >= mp.life) {
          mp.age = 0;
        }
        const p = mp.age / mp.life;
        const swell = Math.sin(p * Math.PI);
        const sXZ = (0.75 + p * 1.05) * (0.45 + swell * 0.75);
        const sY = (0.45 + p * 0.55) * (0.45 + swell * 0.75);
        dropDummy.position.set(
          mp.ox * (1 + p * 0.9),
          -4.68 + Math.sin(time * 1.6 + i) * 0.10 - p * 0.25,
          mp.oz + p * 0.28
        );
        dropDummy.rotation.set(0, time * 0.35 + i, 0);
        dropDummy.scale.set(sXZ, sY, sXZ);
        dropDummy.updateMatrix();
        mistInst.setMatrixAt(i, dropDummy.matrix);
      }
      mistInst.instanceMatrix.needsUpdate = true;
    },
  };
}

function addCastShadow(obj) {
  obj.traverse(child => {
    if (child.isMesh) {
      if (child.userData?.noShadow) {
        child.castShadow = false;
        child.receiveShadow = false;
      } else if (child.userData?.noCastShadow) {
        child.castShadow = false;
        child.receiveShadow = true;
      } else {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    }
  });
  return obj;
}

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

  // 分支 A（65%）：随机分布位置与随机大小的海蚀礁石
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
      beach.userData = { interactType: 'terrain', gx, gz };
      group.add(beach);

      const grass = new THREE.Mesh(
        assets.geo('lv1_grass_coast', () => new THREE.BoxGeometry(1.0, 0.22, 1.0)),
        assets.mat('grass1')
      );
      grass.position.y = 0.34 + 0.11;
      grass.userData = { interactType: 'terrain', gx, gz };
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
      body.userData = { interactType: 'terrain', gx, gz };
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

    // 独立闪烁红灯材质（仅灯珠与栏杆臂保留 noMerge 动画）
    const redMat = new THREE.MeshStandardMaterial({
      color: '#5a1815',
      emissive: '#ff2b2b',
      emissiveIntensity: 0.1,
      roughness: 0.3,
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
  }
}

function addContactShadow(parent, assets, w, d, y = 0.008) {
  const geo = assets.geo('contact_ao_plane', () => {
    const g = new THREE.PlaneGeometry(1, 1);
    g.rotateX(-Math.PI / 2);
    return g;
  });
  const m = new THREE.Mesh(geo, assets.mat('contactShadow'));
  m.position.set(0, y, 0);
  m.scale.set(w, 1, d);
  m.userData.noShadow = true;
  m.raycast = () => {};
  parent.add(m);
  return m;
}

function buildBuildingPart(state, gx, gz, tile, group, assets, dynamicRefs, sceneContext = null) {
  if (tile.level === 0) return;
  const b = tile.building;
  const baseY = tile.level * LEVEL_H;
  const roofMat = assets.getPaletteRoofMat(b.color);
  const facing = getNearestFacingAngle(state, gx, gz, b.type === 'station');

  const bGroup = new THREE.Group();
  bGroup.position.set(0, baseY, 0);
  bGroup.rotation.y = facing;

  const aoSizes = {
    station: [0.98, 0.88],
    house: [0.94, 0.94],
    onsen: [0.98, 0.98],
    shrine: [0.92, 0.92],
    lighthouse: [0.82, 0.82],
  };
  const [aoW, aoD] = aoSizes[b.type] || [0.9, 0.9];
  addContactShadow(bGroup, assets, aoW, aoD, 0.008);

  if (b.type === 'station') {
    buildStationMesh(bGroup, roofMat, assets, gx, gz);
  } else if (b.type === 'house') {
    buildHouseMesh(state, gx, gz, b, bGroup, roofMat, assets, dynamicRefs, tile.level, sceneContext);
  } else if (b.type === 'onsen') {
    buildOnsenMesh(state, bGroup, roofMat, assets, gx, gz, baseY, dynamicRefs, sceneContext);
  } else if (b.type === 'shrine') {
    buildShrineMesh(bGroup, assets, gx, gz);
  } else if (b.type === 'lighthouse') {
    buildLighthouseMesh(bGroup, assets, gx, gz, baseY, dynamicRefs);
  }

  group.add(bGroup);
}

/**
 * 复用精雕构件 1：日式切妻和瓦屋顶（含微翘飞檐、大栋屋脊与鬼瓦、封实山墙、破风板与檐下椽木）
 */
function buildGabledJapaneseRoof(width, depth, height, roofMat, gableMat, assets, opts = {}) {
  const overhangX = opts.overhangX ?? 0.08;
  const overhangZ = opts.overhangZ ?? 0.08;
  const halfD = depth * 0.5;
  const run = halfD + overhangZ;
  const pitch = Math.atan2(height, halfD);
  const dy = Math.tan(pitch) * run;
  const slopeLen = Math.hypot(run, dy);
  const fullW = width + overhangX * 2;

  const rg = new THREE.Group();

  // 左右水密山墙三角体
  const gShape = new THREE.Shape();
  gShape.moveTo(-halfD, 0);
  gShape.lineTo(0, height);
  gShape.lineTo(halfD, 0);
  gShape.closePath();
  const gableW = Math.max(0.1, width - 0.014);
  const gableGeo = new THREE.ExtrudeGeometry(gShape, {
    depth: gableW,
    steps: 1,
    curveSegments: 1,
    bevelEnabled: false,
  });
  gableGeo.translate(0, 0, -gableW * 0.5);
  gableGeo.rotateY(Math.PI / 2);
  rg.add(new THREE.Mesh(gableGeo, gableMat));

  // 前后主瓦坡（绕 +X 旋转 +pitch 使 +Z 端自然下斜）
  const slopeGeo = new THREE.BoxGeometry(fullW, 0.036, slopeLen);
  const flareGeo = new THREE.BoxGeometry(fullW + 0.032, 0.024, 0.088);
  const bargeGeo = new THREE.BoxGeometry(0.024, 0.042, slopeLen * 0.98);
  const rafterGeo = new THREE.BoxGeometry(0.02, 0.02, slopeLen * 0.96);

  for (const side of [1, -1]) {
    const slope = new THREE.Mesh(slopeGeo, roofMat);
    slope.position.set(0, height - dy * 0.5 + 0.015, side * run * 0.5);
    slope.rotation.x = side * pitch;
    rg.add(slope);

    // 微翘飞檐外唇边
    const flare = new THREE.Mesh(flareGeo, roofMat);
    flare.position.set(0, height - dy + 0.018, side * (run + 0.024));
    flare.rotation.x = side * pitch * 0.34;
    flare.userData.noCastShadow = true;
    rg.add(flare);

    // 山墙两侧深木破风板
    for (const sx of [-fullW * 0.5 + overhangX * 0.35, fullW * 0.5 - overhangX * 0.35]) {
      const barge = new THREE.Mesh(bargeGeo, assets.mat('woodDark'));
      barge.position.set(sx, height - dy * 0.5 + 0.002, side * run * 0.5);
      barge.rotation.x = side * pitch;
      barge.userData.noCastShadow = true;
      rg.add(barge);
    }

    // 檐下露明小椽木
    for (let i = 0; i < 4; i++) {
      const rx = (-0.36 + (i / 3) * 0.72) * width;
      const rafter = new THREE.Mesh(rafterGeo, assets.mat('woodDark'));
      rafter.position.set(rx, height - dy * 0.5 - 0.012, side * run * 0.5);
      rafter.rotation.x = side * pitch;
      rafter.userData.noCastShadow = true;
      rg.add(rafter);
    }
  }

  // 立体屋脊大栋 + 两端鬼瓦封头
  const ridge = new THREE.Mesh(new THREE.BoxGeometry(fullW + 0.028, 0.052, 0.068), roofMat);
  ridge.position.set(0, height + 0.032, 0);
  rg.add(ridge);

  for (const sideX of [-1, 1]) {
    const oni = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.082, 0.078), assets.mat('charcoal'));
    oni.position.set(sideX * (fullW * 0.5 + 0.012), height + 0.048, 0);
    oni.rotation.z = sideX * -0.14;
    oni.userData.noCastShadow = true;
    rg.add(oni);
  }

  return rg;
}

/**
 * 复用精雕构件 2：立体木框格栅窗（外凸木框 + 突出窗台 + 格栅透暖光窗面）
 */
function buildFramedWindow(w, h, assets) {
  const wg = new THREE.Group();
  const glass = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.016), assets.mat('windowWarm'));
  glass.position.z = 0.008;
  glass.userData.noCastShadow = true;
  wg.add(glass);

  const frameMat = assets.mat('woodDark');
  const topBar = new THREE.Mesh(new THREE.BoxGeometry(w + 0.036, 0.02, 0.032), frameMat);
  topBar.position.set(0, h * 0.5 + 0.006, 0.012);
  topBar.userData.noCastShadow = true;
  wg.add(topBar);

  const sill = new THREE.Mesh(new THREE.BoxGeometry(w + 0.054, 0.022, 0.044), frameMat);
  sill.position.set(0, -h * 0.5 - 0.008, 0.016);
  sill.userData.noCastShadow = true;
  wg.add(sill);

  for (const sx of [-w * 0.5 - 0.008, w * 0.5 + 0.008]) {
    const sidePost = new THREE.Mesh(new THREE.BoxGeometry(0.02, h + 0.012, 0.03), frameMat);
    sidePost.position.set(sx, 0, 0.012);
    sidePost.userData.noCastShadow = true;
    wg.add(sidePost);
  }
  return wg;
}

/**
 * 复用精雕构件 3：和风推拉木格门 + 门前踏脚石阶
 */
function buildSlidingWoodDoor(w, h, assets) {
  const dg = new THREE.Group();
  const frameMat = assets.mat('woodDark');

  for (const sx of [-w * 0.5 - 0.01, w * 0.5 + 0.01]) {
    const jamb = new THREE.Mesh(new THREE.BoxGeometry(0.022, h + 0.01, 0.032), frameMat);
    jamb.position.set(sx, h * 0.5, 0.012);
    jamb.userData.noCastShadow = true;
    dg.add(jamb);
  }
  const lintel = new THREE.Mesh(new THREE.BoxGeometry(w + 0.044, 0.024, 0.036), frameMat);
  lintel.position.set(0, h + 0.008, 0.014);
  lintel.userData.noCastShadow = true;
  dg.add(lintel);

  for (let i = 0; i < 2; i++) {
    const leafW = w * 0.52;
    const lx = (i === 0 ? -1 : 1) * w * 0.23;
    const lz = i === 0 ? 0.008 : 0.017;
    const lowPanel = new THREE.Mesh(new THREE.BoxGeometry(leafW, h * 0.45, 0.014), assets.mat('woodWarm'));
    lowPanel.position.set(lx, h * 0.225, lz);
    lowPanel.userData.noCastShadow = true;
    dg.add(lowPanel);

    const shojiTop = new THREE.Mesh(new THREE.BoxGeometry(leafW, h * 0.52, 0.014), assets.mat('windowWarm'));
    shojiTop.position.set(lx, h * 0.72, lz);
    shojiTop.userData.noCastShadow = true;
    dg.add(shojiTop);
  }

  const stepStone = new THREE.Mesh(new THREE.BoxGeometry(w + 0.06, 0.026, 0.075), assets.mat('stone'));
  stepStone.position.set(0, 0.013, 0.038);
  stepStone.userData.noCastShadow = true;
  dg.add(stepStone);
  return dg;
}

function buildStationMesh(bGroup, roofMat, assets, gx, gz) {
  // 砌石侧壁月台基座 + 顶面石板铺装
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.11, 0.86), assets.mat('stone'));
  plinth.position.set(0, 0.055, 0.04);
  bGroup.add(plinth);

  const deck = new THREE.Mesh(new THREE.BoxGeometry(0.90, 0.024, 0.84), assets.mat('roadStone'));
  deck.position.set(0, 0.12, 0.04);
  bGroup.add(deck);

  // 月台警示黄边 + 左侧两级登台小石阶
  const warnLine = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.014, 0.055), assets.mat('yellowSign'));
  warnLine.position.set(0, 0.134, 0.425);
  warnLine.userData.noCastShadow = true;
  bGroup.add(warnLine);

  for (let st = 0; st < 2; st++) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.048, 0.24), assets.mat('roadTrim'));
    step.position.set(-0.48 - st * 0.05, 0.085 - st * 0.045, 0.24);
    step.userData.noCastShadow = true;
    bGroup.add(step);
  }

  // 昭和木造候车小屋（原木腰墙 + 奶油灰泥 + 外露角柱）
  const baseY = 0.132;
  const cx = -0.07;
  const cz = -0.14;
  const woodLower = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.13, 0.42), assets.mat('woodWarm'));
  woodLower.position.set(cx, baseY + 0.065, cz);
  woodLower.userData = { interactType: 'building', gx, gz };
  bGroup.add(woodLower);

  const plasterUpper = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.22, 0.40), assets.mat('wallCream'));
  plasterUpper.position.set(cx, baseY + 0.24, cz);
  plasterUpper.userData = { interactType: 'building', gx, gz };
  bGroup.add(plasterUpper);

  for (const sx of [-0.31, 0.31]) {
    for (const sz of [-0.20, 0.20]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.35, 0.038), assets.mat('woodDark'));
      post.position.set(cx + sx, baseY + 0.175, cz + sz);
      bGroup.add(post);
    }
  }

  // 立体格子窗 + 推拉木门 + 复古圆挂钟
  const win = buildFramedWindow(0.24, 0.145, assets);
  win.position.set(cx - 0.15, baseY + 0.21, cz + 0.205);
  bGroup.add(win);

  const door = buildSlidingWoodDoor(0.19, 0.22, assets);
  door.position.set(cx + 0.14, baseY, cz + 0.205);
  bGroup.add(door);

  const clockRim = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.046, 0.022, 12), assets.mat('charcoal'));
  clockRim.rotation.x = Math.PI / 2;
  clockRim.position.set(cx + 0.14, baseY + 0.295, cz + 0.21);
  clockRim.userData.noCastShadow = true;
  bGroup.add(clockRim);
  const clockFace = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.026, 12), assets.mat('white'));
  clockFace.rotation.x = Math.PI / 2;
  clockFace.position.set(cx + 0.14, baseY + 0.295, cz + 0.212);
  clockFace.userData.noCastShadow = true;
  bGroup.add(clockFace);

  // 小屋切妻瓦顶
  const mainRoof = buildGabledJapaneseRoof(0.66, 0.44, 0.21, roofMat, assets.mat('wallCream'), assets);
  mainRoof.position.set(cx, baseY + 0.35, cz);
  bGroup.add(mainRoof);

  // 月台前延斜雨棚 + 石础木柱 + 肘木斜撑 + 温暖吊灯
  const awning = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.036, 0.38), roofMat);
  awning.position.set(0, baseY + 0.32, 0.24);
  awning.rotation.x = 0.20;
  bGroup.add(awning);

  for (const px of [-0.34, 0.34]) {
    const stoneFoot = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.04, 0.045, 6), assets.mat('stoneDark'));
    stoneFoot.position.set(px, baseY + 0.022, 0.33);
    stoneFoot.userData.noCastShadow = true;
    bGroup.add(stoneFoot);

    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.026, 0.28, 6), assets.mat('woodDark'));
    col.position.set(px, baseY + 0.16, 0.33);
    bGroup.add(col);

    const strut = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.022, 0.12), assets.mat('woodDark'));
    strut.position.set(px, baseY + 0.26, 0.28);
    strut.rotation.x = -0.68;
    strut.userData.noCastShadow = true;
    bGroup.add(strut);
  }

  const lampHood = new THREE.Mesh(new THREE.ConeGeometry(0.042, 0.026, 8), assets.mat('charcoal'));
  lampHood.position.set(0, baseY + 0.29, 0.28);
  lampHood.userData.noCastShadow = true;
  bGroup.add(lampHood);
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.028, 8, 8), assets.mat('lampWarm'));
  bulb.position.set(0, baseY + 0.275, 0.28);
  bulb.userData.noCastShadow = true;
  bGroup.add(bulb);

  // 复古饮品自动贩卖机（带贴图正面展柜）
  const vendBody = new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.25, 0.105), assets.mat('white'));
  vendBody.position.set(0.355, baseY + 0.125, -0.16);
  bGroup.add(vendBody);
  const vendFront = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.244, 0.012), assets.mat('vendingGlow'));
  vendFront.position.set(0.355, baseY + 0.125, -0.104);
  vendFront.userData.noCastShadow = true;
  bGroup.add(vendFront);

  // 复古搪瓷「潮音町」双面站名立牌
  for (const sx of [-0.42, -0.26]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.27, 6), assets.mat('charcoal'));
    post.position.set(sx, baseY + 0.135, 0.17);
    post.userData.noCastShadow = true;
    bGroup.add(post);
  }
  const signBack = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.115, 0.018), assets.mat('charcoal'));
  signBack.position.set(-0.34, baseY + 0.22, 0.17);
  bGroup.add(signBack);
  const signFront = new THREE.Mesh(new THREE.BoxGeometry(0.232, 0.108, 0.006), assets.mat('stationSignMat'));
  signFront.position.set(-0.34, baseY + 0.22, 0.181);
  signFront.userData.noCastShadow = true;
  bGroup.add(signFront);

  // 站台木长椅（桌腿 + 座板 + 靠背）+ 小红邮筒
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.022, 0.095), assets.mat('woodWarm'));
  seat.position.set(0.04, baseY + 0.055, 0.24);
  seat.userData.noCastShadow = true;
  bGroup.add(seat);
  const backRest = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.045, 0.018), assets.mat('woodWarm'));
  backRest.position.set(0.04, baseY + 0.095, 0.20);
  backRest.rotation.x = -0.15;
  backRest.userData.noCastShadow = true;
  bGroup.add(backRest);
  for (const lx of [-0.06, 0.14]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.055, 0.085), assets.mat('woodDark'));
    leg.position.set(lx, baseY + 0.027, 0.24);
    leg.userData.noCastShadow = true;
    bGroup.add(leg);
  }

  const mailPost = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.032, 0.16, 8), assets.mat('vermilion'));
  mailPost.position.set(0.37, baseY + 0.08, 0.04);
  mailPost.userData.noCastShadow = true;
  bGroup.add(mailPost);
  const mailCap = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.068, 0.068), assets.mat('vermilion'));
  mailCap.position.set(0.37, baseY + 0.165, 0.04);
  mailCap.userData.noCastShadow = true;
  bGroup.add(mailCap);
}

function _mbAttachFestivalStallFacade(state, gx, gz, tileLevel, bGroup, assets, sceneContext) {
  let roadYaw = bGroup.rotation.y;
  for (const dir of DIRS) {
    const info = DIR_INFO[dir];
    const nx = gx + info.dx;
    const nz = gz + info.dz;
    const nb = state.getTile(nx, nz);
    if (nb && nb.road && nb.level === tileLevel && sceneContext?.festivalRoads?.has(`${nx},${nz}`)) {
      roadYaw = dir === DIR_S ? 0 : (dir === DIR_E ? Math.PI / 2 : (dir === DIR_N ? Math.PI : -Math.PI / 2));
      break;
    }
  }

  const stallGroup = new THREE.Group();
  stallGroup.rotation.y = roadYaw - bGroup.rotation.y;
  const yBase = 0.045;

  // 木制摊位柜台 + 支柱 + 红白条纹遮篷与暖帘 + 垂挂纸幡
  const counterBody = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.11, 0.12), assets.mat('woodWarm'));
  counterBody.position.set(0, yBase + 0.055, 0.42);
  stallGroup.add(counterBody);

  const counterTop = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.022, 0.15), assets.mat('woodLight'));
  counterTop.position.set(0, yBase + 0.12, 0.43);
  stallGroup.add(counterTop);

  for (const px of [-0.26, 0.26]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.24, 6), assets.mat('woodDark'));
    post.position.set(px, yBase + 0.18, 0.47);
    stallGroup.add(post);
  }

  for (let i = 0; i < 5; i++) {
    const sx = -0.22 + i * 0.11;
    const stripeMat = assets.mat(i % 2 === 0 ? 'vermilion' : 'wallCream');
    const canopyStripe = new THREE.Mesh(new THREE.BoxGeometry(0.108, 0.020, 0.16), stripeMat);
    canopyStripe.position.set(sx, yBase + 0.285, 0.44);
    canopyStripe.rotation.x = 0.22;
    stallGroup.add(canopyStripe);

    const norenStripe = new THREE.Mesh(new THREE.BoxGeometry(0.104, 0.050, 0.014), stripeMat);
    norenStripe.position.set(sx, yBase + 0.232, 0.492);
    stallGroup.add(norenStripe);
  }

  // 侧边挂帘纸幡
  const banner = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.12, 0.012), assets.mat('paperWhite'));
  banner.position.set(-0.295, yBase + 0.20, 0.475);
  stallGroup.add(banner);
  const bannerTop = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.016, 0.016), assets.mat('vermilion'));
  bannerTop.position.set(-0.295, yBase + 0.262, 0.475);
  stallGroup.add(bannerTop);

  // 按格子哈希分配 4 种夏日祭特色摊位小件
  const stallKind = ((gx * 37 + gz * 73) % 4 + 4) % 4;
  if (stallKind === 0) {
    // 0: 金鱼捞水盘
    const trayRim = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.026, 0.11), assets.mat('woodWarm'));
    trayRim.position.set(0, yBase + 0.144, 0.435);
    stallGroup.add(trayRim);
    const water = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.016, 0.082), assets.mat('onsenWater'));
    water.position.set(0, yBase + 0.152, 0.435);
    stallGroup.add(water);
    for (const [fx, fz] of [[-0.06, 0.425], [0.02, 0.445], [0.07, 0.43]]) {
      const fish = new THREE.Mesh(new THREE.SphereGeometry(0.012, 6, 5), assets.mat('catOrange'));
      fish.scale.set(1.4, 0.7, 0.85);
      fish.position.set(fx, yBase + 0.162, fz);
      stallGroup.add(fish);
    }
    const poiRing = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.006, 8), assets.mat('paperWhite'));
    poiRing.position.set(0.18, yBase + 0.136, 0.44);
    stallGroup.add(poiRing);
  } else if (stallKind === 1) {
    // 1: 苹果糖陈列架
    const rack = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.026, 0.075), assets.mat('woodWarm'));
    rack.position.set(0, yBase + 0.144, 0.435);
    stallGroup.add(rack);
    for (const ax of [-0.09, -0.03, 0.03, 0.09]) {
      const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.055, 5), assets.mat('woodLight'));
      stick.position.set(ax, yBase + 0.18, 0.435);
      stallGroup.add(stick);
      const apple = new THREE.Mesh(new THREE.SphereGeometry(0.022, 7, 6), assets.mat('redAlert'));
      apple.position.set(ax, yBase + 0.21, 0.435);
      stallGroup.add(apple);
    }
  } else if (stallKind === 2) {
    // 2: 狐狸面具展板
    const board = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.125, 0.016), assets.mat('woodWarm'));
    board.position.set(0, yBase + 0.195, 0.415);
    board.rotation.x = -0.18;
    stallGroup.add(board);
    for (const mx of [-0.095, 0, 0.095]) {
      const mask = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.052, 0.018), assets.mat('wallCream'));
      mask.position.set(mx, yBase + 0.195, 0.428);
      mask.rotation.x = -0.18;
      stallGroup.add(mask);
      for (const ex of [-0.017, 0.017]) {
        const ear = new THREE.Mesh(new THREE.ConeGeometry(0.012, 0.022, 4), assets.mat('vermilion'));
        ear.position.set(mx + ex, yBase + 0.228, 0.426);
        stallGroup.add(ear);
      }
    }
  } else {
    // 3: 夏日刨冰摊台
    const shaver = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.09, 0.068), assets.mat('onsenWater'));
    shaver.position.set(-0.13, yBase + 0.175, 0.435);
    stallGroup.add(shaver);
    for (const [cx, coneMatKey] of [[0.02, 'onsenWater'], [0.12, 'sakura1']]) {
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.018, 0.032, 7), assets.mat('white'));
      cup.position.set(cx, yBase + 0.148, 0.44);
      stallGroup.add(cup);
      const ice = new THREE.Mesh(new THREE.ConeGeometry(0.026, 0.042, 7), assets.mat(coneMatKey));
      ice.position.set(cx, yBase + 0.182, 0.44);
      stallGroup.add(ice);
    }
    const iceFlag = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.062, 0.010), assets.mat('onsenWater'));
    iceFlag.position.set(0.22, yBase + 0.21, 0.465);
    stallGroup.add(iceFlag);
  }

  stallGroup.traverse(o => {
    if (o.isMesh) {
      o.userData = { interactType: 'festival_stall', festivalStall: true, gx, gz, noCastShadow: true };
    }
  });
  bGroup.add(stallGroup);
}

function _mbAttachHarborStallFacade(state, gx, gz, tileLevel, bGroup, assets, sceneContext) {
  let roadYaw = bGroup.rotation.y;
  let foundCoastRoad = false;
  for (const dir of DIRS) {
    const info = DIR_INFO[dir];
    const nx = gx + info.dx;
    const nz = gz + info.dz;
    const nb = state.getTile(nx, nz);
    const matchingLevel = nb && nb.road && (nb.level === tileLevel || (nb.level === 0 && !nb.trackMask && tileLevel === 1));
    if (matchingLevel && sceneContext?.harborCoastRoads?.has(`${nx},${nz}`)) {
      roadYaw = _mbDirToYaw(dir);
      foundCoastRoad = true;
      break;
    }
  }
  if (!foundCoastRoad) {
    for (const dir of DIRS) {
      const info = DIR_INFO[dir];
      const nx = gx + info.dx;
      const nz = gz + info.dz;
      const nb = state.getTile(nx, nz);
      const matchingLevel = nb && nb.road && (nb.level === tileLevel || (nb.level === 0 && !nb.trackMask && tileLevel === 1));
      if (matchingLevel) {
        roadYaw = _mbDirToYaw(dir);
        break;
      }
    }
  }

  const stallGroup = new THREE.Group();
  stallGroup.rotation.y = roadYaw - bGroup.rotation.y;
  const yBase = 0.045;

  // 木制鲜鱼摊台与台面
  const counterBody = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.11, 0.12), assets.mat('woodWarm'));
  counterBody.position.set(0, yBase + 0.055, 0.42);
  stallGroup.add(counterBody);

  const counterTop = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.022, 0.15), assets.mat('woodLight'));
  counterTop.position.set(0, yBase + 0.12, 0.43);
  stallGroup.add(counterTop);

  for (const px of [-0.26, 0.26]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.24, 6), assets.mat('woodDark'));
    post.position.set(px, yBase + 0.18, 0.47);
    stallGroup.add(post);
  }

  // 蓝白条纹早市遮阳篷（#4d7ea8 / #f5f1e6）
  for (let i = 0; i < 5; i++) {
    const sx = -0.22 + i * 0.11;
    const stripeMat = assets.mat(i % 2 === 0 ? 'harborBlue' : 'harborCream');
    const canopyStripe = new THREE.Mesh(new THREE.BoxGeometry(0.108, 0.020, 0.165), stripeMat);
    canopyStripe.position.set(sx, yBase + 0.285, 0.44);
    canopyStripe.rotation.x = 0.24;
    stallGroup.add(canopyStripe);

    const valance = new THREE.Mesh(new THREE.BoxGeometry(0.104, 0.046, 0.014), stripeMat);
    valance.position.set(sx, yBase + 0.236, 0.494);
    stallGroup.add(valance);
  }

  // 冰鲜浅木盘 + 银鱼点缀
  const fishTray = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.024, 0.10), assets.mat('woodLight'));
  fishTray.position.set(-0.08, yBase + 0.142, 0.435);
  stallGroup.add(fishTray);
  const iceBed = new THREE.Mesh(new THREE.BoxGeometry(0.23, 0.012, 0.078), assets.mat('harborCream'));
  iceBed.position.set(-0.08, yBase + 0.152, 0.435);
  stallGroup.add(iceBed);
  for (const [fx, fz] of [[-0.14, 0.425], [-0.08, 0.442], [-0.02, 0.428]]) {
    const fish = new THREE.Mesh(new THREE.SphereGeometry(0.015, 6, 5), assets.mat('harborFish'));
    fish.scale.set(1.65, 0.55, 0.72);
    fish.position.set(fx, yBase + 0.163, fz);
    fish.rotation.y = 0.18;
    stallGroup.add(fish);
  }

  // 编织鱼篓与木框点缀
  const basket = new THREE.Mesh(new THREE.CylinderGeometry(0.050, 0.040, 0.068, 8), assets.mat('harborBasket'));
  basket.position.set(0.17, yBase + 0.162, 0.435);
  stallGroup.add(basket);
  const basketRim = new THREE.Mesh(new THREE.CylinderGeometry(0.054, 0.052, 0.012, 8), assets.mat('woodDark'));
  basketRim.position.set(0.17, yBase + 0.196, 0.435);
  stallGroup.add(basketRim);

  stallGroup.traverse(o => {
    if (o.isMesh) {
      o.userData = { interactType: 'harbor_market', harborStall: true, gx, gz, noCastShadow: true };
    }
  });
  bGroup.add(stallGroup);
}

function buildHouseMesh(state, gx, gz, b, bGroup, roofMat, assets, dynamicRefs, tileLevel = 1, sceneContext = null) {
  const floors = Math.max(1, Math.min(2, b.floors || 1));
  const nearRoad = DIRS.some(d => {
    const info = DIR_INFO[d];
    return state.getTile(gx + info.dx, gz + info.dz)?.road;
  });

  // 落地石砌台基
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.045, 0.70), assets.mat('stoneDark'));
  plinth.position.set(0, 0.0225, 0);
  bGroup.add(plinth);

  const yBase = 0.045;
  const h1 = 0.39;
  const dadoMat = b.variant === 2 ? assets.mat('woodDark') : assets.mat('woodWarm');
  const lowerWall = new THREE.Mesh(new THREE.BoxGeometry(0.70, 0.14, 0.66), dadoMat);
  lowerWall.position.set(0, yBase + 0.07, 0);
  lowerWall.userData = { interactType: 'building', gx, gz };
  bGroup.add(lowerWall);

  const upperWall = new THREE.Mesh(new THREE.BoxGeometry(0.69, h1 - 0.14, 0.65), assets.mat('wallCream'));
  upperWall.position.set(0, yBase + 0.14 + (h1 - 0.14) * 0.5, 0);
  upperWall.userData = { interactType: 'building', gx, gz };
  bGroup.add(upperWall);

  // 四角外露深木角柱
  for (const sx of [-0.34, 0.34]) {
    for (const sz of [-0.32, 0.32]) {
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.042, h1, 0.042), assets.mat('woodDark'));
      col.position.set(sx, yBase + h1 * 0.5, sz);
      bGroup.add(col);
    }
  }

  // 一层立体推拉木门与前后/侧立面格子窗
  const door = buildSlidingWoodDoor(0.18, 0.24, assets);
  door.position.set(-0.14, yBase, 0.328);
  bGroup.add(door);

  const win1 = buildFramedWindow(0.24, 0.15, assets);
  win1.position.set(0.14, yBase + 0.22, 0.328);
  bGroup.add(win1);

  for (const side of [-1, 1]) {
    const sideWin = buildFramedWindow(0.18, 0.13, assets);
    sideWin.position.set(side * 0.348, yBase + 0.22, 0.02);
    sideWin.rotation.y = side * Math.PI * 0.5;
    bGroup.add(sideWin);
  }

  // 街角小店（出挑木檐 + 斜撑 + 三幅暖帘 + 提灯）或住宅（花箱 + 小烟囱）
  if (b.variant === 0 || nearRoad) {
    const eave = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.036, 0.18), roofMat);
    eave.position.set(0, yBase + 0.33, 0.39);
    eave.rotation.x = 0.24;
    bGroup.add(eave);

    for (const bx of [-0.3, 0.3]) {
      const brace = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.022, 0.11), assets.mat('woodDark'));
      brace.position.set(bx, yBase + 0.28, 0.36);
      brace.rotation.x = -0.65;
      brace.userData.noCastShadow = true;
      bGroup.add(brace);
    }

    const norenMat = b.variant === 1 ? assets.mat('vermilion') : roofMat;
    for (const nx of [-0.21, -0.14, -0.07]) {
      const flap = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.085, 0.016), norenMat);
      flap.position.set(nx, yBase + 0.25, 0.42);
      flap.userData.noCastShadow = true;
      bGroup.add(flap);
    }
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.24, 6), assets.mat('woodLight'));
    rod.rotation.z = Math.PI / 2;
    rod.position.set(-0.14, yBase + 0.295, 0.42);
    rod.userData.noCastShadow = true;
    bGroup.add(rod);

    // 上下黑帽温暖红灯笼
    const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 8), assets.mat('lanternWarm'));
    lantern.scale.set(0.85, 1.25, 0.85);
    lantern.position.set(0.28, yBase + 0.24, 0.42);
    lantern.userData.noCastShadow = true;
    bGroup.add(lantern);
    for (const cy of [yBase + 0.285, yBase + 0.195]) {
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.012, 8), assets.mat('charcoal'));
      cap.position.set(0.28, cy, 0.42);
      cap.userData.noCastShadow = true;
      bGroup.add(cap);
    }
  } else {
    const pot = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.065, 0.09), assets.mat('woodWarm'));
    pot.position.set(0.14, yBase + 0.032, 0.38);
    bGroup.add(pot);
    const bush = new THREE.Mesh(new THREE.SphereGeometry(0.055, 6, 6), assets.mat('shrub'));
    bush.position.set(0.14, yBase + 0.085, 0.38);
    bGroup.add(bush);
    const flowerDot = new THREE.Mesh(new THREE.SphereGeometry(0.022, 6, 6), assets.mat('sakura1'));
    flowerDot.position.set(0.16, yBase + 0.125, 0.39);
    flowerDot.userData.noCastShadow = true;
    bGroup.add(flowerDot);

    const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.28, 0.085), assets.mat('brick'));
    chimney.position.set(-0.24, yBase + h1 + 0.14, -0.18);
    bGroup.add(chimney);
  }

  let roofBaseY = yBase + h1;
  let roofW = 0.71;
  let roofD = 0.66;
  const roofH = floors === 2 ? 0.23 : 0.25;

  if (floors === 2) {
    // 一二层之间周圈庇（腰檐）
    const beltEave = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.03, 0.15), roofMat);
    beltEave.position.set(0, roofBaseY - 0.01, 0.36);
    beltEave.rotation.x = 0.28;
    bGroup.add(beltEave);

    const h2 = 0.33;
    const body2 = new THREE.Mesh(new THREE.BoxGeometry(0.62, h2, 0.58), assets.mat('wallPlaster'));
    body2.position.set(0, roofBaseY + h2 * 0.5, -0.02);
    body2.userData = { interactType: 'building', gx, gz };
    bGroup.add(body2);

    const win2 = buildFramedWindow(0.32, 0.135, assets);
    win2.position.set(0, roofBaseY + 0.18, 0.273);
    bGroup.add(win2);

    // 二层日式木格栏阳台
    const balDeck = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.036, 0.11), assets.mat('woodDark'));
    balDeck.position.set(0, roofBaseY + 0.022, 0.32);
    bGroup.add(balDeck);
    const balRail = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.022, 0.024), assets.mat('woodWarm'));
    balRail.position.set(0, roofBaseY + 0.105, 0.365);
    balRail.userData.noCastShadow = true;
    bGroup.add(balRail);
    for (let i = 0; i < 6; i++) {
      const bx = -0.25 + (i / 5) * 0.50;
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.08, 0.018), assets.mat('woodDark'));
      post.position.set(bx, roofBaseY + 0.065, 0.365);
      post.userData.noCastShadow = true;
      bGroup.add(post);
    }

    roofBaseY += h2;
    roofW = 0.64;
    roofD = 0.58;
  }

  // 和风微翘飞檐切妻瓦顶
  const mainRoof = buildGabledJapaneseRoof(roofW, roofD, roofH, roofMat, assets.mat('wallPlaster'), assets);
  mainRoof.position.set(0, roofBaseY, floors === 2 ? -0.02 : 0);
  bGroup.add(mainRoof);

  // 停在屋脊上方打盹的小橘猫（带小翘尾巴，旋转视角一目了然）
  if ((gx * 7 + gz * 13) % 3 === 0) {
    const cat = new THREE.Group();
    cat.userData.noMerge = true;
    cat.position.set(0.16, roofBaseY + roofH + 0.075, floors === 2 ? -0.02 : 0);
    const cBody = new THREE.Mesh(new THREE.SphereGeometry(0.052, 8, 8), assets.mat('catOrange'));
    cBody.scale.set(1.2, 0.85, 0.9);
    cBody.userData = { interactType: 'cat', gx, gz };
    cat.add(cBody);
    const cHead = new THREE.Mesh(new THREE.SphereGeometry(0.038, 8, 8), assets.mat('catOrange'));
    cHead.position.set(0.048, 0.038, 0.015);
    cHead.userData = { interactType: 'cat', gx, gz };
    cat.add(cHead);
    for (const ez of [-0.018, 0.018]) {
      const ear = new THREE.Mesh(new THREE.ConeGeometry(0.014, 0.028, 4), assets.mat('catOrange'));
      ear.position.set(0.048, 0.075, 0.015 + ez);
      ear.userData.noCastShadow = true;
      cat.add(ear);
    }
    const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.012, 0.065, 5), assets.mat('catOrange'));
    tail.position.set(-0.055, 0.03, 0);
    tail.rotation.z = 0.65;
    tail.userData.noCastShadow = true;
    cat.add(tail);

    cat.traverse(o => {
      if (o.isMesh) {
        o.userData = { interactType: 'cat', gx, gz, noShadow: true };
      }
    });
    mergeStaticGroupByMaterial(cat, { gx, gz });
    bGroup.add(cat);
    dynamicRefs.cats.push({ mesh: cat, baseY: cat.position.y, gx, gz, bounceTimer: 0 });
  }

  const cellKey = `${gx},${gz}`;
  if (sceneContext?.festivalStalls?.has(cellKey)) {
    _mbAttachFestivalStallFacade(state, gx, gz, tileLevel, bGroup, assets, sceneContext);
  } else if (sceneContext?.harborStalls?.has(cellKey)) {
    _mbAttachHarborStallFacade(state, gx, gz, tileLevel, bGroup, assets, sceneContext);
  }
}

function _mbAttachSnowOnsenDecor(state, gx, gz, bGroup, assets) {
  // 1. 世界对齐外围低矮竹篱（仅在非道路侧布置，位于 0.465 外缘避免与既有汤屋/篱笆重面）
  const fenceGroup = new THREE.Group();
  fenceGroup.rotation.y = -bGroup.rotation.y;

  const nonRoadDirs = [];
  for (const dir of DIRS) {
    const info = DIR_INFO[dir];
    const nb = state.getTile(gx + info.dx, gz + info.dz);
    if (!nb || !nb.road) {
      nonRoadDirs.push(dir);
    }
  }

  for (const dir of nonRoadDirs) {
    const seg = new THREE.Group();
    seg.rotation.y = _mbDirToYaw(dir);
    for (let i = 0; i < 5; i++) {
      const bx = -0.32 + i * 0.16;
      const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.013, 0.23, 6), assets.mat('woodLight'));
      stalk.position.set(bx, 0.115, 0.465);
      seg.add(stalk);
    }
    for (const ry of [0.075, 0.185]) {
      const tieRail = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.016, 0.016), assets.mat('woodWarm'));
      tieRail.position.set(0, ry, 0.465);
      seg.add(tieRail);
    }
    for (const px of [-0.36, 0.36]) {
      const endPost = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.016, 0.26, 6), assets.mat('woodDark'));
      endPost.position.set(px, 0.13, 0.465);
      seg.add(endPost);
    }
    fenceGroup.add(seg);
  }

  fenceGroup.traverse(o => {
    if (o.isMesh) {
      o.userData = { interactType: 'snow_onsen', gx, gz, noCastShadow: true };
    }
  });
  bGroup.add(fenceGroup);

  // 2. 庭院暖光纸灯笼（置于露天庭院左侧空旷处，避开屋檐、石灯笼与汤池，复用 lanternWarm 接入昼夜暖光）
  // 3. 露天汤池旁原木浴凳、桧木浴桶与折巾（置于 bGroup 局部 (-0.26, 0, 0.42)）
  const bathProps = new THREE.Group();

  const lanternPositions = [
    [-0.43, 0.43],
    [-0.43, 0.08],
  ];
  for (const [lx, lz] of lanternPositions) {
    const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.017, 0.22, 6), assets.mat('woodDark'));
    stand.position.set(lx, 0.11, lz);
    bathProps.add(stand);

    const paperGlow = new THREE.Mesh(new THREE.BoxGeometry(0.060, 0.078, 0.060), assets.mat('lanternWarm'));
    paperGlow.position.set(lx, 0.258, lz);
    bathProps.add(paperGlow);

    const roof = new THREE.Mesh(new THREE.ConeGeometry(0.058, 0.034, 4), assets.mat('woodDark'));
    roof.position.set(lx, 0.314, lz);
    roof.rotation.y = Math.PI / 4;
    bathProps.add(roof);
  }

  const stoolTop = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.018, 0.072), assets.mat('woodWarm'));
  stoolTop.position.set(-0.26, 0.062, 0.42);
  bathProps.add(stoolTop);

  for (const lx of [-0.04, 0.04]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.056, 0.060), assets.mat('woodDark'));
    leg.position.set(-0.26 + lx, 0.030, 0.42);
    bathProps.add(leg);
  }

  const bucket = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.028, 0.042, 8), assets.mat('woodLight'));
  bucket.position.set(-0.28, 0.092, 0.415);
  bathProps.add(bucket);
  const bucketHoop = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.033, 0.008, 8), assets.mat('woodDark'));
  bucketHoop.position.set(-0.28, 0.096, 0.415);
  bathProps.add(bucketHoop);

  const towel = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.014, 0.036), assets.mat('harborCream'));
  towel.position.set(-0.23, 0.078, 0.425);
  towel.rotation.y = 0.25;
  bathProps.add(towel);

  bathProps.traverse(o => {
    if (o.isMesh) {
      o.userData = { interactType: 'snow_onsen', gx, gz, noCastShadow: true };
    }
  });
  bGroup.add(bathProps);
}

function buildOnsenMesh(state, bGroup, roofMat, assets, gx, gz, baseY, dynamicRefs, sceneContext = null) {
  // 石砌台基 + 原木框架汤屋主楼
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.80, 0.045, 0.44), assets.mat('stone'));
  plinth.position.set(0, 0.0225, -0.2);
  bGroup.add(plinth);

  const yHouse = 0.045;
  const house = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.36, 0.40), assets.mat('woodLight'));
  house.position.set(0, yHouse + 0.18, -0.2);
  house.userData = { interactType: 'onsen', gx, gz };
  bGroup.add(house);

  for (const sx of [-0.37, 0.37]) {
    for (const sz of [-0.39, -0.01]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.36, 0.036), assets.mat('woodDark'));
      post.position.set(sx, yHouse + 0.18, sz);
      bGroup.add(post);
    }
  }

  // 主体切妻瓦顶 + 屋顶精巧排烟阁楼（汤气楼）
  const mainRoof = buildGabledJapaneseRoof(0.78, 0.42, 0.21, roofMat, assets.mat('woodLight'), assets);
  mainRoof.position.set(0, yHouse + 0.36, -0.2);
  bGroup.add(mainRoof);

  const cupolaBase = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.10, 0.18), assets.mat('woodDark'));
  cupolaBase.position.set(0, yHouse + 0.56, -0.2);
  bGroup.add(cupolaBase);
  const cupolaRoof = buildGabledJapaneseRoof(0.26, 0.20, 0.10, roofMat, assets.mat('woodDark'), assets, { overhangX: 0.04, overhangZ: 0.04 });
  cupolaRoof.position.set(0, yHouse + 0.61, -0.2);
  bGroup.add(cupolaRoof);

  // 格子暖窗 + 「ゆ」字入口红暖帘
  const win = buildFramedWindow(0.24, 0.135, assets);
  win.position.set(-0.16, yHouse + 0.19, 0.004);
  bGroup.add(win);

  const door = buildSlidingWoodDoor(0.18, 0.22, assets);
  door.position.set(0.18, yHouse, 0.004);
  bGroup.add(door);

  const noren = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.13, 0.014), assets.mat('onsenNorenMat'));
  noren.position.set(0.18, yHouse + 0.175, 0.032);
  noren.userData.noCastShadow = true;
  bGroup.add(noren);

  // 天然溪石围砌露天汤池 + 暖波汤水 + 竹水口 + 小木桶
  const poolCx = -0.04;
  const poolCz = 0.22;
  const water = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.27, 0.11, 12), assets.mat('onsenWater'));
  water.position.set(poolCx, 0.055, poolCz);
  water.scale.set(1.22, 1, 0.82);
  water.userData = { interactType: 'onsen', gx, gz };
  bGroup.add(water);

  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + (i % 2) * 0.12;
    const rad = 0.068 + (i % 3) * 0.016;
    const boulder = new THREE.Mesh(new THREE.DodecahedronGeometry(rad, 0), assets.mat(i % 2 === 0 ? 'stone' : 'stoneDark'));
    boulder.position.set(poolCx + Math.cos(a) * 0.34, 0.068 + (i % 2) * 0.012, poolCz + Math.sin(a) * 0.24);
    boulder.scale.set(1.2, 0.85, 1.0);
    boulder.rotation.y = a;
    boulder.userData = { interactType: 'onsen', gx, gz };
    bGroup.add(boulder);
  }

  const spout = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.16, 6), assets.mat('woodLight'));
  spout.position.set(-0.22, 0.16, 0.14);
  spout.rotation.x = 1.1;
  spout.userData.noCastShadow = true;
  bGroup.add(spout);

  const tub = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.032, 0.035, 8), assets.mat('woodWarm'));
  tub.position.set(0.08, 0.115, 0.23);
  tub.userData.noCastShadow = true;
  bGroup.add(tub);

  // 透缝细竹围栏与多段石灯笼
  for (let i = 0; i < 7; i++) {
    const bamboo = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.016, 0.26, 6), assets.mat('woodLight'));
    bamboo.position.set(0.41, 0.13, 0.04 + (i / 6) * 0.36);
    bamboo.userData.noCastShadow = true;
    bGroup.add(bamboo);
  }
  for (const ry of [0.08, 0.20]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.018, 0.40), assets.mat('woodWarm'));
    rail.position.set(0.41, ry, 0.22);
    rail.userData.noCastShadow = true;
    bGroup.add(rail);
  }

  const lanBase = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.055, 0.15, 6), assets.mat('stone'));
  lanBase.position.set(0.32, 0.075, 0.38);
  bGroup.add(lanBase);
  const lantern = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.065, 0.06), assets.mat('lanternWarm'));
  lantern.position.set(0.32, 0.18, 0.38);
  bGroup.add(lantern);
  const lanRoof = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.055, 4), assets.mat('stoneDark'));
  lanRoof.position.set(0.32, 0.235, 0.38);
  lanRoof.rotation.y = Math.PI / 4;
  bGroup.add(lanRoof);

  if (sceneContext?.snowOnsenCells?.has(`${gx},${gz}`)) {
    _mbAttachSnowOnsenDecor(state, gx, gz, bGroup, assets);
  }

  const { wx, wz } = gridToWorld(gx, gz);
  dynamicRefs.onsens.push({ gx, gz, wx, wy: baseY + 0.18, wz, timer: Math.random() });
}

function buildShrineMesh(bGroup, assets, gx, gz) {
  // 石板参道与两侧缘石
  const path = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.028, 0.84), assets.mat('roadStone'));
  path.position.set(0, 0.014, 0);
  bGroup.add(path);
  for (const sx of [-0.18, 0.18]) {
    const curb = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.04, 0.84), assets.mat('stoneDark'));
    curb.position.set(sx, 0.02, 0);
    curb.userData.noCastShadow = true;
    bGroup.add(curb);
  }

  // 反翘明神鸟居（含石龟腹底座、贯木、注连绳、白纸垂与反翘笠木）
  const torii = new THREE.Group();
  torii.position.set(0, 0, 0.28);
  for (const sx of [-0.21, 0.21]) {
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.058, 0.09, 8), assets.mat('charcoal'));
    foot.position.set(sx, 0.045, 0);
    torii.add(foot);
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.038, 0.50, 8), assets.mat('vermilion'));
    col.position.set(sx, 0.29, 0);
    col.userData = { interactType: 'building', gx, gz };
    torii.add(col);
  }
  const nuki = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.042, 0.046), assets.mat('vermilion'));
  nuki.position.set(0, 0.42, 0);
  torii.add(nuki);

  const plaque = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.11, 0.06), assets.mat('copper'));
  plaque.position.set(0, 0.48, 0.005);
  plaque.userData.noCastShadow = true;
  torii.add(plaque);

  // 分三段营造优雅上翘的笠木与岛木
  const kCenter = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.052, 0.078), assets.mat('vermilion'));
  kCenter.position.set(0, 0.535, 0);
  torii.add(kCenter);
  const kTopC = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.024, 0.088), assets.mat('charcoal'));
  kTopC.position.set(0, 0.57, 0);
  torii.add(kTopC);
  for (const side of [-1, 1]) {
    const wing = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.05, 0.078), assets.mat('vermilion'));
    wing.position.set(side * 0.28, 0.55, 0);
    wing.rotation.z = side * 0.24;
    torii.add(wing);

    const wingTop = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.024, 0.088), assets.mat('charcoal'));
    wingTop.position.set(side * 0.285, 0.585, 0);
    wingTop.rotation.z = side * 0.24;
    torii.add(wingTop);
  }

  // 注连绳与三片白纸垂
  const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.018, 0.38, 6), assets.mat('woodLight'));
  rope.rotation.z = Math.PI / 2;
  rope.position.set(0, 0.39, 0.032);
  rope.userData.noCastShadow = true;
  torii.add(rope);
  for (const px of [-0.11, 0, 0.11]) {
    const shide = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.055, 0.008), assets.mat('paperWhite'));
    shide.position.set(px, 0.355, 0.034);
    shide.rotation.z = 0.18;
    shide.userData.noCastShadow = true;
    torii.add(shide);
  }
  bGroup.add(torii);

  // 高架神道小社殿（高台木基 + 木阶 + 前廊赛钱箱 + 切妻瓦顶 + 千木与坚鱼木）
  const podium = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.075, 0.42), assets.mat('woodDark'));
  podium.position.set(0, 0.0375, -0.21);
  bGroup.add(podium);
  const sStep = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.038, 0.08), assets.mat('woodWarm'));
  sStep.position.set(0, 0.019, 0.035);
  bGroup.add(sStep);

  const shrineBody = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.25, 0.32), assets.mat('woodWarm'));
  shrineBody.position.set(0, 0.075 + 0.125, -0.22);
  shrineBody.userData = { interactType: 'building', gx, gz };
  bGroup.add(shrineBody);

  const offerBox = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.055, 0.07), assets.mat('woodLight'));
  offerBox.position.set(0, 0.105, -0.02);
  offerBox.userData.noCastShadow = true;
  bGroup.add(offerBox);

  const shrineRoof = buildGabledJapaneseRoof(
    0.42,
    0.34,
    0.18,
    assets.mat('roof_charcoal'),
    assets.mat('woodWarm'),
    assets,
    { overhangX: 0.06, overhangZ: 0.06 }
  );
  shrineRoof.position.set(0, 0.325, -0.22);
  bGroup.add(shrineRoof);

  // 社殿顶千木与坚鱼木（黄铜与木饰）
  for (const sx of [-0.17, 0.17]) {
    for (const tilt of [-0.45, 0.45]) {
      const chigi = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.14, 0.022), assets.mat('copper'));
      chigi.position.set(sx, 0.54, -0.22);
      chigi.rotation.x = tilt;
      chigi.userData.noCastShadow = true;
      bGroup.add(chigi);
    }
  }
  for (const kx of [-0.07, 0.07]) {
    const billet = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.09, 6), assets.mat('copper'));
    billet.rotation.x = Math.PI / 2;
    billet.position.set(kx, 0.555, -0.22);
    billet.userData.noCastShadow = true;
    bGroup.add(billet);
  }

  // 多层和风石灯笼（左右对称）
  for (const lx of [-0.32, 0.32]) {
    const lFoot = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.055, 0.04, 6), assets.mat('stoneDark'));
    lFoot.position.set(lx, 0.02, 0.04);
    bGroup.add(lFoot);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.028, 0.12, 6), assets.mat('stone'));
    pole.position.set(lx, 0.10, 0.04);
    bGroup.add(pole);
    const glow = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.065, 0.06), assets.mat('lanternWarm'));
    glow.position.set(lx, 0.19, 0.04);
    bGroup.add(glow);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.078, 0.055, 4), assets.mat('stoneDark'));
    cap.position.set(lx, 0.25, 0.04);
    cap.rotation.y = Math.PI / 4;
    bGroup.add(cap);
    const jewel = new THREE.Mesh(new THREE.SphereGeometry(0.018, 6, 6), assets.mat('copper'));
    jewel.position.set(lx, 0.285, 0.04);
    jewel.userData.noCastShadow = true;
    bGroup.add(jewel);
  }
}

function buildLighthouseMesh(bGroup, assets, gx, gz, baseY, dynamicRefs) {
  // 纹理石基座 + 小台阶与红门
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.38, 0.14, 12), assets.mat('stone'));
  base.position.y = 0.07;
  bGroup.add(base);

  const stoop = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.07, 0.12), assets.mat('stoneDark'));
  stoop.position.set(0, 0.035, 0.36);
  bGroup.add(stoop);

  const entryDoor = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.17, 0.04), assets.mat('vermilion'));
  entryDoor.position.set(0, 0.225, 0.225);
  bGroup.add(entryDoor);

  // 红白相间灯塔柱（四段拼接 + 铜圈圆舷窗）
  const segHeights = [0.26, 0.24, 0.22, 0.2];
  const rBottom = [0.24, 0.21, 0.185, 0.16];
  const rTop = [0.21, 0.185, 0.16, 0.14];
  let curY = 0.14;
  for (let i = 0; i < segHeights.length; i++) {
    const h = segHeights[i];
    const mat = (i % 2 === 0) ? assets.mat('white') : assets.mat('vermilion');
    const seg = new THREE.Mesh(new THREE.CylinderGeometry(rTop[i], rBottom[i], h, 14), mat);
    seg.position.y = curY + h * 0.5;
    seg.userData = { interactType: 'building', gx, gz };
    bGroup.add(seg);

    if (i === 1 || i === 2) {
      const portholeZ = rBottom[i] * 0.94;
      const phRim = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.008, 6, 12), assets.mat('copper'));
      phRim.position.set(0, curY + h * 0.5, portholeZ);
      phRim.userData.noCastShadow = true;
      bGroup.add(phRim);
      const phGlass = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.016, 10), assets.mat('lampWarm'));
      phGlass.rotation.x = Math.PI / 2;
      phGlass.position.set(0, curY + h * 0.5, portholeZ - 0.004);
      phGlass.userData.noCastShadow = true;
      bGroup.add(phGlass);
    }
    curY += h;
  }

  // 黑色铁艺观景平台 + 环形细铁护栏
  const gallery = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.19, 0.05, 14), assets.mat('charcoal'));
  gallery.position.y = curY + 0.025;
  bGroup.add(gallery);

  const railRing = new THREE.Mesh(new THREE.TorusGeometry(0.205, 0.01, 6, 20), assets.mat('charcoal'));
  railRing.rotation.x = Math.PI / 2;
  railRing.position.y = curY + 0.115;
  railRing.userData.noCastShadow = true;
  bGroup.add(railRing);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const stan = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.07, 5), assets.mat('charcoal'));
    stan.position.set(Math.cos(a) * 0.205, curY + 0.08, Math.sin(a) * 0.205);
    stan.userData.noCastShadow = true;
    bGroup.add(stan);
  }

  // 发光灯室 + 细黑竖窗棱 + 红穹顶 + 金色风向避雷尖
  const lanternRoom = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.115, 0.16, 12), assets.mat('lampWarm'));
  lanternRoom.position.y = curY + 0.13;
  bGroup.add(lanternRoom);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.165, 0.012), assets.mat('charcoal'));
    bar.position.set(Math.cos(a) * 0.118, curY + 0.13, Math.sin(a) * 0.118);
    bar.userData.noCastShadow = true;
    bGroup.add(bar);
  }

  const dome = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.13, 12), assets.mat('vermilion'));
  dome.position.y = curY + 0.265;
  bGroup.add(dome);
  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.01, 0.08, 6), assets.mat('copper'));
  spire.position.y = curY + 0.355;
  spire.userData.noCastShadow = true;
  bGroup.add(spire);

  // 旋转金色探照体积光束 + 真实局部聚光灯（永不投射阴影、柔软边缘，绝不产生固体影子）
  const beamPivot = new THREE.Group();
  beamPivot.userData.noMerge = true;
  beamPivot.position.y = curY + 0.13;

  const beamMat = createVolumetricBeamMaterial('#ffe89c', 0.03);
  const beamGeo = new THREE.ConeGeometry(0.62, 3.2, 18, 1, true);
  beamGeo.translate(0, -1.6, 0);
  beamGeo.rotateX(-Math.PI / 2);
  const beamMesh = new THREE.Mesh(beamGeo, beamMat);
  beamMesh.userData.noShadow = true;
  beamMesh.userData.noCastShadow = true;
  beamMesh.castShadow = false;
  beamMesh.receiveShadow = false;
  beamMesh.raycast = () => {};
  beamPivot.add(beamMesh);

  const innerGeo = new THREE.ConeGeometry(0.28, 2.0, 14, 1, true);
  innerGeo.translate(0, -1.0, 0);
  innerGeo.rotateX(-Math.PI / 2);
  const innerMesh = new THREE.Mesh(innerGeo, beamMat);
  innerMesh.userData.noShadow = true;
  innerMesh.userData.noCastShadow = true;
  innerMesh.castShadow = false;
  innerMesh.receiveShadow = false;
  innerMesh.raycast = () => {};
  beamPivot.add(innerMesh);

  const spotLight = new THREE.SpotLight('#ffe49e', 0, 12.0, Math.PI * 0.22, 0.72, 1.45);
  spotLight.castShadow = false;
  spotLight.visible = false;
  spotLight.position.set(0, 0, 0);
  spotLight.target.position.set(0, -0.55, 3.6);
  beamPivot.add(spotLight);
  beamPivot.add(spotLight.target);

  bGroup.add(beamPivot);

  dynamicRefs.lighthouses.push({
    gx,
    gz,
    beamPivot,
    beamMat,
    spotLight,
    phase: (gx + gz) * 0.7,
  });
}

function buildNaturePart(gx, gz, tile, group, assets, dynamicRefs) {
  if (tile.level === 0) return;
  const baseY = tile.level * LEVEL_H;
  const type = tile.nature.type || 'sakura';
  const seed = tile.nature.seed || (gx * 17 + gz * 31);

  const nGroup = new THREE.Group();
  nGroup.position.set(0, baseY, 0);
  if (type === 'sakura' || type === 'maple') {
    nGroup.userData.noMerge = true;
  }

  const dummyMat = assets.mat('natureDummy', () => new THREE.MeshBasicMaterial({ color: '#ffffff' }));
  const addBakeMesh = (geom, hex, px, py, pz, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, bakeAo = null) => {
    const m = new THREE.Mesh(geom, dummyMat);
    m.position.set(px, py, pz);
    m.rotation.set(rx, ry, rz);
    m.scale.set(sx, sy, sz);
    m.userData = { interactType: 'sakura', gx, gz, bakeColor: hex };
    if (bakeAo) m.userData.bakeAo = bakeAo;
    nGroup.add(m);
    return m;
  };
  const addGroundFern = (fx, fz, yaw, scale = 1.0) => {
    const fernAo = {
      mode: 'crown',
      shadowHex: '#356c52',
      highlightHex: '#9ac976',
      centerX: fx,
      centerZ: fz,
      centerY: 0.035,
      spanY: 0.09,
      maxR: 0.14 * scale,
    };
    for (let b = 0; b < 3; b++) {
      const a = yaw + b * ((Math.PI * 2) / 3);
      const blade = new THREE.BoxGeometry(0.026 * scale, 0.008 * scale, 0.115 * scale);
      blade.translate(0, 0.004 * scale, 0.048 * scale);
      addBakeMesh(blade, '#5c9a63', fx, 0.012, fz, -0.26, a, 0, 1, 1, 1, fernAo);
    }
  };

  if (type === 'sakura' || type === 'maple') {
    addContactShadow(group, assets, 0.72, 0.72, baseY + 0.007);
    const lean = ((seed % 7) - 3) * 0.032;
    const yawRot = ((seed % 11) / 11) * Math.PI * 2;
    nGroup.rotation.y = yawRot;

    // 树干烘焙冠下炭紫阴翳 AO → 暖赭树皮
    const trunkAo = {
      mode: 'trunk',
      shadowHex: '#4b3e48',
      highlightHex: '#9a7858',
      centerY: 0.28,
      spanY: 0.44,
      maxR: 0.14,
    };
    addBakeMesh(new THREE.CylinderGeometry(0.038, 0.068, 0.42, 7), '#6d4c3b', 0, 0.21, 0, 0, 0, lean, 1, 1, 1, trunkAo);
    addBakeMesh(new THREE.CylinderGeometry(0.020, 0.034, 0.24, 6), '#5d4032', -0.07, 0.41, 0.03, 0.14, 0, 0.56 + lean, 1, 1, 1, trunkAo);
    addBakeMesh(new THREE.CylinderGeometry(0.018, 0.030, 0.22, 6), '#5d4032', 0.08, 0.43, -0.04, -0.16, 0, -0.52 + lean, 1, 1, 1, trunkAo);
    addBakeMesh(new THREE.SphereGeometry(0.045, 6, 5), '#6fa857', -0.08, 0.025, 0.05, 0, 0, 0, 1.3, 0.55, 1.1);
    addGroundFern(0.11, -0.09, seed * 0.7, 0.95);

    const palette = type === 'sakura'
      ? { top: '#fff4f7', mid: '#ff96ba', low: '#d96f9b', shadow: '#b85c8c', petal: '#ffbed6', cream: '#f6f0e4' }
      : { top: '#ffe06b', mid: '#f46436', low: '#bf3a3d', shadow: '#943248', petal: '#ff9e4a', cream: '#f8e6b4' };

    const crownAo = {
      mode: 'crown',
      shadowHex: palette.shadow,
      highlightHex: palette.top,
      centerY: 0.58,
      spanY: 0.36,
      maxR: 0.34,
    };

    // 扁平笔触叶团叠层 + 顶点色内冠冷暗 AO 到顶缘暖高光渐层
    const puffs = [
      [-0.15, 0.46, 0.09, 0.19, palette.low, 0.08, -0.06],
      [0.16, 0.47, -0.08, 0.18, palette.low, -0.07, 0.06],
      [0.01, 0.53, -0.15, 0.19, palette.mid, -0.09, 0.04],
      [-0.09, 0.56, 0.13, 0.20, palette.mid, 0.07, 0.05],
      [0.15, 0.58, 0.07, 0.17, palette.mid, 0.05, -0.08],
      [0.0, 0.61, 0.0, 0.25, palette.mid, 0.0, 0.0],
      [-0.05, 0.70, 0.04, 0.17, palette.top, 0.05, 0.04],
      [0.09, 0.68, -0.05, 0.15, palette.top, -0.05, -0.05],
    ];
    for (const [bx, by, bz, r, hex, tx, tz] of puffs) {
      addBakeMesh(
        new THREE.IcosahedronGeometry(r, 1),
        hex,
        bx,
        by,
        bz,
        tx,
        bx * 2,
        tz,
        1.22,
        0.74,
        1.14,
        crownAo
      );
    }
    // 树脚散落花瓣与乳白细花点缀
    addBakeMesh(new THREE.SphereGeometry(0.028, 5, 4), palette.petal, 0.14, 0.014, 0.10, 0, 0, 0, 1.4, 0.35, 1.1);
    addBakeMesh(new THREE.SphereGeometry(0.024, 5, 4), palette.cream, -0.12, 0.012, -0.09, 0, 0, 0, 1.3, 0.35, 1.2);

    dynamicRefs.trees.push({
      mesh: nGroup,
      gx,
      gz,
      wx: group.position.x,
      wy: baseY + 0.55,
      wz: group.position.z,
      shakeTimer: 0,
      isSakura: type === 'sakura',
    });
  } else if (type === 'pine') {
    addContactShadow(group, assets, 0.72, 0.72, baseY + 0.007);
    nGroup.rotation.y = ((seed % 11) / 11) * Math.PI * 2;
    addBakeMesh(new THREE.DodecahedronGeometry(0.082, 0), '#8d837a', -0.16, 0.036, 0.09, 0, 0, 0, 1.25, 0.58, 1.0);
    addBakeMesh(new THREE.DodecahedronGeometry(0.068, 0), '#5ca352', 0.15, 0.032, -0.11, 0, 0.5, 0, 1.3, 0.55, 1.1);
    addGroundFern(0.04, 0.21, seed * 0.9, 0.9);

    // 错落 3 株松林树群（冷青绿内层 AO → 翠绿 → 暖黄绿树梢高光）
    const pineCluster = [
      {
        ox: -0.08,
        oz: -0.05,
        sc: 1.08,
        tiers: [
          { r: 0.28, h: 0.21, y: 0.28, hex: '#3e7b5c', rot: 0.12 },
          { r: 0.23, h: 0.20, y: 0.41, hex: '#4f9169', rot: 0.62 },
          { r: 0.17, h: 0.18, y: 0.53, hex: '#68aa75', rot: 1.12 },
          { r: 0.11, h: 0.15, y: 0.63, hex: '#8ac485', rot: 1.62 },
        ],
      },
      {
        ox: 0.17,
        oz: 0.10,
        sc: 0.78,
        tiers: [
          { r: 0.26, h: 0.20, y: 0.24, hex: '#468362', rot: 0.35 },
          { r: 0.20, h: 0.19, y: 0.37, hex: '#5c9c70', rot: 0.90 },
          { r: 0.13, h: 0.16, y: 0.48, hex: '#7eb97e', rot: 1.45 },
        ],
      },
      {
        ox: -0.14,
        oz: 0.18,
        sc: 0.56,
        tiers: [
          { r: 0.25, h: 0.19, y: 0.22, hex: '#518f6a', rot: 0.75 },
          { r: 0.19, h: 0.17, y: 0.34, hex: '#6ca877', rot: 1.25 },
          { r: 0.12, h: 0.15, y: 0.45, hex: '#92c88e', rot: 1.75 },
        ],
      },
    ];
    for (const pc of pineCluster) {
      const pineTrunkAo = {
        mode: 'trunk',
        shadowHex: '#42373f',
        highlightHex: '#8d6c4e',
        centerX: pc.ox,
        centerZ: pc.oz,
        centerY: 0.18 * pc.sc,
        spanY: 0.36 * pc.sc,
        maxR: 0.08 * pc.sc,
      };
      addBakeMesh(
        new THREE.CylinderGeometry(0.034 * pc.sc, 0.056 * pc.sc, 0.36 * pc.sc, 7),
        '#614335',
        pc.ox,
        0.18 * pc.sc,
        pc.oz,
        0,
        0,
        0,
        1,
        1,
        1,
        pineTrunkAo
      );
      const pineAo = {
        mode: 'pine',
        shadowHex: '#255d53',
        highlightHex: '#b2d984',
        centerX: pc.ox,
        centerZ: pc.oz,
        centerY: 0.44 * pc.sc,
        spanY: 0.54 * pc.sc,
        maxR: 0.30 * pc.sc,
      };
      for (const pt of pc.tiers) {
        addBakeMesh(
          new THREE.ConeGeometry(pt.r * pc.sc, pt.h * pc.sc, 7),
          pt.hex,
          pc.ox,
          pt.y * pc.sc,
          pc.oz,
          0,
          pt.rot,
          0,
          1,
          1,
          1,
          pineAo
        );
      }
    }
  } else {
    // 扁平水彩翠绿灌木丘（冷青绿底阴 AO → 暖黄绿受光顶）+ 贴地蕨类与乳白/浅金野花簇
    const bushAo = {
      mode: 'crown',
      shadowHex: '#316e5a',
      highlightHex: '#bfd982',
      centerY: 0.10,
      spanY: 0.22,
      maxR: 0.32,
    };
    const bushSpecs = [
      [-0.14, 0.11, 0.13, '#59945d'],
      [0.14, -0.10, 0.12, '#72ad6b'],
      [0.04, 0.16, 0.14, '#8ec278'],
      [-0.11, -0.14, 0.11, '#72ad6b'],
      [0.01, -0.01, 0.15, '#659f64'],
    ];
    for (const [bx, bz, r, hex] of bushSpecs) {
      addBakeMesh(new THREE.IcosahedronGeometry(r, 1), hex, bx, r * 0.58, bz, 0, bx * 3, 0, 1.24, 0.70, 1.14, bushAo);
    }
    addGroundFern(-0.24, -0.04, 0.5, 1.0);
    addGroundFern(0.22, 0.14, 2.3, 0.92);
    const flowerSpecs = [
      [-0.15, 0.14, 0.145, '#f5efe0'],
      [-0.08, 0.19, 0.12, '#ff8cb8'],
      [0.13, -0.09, 0.145, '#f2d36b'],
      [0.06, 0.18, 0.175, '#f5efe0'],
      [-0.12, -0.15, 0.135, '#ff8566'],
      [0.02, -0.02, 0.18, '#f2d36b'],
      [0.18, 0.05, 0.10, '#f5efe0'],
      [-0.02, -0.20, 0.11, '#78bdf5'],
    ];
    for (const [fx, fz, fy, fHex] of flowerSpecs) {
      addBakeMesh(new THREE.CylinderGeometry(0.006, 0.008, fy * 0.4, 4), '#4c8044', fx, fy * 0.7, fz);
      addBakeMesh(new THREE.SphereGeometry(0.027, 6, 5), fHex, fx, fy, fz, 0, 0, 0, 1.22, 0.58, 1.22);
    }
  }

  const mergedNature = _mbMergeToVertexColoredMesh(nGroup, assets.mat('treeVertexCol'));
  if (mergedNature) {
    mergedNature.castShadow = true;
    mergedNature.receiveShadow = true;
    mergedNature.userData = { interactType: 'sakura', gx, gz };
  }
  group.add(nGroup);
}
