/**
 * P2：紧凑型带校验电车岛短码编解码器（支持 SH2- 18x18 与向后兼容 SH1- 14x14）
 * 借鉴 littlecity.io 的 save.ts 上下文/RLE + FNV-1a 校验思路
 */

import { GRID_SIZE, PALETTES, DIR_E, DIR_W } from './constants.js';
import { isInsideBottle, PORTAL_WEST, PORTAL_EAST } from './railGraph.js';

const _SC_MAGIC_V1 = [0x53, 0x48, 0x01]; // "SH\x01" (14x14)
const _SC_MAGIC_V2 = [0x53, 0x48, 0x02]; // "SH\x02" (18x18)
const _SC_PALETTE_IDS = PALETTES.map(p => p.id);
const _SC_BUILDING_TYPES = ['none', 'station', 'house', 'onsen', 'shrine', 'lighthouse'];
const _SC_NATURE_TYPES = ['none', 'sakura', 'maple', 'pine', 'flowers'];
const _SC_TIMES = ['day', 'sunset', 'night'];
const _SC_WEATHERS = ['clear', 'sakura', 'rain', 'snow'];
const _SC_PRESETS = ['custom', 'bottle', 'valley', 'blank', 'themed'];

function _scFnv1a32(bytes, startIdx = 0) {
  let h = 0x811c9dc5;
  for (let i = startIdx; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function _scToBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  const b64 = typeof btoa === 'function'
    ? btoa(bin)
    : Buffer.from(bytes).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function _scFromBase64Url(str) {
  let b64 = str.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4 !== 0) b64 += '=';
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

export function encodeShareCode(state) {
  const bytes = [];
  bytes.push(_SC_MAGIC_V2[0], _SC_MAGIC_V2[1], _SC_MAGIC_V2[2]);

  const timeIdx = Math.max(0, _SC_TIMES.indexOf(state.prefs?.timeMode || 'day'));
  const weatherIdx = Math.max(0, _SC_WEATHERS.indexOf(state.prefs?.weatherMode || 'sakura'));
  const presetIdx = Math.max(0, _SC_PRESETS.indexOf(state.presetName || 'custom'));
  const metaByte = ((presetIdx & 15) << 4) | ((timeIdx & 3) << 2) | (weatherIdx & 3);
  bytes.push(metaByte);

  const total = GRID_SIZE * GRID_SIZE;
  let emptyRun = 0;
  const flushEmpty = () => {
    while (emptyRun > 0) {
      const chunk = Math.min(255, emptyRun);
      bytes.push(0x00, chunk);
      emptyRun -= chunk;
    }
  };

  for (let i = 0; i < total; i++) {
    const t = state.tiles[i];
    const level = Math.max(0, Math.min(3, Number(t?.level) || 0));
    const trackMask = Number(t?.trackMask) & 15;
    const switchIdx = Number(t?.switchIdx) & 15;
    const road = t?.road ? 1 : 0;
    const bTypeIdx = t?.building ? Math.max(0, _SC_BUILDING_TYPES.indexOf(t.building.type)) : 0;
    const nTypeIdx = !bTypeIdx && t?.nature ? Math.max(0, _SC_NATURE_TYPES.indexOf(t.nature.type)) : 0;
    const hasExtra = (bTypeIdx > 0 || nTypeIdx > 0 || switchIdx > 0) ? 1 : 0;

    if (level === 0 && trackMask === 0 && road === 0 && hasExtra === 0) {
      emptyRun++;
      continue;
    }

    flushEmpty();
    const b0 = (level << 6) | (road << 5) | (hasExtra << 4) | trackMask;
    bytes.push(b0);

    if (hasExtra) {
      if (bTypeIdx > 0) {
        const floorBit = (t.building.floors || 1) >= 2 ? 1 : 0;
        const cIdx = Math.max(0, _SC_PALETTE_IDS.indexOf(t.building.color));
        const b1 = 0x80 | ((bTypeIdx & 7) << 4) | (floorBit << 3) | (cIdx & 7);
        bytes.push(b1);
      } else {
        const b1 = ((nTypeIdx & 7) << 4) | (switchIdx & 15);
        bytes.push(b1);
      }
    }
  }
  flushEmpty();

  const payload = new Uint8Array(bytes);
  const csum = _scFnv1a32(payload, 0);
  const out = new Uint8Array(payload.length + 4);
  out.set(payload, 0);
  out[payload.length] = csum & 0xff;
  out[payload.length + 1] = (csum >>> 8) & 0xff;
  out[payload.length + 2] = (csum >>> 16) & 0xff;
  out[payload.length + 3] = (csum >>> 24) & 0xff;

  return `SH2-${_scToBase64Url(out)}`;
}

export function decodeShareCode(rawStr) {
  if (typeof rawStr !== 'string') {
    return { ok: false, error: '请输入有效的分享码' };
  }
  let clean = rawStr.trim();
  if (!clean) {
    return { ok: false, error: '分享码不能为空' };
  }
  let codeVersion = 0;
  if (clean.startsWith('SH2-')) {
    codeVersion = 2;
    clean = clean.slice(4);
  } else if (clean.startsWith('SH1-')) {
    codeVersion = 1;
    clean = clean.slice(4);
  } else {
    return { ok: false, error: '分享码版本前缀不匹配（需 SH2- 或 SH1- 开头）' };
  }

  let raw;
  try {
    raw = _scFromBase64Url(clean);
  } catch {
    return { ok: false, error: '分享码 Base64 解码失败' };
  }
  if (raw.length < 8) {
    return { ok: false, error: '分享码长度不完整' };
  }
  const expectMagic = codeVersion === 2 ? _SC_MAGIC_V2 : _SC_MAGIC_V1;
  if (raw[0] !== expectMagic[0] || raw[1] !== expectMagic[1] || raw[2] !== expectMagic[2]) {
    return { ok: false, error: '分享码魔数格式不正确' };
  }

  const bodyLen = raw.length - 4;
  const expectCsum =
    (raw[bodyLen] |
      (raw[bodyLen + 1] << 8) |
      (raw[bodyLen + 2] << 16) |
      (raw[bodyLen + 3] << 24)) >>>
    0;
  const actualCsum = _scFnv1a32(raw.subarray(0, bodyLen), 0);
  if (expectCsum !== actualCsum) {
    return { ok: false, error: '分享码校验和失败，请确认复制完整' };
  }

  const metaByte = raw[3];
  const presetName = _SC_PRESETS[(metaByte >>> 4) & 15] || 'custom';
  const timeMode = _SC_TIMES[(metaByte >>> 2) & 3] || 'day';
  const weatherMode = _SC_WEATHERS[metaByte & 3] || 'sakura';

  const srcGridSize = codeVersion === 1 ? 14 : GRID_SIZE;
  const total = srcGridSize * srcGridSize;
  const rawTiles = [];
  let cursor = 4;

  while (rawTiles.length < total && cursor < bodyLen) {
    const b0 = raw[cursor++];
    if (b0 === 0x00) {
      if (cursor >= bodyLen) return { ok: false, error: '分享码 RLE 数据截断' };
      const cnt = raw[cursor++];
      for (let k = 0; k < cnt && rawTiles.length < total; k++) {
        rawTiles.push({
          level: 0,
          trackMask: 0,
          switchIdx: 0,
          road: false,
          building: null,
          nature: null,
        });
      }
      continue;
    }

    const level = (b0 >>> 6) & 3;
    const road = Boolean((b0 >>> 5) & 1);
    const hasExtra = Boolean((b0 >>> 4) & 1);
    const trackMask = b0 & 15;

    let switchIdx = 0;
    let building = null;
    let nature = null;
    const idx = rawTiles.length;
    const gx = idx % srcGridSize;
    const gz = Math.floor(idx / srcGridSize);

    if (hasExtra) {
      if (cursor >= bodyLen) return { ok: false, error: '分享码扩展块截断' };
      const b1 = raw[cursor++];
      if (b1 & 0x80) {
        const bType = _SC_BUILDING_TYPES[(b1 >>> 4) & 7];
        const floors = (b1 & 8) ? 2 : 1;
        const color = _SC_PALETTE_IDS[b1 & 7] || 'slate';
        if (bType && bType !== 'none') {
          building = { type: bType, color, floors, variant: (gx + gz) % 3 };
        }
      } else {
        const nType = _SC_NATURE_TYPES[(b1 >>> 4) & 7];
        switchIdx = b1 & 15;
        if (nType && nType !== 'none') {
          nature = { type: nType, seed: gx * 37 + gz * 19 };
        }
      }
    }

    rawTiles.push({
      level,
      trackMask,
      switchIdx,
      road,
      building,
      nature,
    });
  }

  if (rawTiles.length !== total) {
    return { ok: false, error: `分享码地块数量异常（${rawTiles.length}/${total}）` };
  }

  let tiles = rawTiles;
  if (codeVersion === 1) {
    const pad = Math.floor((GRID_SIZE - 14) / 2); // 2
    tiles = Array.from({ length: GRID_SIZE * GRID_SIZE }, () => ({
      level: 0,
      trackMask: 0,
      switchIdx: 0,
      road: false,
      building: null,
      nature: null,
    }));
    for (let lz = 0; lz < 14; lz++) {
      for (let lx = 0; lx < 14; lx++) {
        const nx = lx + pad;
        const nz = lz + pad;
        const src = rawTiles[lz * 14 + lx];
        tiles[nz * GRID_SIZE + nx] = {
          ...src,
          level: isInsideBottle(nx, nz) ? src.level : 0,
        };
      }
    }
    const oldWest = tiles[8 * GRID_SIZE + 2];
    if (oldWest && (oldWest.trackMask & DIR_W)) {
      tiles[8 * GRID_SIZE + 1].trackMask |= DIR_W | DIR_E;
      tiles[PORTAL_WEST.gz * GRID_SIZE + PORTAL_WEST.gx].trackMask |= DIR_W | DIR_E;
    }
    const oldEast = tiles[8 * GRID_SIZE + 15];
    if (oldEast && (oldEast.trackMask & DIR_E)) {
      tiles[8 * GRID_SIZE + 16].trackMask |= DIR_W | DIR_E;
      tiles[PORTAL_EAST.gz * GRID_SIZE + PORTAL_EAST.gx].trackMask |= DIR_W | DIR_E;
    }
  } else {
    for (let i = 0; i < tiles.length; i++) {
      const gx = i % GRID_SIZE;
      const gz = Math.floor(i / GRID_SIZE);
      if (!isInsideBottle(gx, gz)) tiles[i].level = 0;
    }
  }

  return {
    ok: true,
    tiles,
    presetName,
    timeMode,
    weatherMode,
  };
}
