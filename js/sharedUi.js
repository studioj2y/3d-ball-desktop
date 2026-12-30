import { ENABLE_SPRITE_STACK, WISHES } from './constants.js';
import {
  getTravelerMeta,
  getTravelerAvatarUrl,
  getTravelerPostcardUrl,
  renderTravelerPostcardAsync,
  getScenePostcardUrl,
} from './travelerArt.js';
import { getClueStage } from './sceneRules.js';
import { downloadDataUrl } from './postcard.js';
import { getEditionConfig, getEligibleWishes, isDemoEdition } from './editionConfig.js';

export const TIME_CYCLE_SEQ = ['day', 'sunset', 'night'];
export const WEATHER_CYCLE_SEQ = ['sakura', 'clear', 'rain', 'snow'];
export const SEASON_CYCLE_SEQ = ['spring', 'summer', 'autumn', 'winter'];

export const TIME_LABELS = {
  day: '🌤️ 晴晨光影',
  sunset: '🌇 橘子海黄昏',
  night: '🌙 银河星夜',
};

export const WEATHER_LABELS = {
  clear: '☀️ 晴朗微风',
  sakura: '🌸 樱吹雪',
  rain: '🌧️ 治愈微雨',
  snow: '❄️ 冬日轻雪',
};

export const SEASON_LABELS = {
  spring: '🌸 春 · 樱风',
  summer: '☀️ 夏 · 潮音',
  autumn: '🍁 秋 · 红叶',
  winter: '❄️ 冬 · 雪见',
};

export function normalizeSeasonMode(raw) {
  return SEASON_CYCLE_SEQ.includes(raw) ? raw : 'spring';
}

export function computeNextCycleStep(curTime, curWeather, cycleMode = 'both', curSeason = 'spring') {
  let nextTime = curTime;
  let nextWeather = curWeather;
  const safeSeason = normalizeSeasonMode(curSeason);
  let nextSeason = safeSeason;

  if (cycleMode === 'time') {
    const ti = TIME_CYCLE_SEQ.indexOf(curTime);
    nextTime = TIME_CYCLE_SEQ[(ti + 1) % TIME_CYCLE_SEQ.length];
  } else if (cycleMode === 'season') {
    const wi = WEATHER_CYCLE_SEQ.indexOf(curWeather);
    nextWeather = WEATHER_CYCLE_SEQ[(wi + 1) % WEATHER_CYCLE_SEQ.length];
    const si = SEASON_CYCLE_SEQ.indexOf(safeSeason);
    nextSeason = SEASON_CYCLE_SEQ[(si + 1) % SEASON_CYCLE_SEQ.length];
  } else {
    // 日夜 + 四季联动：每轮走完 昼->暮->夜 后切入下一季节的清晨
    const ti = TIME_CYCLE_SEQ.indexOf(curTime);
    const nextTi = (ti + 1) % TIME_CYCLE_SEQ.length;
    nextTime = TIME_CYCLE_SEQ[nextTi];
    if (nextTi === 0) {
      const wi = WEATHER_CYCLE_SEQ.indexOf(curWeather);
      nextWeather = WEATHER_CYCLE_SEQ[(wi + 1) % WEATHER_CYCLE_SEQ.length];
      const si = SEASON_CYCLE_SEQ.indexOf(safeSeason);
      nextSeason = SEASON_CYCLE_SEQ[(si + 1) % SEASON_CYCLE_SEQ.length];
    }
  }

  return {
    timeMode: nextTime,
    weatherMode: nextWeather,
    seasonMode: nextSeason,
    timeChanged: nextTime !== curTime,
    weatherChanged: nextWeather !== curWeather,
    seasonChanged: nextSeason !== safeSeason,
  };
}

export function renderTravelerAvatar(el, wishId, style = '3d') {
  if (!el) return;
  const url = getTravelerAvatarUrl(wishId, style);
  el.textContent = '';
  el.classList.toggle('pixel-art', style === 'ss');
  let img = el.querySelector('img');
  if (!img) {
    img = document.createElement('img');
    img.className = 'traveler-avatar-img';
    img.alt = getTravelerMeta(wishId).traveler;
    el.appendChild(img);
  }
  img.src = url;
  img.alt = getTravelerMeta(wishId).traveler;
}

export function renderWishListContent(wishTab, opts) {
  if (!wishTab || !opts) return;
  const {
    wishStatuses = [],
    state,
    currentStyle = '3d',
    onLocateWish,
    onOpenCard,
    activeChapter = null,
    onIslandIds = null,
  } = opts;
  const onIslandSet = onIslandIds
    ? (onIslandIds instanceof Set ? onIslandIds : new Set(onIslandIds))
    : null;
  const edition = getEditionConfig();
  const demoMaxChapter = edition.mode === 'demo' ? (edition.maxChapter || 1) : null;
  wishTab.innerHTML = '';
  for (const ch of [1, 2, 3]) {
    const chList = wishStatuses.filter(w => w.chapter === ch);
    if (chList.length === 0) continue;
    const isDemoLockedCh = Boolean(demoMaxChapter && ch > demoMaxChapter);
    const block = document.createElement('div');
    block.className = 'chapter-block';
    block.innerHTML = `<div class="chapter-header">${chList[0].chapterName}${isDemoLockedCh ? ' · 完整版开放' : ''}</div>`;
    for (const w of chList) {
      const wIdx = wishStatuses.findIndex(x => x.id === w.id);
      const unlockedCard = !isDemoLockedCh && (w.completed || state?.unlockedTravelerCards?.has(w.id));
      const avUrl = isDemoLockedCh ? '' : getTravelerAvatarUrl(w.id, currentStyle);
      const isFutureChapter = !isDemoLockedCh && Boolean(activeChapter && w.chapter > activeChapter && !w.completed);
      const isOffIslandPending = !isDemoLockedCh && Boolean(onIslandSet && !w.completed && !isFutureChapter && !onIslandSet.has(w.id));
      const canLocate = !isDemoLockedCh && !isFutureChapter && (!onIslandSet || onIslandSet.has(w.id));
      let statusTagHtml = '';
      if (isDemoLockedCh) {
        statusTagHtml = '<span class="chap-tag">🔒 完整版解锁</span>';
      } else if (w.completed) {
        statusTagHtml = '<span class="done-tag">✔ 已完成</span>';
      } else if (isFutureChapter) {
        statusTagHtml = `<span class="chap-tag">第 ${w.chapter} 章解锁</span>`;
      } else if (isOffIslandPending) {
        statusTagHtml = '<span class="chap-tag">前位启程后到来</span>';
      } else if (w.ready) {
        statusTagHtml = '<span class="chap-tag">可交付!</span>';
      }
      const row = document.createElement('div');
      row.className = 'wish-row-card' + (w.completed ? ' done' : '');
      const avatarHtml = avUrl
        ? `<img class="wish-row-avatar ${currentStyle === 'ss' ? 'pixel-art' : ''}" src="${avUrl}" alt="${w.traveler}" />`
        : `<div class="wish-row-avatar" style="display:flex;align-items:center;justify-content:center;background:rgba(120,108,92,0.12);font-size:16px;">🔒</div>`;
      row.innerHTML = `
        <div class="wish-row-main">
          ${avatarHtml}
          <div>
            <strong>${w.title}</strong>（${w.traveler}）
            <div style="color:var(--ink-soft);margin-top:2px;">${w.hint} · <span style="color:var(--accent-warm);">${w.rewardText}</span></div>
          </div>
        </div>
        <div class="wish-row-actions">
          ${statusTagHtml}
          ${unlockedCard ? `<button class="chip-btn btn-open-card" title="${ENABLE_SPRITE_STACK ? '欣赏双画风明信片' : '欣赏绘本明信片'}">🖼️ 明信片</button>` : ''}
          ${canLocate ? '<button class="chip-btn btn-locate-wish">定位</button>' : ''}
        </div>
      `;
      row.querySelector('.btn-locate-wish')?.addEventListener('click', () => onLocateWish?.(wIdx));
      const cardBtn = row.querySelector('.btn-open-card');
      if (cardBtn) {
        cardBtn.addEventListener('click', () => onOpenCard?.(w.id));
      }
      block.appendChild(row);
    }
    wishTab.appendChild(block);
  }
}

export function renderPostcardsCollection(cardWrap, opts) {
  if (!cardWrap || !opts) return;
  const {
    state,
    galleryStyle,
    onChangeGalleryStyle,
    onOpenCard,
  } = opts;

  cardWrap.innerHTML = '';

  const eligibleWishes = getEligibleWishes(WISHES);
  const eligibleIds = new Set(eligibleWishes.map(w => w.id));
  const unlockedSet = new Set((state.completedWishes || []).filter(id => eligibleIds.has(id)));
  if (state.unlockedTravelerCards) {
    for (const wid of state.unlockedTravelerCards) {
      if (eligibleIds.has(wid)) unlockedSet.add(wid);
    }
  }

  const activeGalleryStyle = ENABLE_SPRITE_STACK && galleryStyle === 'ss' ? 'ss' : '3d';

  // 1. 旅人绘本明信片收藏册区域
  const header = document.createElement('div');
  header.className = 'collection-head-row';
  header.innerHTML = `
    <div>
      <strong>📮 ${ENABLE_SPRITE_STACK ? '旅人双画风明信片' : '旅人明信片'}（${unlockedSet.size} / ${eligibleWishes.length}）</strong>
      <div class="collection-sub">${ENABLE_SPRITE_STACK
        ? '达成心愿同时收录手绘水彩与像素切片两款明信片'
        : '达成旅人心愿即可收录专属纪念明信片'}</div>
    </div>
    ${ENABLE_SPRITE_STACK ? `
      <div class="style-toggle-pills">
        <button class="chip-btn ${activeGalleryStyle === '3d' ? 'active' : ''}" data-gstyle="3d">🎨 3D 绘本画风</button>
        <button class="chip-btn ${activeGalleryStyle === 'ss' ? 'active' : ''}" data-gstyle="ss">🧱 像素切片画风</button>
      </div>
    ` : ''}
  `;
  header.querySelectorAll('button[data-gstyle]').forEach(btn => {
    btn.addEventListener('click', () => onChangeGalleryStyle(btn.dataset.gstyle));
  });
  cardWrap.appendChild(header);

  const tGrid = document.createElement('div');
  tGrid.className = 'traveler-card-grid';
  for (const w of eligibleWishes) {
    const unlocked = unlockedSet.has(w.id);
    const meta = getTravelerMeta(w.id);
    const avUrl = getTravelerAvatarUrl(w.id, activeGalleryStyle);
    const item = document.createElement('div');
    item.className = 'traveler-collect-card' + (unlocked ? ' unlocked' : ' locked');

    if (unlocked) {
      const cardUrl = getTravelerPostcardUrl(w.id, activeGalleryStyle);
      item.innerHTML = `
        <img class="collect-thumb" src="${cardUrl}" alt="${meta.cardTitle}" />
        <div class="collect-card-foot">
          <img class="collect-av ${activeGalleryStyle === 'ss' ? 'pixel-art' : ''}" src="${avUrl}" alt="${w.traveler}" />
          <div class="collect-meta-text">
            <strong>${meta.cardTitle}</strong>
            <span>${w.traveler} · ${ENABLE_SPRITE_STACK ? '点击放大或切换画风' : '点击查看大图与下载'}</span>
          </div>
        </div>
      `;
      const thumbEl = item.querySelector('.collect-thumb');
      renderTravelerPostcardAsync(w.id, activeGalleryStyle).then(renderedUrl => {
        if (thumbEl && thumbEl.isConnected) thumbEl.src = renderedUrl;
      }).catch(() => {});
      item.addEventListener('click', () => onOpenCard(w.id, activeGalleryStyle));
    } else {
      item.innerHTML = `
        <div class="collect-locked-art">
          <img class="collect-locked-av ${activeGalleryStyle === 'ss' ? 'pixel-art' : ''}" src="${avUrl}" alt="${w.traveler}" />
          <span class="collect-lock-badge">🔒 待寄出心愿</span>
        </div>
        <div class="collect-card-foot">
          <div class="collect-meta-text">
            <strong>${w.traveler} · ${w.title}</strong>
            <span>${w.hint}</span>
          </div>
        </div>
      `;
    }
    tGrid.appendChild(item);
  }
  cardWrap.appendChild(tGrid);

  // 2. 自由拍照留影明信片区域
  const snapHead = document.createElement('div');
  snapHead.className = 'sub-heading';
  snapHead.style.marginTop = '16px';
  snapHead.textContent = `📷 沙盘留影 (${state.postcards.length})`;
  cardWrap.appendChild(snapHead);

  if (state.postcards.length === 0) {
    const empty = document.createElement('div');
    empty.style.cssText = 'color:var(--ink-soft);padding:14px 4px;font-size:12.5px;';
    empty.textContent = '点右上角 📷（或按 P）即可拍下此刻风景，存入相册或下载珍藏。';
    cardWrap.appendChild(empty);
  } else {
    const sGrid = document.createElement('div');
    sGrid.className = 'postcard-grid';
    for (const pc of state.postcards) {
      const el = document.createElement('div');
      el.className = 'saved-card';
      el.innerHTML = `
        <img src="${pc.dataUrl}" alt="${pc.title}" />
        <div class="saved-card-meta">
          <span>${pc.title}</span>
          <button class="chip-btn">下载</button>
        </div>
      `;
      el.querySelector('button').addEventListener('click', () => downloadDataUrl(pc.dataUrl, `shiooto-${pc.id}.png`));
      sGrid.appendChild(el);
    }
    cardWrap.appendChild(sGrid);
  }
}

let _uiOnTravelerCardClose = null;

export function notifyTravelerCardClosed() {
  const cb = _uiOnTravelerCardClose;
  _uiOnTravelerCardClose = null;
  if (typeof cb === 'function') {
    cb();
  }
}

export function showTravelerCardModal(wishId, initialStyle = '3d', opts = {}) {
  const modal = document.getElementById('modal-traveler-card');
  if (!modal) return;
  _uiOnTravelerCardClose = typeof opts?.onClose === 'function' ? opts.onClose : null;
  let activeStyle = ENABLE_SPRITE_STACK && initialStyle === 'ss' ? 'ss' : '3d';
  let renderToken = 0;
  const meta = getTravelerMeta(wishId);
  modal.querySelector('.tc-style-bar')?.classList.toggle('hidden', !ENABLE_SPRITE_STACK);

  const imgEl = document.getElementById('tc-card-img');
  const avEl = document.getElementById('tc-avatar-img');
  const sceneBadgeEl = document.getElementById('tc-scene-badge');
  const titleEl = document.getElementById('tc-title');
  const quoteEl = document.getElementById('tc-quote');
  if (avEl) avEl.classList.remove('hidden');
  if (sceneBadgeEl) sceneBadgeEl.classList.add('hidden');
  const btn3d = document.getElementById('tc-btn-3d');
  const btnSs = document.getElementById('tc-btn-ss');
  const btnDl = document.getElementById('tc-btn-download');
  const btnSnap = document.getElementById('tc-btn-snapshot');

  const refreshView = () => {
    const token = ++renderToken;
    const styleSnap = activeStyle;
    const quickUrl = getTravelerPostcardUrl(wishId, styleSnap);
    const avUrl = getTravelerAvatarUrl(wishId, styleSnap);
    if (imgEl) {
      imgEl.src = quickUrl;
      imgEl.classList.remove('pixel-art');
    }
    if (avEl) {
      avEl.src = avUrl;
      avEl.classList.toggle('pixel-art', styleSnap === 'ss');
    }
    if (titleEl) titleEl.textContent = `${meta.traveler} · ${meta.cardTitle}`;
    if (quoteEl) quoteEl.textContent = meta.quote;
    btn3d?.classList.toggle('active', styleSnap === '3d');
    btnSs?.classList.toggle('active', styleSnap === 'ss');

    renderTravelerPostcardAsync(wishId, styleSnap).then(renderedUrl => {
      if (token !== renderToken) return;
      if (imgEl) imgEl.src = renderedUrl;
    }).catch(() => {});
  };

  if (btn3d) btn3d.onclick = () => { activeStyle = '3d'; refreshView(); };
  if (btnSs) btnSs.onclick = () => { activeStyle = 'ss'; refreshView(); };
  if (btnDl) {
    btnDl.textContent = '💾 下载 PNG';
    btnDl.onclick = async () => {
      const url = await renderTravelerPostcardAsync(wishId, activeStyle);
      downloadDataUrl(url, `shiooto-${wishId}-${activeStyle}.png`);
    };
  }
  if (btnSnap) {
    if (opts.onTakeSnapshot) {
      btnSnap.classList.remove('hidden');
      btnSnap.onclick = () => {
        modal.classList.add('hidden');
        notifyTravelerCardClosed();
        opts.onTakeSnapshot();
      };
    } else {
      btnSnap.classList.add('hidden');
    }
  }

  refreshView();
  modal.classList.remove('hidden');
}

export function showScenePostcardModal(rule) {
  const modal = document.getElementById('modal-traveler-card');
  if (!modal || !rule) return;
  _uiOnTravelerCardClose = null;
  modal.querySelector('.tc-style-bar')?.classList.add('hidden');

  const imgEl = document.getElementById('tc-card-img');
  const avEl = document.getElementById('tc-avatar-img');
  const sceneBadgeEl = document.getElementById('tc-scene-badge');
  const titleEl = document.getElementById('tc-title');
  const quoteEl = document.getElementById('tc-quote');
  const btnDl = document.getElementById('tc-btn-download');
  const btnSnap = document.getElementById('tc-btn-snapshot');

  const url = getScenePostcardUrl(rule.postcardId || rule.id);
  if (avEl) {
    avEl.classList.add('hidden');
    avEl.removeAttribute('src');
  }
  if (sceneBadgeEl) {
    sceneBadgeEl.textContent = rule.icon || '🔮';
    sceneBadgeEl.classList.remove('hidden');
  }
  if (titleEl) titleEl.textContent = rule.title || '场景明信片';
  if (quoteEl) quoteEl.textContent = rule.desc || '';
  if (imgEl) {
    imgEl.src = url;
    imgEl.alt = rule.title || '场景明信片';
    imgEl.classList.remove('pixel-art');
  }
  if (btnSnap) {
    btnSnap.classList.add('hidden');
    btnSnap.onclick = null;
  }
  if (btnDl) {
    btnDl.textContent = url.startsWith('data:image/webp') ? '💾 下载图片' : '💾 下载 PNG';
    btnDl.onclick = () => {
      if (!url) return;
      const ext = url.startsWith('data:image/webp') ? 'webp' : 'png';
      downloadDataUrl(url, `shiooto-scene-${rule.id}.${ext}`);
    };
  }
  modal.classList.remove('hidden');
}

export function renderClueLibrary(wrap, opts = {}) {
  if (!wrap) return;
  const { state, rules = [], onOpenScenePostcard } = opts;
  const demoMode = isDemoEdition();
  const unlocked = !demoMode && Boolean(state?.scenesUnlocked || state?.prefs?.freeBuild || state?.finaleShown);
  wrap.innerHTML = '';

  if (!unlocked) {
    wrap.classList.remove('grid-cards');
    wrap.innerHTML = `
      <div class="clue-locked-panel">
        <div class="clue-locked-icon">🔒</div>
        <div class="clue-locked-title">「线索库」暂未开启</div>
        <div class="clue-locked-desc">${demoMode ? '「线索库」与隐藏涌现场景将在完整版中开放' : '完成第三章特别心愿后解锁「线索库」'}</div>
      </div>
    `;
    return;
  }

  wrap.classList.add('grid-cards');
  for (const rule of rules) {
    if (!rule) continue;
    const stage = getClueStage(state, rule.id);
    const isRealized = stage === 'realized';
    const isHeard = stage === 'heard';

    const card = document.createElement(isRealized ? 'button' : 'article');
    if (isRealized) card.type = 'button';
    card.className = `clue-card ${stage}`;

    const stageLabel = isRealized ? '已实现' : (isHeard ? '已听闻线索' : '传闻');
    const iconText = (isRealized || isHeard) ? (rule.icon || '🔮') : '🌫️';
    const titleText = isRealized
      ? rule.title
      : (isHeard ? `将明的光景 · ${rule.title}` : '？？？');
    const bodyText = isRealized
      ? rule.desc
      : (isHeard ? rule.clearHint : rule.vagueHint);
    const thumbUrl = isRealized ? getScenePostcardUrl(rule.postcardId || rule.id) : '';

    card.innerHTML = `
      <div class="clue-card-top">
        <span class="clue-card-icon">${iconText}</span>
        <strong class="clue-card-title">${titleText}</strong>
        <span class="clue-stage-badge ${stage}">${stageLabel}</span>
      </div>
      <div class="clue-card-desc">${bodyText || ''}</div>
      ${thumbUrl ? `<img class="clue-card-thumb" src="${thumbUrl}" alt="${rule.title}" />` : ''}
      ${isRealized ? '<div class="clue-card-action">🖼️ 点击查看大图与下载场景明信片</div>' : ''}
    `;
    if (isRealized) {
      card.addEventListener('click', () => onOpenScenePostcard?.(rule));
    }
    wrap.appendChild(card);
  }
}

export function syncCycleControlsUi(prefs) {
  if (!prefs || typeof document === 'undefined') return;
  const on = Boolean(prefs.autoCycle);
  const btnMain = document.getElementById('btn-auto-cycle');
  const btnCompact = document.getElementById('btn-compact-cycle');
  if (btnMain) {
    btnMain.classList.toggle('active', on);
    btnMain.classList.toggle('spinning', on);
  }
  if (btnCompact) {
    btnCompact.classList.toggle('active', on);
  }
  const chk = document.getElementById('chk-auto-cycle');
  const selMode = document.getElementById('sel-cycle-mode');
  const selSec = document.getElementById('sel-cycle-sec');
  if (chk) chk.checked = on;
  if (selMode) selMode.value = prefs.autoCycleMode || 'both';
  if (selSec) selSec.value = String(prefs.autoCycleSec || 30);
}

export function updateSpacePillUi(held) {
  if (typeof document === 'undefined') return;
  const pill = document.getElementById('space-mode-pill');
  if (pill) pill.classList.toggle('hidden', !held);
  const interactBtn = document.querySelector('#tool-list .tool-btn[data-tool="interact"]');
  if (interactBtn) interactBtn.classList.toggle('temp-space', held);
}
