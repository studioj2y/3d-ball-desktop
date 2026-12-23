/**
 * 桌面端与免服务单文件版统一桥接层
 * - 下层由 platformAdapter.js 统一适配 Web / PyWebView / 预留 Electron IPC
 * - 保持既有 DesktopBridge API 100% 向后兼容，新增命名空间隔离、偏好存取与成就钩子
 */

import {
  detectPlatformDriver,
} from './platformAdapter.js';
import { getSavePrefix } from './editionConfig.js';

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

export const DesktopBridge = {
  ready: false,
  isDesktop: false,
  info: null,
  _initPromise: null,
  _readyCallbacks: new Set(),
  _readyListenerBound: false,
  _customDriver: null,
  _savePrefix: null,

  _resolveSavePrefix() {
    if (typeof this._savePrefix === 'string') return this._savePrefix;
    return getSavePrefix();
  },

  setSavePrefix(prefix) {
    this._savePrefix = typeof prefix === 'string' ? prefix : null;
  },

  setDriver(driver) {
    this._customDriver = driver || null;
    this.isDesktop = Boolean(driver?.isDesktop);
    this._initPromise = null;
  },

  _getDriver() {
    if (this._customDriver) return this._customDriver;
    const drv = detectPlatformDriver(typeof window !== 'undefined' ? window : null, {
      savePrefix: this._resolveSavePrefix(),
    });
    if (drv.isDesktop) this.isDesktop = true;
    return drv;
  },

  _getApi() {
    const drv = this._getDriver();
    return drv.isDesktop ? (drv.rawApi || drv) : null;
  },

  getPlatformKind() {
    return this._getDriver().kind;
  },

  getCapabilities() {
    return { ...this._getDriver().capabilities };
  },

  _bindGlobalReadyListener() {
    if (this._readyListenerBound || typeof window === 'undefined') return;
    this._readyListenerBound = true;
    window.addEventListener('pywebviewready', async () => {
      const drv = this._getDriver();
      if (!drv.isDesktop) return;
      try {
        const info = await drv.getAppInfo();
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
    if (this._getDriver().isDesktop) {
      cb(this.info || { isDesktop: true });
    }
  },

  init() {
    if (typeof window === 'undefined' && !this._customDriver) {
      this.info = this.info || { isDesktop: false };
      this.ready = true;
      return Promise.resolve(this.info);
    }
    this._bindGlobalReadyListener();
    if (this._getDriver().isDesktop && this.info?.isDesktop) {
      this.ready = true;
      return Promise.resolve(this.info);
    }
    if (this._initPromise) return this._initPromise;
    this._initPromise = new Promise(resolve => {
      let settled = false;
      const finish = async () => {
        if (settled) return;
        settled = true;
        const drv = this._getDriver();
        if (drv.isDesktop) {
          try {
            const info = await drv.getAppInfo();
            this.isDesktop = Boolean(info && info.isDesktop);
            this.info = info || { isDesktop: true };
          } catch {
            this.isDesktop = true;
            this.info = { isDesktop: true };
          }
        } else {
          this.isDesktop = false;
          this.info = this.info || { isDesktop: false };
        }
        this.ready = true;
        resolve(this.info);
      };

      if (this._getDriver().isDesktop || typeof window === 'undefined') {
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
    return this._getDriver().readUnifiedSync();
  },

  writeUnifiedLocalStorage(payloadObj, postcardsArr) {
    return this._getDriver().writeUnifiedSync(payloadObj, postcardsArr);
  },

  async loadSave() {
    await this.init();
    return this._getDriver().loadSave();
  },

  async saveData(payloadObj, postcardsArr) {
    return this._getDriver().saveData(payloadObj, postcardsArr);
  },

  async setViewMode(mode) {
    if (!this._getDriver().isDesktop) await this.init();
    return this._getDriver().setViewMode(mode);
  },

  async setAlwaysOnTop(enabled) {
    if (!this._getDriver().isDesktop) await this.init();
    return this._getDriver().setAlwaysOnTop(Boolean(enabled));
  },

  async switchStyle(style) {
    try {
      sessionStorage.setItem('shiooto_intro_seen_v1', '1');
    } catch {
      // 忽略 sessionStorage 异常
    }
    if (!this._getDriver().isDesktop) await this.init();
    const targetStyle = style === 'ss' ? 'ss' : '3d';
    return this._getDriver().switchStyle(targetStyle);
  },

  async markIntroDismissed() {
    return this._getDriver().markIntroDismissed();
  },

  async listSaveSlots() {
    if (!this._getDriver().isDesktop) await this.init();
    return this._getDriver().listSlots();
  },

  async saveToSlot(slotId, name, payloadObj, postcardsArr = []) {
    if (!this._getDriver().isDesktop) await this.init();
    return this._getDriver().saveSlot(slotId, name, payloadObj, postcardsArr);
  },

  async loadFromSlot(slotId) {
    if (!this._getDriver().isDesktop) await this.init();
    return this._getDriver().loadSlot(slotId);
  },

  async renameSaveSlot(slotId, newName) {
    if (!this._getDriver().isDesktop) await this.init();
    return this._getDriver().renameSlot(slotId, newName);
  },

  async deleteSaveSlot(slotId) {
    if (!this._getDriver().isDesktop) await this.init();
    return this._getDriver().deleteSlot(slotId);
  },

  async clearAllSaves() {
    if (!this._getDriver().isDesktop) await this.init();
    return this._getDriver().clearAllSaves();
  },

  async downloadDataUrl(dataUrl, filename = 'shiooto-postcard.png') {
    if (!this._getDriver().isDesktop) await this.init();
    return this._getDriver().downloadDataUrl(dataUrl, filename);
  },

  async exportJsonText(jsonText, filename = 'shiooto-world.json') {
    if (!this._getDriver().isDesktop) await this.init();
    return this._getDriver().exportJsonText(jsonText, filename);
  },

  async openSaveFolder() {
    if (!this._getDriver().isDesktop) await this.init();
    return this._getDriver().openSaveFolder();
  },

  getPref(key, fallback = null) {
    return this._getDriver().getPref(key, fallback);
  },

  setPref(key, value) {
    return this._getDriver().setPref(key, value);
  },

  async unlockAchievement(id) {
    return this._getDriver().unlockAchievement(id);
  },
};
