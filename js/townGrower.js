/**
 * P2：性格化「一键生长主题电车岛」规划器
 * 借鉴 littlecity.io 的 townmaker/（每座岛有鲜明性格，不堆大杂烩）+ welcome 生长演播思路
 */

import {
  GRID_SIZE,
  HALF_GRID,
  DIR_N,
  DIR_E,
  DIR_S,
  DIR_W,
} from './constants.js';
import {
  isInsideBottle,
  PORTAL_WEST,
  PORTAL_EAST,
} from './railGraph.js';

export const TOWN_CHARACTERS = [
  {
    id: 'sakura_bay',
    icon: '🌸',
    name: '樱花海湾线',
    desc: '碧海宽湾、海上长栈桥与落樱叮当道口，柔和粉樱町屋沿海岸排开',
    timeMode: 'day',
    weatherMode: 'sakura',
    palettes: ['sakura', 'wood', 'matcha'],
    floraPool: ['sakura', 'sakura', 'flowers'],
  },
  {
    id: 'onsen_valley',
    icon: '♨️',
    name: '山谷温泉铁道',
    desc: '苍翠山丘与穿山红砖隧道，山腰汤烟袅袅搭配高坡朱红鸟居',
    timeMode: 'sunset',
    weatherMode: 'sakura',
    palettes: ['wood', 'vermilion', 'slate'],
    floraPool: ['maple', 'sakura', 'pine'],
  },
  {
    id: 'lighthouse_harbor',
    icon: '🗼',
    name: '灯塔渔港环线',
    desc: '礁石海角红白灯塔、双站台分岔支线、二层渔港商店街与太鼓桥',
    timeMode: 'day',
    weatherMode: 'clear',
    palettes: ['slate', 'wood', 'vermilion'],
    floraPool: ['pine', 'flowers', 'sakura'],
  },
  {
    id: 'starry_grand',
    icon: '✨',
    name: '云端繁华电车镇',
    desc: '山海层叠、栈桥隧道双双兼备，星夜灯火夜市与山巅神社尽收瓶中',
    timeMode: 'night',
    weatherMode: 'sakura',
    palettes: ['slate', 'sakura', 'vermilion', 'matcha'],
    floraPool: ['sakura', 'maple', 'pine', 'flowers'],
  },
];

function _tgMulberry32(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function _tgPick(arr, rng) {
  return arr[Math.floor(rng() * arr.length) % arr.length];
}

function _tgIdx(gx, gz) {
  return gz * GRID_SIZE + gx;
}

function _tgInGrid(gx, gz) {
  return gx >= 0 && gx < GRID_SIZE && gz >= 0 && gz < GRID_SIZE;
}

function _tgBlankTiles() {
  return Array.from({ length: GRID_SIZE * GRID_SIZE }, () => ({
    level: 0,
    trackMask: 0,
    switchIdx: 0,
    road: false,
    building: null,
    nature: null,
  }));
}

function _tgConnect(tiles, ax, az, bx, bz) {
  if (!_tgInGrid(ax, az) || !_tgInGrid(bx, bz)) return;
  const dx = bx - ax;
  const dz = bz - az;
  if (Math.abs(dx) + Math.abs(dz) !== 1) return;
  const ta = tiles[_tgIdx(ax, az)];
  const tb = tiles[_tgIdx(bx, bz)];
  if (dx === 1) {
    ta.trackMask |= DIR_E;
    tb.trackMask |= DIR_W;
  } else if (dx === -1) {
    ta.trackMask |= DIR_W;
    tb.trackMask |= DIR_E;
  } else if (dz === 1) {
    ta.trackMask |= DIR_S;
    tb.trackMask |= DIR_N;
  } else if (dz === -1) {
    ta.trackMask |= DIR_N;
    tb.trackMask |= DIR_S;
  }
}

function _tgConnectRoute(tiles, pts) {
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    let cx = ax;
    let cz = az;
    while (cx !== bx) {
      const nx = cx + (bx > cx ? 1 : -1);
      _tgConnect(tiles, cx, cz, nx, cz);
      cx = nx;
    }
    while (cz !== bz) {
      const nz = cz + (bz > cz ? 1 : -1);
      _tgConnect(tiles, cx, cz, cx, nz);
      cz = nz;
    }
  }
}

function _tgBuildSakuraBay(tiles, charDef, rng) {
  // 18×18 宽阔碧海湾 + 优雅弧形海岛 + 南海面超长栈桥 + 樱前道口
  for (let z = 3; z <= 13; z++) {
    for (let x = 2; x <= 15; x++) {
      if (!isInsideBottle(x, z)) continue;
      const d = Math.hypot(x - 8.5, z - 6.8);
      if (d <= 5.6 && z <= 9) tiles[_tgIdx(x, z)].level = 1;
    }
  }
  // 东北小樱花坡
  for (const [hx, hz] of [[11, 4], [12, 4], [12, 3], [13, 4], [10, 3], [11, 5]]) {
    if (isInsideBottle(hx, hz)) tiles[_tgIdx(hx, hz)].level = 2;
  }
  tiles[_tgIdx(12, 3)].level = 3;
  // 西南浅滩灯塔小屿
  tiles[_tgIdx(3, 12)].level = 1;
  tiles[_tgIdx(4, 12)].level = 1;

  // 穿球主线：西门 (0,8) -> 道口 -> 海上栈桥 (z=10/11, x=4..13) -> 东门 (17,8)
  const bridgeZ = rng() > 0.5 ? 10 : 11;
  const route = [
    [PORTAL_WEST.gx, PORTAL_WEST.gz], [4, 8], [4, bridgeZ], [13, bridgeZ], [13, 8], [PORTAL_EAST.gx, PORTAL_EAST.gz],
  ];
  _tgConnectRoute(tiles, route);
  tiles[_tgIdx(PORTAL_WEST.gx, PORTAL_WEST.gz)].trackMask |= DIR_W;
  tiles[_tgIdx(PORTAL_EAST.gx, PORTAL_EAST.gz)].trackMask |= DIR_E;

  // 石板漫步街 + 樱前十字道口
  for (const [rx, rz] of [[3, 9], [4, 9], [5, 9], [5, 8], [6, 8], [7, 8], [8, 8], [9, 8], [10, 8], [8, 7], [9, 7], [11, 6]]) {
    if (isInsideBottle(rx, rz)) tiles[_tgIdx(rx, rz)].road = true;
  }

  tiles[_tgIdx(4, 7)].building = { type: 'station', color: _tgPick(charDef.palettes, rng), floors: 1, variant: 0 };
  tiles[_tgIdx(14, 7)].building = { type: 'station', color: _tgPick(charDef.palettes, rng), floors: 1, variant: 1 };

  for (const [mx, mz, fl] of [[6, 7, 2], [7, 6, 1], [8, 6, 2], [6, 9, 1], [9, 9, 1], [11, 7, 2]]) {
    tiles[_tgIdx(mx, mz)].building = {
      type: 'house',
      color: _tgPick(charDef.palettes, rng),
      floors: fl,
      variant: (mx + mz) % 3,
    };
  }
  tiles[_tgIdx(12, 3)].building = { type: 'shrine', color: 'vermilion', floors: 1, variant: 0 };
  tiles[_tgIdx(3, 12)].building = { type: 'lighthouse', color: 'vermilion', floors: 1, variant: 0 };

  const floraCoords = [[3, 6], [4, 5], [5, 5], [6, 4], [8, 4], [10, 4], [13, 5], [14, 9], [11, 9], [4, 12]];
  for (const [fx, fz] of floraCoords) {
    const t = tiles[_tgIdx(fx, fz)];
    if (isInsideBottle(fx, fz) && t.level > 0 && !t.trackMask && !t.building && !t.road) {
      t.nature = { type: _tgPick(charDef.floraPool, rng), seed: fx * 37 + fz * 19 };
    }
  }
}

function _tgBuildOnsenValley(tiles, charDef, rng) {
  // 18×18 溪谷地形 + 南北山峦 + 隧道山脊与山顶神社立体叠建 + 露天汤泉
  for (let z = 1; z <= 16; z++) {
    for (let x = 1; x <= 16; x++) {
      if (!isInsideBottle(x, z)) continue;
      const t = tiles[_tgIdx(x, z)];
      const distStream = Math.abs(z - (9.6 + Math.sin(x * 0.38) * 1.4));
      if (distStream < 1.25) {
        t.level = 0;
      } else if (z <= 5 || (z >= 13 && x >= 5 && x <= 12)) {
        t.level = (z <= 3 || x === 8 || x === 9) ? 3 : 2;
      } else {
        t.level = 1;
      }
    }
  }
  // 隧道山脊直轨段：在 z=4, x=5..12 为 level>=2 山坡，直线穿山而出红砖隧道！
  for (let x = 5; x <= 12; x++) {
    tiles[_tgIdx(x, 4)].level = 2;
  }
  tiles[_tgIdx(8, 4)].level = 2;
  tiles[_tgIdx(9, 3)].level = 3;

  const route = [[PORTAL_WEST.gx, PORTAL_WEST.gz], [3, 8], [3, 4], [14, 4], [14, 8], [PORTAL_EAST.gx, PORTAL_EAST.gz]];
  _tgConnectRoute(tiles, route);
  tiles[_tgIdx(PORTAL_WEST.gx, PORTAL_WEST.gz)].trackMask |= DIR_W;
  tiles[_tgIdx(PORTAL_EAST.gx, PORTAL_EAST.gz)].trackMask |= DIR_E;

  // 石板路跨溪朱红太鼓桥 + 爬上高坡神社石阶
  for (const [rx, rz] of [[5, 6], [6, 6], [7, 6], [8, 6], [9, 6], [10, 6], [8, 7], [8, 8], [8, 9], [8, 10], [8, 11], [10, 5], [9, 4]]) {
    if (isInsideBottle(rx, rz)) tiles[_tgIdx(rx, rz)].road = true;
  }

  tiles[_tgIdx(4, 6)].building = { type: 'station', color: _tgPick(charDef.palettes, rng), floors: 1, variant: 0 };
  tiles[_tgIdx(12, 6)].building = { type: 'onsen', color: 'wood', floors: 1, variant: 0 };
  tiles[_tgIdx(5, 7)].building = { type: 'onsen', color: 'wood', floors: 1, variant: 1 };
  // 山体隧道上方直接叠建高坡神社（展示立体叠建！）
  tiles[_tgIdx(8, 4)].building = { type: 'shrine', color: 'vermilion', floors: 1, variant: 0 };

  for (const [mx, mz, fl] of [[6, 7, 2], [9, 7, 1], [10, 7, 2], [6, 12, 1], [11, 12, 2]]) {
    tiles[_tgIdx(mx, mz)].building = {
      type: 'house',
      color: _tgPick(charDef.palettes, rng),
      floors: fl,
      variant: (mx + mz) % 3,
    };
  }

  const floraCoords = [[5, 3], [6, 4], [10, 3], [11, 4], [13, 5], [4, 7], [11, 8], [13, 6], [5, 13], [9, 13]];
  for (const [fx, fz] of floraCoords) {
    const t = tiles[_tgIdx(fx, fz)];
    if (isInsideBottle(fx, fz) && t.level > 0 && !t.building && !t.road) {
      t.nature = { type: _tgPick(charDef.floraPool, rng), seed: fx * 37 + fz * 19 };
    }
  }
}

function _tgBuildLighthouseHarbor(tiles, charDef, rng) {
  // 18×18 东西港与南岸渔港 + 分岔支线 + 二层渔港商业街 + 海角双灯塔景观
  for (let z = 3; z <= 13; z++) {
    for (let x = 2; x <= 15; x++) {
      if (!isInsideBottle(x, z)) continue;
      if (Math.hypot(x - 8.5, z - 6.8) <= 5.2 && !(z >= 9 && x >= 5 && x <= 11)) {
        tiles[_tgIdx(x, z)].level = 1;
      }
    }
  }
  tiles[_tgIdx(2, 12)].level = 1;
  tiles[_tgIdx(3, 12)].level = 1;
  tiles[_tgIdx(14, 12)].level = 1;
  tiles[_tgIdx(13, 12)].level = 1;
  tiles[_tgIdx(8, 3)].level = 2;
  tiles[_tgIdx(9, 3)].level = 2;

  // 主干线 + 分岔北线 (形成真实三岔道岔)
  _tgConnectRoute(tiles, [[PORTAL_WEST.gx, PORTAL_WEST.gz], [5, 8], [5, 11], [12, 11], [12, 8], [PORTAL_EAST.gx, PORTAL_EAST.gz]]);
  _tgConnectRoute(tiles, [[5, 8], [5, 5], [12, 5], [12, 8]]);
  tiles[_tgIdx(PORTAL_WEST.gx, PORTAL_WEST.gz)].trackMask |= DIR_W;
  tiles[_tgIdx(PORTAL_EAST.gx, PORTAL_EAST.gz)].trackMask |= DIR_E;

  // 港湾栈桥红桥通路
  for (const [rx, rz] of [[6, 8], [7, 8], [8, 8], [9, 8], [10, 8], [8, 9], [8, 10], [8, 11], [8, 12], [9, 6]]) {
    if (isInsideBottle(rx, rz)) tiles[_tgIdx(rx, rz)].road = true;
  }

  tiles[_tgIdx(4, 7)].building = { type: 'station', color: 'slate', floors: 1, variant: 0 };
  tiles[_tgIdx(13, 7)].building = { type: 'station', color: 'wood', floors: 1, variant: 1 };
  tiles[_tgIdx(2, 12)].building = { type: 'lighthouse', color: 'vermilion', floors: 1, variant: 0 };
  tiles[_tgIdx(14, 12)].building = { type: 'lighthouse', color: 'vermilion', floors: 1, variant: 0 };

  for (const [mx, mz, fl] of [[6, 7, 2], [7, 7, 2], [10, 7, 2], [6, 9, 1], [10, 9, 1], [11, 6, 2]]) {
    tiles[_tgIdx(mx, mz)].building = {
      type: 'house',
      color: _tgPick(charDef.palettes, rng),
      floors: fl,
      variant: (mx + mz) % 3,
    };
  }

  for (const [fx, fz] of [[6, 4], [8, 3], [9, 3], [10, 4], [3, 12], [13, 5], [4, 9]]) {
    const t = tiles[_tgIdx(fx, fz)];
    if (isInsideBottle(fx, fz) && t.level > 0 && !t.trackMask && !t.building && !t.road) {
      t.nature = { type: _tgPick(charDef.floraPool, rng), seed: fx * 37 + fz * 19 };
    }
  }
}

function _tgBuildStarryGrand(tiles, charDef, rng) {
  // 18×18 全地形旗舰岛：西海湾灯塔 + 南栈桥 + 东北山丘隧道神社立体叠建 + 双线分岔 + 二层不夜町屋街 + 温泉
  for (let z = 2; z <= 14; z++) {
    for (let x = 2; x <= 15; x++) {
      if (!isInsideBottle(x, z)) continue;
      if (Math.hypot(x - 8.5, z - 8.0) <= 6.2) {
        tiles[_tgIdx(x, z)].level = 1;
      }
    }
  }
  for (let z = 11; z <= 14; z++) {
    for (let x = 6; x <= 10; x++) {
      tiles[_tgIdx(x, z)].level = 0;
    }
  }
  for (const [hx, hz] of [
    [9, 3], [10, 3], [11, 3], [12, 3], [13, 3],
    [9, 4], [10, 4], [11, 4], [12, 4], [13, 4],
  ]) {
    tiles[_tgIdx(hx, hz)].level = 2;
  }
  tiles[_tgIdx(11, 3)].level = 3;
  tiles[_tgIdx(3, 12)].level = 1;
  tiles[_tgIdx(2, 12)].level = 1;

  // 主干 + 分岔山海双环 (穿过 (10,4)-(12,4) 隧道!)
  _tgConnectRoute(tiles, [[PORTAL_WEST.gx, PORTAL_WEST.gz], [5, 8], [5, 12], [12, 12], [12, 8], [PORTAL_EAST.gx, PORTAL_EAST.gz]]);
  _tgConnectRoute(tiles, [[5, 8], [5, 4], [13, 4], [13, 8], [12, 8]]);
  tiles[_tgIdx(PORTAL_WEST.gx, PORTAL_WEST.gz)].trackMask |= DIR_W;
  tiles[_tgIdx(PORTAL_EAST.gx, PORTAL_EAST.gz)].trackMask |= DIR_E;

  for (const [rx, rz] of [[6, 8], [7, 8], [8, 8], [9, 8], [10, 8], [8, 7], [9, 7], [9, 5], [10, 5], [8, 9], [9, 9]]) {
    if (isInsideBottle(rx, rz)) tiles[_tgIdx(rx, rz)].road = true;
  }

  tiles[_tgIdx(4, 7)].building = { type: 'station', color: 'slate', floors: 1, variant: 0 };
  tiles[_tgIdx(14, 7)].building = { type: 'station', color: 'vermilion', floors: 1, variant: 1 };
  tiles[_tgIdx(2, 12)].building = { type: 'lighthouse', color: 'vermilion', floors: 1, variant: 0 };
  // 山体隧道上方叠建神社与樱花树，直观展示三维立体感
  tiles[_tgIdx(11, 4)].building = { type: 'shrine', color: 'vermilion', floors: 1, variant: 0 };
  tiles[_tgIdx(10, 9)].building = { type: 'onsen', color: 'wood', floors: 1, variant: 0 };

  for (const [mx, mz, fl] of [[6, 7, 2], [6, 9, 2], [7, 6, 1], [7, 10, 2], [8, 10, 1], [10, 7, 2], [11, 9, 1]]) {
    tiles[_tgIdx(mx, mz)].building = {
      type: 'house',
      color: _tgPick(charDef.palettes, rng),
      floors: fl,
      variant: (mx + mz) % 3,
    };
  }

  const floraCoords = [[4, 5], [6, 5], [9, 3], [10, 3], [10, 4], [12, 4], [13, 9], [4, 9], [4, 10], [6, 10]];
  for (const [fx, fz] of floraCoords) {
    const t = tiles[_tgIdx(fx, fz)];
    if (isInsideBottle(fx, fz) && t.level > 0 && !t.building && !t.road && (!t.trackMask || t.level >= 2)) {
      t.nature = { type: _tgPick(charDef.floraPool, rng), seed: fx * 37 + fz * 19 };
    }
  }
}

export function planThemedTown(characterId = 'random', seed = Date.now()) {
  const rng = _tgMulberry32(seed);
  const charDef = characterId === 'random'
    ? _tgPick(TOWN_CHARACTERS, rng)
    : (TOWN_CHARACTERS.find(c => c.id === characterId) || TOWN_CHARACTERS[0]);

  const tiles = _tgBlankTiles();
  if (charDef.id === 'sakura_bay') _tgBuildSakuraBay(tiles, charDef, rng);
  else if (charDef.id === 'onsen_valley') _tgBuildOnsenValley(tiles, charDef, rng);
  else if (charDef.id === 'lighthouse_harbor') _tgBuildLighthouseHarbor(tiles, charDef, rng);
  else _tgBuildStarryGrand(tiles, charDef, rng);

  // 生成“地形 -> 铁轨（从西向东铺进）-> 小路 -> 建筑 -> 植物”的自然生长工序列表
  const steps = [];
  const centerDist = (x, z) => Math.hypot(x - HALF_GRID, z - HALF_GRID);

  // 1. 地形由内而外层层隆起
  const landCoords = [];
  for (let z = 0; z < GRID_SIZE; z++) {
    for (let x = 0; x < GRID_SIZE; x++) {
      const lv = tiles[_tgIdx(x, z)].level;
      if (lv > 0) landCoords.push({ x, z, lv, d: centerDist(x, z) });
    }
  }
  landCoords.sort((a, b) => a.lv - b.lv || a.d - b.d);
  for (const item of landCoords) {
    steps.push({
      phase: 'terrain',
      gx: item.x,
      gz: item.z,
      patch: { level: item.lv },
    });
  }

  // 2. 铁轨从左球门逐格生长向右球门
  const railCoords = [];
  for (let x = 0; x < GRID_SIZE; x++) {
    for (let z = 0; z < GRID_SIZE; z++) {
      const mask = tiles[_tgIdx(x, z)].trackMask;
      if (mask > 0) railCoords.push({ x, z, mask });
    }
  }
  for (const r of railCoords) {
    steps.push({
      phase: 'rail',
      gx: r.x,
      gz: r.z,
      patch: { trackMask: r.mask },
    });
  }

  // 3. 石板路与红桥
  for (let z = 0; z < GRID_SIZE; z++) {
    for (let x = 0; x < GRID_SIZE; x++) {
      if (tiles[_tgIdx(x, z)].road) {
        steps.push({
          phase: 'road',
          gx: x,
          gz: z,
          patch: { road: true },
        });
      }
    }
  }

  // 4. 建筑（车站 -> 町屋 -> 地标温泉/神社/灯塔）
  const bOrder = { station: 0, house: 1, onsen: 2, shrine: 3, lighthouse: 4 };
  const bItems = [];
  for (let z = 0; z < GRID_SIZE; z++) {
    for (let x = 0; x < GRID_SIZE; x++) {
      const b = tiles[_tgIdx(x, z)].building;
      if (b) bItems.push({ x, z, b: { ...b }, ord: bOrder[b.type] ?? 5 });
    }
  }
  bItems.sort((a, b) => a.ord - b.ord || a.x - b.x);
  for (const bi of bItems) {
    steps.push({
      phase: 'building',
      gx: bi.x,
      gz: bi.z,
      patch: { building: bi.b },
    });
  }

  // 5. 植物点缀
  for (let z = 0; z < GRID_SIZE; z++) {
    for (let x = 0; x < GRID_SIZE; x++) {
      const n = tiles[_tgIdx(x, z)].nature;
      if (n) {
        steps.push({
          phase: 'nature',
          gx: x,
          gz: z,
          patch: { nature: { ...n } },
        });
      }
    }
  }

  return {
    character: charDef,
    seed,
    steps,
    finalTiles: tiles,
  };
}
