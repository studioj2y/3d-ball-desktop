import * as THREE from 'three';
import {
  ENABLE_SPRITE_STACK,
  LEVEL_H,
  WATER_Y,
  TOOLS,
  TRAIN_SKIN_MAP,
  DISCOVERIES,
  WISHES,
  POSTCARD_STAMPS,
  MOOD_BADGES,
} from './constants.js';
import { gridToWorld } from './railGraph.js';
import { scanDiscoveriesAndWishes } from './discoveryAndWishes.js';
import { captureCanvasPostcardDataUrl } from './postcard.js';
import {
  isToolUnlocked,
  syncUnlockedTools,
  getUnlockHintText,
  getActiveChapterAndDueWishes,
  computeHintCells,
  getHintFallbackTip,
} from './guidance.js';
import { getTravelerAvatarUrl } from './travelerArt.js';
import { isIntroScreenOpen } from './introScreen.js';
import { DesktopBridge } from './desktopBridge.js';
import { getEditionConfig, getEligibleWishes, formatWishlistUrl, isDemoEdition } from './editionConfig.js';
import { SCENE_RULES } from './sceneRules.js';
import {
  renderTravelerAvatar,
  renderWishListContent,
  renderPostcardsCollection,
  renderClueLibrary,
  showTravelerCardModal,
  showScenePostcardModal,
} from './sharedUi.js';

export function installAppTravelerUiMethods(proto) {
  Object.assign(proto, {
    syncDiscoveryAndWishes(silent, opts = {}) {
      const activeCnt = this.trainSys.trains.filter(t => t.active).length || this.trainCount;
      const scan = scanDiscoveriesAndWishes(this.state, silent, activeCnt);
      this.lastScanResult = scan;
      const { newlyUnlocked, newlyIslandStamps, newlyRankUp, wishStatuses, progression } = scan;

      const rankIcon = document.getElementById('rank-icon');
      if (rankIcon) rankIcon.textContent = progression.curRank.icon;
      const rankText = document.getElementById('rank-text');
      if (rankText) rankText.textContent = `Lv.${progression.curRank.rank} ${progression.curRank.title}`;
      const charmBadge = document.getElementById('charm-badge');
      if (charmBadge) charmBadge.textContent = String(progression.totalCharm);
      const discBadge = document.getElementById('discovery-badge');
      if (discBadge) discBadge.textContent = `${this.state.discovered.size}/${DISCOVERIES.length}`;
      const tripText = `👤 ${this.state.totalTrips}`;
      const tripReadout = document.getElementById('trip-readout');
      if (tripReadout) tripReadout.textContent = tripText;
      const trainChipTrips = document.getElementById('train-chip-trips');
      if (trainChipTrips) trainChipTrips.textContent = tripText;

      for (const d of newlyUnlocked) {
        this.audio.playDiscoveryChime();
        this.showToast(d.icon, `发现新生态图鉴「${d.title}」！`);
      }
      for (const tour of newlyIslandStamps) {
        this.audio.playDiscoveryChime();
        this.showToast(tour.icon, `荣获远期纪念章「${tour.title}」！`);
      }
      if (newlyRankUp) {
        this.audio.playDiscoveryChime();
        this.showToast(newlyRankUp.icon, `小镇荣升 Lv.${newlyRankUp.rank}「${newlyRankUp.title}」，解锁新邮戳！`);
      }

      if (this.travelerSys) {
        this.travelerSys.syncFromState(this.state, wishStatuses, {
          instant: Boolean(opts?.instantTravelers),
          reset: Boolean(opts?.resetTravelers),
          ...(typeof opts?.onboarding === 'boolean' ? { onboarding: opts.onboarding } : {}),
        });
      }

      if (opts?.resetTravelers) {
        this._lastHeardChecklistOk.clear();
      }

      const entries = this.travelerSys?.logic?.entries || [];
      const nextHeardSnap = new Map();
      let bubbleIdx = 0;
      for (const entry of entries) {
        if (entry.phase === 'leaving') continue;
        const status = wishStatuses.find(w => w.id === entry.wishId);
        if (!status) continue;
        const okArr = (status.checklist || []).map(item => Boolean(item.ok));
        const isHeard = entry.heard || this.state.heardWishes.has(entry.wishId);
        if (isHeard) {
          nextHeardSnap.set(entry.wishId, okArr);
          const prevArr = this._lastHeardChecklistOk.get(entry.wishId);
          if (!silent && entry.phase !== 'due' && Array.isArray(prevArr)) {
            let newlyDone = 0;
            for (let i = 0; i < okArr.length; i++) {
              if (okArr[i] && !prevArr[i]) newlyDone++;
            }
            if (newlyDone > 0) {
              const doneCount = okArr.filter(Boolean).length;
              const shortName = status.traveler.slice(-2);
              const cell = this._lastBuildCell || { gx: entry.gx, gz: entry.gz };
              this.showWorldBubble(cell.gx, cell.gz, `✓ ${shortName} ${doneCount}/${okArr.length}`, bubbleIdx++);
            }
          }
        }
      }
      this._lastHeardChecklistOk = nextHeardSnap;
      this._lastSyncWorldBubbles = bubbleIdx;

      if (this.guideHintTarget) {
        const targetWish = wishStatuses.find(w => w.id === this.guideHintTarget.wishId);
        const targetItem = targetWish?.checklist?.[this.guideHintTarget.itemIdx];
        if (!targetWish || targetWish.completed || targetItem?.ok) {
          this.clearGuideHints();
        }
      }

      this.renderTravelerPill();
      this._lastTravelerSig = entries.map(e => `${e.wishId}:${e.phase}`).join('|');

      if (this.onboarding?.active && !this.onboarding.ignoreReadyFinish) {
        const nagiStatus = wishStatuses.find(w => w.id === 'wish_loop_bridge');
        if (nagiStatus && !nagiStatus.completed && nagiStatus.ready) {
          this.finishOnboarding();
        }
      }

      if (this.activeTravelerWishId) {
        const trvModal = document.getElementById('modal-traveler');
        if (trvModal && !trvModal.classList.contains('hidden')) {
          this._renderTravelerModalContent(this.activeTravelerWishId);
        }
      }
    },

    showWorldBubble(gx, gz, text, stackIdx = 0) {
      const container = document.getElementById('world-bubbles');
      if (!container || !this.camera || !this.state?.inBounds(gx, gz)) return;
      const tile = this.state.getTile(gx, gz);
      const { wx, wz } = gridToWorld(gx, gz);
      const wy = (!tile || tile.level <= 0 ? WATER_Y : tile.level * LEVEL_H) + 0.55;
      const v = new THREE.Vector3(wx, wy, wz);
      const camDir = new THREE.Vector3();
      this.camera.getWorldDirection(camDir);
      if (v.clone().sub(this.camera.position).dot(camDir) <= 0.05) return;
      this.camera.updateMatrixWorld();
      v.project(this.camera);
      if (v.z < -1 || v.z > 1) return;
      const sx = (v.x * 0.5 + 0.5) * window.innerWidth;
      const sy = (-v.y * 0.5 + 0.5) * window.innerHeight - stackIdx * 28;
      const el = document.createElement('div');
      el.className = 'world-bubble';
      el.textContent = text;
      el.style.left = `${Math.max(48, Math.min(window.innerWidth - 48, sx)).toFixed(1)}px`;
      el.style.top = `${Math.max(44, Math.min(window.innerHeight - 44, sy)).toFixed(1)}px`;
      container.appendChild(el);
      setTimeout(() => el.remove(), 1650);
    },

    showVillagerEmote(wx, wy, wz, emoji) {
      if (!emoji || isIntroScreenOpen() || (this.followCam && this.followCabView)) return;
      if (document.body.classList.contains('ui-hidden')) return;
      const container = document.getElementById('world-bubbles');
      if (!container || !this.camera) return;
      if (container.querySelectorAll('.villager-emote-bubble').length >= 3) return;

      const v = this._emoteTmpVec || (this._emoteTmpVec = new THREE.Vector3());
      const camDir = this._emoteTmpDir || (this._emoteTmpDir = new THREE.Vector3());
      v.set(wx, wy + 0.08, wz);
      this.camera.getWorldDirection(camDir);
      if (
        (v.x - this.camera.position.x) * camDir.x +
        (v.y - this.camera.position.y) * camDir.y +
        (v.z - this.camera.position.z) * camDir.z <= 0.05
      ) {
        return;
      }
      this.camera.updateMatrixWorld();
      v.project(this.camera);
      if (v.z < -1 || v.z > 1) return;

      const sx = (v.x * 0.5 + 0.5) * window.innerWidth;
      const sy = (-v.y * 0.5 + 0.5) * window.innerHeight;
      if (sx < 28 || sx > window.innerWidth - 28 || sy < 36 || sy > window.innerHeight - 72) return;

      const el = document.createElement('div');
      el.className = 'villager-emote-bubble';
      el.textContent = emoji;
      el.style.left = `${sx.toFixed(1)}px`;
      el.style.top = `${sy.toFixed(1)}px`;
      container.appendChild(el);
      setTimeout(() => el.remove(), 1750);
    },

    recordCurrentPostcardMood() {
      const tMode = this.atmosphere?.timeMode || 'day';
      const wMode = this.atmosphere?.weatherMode || 'sakura';
      const skin = this.currentSkin || 'enoden';
      this.state.capturedMoods.add(`time_${tMode}`);
      this.state.capturedMoods.add(`weather_${wMode}`);
      this.state.capturedMoods.add(`skin_${skin}`);
      this.state.capturedMoods.add(`photo_combo_${tMode}_${wMode}`);
      this.state.capturedMoods.add(`photo_skin_${tMode}_${skin}`);
      if ((this.activeScenes?.get('summer_festival')?.length || 0) > 0 && (tMode === 'sunset' || tMode === 'night')) {
        this.state.capturedMoods.add('festival_night_photo');
      }
      this.syncDiscoveryAndWishes(false);
      this.scheduleAutoSave();
    },

    focusWishGuide(guide, wishId = null, itemIdx = null) {
      if (!guide) return;
      if (guide.action === 'photoMood') {
        if (guide.targetTime) this.setTimeMode(guide.targetTime, false);
        if (guide.targetWeather) this.setWeatherMode(guide.targetWeather, false);
        if (guide.targetSkin) {
          const chosenSkin = this.state.unlockedSkins.has(guide.targetSkin)
            ? guide.targetSkin
            : (['starry', 'steam'].find(s => this.state.unlockedSkins.has(s)) || null);
          if (chosenSkin) {
            this.currentSkin = chosenSkin;
            this.state.prefs.currentSkin = chosenSkin;
            this.trainSys?.setAllTrainsSkin(chosenSkin);
            this.refreshSkinSelect?.();
          }
        }
        this.scheduleAutoSave();
        if (guide.tip) this.showToast('📷', guide.tip);
        this.openPostcardPreview();
        return;
      }
      if (guide.action === 'trainPanel') {
        this.openTrainPanel(true);
        const tipEl = document.getElementById('tool-tip');
        if (tipEl && guide.tip) tipEl.textContent = guide.tip;
        if (guide.tip) this.showToast('🚃', guide.tip);
        return;
      }
      if (guide.action === 'album') {
        this.openAlbumModal('discoveries');
        if (guide.tip) this.showToast('📖', guide.tip);
        return;
      }
      if (guide.tool) {
        if (!isToolUnlocked(guide.tool, this.state)) {
          this.showToast('🔒', getUnlockHintText(guide.tool) || '暂未解锁该工具');
          return;
        }
        this.selectTool(guide.tool, { toggleSame: false, variant: guide.variant });
        if (guide.hint) {
          const cells = computeHintCells(this.state, guide.hint, 8);
          const tip = cells.length > 0 ? (guide.tip || '') : (getHintFallbackTip(guide.hint) || guide.tip || '');
          this.showGuideHints(cells, tip, wishId, itemIdx);
        } else if (guide.tip) {
          const tipEl = document.getElementById('tool-tip');
          if (tipEl) tipEl.textContent = guide.tip;
        }
        return;
      }
      if (guide.tip) {
        const tipEl = document.getElementById('tool-tip');
        if (tipEl) tipEl.textContent = guide.tip;
        this.showToast('💡', guide.tip);
      }
    },

    focusAndOpenTraveler(wishId) {
      if (!wishId) return;
      if (this.possessedVillager) this.exitPossessionMode(null, { skipTween: true });
      if (this.followCam) this.toggleFollowCam(false);
      if (this.roamMode) this.toggleRoamMode(false);
      const pos = this.travelerSys?.getTravelerWorldPos(wishId);
      if (pos) {
        const offsetDir = this.camera.position.clone().sub(this.controls.target);
        if (offsetDir.lengthSq() < 1e-4) {
          offsetDir.set(-23.8, 13.0, 33.0);
        }
        offsetDir.normalize();
        const target = new THREE.Vector3(pos.x, pos.y + 0.15, pos.z);
        const toCamPos = target.clone().addScaledVector(offsetDir, 9.0);
        toCamPos.y = Math.max(pos.y + 2.2, toCamPos.y);
        this.startCameraTween(toCamPos, target, 0.45);
      }
      this.openTravelerModal(wishId);
    },

    _renderClueTravelerModalContent(clueEntry) {
      if (!clueEntry) return;
      const rule = clueEntry.sceneId ? SCENE_RULES.find(r => r.id === clueEntry.sceneId) : null;
      const speaker = clueEntry.clueSpeaker || rule?.clueSpeaker || '过路旅人';
      const dialog = clueEntry.clueDialog || rule?.clueDialog || clueEntry.hintLine || rule?.clearHint || '';

      const avEl = document.getElementById('trv-avatar-img');
      const cluePortrait = document.getElementById('trv-clue-portrait');
      avEl?.classList.add('hidden');
      cluePortrait?.classList.remove('hidden');

      const chEl = document.getElementById('trv-chapter');
      if (chEl) chEl.textContent = '✨ 小镇传闻';
      const nameEl = document.getElementById('trv-name');
      if (nameEl) nameEl.textContent = speaker;
      const titleEl = document.getElementById('trv-title');
      if (titleEl) {
        titleEl.textContent = clueEntry.title
          ? `听说过「${clueEntry.title}」吗？`
          : '听说小镇的传闻…';
      }
      const greetEl = document.getElementById('trv-greeting');
      if (greetEl) greetEl.textContent = dialog;

      document.getElementById('trv-page-tabs')?.classList.add('hidden');
      document.getElementById('trv-page-greeting')?.classList.remove('hidden');
      document.getElementById('trv-page-guide')?.classList.add('hidden');
      document.getElementById('trv-page-task')?.classList.add('hidden');
      document.getElementById('trv-reward-row')?.classList.add('hidden');
      document.getElementById('trv-reflection')?.classList.add('hidden');

      document.getElementById('btn-traveler-prev')?.classList.add('hidden');
      document.getElementById('btn-traveler-next')?.classList.add('hidden');
      document.getElementById('btn-traveler-claim')?.classList.add('hidden');
      document.getElementById('btn-traveler-open-card')?.classList.add('hidden');
      const closeBtn = document.getElementById('btn-traveler-close');
      if (closeBtn) {
        closeBtn.textContent = '记下了';
        closeBtn.classList.remove('hidden');
      }
    },

    _renderTravelerModalContent(wishId) {
      if (this.activeClueSceneId) {
        const clueEntry = this.travelerSys?.logic?.getEntry?.(wishId);
        if (clueEntry?.kind === 'clue') {
          this._renderClueTravelerModalContent(clueEntry);
          return;
        }
      }
      const wish = this.lastScanResult?.wishStatuses?.find(w => w.id === wishId);
      if (!wish) return;
      const isClaimedView = this._claimedModalWishId === wishId;
      const page = ['greeting', 'guide', 'task'].includes(this.travelerModalPage)
        ? this.travelerModalPage
        : 'task';

      const avEl = document.getElementById('trv-avatar-img');
      const cluePortrait = document.getElementById('trv-clue-portrait');
      avEl?.classList.remove('hidden');
      cluePortrait?.classList.add('hidden');
      if (avEl) {
        if (avEl.tagName === 'IMG') {
          avEl.src = getTravelerAvatarUrl(wish.id, '3d');
          avEl.alt = wish.traveler;
        } else {
          renderTravelerAvatar(avEl, wish.id, '3d');
        }
      }
      const chEl = document.getElementById('trv-chapter');
      if (chEl) chEl.textContent = wish.chapterName;
      const nameEl = document.getElementById('trv-name');
      if (nameEl) nameEl.textContent = wish.traveler;
      const titleEl = document.getElementById('trv-title');
      if (titleEl) titleEl.textContent = wish.title;

      const greetEl = document.getElementById('trv-greeting');
      if (greetEl) greetEl.textContent = wish.introGreeting || '';
      const descEl = document.getElementById('trv-desc');
      if (descEl) descEl.textContent = wish.desc || '';
      const guideEl = document.getElementById('trv-guide');
      if (guideEl) guideEl.textContent = wish.guideTip || wish.introGreeting || '';
      const guideHintEl = document.getElementById('trv-guide-hint');
      if (guideHintEl) guideHintEl.textContent = wish.hint || '';
      const rewEl = document.getElementById('trv-reward');
      if (rewEl) rewEl.textContent = wish.rewardText;

      const tabsEl = document.getElementById('trv-page-tabs');
      if (tabsEl) {
        tabsEl.classList.toggle('hidden', isClaimedView);
        tabsEl.querySelectorAll('.trv-page-tab').forEach(btn => {
          const active = btn.dataset.trvPage === page;
          btn.classList.toggle('active', active);
          btn.setAttribute('aria-selected', active ? 'true' : 'false');
        });
      }

      document.getElementById('trv-page-greeting')?.classList.toggle('hidden', isClaimedView || page !== 'greeting');
      document.getElementById('trv-page-guide')?.classList.toggle('hidden', isClaimedView || page !== 'guide');
      document.getElementById('trv-page-task')?.classList.toggle('hidden', isClaimedView || page !== 'task');
      document.getElementById('trv-reward-row')?.classList.toggle('hidden', !isClaimedView && page !== 'task');

      const ul = document.getElementById('trv-checklist');
      if (ul) {
        ul.innerHTML = '';
        wish.checklist.forEach((item, idx) => {
          const li = document.createElement('li');
          li.className = item.ok ? 'ok' : 'todo';
          const span = document.createElement('span');
          span.textContent = `${item.ok ? '✓' : '○'} ${item.label}`;
          li.appendChild(span);
          if (!item.ok && item.guide) {
            const goBtn = document.createElement('button');
            goBtn.type = 'button';
            goBtn.className = 'btn-wish-go';
            goBtn.textContent = '→ 去做';
            goBtn.addEventListener('click', e => {
              e.stopPropagation();
              this.closeTravelerModal(true);
              this.focusWishGuide(item.guide, wish.id, idx);
            });
            li.appendChild(goBtn);
          }
          ul.appendChild(li);
        });
      }

      const reflEl = document.getElementById('trv-reflection');
      if (reflEl) {
        reflEl.textContent = isClaimedView ? (wish.outroReflection || '谢谢你完成了我的心愿！') : '';
        reflEl.classList.toggle('hidden', !isClaimedView);
      }

      const canClaim = !isClaimedView && !wish.completed && Boolean(wish.ready);
      const prevBtn = document.getElementById('btn-traveler-prev');
      const nextBtn = document.getElementById('btn-traveler-next');
      const closeBtn = document.getElementById('btn-traveler-close');
      const claimBtn = document.getElementById('btn-traveler-claim');
      const openCardBtn = document.getElementById('btn-traveler-open-card');

      if (isClaimedView) {
        prevBtn?.classList.add('hidden');
        nextBtn?.classList.add('hidden');
        claimBtn?.classList.add('hidden');
        openCardBtn?.classList.remove('hidden');
        if (closeBtn) {
          closeBtn.textContent = '稍后再看';
          closeBtn.classList.remove('hidden');
        }
      } else if (page === 'greeting') {
        prevBtn?.classList.add('hidden');
        if (nextBtn) {
          nextBtn.textContent = '下一步 →';
          nextBtn.classList.remove('hidden');
        }
        claimBtn?.classList.add('hidden');
        openCardBtn?.classList.add('hidden');
        closeBtn?.classList.add('hidden');
      } else if (page === 'guide') {
        if (prevBtn) {
          prevBtn.textContent = '← 打招呼';
          prevBtn.classList.remove('hidden');
        }
        if (nextBtn) {
          nextBtn.textContent = '查看任务 →';
          nextBtn.classList.remove('hidden');
        }
        claimBtn?.classList.add('hidden');
        openCardBtn?.classList.add('hidden');
        closeBtn?.classList.add('hidden');
      } else {
        prevBtn?.classList.add('hidden');
        nextBtn?.classList.add('hidden');
        openCardBtn?.classList.add('hidden');
        claimBtn?.classList.toggle('hidden', !canClaim);
        if (closeBtn) {
          closeBtn.textContent = '好的，我去准备';
          closeBtn.classList.toggle('hidden', canClaim);
        }
      }
    },

    openTravelerModal(wishId) {
      if (!wishId) return;
      this.dismissQuickControlsCard(false);
      if (!this.lastScanResult) this.syncDiscoveryAndWishes(true);

      const clueEntry = this.travelerSys?.logic?.getEntry?.(wishId);
      if (clueEntry?.kind === 'clue') {
        this.activeClueSceneId = clueEntry.sceneId;
        this.activeTravelerWishId = wishId;
        this._claimedModalWishId = null;
        this.closeAllPopovers();
        this._renderClueTravelerModalContent(clueEntry);
        document.getElementById('modal-traveler')?.classList.remove('hidden');
        return;
      }

      const wish = this.lastScanResult?.wishStatuses?.find(w => w.id === wishId);
      if (!wish) return;

      this.activeClueSceneId = null;
      const wasAlreadyHeard = this.state.heardWishes.has(wishId) || this.state.completedWishes.includes(wishId);
      this.travelerModalPage = (!wasAlreadyHeard && !wish.ready) ? 'greeting' : 'task';
      this._claimedModalWishId = null;
      this.activeTravelerWishId = wishId;
      this.closeAllPopovers();
      const marked = this.travelerSys?.markHeard(wishId, this.state);
      if (!this._lastHeardChecklistOk.has(wishId)) {
        this._lastHeardChecklistOk.set(
          wishId,
          (wish.checklist || []).map(c => Boolean(c.ok))
        );
      }
      if (marked) {
        this.scheduleAutoSave();
      }
      if (wishId === 'wish_summer_festival') {
        this.refreshActiveScenes(false);
        this.syncDiscoveryAndWishes(true);
      }
      this.renderTravelerPill();
      this._renderTravelerModalContent(wishId);
      document.getElementById('modal-traveler')?.classList.remove('hidden');
      if (this.onboarding?.active && wishId === 'wish_loop_bridge' && this.onboarding.step === 'arrival') {
        this.onboarding.step = 'modal_open';
        this._setOnboardingToast('💌 看看小凪的招呼与说明，翻到「任务」后即可开始');
      }
    },

    _setOnboardingToast(text) {
      const box = document.getElementById('onboarding-toast');
      const txtEl = document.getElementById('onboarding-toast-text');
      if (txtEl && typeof text === 'string' && txtEl.textContent !== text) {
        txtEl.textContent = text;
      }
      if (box && box.classList.contains('hidden')) {
        box.classList.remove('hidden');
      }
    },

    _tweenCameraToTraveler(wishId, dist = 11.0, duration = 0.85) {
      const entry = this.travelerSys?.logic?.getEntry?.(wishId);
      let pos = null;
      if (entry && entry.phase === 'arriving' && Number.isFinite(entry.toX)) {
        pos = new THREE.Vector3(entry.toX, entry.toY, entry.toZ);
      } else {
        pos = this.travelerSys?.getTravelerWorldPos?.(wishId);
      }
      if (!pos) return false;
      const offsetDir = this.camera.position.clone().sub(this.controls.target);
      if (offsetDir.lengthSq() < 1e-4) {
        offsetDir.set(-19.2, 10.2, 26.8);
      }
      offsetDir.normalize();
      const target = new THREE.Vector3(pos.x, pos.y + 0.15, pos.z);
      const toCamPos = target.clone().addScaledVector(offsetDir, dist);
      toCamPos.y = Math.max(pos.y + 2.4, toCamPos.y);
      this.startCameraTween(toCamPos, target, duration);
      return true;
    },

    startOnboarding(replayMode = false) {
      if (this.possessedVillager) this.exitPossessionMode(null, { skipTween: true });
      if (this.followCam) this.toggleFollowCam(false);
      if (this.roamMode) this.toggleRoamMode(false);
      this.closeAllPopovers();
      document.getElementById('modal-traveler')?.classList.add('hidden');
      this.activeTravelerWishId = null;
      this.activeClueSceneId = null;
      if (!this.lastScanResult) {
        this.syncDiscoveryAndWishes(true);
      }

      const nagiId = 'wish_loop_bridge';
      const nagiDone = this.state.completedWishes.includes(nagiId);
      const wishStatuses = this.lastScanResult?.wishStatuses || [];
      const nagiStatus = wishStatuses.find(w => w.id === nagiId);
      let nagiEntry = this.travelerSys?.logic?.getEntry?.(nagiId) || null;
      const nagiAlreadyReady = Boolean(nagiEntry?.phase === 'ready' || (!nagiDone && nagiStatus?.ready));

      document.body.classList.add('onboarding');

      if (replayMode && (nagiDone || nagiAlreadyReady)) {
        this.onboarding = {
          active: true,
          step: 'build_hints',
          buildCount: 0,
          droppedOnce: false,
          replayMode: true,
          ignoreReadyFinish: true,
          camTweened: true,
          promptedClick: true,
          pendingNagiPrompt: false,
        };
        this.selectTool('track', { toggleSame: false });
        this.showQuickControlsCard(true);
        this._setOnboardingToast('🛤️ 逐格单击就能铺铁轨，点在海里变成栈桥（长按 1.5 秒可拆除）');
        return;
      }

      // Reset onboarding before dropTool so clearing any held tool on entry does not count as droppedOnce
      this.onboarding = {
        active: false,
        step: 'idle',
        buildCount: 0,
        droppedOnce: false,
        replayMode: false,
        ignoreReadyFinish: false,
        camTweened: false,
        promptedClick: false,
        pendingNagiPrompt: false,
      };
      if (this.currentTool !== 'interact') {
        this.dropTool();
      }

      if (this.travelerSys) {
        this.travelerSys.syncFromState(this.state, wishStatuses, {
          instant: false,
          onboarding: true,
        });
        nagiEntry = this.travelerSys.logic.getEntry(nagiId);
      }

      this.onboarding = {
        active: true,
        step: 'arrival',
        buildCount: 0,
        droppedOnce: false,
        replayMode: Boolean(replayMode),
        ignoreReadyFinish: false,
        camTweened: false,
        promptedClick: false,
        pendingNagiPrompt: false,
      };

      if (nagiEntry && (nagiEntry.phase === 'waiting' || nagiEntry.phase === 'heard' || nagiEntry.phase === 'arriving')) {
        this.onboarding.camTweened = this._tweenCameraToTraveler(nagiId, 11.0, 0.8);
        this._setOnboardingToast('🚃 小凪坐电车来了，点一下她吧');
        if (nagiEntry.phase !== 'arriving') {
          if (this.onboarding.camTweened && this.camTween) {
            this.onboarding.pendingNagiPrompt = true;
          } else {
            this.onboarding.promptedClick = true;
            this.showWorldBubble(nagiEntry.gx, nagiEntry.gz, '点一下她', 1);
          }
        }
      } else {
        this._setOnboardingToast('🚃 小凪坐电车来啦，马上进站下车…');
      }
    },

    updateOnboarding() {
      if (!this.onboarding?.active) return;
      const nagiId = 'wish_loop_bridge';
      const entry = this.travelerSys?.logic?.getEntry?.(nagiId);
      if (!entry) {
        if (!this.onboarding.ignoreReadyFinish && this.state.completedWishes.includes(nagiId)) {
          this.finishOnboarding();
        }
        return;
      }
      if (!this.onboarding.ignoreReadyFinish && entry.phase === 'ready') {
        this.finishOnboarding();
        return;
      }
      if (this.onboarding.step !== 'arrival') return;

      if (entry.phase === 'arriving' || entry.phase === 'waiting' || entry.phase === 'heard') {
        if (!this.onboarding.camTweened) {
          this.onboarding.camTweened = this._tweenCameraToTraveler(nagiId, 11.0, 0.9);
        }
        this._setOnboardingToast('🚃 小凪坐电车来了，点一下她吧');
        if (entry.phase !== 'arriving' && (!this.onboarding.promptedClick || this.onboarding.pendingNagiPrompt)) {
          if (!this.camTween) {
            this.onboarding.pendingNagiPrompt = false;
            this.onboarding.promptedClick = true;
            this.showWorldBubble(entry.gx, entry.gz, '点一下她', 1);
          } else {
            this.onboarding.pendingNagiPrompt = true;
          }
        }
      }
    },

    closeTravelerModal(usedGoBtn = false) {
      const modal = document.getElementById('modal-traveler');
      const wasOpen = Boolean(modal && !modal.classList.contains('hidden'));
      modal?.classList.add('hidden');
      const wishId = this.activeTravelerWishId;
      const clueSceneId = this.activeClueSceneId;
      this._claimedModalWishId = null;
      this.activeTravelerWishId = null;
      this.activeClueSceneId = null;
      if (!wasOpen) return;

      if (clueSceneId) {
        this.travelerSys?.dismissClueTraveler?.(clueSceneId, this.state);
        this.renderTravelerPill();
        this.scheduleAutoSave();
        this.showToast('🔮', '新线索已记入「线索库」');
        return;
      }

      if (this.onboarding?.active && wishId === 'wish_loop_bridge') {
        if (!this.lastScanResult) this.syncDiscoveryAndWishes(true);
        const wish = this.lastScanResult?.wishStatuses?.find(w => w.id === wishId);
        const firstTodoIdx = wish?.checklist?.findIndex(item => !item.ok && item.guide) ?? -1;
        if (firstTodoIdx === -1 && !this.onboarding.ignoreReadyFinish && wish?.ready) {
          this.finishOnboarding();
          return;
        }
        this.onboarding.step = 'build_hints';
        if (!usedGoBtn) {
          if (firstTodoIdx >= 0) {
            this.focusWishGuide(wish.checklist[firstTodoIdx].guide, wish.id, firstTodoIdx);
          } else {
            this.selectTool('track', { toggleSame: false });
          }
        }
        if (this.onboarding.buildCount === 0) {
          this._setOnboardingToast('🛤️ 单击亮起的光圈铺铁轨，拖动只转视角不会误建');
        }
      }
    },

    advanceOnboardingOnBuild(gx, gz) {
      if (!this.onboarding?.active) return;
      this.onboarding.step = 'build_hints';
      this.onboarding.buildCount += 1;
      const count = this.onboarding.buildCount;
      const stackIdx = this._lastSyncWorldBubbles || 0;

      if (count === 1) {
        this.showWorldBubble(gx, gz, '单击铺轨 · 拖动转视角', stackIdx);
        this._setOnboardingToast('🌊 再点一下海面光圈，就能架出海上栈桥');
      } else if (count === 2) {
        this.showWorldBubble(gx, gz, '点海面就能长出栈桥', stackIdx);
        this._setOnboardingToast('⏱️ 误建可长按 1.5 秒拆除；再点工具图标或按 Esc 放下');
      } else if (count === 3) {
        this.showWorldBubble(gx, gz, '再点工具或按 Esc 放下', stackIdx);
        if (!this.onboarding.droppedOnce) {
          this._setOnboardingToast('🖐️ 按 Esc 或再点工具图标放下，放下后可以点电车');
        }
      }

      if (this.onboarding.buildCount >= 3 && this.onboarding.droppedOnce) {
        this.finishOnboarding();
      }
    },

    finishOnboarding(saveNow = true) {
      const wasActive = Boolean(this.onboarding?.active);
      this.onboarding.active = false;
      this.onboarding.step = 'done';
      this.onboarding.pendingNagiPrompt = false;
      document.body.classList.remove('onboarding');
      document.getElementById('onboarding-toast')?.classList.add('hidden');
      if (this.travelerSys?.logic) {
        this.travelerSys.logic.onboardingMode = false;
        const nagiEntry = this.travelerSys.logic.getEntry('wish_loop_bridge');
        if (nagiEntry && nagiEntry.phase === 'due') {
          nagiEntry.onboarding = false;
        }
      }
      const needSave = !this.state.prefs.onboardingDone;
      this.state.prefs.onboardingDone = true;
      if (saveNow && (wasActive || needSave)) {
        this.scheduleAutoSave();
      }
    },

    renderTravelerPill() {
      const pill = document.getElementById('traveler-pill');
      if (!pill) return;
      const entries = (this.travelerSys?.logic?.entries || []).filter(e => e.phase !== 'leaving');
      if (entries.length === 0) {
        pill.innerHTML = '';
        pill.classList.add('hidden');
        return;
      }
      pill.innerHTML = '';
      pill.classList.remove('hidden');
      for (const entry of entries) {
        if (entry.kind === 'clue') {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'traveler-pill-btn clue';
          btn.dataset.wishId = entry.wishId;
          btn.title = `${entry.clueSpeaker || '过路旅人'}：${entry.title || '小镇传闻'}`;

          const ico = document.createElement('span');
          ico.className = 'traveler-pill-clue-icon';
          ico.textContent = '🔮';
          ico.setAttribute('aria-hidden', 'true');
          btn.appendChild(ico);

          const badge = document.createElement('span');
          badge.className = 'traveler-pill-badge clue';
          badge.textContent = '💬';
          btn.appendChild(badge);
          btn.addEventListener('click', () => this.focusAndOpenTraveler(entry.wishId));
          pill.appendChild(btn);
          continue;
        }
        const wish = WISHES.find(w => w.id === entry.wishId);
        const name = wish?.traveler || '旅人';
        const avUrl = getTravelerAvatarUrl(entry.wishId, '3d');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'traveler-pill-btn';
        btn.dataset.wishId = entry.wishId;
        btn.title = `${name}：${wish?.title || ''}`;

        const img = document.createElement('img');
        img.className = 'traveler-pill-av';
        img.src = avUrl;
        img.alt = name;
        btn.appendChild(img);

        const badge = document.createElement('span');
        if (entry.phase === 'ready') {
          badge.className = 'traveler-pill-badge ready';
          badge.textContent = '！';
        } else if (entry.phase === 'heard') {
          const list = entry.checklist || [];
          const okCount = list.filter(c => c.ok).length;
          badge.className = 'traveler-pill-badge';
          badge.textContent = list.length > 0 ? `${okCount}/${list.length}` : '…';
        } else {
          badge.className = 'traveler-pill-badge waiting';
          badge.textContent = '…';
        }
        btn.appendChild(badge);
        btn.addEventListener('click', () => this.focusAndOpenTraveler(entry.wishId));
        pill.appendChild(btn);
      }
    },

    _maybeShowFinaleAfterCard(wishId) {
      if (isDemoEdition()) {
        const pacing = getActiveChapterAndDueWishes(this.state);
        if (pacing.demoComplete && DesktopBridge.getPref?.('demo_finale_shown_v1') !== '1') {
          DesktopBridge.setPref?.('demo_finale_shown_v1', '1');
          const modal = document.getElementById('modal-finale');
          if (modal) {
            const head = modal.querySelector('.modal-head h3');
            const badge = modal.querySelector('.finale-hero-badge');
            const sub = modal.querySelector('.finale-subtitle');
            const story = modal.querySelector('.finale-story');
            const edition = getEditionConfig();
            if (head) head.textContent = '🌊 潮音电车箱 · 第一章试玩完结';
            if (badge) badge.textContent = `🚃 试玩版纪念章 · ${edition.version}`;
            if (sub) sub.textContent = '第一章 3 位旅人的心愿已全部寄出！';
            if (story) {
              story.innerHTML =
                '感谢搭乘本班潮音电车！试玩版引导内容到这里就告一段落啦。<br />' +
                '完整版还将带来 <strong>温泉山谷、海边灯塔、山顶神社、夏日祭烟花与更多旅人故事</strong>。你仍可继续在这座岛上自由铺轨与建设！';
            }
            const safeWishlist = formatWishlistUrl(edition.wishlistUrl);
            const actions = modal.querySelector('.finale-actions');
            if (actions) {
              actions.querySelector('#btn-finale-wishlist')?.remove();
              if (safeWishlist) {
                const link = document.createElement('a');
                link.id = 'btn-finale-wishlist';
                link.className = 'action-btn secondary';
                link.href = safeWishlist;
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                link.textContent = '⭐ 加入完整版心愿单';
                actions.prepend(link);
              }
            }
            modal.classList.remove('hidden');
          }
          this.audio.playDiscoveryChime();
        }
        return;
      }
      if (wishId === 'wish_grand_town' && !this.state.finaleShown) {
        this.state.finaleShown = true;
        this.refreshActiveScenes(false);
        this.scheduleAutoSave();
        document.getElementById('modal-finale')?.classList.remove('hidden');
        this.audio.playDiscoveryChime();
      }
    },

    _openClaimedTravelerCard(wishId) {
      const wish = WISHES.find(w => w.id === wishId);
      if (!wish) return;
      showTravelerCardModal(wish.id, '3d', {
        onTakeSnapshot: () => {
          this.openPostcardPreview(
            `${wish.title} · 潮音町`,
            `寄给 ${wish.traveler}：「${wish.desc.slice(0, 26)}…」`
          );
        },
        onClose: () => this._maybeShowFinaleAfterCard(wish.id),
      });
    },

    claimWishById(wishId) {
      if (!wishId) return false;
      if (!this.lastScanResult) this.syncDiscoveryAndWishes(true);
      const wishStatuses = this.lastScanResult?.wishStatuses || [];
      const cur = wishStatuses.find(w => w.id === wishId);
      if (!cur || !cur.ready || cur.completed) return false;

      this.state.completedWishes.push(cur.id);
      this.state.unlockedTravelerCards.add(cur.id);
      const unlockedScenesNow = Boolean(cur.unlocksScenes || cur.id === 'wish_summer_festival');
      if (unlockedScenesNow) {
        this.state.scenesUnlocked = true;
        this.state.discoveredScenes.add('summer_festival');
      }
      if (cur.rewardSkin) {
        this.state.unlockedSkins.add(cur.rewardSkin);
        this.currentSkin = cur.rewardSkin;
        this.trainSys.setAllTrainsSkin(this.currentSkin);
        this.refreshSkinSelect();
        const skinInfo = TRAIN_SKIN_MAP[cur.rewardSkin];
        const cardHint = ENABLE_SPRITE_STACK ? '，并已收入双画风明信片册！' : '，并已收入明信片册！';
        this.showToast('🎁', `解锁新车涂装「${skinInfo?.name || cur.rewardSkin}」${cardHint}`);
      } else if (cur.rewardSlot && cur.rewardSlot > this.state.maxTrainSlots) {
        this.state.maxTrainSlots = cur.rewardSlot;
        const cntLbl = document.getElementById('train-count-label');
        if (cntLbl) cntLbl.textContent = `${this.trainCount}/${this.state.maxTrainSlots}列`;
        const slotHint = ENABLE_SPRITE_STACK ? '双画风明信片' : '明信片';
        this.showToast('🚊', `已解锁第 ${cur.rewardSlot} 列电车位，并收录${cur.traveler}${slotHint}！`);
      } else {
        const cardMsg = ENABLE_SPRITE_STACK
          ? `已收到${cur.traveler}的纪念明信片（3D & 像素切片双画风已同步解锁）！`
          : `已收到${cur.traveler}的纪念明信片！`;
        this.showToast('📮', cardMsg);
      }
      if (unlockedScenesNow) {
        this.showToast('🔮', '已解锁「场景涌现」与图鉴「线索库」！');
      }

      // 保留旅人弹窗进入第 2 步感想与明信片领取仪式，暂不直接关闭 #modal-traveler
      this._claimedModalWishId = cur.id;
      this.activeTravelerWishId = cur.id;
      this.clearGuideHints?.();
      if (this.onboarding?.active && cur.id === 'wish_loop_bridge') {
        this.finishOnboarding();
      }

      this.travelerSys?.startLeaving(cur.id, this.state);
      const newlyUnlockedTools = syncUnlockedTools(this.state, { includeTiles: false });
      this.refreshToolLockUi(newlyUnlockedTools);
      for (const toolId of newlyUnlockedTools) {
        const tDef = TOOLS.find(t => t.id === toolId);
        if (tDef) {
          this.showToast('🔓', `解锁工具「${tDef.name}」：${tDef.tip}`);
        }
      }

      this.audio.playDiscoveryChime();
      if (unlockedScenesNow) {
        this.refreshActiveScenes(false);
      }
      this.syncDiscoveryAndWishes(true);
      this.scheduleAutoSave();

      const trvModal = document.getElementById('modal-traveler');
      if (trvModal && !trvModal.classList.contains('hidden')) {
        this._renderTravelerModalContent(cur.id);
      } else {
        this._claimedModalWishId = null;
        this.activeTravelerWishId = null;
        this._openClaimedTravelerCard(cur.id);
      }
      return true;
    },

    switchAlbumTab(tabId) {
      document.querySelectorAll('#modal-album .tab-btn').forEach(b => {
        const active = b.dataset.tab === tabId;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      for (const id of ['overview', 'wishes', 'discoveries', 'clues', 'postcards']) {
        document.getElementById(`tab-${id}`)?.classList.toggle('hidden', id !== tabId);
      }
    },

    _openScenePostcardModal(rule) {
      if (!rule) return;
      showScenePostcardModal(rule);
    },

    openAlbumModal(defaultTab = 'discoveries') {
      this.syncDiscoveryAndWishes(true);
      const { wishStatuses, progression } = this.lastScanResult;

      const eligibleWishes = getEligibleWishes(WISHES);
      const eligibleIds = new Set(eligibleWishes.map(w => w.id));
      const completedEligible = (this.state.completedWishes || []).filter(id => eligibleIds.has(id)).length;
      document.getElementById('tab-wish-cnt').textContent = `${completedEligible}/${eligibleWishes.length}`;
      document.getElementById('tab-disc-count').textContent = `${this.state.discovered.size}/${DISCOVERIES.length}`;
      const clueCountEl = document.getElementById('tab-clue-count');
      if (clueCountEl) {
        clueCountEl.textContent = `${this.state.discoveredScenes.size}/${SCENE_RULES.length}`;
      }
      const unlockedCardCount = new Set(
        [...this.state.completedWishes, ...this.state.unlockedTravelerCards].filter(id => eligibleIds.has(id))
      ).size;
      document.getElementById('tab-card-count').textContent = `${unlockedCardCount}/${eligibleWishes.length}+${this.state.postcards.length}`;

      const ov = document.getElementById('tab-overview');
      const r = progression.curRank;
      const nextHint = progression.nextRank
        ? `距 Lv.${progression.nextRank.rank}「${progression.nextRank.title}」还差 ${progression.nextRank.minCharm - progression.totalCharm} 点魅力值`
        : '已达到潮音町最高传说等级！';
      const b = progression.breakdown;

      ov.innerHTML = `
        <div class="rank-hero">
          <div class="rank-hero-left">
            <div class="rank-hero-icon">${r.icon}</div>
            <div>
              <div class="rank-hero-title">Lv.${r.rank} · ${r.title}</div>
              <div class="rank-hero-sub">${nextHint}</div>
            </div>
          </div>
          <div class="charm-bar-wrap">
            <div style="display:flex;justify-content:space-between;font-size:12px;font-weight:700;">
              <span>潮音魅力值</span>
              <span>${progression.totalCharm} 点</span>
            </div>
            <div class="charm-bar-track"><div class="charm-bar-fill" style="width:${progression.progressPct}%"></div></div>
          </div>
        </div>

        <div class="breakdown-grid">
          <div class="stat-pill">📖 生态图鉴分<strong>+${b.discoveryScore}</strong></div>
          <div class="stat-pill">✉️ 旅人心愿分<strong>+${b.wishScore}</strong></div>
          <div class="stat-pill">🏘️ 小镇造景分<strong>+${b.buildScore} / 220</strong></div>
          <div class="stat-pill">👤 接待旅人 (${this.state.totalTrips}人)<strong>+${b.tripScore} / 120</strong></div>
          <div class="stat-pill">🗺️ 三岛巡游章<strong>+${b.tourScore}</strong></div>
        </div>

        <div class="sub-heading">🏝️ 三岛巡游纪念章 (${this.state.islandStamps.size}/3)</div>
        <div class="tour-grid">
          ${progression.tourStatuses.map(t => `
            <div class="tour-card ${t.unlocked ? 'done' : 'locked'}">
              <div style="font-weight:700;margin-bottom:4px;">${t.unlocked ? t.icon : '🔒'} ${t.title}</div>
              <div style="color:var(--ink-soft);line-height:1.45;">${t.hint}</div>
            </div>
          `).join('')}
        </div>

        <div class="sub-heading">📷 四季光影明信片收集 (${MOOD_BADGES.filter(m => this.state.capturedMoods.has(m.id)).length}/${MOOD_BADGES.length})</div>
        <div class="mood-grid">
          ${MOOD_BADGES.map(m => {
            const ok = this.state.capturedMoods.has(m.id);
            return `<span class="mood-chip ${ok ? '' : 'locked'}">${m.icon} ${m.label}${ok ? ' ✓' : ''}</span>`;
          }).join('')}
        </div>
      `;

      // Tab 2: 三章心愿
      const { chapter: activeChapter } = getActiveChapterAndDueWishes(this.state);
      const onIslandIds = (this.travelerSys?.logic?.entries || [])
        .filter(e => e.phase !== 'leaving')
        .map(e => e.wishId);
      renderWishListContent(document.getElementById('tab-wishes'), {
        wishStatuses,
        state: this.state,
        currentStyle: '3d',
        activeChapter,
        onIslandIds,
        onLocateWish: wIdx => {
          const w = wishStatuses[wIdx];
          document.getElementById('modal-album')?.classList.add('hidden');
          if (w) {
            this.focusAndOpenTraveler(w.id);
          }
        },
        onOpenCard: wid => showTravelerCardModal(wid, '3d'),
      });

      // Tab 3: 生态图鉴
      const discWrap = document.getElementById('tab-discoveries');
      discWrap.innerHTML = '';
      for (const d of DISCOVERIES) {
        const unlocked = this.state.discovered.has(d.id);
        const card = document.createElement('div');
        card.className = 'disc-card' + (unlocked ? '' : ' locked');
        card.innerHTML = `
          <div class="disc-top">
            <span class="disc-icon">${unlocked ? d.icon : '❓'}</span>
            <span>${unlocked ? d.title : '尚未发现的涌现'}</span>
          </div>
          <div class="disc-desc">${unlocked ? d.desc : '尝试用铁轨、小路和特色建筑搭配不同地形试试看吧～'}</div>
        `;
        discWrap.appendChild(card);
      }

      // Tab 4: 线索库
      renderClueLibrary(document.getElementById('tab-clues'), {
        state: this.state,
        rules: SCENE_RULES,
        onOpenScenePostcard: rule => this._openScenePostcardModal(rule),
      });

      // Tab 5: 双画风旅人收藏册 + 实景拍照留影
      const renderCards = () => {
        renderPostcardsCollection(document.getElementById('tab-postcards'), {
          state: this.state,
          galleryStyle: this.galleryStyle,
          onChangeGalleryStyle: nextStyle => {
            this.galleryStyle = nextStyle;
            renderCards();
          },
          onOpenCard: (wid, st) => showTravelerCardModal(wid, st),
        });
      };
      renderCards();

      this.switchAlbumTab(defaultTab);
      document.getElementById('modal-album').classList.remove('hidden');
    },

    showQuickControlsCard(force = false) {
      const card = document.getElementById('quick-controls-card');
      if (!card || this.state?.prefs?.compactMode) return;
      if (!force) {
        if (DesktopBridge.getPref?.('shiooto_controls_tip_seen_v1') === '1') return;
      }
      if (this._controlsCardTimer) {
        clearTimeout(this._controlsCardTimer);
        this._controlsCardTimer = 0;
      }
      card.classList.remove('hidden');
      this._controlsCardTimer = setTimeout(() => {
        this._controlsCardTimer = 0;
        this.dismissQuickControlsCard(true);
      }, 12000);
    },

    dismissQuickControlsCard(persist = true) {
      if (this._controlsCardTimer) {
        clearTimeout(this._controlsCardTimer);
        this._controlsCardTimer = 0;
      }
      document.getElementById('quick-controls-card')?.classList.add('hidden');
      if (persist) {
        DesktopBridge.setPref?.('shiooto_controls_tip_seen_v1', '1');
      }
    },

    openPostcardPreview(defaultTitle, defaultCaption) {
      this.dismissQuickControlsCard(false);
      this.closeAllPopovers();
      if (defaultTitle) document.getElementById('postcard-title-input').value = defaultTitle;
      if (defaultCaption) document.getElementById('postcard-caption-input').value = defaultCaption;
      this.audio.playShutter();
      this.renderStampPicker();
      this.renderPostcardIntoPreview();
      document.getElementById('modal-postcard').classList.remove('hidden');
    },

    renderStampPicker() {
      const curRank = this.lastScanResult?.progression?.curRank?.rank || 1;
      const wrap = document.getElementById('stamp-picker');
      wrap.innerHTML = '';
      for (const st of POSTCARD_STAMPS) {
        const unlocked = curRank >= st.unlockRank;
        const btn = document.createElement('button');
        btn.className = 'stamp-btn' + (this.state.selectedStamp === st.id ? ' active' : '');
        btn.disabled = !unlocked;
        btn.textContent = unlocked ? st.name : `🔒 Lv.${st.unlockRank}`;
        btn.title = unlocked ? st.name : `城镇达到 Lv.${st.unlockRank} 自动解锁`;
        btn.addEventListener('click', () => {
          this.state.selectedStamp = st.id;
          this.renderStampPicker();
          this.renderPostcardIntoPreview();
        });
        wrap.appendChild(btn);
      }
    },

    renderPostcardIntoPreview() {
      const prevHover = this.hoverBox.visible;
      const prevHints = this.guideHintsGroup ? this.guideHintsGroup.visible : true;
      const badge = document.getElementById('hover-badge');
      const prevBadgeHidden = badge ? badge.classList.contains('hidden') : true;
      const possessBanner = document.getElementById('possess-banner');
      const prevPossessBannerHidden = possessBanner ? possessBanner.classList.contains('hidden') : true;
      const possessBubble = document.getElementById('villager-possess-bubble');
      const prevPossessBubbleHidden = possessBubble ? possessBubble.classList.contains('hidden') : true;
      this.hoverBox.visible = false;
      if (this.guideHintsGroup) this.guideHintsGroup.visible = false;
      badge?.classList.add('hidden');
      possessBanner?.classList.add('hidden');
      possessBubble?.classList.add('hidden');
      this.requestShadowRefresh();
      this.renderSceneFrame();
      const title = document.getElementById('postcard-title-input').value;
      const caption = document.getElementById('postcard-caption-input').value;
      this.lastPostcardUrl = captureCanvasPostcardDataUrl(this.renderer.domElement, {
        title,
        caption,
        stampStyle: this.state.selectedStamp,
      });
      this.hoverBox.visible = prevHover;
      if (this.guideHintsGroup) this.guideHintsGroup.visible = prevHints;
      if (badge && !prevBadgeHidden) badge.classList.remove('hidden');
      if (possessBanner && !prevPossessBannerHidden) possessBanner.classList.remove('hidden');
      if (possessBubble && !prevPossessBubbleHidden) possessBubble.classList.remove('hidden');
      document.getElementById('postcard-preview-img').src = this.lastPostcardUrl;
    },

    showToast(icon, text) {
      const box = document.getElementById('toast-container');
      const el = document.createElement('div');
      el.className = 'toast';
      el.innerHTML = `<span style="font-size:18px;">${icon}</span><span>${text}</span>`;
      box.appendChild(el);
      setTimeout(() => {
        el.style.transition = 'opacity 0.25s ease';
        el.style.opacity = '0';
        setTimeout(() => el.remove(), 260);
      }, 3000);
    },
  });
}
