import * as THREE from 'three';
import { GRID_SIZE } from './constants.js';
import {
  _getStaticFlatMat,
  _getStaticTintTexMat,
  computeClosedOutlineNormals,
  getSharedInkOutlineMaterial,
} from './meshMaterials.js';

export const STATIC_BATCH_CHUNK_SIZE = 6;

export function getChunkKeyForTile(gx, gz) {
  return `${Math.floor(gx / STATIC_BATCH_CHUNK_SIZE)},${Math.floor(gz / STATIC_BATCH_CHUNK_SIZE)}`;
}

function _swbNow() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/**
 * 针对给定地块索引列表执行跨格静态合批（由 buildStaticWorldBatch 与 StaticWorldBatchManager 共用）
 */
function _swbBuildBatchForIndices(tileGroups, indices, excludedIndices = new Set()) {
  const batchGroup = new THREE.Group();
  batchGroup.userData.hiddenSources = [];
  const buckets = new Map();

  for (const i of indices) {
    if (excludedIndices && excludedIndices.has(i)) continue;
    const grp = tileGroups?.[i];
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
          const isTintTex = Boolean(
            !isFlatCol &&
            mat.isMeshLambertMaterial &&
            mat.map &&
            mat.userData?.tintMapKey &&
            !mat.transparent &&
            (!mat.emissive || mat.emissive.getHex() === 0)
          );
          const flatProfile = mat.userData?.wcToneProfile || 'default';
          const flatVibrant = mat.userData?.wcVibrant ? 1 : 0;
          const tintSheen = Math.round((mat.userData?.wcSheen || 0) * 100);
          const tintGrass = mat.userData?.wcGrassMode ? 1 : 0;
          const key = isFlatCol
            ? `flat|${obj.castShadow ? 1 : 0}|${obj.receiveShadow ? 1 : 0}|${isRaycastable}|${mat.side}|${flatProfile}|${flatVibrant}`
            : (isTintTex
                ? `tint|${mat.userData.tintMapKey}|${obj.castShadow ? 1 : 0}|${obj.receiveShadow ? 1 : 0}|${isRaycastable}|${mat.side}|${flatProfile}|${flatVibrant}|${tintGrass}|${tintSheen}`
                : `mat|${mat.uuid}|${obj.castShadow ? 1 : 0}|${obj.receiveShadow ? 1 : 0}|${isRaycastable}|${obj.geometry.attributes.color ? 1 : 0}`);
          let arr = buckets.get(key);
          if (!arr) {
            arr = { isFlatCol, isTintTex, flatProfile, flatVibrant: Boolean(flatVibrant), list: [] };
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

  const normalMat = new THREE.Matrix3();

  for (const bucket of buckets.values()) {
    const { isFlatCol, isTintTex, flatProfile, flatVibrant, list } = bucket;
    if (!isFlatCol && !isTintTex && list.length < 2) continue;
    if (list.length === 0) continue;
    const sample = list[0];
    const isRaycastable = sample.raycast === THREE.Mesh.prototype.raycast;
    const hasSrcColor = Boolean(sample.geometry.attributes.color);
    const needColor = isFlatCol || isTintTex || hasSrcColor;
    const prepared = [];
    let totalVerts = 0;

    for (const m of list) {
      const g = m.geometry;
      const pAttr = g?.attributes?.position;
      if (!pAttr) continue;
      if (!g.attributes.normal) g.computeVertexNormals();
      const idxAttr = g.index;
      const cnt = idxAttr ? idxAttr.count : pAttr.count;
      if (cnt > 0) {
        const mc = m.material?.color;
        prepared.push({ m, g, idxAttr, cnt, r: mc ? mc.r : 1, gg: mc ? mc.g : 1, b: mc ? mc.b : 1 });
        totalVerts += cnt;
      }
    }
    if (totalVerts === 0) continue;

    const posArr = new Float32Array(totalVerts * 3);
    const normArr = new Float32Array(totalVerts * 3);
    const uvArr = !isFlatCol ? new Float32Array(totalVerts * 2) : null;
    const colArr = needColor ? new Float32Array(totalVerts * 3) : null;
    let vOff = 0;

    for (const item of prepared) {
      const { m, g, idxAttr, cnt, r, gg, b } = item;
      const pa = g.attributes.position.array;
      const na = g.attributes.normal.array;
      const ua = uvArr && g.attributes.uv ? g.attributes.uv.array : null;
      const ca = colArr && g.attributes.color ? g.attributes.color.array : null;
      const ia = idxAttr ? idxAttr.array : null;

      const e = m.matrixWorld.elements;
      const e0 = e[0], e1 = e[1], e2 = e[2];
      const e4 = e[4], e5 = e[5], e6 = e[6];
      const e8 = e[8], e9 = e[9], e10 = e[10];
      const e12 = e[12], e13 = e[13], e14 = e[14];

      normalMat.getNormalMatrix(m.matrixWorld);
      const n = normalMat.elements;
      const n0 = n[0], n1 = n[1], n2 = n[2];
      const n3 = n[3], n4 = n[4], n5 = n[5];
      const n6 = n[6], n7 = n[7], n8 = n[8];

      for (let i = 0; i < cnt; i++) {
        const vi = ia ? ia[i] : i;
        const si3 = vi * 3;
        const di3 = (vOff + i) * 3;

        const px = pa[si3], py = pa[si3 + 1], pz = pa[si3 + 2];
        posArr[di3] = e0 * px + e4 * py + e8 * pz + e12;
        posArr[di3 + 1] = e1 * px + e5 * py + e9 * pz + e13;
        posArr[di3 + 2] = e2 * px + e6 * py + e10 * pz + e14;

        const nx = na[si3], ny = na[si3 + 1], nz = na[si3 + 2];
        const tnx = n0 * nx + n3 * ny + n6 * nz;
        const tny = n1 * nx + n4 * ny + n7 * nz;
        const tnz = n2 * nx + n5 * ny + n8 * nz;
        const invLen = 1 / (Math.hypot(tnx, tny, tnz) || 1);
        normArr[di3] = tnx * invLen;
        normArr[di3 + 1] = tny * invLen;
        normArr[di3 + 2] = tnz * invLen;

        if (ua) {
          const si2 = vi * 2;
          const di2 = (vOff + i) * 2;
          uvArr[di2] = ua[si2];
          uvArr[di2 + 1] = ua[si2 + 1];
        }
        if (colArr) {
          if (ca) {
            colArr[di3] = ca[si3] * r;
            colArr[di3 + 1] = ca[si3 + 1] * gg;
            colArr[di3 + 2] = ca[si3 + 2] * b;
          } else {
            colArr[di3] = r;
            colArr[di3 + 1] = gg;
            colArr[di3 + 2] = b;
          }
        }
      }
      vOff += cnt;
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
      : (isTintTex ? _getStaticTintTexMat(sample.material) : sample.material);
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

  // 按块预计算闭合外扩墨线顶点缓存（局地编辑仅重算脏块 1/9，_syncRenderGroup 直接 O(n) 拼接零哈希开销）
  let chunkOutlineVerts = 0;
  const chunkOutlineSources = [];
  for (const ch of batchGroup.children) {
    if (!ch.isMesh || !ch.geometry || !ch.castShadow) continue;
    const mat = ch.material;
    if (!mat || mat.transparent || mat.userData?.wcGrassMode) continue;
    if (mat.emissive && mat.emissive.getHex() !== 0) continue;
    const pAttr = ch.geometry.attributes?.position;
    const nAttr = ch.geometry.attributes?.normal;
    if (!pAttr || !nAttr || pAttr.count <= 0) continue;
    chunkOutlineSources.push(ch);
    chunkOutlineVerts += pAttr.count;
  }
  if (chunkOutlineVerts > 0) {
    const cPos = new Float32Array(chunkOutlineVerts * 3);
    const cNrm = new Float32Array(chunkOutlineVerts * 3);
    let cOff = 0;
    for (const src of chunkOutlineSources) {
      const pAttr = src.geometry.attributes.position;
      const nAttr = src.geometry.attributes.normal;
      const cnt = pAttr.count;
      cPos.set(pAttr.array.subarray(0, cnt * 3), cOff * 3);
      cNrm.set(nAttr.array.subarray(0, cnt * 3), cOff * 3);
      cOff += cnt;
    }
    const cClosed = computeClosedOutlineNormals(cPos, cNrm, 0.84);
    batchGroup.userData.outlineCache = { pos: cPos, nrm: cClosed, count: chunkOutlineVerts };
  } else {
    batchGroup.userData.outlineCache = null;
  }

  return batchGroup;
}

/**
 * 跨格子全岛静态合批：将所有非动画静态网格跨地块按材质合并，大幅削减 Draw Call
 */
export function buildStaticWorldBatch(tileGroups, excludedIndices = new Set()) {
  const indices = [];
  if (tileGroups) {
    for (let i = 0; i < tileGroups.length; i++) {
      indices.push(i);
    }
  }
  return _swbBuildBatchForIndices(tileGroups, indices, excludedIndices);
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

/**
 * 3×3 分块静态合批管理器：局部编辑仅重建脏块，洁净区块零重建、零抖动
 */
export class StaticWorldBatchManager {
  constructor(gridSize = GRID_SIZE, chunkSize = STATIC_BATCH_CHUNK_SIZE) {
    this.gridSize = gridSize;
    this.chunkSize = chunkSize;
    this.chunksPerAxis = Math.ceil(this.gridSize / this.chunkSize);
    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'staticWorldBatchRoot';
    this.renderGroup = new THREE.Group();
    this.renderGroup.name = 'staticWorldRenderBatch';
    this.chunkGroups = new Map();
    this._dirtyChunks = new Set();
    this._hasBuilt = false;
    this._lastRebuiltChunks = 0;
    this._lastRebuildMs = 0;
  }

  _getChunkKey(gx, gz) {
    return `${Math.floor(gx / this.chunkSize)},${Math.floor(gz / this.chunkSize)}`;
  }

  _getChunkTileIndices(cx, cz) {
    const x0 = cx * this.chunkSize;
    const z0 = cz * this.chunkSize;
    const x1 = Math.min(this.gridSize, x0 + this.chunkSize);
    const z1 = Math.min(this.gridSize, z0 + this.chunkSize);
    const indices = [];
    for (let gz = z0; gz < z1; gz++) {
      for (let gx = x0; gx < x1; gx++) {
        indices.push(gz * this.gridSize + gx);
      }
    }
    return indices;
  }

  _disposeChunk(key) {
    const existing = this.chunkGroups.get(key);
    if (!existing) return;
    disposeStaticWorldBatch(existing);
    this.chunkGroups.delete(key);
  }

  _buildChunk(key, tileGroups, excludedIndices) {
    this._disposeChunk(key);
    const [cx, cz] = key.split(',').map(Number);
    const indices = this._getChunkTileIndices(cx, cz);
    const chunkGroup = _swbBuildBatchForIndices(tileGroups, indices, excludedIndices);
    if (chunkGroup.children.length > 0) {
      chunkGroup.name = `staticBatchChunk_${key}`;
      this.rootGroup.add(chunkGroup);
      this.chunkGroups.set(key, chunkGroup);
    }
  }

  markDirtyCoords(coords) {
    if (!coords) return;
    for (const pair of coords) {
      if (!pair) continue;
      const gx = pair[0];
      const gz = pair[1];
      if (gx < 0 || gz < 0 || gx >= this.gridSize || gz >= this.gridSize) continue;
      this._dirtyChunks.add(this._getChunkKey(gx, gz));
    }
  }

  _disposeRenderGroup() {
    for (const ch of this.renderGroup.children) {
      if (ch.isMesh && ch.geometry && !ch.userData?._sharedChunkGeo && !ch.geometry.userData?.shared) {
        ch.geometry.dispose();
      }
    }
    while (this.renderGroup.children.length > 0) {
      this.renderGroup.remove(this.renderGroup.children[0]);
    }
  }

  _syncRenderGroup() {
    this._disposeRenderGroup();
    if (this.chunkGroups.size === 0) return;

    const buckets = new Map();
    for (const cg of this.chunkGroups.values()) {
      for (const ch of cg.children) {
        if (!ch.isMesh || !ch.geometry) continue;
        const attrs = ch.geometry.attributes;
        const pAttr = attrs?.position;
        if (!pAttr || pAttr.count <= 0) continue;
        const hasUv = Boolean(attrs.uv);
        const hasCol = Boolean(attrs.color);
        const isRaycastable = ch.raycast === THREE.Mesh.prototype.raycast ? 1 : 0;
        const key = `${ch.material.uuid}|${ch.castShadow ? 1 : 0}|${ch.receiveShadow ? 1 : 0}|${isRaycastable}|${hasUv ? 1 : 0}|${hasCol ? 1 : 0}`;
        let list = buckets.get(key);
        if (!list) {
          list = [];
          buckets.set(key, list);
        }
        list.push(ch);
      }
    }

    for (const list of buckets.values()) {
      const sample = list[0];
      const isRaycastable = sample.raycast === THREE.Mesh.prototype.raycast;
      let mesh;
      if (list.length === 1) {
        mesh = new THREE.Mesh(sample.geometry, sample.material);
        mesh.userData._sharedChunkGeo = true;
      } else {
        let totalVerts = 0;
        for (const m of list) totalVerts += m.geometry.attributes.position.count;
        const hasUv = Boolean(sample.geometry.attributes.uv);
        const hasCol = Boolean(sample.geometry.attributes.color);
        const posArr = new Float32Array(totalVerts * 3);
        const normArr = new Float32Array(totalVerts * 3);
        const uvArr = hasUv ? new Float32Array(totalVerts * 2) : null;
        const colArr = hasCol ? new Float32Array(totalVerts * 3) : null;
        let vOff = 0;
        for (const m of list) {
          const a = m.geometry.attributes;
          const cnt = a.position.count;
          posArr.set(a.position.array.subarray(0, cnt * 3), vOff * 3);
          if (a.normal) normArr.set(a.normal.array.subarray(0, cnt * 3), vOff * 3);
          if (uvArr && a.uv) uvArr.set(a.uv.array.subarray(0, cnt * 2), vOff * 2);
          if (colArr && a.color) colArr.set(a.color.array.subarray(0, cnt * 3), vOff * 3);
          vOff += cnt;
        }
        const mergedGeo = new THREE.BufferGeometry();
        mergedGeo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
        mergedGeo.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
        if (uvArr) mergedGeo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
        if (colArr) mergedGeo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
        mergedGeo.computeBoundingSphere();
        mesh = new THREE.Mesh(mergedGeo, sample.material);
      }
      mesh.castShadow = sample.castShadow;
      mesh.receiveShadow = sample.receiveShadow;
      mesh.matrixAutoUpdate = false;
      if (!isRaycastable) {
        mesh.raycast = () => {};
      } else {
        mesh.userData.isStaticWorldBatch = true;
      }
      this.renderGroup.add(mesh);
    }

    // 单 Draw Call 全岛静态建筑/树冠/岩壁反面挤出闭合墨线（直接拼接分块预缓存 TypedArray，零哈希计算）
    let outlineVerts = 0;
    const chunkCaches = [];
    for (const cg of this.chunkGroups.values()) {
      const oc = cg?.userData?.outlineCache;
      if (oc && oc.count > 0) {
        chunkCaches.push(oc);
        outlineVerts += oc.count;
      }
    }

    if (outlineVerts > 0) {
      const oPos = new Float32Array(outlineVerts * 3);
      const oNrm = new Float32Array(outlineVerts * 3);
      let oOff = 0;
      for (const oc of chunkCaches) {
        oPos.set(oc.pos, oOff * 3);
        oNrm.set(oc.nrm, oOff * 3);
        oOff += oc.count;
      }
      const outlineGeo = new THREE.BufferGeometry();
      outlineGeo.setAttribute('position', new THREE.BufferAttribute(oPos, 3));
      outlineGeo.setAttribute('aOutlineNormal', new THREE.BufferAttribute(oNrm, 3));
      outlineGeo.computeBoundingSphere();

      const outlineMesh = new THREE.Mesh(outlineGeo, getSharedInkOutlineMaterial());
      outlineMesh.castShadow = false;
      outlineMesh.receiveShadow = false;
      outlineMesh.matrixAutoUpdate = false;
      outlineMesh.raycast = () => {};
      outlineMesh.userData = { isInkOutline: true };
      this.renderGroup.add(outlineMesh);
    }
  }

  disposeDirtyChunks() {
    let disposedAny = false;
    for (const key of this._dirtyChunks) {
      if (this.chunkGroups.has(key)) disposedAny = true;
      this._disposeChunk(key);
    }
    if (disposedAny) {
      this._syncRenderGroup();
    }
  }

  rebuildAll(tileGroups, excludedIndices = new Set()) {
    const t0 = _swbNow();
    this.dispose();
    let rebuiltCount = 0;
    for (let cz = 0; cz < this.chunksPerAxis; cz++) {
      for (let cx = 0; cx < this.chunksPerAxis; cx++) {
        const key = `${cx},${cz}`;
        this._buildChunk(key, tileGroups, excludedIndices);
        rebuiltCount++;
      }
    }
    this._syncRenderGroup();
    this._dirtyChunks.clear();
    this._hasBuilt = true;
    this._lastRebuiltChunks = rebuiltCount;
    this._lastRebuildMs = _swbNow() - t0;
    return this.rootGroup;
  }

  rebuildDirty(tileGroups, excludedIndices = new Set()) {
    if (!this._hasBuilt) {
      return this.rebuildAll(tileGroups, excludedIndices);
    }
    if (this._dirtyChunks.size === 0) {
      this._lastRebuiltChunks = 0;
      this._lastRebuildMs = 0;
      return this.rootGroup;
    }
    const t0 = _swbNow();
    let rebuiltCount = 0;
    for (const key of this._dirtyChunks) {
      this._buildChunk(key, tileGroups, excludedIndices);
      rebuiltCount++;
    }
    this._syncRenderGroup();
    this._dirtyChunks.clear();
    this._lastRebuiltChunks = rebuiltCount;
    this._lastRebuildMs = _swbNow() - t0;
    return this.rootGroup;
  }

  getStats() {
    return {
      totalChunks: this.chunksPerAxis * this.chunksPerAxis,
      activeChunks: this.chunkGroups.size,
      renderDrawCalls: this.renderGroup.children.length,
      lastRebuiltChunks: this._lastRebuiltChunks,
      lastRebuildMs: this._lastRebuildMs,
    };
  }

  dispose() {
    this._disposeRenderGroup();
    for (const key of Array.from(this.chunkGroups.keys())) {
      this._disposeChunk(key);
    }
    this.chunkGroups.clear();
    this._dirtyChunks.clear();
    while (this.rootGroup.children.length > 0) {
      this.rootGroup.remove(this.rootGroup.children[0]);
    }
    this._hasBuilt = false;
  }
}
