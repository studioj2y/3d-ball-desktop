import * as THREE from 'three';
import { OrbitControls } from '../vendor/OrbitControls.js';
import {
  ENABLE_SPRITE_STACK,
  GRID_SIZE,
  TILE_SIZE,
  LEVEL_H,
  WATER_Y,
  DIR_W,
  DIR_E,
  TOOLS,
  PALETTES,
  TRAIN_SKINS,
  TRAIN_SKIN_MAP,
  DISCOVERIES,
  WISHES,
  POSTCARD_STAMPS,
  MOOD_BADGES,
} from './constants.js';
import { WorldState } from './worldState.js';
import {
  gridToWorld,
  worldToGrid,
  isSwitchTile,
  isCrossingTile,
  isTunnelTile,
  maskToDirs,
  isInsideBottle,
  BOTTLE_RADIUS,
  PORTAL_WEST,
  PORTAL_EAST,
} from './railGraph.js';
import {
  SceneAssets,
  createDioramaBase,
  buildTileGroup,
  StaticWorldBatchManager,
  disposeTileGroup,
} from './meshBuilder.js';
import { TrainAndLifeSystem } from './trainSystem.js';
import { computeCabinCameraPose } from './trainCabinRig.js';
import { AtmosphereSystem } from './atmosphere.js';
import { InteractiveWaterSystem } from './waterSystem.js';
import { InkPostPipeline } from './inkRenderer.js';
import { MOTION_EASE, AdaptiveQualityGovernor } from './motionAndQuality.js';
import {
  HOLD_DEMOLISH_MS,
  canTileBeDemolished,
  computeHoldDemolishState,
  computeHoverPreview,
  computeMiniatureDofParams,
  pickSampleFromTile,
  createIdlePowerLimiter,
  syncTopBannerBodyClass,
  clampPossessLookOffsets,
  clampCabinLookOffsets,
  advancePossessLookDrag,
  stepPossessLookReturn,
  clampPossessFov,
  pickNextPossessionVillager,
} from './uxHelpers.js';
import { encodeShareCode, decodeShareCode } from './shareCodec.js';
import { planThemedTown } from './townGrower.js';
import { AudioEngine } from './audioEngine.js';
import { setTextureAnisotropy } from './proceduralTextures.js';
import { scanDiscoveriesAndWishes } from './discoveryAndWishes.js';
import { captureCanvasPostcardDataUrl, downloadDataUrl } from './postcard.js';
import { DesktopBridge } from './desktopBridge.js';
import {
  NATURE_VARIANTS,
  isToolUnlocked,
  syncUnlockedTools,
  getUnlockHintText,
  getActiveChapterAndDueWishes,
  computeHintCells,
  getHintFallbackTip,
} from './guidance.js';
import { TravelerSystem } from './travelerSystem.js';
import { getTravelerAvatarUrl } from './travelerArt.js';
import {
  initIntroScreen,
  openIntroScreen,
  closeIntroScreenSilently,
  refreshIntroSummary,
  isIntroScreenOpen,
} from './introScreen.js';
import { evaluateScenes, diffActiveScenes, buildSceneContext, SCENE_RULES } from './sceneRules.js';
import { SceneEffectsSystem, findNearestSeaWorldPos } from './sceneEffects.js';
import {
  TIME_LABELS,
  WEATHER_LABELS,
  computeNextCycleStep,
  renderTravelerAvatar,
  renderWishListContent,
  renderPostcardsCollection,
  renderClueLibrary,
  showTravelerCardModal,
  showScenePostcardModal,
  notifyTravelerCardClosed,
  syncCycleControlsUi,
  updateSpacePillUi,
} from './sharedUi.js';

class DioramaApp {
  constructor() {
    this.state = new WorldState();
    this.audio = new AudioEngine();

    this.currentTool = 'interact';
    this.currentColor = PALETTES[0].id;
    this.currentNatureVariant = 'sakura';
    this.currentSkin = 'enoden';
    this.trainCount = 1;

    this.followCam = false;
    this.followCabView = false;
    this.tunnelCamBlend = 0;
    this._lastBannerInTunnel = false;
    this.roamMode = false;
    this.roamKeys = new Set();
    this.roamSpots = [];
    this.roamSpotIdx = 0;
    this.possessedVillager = null;
    this._pendingPossessVillager = null;
    this._possessLookYaw = 0;
    this._possessLookPitch = 0;
    this._possessLookIdleSec = 0;
    this._possessLookDragging = false;
    this._possessLookDrag = null;
    this._possessPinchDist = null;
    this._savedPossessNear = null;
    this._possessBannerPhotoPrompt = null;
    this._possessBannerTextCache = '';
    this.activeScenes = new Map();
    this.sceneContext = buildSceneContext(this.activeScenes);
    this.activeClueSceneId = null;
    this.growJob = null;
    this.growStepTimer = 0;
    this.staticBatchMgr = new StaticWorldBatchManager(GRID_SIZE);
    this.staticBatchGroup = this.staticBatchMgr.rootGroup;
    this.batchTimer = 0;
    this.qualityGov = new AdaptiveQualityGovernor({ initialTier: 3, compactMode: false });
    this.powerLimiter = createIdlePowerLimiter();
    this.camTween = null;
    this._shadowFrame = 0;
    this._pendingHoverEvent = null;
    this._skipNextPointerDown = false;
    this._pendingTrainClick = null;
    this._openedTrainFromCanvas = false;
    this._openedTrainTimer = 0;
    this._activePointers = new Map();
    this._multiTouchOccurred = false;
    this._tapCandidate = null;
    this._holdDemolish = null;
    this._lastEraseTapHintMs = 0;
    this._controlsCardTimer = 0;

    this.wishCollapsed = false;
    this.spaceInteractHeld = false;
    this._spacePanLast = null;
    this.autoCycleElapsed = 0;
    this.galleryStyle = '3d';
    this._isSwitchingStyle = false;
    this._stopped = false;
    this.lastSavedTimer = null;
    this.lastPostcardUrl = '';
    this.pendingWishRewardId = null;
    this._claimedModalWishId = null;
    this.travelerModalPage = 'task';
    this.lastScanResult = null;
    this.activeTravelerWishId = null;
    this._lastBuildCell = null;
    this._lastHeardChecklistOk = new Map();
    this._lastTravelerSig = '';
    this._justUnlockedTimers = new Map();
    this._lastSyncWorldBubbles = 0;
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

    this.guideHintsGroup = null;
    this.guideRingGeo = null;
    this.guideRingMat = null;
    this.guideRingPool = [];
    this.guideHintActive = false;
    this.guideHintExpireTimer = 0;
    this.guideHintTarget = null;
    this.travelerSys = null;

    this.tileGroups = new Array(GRID_SIZE * GRID_SIZE).fill(null);
    this.animatingTiles = new Map(); // idx -> age
    this.dynamicRefs = {
      crossings: [],
      lighthouses: [],
      onsens: [],
      trees: [],
      cats: [],
    };

    // 交互指针状态
    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2();
    this.lastPaintCell = null;
    this.strokeHistoryPushed = false;

    this.initScene();
    this.initUI();
    this.bootWorld();
    initIntroScreen(this._buildIntroOpts());
    this.bindEvents();
    this.hydrateDesktopAsync();
    if (!isIntroScreenOpen() && !this.state.prefs.compactMode) {
      this.showQuickControlsCard(false);
    }

    this.clock = new THREE.Clock();
    this.elapsedTime = 0;
    const kickLoop = () => {
      setTimeout(() => {
        if (!this._stopped) requestAnimationFrame(() => this.animate());
      }, 80);
    };
    if (document.readyState === 'complete') {
      kickLoop();
    } else {
      window.addEventListener('load', kickLoop, { once: true });
    }
  }

  initScene() {
    const wrap = document.getElementById('canvas-wrap');
    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2.0));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    wrap.appendChild(this.renderer.domElement);

    setTextureAnisotropy(Math.min(16, this.renderer.capabilities?.getMaxAnisotropy?.() || 8));

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(22, window.innerWidth / window.innerHeight, 0.2, 240);
    this.camera.position.set(-26.8, 15.2, 37.2);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 9.0;
    this.controls.maxDistance = 88.0;
    this.controls.maxPolarAngle = Math.PI * 0.64;
    this.controls.minPolarAngle = 0.2;
    this.controls.target.set(0, -0.7, 0);
    this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };

    this.assets = new SceneAssets();
    this.baseRig = createDioramaBase(this.scene, this.assets);
    this.waterSys = new InteractiveWaterSystem(this.renderer, this.baseRig.radiusWater);
    this.waterSys.attachToMaterial(this.baseRig.waterMat);
    this._lastWaterTrailMs = 0;
    this._lastWaterTrailPos = { x: 999, z: 999 };
    this._rainRippleAccum = 0;
    this._boatRippleAccum = 0;
    this._fallRippleAccum = 0;
    this._trainWakeTimers = new Map();
    this.atmosphere = new AtmosphereSystem(this.scene, this.assets, this.baseRig.waterMat);
    this.atmosphere.initEnvironment(this.renderer);
    this.worldRoot = new THREE.Group();
    this.scene.add(this.worldRoot);
    this.scene.add(this.staticBatchGroup);

    this.trainSys = new TrainAndLifeSystem(this.scene);

    this.travelerSys = new TravelerSystem(this.scene, {
      bubblesEl: document.getElementById('traveler-bubbles'),
      arrowsEl: document.getElementById('traveler-arrows'),
      onSelectTraveler: id => this.focusAndOpenTraveler(id),
    });
    this.sceneEffects = new SceneEffectsSystem(this.scene);

    // 推荐建造格发光引导环（最多 10 个共享几何体，不加入 raycastGrid）
    this.guideHintsGroup = new THREE.Group();
    this.guideHintsGroup.name = 'guideHintsGroup';
    this.guideRingGeo = new THREE.RingGeometry(0.32, 0.44, 24);
    this.guideRingMat = new THREE.MeshBasicMaterial({
      color: '#ffbe4d',
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.guideRingPool = [];
    for (let i = 0; i < 10; i++) {
      const ring = new THREE.Mesh(this.guideRingGeo, this.guideRingMat);
      ring.rotation.x = -Math.PI / 2;
      ring.visible = false;
      ring.castShadow = false;
      ring.receiveShadow = false;
      ring.raycast = () => {};
      this.guideHintsGroup.add(ring);
      this.guideRingPool.push(ring);
    }
    this.scene.add(this.guideHintsGroup);

    // 悬停网格指示框（语义描边 + 半透明着色填充）
    const boxGeo = new THREE.BoxGeometry(0.98, 0.08, 0.98);
    const edges = new THREE.EdgesGeometry(boxGeo);
    this.hoverBox = new THREE.LineSegments(
      edges,
      new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.94 })
    );
    this.hoverFill = new THREE.Mesh(
      new THREE.PlaneGeometry(0.94, 0.94),
      new THREE.MeshBasicMaterial({
        color: '#76c468',
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
      })
    );
    this.hoverFill.rotation.x = -Math.PI / 2;
    this.hoverFill.position.y = -0.02;
    this.hoverBox.add(this.hoverFill);
    this.hoverBox.visible = false;
    this.scene.add(this.hoverBox);

    this.savedCameraPos = this.camera.position.clone();
    this.savedCameraTarget = this.controls.target.clone();
    this.inkPipeline = new InkPostPipeline(this.renderer, window.innerWidth, window.innerHeight);
    this.tunnelLight = new THREE.PointLight('#ffd28a', 0, 3.8, 1.8);
    this.tunnelLight.castShadow = false;
    this.tunnelLight.visible = false;
    this.scene.add(this.tunnelLight);
    this.applyQualityProfile(this.qualityGov.getProfile());
  }

  renderSceneFrame() {
    const nightAmt = this.atmosphere?.currentNightAmt || 0;
    const sunsetAmt = this.atmosphere?.currentSunsetAmt || 0;
    const camDist = this.camera.position.distanceTo(this.controls.target);
    const tier = this.qualityGov?.getProfile?.()?.tier || 3;
    const dof = computeMiniatureDofParams(camDist, {
      isMacro: this.followCam || this.roamMode || Boolean(this.possessedVillager),
      followCam: this.followCam,
      roamMode: this.roamMode,
      possessing: Boolean(this.possessedVillager),
      tier,
    });
    const cabinScene = this.trainSys?.getPossessedCabinScene?.() || null;
    if (cabinScene) {
      this.trainSys.cabinRig.syncLighting(this.atmosphere, this.tunnelCamBlend);
    }
    this.inkPipeline.render(this.scene, this.camera, {
      nightAmt,
      sunsetAmt,
      cameraDist: camDist,
      focalDist: dof.focalDistance,
      radialInner: dof.radialInner,
      radialOuter: dof.radialOuter,
      ellipseAspect: dof.ellipseAspect,
      bandInnerY: dof.bandInnerY,
      bandOuterY: dof.bandOuterY,
      bandInnerX: dof.bandInnerX,
      bandOuterX: dof.bandOuterX,
      edgeBlurX: dof.edgeBlurX,
      blurSpread: dof.blurSpread,
      foregroundScene: cabinScene,
    });
  }

  applyQualityProfile(profile) {
    if (!profile) return;
    const dpr = Math.min(window.devicePixelRatio || 1, profile.dprCap);
    this.renderer.setPixelRatio(dpr);
    this.inkPipeline?.setSize(
      window.innerWidth,
      window.innerHeight,
      dpr,
      Boolean(profile.halfResInk),
      profile.inkSamples ?? 0
    );
    const el = document.getElementById('quality-status-readout');
    if (el) el.textContent = `画质：自适应 · ${profile.label}`;
    this.waterSys?.setQualityTier(profile.tier);
  }

  bootWorld() {
    const loaded = this.state.loadFromLocalStorage();
    if (!loaded) {
      this.state.loadPreset('bottle');
    }
    this.applyLoadedStateAndPrefs(false);
  }

  _buildIntroOpts() {
    return {
      currentStyle: '3d',
      initialCompact: Boolean(this.state.prefs.compactMode),
      getSummary: () => {
        const curRank = this.lastScanResult?.progression?.curRank;
        const unlockedCards = new Set([...this.state.completedWishes, ...this.state.unlockedTravelerCards]).size;
        const hasProgress = Boolean(
          this.state.completedWishes.length > 0 ||
          this.state.unlockedTravelerCards.size > 0 ||
          this.state.totalTrips > 0 ||
          this.state.postcards.length > 0
        );
        return {
          hasProgress,
          rankIcon: curRank?.icon || '🌊',
          rankName: curRank ? `Lv.${curRank.rank} ${curRank.title}` : 'Lv.1 寂静海湾',
          unlockedCards,
          discoveredCount: this.state.discovered.size,
        };
      },
      onEnter: ({ style, compact }) => {
        this.audio.unlock();
        this.audio.playStationChime();
        if (compact) this.applyCompactMode(true, true);
        if (ENABLE_SPRITE_STACK && style !== '3d') {
          this.switchToRenderStyle(style);
          return;
        }
        if (
          !compact &&
          !this.state.prefs.onboardingDone &&
          this.state.completedWishes.length === 0 &&
          this.state.totalTrips === 0
        ) {
          this.startOnboarding(false);
        }
        if (!compact) {
          this.showQuickControlsCard(false);
        }
        this.scheduleAutoSave();
      },
      onResetFresh: async () => {
        try {
          for (const store of [window.localStorage, window.sessionStorage]) {
            const keys = [];
            for (let i = 0; i < store.length; i++) {
              const k = store.key(i);
              if (k && k.startsWith('shiooto_')) keys.push(k);
            }
            for (const k of keys) store.removeItem(k);
          }
        } catch {
          // 忽略存储清理异常
        }
        await DesktopBridge.clearAllSaves();
        this.state.resetAllToFresh();
        this.activeTravelerWishId = null;
        this._claimedModalWishId = null;
        this.guideHintTarget = null;
        this.clearGuideHints?.();
        this.dropTool();
        this.applyLoadedStateAndPrefs(false);
        this.camTween = null;
        this.camera.position.set(-26.8, 15.2, 37.2);
        this.controls.target.set(0, -0.7, 0);
        this.controls.update();
        this.audio.unlock();
        this.audio.playStationChime();
        this.startOnboarding(false);
        this.showQuickControlsCard(true);
        this.scheduleAutoSave();
        this.showToast('✨', '已清空进度，从最初的小海岛重新启程');
      },
    };
  }

  async hydrateDesktopAsync() {
    const syncDesktopOnlyButtons = isDesktop => {
      document.getElementById('btn-open-save-dir')?.classList.toggle('hidden', !isDesktop);
      document.getElementById('btn-always-on-top')?.classList.toggle('hidden', !isDesktop);
      document.getElementById('btn-compact-top')?.classList.toggle('hidden', !isDesktop);
      const compactBtn = document.getElementById('btn-compact-mode');
      if (compactBtn) {
        compactBtn.textContent = isDesktop ? '🪟' : '🫧';
        compactBtn.title = isDesktop ? '全分辨率 / 陪伴小窗切换 (C)' : '沉浸模式 / 标准视图切换 (C)';
      }
      const expandBtn = document.getElementById('btn-compact-expand');
      if (expandBtn) {
        expandBtn.title = isDesktop ? '展开全分辨率模式 (C)' : '退出沉浸模式，恢复工具栏 (C)';
      }
      const shortcutSpan = document.getElementById('txt-compact-shortcut');
      if (shortcutSpan) {
        shortcutSpan.textContent = isDesktop ? '陪伴小窗' : '沉浸模式';
      }
    };
    DesktopBridge.onReady(info => {
      if (info?.isDesktop) syncDesktopOnlyButtons(true);
      if (info?.introDismissed && isIntroScreenOpen()) {
        closeIntroScreenSilently();
      }
    });
    const info = await DesktopBridge.init();
    syncDesktopOnlyButtons(Boolean(info?.isDesktop));
    if (info?.introDismissed && isIntroScreenOpen()) {
      closeIntroScreenSilently();
    }
    const bundle = await this.state.loadFromDesktopAsync();
    if (bundle && bundle.save) {
      // 桌面端启动时原生窗体已由 Python 按存档恢复尺寸与置顶状态，水合仅同步前端样式与控制状态
      this.applyLoadedStateAndPrefs(false);
      if (this.state.prefs.compactMode && isIntroScreenOpen()) {
        closeIntroScreenSilently();
      } else {
        refreshIntroSummary();
      }
    } else if (info?.isDesktop && typeof info.compact === 'boolean') {
      this.applyCompactMode(Boolean(info.compact), false);
      this.applyAlwaysOnTop(Boolean(info.alwaysOnTop), false);
      if (info.compact && isIntroScreenOpen()) closeIntroScreenSilently();
    }
  }

  syncPrefsToState(styleOverride = null) {
    const p = this.state.prefs;
    p.renderStyle = styleOverride || '3d';
    p.timeMode = this.atmosphere.timeMode;
    p.weatherMode = this.atmosphere.weatherMode;
    p.trainCount = this.trainCount;
    p.currentSkin = this.currentSkin;
    p.speedMult = this.trainSys.speedMultiplier;
    p.compactMode = document.body.classList.contains('compact-mode');
    p.inkOutline = this.inkPipeline ? this.inkPipeline.inkEnabled : Boolean(p.inkOutline !== false);
    p.dofEnabled = this.inkPipeline ? this.inkPipeline.dofEnabled : Boolean(p.dofEnabled !== false);
    p.audio = { ...this.audio.settings };
  }

  applyLoadedStateAndPrefs(syncNativeWindow = false, opts = {}) {
    this._lastBuildCell = null;
    const p = this.state.prefs;
    this.trainCount = Math.max(1, Math.min(p.trainCount || 1, this.state.maxTrainSlots || 1));
    this.currentSkin = this.state.unlockedSkins.has(p.currentSkin) ? p.currentSkin : 'enoden';
    this.trainSys.speedMultiplier = Number.isFinite(p.speedMult) ? p.speedMult : 1.0;

    const newlyUnlocked = syncUnlockedTools(this.state, { includeTiles: Boolean(opts?.includeTiles) });
    this.refreshToolLockUi(newlyUnlocked);
    if (this.currentTool !== 'interact' && !isToolUnlocked(this.currentTool, this.state)) {
      this.dropTool();
    }

    this.refreshActiveScenes(true, true, true);
    this.rebuildAllTiles();
    this.trainSys.ensureTrainCount(this.state, this.trainCount, this.currentSkin);
    this.trainSys.revalidateAllTrains(this.state);
    this._rebuildCrittersSafely();

    this.setTimeMode(p.timeMode || 'day', false);
    this.setWeatherMode(p.weatherMode || 'sakura', false);
    this.setAudioUiFromPrefs(p.audio);

    const spEl = document.getElementById('train-speed');
    if (spEl) {
      spEl.value = String(this.trainSys.speedMultiplier);
      const spReadout = document.getElementById('speed-readout');
      if (spReadout) {
        spReadout.textContent = this.trainSys.speedMultiplier === 0 ? '暂停' : `${this.trainSys.speedMultiplier.toFixed(1)}x`;
      }
    }

    const chkFree = document.getElementById('chk-free-build');
    if (chkFree) chkFree.checked = Boolean(p.freeBuild);

    syncCycleControlsUi(p);
    const inkOn = p.inkOutline !== false;
    const dofOn = p.dofEnabled !== false;
    this.inkPipeline?.setInkEnabled(inkOn);
    this.inkPipeline?.setDofEnabled(dofOn);
    document.getElementById('btn-ink-toggle')?.classList.toggle('active', inkOn);
    document.getElementById('btn-dof-toggle')?.classList.toggle('active', dofOn);
    this.applyCompactMode(Boolean(p.compactMode), syncNativeWindow);
    this.applyAlwaysOnTop(Boolean(p.alwaysOnTop), syncNativeWindow);

    const hasProgress =
      this.state.completedWishes.length > 0 ||
      this.state.totalTrips > 0 ||
      this.state.heardWishes.size > 0 ||
      Boolean(this.state.prefs.onboardingDone) ||
      Boolean(opts?.instantTravelers);
    if (this.onboarding?.active && hasProgress) {
      this.finishOnboarding(false);
    }
    this.syncDiscoveryAndWishes(true, {
      instantTravelers: hasProgress,
      resetTravelers: true,
    });
    this.refreshSkinSelect();
    const cntLbl = document.getElementById('train-count-label');
    if (cntLbl) cntLbl.textContent = `${this.trainCount}/${this.state.maxTrainSlots}列`;
  }

  setAudioUiFromPrefs(aud) {
    if (!aud) return;
    for (const [k, v] of Object.entries(aud)) {
      this.audio.setSetting(k, v);
    }
    const chkSfx = document.getElementById('chk-sfx');
    const rngSfx = document.getElementById('rng-sfx');
    const chkAmb = document.getElementById('chk-amb');
    const rngAmb = document.getElementById('rng-amb');
    const chkMus = document.getElementById('chk-mus');
    const rngMus = document.getElementById('rng-mus');
    if (chkSfx) chkSfx.checked = Boolean(aud.sfxEnabled);
    if (rngSfx) rngSfx.value = String(aud.sfxVol ?? 0.72);
    if (chkAmb) chkAmb.checked = Boolean(aud.ambientEnabled);
    if (rngAmb) rngAmb.value = String(aud.ambientVol ?? 0.38);
    if (chkMus) chkMus.checked = Boolean(aud.musicEnabled);
    if (rngMus) rngMus.value = String(aud.musicVol ?? 0.35);
  }

  setTimeMode(mode, saveNow = true) {
    this.atmosphere.setTimeMode(mode);
    this.audio.setTimeMode(mode);
    this.state.prefs.timeMode = mode;
    this.requestShadowRefresh();
    document.querySelectorAll('#time-seg .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.time === mode));
    if (saveNow) this.scheduleAutoSave();
  }

  setWeatherMode(mode, saveNow = true) {
    this.atmosphere.setWeatherMode(mode);
    this.audio.setWeather(mode);
    this.state.prefs.weatherMode = mode;
    this.requestShadowRefresh();
    document.querySelectorAll('#weather-seg .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.weather === mode));
    if (saveNow) this.scheduleAutoSave();
  }

  applyCompactMode(enabled, callNative = true) {
    this.state.prefs.compactMode = Boolean(enabled);
    document.body.classList.toggle('compact-mode', Boolean(enabled));
    document.getElementById('btn-compact-mode')?.classList.toggle('active', Boolean(enabled));
    this.powerLimiter?.setCompact(Boolean(enabled));
    if (callNative) {
      DesktopBridge.setViewMode(enabled ? 'compact' : 'full');
    }
    const qp = this.qualityGov?.setCompactMode(Boolean(enabled));
    if (qp?.changed) this.applyQualityProfile(qp);
    this.onWindowResize();
  }

  requestShadowRefresh() {
    if (this.renderer?.shadowMap) {
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  applyAlwaysOnTop(enabled, callNative = true) {
    this.state.prefs.alwaysOnTop = Boolean(enabled);
    document.getElementById('btn-always-on-top')?.classList.toggle('active', Boolean(enabled));
    document.getElementById('btn-compact-top')?.classList.toggle('active', Boolean(enabled));
    if (callNative) {
      DesktopBridge.setAlwaysOnTop(Boolean(enabled));
    }
  }

  getOverviewBaseFov(aspect = window.innerWidth / Math.max(1, window.innerHeight)) {
    return aspect < 1.25 ? Math.min(34, 22 * (1.28 / Math.max(0.75, aspect))) : 22;
  }

  onWindowResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const aspect = w / Math.max(1, h);
    // 长焦微缩等距视角：窄窗/正方形窗口自动温和放宽视野角防裁切（附身态保留当前第一人称焦距）
    if (!this.possessedVillager) {
      this.camera.fov = this.getOverviewBaseFov(aspect);
    }
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    const prof = this.qualityGov?.getProfile();
    const dpr = Math.min(window.devicePixelRatio || 1, prof?.dprCap || 2.0);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h);
    this.inkPipeline?.setSize(w, h, dpr, Boolean(prof?.halfResInk), prof?.inkSamples ?? 0);
  }

  refreshStaticWorldBatch() {
    if (this.batchTimer) {
      clearTimeout(this.batchTimer);
      this.batchTimer = 0;
    }
    if (this.staticBatchGroup && !this.staticBatchGroup.parent && this.scene) {
      this.scene.add(this.staticBatchGroup);
    }
    const excluded = new Set(this.animatingTiles.keys());
    this.staticBatchMgr.rebuildDirty(this.tileGroups, excluded);
  }

  scheduleBatchRefresh() {
    if (this.batchTimer) clearTimeout(this.batchTimer);
    this.batchTimer = setTimeout(() => {
      this.batchTimer = 0;
      if (!this._stopped) this.refreshStaticWorldBatch();
    }, 200);
  }

  rebuildAllTiles() {
    if (this.batchTimer) {
      clearTimeout(this.batchTimer);
      this.batchTimer = 0;
    }
    this.staticBatchMgr.dispose();
    for (const g of this.tileGroups) {
      if (g) disposeTileGroup(g);
    }
    while (this.worldRoot.children.length > 0) {
      this.worldRoot.remove(this.worldRoot.children[0]);
    }
    this.tileGroups.fill(null);
    this.resetDynamicRefs();

    for (let z = 0; z < GRID_SIZE; z++) {
      for (let x = 0; x < GRID_SIZE; x++) {
        this.rebuildSingleTile(x, z, false);
      }
    }
    this.recollectDynamicRefs();
    if (this.staticBatchGroup && !this.staticBatchGroup.parent && this.scene) {
      this.scene.add(this.staticBatchGroup);
    }
    this.staticBatchMgr.rebuildAll(this.tileGroups, new Set(this.animatingTiles.keys()));
    this.waterSys?.updateShoreMap(this.state);
    this.atmosphere?.syncTownLights(this.state);
    this.requestShadowRefresh();
    this.travelerSys?.relocateIfBlocked(this.state);
  }

  resetDynamicRefs() {
    this.dynamicRefs.crossings = [];
    this.dynamicRefs.lighthouses = [];
    this.dynamicRefs.onsens = [];
    this.dynamicRefs.trees = [];
    this.dynamicRefs.cats = [];
  }

  /**
   * 局部刷新指定坐标集合及它们四向邻居（保证海岸白浪、隧道口、石阶、铁道衔接实时同步）
   */
  rebuildAffectedRegion(coords, animateCoords = [], deferBatch = false) {
    const dirtySet = new Set();
    const addCoord = (x, z) => {
      if (this.state.inBounds(x, z)) dirtySet.add(`${x},${z}`);
    };
    for (const [x, z] of coords) {
      addCoord(x, z);
      addCoord(x + 1, z);
      addCoord(x - 1, z);
      addCoord(x, z + 1);
      addCoord(x, z - 1);
    }

    const dirtyCoords = [];
    for (const key of dirtySet) {
      const [gx, gz] = key.split(',').map(Number);
      dirtyCoords.push([gx, gz]);
    }
    this.staticBatchMgr.markDirtyCoords(dirtyCoords);
    this.staticBatchMgr.disposeDirtyChunks();

    const animSet = new Set(animateCoords.map(([x, z]) => `${x},${z}`));
    for (const [gx, gz] of dirtyCoords) {
      this.rebuildSingleTile(gx, gz, animSet.has(`${gx},${gz}`));
    }
    // 局部刷新时重新统计动态引用列表（确保道口/灯塔/温泉引用无残留或缺失）
    this.recollectDynamicRefs();
    this.waterSys?.updateShoreMap(this.state);
    this.atmosphere?.syncTownLights(this.state);
    this.requestShadowRefresh();
    this.travelerSys?.relocateIfBlocked(this.state);
    if (!deferBatch) {
      this.scheduleBatchRefresh();
    }
  }

  recollectDynamicRefs() {
    // 简化且零残留做法：快速在所有已有 tileGroup 或全量遍历？由于 196 格全建极快 (<6ms)，
    // 只要不是连续几十次/帧，对 crossings/lighthouses/onsens/trees/cats 可以每次区域变化重建
    // 但为了保留道口当前抬落角度等状态，把各 tile 的动态列表存在 tileGroup.userData.dyn 即可！
    const next = { crossings: [], lighthouses: [], onsens: [], trees: [], cats: [] };
    for (const grp of this.tileGroups) {
      if (!grp || !grp.userData.dyn) continue;
      next.crossings.push(...grp.userData.dyn.crossings);
      next.lighthouses.push(...grp.userData.dyn.lighthouses);
      next.onsens.push(...grp.userData.dyn.onsens);
      next.trees.push(...grp.userData.dyn.trees);
      next.cats.push(...grp.userData.dyn.cats);
    }
    this.dynamicRefs = next;
  }

  rebuildSingleTile(gx, gz, withPopAnim = false) {
    const idx = this.state.idx(gx, gz);
    const old = this.tileGroups[idx];
    if (old) {
      disposeTileGroup(old);
      this.worldRoot.remove(old);
    }
    const tile = this.state.getTile(gx, gz);
    const useHinge = Boolean(withPopAnim && tile && (tile.building || tile.nature));
    const localDyn = { crossings: [], lighthouses: [], onsens: [], trees: [], cats: [] };
    const grp = buildTileGroup(this.state, gx, gz, this.assets, localDyn, {
      popHinge: useHinge,
      sceneContext: this.sceneContext,
    });
    grp.userData.dyn = localDyn;
    this.tileGroups[idx] = grp;
    this.worldRoot.add(grp);

    if (withPopAnim) {
      if (useHinge && grp.userData.popPivot) {
        grp.userData.popPivot.rotation.x = -Math.PI * 0.45;
        this.animatingTiles.set(idx, { age: 0, mode: 'hinge' });
      } else {
        grp.scale.set(0.2, 0.2, 0.2);
        this.animatingTiles.set(idx, { age: 0, mode: 'scale' });
      }
    } else {
      this.animatingTiles.delete(idx);
    }
  }

  /**
   * 评估场景涌现规则、局部刷新受影响格子与生灵，并在首次实现/开关时反馈提示
   */
  refreshActiveScenes(silent = false, skipCritters = false, skipTiles = false) {
    const nextMap = evaluateScenes(this.state);
    const diff = diffActiveScenes(this.activeScenes, nextMap);
    this.activeScenes = nextMap;
    this.sceneContext = buildSceneContext(nextMap);

    let discoveredAny = false;
    for (const id of diff.started) {
      const isNew = !this.state.discoveredScenes.has(id);
      if (isNew) {
        this.state.discoveredScenes.add(id);
        discoveredAny = true;
      }
      if (!silent) {
        const rule = SCENE_RULES.find(r => r.id === id);
        if (rule) {
          const rawMsg = rule.startToast || `${rule.title}开始了`;
          const msg = rawMsg.startsWith(rule.icon) ? rawMsg.slice(rule.icon.length).trim() : rawMsg;
          this.showToast(rule.icon, msg);
        }
        if (isNew) {
          this.audio.playDiscoveryChime();
        }
      }
    }

    for (const id of diff.ended) {
      if (!silent) {
        const rule = SCENE_RULES.find(r => r.id === id);
        if (rule) {
          const rawMsg = rule.endToast || `${rule.title}散场了`;
          const msg = rawMsg.startsWith(rule.icon) ? rawMsg.slice(rule.icon.length).trim() : rawMsg;
          this.showToast(rule.icon, msg);
        }
      }
    }

    if (!skipTiles && diff.dirtyCells.length > 0) {
      this.rebuildAffectedRegion(diff.dirtyCells);
      if (!skipCritters) {
        this._rebuildCrittersSafely();
      }
    }
    if (discoveredAny && !silent) {
      this.scheduleAutoSave();
    }
    return diff;
  }

  dispose() {
    this._stopped = true;
    if (this.batchTimer) {
      clearTimeout(this.batchTimer);
      this.batchTimer = 0;
    }
    this.staticBatchMgr?.dispose();
    this.trainSys?.dispose?.();
    this.sceneEffects?.dispose?.();
    this.travelerSys?.dispose?.();
    this.audio?.dispose?.();
  }

  initUI() {
    // 1. 建造工具栏（跳过 interact：默认无工具即观赏模式）
    const toolList = document.getElementById('tool-list');
    if (toolList) {
      TOOLS.forEach(t => {
        if (t.id === 'interact') return;
        const btn = document.createElement('button');
        btn.className = 'tool-btn' + (t.id === this.currentTool ? ' active' : '');
        btn.dataset.tool = t.id;
        btn.title = `${t.name} (${t.key})`;
        btn.innerHTML = `<span class="key-hint">${t.key}</span>${t.icon}<span>${t.name}</span><span class="tool-lock-badge hidden">🔒</span>`;
        btn.addEventListener('click', () => this.selectTool(t.id));
        toolList.appendChild(btn);
      });
    }

    // 2. 色板与自然款式条（由 selectTool 按工具类型切换渲染）
    this.renderColorPaletteBar();
    this.refreshToolLockUi();
    this.selectTool(this.currentTool);
  }

  refreshToolLockUi(newlyUnlocked = []) {
    const newSet = new Set(Array.isArray(newlyUnlocked) ? newlyUnlocked : []);
    document.querySelectorAll('#tool-list .tool-btn').forEach(btn => {
      const toolId = btn.dataset.tool;
      const toolDef = TOOLS.find(t => t.id === toolId);
      if (!toolDef) return;
      const unlocked = isToolUnlocked(toolId, this.state);
      btn.classList.toggle('locked', !unlocked);
      btn.setAttribute('aria-disabled', String(!unlocked));
      const lockBadge = btn.querySelector('.tool-lock-badge');
      if (lockBadge) {
        lockBadge.classList.toggle('hidden', unlocked);
      }
      btn.title = unlocked
        ? `${toolDef.name} (${toolDef.key})`
        : `${toolDef.name} (${toolDef.key}) · 🔒 ${getUnlockHintText(toolId)}`;
      if (unlocked && newSet.has(toolId)) {
        btn.classList.remove('just-unlocked');
        void btn.offsetWidth;
        btn.classList.add('just-unlocked');
        const oldTimer = this._justUnlockedTimers.get(toolId);
        if (oldTimer) clearTimeout(oldTimer);
        this._justUnlockedTimers.set(toolId, setTimeout(() => {
          btn.classList.remove('just-unlocked');
          this._justUnlockedTimers.delete(toolId);
        }, 3800));
      }
    });
  }

  renderColorPaletteBar() {
    const pBar = document.getElementById('palette-bar');
    if (!pBar) return;
    pBar.innerHTML = '';
    for (const p of PALETTES) {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = 'color-dot' + (p.id === this.currentColor ? ' active' : '');
      dot.style.background = p.hex;
      dot.title = p.name;
      dot.dataset.color = p.id;
      dot.addEventListener('click', () => this.selectColor(p.id));
      pBar.appendChild(dot);
    }
  }

  renderNatureVariantBar() {
    const pBar = document.getElementById('palette-bar');
    if (!pBar) return;
    pBar.innerHTML = '';
    for (const v of NATURE_VARIANTS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'nature-chip' + (v.id === this.currentNatureVariant ? ' active' : '');
      btn.dataset.variant = v.id;
      btn.textContent = `${v.icon} ${v.label}`;
      btn.addEventListener('click', () => {
        this.currentNatureVariant = v.id;
        pBar.querySelectorAll('.nature-chip').forEach(el => {
          el.classList.toggle('active', el.dataset.variant === v.id);
        });
      });
      pBar.appendChild(btn);
    }
  }

  selectColor(colorId) {
    this.currentColor = colorId;
    document.querySelectorAll('#palette-bar .color-dot').forEach(el => {
      el.classList.toggle('active', el.dataset.color === colorId);
    });
  }

  showGuideHints(cells, tipText = '', targetWishId = null, targetItemIdx = null) {
    this.clearGuideHints();
    const list = Array.isArray(cells) ? cells.slice(0, this.guideRingPool.length) : [];
    for (let i = 0; i < list.length; i++) {
      const cell = list[i];
      const ring = this.guideRingPool[i];
      if (!ring || !cell || !this.state?.inBounds(cell.gx, cell.gz)) continue;
      const tile = this.state.getTile(cell.gx, cell.gz);
      const { wx, wz } = gridToWorld(cell.gx, cell.gz);
      let baseY = !tile || tile.level <= 0 ? WATER_Y : tile.level * LEVEL_H;
      if (tile?.building?.type === 'house' && (tile.building.floors || 1) === 1) {
        baseY += 0.06;
      }
      ring.position.set(wx, baseY + 0.04, wz);
      ring.scale.set(1, 1, 1);
      ring.visible = true;
    }
    this.guideHintActive = list.length > 0;
    this.guideHintExpireTimer = this.guideHintActive ? 12.0 : 0;
    this.guideHintTarget = (this.guideHintActive && targetWishId)
      ? { wishId: targetWishId, itemIdx: targetItemIdx }
      : null;
    const tipEl = document.getElementById('tool-tip');
    if (tipEl && tipText) {
      tipEl.textContent = tipText;
    }
  }

  _getDefaultToolTip(toolId) {
    if (toolId === 'interact') {
      return '拖动旋转 · 双指/Space 平移 · 点击互动 · 选工具点击建造';
    }
    if (toolId === 'nature') {
      return '选择上方款式条种植樱花、红枫、海松或野花';
    }
    const toolDef = TOOLS.find(t => t.id === toolId) || TOOLS[0];
    return toolDef.tip;
  }

  clearGuideHints() {
    const wasActive = this.guideHintActive;
    this.guideHintActive = false;
    this.guideHintExpireTimer = 0;
    this.guideHintTarget = null;
    if (Array.isArray(this.guideRingPool)) {
      for (const ring of this.guideRingPool) {
        ring.visible = false;
      }
    }
    if (wasActive && this.currentTool !== 'interact') {
      const tipEl = document.getElementById('tool-tip');
      const toolDef = TOOLS.find(t => t.id === this.currentTool);
      if (tipEl && toolDef) {
        tipEl.textContent = this._getDefaultToolTip(this.currentTool);
      }
    }
  }

  dropTool() {
    const wasHoldingTool = this.currentTool !== 'interact';
    this.lastPaintCell = null;
    this.strokeHistoryPushed = false;
    this._tapCandidate = null;
    this._cancelHoldDemolish();
    this.clearGuideHints?.();
    if (wasHoldingTool) {
      this.selectTool('interact');
    } else {
      document.body.classList.remove('tool-held');
      document.getElementById('btn-drop-tool')?.classList.add('hidden');
      this.refreshInteractControls();
    }
    if (wasHoldingTool && this.onboarding?.active) {
      this.onboarding.droppedOnce = true;
      if (this.onboarding.step === 'build_hints') {
        if (this.onboarding.buildCount >= 3) {
          this.finishOnboarding();
        } else {
          this._setOnboardingToast('🚃 放下工具后可点电车互动，再铺几段铁轨即完成引导');
        }
      }
    }
  }

  selectTool(toolId, opts = {}) {
    if (this.possessedVillager && toolId !== 'interact') {
      return false;
    }
    if (toolId !== 'interact') {
      this.hideVillagerPossessBubble();
    }
    if (toolId !== 'interact' && !isToolUnlocked(toolId, this.state)) {
      this.showToast('🔒', getUnlockHintText(toolId) || '暂未解锁该工具');
      return false;
    }
    const toggleSame = opts?.toggleSame !== false;
    if (toggleSame && toolId !== 'interact' && toolId === this.currentTool) {
      this.dropTool();
      return true;
    }
    if (!opts?.keepHints) {
      this.clearGuideHints?.();
    }
    this._tapCandidate = null;
    this._cancelHoldDemolish();
    if (toolId === 'nature' && opts?.variant && NATURE_VARIANTS.some(v => v.id === opts.variant)) {
      this.currentNatureVariant = opts.variant;
    }
    this.currentTool = toolId;
    const held = toolId !== 'interact';
    const toolDef = TOOLS.find(t => t.id === toolId) || TOOLS[0];
    document.body.classList.toggle('tool-held', held);
    document.getElementById('btn-drop-tool')?.classList.toggle('hidden', !held);
    document.querySelectorAll('#tool-list .tool-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tool === toolId);
    });
    const pBar = document.getElementById('palette-bar');
    if (pBar) {
      if (toolId === 'nature') {
        this.renderNatureVariantBar();
        pBar.classList.remove('hidden');
      } else if (toolDef.hasColor) {
        this.renderColorPaletteBar();
        pBar.classList.remove('hidden');
      } else {
        pBar.classList.add('hidden');
      }
    }
    const tipEl = document.getElementById('tool-tip');
    if (tipEl) {
      tipEl.textContent = this._getDefaultToolTip(toolId);
    }
    if (!held) {
      this.clearGuideHints?.();
    }

    this.refreshInteractControls();
    return true;
  }

  closeAllPopovers(exceptId = null) {
    const pairs = [
      ['atmo-popover', 'btn-atmo'],
      ['settings-popover', 'btn-settings'],
      ['train-panel', 'btn-train-chip'],
    ];
    for (const [popId, btnId] of pairs) {
      if (popId === exceptId) continue;
      document.getElementById(popId)?.classList.add('hidden');
      document.getElementById(btnId)?.classList.remove('active');
    }
  }

  openTrainPanel(show) {
    const panel = document.getElementById('train-panel');
    const chip = document.getElementById('btn-train-chip');
    if (!panel) return;
    const next = typeof show === 'boolean' ? show : panel.classList.contains('hidden');
    if (next) {
      this.closeAllPopovers('train-panel');
      panel.classList.remove('hidden');
      chip?.classList.add('active');
    } else {
      panel.classList.add('hidden');
      chip?.classList.remove('active');
    }
  }

  isInteractEffective() {
    return this.currentTool === 'interact' || this.spaceInteractHeld || this.roamMode || Boolean(this.possessedVillager);
  }

  _hideHoverUi() {
    this.hoverBox.visible = false;
    document.getElementById('hover-badge')?.classList.add('hidden');
  }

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
  }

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
  }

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
  }

  _hasOpenModal() {
    return ['modal-traveler', 'modal-album', 'modal-world', 'modal-postcard', 'modal-traveler-card', 'modal-finale']
      .some(id => {
        const el = document.getElementById(id);
        return Boolean(el && !el.classList.contains('hidden'));
      });
  }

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
  }

  async switchToRenderStyle(targetStyle) {
    if (!ENABLE_SPRITE_STACK) return;
    if (this._isSwitchingStyle) return;
    this._isSwitchingStyle = true;
    this._stopped = true;
    if (this.lastSavedTimer) clearTimeout(this.lastSavedTimer);
    this.syncPrefsToState(targetStyle);
    await this.state.saveUnifiedAsync();
    DesktopBridge.switchStyle(targetStyle);
  }

  toggleAutoCycle(forceVal) {
    const next = typeof forceVal === 'boolean' ? forceVal : !this.state.prefs.autoCycle;
    this.state.prefs.autoCycle = next;
    this.autoCycleElapsed = 0;
    syncCycleControlsUi(this.state.prefs);
    this.scheduleAutoSave();
    this.showToast('🔄', next ? `已开启自动轮转（每 ${this.state.prefs.autoCycleSec} 秒切换）` : '已暂停自动四季与日夜轮转');
  }

  refreshSkinSelect() {
    const sel = document.getElementById('train-skin-select');
    sel.innerHTML = '';
    for (const skin of TRAIN_SKINS) {
      const unlocked = this.state.unlockedSkins.has(skin.id);
      const opt = document.createElement('option');
      opt.value = skin.id;
      opt.disabled = !unlocked;
      opt.textContent = unlocked ? `🚃 ${skin.name}` : `🔒 ${skin.name}`;
      if (skin.id === this.currentSkin) opt.selected = true;
      sel.appendChild(opt);
    }
  }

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
      this.showToast('🧩', this.state.prefs.freeBuild ? '自由建造已开启：工具全解锁' : '已恢复心愿解锁节奏');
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
    document.getElementById('btn-world-menu')?.addEventListener('click', () => {
      this.closeAllPopovers();
      document.getElementById('modal-world')?.classList.remove('hidden');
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
      this.syncPrefsToState('3d');
      const json = JSON.stringify(this.state.serialize(), null, 2);
      DesktopBridge.exportJsonText(json, `shiooto-world-${Date.now()}.json`);
    });
    document.getElementById('input-import-json').addEventListener('change', e => {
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
            this.showToast('📥', '成功载入沙盘存档！');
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
  }

  updatePointerNDC(e) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  }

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
  }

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
  }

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
  }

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
  }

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
  }

  startCameraTween(toPos, toTarget, duration = 0.45) {
    this.camTween = {
      fromPos: this.camera.position.clone(),
      fromTarget: this.controls.target.clone(),
      toPos: toPos.clone(),
      toTarget: toTarget.clone(),
      age: 0,
      duration: Math.max(0.12, duration),
    };
  }

  resetDefaultCamera() {
    if (this.possessedVillager) this.exitPossessionMode(null, { skipTween: true });
    if (this.followCam) this.toggleFollowCam(false);
    if (this.roamMode) this.toggleRoamMode(false);
    this.startCameraTween(new THREE.Vector3(-23.8, 13.0, 33.0), new THREE.Vector3(0, -0.7, 0), 0.48);
    this.showToast('🔭', '已复位视角');
  }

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
  }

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
  }

  _cancelHoldDemolish() {
    const hadHold = Boolean(this._holdDemolish);
    this._holdDemolish = null;
    document.getElementById('hold-demolish-ring')?.classList.add('hidden');
    if (hadHold) {
      this.hoverBox.visible = false;
    }
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

  handleToyInteraction(ud, point) {
    const t = ud.interactType;
    if (t === 'train') {
      this.trainSys.bounceTrain(ud.trainId);
      const tr = this.trainSys.trains[ud.trainId];
      this.audio.playHorn(Boolean(tr?.skin?.isSteam));
      this.showToast('🚃', `${tr?.skin?.name || '小电车'}鸣笛出发！`);
      if (!this.onboarding?.active) {
        this._openedTrainFromCanvas = true;
        if (this._openedTrainTimer) clearTimeout(this._openedTrainTimer);
        this._openedTrainTimer = setTimeout(() => {
          this._openedTrainFromCanvas = false;
          this._openedTrainTimer = 0;
        }, 200);
        this.openTrainPanel(true);
      }
    } else if (t === 'switch') {
      const tile = this.state.getTile(ud.gx, ud.gz);
      if (tile && isSwitchTile(tile)) {
        tile.switchIdx = (tile.switchIdx + 1) % Math.max(1, maskToDirs(tile.trackMask).length - 1);
        this.rebuildAffectedRegion([[ud.gx, ud.gz]], [[ud.gx, ud.gz]]);
        this.audio.playSwitchClick();
        this.scheduleAutoSave();
        this.showToast('🔀', '咔哒！道岔已切换方向');
      }
    } else if (t === 'sakura') {
      const tr = this.dynamicRefs.trees.find(item => item.gx === ud.gx && item.gz === ud.gz);
      if (tr) tr.shakeTimer = 0.5;
      this.atmosphere.burstPetals(point.x, point.y + 0.15, point.z, 18);
      this.audio.playBuildPop('build');
    } else if (t === 'cat') {
      const cat = this.dynamicRefs.cats.find(c => c.gx === ud.gx && c.gz === ud.gz);
      if (cat) cat.bounceTimer = 0.4;
      this.audio.playMeow();
      this.showToast('🐈', '屋顶小橘猫：喵呜～');
    } else if (t === 'onsen') {
      for (let i = 0; i < 6; i++) {
        this.atmosphere.spawnSteam(point.x, point.y + 0.1, point.z, 1.35);
      }
      this.audio.playBuildPop('build');
      this.showToast('♨️', '露天汤泉飘起了暖雾～');
    } else if (t === 'crossing') {
      this.audio.playCrossingBell();
    } else if (t === 'traveler') {
      if (ud.wishId) {
        this.openTravelerModal(ud.wishId);
      }
    } else if (t === 'festival_stall') {
      this.trainSys?.summonNearestFestivalVillagerToStall?.(ud.gx, ud.gz, this.state);
      this.audio.playBuildPop('build');
      this.showToast('🏮', '摊位飘香，游客凑过来逛啦！');
    } else if (t === 'harbor_market') {
      this.trainSys?.summonNearestVillagerToCell?.(ud.gx, ud.gz, this.state, ['🐟', '⚓', '🌊']);
      this.sceneEffects?.scatterHarborGulls?.(point.x, point.z, this.audio);
      this.audio.playBuildPop('build');
      this.showToast('🐟', '渔港早市热闹起来，海鸥扑棱棱飞起！');
    } else if (t === 'snow_onsen') {
      this.sceneEffects?.burstOnsenSteam?.(point.x, point.y + 0.12, point.z, 14);
      this.atmosphere.spawnSteam(point.x, point.y + 0.1, point.z, 1.35);
      this.trainSys?.summonNearestVillagerToCell?.(ud.gx, ud.gz, this.state, ['♨️', '❄️', '🍵']);
      this.audio.playWaterDrop(0.85);
      this.showToast('♨️', '温热汤烟袅袅升起，游客围向汤池～');
    } else if (t === 'starlight_cape') {
      const timeMode = this.atmosphere?.timeMode || 'day';
      const bursted = this.sceneEffects?.burstCapeFireflies?.(point.x, point.y + 0.12, point.z, this.audio, timeMode);
      if (bursted) {
        this.showToast('✨', '海岬萤火随风旋舞起来～');
      } else {
        this.audio.playBuildPop('build');
        this.showToast('✨', '黄昏或夜晚再来海岬，就能唤醒萤火与星芒哦');
      }
    } else if (t === 'sakura_approach') {
      this.sceneEffects?.burstApproachPetals?.(point.x, point.y + 0.3, point.z);
      this.audio.playBuildPop('build');
      this.showToast('🌸', '一阵微风拂过落樱参道～');
    } else if (t === 'villager') {
      if (ud.villager && !this.possessedVillager) {
        this.showVillagerPossessBubble(ud.villager);
      }
    }
  }

  _launchManualFireworkAtPointer(e, hitPoint = null) {
    const timeMode = this.atmosphere?.timeMode || 'day';
    if ((this.activeScenes?.get('summer_festival')?.length || 0) === 0) return false;
    if (timeMode !== 'sunset' && timeMode !== 'night') return false;

    let wx = null;
    let wz = null;
    if (hitPoint) {
      const { gx, gz } = worldToGrid(hitPoint.x, hitPoint.z);
      const tile = isInsideBottle(gx, gz) ? this.state.getTile(gx, gz) : null;
      if (tile && tile.level === 0) {
        wx = hitPoint.x;
        wz = hitPoint.z;
      } else {
        const sea = findNearestSeaWorldPos(this.state, null, { wx: hitPoint.x, wz: hitPoint.z });
        wx = sea.wx;
        wz = sea.wz;
      }
    } else {
      this.updatePointerNDC(e);
      this.raycaster.setFromCamera(this.pointerNDC, this.camera);
      const ray = this.raycaster.ray;
      let tx = 0;
      let tz = 0;
      if (ray.direction.y < -0.02) {
        const t = (WATER_Y - ray.origin.y) / ray.direction.y;
        tx = ray.origin.x + ray.direction.x * t;
        tz = ray.origin.z + ray.direction.z * t;
      } else {
        const hLen = Math.hypot(ray.direction.x, ray.direction.z);
        if (hLen > 1e-4) {
          tx = ray.origin.x + (ray.direction.x / hLen) * 6.0;
          tz = ray.origin.z + (ray.direction.z / hLen) * 6.0;
        }
      }
      const r = Math.hypot(tx, tz);
      const maxR = Math.max(1, BOTTLE_RADIUS - 0.7);
      if (r > maxR) {
        tx = (tx / r) * maxR;
        tz = (tz / r) * maxR;
      }
      const sea = findNearestSeaWorldPos(this.state, null, { wx: tx, wz: tz });
      wx = sea.wx;
      wz = sea.wz;
    }
    return Boolean(
      this.sceneEffects?.launchManualFirework?.(wx, wz, timeMode, this.audio, performance.now() / 1000)
    );
  }

  /**
   * 拖拽画线时自动对快速跨格做曼哈顿一步步插值，确保铁轨/道路连贯不断裂
   */
  applyToolStrokeTo(gx, gz) {
    if (!this.lastPaintCell) {
      this.applyToolAtCell(gx, gz, this.drawModeAction, true);
      return;
    }
    let cx = this.lastPaintCell.gx;
    let cz = this.lastPaintCell.gz;
    if (cx === gx && cz === gz) return;

    // 只允许 drag-paint 的工具：terrain, track, road, nature, erase
    const dragAllowed = ['terrain', 'track', 'road', 'nature', 'erase'].includes(this.currentTool);
    if (!dragAllowed) return;

    let steps = 0;
    while ((cx !== gx || cz !== gz) && steps < 20) {
      steps++;
      if (Math.abs(gx - cx) >= Math.abs(gz - cz)) {
        cx += Math.sign(gx - cx);
      } else {
        cz += Math.sign(gz - cz);
      }
      this.applyToolAtCell(cx, cz, this.drawModeAction, false);
    }
  }

  ensureStrokeHistory() {
    if (!this.strokeHistoryPushed) {
      this.state.pushHistory();
      this.strokeHistoryPushed = true;
    }
  }

  applyToolAtCell(gx, gz, mode, isSingleClick) {
    if (this.isInteractEffective() || this.possessedVillager) return;
    if (this.growJob) this.finishGrowThemedTown(false);
    if (!isInsideBottle(gx, gz)) return;
    const tile = this.state.getTile(gx, gz);
    if (!tile) return;
    const prevLevel = tile.level;

    const prevCell = this.lastPaintCell;
    const isSameCell = prevCell && prevCell.gx === gx && prevCell.gz === gz;
    if (!isSingleClick && isSameCell) return;

    const touched = [];
    const animCells = [];
    let changed = false;
    let soundKind = 'build';

    // 右键或橡皮擦模式（自上而下逐层拆除：建筑 -> 植物 -> 小路 -> 铁轨 -> 地形）
    if (mode === 'erase' || this.currentTool === 'erase') {
      soundKind = 'erase';
      if (tile.building) {
        this.ensureStrokeHistory();
        tile.building = null;
        changed = true;
      } else if (tile.nature) {
        this.ensureStrokeHistory();
        tile.nature = null;
        changed = true;
      } else if (tile.road) {
        this.ensureStrokeHistory();
        tile.road = false;
        changed = true;
      } else if (tile.trackMask > 0) {
        this.ensureStrokeHistory();
        touched.push(...this.state.removeTrackAt(gx, gz));
        // 保护东西两处穿球入口门环自身向外连接位
        if (gx === PORTAL_WEST.gx && gz === PORTAL_WEST.gz) tile.trackMask |= DIR_W;
        if (gx === PORTAL_EAST.gx && gz === PORTAL_EAST.gz) tile.trackMask |= DIR_E;
        changed = true;
      } else if (tile.level > 0 && (mode === 'erase' || this.currentTool === 'terrain' || this.currentTool === 'erase')) {
        this.ensureStrokeHistory();
        tile.level--;
        if (tile.level === 0) {
          tile.building = null;
          tile.nature = null;
        } else if (tile.level < 2 && tile.trackMask > 0) {
          tile.nature = null;
          if (tile.building && tile.building.type !== 'station') {
            tile.building = null;
          }
        }
        changed = true;
      }
      if (changed) {
        touched.push([gx, gz]);
        animCells.push([gx, gz]);
      }
    } else if (this.currentTool === 'terrain') {
      this.ensureStrokeHistory();
      if (isSingleClick) {
        // 点击：在 0->1->2->3 间抬升；若已到 3 顶部且再点击则保持或需右键降
        if (tile.level < 3) {
          tile.level++;
          changed = true;
        }
      } else {
        // 拖拽默认把海面抬成海岛平地，防止误拖拽全飙到 3 级山峰
        if (tile.level === 0) {
          tile.level = 1;
          changed = true;
        }
      }
      if (changed) {
        touched.push([gx, gz]);
        animCells.push([gx, gz]);
      }
    } else if (this.currentTool === 'track') {
      if (prevCell && Math.abs(prevCell.gx - gx) + Math.abs(prevCell.gz - gz) === 1) {
        this.ensureStrokeHistory();
        if (this.state.connectTrack(prevCell.gx, prevCell.gz, gx, gz)) {
          touched.push([prevCell.gx, prevCell.gz], [gx, gz]);
          animCells.push([gx, gz]);
          changed = true;
        }
      } else if (isSingleClick) {
        this.ensureStrokeHistory();
        const res = this.state.placeTrackAuto(gx, gz);
        if (res.length > 0) {
          touched.push(...res);
          animCells.push([gx, gz]);
          changed = true;
        }
      }
    } else if (this.currentTool === 'road') {
      if (!tile.road) {
        this.ensureStrokeHistory();
        tile.road = true;
        if (tile.building) tile.building = null;
        if (tile.nature) tile.nature = null;
        touched.push([gx, gz]);
        animCells.push([gx, gz]);
        changed = true;
      }
    } else if (['station', 'house', 'onsen', 'shrine', 'lighthouse'].includes(this.currentTool)) {
      this.ensureStrokeHistory();
      // 若在海面直接点击放建筑，温柔自动帮他先浮出一块岛屿地面！零挫败！
      if (tile.level === 0) tile.level = 1;
      tile.nature = null;
      // Lv.2+ 山体支持在隧道上方立体叠建（车站需建在轨面旁，其余建筑直接叠建山顶）
      if (tile.trackMask > 0 && (this.currentTool === 'station' || tile.level < 2)) {
        touched.push(...this.state.removeTrackAt(gx, gz));
      }
      tile.road = false;

      if (this.currentTool === 'house' && tile.building?.type === 'house') {
        // 再次点击町屋：叠高 2 层 ↔ 变1层 & 切小店样式！
        if ((tile.building.floors || 1) === 1) {
          tile.building.floors = 2;
        } else {
          tile.building.floors = 1;
          tile.building.variant = (tile.building.variant + 1) % 3;
        }
        tile.building.color = this.currentColor;
      } else {
        tile.building = {
          type: this.currentTool,
          color: this.currentColor,
          floors: 1,
          variant: (gx + gz) % 3,
        };
      }
      touched.push([gx, gz]);
      animCells.push([gx, gz]);
      changed = true;
    } else if (this.currentTool === 'nature') {
      const variant = this.currentNatureVariant || 'sakura';
      const canShareTunnel = tile.level >= 2 || tile.trackMask === 0;
      const alreadySame =
        tile.level >= 1 &&
        !tile.building &&
        !tile.road &&
        canShareTunnel &&
        tile.nature?.type === variant;
      if (!alreadySame) {
        this.ensureStrokeHistory();
        if (tile.level === 0) tile.level = 1;
        if (tile.trackMask > 0 && tile.level < 2) {
          touched.push(...this.state.removeTrackAt(gx, gz));
        }
        tile.building = null;
        tile.road = false;
        tile.nature = { type: variant, seed: gx * 37 + gz * 19 };
        touched.push([gx, gz]);
        animCells.push([gx, gz]);
        changed = true;
      }
    }

    this.lastPaintCell = { gx, gz };

    if (changed) {
      this._lastBuildCell = { gx, gz };
      const { wx, wz } = gridToWorld(gx, gz);
      const topY = tile.level === 0 ? WATER_Y : tile.level * LEVEL_H;
      this.atmosphere.burstDust(wx, topY, wz);
      if (prevLevel === 0 || tile.level === 0) {
        this.waterSys?.addDropWorld(wx, wz, 0.036, 0.22);
      }
      this.audio.playBuildPop(soundKind);
      const sceneDiff = this.refreshActiveScenes(false, true, true);
      const mergedCoords = sceneDiff?.dirtyCells?.length
        ? [...touched, ...sceneDiff.dirtyCells]
        : touched;
      this.rebuildAffectedRegion(mergedCoords, animCells);
      this.trainSys.revalidateAllTrains(this.state);
      this._rebuildCrittersSafely();
      this.syncDiscoveryAndWishes(false);
      if (this.onboarding?.active && mode !== 'erase' && this.currentTool !== 'erase') {
        this.advanceOnboardingOnBuild(gx, gz);
      }
      this.scheduleAutoSave();
    }
  }

  performUndo() {
    if (this.possessedVillager) return;
    if (this.state.undo()) {
      this._lastBuildCell = null;
      this.refreshActiveScenes(false, true, true);
      this.rebuildAllTiles();
      this.trainSys.revalidateAllTrains(this.state);
      this._rebuildCrittersSafely();
      this.syncDiscoveryAndWishes(true);
      this.audio.playBuildPop('erase');
      this.scheduleAutoSave();
      this.showToast('↩️', '已撤销上一步搭建');
    }
  }

  performRedo() {
    if (this.possessedVillager) return;
    if (this.state.redo()) {
      this._lastBuildCell = null;
      this.refreshActiveScenes(false, true, true);
      this.rebuildAllTiles();
      this.trainSys.revalidateAllTrains(this.state);
      this._rebuildCrittersSafely();
      this.syncDiscoveryAndWishes(true);
      this.audio.playBuildPop('build');
      this.scheduleAutoSave();
      this.showToast('↪️', '已重做搭建');
    }
  }

  _rebuildCrittersSafely() {
    if (this.possessedVillager) {
      this.exitPossessionMode('布局变化，已回到俯瞰视角');
    }
    this.hideVillagerPossessBubble();
    this.trainSys.rebuildCritters(this.state, this.sceneContext || null);
  }

  triggerHorn() {
    const tr = this.trainSys.getActiveTrain();
    if (tr) {
      tr.bounceTimer = 0.3;
      this.audio.playHorn(Boolean(tr.skin?.isSteam));
    } else {
      this.audio.playHorn(false);
    }
  }

  toggleFollowCam(forceState) {
    const next = typeof forceState === 'boolean' ? forceState : !this.followCam;
    if (next) this.dismissQuickControlsCard(false);
    if (next && !this.trainSys.getActiveTrain()?.active) {
      if (this.possessedVillager) {
        this.exitPossessionMode();
      }
      this.showToast('🛤️', '先铺一段铁轨放上小电车再跟车巡游吧！');
      return;
    }
    if (next && this.possessedVillager) {
      this.exitPossessionMode(null, { skipTween: true });
    }
    if (next && this.roamMode) {
      this.toggleRoamMode(false);
    }
    if (next && !this.followCam) {
      this.savedCameraPos.copy(this.camera.position);
      this.savedCameraTarget.copy(this.controls.target);
    } else if (!next && this.followCam) {
      this.camera.position.copy(this.savedCameraPos);
      this.controls.target.copy(this.savedCameraTarget);
    }
    this.followCam = next;
    this.controls.enabled = !next;
    if (next) {
      this.camera.near = 0.05;
      this.camera.updateProjectionMatrix();
      const tr = this.trainSys.getActiveTrain();
      this.tunnelCamBlend = this._sampleTunnelFactor(tr);
      this._lastBannerInTunnel = this.tunnelCamBlend > 0.55;
      this.audio.setTunnelMuffle(this._lastBannerInTunnel ? 1 : 0);
      const lbl = document.getElementById('follow-banner-text');
      if (lbl) {
        lbl.textContent = this._lastBannerInTunnel
          ? '🚇 正在穿越山腹红砖隧道…'
          : (this.followCabView ? '🚂 驾驶室车头第一视角' : '🎥 正在随小电车巡游');
      }
      if (tr?.active && tr.phase !== 'wait') this._snapFollowCamera(tr);
    } else {
      this.tunnelCamBlend = 0;
      this._lastBannerInTunnel = false;
      this.audio.setTunnelMuffle(0);
      if (this.tunnelLight) {
        this.tunnelLight.intensity = 0;
        this.tunnelLight.visible = false;
      }
      this.camera.near = 0.1;
      this.onWindowResize();
    }
    document.getElementById('follow-banner').classList.toggle('hidden', !next);
    document.getElementById('btn-follow').classList.toggle('active', next);
    syncTopBannerBodyClass();
    if (!next) {
      this.atmosphere.setShadowFocus(0, 0, 10.2);
      this.requestShadowRefresh();
      this.startCameraTween(this.savedCameraPos, this.savedCameraTarget, 0.42);
    } else {
      this.requestShadowRefresh();
    }
  }

  collectRoamSpots() {
    const spots = [];
    for (let gz = 0; gz < GRID_SIZE; gz++) {
      for (let gx = 0; gx < GRID_SIZE; gx++) {
        if (!isInsideBottle(gx, gz)) continue;
        const tile = this.state.getTile(gx, gz);
        if (!tile) continue;
        const { wx, wz } = gridToWorld(gx, gz);
        const y = tile.level * LEVEL_H;
        if (tile.building?.type === 'station') {
          spots.push({ priority: 1, label: '站台月台', gx, gz, wx, wz, y });
        } else if (tile.trackMask > 0 && tile.road) {
          spots.push({ priority: 2, label: '电车道口', gx, gz, wx, wz, y });
        } else if (tile.building?.type === 'onsen') {
          spots.push({ priority: 3, label: '海风温泉', gx, gz, wx, wz, y });
        } else if (tile.building?.type === 'lighthouse') {
          spots.push({ priority: 3, label: '守望灯塔', gx, gz, wx, wz, y });
        } else if (tile.building?.type === 'shrine') {
          spots.push({ priority: 3, label: '林间神社', gx, gz, wx, wz, y });
        }
      }
    }
    spots.sort((a, b) => a.priority - b.priority);
    if (spots.length === 0) {
      const { wx, wz } = gridToWorld(6, 6);
      spots.push({ priority: 9, label: '海岛中心', gx: 6, gz: 6, wx, wz, y: LEVEL_H });
    }
    return spots;
  }

  toggleRoamMode(forceState) {
    const next = typeof forceState === 'boolean' ? forceState : !this.roamMode;
    if (next === this.roamMode) return;
    if (next) {
      this.dismissQuickControlsCard(false);
      if (this.possessedVillager) {
        this.exitPossessionMode(null, { skipTween: true });
      }
      if (this.followCam) this.toggleFollowCam(false);
      this.savedCameraPos.copy(this.camera.position);
      this.savedCameraTarget.copy(this.controls.target);
      this.roamMode = true;
      this.controls.enabled = true;
      this.controls.minDistance = 1.2;
      this.controls.maxDistance = 12.0;
      this.roamSpots = this.collectRoamSpots();
      this.jumpToNextRoamSpot(true);
    } else {
      this.roamMode = false;
      this.roamKeys.clear();
      this.controls.minDistance = 9.0;
      this.controls.maxDistance = 88.0;
      this.atmosphere.setShadowFocus(0, 0, 10.2);
      this.requestShadowRefresh();
      this.startCameraTween(this.savedCameraPos, this.savedCameraTarget, 0.45);
    }
    document.getElementById('roam-banner')?.classList.toggle('hidden', !this.roamMode);
    document.getElementById('btn-roam')?.classList.toggle('active', this.roamMode);
    syncTopBannerBodyClass();
    this.refreshInteractControls();
  }

  jumpToNextRoamSpot(isFirst = false) {
    if (!this.roamSpots || this.roamSpots.length === 0) {
      this.roamSpots = this.collectRoamSpots();
    }
    if (isFirst) {
      this.roamSpotIdx = 0;
    } else {
      this.roamSpotIdx = (this.roamSpotIdx + 1) % this.roamSpots.length;
    }
    const spot = this.roamSpots[this.roamSpotIdx];
    const targetY = Math.max(0.2, Math.min(5.5, spot.y + 0.55));
    const toTarget = new THREE.Vector3(spot.wx, targetY, spot.wz);

    // 将镜头置于略向南偏西的站台/街道视线高度，限制在玻璃球内部 radius <= 9.4
    const offsetX = spot.wx >= 0 ? -2.2 : 2.2;
    const offsetZ = spot.wz >= 0 ? -1.8 : 2.1;
    let cx = spot.wx + offsetX;
    let cz = spot.wz + offsetZ;
    const r = Math.hypot(cx, cz);
    if (r > 9.4) {
      const s = 9.4 / r;
      cx *= s;
      cz *= s;
    }
    const cy = Math.max(0.95, Math.min(6.8, spot.y + 1.45));
    this.startCameraTween(new THREE.Vector3(cx, cy, cz), toTarget, 0.45);
    this.atmosphere.setShadowFocus(spot.wx, spot.wz, 5.0);
    this.requestShadowRefresh();

    const lbl = document.getElementById('roam-banner-text');
    if (lbl) {
      lbl.textContent = `🕊️ 自由漫游 · ${spot.label}（WASD/方向键移动 · E/R 升降 · 拖拽环视）`;
    }
  }

  updateRoamCamera(dt) {
    if (this.roamKeys.size > 0) {
      const fwd = new THREE.Vector3();
      this.camera.getWorldDirection(fwd);
      fwd.y = 0;
      if (fwd.lengthSq() > 1e-6) fwd.normalize();
      else fwd.set(0, 0, -1);
      const right = new THREE.Vector3(-fwd.z, 0, fwd.x).normalize();

      const move = new THREE.Vector3();
      if (this.roamKeys.has('KeyW') || this.roamKeys.has('ArrowUp')) move.add(fwd);
      if (this.roamKeys.has('KeyS') || this.roamKeys.has('ArrowDown')) move.sub(fwd);
      if (this.roamKeys.has('KeyD') || this.roamKeys.has('ArrowRight')) move.add(right);
      if (this.roamKeys.has('KeyA') || this.roamKeys.has('ArrowLeft')) move.sub(right);
      if (this.roamKeys.has('KeyE')) move.y += 0.75;
      if (this.roamKeys.has('KeyR')) move.y -= 0.75;

      if (move.lengthSq() > 0) {
        move.normalize().multiplyScalar(4.2 * dt);
        this.camera.position.add(move);
        this.controls.target.add(move);

        const camR = Math.hypot(this.camera.position.x, this.camera.position.z);
        if (camR > 9.6) {
          const s = 9.6 / camR;
          this.camera.position.x *= s;
          this.camera.position.z *= s;
        }
        this.camera.position.y = Math.max(0.95, Math.min(7.2, this.camera.position.y));

        const tgtR = Math.hypot(this.controls.target.x, this.controls.target.z);
        if (tgtR > 9.2) {
          const s = 9.2 / tgtR;
          this.controls.target.x *= s;
          this.controls.target.z *= s;
        }
        this.controls.target.y = Math.max(0.2, Math.min(5.5, this.controls.target.y));
      }
    }
    this.controls.update();
  }

  hideVillagerPossessBubble() {
    this._pendingPossessVillager = null;
    document.getElementById('villager-possess-bubble')?.classList.add('hidden');
  }

  showVillagerPossessBubble(villager) {
    if (!villager || this.possessedVillager) {
      this.hideVillagerPossessBubble();
      return;
    }
    this._pendingPossessVillager = villager;
    this._updateVillagerPossessBubblePosition(true);
  }

  _updateVillagerPossessBubblePosition(forceShow = false) {
    const v = this._pendingPossessVillager;
    const bubble = document.getElementById('villager-possess-bubble');
    if (!v || !bubble || this.possessedVillager || !this.trainSys?.villagers?.includes(v)) {
      if (this._pendingPossessVillager || (bubble && !bubble.classList.contains('hidden'))) {
        this.hideVillagerPossessBubble();
      }
      return;
    }
    if (isIntroScreenOpen() || document.body.classList.contains('ui-hidden') || document.body.classList.contains('compact-mode')) {
      bubble.classList.add('hidden');
      return;
    }
    const vx = v.px ?? v.rawX ?? v.cx ?? 0;
    const vy = (v.py ?? v.baseY ?? 0) + 0.34 * (v.scaleY || 0.84);
    const vz = v.pz ?? v.rawZ ?? v.cz ?? 0;
    const tmp = this._possessBubbleVec || (this._possessBubbleVec = new THREE.Vector3());
    const camDir = this._possessBubbleDir || (this._possessBubbleDir = new THREE.Vector3());
    tmp.set(vx, vy, vz);
    this.camera.getWorldDirection(camDir);
    if (
      (tmp.x - this.camera.position.x) * camDir.x +
      (tmp.y - this.camera.position.y) * camDir.y +
      (tmp.z - this.camera.position.z) * camDir.z <= 0.05
    ) {
      bubble.classList.add('hidden');
      return;
    }
    this.camera.updateMatrixWorld();
    tmp.project(this.camera);
    if (tmp.z < -1 || tmp.z > 1) {
      bubble.classList.add('hidden');
      return;
    }
    const sx = (tmp.x * 0.5 + 0.5) * window.innerWidth;
    const sy = (-tmp.y * 0.5 + 0.5) * window.innerHeight;
    if (sx < 40 || sx > window.innerWidth - 40 || sy < 44 || sy > window.innerHeight - 60) {
      bubble.classList.add('hidden');
      return;
    }
    bubble.style.left = `${sx.toFixed(1)}px`;
    bubble.style.top = `${sy.toFixed(1)}px`;
    if (forceShow || bubble.classList.contains('hidden')) {
      bubble.classList.remove('hidden');
    }
  }

  enterPossessionMode(villager) {
    if (!villager || !this.trainSys?.villagers?.includes(villager)) return false;
    this.hideVillagerPossessBubble();
    this.dismissQuickControlsCard(false);
    this.closeAllPopovers();
    this._cancelHoldDemolish();
    this.releaseSpaceInteract();

    const wasSubMode = this.followCam || this.roamMode;
    const wasAlreadyPossessing = Boolean(this.possessedVillager);
    if (this.followCam) this.toggleFollowCam(false);
    if (this.roamMode) this.toggleRoamMode(false);
    this.camTween = null;

    if (!wasSubMode && !wasAlreadyPossessing) {
      this.savedCameraPos.copy(this.camera.position);
      this.savedCameraTarget.copy(this.controls.target);
    }
    if (!wasAlreadyPossessing) {
      this._savedPossessNear = this.camera.near;
    }

    const ok = this.trainSys.setPossessedVillager(villager, this.state, this.activeScenes || null);
    if (!ok) return false;

    this.possessedVillager = villager;
    this.camera.near = 0.04;
    if (!wasAlreadyPossessing) {
      this.camera.fov = 50;
    }
    this.camera.updateProjectionMatrix();
    this.controls.enabled = false;
    this._possessLookYaw = 0;
    this._possessLookPitch = 0;
    this._possessLookIdleSec = 0;
    this._possessLookDragging = false;
    this._possessLookDrag = null;
    this._possessPinchDist = null;
    this._possessBannerPhotoPrompt = null;
    this._possessBannerTextCache = '';

    document.body.classList.add('possessing-mode');
    document.getElementById('possess-banner')?.classList.remove('hidden');
    document.getElementById('traveler-bubbles')?.classList.add('hidden');
    syncTopBannerBodyClass();
    this.refreshInteractControls();

    const tipEl = document.getElementById('tool-tip');
    if (tipEl) {
      tipEl.textContent = '👀 第一人称跟随 · 拖动环视 · 滚轮/双指调焦 · Esc 退出';
    }

    const pose = this.trainSys.getPossessedPose();
    if (pose) {
      this._syncPossessBannerUi(pose);
    }
    this.updatePossessedCamera(0, true);
    this.requestShadowRefresh();
    return true;
  }

  exitPossessionMode(reasonToast = null, opts = {}) {
    if (!this.possessedVillager) return;
    this.trainSys?.clearPossessedVillager?.();
    this.possessedVillager = null;
    this._possessLookYaw = 0;
    this._possessLookPitch = 0;
    this._possessLookIdleSec = 0;
    this._possessLookDragging = false;
    this._possessLookDrag = null;
    this._possessPinchDist = null;
    this._possessBannerPhotoPrompt = null;
    this._possessBannerTextCache = '';
    this.tunnelCamBlend = 0;
    this._lastBannerInTunnel = false;
    this.audio?.setTunnelMuffle?.(0);
    if (this.tunnelLight) {
      this.tunnelLight.intensity = 0;
      this.tunnelLight.visible = false;
    }

    this.camera.near = this._savedPossessNear ?? 0.1;
    this._savedPossessNear = null;
    this.onWindowResize();

    document.body.classList.remove('possessing-mode');
    document.getElementById('possess-banner')?.classList.add('hidden');
    document.getElementById('btn-possess-photo')?.classList.remove('photo-prompt');
    const viewBtn = document.getElementById('btn-possess-view');
    if (viewBtn) {
      viewBtn.classList.add('hidden');
      viewBtn.classList.remove('active');
      viewBtn.textContent = '🚂 车外视角';
    }
    const alightBtn = document.getElementById('btn-possess-alight');
    if (alightBtn) {
      alightBtn.classList.add('hidden');
      alightBtn.classList.remove('alight-scheduled', 'alight-stay');
      alightBtn.textContent = '🚉 下一站下车';
    }
    const txtEl = document.getElementById('possess-banner-text');
    if (txtEl) txtEl.textContent = '🚶 正在跟随 · 一位游客';
    document.getElementById('traveler-bubbles')?.classList.remove('hidden');
    syncTopBannerBodyClass();

    const tipEl = document.getElementById('tool-tip');
    if (tipEl) {
      tipEl.textContent = this._getDefaultToolTip(this.currentTool);
    }

    this.controls.enabled = true;
    this.refreshInteractControls();
    this.atmosphere.setShadowFocus(0, 0, 10.2);
    this.requestShadowRefresh();

    if (opts?.skipTween) {
      this.camera.position.copy(this.savedCameraPos);
      this.controls.target.copy(this.savedCameraTarget);
      this.camTween = null;
    } else {
      this.startCameraTween(this.savedCameraPos, this.savedCameraTarget, 0.48);
    }

    if (reasonToast) {
      this.showToast('👀', reasonToast);
    }
  }

  switchPossessedVillager() {
    if (!this.possessedVillager || !this.trainSys?.villagers) return false;
    const nextV = pickNextPossessionVillager(this.trainSys.villagers, this.possessedVillager);
    if (!nextV) {
      this.showToast('👀', '附近暂时没有其他可切换的游客哦');
      return false;
    }
    const ok = this.trainSys.setPossessedVillager(nextV, this.state, this.activeScenes || null);
    if (!ok) return false;
    this.possessedVillager = nextV;
    this._possessLookYaw = 0;
    this._possessLookPitch = 0;
    this._possessLookIdleSec = 0;
    this._possessLookDragging = false;
    this._possessLookDrag = null;
    this._possessBannerPhotoPrompt = null;
    this._possessBannerTextCache = '';
    this.tunnelCamBlend = 0;
    this._lastBannerInTunnel = false;
    this.audio?.setTunnelMuffle?.(0);
    if (this.tunnelLight) {
      this.tunnelLight.intensity = 0;
      this.tunnelLight.visible = false;
    }
    const pose = this.trainSys.getPossessedPose();
    if (pose) {
      this._syncPossessBannerUi(pose);
    }
    this.updatePossessedCamera(0, true);
    this.showToast('🔄', '已切换跟随另一位游客');
    return true;
  }

  _syncPossessBannerUi(pose) {
    if (!pose) return;
    const textEl = document.getElementById('possess-banner-text');
    const photoBtn = document.getElementById('btn-possess-photo');
    const viewBtn = document.getElementById('btn-possess-view');
    const alightBtn = document.getElementById('btn-possess-alight');

    const isRiding = pose.phase === 'ride';
    const isPhoto = pose.phase === 'walk' && pose.action === 'photo';
    let nextText = '🚶 正在跟随 · 一位游客';
    if (isRiding) {
      if (this.tunnelCamBlend > 0.55) {
        nextText = '🚇 正在穿越山腹红砖隧道…';
      } else {
        nextText = pose.rideViewMode === 'exterior'
          ? '🚃 正在乘车巡游（车外）'
          : '🚃 正在乘车巡游（车内）';
      }
    } else if (pose.phase === 'waitStation') {
      nextText = '🚉 正在站台候车…';
    } else if (pose.phase === 'alight') {
      nextText = '🚉 正在下车…';
    } else if (isPhoto) {
      nextText = '📷 TA 在拍照，你也来一张？';
    } else if (pose.yieldAtCrossing) {
      nextText = '道口栏杆已放下，正在等电车…';
    }

    if (textEl && this._possessBannerTextCache !== nextText) {
      this._possessBannerTextCache = nextText;
      textEl.textContent = nextText;
    }
    if (photoBtn && this._possessBannerPhotoPrompt !== isPhoto) {
      this._possessBannerPhotoPrompt = isPhoto;
      photoBtn.classList.toggle('photo-prompt', isPhoto);
    }
    if (viewBtn) {
      viewBtn.classList.toggle('hidden', !isRiding);
      if (isRiding) {
        const isExt = pose.rideViewMode === 'exterior';
        const vLabel = isExt ? '🪟 车厢视角' : '🚂 车外视角';
        if (viewBtn.textContent !== vLabel) viewBtn.textContent = vLabel;
        viewBtn.classList.toggle('active', isExt);
      }
    }
    if (alightBtn) {
      alightBtn.classList.toggle('hidden', !isRiding);
      if (isRiding) {
        const intent = pose.alightIntent || 'auto';
        const aLabel = intent === 'next'
          ? '✅ 将在下一站下车'
          : (intent === 'stay' ? '🔁 继续坐车' : '🚉 下一站下车');
        if (alightBtn.textContent !== aLabel) alightBtn.textContent = aLabel;
        alightBtn.classList.toggle('alight-scheduled', intent === 'next');
        alightBtn.classList.toggle('alight-stay', intent === 'stay');
      }
    }
  }

  _syncPossessTunnelFx(tr, dt, snap = false) {
    if (tr && tr.active && tr.phase !== 'wait') {
      const targetTunnel = this._sampleTunnelFactor(tr);
      const blendRate = targetTunnel > this.tunnelCamBlend ? 7.5 : 4.2;
      this.tunnelCamBlend = snap
        ? targetTunnel
        : this.tunnelCamBlend + (targetTunnel - this.tunnelCamBlend) * Math.min(1, dt * blendRate);

      const clampedX = Math.max(-9.2, Math.min(9.2, tr.headPos.x));
      const fwdX = Math.sin(tr.headYaw);
      const fwdZ = Math.cos(tr.headYaw);
      if (this.tunnelLight) {
        this.tunnelLight.position.set(clampedX + fwdX * 0.65, tr.headPos.y + 0.34, tr.headPos.z + fwdZ * 0.65);
        const tInt = this.tunnelCamBlend * 2.4;
        this.tunnelLight.intensity = tInt;
        this.tunnelLight.visible = tInt > 0.03;
      }
      const inTunnelNow = this.tunnelCamBlend > 0.55;
      if (inTunnelNow !== this._lastBannerInTunnel) {
        this._lastBannerInTunnel = inTunnelNow;
        this.audio?.setTunnelMuffle?.(inTunnelNow ? 1 : 0);
      }
    } else {
      this.tunnelCamBlend = snap ? 0 : Math.max(0, this.tunnelCamBlend - dt * 5.0);
      if (this.tunnelLight) {
        const tInt = this.tunnelCamBlend * 2.4;
        this.tunnelLight.intensity = tInt;
        this.tunnelLight.visible = tInt > 0.03;
      }
      if (this._lastBannerInTunnel && this.tunnelCamBlend <= 0.25) {
        this._lastBannerInTunnel = false;
        this.audio?.setTunnelMuffle?.(0);
      }
    }
  }

  updatePossessedCamera(dt, snap = false) {
    if (!this.possessedVillager) return;
    const pose = this.trainSys?.getPossessedPose?.();
    if (!pose || !this.trainSys?.villagers?.includes(this.possessedVillager)) {
      const reason = this.trainSys?.consumePossessInvalidReason?.() || '布局变化，已回到俯瞰视角';
      this.exitPossessionMode(reason);
      return;
    }

    if (!this._possessLookDragging && !snap) {
      this._possessLookIdleSec += dt;
      const nextLook = stepPossessLookReturn(
        this._possessLookYaw,
        this._possessLookPitch,
        this._possessLookIdleSec,
        dt
      );
      this._possessLookYaw = nextLook.yaw;
      this._possessLookPitch = nextLook.pitch;
    }

    const desiredNear = (pose.phase === 'ride' && pose.rideViewMode === 'cabin') ? 0.025 : 0.04;
    if (Math.abs(this.camera.near - desiredNear) > 1e-5) {
      this.camera.near = desiredNear;
      this.camera.updateProjectionMatrix();
    }

    if (pose.phase === 'ride' && pose.rideViewMode === 'cabin' && pose.carPos) {
      this._syncPossessTunnelFx(pose.rideTrain, dt, snap);
      const cab = computeCabinCameraPose(
        pose.carPos,
        pose.travelYaw,
        this._possessLookYaw,
        this._possessLookPitch
      );
      this.camera.position.set(cab.eyeX, cab.eyeY, cab.eyeZ);
      this.controls.target.set(cab.lookX, cab.lookY, cab.lookZ);
      this.camera.lookAt(this.controls.target);
      this.atmosphere.setShadowFocus(pose.carPos.x, pose.carPos.z, 5.2);
      this._syncPossessBannerUi(pose);
      return;
    }

    if (pose.phase === 'ride' && pose.rideViewMode === 'exterior' && pose.rideTrain) {
      this._syncPossessTunnelFx(pose.rideTrain, dt, snap);
      if (pose.rideTrain.phase !== 'wait') {
        const extPose = this._computeFollowPose(pose.rideTrain, this.tunnelCamBlend, true);
        if (snap) {
          this.camera.position.copy(extPose.pos);
          this.controls.target.copy(extPose.look);
        } else {
          const lerpK = Math.min(1, dt * extPose.lerpRate);
          this.camera.position.lerp(extPose.pos, lerpK);
          this.controls.target.lerp(extPose.look, lerpK);
        }
        this.camera.lookAt(this.controls.target);
        this.atmosphere.setShadowFocus(this.controls.target.x, this.controls.target.z, 5.2);
      }
      this._syncPossessBannerUi(pose);
      return;
    }

    this._syncPossessTunnelFx(null, dt, snap);

    const eyePos = this._possessTmpEye || (this._possessTmpEye = new THREE.Vector3());
    eyePos.set(pose.eyeX, pose.eyeY, pose.eyeZ);

    const totalYaw = pose.yaw + this._possessLookYaw;
    const totalPitch = this._possessLookPitch;
    const cosPitch = Math.cos(totalPitch);
    const lookDist = 4.0;
    const lookTgt = this._possessTmpLook || (this._possessTmpLook = new THREE.Vector3());
    lookTgt.set(
      pose.eyeX + Math.sin(totalYaw) * cosPitch * lookDist,
      pose.eyeY + Math.sin(totalPitch) * lookDist,
      pose.eyeZ + Math.cos(totalYaw) * cosPitch * lookDist
    );

    if (snap) {
      this.camera.position.copy(eyePos);
      this.controls.target.copy(lookTgt);
    } else {
      const posK = Math.min(1, dt * 16);
      const lookK = this._possessLookDragging ? Math.min(1, dt * 26) : Math.min(1, dt * 10);
      this.camera.position.lerp(eyePos, posK);
      this.controls.target.lerp(lookTgt, lookK);
    }
    this.camera.lookAt(this.controls.target);
    this.atmosphere.setShadowFocus(pose.eyeX, pose.eyeZ, 4.8);
    this._syncPossessBannerUi(pose);
  }

  startGrowThemedTown(themeId) {
    if (this.possessedVillager) this.exitPossessionMode('布局变化，已回到俯瞰视角');
    if (this.growJob) this.finishGrowThemedTown(false);
    this._lastBuildCell = null;
    document.getElementById('modal-world')?.classList.add('hidden');
    const plan = planThemedTown(themeId);
    this.state.pushHistory();

    // 先重置瓶内格为澄澈海面，随后逐批演出性格化小镇生长
    for (let gz = 0; gz < GRID_SIZE; gz++) {
      for (let gx = 0; gx < GRID_SIZE; gx++) {
        if (!isInsideBottle(gx, gz)) continue;
        const t = this.state.getTile(gx, gz);
        t.level = 0;
        t.trackMask = 0;
        t.switchIdx = 0;
        t.road = false;
        t.building = null;
        t.nature = null;
      }
    }
    this.state.presetName = plan.character.id;
    this.setTimeMode(plan.character.timeMode || 'day', false);
    this.setWeatherMode(plan.character.weatherMode || 'sakura', false);
    this.refreshActiveScenes(true, true, true);
    this.rebuildAllTiles();

    this.growJob = { plan, cursor: 0, total: plan.steps.length, batchTick: 0 };
    this.growStepTimer = 0;
    document.getElementById('grow-banner')?.classList.remove('hidden');
    syncTopBannerBodyClass();
    const txtEl = document.getElementById('grow-banner-text');
    if (txtEl) txtEl.textContent = `🌱 正在生长「${plan.character.name}」… 0%`;
    this.showToast(plan.character.icon, `开始按「${plan.character.name}」脉络延时生长小镇`);
  }

  _applyGrowPatch(cur, patch) {
    if (!cur || !patch) return;
    if (patch.level !== undefined) cur.level = patch.level;
    if (patch.trackMask !== undefined) cur.trackMask = patch.trackMask;
    if (patch.switchIdx !== undefined) cur.switchIdx = patch.switchIdx;
    if (patch.road !== undefined) cur.road = patch.road;
    if (patch.building !== undefined) cur.building = patch.building ? { ...patch.building } : null;
    if (patch.nature !== undefined) cur.nature = patch.nature ? { ...patch.nature } : null;
  }

  updateGrowPlayback(dt) {
    if (!this.growJob) return;
    this.growStepTimer += dt;
    if (this.growStepTimer < 0.065) return;
    this.growStepTimer = 0;

    const { plan } = this.growJob;
    const touched = [];
    const animCells = [];
    let lastPos = null;
    for (let i = 0; i < 6 && this.growJob.cursor < plan.steps.length; i++) {
      const step = plan.steps[this.growJob.cursor++];
      const cur = this.state.getTile(step.gx, step.gz);
      if (cur) {
        this._applyGrowPatch(cur, step.patch);
        touched.push([step.gx, step.gz]);
        animCells.push([step.gx, step.gz]);
        lastPos = { gx: step.gx, gz: step.gz, level: cur.level };
      }
    }

    if (touched.length > 0) {
      this.rebuildAffectedRegion(touched, animCells, true);
      this.growJob.batchTick++;
      if (lastPos) {
        const { wx, wz } = gridToWorld(lastPos.gx, lastPos.gz);
        const topY = lastPos.level === 0 ? WATER_Y : lastPos.level * LEVEL_H;
        this.atmosphere.burstDust(wx, topY, wz);
      }
      if (this.growJob.batchTick % 2 === 1) {
        this.audio.playBuildPop('build');
      }
    }

    const pct = Math.min(100, Math.round((this.growJob.cursor / Math.max(1, this.growJob.total)) * 100));
    const txtEl = document.getElementById('grow-banner-text');
    if (txtEl) txtEl.textContent = `🌱 正在生长「${plan.character.name}」… ${pct}%`;

    if (this.growJob.cursor >= plan.steps.length) {
      this.finishGrowThemedTown(true);
    }
  }

  finishGrowThemedTown(showToast = true) {
    if (!this.growJob) return;
    const { plan } = this.growJob;
    while (this.growJob.cursor < plan.steps.length) {
      const step = plan.steps[this.growJob.cursor++];
      const cur = this.state.getTile(step.gx, step.gz);
      if (cur) {
        this._applyGrowPatch(cur, step.patch);
      }
    }
    this.growJob = null;
    document.getElementById('grow-banner')?.classList.add('hidden');
    syncTopBannerBodyClass();
    this.refreshActiveScenes(!showToast, true, true);
    this.rebuildAllTiles();
    this.trainSys.ensureTrainCount(this.state, this.trainCount, this.currentSkin);
    this.trainSys.revalidateAllTrains(this.state);
    this._rebuildCrittersSafely();
    const newly = syncUnlockedTools(this.state, { includeTiles: false });
    this.refreshToolLockUi(newly);
    this._lastBuildCell = null;
    this.syncDiscoveryAndWishes(false, { instantTravelers: true, resetTravelers: true });
    this.clearGuideHints();
    this.scheduleAutoSave();
    if (showToast) {
      this.audio.playDiscoveryChime();
      this.showToast('✨', `「${plan.character.name}」已落成！`);
    }
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

  _setOnboardingToast(text) {
    const box = document.getElementById('onboarding-toast');
    const txtEl = document.getElementById('onboarding-toast-text');
    if (txtEl && typeof text === 'string' && txtEl.textContent !== text) {
      txtEl.textContent = text;
    }
    if (box && box.classList.contains('hidden')) {
      box.classList.remove('hidden');
    }
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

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
  }

  _maybeShowFinaleAfterCard(wishId) {
    if (wishId === 'wish_grand_town' && !this.state.finaleShown) {
      this.state.finaleShown = true;
      this.refreshActiveScenes(false);
      this.scheduleAutoSave();
      document.getElementById('modal-finale')?.classList.remove('hidden');
      this.audio.playDiscoveryChime();
    }
  }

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
  }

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
  }

  switchAlbumTab(tabId) {
    document.querySelectorAll('#modal-album .tab-btn').forEach(b => {
      const active = b.dataset.tab === tabId;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    for (const id of ['overview', 'wishes', 'discoveries', 'clues', 'postcards']) {
      document.getElementById(`tab-${id}`)?.classList.toggle('hidden', id !== tabId);
    }
  }

  _openScenePostcardModal(rule) {
    if (!rule) return;
    showScenePostcardModal(rule);
  }

  openAlbumModal(defaultTab = 'discoveries') {
    this.syncDiscoveryAndWishes(true);
    const { wishStatuses, progression } = this.lastScanResult;

    document.getElementById('tab-wish-cnt').textContent = `${this.state.completedWishes.length}/${WISHES.length}`;
    document.getElementById('tab-disc-count').textContent = `${this.state.discovered.size}/${DISCOVERIES.length}`;
    const clueCountEl = document.getElementById('tab-clue-count');
    if (clueCountEl) {
      clueCountEl.textContent = `${this.state.discoveredScenes.size}/${SCENE_RULES.length}`;
    }
    const unlockedCardCount = new Set([...this.state.completedWishes, ...this.state.unlockedTravelerCards]).size;
    document.getElementById('tab-card-count').textContent = `${unlockedCardCount}/${WISHES.length}+${this.state.postcards.length}`;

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
  }

  showQuickControlsCard(force = false) {
    const card = document.getElementById('quick-controls-card');
    if (!card || this.state?.prefs?.compactMode) return;
    if (!force) {
      try {
        if (localStorage.getItem('shiooto_controls_tip_seen_v1') === '1') return;
      } catch {}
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
  }

  dismissQuickControlsCard(persist = true) {
    if (this._controlsCardTimer) {
      clearTimeout(this._controlsCardTimer);
      this._controlsCardTimer = 0;
    }
    document.getElementById('quick-controls-card')?.classList.add('hidden');
    if (persist) {
      try {
        localStorage.setItem('shiooto_controls_tip_seen_v1', '1');
      } catch {}
    }
  }

  openPostcardPreview(defaultTitle, defaultCaption) {
    this.dismissQuickControlsCard(false);
    this.closeAllPopovers();
    if (defaultTitle) document.getElementById('postcard-title-input').value = defaultTitle;
    if (defaultCaption) document.getElementById('postcard-caption-input').value = defaultCaption;
    this.audio.playShutter();
    this.renderStampPicker();
    this.renderPostcardIntoPreview();
    document.getElementById('modal-postcard').classList.remove('hidden');
  }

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
  }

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
  }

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
  }

  scheduleAutoSave() {
    this.syncPrefsToState('3d');
    if (this.lastSavedTimer) clearTimeout(this.lastSavedTimer);
    this.lastSavedTimer = setTimeout(() => {
      this.syncPrefsToState('3d');
      this.state.saveToLocalStorage();
    }, 450);
  }

  updatePopAnimations(dt) {
    for (const [idx, rawEntry] of this.animatingTiles.entries()) {
      const entry = typeof rawEntry === 'number' ? { age: rawEntry, mode: 'scale' } : rawEntry;
      const next = entry.age + dt;
      const grp = this.tileGroups[idx];
      if (!grp) {
        this.animatingTiles.delete(idx);
        continue;
      }

      if (entry.mode === 'hinge' && grp.userData.popPivot) {
        const dur = 0.88;
        const popPivot = grp.userData.popPivot;
        if (next >= dur) {
          popPivot.rotation.x = 0;
          popPivot.userData.noMerge = false;
          this.animatingTiles.delete(idx);
          const gx = idx % GRID_SIZE;
          const gz = Math.floor(idx / GRID_SIZE);
          this.staticBatchMgr.markDirtyCoords([[gx, gz]]);
          this.scheduleBatchRefresh();
          this.requestShadowRefresh();
        } else {
          const p = next / dur;
          const k = 1 - Math.exp(-6.2 * p) * Math.cos(p * Math.PI * 4.2);
          popPivot.rotation.x = (-Math.PI * 0.45) * (1 - k);
          entry.age = next;
          this.animatingTiles.set(idx, entry);
          this.requestShadowRefresh();
        }
        continue;
      }

      const dur = 0.38;
      if (next >= dur) {
        grp.scale.set(1, 1, 1);
        this.animatingTiles.delete(idx);
        const gx = idx % GRID_SIZE;
        const gz = Math.floor(idx / GRID_SIZE);
        this.staticBatchMgr.markDirtyCoords([[gx, gz]]);
        this.scheduleBatchRefresh();
      } else {
        const p = next / dur;
        const sPop = MOTION_EASE.pop(p);
        const sSettle = MOTION_EASE.settle(p);
        const sXZ = Math.max(0.15, 0.25 + 0.75 * sSettle + (sPop - sSettle) * 0.35);
        const sY = Math.max(0.15, sPop);
        grp.scale.set(sXZ, sY, sXZ);
        entry.age = next;
        this.animatingTiles.set(idx, entry);
      }
    }
  }

  _sampleTunnelFactor(tr) {
    if (!tr || !tr.active || tr.phase !== 'inside') return 0;
    const fwdX = Math.sin(tr.headYaw);
    const fwdZ = Math.cos(tr.headYaw);
    const check = (wx, wz) => {
      const { gx, gz } = worldToGrid(wx, wz);
      return isTunnelTile(this.state.getTile(gx, gz));
    };
    let w = 0;
    if (check(tr.headPos.x, tr.headPos.z)) w = 1.0;
    if (check(tr.headPos.x + fwdX * 0.82, tr.headPos.z + fwdZ * 0.82)) w = 1.0;
    if (check(tr.headPos.x - fwdX * 0.65, tr.headPos.z - fwdZ * 0.65)) w = Math.max(w, 0.8);
    return w;
  }

  _computeFollowPose(tr, tunnelT = 0, forceExterior = false) {
    const clampedX = Math.max(-9.2, Math.min(9.2, tr.headPos.x));
    const fwdX = Math.sin(tr.headYaw);
    const fwdZ = Math.cos(tr.headYaw);
    const useCab = !forceExterior && this.followCabView;
    const openPos = useCab
      ? new THREE.Vector3(clampedX + fwdX * 0.46, tr.headPos.y + 0.58, tr.headPos.z + fwdZ * 0.46)
      : new THREE.Vector3(clampedX - fwdX * 2.15, tr.headPos.y + 1.25, tr.headPos.z - fwdZ * 2.15);
    const openLook = useCab
      ? new THREE.Vector3(clampedX + fwdX * 4.2, tr.headPos.y + 0.46, tr.headPos.z + fwdZ * 4.2)
      : new THREE.Vector3(clampedX + fwdX * 1.4, tr.headPos.y + 0.35, tr.headPos.z + fwdZ * 1.4);
    const baseRate = useCab ? 8.5 : 4.5;

    const s = tunnelT * tunnelT * (3 - 2 * tunnelT);
    if (s > 0.001) {
      const tunPos = new THREE.Vector3(
        clampedX + fwdX * 0.44,
        tr.headPos.y + 0.30,
        tr.headPos.z + fwdZ * 0.44
      );
      const tunLook = new THREE.Vector3(
        clampedX + fwdX * 2.1,
        tr.headPos.y + 0.28,
        tr.headPos.z + fwdZ * 2.1
      );
      openPos.lerp(tunPos, s);
      openLook.lerp(tunLook, s);
    }

    return {
      pos: openPos,
      look: openLook,
      lerpRate: Math.max(baseRate, 6.5 + s * 6.0),
    };
  }

  _snapFollowCamera(tr) {
    if (!tr || !tr.active) return;
    const pose = this._computeFollowPose(tr, this.tunnelCamBlend);
    this.camera.position.copy(pose.pos);
    this.controls.target.copy(pose.look);
    this.camera.lookAt(pose.look);
  }

  updateFollowCamera(dt) {
    const tr = this.trainSys.getActiveTrain();
    if (!tr || !tr.active) {
      this.toggleFollowCam(false);
      return;
    }
    if (tr.phase === 'wait') return;

    const targetTunnel = this._sampleTunnelFactor(tr);
    const blendRate = targetTunnel > this.tunnelCamBlend ? 7.5 : 4.2;
    this.tunnelCamBlend += (targetTunnel - this.tunnelCamBlend) * Math.min(1, dt * blendRate);

    const clampedX = Math.max(-9.2, Math.min(9.2, tr.headPos.x));
    const fwdX = Math.sin(tr.headYaw);
    const fwdZ = Math.cos(tr.headYaw);
    if (this.tunnelLight) {
      this.tunnelLight.position.set(clampedX + fwdX * 0.65, tr.headPos.y + 0.34, tr.headPos.z + fwdZ * 0.65);
      const tInt = this.tunnelCamBlend * 2.4;
      this.tunnelLight.intensity = tInt;
      this.tunnelLight.visible = tInt > 0.03;
    }

    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    const baseFov = aspect < 1.25 ? Math.min(40, 28 * (1.28 / Math.max(0.75, aspect))) : 28;
    const nextFov = baseFov + this.tunnelCamBlend * 8.0;
    if (Math.abs(this.camera.fov - nextFov) > 0.05) {
      this.camera.fov = nextFov;
      this.camera.updateProjectionMatrix();
    }

    const inTunnelNow = this.tunnelCamBlend > 0.55;
    if (inTunnelNow !== this._lastBannerInTunnel) {
      this._lastBannerInTunnel = inTunnelNow;
      this.audio.setTunnelMuffle(inTunnelNow ? 1 : 0);
      const lbl = document.getElementById('follow-banner-text');
      if (lbl) {
        lbl.textContent = inTunnelNow
          ? '🚇 正在穿越山腹红砖隧道…'
          : (this.followCabView ? '🚂 驾驶室车头第一视角' : '🎥 正在随小电车巡游');
      }
    }

    const pose = this._computeFollowPose(tr, this.tunnelCamBlend);
    const lerpK = Math.min(1, dt * pose.lerpRate);
    this.camera.position.lerp(pose.pos, lerpK);
    this.controls.target.lerp(pose.look, lerpK);
    this.camera.lookAt(this.controls.target);
  }

  animate() {
    if (this._stopped) return;
    requestAnimationFrame(() => this.animate());
    if (document.hidden) {
      this.clock.getDelta();
      return;
    }
    const nowMs = performance.now();
    this._updateHoldDemolish(nowMs);
    if (this.powerLimiter.shouldSkipFrame(nowMs)) {
      return;
    }
    const rawDt = this.clock.getDelta();
    const dt = Math.min(0.05, rawDt);
    this.elapsedTime += dt;

    if (!this.powerLimiter.isLowPower(nowMs)) {
      const qp = this.qualityGov.recordFrame(rawDt * 1000);
      if (qp.changed) {
        this.applyQualityProfile(qp);
      }
    }

    if (this._pendingHoverEvent) {
      const ev = this._pendingHoverEvent;
      this._pendingHoverEvent = null;
      this._updateHoverPreview(ev);
    }

    this.updateGrowPlayback(dt);

    // 自动四季 / 日夜轮转计时器
    if (this.state.prefs.autoCycle) {
      this.autoCycleElapsed += dt;
      const interval = Math.max(5, Number(this.state.prefs.autoCycleSec) || 30);
      if (this.autoCycleElapsed >= interval) {
        this.autoCycleElapsed = 0;
        const next = computeNextCycleStep(
          this.atmosphere.timeMode,
          this.atmosphere.weatherMode,
          this.state.prefs.autoCycleMode
        );
        if (next.timeChanged) this.setTimeMode(next.timeMode, false);
        if (next.weatherChanged) this.setWeatherMode(next.weatherMode, false);
        this.scheduleAutoSave();
        const hint = [
          next.timeChanged ? TIME_LABELS[next.timeMode] : '',
          next.weatherChanged ? WEATHER_LABELS[next.weatherMode] : '',
        ].filter(Boolean).join(' · ');
        if (hint) this.showToast('🔄', `时序流转：${hint}`);
      }
    }

    if (!this.waterSys) {
      this.baseRig.updateWater(this.elapsedTime);
    }
    this.atmosphere.update(dt, this.elapsedTime);
    this.sceneEffects?.update?.(
      dt,
      this.atmosphere?.timeMode || 'day',
      this.activeScenes,
      this.state,
      this.audio,
      this.atmosphere?.weatherMode || 'clear'
    );
    this.baseRig.updateBottleAmbient(
      this.elapsedTime,
      dt,
      this.atmosphere.currentNightAmt,
      this.atmosphere.currentSunsetAmt
    );
    this.updatePopAnimations(dt);

    this.trainSys.update(
      dt,
      this.elapsedTime,
      this.state,
      this.dynamicRefs,
      this.atmosphere.currentNightAmt,
      {
        onRailClack: spd => this.audio.playRailClack(spd),
        onCrossingBell: () => this.audio.playCrossingBell(),
        onStationStop: headPos => {
          if (isIntroScreenOpen()) return;
          this.audio.playStationChime();
          this.state.totalTrips += 1;
          this.syncDiscoveryAndWishes(false);
          this.travelerSys?.notifyStationStop(headPos, this.state);
          this.renderTravelerPill();
          this.scheduleAutoSave();
        },
        onBoardTrain: () => {
          this.audio.playStationChime();
        },
        onAlightTrain: () => {
          this.audio.playStationChime();
        },
        onStationWaitTimeout: () => {
          this.showToast('🚉', '这班车还没来，先去别处逛逛吧');
        },
        onAlightSkippedNoRoad: () => {
          this.showToast('🛤️', '本站周围还没有铺石板路，继续坐到下一站吧');
        },
        onRideTrainLost: recovered => {
          if (!recovered && this.possessedVillager) {
            this.exitPossessionMode('列车变动，已回到俯瞰视角');
          }
        },
        onSteamPuff: (x, y, z) => this.atmosphere.spawnSteam(x, y, z, 0.85),
        onOnsenSteam: (x, y, z) => this.atmosphere.spawnSteam(x, y, z, 1.0),
        envMood: {
          timeMode: this.atmosphere?.timeMode || 'day',
          weatherMode: this.atmosphere?.weatherMode || 'clear',
        },
        activeScenes: this.activeScenes || null,
        onVillagerEmote: (wx, wy, wz, emoji) => this.showVillagerEmote(wx, wy, wz, emoji),
      }
    );

    if (this.followCam) {
      this.updateFollowCamera(dt);
      this.atmosphere.setShadowFocus(this.controls.target.x, this.controls.target.z, 5.2);
    } else if (this.possessedVillager) {
      this.updatePossessedCamera(dt);
    } else if (this.camTween) {
      this.camTween.age += dt;
      const p = Math.min(1, this.camTween.age / this.camTween.duration);
      const k = MOTION_EASE.easeInOut(p);
      this.camera.position.lerpVectors(this.camTween.fromPos, this.camTween.toPos, k);
      this.controls.target.lerpVectors(this.camTween.fromTarget, this.camTween.toTarget, k);
      this.camera.lookAt(this.controls.target);
      if (p >= 1) this.camTween = null;
    } else if (this.roamMode) {
      this.updateRoamCamera(dt);
      this.atmosphere.setShadowFocus(this.controls.target.x, this.controls.target.z, 5.0);
    } else {
      this.controls.update();
    }

    if (this.guideHintActive) {
      this.guideHintExpireTimer -= dt;
      if (this.guideHintExpireTimer <= 0) {
        this.clearGuideHints();
      } else {
        const pulse = 0.5 + 0.5 * Math.sin(this.elapsedTime * 4.2);
        const s = 0.94 + 0.14 * pulse;
        if (this.guideRingMat) {
          this.guideRingMat.opacity = 0.48 + 0.42 * pulse;
        }
        for (const ring of this.guideRingPool) {
          if (ring.visible) ring.scale.set(s, s, 1);
        }
      }
    }

    if (this.travelerSys) {
      this.camera.updateMatrixWorld();
      const introOpen = isIntroScreenOpen();
      this.travelerSys.updateClueTravelers?.(this.state, introOpen ? 0 : dt);
      this.travelerSys.update(introOpen ? 0 : dt, this.elapsedTime, this.camera, this.state, {
        hideBubbles: (this.followCam && this.followCabView) || Boolean(this.possessedVillager) || introOpen,
      });
      if (this._pendingPossessVillager && !this.possessedVillager) {
        this._updateVillagerPossessBubblePosition();
      }
      const sig = this.travelerSys.logic.entries.map(e => `${e.wishId}:${e.phase}`).join('|');
      if (sig !== this._lastTravelerSig) {
        this._lastTravelerSig = sig;
        this.renderTravelerPill();
      }
      if (!introOpen && this.onboarding?.active) {
        this.updateOnboarding();
      }
    }

    const shadowStep = Math.max(1, this.qualityGov.getProfile()?.shadowRefreshStep || 1);
    this._shadowFrame = (this._shadowFrame + 1) % shadowStep;
    if (this._shadowFrame === 0) {
      this.renderer.shadowMap.needsUpdate = true;
    }

    if (this.waterSys) {
      this._emitAmbientWaterRipples(dt);
      this.waterSys.step(dt, this.elapsedTime, {
        sunPos: this.atmosphere.dirLight.position,
        sunColor: this.atmosphere.dirLight.color,
        skyMid: this.atmosphere.skyMat.uniforms.uMidColor.value,
        skyBot: this.atmosphere.skyMat.uniforms.uBotColor.value,
        nightAmt: this.atmosphere.currentNightAmt,
        isSunset: this.atmosphere.timeMode === 'sunset',
        isRain: this.atmosphere.weatherMode === 'rain',
        lowPower: this.powerLimiter.isLowPower(nowMs),
      });
    }

    this.renderSceneFrame();
  }

  _emitAmbientWaterRipples(dt) {
    if (!this.waterSys) return;
    const wMode = this.atmosphere?.weatherMode || 'clear';
    if (wMode === 'rain' || wMode === 'sakura') {
      const rate = wMode === 'rain' ? 7.5 : 1.15;
      this._rainRippleAccum += dt * rate;
      let count = Math.min(3, Math.floor(this._rainRippleAccum));
      this._rainRippleAccum -= count;
      const maxR = (this.baseRig?.radiusWater || 8.96) - 0.5;
      while (count > 0) {
        count--;
        const a = Math.random() * Math.PI * 2;
        const rad = Math.sqrt(Math.random()) * maxR;
        const rx = Math.cos(a) * rad;
        const rz = Math.sin(a) * rad;
        const { gx, gz } = worldToGrid(rx, rz);
        const t = this.state.getTile(gx, gz);
        if (t && t.level === 0) {
          const dropR = wMode === 'rain' ? 0.016 + Math.random() * 0.008 : 0.018;
          const dropS = wMode === 'rain' ? 0.08 + Math.random() * 0.06 : 0.045;
          this.waterSys.addDropWorld(rx, rz, dropR, dropS);
        }
      }
    }

    // 电车驶过跨海栈桥时的轻柔尾波
    for (const tr of this.trainSys.trains) {
      if (!tr.active || tr.phase !== 'inside') continue;
      const t = this.state.getTile(tr.gx, tr.gz);
      if (!t || t.level !== 0) continue;
      const lastT = this._trainWakeTimers.get(tr.id) || 0;
      if (this.elapsedTime - lastT >= 0.18) {
        this._trainWakeTimers.set(tr.id, this.elapsedTime);
        this.waterSys.addDropWorld(tr.headPos.x, tr.headPos.z, 0.022, 0.065);
      }
    }

    // 小木船轻摇涟漪 & 南侧云瀑落水波纹
    this._boatRippleAccum += dt;
    if (this._boatRippleAccum >= 1.1 && this.trainSys.boats.length > 0) {
      this._boatRippleAccum = 0;
      const pickIdx = Math.floor(this.elapsedTime) % this.trainSys.boats.length;
      const b = this.trainSys.boats[pickIdx];
      if (b?.mesh) {
        this.waterSys.addDropWorld(b.mesh.position.x, b.mesh.position.z, 0.024, 0.055);
      }
    }
    this._fallRippleAccum += dt;
    if (this._fallRippleAccum >= 0.36) {
      this._fallRippleAccum = 0;
      const fallZ = (this.baseRig?.radiusWater || 8.96) - 0.35;
      this.waterSys.addDropWorld((Math.random() - 0.5) * 0.4, fallZ, 0.022, 0.07);
    }
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.__dioramaApp = new DioramaApp();
});
