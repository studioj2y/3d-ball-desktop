/**
 * P0：手绘节奏曲线（一拍二姿态 + 一拍一位移 + 即时交互）与自适应画质调速器
 * 借鉴 littlecity.io 的 MOTION.md 与 quality.ts 设计（零 DOM/Three 依赖，双画风通用）
 */

export const MOTION_POSE_FPS = 12;

/**
 * 一拍二姿态步进：按 12fps 量化离散时间，通过 phase 为不同物件错相抽帧
 */
export function onTwos(timeSec, phase = 0) {
  const step = Math.floor((timeSec + phase) * MOTION_POSE_FPS) / MOTION_POSE_FPS;
  return step - phase;
}

export const MOTION_EASE = {
  easeIn(t) {
    const x = Math.max(0, Math.min(1, t));
    return x * x * x;
  },
  easeOut(t) {
    const x = 1 - Math.max(0, Math.min(1, t));
    return 1 - x * x * x;
  },
  easeInOut(t) {
    const x = Math.max(0, Math.min(1, t));
    return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  },
  pop(t) {
    const x = Math.max(0, Math.min(1, t));
    const u = x - 1;
    return Math.max(0, 1 + 2.4 * u * u * u + 1.4 * u * u);
  },
  settle(t) {
    const x = Math.max(0, Math.min(1, t));
    return Math.sin(x * Math.PI * 3) * Math.exp(-4.2 * x);
  },
  arc(t) {
    const x = Math.max(0, Math.min(1, t));
    return 4 * x * (1 - x);
  },
  glide(rate, dt) {
    return 1 - Math.exp(-Math.max(0, rate) * Math.max(0, dt));
  },
};

const _MQ_TIER_PROFILES = {
  3: {
    tier: 3,
    label: '高清手绘',
    dprCap: 1.5,
    maxPixels: 2200000,
    halfResInk: false,
    shadowRefreshStep: 3,
    shadowMapSize: 2048,
    inkSamples: 4,
    waterSimHz: 30,
  },
  2: {
    tier: 2,
    label: '均衡流畅',
    dprCap: 1.25,
    maxPixels: 1650000,
    halfResInk: false,
    shadowRefreshStep: 4,
    shadowMapSize: 1536,
    inkSamples: 2,
    waterSimHz: 30,
  },
  1: {
    tier: 1,
    label: '轻享省电',
    dprCap: 1.0,
    maxPixels: 1150000,
    halfResInk: false,
    shadowRefreshStep: 5,
    shadowMapSize: 1024,
    inkSamples: 0,
    waterSimHz: 24,
  },
};

export const QUALITY_MODES = ['auto', 'high', 'balanced', 'lite'];

export const QUALITY_MODE_TO_TIER = {
  high: 3,
  balanced: 2,
  lite: 1,
};

export function normalizeQualityMode(raw) {
  return QUALITY_MODES.includes(raw) ? raw : 'auto';
}

const _MQ_INTEGRATED_GPU_RE = /intel.*(uhd|hd graphics|iris|arc graphics)|radeon\(tm\)\s*graphics|vega\s*[0-9]|swiftshader|llvmpipe|microsoft basic|mali-|adreno/i;

/**
 * 依据 WebGL 渲染器字符串判定首帧默认画质档位：核显/软渲染直接以 Tier 2 启程避免首帧掉帧，独显直接 Tier 3
 */
export function detectInitialQualityTier(rendererStr = '', compactMode = false) {
  if (compactMode) return 2;
  const info = String(rendererStr || '');
  if (info && _MQ_INTEGRATED_GPU_RE.test(info)) {
    return 2;
  }
  return 3;
}

/**
 * 在 DPR 上限与总像素预算（maxPixels）双约束下计算实际渲染缩放比，防止高分屏/核显填满显存带宽
 */
export function computeRenderScale(cssW, cssH, deviceDpr = 1, profile = null) {
  const safeW = Math.max(1, Number(cssW) || 1);
  const safeH = Math.max(1, Number(cssH) || 1);
  const safeDpr = Math.max(0.5, Math.min(3.0, Number(deviceDpr) || 1));
  const dprCap = Math.max(0.5, Number(profile?.dprCap) || 1.5);
  let scale = Math.min(safeDpr, dprCap);
  const maxPixels = Number(profile?.maxPixels) || 0;
  if (maxPixels > 0) {
    const budgetScale = Math.sqrt(maxPixels / (safeW * safeH));
    scale = Math.min(scale, budgetScale);
  }
  const floorScale = Math.min(safeDpr, 0.75);
  return Math.max(floorScale, Math.min(dprCap, Math.round(scale * 100) / 100));
}

export class AdaptiveQualityGovernor {
  constructor(opts = {}) {
    this.compactMode = Boolean(opts.compactMode);
    this.maxTier = this.compactMode ? 2 : 3;
    this.autoInitialTier = Number.isFinite(opts.initialTier)
      ? Math.max(1, Math.min(3, Number(opts.initialTier)))
      : 3;
    this.manualMode = normalizeQualityMode(opts.qualityMode);
    if (this.manualMode !== 'auto') {
      this.tier = QUALITY_MODE_TO_TIER[this.manualMode] || 2;
    } else {
      this.tier = Math.max(1, Math.min(this.maxTier, this.autoInitialTier));
    }

    this.windowFrames = [];
    this.windowSize = 16;
    this.settleFrames = 12;
    this.cooldownFrames = 90;
    this.coolCounter = 0;
  }

  getProfile() {
    const p = _MQ_TIER_PROFILES[this.tier] || _MQ_TIER_PROFILES[2];
    return {
      ...p,
      mode: this.manualMode,
      isManual: this.manualMode !== 'auto',
    };
  }

  setQualityMode(mode, autoInitialTier = null) {
    const nextMode = normalizeQualityMode(mode);
    if (Number.isFinite(autoInitialTier)) {
      this.autoInitialTier = Math.max(1, Math.min(3, Number(autoInitialTier)));
    }
    const prevMode = this.manualMode;
    const prevTier = this.tier;
    this.manualMode = nextMode;
    if (nextMode !== 'auto') {
      this.tier = QUALITY_MODE_TO_TIER[nextMode] || 2;
      this.windowFrames.length = 0;
      this.coolCounter = 0;
    } else {
      this.maxTier = this.compactMode ? 2 : 3;
      this.tier = Math.max(1, Math.min(this.maxTier, this.autoInitialTier));
      this.settleFrames = 18;
      this.coolCounter = 0;
      this.cooldownFrames = 90;
      this.windowFrames.length = 0;
    }
    return {
      changed: prevMode !== this.manualMode || prevTier !== this.tier,
      ...this.getProfile(),
    };
  }

  resetSettle(frames = 18) {
    this.settleFrames = Math.max(this.settleFrames, Math.max(0, frames | 0));
    this.windowFrames.length = 0;
  }

  setCompactMode(isCompact) {
    const nextCompact = Boolean(isCompact);
    if (this.manualMode !== 'auto') {
      this.compactMode = nextCompact;
      this.maxTier = nextCompact ? 2 : 3;
      return { changed: false, ...this.getProfile() };
    }
    if (nextCompact === this.compactMode && this.tier <= (nextCompact ? 2 : 3)) {
      return { changed: false, ...this.getProfile() };
    }
    const prevTier = this.tier;
    this.compactMode = nextCompact;
    this.maxTier = nextCompact ? 2 : 3;
    if (nextCompact) {
      this.tier = Math.min(2, this.tier);
    } else if (this.tier < this.autoInitialTier && this.windowFrames.length === 0) {
      this.tier = this.autoInitialTier;
    }
    this.settleFrames = 18;
    this.coolCounter = 0;
    return { changed: this.tier !== prevTier, ...this.getProfile() };
  }

  recordFrame(dtMs) {
    if (this.manualMode !== 'auto') {
      return { changed: false, ...this.getProfile() };
    }
    if (!Number.isFinite(dtMs) || dtMs <= 0 || dtMs > 250) {
      return { changed: false, ...this.getProfile() };
    }
    if (this.settleFrames > 0) {
      this.settleFrames--;
      return { changed: false, ...this.getProfile() };
    }
    this.windowFrames.push(dtMs);
    if (this.windowFrames.length > this.windowSize) {
      this.windowFrames.shift();
    }

    if (this.windowFrames.length < 8) {
      return { changed: false, ...this.getProfile() };
    }

    const sorted = [...this.windowFrames].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const longThresh = Math.max(40, median * 1.6);
    let longCount = 0;
    for (let i = 0; i < this.windowFrames.length; i++) {
      if (this.windowFrames[i] > longThresh) longCount++;
    }

    if ((longCount >= 4 || median > 31) && this.tier > 1) {
      this.tier -= 1;
      this.settleFrames = 14;
      this.coolCounter = 0;
      this.cooldownFrames = Math.min(480, this.cooldownFrames * 2);
      this.windowFrames.length = 0;
      return { changed: true, ...this.getProfile() };
    }

    if (median <= 18.5 && longCount === 0 && this.tier < this.maxTier) {
      this.coolCounter++;
      if (this.coolCounter >= this.cooldownFrames) {
        this.tier += 1;
        this.settleFrames = 14;
        this.coolCounter = 0;
        this.windowFrames.length = 0;
        return { changed: true, ...this.getProfile() };
      }
    } else if (longCount > 0) {
      this.coolCounter = 0;
    }

    return { changed: false, ...this.getProfile() };
  }
}
