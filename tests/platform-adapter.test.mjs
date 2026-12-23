import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createWebPlatformDriver,
  createPyWebViewPlatformDriver,
  createElectronPlatformDriver,
  detectPlatformDriver,
  shouldRemoveKeyForEdition,
} from '../js/platformAdapter.js';
import { DesktopBridge } from '../js/desktopBridge.js';

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem(k) {
      return store.has(k) ? store.get(k) : null;
    },
    setItem(k, v) {
      store.set(k, String(v));
    },
    removeItem(k) {
      store.delete(k);
    },
    _dump() {
      return Object.fromEntries(store.entries());
    },
  };
}

test('detectPlatformDriver prioritizes Electron > PyWebView > Web', () => {
  assert.equal(detectPlatformDriver({}).kind, 'web');
  assert.equal(detectPlatformDriver(null).kind, 'web');
  assert.equal(
    detectPlatformDriver({
      pywebview: { api: { get_app_info: async () => ({ isDesktop: true }) } },
    }).kind,
    'pywebview'
  );
  assert.equal(
    detectPlatformDriver({
      pywebview: { api: { get_app_info: async () => ({ isDesktop: true }) } },
      shiootoElectron: { getAppInfo: async () => ({ isDesktop: true }) },
    }).kind,
    'electron'
  );
});

test('Web driver isolates unified save, slots, and prefs by savePrefix and survives SecurityError', async () => {
  const mockStorage = createMemoryStorage();
  const fullDrv = createWebPlatformDriver({ storage: mockStorage, savePrefix: '' });
  const demoDrv = createWebPlatformDriver({ storage: mockStorage, savePrefix: 'shiooto_demo_' });

  await fullDrv.saveData({ tiles: [{ level: 1 }] }, []);
  await fullDrv.saveSlot('slot_1', '完整存档', { tiles: [{ level: 1 }] }, []);
  fullDrv.setPref('skip_intro', '1');

  await demoDrv.saveData({ tiles: [{ level: 2 }] }, []);
  await demoDrv.saveSlot('slot_1', '试玩存档', { tiles: [{ level: 2 }] }, []);
  demoDrv.setPref('skip_intro', '0');

  assert.equal((await fullDrv.loadSave())?.save?.tiles?.[0]?.level, 1);
  assert.equal((await demoDrv.loadSave())?.save?.tiles?.[0]?.level, 2);
  assert.equal(fullDrv.getPref('skip_intro'), '1');
  assert.equal(demoDrv.getPref('skip_intro'), '0');

  await demoDrv.clearAllSaves();

  assert.equal((await fullDrv.loadSave())?.save?.tiles?.[0]?.level, 1);
  assert.equal((await fullDrv.loadSlot('slot_1'))?.ok, true);
  assert.equal(await demoDrv.loadSave(), null);
  assert.equal((await demoDrv.loadSlot('slot_1'))?.ok, false);

  const throwingStorage = {
    getItem() {
      throw new Error('SecurityError');
    },
    setItem() {
      throw new Error('SecurityError');
    },
    removeItem() {
      throw new Error('SecurityError');
    },
  };
  const safeDrv = createWebPlatformDriver({ storage: throwingStorage });
  assert.equal(safeDrv.getPref('k', 'fb'), 'fb');
  assert.equal(safeDrv.setPref('k', 'v'), false);
  assert.equal(await safeDrv.loadSave(), null);
  assert.equal((await safeDrv.saveSlot('slot_1', 'x', { tiles: [] }, [])).ok, false);
});

test('PyWebView driver delegates desktop calls and gracefully handles failures', async () => {
  const called = [];
  const pyDrv = createPyWebViewPlatformDriver({
    get_app_info: async () => ({ isDesktop: true, platform: 'pywebview' }),
    set_view_mode: async m => {
      called.push(['mode', m]);
      return { ok: true };
    },
    set_always_on_top: async flag => {
      called.push(['top', flag]);
      return { ok: true };
    },
    open_save_folder: async () => {
      called.push(['open']);
      return { ok: true };
    },
  });

  assert.equal(pyDrv.kind, 'pywebview');
  assert.equal(pyDrv.isDesktop, true);
  assert.equal((await pyDrv.setViewMode('compact')).ok, true);
  assert.equal((await pyDrv.setAlwaysOnTop(true)).ok, true);
  assert.equal((await pyDrv.openSaveFolder()).ok, true);
  assert.deepEqual(called, [['mode', 'compact'], ['top', true], ['open']]);
});

test('Electron driver forwards unlockAchievement and save calls via DesktopBridge', async () => {
  const calls = [];
  const drv = createElectronPlatformDriver({
    getAppInfo: async () => ({ isDesktop: true, platform: 'electron' }),
    unlockAchievement: async id => {
      calls.push(id);
      return { ok: true, id };
    },
    saveData: async (saveStr, pcStr) => {
      calls.push(['save', saveStr.length > 0, pcStr !== null]);
      return true;
    },
  });
  DesktopBridge.setDriver(drv);
  try {
    assert.equal(DesktopBridge.getPlatformKind(), 'electron');
    assert.equal(DesktopBridge.getCapabilities().hasAchievements, true);
    const res = await DesktopBridge.unlockAchievement('ach_first_loop');
    assert.equal(res.ok, true);
    const saved = await DesktopBridge.saveData({ tiles: [] }, []);
    assert.equal(saved, true);
    assert.deepEqual(calls, ['ach_first_loop', ['save', true, true]]);
  } finally {
    DesktopBridge.setDriver(null);
  }
});

test('shouldRemoveKeyForEdition isolates Demo reset from Full localStorage keys and vice versa', () => {
  // Demo reset must ONLY remove shiooto_demo_* keys, never Full saves/slots
  assert.equal(shouldRemoveKeyForEdition('shiooto_demo_shiooto_unified_save_v3', 'shiooto_demo_'), true);
  assert.equal(shouldRemoveKeyForEdition('shiooto_demo_shiooto_skip_intro_v1', 'shiooto_demo_'), true);
  assert.equal(shouldRemoveKeyForEdition('shiooto_unified_save_v3', 'shiooto_demo_'), false);
  assert.equal(shouldRemoveKeyForEdition('shiooto_save_slot_slot_1', 'shiooto_demo_'), false);

  // Full reset removes Full shiooto_* keys without wiping shiooto_demo_* keys
  assert.equal(shouldRemoveKeyForEdition('shiooto_unified_save_v3', ''), true);
  assert.equal(shouldRemoveKeyForEdition('shiooto_save_slot_slot_1', ''), true);
  assert.equal(shouldRemoveKeyForEdition('shiooto_demo_shiooto_unified_save_v3', ''), false);
  assert.equal(shouldRemoveKeyForEdition('unrelated_key', ''), false);
});
