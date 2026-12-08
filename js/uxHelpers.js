/**
 * P0 + P1 交互体验与节能辅助模块
 * - 语义化悬停预览与涌现提示（海上栈桥 / 穿山隧道 / 樱花道口 / 太鼓桥 / 临轨小站）
 * - Alt + 左键吸管取样（同步工具与屋顶色板）
 * - 陪伴小窗 / 失焦 / 静置 10 秒自动 30fps 节流（键鼠一动瞬时回满 60fps）
 * - 顶部横幅与 Toast 防遮挡联动状态
 */

import { LEVEL_H, WATER_Y } from './constants.js';
import { isInsideBottle } from './railGraph.js';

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
    if (tile.building) badgeText = (tile.level >= 2 && tile.trackMask > 0) ? '🧹 拆除山顶建筑（保留隧道）' : '× 拆除建筑';
    else if (tile.nature) badgeText = (tile.level >= 2 && tile.trackMask > 0) ? '🧹 移除山顶植物（保留隧道）' : '× 移除植物';
    else if (tile.road) badgeText = (tile.level >= 2 && tile.trackMask > 0) ? '🧹 移除山顶小路（保留隧道）' : '× 拆除小路';
    else if (tile.trackMask > 0) badgeText = '× 拆除铁轨';
    else if (tile.level > 0 && !hasTopOverlay) badgeText = '× 降低地形';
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
        badgeText: hasRoofDecor ? '🚇 穿山隧道（保留山顶景观）' : '🚇 穿山隧道',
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
        badgeText: tile.trackMask > 0 ? '🪜 隧道山顶石阶（叠建）' : '🪜 山坡石阶',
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
      badgeText: nearTrack ? '🚉 临轨小车站' : '🚉 小车站（旁铺铁轨可停站）',
      topY: baseTop,
    };
  }
  if (currentTool === 'house') {
    let badgeText = onTunnel ? '🏮 在隧道山顶叠建町屋' : '🏮 町屋 / 小店';
    if (tile.building?.type === 'house') {
      badgeText = (tile.building.floors || 1) === 1 ? '🏮 再点一次可叠高' : '🏮 切换町屋样式';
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
      badgeText: onTunnel ? '♨️ 在隧道山顶叠建温泉' : '♨️ 温泉旅馆',
      topY: baseTop,
    };
  }
  if (currentTool === 'shrine') {
    return {
      colorHex: '#de4d3f',
      fillRgba: 'rgba(222, 77, 63, 0.25)',
      badgeText: onTunnel ? '⛩️ 在隧道山顶叠建神社' : '⛩️ 神社鸟居',
      topY: baseTop,
    };
  }
  if (currentTool === 'lighthouse') {
    return {
      colorHex: '#f0a442',
      fillRgba: 'rgba(240, 164, 66, 0.25)',
      badgeText: onTunnel ? '🗼 在高崖隧道山顶叠建灯塔' : '🗼 海边灯塔',
      topY: baseTop,
    };
  }
  if (currentTool === 'nature') {
    const label = _UX_NATURE_LABELS[natureVariant] || '🌸 樱花树';
    return {
      colorHex: '#f28ab2',
      fillRgba: 'rgba(242, 138, 178, 0.25)',
      badgeText: onTunnel ? `${label}（隧道山顶叠建）` : label,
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
  const ids = ['follow-banner', 'roam-banner', 'grow-banner'];
  const anyVisible = ids.some(id => {
    const el = document.getElementById(id);
    return Boolean(el && !el.classList.contains('hidden'));
  });
  document.body.classList.toggle('has-top-banner', anyVisible);
  return anyVisible;
}
