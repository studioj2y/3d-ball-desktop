/**
 * 引导、工具随进度解锁、章节心愿节奏、推荐建造格与旅人站位纯逻辑模块
 * （无 DOM / Three.js 依赖，供 3D 主版与单测共用）
 */

import {
  TOOLS,
  WISHES,
  DIRS,
  DIR_INFO,
  GRID_SIZE,
  HALF_GRID,
} from './constants.js';
import {
  isInsideBottle,
  maskToDirs,
  PORTAL_WEST,
  PORTAL_EAST,
} from './railGraph.js';
import {
  getEditionConfig,
  isToolAllowedInEdition,
} from './editionConfig.js';

export const NATURE_VARIANTS = [
  { id: 'sakura', icon: '🌸', label: '樱花' },
  { id: 'maple', icon: '🍁', label: '红枫' },
  { id: 'pine', icon: '🌲', label: '海松' },
  { id: 'flowers', icon: '🌼', label: '野花' },
];

const _gdHINT_FALLBACK_TIPS = {
  coast: '用 ⛰️ 地形留出一片靠岸海面吧',
  coast_land: '用 ⛰️ 地形在海边堆出一块陆地吧',
  track_end: '先用 🛤️ 铁轨铺出一段轨道',
  track_mid: '用 🛤️ 铁轨铺出至少 3 格连续直轨',
  track_straight: '在平地铺出一段没有小路的直轨',
  near_track: '用 🛤️ 铁轨铺一段轨，再把建筑或樱花放在旁边',
  near_station: '用 🚉 小车站建一座车站，或留出旁边空地',
  house_1f: '先用 🏮 町屋盖 1 层小屋，再点一次叠高二层',
  hill: '用 ⛰️ 地形堆出 Lv.2+ 山坡',
  tunnel_roof: '用 🛤️ 铁轨穿过 Lv.2+ 山坡成隧道，再在正上方叠建',
  slope: '堆出高一级山坡，再用石板小路连接两级台阶',
  land_free: '空地不足，用 ⛰️ 地形多扩展几格陆地吧',
  festival_street: '先用 🧱 石板小路连出平缓街道，再沿着路边同层空地建起 4 间 🏮 町屋',
};

function _gdIsOpposite(d1, d2) {
  return DIR_INFO[d1]?.opp === d2;
}

function _gdIsPortalCell(x, z) {
  return (x === PORTAL_WEST.gx && z === PORTAL_WEST.gz) || (x === PORTAL_EAST.gx && z === PORTAL_EAST.gz);
}

function _gdGetStations(state) {
  const stations = [];
  const size = state?.size || GRID_SIZE;
  for (let z = 0; z < size; z++) {
    for (let x = 0; x < size; x++) {
      const t = state.getTile(x, z);
      if (t?.building?.type === 'station') {
        stations.push({ gx: x, gz: z });
      }
    }
  }
  return stations;
}

function _gdAnchorDist(stations, x, z) {
  if (stations.length === 0) {
    return Math.hypot(x - HALF_GRID, z - HALF_GRID);
  }
  let best = Infinity;
  for (const s of stations) {
    const d = Math.hypot(x - s.gx, z - s.gz);
    if (d < best) best = d;
  }
  return best;
}

function _gdHasNeighbor(state, x, z, pred, allowOutOfBounds = false) {
  for (const dir of DIRS) {
    const info = DIR_INFO[dir];
    const nx = x + info.dx;
    const nz = z + info.dz;
    const nb = state.getTile(nx, nz);
    if (!nb) {
      if (allowOutOfBounds && pred(null, nx, nz)) return true;
      continue;
    }
    if (pred(nb, nx, nz)) return true;
  }
  return false;
}

function _gdIsOpenTrackEnd(state, tile, x, z) {
  if (!tile || tile.trackMask === 0) return false;
  const dirs = maskToDirs(tile.trackMask);
  const portal =
    x === PORTAL_WEST.gx && z === PORTAL_WEST.gz
      ? PORTAL_WEST
      : (x === PORTAL_EAST.gx && z === PORTAL_EAST.gz ? PORTAL_EAST : null);
  if (portal) {
    const inner = dirs.filter(d => d !== portal.dir);
    if (inner.length === 0) return true;
    if (inner.length !== 1) return false;
    const info = DIR_INFO[inner[0]];
    const nb = state.getTile(x + info.dx, z + info.dz);
    return !(nb && (nb.trackMask & info.opp));
  }
  return dirs.length === 1;
}

function _gdMatchesHint(state, tile, x, z, hintKind, stations) {
  switch (hintKind) {
    case 'coast':
      return (
        tile.level === 0 &&
        !tile.building &&
        !tile.trackMask &&
        !tile.road &&
        _gdHasNeighbor(state, x, z, nb => nb.level >= 1)
      );
    case 'coast_land':
      return (
        tile.level >= 1 &&
        !tile.building &&
        !tile.trackMask &&
        !tile.road &&
        _gdHasNeighbor(state, x, z, nb => !nb || nb.level === 0, true)
      );
    case 'track_end':
      return _gdIsOpenTrackEnd(state, tile, x, z);
    case 'track_mid':
      return !_gdIsPortalCell(x, z) && tile.trackMask > 0 && maskToDirs(tile.trackMask).length === 2;
    case 'track_straight': {
      if (_gdIsPortalCell(x, z) || tile.level !== 1 || tile.road || tile.trackMask === 0) return false;
      const dirs = maskToDirs(tile.trackMask);
      return dirs.length === 2 && _gdIsOpposite(dirs[0], dirs[1]);
    }
    case 'near_track':
      return (
        tile.level >= 1 &&
        !tile.building &&
        !tile.trackMask &&
        _gdHasNeighbor(state, x, z, nb => nb.trackMask > 0)
      );
    case 'near_station':
      return (
        tile.level >= 1 &&
        !tile.building &&
        !tile.trackMask &&
        stations.some(s => Math.max(Math.abs(x - s.gx), Math.abs(z - s.gz)) <= 2)
      );
    case 'house_1f':
      return tile.building?.type === 'house' && (tile.building.floors || 1) === 1;
    case 'hill':
      return tile.level >= 2 && !tile.building;
    case 'tunnel_roof':
      return tile.level >= 2 && tile.trackMask > 0 && !tile.building && !tile.nature;
    case 'slope':
      return (
        tile.level >= 1 &&
        !tile.building &&
        (tile.trackMask === 0 || tile.level >= 2) &&
        !tile.road &&
        _gdHasNeighbor(
          state,
          x,
          z,
          (nb, nx, nz) =>
            isInsideBottle(nx, nz) &&
            !nb.building &&
            (nb.trackMask === 0 || nb.level >= 2) &&
            (nb.level === tile.level + 1 || (nb.road && nb.level === tile.level - 1))
        )
      );
    case 'land_free':
      return tile.level >= 1 && !tile.building && (tile.trackMask === 0 || tile.level >= 2) && !tile.road && !tile.nature;
    case 'festival_street':
      return (
        tile.level >= 1 &&
        !tile.building &&
        (tile.trackMask === 0 || tile.level >= 2) &&
        !tile.road &&
        _gdHasNeighbor(state, x, z, nb => nb.road && nb.level === tile.level)
      );
    default:
      return false;
  }
}

function _gdIsWaitableLand(state, x, z, occupied) {
  if (!isInsideBottle(x, z)) return false;
  const tile = state.getTile(x, z);
  if (!tile) return false;
  return tile.level >= 1 && !tile.building && !tile.trackMask && !occupied.has(`${x},${z}`);
}

function _gdPickAdjacentWaitable(state, cx, cz, stations, occupied, useEightDirs = false) {
  const offsets = useEightDirs
    ? [
        [0, -1], [1, 0], [0, 1], [-1, 0],
        [-1, -1], [1, -1], [1, 1], [-1, 1],
      ]
    : [
        [0, -1], [1, 0], [0, 1], [-1, 0],
      ];
  const cands = [];
  for (const [dx, dz] of offsets) {
    const nx = cx + dx;
    const nz = cz + dz;
    if (_gdIsWaitableLand(state, nx, nz, occupied)) {
      cands.push({ gx: nx, gz: nz, dist: _gdAnchorDist(stations, nx, nz) });
    }
  }
  if (cands.length === 0) return null;
  cands.sort((a, b) => a.dist - b.dist || a.gz - b.gz || a.gx - b.gx);
  return { gx: cands[0].gx, gz: cands[0].gz };
}

/**
 * 判断指定工具当前是否可用
 */
export function isToolUnlocked(toolId, state) {
  const tool = TOOLS.find(t => t.id === toolId);
  if (!tool) return false;
  const edition = getEditionConfig();
  if (!isToolAllowedInEdition(toolId, edition)) return false;
  if (!tool.unlock) return true;
  if (state?.prefs?.freeBuild === true) return true;
  if (state?.unlockedTools?.has?.(toolId)) return true;
  const wishCount = Array.isArray(state?.completedWishes) ? state.completedWishes.length : 0;
  return wishCount >= (tool.unlock.wishes || 0);
}

/**
 * 同步并持久化当前应解锁的工具，返回本次新解锁的 toolId 列表
 */
export function syncUnlockedTools(state, opts = {}) {
  if (!state) return [];
  if (!(state.unlockedTools instanceof Set)) {
    state.unlockedTools = new Set(Array.isArray(state.unlockedTools) ? state.unlockedTools : []);
  }
  const includeTiles = Boolean(opts?.includeTiles);
  let tileBuildingTypes = null;
  if (includeTiles) {
    tileBuildingTypes = new Set();
    const size = state.size || GRID_SIZE;
    for (let z = 0; z < size; z++) {
      for (let x = 0; x < size; x++) {
        const bt = state.getTile(x, z)?.building?.type;
        if (bt) tileBuildingTypes.add(bt);
      }
    }
  }

  const edition = getEditionConfig();
  const wishCount = Array.isArray(state.completedWishes) ? state.completedWishes.length : 0;
  const newlyUnlocked = [];
  for (const tool of TOOLS) {
    if (!tool.unlock) continue;
    if (!isToolAllowedInEdition(tool.id, edition)) continue;
    if (state.unlockedTools.has(tool.id)) continue;
    const byWishes = wishCount >= (tool.unlock.wishes || 0);
    const byTiles = includeTiles && tileBuildingTypes.has(tool.id);
    if (byWishes || byTiles) {
      state.unlockedTools.add(tool.id);
      newlyUnlocked.push(tool.id);
    }
  }
  return newlyUnlocked;
}

/**
 * 返回未解锁工具的中文提示文案
 */
export function getUnlockHintText(toolId) {
  const tool = TOOLS.find(t => t.id === toolId);
  if (!tool) return '';
  if (!isToolAllowedInEdition(toolId)) {
    return '该建筑将在完整版中解锁';
  }
  if (!tool.unlock) return '';
  const n = tool.unlock.wishes || 1;
  if (n === 1) return '完成 1 个旅人心愿后解锁';
  if (n === 3) return '完成第一章 3 个旅人心愿后解锁';
  return `完成 ${n} 个旅人心愿后解锁`;
}

/**
 * 旅人出场节奏：
 * - 第 1 章逐位出场
 * - 第 2 章同章未完成旅人同时在岛
 * - 第 3 章先同台出场「阿梅」与「小晴」，完成后迎来揭示心愿「烟火师阿夏」，前 9 位旅人心愿全部完成后才压轴迎来终章「站长喵丸」
 */
export function getActiveChapterAndDueWishes(state) {
  const edition = getEditionConfig();
  const maxChapter = Number.isFinite(edition.maxChapter) ? edition.maxChapter : null;
  const eligibleWishes = maxChapter ? WISHES.filter(w => w.chapter <= maxChapter) : WISHES;
  const done = new Set(Array.isArray(state?.completedWishes) ? state.completedWishes : []);
  const pending = eligibleWishes.filter(w => !done.has(w.id));
  if (pending.length === 0) {
    return edition.mode === 'demo'
      ? { chapter: null, dueWishIds: [], demoComplete: true }
      : { chapter: null, dueWishIds: [] };
  }
  const minChapter = Math.min(...pending.map(w => w.chapter));
  const inChapter = pending.filter(w => w.chapter === minChapter);
  if (minChapter === 1) {
    return { chapter: 1, dueWishIds: [inChapter[0].id] };
  }
  if (minChapter === 3) {
    const early = inChapter.filter(w => w.id !== 'wish_summer_festival' && w.id !== 'wish_grand_town');
    if (early.length > 0) {
      return { chapter: 3, dueWishIds: early.map(w => w.id) };
    }
    if (inChapter.some(w => w.id === 'wish_summer_festival')) {
      return { chapter: 3, dueWishIds: ['wish_summer_festival'] };
    }
    return { chapter: 3, dueWishIds: ['wish_grand_town'], isFinaleDue: true };
  }
  return { chapter: minChapter, dueWishIds: inChapter.map(w => w.id) };
}

/**
 * 查找符合引导类型的推荐建造格，按离最近车站（无车站则离岛中心 HALF_GRID）由近到远排序
 */
export function computeHintCells(state, hintKind, max = 8) {
  if (!state || !hintKind || max <= 0) return [];
  const size = state.size || GRID_SIZE;
  const stations = _gdGetStations(state);
  const cands = [];

  for (let z = 0; z < size; z++) {
    for (let x = 0; x < size; x++) {
      if (!isInsideBottle(x, z)) continue;
      const tile = state.getTile(x, z);
      if (!tile) continue;
      if (_gdMatchesHint(state, tile, x, z, hintKind, stations)) {
        cands.push({
          gx: x,
          gz: z,
          dist: _gdAnchorDist(stations, x, z),
          hasRoad: tile.road ? 1 : 0,
        });
      }
    }
  }

  cands.sort((a, b) => a.dist - b.dist || a.hasRoad - b.hasRoad || a.gz - b.gz || a.gx - b.gx);
  if (cands.length === 0 && hintKind === 'tunnel_roof') {
    return computeHintCells(state, 'hill', max);
  }
  return cands.slice(0, max).map(({ gx, gz }) => ({ gx, gz }));
}

/**
 * 推荐格零候选时的中文兜底提示
 */
export function getHintFallbackTip(hintKind) {
  return _gdHINT_FALLBACK_TIPS[hintKind] || '先用对应工具在岛上创造出合适的位置吧';
}

/**
 * 在全岛范围内查找离 (gx, gz) 最近的安全陆地格（全海空岛亦不抛错）
 */
export function findNearestSafeLandCell(state, gx = Math.floor(HALF_GRID), gz = Math.floor(HALF_GRID), occupiedKeys = new Set()) {
  const occ = occupiedKeys instanceof Set ? occupiedKeys : new Set();
  const size = state?.size || GRID_SIZE;
  const all = [];

  for (let z = 0; z < size; z++) {
    for (let x = 0; x < size; x++) {
      if (!isInsideBottle(x, z)) continue;
      const tile = state?.getTile?.(x, z);
      if (!tile) continue;
      all.push({
        gx: x,
        gz: z,
        tile,
        dist: Math.hypot(x - gx, z - gz),
        occupied: occ.has(`${x},${z}`),
      });
    }
  }

  all.sort((a, b) => a.dist - b.dist || a.gz - b.gz || a.gx - b.gx);

  const tier1 = all.find(c => c.tile.level >= 1 && !c.tile.building && !c.tile.trackMask && !c.occupied);
  if (tier1) return { gx: tier1.gx, gz: tier1.gz };

  const tier2 = all.find(c => c.tile.level >= 1 && !c.tile.building && !c.occupied);
  if (tier2) return { gx: tier2.gx, gz: tier2.gz };

  const tier3 = all.find(c => c.tile.level >= 1 && !c.occupied);
  if (tier3) return { gx: tier3.gx, gz: tier3.gz };

  const tier4 = all.find(c => !c.tile.building && !c.occupied);
  if (tier4) return { gx: tier4.gx, gz: tier4.gz };

  if (all.length > 0) return { gx: all[0].gx, gz: all[0].gz };
  return {
    gx: Math.max(0, Math.min(size - 1, Math.round(gx))),
    gz: Math.max(0, Math.min(size - 1, Math.round(gz))),
  };
}

/**
 * 为旅人挑选站立等待格：优先选第一条未完成项引导格附近的无建筑陆地格，其次车站旁，最后兜底岛中心附近安全格
 */
export function pickTravelerWaitCell(state, wishId, checklist, occupiedKeys = new Set()) {
  const occ = occupiedKeys instanceof Set ? occupiedKeys : new Set();
  const stations = _gdGetStations(state);
  const items = Array.isArray(checklist) ? checklist : [];
  const firstIncomplete = items.find(item => item && !item.ok);
  const hintKind = firstIncomplete?.guide?.hint;

  if (hintKind) {
    const hints = computeHintCells(state, hintKind, 12);
    for (const c of hints) {
      if (_gdIsWaitableLand(state, c.gx, c.gz, occ)) {
        return { gx: c.gx, gz: c.gz };
      }
      const adj = _gdPickAdjacentWaitable(state, c.gx, c.gz, stations, occ, false);
      if (adj) return adj;
    }
    for (const c of hints) {
      const adj8 = _gdPickAdjacentWaitable(state, c.gx, c.gz, stations, occ, true);
      if (adj8) return adj8;
    }
  }

  for (const s of stations) {
    const adj = _gdPickAdjacentWaitable(state, s.gx, s.gz, stations, occ, false);
    if (adj) return adj;
  }
  for (const s of stations) {
    const adj8 = _gdPickAdjacentWaitable(state, s.gx, s.gz, stations, occ, true);
    if (adj8) return adj8;
  }

  return findNearestSafeLandCell(state, Math.floor(HALF_GRID), Math.floor(HALF_GRID), occ);
}
