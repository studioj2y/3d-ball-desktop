import { DIRS, DIR_INFO, LEVEL_H } from './constants.js';
import { isTaikoBridge } from './railGraph.js';
import { isDemoEdition } from './editionConfig.js';

export const FESTIVAL_MIN_SHOPS = 4;
export const SAKURA_APPROACH_MIN_TREES = 4;
export const SAKURA_APPROACH_MAX_DEPTH = 4;
export const HARBOR_MIN_HOUSES = 3;
export const HARBOR_MIN_COAST_ROADS = 2;
export const SNOW_ONSEN_MIN_TREES = 3;
export const CAPE_MIN_FLORA = 2;
export const CAPE_MIN_WATER = 2;

function _srIsOpenWaterTile(tile) {
  return Boolean(tile && tile.level === 0 && !tile.road && !tile.building);
}

function _srCellKey(x, z) {
  return `${x},${z}`;
}

function _srExtractXY(cell) {
  return Array.isArray(cell) ? [cell[0], cell[1]] : [cell.x, cell.z];
}

function _srDedupeCells(cells) {
  const seen = new Map();
  for (const c of cells) {
    if (!c) continue;
    const [x, z] = _srExtractXY(c);
    const key = _srCellKey(x, z);
    if (!seen.has(key)) seen.set(key, c);
  }
  return [...seen.values()];
}

function _srForEachNeighbor(state, x, z, cb) {
  for (const dir of DIRS) {
    const info = DIR_INFO[dir];
    const nx = x + info.dx;
    const nz = z + info.dz;
    const nb = state.getTile(nx, nz);
    if (nb) cb(nx, nz, nb, dir);
  }
}

/**
 * 判断地块是否为可步行道路（陆地道路含道口/石阶，或无轨道的 level-0 太鼓水桥）
 */
export function isWalkableRoadTile(tile) {
  return Boolean(tile && tile.road && (tile.level >= 1 || (tile.level === 0 && !tile.trackMask)));
}

/**
 * 返回道路格用于连通判断的有效高度（level-0 太鼓水桥按 1 计算）
 */
export function getRoadWalkLevel(tile) {
  if (!tile) return 0;
  if (isTaikoBridge(tile)) return 1;
  return tile.level;
}

/**
 * 判断两个相邻道路格是否满足步行连通条件（均可行走且高度差 <= 1）
 */
export function canStepBetweenRoadTiles(tileA, tileB) {
  if (!isWalkableRoadTile(tileA) || !isWalkableRoadTile(tileB)) return false;
  return Math.abs(getRoadWalkLevel(tileA) - getRoadWalkLevel(tileB)) <= 1;
}

/**
 * 采样道路表面的世界 Y 坐标（太鼓水桥贴合拱面，其余按层高铺石板）
 */
export function sampleRoadSurfaceY(tile, frac = 0.5) {
  if (!tile) return 0.015;
  if (isTaikoBridge(tile)) {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(frac) ? frac : 0.5));
    return LEVEL_H + 0.02 + Math.sin(Math.PI * clamped) * 0.08;
  }
  return tile.level * LEVEL_H + 0.015;
}

function _srDetectSummerFestival(state) {
  if (!state) return [];
  const visited = new Set();
  const instances = [];

  for (let z = 0; z < state.size; z++) {
    for (let x = 0; x < state.size; x++) {
      const tile = state.getTile(x, z);
      if (!tile || !tile.road || tile.level < 1) continue;
      const startKey = _srCellKey(x, z);
      if (visited.has(startKey)) continue;

      const queue = [[x, z]];
      visited.add(startKey);
      const roadCells = [];
      const stallMap = new Map();

      while (queue.length > 0) {
        const [cx, cz] = queue.shift();
        const ct = state.getTile(cx, cz);
        roadCells.push({ x: cx, z: cz, level: ct.level });

        _srForEachNeighbor(state, cx, cz, (nx, nz, nb) => {
          if (nb.road && nb.level >= 1 && Math.abs(nb.level - ct.level) <= 1) {
            const nk = _srCellKey(nx, nz);
            if (!visited.has(nk)) {
              visited.add(nk);
              queue.push([nx, nz]);
            }
          }
          if (nb.building?.type === 'house' && nb.level === ct.level) {
            const hk = _srCellKey(nx, nz);
            if (!stallMap.has(hk)) {
              stallMap.set(hk, { x: nx, z: nz, level: nb.level });
            }
          }
        });
      }

      if (stallMap.size >= FESTIVAL_MIN_SHOPS) {
        const stallCells = [...stallMap.values()];
        instances.push({
          sceneId: 'summer_festival',
          roadCells,
          stallCells,
          affectedCells: _srDedupeCells([...roadCells, ...stallCells]),
        });
      }
    }
  }

  return instances;
}

function _srDetectSakuraApproach(state) {
  if (!state) return [];
  const instances = [];

  for (let z = 0; z < state.size; z++) {
    for (let x = 0; x < state.size; x++) {
      const shrineTile = state.getTile(x, z);
      if (!shrineTile || shrineTile.building?.type !== 'shrine') continue;

      const distMap = new Map();
      const queue = [];
      _srForEachNeighbor(state, x, z, (nx, nz, nb) => {
        if (!isWalkableRoadTile(nb) || nb.level !== shrineTile.level) return;
        const nk = _srCellKey(nx, nz);
        if (!distMap.has(nk)) {
          const node = {
            x: nx,
            z: nz,
            level: nb.level,
            walkLevel: getRoadWalkLevel(nb),
            dist: 0,
          };
          distMap.set(nk, node);
          queue.push(node);
        }
      });

      if (queue.length === 0) continue;

      while (queue.length > 0) {
        const cur = queue.shift();
        if (cur.dist >= SAKURA_APPROACH_MAX_DEPTH) continue;
        const ct = state.getTile(cur.x, cur.z);
        _srForEachNeighbor(state, cur.x, cur.z, (nx, nz, nb) => {
          if (!canStepBetweenRoadTiles(ct, nb)) return;
          const nk = _srCellKey(nx, nz);
          if (!distMap.has(nk)) {
            const nextNode = {
              x: nx,
              z: nz,
              level: nb.level,
              walkLevel: getRoadWalkLevel(nb),
              dist: cur.dist + 1,
            };
            distMap.set(nk, nextNode);
            queue.push(nextNode);
          }
        });
      }

      const roadCells = [];
      const stairEdges = [];
      const edgeKeys = new Set();
      const sakuraMap = new Map();

      for (const node of distMap.values()) {
        roadCells.push({ x: node.x, z: node.z, level: node.level });
        const nKey = _srCellKey(node.x, node.z);

        _srForEachNeighbor(state, node.x, node.z, (nx, nz, nb) => {
          const nk = _srCellKey(nx, nz);
          const nbNode = distMap.get(nk);
          if (nbNode && Math.abs(node.walkLevel - nbNode.walkLevel) === 1) {
            const ek = nKey < nk ? `${nKey}|${nk}` : `${nk}|${nKey}`;
            if (!edgeKeys.has(ek)) {
              edgeKeys.add(ek);
              const hi = node.walkLevel > nbNode.walkLevel ? node : nbNode;
              const lo = node.walkLevel > nbNode.walkLevel ? nbNode : node;
              stairEdges.push({
                from: { x: hi.x, z: hi.z, level: hi.level },
                to: { x: lo.x, z: lo.z, level: lo.level },
              });
            }
          }
          if (nb.nature?.type === 'sakura' && !sakuraMap.has(nk)) {
            sakuraMap.set(nk, { x: nx, z: nz, level: nb.level });
          }
        });
      }

      if (stairEdges.length >= 1 && sakuraMap.size >= SAKURA_APPROACH_MIN_TREES) {
        const shrineCell = { x, z, level: shrineTile.level };
        const sakuraCells = [...sakuraMap.values()];
        instances.push({
          sceneId: 'sakura_approach',
          shrineCell,
          roadCells,
          stairEdges,
          sakuraCells,
          affectedCells: _srDedupeCells([shrineCell, ...roadCells, ...sakuraCells]),
        });
      }
    }
  }

  return instances;
}

function _srDetectHarborMarket(state) {
  if (!state) return [];
  const visited = new Set();
  const instances = [];

  for (let z = 0; z < state.size; z++) {
    for (let x = 0; x < state.size; x++) {
      const tile = state.getTile(x, z);
      if (!isWalkableRoadTile(tile)) continue;
      const startKey = _srCellKey(x, z);
      if (visited.has(startKey)) continue;

      const queue = [[x, z]];
      visited.add(startKey);
      const roadCells = [];
      const coastRoadMap = new Map();
      const waterMap = new Map();
      const houseMap = new Map();

      while (queue.length > 0) {
        const [cx, cz] = queue.shift();
        const ct = state.getTile(cx, cz);
        const cellObj = { x: cx, z: cz, level: ct.level };
        roadCells.push(cellObj);

        let isCoast = isTaikoBridge(ct);
        _srForEachNeighbor(state, cx, cz, (nx, nz, nb) => {
          if (canStepBetweenRoadTiles(ct, nb)) {
            const nk = _srCellKey(nx, nz);
            if (!visited.has(nk)) {
              visited.add(nk);
              queue.push([nx, nz]);
            }
          }
          if (_srIsOpenWaterTile(nb)) {
            isCoast = true;
            const wk = _srCellKey(nx, nz);
            if (!waterMap.has(wk)) {
              waterMap.set(wk, { x: nx, z: nz, level: nb.level });
            }
          }
          if (nb.building?.type === 'house' && nb.level === getRoadWalkLevel(ct)) {
            const hk = _srCellKey(nx, nz);
            if (!houseMap.has(hk)) {
              houseMap.set(hk, { x: nx, z: nz, level: nb.level });
            }
          }
        });

        if (isCoast) {
          coastRoadMap.set(_srCellKey(cx, cz), cellObj);
        }
      }

      if (coastRoadMap.size < HARBOR_MIN_COAST_ROADS || houseMap.size < HARBOR_MIN_HOUSES) {
        continue;
      }

      let hasCoastAdjacentHouse = false;
      for (const h of houseMap.values()) {
        _srForEachNeighbor(state, h.x, h.z, (nx, nz, nb) => {
          if (hasCoastAdjacentHouse) return;
          const nk = _srCellKey(nx, nz);
          if (coastRoadMap.has(nk) && getRoadWalkLevel(nb) === h.level) {
            hasCoastAdjacentHouse = true;
          }
        });
        if (hasCoastAdjacentHouse) break;
      }

      if (hasCoastAdjacentHouse) {
        const coastRoadCells = [...coastRoadMap.values()];
        const marketHouseCells = [...houseMap.values()];
        const waterCells = [...waterMap.values()];
        instances.push({
          sceneId: 'harbor_market',
          roadCells,
          coastRoadCells,
          marketHouseCells,
          waterCells,
          affectedCells: _srDedupeCells([...roadCells, ...coastRoadCells, ...marketHouseCells, ...waterCells]),
        });
      }
    }
  }

  return instances;
}

function _srDetectSnowOnsen(state) {
  if (!state) return [];
  const instances = [];

  for (let z = 0; z < state.size; z++) {
    for (let x = 0; x < state.size; x++) {
      const onsenTile = state.getTile(x, z);
      if (!onsenTile || onsenTile.building?.type !== 'onsen') continue;

      const roadCells = [];
      _srForEachNeighbor(state, x, z, (nx, nz, nb) => {
        if (isWalkableRoadTile(nb) && Math.abs(getRoadWalkLevel(nb) - onsenTile.level) <= 1) {
          roadCells.push({ x: nx, z: nz, level: nb.level });
        }
      });
      if (roadCells.length === 0) continue;

      const treeCells = [];
      for (let dz = -2; dz <= 2; dz++) {
        for (let dx = -2; dx <= 2; dx++) {
          if (dx === 0 && dz === 0) continue;
          const nx = x + dx;
          const nz = z + dz;
          const nb = state.getTile(nx, nz);
          if (nb && (nb.nature?.type === 'pine' || nb.nature?.type === 'maple')) {
            treeCells.push({ x: nx, z: nz, level: nb.level });
          }
        }
      }

      if (treeCells.length >= SNOW_ONSEN_MIN_TREES) {
        const onsenCell = { x, z, level: onsenTile.level };
        instances.push({
          sceneId: 'snow_onsen',
          onsenCell,
          roadCells,
          treeCells,
          affectedCells: _srDedupeCells([onsenCell, ...roadCells, ...treeCells]),
        });
      }
    }
  }

  return instances;
}

function _srDetectStarlightCape(state) {
  if (!state) return [];
  const instances = [];

  for (let z = 0; z < state.size; z++) {
    for (let x = 0; x < state.size; x++) {
      const lhTile = state.getTile(x, z);
      if (!lhTile || lhTile.building?.type !== 'lighthouse') continue;

      const roadCells = [];
      const floraCells = [];
      const waterCells = [];

      for (let dz = -2; dz <= 2; dz++) {
        for (let dx = -2; dx <= 2; dx++) {
          if (dx === 0 && dz === 0) continue;
          const nx = x + dx;
          const nz = z + dz;
          const nb = state.getTile(nx, nz);
          if (!nb) continue;
          if (isWalkableRoadTile(nb)) {
            roadCells.push({ x: nx, z: nz, level: nb.level });
          }
          if (nb.nature?.type === 'flowers' || nb.nature?.type === 'pine') {
            floraCells.push({ x: nx, z: nz, level: nb.level });
          }
          if (_srIsOpenWaterTile(nb)) {
            waterCells.push({ x: nx, z: nz, level: nb.level });
          }
        }
      }

      if (
        roadCells.length >= 1 &&
        floraCells.length >= CAPE_MIN_FLORA &&
        waterCells.length >= CAPE_MIN_WATER
      ) {
        const lighthouseCell = { x, z, level: lhTile.level };
        instances.push({
          sceneId: 'starlight_cape',
          lighthouseCell,
          roadCells,
          floraCells,
          waterCells,
          affectedCells: _srDedupeCells([lighthouseCell, ...roadCells, ...floraCells, ...waterCells]),
        });
      }
    }
  }

  return instances;
}

export const SCENE_RULES = [
  {
    id: 'summer_festival',
    title: '潮音夏日祭',
    icon: '🏮',
    vagueHint: '某个夏夜，海风里飘来苹果糖与蝉鸣的味道……',
    clearHint: '沿着石板路把几间町屋小店连成一排，夏日祭的摊位与烟火或许就会苏醒。',
    desc: '临路的町屋连成一条街时，红白幕布与纸灯笼挂满檐下，夜晚还会有海面烟花随风绽放。',
    postcardId: 'summer_festival',
    startToast: '🏮 夏日祭开始了',
    endToast: '🏮 祭典散场了',
    clueSpeaker: '烟火师阿夏',
    clueDialog: '沿着石板路把几间町屋小店连成一排，夏日祭的摊位与烟火就会苏醒。',
    detect: _srDetectSummerFestival,
  },
  {
    id: 'sakura_approach',
    title: '落樱石阶参道',
    icon: '🌸',
    vagueHint: '高处钟声起时，仿佛有一条淡粉色的溪流沿着山坡缓缓淌下……',
    clearHint: '听说在神社前的石阶小路旁种满樱花，起风时花瓣会顺着台阶一路流淌下来。',
    desc: '沿着山坡石阶铺开参道并栽满樱花，微风吹过时整条石阶会淌起落樱飞舞的花河。',
    postcardId: 'sakura_approach',
    startToast: '🌸 落樱参道悄然盛开',
    endToast: '🌸 参道花雨停歇了',
    clueSpeaker: '赏樱旅人',
    clueDialog: '听说高处的神社门前，只要沿着石阶小路种满樱花，起风时整条台阶都会淌起淡粉色的花河……',
    detect: _srDetectSakuraApproach,
  },
  {
    id: 'harbor_market',
    title: '潮音渔港早市',
    icon: '🐟',
    vagueHint: '清晨海风里，好像夹杂着海鸥鸣叫和木箱碰撞的清脆声响……',
    clearHint: '听说在靠海的石板路或水桥旁连起几间町屋，白天就会热闹地支起渔港早市。',
    desc: '临海道路或太鼓水桥旁聚起数间町屋时，清晨会支起蓝白鱼市篷与木渔箱，海鸥也在港湾上空盘旋。',
    postcardId: 'harbor_market',
    startToast: '🐟 渔港早市开张了',
    endToast: '🐟 渔港早市收摊了',
    clueSpeaker: '海港老渔夫',
    clueDialog: '清晨路过海边时听见海鸥叫个不停——要是在临海的小路旁多聚起几间町屋，早市的蓝白布棚和鲜鱼摊准会热闹起来。',
    detect: _srDetectHarborMarket,
  },
  {
    id: 'snow_onsen',
    title: '雪见汤烟',
    icon: '♨️',
    vagueHint: '山间松风深处，隐约飘来带着木香与竹叶气味的温热白雾……',
    clearHint: '在温泉旅馆周围种上几棵海松或红枫、再通上小路，下雪时能看见最治愈的雪见汤烟。',
    desc: '温泉旅馆被海松或红枫环抱并通上石板小路时，竹篱暖灯亮起、汤雾更丰盈，雪天更显温润治愈。',
    postcardId: 'snow_onsen',
    startToast: '♨️ 雪见汤烟悄然升起',
    endToast: '♨️ 汤烟渐渐散去了',
    clueSpeaker: '踏雪旅人',
    clueDialog: '这岛上的温泉若是被海松或红枫环抱、门前再通一条小路，围篱暖灯就会悄悄亮起——赶上下雪天，整座汤池都像画里一样。',
    detect: _srDetectSnowOnsen,
  },
  {
    id: 'starlight_cape',
    title: '萤火海岬',
    icon: '✨',
    vagueHint: '夜里灯塔照过的海角草丛间，偶尔会浮起像星屑一样的微光……',
    clearHint: '给海边灯塔旁铺上观景小路，再种些野花灌木或海松，入夜后海岬就会迎回萤火与星芒。',
    desc: '海边灯塔周边铺开观景步道并点缀野花或海松时，黄昏与夜晚海角浮起萤火，海面亦映出温柔星芒。',
    postcardId: 'starlight_cape',
    startToast: '✨ 萤火海岬苏醒了',
    endToast: '✨ 海岬的微光归于宁静',
    clueSpeaker: '观星青年',
    clueDialog: '听说只要海边灯塔旁有条能散步的小路，再添几丛野花或海松守着海岸，天黑后萤火就会绕着海角飞起来，连海面也会跟着闪星光呢。',
    detect: _srDetectStarlightCape,
  },
];

/**
 * 判断指定场景规则在当前存档下是否已解锁
 */
export function isSceneMechanicUnlocked(state, sceneId, opts = {}) {
  if (opts?.ignoreLock) return true;
  if (isDemoEdition()) return false;
  if (state?.scenesUnlocked || state?.prefs?.freeBuild || state?.finaleShown) return true;
  if (sceneId === 'summer_festival' && state?.heardWishes?.has?.('wish_summer_festival')) return true;
  return false;
}

/**
 * 评估所有已解锁的场景规则，返回 Map<sceneId, SceneInstance[]>
 */
export function evaluateScenes(state, opts = {}) {
  const active = new Map();
  if (!state) return active;
  for (const rule of SCENE_RULES) {
    if (!isSceneMechanicUnlocked(state, rule.id, opts)) continue;
    const instances = rule.detect(state);
    if (Array.isArray(instances) && instances.length > 0) {
      active.set(rule.id, instances);
    }
  }
  return active;
}

function _srCollectInstanceCells(instances) {
  const cellMap = new Map();
  for (const inst of instances || []) {
    const rawCells = [];
    if (Array.isArray(inst.affectedCells)) rawCells.push(...inst.affectedCells);
    if (Array.isArray(inst.roadCells)) rawCells.push(...inst.roadCells);
    if (Array.isArray(inst.stallCells)) rawCells.push(...inst.stallCells);
    if (Array.isArray(inst.sakuraCells)) rawCells.push(...inst.sakuraCells);
    if (inst.shrineCell) rawCells.push(inst.shrineCell);
    if (Array.isArray(inst.coastRoadCells)) rawCells.push(...inst.coastRoadCells);
    if (Array.isArray(inst.marketHouseCells)) rawCells.push(...inst.marketHouseCells);
    if (Array.isArray(inst.waterCells)) rawCells.push(...inst.waterCells);
    if (inst.onsenCell) rawCells.push(inst.onsenCell);
    if (Array.isArray(inst.treeCells)) rawCells.push(...inst.treeCells);
    if (inst.lighthouseCell) rawCells.push(inst.lighthouseCell);
    if (Array.isArray(inst.floraCells)) rawCells.push(...inst.floraCells);

    for (const c of rawCells) {
      const [x, z] = _srExtractXY(c);
      const key = _srCellKey(x, z);
      if (!cellMap.has(key)) cellMap.set(key, [x, z]);
    }
  }
  return cellMap;
}

/**
 * 对比前后两次场景评估结果，计算新开始/结束的场景 ID 与受影响脏格坐标
 */
export function diffActiveScenes(prevMap, nextMap) {
  const started = [];
  const ended = [];
  const dirtyMap = new Map();
  const sceneIds = new Set([
    ...(prevMap ? prevMap.keys() : []),
    ...(nextMap ? nextMap.keys() : []),
  ]);

  for (const sceneId of sceneIds) {
    const prevList = prevMap?.get?.(sceneId) || [];
    const nextList = nextMap?.get?.(sceneId) || [];
    if (nextList.length > prevList.length) {
      started.push(sceneId);
    } else if (nextList.length < prevList.length) {
      ended.push(sceneId);
    }

    const prevCells = _srCollectInstanceCells(prevList);
    const nextCells = _srCollectInstanceCells(nextList);
    for (const [key, coord] of prevCells) {
      if (!nextCells.has(key) && !dirtyMap.has(key)) {
        dirtyMap.set(key, coord);
      }
    }
    for (const [key, coord] of nextCells) {
      if (!prevCells.has(key) && !dirtyMap.has(key)) {
        dirtyMap.set(key, coord);
      }
    }
  }

  return {
    started,
    ended,
    dirtyCells: [...dirtyMap.values()],
  };
}

/**
 * 获取线索库中某条场景的展示阶段（优先级：realized > heard > vague）
 */
export function getClueStage(state, sceneId) {
  if (state?.discoveredScenes?.has?.(sceneId)) return 'realized';
  if (state?.heardSceneHints?.has?.(sceneId)) return 'heard';
  return 'vague';
}

/**
 * 从当前激活的场景映射构建供渲染与游客逻辑查询的快捷格集合
 */
export function buildSceneContext(activeScenes) {
  const festivalStalls = new Set();
  const festivalRoads = new Set();
  const sakuraApproachRoads = new Set();
  const sakuraApproachTrees = new Set();
  const harborStalls = new Set();
  const harborCoastRoads = new Set();
  const snowOnsenCells = new Set();
  const snowOnsenRoads = new Set();
  const starlightCapeRoads = new Set();
  const starlightCapeFlora = new Set();

  if (!activeScenes || typeof activeScenes.get !== 'function') {
    return {
      festivalStalls,
      festivalRoads,
      sakuraApproachRoads,
      sakuraApproachTrees,
      harborStalls,
      harborCoastRoads,
      snowOnsenCells,
      snowOnsenRoads,
      starlightCapeRoads,
      starlightCapeFlora,
    };
  }

  for (const inst of activeScenes.get('summer_festival') || []) {
    for (const c of inst.stallCells || []) {
      const [x, z] = _srExtractXY(c);
      festivalStalls.add(_srCellKey(x, z));
    }
    for (const c of inst.roadCells || []) {
      const [x, z] = _srExtractXY(c);
      festivalRoads.add(_srCellKey(x, z));
    }
  }

  for (const inst of activeScenes.get('sakura_approach') || []) {
    for (const c of inst.roadCells || []) {
      const [x, z] = _srExtractXY(c);
      sakuraApproachRoads.add(_srCellKey(x, z));
    }
    for (const c of inst.sakuraCells || []) {
      const [x, z] = _srExtractXY(c);
      sakuraApproachTrees.add(_srCellKey(x, z));
    }
  }

  for (const inst of activeScenes.get('harbor_market') || []) {
    for (const c of inst.marketHouseCells || []) {
      const [x, z] = _srExtractXY(c);
      harborStalls.add(_srCellKey(x, z));
    }
    for (const c of inst.coastRoadCells || []) {
      const [x, z] = _srExtractXY(c);
      harborCoastRoads.add(_srCellKey(x, z));
    }
  }

  for (const inst of activeScenes.get('snow_onsen') || []) {
    if (inst.onsenCell) {
      const [x, z] = _srExtractXY(inst.onsenCell);
      snowOnsenCells.add(_srCellKey(x, z));
    }
    for (const c of inst.roadCells || []) {
      const [x, z] = _srExtractXY(c);
      snowOnsenRoads.add(_srCellKey(x, z));
    }
  }

  for (const inst of activeScenes.get('starlight_cape') || []) {
    for (const c of inst.roadCells || []) {
      const [x, z] = _srExtractXY(c);
      starlightCapeRoads.add(_srCellKey(x, z));
    }
    for (const c of inst.floraCells || []) {
      const [x, z] = _srExtractXY(c);
      starlightCapeFlora.add(_srCellKey(x, z));
    }
  }

  return {
    festivalStalls,
    festivalRoads,
    sakuraApproachRoads,
    sakuraApproachTrees,
    harborStalls,
    harborCoastRoads,
    snowOnsenCells,
    snowOnsenRoads,
    starlightCapeRoads,
    starlightCapeFlora,
  };
}
