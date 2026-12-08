import {
  TILE_SIZE,
  HALF_GRID,
  RAIL_Y,
  DIR_N,
  DIR_E,
  DIR_S,
  DIR_W,
  DIRS,
  DIR_INFO,
} from './constants.js';

export const BOTTLE_RADIUS = 8.85;
export const PORTAL_WEST = { gx: 0, gz: 8, dir: DIR_W };
export const PORTAL_EAST = { gx: 17, gz: 8, dir: DIR_E };

export function isInsideBottle(gx, gz) {
  return Math.hypot(gx - HALF_GRID, gz - HALF_GRID) <= BOTTLE_RADIUS;
}

export function gridToWorld(gx, gz) {
  return {
    wx: (gx - HALF_GRID) * TILE_SIZE,
    wz: (gz - HALF_GRID) * TILE_SIZE,
  };
}

export function worldToGrid(wx, wz) {
  return {
    gx: Math.round(wx / TILE_SIZE + HALF_GRID),
    gz: Math.round(wz / TILE_SIZE + HALF_GRID),
  };
}

export function edgeLocalOffset(dir) {
  const h = TILE_SIZE * 0.5;
  if (dir === DIR_N) return { x: 0, z: -h };
  if (dir === DIR_E) return { x: h, z: 0 };
  if (dir === DIR_S) return { x: 0, z: h };
  if (dir === DIR_W) return { x: -h, z: 0 };
  return { x: 0, z: 0 };
}

export function maskToDirs(mask) {
  const res = [];
  for (const d of DIRS) {
    if (mask & d) res.push(d);
  }
  return res;
}

export function isOpposite(d1, d2) {
  return DIR_INFO[d1]?.opp === d2;
}

/**
 * 解析一个格子上所有用于视觉渲染的轨道路径段 [dirA, dirB]（单端时为 [dirA, 0]）
 */
export function getVisualSegments(trackMask) {
  if (!trackMask) return [];
  const dirs = maskToDirs(trackMask);
  if (dirs.length === 1) {
    return [[dirs[0], 0]]; // 单头缓冲端
  }
  if (dirs.length === 2) {
    return [[dirs[0], dirs[1]]];
  }
  // 3 岔或 4 岔路口：尽量包含所有直通与拐弯段以保证钢轨连通美观
  const segs = [];
  for (let i = 0; i < dirs.length; i++) {
    for (let j = i + 1; j < dirs.length; j++) {
      segs.push([dirs[i], dirs[j]]);
    }
  }
  return segs;
}

/**
 * 给定进入边 entryDir（列车从该边进入当前格），返回合法出口边列表（不含 entryDir 自身，除非死胡同）
 */
export function getExitCandidates(tile, entryDir) {
  if (!tile || !tile.trackMask) return [];
  const dirs = maskToDirs(tile.trackMask);
  if (dirs.length === 0) return [];
  if (dirs.length === 1) {
    return [0]; // 0 表示驶到格心缓冲柱折返
  }
  const others = dirs.filter(d => d !== entryDir);
  // 对 3/4 岔口：优先把与 entryDir 顺直的对边排在第一位，使默认直行最自然
  others.sort((a, b) => {
    const aOpp = isOpposite(entryDir, a) ? 0 : 1;
    const bOpp = isOpposite(entryDir, b) ? 0 : 1;
    if (aOpp !== bOpp) return aOpp - bOpp;
    return a - b;
  });
  return others;
}

/**
 * 根据道岔当前索引选择出边
 */
export function pickExitDir(tile, entryDir) {
  const candidates = getExitCandidates(tile, entryDir);
  if (candidates.length === 0) return 0;
  if (candidates.length === 1) return candidates[0];
  return candidates[tile.switchIdx % candidates.length];
}

/**
 * 对一段轨道 (entryDir -> exitDir) 在参数 t ∈ [0, 1] 采样世界位置与单位切线方向
 * 使用精确四分之一圆弧保证 G1 连续性
 */
export function sampleTileSegment(gx, gz, entryDir, exitDir, t) {
  const { wx: cx, wz: cz } = gridToWorld(gx, gz);
  const clampedT = Math.max(0, Math.min(1, t));

  // 单端死胡同段：从 entryDir 边走到格心内 0.15 处停止（或若从 0 进入则反向走出）
  if (exitDir === 0) {
    const start = edgeLocalOffset(entryDir);
    const stopX = start.x * 0.12;
    const stopZ = start.z * 0.12;
    const lx = start.x + (stopX - start.x) * clampedT;
    const lz = start.z + (stopZ - start.z) * clampedT;
    let tx = stopX - start.x;
    let tz = stopZ - start.z;
    const len = Math.hypot(tx, tz) || 1;
    tx /= len;
    tz /= len;
    return { wx: cx + lx, wy: RAIL_Y, wz: cz + lz, tx, tz };
  }

  if (entryDir === 0) {
    // 从断头端折返驶向 exitDir
    const end = edgeLocalOffset(exitDir);
    const startX = end.x * 0.12;
    const startZ = end.z * 0.12;
    const lx = startX + (end.x - startX) * clampedT;
    const lz = startZ + (end.z - startZ) * clampedT;
    let tx = end.x - startX;
    let tz = end.z - startZ;
    const len = Math.hypot(tx, tz) || 1;
    tx /= len;
    tz /= len;
    return { wx: cx + lx, wy: RAIL_Y, wz: cz + lz, tx, tz };
  }

  const pStart = edgeLocalOffset(entryDir);
  const pEnd = edgeLocalOffset(exitDir);

  if (isOpposite(entryDir, exitDir)) {
    // 直线段
    const lx = pStart.x + (pEnd.x - pStart.x) * clampedT;
    const lz = pStart.z + (pEnd.z - pStart.z) * clampedT;
    let tx = pEnd.x - pStart.x;
    let tz = pEnd.z - pStart.z;
    const len = Math.hypot(tx, tz) || 1;
    tx /= len;
    tz /= len;
    return { wx: cx + lx, wy: RAIL_Y, wz: cz + lz, tx, tz };
  }

  // 90° 柔和圆弧（圆心在两邻边角点）
  const cornerX = pStart.x + pEnd.x;
  const cornerZ = pStart.z + pEnd.z;
  const vStartX = -pEnd.x;
  const vStartZ = -pEnd.z;
  const vEndX = -pStart.x;
  const vEndZ = -pStart.z;

  const angle = clampedT * (Math.PI * 0.5);
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);

  const lx = cornerX + vStartX * cosA + vEndX * sinA;
  const lz = cornerZ + vStartZ * cosA + vEndZ * sinA;

  let tx = -vStartX * sinA + vEndX * cosA;
  let tz = -vStartZ * sinA + vEndZ * cosA;
  const len = Math.hypot(tx, tz) || 1;
  tx /= len;
  tz /= len;

  return { wx: cx + lx, wy: RAIL_Y, wz: cz + lz, tx, tz };
}

/**
 * 计算整段曲线的物理弧长（直线=1.0，四分之一圆弧=PI*0.5/2 ≈ 0.7854，单端=0.44）
 */
export function getSegmentArcLength(entryDir, exitDir) {
  if (entryDir === 0 || exitDir === 0) return TILE_SIZE * 0.44;
  if (isOpposite(entryDir, exitDir)) return TILE_SIZE;
  return (Math.PI * 0.5) * (TILE_SIZE * 0.5);
}

// 涌现特性判定辅助函数
export function isSeaBridge(tile) {
  return Boolean(tile && tile.trackMask > 0 && tile.level === 0);
}

export function isTunnelTile(tile) {
  return Boolean(tile && tile.trackMask > 0 && tile.level >= 2);
}

export function isCrossingTile(tile) {
  return Boolean(tile && tile.trackMask > 0 && tile.road && tile.level === 1);
}

export function isSwitchTile(tile) {
  if (!tile || !tile.trackMask) return false;
  return maskToDirs(tile.trackMask).length >= 3;
}

export function isTaikoBridge(tile) {
  return Boolean(tile && tile.road && tile.level === 0 && !tile.trackMask);
}

/**
 * 环线检测：判断地图中是否存在长度 >= 4 格的闭合铁路环线
 */
export function detectClosedLoop(state) {
  const visited = new Set();
  for (let z = 0; z < state.size; z++) {
    for (let x = 0; x < state.size; x++) {
      const tile = state.getTile(x, z);
      if (!tile || !tile.trackMask) continue;
      const startKey = `${x},${z}`;
      if (visited.has(startKey)) continue;

      // DFS 追踪连通分量内的回环
      const stack = [{ x, z, px: -1, pz: -1 }];
      const compVisited = new Set();
      while (stack.length > 0) {
        const cur = stack.pop();
        const ck = `${cur.x},${cur.z}`;
        if (compVisited.has(ck)) continue;
        compVisited.add(ck);
        visited.add(ck);

        const ct = state.getTile(cur.x, cur.z);
        for (const dir of maskToDirs(ct.trackMask)) {
          const info = DIR_INFO[dir];
          const nx = cur.x + info.dx;
          const nz = cur.z + info.dz;
          const nb = state.getTile(nx, nz);
          if (!nb || !(nb.trackMask & info.opp)) continue;
          if (nx === cur.px && nz === cur.pz) continue;
          const nk = `${nx},${nz}`;
          if (compVisited.has(nk)) {
            return true;
          }
          stack.push({ x: nx, z: nz, px: cur.x, pz: cur.z });
        }
      }
    }
  }
  return false;
}

/**
 * 检测是否已连通从西玻璃球门 (0,8) 直达东玻璃球门 (17,8) 的穿球天际铁道
 */
export function detectPortalRoute(state) {
  const start = state.getTile(PORTAL_WEST.gx, PORTAL_WEST.gz);
  const end = state.getTile(PORTAL_EAST.gx, PORTAL_EAST.gz);
  if (!start || !end || !(start.trackMask & DIR_W) || !(end.trackMask & DIR_E)) return false;

  const queue = [[PORTAL_WEST.gx, PORTAL_WEST.gz]];
  const visited = new Set([`${PORTAL_WEST.gx},${PORTAL_WEST.gz}`]);
  while (queue.length > 0) {
    const [cx, cz] = queue.shift();
    if (cx === PORTAL_EAST.gx && cz === PORTAL_EAST.gz) return true;
    const ct = state.getTile(cx, cz);
    if (!ct) continue;
    for (const dir of maskToDirs(ct.trackMask)) {
      const info = DIR_INFO[dir];
      const nx = cx + info.dx;
      const nz = cz + info.dz;
      const nb = state.getTile(nx, nz);
      if (!nb || !(nb.trackMask & info.opp)) continue;
      const key = `${nx},${nz}`;
      if (!visited.has(key)) {
        visited.add(key);
        queue.push([nx, nz]);
      }
    }
  }
  return false;
}

/**
 * 寻找合法出发轨道点（优先选平整的非隧道非道口直轨）
 */
export function findBestSpawnTrack(state) {
  let fallback = null;
  for (let z = 0; z < state.size; z++) {
    for (let x = 0; x < state.size; x++) {
      const tile = state.getTile(x, z);
      if (!tile || !tile.trackMask) continue;
      const dirs = maskToDirs(tile.trackMask);
      if (dirs.length === 0) continue;
      const entryDir = dirs[0];
      const exitDir = pickExitDir(tile, entryDir);
      const candidate = { gx: x, gz: z, entryDir, exitDir };
      if (!fallback) fallback = candidate;
      if (tile.level === 1 && !tile.road && dirs.length === 2 && isOpposite(dirs[0], dirs[1])) {
        return candidate;
      }
    }
  }
  return fallback;
}

/**
 * 查找离某格最近的轨道格，并返回朝向该轨道的推荐旋转弧度（用于车站与建筑自动朝向）
 */
export function getNearestFacingAngle(state, gx, gz, preferTrack = true) {
  const checks = [];
  for (const dir of DIRS) {
    const info = DIR_INFO[dir];
    const nb = state.getTile(gx + info.dx, gz + info.dz);
    if (!nb) continue;
    let score = 0;
    if (preferTrack && nb.trackMask > 0) score += 10;
    if (nb.road) score += 6;
    if (nb.trackMask > 0) score += 4;
    if (nb.level === 0) score += 1; // 偶尔面向大海也很惬意
    if (score > 0) {
      checks.push({ dir, score, angle: info.angle });
    }
  }
  if (checks.length === 0) return Math.PI; // 默认朝南面朝镜头
  checks.sort((a, b) => b.score - a.score);
  // Three.js 中模型默认正面朝 +Z (DIR_S, angle = Math.PI)，这里返回面向目标边所需的 Y 轴旋转
  const targetDir = checks[0].dir;
  if (targetDir === DIR_S) return 0;
  if (targetDir === DIR_E) return Math.PI / 2;
  if (targetDir === DIR_N) return Math.PI;
  if (targetDir === DIR_W) return -Math.PI / 2;
  return 0;
}
