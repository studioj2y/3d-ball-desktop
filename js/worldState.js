import {
  GRID_SIZE,
  DIR_N,
  DIR_E,
  DIR_S,
  DIR_W,
  DIRS,
  DIR_INFO,
  TOOLS,
  TRAIN_SKINS,
  WISHES,
} from './constants.js';

import {
  isInsideBottle,
  PORTAL_WEST,
  PORTAL_EAST,
} from './railGraph.js';
import { DesktopBridge, UNIFIED_SAVE_KEY } from './desktopBridge.js';

export function createDefaultPrefs() {
  return {
    renderStyle: '3d',
    timeMode: 'day',
    weatherMode: 'sakura',
    autoCycle: false,
    autoCycleMode: 'both',
    autoCycleSec: 30,
    trainCount: 1,
    currentSkin: 'enoden',
    speedMult: 1.0,
    compactMode: false,
    alwaysOnTop: false,
    inkOutline: true,
    inkDefaultV3Migrated: true,
    dofEnabled: true,
    freeBuild: false,
    onboardingDone: false,
    audio: {
      sfxEnabled: true,
      sfxVol: 0.72,
      ambientEnabled: true,
      ambientVol: 0.38,
      musicEnabled: true,
      musicVol: 0.36,
      bgmV2Migrated: true,
    },
  };
}

export function createEmptyTile() {
  return {
    level: 0,       // 0:碧海, 1:平地, 2:低坡, 3:高丘
    trackMask: 0,   // 四向轨道连通掩码
    switchIdx: 0,   // 道岔当前导通索引
    road: false,    // 是否有石板小路
    building: null, // null | { type, color, floors, variant }
    nature: null,   // null | { type: 'sakura'|'maple'|'pine'|'flowers', seed }
  };
}

export function cloneTile(t) {
  return {
    level: t.level,
    trackMask: t.trackMask,
    switchIdx: t.switchIdx,
    road: t.road,
    building: t.building ? { ...t.building } : null,
    nature: t.nature ? { ...t.nature } : null,
  };
}

export class WorldState {
  constructor(storageKey = UNIFIED_SAVE_KEY) {
    this.storageKey = storageKey || UNIFIED_SAVE_KEY;
    this.postcardStorageKey = `${this.storageKey}_postcards`;
    this.size = GRID_SIZE;
    this.tiles = [];
    this.undoStack = [];
    this.redoStack = [];
    this.discovered = new Set();
    this.completedWishes = [];
    this.unlockedTools = new Set();
    this.heardWishes = new Set();
    this.unlockedTravelerCards = new Set();
    this.unlockedSkins = new Set(TRAIN_SKINS.filter(s => s.unlockedByDefault).map(s => s.id));
    this.postcards = []; // 保存的实景拍照明信片记录 { id, title, caption, timeStr, dataUrl }
    this.activeWishIdx = 0;
    this.presetName = 'starter';
    // 中/远期目标跨局持久化进度
    this.totalTrips = 0;
    this.maxTrainSlots = 1;
    this.islandStamps = new Set();
    this.capturedMoods = new Set();
    this.selectedStamp = 'classic';
    this.highestRank = 1;
    this.finaleShown = false;
    this.scenesUnlocked = false;
    this.discoveredScenes = new Set();
    this.heardSceneHints = new Set();
    this.prefs = createDefaultPrefs();
    this.initBlank();
  }

  resetAllToFresh() {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.discovered = new Set();
    this.completedWishes = [];
    this.unlockedTools = new Set();
    this.heardWishes = new Set();
    this.unlockedTravelerCards = new Set();
    this.unlockedSkins = new Set(TRAIN_SKINS.filter(s => s.unlockedByDefault).map(s => s.id));
    this.postcards = [];
    this.activeWishIdx = 0;
    this.totalTrips = 0;
    this.maxTrainSlots = 1;
    this.islandStamps = new Set();
    this.capturedMoods = new Set();
    this.selectedStamp = 'classic';
    this.highestRank = 1;
    this.finaleShown = false;
    this.scenesUnlocked = false;
    this.discoveredScenes = new Set();
    this.heardSceneHints = new Set();
    this.prefs = createDefaultPrefs();
    this.loadPreset('bottle');
  }

  idx(x, z) {
    return z * this.size + x;
  }

  inBounds(x, z) {
    return x >= 0 && x < this.size && z >= 0 && z < this.size;
  }

  getTile(x, z) {
    if (!this.inBounds(x, z)) return null;
    return this.tiles[this.idx(x, z)];
  }

  initBlank() {
    this.tiles = Array.from({ length: this.size * this.size }, () => createEmptyTile());
  }

  snapshotTiles() {
    return this.tiles.map(cloneTile);
  }

  pushHistory() {
    this.undoStack.push(this.snapshotTiles());
    if (this.undoStack.length > 40) this.undoStack.shift();
    this.redoStack.length = 0;
  }

  undo() {
    if (this.undoStack.length === 0) return false;
    this.redoStack.push(this.snapshotTiles());
    this.tiles = this.undoStack.pop();
    return true;
  }

  redo() {
    if (this.redoStack.length === 0) return false;
    this.undoStack.push(this.snapshotTiles());
    this.tiles = this.redoStack.pop();
    return true;
  }

  /**
   * 连接相邻两格之间的铁轨（自动处理建筑清理与跨格连续性）
   */
  connectTrack(x1, z1, x2, z2) {
    if (!this.inBounds(x1, z1) || !this.inBounds(x2, z2)) return false;
    const dx = x2 - x1;
    const dz = z2 - z1;
    let dir = 0;
    if (dx === 0 && dz === -1) dir = DIR_N;
    else if (dx === 1 && dz === 0) dir = DIR_E;
    else if (dx === 0 && dz === 1) dir = DIR_S;
    else if (dx === -1 && dz === 0) dir = DIR_W;
    else return false;

    const t1 = this.getTile(x1, z1);
    const t2 = this.getTile(x2, z2);
    const opp = DIR_INFO[dir].opp;

    let changed = false;
    if ((t1.trackMask & dir) === 0) {
      t1.trackMask |= dir;
      changed = true;
    }
    if ((t2.trackMask & opp) === 0) {
      t2.trackMask |= opp;
      changed = true;
    }

    // 平地/海面轨道不与建筑、树木共存（保留道路形成道口）；Lv.2+ 山体隧道保留山顶建筑与植被以实现立体叠建
    const clearTileOverlay = t => {
      if (t.level >= 2) {
        if (t.building?.type === 'station') {
          t.building = null;
          return true;
        }
        return false;
      }
      let cleared = false;
      if (t.building) { t.building = null; cleared = true; }
      if (t.nature) { t.nature = null; cleared = true; }
      return cleared;
    };
    if (clearTileOverlay(t1)) changed = true;
    if (clearTileOverlay(t2)) changed = true;

    return changed;
  }

  /**
   * 单点击铺轨：智能接入周围已有的轨格（优先接上未连通邻居，支持拐弯与三向道岔）
   */
  placeTrackAuto(x, z) {
    if (!this.inBounds(x, z)) return [];
    const tile = this.getTile(x, z);
    const touched = [];
    const hadTrack = tile.trackMask > 0;
    let newlyConnected = 0;

    // 清理格上障碍（Lv.2+ 山体隧道保留山顶建筑与植被，仅移除不可建于隧道的车站）
    if (tile.level >= 2) {
      if (tile.building?.type === 'station') {
        tile.building = null;
        touched.push([x, z]);
      }
    } else if (tile.building || tile.nature) {
      tile.building = null;
      tile.nature = null;
      touched.push([x, z]);
    }

    // 检查四周已有铁轨的格子：若尚未与本格接通则连起来（若已有轨格则优先补接第3个分支形成道岔）
    for (const dir of DIRS) {
      const info = DIR_INFO[dir];
      const nx = x + info.dx;
      const nz = z + info.dz;
      const nb = this.getTile(nx, nz);
      if (nb && nb.trackMask > 0 && !(tile.trackMask & dir)) {
        if (this.connectTrack(x, z, nx, nz)) {
          touched.push([x, z], [nx, nz]);
          newlyConnected++;
          if (hadTrack || newlyConnected >= 3) break;
        }
      }
    }

    // 如果孤立一格还没方向，默认沿东西向起一段标准铁轨
    if (tile.trackMask === 0) {
      tile.trackMask = DIR_E | DIR_W;
      touched.push([x, z]);
    }

    return touched;
  }

  /**
   * 移除一格上的铁轨（同时清除相邻格子指向本格的接口，防止死接口）
   */
  removeTrackAt(x, z) {
    const tile = this.getTile(x, z);
    if (!tile || tile.trackMask === 0) return [];
    const touched = [[x, z]];
    tile.trackMask = 0;
    tile.switchIdx = 0;

    for (const dir of DIRS) {
      const info = DIR_INFO[dir];
      const nx = x + info.dx;
      const nz = z + info.dz;
      const nb = this.getTile(nx, nz);
      if (nb && (nb.trackMask & info.opp)) {
        nb.trackMask &= ~info.opp;
        touched.push([nx, nz]);
      }
    }
    return touched;
  }

  /**
   * 加载预设微景图
   */
  loadPreset(name = 'starter') {
    this.presetName = name;
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.initBlank();

    if (name === 'blank') {
      // 18×18 中央留一小块可起手的岛屿礁石，左右保留球门入/出短轨引线
      for (let z = 7; z <= 10; z++) {
        for (let x = 7; x <= 10; x++) {
          this.getTile(x, z).level = 1;
        }
      }
      this.getTile(8, 7).nature = { type: 'sakura', seed: 12 };
      this.getTile(9, 9).nature = { type: 'pine', seed: 34 };
      this.getTile(PORTAL_WEST.gx, PORTAL_WEST.gz).trackMask = DIR_W | DIR_E;
      this.getTile(1, PORTAL_WEST.gz).trackMask = DIR_W;
      this.getTile(PORTAL_EAST.gx, PORTAL_EAST.gz).trackMask = DIR_W | DIR_E;
      this.getTile(this.size - 2, PORTAL_EAST.gz).trackMask = DIR_E;
      return;
    }

    if (name === 'valley') {
      // 18×18 樱花溪谷：圆形玻璃球边界，中间一道曲折碧海溪谷，左右保留天际球门短轨
      for (let z = 0; z < this.size; z++) {
        for (let x = 0; x < this.size; x++) {
          if (!isInsideBottle(x, z)) continue;
          const t = this.getTile(x, z);
          const riverZ = 8.5 + Math.sin(x * 0.36) * 2.1;
          const distRiver = Math.abs(z - riverZ);
          if (distRiver < 1.3) {
            t.level = 0;
          } else if (z <= 3 || z >= 14 || (x >= 12 && z <= 5)) {
            t.level = (z <= 2 || z >= 15) ? 3 : 2;
          } else {
            t.level = 1;
          }
        }
      }
      const decor = [
        [4, 4, 'sakura'], [6, 3, 'sakura'], [12, 4, 'maple'], [13, 4, 'pine'],
        [3, 12, 'sakura'], [5, 13, 'flowers'], [11, 13, 'sakura'], [13, 12, 'maple'],
      ];
      for (const [x, z, type] of decor) {
        if (isInsideBottle(x, z)) this.getTile(x, z).nature = { type, seed: x * 31 + z * 17 };
      }
      this.getTile(7, 4).building = { type: 'onsen', color: 'wood', floors: 1, variant: 0 };
      this.getTile(10, 13).building = { type: 'shrine', color: 'vermilion', floors: 1, variant: 0 };
      this.getTile(PORTAL_WEST.gx, PORTAL_WEST.gz).trackMask = DIR_W | DIR_E;
      this.getTile(1, PORTAL_WEST.gz).trackMask = DIR_W;
      this.getTile(PORTAL_EAST.gx, PORTAL_EAST.gz).trackMask = DIR_W | DIR_E;
      this.getTile(this.size - 2, PORTAL_EAST.gz).trackMask = DIR_E;
      return;
    }

    if (name === 'bottle') {
      // 18×18 「瓶中浮空站台」：宽敞海滨主岛 + 东西球门留白短轨 + 东北樱花山丘 + 南湾碧海
      for (let z = 2; z <= 14; z++) {
        for (let x = 2; x <= 15; x++) {
          if (!isInsideBottle(x, z)) continue;
          const dist = Math.hypot(x - 8.5, z - 8.2);
          if (dist <= 6.1) {
            this.getTile(x, z).level = 1;
          }
        }
      }
      // 南侧保留宽阔碧海内湾，方便架设海上栈桥与太鼓水桥
      for (let z = 10; z <= 14; z++) {
        for (let x = 6; x <= 10; x++) {
          this.getTile(x, z).level = 0;
        }
      }
      // 西南海角灯塔礁石岛（空地预留给灯塔）
      this.getTile(2, 11).level = 1;
      this.getTile(3, 11).level = 1;

      // 东北角樱花山丘（预留穿山红砖隧道与山顶神社/树林立体叠建空间）
      for (const [hx, hz] of [
        [9, 4], [10, 4], [11, 4], [12, 4], [13, 4],
        [9, 5], [10, 5], [11, 5], [12, 5],
        [10, 3], [11, 3], [12, 3],
      ]) {
        if (isInsideBottle(hx, hz)) this.getTile(hx, hz).level = 2;
      }
      this.getTile(11, 3).level = 3;
      this.getTile(12, 4).level = 3;

      // 岛内海滨基础短线 (x=3..14, z=8)，与东西球门 (0,8)/(17,8) 保持海面留白等待玩家接通
      for (let gx = 3; gx < 14; gx++) {
        this.connectTrack(gx, 8, gx + 1, 8);
      }
      this.getTile(PORTAL_WEST.gx, PORTAL_WEST.gz).trackMask = DIR_W | DIR_E;
      this.getTile(PORTAL_EAST.gx, PORTAL_EAST.gz).trackMask = DIR_W | DIR_E;

      // 车站后方一段石板散步小路（不穿铁轨，等待玩家延伸成道口）
      for (const [rx, rz] of [[5, 6], [6, 6], [7, 6]]) {
        this.getTile(rx, rz).road = true;
      }

      // 1 座初始木造小车站与 1 栋隔开距离的素雅町屋
      this.getTile(6, 7).building = { type: 'station', color: 'wood', floors: 1, variant: 0 };
      this.getTile(10, 7).building = { type: 'house', color: 'sakura', floors: 1, variant: 1 };

      // 少量点缀植被（未提前凑齐图鉴或四季心愿）
      const bottleFlora = [
        [4, 7, 'sakura'],
        [11, 6, 'sakura'],
        [12, 9, 'pine'],
        [5, 9, 'flowers'],
      ];
      for (const [fx, fz, ftype] of bottleFlora) {
        if (!this.getTile(fx, fz).building && !this.getTile(fx, fz).trackMask) {
          this.getTile(fx, fz).nature = { type: ftype, seed: fx * 41 + fz * 23 };
        }
      }
      return;
    }

    // 默认预设：starter —— 18×18「潮音初始小岛」
    for (let z = 3; z <= 13; z++) {
      for (let x = 3; x <= 14; x++) {
        if (!isInsideBottle(x, z)) continue;
        if (Math.hypot(x - 8.5, z - 8.2) <= 6.2) {
          this.getTile(x, z).level = 1;
        }
      }
    }
    for (let z = 11; z <= 14; z++) {
      for (let x = 6; x <= 10; x++) {
        this.getTile(x, z).level = 0;
      }
    }
    this.getTile(2, 11).level = 1;
    this.getTile(2, 10).level = 1;

    const hill2 = [
      [9, 4], [10, 4], [11, 4], [12, 4],
      [9, 5], [10, 5], [11, 5], [12, 5],
      [10, 3], [11, 3], [12, 3],
    ];
    for (const [x, z] of hill2) {
      if (isInsideBottle(x, z)) this.getTile(x, z).level = 2;
    }
    this.getTile(11, 3).level = 3;

    const loopPts = [
      [4, 5], [5, 5], [6, 5], [7, 5], [8, 5], [9, 5], [10, 5], [11, 5], [12, 5], [13, 5],
      [13, 6], [13, 7], [13, 8], [13, 9], [13, 10], [13, 11], [13, 12],
      [12, 12], [11, 12], [10, 12], [9, 12], [8, 12], [7, 12], [6, 12], [5, 12], [4, 12],
      [4, 11], [4, 10], [4, 9], [4, 8], [4, 7], [4, 6],
    ];
    for (let i = 0; i < loopPts.length; i++) {
      const [x1, z1] = loopPts[i];
      const [x2, z2] = loopPts[(i + 1) % loopPts.length];
      this.connectTrack(x1, z1, x2, z2);
    }

    const roads = [
      [2, 9], [3, 9], [3, 8], [4, 8], [5, 8], [6, 8], [7, 8], [8, 8], [9, 8], [10, 8],
      [8, 7], [8, 6], [9, 6], [10, 4],
    ];
    for (const [x, z] of roads) {
      this.getTile(x, z).road = true;
    }

    this.getTile(5, 7).building = { type: 'station', color: 'wood', floors: 1, variant: 0 };
    this.getTile(12, 9).building = { type: 'station', color: 'slate', floors: 1, variant: 1 };

    this.getTile(6, 9).building = { type: 'house', color: 'slate', floors: 2, variant: 0 };
    this.getTile(7, 9).building = { type: 'house', color: 'sakura', floors: 1, variant: 1 };
    this.getTile(9, 9).building = { type: 'house', color: 'wood', floors: 2, variant: 2 };
    this.getTile(7, 7).building = { type: 'house', color: 'matcha', floors: 1, variant: 0 };

    this.getTile(10, 7).building = { type: 'onsen', color: 'wood', floors: 1, variant: 0 };
    this.getTile(11, 5).building = { type: 'shrine', color: 'vermilion', floors: 1, variant: 0 };
    this.getTile(2, 11).building = { type: 'lighthouse', color: 'vermilion', floors: 1, variant: 0 };

    const flora = [
      [5, 6, 'sakura'],
      [6, 6, 'sakura'],
      [9, 7, 'flowers'],
      [10, 6, 'sakura'],
      [11, 6, 'maple'],
      [12, 3, 'pine'],
      [10, 3, 'sakura'],
      [10, 10, 'sakura'],
      [11, 7, 'pine'],
      [5, 10, 'flowers'],
      [14, 7, 'pine'],
      [14, 9, 'sakura'],
    ];
    for (const [x, z, type] of flora) {
      this.getTile(x, z).nature = { type, seed: x * 41 + z * 23 };
    }
  }

  mergePrefs(rawPrefs) {
    const def = createDefaultPrefs();
    if (!rawPrefs || typeof rawPrefs !== 'object') return def;
    const merged = {
      ...def,
      renderStyle: rawPrefs.renderStyle === 'ss' ? 'ss' : '3d',
      timeMode: ['day', 'sunset', 'night'].includes(rawPrefs.timeMode) ? rawPrefs.timeMode : def.timeMode,
      weatherMode: ['clear', 'sakura', 'rain', 'snow'].includes(rawPrefs.weatherMode) ? rawPrefs.weatherMode : def.weatherMode,
      autoCycle: Boolean(rawPrefs.autoCycle),
      autoCycleMode: ['both', 'time', 'season'].includes(rawPrefs.autoCycleMode) ? rawPrefs.autoCycleMode : def.autoCycleMode,
      autoCycleSec: [15, 30, 60].includes(Number(rawPrefs.autoCycleSec)) ? Number(rawPrefs.autoCycleSec) : def.autoCycleSec,
      trainCount: Math.max(1, Math.min(3, Number(rawPrefs.trainCount) || 1)),
      currentSkin: typeof rawPrefs.currentSkin === 'string' && rawPrefs.currentSkin ? rawPrefs.currentSkin : def.currentSkin,
      speedMult: Number.isFinite(Number(rawPrefs.speedMult)) ? Math.max(0, Math.min(2.2, Number(rawPrefs.speedMult))) : def.speedMult,
      compactMode: Boolean(rawPrefs.compactMode),
      alwaysOnTop: Boolean(rawPrefs.alwaysOnTop),
      inkOutline: rawPrefs.inkDefaultV3Migrated
        ? (rawPrefs.inkOutline !== undefined ? Boolean(rawPrefs.inkOutline) : def.inkOutline)
        : true,
      inkDefaultV3Migrated: true,
      dofEnabled: rawPrefs.dofEnabled !== undefined ? Boolean(rawPrefs.dofEnabled) : def.dofEnabled,
      freeBuild: Boolean(rawPrefs.freeBuild),
      onboardingDone: Boolean(rawPrefs.onboardingDone),
      audio: {
        ...def.audio,
        ...(rawPrefs.audio && typeof rawPrefs.audio === 'object' ? {
          sfxEnabled: rawPrefs.audio.sfxEnabled !== undefined ? Boolean(rawPrefs.audio.sfxEnabled) : def.audio.sfxEnabled,
          sfxVol: Number.isFinite(Number(rawPrefs.audio.sfxVol)) ? Math.max(0, Math.min(1, Number(rawPrefs.audio.sfxVol))) : def.audio.sfxVol,
          ambientEnabled: rawPrefs.audio.ambientEnabled !== undefined ? Boolean(rawPrefs.audio.ambientEnabled) : def.audio.ambientEnabled,
          ambientVol: Number.isFinite(Number(rawPrefs.audio.ambientVol)) ? Math.max(0, Math.min(1, Number(rawPrefs.audio.ambientVol))) : def.audio.ambientVol,
          musicEnabled: rawPrefs.audio.bgmV2Migrated
            ? (rawPrefs.audio.musicEnabled !== undefined ? Boolean(rawPrefs.audio.musicEnabled) : def.audio.musicEnabled)
            : true,
          musicVol: Number.isFinite(Number(rawPrefs.audio.musicVol)) ? Math.max(0, Math.min(1, Number(rawPrefs.audio.musicVol))) : def.audio.musicVol,
          bgmV2Migrated: true,
        } : {}),
      },
    };
    return merged;
  }

  serialize() {
    // 确保所有已完成心愿均同步解锁旅人绘本明信片
    for (const wid of this.completedWishes) {
      this.unlockedTravelerCards.add(wid);
    }
    return {
      schemaVersion: 3,
      version: 3,
      updatedAt: Date.now(),
      presetName: this.presetName,
      tiles: this.tiles.map(cloneTile),
      discovered: [...this.discovered],
      completedWishes: [...this.completedWishes],
      unlockedTools: [...this.unlockedTools],
      heardWishes: [...this.heardWishes],
      unlockedTravelerCards: [...this.unlockedTravelerCards],
      unlockedSkins: [...this.unlockedSkins],
      activeWishIdx: this.activeWishIdx,
      totalTrips: this.totalTrips,
      maxTrainSlots: this.maxTrainSlots,
      islandStamps: [...this.islandStamps],
      capturedMoods: [...this.capturedMoods],
      selectedStamp: this.selectedStamp,
      highestRank: this.highestRank,
      finaleShown: Boolean(this.finaleShown),
      scenesUnlocked: Boolean(this.scenesUnlocked),
      discoveredScenes: [...this.discoveredScenes],
      heardSceneHints: [...this.heardSceneHints],
      prefs: {
        ...this.prefs,
        audio: { ...(this.prefs?.audio || createDefaultPrefs().audio) },
      },
    };
  }

  deserialize(data) {
    if (!data || !Array.isArray(data.tiles)) {
      return false;
    }
    const len = data.tiles.length;
    const isLegacy14 = len === 14 * 14;
    if (!isLegacy14 && len !== this.size * this.size) {
      return false;
    }
    if (isLegacy14) {
      this.initBlank();
      const offset = Math.floor((this.size - 14) / 2); // 2
      for (let lz = 0; lz < 14; lz++) {
        for (let lx = 0; lx < 14; lx++) {
          const src = data.tiles[lz * 14 + lx] || {};
          const nx = lx + offset;
          const nz = lz + offset;
          const dst = this.getTile(nx, nz);
          dst.level = Math.max(0, Math.min(3, Number(src.level) || 0));
          dst.trackMask = Number(src.trackMask) & 15;
          dst.switchIdx = Number(src.switchIdx) || 0;
          dst.road = Boolean(src.road);
          dst.building = src.building ? { ...src.building } : null;
          dst.nature = src.nature ? { ...src.nature } : null;
        }
      }
      // 将老版本东西球门 (0,6)->(2,8) 与 (13,6)->(15,8) 自动延展接通至新球门 (0,8) 与 (17,8)
      const oldWest = this.getTile(2, 8);
      if (oldWest && (oldWest.trackMask & DIR_W)) {
        this.connectTrack(1, 8, 2, 8);
        this.connectTrack(0, 8, 1, 8);
        this.getTile(PORTAL_WEST.gx, PORTAL_WEST.gz).trackMask |= DIR_W;
      }
      const oldEast = this.getTile(15, 8);
      if (oldEast && (oldEast.trackMask & DIR_E)) {
        this.connectTrack(15, 8, 16, 8);
        this.connectTrack(16, 8, 17, 8);
        this.getTile(PORTAL_EAST.gx, PORTAL_EAST.gz).trackMask |= DIR_E;
      }
    } else {
      this.tiles = data.tiles.map(t => ({
        level: Math.max(0, Math.min(3, Number(t.level) || 0)),
        trackMask: Number(t.trackMask) & 15,
        switchIdx: Number(t.switchIdx) || 0,
        road: Boolean(t.road),
        building: t.building ? { ...t.building } : null,
        nature: t.nature ? { ...t.nature } : null,
      }));
    }
    this.presetName = data.presetName || 'custom';
    this.discovered = new Set(Array.isArray(data.discovered) ? data.discovered : []);
    this.completedWishes = Array.isArray(data.completedWishes) ? [...new Set(data.completedWishes)] : [];
    const cardSet = new Set(Array.isArray(data.unlockedTravelerCards) ? data.unlockedTravelerCards : []);
    for (const wid of this.completedWishes) cardSet.add(wid);
    this.unlockedTravelerCards = cardSet;
    this.unlockedSkins = new Set(
      Array.isArray(data.unlockedSkins)
        ? data.unlockedSkins
        : TRAIN_SKINS.filter(s => s.unlockedByDefault).map(s => s.id)
    );
    this.activeWishIdx = Number(data.activeWishIdx) || 0;
    this.totalTrips = Math.max(0, Number(data.totalTrips) || 0);
    // 向后兼容老存档：若之前已经完成过对应心愿，也自动补发槽位
    let inferredSlots = Math.max(1, Math.min(3, Number(data.maxTrainSlots) || 1));
    if (this.completedWishes.includes('wish_first_switch')) inferredSlots = Math.max(inferredSlots, 2);
    if (this.completedWishes.includes('wish_dual_loop')) inferredSlots = Math.max(inferredSlots, 3);
    this.maxTrainSlots = inferredSlots;
    this.islandStamps = new Set(Array.isArray(data.islandStamps) ? data.islandStamps : []);
    this.capturedMoods = new Set(Array.isArray(data.capturedMoods) ? data.capturedMoods : []);
    this.selectedStamp = data.selectedStamp || 'classic';
    this.highestRank = Math.max(1, Number(data.highestRank) || 1);
    this.finaleShown = Boolean(data.finaleShown);
    this.scenesUnlocked = (data.scenesUnlocked !== undefined && data.scenesUnlocked !== null)
      ? Boolean(data.scenesUnlocked)
      : Boolean(this.finaleShown);
    this.discoveredScenes = new Set(
      Array.isArray(data.discoveredScenes)
        ? data.discoveredScenes.filter(x => typeof x === 'string' && x.length > 0)
        : []
    );
    this.heardSceneHints = new Set(
      Array.isArray(data.heardSceneHints)
        ? data.heardSceneHints.filter(x => typeof x === 'string' && x.length > 0)
        : []
    );
    this.prefs = this.mergePrefs(data.prefs);

    const hasProgress = this.completedWishes.length > 0 || this.totalTrips > 0;
    if (hasProgress) {
      this.prefs.onboardingDone = true;
    }

    if (Array.isArray(data.unlockedTools)) {
      this.unlockedTools = new Set(data.unlockedTools.filter(x => typeof x === 'string' && x.length > 0));
    } else {
      // 老存档迁移：扫描岛上已有建筑及已完成心愿数补齐工具解锁
      const legacyUnlocked = new Set();
      for (const tile of this.tiles) {
        if (tile.building?.type) legacyUnlocked.add(tile.building.type);
      }
      for (const tool of TOOLS) {
        if (tool.unlock && this.completedWishes.length >= tool.unlock.wishes) {
          legacyUnlocked.add(tool.id);
        }
      }
      this.unlockedTools = legacyUnlocked;
    }

    if (Array.isArray(data.heardWishes)) {
      this.heardWishes = new Set(data.heardWishes.filter(x => typeof x === 'string' && x.length > 0));
    } else {
      // 老存档迁移（方案 C）：按当前最小未完成章节推算在岛旅人并标记为已听取
      const legacyHeard = new Set();
      if (hasProgress) {
        const done = new Set(this.completedWishes);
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
      this.heardWishes = legacyHeard;
    }

    this.undoStack.length = 0;
    this.redoStack.length = 0;
    return true;
  }

  saveToLocalStorage() {
    const payload = this.serialize();
    // 若本地已开启桌面端桥接，同时触发磁盘持久化（异步落盘不阻塞渲染帧）
    DesktopBridge.saveData(payload, this.postcards);
    return true;
  }

  async saveUnifiedAsync() {
    const payload = this.serialize();
    return DesktopBridge.saveData(payload, this.postcards);
  }

  loadFromLocalStorage() {
    try {
      const bundle = DesktopBridge.readUnifiedLocalStorage();
      if (!bundle || !bundle.save) return false;
      const ok = this.deserialize(bundle.save);
      if (ok && Array.isArray(bundle.postcards)) {
        this.postcards = bundle.postcards;
      }
      if (ok && bundle.migratedFromLegacy) {
        this.saveToLocalStorage();
      }
      return ok;
    } catch {
      return false;
    }
  }

  async loadFromDesktopAsync() {
    const bundle = await DesktopBridge.loadSave();
    if (!bundle || !bundle.save) return false;
    const ok = this.deserialize(bundle.save);
    if (ok && Array.isArray(bundle.postcards)) {
      this.postcards = bundle.postcards;
    }
    return ok ? bundle : false;
  }
}
