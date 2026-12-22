import * as THREE from 'three';
import { GRID_SIZE } from './constants.js';
import { _getStaticFlatMat, _getStaticTintTexMat } from './meshMaterials.js';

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
