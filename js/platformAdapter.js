/**
 * 平台适配驱动层（Web / PyWebView / 预留 Electron）
 * - 统一存档读写、多槽位、偏好存储、窗口/下载与成就契约
 * - 保持零 DOM/Electron 强依赖，浏览器隐私模式与无头单测安全降级
 */

import {
  VALID_SLOT_IDS,
  isValidSlotId,
  sanitizeSlotName,
  summarizeSavePayload,
} from './saveMigration.js';

const _PA_UNIFIED_SAVE_KEY = 'shiooto_unified_save_v3';
const _PA_UNIFIED_POSTCARD_KEY = 'shiooto_unified_save_v3_postcards';
const _PA_SAVE_SLOTS_INDEX_KEY = 'shiooto_save_slots_index_v1';
const _PA_SAVE_SLOT_PREFIX = 'shiooto_save_slot_';

const _PA_LEGACY_SAVE_PAIRS = [
  { saveKey: 'shiooto_diorama_bottle_v2', cardKey: 'shiooto_diorama_bottle_v2_postcards' },
  { saveKey: 'shiooto_bottle_save_v2', cardKey: 'shiooto_bottle_save_v2_postcards' },
  { saveKey: 'shiooto_diorama_save_v1', cardKey: 'shiooto_diorama_postcards_v1' },
];

function _paResolveStorage(explicitStorage) {
  if (explicitStorage) return explicitStorage;
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    // 隐私模式或无存储环境
  }
  return null;
}

function _paSafeGetItem(storage, key) {
  if (!storage || typeof storage.getItem !== 'function') return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function _paSafeSetItem(storage, key, val) {
  if (!storage || typeof storage.setItem !== 'function') return false;
  try {
    storage.setItem(key, String(val));
    return true;
  } catch {
    return false;
  }
}

function _paSafeRemoveItem(storage, key) {
  if (!storage || typeof storage.removeItem !== 'function') return false;
  try {
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

function _paDefaultSlotLabel(slotId) {
  const idx = VALID_SLOT_IDS.indexOf(slotId);
  return `海岛槽位 ${idx >= 0 ? idx + 1 : 1}`;
}

export function normalizePlatformSlotEntry(slotId, rawEntry) {
  if (!rawEntry || !rawEntry.occupied) {
    return {
      slotId,
      occupied: false,
      name: '',
      updatedAt: 0,
      summary: null,
    };
  }
  const summary = (rawEntry.summary && typeof rawEntry.summary === 'object') ? rawEntry.summary : null;
  const rawTs = Number(rawEntry.updatedAt || summary?.updatedAt || 0);
  return {
    slotId,
    occupied: true,
    name: sanitizeSlotName(rawEntry.name, _paDefaultSlotLabel(slotId)),
    updatedAt: Number.isFinite(rawTs) && rawTs > 0 ? rawTs : 0,
    summary,
  };
}

function _paScoreSaveCandidate(data) {
  if (!data || !Array.isArray(data.tiles)) return -1;
  const disc = Array.isArray(data.discovered) ? data.discovered.length : 0;
  const wishes = Array.isArray(data.completedWishes) ? data.completedWishes.length : 0;
  const cards = Array.isArray(data.unlockedTravelerCards) ? data.unlockedTravelerCards.length : 0;
  const trips = Number(data.totalTrips) || 0;
  const stamps = Array.isArray(data.islandStamps) ? data.islandStamps.length : 0;
  const nonEmptyTiles = data.tiles.reduce(
    (acc, t) => acc + ((t && (t.level > 0 || t.trackMask > 0 || t.building)) ? 1 : 0),
    0
  );
  return disc * 10 + (wishes + cards) * 25 + stamps * 20 + Math.min(200, trips) + nonEmptyTiles * 0.25;
}

function _paReadLegacyFromStorage(storage) {
  let best = null;
  let bestScore = -1;
  let bestCardRaw = null;
  for (const pair of _PA_LEGACY_SAVE_PAIRS) {
    try {
      const raw = _paSafeGetItem(storage, pair.saveKey);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      const sc = _paScoreSaveCandidate(parsed);
      if (sc > bestScore) {
        bestScore = sc;
        best = parsed;
        bestCardRaw = _paSafeGetItem(storage, pair.cardKey);
      }
    } catch {
      // 忽略损坏的旧存储项
    }
  }
  if (!best) return null;
  let postcards = [];
  if (bestCardRaw) {
    try {
      const arr = JSON.parse(bestCardRaw);
      if (Array.isArray(arr)) postcards = arr;
    } catch {
      // 忽略旧明信片缓存异常
    }
  }
  return { save: best, postcards, migratedFromLegacy: true };
}

function _paBrowserDownloadDataUrl(dataUrl, filename) {
  if (typeof document === 'undefined') return { ok: false, browserOnly: true };
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  return { ok: true };
}

function _paBrowserExportJsonText(jsonText, filename) {
  if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    return { ok: false, browserOnly: true };
  }
  const blob = new Blob([jsonText], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { ok: true };
}

function _paBrowserSwitchStyle(targetStyle) {
  if (typeof window === 'undefined') return false;
  const isStandalone = window.location.pathname.includes('_standalone') || window.location.protocol === 'file:';
  const nextHref = targetStyle === 'ss'
    ? (isStandalone ? './sprite_stack_standalone.html' : './sprite_stack.html')
    : (isStandalone ? './diorama_3d_standalone.html' : './index.html');
  window.location.href = `${nextHref}#skipIntro=1`;
  return true;
}

export function createWebPlatformDriver(opts = {}) {
  const prefix = typeof opts.savePrefix === 'string' ? opts.savePrefix : '';
  const getStorage = () => _paResolveStorage(opts.storage);
  const kUnifiedSave = `${prefix}${_PA_UNIFIED_SAVE_KEY}`;
  const kUnifiedPostcards = `${prefix}${_PA_UNIFIED_POSTCARD_KEY}`;
  const kSlotsIndex = `${prefix}${_PA_SAVE_SLOTS_INDEX_KEY}`;
  const kSlotPrefix = `${prefix}${_PA_SAVE_SLOT_PREFIX}`;

  const readSlotIndex = () => {
    try {
      const raw = _paSafeGetItem(getStorage(), kSlotsIndex);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
    } catch {
      return {};
    }
  };

  const writeSlotIndex = indexObj => _paSafeSetItem(getStorage(), kSlotsIndex, JSON.stringify(indexObj || {}));

  const readUnifiedSync = () => {
    const storage = getStorage();
    try {
      const raw = _paSafeGetItem(storage, kUnifiedSave);
      if (raw) {
        const parsed = JSON.parse(raw);
        let postcards = [];
        try {
          const pcRaw = _paSafeGetItem(storage, kUnifiedPostcards);
          if (pcRaw) {
            const arr = JSON.parse(pcRaw);
            if (Array.isArray(arr)) postcards = arr;
          }
        } catch {
          // 忽略明信片解析异常
        }
        return { save: parsed, postcards };
      }
    } catch {
      // 忽略主读取异常
    }
    // 非默认命名空间（例如 Demo）绝不迁移完整版历史存档，避免串档
    if (prefix) return null;
    return _paReadLegacyFromStorage(storage);
  };

  const writeUnifiedSync = (payloadObj, postcardsArr) => {
    const storage = getStorage();
    if (!_paSafeSetItem(storage, kUnifiedSave, JSON.stringify(payloadObj))) {
      return false;
    }
    if (Array.isArray(postcardsArr)) {
      _paSafeSetItem(storage, kUnifiedPostcards, JSON.stringify(postcardsArr.slice(0, 8)));
    }
    return true;
  };

  return {
    kind: 'web',
    isDesktop: false,
    savePrefix: prefix,
    capabilities: {
      kind: 'web',
      isDesktop: false,
      hasNativeFileDialog: false,
      hasDesktopWindow: false,
      hasAchievements: false,
      saveNamespace: prefix || 'default',
    },

    async getAppInfo() {
      return { isDesktop: false, platform: 'web' };
    },

    readUnifiedSync,
    writeUnifiedSync,

    async loadSave() {
      const bundle = readUnifiedSync();
      return bundle ? { ...bundle, source: 'local' } : null;
    },

    async saveData(payloadObj, postcardsArr) {
      return writeUnifiedSync(payloadObj, postcardsArr);
    },

    async listSlots() {
      const storage = getStorage();
      const idx = readSlotIndex();
      return VALID_SLOT_IDS.map(slotId => {
        try {
          const raw = _paSafeGetItem(storage, `${kSlotPrefix}${slotId}`);
          if (!raw) return normalizePlatformSlotEntry(slotId, null);
          const meta = idx[slotId];
          let summary = (meta && typeof meta.summary === 'object') ? meta.summary : null;
          if (!summary) {
            try {
              summary = summarizeSavePayload(JSON.parse(raw));
            } catch {
              summary = null;
            }
          }
          return normalizePlatformSlotEntry(slotId, {
            occupied: true,
            name: meta?.name,
            updatedAt: meta?.updatedAt || summary?.updatedAt || 0,
            summary,
          });
        } catch {
          return normalizePlatformSlotEntry(slotId, null);
        }
      });
    },

    async saveSlot(slotId, name, payloadObj, postcardsArr = []) {
      if (!isValidSlotId(slotId)) return { ok: false, error: '无效存档槽位' };
      if (!payloadObj || typeof payloadObj !== 'object' || Array.isArray(payloadObj)) {
        return { ok: false, error: '无效存档内容' };
      }
      const storage = getStorage();
      const cleanName = sanitizeSlotName(name, _paDefaultSlotLabel(slotId));
      const summary = summarizeSavePayload(payloadObj);
      const updatedAt = summary.updatedAt || Date.now();
      const saveStr = JSON.stringify(payloadObj);
      const pcList = Array.isArray(postcardsArr) ? postcardsArr : [];

      if (!_paSafeSetItem(storage, `${kSlotPrefix}${slotId}`, saveStr)) {
        return { ok: false, error: '浏览器本地存储空间不足' };
      }
      _paSafeSetItem(storage, `${kSlotPrefix}${slotId}_postcards`, JSON.stringify(pcList.slice(0, 8)));
      const meta = normalizePlatformSlotEntry(slotId, {
        occupied: true,
        name: cleanName,
        updatedAt,
        summary,
      });
      const idx = readSlotIndex();
      idx[slotId] = { name: meta.name, updatedAt: meta.updatedAt, summary: meta.summary };
      writeSlotIndex(idx);
      return { ok: true, meta };
    },

    async loadSlot(slotId) {
      if (!isValidSlotId(slotId)) return { ok: false, error: '无效存档槽位' };
      const storage = getStorage();
      try {
        const raw = _paSafeGetItem(storage, `${kSlotPrefix}${slotId}`);
        if (!raw) return { ok: false, error: '该槽位暂无存档' };
        const save = JSON.parse(raw);
        let postcards = [];
        try {
          const pcRaw = _paSafeGetItem(storage, `${kSlotPrefix}${slotId}_postcards`);
          if (pcRaw) {
            const arr = JSON.parse(pcRaw);
            if (Array.isArray(arr)) postcards = arr;
          }
        } catch {
          // 忽略槽位明信片解析异常
        }
        const idx = readSlotIndex();
        const entry = idx[slotId] || {};
        const summary = entry.summary || summarizeSavePayload(save);
        const meta = normalizePlatformSlotEntry(slotId, {
          occupied: true,
          name: entry.name,
          updatedAt: entry.updatedAt || summary.updatedAt || 0,
          summary,
        });
        return { ok: true, save, postcards, meta };
      } catch {
        return { ok: false, error: '读取槽位存档失败' };
      }
    },

    async renameSlot(slotId, newName) {
      if (!isValidSlotId(slotId)) return { ok: false, error: '无效存档槽位' };
      const storage = getStorage();
      const cleanName = sanitizeSlotName(newName, _paDefaultSlotLabel(slotId));
      try {
        const raw = _paSafeGetItem(storage, `${kSlotPrefix}${slotId}`);
        if (!raw) return { ok: false, error: '空槽位无法改名' };
        const idx = readSlotIndex();
        const prev = idx[slotId] || {};
        let summary = prev.summary || null;
        if (!summary) {
          try {
            summary = summarizeSavePayload(JSON.parse(raw));
          } catch {
            summary = null;
          }
        }
        const updatedAt = prev.updatedAt || summary?.updatedAt || Date.now();
        idx[slotId] = { name: cleanName, updatedAt, summary };
        writeSlotIndex(idx);
        const meta = normalizePlatformSlotEntry(slotId, {
          occupied: true,
          name: cleanName,
          updatedAt,
          summary,
        });
        return { ok: true, meta };
      } catch {
        return { ok: false, error: '重命名槽位失败' };
      }
    },

    async deleteSlot(slotId) {
      if (!isValidSlotId(slotId)) return { ok: false, error: '无效存档槽位' };
      const storage = getStorage();
      _paSafeRemoveItem(storage, `${kSlotPrefix}${slotId}`);
      _paSafeRemoveItem(storage, `${kSlotPrefix}${slotId}_postcards`);
      const idx = readSlotIndex();
      delete idx[slotId];
      writeSlotIndex(idx);
      return { ok: true };
    },

    async clearAllSaves() {
      const storage = getStorage();
      _paSafeRemoveItem(storage, kUnifiedSave);
      _paSafeRemoveItem(storage, kUnifiedPostcards);
      _paSafeRemoveItem(storage, kSlotsIndex);
      for (const slotId of VALID_SLOT_IDS) {
        _paSafeRemoveItem(storage, `${kSlotPrefix}${slotId}`);
        _paSafeRemoveItem(storage, `${kSlotPrefix}${slotId}_postcards`);
      }
      return { ok: true, browserOnly: true };
    },

    async setViewMode() {
      return { ok: false, browserOnly: true };
    },

    async setAlwaysOnTop() {
      return { ok: false, browserOnly: true };
    },

    async switchStyle(targetStyle) {
      return _paBrowserSwitchStyle(targetStyle);
    },

    async markIntroDismissed() {
      return { ok: false, browserOnly: true };
    },

    async downloadDataUrl(dataUrl, filename = 'shiooto-postcard.png') {
      return _paBrowserDownloadDataUrl(dataUrl, filename);
    },

    async exportJsonText(jsonText, filename = 'shiooto-world.json') {
      return _paBrowserExportJsonText(jsonText, filename);
    },

    async openSaveFolder() {
      return { ok: false, browserOnly: true };
    },

    getPref(key, fallback = null) {
      if (!key) return fallback;
      const val = _paSafeGetItem(getStorage(), `${prefix}${key}`);
      return val === null ? fallback : val;
    },

    setPref(key, value) {
      if (!key) return false;
      const storage = getStorage();
      if (value === null || value === undefined) {
        return _paSafeRemoveItem(storage, `${prefix}${key}`);
      }
      return _paSafeSetItem(storage, `${prefix}${key}`, value);
    },

    async unlockAchievement(id) {
      return { ok: false, unsupported: true, id: String(id || '') };
    },
  };
}

export function createPyWebViewPlatformDriver(api, opts = {}) {
  const webFallback = createWebPlatformDriver(opts);

  return {
    ...webFallback,
    kind: 'pywebview',
    isDesktop: true,
    rawApi: api,
    capabilities: {
      kind: 'pywebview',
      isDesktop: true,
      hasNativeFileDialog: true,
      hasDesktopWindow: true,
      hasAchievements: false,
      saveNamespace: webFallback.savePrefix || 'default',
    },

    async getAppInfo() {
      if (api && typeof api.get_app_info === 'function') {
        try {
          const info = await api.get_app_info();
          return info || { isDesktop: true, platform: 'pywebview' };
        } catch {
          return { isDesktop: true, platform: 'pywebview' };
        }
      }
      return { isDesktop: true, platform: 'pywebview' };
    },

    async loadSave() {
      const localBundle = webFallback.readUnifiedSync();
      if (api && typeof api.load_save === 'function') {
        try {
          const res = await api.load_save();
          if (res && res.saveJson) {
            const parsed = JSON.parse(res.saveJson);
            let postcards = [];
            if (res.postcardsJson) {
              try {
                const arr = JSON.parse(res.postcardsJson);
                if (Array.isArray(arr)) postcards = arr;
              } catch {
                // 忽略明信片 JSON 解析失败
              }
            }
            webFallback.writeUnifiedSync(parsed, postcards);
            return { save: parsed, postcards, source: 'desktop' };
          }
          if (localBundle && localBundle.save) {
            await this.saveData(localBundle.save, localBundle.postcards || []);
            return { ...localBundle, source: 'migrated-to-desktop' };
          }
        } catch {
          // 回退使用 localStorage
        }
      }
      return localBundle ? { ...localBundle, source: 'local' } : null;
    },

    async saveData(payloadObj, postcardsArr) {
      webFallback.writeUnifiedSync(payloadObj, postcardsArr);
      if (api && typeof api.save_data === 'function') {
        try {
          const saveStr = JSON.stringify(payloadObj);
          const pcStr = Array.isArray(postcardsArr) ? JSON.stringify(postcardsArr.slice(0, 20)) : null;
          await api.save_data(saveStr, pcStr);
          return true;
        } catch {
          return false;
        }
      }
      return true;
    },

    async listSlots() {
      if (api && typeof api.list_slots === 'function') {
        try {
          const res = await api.list_slots();
          if (Array.isArray(res)) {
            const byId = new Map(res.filter(x => x && isValidSlotId(x.slotId)).map(x => [x.slotId, x]));
            return VALID_SLOT_IDS.map(id => normalizePlatformSlotEntry(id, byId.get(id)));
          }
        } catch {
          // 回退读取本地缓存
        }
      }
      return webFallback.listSlots();
    },

    async saveSlot(slotId, name, payloadObj, postcardsArr = []) {
      if (!isValidSlotId(slotId)) return { ok: false, error: '无效存档槽位' };
      if (!payloadObj || typeof payloadObj !== 'object' || Array.isArray(payloadObj)) {
        return { ok: false, error: '无效存档内容' };
      }
      const cleanName = sanitizeSlotName(name, _paDefaultSlotLabel(slotId));
      const summary = summarizeSavePayload(payloadObj);
      const updatedAt = summary.updatedAt || Date.now();
      const saveStr = JSON.stringify(payloadObj);
      const pcList = Array.isArray(postcardsArr) ? postcardsArr : [];

      if (api && typeof api.save_slot === 'function') {
        try {
          const pcStr = JSON.stringify(pcList.slice(0, 20));
          const res = await api.save_slot(slotId, cleanName, saveStr, pcStr);
          if (!res || !res.ok) {
            return { ok: false, error: res?.error || '桌面端保存槽位失败' };
          }
          const meta = res.meta
            ? normalizePlatformSlotEntry(slotId, { ...res.meta, occupied: true })
            : normalizePlatformSlotEntry(slotId, { occupied: true, name: cleanName, updatedAt, summary });
          await webFallback.saveSlot(slotId, meta.name, payloadObj, pcList);
          return { ok: true, meta };
        } catch {
          return { ok: false, error: '桌面端保存槽位异常' };
        }
      }
      return webFallback.saveSlot(slotId, cleanName, payloadObj, pcList);
    },

    async loadSlot(slotId) {
      if (!isValidSlotId(slotId)) return { ok: false, error: '无效存档槽位' };
      if (api && typeof api.load_slot === 'function') {
        try {
          const res = await api.load_slot(slotId);
          if (!res || !res.ok || !res.saveJson) {
            return { ok: false, error: res?.error || '该槽位暂无存档' };
          }
          const save = JSON.parse(res.saveJson);
          let postcards = [];
          if (res.postcardsJson) {
            try {
              const arr = JSON.parse(res.postcardsJson);
              if (Array.isArray(arr)) postcards = arr;
            } catch {
              // 忽略槽位明信片解析异常
            }
          }
          const meta = normalizePlatformSlotEntry(slotId, {
            ...(res.meta || {}),
            occupied: true,
            summary: res.meta?.summary || summarizeSavePayload(save),
          });
          return { ok: true, save, postcards, meta };
        } catch {
          return { ok: false, error: '读取桌面端槽位存档失败' };
        }
      }
      return webFallback.loadSlot(slotId);
    },

    async renameSlot(slotId, newName) {
      if (!isValidSlotId(slotId)) return { ok: false, error: '无效存档槽位' };
      const cleanName = sanitizeSlotName(newName, _paDefaultSlotLabel(slotId));
      if (api && typeof api.rename_slot === 'function') {
        try {
          const res = await api.rename_slot(slotId, cleanName);
          if (!res || !res.ok) {
            return { ok: false, error: res?.error || '重命名槽位失败' };
          }
          const meta = normalizePlatformSlotEntry(slotId, { ...(res.meta || {}), name: cleanName, occupied: true });
          await webFallback.renameSlot(slotId, meta.name);
          return { ok: true, meta };
        } catch {
          return { ok: false, error: '桌面端重命名槽位异常' };
        }
      }
      return webFallback.renameSlot(slotId, cleanName);
    },

    async deleteSlot(slotId) {
      if (!isValidSlotId(slotId)) return { ok: false, error: '无效存档槽位' };
      if (api && typeof api.delete_slot === 'function') {
        try {
          const res = await api.delete_slot(slotId);
          if (!res || !res.ok) {
            return { ok: false, error: res?.error || '删除槽位失败' };
          }
        } catch {
          return { ok: false, error: '桌面端删除槽位异常' };
        }
      }
      return webFallback.deleteSlot(slotId);
    },

    async clearAllSaves() {
      await webFallback.clearAllSaves();
      if (api && typeof api.clear_save === 'function') {
        try {
          return await api.clear_save();
        } catch {
          return { ok: false };
        }
      }
      return { ok: true, browserOnly: true };
    },

    async setViewMode(mode) {
      if (api && typeof api.set_view_mode === 'function') {
        try {
          return await api.set_view_mode(mode);
        } catch {
          return { ok: false };
        }
      }
      return { ok: false, browserOnly: true };
    },

    async setAlwaysOnTop(enabled) {
      if (api && typeof api.set_always_on_top === 'function') {
        try {
          return await api.set_always_on_top(Boolean(enabled));
        } catch {
          return { ok: false };
        }
      }
      return { ok: false, browserOnly: true };
    },

    async switchStyle(targetStyle) {
      if (api && typeof api.switch_style === 'function') {
        try {
          await api.switch_style(targetStyle);
          return true;
        } catch {
          // 回退页面跳转
        }
      }
      return webFallback.switchStyle(targetStyle);
    },

    async markIntroDismissed() {
      if (api && typeof api.mark_intro_dismissed === 'function') {
        try {
          return await api.mark_intro_dismissed();
        } catch {
          return { ok: false };
        }
      }
      return { ok: false, browserOnly: true };
    },

    async downloadDataUrl(dataUrl, filename = 'shiooto-postcard.png') {
      if (api && typeof api.save_png === 'function') {
        try {
          return await api.save_png(filename, dataUrl);
        } catch {
          // 回退 browser 下载
        }
      }
      return webFallback.downloadDataUrl(dataUrl, filename);
    },

    async exportJsonText(jsonText, filename = 'shiooto-world.json') {
      if (api && typeof api.export_json === 'function') {
        try {
          return await api.export_json(filename, jsonText);
        } catch {
          // 回退 Blob 下载
        }
      }
      return webFallback.exportJsonText(jsonText, filename);
    },

    async openSaveFolder() {
      if (api && typeof api.open_save_folder === 'function') {
        try {
          return await api.open_save_folder();
        } catch {
          return { ok: false };
        }
      }
      return { ok: false, browserOnly: true };
    },
  };
}

export function createElectronPlatformDriver(bridge, opts = {}) {
  const webFallback = createWebPlatformDriver(opts);

  return {
    ...webFallback,
    kind: 'electron',
    isDesktop: true,
    rawApi: bridge,
    capabilities: {
      kind: 'electron',
      isDesktop: true,
      hasNativeFileDialog: true,
      hasDesktopWindow: true,
      hasAchievements: typeof bridge?.unlockAchievement === 'function',
      saveNamespace: webFallback.savePrefix || 'default',
    },

    async getAppInfo() {
      if (bridge && typeof bridge.getAppInfo === 'function') {
        try {
          const info = await bridge.getAppInfo();
          return info || { isDesktop: true, platform: 'electron' };
        } catch {
          return { isDesktop: true, platform: 'electron' };
        }
      }
      return { isDesktop: true, platform: 'electron' };
    },

    async loadSave() {
      if (bridge && typeof bridge.loadSave === 'function') {
        try {
          const res = await bridge.loadSave();
          if (res && res.saveJson) {
            const parsed = JSON.parse(res.saveJson);
            const postcards = res.postcardsJson ? JSON.parse(res.postcardsJson) : [];
            webFallback.writeUnifiedSync(parsed, Array.isArray(postcards) ? postcards : []);
            return { save: parsed, postcards: Array.isArray(postcards) ? postcards : [], source: 'desktop' };
          }
        } catch {
          // 回退本地缓存
        }
      }
      return webFallback.loadSave();
    },

    async saveData(payloadObj, postcardsArr) {
      webFallback.writeUnifiedSync(payloadObj, postcardsArr);
      if (bridge && typeof bridge.saveData === 'function') {
        try {
          const saveStr = JSON.stringify(payloadObj);
          const pcStr = Array.isArray(postcardsArr) ? JSON.stringify(postcardsArr.slice(0, 20)) : null;
          return Boolean(await bridge.saveData(saveStr, pcStr));
        } catch {
          return false;
        }
      }
      return true;
    },

    async listSlots() {
      if (bridge && typeof bridge.listSlots === 'function') {
        try {
          const res = await bridge.listSlots();
          if (Array.isArray(res)) {
            const byId = new Map(res.filter(x => x && isValidSlotId(x.slotId)).map(x => [x.slotId, x]));
            return VALID_SLOT_IDS.map(id => normalizePlatformSlotEntry(id, byId.get(id)));
          }
        } catch {
          // 回退本地
        }
      }
      return webFallback.listSlots();
    },

    async saveSlot(slotId, name, payloadObj, postcardsArr = []) {
      if (!isValidSlotId(slotId)) return { ok: false, error: '无效存档槽位' };
      if (!payloadObj || typeof payloadObj !== 'object' || Array.isArray(payloadObj)) {
        return { ok: false, error: '无效存档内容' };
      }
      const cleanName = sanitizeSlotName(name, _paDefaultSlotLabel(slotId));
      const saveStr = JSON.stringify(payloadObj);
      const pcList = Array.isArray(postcardsArr) ? postcardsArr : [];
      if (bridge && typeof bridge.saveSlot === 'function') {
        try {
          const res = await bridge.saveSlot(slotId, cleanName, saveStr, JSON.stringify(pcList.slice(0, 20)));
          if (!res || !res.ok) return { ok: false, error: res?.error || '保存槽位失败' };
          const meta = normalizePlatformSlotEntry(slotId, { ...(res.meta || {}), name: cleanName, occupied: true });
          return { ok: true, meta };
        } catch {
          return { ok: false, error: '桌面端保存槽位异常' };
        }
      }
      return webFallback.saveSlot(slotId, cleanName, payloadObj, pcList);
    },

    async loadSlot(slotId) {
      if (!isValidSlotId(slotId)) return { ok: false, error: '无效存档槽位' };
      if (bridge && typeof bridge.loadSlot === 'function') {
        try {
          const res = await bridge.loadSlot(slotId);
          if (!res || !res.ok || !res.saveJson) return { ok: false, error: res?.error || '该槽位暂无存档' };
          const save = JSON.parse(res.saveJson);
          const postcards = res.postcardsJson ? JSON.parse(res.postcardsJson) : [];
          const meta = normalizePlatformSlotEntry(slotId, {
            ...(res.meta || {}),
            occupied: true,
            summary: res.meta?.summary || summarizeSavePayload(save),
          });
          return { ok: true, save, postcards: Array.isArray(postcards) ? postcards : [], meta };
        } catch {
          return { ok: false, error: '读取槽位存档失败' };
        }
      }
      return webFallback.loadSlot(slotId);
    },

    async renameSlot(slotId, newName) {
      if (!isValidSlotId(slotId)) return { ok: false, error: '无效存档槽位' };
      const cleanName = sanitizeSlotName(newName, _paDefaultSlotLabel(slotId));
      if (bridge && typeof bridge.renameSlot === 'function') {
        try {
          const res = await bridge.renameSlot(slotId, cleanName);
          if (!res || !res.ok) return { ok: false, error: res?.error || '重命名槽位失败' };
          return { ok: true, meta: normalizePlatformSlotEntry(slotId, { ...(res.meta || {}), name: cleanName, occupied: true }) };
        } catch {
          return { ok: false, error: '重命名槽位异常' };
        }
      }
      return webFallback.renameSlot(slotId, cleanName);
    },

    async deleteSlot(slotId) {
      if (!isValidSlotId(slotId)) return { ok: false, error: '无效存档槽位' };
      if (bridge && typeof bridge.deleteSlot === 'function') {
        try {
          const res = await bridge.deleteSlot(slotId);
          if (!res || !res.ok) return { ok: false, error: res?.error || '删除槽位失败' };
        } catch {
          return { ok: false, error: '删除槽位异常' };
        }
      }
      return webFallback.deleteSlot(slotId);
    },

    async clearAllSaves() {
      await webFallback.clearAllSaves();
      if (bridge && typeof bridge.clearAllSaves === 'function') {
        try {
          return await bridge.clearAllSaves();
        } catch {
          return { ok: false };
        }
      }
      return { ok: true };
    },

    async setViewMode(mode) {
      if (bridge && typeof bridge.setViewMode === 'function') {
        try {
          return await bridge.setViewMode(mode);
        } catch {
          return { ok: false };
        }
      }
      return { ok: false, browserOnly: true };
    },

    async setAlwaysOnTop(enabled) {
      if (bridge && typeof bridge.setAlwaysOnTop === 'function') {
        try {
          return await bridge.setAlwaysOnTop(Boolean(enabled));
        } catch {
          return { ok: false };
        }
      }
      return { ok: false, browserOnly: true };
    },

    async switchStyle(targetStyle) {
      if (bridge && typeof bridge.switchStyle === 'function') {
        try {
          await bridge.switchStyle(targetStyle);
          return true;
        } catch {
          // 回退跳转
        }
      }
      return webFallback.switchStyle(targetStyle);
    },

    async markIntroDismissed() {
      if (bridge && typeof bridge.markIntroDismissed === 'function') {
        try {
          return await bridge.markIntroDismissed();
        } catch {
          return { ok: false };
        }
      }
      return { ok: false, browserOnly: true };
    },

    async downloadDataUrl(dataUrl, filename = 'shiooto-postcard.png') {
      if (bridge && typeof bridge.savePng === 'function') {
        try {
          return await bridge.savePng(filename, dataUrl);
        } catch {
          // 回退 browser 下载
        }
      }
      return webFallback.downloadDataUrl(dataUrl, filename);
    },

    async exportJsonText(jsonText, filename = 'shiooto-world.json') {
      if (bridge && typeof bridge.exportJson === 'function') {
        try {
          return await bridge.exportJson(filename, jsonText);
        } catch {
          // 回退 Blob 下载
        }
      }
      return webFallback.exportJsonText(jsonText, filename);
    },

    async openSaveFolder() {
      if (bridge && typeof bridge.openSaveFolder === 'function') {
        try {
          return await bridge.openSaveFolder();
        } catch {
          return { ok: false };
        }
      }
      return { ok: false, browserOnly: true };
    },

    async unlockAchievement(id) {
      if (bridge && typeof bridge.unlockAchievement === 'function') {
        try {
          return await bridge.unlockAchievement(String(id || ''));
        } catch {
          return { ok: false, id: String(id || '') };
        }
      }
      return { ok: false, unsupported: true, id: String(id || '') };
    },
  };
}

export function shouldRemoveKeyForEdition(key, savePrefix = '') {
  if (!key || typeof key !== 'string') return false;
  const prefix = typeof savePrefix === 'string' ? savePrefix : '';
  if (prefix) {
    return key.startsWith(prefix);
  }
  return key.startsWith('shiooto_') && !key.startsWith('shiooto_demo_');
}

export function detectPlatformDriver(win = typeof window !== 'undefined' ? window : null, opts = {}) {
  const electronBridge = win?.shiootoElectron;
  if (electronBridge && typeof electronBridge === 'object') {
    return createElectronPlatformDriver(electronBridge, opts);
  }
  const pyApi = win?.pywebview?.api;
  if (pyApi && typeof pyApi.get_app_info === 'function') {
    return createPyWebViewPlatformDriver(pyApi, opts);
  }
  return createWebPlatformDriver(opts);
}
