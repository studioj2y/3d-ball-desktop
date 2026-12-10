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
  3: { tier: 3, label: '高清手绘', dprCap: 2.0, halfResInk: false, shadowRefreshStep: 1, inkSamples: 4 },
  2: { tier: 2, label: '均衡流畅', dprCap: 1.5, halfResInk: false, shadowRefreshStep: 1, inkSamples: 2 },
  1: { tier: 1, label: '轻享省电', dprCap: 1.0, halfResInk: false, shadowRefreshStep: 2, inkSamples: 0 },
};

export class AdaptiveQualityGovernor {
  constructor(opts = {}) {
    this.compactMode = Boolean(opts.compactMode);
    this.maxTier = this.compactMode ? 2 : 3;
    const init = Number.isFinite(opts.initialTier) ? Number(opts.initialTier) : 3;
    this.tier = Math.max(1, Math.min(this.maxTier, init));

    this.windowFrames = [];
    this.windowSize = 24;
    this.settleFrames = 25;
    this.cooldownFrames = 90;
    this.coolCounter = 0;
  }

  getProfile() {
    const p = _MQ_TIER_PROFILES[this.tier] || _MQ_TIER_PROFILES[2];
    return { ...p };
  }

  setCompactMode(isCompact) {
    const nextCompact = Boolean(isCompact);
    if (nextCompact === this.compactMode && this.tier <= (nextCompact ? 2 : 3)) {
      return { changed: false, ...this.getProfile() };
    }
    const prevTier = this.tier;
    this.compactMode = nextCompact;
    this.maxTier = nextCompact ? 2 : 3;
    if (nextCompact) {
      this.tier = Math.min(2, this.tier);
    } else if (this.tier < 3 && this.windowFrames.length === 0) {
      this.tier = 3;
    }
    this.settleFrames = 18;
    this.coolCounter = 0;
    return { changed: this.tier !== prevTier, ...this.getProfile() };
  }

  recordFrame(dtMs) {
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

    if (this.windowFrames.length < 10) {
      return { changed: false, ...this.getProfile() };
    }

    const sorted = [...this.windowFrames].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const longThresh = Math.max(28, median * 1.55);
    let longCount = 0;
    for (let i = 0; i < this.windowFrames.length; i++) {
      if (this.windowFrames[i] > longThresh) longCount++;
    }

    if ((longCount >= 5 || median > 28) && this.tier > 1) {
      this.tier -= 1;
      this.settleFrames = 25;
      this.coolCounter = 0;
      this.cooldownFrames = Math.min(720, this.cooldownFrames * 2);
      this.windowFrames.length = 0;
      return { changed: true, ...this.getProfile() };
    }

    if (median < 17.5 && longCount === 0 && this.tier < this.maxTier) {
      this.coolCounter++;
      if (this.coolCounter >= this.cooldownFrames) {
        this.tier += 1;
        this.settleFrames = 25;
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
