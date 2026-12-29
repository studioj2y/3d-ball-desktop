import * as THREE from 'three';
import { applyWatercolorToon } from './meshMaterials.js';

const _GLB_MAGIC = 0x46546c67; // 'glTF'
const _GLB_CHUNK_JSON = 0x4e4f534a; // 'JSON'
const _GLB_CHUNK_BIN = 0x004e4942; // 'BIN\0'

const _GLB_TYPE_SIZES = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT2: 4,
  MAT3: 9,
  MAT4: 16,
};

const _GLB_COMP_INFO = {
  5120: { bytes: 1, ctor: Int8Array, max: 127, getter: 'getInt8' },
  5121: { bytes: 1, ctor: Uint8Array, max: 255, getter: 'getUint8' },
  5122: { bytes: 2, ctor: Int16Array, max: 32767, getter: 'getInt16' },
  5123: { bytes: 2, ctor: Uint16Array, max: 65535, getter: 'getUint16' },
  5125: { bytes: 4, ctor: Uint32Array, max: 4294967295, getter: 'getUint32' },
  5126: { bytes: 4, ctor: Float32Array, max: 1, getter: 'getFloat32' },
};

const _GLB_FALLBACK_MAT_CACHE = new Map();

export function decodeBase64ToArrayBuffer(b64) {
  if (typeof b64 !== 'string' || !b64) return new ArrayBuffer(0);
  if (typeof atob === 'function') {
    const binStr = atob(b64);
    const bytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) {
      bytes[i] = binStr.charCodeAt(i);
    }
    return bytes.buffer;
  }
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(b64, 'base64');
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  }
  throw new Error('当前运行环境不支持 Base64 解码');
}

export function parseGlbBinary(arrayBuffer) {
  if (!(arrayBuffer instanceof ArrayBuffer)) {
    if (ArrayBuffer.isView(arrayBuffer)) {
      arrayBuffer = arrayBuffer.buffer.slice(
        arrayBuffer.byteOffset,
        arrayBuffer.byteOffset + arrayBuffer.byteLength
      );
    } else {
      throw new Error('GLB 输入必须为 ArrayBuffer 或 TypedArray');
    }
  }
  if (arrayBuffer.byteLength < 20) {
    throw new Error('GLB 文件长度过短');
  }
  const view = new DataView(arrayBuffer);
  const magic = view.getUint32(0, true);
  const version = view.getUint32(4, true);
  const totalLen = view.getUint32(8, true);
  if (magic !== _GLB_MAGIC) {
    throw new Error(`无效的 GLB 文件头 magic=0x${magic.toString(16)}`);
  }
  if (version !== 2) {
    throw new Error(`不支持的 GLB 版本: ${version}`);
  }
  if (totalLen > arrayBuffer.byteLength) {
    throw new Error(`GLB 声明长度(${totalLen})超出实际字节数(${arrayBuffer.byteLength})`);
  }

  let offset = 12;
  let gltf = null;
  let binChunk = new Uint8Array(0);
  const decoder = new TextDecoder('utf-8');

  while (offset + 8 <= totalLen) {
    const chunkLen = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    const dataStart = offset + 8;
    const dataEnd = dataStart + chunkLen;
    if (dataEnd > totalLen) {
      throw new Error(`GLB chunk 越界: offset=${offset}, len=${chunkLen}`);
    }
    if (chunkType === _GLB_CHUNK_JSON) {
      const jsonBytes = new Uint8Array(arrayBuffer, dataStart, chunkLen);
      gltf = JSON.parse(decoder.decode(jsonBytes));
    } else if (chunkType === _GLB_CHUNK_BIN) {
      binChunk = new Uint8Array(arrayBuffer, dataStart, chunkLen);
    }
    offset = dataEnd;
  }

  if (!gltf || typeof gltf !== 'object') {
    throw new Error('GLB 缺少 JSON chunk');
  }
  return { gltf, binChunk };
}

export function readGlbAccessor(gltf, binChunk, accessorIndex) {
  const acc = gltf?.accessors?.[accessorIndex];
  if (!acc) throw new Error(`无效的 glTF accessor 索引: ${accessorIndex}`);
  const bv = gltf?.bufferViews?.[acc.bufferView];
  if (!bv) throw new Error(`accessor(${accessorIndex}) 缺少 bufferView`);

  const comp = _GLB_COMP_INFO[acc.componentType];
  const itemSize = _GLB_TYPE_SIZES[acc.type];
  if (!comp || !itemSize) {
    throw new Error(`不支持的 accessor 类型: componentType=${acc.componentType}, type=${acc.type}`);
  }

  const count = acc.count || 0;
  const baseOffset = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const elemBytes = comp.bytes;
  const packedStride = itemSize * elemBytes;
  const stride = bv.byteStride && bv.byteStride > 0 ? bv.byteStride : packedStride;
  const totalElems = count * itemSize;
  const normalized = Boolean(acc.normalized);

  const dv = new DataView(binChunk.buffer, binChunk.byteOffset, binChunk.byteLength);
  const out = normalized
    ? new Float32Array(totalElems)
    : new comp.ctor(totalElems);

  if (stride === packedStride && !normalized && ((binChunk.byteOffset + baseOffset) % elemBytes === 0)) {
    const src = new comp.ctor(binChunk.buffer, binChunk.byteOffset + baseOffset, totalElems);
    out.set(src);
  } else {
    let dst = 0;
    const getter = comp.getter;
    const normDiv = comp.max;
    for (let i = 0; i < count; i++) {
      let ptr = baseOffset + i * stride;
      for (let k = 0; k < itemSize; k++) {
        const val = elemBytes === 1 ? dv[getter](ptr) : dv[getter](ptr, true);
        out[dst++] = normalized ? Math.max(-1, val / normDiv) : val;
        ptr += elemBytes;
      }
    }
  }

  return { array: out, itemSize, count, normalized };
}

function _glbComposeNodeMatrix(node) {
  const mat = new THREE.Matrix4();
  if (Array.isArray(node?.matrix) && node.matrix.length === 16) {
    mat.fromArray(node.matrix);
    return mat;
  }
  const t = Array.isArray(node?.translation)
    ? new THREE.Vector3(node.translation[0], node.translation[1], node.translation[2])
    : new THREE.Vector3(0, 0, 0);
  const r = Array.isArray(node?.rotation)
    ? new THREE.Quaternion(node.rotation[0], node.rotation[1], node.rotation[2], node.rotation[3])
    : new THREE.Quaternion(0, 0, 0, 1);
  const s = Array.isArray(node?.scale)
    ? new THREE.Vector3(node.scale[0], node.scale[1], node.scale[2])
    : new THREE.Vector3(1, 1, 1);
  mat.compose(t, r, s);
  return mat;
}

export function extractGlbTemplate(arrayBuffer) {
  const { gltf, binChunk } = parseGlbBinary(arrayBuffer);
  const nodes = gltf.nodes || [];
  const meshesDef = gltf.meshes || [];
  const materialsDef = gltf.materials || [];
  const sceneIdx = typeof gltf.scene === 'number' ? gltf.scene : 0;
  const rootIndices = gltf.scenes?.[sceneIdx]?.nodes || [];

  const meshes = [];
  const anchors = {};
  const bboxMin = [Infinity, Infinity, Infinity];
  const bboxMax = [-Infinity, -Infinity, -Infinity];
  let triangleCount = 0;
  let vertexCount = 0;

  const visitNode = (nodeIdx, parentWorld) => {
    const node = nodes[nodeIdx];
    if (!node) return;
    const localMat = _glbComposeNodeMatrix(node);
    const worldMat = new THREE.Matrix4().multiplyMatrices(parentWorld, localMat);

    const cleanName = typeof node.name === 'string' ? node.name.replace(/\.\d+$/, '') : '';
    if (typeof node.mesh !== 'number') {
      if (cleanName) {
        const pos = new THREE.Vector3().setFromMatrixPosition(worldMat);
        anchors[cleanName] = [pos.x, pos.y, pos.z];
      }
    } else {
      const meshDef = meshesDef[node.mesh];
      const primitives = meshDef?.primitives || [];
      for (let pIdx = 0; pIdx < primitives.length; pIdx++) {
        const prim = primitives[pIdx];
        if (prim.mode !== undefined && prim.mode !== 4) continue; // 仅处理 TRIANGLES
        const attrs = prim.attributes || {};
        if (typeof attrs.POSITION !== 'number') continue;

        const geo = new THREE.BufferGeometry();
        const posAcc = readGlbAccessor(gltf, binChunk, attrs.POSITION);
        geo.setAttribute('position', new THREE.BufferAttribute(posAcc.array, 3));

        if (typeof attrs.NORMAL === 'number') {
          const normAcc = readGlbAccessor(gltf, binChunk, attrs.NORMAL);
          geo.setAttribute('normal', new THREE.BufferAttribute(normAcc.array, 3));
        }
        if (typeof attrs.TEXCOORD_0 === 'number') {
          const uvAcc = readGlbAccessor(gltf, binChunk, attrs.TEXCOORD_0);
          geo.setAttribute('uv', new THREE.BufferAttribute(uvAcc.array, 2));
        }
        if (typeof attrs.COLOR_0 === 'number') {
          const colAcc = readGlbAccessor(gltf, binChunk, attrs.COLOR_0);
          if (colAcc.itemSize === 4) {
            const rgb = new Float32Array(colAcc.count * 3);
            for (let i = 0; i < colAcc.count; i++) {
              rgb[i * 3] = colAcc.array[i * 4];
              rgb[i * 3 + 1] = colAcc.array[i * 4 + 1];
              rgb[i * 3 + 2] = colAcc.array[i * 4 + 2];
            }
            geo.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
          } else {
            geo.setAttribute('color', new THREE.BufferAttribute(colAcc.array, 3));
          }
        }
        if (typeof prim.indices === 'number') {
          const idxAcc = readGlbAccessor(gltf, binChunk, prim.indices);
          geo.setIndex(new THREE.BufferAttribute(idxAcc.array, 1));
        }

        // 将节点静态变换烘焙进模板几何体，兼容 staticWorldBatch 零损耗合批
        geo.applyMatrix4(worldMat);
        if (!geo.attributes.normal) {
          geo.computeVertexNormals();
        }
        geo.computeBoundingBox();
        geo.computeBoundingSphere();
        geo.userData = { ...(geo.userData || {}), shared: true };

        const bb = geo.boundingBox;
        if (bb) {
          bboxMin[0] = Math.min(bboxMin[0], bb.min.x);
          bboxMin[1] = Math.min(bboxMin[1], bb.min.y);
          bboxMin[2] = Math.min(bboxMin[2], bb.min.z);
          bboxMax[0] = Math.max(bboxMax[0], bb.max.x);
          bboxMax[1] = Math.max(bboxMax[1], bb.max.y);
          bboxMax[2] = Math.max(bboxMax[2], bb.max.z);
        }

        const vCount = geo.attributes.position.count;
        const tCount = geo.index ? Math.floor(geo.index.count / 3) : Math.floor(vCount / 3);
        vertexCount += vCount;
        triangleCount += tCount;

        const matDef = typeof prim.material === 'number' ? materialsDef[prim.material] : null;
        meshes.push({
          name: cleanName || meshDef?.name || `mesh_${nodeIdx}_${pIdx}`,
          geometry: geo,
          materialName: matDef?.name || '',
          baseColorFactor: matDef?.pbrMetallicRoughness?.baseColorFactor || null,
          emissiveFactor: matDef?.emissiveFactor || null,
          doubleSided: Boolean(matDef?.doubleSided),
        });
      }
    }

    if (Array.isArray(node.children)) {
      for (const childIdx of node.children) {
        visitNode(childIdx, worldMat);
      }
    }
  };

  const identity = new THREE.Matrix4();
  for (const rIdx of rootIndices) {
    visitNode(rIdx, identity);
  }

  return {
    meshes,
    anchors,
    stats: {
      meshCount: meshes.length,
      triangleCount,
      vertexCount,
      bboxMin: Number.isFinite(bboxMin[0]) ? bboxMin : [0, 0, 0],
      bboxMax: Number.isFinite(bboxMax[0]) ? bboxMax : [0, 0, 0],
    },
  };
}

export function normalizeShiootoMaterialKey(materialName) {
  if (typeof materialName !== 'string') return '';
  const stripped = materialName.trim().replace(/\.\d+$/, '');
  if (stripped.startsWith('shiooto_')) {
    return stripped.slice('shiooto_'.length);
  }
  return '';
}

export function resolveGlbMaterial(item, assets, opts = {}) {
  const matKey = normalizeShiootoMaterialKey(item?.materialName);
  if (matKey === 'roof' && opts?.roofMat) {
    return opts.roofMat;
  }
  if (matKey.startsWith('roof_') && assets && typeof assets.getPaletteRoofMat === 'function') {
    const colorId = matKey.slice('roof_'.length);
    if (colorId && colorId !== 'charcoal') {
      const roofMat = assets.getPaletteRoofMat(colorId);
      if (roofMat) return roofMat;
    }
  }
  if (matKey && assets && typeof assets.mat === 'function') {
    const existing = assets.mats?.[matKey];
    if (existing) return existing;
    // 支持 roof_<palette> 等动态键值或直接取回已注册材质
    try {
      const resolved = assets.mat(matKey);
      if (resolved) return resolved;
    } catch (_) {
      // 回落到 GLB 颜色创建水彩材质
    }
  }

  const rgba = Array.isArray(item?.baseColorFactor) ? item.baseColorFactor : [0.85, 0.85, 0.85, 1];
  const emis = Array.isArray(item?.emissiveFactor) ? item.emissiveFactor : [0, 0, 0];
  const side = item?.doubleSided ? THREE.DoubleSide : THREE.FrontSide;
  const cacheKey = `${rgba.map(v => Math.round(v * 255)).join(',')}|${emis.map(v => Math.round(v * 255)).join(',')}|${side}`;
  let fallback = _GLB_FALLBACK_MAT_CACHE.get(cacheKey);
  if (!fallback) {
    const col = new THREE.Color().setRGB(rgba[0], rgba[1], rgba[2]);
    const matOpts = { color: col, side };
    if (emis[0] > 0.01 || emis[1] > 0.01 || emis[2] > 0.01) {
      matOpts.emissive = new THREE.Color().setRGB(emis[0], emis[1], emis[2]);
      matOpts.emissiveIntensity = 0.75;
    }
    fallback = applyWatercolorToon(new THREE.MeshLambertMaterial(matOpts));
    _GLB_FALLBACK_MAT_CACHE.set(cacheKey, fallback);
  }
  return fallback;
}
