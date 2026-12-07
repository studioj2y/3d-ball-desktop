import {
  GRID_SIZE,
  DIR_N,
  DIR_E,
  DIR_S,
  DIR_W,
  DIRS,
  DIR_INFO,
  PALETTE_MAP,
  TRAIN_SKINS,
} from '../constants.js';
import {
  getVisualSegments,
  sampleTileSegment,
  isSeaBridge,
  isTunnelTile,
  isSwitchTile,
  isTaikoBridge,
  getNearestFacingAngle,
  maskToDirs,
  isInsideBottle,
} from '../railGraph.js';

export const VOX = 24;
export const FRAME_PX = 12;
export const MAP_PX = GRID_SIZE * VOX;       // 336
export const BOARD_PX = MAP_PX + FRAME_PX * 2; // 360x360
export const MAX_LAYERS = 68;               // 0..11 倒锥浮空岩底, 12 海面, 13..67 地形与建筑

export const WATER_LAYER = 12;
export const LEVEL_VOX = 10;
export const RAIL_LAYER = 23;               // lv1=22, 铁轨/电车在 23..30, lv2 隧道顶=31..32

export function levelTopLayer(level) {
  if (level <= 0) return WATER_LAYER;
  return WATER_LAYER + level * LEVEL_VOX; // lv1=22, lv2=32, lv3=42
}

export function createCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  return c;
}

function shadeHex(hex, factor) {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  const r = Math.max(0, Math.min(255, Math.round(((n >> 16) & 255) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(((n >> 8) & 255) * factor)));
  const b = Math.max(0, Math.min(255, Math.round((n & 255) * factor)));
  return `rgb(${r},${g},${b})`;
}

const SLICE_ATLAS_LE = (() => {
  const buf = new ArrayBuffer(4);
  new Uint32Array(buf)[0] = 0x0a0b0c0d;
  return new Uint8Array(buf)[0] === 0x0d;
})();

function rgbaToU32(r, g, b, a = 255) {
  return SLICE_ATLAS_LE
    ? (((a & 255) << 24) | ((b & 255) << 16) | ((g & 255) << 8) | (r & 255)) >>> 0
    : (((r & 255) << 24) | ((g & 255) << 16) | ((b & 255) << 8) | (a & 255)) >>> 0;
}

function hexToU32(colorStr, factor = 1) {
  let r0 = 0;
  let g0 = 0;
  let b0 = 0;
  if (colorStr.startsWith('rgb')) {
    const m = colorStr.match(/\d+/g);
    if (m && m.length >= 3) {
      r0 = Number(m[0]);
      g0 = Number(m[1]);
      b0 = Number(m[2]);
    }
  } else {
    const clean = colorStr.replace('#', '');
    const n = parseInt(clean, 16);
    if (!Number.isNaN(n)) {
      r0 = (n >> 16) & 255;
      g0 = (n >> 8) & 255;
      b0 = n & 255;
    }
  }
  const r = Math.max(0, Math.min(255, Math.round(r0 * factor)));
  const g = Math.max(0, Math.min(255, Math.round(g0 * factor)));
  const b = Math.max(0, Math.min(255, Math.round(b0 * factor)));
  return rgbaToU32(r, g, b, 255);
}

const SCRATCH_TILE_BASE = createCanvas(VOX, VOX);
const SCRATCH_TILE_BASE_CTX = SCRATCH_TILE_BASE.getContext('2d');
const SCRATCH_TILE_GLOW = createCanvas(VOX, VOX);
const SCRATCH_TILE_GLOW_CTX = SCRATCH_TILE_GLOW.getContext('2d');
const SCRATCH_CELL_IMG = SCRATCH_TILE_BASE_CTX.createImageData(VOX, VOX);
const SCRATCH_CELL_U32 = new Uint32Array(SCRATCH_CELL_IMG.data.buffer);

function ensureSliceLayer(arr, z) {
  if (!arr[z]) {
    arr[z] = createCanvas(VOX, VOX);
  }
  return arr[z];
}

function getSliceCtx(arr, z) {
  return ensureSliceLayer(arr, z).getContext('2d');
}

function px(ctx, x, y, color) {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), 1, 1);
}

function rect(ctx, x, y, w, h, color) {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

function disc(ctx, cx, cy, r, color) {
  ctx.fillStyle = color;
  const r2 = r * r;
  const minX = Math.floor(cx - r);
  const maxX = Math.ceil(cx + r);
  const minY = Math.floor(cy - r);
  const maxY = Math.ceil(cy + r);
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy <= r2) {
        ctx.fillRect(x, y, 1, 1);
      }
    }
  }
}

function hash2(a, b) {
  let h = (a * 374761393 + b * 668265263) ^ 0x5bf03635;
  h = (h ^ (h >> 13)) * 1274126177;
  return ((h ^ (h >> 16)) >>> 0) / 4294967296;
}

function blitRotatedToBoard(targetCanvas, ox, oy, size, srcCanvas, angleRad) {
  const ctx = targetCanvas.getContext('2d');
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.translate(ox + size * 0.5, oy + size * 0.5);
  ctx.rotate(angleRad);
  ctx.drawImage(srcCanvas, -size * 0.5, -size * 0.5);
  ctx.restore();
}

function markLayer(flags, z) {
  if (flags && z >= 0 && z < flags.length) flags[z] = 1;
}

let cachedBowlBaseLayers = null;
let cachedBowlRimCanvas = null;

/**
 * 一次性生成圆形浮空海碗上缘领环层 (WATER_LAYER - 2, WATER_LAYER - 1)，使用 ImageData 零卡顿缓存
 */
export function createBowlBaseLayers() {
  if (cachedBowlBaseLayers) return cachedBowlBaseLayers;
  const center = BOARD_PX * 0.5;
  const maxBowlR = 166;
  const layers = [createCanvas(BOARD_PX, BOARD_PX), createCanvas(BOARD_PX, BOARD_PX)];

  const colLightA = hexToU32('#9b8b7b');
  const colLightB = hexToU32('#897a6b');
  const colMidA = hexToU32('#77695e');
  const colMidB = hexToU32('#695c54');
  const colDarkA = hexToU32('#574e57');
  const colDarkB = hexToU32('#473f49');
  const colBasin = hexToU32('#22495e');
  const colMossHi = hexToU32('#5d8254');
  const colMossLo = hexToU32('#446340');
  const colFall = hexToU32('#cce4eb');

  [WATER_LAYER - 2, WATER_LAYER - 1].forEach((z, idx) => {
    const ctx = layers[idx].getContext('2d');
    const img = ctx.createImageData(BOARD_PX, BOARD_PX);
    const u32 = new Uint32Array(img.data.buffer);
    const outerR = idx === 0 ? 164.5 : maxBowlR;

    for (let y = 0; y < BOARD_PX; y++) {
      const dy = y - center;
      for (let x = 0; x < BOARD_PX; x++) {
        const dx = x - center;
        const d = Math.hypot(dx, dy);
        if (d > outerR) continue;
        const theta = Math.atan2(dy, dx);
        const wobble = (Math.sin(theta * 5 + z * 0.35) * 4.5 + Math.cos(theta * 9 - z * 0.2) * 2.5) * 0.14;
        const limitR = Math.min(outerR, outerR + wobble);
        if (d > limitR) continue;

        const lightDot = (dx + dy) / Math.max(1, d * 1.414);
        const noise = hash2(x + z * 7, y - z * 5);

        let col;
        if (idx === 1 && d < outerR - 4) {
          col = colBasin;
        } else if (lightDot < -0.25) {
          col = noise > 0.65 ? colLightA : colLightB;
        } else if (lightDot < 0.3) {
          col = noise > 0.6 ? colMidA : colMidB;
        } else {
          col = noise > 0.65 ? colDarkA : colDarkB;
        }

        if (d > limitR - 3.5 && hash2(Math.round(theta * 24), z) < 0.32) {
          col = lightDot < 0 ? colMossHi : colMossLo;
        }
        if (dy > limitR - 8 && Math.abs(dx) < 8) {
          col = colFall;
        }
        u32[y * BOARD_PX + x] = col;
      }
    }
    ctx.putImageData(img, 0, 0);
  });

  cachedBowlBaseLayers = layers;
  return layers;
}

/**
 * 一次性生成海面石碗外围圆环 (WATER_LAYER)，供初始化与外圈脏块清理后瞬时回贴
 */
export function createBowlRimCanvas() {
  if (cachedBowlRimCanvas) return cachedBowlRimCanvas;
  const center = BOARD_PX * 0.5;
  const maxBowlR = 166;
  const canvas = createCanvas(BOARD_PX, BOARD_PX);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(BOARD_PX, BOARD_PX);
  const u32 = new Uint32Array(img.data.buffer);

  const colRimHi = hexToU32('#928576');
  const colRimLo = hexToU32('#5c555b');
  const colFall = hexToU32('#dbe8ec');

  for (let y = 0; y < BOARD_PX; y++) {
    const dy = y - center;
    for (let x = 0; x < BOARD_PX; x++) {
      const dx = x - center;
      const d = Math.hypot(dx, dy);
      if (d < 162.5 || d > maxBowlR) continue;
      if (Math.abs(dy + VOX * 0.5) < 7) continue;
      if (dy > 158 && Math.abs(dx) < 7) {
        u32[y * BOARD_PX + x] = colFall;
        continue;
      }
      const lightDot = (dx + dy) / Math.max(1, d * 1.414);
      u32[y * BOARD_PX + x] = lightDot < 0 ? colRimHi : colRimLo;
    }
  }
  ctx.putImageData(img, 0, 0);
  cachedBowlRimCanvas = canvas;
  return canvas;
}

/**
 * 将缓存的浮空岛水碗领环与堤岸石圈写入目标静态图层组
 */
export function bakeFloatingIslandUnderside(staticLayers, layerFlags) {
  const baseLayers = createBowlBaseLayers();
  const rim = createBowlRimCanvas();
  staticLayers[WATER_LAYER - 2].getContext('2d').drawImage(baseLayers[0], 0, 0);
  staticLayers[WATER_LAYER - 1].getContext('2d').drawImage(baseLayers[1], 0, 0);
  staticLayers[WATER_LAYER].getContext('2d').drawImage(rim, 0, 0);
  markLayer(layerFlags, WATER_LAYER - 2);
  markLayer(layerFlags, WATER_LAYER - 1);
  markLayer(layerFlags, WATER_LAYER);
}

/**
 * 计算球盘内各点距最近陆地的距离（仅计球内陆地）
 */
export function computeCoastDistances(state) {
  const n = state.size;
  const dists = new Float32Array(n * n);
  const lands = [];
  for (let z = 0; z < n; z++) {
    for (let x = 0; x < n; x++) {
      if (isInsideBottle(x, z) && state.getTile(x, z).level >= 1) lands.push([x, z]);
    }
  }
  for (let z = 0; z < n; z++) {
    for (let x = 0; x < n; x++) {
      if (lands.length === 0) {
        dists[z * n + x] = 9;
        continue;
      }
      let best = 99;
      for (const [lx, lz] of lands) {
        const d = Math.hypot(x - lx, z - lz);
        if (d < best) best = d;
      }
      dists[z * n + x] = best;
    }
  }
  return dists;
}

/**
 * 清除棋盘单个格子占据的像素区，只触碰已知非空层
 */
export function clearTileAreaOnBoard(gx, gz, staticLayers, emissiveLayers, layerFlags, glowFlags, includeWater = true) {
  const ox = FRAME_PX + gx * VOX;
  const oy = FRAME_PX + gz * VOX;
  const startZ = includeWater ? WATER_LAYER : WATER_LAYER + 1;
  for (let z = startZ; z < MAX_LAYERS; z++) {
    if (layerFlags[z]) {
      staticLayers[z].getContext('2d').clearRect(ox, oy, VOX, VOX);
    }
    if (glowFlags[z]) {
      emissiveLayers[z].getContext('2d').clearRect(ox, oy, VOX, VOX);
    }
  }
}

/**
 * 统一把一格的地形/铁轨/路/建筑/植物写入目标图层组（供全岛烘焙和单格弹性动画共用）
 * 若 localMode === true，则偏移为 (0,0) 并按需懒分配 VOX×VOX 单格小切片
 */
function renderTileContentToLayers(state, gx, gz, coastDists, targetLayers, targetEmissive, layerFlags, glowFlags, localMode = false) {
  const tile = state.getTile(gx, gz);
  if (!tile) return;

  const ox = localMode ? 0 : FRAME_PX + gx * VOX;
  const oy = localMode ? 0 : FRAME_PX + gz * VOX;
  const centerBoard = BOARD_PX * 0.5;
  const gxOx = FRAME_PX + gx * VOX;
  const gzOy = FRAME_PX + gz * VOX;
  const isTunnel = isTunnelTile(tile);

  // 1. 圆形海域水面 或 陆地地形（全部经 Uint32 ImageData 快速写入再贴片）
  if (tile.level === 0) {
    const ctxW = getSliceCtx(targetLayers, WATER_LAYER);
    const dist = coastDists[gz * state.size + gx];
    let waterCol = '#2c729c';
    if (dist <= 1.15) waterCol = '#7ad4e2';
    else if (dist <= 2.15) waterCol = '#55b2d4';
    else if (dist <= 3.4) waterCol = '#3d90bd';

    const waterBase = hexToU32(waterCol, 1);
    const waterHi = hexToU32(waterCol, 1.07);
    const waterShallow = hexToU32('#9ce7ee');
    const waterFoam = hexToU32('#f5fcff');

    const nLand = state.getTile(gx, gz - 1)?.level >= 1;
    const sLand = state.getTile(gx, gz + 1)?.level >= 1;
    const wLand = state.getTile(gx - 1, gz)?.level >= 1;
    const eLand = state.getTile(gx + 1, gz)?.level >= 1;

    SCRATCH_CELL_U32.fill(0);
    for (let py = 0; py < VOX; py++) {
      const by = gzOy + py - centerBoard;
      const foamY = (nLand && py === 0) || (sLand && py === VOX - 1);
      const shallowY = (nLand && py < 3) || (sLand && py >= VOX - 3);
      for (let px0 = 0; px0 < VOX; px0++) {
        const bx = gxOx + px0 - centerBoard;
        if (Math.hypot(bx, by) > 163) continue;

        let uCol = waterBase;
        if (hash2(gx * 29 + px0, gz * 37 + py) < 0.2) uCol = waterHi;
        if (shallowY || (wLand && px0 < 3) || (eLand && px0 >= VOX - 3)) uCol = waterShallow;
        if (foamY || (wLand && px0 === 0) || (eLand && px0 === VOX - 1)) uCol = waterFoam;
        SCRATCH_CELL_U32[py * VOX + px0] = uCol;
      }
    }
    SCRATCH_TILE_BASE_CTX.putImageData(SCRATCH_CELL_IMG, 0, 0);
    ctxW.drawImage(SCRATCH_TILE_BASE, ox, oy);
    markLayer(layerFlags, WATER_LAYER);
  } else if (isInsideBottle(gx, gz)) {
    const topZ = levelTopLayer(tile.level);
    const nSea = !state.getTile(gx, gz - 1) || state.getTile(gx, gz - 1).level === 0;
    const sSea = !state.getTile(gx, gz + 1) || state.getTile(gx, gz + 1).level === 0;
    const wSea = !state.getTile(gx - 1, gz) || state.getTile(gx - 1, gz).level === 0;
    const eSea = !state.getTile(gx + 1, gz) || state.getTile(gx + 1, gz).level === 0;
    const touchesSea = nSea || sSea || wSea || eSea;

    const nHigh = (state.getTile(gx, gz - 1)?.level || 0) > tile.level;
    const sHigh = (state.getTile(gx, gz + 1)?.level || 0) > tile.level;
    const wHigh = (state.getTile(gx - 1, gz)?.level || 0) > tile.level;
    const eHigh = (state.getTile(gx + 1, gz)?.level || 0) > tile.level;

    // 预生成草顶明暗色与纹理表（清透明快草绿，纯数值倍率转 Uint32）
    const grassHex = tile.level >= 2 ? '#76b056' : '#88c264';
    const grassBaseU32 = [
      hexToU32(grassHex, 1.0),
      hexToU32(grassHex, 1.08),
      hexToU32(grassHex, 0.92),
    ];
    const grassAoStrongU32 = [
      hexToU32(grassHex, 0.72),
      hexToU32(grassHex, 1.08 * 0.72),
      hexToU32(grassHex, 0.92 * 0.72),
    ];
    const grassAoSoftU32 = [
      hexToU32(grassHex, 0.85),
      hexToU32(grassHex, 1.08 * 0.85),
      hexToU32(grassHex, 0.92 * 0.85),
    ];
    const sandShoreU32 = hexToU32('#aed17e', 1.0);
    const sandShoreAoStrongU32 = hexToU32('#aed17e', 0.72);
    const sandShoreAoSoftU32 = hexToU32('#aed17e', 0.85);

    for (let z = WATER_LAYER + 1; z <= topZ; z++) {
      const ctx = getSliceCtx(targetLayers, z);
      markLayer(layerFlags, z);

      if (isTunnel && z >= RAIL_LAYER && z <= RAIL_LAYER + 7) {
        const wallCol = (z % 2 === 0) ? '#6c7178' : '#7c8189';
        rect(ctx, ox, oy, 6, 6, '#5c6168');
        rect(ctx, ox + VOX - 6, oy, 6, 6, '#5c6168');
        rect(ctx, ox, oy + VOX - 6, 6, 6, '#5c6168');
        rect(ctx, ox + VOX - 6, oy + VOX - 6, 6, 6, '#5c6168');

        const m = tile.trackMask;
        if (!(m & DIR_N)) rect(ctx, ox + 6, oy, VOX - 12, 6, wallCol);
        if (!(m & DIR_S)) rect(ctx, ox + 6, oy + VOX - 6, VOX - 12, 6, wallCol);
        if (!(m & DIR_W)) rect(ctx, ox, oy + 6, 6, VOX - 12, wallCol);
        if (!(m & DIR_E)) rect(ctx, ox + VOX - 6, oy + 6, 6, VOX - 12, wallCol);
        continue;
      }

      let fill = '#756252';
      if (z === topZ) {
        fill = grassHex;
      } else if (tile.level >= 2 && z === RAIL_LAYER + 8) {
        fill = '#72767e';
      } else if (touchesSea && z <= WATER_LAYER + 6) {
        fill = z >= WATER_LAYER + 4 ? '#f2e2b6' : '#dfc996';
      } else if (z <= WATER_LAYER + 10) {
        fill = z >= WATER_LAYER + 8 ? '#668559' : '#756252';
      } else {
        fill = (z % 2 === 0) ? '#888b90' : '#767a80';
      }

      const uBase = hexToU32(fill, 1);
      const uEdgeHi = hexToU32(fill, 1.08);
      const uEdgeLo = hexToU32(fill, 0.84);
      const uStoneStripe = hexToU32(fill, 0.86);
      const uEdgeLoStripe = hexToU32(fill, 0.72);
      const uEdgeHiStripe = hexToU32(fill, 0.93);

      SCRATCH_CELL_U32.fill(0);
      for (let py = 0; py < VOX; py++) {
        const by = gzOy + py - centerBoard;
        for (let px0 = 0; px0 < VOX; px0++) {
          const bx = gxOx + px0 - centerBoard;
          if (Math.hypot(bx, by) > 162) continue;

          if (nSea && wSea && px0 + py < 4) continue;
          if (nSea && eSea && (VOX - 1 - px0) + py < 4) continue;
          if (sSea && wSea && px0 + (VOX - 1 - py) < 4) continue;
          if (sSea && eSea && (VOX - 1 - px0) + (VOX - 1 - py) < 4) continue;

          let uCol;
          if (z === topZ) {
            const h = hash2(gx * 31 + px0, gz * 43 + py);
            let colIdx = 0;
            if (h < 0.16) colIdx = 1;
            else if (h > 0.88) colIdx = 2;

            let aoTier = 0;
            if ((nHigh && py < 4) || (wHigh && px0 < 4)) aoTier = 1;
            else if ((sHigh && py >= VOX - 2) || (eHigh && px0 >= VOX - 2)) aoTier = 2;

            if (tile.level === 1 && ((nSea && py === 0) || (sSea && py === VOX - 1) || (wSea && px0 === 0) || (eSea && px0 === VOX - 1))) {
              uCol = aoTier === 0 ? sandShoreU32 : (aoTier === 1 ? sandShoreAoStrongU32 : sandShoreAoSoftU32);
            } else {
              uCol = aoTier === 0 ? grassBaseU32[colIdx] : (aoTier === 1 ? grassAoStrongU32[colIdx] : grassAoSoftU32[colIdx]);
            }
          } else {
            const isHi = px0 === 0 || py === 0;
            const isLo = px0 === VOX - 1 || py === VOX - 1;
            const stripe = z > WATER_LAYER + 10 && ((px0 + py + z * 3) % 6 === 0);
            if (stripe) {
              uCol = isHi ? uEdgeHiStripe : (isLo ? uEdgeLoStripe : uStoneStripe);
            } else {
              uCol = isHi ? uEdgeHi : (isLo ? uEdgeLo : uBase);
            }
          }
          SCRATCH_CELL_U32[py * VOX + px0] = uCol;
        }
      }
      SCRATCH_TILE_BASE_CTX.putImageData(SCRATCH_CELL_IMG, 0, 0);
      ctx.drawImage(SCRATCH_TILE_BASE, ox, oy);
    }
  }

  // 2. 铁轨 + 海上栈桥 + 红砖隧道 + 道岔
  if (tile.trackMask > 0) {
    bakeTrackTile(state, gx, gz, tile, ox, oy, isTunnel, targetLayers, targetEmissive, layerFlags, glowFlags);
  }

  // 3. 石板小路 + 朱红太鼓水桥 + 石阶
  if (tile.road) {
    bakeRoadTile(state, gx, gz, tile, ox, oy, targetLayers, layerFlags);
  }

  // 4. 建筑
  if (tile.building && tile.level >= 1 && isInsideBottle(gx, gz)) {
    bakeBuildingTile(state, gx, gz, tile, ox, oy, targetLayers, targetEmissive, layerFlags, glowFlags);
  }

  // 5. 自然植物
  if (tile.nature && tile.level >= 1 && isInsideBottle(gx, gz)) {
    bakeNatureTile(gx, gz, tile, ox, oy, targetLayers, layerFlags);
  }
}

export function bakeTileSlices(state, gx, gz, coastDists, staticLayers, emissiveLayers, layerFlags, glowFlags, skipCoords = null) {
  if (skipCoords && skipCoords.has(`${gx},${gz}`)) {
    const tile = state.getTile(gx, gz);
    if (tile && tile.level >= 1) {
      const ox = FRAME_PX + gx * VOX;
      const oy = FRAME_PX + gz * VOX;
      const ctxW = staticLayers[WATER_LAYER].getContext('2d');
      const centerBoard = BOARD_PX * 0.5;
      const backing = hexToU32('#68c2d6');
      SCRATCH_CELL_U32.fill(0);
      for (let py = 0; py < VOX; py++) {
        for (let px0 = 0; px0 < VOX; px0++) {
          if (Math.hypot(ox + px0 - centerBoard, oy + py - centerBoard) <= 163) {
            SCRATCH_CELL_U32[py * VOX + px0] = backing;
          }
        }
      }
      SCRATCH_TILE_BASE_CTX.putImageData(SCRATCH_CELL_IMG, 0, 0);
      ctxW.drawImage(SCRATCH_TILE_BASE, ox, oy);
      markLayer(layerFlags, WATER_LAYER);
    }
    return;
  }
  renderTileContentToLayers(state, gx, gz, coastDists, staticLayers, emissiveLayers, layerFlags, glowFlags, false);
}

/**
 * 局部更新单格棋盘切片（仅清擦与重绘该格，彻底消除建造卡顿）
 */
export function bakeSingleTileToBoard(state, gx, gz, coastDists, staticLayers, emissiveLayers, layerFlags, glowFlags, skipAboveWater = false) {
  clearTileAreaOnBoard(gx, gz, staticLayers, emissiveLayers, layerFlags, glowFlags, true);
  if (skipAboveWater) {
    const tile = state.getTile(gx, gz);
    if (tile && tile.level >= 1) {
      const ox = FRAME_PX + gx * VOX;
      const oy = FRAME_PX + gz * VOX;
      const ctxW = staticLayers[WATER_LAYER].getContext('2d');
      const centerBoard = BOARD_PX * 0.5;
      const backing = hexToU32('#68c2d6');
      SCRATCH_CELL_U32.fill(0);
      for (let py = 0; py < VOX; py++) {
        for (let px0 = 0; px0 < VOX; px0++) {
          if (Math.hypot(ox + px0 - centerBoard, oy + py - centerBoard) <= 163) {
            SCRATCH_CELL_U32[py * VOX + px0] = backing;
          }
        }
      }
      SCRATCH_TILE_BASE_CTX.putImageData(SCRATCH_CELL_IMG, 0, 0);
      ctxW.drawImage(SCRATCH_TILE_BASE, ox, oy);
      markLayer(layerFlags, WATER_LAYER);
    }
    return;
  }
  renderTileContentToLayers(state, gx, gz, coastDists, staticLayers, emissiveLayers, layerFlags, glowFlags, false);
}

/**
 * 单独烘焙一个格子用于 Townscaper 弹性膨胀回弹动效（按需懒分配画布）
 */
export function bakeSingleTileStandalone(state, gx, gz, coastDists) {
  const layers = new Array(MAX_LAYERS).fill(null);
  const glowLayers = new Array(MAX_LAYERS).fill(null);
  const flags = new Uint8Array(MAX_LAYERS);
  const gFlags = new Uint8Array(MAX_LAYERS);
  renderTileContentToLayers(state, gx, gz, coastDists, layers, glowLayers, flags, gFlags, true);

  let minZ = MAX_LAYERS;
  let maxZ = -1;
  for (let z = WATER_LAYER; z < MAX_LAYERS; z++) {
    if (flags[z] || gFlags[z]) {
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
  }
  return { layers, glowLayers, flags, gFlags, minZ, maxZ };
}

function bakeTrackTile(state, gx, gz, tile, ox, oy, isTunnel, staticLayers, emissiveLayers, layerFlags, glowFlags) {
  const seaBridge = isSeaBridge(tile);
  const segs = getVisualSegments(tile.trackMask);

  if (seaBridge) {
    const waterCtx = getSliceCtx(staticLayers, WATER_LAYER);
    for (const [px0, py0] of [[4, 4], [17, 4], [4, 17], [17, 17]]) {
      disc(waterCtx, ox + px0 + 1, oy + py0 + 1, 2.3, '#dcf6fc');
    }
    for (let z = WATER_LAYER + 1; z < RAIL_LAYER - 1; z++) {
      markLayer(layerFlags, z);
      const ctx = getSliceCtx(staticLayers, z);
      for (const [px0, py0] of [[4, 4], [17, 4], [4, 17], [17, 17]]) {
        rect(ctx, ox + px0, oy + py0, 3, 3, z >= RAIL_LAYER - 3 ? '#6b4730' : '#563723');
      }
      if (z === RAIL_LAYER - 4) {
        rect(ctx, ox + 5, oy + 5, 14, 1, '#63412b');
        rect(ctx, ox + 5, oy + 18, 14, 1, '#63412b');
      }
    }

    const deckZ = RAIL_LAYER - 1; // 22
    const postZ = RAIL_LAYER + 1; // 24
    const topZ = RAIL_LAYER + 2;  // 25
    markLayer(layerFlags, deckZ);
    markLayer(layerFlags, postZ);
    markLayer(layerFlags, topZ);
    const deckCtx = getSliceCtx(staticLayers, deckZ);
    const railPostCtx = getSliceCtx(staticLayers, postZ);
    const railTopCtx = getSliceCtx(staticLayers, topZ);

    for (const [eDir, xDir] of segs) {
      const steps = 28;
      for (let i = 0; i <= steps; i++) {
        const s = sampleTileSegment(gx, gz, eDir, xDir, i / steps);
        const lx = (s.wx - (gx - (GRID_SIZE - 1) / 2)) * VOX + VOX * 0.5;
        const ly = (s.wz - (gz - (GRID_SIZE - 1) / 2)) * VOX + VOX * 0.5;
        const nx = -s.tz;
        const ny = s.tx;

        for (let k = -6; k <= 6; k++) {
          const woodCol = Math.abs(k) >= 5 ? '#754c30' : (i % 3 === 0 ? '#8c5d3c' : '#a3714b');
          px(deckCtx, ox + lx + nx * k, oy + ly + ny * k, woodCol);
        }
        if (i % 6 === 0) {
          px(railPostCtx, ox + lx + nx * 6.2, oy + ly + ny * 6.2, '#6b4730');
          px(railPostCtx, ox + lx - nx * 6.2, oy + ly - ny * 6.2, '#6b4730');
        }
        px(railTopCtx, ox + lx + nx * 6.2, oy + ly + ny * 6.2, '#cfa77d');
        px(railTopCtx, ox + lx - nx * 6.2, oy + ly - ny * 6.2, '#cfa77d');
      }
    }

    if ((gx + gz) % 2 === 0) {
      markLayer(layerFlags, RAIL_LAYER + 3);
      markLayer(layerFlags, RAIL_LAYER + 4);
      markLayer(layerFlags, RAIL_LAYER + 5);
      markLayer(glowFlags, RAIL_LAYER + 4);
      rect(getSliceCtx(staticLayers, RAIL_LAYER + 3), ox + 20, oy + 20, 1, 1, '#4c3222');
      rect(getSliceCtx(staticLayers, RAIL_LAYER + 4), ox + 19, oy + 19, 3, 3, '#ffe79c');
      rect(getSliceCtx(staticLayers, RAIL_LAYER + 5), ox + 19, oy + 19, 3, 3, '#4c3222');
      rect(getSliceCtx(emissiveLayers, RAIL_LAYER + 4), ox + 19, oy + 19, 3, 3, '#ffda70');
    }
  }

  const ballastCtx = getSliceCtx(staticLayers, RAIL_LAYER);
  const steelCtx = getSliceCtx(staticLayers, RAIL_LAYER + 1);
  markLayer(layerFlags, RAIL_LAYER);
  markLayer(layerFlags, RAIL_LAYER + 1);

  for (const [eDir, xDir] of segs) {
    const steps = 30;
    for (let i = 0; i <= steps; i++) {
      const s = sampleTileSegment(gx, gz, eDir, xDir, i / steps);
      const lx = (s.wx - (gx - (GRID_SIZE - 1) / 2)) * VOX + VOX * 0.5;
      const ly = (s.wz - (gz - (GRID_SIZE - 1) / 2)) * VOX + VOX * 0.5;
      const nx = -s.tz;
      const ny = s.tx;

      if (!seaBridge) {
        for (let k = -5; k <= 5; k++) {
          const speck = hash2(gx * 47 + Math.round(lx + k), gz * 53 + i) > 0.5 ? '#756f67' : '#656058';
          px(ballastCtx, ox + lx + nx * k, oy + ly + ny * k, speck);
        }
      }
      if (i % 4 === 0) {
        for (let k = -4; k <= 4; k++) {
          px(ballastCtx, ox + lx + nx * k, oy + ly + ny * k, '#4f3524');
        }
      }
      px(steelCtx, ox + lx + nx * 3, oy + ly + ny * 3, '#dce4ec');
      px(steelCtx, ox + lx - nx * 3, oy + ly - ny * 3, '#dce4ec');
    }

    if (xDir === 0) {
      for (let z = RAIL_LAYER + 1; z <= RAIL_LAYER + 3; z++) {
        markLayer(layerFlags, z);
        const c = getSliceCtx(staticLayers, z);
        rect(c, ox + 9, oy + 9, 6, 6, z === RAIL_LAYER + 2 ? '#e8e5dc' : '#d1483b');
      }
    }
  }

  if (isTunnel) {
    for (const dir of maskToDirs(tile.trackMask)) {
      const info = DIR_INFO[dir];
      const nb = state.getTile(gx + info.dx, gz + info.dz);
      if (!isTunnelTile(nb)) {
        for (let z = RAIL_LAYER; z <= RAIL_LAYER + 7; z++) {
          const ctx = getSliceCtx(staticLayers, z);
          markLayer(layerFlags, z);
          const dz = z - RAIL_LAYER;
          const isArch = dz >= 5;
          const col = (dz % 2 === 0) ? '#a64d3e' : '#b85a4a';

          const drawPortalSide = (isHoriz, fixedCoord) => {
            if (!isArch) {
              if (isHoriz) {
                rect(ctx, ox + 3, fixedCoord, 3, 2, col);
                rect(ctx, ox + VOX - 6, fixedCoord, 3, 2, col);
              } else {
                rect(ctx, fixedCoord, oy + 3, 2, 3, col);
                rect(ctx, fixedCoord, oy + VOX - 6, 2, 3, col);
              }
            } else {
              if (isHoriz) {
                rect(ctx, ox + 3, fixedCoord, VOX - 6, 2, col);
                if (dz === 7) rect(ctx, ox + 10, fixedCoord, 4, 2, '#999ea4');
                if (dz === 5) {
                  rect(ctx, ox + 3, fixedCoord, 6, 2, col);
                  rect(ctx, ox + VOX - 9, fixedCoord, 6, 2, col);
                }
              } else {
                rect(ctx, fixedCoord, oy + 3, 2, VOX - 6, col);
                if (dz === 7) rect(ctx, fixedCoord, oy + 10, 2, 4, '#999ea4');
                if (dz === 5) {
                  rect(ctx, fixedCoord, oy + 3, 2, 6, col);
                  rect(ctx, fixedCoord, oy + VOX - 9, 2, 6, col);
                }
              }
            }
          };
          if (dir === DIR_N) drawPortalSide(true, oy);
          if (dir === DIR_S) drawPortalSide(true, oy + VOX - 2);
          if (dir === DIR_W) drawPortalSide(false, ox);
          if (dir === DIR_E) drawPortalSide(false, ox + VOX - 2);
        }

        const lz = RAIL_LAYER + 6;
        const lx = ox + 11 + info.dx * 10;
        const ly = oy + 11 + info.dz * 10;
        rect(getSliceCtx(staticLayers, lz), lx, ly, 2, 2, '#ffe896');
        rect(getSliceCtx(emissiveLayers, lz), lx, ly, 2, 2, '#ffd45e');
        markLayer(glowFlags, lz);
      }
    }
  }

  if (isSwitchTile(tile)) {
    for (let z = RAIL_LAYER + 1; z <= RAIL_LAYER + 4; z++) {
      markLayer(layerFlags, z);
      const c = getSliceCtx(staticLayers, z);
      if (z <= RAIL_LAYER + 2) rect(c, ox + 18, oy + 18, 4, 4, '#363b42');
      else if (z === RAIL_LAYER + 3) rect(c, ox + 19, oy + 19, 2, 2, '#eab73f');
      else rect(c, ox + 19, oy + 19, 2, 2, '#d94436');
    }
  }
}

function bakeRoadTile(state, gx, gz, tile, ox, oy, staticLayers, layerFlags) {
  if (isTaikoBridge(tile)) {
    const nConn = state.getTile(gx, gz - 1)?.road || state.getTile(gx, gz - 1)?.level >= 1;
    const sConn = state.getTile(gx, gz + 1)?.road || state.getTile(gx, gz + 1)?.level >= 1;
    const eConn = state.getTile(gx + 1, gz)?.road || state.getTile(gx + 1, gz)?.level >= 1;
    const wConn = state.getTile(gx - 1, gz)?.road || state.getTile(gx - 1, gz)?.level >= 1;
    const ns = (nConn || sConn) && !(eConn && wConn);

    const wCtx = getSliceCtx(staticLayers, WATER_LAYER);
    markLayer(layerFlags, WATER_LAYER);
    for (const [px0, py0] of [[6, 6], [16, 6], [6, 16], [16, 16]]) {
      disc(wCtx, ox + px0, oy + py0, 2, '#dcf6fc');
    }

    for (let z = WATER_LAYER + 1; z < RAIL_LAYER - 1; z++) {
      markLayer(layerFlags, z);
      const ctx = getSliceCtx(staticLayers, z);
      for (const [px0, py0] of [[5, 5], [16, 5], [5, 16], [16, 16]]) {
        rect(ctx, ox + px0, oy + py0, 2, 2, '#5a3a26');
      }
    }

    const deckZ = RAIL_LAYER - 1; // 22
    for (let z = deckZ; z <= deckZ + 5; z++) markLayer(layerFlags, z);
    const c0 = getSliceCtx(staticLayers, deckZ);
    const c1 = getSliceCtx(staticLayers, deckZ + 1);
    const c2 = getSliceCtx(staticLayers, deckZ + 2);
    const c3 = getSliceCtx(staticLayers, deckZ + 3);
    const c4 = getSliceCtx(staticLayers, deckZ + 4);
    const c5 = getSliceCtx(staticLayers, deckZ + 5);

    if (ns) {
      rect(c0, ox + 6, oy, 12, VOX, '#9c663f');
      rect(c1, ox + 6, oy + 4, 12, 16, '#b0764c');
      rect(c2, ox + 6, oy + 8, 12, 8, '#c2885c');
      for (const side of [5, 18]) {
        rect(c2, ox + side, oy + 1, 2, 22, '#d1483b');
        rect(c3, ox + side, oy + 2, 2, 20, '#d1483b');
        rect(c4, ox + side, oy + 4, 2, 16, '#df5244');
        rect(c5, ox + side, oy + 11, 2, 2, '#f2ca5b');
        px(c5, ox + side, oy + 3, '#f2ca5b');
        px(c5, ox + side, oy + 20, '#f2ca5b');
      }
    } else {
      rect(c0, ox, oy + 6, VOX, 12, '#9c663f');
      rect(c1, ox + 4, oy + 6, 16, 12, '#b0764c');
      rect(c2, ox + 8, oy + 6, 8, 12, '#c2885c');
      for (const side of [5, 18]) {
        rect(c2, ox + 1, oy + side, 22, 2, '#d1483b');
        rect(c3, ox + 2, oy + side, 20, 2, '#d1483b');
        rect(c4, ox + 4, oy + side, 16, 2, '#df5244');
        rect(c5, ox + 11, oy + side, 2, 2, '#f2ca5b');
        px(c5, ox + 3, oy + side, '#f2ca5b');
        px(c5, ox + 20, oy + side, '#f2ca5b');
      }
    }
    return;
  }

  if (tile.level === 0) return;
  const topZ = levelTopLayer(tile.level);
  const ctx = getSliceCtx(staticLayers, topZ);
  markLayer(layerFlags, topZ);

  const drawCobble = (rx, ry, rw, rh) => {
    for (let y = ry; y < ry + rh; y++) {
      for (let x = rx; x < rx + rw; x++) {
        const edge = ((x % 4 === 0) || (y % 4 === 0));
        px(ctx, ox + x, oy + y, edge ? '#aba496' : '#d2ccc0');
      }
    }
  };
  drawCobble(6, 6, 12, 12);

  for (const dir of DIRS) {
    const info = DIR_INFO[dir];
    const nb = state.getTile(gx + info.dx, gz + info.dz);
    if (!nb) continue;
    if (nb.road || (nb.building && nb.level === tile.level)) {
      if (dir === DIR_N) drawCobble(7, 0, 10, 6);
      if (dir === DIR_S) drawCobble(7, 18, 10, 6);
      if (dir === DIR_W) drawCobble(0, 7, 6, 10);
      if (dir === DIR_E) drawCobble(18, 7, 6, 10);

      if (nb.road && nb.level === tile.level + 1) {
        for (let st = 1; st <= 8; st++) {
          const sz = topZ + st;
          if (sz >= MAX_LAYERS) break;
          markLayer(layerFlags, sz);
          const sc = getSliceCtx(staticLayers, sz);
          const col = (st % 2 === 0) ? '#b5aea0' : '#d8d2c5';
          const depth = Math.max(1, 9 - st);
          if (dir === DIR_N) rect(sc, ox + 7, oy + depth - 1, 10, 2, col);
          if (dir === DIR_S) rect(sc, ox + 7, oy + VOX - depth - 1, 10, 2, col);
          if (dir === DIR_W) rect(sc, ox + depth - 1, oy + 7, 2, 10, col);
          if (dir === DIR_E) rect(sc, ox + VOX - depth - 1, oy + 7, 2, 10, col);
        }
      }
    }
  }
}

function bakeGroundShadow(staticLayers, z, ox, oy, x0, y0, w, h) {
  const ctx = getSliceCtx(staticLayers, z);
  // 轻微向右下方偏移的定向投影
  ctx.fillStyle = 'rgba(20, 30, 18, 0.24)';
  ctx.fillRect(ox + x0 + 1, oy + y0 + 1, w, h);
}

function bakeBuildingTile(state, gx, gz, tile, ox, oy, staticLayers, emissiveLayers, layerFlags, glowFlags) {
  const b = tile.building;
  const topGround = levelTopLayer(tile.level);
  const baseZ = topGround + 1;
  const roofHex = (PALETTE_MAP[b.color] || PALETTE_MAP.slate).hex;
  const facing = getNearestFacingAngle(state, gx, gz, b.type === 'station');
  const rot2d = -facing;
  const noRot = Math.abs(rot2d) < 1e-5;

  bakeGroundShadow(staticLayers, topGround, ox, oy, 2, 2, 20, 20);

  const drawLayer = (dz, fn, glowFn) => {
    const z = baseZ + dz;
    if (z >= MAX_LAYERS) return;
    SCRATCH_TILE_BASE_CTX.clearRect(0, 0, VOX, VOX);
    fn(SCRATCH_TILE_BASE_CTX, dz);
    const dst = ensureSliceLayer(staticLayers, z);
    if (noRot) {
      dst.getContext('2d').drawImage(SCRATCH_TILE_BASE, ox, oy);
    } else {
      blitRotatedToBoard(dst, ox, oy, VOX, SCRATCH_TILE_BASE, rot2d);
    }
    markLayer(layerFlags, z);
    if (glowFn) {
      SCRATCH_TILE_GLOW_CTX.clearRect(0, 0, VOX, VOX);
      glowFn(SCRATCH_TILE_GLOW_CTX, dz);
      const gDst = ensureSliceLayer(emissiveLayers, z);
      if (noRot) {
        gDst.getContext('2d').drawImage(SCRATCH_TILE_GLOW, ox, oy);
      } else {
        blitRotatedToBoard(gDst, ox, oy, VOX, SCRATCH_TILE_GLOW, rot2d);
      }
      markLayer(glowFlags, z);
    }
  };

  if (b.type === 'station') {
    for (let dz = 0; dz < 14; dz++) {
      drawLayer(
        dz,
        c => {
          if (dz <= 1) {
            rect(c, 1, 2, 22, 20, '#beb8ab');
            if (dz === 1) {
              rect(c, 1, 20, 22, 2, '#f0cc4f');
              rect(c, 6, 17, 6, 2, '#8a5d3b');
            }
          } else if (dz <= 8) {
            rect(c, 3, 4, 14, 9, dz === 2 ? '#8f5e3c' : '#e0bd94');
            // 墙体左右受光/背光反差
            rect(c, 15, 4, 2, 9, '#c6a27b');
            if (dz >= 4 && dz <= 7) {
              rect(c, 5, 12, 9, 1, '#ffcf6e');
              px(c, 9, 12, '#69462f');
            }
            if (dz <= 7) {
              rect(c, 18, 5, 4, 6, '#e6f4fa');
              if (dz >= 4 && dz <= 6) {
                rect(c, 18, 9, 4, 2, '#69c2f0');
                px(c, 19, 10, '#e3564b');
                px(c, 21, 10, '#f2d05a');
              }
            }
            rect(c, 3, 18, 2, 2, '#63412b');
            rect(c, 19, 18, 2, 2, '#63412b');
            if (dz >= 5 && dz <= 7) {
              rect(c, 11, 18, 5, 1, dz === 6 ? '#f4f2eb' : '#4a7a5c');
            }
            if (dz === 8) rect(c, 10, 17, 2, 2, '#ffea9c');
          } else {
            const rStep = dz - 9;
            const yInset = rStep;
            const hSpan = Math.max(2, 16 - yInset * 2);
            rect(c, 2, 3 + yInset, 10, hSpan, shadeHex(roofHex, 1.0 + rStep * 0.05));
            rect(c, 12, 3 + yInset, 10, hSpan, shadeHex(roofHex, 0.85 + rStep * 0.04));
            for (let rx = 3; rx <= 20; rx += 3) {
              rect(c, rx, 3 + yInset, 1, Math.max(1, hSpan), shadeHex(roofHex, 0.72));
            }
            if (dz === 13) rect(c, 2, 10, 20, 2, '#e6dfd0');
          }
        },
        c => {
          if (dz >= 4 && dz <= 7) {
            rect(c, 5, 12, 9, 1, '#ffd470');
            if (dz <= 6) rect(c, 18, 9, 4, 2, '#8ee0ff');
          }
          if (dz === 8) rect(c, 10, 17, 2, 2, '#ffe585');
        }
      );
    }
  } else if (b.type === 'house') {
    const floors = Math.max(1, Math.min(2, b.floors || 1));
    const hWall = floors === 2 ? 15 : 8;
    const totalH = hWall + 6;
    for (let dz = 0; dz < totalH; dz++) {
      drawLayer(
        dz,
        c => {
          if (dz < hWall) {
            const is2nd = floors === 2 && dz >= 8;
            const ins = is2nd ? 1 : 0;
            const wallCol = is2nd
              ? '#efe5ce'
              : (b.variant === 2 ? (dz < 4 ? '#523b2c' : '#faf2e1') : '#faf2e1');
            rect(c, 3 + ins, 3 + ins, 18 - ins * 2, 16 - ins * 2, wallCol);
            // 右侧偏暗阴影面
            rect(c, 18 - ins, 3 + ins, 3, 16 - ins * 2, shadeHex(wallCol, 0.88));

            if (dz <= 5) {
              rect(c, 6, 18, 5, 1, '#5c3c27');
              if (dz >= 2 && dz <= 5) rect(c, 13, 18, 5, 1, '#ffd678');
            }
            if (dz === 6) {
              rect(c, 4, 19, 16, 2, '#5e3d28');
              if (b.variant === 1) {
                for (let sx = 4; sx < 20; sx += 2) {
                  rect(c, sx, 19, 1, 2, (sx % 4 === 0) ? '#c2574d' : '#f2ede2');
                }
              } else {
                const norenCol = b.variant === 0 ? '#be5247' : roofHex;
                rect(c, 6, 20, 2, 1, norenCol);
                rect(c, 9, 20, 2, 1, norenCol);
                rect(c, 12, 20, 2, 1, norenCol);
                rect(c, 17, 20, 2, 2, '#ff9b45');
              }
            }
            if (b.variant === 1 && dz <= 2) {
              rect(c, 14, 20, 4, 2, '#8c5a37');
              if (dz === 2) {
                px(c, 15, 20, '#f29eb4');
                px(c, 17, 20, '#f4d35e');
              }
            }
            if (is2nd) {
              if (dz === 9) rect(c, 5, 18, 14, 2, '#69442c');
              if (dz >= 10 && dz <= 13) rect(c, 6, 17, 12, 1, '#ffd070');
            }
          } else {
            const rd = dz - hWall;
            const ins = rd + (floors === 2 ? 1 : 0);
            if (ins < 8) {
              const rw = 20 - ins * 2;
              const rh = 18 - ins * 2;
              rect(c, 2 + ins, 2 + ins, Math.ceil(rw * 0.5), rh, shadeHex(roofHex, 0.98 + rd * 0.05));
              rect(c, 2 + ins + Math.ceil(rw * 0.5), 2 + ins, Math.floor(rw * 0.5), rh, shadeHex(roofHex, 0.84 + rd * 0.04));
              for (let rx = 3 + ins; rx <= 20 - ins; rx += 3) {
                rect(c, rx, 2 + ins, 1, Math.max(1, rh), shadeHex(roofHex, 0.72));
              }
            }
            if (rd === 1 && (gx * 7 + gz * 13) % 3 === 0) {
              rect(c, 15, 16, 3, 2, '#ea9546');
              px(c, 18, 16, '#f4b36c');
              px(c, 14, 17, '#d47c32');
            }
          }
        },
        c => {
          if (dz >= 2 && dz <= 5) rect(c, 13, 18, 5, 1, '#ffd46e');
          if (dz === 6 && b.variant !== 1) rect(c, 17, 20, 2, 2, '#ff7b3b');
          if (floors === 2 && dz >= 10 && dz <= 13) rect(c, 6, 17, 12, 1, '#ffd46e');
        }
      );
    }
  } else if (b.type === 'onsen') {
    for (let dz = 0; dz < 13; dz++) {
      drawLayer(
        dz,
        c => {
          if (dz <= 4) {
            disc(c, 11.5, 16.5, 6.2, '#7d838b');
            if (dz >= 2) {
              disc(c, 11.5, 16.5, 4.5, '#61c2d0');
              if (dz === 4) {
                px(c, 10, 15, '#9ee7f0');
                rect(c, 13, 17, 2, 2, '#b87d4b');
              }
            }
          }
          if (dz <= 8) {
            rect(c, 3, 2, 18, 9, '#d1a87d');
            rect(c, 18, 2, 3, 9, '#b88e64');
            if (dz <= 4) rect(c, 15, 10, 3, 1, '#d24d40');
            if (dz >= 3 && dz <= 6) rect(c, 6, 10, 6, 1, '#ffd070');
          } else {
            const ins = dz - 9;
            rect(c, 2 + ins, 1 + ins, 10 - ins, 11 - ins * 2, shadeHex(roofHex, 0.98 + ins * 0.05));
            rect(c, 12, 1 + ins, 10 - ins, 11 - ins * 2, shadeHex(roofHex, 0.85 + ins * 0.04));
          }
          if (dz <= 5) rect(c, 20, 12, 1, 9, '#91744e');
          if (dz <= 5) rect(c, 18, 19, 2, 2, dz === 4 ? '#ffab54' : '#898e96');
        },
        c => {
          if (dz >= 3 && dz <= 6) rect(c, 6, 10, 6, 1, '#ffd470');
          if (dz === 4) rect(c, 18, 19, 2, 2, '#ff9842');
        }
      );
    }
  } else if (b.type === 'shrine') {
    for (let dz = 0; dz < 16; dz++) {
      drawLayer(
        dz,
        c => {
          if (dz === 0) rect(c, 8, 2, 8, 20, '#d0cabd');
          if (dz <= 10) {
            rect(c, 6, 17, 2, 3, '#be5247');
            rect(c, 16, 17, 2, 3, '#be5247');
          }
          if (dz === 8) rect(c, 4, 17, 16, 2, '#be5247');
          if (dz === 11) rect(c, 3, 17, 18, 3, '#cd5e52');
          if (dz === 12) {
            rect(c, 2, 17, 20, 3, '#333840');
            px(c, 2, 16, '#333840');
            px(c, 21, 16, '#333840');
          }
          if (dz <= 7) rect(c, 7, 3, 10, 7, '#a36b42');
          if (dz >= 3 && dz <= 5) rect(c, 11, 9, 2, 2, '#f0ca59');
          if (dz >= 8 && dz <= 12) {
            const ins = dz - 8;
            rect(c, 5 + ins, 2 + ins, 14 - ins * 2, 10 - ins * 2, '#3c414a');
          }
          if (dz <= 5) {
            rect(c, 4, 11, 2, 2, dz === 3 ? '#ffac54' : '#8c9199');
            rect(c, 18, 11, 2, 2, dz === 3 ? '#ffac54' : '#8c9199');
          }
        },
        c => {
          if (dz === 3) {
            rect(c, 4, 11, 2, 2, '#ff9c42');
            rect(c, 18, 11, 2, 2, '#ff9c42');
          }
        }
      );
    }
  } else if (b.type === 'lighthouse') {
    for (let dz = 0; dz < 25; dz++) {
      drawLayer(
        dz,
        c => {
          if (dz <= 3) {
            disc(c, 12, 12, 7.6, '#898e96');
            if (dz <= 1) rect(c, 10, 18, 4, 4, '#bab4a8');
          } else if (dz <= 18) {
            const band = Math.floor((dz - 4) / 4);
            const r = 6.2 - (dz - 4) * 0.14;
            disc(c, 12, 12, r, band % 2 === 0 ? '#eeeae0' : '#be5045');
            if (dz === 9 || dz === 14) px(c, 12, 12 + Math.round(r), '#2e333a');
          } else if (dz === 19) {
            disc(c, 12, 12, 5.1, '#363b42');
          } else if (dz <= 22) {
            disc(c, 12, 12, 3.2, '#fff2b8');
          } else if (dz === 23) {
            disc(c, 12, 12, 3.5, '#be5045');
          } else {
            disc(c, 12, 12, 1.5, '#f0ce6b');
          }
        },
        c => {
          if (dz >= 20 && dz <= 22) disc(c, 12, 12, 3.4, '#ffe27a');
        }
      );
    }
  }
}

function bakeNatureTile(gx, gz, tile, ox, oy, staticLayers, layerFlags) {
  const topGround = levelTopLayer(tile.level);
  const baseZ = topGround + 1;
  const type = tile.nature.type || 'sakura';
  const seed = tile.nature.seed || (gx * 17 + gz * 31);

  if (type === 'flowers') {
    markLayer(layerFlags, baseZ);
    markLayer(layerFlags, baseZ + 1);
    const c0 = baseZ < MAX_LAYERS ? getSliceCtx(staticLayers, baseZ) : null;
    const c1 = baseZ + 1 < MAX_LAYERS ? getSliceCtx(staticLayers, baseZ + 1) : null;
    if (c0) {
      disc(c0, ox + 7, oy + 9, 3.2, '#5c914d');
      disc(c0, ox + 16, oy + 14, 3.5, '#528544');
      disc(c0, ox + 13, oy + 7, 2.5, '#669c56');
    }
    if (c1) {
      for (const [fx, fy, fc] of [
        [6, 9, '#f6b3c6'], [8, 8, '#ffffff'], [15, 14, '#f2d05a'],
        [17, 13, '#f6b3c6'], [13, 7, '#d8b7f5'], [11, 16, '#ffffff'],
      ]) {
        px(c1, ox + fx, oy + fy, fc);
      }
    }
    return;
  }

  bakeGroundShadow(staticLayers, topGround, ox, oy, 6, 6, 12, 12);
  if (type === 'sakura') {
    const gCtx = getSliceCtx(staticLayers, topGround);
    for (let i = 0; i < 6; i++) {
      const lx = ox + 4 + Math.floor(hash2(seed + i, 1) * 16);
      const ly = oy + 4 + Math.floor(hash2(seed + i, 2) * 16);
      px(gCtx, lx, ly, '#f9c7d5');
    }
  }

  if (type === 'pine') {
    for (let dz = 0; dz < 16; dz++) {
      const z = baseZ + dz;
      if (z >= MAX_LAYERS) break;
      markLayer(layerFlags, z);
      const ctx = getSliceCtx(staticLayers, z);
      if (dz <= 4) {
        rect(ctx, ox + 11, oy + 11, 2, 2, '#694a38');
      }
      if (dz >= 4) {
        const tier = (dz - 4) % 4;
        const r = Math.max(1.4, 7.0 - (dz - 4) * 0.45 - tier * 0.35);
        disc(ctx, ox + 12, oy + 12, r, tier >= 2 ? '#467358' : '#335943');
      }
    }
    return;
  }

  const shades = type === 'sakura'
    ? ['#df8ba6', '#f2a4bc', '#fabcd0', '#ffd5e2', '#fff0f5']
    : ['#994836', '#b85a42', '#cc7448', '#d99557', '#e5b46e'];

  for (let dz = 0; dz < 16; dz++) {
    const z = baseZ + dz;
    if (z >= MAX_LAYERS) break;
    markLayer(layerFlags, z);
    const ctx = getSliceCtx(staticLayers, z);
    if (dz <= 6) {
      const leanX = dz >= 4 ? ((seed % 3) - 1) : 0;
      rect(ctx, ox + 11 + leanX, oy + 11, 2, 2, '#634433');
    }
    if (dz >= 6) {
      const t = (dz - 6) / 9;
      const rMain = 3.6 + Math.sin(t * Math.PI) * 4.4;
      const cx = ox + 12 + ((seed % 3) - 1);
      const cy = oy + 12 + (((seed >> 2) % 3) - 1);
      const cIdx = Math.min(4, Math.floor((dz - 6) / 2));
      disc(ctx, cx, cy, rMain, shades[cIdx]);
      if (dz >= 8 && dz <= 13) {
        disc(ctx, cx - 3, cy - 1, rMain * 0.62, shades[Math.min(4, cIdx + 1)]);
        disc(ctx, cx + 3, cy + 2, rMain * 0.65, shades[Math.max(0, cIdx - 1)]);
      }
      if (dz >= 11) {
        px(ctx, cx - 2, cy - 2, shades[4]);
        px(ctx, cx + 1, cy - 2, shades[4]);
      }
    }
  }
}

export class DynamicSpriteCache {
  constructor() {
    this.trains = {};
    this.crossingFrames = [];
    this.boat = [];
    this.gulls = [[], [], []];
    this.villagers = [];
    this.buildAll();
  }

  buildAll() {
    for (const skin of TRAIN_SKINS) {
      this.trains[skin.id] = {
        lead: this.buildTrainCarSlices(skin, true),
        rear: this.buildTrainCarSlices(skin, false),
      };
    }

    for (let f = 0; f <= 6; f++) {
      const closedFrac = f / 6;
      const layers = [];
      for (let dz = 0; dz < 7; dz++) {
        const c = createCanvas(VOX, VOX);
        const ctx = c.getContext('2d');
        if (dz <= 6) {
          rect(ctx, 3, 3, 2, 2, '#e8b63d');
          rect(ctx, 19, 19, 2, 2, '#e8b63d');
        }
        const armZ = Math.round(2 + (1 - closedFrac) * 4);
        if (dz === armZ) {
          const span = Math.round(3 + closedFrac * 13);
          for (let i = 0; i < span; i++) {
            const col = (i % 4 < 2) ? '#f4cc4e' : '#30343a';
            px(ctx, 4 + i, 4, col);
            px(ctx, 20 - i, 19, col);
          }
        }
        layers.push(c);
      }
      this.crossingFrames.push(layers);
    }

    for (let dz = 0; dz < 5; dz++) {
      const c = createCanvas(18, 18);
      const ctx = c.getContext('2d');
      if (dz <= 1) {
        rect(ctx, 4, 6, 9, 6, '#8f5934');
        rect(ctx, 13, 7, 2, 4, '#a16840');
        px(ctx, 15, 8, '#a16840');
      } else if (dz === 2) {
        rect(ctx, 5, 6, 6, 6, '#e8dfd0');
      } else {
        rect(ctx, 5, 7, 5, 4, '#f5efe4');
        if (dz === 4) px(ctx, 12, 8, '#ffd46e');
      }
      this.boat.push(c);
    }

    for (let frame = 0; frame < 3; frame++) {
      const arr = [];
      for (let dz = 0; dz < 2; dz++) {
        const c = createCanvas(12, 12);
        const ctx = c.getContext('2d');
        if (dz === 0) {
          rect(ctx, 4, 5, 5, 2, '#ffffff');
          px(ctx, 9, 5, '#e8a84a');
          if (frame === 1) rect(ctx, 5, 1, 2, 10, '#eef5fa');
        } else if (dz === 1 && frame === 0) {
          rect(ctx, 5, 2, 2, 2, '#ffffff');
          rect(ctx, 5, 8, 2, 2, '#ffffff');
        } else if (dz === 0 && frame === 2) {
          rect(ctx, 5, 3, 2, 6, '#e2ebf2');
        }
        arr.push(c);
      }
      this.gulls[frame] = arr;
    }

    const coats = ['#e07a5f', '#81b29a', '#f2cc8f', '#6d9dc5', '#e5989b', '#9b8ec4'];
    for (const col of coats) {
      const arr = [];
      for (let dz = 0; dz < 4; dz++) {
        const c = createCanvas(8, 8);
        const ctx = c.getContext('2d');
        if (dz <= 1) rect(ctx, 3, 3, 2, 2, col);
        else if (dz === 2) rect(ctx, 3, 3, 2, 2, '#f7d8c0');
        else px(ctx, 3, 3, shadeHex(col, 0.75));
        arr.push(c);
      }
      this.villagers.push(arr);
    }
  }

  buildTrainCarSlices(skin, isLead) {
    const S = 24;
    const base = [];
    const glow = [];

    for (let dz = 0; dz < 8; dz++) {
      const c = createCanvas(S, S);
      const ctx = c.getContext('2d');
      const g = createCanvas(S, S);
      const gCtx = g.getContext('2d');

      if (skin.isSteam && isLead) {
        if (dz === 0) {
          rect(ctx, 4, 9, 16, 6, '#26292e');
        } else if (dz <= 4) {
          rect(ctx, 3, 8, 6, 8, skin.primary);
          rect(ctx, 9, 9, 11, 6, '#2e3238');
          if (dz === 2 || dz === 3) {
            rect(ctx, 12, 9, 1, 6, skin.accent);
            rect(ctx, 16, 9, 1, 6, skin.accent);
          }
          if (dz === 3) {
            rect(ctx, 20, 11, 2, 2, '#fff2b0');
            rect(gCtx, 20, 11, 2, 2, '#ffe885');
          }
        } else if (dz === 5) {
          rect(ctx, 3, 8, 6, 8, skin.roof);
          rect(ctx, 17, 11, 2, 2, '#222429');
        } else if (dz === 6) {
          rect(ctx, 17, 11, 2, 2, '#222429');
        }
      } else {
        if (dz === 0) {
          rect(ctx, 5, 9, 14, 6, '#282c32');
        } else if (dz <= 2) {
          rect(ctx, 3, 8, 18, 8, dz === 2 ? skin.primary : shadeHex(skin.primary, 0.9));
          if (dz === 2) {
            rect(ctx, 3, 8, 18, 1, skin.accent);
            rect(ctx, 3, 15, 18, 1, skin.accent);
            if (isLead) {
              rect(ctx, 20, 11, 1, 2, '#fff5ba');
              rect(gCtx, 20, 11, 1, 2, '#ffe880');
            }
          }
        } else if (dz <= 4) {
          rect(ctx, 3, 8, 18, 8, skin.secondary);
          for (const wx of [5, 10, 15]) {
            rect(ctx, wx, 8, 3, 1, '#ffd978');
            rect(ctx, wx, 15, 3, 1, '#ffd978');
            rect(gCtx, wx, 8, 3, 1, '#ffd978');
            rect(gCtx, wx, 15, 3, 1, '#ffd978');
          }
          rect(ctx, 20, 9, 1, 6, '#ffd978');
          rect(gCtx, 20, 9, 1, 6, '#ffd978');
          rect(ctx, 3, 10, 1, 4, '#ffd978');
          rect(gCtx, 3, 10, 1, 4, '#ffd978');
        } else if (dz === 5) {
          rect(ctx, 4, 8, 16, 8, skin.secondary);
        } else if (dz === 6) {
          rect(ctx, 4, 8, 16, 8, skin.roof);
          rect(ctx, 9, 10, 6, 4, '#e6e4dc');
        } else if (dz === 7 && isLead) {
          rect(ctx, 6, 10, 3, 4, skin.accent);
          px(ctx, 7, 9, '#d6dce3');
          px(ctx, 7, 14, '#d6dce3');
        }
      }

      base.push(c);
      glow.push(g);
    }

    return { base, glow, size: S };
  }
}
