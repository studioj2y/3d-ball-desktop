/**
 * 发行版本配置与 Demo 内容边界定义（零 DOM / Three 依赖）
 * - 默认为完整版（full）；构建 Demo 产物时注入 window.__SHIOOTO_EDITION__
 * - Demo 模式锁定开放第 1 章（3 位旅人 + 基础工具与町屋），独立存档命名空间 shiooto_demo_
 */

import { WISHES } from './constants.js';

export const DEMO_CHAPTER1_WISH_IDS = Object.freeze([
  'wish_loop_bridge',
  'wish_crossing_sakura',
  'wish_first_switch',
]);

export const DEMO_LOCKED_TOOLS = Object.freeze([
  'onsen',
  'shrine',
  'lighthouse',
]);

const _EC_FULL_DEFAULTS = Object.freeze({
  mode: 'full',
  version: 'dev',
  maxChapter: null,
  allowExport: true,
  allowMultiSlots: true,
  allowFreeBuildAllTools: true,
  savePrefix: '',
  wishlistUrl: '',
});

const _EC_DEMO_DEFAULTS = Object.freeze({
  mode: 'demo',
  version: 'demo-v0.1.0',
  maxChapter: 1,
  allowExport: false,
  allowMultiSlots: false,
  allowFreeBuildAllTools: false,
  savePrefix: 'shiooto_demo_',
  wishlistUrl: '',
});

let _ecTestOverride = null;

function _ecNormalizeConfig(raw) {
  if (!raw || typeof raw !== 'object') {
    return { ..._EC_FULL_DEFAULTS };
  }
  const isDemo = raw.mode === 'demo';
  const base = isDemo ? _EC_DEMO_DEFAULTS : _EC_FULL_DEFAULTS;
  const maxChapter = isDemo
    ? Math.max(1, Number.isFinite(raw.maxChapter) ? Number(raw.maxChapter) : 1)
    : (Number.isFinite(raw.maxChapter) ? Number(raw.maxChapter) : null);

  return {
    mode: isDemo ? 'demo' : 'full',
    version: typeof raw.version === 'string' && raw.version.trim() ? raw.version.trim() : base.version,
    maxChapter,
    allowExport: isDemo ? Boolean(raw.allowExport === true) : raw.allowExport !== false,
    allowMultiSlots: isDemo ? Boolean(raw.allowMultiSlots === true) : raw.allowMultiSlots !== false,
    allowFreeBuildAllTools: isDemo ? false : raw.allowFreeBuildAllTools !== false,
    savePrefix: typeof raw.savePrefix === 'string' ? raw.savePrefix : base.savePrefix,
    wishlistUrl: typeof raw.wishlistUrl === 'string' ? raw.wishlistUrl : '',
  };
}

export function setEditionOverrideForTest(cfgOrNull) {
  _ecTestOverride = cfgOrNull ? _ecNormalizeConfig(cfgOrNull) : null;
}

export function getEditionConfig() {
  if (_ecTestOverride) return { ..._ecTestOverride };
  try {
    if (typeof globalThis !== 'undefined' && globalThis.__SHIOOTO_EDITION__) {
      return _ecNormalizeConfig(globalThis.__SHIOOTO_EDITION__);
    }
  } catch {
    // 忽略全局读取异常
  }
  return { ..._EC_FULL_DEFAULTS };
}

export function isDemoEdition() {
  return getEditionConfig().mode === 'demo';
}

export function getSavePrefix() {
  return getEditionConfig().savePrefix || '';
}

export function isToolAllowedInEdition(toolId, edition = getEditionConfig()) {
  if (!toolId) return false;
  if (edition?.mode === 'demo' && DEMO_LOCKED_TOOLS.includes(toolId)) {
    return false;
  }
  return true;
}

export function getEligibleWishes(wishes = WISHES, edition = getEditionConfig()) {
  const list = Array.isArray(wishes) ? wishes : [];
  const maxChapter = Number.isFinite(edition?.maxChapter) ? edition.maxChapter : null;
  return maxChapter ? list.filter(w => w && w.chapter <= maxChapter) : list;
}

export function formatWishlistUrl(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  return /^https:\/\/[^\s"'<>]+$/i.test(trimmed) ? trimmed : '';
}
