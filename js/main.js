import * as THREE from 'three';
import { OrbitControls } from '../vendor/OrbitControls.js';
import {
  ENABLE_SPRITE_STACK,
  GRID_SIZE,
  TOOLS,
  PALETTES,
  TRAIN_SKINS,
} from './constants.js';
import { WorldState } from './worldState.js';
import { worldToGrid } from './railGraph.js';
import {
  setInkOutlineUniforms,
  getSharedInkOutlineMaterial,
  createVolumetricBeamMaterial,
  applyWatercolorToon,
} from './meshMaterials.js';
import {
  SceneAssets,
  createDioramaBase,
  buildTileGroup,
  StaticWorldBatchManager,
  disposeTileGroup,
  buildShaderPrewarmSignature,
} from './meshBuilder.js';
import { TrainAndLifeSystem } from './trainSystem.js';
import { AtmosphereSystem } from './atmosphere.js';
import { InteractiveWaterSystem } from './waterSystem.js';
import { InkPostPipeline } from './inkRenderer.js';
import {
  MOTION_EASE,
  AdaptiveQualityGovernor,
  detectInitialQualityTier,
  computeRenderScale,
  normalizeQualityMode,
} from './motionAndQuality.js';
import { computeMiniatureDofParams, createIdlePowerLimiter } from './uxHelpers.js';
import { AudioEngine } from './audioEngine.js';
import { setTextureAnisotropy } from './proceduralTextures.js';
import { DesktopBridge } from './desktopBridge.js';
import { shouldRemoveKeyForEdition } from './platformAdapter.js';
import { getEditionConfig } from './editionConfig.js';
import {
  preloadInlineModelsChunk,
  preloadModelAssets,
} from './modelRegistry.js';
import { isToolUnlocked, syncUnlockedTools } from './guidance.js';
import { TravelerSystem } from './travelerSystem.js';
import {
  initIntroScreen,
  closeIntroScreenSilently,
  refreshIntroSummary,
  isIntroScreenOpen,
  setIntroBootProgress,
} from './introScreen.js';
import {
  evaluateScenes,
  diffActiveScenes,
  buildSceneContext,
  SCENE_RULES,
} from './sceneRules.js';
import { SceneEffectsSystem } from './sceneEffects.js';
import {
  TIME_LABELS,
  WEATHER_LABELS,
  SEASON_LABELS,
  normalizeSeasonMode,
  computeNextCycleStep,
  syncCycleControlsUi,
} from './sharedUi.js';
import { installAppInputMethods } from './appInput.js';
import { installAppBuildToolsMethods } from './appBuildTools.js';
import { installAppCameraMethods } from './appCamera.js';
import { installAppTravelerUiMethods } from './appTravelerUi.js';
import { installAppSaveSlotsMethods } from './appSaveSlots.js';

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
    this.staticBatchGroup = this.staticBatchMgr.renderGroup;
    this.batchTimer = 0;
    this.qualityGov = new AdaptiveQualityGovernor({ initialTier: 3, compactMode: false });
    this.powerLimiter = createIdlePowerLimiter();
    this.camTween = null;
    this._walkInTrans = null;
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

    this.tileGroups = [];
    this.animatingTiles = new Map(); // idx -> age
    this.dynamicRefs = {
      crossings: [],
      lighthouses: [],
      onsens: [],
      trees: [],
      cats: [],
    };
    this.bootState = {
      stage: 'models',
      progress: 0.06,
      coreReady: false,
      fullyReady: false,
      modelsTotal: 0,
      modelsDone: 0,
    };
    this._prewarmCoreQueue = [];
    this._prewarmBgQueue = [];
    this._prewarmTotalCore = 0;
    this._prewarmDoneCore = 0;
    this._prewarmGeos = null;
    this._prewarmBgTick = 0;
    this._bootCurtainTimer = 0;
    this._bootLoadedFromStorage = false;

    // 交互指针状态
    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2();
    this.lastPaintCell = null;
    this.strokeHistoryPushed = false;

    // 1. 极轻量读取存档元数据 (<1ms)，立即绘制开场画面或淡入唤醒幕布，避免启动前数秒白屏无响应
    this._bootLoadedFromStorage = this.state.loadFromLocalStorage();
    if (!this._bootLoadedFromStorage) {
      this.state.loadPreset('bottle');
    }
    const inlineModels = typeof globalThis !== 'undefined' ? globalThis.__SHIOOTO_GLB_DATA__ : null;
    this.bootState.modelsTotal = inlineModels && typeof inlineModels === 'object' ? Object.keys(inlineModels).length : 0;

    setIntroBootProgress(0.06, '🌊 正在解包箱庭模型…');
    initIntroScreen(this._buildIntroOpts());
    if (!isIntroScreenOpen()) {
      this._showBootCurtain(0.06, '🌊 正在唤醒微缩海岛…');
    }

    // 2. 让浏览器立刻完成首帧绘制，再按帧分片执行模型解包、场景构建与着色器静默预热
    this.clock = new THREE.Clock();
    this.elapsedTime = 0;
    requestAnimationFrame(() => {
      if (!this._stopped) this._runBootStage();
    });
  }

  _showBootCurtain(progress, label) {
    const el = document.getElementById('boot-curtain');
    if (!el) return;
    if (this._bootCurtainTimer) {
      clearTimeout(this._bootCurtainTimer);
      this._bootCurtainTimer = 0;
    }
    el.classList.remove('hidden', 'is-leaving');
    el.setAttribute('aria-hidden', 'false');
    this._updateBootProgress(progress, label);
  }

  _updateBootProgress(progress, label = '') {
    const p = Math.max(0, Math.min(1, Number(progress) || 0));
    this.bootState.progress = p;
    setIntroBootProgress(p, label);
    const bar = document.getElementById('boot-curtain-bar');
    if (bar) bar.style.width = `${Math.max(8, Math.round(p * 100))}%`;
    const lbl = document.getElementById('boot-curtain-label');
    if (lbl && label) lbl.textContent = label;
  }

  _hideBootCurtain(immediate = false) {
    const el = document.getElementById('boot-curtain');
    if (!el || el.classList.contains('hidden')) return;
    if (this._bootCurtainTimer) {
      clearTimeout(this._bootCurtainTimer);
      this._bootCurtainTimer = 0;
    }
    if (immediate) {
      el.classList.add('hidden');
      el.classList.remove('is-leaving');
      el.setAttribute('aria-hidden', 'true');
      return;
    }
    el.classList.add('is-leaving');
    el.setAttribute('aria-hidden', 'true');
    this._bootCurtainTimer = setTimeout(() => {
      this._bootCurtainTimer = 0;
      el.classList.add('hidden');
      el.classList.remove('is-leaving');
    }, 360);
  }

  _runBootStage() {
    if (this._stopped) return;
    const st = this.bootState.stage;

    if (st === 'models') {
      const chunk = preloadInlineModelsChunk({ maxCount: 3, maxMs: 10 });
      this.bootState.modelsDone += chunk.loaded.length;
      const ratio = this.bootState.modelsTotal > 0
        ? Math.min(1, this.bootState.modelsDone / this.bootState.modelsTotal)
        : 1;
      this._updateBootProgress(0.08 + ratio * 0.22, '🪵 正在装载微缩模型…');
      if (chunk.done) {
        this.bootState.stage = 'scene';
      }
      requestAnimationFrame(() => this._runBootStage());
      return;
    }

    if (st === 'scene') {
      this.initScene();
      this.initUI();
      this.bindEvents();
      this._updateBootProgress(0.50, '🎨 正在调和水彩光影…');
      this.bootState.stage = 'world';
      requestAnimationFrame(() => this._runBootStage());
      return;
    }

    if (st === 'world') {
      this.tileGroups = new Array(GRID_SIZE * GRID_SIZE).fill(null);
      this.bootWorld(true);
      refreshIntroSummary();
      this.hydrateDesktopAsync();
      this.preloadModelsAsync();
      this._initShaderPrewarmQueue();
      this._updateBootProgress(0.68, '✨ 正在预热海岸着色器…');
      this.bootState.stage = 'prewarm';
      requestAnimationFrame(() => this._runBootStage());
      return;
    }

    if (st === 'prewarm') {
      this._stepShaderPrewarmQueue(this._prewarmCoreQueue, 1, 14);
      this._prewarmDoneCore = this._prewarmTotalCore - this._prewarmCoreQueue.length;
      const ratio = this._prewarmTotalCore > 0
        ? Math.min(1, this._prewarmDoneCore / this._prewarmTotalCore)
        : 1;
      this._updateBootProgress(0.68 + ratio * 0.26, '✨ 正在预热铁轨与海面…');
      if (this._prewarmCoreQueue.length === 0) {
        this.bootState.stage = 'warmup_frame';
      }
      requestAnimationFrame(() => this._runBootStage());
      return;
    }

    if (st === 'warmup_frame') {
      this._introWarmupRendered = true;
      this.renderer.shadowMap.needsUpdate = true;
      this.renderSceneFrame();
      this.bootState.stage = 'ready';
      this.bootState.coreReady = true;
      if (this._prewarmBgQueue.length === 0) {
        this._disposePrewarmProbes();
        this.bootState.fullyReady = true;
      }
      this._updateBootProgress(1.0, '🚂 海岛已就绪');
      this._hideBootCurtain(false);
      if (!isIntroScreenOpen() && !this.state.prefs.compactMode) {
        this.showQuickControlsCard(false);
      }
      this.clock = new THREE.Clock();
      requestAnimationFrame(() => this.animate());
    }
  }

  _initShaderPrewarmQueue() {
    this._disposePrewarmProbes();
    const probeGeo = new THREE.BoxGeometry(0.01, 0.01, 0.01);
    const pCnt = probeGeo.attributes.position.count;
    probeGeo.setAttribute('aOutlineNormal', new THREE.BufferAttribute(new Float32Array(pCnt * 3), 3));
    const probeVcolGeo = new THREE.BoxGeometry(0.01, 0.01, 0.01);
    const vCnt = probeVcolGeo.attributes.position.count;
    const ones = new Float32Array(vCnt * 3);
    ones.fill(1);
    probeVcolGeo.setAttribute('color', new THREE.BufferAttribute(ones, 3));
    probeVcolGeo.setAttribute('aOutlineNormal', new THREE.BufferAttribute(new Float32Array(vCnt * 3), 3));
    this._prewarmGeos = { probeGeo, probeVcolGeo, extraMats: [] };

    const bootUseRT = Boolean(this.inkPipeline?.getSceneRenderTarget?.());
    const altRT = this.inkPipeline?.getOffscreenRenderTarget?.() || null;
    const seen = new Set();
    const coreQueue = [];
    const bgQueue = [];
    const coreSpecs = [];

    // 常见未合批纯 Lambert 与体积光束兜底变体（常驻引用保活 GPU 程序引用计数，防止 WebGLPrograms 回收预热结果）
    if (!this._prewarmRetainedMats) {
      const dummyTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
      dummyTex.colorSpace = THREE.SRGBColorSpace;
      dummyTex.needsUpdate = true;
      this._prewarmRetainedMats = [
        new THREE.MeshLambertMaterial({ color: '#ffffff' }),
        new THREE.MeshLambertMaterial({ color: '#ffffff', transparent: true, opacity: 0.5 }),
        new THREE.MeshLambertMaterial({ vertexColors: true }),
        applyWatercolorToon(new THREE.MeshLambertMaterial({ map: dummyTex })),
        applyWatercolorToon(new THREE.MeshLambertMaterial({ color: '#ffffff', side: THREE.DoubleSide })),
        applyWatercolorToon(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })),
        createVolumetricBeamMaterial('#ffe49e', 0.02),
      ];
    }
    const [plainLambert, plainLambertTransp, plainLambertVcol, wcMappedMat, wcDoubleMat, wcDoubleVcolMat, beamSampleMat] = this._prewarmRetainedMats;

    const enqueue = (mat, isInstanced, receiveShadow, queue, useRT = bootUseRT, recordForAlt = false) => {
      if (!mat || !mat.isMaterial) return;
      const baseSig = buildShaderPrewarmSignature(mat, isInstanced, receiveShadow);
      if (!baseSig) return;
      const fullSig = `${useRT ? 'rt' : 'scr'}|${baseSig}`;
      if (seen.has(fullSig)) return;
      seen.add(fullSig);
      const geo = mat.vertexColors ? probeVcolGeo : probeGeo;
      let probe;
      if (isInstanced) {
        probe = new THREE.InstancedMesh(geo, mat, 1);
        probe.setMatrixAt(0, new THREE.Matrix4());
        probe.instanceMatrix.needsUpdate = true;
      } else {
        probe = new THREE.Mesh(geo, mat);
      }
      probe.receiveShadow = Boolean(receiveShadow);
      probe.castShadow = false;
      probe.frustumCulled = false;
      queue.push({ probe, useRT });
      if (recordForAlt) {
        coreSpecs.push({ mat, isInstanced, receiveShadow });
      }
    };

    const collectGroup = (root, queue, useRT = bootUseRT, recordForAlt = false) => {
      if (!root || typeof root.traverse !== 'function') return;
      root.traverse(obj => {
        if (!obj || (!obj.isMesh && !obj.isInstancedMesh) || !obj.material) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        const isInst = Boolean(obj.isInstancedMesh);
        const recv = Boolean(obj.receiveShadow);
        for (const m of mats) {
          enqueue(m, isInst, recv, queue, useRT, recordForAlt);
        }
      });
    };

    // Priority 1 (Core): 静态合批 + 岛屿底座/海面/海底 + 列车/生灵(含雨伞/脚印) + 几何墨线 + 全部共享未合批建造材质
    collectGroup(this.staticBatchGroup, coreQueue, bootUseRT, true);
    collectGroup(this.baseRig?.baseGroup, coreQueue, bootUseRT, true);
    for (const tr of (this.trainSys?.trains || [])) {
      collectGroup(tr?.root, coreQueue, bootUseRT, true);
    }
    collectGroup(this.trainSys?.crittersGroup, coreQueue, bootUseRT, true);
    enqueue(getSharedInkOutlineMaterial(), false, false, coreQueue, bootUseRT, true);
    if (this.assets?.mats) {
      for (const [key, mat] of Object.entries(this.assets.mats)) {
        const recv = key !== 'contactShadow' && key !== 'edgeAo';
        enqueue(mat, false, recv, coreQueue, bootUseRT, true);
        // 发光窗/灯笼/未接阴影装饰件在黄昏/夜晚也会以 receiveShadow=false 现身，补充入后台队列
        if (recv && mat.isMeshLambertMaterial && !mat.userData?.wcToonApplied) {
          enqueue(mat, false, false, bgQueue, bootUseRT, true);
        }
      }
    }
    // 建造扬尘 / 悬停框 / 引导环 / 展台地板纳入核心预热，确保首次点击零编译卡顿
    for (const fxObj of [
      this.atmosphere?.studioFloorMesh,
      this.atmosphere?.dustInst,
      this.atmosphere?.steamInst,
      this.atmosphere?.petalFxInst,
      this.hoverFill,
      this.guideRingPool?.[0],
    ]) {
      if (fxObj?.material) {
        enqueue(fxObj.material, Boolean(fxObj.isInstancedMesh), false, coreQueue, bootUseRT, true);
      }
    }

    // Priority 2 (Background idle): 天空穹顶/云层/体积光 + 天气粒子/夜萤/烟囱烟 + 彩蛋场景 + 另一渲染目标(srgb-linear RT)静默预热
    // 彻底消除首次切换黄昏/夜晚/晴空/景深时 27 个着色器同步重编译造成的 6 秒假死！
    for (const bgObj of [
      this.atmosphere?.skyDome,
      this.atmosphere?.cloudInst,
      this.atmosphere?.chimneySmokeInst,
      this.atmosphere?.fireflyMesh,
      this.atmosphere?.rainMesh,
      this.atmosphere?.snowMesh,
      this.atmosphere?.sakuraMesh,
    ]) {
      if (bgObj?.material) {
        enqueue(bgObj.material, Boolean(bgObj.isInstancedMesh), false, bgQueue, bootUseRT, true);
      }
    }
    collectGroup(this.atmosphere?.sunBeamGroup, bgQueue, bootUseRT, true);
    collectGroup(this.sceneEffects?.group, bgQueue, bootUseRT, true);
    collectGroup(this.travelerSys?.group, bgQueue, bootUseRT, true);
    for (const extraMat of [plainLambert, plainLambertTransp, plainLambertVcol, wcMappedMat, wcDoubleMat, wcDoubleVcolMat, beamSampleMat]) {
      enqueue(extraMat, false, false, bgQueue, bootUseRT, true);
      if (extraMat !== beamSampleMat && extraMat !== plainLambertTransp) {
        enqueue(extraMat, false, true, bgQueue, bootUseRT, true);
      }
    }

    if (altRT) {
      const altUseRT = !bootUseRT;
      for (const spec of coreSpecs) {
        enqueue(spec.mat, spec.isInstanced, spec.receiveShadow, bgQueue, altUseRT, false);
      }
      if (this.inkPipeline?.quadMesh && this.inkPipeline?.quadScene && this.inkPipeline?.quadCam) {
        bgQueue.push({ postWarm: true });
      }
    }

    this._prewarmCoreQueue = coreQueue;
    this._prewarmBgQueue = bgQueue;
    this._prewarmTotalCore = coreQueue.length;
    this._prewarmDoneCore = 0;
  }

  _stepShaderPrewarmQueue(queue, maxItems = 1, budgetMs = 14) {
    if (!queue || queue.length === 0 || !this.renderer || !this.camera || !this.scene) return 0;
    const t0 = performance.now();
    const prevRT = this.renderer.getRenderTarget();
    const offscreenRT = this.inkPipeline?.getOffscreenRenderTarget?.() || null;
    let compiled = 0;
    try {
      while (queue.length > 0 && compiled < maxItems) {
        const item = queue.shift();
        try {
          if (item?.postWarm) {
            const pipe = this.inkPipeline;
            if (pipe?.quadMesh && pipe?.quadScene && pipe?.quadCam) {
              if (pipe.blurMat) {
                pipe.quadMesh.material = pipe.blurMat;
                this.renderer.setRenderTarget(pipe.blurRtA);
                this.renderer.compile(pipe.quadScene, pipe.quadCam);
              }
              if (pipe.quadMat) {
                pipe.quadMesh.material = pipe.quadMat;
                this.renderer.setRenderTarget(null);
                this.renderer.compile(pipe.quadScene, pipe.quadCam);
              }
            }
          } else if (item?.probe) {
            this.renderer.setRenderTarget(item.useRT ? offscreenRT : null);
            this.renderer.compile(item.probe, this.camera, this.scene);
          }
        } catch (err) {
          console.warn('[ShaderPrewarm] 预热跳过:', err);
        }
        compiled++;
        if (queue.length > 0 && performance.now() - t0 >= budgetMs) break;
      }
    } finally {
      this.renderer.setRenderTarget(prevRT);
    }
    return compiled;
  }

  _disposePrewarmProbes() {
    this._prewarmCoreQueue = [];
    this._prewarmBgQueue = [];
    if (this._prewarmGeos) {
      this._prewarmGeos.probeGeo?.dispose?.();
      this._prewarmGeos.probeVcolGeo?.dispose?.();
      this._prewarmGeos = null;
    }
  }

  initScene() {
    const wrap = document.getElementById('canvas-wrap');
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });
    const glCtx = this.renderer.getContext?.();
    let gpuRendererStr = '';
    if (glCtx) {
      try {
        const dbg = glCtx.getExtension?.('WEBGL_debug_renderer_info');
        gpuRendererStr = dbg
          ? String(glCtx.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '')
          : String(glCtx.getParameter(glCtx.RENDERER) || '');
      } catch {
        gpuRendererStr = '';
      }
    }
    const initTier = detectInitialQualityTier(gpuRendererStr, false);
    this._autoInitialQualityTier = initTier;
    this.qualityGov = new AdaptiveQualityGovernor({ initialTier: initTier, compactMode: false });
    const initScale = computeRenderScale(window.innerWidth, window.innerHeight, window.devicePixelRatio || 1, this.qualityGov.getProfile());
    this.renderer.setPixelRatio(initScale);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    wrap.appendChild(this.renderer.domElement);

    setTextureAnisotropy(Math.min(8, this.renderer.capabilities?.getMaxAnisotropy?.() || 4));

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
    this.waterSys.attachToSeabedMaterial(this.baseRig.seabedMat);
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
    this.tunnelLight.visible = true;
    this.scene.add(this.tunnelLight);
    this.applyQualityProfile(this.qualityGov.getProfile());
  }

  renderSceneFrame() {
    const nightAmt = this.atmosphere?.currentNightAmt || 0;
    const sunsetAmt = this.atmosphere?.currentSunsetAmt || 0;
    setInkOutlineUniforms({
      enabled: this.inkPipeline ? this.inkPipeline.inkEnabled : true,
      nightAmt,
      sunsetAmt,
    });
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
    const dpr = computeRenderScale(window.innerWidth, window.innerHeight, window.devicePixelRatio || 1, profile);
    this.renderer.setPixelRatio(dpr);
    this.inkPipeline?.setSize(
      window.innerWidth,
      window.innerHeight,
      dpr,
      Boolean(profile.halfResInk),
      profile.inkSamples ?? 0
    );
    if (profile.shadowMapSize && this.atmosphere?.setShadowMapSize?.(profile.shadowMapSize)) {
      this.requestShadowRefresh();
    }
    const el = document.getElementById('quality-status-readout');
    if (el) {
      el.textContent = profile.isManual
        ? `当前：手动锁定 · ${profile.label}`
        : `当前：自动 · ${profile.label}`;
    }
    const sel = document.getElementById('sel-quality-mode');
    if (sel && profile.mode) {
      sel.value = profile.mode;
    }
    this.waterSys?.setQualityTier(profile.tier, profile.waterSimHz);
  }

  setQualityMode(mode, withToast = false) {
    const norm = normalizeQualityMode(mode);
    this.state.prefs.qualityMode = norm;
    const qp = this.qualityGov?.setQualityMode?.(norm, this._autoInitialQualityTier);
    if (qp) {
      this.applyQualityProfile(qp);
    }
    if (withToast && qp) {
      this.scheduleAutoSave();
      const msg = qp.isManual
        ? `画质已锁定：${qp.label}`
        : `已切回自动画质（当前：${qp.label}）`;
      this.showToast('🎨', msg);
    }
  }

  bootWorld(reusePreloaded = false) {
    let loaded = this._bootLoadedFromStorage;
    if (!reusePreloaded) {
      loaded = this.state.loadFromLocalStorage();
      if (!loaded) {
        this.state.loadPreset('bottle');
      }
      this._bootLoadedFromStorage = loaded;
    }
    this.applyLoadedStateAndPrefs(false);
    if (loaded && this.state.lastMigrationResult?.futureVersionWarning) {
      this._shownFutureVersionToast = true;
      this.showToast('⚠️', '存档来自更新版本，已兼容载入');
    }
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
        const savePrefix = DesktopBridge._resolveSavePrefix?.() || '';
        try {
          const localKeys = [];
          for (let i = 0; i < window.localStorage.length; i++) {
            const k = window.localStorage.key(i);
            if (k && shouldRemoveKeyForEdition(k, savePrefix)) localKeys.push(k);
          }
          for (const k of localKeys) window.localStorage.removeItem(k);

          const sessKeys = [];
          for (let i = 0; i < window.sessionStorage.length; i++) {
            const k = window.sessionStorage.key(i);
            if (k && (k === 'shiooto_intro_seen_v1' || shouldRemoveKeyForEdition(k, savePrefix))) sessKeys.push(k);
          }
          for (const k of sessKeys) window.sessionStorage.removeItem(k);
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
      if (this.state.lastMigrationResult?.futureVersionWarning && !this._shownFutureVersionToast) {
        this._shownFutureVersionToast = true;
        this.showToast('⚠️', '存档来自更新版本，已兼容载入');
      }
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

  async preloadModelsAsync() {
    const loadedIds = await preloadModelAssets();
    if (!loadedIds.length || this._stopped) return;
    const loadedSet = new Set(loadedIds);
    const hasHouseLoaded = loadedIds.some(id => id.startsWith('house_'));
    const hasPropLoaded = loadedIds.some(id => id.startsWith('prop_'));
    const affected = [];
    for (let z = 0; z < GRID_SIZE; z++) {
      for (let x = 0; x < GRID_SIZE; x++) {
        const tile = this.state.getTile(x, z);
        const bType = tile?.building?.type;
        if (
          (bType && (loadedSet.has(bType) || (bType === 'house' && hasHouseLoaded))) ||
          (hasPropLoaded && (tile?.road || tile?.level === 0))
        ) {
          affected.push([x, z]);
        }
      }
    }
    if (affected.length > 0) {
      this.rebuildAffectedRegion(affected, [], false);
      this.requestShadowRefresh();
    }
    if (loadedIds.some(id => id.startsWith('train_'))) {
      this.trainSys?.setAllTrainsSkin(this.currentSkin, this.state);
      this.requestShadowRefresh();
    }
  }

  syncPrefsToState(styleOverride = null) {
    const p = this.state.prefs;
    p.renderStyle = styleOverride || '3d';
    p.timeMode = this.atmosphere.timeMode;
    p.weatherMode = this.atmosphere.weatherMode;
    p.seasonMode = this.atmosphere.seasonMode || 'spring';
    p.trainCount = this.trainCount;
    p.currentSkin = this.currentSkin;
    p.speedMult = this.trainSys.speedMultiplier;
    p.compactMode = document.body.classList.contains('compact-mode');
    p.inkOutline = this.inkPipeline ? this.inkPipeline.inkEnabled : Boolean(p.inkOutline !== false);
    p.dofEnabled = this.inkPipeline ? this.inkPipeline.dofEnabled : Boolean(p.dofEnabled !== false);
    p.qualityMode = normalizeQualityMode(this.qualityGov?.manualMode || p.qualityMode);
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
    this.setSeasonMode(p.seasonMode || 'spring', false, true);
    this.setBackdropMode(p.backdropMode || 'studio', false, true);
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
    const dofOn = Boolean(p.dofEnabled);
    this.inkPipeline?.setInkEnabled(inkOn);
    this.inkPipeline?.setDofEnabled(dofOn);
    document.getElementById('btn-ink-toggle')?.classList.toggle('active', inkOn);
    document.getElementById('btn-dof-toggle')?.classList.toggle('active', dofOn);
    this.applyCompactMode(Boolean(p.compactMode), syncNativeWindow);
    this.setQualityMode(p.qualityMode || 'auto', false);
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
      this.audio.setSetting(k, v, { silent: true });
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

  setSeasonMode(mode, saveNow = true, instant = false) {
    const norm = normalizeSeasonMode(mode);
    this.atmosphere.setSeasonMode(norm, instant);
    this.state.prefs.seasonMode = norm;
    document.querySelectorAll('#season-seg .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.season === norm));
    if (saveNow) {
      this.scheduleAutoSave();
      this.showToast('🍃', `季节氛围：${SEASON_LABELS[norm]}`);
    }
  }

  setBackdropMode(mode, saveNow = true, instant = false) {
    const norm = mode === 'sky' ? 'sky' : 'studio';
    this.atmosphere.setBackdropMode(norm, instant);
    this.state.prefs.backdropMode = norm;
    document.querySelectorAll('#backdrop-seg .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.backdrop === norm));
    if (saveNow) {
      this.scheduleAutoSave();
      this.showToast(norm === 'studio' ? '🎞️' : '☁️', norm === 'studio' ? '背景：极简微缩展台' : '背景：海岸晴空');
    }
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
    const dpr = computeRenderScale(w, h, window.devicePixelRatio || 1, prof);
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
    this.qualityGov?.resetSettle?.(18);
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
    this.qualityGov?.resetSettle?.(18);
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
    if (this._bootCurtainTimer) {
      clearTimeout(this._bootCurtainTimer);
      this._bootCurtainTimer = 0;
    }
    this._disposePrewarmProbes();
    this.staticBatchMgr?.dispose();
    this.trainSys?.dispose?.();
    this.sceneEffects?.dispose?.();
    this.travelerSys?.dispose?.();
    this.audio?.dispose?.();
  }

  initUI() {
    const edition = getEditionConfig();
    if (!edition.allowMultiSlots) {
      document.getElementById('save-slots-section')?.classList.add('hidden');
    }
    if (!edition.allowExport) {
      document.querySelector('.share-code-row')?.classList.add('hidden');
      document.getElementById('btn-export-json')?.classList.add('hidden');
      document.getElementById('input-import-json')?.closest('label')?.classList.add('hidden');
    }
    if (edition.mode === 'demo') {
      document.querySelector('.preset-btn[data-preset="valley"]')?.classList.add('hidden');
      document.querySelectorAll('.grow-theme-btn[data-grow-theme="onsen_valley"], .grow-theme-btn[data-grow-theme="lighthouse_harbor"], .grow-theme-btn[data-grow-theme="starry_grand"]').forEach(el => {
        el.classList.add('hidden');
      });
    }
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

  animate() {
    if (this._stopped) return;
    requestAnimationFrame(() => this.animate());
    if (document.hidden) {
      this.clock.getDelta();
      return;
    }
    if (isIntroScreenOpen()) {
      this.clock.getDelta();
      if (!this._introWarmupRendered) {
        this._introWarmupRendered = true;
        this.renderer.shadowMap.needsUpdate = true;
        this.renderSceneFrame();
      } else if (this._prewarmBgQueue.length > 0) {
        this._stepShaderPrewarmQueue(this._prewarmBgQueue, 1, 10);
        if (this._prewarmBgQueue.length === 0) {
          this._disposePrewarmProbes();
          this.bootState.fullyReady = true;
        }
      }
      return;
    }
    if (this._prewarmBgQueue.length > 0 && this.animatingTiles.size === 0) {
      this._prewarmBgTick = (this._prewarmBgTick + 1) % 3;
      if (this._prewarmBgTick === 0) {
        this._stepShaderPrewarmQueue(this._prewarmBgQueue, 1, 10);
        if (this._prewarmBgQueue.length === 0) {
          this._disposePrewarmProbes();
          this.bootState.fullyReady = true;
        }
      }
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
          this.state.prefs.autoCycleMode,
          this.atmosphere.seasonMode
        );
        if (next.timeChanged) this.setTimeMode(next.timeMode, false);
        if (next.weatherChanged) this.setWeatherMode(next.weatherMode, false);
        if (next.seasonChanged) this.setSeasonMode(next.seasonMode, false, false);
        this.scheduleAutoSave();
        const hint = [
          next.timeChanged ? TIME_LABELS[next.timeMode] : '',
          next.seasonChanged ? SEASON_LABELS[next.seasonMode] : '',
          next.weatherChanged ? WEATHER_LABELS[next.weatherMode] : '',
        ].filter(Boolean).join(' · ');
        if (hint) this.showToast('🔄', `时序流转：${hint}`);
      }
    }

    if (!this.waterSys) {
      this.baseRig.updateWater(this.elapsedTime);
    }
    this.atmosphere.update(dt, this.elapsedTime, this.camera?.position, this.state);
    this.sceneEffects?.update?.(
      dt,
      this.atmosphere?.timeMode || 'day',
      this.activeScenes,
      this.state,
      this.audio,
      this.atmosphere?.weatherMode || 'clear',
      this.camera?.position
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
        onPossessFootstep: (surface, foot, seed) => this.audio.playFootstep(surface, foot, seed),
        onStationStop: headPos => {
          if (isIntroScreenOpen()) return;
          this.audio.playStationChime();
          this.state.totalTrips += 1;
          this.syncDiscoveryAndWishes(false);
          this.travelerSys?.notifyStationStop(headPos, this.state);
          this.trainSys?.triggerHornWave(
            { headPos },
            this.state,
            this.dynamicRefs,
            this.elapsedTime,
            {
              isStationArrival: true,
              timeMode: this.atmosphere?.timeMode || 'day',
              weatherMode: this.atmosphere?.weatherMode || 'clear',
              activeScenes: this.activeScenes || [],
              onSakuraPetalBurst: (wx, wy, wz, cnt) => this.atmosphere?.burstPetals?.(wx, wy, wz, cnt),
              onVillagerEmote: (wx, wy, wz, emoji) => this.showVillagerEmote(wx, wy, wz, emoji),
              onOnsenBurst: (wx, wy, wz, cnt) => this.sceneEffects?.burstOnsenSteam?.(wx, wy, wz, cnt),
            }
          );
          this.renderTravelerPill();
          this.scheduleAutoSave();
        },
        onBoardTrain: tr => {
          this.audio.playStationChime();
          this.startBoardTrainWalkIn?.(tr);
        },
        onAlightTrain: tr => {
          this.audio.playStationChime();
          this.startAlightTrainWalkOut?.(tr);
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
        onSteamPuff: (x, y, z, s = 1.0) => this.atmosphere.spawnSteam(x, y, z, 0.85 * s),
        onOnsenSteam: (x, y, z, s = 1.0) => this.atmosphere.spawnSteam(x, y, z, s),
        onSakuraPetalBurst: (wx, wy, wz, cnt) => this.atmosphere?.burstPetals?.(wx, wy, wz, cnt),
        onFestivalFirework: (wx, wz) => this.sceneEffects?.launchManualFirework?.(wx, wz, this.atmosphere?.timeMode || 'day', this.audio),
        onCapeFireflies: (wx, wy, wz) => this.sceneEffects?.burstCapeFireflies?.(wx, wy, wz, this.audio, this.atmosphere?.timeMode || 'day'),
        envMood: {
          timeMode: this.atmosphere?.timeMode || 'day',
          weatherMode: this.atmosphere?.weatherMode || 'clear',
          seasonMode: this.atmosphere?.seasonMode || 'spring',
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
      if (this.camTween.viaPos) {
        const inv = 1 - k;
        this.camera.position.set(
          inv * inv * this.camTween.fromPos.x + 2 * inv * k * this.camTween.viaPos.x + k * k * this.camTween.toPos.x,
          inv * inv * this.camTween.fromPos.y + 2 * inv * k * this.camTween.viaPos.y + k * k * this.camTween.toPos.y,
          inv * inv * this.camTween.fromPos.z + 2 * inv * k * this.camTween.viaPos.z + k * k * this.camTween.toPos.z
        );
      } else {
        this.camera.position.lerpVectors(this.camTween.fromPos, this.camTween.toPos, k);
      }
      this.controls.target.lerpVectors(this.camTween.fromTarget, this.camTween.toTarget, k);
      let projDirty = false;
      if (Number.isFinite(this.camTween.toFov)) {
        this.camera.fov = this.camTween.fromFov + (this.camTween.toFov - this.camTween.fromFov) * k;
        projDirty = true;
      }
      if (Number.isFinite(this.camTween.toNear)) {
        this.camera.near = this.camTween.fromNear + (this.camTween.toNear - this.camTween.fromNear) * k;
        projDirty = true;
      }
      if (projDirty) this.camera.updateProjectionMatrix();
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

    const baseShadowStep = Math.max(1, this.qualityGov.getProfile()?.shadowRefreshStep || 1);
    const shadowStep = !this.atmosphere?._timeConverged ? Math.max(4, baseShadowStep) : baseShadowStep;
    this._shadowFrame = (this._shadowFrame + 1) % shadowStep;
    if (this._shadowFrame === 0) {
      const hasDynamicShadowMover =
        this.animatingTiles.size > 0 ||
        !this.atmosphere?._timeConverged ||
        (this.trainSys?.trains || []).some(tr => tr && tr.active && tr.phase === 'inside' && tr.stopTimer <= 0);
      if (hasDynamicShadowMover) {
        this.renderer.shadowMap.needsUpdate = true;
      }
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

installAppInputMethods(DioramaApp.prototype);
installAppBuildToolsMethods(DioramaApp.prototype);
installAppCameraMethods(DioramaApp.prototype);
installAppTravelerUiMethods(DioramaApp.prototype);
installAppSaveSlotsMethods(DioramaApp.prototype);

window.addEventListener('DOMContentLoaded', () => {
  window.__dioramaApp = new DioramaApp();
});
