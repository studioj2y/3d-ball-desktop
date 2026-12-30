/**
 * 双画风互动开场画面（Title Screen）
 * - 展示浮空玻璃瓶海岛、复古海岸电车、吉卜力水彩 3D ↔ 16-bit 像素切片可拖拽光幕对比
 * - 展示多位旅人双画风明信片手账扇面、桌面陪伴小窗入口与「下次启动跳过」记忆开关
 */

import { ENABLE_SPRITE_STACK, WISHES } from './constants.js';
import { INTRO_ART_DATA } from './introArtData.js';
import { TRAVELER_ART_DATA } from './travelerArtData.js';
import { DesktopBridge } from './desktopBridge.js';
import { getEditionConfig, getEligibleWishes, isDemoEdition } from './editionConfig.js';

const _INTRO_SESSION_SEEN_KEY = 'shiooto_intro_seen_v1';
const _INTRO_SKIP_PREF_KEY = 'shiooto_skip_intro_v1';
const _INTRO_FAN_ITEMS_FULL = [
  { id: 'wish_loop_bridge', label: '01 · 海风栈桥', tilt: '-7deg' },
  { id: 'wish_crossing_sakura', label: '02 · 落樱道口', tilt: '1deg' },
  { id: 'wish_onsen_lighthouse', label: '06 · 山海汤灯', tilt: '8deg' },
];
const _INTRO_FAN_ITEMS_DEMO = [
  { id: 'wish_loop_bridge', label: '01 · 海风栈桥', tilt: '-7deg' },
  { id: 'wish_crossing_sakura', label: '02 · 落樱道口', tilt: '1deg' },
  { id: 'wish_first_switch', label: '03 · 分岔站台', tilt: '8deg' },
];

export function getIntroFanItems(demoMode = isDemoEdition()) {
  return demoMode ? _INTRO_FAN_ITEMS_DEMO : _INTRO_FAN_ITEMS_FULL;
}

const _introRuntime = {
  opts: null,
  initialized: false,
  selectedStyle: '3d',
  splitPct: 62,
  isDraggingSplit: false,
  fxRaf: 0,
  fxParticles: [],
  fxSprites: null,
  leaveTimer: 0,
  revealTimer: 0,
  boundKeyHandler: null,
  isOpen: false,
  bootProgress: 1,
  bootLabel: '',
  pendingEnter: null,
};

export function isIntroScreenOpen() {
  const el = document.getElementById('intro-overlay');
  return Boolean(_introRuntime.isOpen && el && !el.classList.contains('hidden'));
}

export function shouldAutoShowIntro(opts = {}) {
  try {
    const hash = window.location.hash || '';
    const search = window.location.search || '';
    if (hash.includes('skipIntro') || search.includes('skipIntro=1')) return false;
  } catch {
    // 忽略读取 location 异常
  }
  try {
    if (sessionStorage.getItem(_INTRO_SESSION_SEEN_KEY) === '1') return false;
  } catch {
    // 忽略 sessionStorage 异常
  }
  if (DesktopBridge.getPref?.(_INTRO_SKIP_PREF_KEY) === '1') return false;
  if (opts?.initialCompact === true) return false;
  if (opts?.desktopIntroDismissed === true) return false;
  return true;
}

function _introReadSkipPref() {
  return DesktopBridge.getPref?.(_INTRO_SKIP_PREF_KEY) === '1';
}

function _introWriteSkipPref(val) {
  DesktopBridge.setPref?.(_INTRO_SKIP_PREF_KEY, val ? '1' : null);
}

function _introMarkSessionSeen() {
  try {
    sessionStorage.setItem(_INTRO_SESSION_SEEN_KEY, '1');
  } catch {
    // 忽略 sessionStorage 异常
  }
  DesktopBridge.markIntroDismissed?.();
}

function _introEnsureDom() {
  const overlay = document.getElementById('intro-overlay');
  if (!overlay) return null;
  if (overlay.dataset.built === '1') return overlay;

  const scene3d = INTRO_ART_DATA?.['3d'] || '';
  const sceneSs = INTRO_ART_DATA?.ss || '';
  const demoMode = isDemoEdition();
  const edition = getEditionConfig();
  const dual = Boolean(ENABLE_SPRITE_STACK) && !demoMode;
  const ticketStamp = demoMode ? `试玩版 Demo · 第 1 章` : '潮音駅 · 第 1 班';
  const eyebrowText = demoMode
    ? `🫧 SHIO-OTO DIORAMA DEMO (${edition.version}) · 海滨微缩箱庭`
    : '🫧 SHIO-OTO DIORAMA · 海滨微缩箱庭';

  overlay.innerHTML = `
    <div id="intro-stage" class="intro-stage ${dual ? '' : 'single-style'}">
      <img class="intro-hero-img intro-hero-3d" src="${scene3d}" alt="潮音电车箱 3D 绘本主视觉" draggable="false" />
      <img class="intro-hero-img intro-hero-ss ${dual && sceneSs ? '' : 'hidden'}" src="${sceneSs}" alt="潮音电车箱 像素切片主视觉" draggable="false" />
      <canvas id="intro-fx-canvas" class="intro-fx-canvas" aria-hidden="true"></canvas>
      <div class="intro-scrim" aria-hidden="true"></div>

      <div class="intro-dual-tags ${dual ? '' : 'hidden'}" aria-hidden="true">
        <span class="intro-style-badge tag-3d">🎨 3D 吉卜力绘本</span>
        <span class="intro-style-badge tag-ss">🧱 16-bit 像素切片</span>
      </div>

      <div id="intro-prism-bar" class="intro-prism-bar ${dual ? '' : 'hidden'}" title="左右拖动对比 3D 绘本与像素切片画风">
        <div class="intro-prism-glow"></div>
        <button type="button" id="intro-prism-handle" class="intro-prism-handle" aria-label="左右拖动对比双画风">↔</button>
      </div>

      <section id="intro-panel" class="intro-panel" role="dialog" aria-label="潮音电车箱开场">
        <div class="intro-eyebrow">${eyebrowText}</div>

        <div class="intro-title-row">
          <h1 class="intro-title">潮音电车箱</h1>
          <span class="intro-ticket-stamp">${ticketStamp}</span>
        </div>

        <div class="intro-rail-wrap" aria-hidden="true">
          <div class="intro-rail-track"></div>
          <div class="intro-mini-tram">
            <span class="tram-roof"></span>
            <span class="tram-win"></span>
            <span class="tram-win"></span>
            <span class="tram-win"></span>
            <span class="tram-stripe"></span>
          </div>
        </div>

        <p class="intro-tagline">${dual
          ? '在手绘水彩与像素切片之间，搭一座听得见海浪与电车声的桌面小岛。'
          : '在浮空海岸箱庭里，搭一座听得见海浪与电车叮当声的微缩海滨小岛。'}</p>

        <div class="intro-features">
          <div class="intro-feat-card">
            <span class="feat-ico">🏝️</span>
            <div>
              <strong>浮空微缩海岛</strong>
              <span>海上栈桥、山体隧道与山顶建筑自由叠建</span>
            </div>
          </div>
          <div class="intro-feat-card">
            <span class="feat-ico">${dual ? '✨' : '🚃'}</span>
            <div>
              <strong>${dual ? '双画风实时切换' : '跟车与低空漫游'}</strong>
              <span>${dual ? '3D 绘本与像素切片同档互通' : '随电车穿山越海，低空漫游小镇街角'}</span>
            </div>
          </div>
          <div class="intro-feat-card">
            <span class="feat-ico">📮</span>
            <div>
              <strong>${getEligibleWishes(WISHES).length} 位旅人明信片</strong>
              <span>实现心愿，收藏水彩手账与纪念邮戳</span>
            </div>
          </div>
          <div class="intro-feat-card">
            <span id="intro-feat-compact-ico" class="feat-ico">🫧</span>
            <div>
              <strong id="intro-feat-compact-title">沉浸赏景 · 四季流转</strong>
              <span id="intro-feat-compact-desc">一键收纳界面，静听海浪与昼夜轻音</span>
            </div>
          </div>
        </div>

        <div class="intro-controls-strip" aria-label="基础操作">
          <div class="ics-item"><b>🌀 拖动</b><span>转视角 · 双指/Space 平移</span></div>
          <div class="ics-item"><b>👆 单击</b><span>建造地块 / 点岛上互动</span></div>
          <div class="ics-item"><b>⏱️ 长按 1.5s</b><span>倒计时环逐层拆除</span></div>
        </div>

        <div class="intro-style-section ${dual ? '' : 'hidden'}">
          <div class="intro-sec-label">选择启程画风 <span class="intro-sec-sub">进入后可随时切换</span></div>
          <div class="intro-style-picker">
            <button type="button" id="intro-style-3d" class="intro-style-btn" data-style="3d">
              <span class="isb-title">🎨 3D 绘本版</span>
              <span class="isb-sub">手绘光影立体岛</span>
            </button>
            <button type="button" id="intro-style-ss" class="intro-style-btn" data-style="ss">
              <span class="isb-title">🧱 像素切片版</span>
              <span class="isb-sub">复古叠层星夜盒</span>
            </button>
          </div>
        </div>

        <div class="intro-actions">
          <button type="button" id="btn-intro-enter" class="intro-enter-btn">
            <span id="intro-enter-label">🚂 启程进入箱庭</span>
            <span id="intro-progress-pill" class="intro-progress-pill hidden"></span>
            <span id="intro-boot-bar" class="intro-boot-bar" aria-hidden="true"></span>
          </button>
          <button type="button" id="btn-intro-compact" class="intro-compact-btn" title="隐藏工具栏，以沉浸视图听海">🫧 沉浸进入</button>
        </div>

        <div class="intro-footer">
          <label class="intro-skip-label">
            <input type="checkbox" id="intro-skip-checkbox" />
            <span>下次跳过开场</span>
          </label>
          <button type="button" id="btn-intro-reset-fresh" class="intro-reset-btn" title="清空所有进度与缓存，从头开始">🧹 清除缓存重开</button>
          <span class="intro-hint">${dual ? 'Enter 启程 · 拖动右侧对比双画风' : 'Enter 启程 · 拖动转视角 · 单击建造 · 长按 1.5s 拆'}</span>
        </div>
      </section>

      <div id="intro-postcard-fan" class="intro-postcard-fan" aria-hidden="true">
        ${getIntroFanItems(demoMode).map((item, idx) => `
          <div class="intro-mini-card card-${idx + 1}" style="--fan-rot:${item.tilt};" data-wish-id="${item.id}">
            <img class="intro-mini-thumb" alt="${item.label}" draggable="false" />
            <div class="intro-mini-cap">${item.label}</div>
          </div>
        `).join('')}
      </div>
    </div>
  `;

  overlay.dataset.built = '1';
  _introSyncPlatformCopy(Boolean(DesktopBridge.isDesktop || DesktopBridge._getApi()));
  DesktopBridge.onReady?.(info => _introSyncPlatformCopy(Boolean(info?.isDesktop)));
  _introBindEvents(overlay);
  return overlay;
}

function _introSyncPlatformCopy(isDesktop) {
  const ico = document.getElementById('intro-feat-compact-ico');
  const title = document.getElementById('intro-feat-compact-title');
  const desc = document.getElementById('intro-feat-compact-desc');
  const btn = document.getElementById('btn-intro-compact');
  if (isDesktop) {
    if (ico) ico.textContent = '🪟';
    if (title) title.textContent = '桌面陪伴 · 四季流转';
    if (desc) desc.textContent = '置顶小窗常伴桌角，随时听海';
    if (btn) {
      btn.textContent = '🪟 小窗进入';
      btn.title = '以桌面置顶小窗样式进入';
    }
  } else {
    if (ico) ico.textContent = '🫧';
    if (title) title.textContent = '沉浸赏景 · 四季流转';
    if (desc) desc.textContent = '一键收纳界面，静听海浪与昼夜轻音';
    if (btn) {
      btn.textContent = '🫧 沉浸进入';
      btn.title = '隐藏工具栏，以沉浸视图听海';
    }
  }
}

function _introApplySplit(pct, immediate = false) {
  const clamped = Math.max(8, Math.min(92, Number(pct) || 62));
  _introRuntime.splitPct = clamped;
  const stage = document.getElementById('intro-stage');
  if (!stage) return;
  stage.classList.toggle('is-dragging', Boolean(immediate));
  stage.style.setProperty('--split-x', `${clamped.toFixed(2)}%`);
}

function _introSyncTheme(style) {
  const normStyle = style === 'ss' ? 'ss' : '3d';
  _introRuntime.selectedStyle = normStyle;

  const panel = document.getElementById('intro-panel');
  const stage = document.getElementById('intro-stage');
  const btn3d = document.getElementById('intro-style-3d');
  const btnSs = document.getElementById('intro-style-ss');
  if (panel) panel.classList.toggle('theme-ss', normStyle === 'ss');
  if (stage) stage.classList.toggle('focus-ss', normStyle === 'ss');
  if (btn3d) btn3d.classList.toggle('active', normStyle === '3d');
  if (btnSs) btnSs.classList.toggle('active', normStyle === 'ss');

  const fanCards = document.querySelectorAll('#intro-postcard-fan .intro-mini-card');
  fanCards.forEach(card => {
    const wid = card.dataset.wishId;
    const img = card.querySelector('.intro-mini-thumb');
    if (!img || !wid) return;
    const src = TRAVELER_ART_DATA?.[wid]?.[normStyle]?.scene || TRAVELER_ART_DATA?.[wid]?.['3d']?.scene || '';
    card.classList.toggle('hidden', !src);
    if (src && img.src !== src) img.src = src;
    img.classList.toggle('pixel-art', normStyle === 'ss');
  });
}

function _introUpdateSummaryUi() {
  const opts = _introRuntime.opts;
  const labelEl = document.getElementById('intro-enter-label');
  const pillEl = document.getElementById('intro-progress-pill');
  const btnEnter = document.getElementById('btn-intro-enter');
  const barEl = document.getElementById('intro-boot-bar');
  if (!labelEl || !pillEl) return;

  const progress = Math.max(0, Math.min(1, Number(_introRuntime.bootProgress) || 0));
  const isWarming = progress < 1;

  if (btnEnter) {
    btnEnter.classList.toggle('is-warming', isWarming);
    btnEnter.classList.toggle('is-entering-pending', Boolean(isWarming && _introRuntime.pendingEnter));
  }
  if (barEl) {
    barEl.style.width = `${Math.round(progress * 100)}%`;
    barEl.classList.toggle('active', isWarming);
  }

  if (isWarming) {
    const pct = Math.max(5, Math.min(99, Math.round(progress * 100)));
    labelEl.textContent = _introRuntime.pendingEnter
      ? '🚂 即将启程，正在整理轨道…'
      : '🚂 启程进入箱庭';
    pillEl.textContent = `${_introRuntime.bootLabel || '🌊 正在唤醒海岛箱庭…'} ${pct}%`;
    pillEl.classList.remove('hidden');
    return;
  }

  const summary = typeof opts?.getSummary === 'function' ? opts.getSummary() : null;
  const totalCards = getEligibleWishes(WISHES).length;
  if (summary && summary.hasProgress) {
    labelEl.textContent = '🚂 继续箱庭之旅';
    const rankIcon = summary.rankIcon || '🌊';
    const rankName = summary.rankName || '潮音小岛';
    const cards = Number(summary.unlockedCards) || 0;
    pillEl.textContent = `${rankIcon} ${rankName} · 明信片 ${cards}/${totalCards}`;
    pillEl.classList.remove('hidden');
  } else {
    labelEl.textContent = '🚂 启程进入箱庭';
    pillEl.classList.add('hidden');
  }
}

function _introWrapCoord(v, minVal, maxVal) {
  const span = maxVal - minVal;
  return ((((v - minVal) % span) + span) % span) + minVal;
}

function _introMakeRadialSprite(size, stops) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  const half = size * 0.5;
  const grad = g.createRadialGradient(half, half, 0, half, half, half);
  for (const [offset, color] of stops) {
    grad.addColorStop(offset, color);
  }
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

function _introTraceSakuraPetal(g, rx, ry) {
  g.beginPath();
  g.moveTo(-rx, 0);
  g.bezierCurveTo(-rx * 0.55, -ry * 1.05, rx * 0.45, -ry * 1.15, rx, -ry * 0.28);
  g.lineTo(rx * 0.72, 0);
  g.lineTo(rx, ry * 0.28);
  g.bezierCurveTo(rx * 0.45, ry * 1.15, -rx * 0.55, ry * 1.05, -rx, 0);
  g.closePath();
}

function _introGetFxSprites() {
  if (_introRuntime.fxSprites) return _introRuntime.fxSprites;

  const bokehWarm = _introMakeRadialSprite(72, [
    [0.0, 'rgba(255, 250, 224, 0.92)'],
    [0.32, 'rgba(255, 236, 178, 0.45)'],
    [0.68, 'rgba(255, 240, 200, 0.16)'],
    [0.84, 'rgba(255, 245, 214, 0.24)'],
    [1.0, 'rgba(255, 245, 214, 0)'],
  ]);

  const bokehPink = _introMakeRadialSprite(64, [
    [0.0, 'rgba(255, 234, 244, 0.85)'],
    [0.42, 'rgba(255, 198, 220, 0.42)'],
    [0.76, 'rgba(255, 186, 214, 0.14)'],
    [1.0, 'rgba(255, 186, 214, 0)'],
  ]);

  const bokehStar = _introMakeRadialSprite(72, [
    [0.0, 'rgba(255, 248, 206, 0.96)'],
    [0.24, 'rgba(255, 216, 128, 0.54)'],
    [0.56, 'rgba(156, 218, 255, 0.22)'],
    [1.0, 'rgba(156, 218, 255, 0)'],
  ]);

  // 前景虚化樱瓣（带柔和失焦模糊与暖透光光晕）
  const petalSoft = document.createElement('canvas');
  petalSoft.width = 56;
  petalSoft.height = 56;
  const psCtx = petalSoft.getContext('2d');
  psCtx.drawImage(bokehPink, 2, 2, 52, 52);
  psCtx.save();
  psCtx.translate(28, 28);
  if ('filter' in psCtx) psCtx.filter = 'blur(2.4px)';
  const pGradSoft = psCtx.createLinearGradient(-14, -8, 14, 8);
  pGradSoft.addColorStop(0, 'rgba(255, 244, 248, 0.92)');
  pGradSoft.addColorStop(1, 'rgba(255, 182, 208, 0.88)');
  psCtx.fillStyle = pGradSoft;
  _introTraceSakuraPetal(psCtx, 13, 7.6);
  psCtx.fill();
  psCtx.restore();

  // 中景清透樱瓣（微光晕+粉白渐变花瓣）
  const petalCrisp = document.createElement('canvas');
  petalCrisp.width = 40;
  petalCrisp.height = 40;
  const pcCtx = petalCrisp.getContext('2d');
  pcCtx.globalAlpha = 0.62;
  pcCtx.drawImage(bokehPink, 2, 2, 36, 36);
  pcCtx.globalAlpha = 1;
  pcCtx.save();
  pcCtx.translate(20, 20);
  if ('filter' in pcCtx) pcCtx.filter = 'blur(0.45px)';
  const pGradCrisp = pcCtx.createLinearGradient(-10, -6, 10, 6);
  pGradCrisp.addColorStop(0, 'rgba(255, 248, 250, 0.96)');
  pGradCrisp.addColorStop(1, 'rgba(255, 188, 214, 0.92)');
  pcCtx.fillStyle = pGradCrisp;
  _introTraceSakuraPetal(pcCtx, 9.5, 5.4);
  pcCtx.fill();
  pcCtx.restore();

  // 像素切片侧：金辉柔光晕 + 16-bit 十字像素星芒核心
  const pixelStarGlow = document.createElement('canvas');
  pixelStarGlow.width = 56;
  pixelStarGlow.height = 56;
  const sgCtx = pixelStarGlow.getContext('2d');
  sgCtx.drawImage(bokehStar, 0, 0, 56, 56);
  sgCtx.fillStyle = 'rgba(255, 246, 198, 0.95)';
  sgCtx.fillRect(26, 26, 4, 4);
  sgCtx.fillStyle = 'rgba(255, 224, 136, 0.85)';
  sgCtx.fillRect(22, 27, 12, 2);
  sgCtx.fillRect(27, 22, 2, 12);

  _introRuntime.fxSprites = {
    bokehWarm,
    bokehPink,
    bokehStar,
    petalSoft,
    petalCrisp,
    pixelStarGlow,
  };
  return _introRuntime.fxSprites;
}

function _introStartFx() {
  _introStopFx();
  const canvas = document.getElementById('intro-fx-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const sprites = _introGetFxSprites();
  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.max(1, Math.floor(window.innerWidth * dpr));
    canvas.height = Math.max(1, Math.floor(window.innerHeight * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();

  if (_introRuntime.fxParticles.length === 0 || typeof _introRuntime.fxParticles[0].layer !== 'number') {
    _introRuntime.fxParticles = [];
    for (let i = 0; i < 38; i++) {
      const layer = i < 10 ? 0 : (i < 28 ? 1 : 2);
      if (layer === 0) {
        _introRuntime.fxParticles.push({
          layer: 0,
          variant: i,
          x: Math.random(),
          y: Math.random(),
          vx: 0.001 + Math.random() * 0.0014,
          vy: -0.0016 + Math.random() * 0.0028,
          size: 20 + Math.random() * 18,
          rot: 0,
          rotSpd: 0,
          phase: Math.random() * Math.PI * 2,
          phaseSpd: 0.75 + Math.random() * 0.55,
          swayPhase: Math.random() * Math.PI * 2,
          swayFreq: 0.28 + Math.random() * 0.28,
          swayAmp: 3 + Math.random() * 6,
          alpha: 0.22 + Math.random() * 0.16,
        });
      } else if (layer === 1) {
        _introRuntime.fxParticles.push({
          layer: 1,
          variant: i,
          x: Math.random(),
          y: Math.random(),
          vx: 0.002 + Math.random() * 0.0024,
          vy: 0.0026 + Math.random() * 0.003,
          size: 7.5 + Math.random() * 4.5,
          rot: Math.random() * Math.PI * 2,
          rotSpd: (Math.random() - 0.5) * 0.45,
          phase: Math.random() * Math.PI * 2,
          phaseSpd: 1.05 + Math.random() * 0.75,
          swayPhase: Math.random() * Math.PI * 2,
          swayFreq: 0.45 + Math.random() * 0.5,
          swayAmp: 6 + Math.random() * 12,
          alpha: 0.65 + Math.random() * 0.25,
        });
      } else {
        _introRuntime.fxParticles.push({
          layer: 2,
          variant: i,
          x: Math.random(),
          y: Math.random(),
          vx: 0.0028 + Math.random() * 0.0026,
          vy: 0.0034 + Math.random() * 0.0034,
          size: 13 + Math.random() * 9,
          rot: Math.random() * Math.PI * 2,
          rotSpd: (Math.random() - 0.5) * 0.55,
          phase: Math.random() * Math.PI * 2,
          phaseSpd: 0.9 + Math.random() * 0.6,
          swayPhase: Math.random() * Math.PI * 2,
          swayFreq: 0.5 + Math.random() * 0.45,
          swayAmp: 10 + Math.random() * 16,
          alpha: 0.48 + Math.random() * 0.28,
        });
      }
    }
  }

  let lastTs = performance.now();
  const frame = ts => {
    if (!isIntroScreenOpen()) {
      _introRuntime.fxRaf = 0;
      return;
    }
    const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
    lastTs = ts;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const targetCw = Math.max(1, Math.floor(w * Math.min(window.devicePixelRatio || 1, 1.5)));
    if (canvas.width !== targetCw) {
      resize();
    }
    ctx.clearRect(0, 0, w, h);

    const splitX = (w * _introRuntime.splitPct) / 100;
    for (const p of _introRuntime.fxParticles) {
      p.x = _introWrapCoord(p.x + p.vx * dt, -0.06, 1.06);
      p.y = _introWrapCoord(p.y + p.vy * dt, -0.06, 1.06);
      p.rot += p.rotSpd * dt;
      p.phase += p.phaseSpd * dt;
      p.swayPhase += p.swayFreq * dt;

      const px = p.x * w + Math.sin(p.swayPhase) * p.swayAmp;
      const py = p.y * h;
      const seamDist = Math.abs(px - splitX);
      const seamBoost = ENABLE_SPRITE_STACK && seamDist < 48 ? (1 - seamDist / 48) * 0.24 : 0;
      const isLeft3d = !ENABLE_SPRITE_STACK || px < splitX;
      const breath = 0.68 + 0.32 * Math.sin(p.phase);

      if (p.layer === 0) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = Math.min(0.62, p.alpha * breath + seamBoost * 0.7);
        const orb = isLeft3d ? (p.variant % 2 === 0 ? sprites.bokehWarm : sprites.bokehPink) : sprites.bokehStar;
        const d = p.size * 2.1;
        ctx.drawImage(orb, px - d * 0.5, py - d * 0.5, d, d);
      } else if (p.layer === 1) {
        if (isLeft3d) {
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = Math.min(0.55, 0.28 * breath + seamBoost);
          const haloD = p.size * 3.1;
          ctx.drawImage(sprites.bokehPink, px - haloD * 0.5, py - haloD * 0.5, haloD, haloD);

          ctx.globalCompositeOperation = 'source-over';
          ctx.globalAlpha = Math.min(0.95, p.alpha);
          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(p.rot);
          const pd = p.size * 2.2;
          ctx.drawImage(sprites.petalCrisp, -pd * 0.5, -pd * 0.5, pd, pd);
          ctx.restore();
        } else {
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = Math.min(0.95, p.alpha * (0.55 + 0.45 * Math.abs(Math.sin(p.phase))) + seamBoost);
          const sd = p.size * 3.2;
          ctx.drawImage(sprites.pixelStarGlow, px - sd * 0.5, py - sd * 0.5, sd, sd);
        }
      } else {
        if (isLeft3d) {
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = Math.min(0.5, 0.24 * breath + seamBoost);
          const haloD = p.size * 2.8;
          ctx.drawImage(sprites.bokehWarm, px - haloD * 0.5, py - haloD * 0.5, haloD, haloD);

          ctx.globalCompositeOperation = 'source-over';
          ctx.globalAlpha = Math.min(0.88, p.alpha);
          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(p.rot);
          const pd = p.size * 2.2;
          ctx.drawImage(sprites.petalSoft, -pd * 0.5, -pd * 0.5, pd, pd);
          ctx.restore();
        } else {
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = Math.min(0.88, p.alpha * breath + seamBoost);
          const fd = p.size * 2.6;
          ctx.drawImage(sprites.bokehStar, px - fd * 0.5, py - fd * 0.5, fd, fd);
          ctx.globalAlpha = Math.min(0.65, p.alpha * 0.72 * breath + seamBoost);
          ctx.drawImage(sprites.pixelStarGlow, px - fd * 0.42, py - fd * 0.42, fd * 0.84, fd * 0.84);
        }
      }
    }

    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    _introRuntime.fxRaf = requestAnimationFrame(frame);
  };
  _introRuntime.fxRaf = requestAnimationFrame(frame);
}

function _introStopFx() {
  if (_introRuntime.fxRaf) {
    cancelAnimationFrame(_introRuntime.fxRaf);
    _introRuntime.fxRaf = 0;
  }
}

function _introCommitEnter(compactMode) {
  const overlay = document.getElementById('intro-overlay');
  if (!overlay || overlay.classList.contains('hidden')) return;
  if (_introRuntime.bootProgress < 1) {
    _introRuntime.pendingEnter = { compactMode: Boolean(compactMode) };
    _introUpdateSummaryUi();
    return;
  }
  _introRuntime.pendingEnter = null;
  const chosenStyle = ENABLE_SPRITE_STACK && _introRuntime.selectedStyle === 'ss' ? 'ss' : '3d';
  const onEnter = _introRuntime.opts?.onEnter;
  _introMarkSessionSeen();

  _introRuntime.isOpen = false;
  _introStopFx();
  overlay.classList.add('is-leaving');
  overlay.setAttribute('aria-hidden', 'true');

  if (_introRuntime.leaveTimer) clearTimeout(_introRuntime.leaveTimer);
  _introRuntime.leaveTimer = setTimeout(() => {
    overlay.classList.add('hidden');
    overlay.classList.remove('is-leaving');
  }, 420);

  if (typeof onEnter === 'function') {
    onEnter({ style: chosenStyle, compact: Boolean(compactMode) });
  }
}

export function setIntroBootProgress(progress, label = '') {
  const clamped = Math.max(0, Math.min(1, Number(progress) || 0));
  _introRuntime.bootProgress = clamped;
  if (typeof label === 'string') {
    _introRuntime.bootLabel = label;
  }
  _introUpdateSummaryUi();
  if (clamped >= 1 && _introRuntime.pendingEnter && isIntroScreenOpen()) {
    const pending = _introRuntime.pendingEnter;
    _introRuntime.pendingEnter = null;
    _introCommitEnter(pending.compactMode);
  }
}

function _introBindEvents(overlay) {
  const stage = document.getElementById('intro-stage');
  const prismHandle = document.getElementById('intro-prism-handle');
  const btn3d = document.getElementById('intro-style-3d');
  const btnSs = document.getElementById('intro-style-ss');
  const btnEnter = document.getElementById('btn-intro-enter');
  const btnCompact = document.getElementById('btn-intro-compact');
  const btnResetFresh = document.getElementById('btn-intro-reset-fresh');
  const skipChk = document.getElementById('intro-skip-checkbox');

  btn3d?.addEventListener('click', () => {
    _introSyncTheme('3d');
    _introApplySplit(84, false);
  });

  btnSs?.addEventListener('click', () => {
    _introSyncTheme('ss');
    _introApplySplit(16, false);
  });

  btnEnter?.addEventListener('click', () => _introCommitEnter(false));
  btnCompact?.addEventListener('click', () => _introCommitEnter(true));

  if (btnResetFresh) {
    let resetArmedTimer = 0;
    const disarmResetBtn = () => {
      if (resetArmedTimer) {
        clearTimeout(resetArmedTimer);
        resetArmedTimer = 0;
      }
      btnResetFresh.dataset.armed = '0';
      btnResetFresh.classList.remove('armed');
      btnResetFresh.disabled = false;
      btnResetFresh.textContent = '🧹 清除缓存重开';
    };
    btnResetFresh.addEventListener('click', async () => {
      if (btnResetFresh.dataset.armed !== '1') {
        btnResetFresh.dataset.armed = '1';
        btnResetFresh.classList.add('armed');
        btnResetFresh.textContent = '⚠️ 再点确认清空重开';
        if (resetArmedTimer) clearTimeout(resetArmedTimer);
        resetArmedTimer = setTimeout(disarmResetBtn, 4500);
        return;
      }
      if (resetArmedTimer) {
        clearTimeout(resetArmedTimer);
        resetArmedTimer = 0;
      }
      btnResetFresh.disabled = true;
      btnResetFresh.textContent = '⏳ 正在重置箱庭...';
      try {
        if (typeof _introRuntime.opts?.onResetFresh === 'function') {
          await _introRuntime.opts.onResetFresh();
        }
        _introMarkSessionSeen();
        _introRuntime.isOpen = false;
        _introStopFx();
        overlay.classList.add('hidden');
        overlay.classList.remove('is-leaving');
        overlay.setAttribute('aria-hidden', 'true');
      } finally {
        disarmResetBtn();
      }
    });
  }

  skipChk?.addEventListener('change', () => {
    _introWriteSkipPref(skipChk.checked);
  });

  if (!ENABLE_SPRITE_STACK) {
    if (!_introRuntime.boundKeyHandler) {
      _introRuntime.boundKeyHandler = e => {
        if (!isIntroScreenOpen()) return;
        if (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(document.activeElement?.tagName) && e.key === ' ') {
          if (document.activeElement?.type === 'checkbox') return;
        }
        if (e.key === 'Enter' || e.code === 'Space' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          _introCommitEnter(false);
        }
      };
      window.addEventListener('keydown', _introRuntime.boundKeyHandler, true);
    }
    return;
  }

  const updateFromPointer = e => {
    const rect = stage.getBoundingClientRect();
    if (!rect.width) return;
    const pct = ((e.clientX - rect.left) / rect.width) * 100;
    _introApplySplit(pct, true);
  };

  stage?.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    if (e.target.closest('.intro-panel, .intro-postcard-fan')) return;
    _introRuntime.isDraggingSplit = true;
    try {
      stage.setPointerCapture(e.pointerId);
    } catch {
      // 忽略不支持指针捕获环境
    }
    updateFromPointer(e);
  });

  prismHandle?.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.stopPropagation();
    _introRuntime.isDraggingSplit = true;
    try {
      stage.setPointerCapture(e.pointerId);
    } catch {
      // 忽略不支持指针捕获环境
    }
    updateFromPointer(e);
  });

  stage?.addEventListener('pointermove', e => {
    if (!_introRuntime.isDraggingSplit) return;
    updateFromPointer(e);
  });

  const stopSplitDrag = () => {
    if (!_introRuntime.isDraggingSplit) return;
    _introRuntime.isDraggingSplit = false;
    stage?.classList.remove('is-dragging');
  };

  stage?.addEventListener('pointerup', stopSplitDrag);
  stage?.addEventListener('pointercancel', stopSplitDrag);
  window.addEventListener('blur', stopSplitDrag);

  if (!_introRuntime.boundKeyHandler) {
    _introRuntime.boundKeyHandler = e => {
      if (!isIntroScreenOpen()) return;
      if (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(document.activeElement?.tagName) && e.key === ' ') {
        if (document.activeElement?.type === 'checkbox') return;
      }
      if (e.key === 'Enter' || e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        _introCommitEnter(false);
      }
    };
    window.addEventListener('keydown', _introRuntime.boundKeyHandler, true);
  }
}

export function refreshIntroSummary() {
  if (!document.getElementById('intro-overlay')) return;
  _introUpdateSummaryUi();
}

export function closeIntroScreenSilently() {
  const overlay = document.getElementById('intro-overlay');
  if (!overlay) return;
  _introRuntime.isOpen = false;
  _introStopFx();
  if (_introRuntime.leaveTimer) clearTimeout(_introRuntime.leaveTimer);
  if (_introRuntime.revealTimer) clearTimeout(_introRuntime.revealTimer);
  overlay.classList.add('hidden');
  overlay.classList.remove('is-leaving');
  overlay.setAttribute('aria-hidden', 'true');
}

export function openIntroScreen(optsOverride = null) {
  if (optsOverride) _introRuntime.opts = { ..._introRuntime.opts, ...optsOverride };
  const overlay = _introEnsureDom();
  if (!overlay) return;

  if (_introRuntime.leaveTimer) clearTimeout(_introRuntime.leaveTimer);
  if (_introRuntime.revealTimer) clearTimeout(_introRuntime.revealTimer);

  const curStyle = ENABLE_SPRITE_STACK && _introRuntime.opts?.currentStyle === 'ss' ? 'ss' : '3d';
  _introSyncTheme(curStyle);
  _introUpdateSummaryUi();

  const skipChk = document.getElementById('intro-skip-checkbox');
  if (skipChk) skipChk.checked = _introReadSkipPref();

  overlay.classList.remove('hidden', 'is-leaving');
  overlay.setAttribute('aria-hidden', 'false');
  _introRuntime.isOpen = true;

  if (ENABLE_SPRITE_STACK) {
    // 开场由左侧轻扫展露右半区双画风对比光幕
    _introApplySplit(18, true);
    const restSplit = curStyle === 'ss' ? 36 : 62;
    _introRuntime.revealTimer = setTimeout(() => {
      if (isIntroScreenOpen()) _introApplySplit(restSplit, false);
    }, 80);
  } else {
    _introApplySplit(100, true);
  }

  _introStartFx();
}

export function initIntroScreen(opts = {}) {
  _introRuntime.opts = opts;
  _introRuntime.initialized = true;
  if (shouldAutoShowIntro(opts)) {
    openIntroScreen(opts);
  }
}
