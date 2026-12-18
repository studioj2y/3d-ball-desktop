import {
  GRID_SIZE,
  DIR_E,
  DIR_W,
  TOOLS,
  TRAIN_SKINS,
  WISHES,
} from './constants.js';
import {
  PORTAL_WEST,
  PORTAL_EAST,
} from './railGraph.js';

export const CURRENT_SAVE_SCHEMA_VERSION = 4;
export const MAX_SAVE_SLOTS = 3;
export const VALID_SLOT_IDS = ['slot_1', 'slot_2', 'slot_3'];

const _SM_LEGACY_GRID_SIZE = 14;
const _SM_MAX_SLOT_NAME_LEN = 24;

function _smIsPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function _smCleanStringList(arr) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  const seen = new Set();
  for (const item of arr) {
    if (typeof item === 'string' && item.length > 0 && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

function _smCreateEmptyTile() {
  return {
    level: 0,
    trackMask: 0,
    switchIdx: 0,
    road: false,
    building: null,
    nature: null,
  };
}

function _smSanitizeTile(rawTile) {
  const t = _smIsPlainObject(rawTile) ? rawTile : {};
  const rawLevel = Number(t.level);
  const level = Number.isFinite(rawLevel) ? Math.max(0, Math.min(3, Math.trunc(rawLevel))) : 0;
  const rawMask = Number(t.trackMask);
  const trackMask = Number.isFinite(rawMask) ? (Math.trunc(rawMask) & 15) : 0;
  const rawSwitch = Number(t.switchIdx);
  const switchIdx = (Number.isFinite(rawSwitch) && rawSwitch >= 0) ? Math.floor(rawSwitch) : 0;
  return {
    level,
    trackMask,
    switchIdx,
    road: Boolean(t.road),
    building: _smIsPlainObject(t.building) ? { ...t.building } : null,
    nature: _smIsPlainObject(t.nature) ? { ...t.nature } : null,
  };
}

function _smDetectFromVersion(raw) {
  const candidate = (raw.schemaVersion !== undefined && raw.schemaVersion !== null && Number(raw.schemaVersion) > 0)
    ? raw.schemaVersion
    : raw.version;
  const num = Number(candidate);
  if (Number.isFinite(num) && Number.isInteger(num) && num >= 1) {
    return num;
  }
  return raw.tiles.length === _SM_LEGACY_GRID_SIZE * _SM_LEGACY_GRID_SIZE ? 1 : 2;
}

function _smExpandLegacy14Tiles(rawTiles) {
  const tiles = Array.from({ length: GRID_SIZE * GRID_SIZE }, () => _smCreateEmptyTile());
  const offset = Math.floor((GRID_SIZE - _SM_LEGACY_GRID_SIZE) / 2); // 2
  const idx = (x, z) => z * GRID_SIZE + x;

  for (let lz = 0; lz < _SM_LEGACY_GRID_SIZE; lz++) {
    for (let lx = 0; lx < _SM_LEGACY_GRID_SIZE; lx++) {
      const src = rawTiles[lz * _SM_LEGACY_GRID_SIZE + lx];
      tiles[idx(lx + offset, lz + offset)] = _smSanitizeTile(src);
    }
  }

  // 将老版本东西球门 (0,6)->(2,8) 与 (13,6)->(15,8) 自动延展接通至新球门 (0,8) 与 (17,8)
  const oldWest = tiles[idx(2, 8)];
  if (oldWest && (oldWest.trackMask & DIR_W)) {
    tiles[idx(1, 8)].trackMask |= DIR_W | DIR_E;
    tiles[idx(0, 8)].trackMask |= DIR_W | DIR_E;
    tiles[idx(PORTAL_WEST.gx, PORTAL_WEST.gz)].trackMask |= DIR_W;
  }
  const oldEast = tiles[idx(15, 8)];
  if (oldEast && (oldEast.trackMask & DIR_E)) {
    tiles[idx(16, 8)].trackMask |= DIR_W | DIR_E;
    tiles[idx(17, 8)].trackMask |= DIR_W | DIR_E;
    tiles[idx(PORTAL_EAST.gx, PORTAL_EAST.gz)].trackMask |= DIR_E;
  }

  return tiles;
}

export function isValidSlotId(slotId) {
  return typeof slotId === 'string' && VALID_SLOT_IDS.includes(slotId);
}

export function sanitizeSlotName(name, fallback = '未命名海岛') {
  const fb = (typeof fallback === 'string' && fallback.trim()) ? fallback.trim().slice(0, _SM_MAX_SLOT_NAME_LEN) : '未命名海岛';
  if (typeof name !== 'string') return fb;
  const cleaned = name.replace(/[\r\n\t]+/g, ' ').trim().slice(0, _SM_MAX_SLOT_NAME_LEN).trim();
  return cleaned || fb;
}

export function summarizeSavePayload(payload) {
  const p = _smIsPlainObject(payload) ? payload : {};
  const tiles = Array.isArray(p.tiles) ? p.tiles : [];
  let landTiles = 0;
  let railTiles = 0;
  let buildingCount = 0;
  for (const t of tiles) {
    if (!t || typeof t !== 'object') continue;
    if (Number(t.level) > 0) landTiles++;
    if ((Number(t.trackMask) & 15) > 0) railTiles++;
    if (_smIsPlainObject(t.building)) buildingCount++;
  }
  const rawTs = Number(p.updatedAt);
  const rawTrips = Number(p.totalTrips);
  return {
    presetName: (typeof p.presetName === 'string' && p.presetName) ? p.presetName : 'custom',
    landTiles,
    railTiles,
    buildingCount,
    completedWishes: Array.isArray(p.completedWishes) ? p.completedWishes.length : 0,
    discoveredScenes: Array.isArray(p.discoveredScenes) ? p.discoveredScenes.length : 0,
    totalTrips: Number.isFinite(rawTrips) && rawTrips > 0 ? Math.floor(rawTrips) : 0,
    updatedAt: Number.isFinite(rawTs) && rawTs > 0 ? rawTs : 0,
  };
}

export function migrateSavePayload(raw) {
  if (!_smIsPlainObject(raw)) {
    return { ok: false, error: '无效存档对象', warnings: [] };
  }
  if (!Array.isArray(raw.tiles)) {
    return { ok: false, error: '存档缺少有效的地块数组', warnings: [] };
  }

  const len = raw.tiles.length;
  const isLegacy14 = len === _SM_LEGACY_GRID_SIZE * _SM_LEGACY_GRID_SIZE;
  if (!isLegacy14 && len !== GRID_SIZE * GRID_SIZE) {
    return { ok: false, error: `地块数量不匹配（${len}）`, warnings: [] };
  }

  const fromVersion = _smDetectFromVersion(raw);
  const warnings = [];
  let futureVersionWarning = false;
  if (fromVersion > CURRENT_SAVE_SCHEMA_VERSION) {
    futureVersionWarning = true;
    warnings.push(`存档版本 v${fromVersion} 高于当前支持版本 v${CURRENT_SAVE_SCHEMA_VERSION}，已兼容载入`);
  }

  const tiles = isLegacy14
    ? _smExpandLegacy14Tiles(raw.tiles)
    : raw.tiles.map(_smSanitizeTile);

  const presetName = (typeof raw.presetName === 'string' && raw.presetName) ? raw.presetName : 'custom';
  const discovered = _smCleanStringList(raw.discovered);
  const completedWishes = _smCleanStringList(raw.completedWishes);

  const cardSet = new Set(_smCleanStringList(raw.unlockedTravelerCards));
  for (const wid of completedWishes) cardSet.add(wid);
  const unlockedTravelerCards = [...cardSet];

  const unlockedSkins = Array.isArray(raw.unlockedSkins)
    ? _smCleanStringList(raw.unlockedSkins)
    : TRAIN_SKINS.filter(s => s.unlockedByDefault).map(s => s.id);

  const rawWishIdx = Number(raw.activeWishIdx);
  const activeWishIdx = (Number.isFinite(rawWishIdx) && rawWishIdx >= 0) ? Math.floor(rawWishIdx) : 0;

  const rawTrips = Number(raw.totalTrips);
  const totalTrips = (Number.isFinite(rawTrips) && rawTrips >= 0) ? Math.floor(rawTrips) : 0;

  let inferredSlots = Math.max(1, Math.min(3, Number(raw.maxTrainSlots) || 1));
  if (completedWishes.includes('wish_first_switch')) inferredSlots = Math.max(inferredSlots, 2);
  if (completedWishes.includes('wish_dual_loop')) inferredSlots = Math.max(inferredSlots, 3);

  const islandStamps = _smCleanStringList(raw.islandStamps);
  const capturedMoods = _smCleanStringList(raw.capturedMoods);
  const selectedStamp = (typeof raw.selectedStamp === 'string' && raw.selectedStamp) ? raw.selectedStamp : 'classic';
  const highestRank = Math.max(1, Number(raw.highestRank) || 1);
  const finaleShown = Boolean(raw.finaleShown);
  const scenesUnlocked = (raw.scenesUnlocked !== undefined && raw.scenesUnlocked !== null)
    ? Boolean(raw.scenesUnlocked)
    : finaleShown;
  const discoveredScenes = _smCleanStringList(raw.discoveredScenes);
  const heardSceneHints = _smCleanStringList(raw.heardSceneHints);

  const hasProgress = completedWishes.length > 0 || totalTrips > 0;

  let unlockedTools;
  if (Array.isArray(raw.unlockedTools)) {
    unlockedTools = _smCleanStringList(raw.unlockedTools);
  } else {
    const legacyUnlocked = new Set();
    for (const tile of tiles) {
      if (tile.building?.type && typeof tile.building.type === 'string') {
        legacyUnlocked.add(tile.building.type);
      }
    }
    for (const tool of TOOLS) {
      if (tool.unlock && completedWishes.length >= tool.unlock.wishes) {
        legacyUnlocked.add(tool.id);
      }
    }
    unlockedTools = [...legacyUnlocked];
  }

  let heardWishes;
  if (Array.isArray(raw.heardWishes)) {
    heardWishes = _smCleanStringList(raw.heardWishes);
  } else {
    const legacyHeard = new Set();
    if (hasProgress) {
      const done = new Set(completedWishes);
      const pending = WISHES.filter(w => !done.has(w.id));
      if (pending.length > 0) {
        const minChapter = Math.min(...pending.map(w => w.chapter));
        const inChapter = pending.filter(w => w.chapter === minChapter);
        if (minChapter === 1) {
          legacyHeard.add(inChapter[0].id);
        } else {
          for (const w of inChapter) legacyHeard.add(w.id);
        }
      }
    }
    heardWishes = [...legacyHeard];
  }

  const prefs = _smIsPlainObject(raw.prefs)
    ? {
      ...raw.prefs,
      ...(_smIsPlainObject(raw.prefs.audio) ? { audio: { ...raw.prefs.audio } } : {}),
    }
    : {};
  if (hasProgress) {
    prefs.onboardingDone = true;
  }

  const rawUpdatedAt = Number(raw.updatedAt);
  const updatedAt = (Number.isFinite(rawUpdatedAt) && rawUpdatedAt > 0) ? rawUpdatedAt : Date.now();

  const payload = {
    schemaVersion: CURRENT_SAVE_SCHEMA_VERSION,
    version: CURRENT_SAVE_SCHEMA_VERSION,
    updatedAt,
    presetName,
    tiles,
    discovered,
    completedWishes,
    unlockedTools,
    heardWishes,
    unlockedTravelerCards,
    unlockedSkins,
    activeWishIdx,
    totalTrips,
    maxTrainSlots: inferredSlots,
    islandStamps,
    capturedMoods,
    selectedStamp,
    highestRank,
    finaleShown,
    scenesUnlocked,
    discoveredScenes,
    heardSceneHints,
    prefs,
  };

  return {
    ok: true,
    payload,
    fromVersion,
    toVersion: CURRENT_SAVE_SCHEMA_VERSION,
    migrated: fromVersion < CURRENT_SAVE_SCHEMA_VERSION || isLegacy14,
    futureVersionWarning,
    warnings,
  };
}
