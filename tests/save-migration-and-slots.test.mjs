import test from 'node:test';
import assert from 'node:assert/strict';
import { GRID_SIZE, DIR_E, DIR_W } from '../js/constants.js';
import {
  CURRENT_SAVE_SCHEMA_VERSION,
  MAX_SAVE_SLOTS,
  VALID_SLOT_IDS,
  isValidSlotId,
  sanitizeSlotName,
  summarizeSavePayload,
  migrateSavePayload,
} from '../js/saveMigration.js';
import { WorldState } from '../js/worldState.js';
import {
  DesktopBridge,
  UNIFIED_SAVE_KEY,
  UNIFIED_POSTCARD_KEY,
  SAVE_SLOTS_INDEX_KEY,
  SAVE_SLOT_PREFIX,
} from '../js/desktopBridge.js';
import { installAppSaveSlotsMethods } from '../js/appSaveSlots.js';

function createMockLocalStorage() {
  const store = new Map();
  return {
    get length() {
      return store.size;
    },
    key(i) {
      return [...store.keys()][i] ?? null;
    },
    getItem(k) {
      return store.has(k) ? store.get(k) : null;
    },
    setItem(k, v) {
      store.set(String(k), String(v));
    },
    removeItem(k) {
      store.delete(String(k));
    },
    clear() {
      store.clear();
    },
  };
}

test('Corrupt payloads are rejected cleanly without mutating live WorldState', () => {
  const st = new WorldState('test_corrupt');
  st.loadPreset('bottle');
  st.completedWishes = ['wish_loop_bridge'];
  st.totalTrips = 12;
  st.getTile(6, 7).building = { type: 'station', color: 'wood', floors: 1, variant: 0 };
  const snapshotBefore = JSON.stringify(st.serialize().tiles);

  const badPayloads = [
    null,
    undefined,
    'not-an-object',
    42,
    [],
    {},
    { tiles: 'not-array' },
    { tiles: [] },
    { tiles: new Array(100).fill({}) },
  ];

  for (const bad of badPayloads) {
    const mig = migrateSavePayload(bad);
    assert.equal(mig.ok, false);
    assert.ok(typeof mig.error === 'string' && mig.error.length > 0);

    const ok = st.deserialize(bad);
    assert.equal(ok, false);
    assert.equal(st.lastMigrationResult?.ok, false);
  }

  // Live WorldState must be completely untouched
  assert.equal(st.presetName, 'bottle');
  assert.deepEqual(st.completedWishes, ['wish_loop_bridge']);
  assert.equal(st.totalTrips, 12);
  assert.equal(JSON.stringify(st.serialize().tiles), snapshotBefore);
});

test('v1 legacy 14x14 save migrates centered (+2,+2) to v4 18x18 with extended portals', () => {
  const legacyTiles = Array.from({ length: 14 * 14 }, () => ({
    level: 0,
    trackMask: 0,
    switchIdx: 0,
    road: false,
    building: null,
    nature: null,
  }));
  // Old portals at (0,6) & (13,6) and a shrine at (7,3)
  legacyTiles[6 * 14 + 0].level = 1;
  legacyTiles[6 * 14 + 0].trackMask = DIR_W | DIR_E;
  legacyTiles[6 * 14 + 13].level = 1;
  legacyTiles[6 * 14 + 13].trackMask = DIR_W | DIR_E;
  legacyTiles[3 * 14 + 7].level = 2;
  legacyTiles[3 * 14 + 7].building = { type: 'shrine', color: 'vermilion', floors: 1, variant: 0 };

  const res = migrateSavePayload({
    presetName: 'bottle',
    tiles: legacyTiles,
    completedWishes: ['wish_loop_bridge'],
  });

  assert.equal(res.ok, true);
  assert.equal(res.fromVersion, 1);
  assert.equal(res.toVersion, CURRENT_SAVE_SCHEMA_VERSION);
  assert.equal(res.migrated, true);
  assert.equal(res.futureVersionWarning, false);
  assert.deepEqual(res.warnings, []);
  assert.equal(res.payload.schemaVersion, 4);
  assert.equal(res.payload.version, 4);
  assert.equal(res.payload.tiles.length, GRID_SIZE * GRID_SIZE);

  // Shifted (7+2, 3+2) = (9, 5)
  const shrineTile = res.payload.tiles[5 * GRID_SIZE + 9];
  assert.equal(shrineTile.level, 2);
  assert.equal(shrineTile.building?.type, 'shrine');

  // Extended portals at (0,8)->(1,8)->(2,8) and (15,8)->(16,8)->(17,8)
  const maskWE = DIR_W | DIR_E;
  assert.equal((res.payload.tiles[8 * GRID_SIZE + 0].trackMask & maskWE), maskWE);
  assert.equal((res.payload.tiles[8 * GRID_SIZE + 1].trackMask & maskWE), maskWE);
  assert.equal((res.payload.tiles[8 * GRID_SIZE + 2].trackMask & maskWE), maskWE);
  assert.equal((res.payload.tiles[8 * GRID_SIZE + 15].trackMask & maskWE), maskWE);
  assert.equal((res.payload.tiles[8 * GRID_SIZE + 16].trackMask & maskWE), maskWE);
  assert.equal((res.payload.tiles[8 * GRID_SIZE + 17].trackMask & maskWE), maskWE);
});

test('v2/v3 save migrates to v4 with tile clamping, dirty set filtering, and scene preservation', () => {
  const tiles = Array.from({ length: GRID_SIZE * GRID_SIZE }, () => ({
    level: 0,
    trackMask: 0,
    switchIdx: 0,
    road: false,
    building: null,
    nature: null,
  }));
  tiles[0] = {
    level: 9,
    trackMask: 0xff,
    switchIdx: -3,
    road: 1,
    building: { type: 'onsen', color: 'wood', floors: 1, variant: 0 },
    nature: 'invalid-string',
  };
  tiles[1] = {
    level: -4,
    trackMask: 3,
    switchIdx: 2.9,
    road: 0,
    building: ['bad-array'],
    nature: { type: 'sakura', seed: 7 },
  };

  const v3Raw = {
    schemaVersion: 3,
    version: 3,
    presetName: 'valley',
    tiles,
    completedWishes: ['wish_first_switch', '', null, 'wish_first_switch'],
    unlockedTravelerCards: ['wish_loop_bridge'],
    unlockedTools: ['house', '', 123, null],
    heardWishes: ['wish_dual_loop', undefined, ''],
    finaleShown: true,
    discoveredScenes: ['summer_festival', '', 99],
    heardSceneHints: ['sakura_approach', null],
    totalTrips: 18,
    maxTrainSlots: 1,
    prefs: { timeMode: 'sunset', onboardingDone: false },
  };

  const res = migrateSavePayload(v3Raw);
  assert.equal(res.ok, true);
  assert.equal(res.fromVersion, 3);
  assert.equal(res.toVersion, 4);
  assert.equal(res.migrated, true);
  assert.equal(res.futureVersionWarning, false);

  const p = res.payload;
  assert.equal(p.tiles[0].level, 3);
  assert.equal(p.tiles[0].trackMask, 15);
  assert.equal(p.tiles[0].switchIdx, 0);
  assert.equal(p.tiles[0].road, true);
  assert.equal(p.tiles[0].building?.type, 'onsen');
  assert.equal(p.tiles[0].nature, null);

  assert.equal(p.tiles[1].level, 0);
  assert.equal(p.tiles[1].trackMask, 3);
  assert.equal(p.tiles[1].switchIdx, 2);
  assert.equal(p.tiles[1].road, false);
  assert.equal(p.tiles[1].building, null);
  assert.equal(p.tiles[1].nature?.type, 'sakura');

  assert.deepEqual(p.completedWishes, ['wish_first_switch']);
  assert.ok(p.unlockedTravelerCards.includes('wish_first_switch'));
  assert.ok(p.unlockedTravelerCards.includes('wish_loop_bridge'));
  assert.deepEqual(p.unlockedTools, ['house']);
  assert.deepEqual(p.heardWishes, ['wish_dual_loop']);
  assert.equal(p.maxTrainSlots, 2);
  assert.equal(p.scenesUnlocked, true);
  assert.deepEqual(p.discoveredScenes, ['summer_festival']);
  assert.deepEqual(p.heardSceneHints, ['sakura_approach']);
  assert.equal(p.prefs.onboardingDone, true);

  const summary = summarizeSavePayload(p);
  assert.equal(summary.presetName, 'valley');
  assert.equal(summary.landTiles, 1);
  assert.equal(summary.railTiles, 2);
  assert.equal(summary.buildingCount, 1);
  assert.equal(summary.completedWishes, 1);
  assert.equal(summary.discoveredScenes, 1);
  assert.equal(summary.totalTrips, 18);
  assert.ok(summary.updatedAt > 0);

  assert.equal(sanitizeSlotName('  樱花海湾线  '), '樱花海湾线');
  assert.equal(sanitizeSlotName('   '), '未命名海岛');
  assert.equal(sanitizeSlotName('a'.repeat(40)).length, 24);
});

test('Future schemaVersion 99 loads safely with futureVersionWarning and preserves tiles', () => {
  const st = new WorldState('test_future');
  st.loadPreset('bottle');
  const futureRaw = st.serialize();
  futureRaw.schemaVersion = 99;
  futureRaw.version = 99;
  futureRaw.futureExperimentalField = { foo: 'bar' };
  futureRaw.tiles[st.idx(8, 8)].building = { type: 'lighthouse', color: 'vermilion', floors: 1, variant: 0 };

  const res = migrateSavePayload(futureRaw);
  assert.equal(res.ok, true);
  assert.equal(res.fromVersion, 99);
  assert.equal(res.toVersion, CURRENT_SAVE_SCHEMA_VERSION);
  assert.equal(res.futureVersionWarning, true);
  assert.ok(Array.isArray(res.warnings) && res.warnings.length > 0);
  assert.equal(res.payload.tiles[st.idx(8, 8)].building?.type, 'lighthouse');

  const restored = new WorldState('test_future_restore');
  assert.equal(restored.deserialize(futureRaw), true);
  assert.equal(restored.lastMigrationResult?.futureVersionWarning, true);
  assert.ok(restored.lastMigrationResult?.warnings.length > 0);
  assert.equal(restored.getTile(8, 8).building?.type, 'lighthouse');
});

test('WorldState.serialize emits schemaVersion 4 and deserialize records lastMigrationResult', () => {
  const st = new WorldState('test_v4');
  st.loadPreset('bottle');
  const payload = st.serialize();
  assert.equal(payload.schemaVersion, 4);
  assert.equal(payload.version, 4);
  assert.ok(Number.isFinite(payload.updatedAt) && payload.updatedAt > 0);

  const st2 = new WorldState('test_v4_2');
  assert.equal(st2.deserialize(payload), true);
  assert.equal(st2.lastMigrationResult?.ok, true);
  assert.equal(st2.lastMigrationResult?.fromVersion, 4);
  assert.equal(st2.lastMigrationResult?.toVersion, 4);
  assert.equal(st2.lastMigrationResult?.migrated, false);
  assert.equal(st2.lastMigrationResult?.futureVersionWarning, false);
});

test('DesktopBridge multi-slot lifecycle never touches UNIFIED_SAVE_KEY', async () => {
  const prevStorage = globalThis.localStorage;
  const mockLS = createMockLocalStorage();
  globalThis.localStorage = mockLS;

  try {
    assert.equal(MAX_SAVE_SLOTS, 3);
    assert.deepEqual(VALID_SLOT_IDS, ['slot_1', 'slot_2', 'slot_3']);

    // Seed active auto-save sentinel
    const activeSentinel = JSON.stringify({ schemaVersion: 4, presetName: 'active_untouched', marker: 'KEEP_ME' });
    const activePostcardsSentinel = JSON.stringify([{ id: 1, title: 'active_card' }]);
    mockLS.setItem(UNIFIED_SAVE_KEY, activeSentinel);
    mockLS.setItem(UNIFIED_POSTCARD_KEY, activePostcardsSentinel);

    const assertActiveUntouched = () => {
      assert.equal(mockLS.getItem(UNIFIED_SAVE_KEY), activeSentinel);
      assert.equal(mockLS.getItem(UNIFIED_POSTCARD_KEY), activePostcardsSentinel);
    };

    // 1. Initially all 3 slots empty
    const initial = await DesktopBridge.listSaveSlots();
    assert.equal(initial.length, 3);
    assert.deepEqual(initial.map(s => s.slotId), ['slot_1', 'slot_2', 'slot_3']);
    assert.ok(initial.every(s => s.occupied === false));
    assertActiveUntouched();

    // 2. Save to slot_2
    const st = new WorldState('slot_builder');
    st.loadPreset('valley');
    st.completedWishes = ['wish_loop_bridge'];
    st.totalTrips = 7;
    const payload = st.serialize();
    const postcards = [{ id: 101, title: '溪谷樱花' }];

    const saveRes = await DesktopBridge.saveToSlot('slot_2', '  樱花溪谷快照  ', payload, postcards);
    assert.equal(saveRes.ok, true);
    assert.equal(saveRes.meta.slotId, 'slot_2');
    assert.equal(saveRes.meta.occupied, true);
    assert.equal(saveRes.meta.name, '樱花溪谷快照');
    assert.equal(saveRes.meta.summary.presetName, 'valley');
    assert.equal(saveRes.meta.summary.completedWishes, 1);
    assert.equal(saveRes.meta.summary.totalTrips, 7);
    assertActiveUntouched();

    // 3. List reflects slot_2 occupied
    const afterSave = await DesktopBridge.listSaveSlots();
    assert.equal(afterSave[0].occupied, false);
    assert.equal(afterSave[1].occupied, true);
    assert.equal(afterSave[1].name, '樱花溪谷快照');
    assert.equal(afterSave[2].occupied, false);
    assertActiveUntouched();

    // 4. Rename slot_2
    const renameRes = await DesktopBridge.renameSaveSlot('slot_2', '月夜电车海湾');
    assert.equal(renameRes.ok, true);
    assert.equal(renameRes.meta.name, '月夜电车海湾');
    assertActiveUntouched();

    // 5. Load from slot_2
    const loadRes = await DesktopBridge.loadFromSlot('slot_2');
    assert.equal(loadRes.ok, true);
    assert.equal(loadRes.save.presetName, 'valley');
    assert.deepEqual(loadRes.save.completedWishes, ['wish_loop_bridge']);
    assert.deepEqual(loadRes.postcards, postcards);
    assert.equal(loadRes.meta.name, '月夜电车海湾');
    assertActiveUntouched();

    // 6. Delete slot_2
    const delRes = await DesktopBridge.deleteSaveSlot('slot_2');
    assert.equal(delRes.ok, true);
    const loadDeleted = await DesktopBridge.loadFromSlot('slot_2');
    assert.equal(loadDeleted.ok, false);
    const afterDelete = await DesktopBridge.listSaveSlots();
    assert.ok(afterDelete.every(s => s.occupied === false));
    assertActiveUntouched();

    // 7. clearAllSaves cleans up slot storage keys
    await DesktopBridge.saveToSlot('slot_1', '临时槽位', payload, postcards);
    assert.ok(mockLS.getItem(`${SAVE_SLOT_PREFIX}slot_1`));
    assert.ok(mockLS.getItem(SAVE_SLOTS_INDEX_KEY));
    await DesktopBridge.clearAllSaves();
    assert.equal(mockLS.getItem(`${SAVE_SLOT_PREFIX}slot_1`), null);
    assert.equal(mockLS.getItem(SAVE_SLOTS_INDEX_KEY), null);
  } finally {
    if (prevStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevStorage;
  }
});

test('Invalid slot IDs are rejected with ok: false', async () => {
  const prevStorage = globalThis.localStorage;
  globalThis.localStorage = createMockLocalStorage();
  try {
    const invalidIds = ['../evil', 'slot_99', '', 'slot_0', 'slot_4', 'slot_1/../save', null, undefined, 123];
    for (const badId of invalidIds) {
      assert.equal(isValidSlotId(badId), false);
      assert.equal((await DesktopBridge.saveToSlot(badId, 'name', { tiles: [] })).ok, false);
      assert.equal((await DesktopBridge.loadFromSlot(badId)).ok, false);
      assert.equal((await DesktopBridge.renameSaveSlot(badId, 'newName')).ok, false);
      assert.equal((await DesktopBridge.deleteSaveSlot(badId)).ok, false);
    }
  } finally {
    if (prevStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevStorage;
  }
});

test('loadWorldFromSlot cancels active growJob without flushing leftover grow patches onto loaded tiles', async () => {
  const prevStorage = globalThis.localStorage;
  const prevDocument = globalThis.document;
  globalThis.localStorage = createMockLocalStorage();

  const hiddenById = new Map([
    ['grow-banner', false],
    ['modal-world', false],
    ['follow-banner', true],
    ['roam-banner', true],
    ['possess-banner', true],
  ]);
  let hasTopBanner = true;
  globalThis.document = {
    getElementById(id) {
      if (!hiddenById.has(id)) return null;
      return {
        classList: {
          add(cls) {
            if (cls === 'hidden') hiddenById.set(id, true);
          },
          contains(cls) {
            return cls === 'hidden' ? Boolean(hiddenById.get(id)) : false;
          },
        },
      };
    },
    body: {
      classList: {
        toggle(cls, flag) {
          if (cls === 'has-top-banner') hasTopBanner = Boolean(flag);
        },
      },
    },
  };

  try {
    // Save a clean slot snapshot with a distinctive lighthouse at (5, 5)
    const savedState = new WorldState('slot_grow_source');
    savedState.loadPreset('blank');
    savedState.getTile(5, 5).level = 1;
    savedState.getTile(5, 5).building = { type: 'lighthouse', color: 'vermilion', floors: 1, variant: 0 };
    const saveRes = await DesktopBridge.saveToSlot('slot_1', '纯净灯塔岛', savedState.serialize(), []);
    assert.equal(saveRes.ok, true);

    // Build a fake app with an active growJob whose remaining step would overwrite (5, 5)
    class FakeApp {
      constructor() {
        this.state = new WorldState('slot_grow_live');
        this.state.loadPreset('bottle');
        this.growJob = {
          cursor: 0,
          plan: {
            steps: [
              { gx: 5, gz: 5, patch: { level: 3, building: { type: 'shrine', color: 'wood', floors: 1, variant: 0 } } },
            ],
          },
        };
        this.finishGrowCalled = false;
        this.applyCalled = false;
        this.autoSaveCalled = false;
        this.toasts = [];
        this.audio = { playDiscoveryChime() {} };
      }
      finishGrowThemedTown() {
        this.finishGrowCalled = true;
        // Simulate real finishGrowThemedTown flushing remaining grow steps onto this.state
        for (const step of this.growJob?.plan?.steps || []) {
          const cur = this.state.getTile(step.gx, step.gz);
          if (cur) Object.assign(cur, step.patch);
        }
        this.growJob = null;
      }
      applyLoadedStateAndPrefs() {
        this.applyCalled = true;
      }
      scheduleAutoSave() {
        this.autoSaveCalled = true;
      }
      showToast(icon, msg) {
        this.toasts.push({ icon, msg });
      }
    }
    installAppSaveSlotsMethods(FakeApp.prototype);

    const app = new FakeApp();
    const ok = await app.loadWorldFromSlot('slot_1');
    assert.equal(ok, true);
    assert.equal(app.growJob, null);
    assert.equal(app.finishGrowCalled, false);
    assert.equal(app.applyCalled, true);
    assert.equal(app.autoSaveCalled, true);
    assert.equal(hiddenById.get('grow-banner'), true);
    assert.equal(hiddenById.get('modal-world'), true);
    assert.equal(hasTopBanner, false);

    // Loaded tile at (5, 5) MUST remain the saved lighthouse, not overwritten by leftover growJob step
    assert.equal(app.state.getTile(5, 5).level, 1);
    assert.equal(app.state.getTile(5, 5).building?.type, 'lighthouse');
  } finally {
    if (prevStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevStorage;
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
  }
});
