/**
 * P2：性格化「一键生长主题电车岛」规划器
 * 借鉴 littlecity.io 的 townmaker/（每座岛有鲜明性格，不堆大杂烩）+ welcome 生长演播思路
 */

import {
  GRID_SIZE,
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
  // 宽阔碧海湾 + 优雅弧形海岛 + 南海面超长栈桥 + 樱前道口
  for (let z = 2; z <= 9; z++) {
    for (let x = 2; x <= 11; x++) {
      if (!isInsideBottle(x, z)) continue;
      const d = Math.hypot(x - 6.5, z - 5.2);
      if (d <= 4.35 && z <= 7) tiles[_tgIdx(x, z)].level = 1;
    }
  }
  // 东北小樱花坡
  for (const [hx, hz] of [[8, 3], [9, 3], [9, 2], [10, 3], [7, 2]]) {
    if (isInsideBottle(hx, hz)) tiles[_tgIdx(hx, hz)].level = 2;
  }
  tiles[_tgIdx(9, 2)].level = 3;
  // 西南浅滩灯塔小屿
  tiles[_tgIdx(2, 9)].level = 1;

  // 穿球主线：西门 -> 道口 -> 海上栈桥 (z=8, x=4..9) -> 东门
  const bridgeZ = rng() > 0.5 ? 8 : 9;
  const route = [
    [0, 6], [3, 6], [3, bridgeZ], [9, bridgeZ], [9, 6], [13, 6],
  ];
  _tgConnectRoute(tiles, route);
  tiles[_tgIdx(PORTAL_WEST.gx, PORTAL_WEST.gz)].trackMask |= DIR_W;
  tiles[_tgIdx(PORTAL_EAST.gx, PORTAL_EAST.gz)].trackMask |= DIR_E;

  // 石板漫步街 + 樱前十字道口 (3,7 处若 bridgeZ>=8 则跨过 (3,7) 或 (9,7))
  for (const [rx, rz] of [[2, 7], [3, 7], [4, 7], [4, 6], [5, 6], [6, 6], [7, 6], [8, 6], [6, 5], [7, 5], [8, 4]]) {
    if (isInsideBottle(rx, rz)) tiles[_tgIdx(rx, rz)].road = true;
  }

  tiles[_tgIdx(3, 5)].building = { type: 'station', color: _tgPick(charDef.palettes, rng), floors: 1, variant: 0 };
  tiles[_tgIdx(10, 5)].building = { type: 'station', color: _tgPick(charDef.palettes, rng), floors: 1, variant: 1 };

  for (const [mx, mz, fl] of [[5, 5, 2], [6, 4, 1], [7, 4, 2], [5, 7, 1], [7, 7, 1]]) {
    tiles[_tgIdx(mx, mz)].building = {
      type: 'house',
      color: _tgPick(charDef.palettes, rng),
      floors: fl,
      variant: (mx + mz) % 3,
    };
  }
  tiles[_tgIdx(9, 2)].building = { type: 'shrine', color: 'vermilion', floors: 1, variant: 0 };
  tiles[_tgIdx(2, 9)].building = { type: 'lighthouse', color: 'vermilion', floors: 1, variant: 0 };

  const floraCoords = [[2, 5], [3, 4], [4, 4], [5, 3], [6, 3], [8, 3], [10, 4], [10, 7], [8, 7]];
  for (const [fx, fz] of floraCoords) {
    const t = tiles[_tgIdx(fx, fz)];
    if (isInsideBottle(fx, fz) && t.level > 0 && !t.trackMask && !t.building && !t.road) {
      t.nature = { type: _tgPick(charDef.floraPool, rng), seed: fx * 37 + fz * 19 };
    }
  }
}

function _tgBuildOnsenValley(tiles, charDef, rng) {
  // 溪谷地形 + 南北山峦 + 两段山丘隧道 + 山间露天汤泉 + 高坡鸟居
  for (let z = 1; z <= 11; z++) {
    for (let x = 1; x <= 12; x++) {
      if (!isInsideBottle(x, z)) continue;
      const t = tiles[_tgIdx(x, z)];
      const distStream = Math.abs(z - (7.6 + Math.sin(x * 0.5) * 1.1));
      if (distStream < 1.1) {
        t.level = 0;
      } else if (z <= 4 || (z >= 10 && x >= 4 && x <= 9)) {
        t.level = (z <= 2 || x === 6 || x === 7) ? 3 : 2;
      } else {
        t.level = 1;
      }
    }
  }
  // 隧道山脊直轨段：在 z=3, x=4..9 为 level>=2 山坡，直线穿山而出两个红砖隧道！
  for (let x = 4; x <= 9; x++) {
    tiles[_tgIdx(x, 3)].level = 2;
  }
  tiles[_tgIdx(6, 2)].level = 3;

  const route = [[0, 6], [2, 6], [2, 3], [11, 3], [11, 6], [13, 6]];
  _tgConnectRoute(tiles, route);
  tiles[_tgIdx(PORTAL_WEST.gx, PORTAL_WEST.gz)].trackMask |= DIR_W;
  tiles[_tgIdx(PORTAL_EAST.gx, PORTAL_EAST.gz)].trackMask |= DIR_E;

  // 石板路跨溪朱红太鼓桥 + 爬上高坡神社石阶
  for (const [rx, rz] of [[4, 5], [5, 5], [6, 5], [7, 5], [8, 5], [6, 6], [6, 7], [6, 8], [6, 9], [8, 4], [7, 2]]) {
    if (isInsideBottle(rx, rz)) tiles[_tgIdx(rx, rz)].road = true;
  }

  tiles[_tgIdx(3, 4)].building = { type: 'station', color: _tgPick(charDef.palettes, rng), floors: 1, variant: 0 };
  tiles[_tgIdx(9, 4)].building = { type: 'onsen', color: 'wood', floors: 1, variant: 0 };
  tiles[_tgIdx(4, 6)].building = { type: 'onsen', color: 'wood', floors: 1, variant: 1 };
  tiles[_tgIdx(6, 2)].building = { type: 'shrine', color: 'vermilion', floors: 1, variant: 0 };

  for (const [mx, mz, fl] of [[5, 6, 2], [7, 6, 1], [8, 6, 2], [5, 9, 1]]) {
    tiles[_tgIdx(mx, mz)].building = {
      type: 'house',
      color: _tgPick(charDef.palettes, rng),
      floors: fl,
      variant: (mx + mz) % 3,
    };
  }

  const floraCoords = [[3, 2], [4, 2], [8, 2], [9, 2], [10, 4], [3, 5], [9, 7], [10, 5], [4, 9], [7, 9]];
  for (const [fx, fz] of floraCoords) {
    const t = tiles[_tgIdx(fx, fz)];
    if (isInsideBottle(fx, fz) && t.level > 0 && !t.trackMask && !t.building && !t.road) {
      t.nature = { type: _tgPick(charDef.floraPool, rng), seed: fx * 37 + fz * 19 };
    }
  }
}

function _tgBuildLighthouseHarbor(tiles, charDef, rng) {
  // 东港与南岸渔港 + 分岔支线 + 二层渔港商业街 + 海角双灯塔景观
  for (let z = 3; z <= 9; z++) {
    for (let x = 2; x <= 11; x++) {
      if (!isInsideBottle(x, z)) continue;
      if (Math.hypot(x - 6.5, z - 5.2) <= 3.85 && !(z >= 7 && x >= 4 && x <= 8)) {
        tiles[_tgIdx(x, z)].level = 1;
      }
    }
  }
  // 高丘灯塔岬角与北丘
  tiles[_tgIdx(2, 9)].level = 1;
  tiles[_tgIdx(3, 9)].level = 1;
  tiles[_tgIdx(10, 9)].level = 1;
  tiles[_tgIdx(6, 2)].level = 2;
  tiles[_tgIdx(7, 2)].level = 2;

  // 主干线 + 分岔北线 (形成真实三岔道岔)
  _tgConnectRoute(tiles, [[0, 6], [4, 6], [4, 8], [9, 8], [9, 6], [13, 6]]);
  _tgConnectRoute(tiles, [[4, 6], [4, 4], [9, 4], [9, 6]]);
  tiles[_tgIdx(PORTAL_WEST.gx, PORTAL_WEST.gz)].trackMask |= DIR_W;
  tiles[_tgIdx(PORTAL_EAST.gx, PORTAL_EAST.gz)].trackMask |= DIR_E;

  // 港湾栈桥红桥通路
  for (const [rx, rz] of [[5, 6], [6, 6], [7, 6], [8, 6], [6, 7], [6, 8], [6, 9], [7, 5]]) {
    if (isInsideBottle(rx, rz)) tiles[_tgIdx(rx, rz)].road = true;
  }

  tiles[_tgIdx(3, 5)].building = { type: 'station', color: 'slate', floors: 1, variant: 0 };
  tiles[_tgIdx(10, 5)].building = { type: 'station', color: 'wood', floors: 1, variant: 1 };
  tiles[_tgIdx(2, 9)].building = { type: 'lighthouse', color: 'vermilion', floors: 1, variant: 0 };
  tiles[_tgIdx(10, 9)].building = { type: 'lighthouse', color: 'vermilion', floors: 1, variant: 0 };

  for (const [mx, mz, fl] of [[5, 5, 2], [6, 5, 2], [8, 5, 2], [5, 7, 1], [7, 7, 1]]) {
    tiles[_tgIdx(mx, mz)].building = {
      type: 'house',
      color: _tgPick(charDef.palettes, rng),
      floors: fl,
      variant: (mx + mz) % 3,
    };
  }

  for (const [fx, fz] of [[5, 3], [6, 2], [7, 2], [8, 3], [3, 9], [10, 4], [3, 7]]) {
    const t = tiles[_tgIdx(fx, fz)];
    if (isInsideBottle(fx, fz) && t.level > 0 && !t.trackMask && !t.building && !t.road) {
      t.nature = { type: _tgPick(charDef.floraPool, rng), seed: fx * 37 + fz * 19 };
    }
  }
}

function _tgBuildStarryGrand(tiles, charDef, rng) {
  // 全地形旗舰岛：西海湾灯塔 + 南栈桥 + 东北山丘隧道神社 + 双线分岔 + 二层不夜町屋街 + 温泉
  for (let z = 2; z <= 10; z++) {
    for (let x = 2; x <= 11; x++) {
      if (!isInsideBottle(x, z)) continue;
      if (Math.hypot(x - 6.5, z - 5.8) <= 4.55) {
        tiles[_tgIdx(x, z)].level = 1;
      }
    }
  }
  for (const [sx, sz] of [[5, 9], [6, 9], [7, 9], [5, 10], [6, 10], [7, 10]]) {
    tiles[_tgIdx(sx, sz)].level = 0;
  }
  for (const [hx, hz] of [[7, 2], [8, 2], [9, 2], [10, 2], [8, 3], [9, 3], [10, 3]]) {
    tiles[_tgIdx(hx, hz)].level = 2;
  }
  tiles[_tgIdx(9, 2)].level = 3;
  tiles[_tgIdx(2, 9)].level = 1;

  // 主干 + 分岔山海双环
  _tgConnectRoute(tiles, [[0, 6], [4, 6], [4, 9], [9, 9], [9, 6], [13, 6]]);
  _tgConnectRoute(tiles, [[4, 6], [4, 3], [10, 3], [10, 6], [9, 6]]);
  tiles[_tgIdx(PORTAL_WEST.gx, PORTAL_WEST.gz)].trackMask |= DIR_W;
  tiles[_tgIdx(PORTAL_EAST.gx, PORTAL_EAST.gz)].trackMask |= DIR_E;

  for (const [rx, rz] of [[5, 6], [6, 6], [7, 6], [8, 6], [6, 5], [7, 5], [7, 4], [8, 4], [8, 5], [6, 7], [7, 7]]) {
    if (isInsideBottle(rx, rz)) tiles[_tgIdx(rx, rz)].road = true;
  }

  tiles[_tgIdx(3, 5)].building = { type: 'station', color: 'slate', floors: 1, variant: 0 };
  tiles[_tgIdx(11, 5)].building = { type: 'station', color: 'vermilion', floors: 1, variant: 1 };
  tiles[_tgIdx(2, 9)].building = { type: 'lighthouse', color: 'vermilion', floors: 1, variant: 0 };
  tiles[_tgIdx(9, 2)].building = { type: 'shrine', color: 'vermilion', floors: 1, variant: 0 };
  tiles[_tgIdx(8, 7)].building = { type: 'onsen', color: 'wood', floors: 1, variant: 0 };

  for (const [mx, mz, fl] of [[5, 5, 2], [5, 7, 2], [6, 4, 1], [6, 8, 2], [7, 8, 1], [8, 8, 1]]) {
    tiles[_tgIdx(mx, mz)].building = {
      type: 'house',
      color: _tgPick(charDef.palettes, rng),
      floors: fl,
      variant: (mx + mz) % 3,
    };
  }

  const floraCoords = [[3, 4], [5, 4], [7, 2], [8, 2], [10, 2], [10, 7], [3, 7], [3, 8], [5, 8]];
  for (const [fx, fz] of floraCoords) {
    const t = tiles[_tgIdx(fx, fz)];
    if (isInsideBottle(fx, fz) && t.level > 0 && !t.trackMask && !t.building && !t.road) {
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
  const centerDist = (x, z) => Math.hypot(x - 6.5, z - 6.0);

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
