/**
 * P0 + P1 交互体验与节能辅助模块
 * - 语义化悬停预览与涌现提示（海上栈桥 / 穿山隧道 / 樱花道口 / 太鼓桥 / 临轨小站）
 * - Alt + 左键吸管取样（同步工具与屋顶色板）
 * - 陪伴小窗 / 失焦 / 静置 10 秒自动 30fps 节流（键鼠一动瞬时回满 60fps）
 * - 顶部横幅与 Toast 防遮挡联动状态
 */

import { DIR_E, DIR_W, LEVEL_H, WATER_Y } from './constants.js';
import { gridToWorld, isInsideBottle, isTaikoBridge, PORTAL_EAST, PORTAL_WEST } from './railGraph.js';
import {
  isWalkableRoadTile,
  getRoadWalkLevel,
  canStepBetweenRoadTiles,
  sampleRoadSurfaceY,
} from './sceneRules.js';

export const HOLD_DEMOLISH_MS = 1500;
export const HOLD_RING_DELAY_MS = 220;

export function canTileBeDemolished(tile, gx, gz) {
  if (!tile || !isInsideBottle(gx, gz)) return false;
  if (tile.building || tile.nature || tile.road || tile.level > 0) return true;
  if (tile.trackMask > 0) {
    if (gx === PORTAL_WEST.gx && gz === PORTAL_WEST.gz && tile.trackMask === DIR_W) return false;
    if (gx === PORTAL_EAST.gx && gz === PORTAL_EAST.gz && tile.trackMask === DIR_E) return false;
    return true;
  }
  return false;
}

export function computeHoldDemolishState(
  elapsedMs,
  durationMs = HOLD_DEMOLISH_MS,
  showDelayMs = HOLD_RING_DELAY_MS
) {
  const dur = Math.max(100, Number(durationMs) || HOLD_DEMOLISH_MS);
  const delay = Math.max(0, Number(showDelayMs) || 0);
  const elapsed = Math.max(0, Number(elapsedMs) || 0);
  const completed = elapsed >= dur;
  const visible = elapsed >= delay && !completed;
  const progress = Math.max(0, Math.min(1, elapsed / dur));
  const remainingSec = Math.max(0, (dur - elapsed) / 1000);
  return { visible, completed, progress, remainingSec };
}

const _UX_DIRS = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

const _UX_TOOL_LABELS = {
  terrain: '地形/海面',
  track: '铁轨',
  road: '石板小路',
  station: '小车站',
  house: '町屋/小店',
  onsen: '温泉旅馆',
  shrine: '神社鸟居',
  lighthouse: '海边灯塔',
  nature: '樱花自然',
};

const _UX_NATURE_LABELS = {
  sakura: '🌸 樱花树',
  maple: '🍁 红枫',
  pine: '🌲 海松',
  flowers: '🌼 野花',
};

function _uxHasAdjacentTrack(state, gx, gz) {
  for (const [dx, dz] of _UX_DIRS) {
    const nb = state.getTile(gx + dx, gz + dz);
    if (nb && nb.trackMask > 0) return true;
  }
  return false;
}

export function computeHoverPreview(state, gx, gz, currentTool, currentColor, natureVariant = 'sakura') {
  if (!state || !isInsideBottle(gx, gz)) return null;
  const tile = state.getTile(gx, gz);
  if (!tile) return null;

  if (currentTool === 'erase') {
    let badgeText = '× 无可拆除';
    const hasTopOverlay = Boolean(tile.building || tile.nature || tile.road);
    if (tile.building) badgeText = (tile.level >= 2 && tile.trackMask > 0) ? '🧹 长按拆山顶建筑' : '🧹 长按拆建筑';
    else if (tile.nature) badgeText = (tile.level >= 2 && tile.trackMask > 0) ? '🧹 长按移山顶植被' : '🧹 长按移植物';
    else if (tile.road) badgeText = (tile.level >= 2 && tile.trackMask > 0) ? '🧹 长按拆山顶小路' : '🧹 长按拆小路';
    else if (tile.trackMask > 0) {
      const protectedPortal =
        (gx === PORTAL_WEST.gx && gz === PORTAL_WEST.gz && tile.trackMask === DIR_W) ||
        (gx === PORTAL_EAST.gx && gz === PORTAL_EAST.gz && tile.trackMask === DIR_E);
      badgeText = protectedPortal ? '× 门环入口保留' : '🧹 长按拆铁轨';
    } else if (tile.level > 0 && !hasTopOverlay) {
      badgeText = '🧹 长按降地形';
    }
    return {
      colorHex: '#e0584c',
      fillRgba: 'rgba(224, 88, 76, 0.22)',
      badgeText,
      topY: tile.level === 0 ? WATER_Y : tile.level * LEVEL_H,
    };
  }

  if (currentTool === 'terrain') {
    if (tile.level === 0) {
      return {
        colorHex: '#6cc962',
        fillRgba: 'rgba(108, 201, 98, 0.24)',
        badgeText: '⛰️ 浮出海岛',
        topY: WATER_Y,
      };
    }
    if (tile.level < 3) {
      return {
        colorHex: '#58b852',
        fillRgba: 'rgba(88, 184, 82, 0.24)',
        badgeText: `⛰️ 抬升山丘 Lv.${tile.level + 1}`,
        topY: tile.level * LEVEL_H,
      };
    }
    return {
      colorHex: '#8c98a8',
      fillRgba: 'rgba(140, 152, 168, 0.22)',
      badgeText: '⛰️ 山巅（右键降）',
      topY: tile.level * LEVEL_H,
    };
  }

  if (currentTool === 'track') {
    if (tile.level === 0) {
      return {
        colorHex: '#4ea6e8',
        fillRgba: 'rgba(78, 166, 232, 0.25)',
        badgeText: '🌉 海上栈桥',
        topY: WATER_Y,
      };
    }
    if (tile.level >= 2) {
      const hasRoofDecor = (tile.building && tile.building.type !== 'station') || tile.nature || tile.road;
      return {
        colorHex: '#cf7644',
        fillRgba: 'rgba(207, 118, 68, 0.26)',
        badgeText: hasRoofDecor ? '🚇 穿山隧道（留山顶）' : '🚇 穿山隧道',
        topY: tile.level * LEVEL_H,
      };
    }
    if (tile.road) {
      return {
        colorHex: '#f0b83c',
        fillRgba: 'rgba(240, 184, 60, 0.26)',
        badgeText: '🚧 樱花道口',
        topY: tile.level * LEVEL_H,
      };
    }
    return {
      colorHex: '#76c468',
      fillRgba: 'rgba(118, 196, 104, 0.24)',
      badgeText: '🛤️ 铺设铁轨',
      topY: tile.level * LEVEL_H,
    };
  }

  if (currentTool === 'road') {
    if (tile.level === 0) {
      return {
        colorHex: '#e05a47',
        fillRgba: 'rgba(224, 90, 71, 0.25)',
        badgeText: '⛩️ 朱红太鼓桥',
        topY: WATER_Y,
      };
    }
    if (tile.trackMask > 0 && tile.level < 2) {
      return {
        colorHex: '#f0b83c',
        fillRgba: 'rgba(240, 184, 60, 0.26)',
        badgeText: '🚧 樱花道口',
        topY: tile.level * LEVEL_H,
      };
    }
    if (tile.level >= 2) {
      return {
        colorHex: '#d6c19e',
        fillRgba: 'rgba(214, 193, 158, 0.25)',
        badgeText: tile.trackMask > 0 ? '🪜 隧道顶石阶' : '🪜 山坡石阶',
        topY: tile.level * LEVEL_H,
      };
    }
    return {
      colorHex: '#e0d2b6',
      fillRgba: 'rgba(224, 210, 182, 0.24)',
      badgeText: '🧱 石板小路',
      topY: tile.level * LEVEL_H,
    };
  }

  const baseTop = tile.level === 0 ? WATER_Y : tile.level * LEVEL_H;
  const onTunnel = tile.level >= 2 && tile.trackMask > 0;
  if (currentTool === 'station') {
    const nearTrack = _uxHasAdjacentTrack(state, gx, gz);
    return {
      colorHex: '#52a8e8',
      fillRgba: 'rgba(82, 168, 232, 0.25)',
      badgeText: nearTrack ? '🚉 临轨小站' : '🚉 小车站（需邻轨）',
      topY: baseTop,
    };
  }
  if (currentTool === 'house') {
    let badgeText = onTunnel ? '🏮 隧道顶町屋' : '🏮 町屋 / 小店';
    if (tile.building?.type === 'house') {
      badgeText = (tile.building.floors || 1) === 1 ? '🏮 再点叠高 2 层' : '🏮 切换样式';
    }
    return {
      colorHex: '#f29b4b',
      fillRgba: 'rgba(242, 155, 75, 0.25)',
      badgeText,
      topY: baseTop,
    };
  }
  if (currentTool === 'onsen') {
    return {
      colorHex: '#f07c64',
      fillRgba: 'rgba(240, 124, 100, 0.25)',
      badgeText: onTunnel ? '♨️ 隧道顶温泉' : '♨️ 温泉旅馆',
      topY: baseTop,
    };
  }
  if (currentTool === 'shrine') {
    return {
      colorHex: '#de4d3f',
      fillRgba: 'rgba(222, 77, 63, 0.25)',
      badgeText: onTunnel ? '⛩️ 隧道顶神社' : '⛩️ 神社鸟居',
      topY: baseTop,
    };
  }
  if (currentTool === 'lighthouse') {
    return {
      colorHex: '#f0a442',
      fillRgba: 'rgba(240, 164, 66, 0.25)',
      badgeText: onTunnel ? '🗼 隧道顶灯塔' : '🗼 海边灯塔',
      topY: baseTop,
    };
  }
  if (currentTool === 'nature') {
    const label = _UX_NATURE_LABELS[natureVariant] || '🌸 樱花树';
    return {
      colorHex: '#f28ab2',
      fillRgba: 'rgba(242, 138, 178, 0.25)',
      badgeText: onTunnel ? `${label}（隧道顶）` : label,
      topY: baseTop,
    };
  }

  return null;
}

export function pickSampleFromTile(tile) {
  if (!tile) return null;
  if (tile.building?.type) {
    const toolId = tile.building.type;
    return {
      toolId,
      colorId: tile.building.color || null,
      label: _UX_TOOL_LABELS[toolId] || toolId,
    };
  }
  if (tile.nature) {
    return {
      toolId: 'nature',
      colorId: null,
      variant: tile.nature.type || 'sakura',
      label: _UX_TOOL_LABELS.nature,
    };
  }
  if (tile.trackMask > 0) {
    return {
      toolId: 'track',
      colorId: null,
      label: _UX_TOOL_LABELS.track,
    };
  }
  if (tile.road) {
    return {
      toolId: 'road',
      colorId: null,
      label: _UX_TOOL_LABELS.road,
    };
  }
  if (tile.level > 0) {
    return {
      toolId: 'terrain',
      colorId: null,
      label: _UX_TOOL_LABELS.terrain,
    };
  }
  return null;
}

export function createIdlePowerLimiter() {
  let lastInteractMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  let compactMode = false;
  let windowBlurred = false;
  let lastRenderMs = 0;

  return {
    markActive() {
      lastInteractMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    },
    setCompact(flag) {
      compactMode = Boolean(flag);
      lastRenderMs = 0;
    },
    setBlurred(flag) {
      windowBlurred = Boolean(flag);
      if (!windowBlurred) {
        lastInteractMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      }
    },
    shouldSkipFrame(nowMs = (typeof performance !== 'undefined' ? performance.now() : Date.now())) {
      const lowPower = compactMode || windowBlurred || (nowMs - lastInteractMs > 10000);
      if (lowPower && (nowMs - lastRenderMs < 32)) {
        return true;
      }
      lastRenderMs = nowMs;
      return false;
    },
    isLowPower(nowMs = (typeof performance !== 'undefined' ? performance.now() : Date.now())) {
      return compactMode || windowBlurred || (nowMs - lastInteractMs > 10000);
    },
  };
}

export function syncTopBannerBodyClass() {
  if (typeof document === 'undefined') return false;
  const ids = ['follow-banner', 'roam-banner', 'grow-banner', 'possess-banner'];
  const anyVisible = ids.some(id => {
    const el = document.getElementById(id);
    return Boolean(el && !el.classList.contains('hidden'));
  });
  document.body.classList.toggle('has-top-banner', anyVisible);
  return anyVisible;
}

const _UX_LIGHT_PRIORITY = {
  station: 5,
  onsen: 4,
  shrine: 3,
  house: 2,
  lighthouse: 1,
};

/**
 * 依据岛上实际建造的建筑聚落，挑出最多 6 个间距合理的夜间暖光点坐标
 */
export function pickTownLightPositions(state, maxLights = 6, minSpacing = 2.6) {
  if (!state || !state.tiles) return [];
  const cap = Math.max(0, maxLights | 0);
  if (cap === 0) return [];
  const minDistSq = Math.max(0.01, Number(minSpacing) || 2.6) ** 2;

  const candidates = [];
  for (let z = 0; z < state.size; z++) {
    for (let x = 0; x < state.size; x++) {
      if (!isInsideBottle(x, z)) continue;
      const tile = state.getTile(x, z);
      if (!tile || !tile.building) continue;
      const weight = _UX_LIGHT_PRIORITY[tile.building.type] || 1;
      const { wx, wz } = gridToWorld(x, z);
      const centerBias = 1 / (1 + (wx * wx + wz * wz) * 0.01);
      candidates.push({
        x: wx,
        y: Math.max(WATER_Y, tile.level * LEVEL_H) + 0.95,
        z: wz,
        weight: weight + centerBias * 0.25,
      });
    }
  }

  candidates.sort((a, b) => b.weight - a.weight);

  const picked = [];
  for (const c of candidates) {
    if (picked.length >= cap) break;
    const tooClose = picked.some(p => {
      const dx = p.x - c.x;
      const dz = p.z - c.z;
      return dx * dx + dz * dz < minDistSq;
    });
    if (!tooClose) picked.push(c);
  }

  if (picked.length < cap && picked.length < candidates.length) {
    const halfDistSq = minDistSq * 0.25;
    for (const c of candidates) {
      if (picked.length >= cap) break;
      if (picked.includes(c)) continue;
      const tooClose = picked.some(p => {
        const dx = p.x - c.x;
        const dz = p.z - c.z;
        return dx * dx + dz * dz < halfDistSq;
      });
      if (!tooClose) picked.push(c);
    }
  }

  return picked;
}

/**
 * 计算径向椭圆微缩模型（Radial Tilt-Shift Miniature）滤镜参数：
 * 围绕画面中心清晰椭圆向外平滑过渡到丝滑高斯散景，并配合聚焦区微观色彩增益
 */
export function computeMiniatureDofParams(camDist, opts = {}) {
  const dist = Math.max(2.0, Number(camDist) || 34);
  const tier = Number.isFinite(opts.tier) ? opts.tier : 3;
  const closeMacro = Boolean(opts.isMacro || opts.followCam || opts.roamMode || opts.possessing);

  if (closeMacro) {
    return {
      focalDistance: dist,
      radialInner: 0.16,
      radialOuter: 0.44,
      ellipseAspect: 0.80,
      bandInnerY: 0.19,
      bandOuterY: 0.435,
      bandInnerX: 0.37,
      bandOuterX: 0.50,
      edgeBlurX: 0.80,
      blurSpread: tier <= 1 ? 1.55 : 2.75,
      focusBand: 0.19,
      cocRamp: 0.245,
      maxBlurPx: tier <= 1 ? 5.2 : 9.8,
    };
  }
  return {
    focalDistance: dist,
    radialInner: 0.21,
    radialOuter: 0.54,
    ellipseAspect: 0.72,
    bandInnerY: 0.24,
    bandOuterY: 0.455,
    bandInnerX: 0.41,
    bandOuterX: 0.51,
    edgeBlurX: 0.74,
    blurSpread: tier <= 1 ? 1.55 : 2.45,
    focusBand: 0.24,
    cocRamp: 0.215,
    maxBlurPx: tier <= 1 ? 5.0 : 9.6,
  };
}

/**
 * 为普通小居民从起点道路格收集 1~4 格连通石板小路折返巡游路径（排除铁轨格）
 */
export function buildVillagerWalkPath(state, startX, startZ, maxLen = 4) {
  if (!state || !state.inBounds(startX, startZ)) return [];
  const t0 = state.getTile(startX, startZ);
  if (!t0 || !t0.road || t0.level < 1 || t0.trackMask) return [];

  const path = [{
    x: startX,
    z: startZ,
    ...gridToWorld(startX, startZ),
    y: t0.level * LEVEL_H + 0.015,
  }];
  const visited = new Set([`${startX},${startZ}`]);
  const cap = Math.max(1, maxLen | 0);
  let cx = startX;
  let cz = startZ;

  while (path.length < cap) {
    let picked = null;
    for (const [dx, dz] of _UX_DIRS) {
      const nx = cx + dx;
      const nz = cz + dz;
      const key = `${nx},${nz}`;
      if (visited.has(key) || !state.inBounds(nx, nz)) continue;
      const nb = state.getTile(nx, nz);
      if (nb && nb.road && nb.level >= 1 && !nb.trackMask) {
        picked = {
          x: nx,
          z: nz,
          ...gridToWorld(nx, nz),
          y: nb.level * LEVEL_H + 0.015,
        };
        visited.add(key);
        break;
      }
    }
    if (!picked) break;
    path.push(picked);
    cx = picked.x;
    cz = picked.z;
  }
  return path;
}

/**
 * 为普通小居民生成个性化档案（含约 25% 的儿童游客、左右靠边车道与步频差异）
 */
export function pickVillagerProfile(idx = 0) {
  const n = Math.max(0, idx | 0);
  const isChild = n % 4 === 2;
  return {
    isChild,
    archIdx: isChild ? 4 : (n % 4),
    scaleXZ: isChild ? 0.65 : 0.84 + (n % 3) * 0.025,
    scaleY: isChild ? 0.61 : 0.84 + (n % 3) * 0.03,
    speed: isChild ? 0.43 : 0.34 + (n % 3) * 0.05,
    hopFreq: isChild ? 8.2 : 6.2,
    hopAmp: isChild ? 0.019 : 0.014,
    laneSign: n % 2 === 0 ? 1 : -1,
    laneMag: 0.145 + (n % 3) * 0.022,
    initialWalkTimer: 1.6 + ((n * 1.37) % 6.2),
  };
}

/**
 * 计算沿道路切线垂直方向的靠边行人偏移，避免居民走在道路正中线
 */
export function computeVillagerLaneOffset(tx, tz, laneSign = 1, laneMag = 0.16, swayTime = 0, phase = 0) {
  const len = Math.hypot(tx, tz);
  if (len < 1e-5) {
    const fallbackAngle = phase * 1.3;
    const clamped = Math.max(-0.215, Math.min(0.215, laneSign * laneMag));
    return {
      ox: Math.cos(fallbackAngle) * clamped,
      oz: Math.sin(fallbackAngle) * clamped,
    };
  }
  const ux = tx / len;
  const uz = tz / len;
  const nx = -uz;
  const nz = ux;
  const raw = laneSign * laneMag + Math.sin(swayTime * 0.75 + phase) * 0.018;
  const dist = Math.max(-0.215, Math.min(0.215, raw));
  return { ox: nx * dist, oz: nz * dist };
}

/**
 * 按行为类型、儿童/成人身份与当前昼夜天气挑选心情表情
 */
export function pickVillagerMoodEmoji(kind, isChild = false, env = {}, rng = Math.random) {
  let pool;
  if (kind === 'photo') {
    pool = ['📸', '✨'];
  } else if (kind === 'drink') {
    pool = isChild ? ['🧃', '🍦', '🥤'] : ['🥤', '🍵', '😌'];
  } else {
    pool = isChild
      ? ['🎵', '✨', '🎈', '😊', '🚃']
      : ['😊', '🎵', '🌊', '🚃', '✨'];
    if (env.weatherMode === 'sakura') pool = pool.concat(['🌸', '🌸']);
    else if (env.weatherMode === 'rain') pool = pool.concat(['☔', '💧']);
    if (env.timeMode === 'sunset') pool = pool.concat(['🌇']);
    else if (env.timeMode === 'night') pool = pool.concat(['🏮', '🌙']);
  }
  const pick = Math.floor(Math.max(0, Math.min(0.9999, rng())) * pool.length);
  return pool[pick];
}

export function shouldVillagerHoldUmbrella(v, weatherMode = 'clear') {
  if (!v || weatherMode !== 'rain') return false;
  return true;
}

export function shouldEmitSnowFootprint(weatherMode = 'clear', action = 'walk', strideAccum = 0) {
  return weatherMode === 'snow' && action === 'walk' && Number(strideAccum) >= 0.16;
}

/**
 * 步进单个游客行为状态机：巡游行走 <-> 停下拍照(闪光) / 喝水 / 面海看夕阳 / 弹出心情表情包
 */
export function stepVillagerBehavior(v, dt, time = 0, env = {}, rng = Math.random) {
  const stepDt = Math.max(0, Number.isFinite(dt) ? dt : 0);
  const weatherMode = env?.weatherMode || 'clear';
  const timeMode = env?.timeMode || 'day';
  const holdingUmbrella = shouldVillagerHoldUmbrella(v, weatherMode);
  v.actionAge = (v.actionAge || 0) + stepDt;
  v.actionTimer = (v.actionTimer ?? 4) - stepDt;
  v.flashTimer = Math.max(0, (v.flashTimer || 0) - stepDt);
  v.walkEmoteCooldown = Math.max(0, (v.walkEmoteCooldown ?? 6) - stepDt);

  // 刚下起雨时，正在拍照/喝水的游客立刻收手撑伞前行
  if (holdingUmbrella && (v.action === 'photo' || v.action === 'drink' || v.action === 'gaze')) {
    v.action = 'walk';
    v.actionAge = 0;
    v.actionTimer = 4.2 + rng() * 4.5;
  }

  let flashTriggered = false;
  let emoteEmoji = null;

  if (v.action === 'photo') {
    if (v.actionAge >= 0.85 && !v.flashDone) {
      v.flashDone = true;
      v.flashTimer = 0.20;
      flashTriggered = true;
    } else if (v.actionAge >= 1.55 && !v.flash2Done && v.photoDoubleSnap) {
      v.flash2Done = true;
      v.flashTimer = 0.18;
      flashTriggered = true;
    }
    if (v.actionAge >= 1.15 && !v.emoteSent) {
      v.emoteSent = true;
      emoteEmoji = pickVillagerMoodEmoji('photo', v.isChild, env, rng);
    }
    if (v.actionTimer <= 0) {
      v.lastAction = 'photo';
      v.action = 'walk';
      v.actionAge = 0;
      v.actionTimer = 5.2 + rng() * 5.8;
    }
  } else if (v.action === 'drink') {
    if (v.actionAge >= 1.25 && !v.emoteSent) {
      v.emoteSent = true;
      emoteEmoji = pickVillagerMoodEmoji('drink', v.isChild, env, rng);
    }
    if (v.actionTimer <= 0) {
      v.lastAction = 'drink';
      v.action = 'walk';
      v.actionAge = 0;
      v.actionTimer = 5.2 + rng() * 5.8;
    }
  } else if (v.action === 'gaze') {
    if (v.actionAge >= 0.85 && !v.emoteSent) {
      v.emoteSent = true;
      const gazePool = ['🌇', '✨', '🌊'];
      const pick = Math.floor(Math.max(0, Math.min(0.9999, rng())) * gazePool.length);
      emoteEmoji = gazePool[pick];
    }
    if (v.actionTimer <= 0) {
      v.lastAction = 'gaze';
      v.action = 'walk';
      v.actionAge = 0;
      v.actionTimer = 5.4 + rng() * 5.6;
    }
  } else if (v.action === 'emote') {
    if (v.actionAge >= 0.35 && !v.emoteSent) {
      v.emoteSent = true;
      emoteEmoji = pickVillagerMoodEmoji('emote', v.isChild, env, rng);
    }
    if (v.actionTimer <= 0) {
      v.lastAction = 'emote';
      v.action = 'walk';
      v.actionAge = 0;
      v.actionTimer = 5.0 + rng() * 5.5;
    }
  } else {
    v.action = 'walk';
    const rainBoost = holdingUmbrella ? 1.12 : 1.0;
    v.walkDist = (v.walkDist || 0) + stepDt * (v.speed || 0.36) * rainBoost;

    if (v.walkEmoteCooldown <= 0 && v.actionTimer > 1.8) {
      v.walkEmoteCooldown = 10 + rng() * 8;
      if (rng() < 0.24) {
        emoteEmoji = pickVillagerMoodEmoji('walk', v.isChild, env, rng);
      }
    }

    if (v.actionTimer <= 0) {
      if (holdingUmbrella) {
        if (rng() < 0.35) {
          v.action = 'emote';
          v.actionAge = 0;
          v.actionDur = 1.6 + rng() * 0.5;
          v.actionTimer = v.actionDur;
          v.emoteSent = false;
        } else {
          v.action = 'walk';
          v.actionAge = 0;
          v.actionTimer = 4.6 + rng() * 4.8;
        }
      } else {
        const candidates = v.isChild
          ? [
              { kind: 'drink', w: 0.35, dur: 2.6 + rng() * 0.7 },
              { kind: 'emote', w: 0.40, dur: 1.9 + rng() * 0.6 },
              { kind: 'photo', w: 0.25, dur: 2.5 + rng() * 0.6 },
            ]
          : [
              { kind: 'photo', w: 0.38, dur: 2.5 + rng() * 0.6 },
              { kind: 'drink', w: 0.32, dur: 2.6 + rng() * 0.7 },
              { kind: 'emote', w: 0.30, dur: 1.9 + rng() * 0.6 },
            ];
        if (timeMode === 'sunset' && v.hasSeaView) {
          candidates.push({ kind: 'gaze', w: 0.52, dur: 3.1 + rng() * 0.9 });
        }
        const filtered = candidates.filter(c => c.kind !== v.lastAction);
        const totalW = filtered.reduce((s, c) => s + c.w, 0);
        let roll = rng() * totalW;
        let chosen = filtered[0];
        for (const c of filtered) {
          roll -= c.w;
          if (roll <= 0) {
            chosen = c;
            break;
          }
        }
        v.action = chosen.kind;
        v.actionAge = 0;
        v.actionDur = chosen.dur;
        v.actionTimer = chosen.dur;
        v.flashDone = false;
        v.flash2Done = false;
        v.emoteSent = false;
        v.lookSide = rng() < 0.5 ? 1 : -1;
      }
    }
  }

  void time;
  return { flashTriggered, emoteEmoji, holdingUmbrella };
}

function _uxWrapAngle(rad) {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function _uxReverseTrailMeta(pt) {
  let phase = pt.phase || 'inside';
  let entryDir = pt.entryDir || 0;
  let exitDir = pt.exitDir || 0;
  let t = Number.isFinite(pt.t) ? pt.t : 0.5;
  if (phase === 'inside') {
    if (exitDir === 0) {
      entryDir = 0;
      exitDir = pt.entryDir || 0;
    } else if (entryDir === 0) {
      entryDir = pt.exitDir || 0;
      exitDir = 0;
    } else {
      entryDir = pt.exitDir || 0;
      exitDir = pt.entryDir || 0;
    }
    t = Math.max(0.001, Math.min(0.999, 1 - t));
  } else if (phase === 'approach') {
    phase = 'depart';
  } else if (phase === 'depart') {
    phase = 'approach';
  }
  return {
    phase,
    portalSide: pt.portalSide || 'west',
    gx: pt.gx || 0,
    gz: pt.gz || 0,
    entryDir,
    exitDir,
    t,
  };
}

function _uxSampleTrail(arr, targetS) {
  if (!arr || arr.length === 0) return null;
  if (targetS <= arr[0].s) return { ...arr[0], s: targetS };
  const last = arr[arr.length - 1];
  if (targetS >= last.s) return { ...last, s: targetS };

  for (let i = arr.length - 2; i >= 0; i--) {
    if (arr[i].s <= targetS) {
      const a = arr[i];
      const b = arr[i + 1];
      const span = (b.s - a.s) || 1;
      const alpha = (targetS - a.s) / span;
      const dYaw = _uxWrapAngle(b.yaw - a.yaw);
      const sameSeg =
        a.phase === b.phase &&
        a.gx === b.gx &&
        a.gz === b.gz &&
        a.entryDir === b.entryDir &&
        a.exitDir === b.exitDir;
      const metaSrc = alpha >= 0.5 ? b : a;
      const t = sameSeg
        ? (Number(a.t) || 0) + ((Number(b.t) || 0) - (Number(a.t) || 0)) * alpha
        : (Number.isFinite(metaSrc.t) ? metaSrc.t : 0.5);
      return {
        s: targetS,
        x: a.x + (b.x - a.x) * alpha,
        y: a.y + (b.y - a.y) * alpha,
        z: a.z + (b.z - a.z) * alpha,
        yaw: a.yaw + dYaw * alpha,
        phase: metaSrc.phase || 'inside',
        portalSide: metaSrc.portalSide || 'west',
        gx: metaSrc.gx || 0,
        gz: metaSrc.gz || 0,
        entryDir: metaSrc.entryDir || 0,
        exitDir: metaSrc.exitDir || 0,
        t,
      };
    }
  }
  return { ...arr[0], s: targetS };
}

/**
 * 推拉式双端电车无穿透折返：截取 [totalDist - carGap, totalDist] 轨迹并逆序翻转，
 * 使原尾车直接成为新首车（s=0），原首车保留在后方（s=-span），彻底消除穿模掉头。
 */
export function buildReversedPushPullTrail(trail, totalDist, carGap = 0.82) {
  if (!Array.isArray(trail) || trail.length === 0) {
    return { leadPoint: null, reversedTrail: [] };
  }
  const frontS = Number.isFinite(totalDist) ? totalDist : trail[trail.length - 1].s;
  const rearS = frontS - carGap;
  const rearSample = _uxSampleTrail(trail, rearS);
  const frontSample = _uxSampleTrail(trail, frontS);
  if (!rearSample || !frontSample) {
    return { leadPoint: null, reversedTrail: [] };
  }

  const ordered = [rearSample];
  for (const pt of trail) {
    if (pt.s > rearSample.s + 1e-5 && pt.s < frontSample.s - 1e-5) {
      ordered.push(pt);
    }
  }
  if (frontSample.s > rearSample.s + 1e-5) {
    ordered.push(frontSample);
  }

  const reversedTrail = [];
  for (let i = ordered.length - 1; i >= 0; i--) {
    const pt = ordered[i];
    const meta = _uxReverseTrailMeta(pt);
    reversedTrail.push({
      s: rearSample.s - pt.s,
      x: pt.x,
      y: pt.y,
      z: pt.z,
      yaw: _uxWrapAngle(pt.yaw + Math.PI),
      ...meta,
    });
  }
  const leadPoint = reversedTrail[reversedTrail.length - 1];
  return { leadPoint, reversedTrail };
}

/**
 * 行人轻量二维碰撞避让解算（两轮分离 + 静止拍照/喝水者优先让路 + 最大偏移限幅不踩出小路）
 */
export function resolveVillagerCollisions(villagers, dt = 0.016) {
  if (!Array.isArray(villagers) || villagers.length === 0) return;
  const decay = Math.exp(-3.2 * Math.max(0.016, dt));
  for (const v of villagers) {
    v.sepX = (v.sepX || 0) * decay;
    v.sepZ = (v.sepZ || 0) * decay;
    v.px = (v.rawX ?? v.cx ?? 0) + v.sepX;
    v.pz = (v.rawZ ?? v.cz ?? 0) + v.sepZ;
  }

  const len = villagers.length;
  for (let iter = 0; iter < 2; iter++) {
    for (let i = 0; i < len; i++) {
      const a = villagers[i];
      const rA = 0.088 * (a.scaleXZ || 1);
      for (let j = i + 1; j < len; j++) {
        const b = villagers[j];
        if (Math.abs((a.py || 0) - (b.py || 0)) >= 0.25) continue;
        const rB = 0.088 * (b.scaleXZ || 1);
        const minDist = (rA + rB) * 1.18;
        const dx = a.px - b.px;
        const dz = a.pz - b.pz;
        const dist = Math.hypot(dx, dz);
        if (dist >= minDist) continue;

        let nx = 0;
        let nz = 0;
        if (dist > 1e-4) {
          nx = dx / dist;
          nz = dz / dist;
        } else {
          const ang = ((i * 1.9 + j * 2.7) % (Math.PI * 2));
          nx = Math.cos(ang);
          nz = Math.sin(ang);
        }
        const overlap = minDist - dist;
        const aWalk = !a.action || a.action === 'walk';
        const bWalk = !b.action || b.action === 'walk';
        let wA = 0.5;
        let wB = 0.5;
        if (aWalk !== bWalk) {
          wA = aWalk ? 0.85 : 0.15;
          wB = bWalk ? 0.85 : 0.15;
        }

        a.sepX += nx * overlap * wA;
        a.sepZ += nz * overlap * wA;
        b.sepX -= nx * overlap * wB;
        b.sepZ -= nz * overlap * wB;

        const maxSep = 0.22;
        const mA = Math.hypot(a.sepX, a.sepZ);
        if (mA > maxSep) {
          a.sepX = (a.sepX / mA) * maxSep;
          a.sepZ = (a.sepZ / mA) * maxSep;
        }
        const mB = Math.hypot(b.sepX, b.sepZ);
        if (mB > maxSep) {
          b.sepX = (b.sepX / mB) * maxSep;
          b.sepZ = (b.sepZ / mB) * maxSep;
        }

        a.px = (a.rawX ?? a.cx ?? 0) + a.sepX;
        a.pz = (a.rawZ ?? a.cz ?? 0) + a.sepZ;
        b.px = (b.rawX ?? b.cx ?? 0) + b.sepX;
        b.pz = (b.rawZ ?? b.cz ?? 0) + b.sepZ;
      }
    }
  }
}

export const POSSESSION_PHASES = Object.freeze(['walk', 'waitStation', 'ride', 'alight']);
export const STATION_WAIT_TIMEOUT_SEC = 18;

const _LANDMARK_POI_KINDS = new Set(['shrine', 'onsen', 'lighthouse', 'station']);
const _EXTENDED_POI_KINDS = new Set(['lighthouse', 'onsen']);

function _uxExtractCellXY(cell) {
  return Array.isArray(cell) ? [cell[0], cell[1]] : [cell.x, cell.z];
}

/**
 * 创建游客第一人称附身状态（含二期候车/乘车/下车阶段字段）
 */
export function createPossessionState(villagerId) {
  return {
    villagerId,
    phase: 'walk',
    recentPois: [],
    route: [],
    routeIdx: 0,
    segFrac: 0,
    waitTimer: 0,
    yieldAtCrossing: false,
    stationCell: null,
    stationRoadCell: null,
    stationWaitElapsed: 0,
    rideTrainId: null,
    rideCarIdx: 0,
    rideViewMode: 'cabin',
    alightIntent: 'auto',
    stopsRemaining: 0,
    boardedStopSeq: -1,
    lastStopSeqSeen: -1,
    alightElapsed: 0,
    alightFrom: null,
    alightTo: null,
  };
}

/**
 * 收集当前地图上可供附身游客长距离闲逛的兴趣点（摊位、樱花参道、地标建筑、车站、海滨路）
 */
export function collectWanderPois(state, activeScenes = null) {
  if (!state || !state.size || typeof state.getTile !== 'function' || typeof state.inBounds !== 'function') {
    return [];
  }

  const pois = [];
  const seenKeys = new Set();
  const landmarkCells = new Set();

  const addPoi = (kind, x, z, lookX, lookZ) => {
    const key = `${kind}:${x},${z}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    if (kind !== 'coast') landmarkCells.add(`${x},${z}`);
    pois.push({ key, x, z, kind, lookX, lookZ });
  };

  for (const inst of activeScenes?.get?.('summer_festival') || []) {
    for (const c of inst.stallCells || []) {
      if (!c) continue;
      const [sx, sz] = _uxExtractCellXY(c);
      const stallTile = state.getTile(sx, sz);
      if (!stallTile) continue;
      for (const [dx, dz] of _UX_DIRS) {
        const nx = sx + dx;
        const nz = sz + dz;
        if (!state.inBounds(nx, nz)) continue;
        const nb = state.getTile(nx, nz);
        if (isWalkableRoadTile(nb) && nb.level === stallTile.level) {
          addPoi('stall', nx, nz, sx, sz);
        }
      }
    }
  }

  for (const inst of activeScenes?.get?.('sakura_approach') || []) {
    const shrineXY = inst.shrineCell ? _uxExtractCellXY(inst.shrineCell) : null;
    for (const c of inst.roadCells || []) {
      if (!c) continue;
      const [rx, rz] = _uxExtractCellXY(c);
      if (!state.inBounds(rx, rz)) continue;
      const rt = state.getTile(rx, rz);
      if (!isWalkableRoadTile(rt)) continue;

      let lookX = shrineXY ? shrineXY[0] : rx;
      let lookZ = shrineXY ? shrineXY[1] : rz;
      for (const [dx, dz] of _UX_DIRS) {
        const nx = rx + dx;
        const nz = rz + dz;
        if (!state.inBounds(nx, nz)) continue;
        const nb = state.getTile(nx, nz);
        if (nb?.nature?.type === 'sakura') {
          lookX = nx;
          lookZ = nz;
          break;
        }
      }
      addPoi('sakura_approach', rx, rz, lookX, lookZ);
    }
  }

  for (const inst of activeScenes?.get?.('harbor_market') || []) {
    for (const c of inst.marketHouseCells || []) {
      if (!c) continue;
      const [hx, hz] = _uxExtractCellXY(c);
      const houseTile = state.getTile(hx, hz);
      if (!houseTile) continue;
      for (const [dx, dz] of _UX_DIRS) {
        const nx = hx + dx;
        const nz = hz + dz;
        if (!state.inBounds(nx, nz)) continue;
        const nb = state.getTile(nx, nz);
        if (isWalkableRoadTile(nb) && getRoadWalkLevel(nb) === houseTile.level) {
          addPoi('harbor_market', nx, nz, hx, hz);
        }
      }
    }
    for (const c of inst.coastRoadCells || []) {
      if (!c) continue;
      const [rx, rz] = _uxExtractCellXY(c);
      if (!state.inBounds(rx, rz)) continue;
      const rt = state.getTile(rx, rz);
      if (!isWalkableRoadTile(rt)) continue;

      let lookX = rx;
      let lookZ = rz;
      for (const [dx, dz] of _UX_DIRS) {
        const nx = rx + dx;
        const nz = rz + dz;
        if (!state.inBounds(nx, nz)) continue;
        const nb = state.getTile(nx, nz);
        if (nb && nb.level === 0 && !nb.road && !nb.building) {
          lookX = nx;
          lookZ = nz;
          break;
        }
      }
      addPoi('harbor_market', rx, rz, lookX, lookZ);
    }
  }

  for (const inst of activeScenes?.get?.('snow_onsen') || []) {
    const onsenXY = inst.onsenCell ? _uxExtractCellXY(inst.onsenCell) : null;
    for (const c of inst.roadCells || []) {
      if (!c) continue;
      const [rx, rz] = _uxExtractCellXY(c);
      if (!state.inBounds(rx, rz)) continue;
      const rt = state.getTile(rx, rz);
      if (!isWalkableRoadTile(rt)) continue;
      const lookX = onsenXY ? onsenXY[0] : rx;
      const lookZ = onsenXY ? onsenXY[1] : rz;
      addPoi('snow_onsen', rx, rz, lookX, lookZ);
    }
  }

  for (const inst of activeScenes?.get?.('starlight_cape') || []) {
    const lhXY = inst.lighthouseCell ? _uxExtractCellXY(inst.lighthouseCell) : null;
    for (const c of inst.roadCells || []) {
      if (!c) continue;
      const [rx, rz] = _uxExtractCellXY(c);
      if (!state.inBounds(rx, rz)) continue;
      const rt = state.getTile(rx, rz);
      if (!isWalkableRoadTile(rt)) continue;
      const lookX = lhXY ? lhXY[0] : rx;
      const lookZ = lhXY ? lhXY[1] : rz;
      addPoi('starlight_cape', rx, rz, lookX, lookZ);
    }
  }

  for (let z = 0; z < state.size; z++) {
    for (let x = 0; x < state.size; x++) {
      const tile = state.getTile(x, z);
      const bType = tile?.building?.type;
      if (!bType || !_LANDMARK_POI_KINDS.has(bType)) continue;

      let foundAdjacent = false;
      for (const [dx, dz] of _UX_DIRS) {
        const nx = x + dx;
        const nz = z + dz;
        if (!state.inBounds(nx, nz)) continue;
        const nb = state.getTile(nx, nz);
        if (isWalkableRoadTile(nb) && Math.abs(getRoadWalkLevel(nb) - tile.level) <= 1) {
          addPoi(bType, nx, nz, x, z);
          foundAdjacent = true;
        }
      }

      if (!foundAdjacent && _EXTENDED_POI_KINDS.has(bType)) {
        for (let dz = -2; dz <= 2; dz++) {
          for (let dx = -2; dx <= 2; dx++) {
            const dist = Math.abs(dx) + Math.abs(dz);
            if (dist === 0 || dist > 2) continue;
            const nx = x + dx;
            const nz = z + dz;
            if (!state.inBounds(nx, nz)) continue;
            const nb = state.getTile(nx, nz);
            if (isWalkableRoadTile(nb)) {
              addPoi(bType, nx, nz, x, z);
            }
          }
        }
      }
    }
  }

  for (let z = 0; z < state.size; z++) {
    for (let x = 0; x < state.size; x++) {
      const tile = state.getTile(x, z);
      if (!isWalkableRoadTile(tile)) continue;
      if (landmarkCells.has(`${x},${z}`)) continue;
      for (const [dx, dz] of _UX_DIRS) {
        const nx = x + dx;
        const nz = z + dz;
        if (!state.inBounds(nx, nz)) continue;
        const nb = state.getTile(nx, nz);
        if (nb && nb.level === 0 && !nb.road) {
          addPoi('coast', x, z, nx, nz);
          break;
        }
      }
    }
  }

  return pois;
}

/**
 * 基于可步行路网（含道口、石阶与 level-0 太鼓水桥）做 BFS，规划前往兴趣点的长距离最短路径
 */
export function buildWanderRoute(state, startX, startZ, opts = {}) {
  const empty = { path: [], poi: null, key: null };
  if (!state || typeof state.inBounds !== 'function' || !state.inBounds(startX, startZ)) {
    return empty;
  }
  const startTile = state.getTile(startX, startZ);
  if (!isWalkableRoadTile(startTile)) return empty;

  const startKey = `${startX},${startZ}`;
  const visited = new Map();
  visited.set(startKey, { x: startX, z: startZ, parentKey: null, dist: 0 });
  const queue = [startKey];
  let head = 0;
  let farthestEntry = visited.get(startKey);

  while (head < queue.length) {
    const ck = queue[head++];
    const cur = visited.get(ck);
    if (cur.dist > farthestEntry.dist) {
      farthestEntry = cur;
    }
    const curTile = state.getTile(cur.x, cur.z);
    for (const [dx, dz] of _UX_DIRS) {
      const nx = cur.x + dx;
      const nz = cur.z + dz;
      if (!state.inBounds(nx, nz)) continue;
      const nk = `${nx},${nz}`;
      if (visited.has(nk)) continue;
      const nbTile = state.getTile(nx, nz);
      if (!canStepBetweenRoadTiles(curTile, nbTile)) continue;
      const entry = { x: nx, z: nz, parentKey: ck, dist: cur.dist + 1 };
      visited.set(nk, entry);
      queue.push(nk);
    }
  }

  const allPois = collectWanderPois(state, opts?.activeScenes || null);
  const reachablePois = allPois.filter(p => visited.has(`${p.x},${p.z}`));

  let chosenPoi = null;
  let targetKey = null;

  if (reachablePois.length > 0) {
    const nonStartPois = reachablePois.filter(p => !(p.x === startX && p.z === startZ));
    if (nonStartPois.length > 0 || visited.size === 1) {
      const poolAll = nonStartPois.length > 0 ? nonStartPois : reachablePois;
      const recentSet = new Set(Array.isArray(opts?.recentPois) ? opts.recentPois : []);
      const freshPois = poolAll.filter(p => !recentSet.has(p.key));
      const baseCandidates = freshPois.length > 0 ? freshPois : poolAll;
      let candidates = baseCandidates;
      if (opts?.preferStations === true && freshPois.length > 0) {
        candidates = baseCandidates.slice();
        for (const p of baseCandidates) {
          if (p.kind === 'station') candidates.push(p);
        }
      }
      const rngFn = typeof opts?.rng === 'function' ? opts.rng : Math.random;
      const roll = Math.max(0, Math.min(0.999999, Number(rngFn()) || 0));
      chosenPoi = candidates[Math.floor(roll * candidates.length)];
      targetKey = `${chosenPoi.x},${chosenPoi.z}`;
    }
  }

  if (!targetKey) {
    targetKey = `${farthestEntry.x},${farthestEntry.z}`;
  }

  const path = [];
  let traceKey = targetKey;
  while (traceKey) {
    const node = visited.get(traceKey);
    if (!node) break;
    const tile = state.getTile(node.x, node.z);
    const { wx, wz } = gridToWorld(node.x, node.z);
    path.push({
      x: node.x,
      z: node.z,
      wx,
      wz,
      y: sampleRoadSurfaceY(tile, 0.5),
      isTaiko: isTaikoBridge(tile),
      isCrossing: Boolean(tile && tile.trackMask > 0),
    });
    traceKey = node.parentKey;
  }
  path.reverse();

  return {
    path,
    poi: chosenPoi,
    key: chosenPoi ? chosenPoi.key : null,
  };
}

/**
 * 判断游客下一步进入道口格时，是否因道口栏杆放下/闭合而需要停步礼让电车
 */
export function shouldYieldAtCrossing(nextCell, crossings, threshold = 0.15) {
  if (!nextCell || !nextCell.isCrossing || !Array.isArray(crossings) || crossings.length === 0) {
    return false;
  }
  const lim = Number.isFinite(threshold) ? threshold : 0.15;
  const cr = crossings.find(c => c && c.gx === nextCell.x && c.gz === nextCell.z);
  return Boolean(cr && Number(cr.closedAmt || 0) > lim);
}

/**
 * 限幅第一人称附身环顾偏航角（约 ±115°）与俯仰角（约 -25°..+45°）
 */
export function clampPossessLookOffsets(yaw, pitch) {
  const rawYaw = Number.isFinite(yaw) ? yaw : 0;
  const rawPitch = Number.isFinite(pitch) ? pitch : 0;
  return {
    yaw: Math.max(-2.0, Math.min(2.0, rawYaw)),
    pitch: Math.max(-0.44, Math.min(0.78, rawPitch)),
  };
}

/**
 * 推进附身态拖拽环视状态，并在激活或实际旋转镜头时通知上层抑制抬手误触
 */
export function advancePossessLookDrag(drag, clientX, clientY, yaw, pitch, clampFn = clampPossessLookOffsets) {
  if (!drag) {
    return { active: false, rotated: false, suppressTap: false, yaw, pitch };
  }
  if (!drag.active && Math.hypot(clientX - drag.startX, clientY - drag.startY) > 5) {
    drag.active = true;
    drag.activated = true;
    drag.lastX = clientX;
    drag.lastY = clientY;
  }
  if (!drag.active) {
    return {
      active: false,
      rotated: Boolean(drag.rotated),
      suppressTap: Boolean(drag.rotated || drag.activated),
      yaw,
      pitch,
    };
  }
  const dx = clientX - drag.lastX;
  const dy = clientY - drag.lastY;
  drag.lastX = clientX;
  drag.lastY = clientY;
  let nextYaw = yaw;
  let nextPitch = pitch;
  if (dx !== 0 || dy !== 0) {
    drag.rotated = true;
    const sens = drag.pointerType === 'touch' ? 0.0055 : 0.0045;
    const clamp = typeof clampFn === 'function' ? clampFn : clampPossessLookOffsets;
    const clamped = clamp(yaw + dx * sens, pitch + dy * sens);
    nextYaw = clamped.yaw;
    nextPitch = clamped.pitch;
  }
  return {
    active: true,
    rotated: Boolean(drag.rotated),
    suppressTap: Boolean(drag.rotated || drag.activated),
    yaw: nextYaw,
    pitch: nextPitch,
  };
}

/**
 * 松手无拖拽超过 2.0 秒后，将第一人称环顾偏角平滑指数回正至行进方向
 */
export function stepPossessLookReturn(yaw, pitch, idleSec, dt) {
  const y = Number.isFinite(yaw) ? yaw : 0;
  const p = Number.isFinite(pitch) ? pitch : 0;
  const idle = Number.isFinite(idleSec) ? idleSec : 0;
  if (idle < 2.0) return { yaw: y, pitch: p };
  const stepDt = Math.max(0, Number.isFinite(dt) ? dt : 0);
  const k = Math.exp(-2.8 * stepDt);
  return {
    yaw: y * k,
    pitch: p * k,
  };
}

/**
 * 限幅第一人称附身视角 FOV（35°..70°）
 */
export function clampPossessFov(fov) {
  const val = Number.isFinite(fov) ? fov : 50;
  return Math.max(35, Math.min(70, val));
}

/**
 * 挑选距离当前被附身游客最近的下一位游客（优先 2D 距离，缺失坐标时按索引顺位回退）
 */
export function pickNextPossessionVillager(villagers, current) {
  if (!Array.isArray(villagers)) return null;
  const valid = villagers.filter(Boolean);
  if (valid.length < 2) return null;
  const others = valid.filter(v => v !== current);
  if (others.length === 0) return null;

  const hasCur = Boolean(current && Number.isFinite(current.px) && Number.isFinite(current.pz));
  if (hasCur) {
    let best = null;
    let bestDistSq = Infinity;
    for (const v of others) {
      if (!Number.isFinite(v.px) || !Number.isFinite(v.pz)) continue;
      const dx = v.px - current.px;
      const dz = v.pz - current.pz;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        best = v;
      }
    }
    if (best) return best;
  }

  const curIdx = current ? valid.indexOf(current) : -1;
  if (curIdx >= 0) {
    return valid[(curIdx + 1) % valid.length];
  }
  return others[0];
}

/**
 * 选择附身乘车所在车厢索引：蒸汽双节车固定坐客厢(1)，其余电车按当前首车 leadIdx 限幅选取
 */
export function pickRideCarIndex(train) {
  if (train?.skin?.isSteam && Array.isArray(train.cars) && train.cars.length > 1) {
    return 1;
  }
  const maxIdx = Math.max(0, (train?.cars?.length || 1) - 1);
  const rawIdx = Number.isFinite(train?.leadIdx) ? Math.trunc(train.leadIdx) : 0;
  return Math.max(0, Math.min(maxIdx, rawIdx));
}

/**
 * 计算随机乘车站数（全图仅 <=1 座站时乘 1 站，>=2 座站时等概率乘 1 或 2 站）
 */
export function computeStopsToRide(railStationCount, rng = Math.random) {
  if (!(railStationCount > 1)) return 1;
  const rngFn = typeof rng === 'function' ? rng : Math.random;
  return (Number(rngFn()) || 0) < 0.5 ? 1 : 2;
}

/**
 * 扫描车站四邻格，挑选高差 <=1 的可步行道路下车格（优先非道口普通道路）
 */
export function findStationAlightRoadCell(state, stationCell) {
  if (!state || !stationCell || typeof state.inBounds !== 'function' || typeof state.getTile !== 'function') {
    return null;
  }
  const sx = Array.isArray(stationCell) ? stationCell[0] : (stationCell.x ?? stationCell.gx);
  const sz = Array.isArray(stationCell) ? stationCell[1] : (stationCell.z ?? stationCell.gz);
  if (!Number.isInteger(sx) || !Number.isInteger(sz) || !state.inBounds(sx, sz)) {
    return null;
  }
  const stationTile = state.getTile(sx, sz);
  if (!stationTile) return null;

  let bestCrossing = null;
  for (const [dx, dz] of _UX_DIRS) {
    const nx = sx + dx;
    const nz = sz + dz;
    if (!state.inBounds(nx, nz)) continue;
    const nb = state.getTile(nx, nz);
    if (!isWalkableRoadTile(nb)) continue;
    if (Math.abs(getRoadWalkLevel(nb) - stationTile.level) > 1) continue;
    const { wx, wz } = gridToWorld(nx, nz);
    const cell = { x: nx, z: nz, wx, wz, y: sampleRoadSurfaceY(nb, 0.5) };
    if (!nb.trackMask) {
      return cell;
    }
    if (!bestCrossing) {
      bestCrossing = cell;
    }
  }
  return bestCrossing;
}

/**
 * 列车停站时评估附身乘客的下车决策（免疫上车当次停站与重复 stopSeq 触发）
 */
export function evaluateStationStopAction(ps, stopSeq, hasRoad) {
  const curRemaining = ps?.stopsRemaining ?? 0;
  const curLastSeen = ps?.lastStopSeqSeen ?? -1;
  if (
    !ps ||
    !Number.isFinite(stopSeq) ||
    stopSeq < 0 ||
    stopSeq === ps.boardedStopSeq ||
    stopSeq === ps.lastStopSeqSeen
  ) {
    return {
      shouldAlight: false,
      nextStopsRemaining: curRemaining,
      nextLastStopSeqSeen: curLastSeen,
    };
  }

  const nextLastStopSeqSeen = stopSeq;
  const nextStopsRemaining = ps.alightIntent === 'auto'
    ? Math.max(0, curRemaining - 1)
    : curRemaining;
  const wantsAlight =
    ps.alightIntent === 'next' ||
    (ps.alightIntent === 'auto' && nextStopsRemaining <= 0);
  const shouldAlight = Boolean(wantsAlight && hasRoad);

  return {
    shouldAlight,
    nextStopsRemaining,
    nextLastStopSeqSeen,
  };
}

/**
 * 循环切换乘车下车意图：auto -> next -> stay -> auto
 */
export function cycleRideAlightIntent(intent) {
  if (intent === 'auto') return 'next';
  if (intent === 'next') return 'stay';
  if (intent === 'stay') return 'auto';
  return 'next';
}

/**
 * 切换乘车视角模式：cabin <-> exterior
 */
export function toggleRideViewMode(mode) {
  return mode === 'cabin' ? 'exterior' : 'cabin';
}

/**
 * 限幅车厢内第一人称环顾偏航角（±2.6 rad）与俯仰角（-0.38..+0.60 rad）
 */
export function clampCabinLookOffsets(yaw, pitch) {
  const rawYaw = Number.isFinite(yaw) ? yaw : 0;
  const rawPitch = Number.isFinite(pitch) ? pitch : 0;
  return {
    yaw: Math.max(-2.6, Math.min(2.6, rawYaw)),
    pitch: Math.max(-0.38, Math.min(0.60, rawPitch)),
  };
}

/**
 * #20 Systems That Collide：查找列车穿行或汽笛声波范围内的树木（纯标签规则，不限坐标）
 */
export function findNearbyTreesForWave(wx, wz, trees, opts = {}) {
  if (!Array.isArray(trees) || trees.length === 0) return [];
  const radius = Math.max(0.1, Number(opts.radius) || 2.0);
  const rSq = radius * radius;
  const nowSec = Number.isFinite(opts.nowSec) ? opts.nowSec : 0;
  const cooldownSec = Math.max(0, Number(opts.cooldownSec) || 0);
  const hits = [];
  for (let i = 0; i < trees.length; i++) {
    const tr = trees[i];
    if (!tr) continue;
    const dx = (tr.wx ?? 0) - wx;
    const dz = (tr.wz ?? 0) - wz;
    const dSq = dx * dx + dz * dz;
    if (dSq > rSq) continue;
    const lastT = Number.isFinite(tr._lastWaveTime) ? tr._lastWaveTime : -1e9;
    if (nowSec - lastT < cooldownSec) continue;
    hits.push({ tree: tr, dSq });
  }
  hits.sort((a, b) => a.dSq - b.dSq);
  return hits.map(h => h.tree);
}

/**
 * #20 Systems That Collide：选取汽笛或列车进站附近欢呼挥手的游客并按情境匹配表情
 */
export function pickHornReactingVillagers(wx, wz, villagers, opts = {}) {
  if (!Array.isArray(villagers) || villagers.length === 0) return [];
  const radius = Math.max(0.1, Number(opts.radius) || 3.6);
  const rSq = radius * radius;
  const maxCount = Math.max(1, (opts.maxCount | 0) || 4);
  const exclude = opts.excludeVillager || null;
  const ctx = opts.context || {};

  const candidates = [];
  for (let i = 0; i < villagers.length; i++) {
    const v = villagers[i];
    if (!v || v === exclude) continue;
    const vx = Number.isFinite(v.rawX) ? v.rawX : (v.px ?? 0);
    const vz = Number.isFinite(v.rawZ) ? v.rawZ : (v.pz ?? 0);
    const dx = wx - vx;
    const dz = wz - vz;
    const dSq = dx * dx + dz * dz;
    if (dSq > rSq) continue;
    candidates.push({ villager: v, dSq, cheerYaw: Math.atan2(dx, dz) });
  }
  candidates.sort((a, b) => a.dSq - b.dSq);

  const pickEmoji = idx => {
    if (ctx.nearFestivalNight) return idx % 2 === 0 ? '🎆' : '🏮';
    if (ctx.nearSakura) return idx % 2 === 0 ? '🌸' : '👋';
    if (ctx.nearSea) return idx % 2 === 0 ? '🌊' : '👋';
    return idx % 2 === 0 ? '👋' : '🚂';
  };

  return candidates.slice(0, maxCount).map((c, idx) => ({
    villager: c.villager,
    cheerYaw: c.cheerYaw,
    emoji: pickEmoji(idx),
  }));
}

/**
 * #20 Systems That Collide：天气/季节 × 蒸汽机车与温泉热气耦合倍率
 */
export function computeWeatherEcoMultipliers(opts = {}) {
  const weather = opts.weatherMode || 'clear';
  const season = opts.seasonMode || 'spring';
  const isCold = weather === 'snow' || season === 'winter';
  const isRain = weather === 'rain';
  const steamScale = isCold ? 1.38 : (isRain ? 1.15 : 1.0);
  const steamIntervalMult = isCold ? 0.68 : (isRain ? 0.88 : 1.0);
  const onsenInterval = isCold ? 0.26 : (isRain ? 0.30 : 0.42);
  const onsenSteamScale = isCold ? 1.36 : (isRain ? 1.24 : 1.0);
  return {
    steamScale,
    steamIntervalMult,
    onsenInterval,
    onsenSteamScale,
  };
}

/**
 * #20 Systems That Collide：判定列车/汽笛位置附近的彩蛋场景跨系统共鸣（夏日祭烟花、星光海角萤火、温泉汤雾）
 */
export function evaluateSceneResonance(opts = {}) {
  const wx = Number(opts.wx) || 0;
  const wz = Number(opts.wz) || 0;
  const timeMode = opts.timeMode || 'day';
  const radius = Math.max(0.5, Number(opts.radius) || 4.0);
  const rSq = radius * radius;
  const isNightish = timeMode === 'sunset' || timeMode === 'night';
  const onsens = Array.isArray(opts.onsens) ? opts.onsens : [];

  // 支持运行时真实的 Map<sceneId, Array<instance>>，同时兼容数组输入
  const sceneEntries = [];
  const rawScenes = opts.activeScenes;
  if (rawScenes && typeof rawScenes.forEach === 'function' && typeof rawScenes.get === 'function') {
    rawScenes.forEach((list, sceneId) => {
      if (!Array.isArray(list)) return;
      for (let i = 0; i < list.length; i++) {
        if (list[i]) sceneEntries.push({ id: sceneId, sc: list[i] });
      }
    });
  } else if (Array.isArray(rawScenes)) {
    for (let i = 0; i < rawScenes.length; i++) {
      const sc = rawScenes[i];
      if (sc) sceneEntries.push({ id: sc.sceneId || sc.id || '', sc });
    }
  }

  let triggerFestivalFirework = false;
  let festivalAnchor = null;
  let triggerCapeFireflies = false;
  let capeAnchor = null;

  for (let i = 0; i < sceneEntries.length; i++) {
    const { id, sc } = sceneEntries[i];
    if (!sc || (id !== 'summer_festival' && id !== 'starlight_cape')) continue;
    const cells = [];
    if (sc.lighthouseCell) cells.push(sc.lighthouseCell);
    if (Array.isArray(sc.roadCells)) cells.push(...sc.roadCells);
    if (Array.isArray(sc.affectedCells)) cells.push(...sc.affectedCells);
    if (Array.isArray(sc.cells)) cells.push(...sc.cells);
    let bestDSq = Infinity;
    let bestPos = null;
    for (let j = 0; j < cells.length; j++) {
      const c = cells[j];
      if (!c) continue;
      const gx = Array.isArray(c) ? c[0] : (Number.isFinite(c.x) ? c.x : c.gx);
      const gz = Array.isArray(c) ? c[1] : (Number.isFinite(c.z) ? c.z : c.gz);
      if (!Number.isFinite(gx) || !Number.isFinite(gz)) continue;
      const p = gridToWorld(gx, gz);
      const dSq = (p.wx - wx) * (p.wx - wx) + (p.wz - wz) * (p.wz - wz);
      if (dSq < bestDSq) {
        bestDSq = dSq;
        bestPos = p;
      }
    }
    if (bestDSq > rSq || !bestPos) continue;
    if (id === 'summer_festival' && isNightish) {
      triggerFestivalFirework = true;
      festivalAnchor = bestPos;
    } else if (id === 'starlight_cape' && isNightish) {
      triggerCapeFireflies = true;
      capeAnchor = bestPos;
    }
  }

  const nearbyOnsens = [];
  for (let i = 0; i < onsens.length; i++) {
    const on = onsens[i];
    if (!on) continue;
    const dx = (on.wx ?? 0) - wx;
    const dz = (on.wz ?? 0) - wz;
    if (dx * dx + dz * dz <= rSq) {
      nearbyOnsens.push(on);
    }
  }

  return {
    triggerFestivalFirework,
    festivalAnchor,
    triggerCapeFireflies,
    capeAnchor,
    nearbyOnsens,
  };
}
