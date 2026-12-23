/**
 * 岛上旅人纯状态机、配色元数据、离站/到达与避让逻辑
 * （无 DOM / Three.js 依赖，供 travelerSystem.js 与单测共用）
 */

import {
  LEVEL_H,
  WATER_Y,
  WISHES,
  GRID_SIZE,
} from './constants.js';
import {
  PORTAL_WEST,
  PORTAL_EAST,
  gridToWorld,
  worldToGrid,
  isInsideBottle,
} from './railGraph.js';
import {
  getActiveChapterAndDueWishes,
  pickTravelerWaitCell,
  findNearestSafeLandCell,
} from './guidance.js';
import { SCENE_RULES } from './sceneRules.js';
import { isDemoEdition } from './editionConfig.js';

export const TRAVELER_VISUALS = {
  wish_loop_bridge: {
    coat: '#9AB281',
    accent: '#D15B41',
    hair: '#262F38',
    skin: '#FDE6CF',
    prop: 'scarf',
    propLabel: '红色流苏围巾',
    hat: '#F1D075',
    hatStyle: 'sunhat',
  },
  wish_crossing_sakura: {
    coat: '#ECA5AE',
    accent: '#F7F0DF',
    hair: '#5D3D30',
    skin: '#FBE1D0',
    prop: 'camera',
    propLabel: '复古胶片相机',
    hat: '#F5E8CE',
    hatStyle: 'cloche',
  },
  wish_first_switch: {
    coat: '#2E486B',
    accent: '#F0E4CC',
    hair: '#2B2724',
    skin: '#FCDCC2',
    prop: 'whistle',
    propLabel: '颈挂金色哨子',
    hat: '#283E5C',
    hatStyle: 'cap',
  },
  wish_tunnel_sea: {
    coat: '#A69977',
    accent: '#AFCAD8',
    hair: '#9A958E',
    skin: '#F3C29B',
    prop: 'glasses',
    propLabel: '细框圆形眼镜',
    hat: '#647786',
    hatStyle: 'cap',
  },
  wish_ramen_station: {
    coat: '#C56333',
    accent: '#F0EFEA',
    hair: '#2E2B29',
    skin: '#FCE1CC',
    prop: 'ramen',
    propLabel: '拉面碗和木筷',
    hat: null,
  },
  wish_onsen_lighthouse: {
    coat: '#43658B',
    accent: '#EBE1CC',
    hair: '#3B2E26',
    skin: '#F9D5B5',
    prop: 'brush',
    propLabel: '手持木柄画笔',
    hat: '#763945',
    hatStyle: 'beret',
  },
  wish_dual_loop: {
    coat: '#33466B',
    accent: '#F4ECE0',
    hair: '#252932',
    skin: '#FCE2CE',
    prop: 'hairpin',
    propLabel: '樱花木制发簪',
    hat: null,
  },
  wish_four_flora: {
    coat: '#9DC0A0',
    accent: '#FAF2DF',
    hair: '#9E7043',
    skin: '#FCE1CC',
    prop: 'flowers',
    propLabel: '花环与手捧野花',
    hat: null,
  },
  wish_summer_festival: {
    coat: '#324B74',
    accent: '#E86A54',
    hair: '#25262B',
    skin: '#FCE0C9',
    prop: 'fan',
    propLabel: '花火团扇',
    hat: '#F4ECE0',
    hatStyle: 'sunhat',
  },
  wish_grand_town: {
    coat: '#F6EAC8',
    accent: '#C13646',
    hair: null,
    skin: '#D88A48',
    skinSecondary: '#FAF3E8',
    isCat: true,
    prop: 'bowtie',
    propLabel: '红色领结',
    hat: '#293D5C',
    hatStyle: 'cap',
  },
};

export const CLUE_TRAVELER_VISUAL = {
  coat: '#6D658A',
  accent: '#EFE5D2',
  hair: '#3F3733',
  skin: '#FCE0C9',
  prop: 'scarf',
  propLabel: '旅途行囊与披巾',
  hat: '#D8B982',
  hatStyle: 'cloche',
};

export const TRAVELER_BUBBLE_ICONS = {
  wish_loop_bridge: '🌉',
  wish_crossing_sakura: '🌸',
  wish_first_switch: '🔀',
  wish_tunnel_sea: '🚇',
  wish_ramen_station: '🍜',
  wish_onsen_lighthouse: '♨️',
  wish_dual_loop: '🚊',
  wish_four_flora: '🌿',
  wish_summer_festival: '🎆',
  wish_grand_town: '🐈',
};

const _tlARRIVE_DURATION = 2.0;
const _tlLEAVE_WAVE_DURATION = 0.6;
const _tlLEAVE_TOTAL_DURATION = 3.0;
const _tlPORTAL_FALLBACK_SEC = 20.0;
const _tlONBOARDING_FALLBACK_SEC = 10.0;
const _tlRELOCATE_DURATION = 0.75;

function _tlGetStations(state) {
  const stations = [];
  const size = state?.size || GRID_SIZE;
  for (let z = 0; z < size; z++) {
    for (let x = 0; x < size; x++) {
      const tile = state?.getTile?.(x, z);
      if (tile?.building?.type === 'station') {
        const { wx, wz } = gridToWorld(x, z);
        stations.push({ gx: x, gz: z, level: tile.level || 1, wx, wz });
      }
    }
  }
  return stations;
}

function _tlGetSurfaceY(state, gx, gz) {
  const tile = state?.getTile?.(gx, gz);
  if (!tile || tile.level <= 0) {
    if (tile?.road && !tile?.trackMask) {
      return LEVEL_H + 0.12;
    }
    return WATER_Y + 0.02;
  }
  return tile.level * LEVEL_H + (tile.road ? 0.03 : 0.006);
}

function _tlIsCellBlocked(state, gx, gz) {
  if (!state || !isInsideBottle(gx, gz)) return true;
  const tile = state.getTile?.(gx, gz);
  if (!tile) return true;
  if (tile.building) return true;
  if (tile.trackMask > 0) return true;
  if (tile.level <= 0 && !tile.road) return true;
  return false;
}

function _tlNearestPortal(gx, gz) {
  const dWest = Math.hypot(gx - PORTAL_WEST.gx, gz - PORTAL_WEST.gz);
  const dEast = Math.hypot(gx - PORTAL_EAST.gx, gz - PORTAL_EAST.gz);
  return dWest <= dEast ? PORTAL_WEST : PORTAL_EAST;
}

function _tlPickPortalSpawn(state, targetGx, targetGz) {
  const portal = _tlNearestPortal(targetGx, targetGz);
  const land = findNearestSafeLandCell(state, portal.gx, portal.gz, new Set());
  const { wx: lwx, wz: lwz } = gridToWorld(land.gx, land.gz);
  const wy = _tlGetSurfaceY(state, land.gx, land.gz);
  // 若陆地格恰好就是目标等待格，略微往球门方向偏移半格，保留平滑走入动画
  if (land.gx === targetGx && land.gz === targetGz) {
    const dirSign = portal === PORTAL_WEST ? -1 : 1;
    return { wx: lwx + dirSign * 0.42, wy, wz: lwz };
  }
  return { wx: lwx, wy, wz: lwz };
}

function _tlPickStationSpawn(state, headPos, targetGx, targetGz) {
  const stations = _tlGetStations(state);
  if (stations.length === 0) {
    return _tlPickPortalSpawn(state, targetGx, targetGz);
  }
  let chosen = stations[0];
  if (headPos && Number.isFinite(headPos.x) && Number.isFinite(headPos.z)) {
    let bestD = Infinity;
    for (const s of stations) {
      const d = Math.hypot(s.wx - headPos.x, s.wz - headPos.z);
      if (d < bestD) {
        bestD = d;
        chosen = s;
      }
    }
  }
  const adj = findNearestSafeLandCell(state, chosen.gx, chosen.gz, new Set());
  const { wx: awx, wz: awz } = gridToWorld(adj.gx, adj.gz);
  // 从车站月台与邻近陆地交界处下车走入
  const sx = chosen.wx * 0.45 + awx * 0.55;
  const sz = chosen.wz * 0.45 + awz * 0.55;
  const sy = Math.max(chosen.level * LEVEL_H + 0.03, _tlGetSurfaceY(state, adj.gx, adj.gz));
  return { wx: sx, wy: sy, wz: sz };
}

function _tlPickDepartureTarget(state, fromWx, fromWz, gx, gz) {
  const stations = _tlGetStations(state);
  if (stations.length > 0) {
    let best = stations[0];
    let bestD = Infinity;
    for (const s of stations) {
      const d = Math.hypot(s.wx - fromWx, s.wz - fromWz);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return { wx: best.wx, wy: best.level * LEVEL_H + 0.08, wz: best.wz };
  }
  const portal = _tlNearestPortal(gx, gz);
  const { wx, wz } = gridToWorld(portal.gx, portal.gz);
  return { wx, wy: _tlGetSurfaceY(state, portal.gx, portal.gz), wz };
}

function _tlBuildStatusMap(wishStatuses) {
  const map = new Map();
  if (Array.isArray(wishStatuses)) {
    for (const w of wishStatuses) {
      if (w && w.id) map.set(w.id, w);
    }
  } else if (wishStatuses instanceof Map) {
    for (const [k, v] of wishStatuses.entries()) {
      map.set(k, v);
    }
  }
  return map;
}

/**
 * 纯状态转移辅助函数（便于单测与主状态机共用）
 * @param {string|null} currentPhase
 * @param {{ ready?: boolean, heard?: boolean, arrivingDone?: boolean, leavingDone?: boolean, instant?: boolean, arrived?: boolean }} ctx
 */
export function computeNextTravelerPhase(currentPhase, ctx = {}) {
  const ready = Boolean(ctx.ready);
  const heard = Boolean(ctx.heard);
  const arrivingDone = Boolean(ctx.arrivingDone);
  const leavingDone = Boolean(ctx.leavingDone);
  const instant = Boolean(ctx.instant);
  const arrived = Boolean(ctx.arrived);

  if (currentPhase === 'leaving') {
    return leavingDone ? 'removed' : 'leaving';
  }

  if (!currentPhase || currentPhase === 'due') {
    if (instant) {
      if (ready) return 'ready';
      return heard ? 'heard' : 'waiting';
    }
    return arrived ? 'arriving' : 'due';
  }

  if (currentPhase === 'arriving') {
    if (!arrivingDone && !instant) {
      return 'arriving';
    }
    if (ready) return 'ready';
    return heard ? 'heard' : 'waiting';
  }

  if (ready) return 'ready';
  return heard ? 'heard' : 'waiting';
}

/**
 * 旅人状态机（零 Three.js / DOM 依赖）
 */
export class TravelerStateMachine {
  constructor() {
    this.entries = [];
    this.onboardingMode = false;
    this._lastStatusMap = new Map();
    this._clueCooldownElapsed = 0;
  }

  getEntry(wishId) {
    return this.entries.find(e => e.wishId === wishId) || null;
  }

  getActiveEntries() {
    return this.entries.map(e => ({
      wishId: e.wishId,
      state: e.phase,
      gx: e.gx,
      gz: e.gz,
    }));
  }

  _collectOccupiedKeys(excludeWishId = null) {
    const occ = new Set();
    for (const e of this.entries) {
      if (excludeWishId && e.wishId === excludeWishId) continue;
      if (e.phase === 'leaving') continue;
      occ.add(`${e.gx},${e.gz}`);
    }
    return occ;
  }

  _beginLeavingEntry(entry, state) {
    if (!entry || entry.phase === 'leaving') return;
    entry.phase = 'leaving';
    entry.leaveElapsed = 0;
    entry.leaveWaveDuration = _tlLEAVE_WAVE_DURATION;
    entry.leaveDuration = _tlLEAVE_TOTAL_DURATION;
    entry.leaveAlpha = 1;
    entry.relocateTimer = null;
    if (!Number.isFinite(entry.wx) || !Number.isFinite(entry.wz)) {
      const { wx, wz } = gridToWorld(entry.gx, entry.gz);
      entry.wx = wx;
      entry.wy = _tlGetSurfaceY(state, entry.gx, entry.gz);
      entry.wz = wz;
    }
    entry.leaveFromX = entry.wx;
    entry.leaveFromY = entry.wy;
    entry.leaveFromZ = entry.wz;
    const dst = _tlPickDepartureTarget(state, entry.wx, entry.wz, entry.gx, entry.gz);
    entry.leaveToX = dst.wx;
    entry.leaveToY = dst.wy;
    entry.leaveToZ = dst.wz;
  }

  _spawnEntry(wishId, state, status, opts = {}) {
    const wishIdx = Math.max(0, WISHES.findIndex(w => w.id === wishId));
    const occupied = this._collectOccupiedKeys();
    const checklist = Array.isArray(status?.checklist) ? status.checklist : [];
    const waitCell = pickTravelerWaitCell(state, wishId, checklist, occupied);
    const { wx: toX, wz: toZ } = gridToWorld(waitCell.gx, waitCell.gz);
    const toY = _tlGetSurfaceY(state, waitCell.gx, waitCell.gz);
    const ready = Boolean(status?.ready);
    const heard = Boolean(state?.heardWishes?.has?.(wishId));
    const instant = Boolean(opts.instant);
    const phase = computeNextTravelerPhase('due', { ready, heard, instant });

    const entry = {
      wishId,
      phase,
      gx: waitCell.gx,
      gz: waitCell.gz,
      wx: toX,
      wy: toY,
      wz: toZ,
      fromX: toX,
      fromY: toY,
      fromZ: toZ,
      toX,
      toY,
      toZ,
      yaw: 0,
      ready,
      heard,
      checklist,
      onboarding: Boolean(this.onboardingMode),
      dueElapsed: 0,
      arriveElapsed: 0,
      arriveDuration: _tlARRIVE_DURATION,
      relocateTimer: null,
      relocateDuration: _tlRELOCATE_DURATION,
      leaveElapsed: 0,
      leaveWaveDuration: _tlLEAVE_WAVE_DURATION,
      leaveDuration: _tlLEAVE_TOTAL_DURATION,
      leaveAlpha: 1,
      leaveFromX: toX,
      leaveFromY: toY,
      leaveFromZ: toZ,
      leaveToX: toX,
      leaveToY: toY,
      leaveToZ: toZ,
      idleAge: 0,
      seed: (wishIdx + 1) * 1.93,
    };
    this.entries.push(entry);
    return entry;
  }

  _startArrivingFromSpawn(entry, spawn, state) {
    if (!entry || entry.phase !== 'due') return false;
    const { wx: toX, wz: toZ } = gridToWorld(entry.gx, entry.gz);
    const toY = _tlGetSurfaceY(state, entry.gx, entry.gz);
    entry.toX = toX;
    entry.toY = toY;
    entry.toZ = toZ;
    entry.fromX = spawn.wx;
    entry.fromY = spawn.wy;
    entry.fromZ = spawn.wz;
    entry.wx = spawn.wx;
    entry.wy = spawn.wy;
    entry.wz = spawn.wz;
    const dx = entry.toX - entry.fromX;
    const dz = entry.toZ - entry.fromZ;
    if (Math.hypot(dx, dz) > 1e-4) {
      entry.yaw = Math.atan2(dx, dz);
    }
    entry.arriveElapsed = 0;
    entry.arriveDuration = _tlARRIVE_DURATION;
    entry.phase = computeNextTravelerPhase('due', {
      ready: entry.ready,
      heard: entry.heard,
      arrived: true,
    });
    return true;
  }

  /**
   * 按方案 C 与世界状态同步活跃旅人（最多 3 位）
   */
  syncFromState(state, wishStatuses, opts = {}) {
    if (!state) return;
    if (wishStatuses !== undefined) {
      this._lastStatusMap = _tlBuildStatusMap(wishStatuses);
    }
    if (typeof opts?.onboarding === 'boolean') {
      this.onboardingMode = opts.onboarding;
    } else if (state?.prefs?.onboardingDone) {
      this.onboardingMode = false;
    }

    const instant = Boolean(opts?.instant);
    const reset = Boolean(opts?.reset);
    if (reset) {
      this.entries = [];
      this._clueCooldownElapsed = 0;
    }

    const { dueWishIds } = getActiveChapterAndDueWishes(state);
    const dueSet = new Set(dueWishIds);
    const doneSet = new Set(Array.isArray(state.completedWishes) ? state.completedWishes : []);

    // 1. 保留或清理现有条目
    const kept = [];
    for (const entry of this.entries) {
      if (entry.phase === 'leaving') {
        if (!instant) {
          kept.push(entry);
        }
        continue;
      }
      if (entry.kind === 'clue') {
        const staleClue =
          !state.finaleShown ||
          Boolean(state.heardSceneHints?.has?.(entry.sceneId)) ||
          Boolean(state.discoveredScenes?.has?.(entry.sceneId));
        if (staleClue) {
          if (!instant && entry.phase !== 'due') {
            this._beginLeavingEntry(entry, state);
            kept.push(entry);
          }
          continue;
        }
        if (instant) {
          entry.phase = 'waiting';
          entry.relocateTimer = null;
        }
        kept.push(entry);
        continue;
      }
      if (!dueSet.has(entry.wishId)) {
        // 若刚交付但 syncFromState 先于 startLeaving 被调用，自动转入 leaving 而不是突然消失
        if (!instant && doneSet.has(entry.wishId) && entry.phase !== 'due') {
          this._beginLeavingEntry(entry, state);
          kept.push(entry);
        }
        continue;
      }

      const status = this._lastStatusMap.get(entry.wishId);
      entry.ready = Boolean(status?.ready);
      entry.heard = Boolean(state.heardWishes?.has?.(entry.wishId));
      if (Array.isArray(status?.checklist)) {
        entry.checklist = status.checklist;
      }
      if (entry.phase === 'due') {
        entry.onboarding = Boolean(this.onboardingMode);
      }

      if (instant) {
        entry.phase = computeNextTravelerPhase(entry.phase, {
          ready: entry.ready,
          heard: entry.heard,
          instant: true,
        });
        entry.relocateTimer = null;
      } else {
        entry.phase = computeNextTravelerPhase(entry.phase, {
          ready: entry.ready,
          heard: entry.heard,
          arrivingDone: entry.phase !== 'arriving',
        });
      }
      kept.push(entry);
    }
    this.entries = kept;

    // 2. instant 重同步时，确保已有站位仍合法且不重叠
    if (instant) {
      const seen = new Set();
      for (const entry of this.entries) {
        if (entry.phase === 'leaving') continue;
        const key = `${entry.gx},${entry.gz}`;
        if (_tlIsCellBlocked(state, entry.gx, entry.gz) || seen.has(key)) {
          const occ = this._collectOccupiedKeys(entry.wishId);
          const next = pickTravelerWaitCell(state, entry.wishId, entry.checklist, occ);
          entry.gx = next.gx;
          entry.gz = next.gz;
        }
        seen.add(`${entry.gx},${entry.gz}`);
        const { wx, wz } = gridToWorld(entry.gx, entry.gz);
        const wy = _tlGetSurfaceY(state, entry.gx, entry.gz);
        entry.wx = wx;
        entry.wy = wy;
        entry.wz = wz;
        entry.toX = wx;
        entry.toY = wy;
        entry.toZ = wz;
      }
    }

    // 3. 若当前没有正在离开的旅人，按节奏让新到期的心愿进入队列（上限 3 位）
    this._syncPendingDue(state, dueWishIds, instant);
  }

  _syncPendingDue(state, dueWishIds = null, instant = false) {
    if (!state) return;
    const hasLeaving = this.entries.some(e => e.phase === 'leaving');
    if (hasLeaving) return;

    const list = dueWishIds || getActiveChapterAndDueWishes(state).dueWishIds;
    for (const wishId of list) {
      if (this.entries.length >= 3) break;
      if (this.getEntry(wishId)) continue;
      const status = this._lastStatusMap.get(wishId);
      this._spawnEntry(wishId, state, status, { instant });
    }
  }

  /**
   * 列车停靠车站回调：将处于 'due' 的旅人从该车站旁推入 'arriving'
   */
  notifyStationStop(headPos, state) {
    let advanced = false;
    for (const entry of this.entries) {
      if (entry.phase !== 'due') continue;
      const spawn = _tlPickStationSpawn(state, headPos, entry.gx, entry.gz);
      if (this._startArrivingFromSpawn(entry, spawn, state)) {
        advanced = true;
      }
    }
    return advanced;
  }

  /**
   * 打开旅人对话后标记为已听取并写入 state.heardWishes
   */
  markHeard(wishId, state) {
    if (!wishId) return false;
    if (state) {
      if (!(state.heardWishes instanceof Set)) {
        state.heardWishes = new Set(Array.isArray(state.heardWishes) ? state.heardWishes : []);
      }
      state.heardWishes.add(wishId);
    }
    const entry = this.getEntry(wishId);
    if (!entry) return false;
    entry.heard = true;
    if (entry.phase === 'waiting' || entry.phase === 'heard' || entry.phase === 'ready') {
      entry.phase = computeNextTravelerPhase(entry.phase, {
        ready: entry.ready,
        heard: true,
      });
    }
    return true;
  }

  /**
   * 心愿交付完成，旅人挥手并走回车站淡出离开
   */
  startLeaving(wishId, state) {
    const entry = this.getEntry(wishId);
    if (!entry) return false;
    if (entry.phase === 'due') {
      // 尚未登岛便被交付（如测试或特殊状态），直接移除并补下一位
      this.entries = this.entries.filter(e => e.wishId !== wishId);
      this._syncPendingDue(state, null, false);
      return true;
    }
    if (entry.phase === 'leaving') return true;
    this._beginLeavingEntry(entry, state);
    return true;
  }

  _spawnClueEntry(rule, state, opts = {}) {
    const wishId = `clue_${rule.id}`;
    const occupied = this._collectOccupiedKeys();
    const waitCell = pickTravelerWaitCell(state, wishId, [], occupied);
    const { wx: toX, wz: toZ } = gridToWorld(waitCell.gx, waitCell.gz);
    const toY = _tlGetSurfaceY(state, waitCell.gx, waitCell.gz);
    const instant = Boolean(opts?.instant);

    const entry = {
      wishId,
      kind: 'clue',
      sceneId: rule.id,
      title: rule.title,
      hintLine: rule.clearHint,
      clueSpeaker: rule.clueSpeaker || '过路旅人',
      clueDialog: rule.clueDialog || rule.clearHint,
      visual: CLUE_TRAVELER_VISUAL,
      phase: instant ? 'waiting' : 'due',
      gx: waitCell.gx,
      gz: waitCell.gz,
      wx: toX,
      wy: toY,
      wz: toZ,
      fromX: toX,
      fromY: toY,
      fromZ: toZ,
      toX,
      toY,
      toZ,
      yaw: 0,
      ready: false,
      heard: false,
      checklist: [],
      onboarding: false,
      dueElapsed: 0,
      arriveElapsed: 0,
      arriveDuration: _tlARRIVE_DURATION,
      relocateTimer: null,
      relocateDuration: _tlRELOCATE_DURATION,
      leaveElapsed: 0,
      leaveWaveDuration: _tlLEAVE_WAVE_DURATION,
      leaveDuration: _tlLEAVE_TOTAL_DURATION,
      leaveAlpha: 1,
      leaveFromX: toX,
      leaveFromY: toY,
      leaveFromZ: toZ,
      leaveToX: toX,
      leaveToY: toY,
      leaveToZ: toZ,
      idleAge: 0,
      seed: (WISHES.length + 1) * 1.93,
    };

    this.entries.push(entry);
    if (!instant) {
      const spawn = _tlPickStationSpawn(state, null, waitCell.gx, waitCell.gz);
      this._startArrivingFromSpawn(entry, spawn, state);
    }
    return entry;
  }

  /**
   * 终章后定期检测并派遣未听闻且未实现的线索旅者
   */
  syncClueTravelers(state, dt, opts = {}) {
    if (isDemoEdition() || !state || !state.finaleShown) {
      this._clueCooldownElapsed = 0;
      return null;
    }

    const activeClue = this.getActiveClueEntry();
    if (activeClue) {
      if (state.heardSceneHints?.has?.(activeClue.sceneId) || state.discoveredScenes?.has?.(activeClue.sceneId)) {
        this._beginLeavingEntry(activeClue, state);
      }
      return null;
    }

    const safeDt = Math.max(0, Number(dt) || 0);
    this._clueCooldownElapsed += safeDt;

    const delaySec = Number.isFinite(opts?.delaySec) ? Math.max(0, opts.delaySec) : 150;
    if (this._clueCooldownElapsed < delaySec) return null;

    if (this.entries.some(e => e.phase === 'leaving' || e.phase === 'due' || e.phase === 'arriving')) {
      return null;
    }

    const nextRule = SCENE_RULES.find(
      rule =>
        rule.id !== 'summer_festival' &&
        !state.heardSceneHints?.has?.(rule.id) &&
        !state.discoveredScenes?.has?.(rule.id)
    );
    if (!nextRule) return null;

    this._clueCooldownElapsed = 0;
    return this._spawnClueEntry(nextRule, state, opts);
  }

  maybeSpawnClueTraveler(state, dt = 0, opts = {}) {
    return this.syncClueTravelers(state, dt, opts);
  }

  getActiveClueEntry() {
    return this.entries.find(e => e.kind === 'clue' && e.phase !== 'leaving') || null;
  }

  dismissClueTraveler(sceneId, state) {
    if (!sceneId) return false;
    if (state) {
      if (!(state.heardSceneHints instanceof Set)) {
        state.heardSceneHints = new Set(Array.isArray(state.heardSceneHints) ? state.heardSceneHints : []);
      }
      state.heardSceneHints.add(sceneId);
    }
    const entry = this.entries.find(e => e.kind === 'clue' && e.sceneId === sceneId);
    if (!entry) return false;
    if (entry.phase === 'leaving') return true;
    this._beginLeavingEntry(entry, state);
    return true;
  }

  /**
   * 地形或建筑改动后检查站位：若被建筑/无路海面占用则迁往最近安全陆地，且互不重叠
   */
  relocateIfBlocked(state) {
    if (!state) return false;
    let movedAny = false;
    const claimedKeys = new Set();

    for (const entry of this.entries) {
      if (entry.phase === 'leaving') continue;
      const curKey = `${entry.gx},${entry.gz}`;
      const blocked = _tlIsCellBlocked(state, entry.gx, entry.gz) || claimedKeys.has(curKey);
      if (!blocked) {
        claimedKeys.add(curKey);
        const nextY = _tlGetSurfaceY(state, entry.gx, entry.gz);
        entry.toY = nextY;
        if (entry.phase !== 'arriving' && entry.relocateTimer === null) {
          entry.wy = nextY;
        }
        continue;
      }

      const occ = this._collectOccupiedKeys(entry.wishId);
      for (const k of claimedKeys) occ.add(k);
      const next = findNearestSafeLandCell(state, entry.gx, entry.gz, occ);
      const nextKey = `${next.gx},${next.gz}`;
      claimedKeys.add(nextKey);

      if (next.gx !== entry.gx || next.gz !== entry.gz) {
        entry.gx = next.gx;
        entry.gz = next.gz;
        const { wx: nextWx, wz: nextWz } = gridToWorld(next.gx, next.gz);
        const nextWy = _tlGetSurfaceY(state, next.gx, next.gz);
        entry.toX = nextWx;
        entry.toY = nextWy;
        entry.toZ = nextWz;
        if (entry.phase === 'due') {
          entry.wx = nextWx;
          entry.wy = nextWy;
          entry.wz = nextWz;
        } else if (entry.phase === 'arriving') {
          const dx = nextWx - entry.wx;
          const dz = nextWz - entry.wz;
          if (Math.hypot(dx, dz) > 1e-4) {
            entry.yaw = Math.atan2(dx, dz);
          }
        } else {
          entry.fromX = entry.wx;
          entry.fromY = entry.wy;
          entry.fromZ = entry.wz;
          entry.relocateTimer = 0;
          entry.relocateDuration = _tlRELOCATE_DURATION;
          const dx = entry.toX - entry.fromX;
          const dz = entry.toZ - entry.fromZ;
          if (Math.hypot(dx, dz) > 1e-4) {
            entry.yaw = Math.atan2(dx, dz);
          }
        }
        movedAny = true;
      }
    }
    return movedAny;
  }

  /**
   * 推进纯状态机时间（处理超时穿球门到达、2s 走入、避让行走、3s 挥手离开与下一位补位）
   */
  step(dt, state) {
    const safeDt = Math.max(0, Number(dt) || 0);
    if (!state) return;

    const stations = _tlGetStations(state);
    const hasStation = stations.length > 0;
    const remaining = [];
    let removedAny = false;

    for (const entry of this.entries) {
      if (entry.phase === 'due') {
        entry.dueElapsed += safeDt;
        const fallbackSec = entry.onboarding ? _tlONBOARDING_FALLBACK_SEC : _tlPORTAL_FALLBACK_SEC;
        if ((!hasStation && safeDt > 0) || entry.dueElapsed >= fallbackSec) {
          const spawn = _tlPickPortalSpawn(state, entry.gx, entry.gz);
          this._startArrivingFromSpawn(entry, spawn, state);
        }
        remaining.push(entry);
        continue;
      }

      if (entry.phase === 'arriving') {
        entry.arriveElapsed += safeDt;
        const prog = Math.min(1, entry.arriveElapsed / Math.max(0.01, entry.arriveDuration));
        entry.wx = entry.fromX + (entry.toX - entry.fromX) * prog;
        entry.wy = entry.fromY + (entry.toY - entry.fromY) * prog;
        entry.wz = entry.fromZ + (entry.toZ - entry.fromZ) * prog;
        if (entry.arriveElapsed >= entry.arriveDuration) {
          entry.wx = entry.toX;
          entry.wy = entry.toY;
          entry.wz = entry.toZ;
          entry.idleAge = 0;
          entry.phase = computeNextTravelerPhase('arriving', {
            ready: entry.ready,
            heard: entry.heard,
            arrivingDone: true,
          });
        }
        remaining.push(entry);
        continue;
      }

      if (entry.phase === 'leaving') {
        entry.leaveElapsed += safeDt;
        if (entry.leaveElapsed >= entry.leaveDuration) {
          const nextPhase = computeNextTravelerPhase('leaving', { leavingDone: true });
          if (nextPhase === 'removed') {
            removedAny = true;
            continue;
          }
        }
        if (entry.leaveElapsed > entry.leaveWaveDuration) {
          const walkSpan = Math.max(0.01, entry.leaveDuration - entry.leaveWaveDuration);
          const walkT = Math.min(1, (entry.leaveElapsed - entry.leaveWaveDuration) / walkSpan);
          entry.wx = entry.leaveFromX + (entry.leaveToX - entry.leaveFromX) * walkT;
          entry.wy = entry.leaveFromY + (entry.leaveToY - entry.leaveFromY) * walkT;
          entry.wz = entry.leaveFromZ + (entry.leaveToZ - entry.leaveFromZ) * walkT;
          const dx = entry.leaveToX - entry.leaveFromX;
          const dz = entry.leaveToZ - entry.leaveFromZ;
          if (Math.hypot(dx, dz) > 1e-4) {
            entry.yaw = Math.atan2(dx, dz);
          }
          entry.leaveAlpha = walkT > 0.35 ? Math.max(0, 1 - (walkT - 0.35) / 0.65) : 1;
        } else {
          entry.leaveAlpha = 1;
        }
        remaining.push(entry);
        continue;
      }

      // waiting / heard / ready
      if (entry.relocateTimer !== null) {
        entry.relocateTimer += safeDt;
        const rp = Math.min(1, entry.relocateTimer / Math.max(0.01, entry.relocateDuration));
        entry.wx = entry.fromX + (entry.toX - entry.fromX) * rp;
        entry.wy = entry.fromY + (entry.toY - entry.fromY) * rp;
        entry.wz = entry.fromZ + (entry.toZ - entry.fromZ) * rp;
        if (rp >= 1) {
          entry.wx = entry.toX;
          entry.wy = entry.toY;
          entry.wz = entry.toZ;
          entry.relocateTimer = null;
          entry.idleAge = 0;
        }
      } else {
        entry.idleAge = (entry.idleAge || 0) + safeDt;
      }
      remaining.push(entry);
    }

    this.entries = remaining;
    if (removedAny) {
      this._syncPendingDue(state, null, false);
    }
  }
}
