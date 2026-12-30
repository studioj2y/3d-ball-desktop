import * as THREE from 'three';
import {
  ENABLE_SPRITE_STACK,
  LEVEL_H,
  WATER_Y,
  TOOLS,
} from './constants.js';
import {
  gridToWorld,
  worldToGrid,
  isSwitchTile,
  isCrossingTile,
  isInsideBottle,
  BOTTLE_RADIUS,
} from './railGraph.js';
import {
  HOLD_DEMOLISH_MS,
  canTileBeDemolished,
  computeHoldDemolishState,
  computeHoverPreview,
  pickSampleFromTile,
  clampPossessLookOffsets,
  clampCabinLookOffsets,
  advancePossessLookDrag,
  clampPossessFov,
} from './uxHelpers.js';
import { encodeShareCode, decodeShareCode } from './shareCodec.js';
import { downloadDataUrl } from './postcard.js';
import { DesktopBridge } from './desktopBridge.js';
import { getEditionConfig } from './editionConfig.js';
import { isToolUnlocked, syncUnlockedTools } from './guidance.js';
import { openIntroScreen, isIntroScreenOpen } from './introScreen.js';
import { notifyTravelerCardClosed, updateSpacePillUi } from './sharedUi.js';

export function installAppInputMethods(proto) {
  Object.assign(proto, {
    isInteractEffective() {
      return this.currentTool === 'interact' || this.spaceInteractHeld || this.roamMode || Boolean(this.possessedVillager);
    },

    _hideHoverUi() {
      this.hoverBox.visible = false;
      document.getElementById('hover-badge')?.classList.add('hidden');
    },

    refreshInteractControls() {
      // 统一视角策略：单指/左键与右键拖动始终旋转视角（Space 按住时禁用左键防平移冲突），
      // 双指捏合/拖动平移缩放；中键平移
      if (this.spaceInteractHeld) {
        this.controls.mouseButtons.LEFT = null;
        this._hideHoverUi();
      } else {
        this.controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
        if (this.isInteractEffective()) {
          this._hideHoverUi();
        }
      }
      this.controls.mouseButtons.MIDDLE = THREE.MOUSE.PAN;
      this.controls.mouseButtons.RIGHT = THREE.MOUSE.ROTATE;
      this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    },

    enterSpaceInteract() {
      if (this.spaceInteractHeld) return;
      this.spaceInteractHeld = true;
      this._spacePanLast = null;
      document.body.classList.add('space-held');
      this.lastPaintCell = null;
      this.strokeHistoryPushed = false;
      this._tapCandidate = null;
      this._cancelHoldDemolish();
      if (this.renderer?.domElement) {
        this.renderer.domElement.style.cursor = 'grab';
      }
      this.refreshInteractControls();
      updateSpacePillUi(true);
    },

    releaseSpaceInteract() {
      if (!this.spaceInteractHeld) return;
      this.spaceInteractHeld = false;
      this._spacePanLast = null;
      document.body.classList.remove('space-held');
      this.lastPaintCell = null;
      this.strokeHistoryPushed = false;
      if (this.renderer?.domElement) {
        this.renderer.domElement.style.cursor = '';
      }
      this.refreshInteractControls();
      updateSpacePillUi(false);
    },

    _hasOpenModal() {
      return ['modal-traveler', 'modal-album', 'modal-world', 'modal-postcard', 'modal-traveler-card', 'modal-finale']
        .some(id => {
          const el = document.getElementById(id);
          return Boolean(el && !el.classList.contains('hidden'));
        });
    },

    _handleSpacePanMove(e) {
      if (!this.spaceInteractHeld || this.followCam || this.roamMode || this.possessedVillager || isIntroScreenOpen() || this._hasOpenModal()) {
        this._spacePanLast = null;
        return;
      }
      if (!this._spacePanLast) {
        this._spacePanLast = { x: e.clientX, y: e.clientY };
        return;
      }
      const dx = e.clientX - this._spacePanLast.x;
      const dy = e.clientY - this._spacePanLast.y;
      this._spacePanLast = { x: e.clientX, y: e.clientY };
      if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) return;

      const targetDist = Math.max(2, this.camera.position.distanceTo(this.controls.target));
      const fovRad = THREE.MathUtils.degToRad(this.camera.fov || 32);
      const viewH = Math.max(120, this.renderer.domElement.clientHeight || window.innerHeight || 720);
      const worldPerPx = (2 * Math.tan(fovRad * 0.5) * targetDist) / viewH;

      this.camera.updateMatrixWorld();
      const m = this.camera.matrixWorld.elements;
      const rightAxis = new THREE.Vector3(m[0], m[1], m[2]).normalize();
      const upAxis = new THREE.Vector3(m[4], m[5], m[6]).normalize();

      const panOffset = new THREE.Vector3()
        .addScaledVector(rightAxis, -dx * worldPerPx)
        .addScaledVector(upAxis, dy * worldPerPx);

      const nextTarget = this.controls.target.clone().add(panOffset);
      const maxR = BOTTLE_RADIUS + 0.6;
      const horizR = Math.hypot(nextTarget.x, nextTarget.z);
      if (horizR > maxR) {
        const s = maxR / horizR;
        nextTarget.x *= s;
        nextTarget.z *= s;
      }
      nextTarget.y = Math.max(-2.2, Math.min(3.8, nextTarget.y));

      const actualDelta = nextTarget.sub(this.controls.target);
      this.controls.target.add(actualDelta);
      this.camera.position.add(actualDelta);
      this.camTween = null;
      if (this.renderer?.domElement) {
        this.renderer.domElement.style.cursor = 'grabbing';
      }
      this.powerLimiter.markActive();
    },

    bindEvents() {
      const dom = this.renderer.domElement;

      window.addEventListener('resize', () => this.onWindowResize());
      if (typeof ResizeObserver === 'function') {
        const ro = new ResizeObserver(() => this.onWindowResize());
        ro.observe(document.getElementById('canvas-wrap'));
      }
      window.addEventListener('blur', () => {
        this._pendingTrainClick = null;
        this._activePointers.clear();
        this._multiTouchOccurred = false;
        this._tapCandidate = null;
        this._possessLookDrag = null;
        this._possessLookDragging = false;
        this._possessPinchDist = null;
        this._cancelHoldDemolish();
        this.refreshInteractControls();
        this.releaseSpaceInteract();
        this.roamKeys.clear();
        this.powerLimiter.setBlurred(true);
        this._hideHoverUi();
      });
      window.addEventListener('focus', () => {
        this.powerLimiter.setBlurred(false);
      });
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
          this._activePointers.clear();
          this._multiTouchOccurred = false;
          this._tapCandidate = null;
          this._possessLookDrag = null;
          this._possessLookDragging = false;
          this._possessPinchDist = null;
          this._cancelHoldDemolish();
          this.releaseSpaceInteract();
          this.roamKeys.clear();
          this.powerLimiter.setBlurred(true);
          this._hideHoverUi();
        } else {
          this.powerLimiter.setBlurred(false);
        }
      });
      const cleanShutdown = () => {
        this.audio.dispose();
        if (this._isSwitchingStyle) return;
        this.syncPrefsToState('3d');
        DesktopBridge.writeUnifiedLocalStorage(this.state.serialize(), this.state.postcards);
      };
      window.addEventListener('pagehide', cleanShutdown);
      window.addEventListener('beforeunload', cleanShutdown);

      // 禁止画布右键菜单
      dom.addEventListener('contextmenu', e => e.preventDefault());

      // 捕获阶段处理：唤醒节能限帧、中断自动运镜、Alt 吸管取样、以及「拖海转球，拖岛建造」
      dom.addEventListener('pointerdown', e => this._onCanvasPointerDownCapture(e), true);
      dom.addEventListener('pointerdown', e => this.onPointerDown(e));
      dom.addEventListener('pointermove', e => {
        this.powerLimiter.markActive();
        if (this.spaceInteractHeld) {
          this._handleSpacePanMove(e);
          return;
        }
        this.onPointerMove(e);
      });
      window.addEventListener('pointermove', e => {
        if (this.spaceInteractHeld && e.target !== dom) {
          this._handleSpacePanMove(e);
        }
      });
      dom.addEventListener('pointerleave', () => {
        this._pendingHoverEvent = null;
        this._hideHoverUi();
      });
      dom.addEventListener('wheel', e => {
        this.powerLimiter.markActive();
        this.camTween = null;
        if (this.possessedVillager) {
          e.preventDefault();
          this.camera.fov = clampPossessFov((this.camera.fov || 50) + e.deltaY * 0.03);
          this.camera.updateProjectionMatrix();
        }
      }, { passive: false });
      dom.addEventListener('dblclick', e => this._onCanvasDoubleClick(e));
      window.addEventListener('pointerup', e => this.onPointerUp(e));
      window.addEventListener('pointercancel', e => this.onPointerCancel(e));

      // 撤销 / 重做
      document.getElementById('btn-undo').addEventListener('click', () => this.performUndo());
      document.getElementById('btn-redo').addEventListener('click', () => this.performRedo());

      // 像素切片版切换入口（由 ENABLE_SPRITE_STACK 控制显隐）
      document.getElementById('btn-switch-style')?.classList.toggle('hidden', !ENABLE_SPRITE_STACK);
      document.getElementById('btn-compact-style')?.classList.toggle('hidden', !ENABLE_SPRITE_STACK);
      document.getElementById('btn-switch-style')?.addEventListener('click', () => this.switchToRenderStyle('ss'));
      document.getElementById('btn-compact-style')?.addEventListener('click', () => this.switchToRenderStyle('ss'));

      // 陪伴小窗 & 置顶独立开关
      document.getElementById('btn-compact-mode').addEventListener('click', () => {
        const next = !this.state.prefs.compactMode;
        this.applyCompactMode(next, true);
        this.scheduleAutoSave();
        const onMsg = DesktopBridge.isDesktop
          ? '已切换至桌面陪伴小窗模式'
          : '已进入沉浸模式（双击画布或按 C 恢复工具栏）';
        const offMsg = DesktopBridge.isDesktop ? '已恢复全分辨率视图' : '已退出沉浸模式';
        this.showToast(DesktopBridge.isDesktop ? '🪟' : '🫧', next ? onMsg : offMsg);
      });
      document.getElementById('btn-compact-expand').addEventListener('click', () => {
        this.applyCompactMode(false, true);
        this.scheduleAutoSave();
      });
      const toggleTop = () => {
        if (!DesktopBridge.isDesktop) {
          this.showToast('📌', '窗口置顶仅在 Windows 桌面版可用');
          return;
        }
        const next = !this.state.prefs.alwaysOnTop;
        this.applyAlwaysOnTop(next, true);
        this.scheduleAutoSave();
        this.showToast('📌', next ? '窗口已置顶' : '已取消置顶');
      };
      document.getElementById('btn-always-on-top').addEventListener('click', toggleTop);
      document.getElementById('btn-compact-top').addEventListener('click', toggleTop);
      document.getElementById('btn-compact-cycle').addEventListener('click', () => this.toggleAutoCycle());
      document.getElementById('btn-compact-horn').addEventListener('click', () => this.triggerHorn());

      // 昼夜与天气
      document.querySelectorAll('#time-seg .seg-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          this.autoCycleElapsed = 0;
          this.setTimeMode(btn.dataset.time, true);
          this.audio.unlock();
        });
      });

      document.querySelectorAll('#weather-seg .seg-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          this.autoCycleElapsed = 0;
          this.setWeatherMode(btn.dataset.weather, true);
          this.audio.unlock();
        });
      });

      document.querySelectorAll('#season-seg .seg-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          this.autoCycleElapsed = 0;
          this.setSeasonMode(btn.dataset.season, true);
          this.audio.unlock();
        });
      });

      // 右上角与右下角弹层互斥管理（氛围 / 设置 / 电车面板）
      const togglePopover = (popId, btnId, onOpen) => {
        const pop = document.getElementById(popId);
        const btn = document.getElementById(btnId);
        if (!pop) return;
        const willOpen = pop.classList.contains('hidden');
        this.closeAllPopovers(willOpen ? popId : null);
        pop.classList.toggle('hidden', !willOpen);
        btn?.classList.toggle('active', willOpen);
        if (willOpen && onOpen) onOpen();
      };
      document.getElementById('btn-atmo')?.addEventListener('click', e => {
        e.stopPropagation();
        togglePopover('atmo-popover', 'btn-atmo');
      });
      document.getElementById('btn-settings')?.addEventListener('click', e => {
        e.stopPropagation();
        togglePopover('settings-popover', 'btn-settings', () => this.audio.unlock());
      });
      document.getElementById('btn-train-chip')?.addEventListener('click', e => {
        e.stopPropagation();
        this.openTrainPanel();
      });
      document.getElementById('btn-drop-tool')?.addEventListener('click', () => this.dropTool());
      document.addEventListener('click', e => {
        if (this._openedTrainFromCanvas && e.target === this.renderer?.domElement) {
          this._openedTrainFromCanvas = false;
          return;
        }
        this._openedTrainFromCanvas = false;
        const target = e.target;
        const insideAtmo = document.getElementById('atmo-popover')?.contains(target) || target?.closest?.('#btn-atmo');
        const insideSettings = document.getElementById('settings-popover')?.contains(target) || target?.closest?.('#btn-settings');
        const insideTrain = document.getElementById('train-panel')?.contains(target) || target?.closest?.('#btn-train-chip');
        if (!insideAtmo && !insideSettings && !insideTrain) {
          this.closeAllPopovers();
        }
      });

      // 自动四季 / 日夜轮转控制
      document.getElementById('btn-auto-cycle')?.addEventListener('click', () => this.toggleAutoCycle());
      document.getElementById('chk-auto-cycle')?.addEventListener('change', e => this.toggleAutoCycle(e.target.checked));
      document.getElementById('sel-cycle-mode')?.addEventListener('change', e => {
        this.state.prefs.autoCycleMode = e.target.value;
        this.autoCycleElapsed = 0;
        this.scheduleAutoSave();
      });
      document.getElementById('sel-cycle-sec')?.addEventListener('change', e => {
        this.state.prefs.autoCycleSec = Number(e.target.value) || 30;
        this.autoCycleElapsed = 0;
        this.scheduleAutoSave();
      });

      // 音频与自由建造设置
      document.getElementById('chk-sfx')?.addEventListener('change', e => { this.audio.setSetting('sfxEnabled', e.target.checked); this.scheduleAutoSave(); });
      document.getElementById('rng-sfx')?.addEventListener('input', e => { this.audio.setSetting('sfxVol', Number(e.target.value)); this.scheduleAutoSave(); });
      document.getElementById('chk-amb')?.addEventListener('change', e => { this.audio.setSetting('ambientEnabled', e.target.checked); this.scheduleAutoSave(); });
      document.getElementById('rng-amb')?.addEventListener('input', e => { this.audio.setSetting('ambientVol', Number(e.target.value)); this.scheduleAutoSave(); });
      document.getElementById('chk-mus')?.addEventListener('change', e => { this.audio.setSetting('musicEnabled', e.target.checked); this.scheduleAutoSave(); });
      document.getElementById('rng-mus')?.addEventListener('input', e => { this.audio.setSetting('musicVol', Number(e.target.value)); this.scheduleAutoSave(); });
      document.getElementById('chk-free-build')?.addEventListener('change', e => {
        this.state.prefs.freeBuild = Boolean(e.target.checked);
        this.refreshToolLockUi();
        if (!this.state.prefs.freeBuild && this.currentTool !== 'interact' && !isToolUnlocked(this.currentTool, this.state)) {
          this.dropTool();
        }
        this.refreshActiveScenes(false);
        this.scheduleAutoSave();
        this.showToast(
          '🧩',
          this.state.prefs.freeBuild
            ? (getEditionConfig().mode === 'demo' ? '自由建造已开启：第一章工具全解锁' : '自由建造已开启：工具全解锁')
            : '已恢复心愿解锁节奏'
        );
      });
      document.getElementById('btn-onboarding-skip')?.addEventListener('click', () => {
        this.finishOnboarding();
      });
      document.getElementById('btn-dismiss-controls-card')?.addEventListener('click', () => {
        this.dismissQuickControlsCard(true);
      });
      document.getElementById('btn-replay-onboarding')?.addEventListener('click', () => {
        this.closeAllPopovers();
        this.state.prefs.onboardingDone = false;
        this.startOnboarding(true);
        this.scheduleAutoSave();
      });

      // 铁道控制器
      const speedSlider = document.getElementById('train-speed');
      speedSlider.addEventListener('input', () => {
        const val = Number(speedSlider.value);
        this.trainSys.speedMultiplier = val;
        document.getElementById('speed-readout').textContent = val === 0 ? '暂停' : `${val.toFixed(1)}x`;
        this.audio.unlock();
        this.scheduleAutoSave();
      });
      document.getElementById('btn-horn').addEventListener('click', () => this.triggerHorn());
      document.getElementById('btn-reverse').addEventListener('click', () => {
        this.trainSys.flipTrains(this.state);
        this.audio.playSwitchClick();
        this.showToast('🔁', '电车已掉头转向');
      });
      document.getElementById('btn-follow').addEventListener('click', () => this.toggleFollowCam());
      document.getElementById('btn-exit-follow').addEventListener('click', () => this.toggleFollowCam(false));
      document.getElementById('btn-follow-cab')?.addEventListener('click', () => {
        this.followCabView = !this.followCabView;
        document.getElementById('btn-follow-cab')?.classList.toggle('active', this.followCabView);
        const lbl = document.getElementById('follow-banner-text');
        if (lbl && !this._lastBannerInTunnel) {
          lbl.textContent = this.followCabView ? '🚂 驾驶室车头第一视角' : '🎥 正在随小电车巡游';
        }
        if (this.followCam) {
          const tr = this.trainSys.getActiveTrain();
          if (tr?.active && tr.phase !== 'wait') this._snapFollowCamera(tr);
        }
      });
      document.getElementById('btn-follow-horn').addEventListener('click', () => this.triggerHorn());
      document.getElementById('btn-follow-next').addEventListener('click', () => {
        if (this.trainSys.trains.length > 0) {
          this.trainSys.activeTrainIdx = (this.trainSys.activeTrainIdx + 1) % this.trainSys.trains.length;
        }
      });

      // 低空/站台自由漫游 & 性格化主题生长控制
      document.getElementById('btn-roam')?.addEventListener('click', () => this.toggleRoamMode());
      document.getElementById('btn-exit-roam')?.addEventListener('click', () => this.toggleRoamMode(false));
      document.getElementById('btn-roam-horn')?.addEventListener('click', () => this.triggerHorn());
      document.getElementById('btn-roam-spot')?.addEventListener('click', () => this.jumpToNextRoamSpot());
      document.getElementById('btn-grow-finish')?.addEventListener('click', () => this.finishGrowThemedTown(true));

      // 第一人称附身游客控制条与确认气泡
      document.getElementById('btn-possess-confirm')?.addEventListener('click', e => {
        e.stopPropagation();
        const target = this._pendingPossessVillager;
        this.hideVillagerPossessBubble();
        if (target) {
          this.enterPossessionMode(target);
        }
      });
      document.getElementById('btn-possess-view')?.addEventListener('click', () => {
        const nextMode = this.trainSys?.togglePossessedRideViewMode?.();
        if (!nextMode) return;
        this._possessLookYaw = 0;
        this._possessLookPitch = 0;
        this._possessLookIdleSec = 0;
        const pose = this.trainSys.getPossessedPose();
        if (pose) this._syncPossessBannerUi(pose);
        this.updatePossessedCamera(0, true);
      });
      document.getElementById('btn-possess-alight')?.addEventListener('click', () => {
        const nextIntent = this.trainSys?.cyclePossessedAlightIntent?.();
        if (!nextIntent) return;
        const pose = this.trainSys.getPossessedPose();
        if (pose) this._syncPossessBannerUi(pose);
      });
      document.getElementById('btn-possess-exit')?.addEventListener('click', () => this.exitPossessionMode());
      document.getElementById('btn-possess-switch')?.addEventListener('click', () => this.switchPossessedVillager());
      document.getElementById('btn-possess-photo')?.addEventListener('click', () => {
        const banner = document.getElementById('possess-banner');
        banner?.classList.add('hidden');
        try {
          this.openPostcardPreview();
        } finally {
          if (this.possessedVillager && banner) {
            banner.classList.remove('hidden');
          }
        }
      });
      window.addEventListener('pointerdown', e => {
        if (!this._pendingPossessVillager) return;
        if (e.target === dom || e.target?.closest?.('#villager-possess-bubble')) return;
        this.hideVillagerPossessBubble();
      });

      // 手绘墨线与纸纹质感开关
      document.getElementById('btn-ink-toggle')?.addEventListener('click', () => {
        const next = !(this.inkPipeline ? this.inkPipeline.inkEnabled : true);
        this.inkPipeline?.setInkEnabled(next);
        this.state.prefs.inkOutline = next;
        document.getElementById('btn-ink-toggle')?.classList.toggle('active', next);
        this.scheduleAutoSave();
        this.showToast('🖋️', next ? '已开启手绘墨线与纸纹' : '已隐藏描边墨线');
      });

      // 微缩浅景深镜头开关
      document.getElementById('btn-dof-toggle')?.addEventListener('click', () => {
        const next = !(this.inkPipeline ? this.inkPipeline.dofEnabled : true);
        this.inkPipeline?.setDofEnabled(next);
        this.state.prefs.dofEnabled = next;
        document.getElementById('btn-dof-toggle')?.classList.toggle('active', next);
        this.scheduleAutoSave();
        this.showToast('📷', next ? '已开启微缩浅景深镜头' : '已切换为全域清晰对焦');
      });

      // 手动画质档位切换
      document.getElementById('sel-quality-mode')?.addEventListener('change', e => {
        this.setQualityMode(e.target.value, true);
      });

      document.getElementById('train-skin-select').addEventListener('change', e => {
        this.currentSkin = e.target.value;
        this.trainSys.setAllTrainsSkin(this.currentSkin);
        this.triggerHorn();
        this.scheduleAutoSave();
      });

      document.getElementById('btn-train-plus').addEventListener('click', () => {
        if (this.trainCount >= (this.state.maxTrainSlots || 1)) {
          const hint = this.state.maxTrainSlots === 1
            ? '完成第一章「第一条分岔支线」心愿可解锁第 2 列电车位！'
            : (this.state.maxTrainSlots === 2
              ? '完成第三章「双车灯火环城线」心愿可解锁第 3 列电车位！'
              : '已达到最大 3 列编组规模');
          this.showToast('🚃', hint);
          return;
        }
        this.trainCount++;
        this.trainSys.ensureTrainCount(this.state, this.trainCount, this.currentSkin);
        document.getElementById('train-count-label').textContent = `${this.trainCount}/${this.state.maxTrainSlots}列`;
        this.audio.playBuildPop('build');
        this._lastBuildCell = null;
        this.syncDiscoveryAndWishes(false);
        this.scheduleAutoSave();
      });
      document.getElementById('btn-train-minus').addEventListener('click', () => {
        if (this.trainCount > 1) {
          this.trainCount--;
          this.trainSys.ensureTrainCount(this.state, this.trainCount, this.currentSkin);
          document.getElementById('train-count-label').textContent = `${this.trainCount}/${this.state.maxTrainSlots}列`;
          this.audio.playBuildPop('erase');
          this.syncDiscoveryAndWishes(true);
          this.scheduleAutoSave();
        }
      });

      // 隐藏 / 恢复 UI
      document.getElementById('btn-hide-ui')?.addEventListener('click', () => {
        this.closeAllPopovers();
        document.body.classList.add('ui-hidden');
      });
      document.getElementById('btn-show-ui')?.addEventListener('click', () => document.body.classList.remove('ui-hidden'));

      // 等级与图鉴 & 相册弹窗
      document.getElementById('btn-rank-pill')?.addEventListener('click', () => {
        this.closeAllPopovers();
        this.openAlbumModal('overview');
      });
      document.getElementById('btn-open-album')?.addEventListener('click', () => {
        this.closeAllPopovers();
        this.openAlbumModal('discoveries');
      });
      document.getElementById('btn-traveler-close')?.addEventListener('click', () => {
        this.closeTravelerModal();
      });
      document.querySelectorAll('#trv-page-tabs .trv-page-tab').forEach(btn => {
        btn.addEventListener('click', () => {
          if (!this.activeTravelerWishId || this._claimedModalWishId) return;
          this.travelerModalPage = btn.dataset.trvPage || 'task';
          this._renderTravelerModalContent(this.activeTravelerWishId);
        });
      });
      document.getElementById('btn-traveler-prev')?.addEventListener('click', () => {
        if (!this.activeTravelerWishId || this._claimedModalWishId) return;
        if (this.travelerModalPage === 'task') this.travelerModalPage = 'guide';
        else if (this.travelerModalPage === 'guide') this.travelerModalPage = 'greeting';
        this._renderTravelerModalContent(this.activeTravelerWishId);
      });
      document.getElementById('btn-traveler-next')?.addEventListener('click', () => {
        if (!this.activeTravelerWishId || this._claimedModalWishId) return;
        if (this.travelerModalPage === 'greeting') this.travelerModalPage = 'guide';
        else if (this.travelerModalPage === 'guide') this.travelerModalPage = 'task';
        this._renderTravelerModalContent(this.activeTravelerWishId);
      });
      document.getElementById('btn-traveler-claim')?.addEventListener('click', () => {
        if (this.activeTravelerWishId) {
          this.claimWishById(this.activeTravelerWishId);
        }
      });
      document.getElementById('btn-traveler-open-card')?.addEventListener('click', () => {
        const wishId = this._claimedModalWishId || this.activeTravelerWishId;
        this._claimedModalWishId = null;
        this.activeTravelerWishId = null;
        document.getElementById('modal-traveler')?.classList.add('hidden');
        if (wishId) {
          this._openClaimedTravelerCard(wishId);
        }
      });
      document.getElementById('btn-finale-open-album')?.addEventListener('click', () => {
        document.getElementById('modal-finale')?.classList.add('hidden');
        this.openAlbumModal('postcards');
      });
      document.querySelectorAll('#modal-album .tab-btn').forEach(btn => {
        btn.addEventListener('click', () => this.switchAlbumTab(btn.dataset.tab));
      });

      // 明信片拍照弹窗
      document.getElementById('btn-postcard').addEventListener('click', () => this.openPostcardPreview());
      document.getElementById('btn-rerender-card').addEventListener('click', () => this.renderPostcardIntoPreview());
      document.getElementById('btn-save-album').addEventListener('click', () => {
        if (!this.lastPostcardUrl) return;
        this.state.postcards.unshift({
          id: Date.now(),
          title: document.getElementById('postcard-title-input').value || '潮音町纪念',
          timeStr: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          dataUrl: this.lastPostcardUrl,
        });
        this.recordCurrentPostcardMood();
        this.showToast('🖼️', '明信片已存入相册并记录光影');
        document.getElementById('modal-postcard').classList.add('hidden');
      });
      document.getElementById('btn-download-card').addEventListener('click', () => {
        if (this.lastPostcardUrl) {
          this.recordCurrentPostcardMood();
          downloadDataUrl(this.lastPostcardUrl, `shiooto-${Date.now()}.png`);
          this.showToast('💾', '已导出 PNG 并记录光影');
        }
      });

      // 预设与存档弹窗
      this.bindSaveSlotsEvents();
      document.getElementById('btn-world-menu')?.addEventListener('click', () => {
        this.closeAllPopovers();
        document.getElementById('modal-world')?.classList.remove('hidden');
        this.renderSaveSlotsPanel();
      });
      document.querySelectorAll('.preset-card').forEach(card => {
        card.addEventListener('click', () => {
          this.state.loadPreset(card.dataset.preset);
          this._lastBuildCell = null;
          this.trainCount = Math.max(1, Math.min(this.trainCount, this.state.maxTrainSlots || 1));
          this.refreshActiveScenes(true, true, true);
          this.rebuildAllTiles();
          this.trainSys.ensureTrainCount(this.state, this.trainCount, this.currentSkin);
          const cntLbl = document.getElementById('train-count-label');
          if (cntLbl) cntLbl.textContent = `${this.trainCount}/${this.state.maxTrainSlots}列`;
          this._rebuildCrittersSafely();
          const newly = syncUnlockedTools(this.state, { includeTiles: false });
          this.refreshToolLockUi(newly);
          this.syncDiscoveryAndWishes(true, { instantTravelers: true, resetTravelers: true });
          this.clearGuideHints();
          this.scheduleAutoSave();
          document.getElementById('modal-world').classList.add('hidden');
          this.audio.playDiscoveryChime();
          this.showToast('🗺️', `已切至「${card.querySelector('strong').textContent}」（收集进度已保留）`);
        });
      });
      document.getElementById('btn-save-now').addEventListener('click', async () => {
        this.syncPrefsToState('3d');
        await this.state.saveUnifiedAsync();
        this.showToast('💾', '已保存当前进度');
      });
      document.getElementById('btn-replay-intro')?.addEventListener('click', () => {
        document.getElementById('modal-world')?.classList.add('hidden');
        openIntroScreen(this._buildIntroOpts());
      });
      document.querySelectorAll('.grow-theme-btn[data-grow-theme]').forEach(btn => {
        btn.addEventListener('click', () => this.startGrowThemedTown(btn.dataset.growTheme));
      });
      document.getElementById('btn-copy-share')?.addEventListener('click', async () => {
        this.syncPrefsToState('3d');
        const code = encodeShareCode(this.state);
        const inputEl = document.getElementById('input-share-code');
        if (inputEl) {
          inputEl.value = code;
          inputEl.select();
        }
        if (navigator.clipboard?.writeText) {
          try {
            await navigator.clipboard.writeText(code);
          } catch {
            // 回退手动选取文本框
          }
        }
        this.audio.playDiscoveryChime();
        this.showToast('🔗', `已生成电车岛分享码（${code.length} 字符）`);
      });
      document.getElementById('btn-import-share')?.addEventListener('click', () => {
        if (!getEditionConfig().allowExport) {
          this.showToast('ℹ️', '试玩版暂不支持导入外部海岛分享码');
          return;
        }
        const inputEl = document.getElementById('input-share-code');
        const res = decodeShareCode(inputEl?.value || '');
        if (!res.ok) {
          this.showToast('⚠️', res.error || '分享码格式不正确');
          return;
        }
        if (this.growJob) this.finishGrowThemedTown(false);
        this.state.pushHistory();
        this.state.tiles = res.tiles;
        this.state.presetName = res.presetName;
        this.state.prefs.timeMode = res.timeMode;
        this.state.prefs.weatherMode = res.weatherMode;
        this.applyLoadedStateAndPrefs(false, { includeTiles: true, instantTravelers: true });
        this.scheduleAutoSave();
        document.getElementById('modal-world')?.classList.add('hidden');
        this.audio.playDiscoveryChime();
        this.showToast('📥', '已成功载入分享的电车岛！');
      });
      document.getElementById('btn-open-save-dir')?.addEventListener('click', () => {
        DesktopBridge.openSaveFolder();
      });
      document.getElementById('btn-export-json').addEventListener('click', () => {
        if (!getEditionConfig().allowExport) {
          this.showToast('ℹ️', '试玩版暂不支持导出存档文件');
          return;
        }
        this.syncPrefsToState('3d');
        const json = JSON.stringify(this.state.serialize(), null, 2);
        DesktopBridge.exportJsonText(json, `shiooto-world-${Date.now()}.json`);
      });
      document.getElementById('input-import-json').addEventListener('change', e => {
        if (!getEditionConfig().allowExport) {
          this.showToast('ℹ️', '试玩版暂不支持导入外部存档');
          e.target.value = '';
          return;
        }
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          try {
            const obj = JSON.parse(String(reader.result));
            if (this.state.deserialize(obj)) {
              this.applyLoadedStateAndPrefs(true, { includeTiles: true, instantTravelers: true });
              this.scheduleAutoSave();
              document.getElementById('modal-world').classList.add('hidden');
              if (this.state.lastMigrationResult?.futureVersionWarning) {
                this.showToast('⚠️', '存档来自更新版本，已兼容载入');
              } else {
                this.showToast('📥', '成功载入沙盘存档！');
              }
            } else {
              this.showToast('⚠️', '存档格式好像不太对哦');
            }
          } catch {
            this.showToast('⚠️', '读取存档文件失败');
          }
        };
        reader.readAsText(file);
        e.target.value = '';
      });

      // 关闭所有弹窗
      document.querySelectorAll('.modal-close').forEach(btn => {
        btn.addEventListener('click', () => {
          if (btn.dataset.close === 'modal-traveler') {
            this.closeTravelerModal();
          } else {
            document.getElementById(btn.dataset.close)?.classList.add('hidden');
            if (btn.dataset.close === 'modal-traveler-card') {
              notifyTravelerCardClosed();
            }
          }
        });
      });
      document.querySelectorAll('.modal-backdrop').forEach(backdrop => {
        backdrop.addEventListener('click', e => {
          if (e.target === backdrop) {
            if (backdrop.id === 'modal-traveler') {
              this.closeTravelerModal();
            } else {
              backdrop.classList.add('hidden');
              if (backdrop.id === 'modal-traveler-card') {
                notifyTravelerCardClosed();
              }
            }
          }
        });
      });

      // 键盘快捷键：按住 Space 强制切入互动观赏模式（防误建）
      window.addEventListener('keydown', e => {
        this.powerLimiter.markActive();
        if (isIntroScreenOpen()) return;
        if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
        if (e.code === 'Space' || e.key === ' ') {
          e.preventDefault();
          if (this.possessedVillager) return;
          if (!e.repeat) this.enterSpaceInteract();
          return;
        }
        if (this.roamMode && ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyE', 'KeyR', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
          this.roamKeys.add(e.code);
          this.camTween = null;
          return;
        }
        const k = e.key.toLowerCase();
        if ((e.ctrlKey || e.metaKey) && k === 'z') {
          e.preventDefault();
          if (this.possessedVillager) return;
          if (e.shiftKey) this.performRedo();
          else this.performUndo();
          return;
        }
        if ((e.ctrlKey || e.metaKey) && k === 'y') {
          e.preventDefault();
          if (this.possessedVillager) return;
          this.performRedo();
          return;
        }
        if (k === 'home') {
          this.resetDefaultCamera();
          return;
        }
        if (k === 'q') {
          this.triggerHorn();
          return;
        }
        if (k === 'i') {
          document.getElementById('btn-ink-toggle')?.click();
          return;
        }
        if (k === 'v') {
          this.toggleRoamMode();
          return;
        }
        if (k === 'c') {
          this.applyCompactMode(!this.state.prefs.compactMode, true);
          this.scheduleAutoSave();
          return;
        }
        if (k === 'f') {
          this.toggleFollowCam();
          return;
        }
        if (k === 'escape') {
          const trvModal = document.getElementById('modal-traveler');
          if (trvModal && !trvModal.classList.contains('hidden')) {
            this.closeTravelerModal();
            return;
          }
          const openModals = ['modal-album', 'modal-world', 'modal-postcard', 'modal-traveler-card', 'modal-finale']
            .map(id => document.getElementById(id))
            .filter(el => el && !el.classList.contains('hidden'));
          if (openModals.length > 0) {
            for (const el of openModals) {
              el.classList.add('hidden');
              if (el.id === 'modal-traveler-card') notifyTravelerCardClosed();
            }
            this.closeAllPopovers();
            return;
          }
          if (this.possessedVillager) {
            this.exitPossessionMode();
            return;
          }
          if (this._pendingPossessVillager) {
            this.hideVillagerPossessBubble();
            return;
          }
          if (this.followCam || this.roamMode) {
            if (this.followCam) this.toggleFollowCam(false);
            if (this.roamMode) this.toggleRoamMode(false);
            return;
          }
          this.closeAllPopovers();
          if (this.currentTool !== 'interact') {
            this.dropTool();
          }
          return;
        }
        if (k === '1' && !this.followCam && !this.roamMode && !this.possessedVillager) {
          this.dropTool();
          return;
        }
        if (k === 'p') {
          this.openPostcardPreview();
          return;
        }
        if (k === 'h') {
          this.closeAllPopovers();
          document.body.classList.toggle('ui-hidden');
          return;
        }
        if (this.possessedVillager) return;
        const matched = TOOLS.find(t => t.key.toLowerCase() === k);
        if (matched && matched.id !== 'interact') this.selectTool(matched.id);
      });

      window.addEventListener('keyup', e => {
        if (this.roamKeys.has(e.code)) {
          this.roamKeys.delete(e.code);
        }
        if (e.code === 'Space' || e.key === ' ') {
          this.releaseSpaceInteract();
        }
      });
    },

    updatePointerNDC(e) {
      const rect = this.renderer.domElement.getBoundingClientRect();
      this.pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    },

    raycastGrid(e) {
      this.updatePointerNDC(e);
      this.raycaster.setFromCamera(this.pointerNDC, this.camera);
      // 先检测当前全部建筑/地形实体（含跨格合批网格），再回退到基准海平面
      const targets = [this.worldRoot, this.staticBatchGroup, this.baseRig.hitPlane].filter(Boolean);
      const hits = this.raycaster.intersectObjects(targets, true);
      if (hits.length === 0) return null;
      const p = hits[0].point;
      const { gx, gz } = worldToGrid(p.x, p.z);
      if (!this.state.inBounds(gx, gz)) return null;
      return { gx, gz, point: p, hitObject: hits[0].object };
    },

    raycastInteractable(e) {
      this.updatePointerNDC(e);
      this.raycaster.setFromCamera(this.pointerNDC, this.camera);
      const trainRoots = this.trainSys.trains
        .filter(t => t.root && t.root.visible && t.active && t.phase !== 'wait')
        .map(t => t.root);
      const travelerHits = (this.isInteractEffective() && this.travelerSys)
        ? this.travelerSys.getHitMeshes()
        : [];
      const villagerHits = (!this.possessedVillager && this.isInteractEffective() && this.trainSys?.getVillagerHitMeshes)
        ? this.trainSys.getVillagerHitMeshes()
        : [];
      const targets = [...travelerHits, ...villagerHits, ...trainRoots, this.worldRoot, this.staticBatchGroup].filter(Boolean);
      const hits = this.raycaster.intersectObjects(targets, true);
      for (const h of hits) {
        if (!this.possessedVillager && h.object?.userData?._villagerBucket) {
          const villager = this.trainSys?.resolveVillagerFromHit?.(h);
          if (villager) {
            return { userData: { interactType: 'villager', villager }, point: h.point };
          }
          continue;
        }
        if (h.object?.userData?.interactType) {
          const ud = h.object.userData;
          const cellKey = Number.isFinite(ud.gx) && Number.isFinite(ud.gz) ? `${ud.gx},${ud.gz}` : '';
          if (ud.interactType === 'building' && cellKey && this.sceneContext?.festivalStalls?.has(cellKey)) {
            return { userData: { interactType: 'festival_stall', gx: ud.gx, gz: ud.gz }, point: h.point };
          }
          if (ud.interactType === 'building' && cellKey && this.sceneContext?.harborStalls?.has(cellKey)) {
            return { userData: { interactType: 'harbor_market', gx: ud.gx, gz: ud.gz }, point: h.point };
          }
          if (ud.interactType === 'onsen' && cellKey && this.sceneContext?.snowOnsenCells?.has(cellKey)) {
            return { userData: { interactType: 'snow_onsen', gx: ud.gx, gz: ud.gz }, point: h.point };
          }
          if (ud.interactType === 'sakura' && cellKey && this.sceneContext?.sakuraApproachTrees?.has(cellKey)) {
            return { userData: { interactType: 'sakura_approach', gx: ud.gx, gz: ud.gz }, point: h.point };
          }
          if (
            (ud.interactType === 'building' || ud.interactType === 'sakura') &&
            cellKey &&
            (this.sceneContext?.starlightCapeFlora?.has(cellKey) || this.sceneContext?.starlightCapeRoads?.has(cellKey))
          ) {
            return { userData: { interactType: 'starlight_cape', gx: ud.gx, gz: ud.gz }, point: h.point };
          }
          return { userData: ud, point: h.point };
        }
        if (h.object?.userData?.isStaticWorldBatch) {
          const { gx, gz } = worldToGrid(h.point.x, h.point.z);
          if (!this.state.inBounds(gx, gz)) continue;
          const tile = this.state.getTile(gx, gz);
          if (!tile) continue;
          const cellKey = `${gx},${gz}`;
          if (tile.building?.type === 'onsen') {
            if (this.sceneContext?.snowOnsenCells?.has(cellKey)) {
              return { userData: { interactType: 'snow_onsen', gx, gz }, point: h.point };
            }
            return { userData: { interactType: 'onsen', gx, gz }, point: h.point };
          }
          if (isSwitchTile(tile)) {
            return { userData: { interactType: 'switch', gx, gz }, point: h.point };
          }
          if (isCrossingTile(tile)) {
            return { userData: { interactType: 'crossing', gx, gz }, point: h.point };
          }
          if (this.sceneContext?.festivalStalls?.has(cellKey)) {
            return { userData: { interactType: 'festival_stall', gx, gz }, point: h.point };
          }
          if (this.sceneContext?.harborStalls?.has(cellKey) || this.sceneContext?.harborCoastRoads?.has(cellKey)) {
            return { userData: { interactType: 'harbor_market', gx, gz }, point: h.point };
          }
          if (this.sceneContext?.snowOnsenCells?.has(cellKey) || this.sceneContext?.snowOnsenRoads?.has(cellKey)) {
            return { userData: { interactType: 'snow_onsen', gx, gz }, point: h.point };
          }
          if (
            this.sceneContext?.starlightCapeFlora?.has(cellKey) ||
            this.sceneContext?.starlightCapeRoads?.has(cellKey) ||
            (tile.building?.type === 'lighthouse' && (this.activeScenes?.get('starlight_cape')?.length || 0) > 0)
          ) {
            return { userData: { interactType: 'starlight_cape', gx, gz }, point: h.point };
          }
          if (this.sceneContext?.sakuraApproachRoads?.has(cellKey) || this.sceneContext?.sakuraApproachTrees?.has(cellKey)) {
            return { userData: { interactType: 'sakura_approach', gx, gz }, point: h.point };
          }
          if (tile.nature?.type === 'pine') {
            return { userData: { interactType: 'sakura', gx, gz }, point: h.point };
          }
          if (tile.building) {
            return { userData: { interactType: 'building', gx, gz }, point: h.point };
          }
          return { userData: { interactType: 'terrain', gx, gz }, point: h.point };
        }
      }
      return null;
    },

    raycastTrainOnly(e) {
      if (!this.trainSys?.trains?.length) return null;
      this.updatePointerNDC(e);
      this.raycaster.setFromCamera(this.pointerNDC, this.camera);
      const trainRoots = this.trainSys.trains
        .filter(t => t.root && t.root.visible && t.active && t.phase !== 'wait')
        .map(t => t.root);
      if (trainRoots.length === 0) return null;
      const targets = [...trainRoots, this.worldRoot, this.staticBatchGroup].filter(Boolean);
      const hits = this.raycaster.intersectObjects(targets, true);
      for (const h of hits) {
        if (!h.object?.visible) continue;
        if (h.object.userData?.interactType === 'train') {
          return { userData: h.object.userData, point: h.point };
        }
        return null;
      }
      return null;
    },

    _onCanvasPointerDownCapture(e) {
      this.powerLimiter.markActive();
      this.camTween = null;
      this._skipNextPointerDown = false;
      if (e.button !== 0 || this.isInteractEffective() || this.followCam) return;

      const hit = this.raycastGrid(e);
      if (e.altKey) {
        if (hit && isInsideBottle(hit.gx, hit.gz)) {
          const sample = pickSampleFromTile(this.state.getTile(hit.gx, hit.gz));
          if (sample && sample.toolId && sample.toolId !== 'interact') {
            const switched = this.selectTool(sample.toolId, { toggleSame: false, variant: sample.variant });
            if (switched) {
              if (sample.colorId) this.selectColor(sample.colorId);
              this.audio.playPickSample();
              this.showToast('🎨', `已吸取「${sample.label}」`);
            }
          }
        }
        this._skipNextPointerDown = true;
        e.stopPropagation();
        return;
      }
    },

    _onCanvasDoubleClick(e) {
      if (this.state.prefs.compactMode) {
        this.applyCompactMode(false, true);
        this.scheduleAutoSave();
        return;
      }
      if (this.followCam || this.roamMode || this.possessedVillager) return;
      const hit = this.raycastGrid(e);
      if (!hit || !isInsideBottle(hit.gx, hit.gz)) {
        this.resetDefaultCamera();
      }
    },

    _updateHoverPreview(e) {
      if (this.followCam || this.isInteractEffective() || this._holdDemolish) {
        this._hideHoverUi();
        return;
      }
      const hit = this.raycastGrid(e);
      if (hit && isInsideBottle(hit.gx, hit.gz)) {
        const preview = computeHoverPreview(
          this.state,
          hit.gx,
          hit.gz,
          this.currentTool,
          this.currentColor,
          this.currentNatureVariant
        );
        const { wx, wz } = gridToWorld(hit.gx, hit.gz);
        const topY = (preview?.topY ?? WATER_Y) + 0.025;
        this.hoverBox.position.set(wx, topY, wz);
        if (preview) {
          this.hoverBox.material.color.set(preview.colorHex);
          this.hoverFill.material.color.set(preview.colorHex);
        }
        this.hoverBox.visible = true;

        const badge = document.getElementById('hover-badge');
        if (badge && preview?.badgeText) {
          badge.textContent = preview.badgeText;
          badge.style.left = `${Math.max(12, Math.min(window.innerWidth - 190, e.clientX + 16))}px`;
          badge.style.top = `${Math.max(12, Math.min(window.innerHeight - 44, e.clientY + 18))}px`;
          badge.classList.remove('hidden');
        }
      } else {
        this._hideHoverUi();
      }
    },

    _startHoldDemolish(e, gx, gz, tile) {
      const preview = computeHoverPreview(
        this.state,
        gx,
        gz,
        'erase',
        this.currentColor,
        this.currentNatureVariant
      );
      const rawBadge = preview?.badgeText || '🧹 长按拆除';
      const cleanLabel = rawBadge.replace(/^🧹\s*长按/, '拆除 · ');
      this._holdDemolish = {
        pointerId: e.pointerId,
        pointerType: e.pointerType || 'mouse',
        gx,
        gz,
        clientX: e.clientX,
        clientY: e.clientY,
        startAt: performance.now(),
        durationMs: HOLD_DEMOLISH_MS,
        label: cleanLabel,
        topY: preview?.topY ?? (tile.level === 0 ? WATER_Y : tile.level * LEVEL_H),
      };
    },

    _cancelHoldDemolish() {
      const hadHold = Boolean(this._holdDemolish);
      this._holdDemolish = null;
      document.getElementById('hold-demolish-ring')?.classList.add('hidden');
      if (hadHold) {
        this.hoverBox.visible = false;
      }
    },

    _updateHoldDemolish(nowMs) {
      const hold = this._holdDemolish;
      if (!hold) return;
      this.powerLimiter.markActive();

      const st = computeHoldDemolishState(nowMs - hold.startAt, hold.durationMs);
      if (st.completed) {
        if (this._tapCandidate && this._tapCandidate.pointerId === hold.pointerId) {
          this._tapCandidate.holdTriggered = true;
        }
        const { gx, gz } = hold;
        this._cancelHoldDemolish();
        this.strokeHistoryPushed = false;
        this.lastPaintCell = null;
        this.applyToolAtCell(gx, gz, 'erase', true);
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          try {
            navigator.vibrate(25);
          } catch {}
        }
        return;
      }

      const ringEl = document.getElementById('hold-demolish-ring');
      if (!st.visible) {
        ringEl?.classList.add('hidden');
        return;
      }

      if (ringEl) {
        const yOffset = hold.pointerType === 'touch' ? 48 : 0;
        const clampedX = Math.max(46, Math.min(window.innerWidth - 46, hold.clientX));
        const clampedY = Math.max(52, Math.min(window.innerHeight - 66, hold.clientY - yOffset));
        ringEl.style.left = `${clampedX}px`;
        ringEl.style.top = `${clampedY}px`;
        ringEl.classList.remove('hidden');

        const progEl = document.getElementById('hold-ring-progress');
        if (progEl) {
          progEl.style.strokeDashoffset = (175.93 * (1 - st.progress)).toFixed(2);
        }
        const timeEl = document.getElementById('hold-ring-time');
        if (timeEl) {
          timeEl.textContent = `${st.remainingSec.toFixed(1)}s`;
        }
        const lblEl = document.getElementById('hold-ring-label');
        if (lblEl) {
          lblEl.textContent = hold.label;
        }
      }

      // 同步高亮即将拆除的格框
      const { wx, wz } = gridToWorld(hold.gx, hold.gz);
      this.hoverBox.position.set(wx, hold.topY + 0.03, wz);
      this.hoverBox.material.color.set('#e0584c');
      this.hoverFill.material.color.set('#e0584c');
      this.hoverBox.visible = true;
    },

    onPointerDown(e) {
      this.audio.unlock();
      this.powerLimiter.markActive();
      this.camTween = null;
      this._pendingTrainClick = null;

      this._activePointers.set(e.pointerId, {
        x: e.clientX,
        y: e.clientY,
        pointerType: e.pointerType || 'mouse',
        button: e.button,
      });

      if (this._activePointers.size > 1) {
        this._multiTouchOccurred = true;
        this._tapCandidate = null;
        this._possessLookDrag = null;
        this._possessLookDragging = false;
        if (this.possessedVillager && this._activePointers.size === 2) {
          const pts = [...this._activePointers.values()];
          this._possessPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        } else {
          this._possessPinchDist = null;
        }
        this._cancelHoldDemolish();
        return;
      }
      this._multiTouchOccurred = false;
      this._possessPinchDist = null;

      if (this._skipNextPointerDown) {
        this._skipNextPointerDown = false;
        return;
      }
      if (this.followCam || this.spaceInteractHeld) return;

      if (this.possessedVillager) {
        this._possessLookDrag = {
          pointerId: e.pointerId,
          pointerType: e.pointerType || 'mouse',
          button: e.button,
          startX: e.clientX,
          startY: e.clientY,
          lastX: e.clientX,
          lastY: e.clientY,
          active: e.pointerType === 'touch' || e.button === 2,
          activated: false,
          rotated: false,
        };
      }

      const isPrimary = e.pointerType === 'touch' || e.button === 0;
      if (!isPrimary) return;

      const trainHit = !this.isInteractEffective() ? this.raycastTrainOnly(e) : null;
      this._tapCandidate = {
        pointerId: e.pointerId,
        pointerType: e.pointerType || 'mouse',
        button: e.button,
        startX: e.clientX,
        startY: e.clientY,
        dragged: false,
        holdTriggered: false,
        trainHit,
      };

      if (!this.isInteractEffective() && !trainHit) {
        const hit = this.raycastGrid(e);
        if (hit && isInsideBottle(hit.gx, hit.gz)) {
          const tile = this.state.getTile(hit.gx, hit.gz);
          if (canTileBeDemolished(tile, hit.gx, hit.gz)) {
            this._startHoldDemolish(e, hit.gx, hit.gz, tile);
          }
        }
      }
    },

    _tryEmitWaterTrail(e) {
      if (!this.waterSys || !this.baseRig?.hitPlane) return;
      const nowMs = performance.now();
      if (nowMs - this._lastWaterTrailMs < 70) return;
      this.updatePointerNDC(e);
      this.raycaster.setFromCamera(this.pointerNDC, this.camera);
      const hits = this.raycaster.intersectObject(this.baseRig.hitPlane, false);
      if (hits.length === 0) return;
      const p = hits[0].point;
      const { gx, gz } = worldToGrid(p.x, p.z);
      if (!isInsideBottle(gx, gz)) return;
      const tile = this.state.getTile(gx, gz);
      if (!tile || tile.level !== 0) return;
      const dx = p.x - this._lastWaterTrailPos.x;
      const dz = p.z - this._lastWaterTrailPos.z;
      if (dx * dx + dz * dz < 0.08) return;
      this._lastWaterTrailMs = nowMs;
      this._lastWaterTrailPos.x = p.x;
      this._lastWaterTrailPos.z = p.z;
      this.waterSys.addDropWorld(p.x, p.z, 0.020, 0.075);
    },

    onPointerMove(e) {
      if (this._activePointers.has(e.pointerId)) {
        const rec = this._activePointers.get(e.pointerId);
        rec.x = e.clientX;
        rec.y = e.clientY;
      }

      if (this._tapCandidate && e.pointerId === this._tapCandidate.pointerId) {
        const threshold = this._tapCandidate.pointerType === 'touch' ? 12 : 6;
        const moved = Math.hypot(
          e.clientX - this._tapCandidate.startX,
          e.clientY - this._tapCandidate.startY
        );
        if (moved > threshold) {
          this._tapCandidate.dragged = true;
          this._cancelHoldDemolish();
        }
      }

      if (this._activePointers.size > 1) {
        if (this.possessedVillager) {
          this._possessLookDrag = null;
          this._possessLookDragging = false;
          const pts = [...this._activePointers.values()];
          const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          if (this._possessPinchDist !== null && dist > 10) {
            const delta = dist - this._possessPinchDist;
            this.camera.fov = clampPossessFov((this.camera.fov || 50) - delta * 0.12);
            this.camera.updateProjectionMatrix();
          }
          this._possessPinchDist = dist;
        }
        this._pendingHoverEvent = null;
        this._hideHoverUi();
        return;
      }

      if (this.possessedVillager && this._possessLookDrag && e.pointerId === this._possessLookDrag.pointerId) {
        const curPose = this.trainSys?.getPossessedPose?.();
        const clampFn = (curPose?.phase === 'ride' && curPose?.rideViewMode === 'cabin')
          ? clampCabinLookOffsets
          : clampPossessLookOffsets;
        const lookRes = advancePossessLookDrag(
          this._possessLookDrag,
          e.clientX,
          e.clientY,
          this._possessLookYaw,
          this._possessLookPitch,
          clampFn
        );
        if (lookRes.active) {
          this._possessLookDragging = true;
          this._possessLookYaw = lookRes.yaw;
          this._possessLookPitch = lookRes.pitch;
          this._possessLookIdleSec = 0;
          if (lookRes.suppressTap && this._tapCandidate?.pointerId === e.pointerId) {
            this._tapCandidate = null;
          }
        }
      }

      if (
        this.isInteractEffective() &&
        !this.spaceInteractHeld &&
        !this.followCam &&
        e.pointerType !== 'touch' &&
        (e.buttons & 1) === 0 &&
        (e.buttons & 2) === 0
      ) {
        this._tryEmitWaterTrail(e);
      }
      if (
        this.followCam ||
        this.isInteractEffective() ||
        this._holdDemolish ||
        e.pointerType === 'touch' ||
        (e.buttons & 1) !== 0 ||
        (e.buttons & 2) !== 0
      ) {
        this._pendingHoverEvent = null;
        if (!this._holdDemolish) this._hideHoverUi();
        return;
      }
      this._pendingHoverEvent = { clientX: e.clientX, clientY: e.clientY };
    },

    onPointerCancel(e) {
      this._activePointers.delete(e.pointerId);
      if (this._holdDemolish?.pointerId === e.pointerId) {
        this._cancelHoldDemolish();
      }
      if (this._tapCandidate?.pointerId === e.pointerId) {
        this._tapCandidate = null;
      }
      if (this._possessLookDrag?.pointerId === e.pointerId) {
        this._possessLookDrag = null;
        this._possessLookDragging = false;
      }
      if (this._activePointers.size < 2) {
        this._possessPinchDist = null;
      }
      if (this._activePointers.size === 0) {
        this._multiTouchOccurred = false;
      }
    },

    onPointerUp(e) {
      this._activePointers.delete(e.pointerId);
      const wasMulti = this._multiTouchOccurred;
      if (this._activePointers.size < 2) {
        this._possessPinchDist = null;
      }
      const lookDrag = this._possessLookDrag?.pointerId === e.pointerId ? this._possessLookDrag : null;
      if (lookDrag) {
        this._possessLookDrag = null;
        this._possessLookDragging = false;
      }
      if (this._activePointers.size === 0) {
        this._multiTouchOccurred = false;
      }

      if (this._holdDemolish?.pointerId === e.pointerId) {
        this._cancelHoldDemolish();
      }

      const cand = this._tapCandidate;
      if (!cand || cand.pointerId !== e.pointerId) return;
      this._tapCandidate = null;

      if (wasMulti || cand.dragged || cand.holdTriggered || lookDrag?.rotated || lookDrag?.activated) {
        return;
      }

      const moved = Math.hypot(e.clientX - cand.startX, e.clientY - cand.startY);
      const threshold = cand.pointerType === 'touch' ? 12 : 6;
      if (moved > threshold) return;

      if (cand.trainHit) {
        this.hideVillagerPossessBubble();
        this.handleToyInteraction(cand.trainHit.userData, cand.trainHit.point);
        return;
      }

      // 互动模式下短按触发彩蛋互动、海面涟漪或夏夜手动烟花
      if (this.isInteractEffective()) {
        const inter = this.raycastInteractable(e);
        if (inter) {
          if (inter.userData?.interactType !== 'villager') {
            this.hideVillagerPossessBubble();
          }
          this.handleToyInteraction(inter.userData, inter.point);
          if (inter.userData?.interactType === 'terrain') {
            this._launchManualFireworkAtPointer(e, inter.point);
          }
        } else {
          this.hideVillagerPossessBubble();
          const hit = this.raycastGrid(e);
          if (hit && isInsideBottle(hit.gx, hit.gz)) {
            const waterTile = this.state.getTile(hit.gx, hit.gz);
            if (waterTile && waterTile.level === 0) {
              this.waterSys?.addDropWorld(hit.point.x, hit.point.z, 0.034, 0.28);
              this.audio.playWaterDrop(1.0);
              if ((this.activeScenes?.get('harbor_market')?.length || 0) > 0) {
                this.sceneEffects?.scatterHarborGulls?.(hit.point.x, hit.point.z, this.audio);
              }
            }
            this._launchManualFireworkAtPointer(e, hit.point);
          } else {
            this._launchManualFireworkAtPointer(e, null);
          }
        }
        return;
      }

      this.hideVillagerPossessBubble();

      // 建造/拆除模式下：单击仅建造；拆除工具误短按给轻提示（需长按 1.5 秒）
      const hit = this.raycastGrid(e);
      if (!hit || !isInsideBottle(hit.gx, hit.gz)) return;
      if (this.currentTool === 'erase') {
        const t = this.state.getTile(hit.gx, hit.gz);
        if (canTileBeDemolished(t, hit.gx, hit.gz)) {
          const nowMs = performance.now();
          if (nowMs - this._lastEraseTapHintMs >= 1800) {
            this._lastEraseTapHintMs = nowMs;
            this.showToast('🧹', '长按地块 1.5 秒即可逐层拆除');
          }
        }
        return;
      }

      this.strokeHistoryPushed = false;
      this.lastPaintCell = null;
      this.applyToolAtCell(hit.gx, hit.gz, 'apply', true);
    },
  });
}
