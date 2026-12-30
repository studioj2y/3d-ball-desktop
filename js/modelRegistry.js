import * as THREE from 'three';
import { isToolAllowedInEdition, isDemoEdition } from './editionConfig.js';
import {
  decodeBase64ToArrayBuffer,
  extractGlbTemplate,
  normalizeShiootoMaterialKey,
  resolveGlbMaterial,
} from './glbAssetLoader.js';

export const MODEL_ASSET_MANIFEST = {
  station: {
    id: 'station',
    url: './assets/models/station.glb',
    toolId: 'station',
  },
  onsen: {
    id: 'onsen',
    url: './assets/models/onsen.glb',
    toolId: 'onsen',
  },
  shrine: {
    id: 'shrine',
    url: './assets/models/shrine.glb',
    toolId: 'shrine',
  },
  lighthouse: {
    id: 'lighthouse',
    url: './assets/models/lighthouse.glb',
    toolId: 'lighthouse',
  },
  train_tram_car: {
    id: 'train_tram_car',
    url: './assets/models/train_tram_car.glb',
    toolId: null,
  },
  train_tram_single: {
    id: 'train_tram_single',
    url: './assets/models/train_tram_single.glb',
    toolId: null,
  },
  train_steam_loco: {
    id: 'train_steam_loco',
    url: './assets/models/train_steam_loco.glb',
    toolId: null,
    demoLocked: true,
  },
  house_machiya_2f: {
    id: 'house_machiya_2f',
    url: './assets/models/house_machiya_2f.glb',
    toolId: 'house',
  },
  house_cafe: {
    id: 'house_cafe',
    url: './assets/models/house_cafe.glb',
    toolId: 'house',
  },
  house_fishshop: {
    id: 'house_fishshop',
    url: './assets/models/house_fishshop.glb',
    toolId: 'house',
  },
  house_bookstore: {
    id: 'house_bookstore',
    url: './assets/models/house_bookstore.glb',
    toolId: 'house',
  },
  prop_coastal_bench: {
    id: 'prop_coastal_bench',
    url: './assets/models/prop_coastal_bench.glb',
    toolId: null,
  },
  prop_fishing_boat: {
    id: 'prop_fishing_boat',
    url: './assets/models/prop_fishing_boat.glb',
    toolId: null,
  },
  prop_corner_postbox: {
    id: 'prop_corner_postbox',
    url: './assets/models/prop_corner_postbox.glb',
    toolId: null,
  },
  prop_fishing_pier: {
    id: 'prop_fishing_pier',
    url: './assets/models/prop_fishing_pier.glb',
    toolId: null,
  },
  prop_hillside_jizo: {
    id: 'prop_hillside_jizo',
    url: './assets/models/prop_hillside_jizo.glb',
    toolId: null,
  },
};

const _MR_TEMPLATES = new Map();
const _MR_PENDING = new Map();

export function getLoadedModelTemplate(id) {
  return _MR_TEMPLATES.get(id) || null;
}

export function hasLoadedModelTemplate(id) {
  return _MR_TEMPLATES.has(id);
}

export function registerModelBuffer(id, arrayBuffer) {
  if (!id || !arrayBuffer) return null;
  const template = extractGlbTemplate(arrayBuffer);
  _MR_TEMPLATES.set(id, template);
  return template;
}

export function preloadInlineModelsChunk(opts = {}) {
  const inlineMap = typeof globalThis !== 'undefined' ? globalThis.__SHIOOTO_GLB_DATA__ : null;
  if (!inlineMap || typeof inlineMap !== 'object') {
    return { loaded: [], remaining: 0, done: true };
  }
  const maxCount = Math.max(1, Number(opts.maxCount) || 3);
  const maxMs = Math.max(1, Number(opts.maxMs) || 10);
  const nowFn = typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? () => performance.now()
    : () => Date.now();
  const t0 = nowFn();
  const pending = [];
  for (const [id, b64] of Object.entries(inlineMap)) {
    if (!_MR_TEMPLATES.has(id) && typeof b64 === 'string' && b64) {
      pending.push([id, b64]);
    }
  }
  const loaded = [];
  let idx = 0;
  while (idx < pending.length && loaded.length < maxCount) {
    const [id, b64] = pending[idx++];
    try {
      const buf = decodeBase64ToArrayBuffer(b64);
      registerModelBuffer(id, buf);
      loaded.push(id);
    } catch (err) {
      console.warn(`[ModelRegistry] 内联 GLB 解析失败 (${id}):`, err);
    }
    if (idx < pending.length && nowFn() - t0 >= maxMs) break;
  }
  const remaining = pending.length - idx;
  return { loaded, remaining, done: remaining <= 0 };
}

export function preloadInlineModels() {
  const inlineMap = typeof globalThis !== 'undefined' ? globalThis.__SHIOOTO_GLB_DATA__ : null;
  if (!inlineMap || typeof inlineMap !== 'object') return [];
  const loaded = [];
  for (const [id, b64] of Object.entries(inlineMap)) {
    if (_MR_TEMPLATES.has(id) || typeof b64 !== 'string' || !b64) continue;
    try {
      const buf = decodeBase64ToArrayBuffer(b64);
      registerModelBuffer(id, buf);
      loaded.push(id);
    } catch (err) {
      console.warn(`[ModelRegistry] 内联 GLB 解析失败 (${id}):`, err);
    }
  }
  return loaded;
}

export async function preloadModelAssets(ids = null) {
  const newlyLoaded = [...preloadInlineModels()];
  const targetIds = Array.isArray(ids) ? ids : Object.keys(MODEL_ASSET_MANIFEST);

  const tasks = targetIds.map(async (id) => {
    if (_MR_TEMPLATES.has(id)) return;
    const entry = MODEL_ASSET_MANIFEST[id];
    if (!entry) return;
    if (entry.toolId && !isToolAllowedInEdition(entry.toolId)) return;
    if (entry.demoLocked && isDemoEdition()) return;

    if (_MR_PENDING.has(id)) {
      await _MR_PENDING.get(id);
      return;
    }
    if (typeof fetch !== 'function') return;

    const task = (async () => {
      try {
        const res = await fetch(entry.url);
        if (!res || !res.ok) return;
        const buf = await res.arrayBuffer();
        registerModelBuffer(id, buf);
        newlyLoaded.push(id);
      } catch (err) {
        console.warn(`[ModelRegistry] 异步加载 GLB 失败，保留程序化回退 (${id}):`, err);
      } finally {
        _MR_PENDING.delete(id);
      }
    })();

    _MR_PENDING.set(id, task);
    await task;
  });

  await Promise.all(tasks);
  return newlyLoaded;
}

export function instantiateModelIntoGroup(id, targetGroup, assets, opts = {}) {
  const template = _MR_TEMPLATES.get(id);
  if (!template || !targetGroup) return { ok: false, anchors: null, stats: null };

  const gx = opts.gx;
  const gz = opts.gz;
  const interactType = opts.interactType !== undefined ? opts.interactType : 'building';
  const disableRaycast = Boolean(opts.disableRaycast);
  const noCastKeys = opts.noCastShadowKeys instanceof Set
    ? opts.noCastShadowKeys
    : new Set(['lampWarm']);

  for (const item of template.meshes) {
    const mat = resolveGlbMaterial(item, assets, opts);
    const mesh = new THREE.Mesh(item.geometry, mat);
    mesh.name = item.name;
    const matKey = normalizeShiootoMaterialKey(item.materialName);
    const isNoCastName = typeof item.name === 'string' && item.name.includes('_NoCast');
    const ud = {};
    if (interactType && gx !== undefined && gz !== undefined) {
      ud.interactType = interactType;
      ud.gx = gx;
      ud.gz = gz;
    }
    if (noCastKeys.has(matKey) || isNoCastName) {
      ud.noCastShadow = true;
    }
    mesh.userData = ud;
    if (disableRaycast) {
      mesh.raycast = () => {};
    }
    targetGroup.add(mesh);
  }

  return {
    ok: true,
    anchors: template.anchors,
    stats: template.stats,
  };
}

export function clearModelRegistryForTest() {
  _MR_TEMPLATES.clear();
  _MR_PENDING.clear();
}
