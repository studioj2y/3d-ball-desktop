/**
 * 桌面端与免服务单文件版统一桥接层
 * - Windows `.exe` 环境（pywebview + WebView2）：持久化到 %APPDATA%\ShiootoDiorama\，并支持窗口置顶/陪伴模式/无缝切换
 * - 独立浏览器 HTML 环境：自动回退 localStorage 与传统下载/页面跳转，零报错运行
 */

import {
  VALID_SLOT_IDS,
  isValidSlotId,
  sanitizeSlotName,
  summarizeSavePayload,
} from './saveMigration.js';

export const UNIFIED_SAVE_KEY = 'shiooto_unified_save_v3';
export const UNIFIED_POSTCARD_KEY = 'shiooto_unified_save_v3_postcards';
export const SAVE_SLOTS_INDEX_KEY = 'shiooto_save_slots_index_v1';
export const SAVE_SLOT_PREFIX = 'shiooto_save_slot_';

export const LEGACY_SAVE_PAIRS = [
  { saveKey: 'shiooto_diorama_bottle_v2', cardKey: 'shiooto_diorama_bottle_v2_postcards' },
  { saveKey: 'shiooto_bottle_save_v2', cardKey: 'shiooto_bottle_save_v2_postcards' },
  { saveKey: 'shiooto_diorama_save_v1', cardKey: 'shiooto_diorama_postcards_v1' },
];

export function scoreSaveCandidate(data) {
  if (!data || !Array.isArray(data.tiles)) return -1;
  const disc = Array.isArray(data.discovered) ? data.discovered.length : 0;
  const wishes = Array.isArray(data.completedWishes) ? data.completedWishes.length : 0;
  const cards = Array.isArray(data.unlockedTravelerCards) ? data.unlockedTravelerCards.length : 0;
  const trips = Number(data.totalTrips) || 0;
  const stamps = Array.isArray(data.islandStamps) ? data.islandStamps.length : 0;
  const nonEmptyTiles = data.tiles.reduce((acc, t) => acc + ((t && (t.level > 0 || t.trackMask > 0 || t.building)) ? 1 : 0), 0);
  return disc * 10 + (wishes + cards) * 25 + stamps * 20 + Math.min(200, trips) + nonEmptyTiles * 0.25;
}

function readLegacyFromLocalStorage() {
  let best = null;
  let bestScore = -1;
  let bestCardRaw = null;
  for (const pair of LEGACY_SAVE_PAIRS) {
    try {
      const raw = localStorage.getItem(pair.saveKey);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      const sc = scoreSaveCandidate(parsed);
      if (sc > bestScore) {
        bestScore = sc;
        best = parsed;
        bestCardRaw = localStorage.getItem(pair.cardKey);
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

function _dbDefaultSlotLabel(slotId) {
  const idx = VALID_SLOT_IDS.indexOf(slotId);
  return `海岛槽位 ${idx >= 0 ? idx + 1 : 1}`;
}

function _dbReadLocalSlotIndex() {
  try {
    const raw = localStorage.getItem(SAVE_SLOTS_INDEX_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
  } catch {
    return {};
  }
}

function _dbWriteLocalSlotIndex(indexObj) {
  try {
    localStorage.setItem(SAVE_SLOTS_INDEX_KEY, JSON.stringify(indexObj || {}));
    return true;
  } catch {
    return false;
  }
}

function _dbNormalizeSlotEntry(slotId, rawEntry) {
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
    name: sanitizeSlotName(rawEntry.name, _dbDefaultSlotLabel(slotId)),
    updatedAt: Number.isFinite(rawTs) && rawTs > 0 ? rawTs : 0,
    summary,
  };
}

export const DesktopBridge = {
  ready: false,
  isDesktop: false,
  info: null,
  _initPromise: null,
  _readyCallbacks: new Set(),
  _readyListenerBound: false,

  _getApi() {
    if (typeof window === 'undefined') return null;
    const api = window.pywebview?.api;
    if (api && typeof api.get_app_info === 'function') {
      this.isDesktop = true;
      return api;
    }
    return null;
  },

  _bindGlobalReadyListener() {
    if (this._readyListenerBound || typeof window === 'undefined') return;
    this._readyListenerBound = true;
    window.addEventListener('pywebviewready', async () => {
      const api = this._getApi();
      if (!api) return;
      try {
        const info = await api.get_app_info();
        this.isDesktop = Boolean(info && info.isDesktop);
        this.info = info || { isDesktop: true };
      } catch {
        this.isDesktop = true;
        this.info = this.info || { isDesktop: true };
      }
      this.ready = true;
      for (const cb of this._readyCallbacks) {
        try {
          cb(this.info);
        } catch {
          // 忽略回调异常
        }
      }
    });
  },

  onReady(cb) {
    if (typeof cb !== 'function') return;
    this._bindGlobalReadyListener();
    this._readyCallbacks.add(cb);
    if (this._getApi()) {
      cb(this.info || { isDesktop: true });
    }
  },

  init() {
    if (typeof window === 'undefined') {
      this.info = this.info || { isDesktop: false };
      this.ready = true;
      return Promise.resolve(this.info);
    }
    this._bindGlobalReadyListener();
    if (this._getApi() && this.info?.isDesktop) {
      this.ready = true;
      return Promise.resolve(this.info);
    }
    if (this._initPromise) return this._initPromise;
    this._initPromise = new Promise(resolve => {
      let settled = false;
      const finish = async () => {
        if (settled) return;
        settled = true;
        const api = this._getApi();
        if (api) {
          try {
            const info = await api.get_app_info();
            this.isDesktop = Boolean(info && info.isDesktop);
            this.info = info || { isDesktop: true };
          } catch {
            this.isDesktop = true;
            this.info = { isDesktop: true };
          }
        } else {
          this.info = this.info || { isDesktop: false };
        }
        this.ready = true;
        resolve(this.info);
      };

      if (this._getApi()) {
        finish();
        return;
      }

      const onPyReady = () => {
        window.removeEventListener('pywebviewready', onPyReady);
        finish();
      };
      window.addEventListener('pywebviewready', onPyReady);
      // 3D 冷启动可能慢于 450ms，延长初次等待至 800ms；即使超时后续 pywebviewready 到达仍会实时唤醒
      setTimeout(() => {
        window.removeEventListener('pywebviewready', onPyReady);
        finish();
      }, 800);
    });
    return this._initPromise;
  },

  readUnifiedLocalStorage() {
    try {
      const raw = localStorage.getItem(UNIFIED_SAVE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        let postcards = [];
        try {
          const pcRaw = localStorage.getItem(UNIFIED_POSTCARD_KEY);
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
    return readLegacyFromLocalStorage();
  },

  writeUnifiedLocalStorage(payloadObj, postcardsArr) {
    try {
      localStorage.setItem(UNIFIED_SAVE_KEY, JSON.stringify(payloadObj));
    } catch {
      return false;
    }
    if (Array.isArray(postcardsArr)) {
      try {
        localStorage.setItem(UNIFIED_POSTCARD_KEY, JSON.stringify(postcardsArr.slice(0, 8)));
      } catch {
        // 图片占用较大时不阻塞主存档
      }
    }
    return true;
  },

  async loadSave() {
    await this.init();
    const localBundle = this.readUnifiedLocalStorage();
    const api = this._getApi();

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
          // 同步镜像到本地缓存以便无闪烁启动
          this.writeUnifiedLocalStorage(parsed, postcards);
          return { save: parsed, postcards, source: 'desktop' };
        }
        // 首次启动桌面端且磁盘暂无存档：自动将现有本地存档迁入 %APPDATA%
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
    this.writeUnifiedLocalStorage(payloadObj, postcardsArr);
    const api = this._getApi();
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

  async setViewMode(mode) {
    const api = this._getApi() || (await this.init(), this._getApi());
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
    const api = this._getApi() || (await this.init(), this._getApi());
    if (api && typeof api.set_always_on_top === 'function') {
      try {
        return await api.set_always_on_top(Boolean(enabled));
      } catch {
        return { ok: false };
      }
    }
    return { ok: false, browserOnly: true };
  },

  async switchStyle(style) {
    try {
      sessionStorage.setItem('shiooto_intro_seen_v1', '1');
    } catch {
      // 忽略 sessionStorage 异常
    }
    const api = this._getApi() || (await this.init(), this._getApi());
    const targetStyle = style === 'ss' ? 'ss' : '3d';
    if (api && typeof api.switch_style === 'function') {
      try {
        await api.switch_style(targetStyle);
        return true;
      } catch {
        // 回退页面跳转
      }
    }
    const isStandalone = window.location.pathname.includes('_standalone') || window.location.protocol === 'file:';
    const nextHref = targetStyle === 'ss'
      ? (isStandalone ? './sprite_stack_standalone.html' : './sprite_stack.html')
      : (isStandalone ? './diorama_3d_standalone.html' : './index.html');
    window.location.href = `${nextHref}#skipIntro=1`;
    return true;
  },

  async markIntroDismissed() {
    const api = this._getApi();
    if (api && typeof api.mark_intro_dismissed === 'function') {
      try {
        return await api.mark_intro_dismissed();
      } catch {
        return { ok: false };
      }
    }
    return { ok: false, browserOnly: true };
  },

  async listSaveSlots() {
    const api = this._getApi() || (await this.init(), this._getApi());
    if (api && typeof api.list_slots === 'function') {
      try {
        const res = await api.list_slots();
        if (Array.isArray(res)) {
          const byId = new Map(res.filter(x => x && isValidSlotId(x.slotId)).map(x => [x.slotId, x]));
          const normalized = VALID_SLOT_IDS.map(id => _dbNormalizeSlotEntry(id, byId.get(id)));
          const mirrorIdx = {};
          for (const entry of normalized) {
            if (entry.occupied) {
              mirrorIdx[entry.slotId] = {
                name: entry.name,
                updatedAt: entry.updatedAt,
                summary: entry.summary,
              };
            }
          }
          _dbWriteLocalSlotIndex(mirrorIdx);
          return normalized;
        }
      } catch {
        // 回退读取本地缓存
      }
    }

    const idx = _dbReadLocalSlotIndex();
    return VALID_SLOT_IDS.map(slotId => {
      try {
        const raw = localStorage.getItem(`${SAVE_SLOT_PREFIX}${slotId}`);
        if (!raw) {
          return _dbNormalizeSlotEntry(slotId, null);
        }
        const meta = idx[slotId];
        let summary = (meta && typeof meta.summary === 'object') ? meta.summary : null;
        if (!summary) {
          try {
            summary = summarizeSavePayload(JSON.parse(raw));
          } catch {
            summary = null;
          }
        }
        return _dbNormalizeSlotEntry(slotId, {
          occupied: true,
          name: meta?.name,
          updatedAt: meta?.updatedAt || summary?.updatedAt || 0,
          summary,
        });
      } catch {
        return _dbNormalizeSlotEntry(slotId, null);
      }
    });
  },

  async saveToSlot(slotId, name, payloadObj, postcardsArr = []) {
    if (!isValidSlotId(slotId)) {
      return { ok: false, error: '无效存档槽位' };
    }
    if (!payloadObj || typeof payloadObj !== 'object' || Array.isArray(payloadObj)) {
      return { ok: false, error: '无效存档内容' };
    }
    const cleanName = sanitizeSlotName(name, _dbDefaultSlotLabel(slotId));
    const summary = summarizeSavePayload(payloadObj);
    const updatedAt = summary.updatedAt || Date.now();
    const saveStr = JSON.stringify(payloadObj);
    const pcList = Array.isArray(postcardsArr) ? postcardsArr : [];

    let meta = _dbNormalizeSlotEntry(slotId, {
      occupied: true,
      name: cleanName,
      updatedAt,
      summary,
    });

    const api = this._getApi() || (await this.init(), this._getApi());
    if (api && typeof api.save_slot === 'function') {
      try {
        const pcStr = JSON.stringify(pcList.slice(0, 20));
        const res = await api.save_slot(slotId, cleanName, saveStr, pcStr);
        if (!res || !res.ok) {
          return { ok: false, error: res?.error || '桌面端保存槽位失败' };
        }
        if (res.meta) {
          meta = _dbNormalizeSlotEntry(slotId, { ...res.meta, occupied: true });
        }
        // 镜像到本地缓存（不阻塞桌面成功）
        try {
          localStorage.setItem(`${SAVE_SLOT_PREFIX}${slotId}`, saveStr);
          localStorage.setItem(`${SAVE_SLOT_PREFIX}${slotId}_postcards`, JSON.stringify(pcList.slice(0, 8)));
        } catch {
          // 忽略本地配额不足
        }
        const idx = _dbReadLocalSlotIndex();
        idx[slotId] = { name: meta.name, updatedAt: meta.updatedAt, summary: meta.summary };
        _dbWriteLocalSlotIndex(idx);
        return { ok: true, meta };
      } catch {
        return { ok: false, error: '桌面端保存槽位异常' };
      }
    }

    try {
      localStorage.setItem(`${SAVE_SLOT_PREFIX}${slotId}`, saveStr);
    } catch {
      return { ok: false, error: '浏览器本地存储空间不足' };
    }
    try {
      localStorage.setItem(`${SAVE_SLOT_PREFIX}${slotId}_postcards`, JSON.stringify(pcList.slice(0, 8)));
    } catch {
      // 明信片过大时不阻塞槽位主存档
    }
    const idx = _dbReadLocalSlotIndex();
    idx[slotId] = { name: meta.name, updatedAt: meta.updatedAt, summary: meta.summary };
    _dbWriteLocalSlotIndex(idx);
    return { ok: true, meta };
  },

  async loadFromSlot(slotId) {
    if (!isValidSlotId(slotId)) {
      return { ok: false, error: '无效存档槽位' };
    }

    const api = this._getApi() || (await this.init(), this._getApi());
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
        const meta = _dbNormalizeSlotEntry(slotId, {
          ...(res.meta || {}),
          occupied: true,
          summary: res.meta?.summary || summarizeSavePayload(save),
        });
        return { ok: true, save, postcards, meta };
      } catch {
        return { ok: false, error: '读取桌面端槽位存档失败' };
      }
    }

    try {
      const raw = localStorage.getItem(`${SAVE_SLOT_PREFIX}${slotId}`);
      if (!raw) {
        return { ok: false, error: '该槽位暂无存档' };
      }
      const save = JSON.parse(raw);
      let postcards = [];
      try {
        const pcRaw = localStorage.getItem(`${SAVE_SLOT_PREFIX}${slotId}_postcards`);
        if (pcRaw) {
          const arr = JSON.parse(pcRaw);
          if (Array.isArray(arr)) postcards = arr;
        }
      } catch {
        // 忽略槽位明信片解析异常
      }
      const idx = _dbReadLocalSlotIndex();
      const entry = idx[slotId] || {};
      const summary = entry.summary || summarizeSavePayload(save);
      const meta = _dbNormalizeSlotEntry(slotId, {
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

  async renameSaveSlot(slotId, newName) {
    if (!isValidSlotId(slotId)) {
      return { ok: false, error: '无效存档槽位' };
    }
    const cleanName = sanitizeSlotName(newName, _dbDefaultSlotLabel(slotId));

    const api = this._getApi() || (await this.init(), this._getApi());
    if (api && typeof api.rename_slot === 'function') {
      try {
        const res = await api.rename_slot(slotId, cleanName);
        if (!res || !res.ok) {
          return { ok: false, error: res?.error || '重命名槽位失败' };
        }
        const meta = _dbNormalizeSlotEntry(slotId, { ...(res.meta || {}), name: cleanName, occupied: true });
        const idx = _dbReadLocalSlotIndex();
        if (idx[slotId]) {
          idx[slotId] = { ...idx[slotId], name: meta.name };
          _dbWriteLocalSlotIndex(idx);
        }
        return { ok: true, meta };
      } catch {
        return { ok: false, error: '桌面端重命名槽位异常' };
      }
    }

    try {
      const raw = localStorage.getItem(`${SAVE_SLOT_PREFIX}${slotId}`);
      if (!raw) {
        return { ok: false, error: '空槽位无法改名' };
      }
      const idx = _dbReadLocalSlotIndex();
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
      _dbWriteLocalSlotIndex(idx);
      const meta = _dbNormalizeSlotEntry(slotId, {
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

  async deleteSaveSlot(slotId) {
    if (!isValidSlotId(slotId)) {
      return { ok: false, error: '无效存档槽位' };
    }

    const api = this._getApi() || (await this.init(), this._getApi());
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

    try {
      localStorage.removeItem(`${SAVE_SLOT_PREFIX}${slotId}`);
      localStorage.removeItem(`${SAVE_SLOT_PREFIX}${slotId}_postcards`);
      const idx = _dbReadLocalSlotIndex();
      delete idx[slotId];
      _dbWriteLocalSlotIndex(idx);
    } catch {
      // 忽略本地清理异常
    }
    return { ok: true };
  },

  async clearAllSaves() {
    try {
      localStorage.removeItem(SAVE_SLOTS_INDEX_KEY);
      for (const slotId of VALID_SLOT_IDS) {
        localStorage.removeItem(`${SAVE_SLOT_PREFIX}${slotId}`);
        localStorage.removeItem(`${SAVE_SLOT_PREFIX}${slotId}_postcards`);
      }
    } catch {
      // 忽略本地槽位清理异常
    }
    const api = this._getApi() || (await this.init(), this._getApi());
    if (api && typeof api.clear_save === 'function') {
      try {
        return await api.clear_save();
      } catch {
        return { ok: false };
      }
    }
    return { ok: true, browserOnly: true };
  },

  async downloadDataUrl(dataUrl, filename = 'shiooto-postcard.png') {
    const api = this._getApi() || (await this.init(), this._getApi());
    if (api && typeof api.save_png === 'function') {
      try {
        return await api.save_png(filename, dataUrl);
      } catch {
        // 回退 browser 下载
      }
    }
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    return { ok: true };
  },

  async exportJsonText(jsonText, filename = 'shiooto-world.json') {
    const api = this._getApi() || (await this.init(), this._getApi());
    if (api && typeof api.export_json === 'function') {
      try {
        return await api.export_json(filename, jsonText);
      } catch {
        // 回退 Blob 下载
      }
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
  },

  async openSaveFolder() {
    const api = this._getApi() || (await this.init(), this._getApi());
    if (api && typeof api.open_save_folder === 'function') {
      return api.open_save_folder();
    }
    return { ok: false, browserOnly: true };
  },
};
