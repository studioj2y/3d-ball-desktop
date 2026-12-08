/**
 * 桌面端与免服务单文件版统一桥接层
 * - Windows `.exe` 环境（pywebview + WebView2）：持久化到 %APPDATA%\ShiootoDiorama\，并支持窗口置顶/陪伴模式/无缝切换
 * - 独立浏览器 HTML 环境：自动回退 localStorage 与传统下载/页面跳转，零报错运行
 */

export const UNIFIED_SAVE_KEY = 'shiooto_unified_save_v3';
export const UNIFIED_POSTCARD_KEY = 'shiooto_unified_save_v3_postcards';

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

export const DesktopBridge = {
  ready: false,
  isDesktop: false,
  info: null,
  _initPromise: null,
  _readyCallbacks: new Set(),
  _readyListenerBound: false,

  _getApi() {
    const api = window.pywebview?.api;
    if (api && typeof api.get_app_info === 'function') {
      this.isDesktop = true;
      return api;
    }
    return null;
  },

  _bindGlobalReadyListener() {
    if (this._readyListenerBound) return;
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

  async clearAllSaves() {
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
