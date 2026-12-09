/**
 * 水面网格坐标映射与 2-pass 欧氏距离场（无 Three.js 依赖，供浏览器与 Node 单元测试共用）
 */

import { worldToGrid } from './railGraph.js';

export const WATER_SIM_SIZE = 256;
export const SHORE_SDF_SIZE = 128;

function _wmClamp(v, minV, maxV) {
  return v < minV ? minV : v > maxV ? maxV : v;
}

/**
 * 将世界 XZ 坐标映射至 [0, 1] 水面模拟 UV
 */
export function worldToWaterUV(wx, wz, radiusWater = 8.96) {
  const span = Math.max(0.001, radiusWater * 2);
  return {
    u: _wmClamp(wx / span + 0.5, 0, 1),
    v: _wmClamp(wz / span + 0.5, 0, 1),
  };
}

function _wmEdt1d(f, n, v, z, out) {
  let k = 0;
  v[0] = 0;
  z[0] = -1e12;
  z[1] = 1e12;
  for (let q = 1; q < n; q++) {
    let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = 1e12;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const dx = q - v[k];
    out[q] = dx * dx + f[v[k]];
  }
}

/**
 * 生成海面岸线距离场 + 障碍掩码 (RGBA Uint8Array):
 *  R: 离最近岛屿陆地的距离 (0=贴岸, 255>=2.2m)
 *  G: 离外圈石碗边界的距离 (0=贴石碗, 255>=1.4m)
 *  B: 障碍/反射掩码 (255=陆地或石碗外边界, 0=开阔水域)
 *  A: 综合水深系数 (0=极浅, 255=深海)
 */
export function buildShoreDistanceField(state, size = SHORE_SDF_SIZE, radiusWater = 8.96) {
  const N = size;
  const total = N * N;
  const landMask = new Uint8Array(total);
  const cellSize = (radiusWater * 2) / N;
  const rimCutoffSq = (radiusWater - 0.08) * (radiusWater - 0.08);
  const f = new Float32Array(total);

  for (let iy = 0; iy < N; iy++) {
    const wz = ((iy + 0.5) / N - 0.5) * radiusWater * 2;
    for (let ix = 0; ix < N; ix++) {
      const wx = ((ix + 0.5) / N - 0.5) * radiusWater * 2;
      const { gx, gz } = worldToGrid(wx, wz);
      const tile = state.getTile(gx, gz);
      let isLand = Boolean(tile && tile.level > 0);

      // 对贴海岛屿外角做柔和圆角裁切，避免像素锯齿
      if (isLand) {
        const lx = wx - (gx - (state.size - 1) / 2);
        const lz = wz - (gz - (state.size - 1) / 2);
        const sx = lx >= 0 ? 1 : -1;
        const sz = lz >= 0 ? 1 : -1;
        const nX = state.getTile(gx + sx, gz);
        const nZ = state.getTile(gx, gz + sz);
        if ((!nX || nX.level === 0) && (!nZ || nZ.level === 0)) {
          const cx = Math.abs(lx) - 0.28;
          const cz = Math.abs(lz) - 0.28;
          if (cx > 0 && cz > 0 && cx * cx + cz * cz > 0.22 * 0.22) {
            isLand = false;
          }
        }
      }

      const idx = iy * N + ix;
      landMask[idx] = isLand ? 1 : 0;
      f[idx] = isLand ? 0 : 1e9;
    }
  }

  // 2-pass 精确二维欧氏距离变换
  const colF = new Float32Array(N);
  const colOut = new Float32Array(N);
  const vBuf = new Int32Array(N);
  const zBuf = new Float32Array(N + 1);
  const temp = new Float32Array(total);

  for (let ix = 0; ix < N; ix++) {
    for (let iy = 0; iy < N; iy++) colF[iy] = f[iy * N + ix];
    _wmEdt1d(colF, N, vBuf, zBuf, colOut);
    for (let iy = 0; iy < N; iy++) temp[iy * N + ix] = colOut[iy];
  }

  const rowF = new Float32Array(N);
  const rowOut = new Float32Array(N);
  const distSqGrid = new Float32Array(total);
  for (let iy = 0; iy < N; iy++) {
    const rowOff = iy * N;
    for (let ix = 0; ix < N; ix++) rowF[ix] = temp[rowOff + ix];
    _wmEdt1d(rowF, N, vBuf, zBuf, rowOut);
    for (let ix = 0; ix < N; ix++) distSqGrid[rowOff + ix] = rowOut[ix];
  }

  const rgba = new Uint8Array(total * 4);
  for (let iy = 0; iy < N; iy++) {
    const wz = ((iy + 0.5) / N - 0.5) * radiusWater * 2;
    for (let ix = 0; ix < N; ix++) {
      const wx = ((ix + 0.5) / N - 0.5) * radiusWater * 2;
      const idx = iy * N + ix;
      const p4 = idx * 4;
      const rSq = wx * wx + wz * wz;
      const r = Math.sqrt(rSq);
      const distShore = Math.sqrt(Math.max(0, distSqGrid[idx])) * cellSize;
      const distRim = Math.max(0, radiusWater - r);

      const isRimOut = rSq >= rimCutoffSq;
      const isObstacle = landMask[idx] === 1 || isRimOut;

      rgba[p4] = Math.round(_wmClamp(distShore / 2.2, 0, 1) * 255);
      rgba[p4 + 1] = Math.round(_wmClamp(distRim / 1.4, 0, 1) * 255);
      rgba[p4 + 2] = isObstacle ? 255 : 0;
      rgba[p4 + 3] = Math.round(_wmClamp(Math.min(distShore / 2.6, distRim / 2.0), 0, 1) * 255);
    }
  }
  return rgba;
}
