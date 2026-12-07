import {
  DIR_N,
  DIR_E,
  DIR_S,
  DIR_W,
  DIR_INFO,
  DIRS,
  TOOLS,
  PALETTES,
  TRAIN_SKINS,
  TRAIN_SKIN_MAP,
  DISCOVERIES,
  WISHES,
  POSTCARD_STAMPS,
  MOOD_BADGES,
} from '../constants.js';
import { WorldState } from '../worldState.js';
import {
  sampleTileSegment,
  getSegmentArcLength,
  pickExitDir,
  findBestSpawnTrack,
  isSwitchTile,
  maskToDirs,
  isInsideBottle,
  PORTAL_WEST,
  PORTAL_EAST,
} from '../railGraph.js';
import { MOTION_EASE, AdaptiveQualityGovernor } from '../motionAndQuality.js';
import {
  computeHoverPreview,
  pickSampleFromTile,
  createIdlePowerLimiter,
  syncTopBannerBodyClass,
} from '../uxHelpers.js';
import { encodeShareCode, decodeShareCode } from '../shareCodec.js';
import { planThemedTown } from '../townGrower.js';
import { AudioEngine } from '../audioEngine.js';
import { scanDiscoveriesAndWishes } from '../discoveryAndWishes.js';
import { captureCanvasPostcardDataUrl, downloadDataUrl } from '../postcard.js';
import { SpriteStackRenderer } from './renderer.js';
import { Pixel3dCamView } from './pixel3dCam.js';
import { VOX } from './sliceAtlas.js';
import { DesktopBridge } from '../desktopBridge.js';
import {
  initIntroScreen,
  openIntroScreen,
  closeIntroScreenSilently,
  refreshIntroSummary,
  isIntroScreenOpen,
} from '../introScreen.js';
import {
  TIME_LABELS,
  WEATHER_LABELS,
  computeNextCycleStep,
  renderTravelerAvatar,
  renderWishListContent,
  renderPostcardsCollection,
  showTravelerCardModal,
  syncCycleControlsUi,
  updateSpacePillUi,
} from '../sharedUi.js';

const PRESET_META = [
  { id: 'bottle', title: '🫧 瓶中浮空站台', desc: '基础绿岛、海滨短线、小车站与东西天际球门，等你亲手架桥穿山点亮旅人心愿' },
  { id: 'valley', title: '🌸 樱花溪谷', desc: '曲折碧海溪谷穿过双侧丘陵与樱林，适合架桥铺通穿球天际线' },
  { id: 'blank', title: '🌊 静谧碧海', desc: '纯净玻璃球海面配中心小礁石，从零打造属于你的云端停靠站' },
];

const TRIP_ICONS = ['🍜', '♨️', '🌸', '📷', '⛩️', '🍡'];

class StackTrainRunner {
  constructor(id, skinId) {
    this.id = id;
    this.skinId = skinId;
    this.skin = TRAIN_SKIN_MAP[skinId] || TRAIN_SKIN_MAP.enoden;

    this.phase = 'inside'; // 'approach' | 'inside' | 'depart' | 'wait'
    this.portalSide = 'west'; // 'west' | 'east'
    this.gx = 0;
    this.gz = 0;
    this.entryDir = 0;
    this.exitDir = 0;
    this.t = 0;
    this.active = false;

    this.waitTimer = 0;
    this.stopTimer = 0;
    this.pendingStationStop = false;
    this.lastStationKey = '';
    this.bounceTimer = 0;
    this.smokeTimer = 0;
    this.clackAccum = 0;

    this.totalDist = 0;
    this.trail = [];
    this.head = { wx: -8.5, wz: -0.5, tx: 1, tz: 0 };
  }

  setSkin(skinId) {
    this.skinId = skinId;
    this.skin = TRAIN_SKIN_MAP[skinId] || TRAIN_SKIN_MAP.enoden;
  }

  canEnterPortal(state, side) {
    const p = side === 'west' ? PORTAL_WEST : PORTAL_EAST;
    const tile = state.getTile(p.gx, p.gz);
    if (!tile || !(tile.trackMask & p.dir)) return false;
    // 确保门洞格往岛内至少还有连通或者自身是一段有效轨道
    return maskToDirs(tile.trackMask).length >= 1;
  }

  startFromPortal(state, side, initialAdvance = 0) {
    this.portalSide = side;
    this.phase = 'approach';
    this.active = true;
    this.stopTimer = 0;
    this.pendingStationStop = false;
    this.lastStationKey = '';
    this.trail = [];
    this.totalDist = 0;

    const sign = side === 'west' ? 1 : -1;
    const startWx = side === 'west' ? -9.8 : 9.8;
    this.head = { wx: startWx, wz: -0.5, tx: sign, tz: 0 };

    for (let k = 24; k >= 0; k--) {
      const back = k * 0.05;
      this.trail.push({
        s: -back,
        wx: this.head.wx - this.head.tx * back,
        wz: this.head.wz,
        tx: this.head.tx,
        tz: 0,
      });
    }

    if (initialAdvance > 0) {
      this.advanceStep(state, initialAdvance);
    }
    return true;
  }

  placeOnTrack(state, offsetSteps = 0) {
    // 优先在穿球天际线上错位生成，第0列车一开局就正准备入球经过站台
    if (this.canEnterPortal(state, 'west')) {
      return this.startFromPortal(state, 'west', 1.6 + offsetSteps * 1.1);
    }
    if (this.canEnterPortal(state, 'east')) {
      return this.startFromPortal(state, 'east', 1.6 + offsetSteps * 1.1);
    }

    const start = findBestSpawnTrack(state);
    if (!start) {
      this.active = false;
      return false;
    }
    this.phase = 'inside';
    this.gx = start.gx;
    this.gz = start.gz;
    this.entryDir = start.entryDir;
    this.exitDir = start.exitDir;
    this.t = 0.25;
    this.active = true;
    this.stopTimer = 0;
    this.lastStationKey = '';
    this.trail = [];
    this.totalDist = 0;

    for (let i = 0; i < offsetSteps; i++) {
      this.advanceStep(state, 0.55);
    }

    const cur = sampleTileSegment(this.gx, this.gz, this.entryDir, this.exitDir, this.t);
    this.head = { wx: cur.wx, wz: cur.wz, tx: cur.tx, tz: cur.tz };

    for (let k = 24; k >= 0; k--) {
      const back = k * 0.05;
      this.trail.push({
        s: -back,
        wx: cur.wx - cur.tx * back,
        wz: cur.wz - cur.tz * back,
        tx: cur.tx,
        tz: cur.tz,
      });
    }
    return true;
  }

  recordTrailPoint() {
    const last = this.trail[this.trail.length - 1];
    if (!last || this.totalDist - last.s >= 0.03) {
      this.trail.push({ s: this.totalDist, ...this.head });
      if (this.trail.length > 120) this.trail.shift();
    }
  }

  advanceStep(state, stepDist) {
    if (!this.active) return;
    let remaining = stepDist;
    let guard = 0;

    while (remaining > 0.0001 && guard < 24) {
      guard++;

      if (this.phase === 'approach') {
        const sign = this.portalSide === 'west' ? 1 : -1;
        const gateX = this.portalSide === 'west' ? -7.0 : 7.0;
        const distToGate = Math.abs(gateX - this.head.wx);
        if (remaining < distToGate) {
          this.head.wx += sign * remaining;
          this.totalDist += remaining;
          this.recordTrailPoint();
          remaining = 0;
        } else {
          this.head.wx = gateX;
          this.totalDist += distToGate;
          this.recordTrailPoint();
          remaining -= distToGate;

          const portal = this.portalSide === 'west' ? PORTAL_WEST : PORTAL_EAST;
          const tile = state.getTile(portal.gx, portal.gz);
          if (!tile || !(tile.trackMask & portal.dir)) {
            this.phase = 'depart';
            this.head.tx = -sign;
            continue;
          }
          this.phase = 'inside';
          this.gx = portal.gx;
          this.gz = portal.gz;
          this.entryDir = portal.dir;
          this.exitDir = pickExitDir(tile, this.entryDir);
          this.t = 0;
          this.checkStationArrival(state);
        }
        continue;
      }

      if (this.phase === 'depart') {
        const sign = this.head.tx >= 0 ? 1 : -1;
        const endX = sign > 0 ? 11.2 : -11.2;
        const distToEnd = Math.abs(endX - this.head.wx);
        if (remaining < distToEnd) {
          this.head.wx += sign * remaining;
          this.totalDist += remaining;
          this.recordTrailPoint();
          remaining = 0;
        } else {
          this.phase = 'wait';
          this.waitTimer = 0.7;
          remaining = 0;
        }
        continue;
      }

      if (this.phase === 'wait') {
        remaining = 0;
        continue;
      }

      // 'inside' 岛内运行阶段
      const tile = state.getTile(this.gx, this.gz);
      if (!tile || !tile.trackMask) {
        this.placeOnTrack(state, this.id * 4);
        return;
      }
      const arcLen = Math.max(0.25, getSegmentArcLength(this.entryDir, this.exitDir));
      const dtFrac = remaining / arcLen;
      if (this.t + dtFrac < 1) {
        this.t += dtFrac;
        remaining = 0;
        const cur = sampleTileSegment(this.gx, this.gz, this.entryDir, this.exitDir, this.t);
        this.head = { wx: cur.wx, wz: cur.wz, tx: cur.tx, tz: cur.tz };
        this.totalDist += dtFrac * arcLen;
        this.recordTrailPoint();
      } else {
        const used = (1 - this.t) * arcLen;
        remaining -= used;
        this.totalDist += used;

        if (this.exitDir === 0) {
          this.stopTimer = 0.9;
          const prevEntry = this.entryDir;
          this.entryDir = 0;
          this.exitDir = prevEntry;
          this.t = 0.04;
          const cur = sampleTileSegment(this.gx, this.gz, this.entryDir, this.exitDir, this.t);
          this.head = { wx: cur.wx, wz: cur.wz, tx: cur.tx, tz: cur.tz };
          this.recordTrailPoint();
          return;
        }

        // 检查是否正从西或东玻璃球门穿出！
        if (this.gx === PORTAL_WEST.gx && this.gz === PORTAL_WEST.gz && this.exitDir === DIR_W) {
          this.phase = 'depart';
          this.head = { wx: -7.0, wz: -0.5, tx: -1, tz: 0 };
          this.recordTrailPoint();
          continue;
        }
        if (this.gx === PORTAL_EAST.gx && this.gz === PORTAL_EAST.gz && this.exitDir === DIR_E) {
          this.phase = 'depart';
          this.head = { wx: 7.0, wz: -0.5, tx: 1, tz: 0 };
          this.recordTrailPoint();
          continue;
        }

        const info = DIR_INFO[this.exitDir];
        const nx = this.gx + info.dx;
        const nz = this.gz + info.dz;
        const nextTile = state.getTile(nx, nz);
        if (!nextTile || !(nextTile.trackMask & info.opp)) {
          this.stopTimer = 0.85;
          const oldEntry = this.entryDir;
          this.entryDir = this.exitDir;
          this.exitDir = oldEntry;
          this.t = 0.02;
          const cur = sampleTileSegment(this.gx, this.gz, this.entryDir, this.exitDir, this.t);
          this.head = { wx: cur.wx, wz: cur.wz, tx: cur.tx, tz: cur.tz };
          this.recordTrailPoint();
          return;
        }
        this.gx = nx;
        this.gz = nz;
        this.entryDir = info.opp;
        this.exitDir = pickExitDir(nextTile, this.entryDir);
        this.t = 0;
        const cur = sampleTileSegment(this.gx, this.gz, this.entryDir, this.exitDir, 0);
        this.head = { wx: cur.wx, wz: cur.wz, tx: cur.tx, tz: cur.tz };
        this.recordTrailPoint();
        this.checkStationArrival(state);
      }
    }
  }

  checkStationArrival(state) {
    const key = `${this.gx},${this.gz}`;
    if (key === this.lastStationKey) return;
    for (const dir of DIRS) {
      const info = DIR_INFO[dir];
      const nb = state.getTile(this.gx + info.dx, this.gz + info.dz);
      if (nb?.building?.type === 'station') {
        this.pendingStationStop = true;
        this.lastStationKey = key;
        return;
      }
    }
    this.lastStationKey = '';
  }

  flipDirection() {
    if (!this.active) return;
    if (this.phase === 'inside') {
      const oe = this.entryDir;
      const ox = this.exitDir;
      this.entryDir = ox;
      this.exitDir = oe;
      this.t = 1 - this.t;
      this.stopTimer = 0.15;
    } else if (this.phase === 'approach') {
      this.phase = 'depart';
      this.head.tx = -this.head.tx;
    } else if (this.phase === 'depart') {
      this.phase = 'approach';
      this.head.tx = -this.head.tx;
    }
  }

  sampleTrailAt(targetS) {
    const arr = this.trail;
    if (arr.length === 0) return this.head;
    if (targetS <= arr[0].s) return arr[0];
    if (targetS >= arr[arr.length - 1].s) return arr[arr.length - 1];
    for (let i = arr.length - 2; i >= 0; i--) {
      if (arr[i].s <= targetS) {
        const a = arr[i];
        const b = arr[i + 1];
        const alpha = (targetS - a.s) / (b.s - a.s || 1);
        const tx = a.tx + (b.tx - a.tx) * alpha;
        const tz = a.tz + (b.tz - a.tz) * alpha;
        const len = Math.hypot(tx, tz) || 1;
        return {
          wx: a.wx + (b.wx - a.wx) * alpha,
          wz: a.wz + (b.wz - a.wz) * alpha,
          tx: tx / len,
          tz: tz / len,
        };
      }
    }
    return arr[0];
  }

  getCarPositions() {
    if (!this.active || this.phase === 'wait') return [];
    const bounceZ = this.bounceTimer > 0 ? Math.sin((this.bounceTimer / 0.35) * Math.PI) * 2.2 : 0;
    const list = [{ ...this.head, bounceZ }];
    if ((this.skin.cars || 1) > 1) {
      const rear = this.sampleTrailAt(this.totalDist - 0.85);
      list.push({ ...rear, bounceZ });
    }
    return list;
  }

  update(dt, state, speedMult, callbacks) {
    if (!this.active) return;
    if (this.bounceTimer > 0) this.bounceTimer = Math.max(0, this.bounceTimer - dt);

    if (this.phase === 'wait') {
      this.waitTimer -= dt * Math.max(0.4, speedMult);
      if (this.waitTimer <= 0) {
        if (this.canEnterPortal(state, 'west')) this.startFromPortal(state, 'west', 0);
        else if (this.canEnterPortal(state, 'east')) this.startFromPortal(state, 'east', 0);
        else this.placeOnTrack(state, 0);
      }
      return;
    }

    if (this.phase === 'inside' && this.pendingStationStop && this.t >= 0.42) {
      this.pendingStationStop = false;
      this.stopTimer = 2.0;
      if (callbacks?.onStationStop) callbacks.onStationStop(this);
    }

    if (this.stopTimer > 0) {
      this.stopTimer = Math.max(0, this.stopTimer - dt);
    } else if (speedMult > 0.01) {
      const dist = 1.5 * speedMult * dt;
      this.advanceStep(state, dist);
      this.clackAccum += dist;
      if (this.clackAccum >= 0.95 && this.phase === 'inside') {
        this.clackAccum -= 0.95;
        if (callbacks?.onRailClack) callbacks.onRailClack(speedMult);
      }
    }

    if (this.skin.isSteam && speedMult > 0.05 && this.stopTimer <= 0 && Math.abs(this.head.wx) < 8.5) {
      this.smokeTimer += dt * (0.8 + speedMult);
      if (this.smokeTimer >= 0.25) {
        this.smokeTimer = 0;
        if (callbacks?.onSteamPuff) callbacks.onSteamPuff(this.head.wx * VOX, this.head.wz * VOX);
      }
    }
  }
}

class SpriteStackApp {
  constructor() {
    this.canvas = document.getElementById('stack-canvas');
    this.renderer = new SpriteStackRenderer(this.canvas);
    this.state = new WorldState();
    this.audio = new AudioEngine();

    this.currentTool = 'interact';
    this.currentColor = PALETTES[0].id;
    this.currentSkin = 'enoden';
    this.trainCount = 1;
    this.activeTrainIdx = 0;
    this.speedMult = 1.0;

    this.viewOptions = {
      cameraYaw: -0.28,
      zoom: 1.42,
      tiltSquash: 0.56,
      sliceStep: 1.00,
      pixelMode: 'hd',
      timeMode: 'night',
      weatherMode: 'sakura',
      panX: 0,
      panY: 0,
      hoverCell: null,
      hoverPreview: null,
      hideHover: false,
      compactMode: false,
      qualityTier: 3,
      dprCap: 1.5,
    };

    this.qualityGov = new AdaptiveQualityGovernor({ initialTier: 3, compactMode: false });
    this.powerLimiter = createIdlePowerLimiter();
    this.ssTween = null;
    this._pendingHoverEvt = null;
    this.roamMode = false;
    this.roamKeys = new Set();
    this.roamSpots = [];
    this.roamSpotIdx = 0;
    this.savedRoamView = null;
    this.roamTargetPan = null;
    this.growJob = null;
    this.growStepTimer = 0;

    this.autoSpin = false;
    this.chaseCam = false;
    this.worldRevision = 0;
    this.pixel3dCam = new Pixel3dCamView(document.getElementById('pixel3d-wrap'));
    this.pixel3dCam.onToyInteract = (ud, point) => this.handlePixel3dToyInteract(ud, point);
    this.pixel3dCam.onTunnelStateChange = inTunnel => this._syncFollowBannerLabel(inTunnel);
    this.wishCollapsed = false;
    this.labCollapsed = false;
    this.spaceInteractHeld = false;
    this.autoCycleElapsed = 0;
    this.galleryStyle = 'ss';
    this._isSwitchingStyle = false;
    this._stopped = false;
    this.lastPostcardUrl = '';
    this.lastSaveTimer = null;
    this.lastScanResult = null;

    this.trains = [];

    this.dragMode = null;
    this.pointerDownPos = { x: 0, y: 0 };
    this.lastPointerPos = { x: 0, y: 0 };
    this.lastPaintCell = null;
    this.strokeHistoryPushed = false;

    this.initUI();
    this.bootWorld();
    this.applyQualityProfile(this.qualityGov.getProfile());
    initIntroScreen(this._buildIntroOpts());
    this.bindEvents();
    this.hydrateDesktopAsync();

    this.lastTs = performance.now();
    this.elapsed = 0;
    requestAnimationFrame(ts => this.loop(ts));
  }

  bootWorld() {
    const loaded = this.state.loadFromLocalStorage();
    if (!loaded) {
      this.state.loadPreset('bottle');
      this.state.prefs.timeMode = 'night';
    }
    this.applyLoadedStateAndPrefs(false);
  }

  _buildIntroOpts() {
    return {
      currentStyle: 'ss',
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
        if (style !== 'ss') {
          this.switchToRenderStyle(style);
          return;
        }
        this.scheduleAutoSave();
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
    p.renderStyle = styleOverride || 'ss';
    p.timeMode = this.viewOptions.timeMode;
    p.weatherMode = this.viewOptions.weatherMode;
    p.trainCount = this.trainCount;
    p.currentSkin = this.currentSkin;
    p.speedMult = this.speedMult;
    p.compactMode = document.body.classList.contains('compact-mode');
    p.audio = { ...this.audio.settings };
  }

  applyLoadedStateAndPrefs(syncNativeWindow = false) {
    const p = this.state.prefs;
    this.trainCount = Math.max(1, Math.min(p.trainCount || 1, this.state.maxTrainSlots || 1));
    this.currentSkin = this.state.unlockedSkins.has(p.currentSkin) ? p.currentSkin : 'enoden';
    this.speedMult = Number.isFinite(p.speedMult) ? p.speedMult : 1.0;

    this._markWorldDirty();
    this.renderer.bakeWorld(this.state);
    this.ensureTrainCount(this.trainCount);
    for (const tr of this.trains) tr.setSkin(this.currentSkin);

    this.setTimeMode(p.timeMode || 'day', false);
    this.setWeatherMode(p.weatherMode || 'sakura', false);
    this.setAudioUiFromPrefs(p.audio);

    const rngSpeed = document.getElementById('rng-speed');
    if (rngSpeed) {
      rngSpeed.value = String(this.speedMult);
      document.getElementById('lbl-speed').textContent = this.speedMult === 0 ? '暂停' : `${this.speedMult.toFixed(1)}x`;
    }

    syncCycleControlsUi(p);
    this.applyCompactMode(Boolean(p.compactMode), syncNativeWindow);
    this.applyAlwaysOnTop(Boolean(p.alwaysOnTop), syncNativeWindow);

    this.refreshSkinSelect();
    this.syncProgression(true);
    this.applyQualityProfile(this.qualityGov.getProfile());
  }

  applyQualityProfile(profile) {
    if (!profile) return;
    this.viewOptions.dprCap = profile.dprCap;
    this.viewOptions.qualityTier = profile.tier;
    const ssQualityLabels = { 3: '高清切片', 2: '均衡流畅', 1: '轻享省电' };
    const lbl = ssQualityLabels[profile.tier] || profile.label || '高清切片';
    const el = document.getElementById('quality-status-readout');
    if (el) el.textContent = `画质：自适应 · ${lbl}`;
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

  _markWorldDirty() {
    this.worldRevision++;
    if (this.pixel3dCam?.active) {
      this.pixel3dCam.syncWorldIfNeeded(this.state, this.worldRevision, this._buildPixel3dSyncOpts());
    }
  }

  _buildPixel3dSyncOpts() {
    return {
      worldRevision: this.worldRevision,
      trainCount: this.trainCount,
      skinId: this.currentSkin,
      speedMult: this.speedMult,
      timeMode: this.viewOptions.timeMode,
      weatherMode: this.viewOptions.weatherMode,
      pixelMode: this.viewOptions.pixelMode,
      activeTrainIdx: this.activeTrainIdx,
    };
  }

  setTimeMode(mode, saveNow = true) {
    this.viewOptions.timeMode = mode;
    this.state.prefs.timeMode = mode;
    this.audio.setTimeMode(mode);
    this.pixel3dCam?.setTimeMode(mode);
    document.querySelectorAll('#time-seg .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.time === mode));
    if (saveNow) this.scheduleAutoSave();
  }

  setWeatherMode(mode, saveNow = true) {
    this.viewOptions.weatherMode = mode;
    this.audio.setWeather(mode);
    this.pixel3dCam?.setWeatherMode(mode);
    this.state.prefs.weatherMode = mode;
    document.querySelectorAll('#weather-seg .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.weather === mode));
    if (saveNow) this.scheduleAutoSave();
  }

  applyCompactMode(enabled, callNative = true) {
    const compact = Boolean(enabled);
    this.state.prefs.compactMode = compact;
    this.viewOptions.compactMode = compact;
    this.powerLimiter?.setCompact(compact);
    document.body.classList.toggle('compact-mode', compact);
    document.getElementById('btn-compact-mode')?.classList.toggle('active', compact);
    if (callNative) {
      DesktopBridge.setViewMode(compact ? 'compact' : 'full');
    }
    const qp = this.qualityGov?.setCompactMode(compact);
    if (qp?.changed) this.applyQualityProfile(qp);
    this.pixel3dCam?.resize(window.innerWidth, window.innerHeight);
  }

  applyAlwaysOnTop(enabled, callNative = true) {
    this.state.prefs.alwaysOnTop = Boolean(enabled);
    document.getElementById('btn-always-on-top')?.classList.toggle('active', Boolean(enabled));
    document.getElementById('btn-compact-top')?.classList.toggle('active', Boolean(enabled));
    if (callNative) {
      DesktopBridge.setAlwaysOnTop(Boolean(enabled));
    }
  }

  isInteractEffective() {
    return this.currentTool === 'interact' || this.spaceInteractHeld || this.roamMode;
  }

  _hideHoverUi() {
    this.viewOptions.hoverCell = null;
    this.viewOptions.hoverPreview = null;
    document.getElementById('hover-badge')?.classList.add('hidden');
  }

  enterSpaceInteract() {
    if (this.spaceInteractHeld) return;
    this.spaceInteractHeld = true;
    this.dragMode = null;
    this.lastPaintCell = null;
    this.strokeHistoryPushed = false;
    this._pendingHoverEvt = null;
    this._hideHoverUi();
    updateSpacePillUi(true);
  }

  releaseSpaceInteract() {
    if (!this.spaceInteractHeld) return;
    this.spaceInteractHeld = false;
    this.dragMode = null;
    this.lastPaintCell = null;
    this.strokeHistoryPushed = false;
    updateSpacePillUi(false);
  }

  async switchToRenderStyle(targetStyle) {
    if (this._isSwitchingStyle) return;
    this._isSwitchingStyle = true;
    this._stopped = true;
    if (this.lastSaveTimer) clearTimeout(this.lastSaveTimer);
    this.pixel3dCam?.dispose();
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

  ensureTrainCount(targetCount) {
    const clamped = Math.max(1, Math.min(this.state.maxTrainSlots || 1, targetCount));
    this.trainCount = clamped;
    while (this.trains.length < clamped) {
      const id = this.trains.length;
      const tr = new StackTrainRunner(id, this.currentSkin);
      tr.placeOnTrack(this.state, id * 9);
      this.trains.push(tr);
    }
    while (this.trains.length > clamped) {
      this.trains.pop();
    }
    if (this.activeTrainIdx >= this.trains.length) {
      this.activeTrainIdx = 0;
    }
    document.getElementById('train-count-label').textContent = `${this.trainCount}/${this.state.maxTrainSlots}列`;
    this.pixel3dCam?.ensureTrainCount(this.state, clamped, this.currentSkin);
  }

  revalidateAllTrains() {
    for (let i = 0; i < this.trains.length; i++) {
      const tr = this.trains[i];
      const t = this.state.getTile(tr.gx, tr.gz);
      if (!tr.active || !t || !t.trackMask) {
        tr.placeOnTrack(this.state, i * 9);
      } else if (tr.entryDir !== 0 && !(t.trackMask & tr.entryDir)) {
        tr.placeOnTrack(this.state, i * 9);
      } else if (tr.exitDir !== 0 && !(t.trackMask & tr.exitDir)) {
        tr.exitDir = pickExitDir(t, tr.entryDir);
      }
    }
  }

  initUI() {
    const toolList = document.getElementById('tool-list');
    TOOLS.forEach(t => {
      const btn = document.createElement('button');
      btn.className = 'tool-btn' + (t.id === this.currentTool ? ' active' : '');
      btn.dataset.tool = t.id;
      btn.title = `${t.name} (${t.key})`;
      btn.innerHTML = `<span class="key-hint">${t.key}</span>${t.icon}<span>${t.name}</span>`;
      btn.addEventListener('click', () => this.selectTool(t.id));
      toolList.appendChild(btn);
    });

    const pBar = document.getElementById('palette-bar');
    PALETTES.forEach(p => {
      const dot = document.createElement('button');
      dot.className = 'color-dot' + (p.id === this.currentColor ? ' active' : '');
      dot.style.background = p.hex;
      dot.title = p.name;
      dot.dataset.color = p.id;
      dot.addEventListener('click', () => this.selectColor(p.id));
      pBar.appendChild(dot);
    });

    this.selectTool(this.currentTool);
    document.querySelectorAll('#time-seg .seg-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.time === this.viewOptions.timeMode);
    });
  }

  selectColor(colorId) {
    this.currentColor = colorId;
    document.querySelectorAll('#palette-bar .color-dot').forEach(d => {
      d.classList.toggle('active', d.dataset.color === colorId);
    });
  }

  refreshSkinSelect() {
    const sel = document.getElementById('skin-select');
    sel.innerHTML = '';
    for (const sk of TRAIN_SKINS) {
      const unlocked = this.state.unlockedSkins.has(sk.id);
      const opt = document.createElement('option');
      opt.value = sk.id;
      opt.disabled = !unlocked;
      opt.textContent = unlocked ? `🚃 ${sk.name}` : `🔒 ${sk.name}`;
      if (sk.id === this.currentSkin) opt.selected = true;
      sel.appendChild(opt);
    }
  }

  selectTool(toolId) {
    this.currentTool = toolId;
    const def = TOOLS.find(t => t.id === toolId) || TOOLS[0];
    document.querySelectorAll('#tool-list .tool-btn').forEach(b => b.classList.toggle('active', b.dataset.tool === toolId));
    document.getElementById('palette-bar').classList.toggle('hidden', !def.hasColor);
    document.getElementById('tool-tip').textContent = def.tip;
    if (toolId === 'interact') {
      this._pendingHoverEvt = null;
      this._hideHoverUi();
    }
  }

  startSsTween(toView, duration = 0.45) {
    this.ssTween = {
      fromYaw: this.viewOptions.cameraYaw,
      fromZoom: this.viewOptions.zoom,
      fromTilt: this.viewOptions.tiltSquash,
      fromPanX: this.viewOptions.panX,
      fromPanY: this.viewOptions.panY,
      toYaw: toView.cameraYaw ?? this.viewOptions.cameraYaw,
      toZoom: toView.zoom ?? this.viewOptions.zoom,
      toTilt: toView.tiltSquash ?? this.viewOptions.tiltSquash,
      toPanX: toView.panX ?? 0,
      toPanY: toView.panY ?? 0,
      age: 0,
      duration: Math.max(0.12, duration),
    };
  }

  resetDefaultCamera() {
    if (this.chaseCam) this.toggleFollowCam(false);
    if (this.roamMode) this.toggleRoamMode(false);
    this.startSsTween({
      cameraYaw: -0.28,
      zoom: 1.42,
      tiltSquash: 0.56,
      panX: 0,
      panY: 0,
    }, 0.48);
    this.showToast('🔭', '已复位至最佳观赏视角');
  }

  _updateHoverPreview(evt) {
    if (!evt || this.isInteractEffective() || this.chaseCam || this.pixel3dCam?.active || this.dragMode === 'rotate' || this.dragMode === 'pan') {
      this._hideHoverUi();
      return;
    }
    const hit = this.renderer.pickGridAtScreen(evt.clientX, evt.clientY, this.state, this.viewOptions);
    if (hit && isInsideBottle(hit.gx, hit.gz)) {
      const preview = computeHoverPreview(this.state, hit.gx, hit.gz, this.currentTool, this.currentColor);
      this.viewOptions.hoverCell = { gx: hit.gx, gz: hit.gz };
      this.viewOptions.hoverPreview = preview;
      const badge = document.getElementById('hover-badge');
      if (badge && preview?.badgeText) {
        badge.textContent = preview.badgeText;
        badge.style.left = `${Math.max(12, Math.min(window.innerWidth - 190, evt.clientX + 16))}px`;
        badge.style.top = `${Math.max(12, Math.min(window.innerHeight - 44, evt.clientY + 18))}px`;
        badge.classList.remove('hidden');
      }
    } else {
      this._hideHoverUi();
    }
  }

  bindEvents() {
    this.canvas.addEventListener('contextmenu', e => e.preventDefault());
    this.canvas.addEventListener('dragstart', e => e.preventDefault());
    window.addEventListener('resize', () => {
      this.pixel3dCam?.resize(window.innerWidth, window.innerHeight);
    });
    window.addEventListener('blur', () => {
      this.dragMode = null;
      this.lastPaintCell = null;
      this.strokeHistoryPushed = false;
      this.roamKeys.clear();
      this.pixel3dCam?.roamKeys.clear();
      this.releaseSpaceInteract();
      this.powerLimiter.setBlurred(true);
      this._pendingHoverEvt = null;
      this._hideHoverUi();
    });
    window.addEventListener('focus', () => {
      this.powerLimiter.setBlurred(false);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.dragMode = null;
        this.roamKeys.clear();
        this.pixel3dCam?.roamKeys.clear();
        this.releaseSpaceInteract();
        this.powerLimiter.setBlurred(true);
        this._pendingHoverEvt = null;
        this._hideHoverUi();
      } else {
        this.powerLimiter.setBlurred(false);
      }
    });
    const cleanShutdown = () => {
      this.audio.dispose();
      if (this._isSwitchingStyle) return;
      this.syncPrefsToState('ss');
      DesktopBridge.writeUnifiedLocalStorage(this.state.serialize(), this.state.postcards);
    };
    window.addEventListener('pagehide', cleanShutdown);
    window.addEventListener('beforeunload', cleanShutdown);

    this.canvas.addEventListener('pointerdown', e => {
      this.audio.unlock();
      this.powerLimiter.markActive();
      this.ssTween = null;
      try {
        this.canvas.setPointerCapture?.(e.pointerId);
      } catch {
        // 合成事件无活跃指针时不阻断后续逻辑
      }
      this.pointerDownPos = { x: e.clientX, y: e.clientY };
      this.lastPointerPos = { x: e.clientX, y: e.clientY };

      const interactNow = this.isInteractEffective();
      if (e.button === 0 && !interactNow) {
        const hit = this.renderer.pickGridAtScreen(e.clientX, e.clientY, this.state, this.viewOptions);
        if (e.altKey) {
          if (hit && isInsideBottle(hit.gx, hit.gz)) {
            const sample = pickSampleFromTile(this.state.getTile(hit.gx, hit.gz));
            if (sample) {
              this.selectTool(sample.toolId);
              if (sample.colorId) this.selectColor(sample.colorId);
              this.audio.playPickSample();
              this.showToast('🎨', `已吸取「${sample.label}」`);
            }
          }
          return;
        }
        // Little City 式空间感：拖海转球，拖岛建造
        if (!hit || !isInsideBottle(hit.gx, hit.gz)) {
          this.dragMode = 'rotate';
          this._pendingHoverEvt = null;
          this._hideHoverUi();
          return;
        }
        this.dragMode = 'paint';
        this.strokeHistoryPushed = false;
        this.lastPaintCell = null;
        this.applyToolAtCell(hit.gx, hit.gz, 'apply', true);
      } else if (e.button === 2 && interactNow) {
        this.dragMode = 'pan';
      } else {
        this.dragMode = 'rotate';
      }
    });

    this.canvas.addEventListener('pointermove', e => {
      const dx = e.clientX - this.lastPointerPos.x;
      const dy = e.clientY - this.lastPointerPos.y;
      if (dx !== 0 || dy !== 0) this.powerLimiter.markActive();
      this.lastPointerPos = { x: e.clientX, y: e.clientY };

      if (this.dragMode === 'rotate') {
        this._pendingHoverEvt = null;
        this._hideHoverUi();
        if (Math.abs(dx) > 1) {
          this.autoSpin = false;
          document.getElementById('btn-auto-spin').classList.remove('active');
        }
        this.viewOptions.cameraYaw -= dx * 0.008;
        this.viewOptions.tiltSquash = Math.max(0.42, Math.min(0.88, this.viewOptions.tiltSquash + dy * 0.0025));
        document.getElementById('rng-tilt').value = this.viewOptions.tiltSquash.toFixed(2);
        document.getElementById('lbl-tilt').textContent = this.viewOptions.tiltSquash.toFixed(2);
        return;
      }

      if (this.dragMode === 'pan') {
        this._pendingHoverEvt = null;
        this._hideHoverUi();
        this.chaseCam = false;
        this.roamTargetPan = null;
        document.getElementById('btn-chase').classList.remove('active');
        this.viewOptions.panX += dx;
        this.viewOptions.panY += dy;
        return;
      }

      const interactNow = this.isInteractEffective();
      if (!interactNow && !this.chaseCam && !this.pixel3dCam?.active) {
        this._pendingHoverEvt = { clientX: e.clientX, clientY: e.clientY };
      } else {
        this._pendingHoverEvt = null;
        this._hideHoverUi();
      }

      if (this.dragMode === 'paint' && !interactNow) {
        const hit = this.renderer.pickGridAtScreen(e.clientX, e.clientY, this.state, this.viewOptions);
        if (hit) this.applyToolStrokeTo(hit.gx, hit.gz);
      }
    });

    this.canvas.addEventListener('pointerleave', () => {
      this._pendingHoverEvt = null;
      this._hideHoverUi();
    });

    this.canvas.addEventListener('dblclick', e => {
      if (this.state.prefs.compactMode) {
        this.applyCompactMode(false, true);
        this.scheduleAutoSave();
        return;
      }
      if (this.chaseCam || this.roamMode) return;
      const hit = this.renderer.pickGridAtScreen(e.clientX, e.clientY, this.state, this.viewOptions);
      if (!hit || !isInsideBottle(hit.gx, hit.gz)) {
        this.resetDefaultCamera();
      }
    });

    const releasePointer = e => {
      if (e && e.pointerId !== undefined) {
        try {
          if (this.canvas.hasPointerCapture?.(e.pointerId)) {
            this.canvas.releasePointerCapture(e.pointerId);
          }
        } catch {
          // 忽略释放异常
        }
      }
      if (!e || e.type === 'pointercancel') {
        this.dragMode = null;
        this.lastPaintCell = null;
        this.strokeHistoryPushed = false;
        return;
      }
      if (this.dragMode === null && e.target !== this.canvas) return;

      const moved = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
      this.dragMode = null;
      this.lastPaintCell = null;
      this.strokeHistoryPushed = false;

      if (moved < 5) {
        if (this.isInteractEffective() && e.button === 0) {
          this.handleInteractTap(e.clientX, e.clientY);
        } else if (!this.isInteractEffective() && e.button === 2) {
          const hit = this.renderer.pickGridAtScreen(e.clientX, e.clientY, this.state, this.viewOptions);
          if (hit) this.applyToolAtCell(hit.gx, hit.gz, 'erase', true);
        }
      }
    };
    window.addEventListener('pointerup', releasePointer);
    window.addEventListener('pointercancel', releasePointer);

    this.canvas.addEventListener('wheel', e => {
      e.preventDefault();
      this.powerLimiter.markActive();
      this.ssTween = null;
      const factor = e.deltaY < 0 ? 1.08 : 0.925;
      this.viewOptions.zoom = Math.max(0.9, Math.min(4.2, this.viewOptions.zoom * factor));
    }, { passive: false });

    // 无缝切换至 3D 绘本版
    document.getElementById('btn-switch-style').addEventListener('click', () => this.switchToRenderStyle('3d'));
    document.getElementById('btn-compact-style').addEventListener('click', () => this.switchToRenderStyle('3d'));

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
      this.showToast('📌', next ? '窗口已固定在最上层（置顶）' : '已取消窗口置顶');
    };
    document.getElementById('btn-always-on-top').addEventListener('click', toggleTop);
    document.getElementById('btn-compact-top').addEventListener('click', toggleTop);
    document.getElementById('btn-compact-cycle').addEventListener('click', () => this.toggleAutoCycle());
    document.getElementById('btn-compact-horn').addEventListener('click', () => this.triggerHorn());

    // 左上角手账与心愿卡片
    document.getElementById('btn-rank-pill').addEventListener('click', () => this.openJournalModal('overview'));
    document.getElementById('btn-open-journal').addEventListener('click', () => this.openJournalModal('discoveries'));
    document.getElementById('btn-toggle-wish').addEventListener('click', () => {
      this.wishCollapsed = !this.wishCollapsed;
      document.getElementById('wish-card').classList.toggle('hidden', this.wishCollapsed);
    });
    document.getElementById('btn-wish-prev').addEventListener('click', () => {
      this.state.activeWishIdx = (this.state.activeWishIdx - 1 + WISHES.length) % WISHES.length;
      this.syncProgression(true);
    });
    document.getElementById('btn-wish-next').addEventListener('click', () => {
      this.state.activeWishIdx = (this.state.activeWishIdx + 1) % WISHES.length;
      this.syncProgression(true);
    });
    document.getElementById('btn-claim-wish').addEventListener('click', () => this.claimActiveWish());

    // 右上角光影、天气、自动轮转、三路音频、拍照、地图、隐藏UI
    document.querySelectorAll('#time-seg .seg-btn').forEach(b => {
      b.addEventListener('click', () => {
        this.autoCycleElapsed = 0;
        this.setTimeMode(b.dataset.time, true);
        this.audio.unlock();
      });
    });

    document.querySelectorAll('#weather-seg .seg-btn').forEach(b => {
      b.addEventListener('click', () => {
        this.autoCycleElapsed = 0;
        this.setWeatherMode(b.dataset.weather, true);
        this.audio.unlock();
      });
    });

    const cyclePop = document.getElementById('cycle-popover');
    document.getElementById('btn-auto-cycle').addEventListener('click', () => this.toggleAutoCycle());
    document.getElementById('btn-cycle-cfg').addEventListener('click', e => {
      e.stopPropagation();
      audioPop.classList.add('hidden');
      cyclePop.classList.toggle('hidden');
    });
    document.getElementById('chk-auto-cycle').addEventListener('change', e => this.toggleAutoCycle(e.target.checked));
    document.getElementById('sel-cycle-mode').addEventListener('change', e => {
      this.state.prefs.autoCycleMode = e.target.value;
      this.autoCycleElapsed = 0;
      this.scheduleAutoSave();
    });
    document.getElementById('sel-cycle-sec').addEventListener('change', e => {
      this.state.prefs.autoCycleSec = Number(e.target.value) || 30;
      this.autoCycleElapsed = 0;
      this.scheduleAutoSave();
    });

    const audioPop = document.getElementById('audio-popover');
    document.getElementById('btn-audio-pop').addEventListener('click', e => {
      e.stopPropagation();
      cyclePop.classList.add('hidden');
      this.audio.unlock();
      audioPop.classList.toggle('hidden');
    });
    document.addEventListener('click', e => {
      if (!audioPop.contains(e.target) && e.target.id !== 'btn-audio-pop') {
        audioPop.classList.add('hidden');
      }
      if (!cyclePop.contains(e.target) && e.target.id !== 'btn-cycle-cfg') {
        cyclePop.classList.add('hidden');
      }
    });
    document.getElementById('chk-sfx').addEventListener('change', e => { this.audio.setSetting('sfxEnabled', e.target.checked); this.scheduleAutoSave(); });
    document.getElementById('rng-sfx').addEventListener('input', e => { this.audio.setSetting('sfxVol', Number(e.target.value)); this.scheduleAutoSave(); });
    document.getElementById('chk-amb').addEventListener('change', e => { this.audio.setSetting('ambientEnabled', e.target.checked); this.scheduleAutoSave(); });
    document.getElementById('rng-amb').addEventListener('input', e => { this.audio.setSetting('ambientVol', Number(e.target.value)); this.scheduleAutoSave(); });
    document.getElementById('chk-mus').addEventListener('change', e => { this.audio.setSetting('musicEnabled', e.target.checked); this.scheduleAutoSave(); });
    document.getElementById('rng-mus').addEventListener('input', e => { this.audio.setSetting('musicVol', Number(e.target.value)); this.scheduleAutoSave(); });

    document.getElementById('btn-postcard').addEventListener('click', () => this.openPostcardPreview());
    document.getElementById('btn-world-menu').addEventListener('click', () => this.openWorldModal());
    document.getElementById('btn-hide-ui').addEventListener('click', () => document.body.classList.add('ui-hidden'));
    document.getElementById('btn-show-ui').addEventListener('click', () => document.body.classList.remove('ui-hidden'));

    // 右侧铁道控制与折叠实验室
    document.getElementById('rng-speed').addEventListener('input', e => {
      this.speedMult = Number(e.target.value);
      this.pixel3dCam?.setSpeed(this.speedMult);
      document.getElementById('lbl-speed').textContent = this.speedMult === 0 ? '暂停' : `${this.speedMult.toFixed(1)}x`;
      this.audio.unlock();
      this.scheduleAutoSave();
    });

    document.getElementById('btn-horn').addEventListener('click', () => this.triggerHorn());
    document.getElementById('btn-reverse').addEventListener('click', () => {
      for (const tr of this.trains) tr.flipDirection();
      this.pixel3dCam?.flipTrains(this.state);
      this.audio.playSwitchClick();
      this.showToast('🔁', '电车已温柔掉头驶往反方向');
    });

    document.getElementById('btn-chase').addEventListener('click', () => this.toggleFollowCam());
    document.getElementById('btn-exit-follow')?.addEventListener('click', () => this.toggleFollowCam(false));
    document.getElementById('btn-follow-cab')?.addEventListener('click', () => {
      const cab = this.pixel3dCam?.toggleCabView();
      document.getElementById('btn-follow-cab')?.classList.toggle('active', Boolean(cab));
      this._syncFollowBannerLabel(Boolean(this.pixel3dCam?.inTunnelState));
    });
    document.getElementById('btn-follow-horn')?.addEventListener('click', () => this.triggerHorn());
    document.getElementById('btn-follow-next')?.addEventListener('click', () => {
      if (this.pixel3dCam?.active) {
        this.activeTrainIdx = this.pixel3dCam.nextTrain();
      } else if (this.trains.length > 1) {
        this.activeTrainIdx = (this.activeTrainIdx + 1) % this.trains.length;
      }
    });

    // 近景站台漫游 & 性格化主题生长控制
    document.getElementById('btn-roam')?.addEventListener('click', () => this.toggleRoamMode());
    document.getElementById('btn-exit-roam')?.addEventListener('click', () => this.toggleRoamMode(false));
    document.getElementById('btn-roam-spot')?.addEventListener('click', () => this.jumpToNextRoamSpot());
    document.getElementById('btn-roam-horn')?.addEventListener('click', () => this.triggerHorn());
    document.getElementById('btn-grow-finish')?.addEventListener('click', () => this.finishGrowThemedTown(true));

    document.querySelectorAll('.grow-theme-btn[data-grow-theme]').forEach(btn => {
      btn.addEventListener('click', () => this.startGrowThemedTown(btn.dataset.growTheme));
    });

    document.getElementById('btn-copy-share')?.addEventListener('click', async () => {
      this.syncPrefsToState('ss');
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
      this._markWorldDirty();
      this.applyLoadedStateAndPrefs(false);
      this.scheduleAutoSave();
      document.getElementById('modal-world')?.classList.add('hidden');
      this.audio.playDiscoveryChime();
      this.showToast('📥', '已成功载入分享的电车岛！');
    });

    document.getElementById('skin-select').addEventListener('change', e => {
      this.currentSkin = e.target.value;
      for (const tr of this.trains) tr.setSkin(this.currentSkin);
      this.pixel3dCam?.setSkin(this.currentSkin);
      this.triggerHorn();
      this.scheduleAutoSave();
    });

    document.getElementById('btn-train-plus').addEventListener('click', () => {
      if (this.trainCount >= this.state.maxTrainSlots) {
        const hint = this.state.maxTrainSlots === 1
          ? '完成第一章「第一条分岔支线」心愿可解锁第 2 列电车位！'
          : (this.state.maxTrainSlots === 2
            ? '完成第三章「双车灯火环城线」心愿可解锁第 3 列电车位！'
            : '已达到最大 3 列编组规模');
        this.showToast('🚃', hint);
        return;
      }
      this.ensureTrainCount(this.trainCount + 1);
      this.audio.playBuildPop('build');
      this.syncProgression(false);
      this.scheduleAutoSave();
    });

    document.getElementById('btn-train-minus').addEventListener('click', () => {
      if (this.trainCount > 1) {
        this.ensureTrainCount(this.trainCount - 1);
        this.audio.playBuildPop('erase');
        this.syncProgression(true);
        this.scheduleAutoSave();
      }
    });

    document.getElementById('btn-toggle-lab').addEventListener('click', () => {
      this.labCollapsed = !this.labCollapsed;
      document.getElementById('lab-body').classList.toggle('hidden', this.labCollapsed);
      document.getElementById('lab-arrow').textContent = this.labCollapsed ? '▸' : '▾';
    });

    document.getElementById('btn-auto-spin').addEventListener('click', e => {
      this.autoSpin = !this.autoSpin;
      e.currentTarget.classList.toggle('active', this.autoSpin);
    });

    document.getElementById('btn-pixel-mode').addEventListener('click', e => {
      const next = this.viewOptions.pixelMode === 'hd' ? 'retro' : 'hd';
      this.viewOptions.pixelMode = next;
      this.pixel3dCam?.setPixelMode(next);
      e.currentTarget.textContent = next === 'retro' ? '🕹️ 脆像素模式' : '🎨 高清切片';
      e.currentTarget.classList.toggle('active', next === 'retro');
      this.showToast('🎨', next === 'retro' ? '已切换至低分脆像素缓冲渲染' : '已切换至高清锐利像素切片');
    });

    document.getElementById('rng-tilt').addEventListener('input', e => {
      this.viewOptions.tiltSquash = Number(e.target.value);
      document.getElementById('lbl-tilt').textContent = this.viewOptions.tiltSquash.toFixed(2);
    });

    document.getElementById('rng-step').addEventListener('input', e => {
      this.viewOptions.sliceStep = Number(e.target.value);
      document.getElementById('lbl-step').textContent = this.viewOptions.sliceStep.toFixed(2);
    });

    // 撤销 / 重做
    document.getElementById('btn-undo').addEventListener('click', () => this.performUndo());
    document.getElementById('btn-redo').addEventListener('click', () => this.performRedo());

    // 手账弹窗 Tabs
    document.querySelectorAll('#journal-tabs .tab-btn').forEach(btn => {
      btn.addEventListener('click', () => this.switchJournalTab(btn.dataset.tab));
    });

    // 明信片预览弹窗动作
    document.getElementById('btn-rerender-card').addEventListener('click', () => this.renderPostcardIntoPreview());
    document.getElementById('btn-save-album').addEventListener('click', () => {
      if (!this.lastPostcardUrl) return;
      this.state.postcards.unshift({
        id: Date.now(),
        title: document.getElementById('postcard-title-input').value || '潮音町纪念',
        timeStr: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        dataUrl: this.lastPostcardUrl,
      });
      this.state.capturedMoods.add(`time_${this.viewOptions.timeMode}`);
      this.state.capturedMoods.add(`weather_${this.viewOptions.weatherMode}`);
      this.scheduleAutoSave();
      this.syncProgression(true);
      this.showToast('🖼️', '明信片已存入相册，并记下此刻光影印记！');
      document.getElementById('modal-postcard').classList.add('hidden');
    });
    document.getElementById('btn-download-card').addEventListener('click', () => {
      if (this.lastPostcardUrl) {
        downloadDataUrl(this.lastPostcardUrl, `shiooto-${Date.now()}.png`);
      }
    });

    // 存档操作
    document.getElementById('btn-save-now').addEventListener('click', async () => {
      this.syncPrefsToState('ss');
      await this.state.saveUnifiedAsync();
      this.showToast('💾', DesktopBridge.isDesktop ? '已保存至系统 %APPDATA% 公共存档（升级不丢档）' : '生态箱与所有进度已保存到本地');
    });
    document.getElementById('btn-replay-intro')?.addEventListener('click', () => {
      document.getElementById('modal-world')?.classList.add('hidden');
      openIntroScreen(this._buildIntroOpts());
    });
    document.getElementById('btn-open-save-dir')?.addEventListener('click', () => {
      DesktopBridge.openSaveFolder();
    });
    document.getElementById('btn-export-json').addEventListener('click', () => {
      this.syncPrefsToState('ss');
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
            this.applyLoadedStateAndPrefs(true);
            this.scheduleAutoSave();
            document.getElementById('modal-world').classList.add('hidden');
            this.showToast('📥', '成功载入沙盘与进度存档！');
          } else {
            this.showToast('⚠️', '存档格式不对哦');
          }
        } catch {
          this.showToast('⚠️', '读取 JSON 文件失败');
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    });

    // 关闭所有弹窗
    document.querySelectorAll('.modal-close').forEach(btn => {
      btn.addEventListener('click', () => {
        document.getElementById(btn.dataset.close)?.classList.add('hidden');
      });
    });
    document.querySelectorAll('.modal-backdrop').forEach(backdrop => {
      backdrop.addEventListener('click', e => {
        if (e.target === backdrop) backdrop.classList.add('hidden');
      });
    });

    // 快捷键：按住 Space 强制进入互动观赏模式（防误建）
    window.addEventListener('keydown', e => {
      if (isIntroScreenOpen()) return;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
      this.powerLimiter.markActive();
      if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
        if (!e.repeat) this.enterSpaceInteract();
        return;
      }
      if (this.roamMode && ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyE', 'KeyR', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        if (this.pixel3dCam?.active) {
          this.pixel3dCam.camTween = null;
          this.pixel3dCam.roamKeys.add(e.code);
        } else {
          this.roamKeys.add(e.code);
          this.roamTargetPan = null;
        }
        return;
      }
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === 'z') {
        e.preventDefault();
        if (e.shiftKey) this.performRedo();
        else this.performUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); this.performRedo(); return; }
      if (k === 'home') { this.resetDefaultCamera(); return; }
      if (k === 'q') { this.triggerHorn(); return; }
      if (k === 'v') { this.toggleRoamMode(); return; }
      if (k === 'c') {
        this.applyCompactMode(!this.state.prefs.compactMode, true);
        this.scheduleAutoSave();
        return;
      }
      if (k === 'f') { this.toggleFollowCam(); return; }
      if (k === 'escape' && (this.chaseCam || this.roamMode)) {
        if (this.chaseCam) this.toggleFollowCam(false);
        if (this.roamMode) this.toggleRoamMode(false);
        return;
      }
      if (k === 'p') { this.openPostcardPreview(); return; }
      if (k === 'h') { document.body.classList.toggle('ui-hidden'); return; }
      const matched = TOOLS.find(t => t.key.toLowerCase() === k);
      if (matched) this.selectTool(matched.id);
    });

    window.addEventListener('keyup', e => {
      if (this.roamKeys.has(e.code)) {
        this.roamKeys.delete(e.code);
      }
      this.pixel3dCam?.roamKeys.delete(e.code);
      if (e.code === 'Space' || e.key === ' ') {
        this.releaseSpaceInteract();
      }
    });
  }

  triggerHorn() {
    for (const tr of this.trains) {
      tr.bounceTimer = 0.35;
      this.renderer.spawnBubble(tr.head.wx * VOX, tr.head.wz * VOX, 24, '🎵');
    }
    this.pixel3dCam?.triggerHorn();
    this.audio.playHorn(Boolean(this.trains[0]?.skin?.isSteam));
  }

  handleInteractTap(clientX, clientY) {
    const hit = this.renderer.pickGridAtScreen(clientX, clientY, this.state, this.viewOptions);
    if (!hit) return;

    for (const tr of this.trains) {
      if (tr.active && Math.hypot(hit.vx - tr.head.wx * VOX, hit.vz - tr.head.wz * VOX) < 22) {
        tr.bounceTimer = 0.35;
        this.renderer.spawnBubble(tr.head.wx * VOX, tr.head.wz * VOX, 24, '🎵');
        this.audio.playHorn(Boolean(tr.skin?.isSteam));
        this.showToast('🚃', `${tr.skin.name}：呜——鸣笛出发！`);
        return;
      }
    }

    const tile = this.state.getTile(hit.gx, hit.gz);
    if (!tile) return;

    if (isSwitchTile(tile)) {
      tile.switchIdx = (tile.switchIdx + 1) % Math.max(1, maskToDirs(tile.trackMask).length - 1);
      this._markWorldDirty();
      this.renderer.updateDirtyTiles(this.state, hit.gx, hit.gz, false);
      this.audio.playSwitchClick();
      this.scheduleAutoSave();
      this.showToast('🔀', '咔哒！已切换前方道岔方向');
    } else if (tile.nature?.type === 'sakura') {
      this.renderer.burstPetals(hit.vx, hit.vz, 34, 18);
      this.renderer.spawnBubble(hit.vx, hit.vz, 38, '🌸');
      this.audio.playBuildPop('build');
    } else if (tile.building?.type === 'onsen') {
      for (let i = 0; i < 6; i++) this.renderer.spawnSteam(hit.vx, hit.vz, 30);
      this.renderer.spawnBubble(hit.vx, hit.vz, 35, '♨️');
      this.audio.playBuildPop('build');
    } else if (tile.building?.type === 'house' && (hit.gx * 7 + hit.gz * 13) % 3 === 0) {
      this.renderer.spawnBubble(hit.vx, hit.vz, 37, '❤️');
      this.audio.playMeow();
      this.showToast('🐈', '屋顶小橘猫：喵呜～');
    }
  }

  applyToolStrokeTo(gx, gz) {
    if (!this.lastPaintCell) {
      this.applyToolAtCell(gx, gz, 'apply', true);
      return;
    }
    let cx = this.lastPaintCell.gx;
    let cz = this.lastPaintCell.gz;
    if (cx === gx && cz === gz) return;
    if (!['terrain', 'track', 'road', 'nature', 'erase'].includes(this.currentTool)) return;
    let steps = 0;
    while ((cx !== gx || cz !== gz) && steps < 20) {
      steps++;
      if (Math.abs(gx - cx) >= Math.abs(gz - cz)) cx += Math.sign(gx - cx);
      else cz += Math.sign(gz - cz);
      this.applyToolAtCell(cx, cz, 'apply', false);
    }
  }

  ensureHistory() {
    if (!this.strokeHistoryPushed) {
      this.state.pushHistory();
      this.strokeHistoryPushed = true;
    }
  }

  applyToolAtCell(gx, gz, mode, isSingleClick) {
    if (this.isInteractEffective()) return;
    if (this.growJob) this.finishGrowThemedTown(false);
    if (!isInsideBottle(gx, gz)) return;
    const tile = this.state.getTile(gx, gz);
    if (!tile) return;
    if (!isSingleClick && this.lastPaintCell && this.lastPaintCell.gx === gx && this.lastPaintCell.gz === gz) return;

    const prevLevel = tile.level;
    const isEraseAction = mode === 'erase' || this.currentTool === 'erase';
    const preSnapshot = isEraseAction ? this.renderer.captureTileSnapshot(this.state, gx, gz) : null;
    let changed = false;
    let soundKind = 'build';

    if (isEraseAction) {
      soundKind = 'erase';
      if (tile.building) { this.ensureHistory(); tile.building = null; changed = true; }
      else if (tile.nature) { this.ensureHistory(); tile.nature = null; changed = true; }
      else if (tile.trackMask > 0) {
        this.ensureHistory();
        this.state.removeTrackAt(gx, gz);
        // 保护东西两处穿球入口门环自身向外连接位，避免误删天际入口
        if (gx === PORTAL_WEST.gx && gz === PORTAL_WEST.gz) tile.trackMask |= DIR_W;
        if (gx === PORTAL_EAST.gx && gz === PORTAL_EAST.gz) tile.trackMask |= DIR_E;
        changed = true;
      }
      else if (tile.road) { this.ensureHistory(); tile.road = false; changed = true; }
      else if (mode === 'erase' && this.currentTool === 'terrain' && tile.level > 0) {
        this.ensureHistory();
        tile.level--;
        if (tile.level === 0) { tile.building = null; tile.nature = null; }
        changed = true;
      }
    } else if (this.currentTool === 'terrain') {
      this.ensureHistory();
      if (isSingleClick && tile.level < 3) { tile.level++; changed = true; }
      else if (!isSingleClick && tile.level === 0) { tile.level = 1; changed = true; }
    } else if (this.currentTool === 'track') {
      if (this.lastPaintCell && Math.abs(this.lastPaintCell.gx - gx) + Math.abs(this.lastPaintCell.gz - gz) === 1) {
        this.ensureHistory();
        changed = this.state.connectTrack(this.lastPaintCell.gx, this.lastPaintCell.gz, gx, gz);
      } else if (isSingleClick) {
        this.ensureHistory();
        changed = this.state.placeTrackAuto(gx, gz).length > 0;
      }
    } else if (this.currentTool === 'road') {
      if (!tile.road) {
        this.ensureHistory();
        tile.road = true;
        tile.building = null;
        tile.nature = null;
        changed = true;
      }
    } else if (['station', 'house', 'onsen', 'shrine', 'lighthouse'].includes(this.currentTool)) {
      this.ensureHistory();
      if (tile.level === 0) tile.level = 1;
      tile.nature = null;
      if (tile.trackMask > 0) this.state.removeTrackAt(gx, gz);
      tile.road = false;
      if (this.currentTool === 'house' && tile.building?.type === 'house') {
        if ((tile.building.floors || 1) === 1) tile.building.floors = 2;
        else { tile.building.floors = 1; tile.building.variant = (tile.building.variant + 1) % 3; }
        tile.building.color = this.currentColor;
      } else {
        tile.building = { type: this.currentTool, color: this.currentColor, floors: 1, variant: (gx + gz) % 3 };
      }
      changed = true;
    } else if (this.currentTool === 'nature') {
      this.ensureHistory();
      if (tile.level === 0) tile.level = 1;
      if (tile.trackMask > 0) this.state.removeTrackAt(gx, gz);
      tile.building = null;
      tile.road = false;
      const order = ['sakura', 'maple', 'pine', 'flowers'];
      const nextType = isSingleClick && tile.nature
        ? order[(order.indexOf(tile.nature.type) + 1) % order.length]
        : 'sakura';
      tile.nature = { type: nextType, seed: gx * 37 + gz * 19 };
      changed = true;
    }

    this.lastPaintCell = { gx, gz };
    if (changed) {
      this._markWorldDirty();
      const landToggled = (prevLevel === 0) !== (tile.level === 0);
      this.audio.playBuildPop(soundKind);
      this.renderer.triggerTileBounce(this.state, gx, gz, soundKind === 'erase' ? 'erase' : 'pop', preSnapshot, landToggled);
      this.revalidateAllTrains();
      this.syncProgression(false);
      this.scheduleAutoSave();
    }
  }

  handlePixel3dToyInteract(ud, point) {
    const t = ud?.interactType;
    if (!t) return;
    if (t === 'train') {
      this.pixel3dCam?.bounceTrain(ud.trainId);
      this.audio.playHorn(Boolean(this.trains[0]?.skin?.isSteam));
      this.showToast('🚃', `${this.trains[0]?.skin?.name || '小电车'}：呜——鸣笛出发！`);
    } else if (t === 'switch') {
      const tile = this.state.getTile(ud.gx, ud.gz);
      if (tile && isSwitchTile(tile)) {
        tile.switchIdx = (tile.switchIdx + 1) % Math.max(1, maskToDirs(tile.trackMask).length - 1);
        this.renderer.updateDirtyTiles(this.state, ud.gx, ud.gz, false);
        this.pixel3dCam?.rebuildSingleTileAndBatch(this.state, ud.gx, ud.gz);
        this.audio.playSwitchClick();
        this.scheduleAutoSave();
        this.showToast('🔀', '咔哒！已切换前方铁道道岔方向');
      }
    } else if (t === 'sakura') {
      this.pixel3dCam?.triggerTreeShake(ud.gx, ud.gz, point);
      this.audio.playBuildPop('build');
    } else if (t === 'cat') {
      this.pixel3dCam?.triggerCatBounce(ud.gx, ud.gz);
      this.audio.playMeow();
      this.showToast('🐈', '屋顶打盹的小橘猫：喵呜～');
    } else if (t === 'onsen') {
      this.pixel3dCam?.spawnOnsenSteam(point);
      this.audio.playBuildPop('build');
      this.showToast('♨️', '热腾腾的温泉池冒起了暖雾～');
    } else if (t === 'crossing') {
      this.audio.playCrossingBell();
    }
  }

  _syncFollowBannerLabel(inTunnel) {
    this.audio.setTunnelMuffle(inTunnel ? 1 : 0);
    const lbl = document.getElementById('follow-banner-text');
    if (!lbl) return;
    if (inTunnel) {
      lbl.textContent = '🚇 正在穿越山腹红砖隧道（像素第一视角）';
    } else {
      lbl.textContent = this.pixel3dCam?.cabView ? '🚂 像素驾驶室车头第一视角' : '🎥 像素跟车巡游';
    }
  }

  toggleFollowCam(forceState) {
    const next = typeof forceState === 'boolean' ? forceState : !this.chaseCam;
    if (next === this.chaseCam) return;
    if (next) {
      if (this.roamMode) this.toggleRoamMode(false);
      this.ssTween = null;
      this.powerLimiter.markActive();
      const entered = this.pixel3dCam.enterMode('follow', this.state, this._buildPixel3dSyncOpts());
      if (entered && entered.ok) {
        this.chaseCam = true;
        this._hideHoverUi();
        document.getElementById('btn-chase')?.classList.add('active');
        document.getElementById('follow-banner')?.classList.remove('hidden');
        document.getElementById('btn-follow-cab')?.classList.toggle('active', Boolean(this.pixel3dCam.cabView));
        this._syncFollowBannerLabel(Boolean(this.pixel3dCam.inTunnelState));
        syncTopBannerBodyClass();
        return;
      }
      // WebGL 不可用或当前无有效铁轨时的优雅回退
      const hasTrackTrain = this.trains.some(t => t.active);
      if (!hasTrackTrain) {
        this.showToast('🛤️', '先铺一段铁轨放上小电车再跟车巡游吧！');
        return;
      }
      this.chaseCam = true;
      this._hideHoverUi();
      document.getElementById('btn-chase')?.classList.add('active');
      if (this.trains.length > 1) {
        this.activeTrainIdx = (this.activeTrainIdx + 1) % this.trains.length;
      }
      this.viewOptions.zoom = Math.max(this.viewOptions.zoom, 2.45);
      syncTopBannerBodyClass();
      this.showToast('🎥', `正在追焦第 ${this.activeTrainIdx + 1} 号小电车，再次点击退出`);
    } else {
      this.chaseCam = false;
      this.audio.setTunnelMuffle(0);
      this.pixel3dCam.exitMode();
      document.getElementById('btn-chase')?.classList.remove('active');
      document.getElementById('follow-banner')?.classList.add('hidden');
      syncTopBannerBodyClass();
      this.startSsTween({
        cameraYaw: this.viewOptions.cameraYaw,
        zoom: 1.42,
        tiltSquash: this.viewOptions.tiltSquash,
        panX: 0,
        panY: 0,
      }, 0.42);
    }
  }

  collectRoamSpots() {
    const spots = [];
    for (let gz = 0; gz < this.state.size; gz++) {
      for (let gx = 0; gx < this.state.size; gx++) {
        if (!isInsideBottle(gx, gz)) continue;
        const tile = this.state.getTile(gx, gz);
        if (!tile) continue;
        const wx = (gx - (this.state.size - 1) / 2);
        const wz = (gz - (this.state.size - 1) / 2);
        if (tile.building?.type === 'station') {
          spots.push({ priority: 1, label: '站台月台', gx, gz, wx, wz });
        } else if (tile.trackMask > 0 && tile.road) {
          spots.push({ priority: 2, label: '电车道口', gx, gz, wx, wz });
        } else if (tile.building?.type === 'onsen') {
          spots.push({ priority: 3, label: '海风温泉', gx, gz, wx, wz });
        } else if (tile.building?.type === 'lighthouse') {
          spots.push({ priority: 3, label: '守望灯塔', gx, gz, wx, wz });
        } else if (tile.building?.type === 'shrine') {
          spots.push({ priority: 3, label: '林间神社', gx, gz, wx, wz });
        }
      }
    }
    spots.sort((a, b) => a.priority - b.priority);
    if (spots.length === 0) {
      spots.push({ priority: 9, label: '海岛中心', gx: 6, gz: 6, wx: -0.5, wz: -0.5 });
    }
    return spots;
  }

  toggleRoamMode(forceState) {
    const next = typeof forceState === 'boolean' ? forceState : !this.roamMode;
    if (next === this.roamMode) return;
    if (next) {
      this.ssTween = null;
      this.powerLimiter.markActive();
      if (this.chaseCam) {
        this.toggleFollowCam(false);
      }
      this.roamMode = true;
      const entered = this.pixel3dCam.enterMode('roam', this.state, this._buildPixel3dSyncOpts());
      if (entered && entered.ok) {
        this._hideHoverUi();
        const lbl = document.getElementById('roam-banner-text');
        if (lbl) {
          lbl.textContent = `🕊️ 像素漫游 · ${entered.spot?.label || '站台月台'}（WASD 移动 · E/R 升降 · 拖拽环视）`;
        }
      } else {
        this.savedRoamView = {
          cameraYaw: this.viewOptions.cameraYaw,
          zoom: this.viewOptions.zoom,
          tiltSquash: this.viewOptions.tiltSquash,
          panX: this.viewOptions.panX,
          panY: this.viewOptions.panY,
        };
        this.viewOptions.zoom = 2.35;
        this.viewOptions.tiltSquash = 0.48;
        this._hideHoverUi();
        document.getElementById('rng-tilt').value = this.viewOptions.tiltSquash.toFixed(2);
        document.getElementById('lbl-tilt').textContent = this.viewOptions.tiltSquash.toFixed(2);
        this.roamSpots = this.collectRoamSpots();
        this.jumpToNextRoamSpot(true);
      }
    } else {
      this.roamMode = false;
      this.roamKeys.clear();
      this.roamTargetPan = null;
      this.pixel3dCam.exitMode();
      if (this.savedRoamView) {
        this.startSsTween(this.savedRoamView, 0.45);
        this.savedRoamView = null;
      }
    }
    document.getElementById('roam-banner')?.classList.toggle('hidden', !this.roamMode);
    document.getElementById('btn-roam')?.classList.toggle('active', this.roamMode);
    syncTopBannerBodyClass();
  }

  jumpToNextRoamSpot(isFirst = false) {
    if (this.pixel3dCam?.active && this.pixel3dCam.mode === 'roam') {
      const spot = this.pixel3dCam.jumpToNextSpot(isFirst, this.state);
      const lbl = document.getElementById('roam-banner-text');
      if (lbl) {
        lbl.textContent = `🕊️ 像素漫游 · ${spot?.label || '站台月台'}（WASD 移动 · E/R 升降 · 拖拽环视）`;
      }
      return;
    }
    if (!this.roamSpots || this.roamSpots.length === 0) {
      this.roamSpots = this.collectRoamSpots();
    }
    if (isFirst) {
      this.roamSpotIdx = 0;
    } else {
      this.roamSpotIdx = (this.roamSpotIdx + 1) % this.roamSpots.length;
    }
    const spot = this.roamSpots[this.roamSpotIdx];
    const vx = spot.wx * VOX;
    const vz = spot.wz * VOX;
    const c = Math.cos(this.viewOptions.cameraYaw);
    const s = Math.sin(this.viewOptions.cameraYaw);
    const rx = vx * c - vz * s;
    const ry = vx * s + vz * c;
    this.roamTargetPan = {
      x: -rx * this.viewOptions.zoom,
      y: -ry * this.viewOptions.zoom * this.viewOptions.tiltSquash,
    };
    const lbl = document.getElementById('roam-banner-text');
    if (lbl) {
      lbl.textContent = `🕊️ 近景漫游 · ${spot.label}（WASD 移动 · 点击景点切换视角）`;
    }
  }

  updateRoamPan(dt) {
    if (this.roamTargetPan) {
      const k = Math.min(1, dt * 6.5);
      this.viewOptions.panX += (this.roamTargetPan.x - this.viewOptions.panX) * k;
      this.viewOptions.panY += (this.roamTargetPan.y - this.viewOptions.panY) * k;
      if (Math.hypot(this.roamTargetPan.x - this.viewOptions.panX, this.roamTargetPan.y - this.viewOptions.panY) < 0.8) {
        this.roamTargetPan = null;
      }
    }
    if (this.roamKeys.size > 0) {
      const speed = 220 * dt;
      if (this.roamKeys.has('KeyW') || this.roamKeys.has('ArrowUp')) this.viewOptions.panY += speed;
      if (this.roamKeys.has('KeyS') || this.roamKeys.has('ArrowDown')) this.viewOptions.panY -= speed;
      if (this.roamKeys.has('KeyA') || this.roamKeys.has('ArrowLeft')) this.viewOptions.panX += speed;
      if (this.roamKeys.has('KeyD') || this.roamKeys.has('ArrowRight')) this.viewOptions.panX -= speed;
      this.viewOptions.panX = Math.max(-280, Math.min(280, this.viewOptions.panX));
      this.viewOptions.panY = Math.max(-240, Math.min(240, this.viewOptions.panY));
    }
  }

  startGrowThemedTown(themeId) {
    if (this.growJob) this.finishGrowThemedTown(false);
    if (this.chaseCam) this.toggleFollowCam(false);
    if (this.roamMode) this.toggleRoamMode(false);
    document.getElementById('modal-world')?.classList.add('hidden');
    const plan = planThemedTown(themeId);
    this.state.pushHistory();

    for (let gz = 0; gz < this.state.size; gz++) {
      for (let gx = 0; gx < this.state.size; gx++) {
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
    this.renderer.bakeWorld(this.state);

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
    let updatedAny = false;
    for (let i = 0; i < 6 && this.growJob.cursor < plan.steps.length; i++) {
      const step = plan.steps[this.growJob.cursor++];
      const cur = this.state.getTile(step.gx, step.gz);
      if (cur) {
        this._applyGrowPatch(cur, step.patch);
        this.renderer.updateDirtyTiles(this.state, step.gx, step.gz, true, true);
        updatedAny = true;
      }
    }
    if (updatedAny) {
      this.growJob.batchTick++;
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
    this._markWorldDirty();
    this.renderer.bakeWorld(this.state);
    this.ensureTrainCount(this.trainCount);
    this.revalidateAllTrains();
    this.syncProgression(false);
    this.scheduleAutoSave();
    if (showToast) {
      this.audio.playDiscoveryChime();
      this.showToast('✨', `「${plan.character.name}」已落成！`);
    }
  }

  performUndo() {
    if (this.state.undo()) {
      this._markWorldDirty();
      this.renderer.bakeWorld(this.state);
      this.revalidateAllTrains();
      this.syncProgression(true);
      this.audio.playBuildPop('erase');
      this.scheduleAutoSave();
      this.showToast('↩️', '已撤销上一步搭建');
    }
  }

  performRedo() {
    if (this.state.redo()) {
      this._markWorldDirty();
      this.renderer.bakeWorld(this.state);
      this.revalidateAllTrains();
      this.syncProgression(true);
      this.audio.playBuildPop('build');
      this.scheduleAutoSave();
      this.showToast('↪️', '已重做搭建');
    }
  }

  syncProgression(silent) {
    const activeCnt = this.trains.filter(t => t.active).length || this.trainCount;
    const scan = scanDiscoveriesAndWishes(this.state, silent, activeCnt);
    this.lastScanResult = scan;

    const { newlyUnlocked, newlyIslandStamps, newlyRankUp, wishStatuses, progression } = scan;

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

    // 刷新左上角城镇等级 & 图鉴 & 心愿胶囊
    document.getElementById('rank-icon').textContent = progression.curRank.icon;
    document.getElementById('rank-text').textContent = `Lv.${progression.curRank.rank} ${progression.curRank.title}`;
    document.getElementById('charm-badge').textContent = String(progression.totalCharm);
    document.getElementById('disc-badge').textContent = `${this.state.discovered.size}/${DISCOVERIES.length}`;
    document.getElementById('trip-readout').textContent = `👤 ${this.state.totalTrips}`;

    const readyCount = wishStatuses.filter(w => w.ready && !w.completed).length;
    document.getElementById('wish-badge').textContent = readyCount > 0
      ? `${readyCount}可寄`
      : `${this.state.completedWishes.length}/${WISHES.length}`;

    // 刷新三章心愿卡片（渲染像素风旅人头像）
    const idx = this.state.activeWishIdx % wishStatuses.length;
    const cur = wishStatuses[idx];
    document.getElementById('wish-chapter').textContent = cur.chapterName;
    document.getElementById('wish-idx').textContent = `${idx + 1}/${wishStatuses.length}`;
    renderTravelerAvatar(document.getElementById('wish-avatar'), cur.id, 'ss');
    document.getElementById('wish-traveler').textContent = cur.traveler;
    document.getElementById('wish-title').textContent = cur.title;
    document.getElementById('wish-desc').textContent = cur.desc;
    document.getElementById('wish-reward').textContent = cur.rewardText;

    const ul = document.getElementById('wish-checklist');
    ul.innerHTML = '';
    for (const item of cur.checklist) {
      const li = document.createElement('li');
      li.className = item.ok ? 'ok' : 'todo';
      li.textContent = `${item.ok ? '✓' : '○'} ${item.label}`;
      ul.appendChild(li);
    }

    const claimBtn = document.getElementById('btn-claim-wish');
    const doneTag = document.getElementById('wish-done-tag');
    claimBtn.classList.toggle('hidden', cur.completed || !cur.ready);
    claimBtn.classList.toggle('pulse', !cur.completed && cur.ready);
    doneTag.classList.toggle('hidden', !cur.completed);
  }

  claimActiveWish() {
    if (!this.lastScanResult) this.syncProgression(true);
    const wishStatuses = this.lastScanResult.wishStatuses;
    const cur = wishStatuses[this.state.activeWishIdx % wishStatuses.length];
    if (!cur || !cur.ready || cur.completed) return;

    this.state.completedWishes.push(cur.id);
    this.state.unlockedTravelerCards.add(cur.id);
    if (cur.rewardSkin) {
      this.state.unlockedSkins.add(cur.rewardSkin);
      this.currentSkin = cur.rewardSkin;
      for (const tr of this.trains) tr.setSkin(this.currentSkin);
      this.refreshSkinSelect();
      const skinInfo = TRAIN_SKIN_MAP[cur.rewardSkin];
      this.showToast('🎁', `解锁新车涂装「${skinInfo?.name || cur.rewardSkin}」，并已收入双画风明信片册！`);
    } else if (cur.rewardSlot && cur.rewardSlot > this.state.maxTrainSlots) {
      this.state.maxTrainSlots = cur.rewardSlot;
      document.getElementById('train-count-label').textContent = `${this.trainCount}/${this.state.maxTrainSlots}列`;
      this.showToast('🚊', `已解锁第 ${cur.rewardSlot} 列电车位，并收录${cur.traveler}双画风明信片！`);
    } else {
      this.showToast('📮', `已收到${cur.traveler}的纪念明信片（像素切片 & 3D绘本双画风已同步解锁）！`);
    }

    this.audio.playDiscoveryChime();
    this.syncProgression(false);
    this.scheduleAutoSave();

    showTravelerCardModal(cur.id, 'ss', {
      onTakeSnapshot: () => {
        this.openPostcardPreview(
          `${cur.title} · 潮音町`,
          `寄给 ${cur.traveler}：「${cur.desc.slice(0, 24)}…」`
        );
      },
    });
  }

  openJournalModal(defaultTab = 'overview') {
    this.syncProgression(true);
    const { wishStatuses, progression } = this.lastScanResult;

    document.getElementById('tab-wish-cnt').textContent = `${this.state.completedWishes.length}/${WISHES.length}`;
    document.getElementById('tab-disc-cnt').textContent = `${this.state.discovered.size}/${DISCOVERIES.length}`;
    const unlockedCardCount = new Set([...this.state.completedWishes, ...this.state.unlockedTravelerCards]).size;
    document.getElementById('tab-card-cnt').textContent = `${unlockedCardCount}/9+${this.state.postcards.length}`;

    // Tab 1: 远期成长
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

    // Tab 2: 三章心愿（共享渲染）
    renderWishListContent(document.getElementById('tab-wishes'), {
      wishStatuses,
      state: this.state,
      currentStyle: 'ss',
      onLocateWish: wIdx => {
        this.state.activeWishIdx = wIdx;
        this.wishCollapsed = false;
        document.getElementById('wish-card').classList.remove('hidden');
        this.syncProgression(true);
        document.getElementById('modal-journal').classList.add('hidden');
      },
      onOpenCard: wid => showTravelerCardModal(wid, 'ss'),
    });

    // Tab 3: 12项生态图鉴
    const discWrap = document.getElementById('tab-discoveries');
    discWrap.innerHTML = '';
    for (const d of DISCOVERIES) {
      const ok = this.state.discovered.has(d.id);
      const card = document.createElement('div');
      card.className = 'disc-card' + (ok ? '' : ' locked');
      card.innerHTML = `
        <div class="disc-top"><span>${ok ? d.icon : '❓'}</span><span>${ok ? d.title : '尚未发现的涌现'}</span></div>
        <div class="disc-desc">${ok ? d.desc : '尝试用铁轨、小路和特色建筑搭配不同地形或派出多列电车试试吧～'}</div>
      `;
      discWrap.appendChild(card);
    }

    // Tab 4: 双画风旅人收藏册 + 实景拍照留影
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

    this.switchJournalTab(defaultTab);
    document.getElementById('modal-journal').classList.remove('hidden');
  }

  switchJournalTab(tabId) {
    document.querySelectorAll('#journal-tabs .tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tabId));
    for (const id of ['overview', 'wishes', 'discoveries', 'postcards']) {
      document.getElementById(`tab-${id}`).classList.toggle('hidden', id !== tabId);
    }
  }

  openWorldModal() {
    const grid = document.getElementById('preset-grid');
    grid.innerHTML = '';
    for (const p of PRESET_META) {
      const hasStamp = this.state.islandStamps.has(p.id);
      const isCur = this.state.presetName === p.id;
      const btn = document.createElement('button');
      btn.className = 'preset-card' + (isCur ? ' current' : '');
      btn.innerHTML = `
        <strong>${p.title}</strong>
        <span>${p.desc}</span>
        <div class="preset-stamp-tag">${hasStamp ? '🏅 已点亮本岛巡游章' : '○ 巡游章待开拓'}</div>
      `;
      btn.addEventListener('click', () => {
        this.state.loadPreset(p.id);
        this._markWorldDirty();
        this.renderer.bakeWorld(this.state);
        this.ensureTrainCount(Math.min(this.trainCount, this.state.maxTrainSlots));
        this.revalidateAllTrains();
        this.syncProgression(true);
        this.scheduleAutoSave();
        document.getElementById('modal-world').classList.add('hidden');
        this.audio.playDiscoveryChime();
        this.showToast('🗺️', `已前往「${p.title}」，所有图鉴与心愿进度已为你保留！`);
      });
      grid.appendChild(btn);
    }
    document.getElementById('modal-world').classList.remove('hidden');
  }

  openPostcardPreview(defaultTitle, defaultCaption) {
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
    const srcCanvas = this.pixel3dCam?.active && this.pixel3dCam.canvas
      ? (() => { this.pixel3dCam.renderFrame(); return this.pixel3dCam.canvas; })()
      : (() => {
          this.renderer.renderFrame(this.elapsed, 0, this.state, this.trains, {
            ...this.viewOptions,
            hideHover: true,
          });
          return this.canvas;
        })();
    const title = document.getElementById('postcard-title-input').value;
    const caption = document.getElementById('postcard-caption-input').value;
    this.lastPostcardUrl = captureCanvasPostcardDataUrl(srcCanvas, {
      title,
      caption,
      stampStyle: this.state.selectedStamp,
    });
    document.getElementById('postcard-preview-img').src = this.lastPostcardUrl;
  }

  showToast(icon, text) {
    const box = document.getElementById('toast-container');
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = `<span>${icon}</span><span>${text}</span>`;
    box.appendChild(el);
    setTimeout(() => {
      el.style.transition = 'opacity 0.25s ease';
      el.style.opacity = '0';
      setTimeout(() => el.remove(), 260);
    }, 3000);
  }

  scheduleAutoSave() {
    this.syncPrefsToState('ss');
    if (this.lastSaveTimer) clearTimeout(this.lastSaveTimer);
    this.lastSaveTimer = setTimeout(() => {
      this.syncPrefsToState('ss');
      this.state.saveToLocalStorage();
    }, 450);
  }

  loop(ts) {
    if (this._stopped) return;
    requestAnimationFrame(nextTs => this.loop(nextTs));
    if (document.hidden) {
      this.lastTs = ts;
      return;
    }
    if (this.powerLimiter.shouldSkipFrame(ts)) {
      return;
    }
    const rawDtMs = Math.max(1, ts - this.lastTs);
    const dt = Math.min(0.05, rawDtMs / 1000);
    this.lastTs = ts;
    this.elapsed += dt;

    if (!this.powerLimiter.isLowPower(ts)) {
      const qp = this.qualityGov.recordFrame(rawDtMs);
      if (qp.changed) {
        this.applyQualityProfile(qp);
      }
    }

    if (this.ssTween) {
      this.ssTween.age += dt;
      const p = Math.min(1, this.ssTween.age / this.ssTween.duration);
      const k = MOTION_EASE.easeInOut(p);
      this.viewOptions.cameraYaw = this.ssTween.fromYaw + (this.ssTween.toYaw - this.ssTween.fromYaw) * k;
      this.viewOptions.zoom = this.ssTween.fromZoom + (this.ssTween.toZoom - this.ssTween.fromZoom) * k;
      this.viewOptions.tiltSquash = this.ssTween.fromTilt + (this.ssTween.toTilt - this.ssTween.fromTilt) * k;
      this.viewOptions.panX = this.ssTween.fromPanX + (this.ssTween.toPanX - this.ssTween.fromPanX) * k;
      this.viewOptions.panY = this.ssTween.fromPanY + (this.ssTween.toPanY - this.ssTween.fromPanY) * k;
      const tiltEl = document.getElementById('rng-tilt');
      const tiltLbl = document.getElementById('lbl-tilt');
      if (tiltEl) tiltEl.value = this.viewOptions.tiltSquash.toFixed(2);
      if (tiltLbl) tiltLbl.textContent = this.viewOptions.tiltSquash.toFixed(2);
      if (p >= 1) this.ssTween = null;
    }

    this.updateGrowPlayback(dt);
    if (this.roamMode) {
      this.updateRoamPan(dt);
    }

    // 自动四季 / 日夜轮转计时器
    if (this.state.prefs.autoCycle) {
      this.autoCycleElapsed += dt;
      const interval = Math.max(5, Number(this.state.prefs.autoCycleSec) || 30);
      if (this.autoCycleElapsed >= interval) {
        this.autoCycleElapsed = 0;
        const next = computeNextCycleStep(
          this.viewOptions.timeMode,
          this.viewOptions.weatherMode,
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

    if (this.autoSpin && !this.dragMode) {
      this.viewOptions.cameraYaw += dt * 0.22;
    }

    for (const tr of this.trains) {
      tr.update(dt, this.state, this.speedMult, {
        onRailClack: spd => this.audio.playRailClack(spd),
        onStationStop: runner => {
          this.audio.playStationChime();
          this.state.totalTrips += 1;
          const icon = TRIP_ICONS[this.state.totalTrips % TRIP_ICONS.length];
          this.renderer.spawnBubble(runner.head.wx * VOX, runner.head.wz * VOX, 34, icon);
          this.syncProgression(false);
          this.scheduleAutoSave();
        },
        onSteamPuff: (vx, vz) => this.renderer.spawnSteam(vx, vz, 31),
      });
    }

    // 全部在线电车共享触发道口栏杆与叮当铃声
    for (const cr of this.renderer.crossings) {
      let minDist = 99;
      for (const tr of this.trains) {
        if (!tr.active || tr.phase === 'wait') continue;
        const d = Math.hypot(tr.head.wx - cr.wx, tr.head.wz - cr.wz);
        if (d < minDist) minDist = d;
      }
      const target = minDist < 2.5 ? 1 : 0;
      cr.closedAmt += (target - cr.closedAmt) * Math.min(1, dt * 6.5);
      if (minDist < 2.5 && this.elapsed - cr.lastBellTime > 0.72) {
        cr.lastBellTime = this.elapsed;
        this.audio.playCrossingBell();
      }
    }

    // 追焦指定电车
    const chaseTarget = this.trains[this.activeTrainIdx] || this.trains[0];
    if (this.chaseCam && chaseTarget?.active && chaseTarget.phase !== 'wait') {
      const vx = chaseTarget.head.wx * VOX;
      const vz = chaseTarget.head.wz * VOX;
      const c = Math.cos(this.viewOptions.cameraYaw);
      const s = Math.sin(this.viewOptions.cameraYaw);
      const rx = vx * c - vz * s;
      const ry = vx * s + vz * c;
      const targetPanX = -rx * this.viewOptions.zoom;
      const targetPanY = -ry * this.viewOptions.zoom * this.viewOptions.tiltSquash;
      this.viewOptions.panX += (targetPanX - this.viewOptions.panX) * Math.min(1, dt * 5);
      this.viewOptions.panY += (targetPanY - this.viewOptions.panY) * Math.min(1, dt * 5);
    }

    if (this.pixel3dCam?.active) {
      this.pixel3dCam.update(dt, this.elapsed, this.state, {
        onRailClack: spd => this.audio.playRailClack(spd),
        onCrossingBell: () => this.audio.playCrossingBell(),
        onStationStop: () => {
          this.audio.playStationChime();
          this.state.totalTrips += 1;
          this.syncProgression(false);
          this.scheduleAutoSave();
        },
      });
      return;
    }

    if (this._pendingHoverEvt) {
      const evt = this._pendingHoverEvt;
      this._pendingHoverEvt = null;
      this._updateHoverPreview(evt);
    }

    this.renderer.updateEffects(dt, this.elapsed, this.viewOptions.weatherMode, this.state);
    this.renderer.renderFrame(this.elapsed, dt, this.state, this.trains, this.viewOptions);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.__stackApp = new SpriteStackApp();
});
