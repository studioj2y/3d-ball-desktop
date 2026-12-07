/**
 * Sprite Stack 端按需启用的真·3D 像素风透视相机管线（Plan B）
 * 仅在点击「跟车」或「漫游」时懒初始化 WebGL，常规 2.5D 俯视切片模式零开销。
 * 特性：
 *  - 低分渲染目标 + NearestFilter 硬像素网格缩放
 *  - 线性渲染目标 -> ACESFilmic -> sRGB -> 4x4 Bayer 有序抖动与色彩量化（零双重 Gamma 发白）
 *  - 1 像素前景二阶深度轮廓线（不误描倾斜海面/草皮）+ 夜间暖光
 *  - 透视跟车 / 车头驾驶室第一视角 & 岛内 WASD+ER 站台第一人称自由漫游
 */

import * as THREE from 'three';
import { OrbitControls } from '../../vendor/OrbitControls.js';
import { GRID_SIZE, LEVEL_H, WATER_Y } from '../constants.js';
import { gridToWorld, worldToGrid, isInsideBottle, isTunnelTile } from '../railGraph.js';
import {
  SceneAssets,
  createDioramaBase,
  buildTileGroup,
  buildStaticWorldBatch,
  disposeStaticWorldBatch,
  disposeTileGroup,
} from '../meshBuilder.js';
import { MOTION_EASE } from '../motionAndQuality.js';
import { AtmosphereSystem } from '../atmosphere.js';
import { TrainAndLifeSystem } from '../trainSystem.js';

const _PX3D_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const _PX3D_FRAG = /* glsl */ `
  precision highp float;

  uniform sampler2D tColor;
  uniform sampler2D tDepth;
  uniform vec2 uTexel;
  uniform vec2 uPixelRes;
  uniform float uNear;
  uniform float uFar;
  uniform float uNightAmt;
  uniform float uSunsetAmt;
  uniform float uQuantLevels;
  uniform float uDitherAmt;

  varying vec2 vUv;

  float _px3dReadDepth(vec2 uv) {
    float z = texture2D(tDepth, clamp(uv, vec2(0.0), vec2(1.0))).x;
    float ndc = z * 2.0 - 1.0;
    return (2.0 * uNear * uFar) / max(0.0001, (uFar + uNear - ndc * (uFar - uNear)));
  }

  float _px3dLuma(vec3 c) {
    return dot(c, vec3(0.299, 0.587, 0.114));
  }

  float _px3dBayer4(vec2 p) {
    int x = int(mod(p.x, 4.0));
    int y = int(mod(p.y, 4.0));
    int idx = y * 4 + x;
    float v = 0.0;
    if (idx == 0) v = 0.0;
    else if (idx == 1) v = 8.0;
    else if (idx == 2) v = 2.0;
    else if (idx == 3) v = 10.0;
    else if (idx == 4) v = 12.0;
    else if (idx == 5) v = 4.0;
    else if (idx == 6) v = 14.0;
    else if (idx == 7) v = 6.0;
    else if (idx == 8) v = 3.0;
    else if (idx == 9) v = 11.0;
    else if (idx == 10) v = 1.0;
    else if (idx == 11) v = 9.0;
    else if (idx == 12) v = 15.0;
    else if (idx == 13) v = 7.0;
    else if (idx == 14) v = 13.0;
    else v = 5.0;
    return (v + 0.5) / 16.0 - 0.5;
  }

  void main() {
    vec2 pixCoord = floor(vUv * max(uPixelRes, vec2(1.0)));
    vec2 snappedUv = (pixCoord + 0.5) / max(uPixelRes, vec2(1.0));

    vec3 col = texture2D(tColor, snappedUv).rgb;
    float dC = _px3dReadDepth(snappedUv);
    float dL = _px3dReadDepth(snappedUv - vec2(uTexel.x, 0.0));
    float dR = _px3dReadDepth(snappedUv + vec2(uTexel.x, 0.0));
    float dU = _px3dReadDepth(snappedUv - vec2(0.0, uTexel.y));
    float dD = _px3dReadDepth(snappedUv + vec2(0.0, uTexel.y));

    float minD = min(dC, min(min(dL, dR), min(dU, dD)));
    float fgMask = 1.0 - smoothstep(40.0, 72.0, minD);
    float d2 = (abs(dL + dR - 2.0 * dC) + abs(dU + dD - 2.0 * dC)) / max(0.55, dC * 0.065);
    float edgeMask = smoothstep(0.38, 0.78, d2) * fgMask * 0.68;

    vec3 dayInk = vec3(0.08, 0.07, 0.09);
    vec3 sunsetInk = vec3(0.11, 0.05, 0.09);
    vec3 nightInk = vec3(0.02, 0.03, 0.07);
    vec3 inkCol = mix(dayInk, sunsetInk, clamp(uSunsetAmt, 0.0, 1.0));
    inkCol = mix(inkCol, nightInk, clamp(uNightAmt, 0.0, 1.0));

    if (uNightAmt > 0.12) {
      vec2 gStep = uTexel * 1.5;
      vec3 glowAvg = (
        texture2D(tColor, snappedUv + vec2(gStep.x, gStep.y)).rgb +
        texture2D(tColor, snappedUv + vec2(-gStep.x, gStep.y)).rgb +
        texture2D(tColor, snappedUv + vec2(gStep.x, -gStep.y)).rgb +
        texture2D(tColor, snappedUv + vec2(-gStep.x, -gStep.y)).rgb
      ) * 0.25;
      float warmMask = smoothstep(0.45, 0.95, _px3dLuma(glowAvg)) * smoothstep(0.02, 0.25, glowAvg.r - glowAvg.b);
      col += glowAvg * warmMask * (0.28 * uNightAmt);
    }

    col = mix(col, inkCol, clamp(edgeMask, 0.0, 0.74));

    gl_FragColor = vec4(max(vec3(0.0), col), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>

    float bayer = _px3dBayer4(pixCoord);
    vec3 quant = floor(gl_FragColor.rgb * uQuantLevels + bayer * uDitherAmt + 0.5) / uQuantLevels;
    gl_FragColor.rgb = clamp(quant, 0.0, 1.0);
  }
`;

export class Pixel3dCamView {
  constructor(containerEl) {
    this.containerEl = containerEl;
    this.initialized = false;
    this.supported = true;
    this.active = false;
    this.mode = null; // 'follow' | 'roam' | null
    this.cabView = false;
    this.tunnelCamBlend = 0;
    this.inTunnelState = false;
    this.onTunnelStateChange = null;
    this.tunnelLight = null;
    this.pixelMode = 'hd';
    this.worldRevision = -1;

    this.renderer = null;
    this.canvas = null;
    this.scene = null;
    this.camera = null;
    this.controls = null;
    this.assets = null;
    this.baseRig = null;
    this.atmosphere = null;
    this.worldRoot = null;
    this.trainSys = null;
    this.staticBatchGroup = null;
    this.tileGroups = new Array(GRID_SIZE * GRID_SIZE).fill(null);
    this.dynamicRefs = {
      crossings: [],
      lighthouses: [],
      onsens: [],
      trees: [],
      cats: [],
    };

    this.rt = null;
    this.quadScene = null;
    this.quadCam = null;
    this.quadGeo = null;
    this.quadMat = null;
    this.pw = 480;
    this.ph = 270;

    this.roamKeys = new Set();
    this.roamSpots = [];
    this.roamSpotIdx = 0;
    this.camTween = null;
    this._shadowFrame = 0;

    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2();
    this.pointerDownPos = { x: 0, y: 0 };
    this.onToyInteract = null;
  }

  ensureInit(state, opts = {}) {
    if (!this.supported || !this.containerEl) return false;
    if (this.initialized) return true;

    try {
      const w = Math.max(320, window.innerWidth || 1280);
      const h = Math.max(240, window.innerHeight || 720);

      this.renderer = new THREE.WebGLRenderer({
        antialias: false,
        preserveDrawingBuffer: false,
        powerPreference: 'high-performance',
      });
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(w, h, false);
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.BasicShadowMap;
      this.renderer.shadowMap.autoUpdate = false;
      this.renderer.shadowMap.needsUpdate = true;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.08;
      this.canvas = this.renderer.domElement;
      this.canvas.style.width = '100%';
      this.canvas.style.height = '100%';
      this.canvas.style.display = 'block';
      this.canvas.style.imageRendering = 'pixelated';
      this.containerEl.innerHTML = '';
      this.containerEl.appendChild(this.canvas);

      const isWebGL2 = Boolean(this.renderer.capabilities?.isWebGL2);
      const hasDepthTex = isWebGL2 || Boolean(this.renderer.extensions?.get?.('WEBGL_depth_texture'));
      if (!hasDepthTex) {
        this.supported = false;
        this.renderer.dispose();
        this.containerEl.innerHTML = '';
        return false;
      }

      this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(44, w / Math.max(1, h), 0.1, 120);
      this.camera.position.set(-10.5, 4.2, 12.8);

      this.controls = new OrbitControls(this.camera, this.canvas);
      this.controls.enableDamping = true;
      this.controls.dampingFactor = 0.1;
      this.controls.minDistance = 1.1;
      this.controls.maxDistance = 11.5;
      this.controls.minPolarAngle = 0.15;
      this.controls.maxPolarAngle = Math.PI * 0.68;

      this.assets = new SceneAssets();
      this.baseRig = createDioramaBase(this.scene, this.assets);
      this.atmosphere = new AtmosphereSystem(this.scene, this.assets, this.baseRig.waterMat);
      this.worldRoot = new THREE.Group();
      this.scene.add(this.worldRoot);
      this.trainSys = new TrainAndLifeSystem(this.scene);

      this._initPixelTarget(w, h);
      this.tunnelLight = new THREE.PointLight('#ffd28a', 0, 3.8, 1.8);
      this.tunnelLight.castShadow = false;
      this.scene.add(this.tunnelLight);
      this._bindCanvasEvents();

      this.initialized = true;
      if (state) {
        this.syncWorldIfNeeded(state, opts.worldRevision ?? 0, opts);
      }
      return true;
    } catch (err) {
      console.warn('[Pixel3dCamView] WebGL init failed:', err);
      this.supported = false;
      return false;
    }
  }

  _computeVirtualSize(w, h) {
    const aspect = Math.max(0.5, w / Math.max(1, h));
    const targetH = this.pixelMode === 'retro' ? 188 : 270;
    const minW = this.pixelMode === 'retro' ? 120 : 160;
    const pw = Math.max(minW, Math.round(targetH * aspect));
    return { pw, ph: targetH };
  }

  _initPixelTarget(w, h) {
    const { pw, ph } = this._computeVirtualSize(w, h);
    this.pw = pw;
    this.ph = ph;

    // 保持线性色彩空间：scene 写入线性 RGBA -> 后处理执行 1 次 ACESFilmic + sRGB -> Bayer 抖动量化
    const rt = new THREE.WebGLRenderTarget(pw, ph, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: true,
      stencilBuffer: false,
    });
    const depthTex = new THREE.DepthTexture(pw, ph);
    depthTex.format = THREE.DepthFormat;
    depthTex.type = THREE.UnsignedIntType;
    depthTex.minFilter = THREE.NearestFilter;
    depthTex.magFilter = THREE.NearestFilter;
    rt.depthTexture = depthTex;
    this.rt = rt;

    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quadScene = new THREE.Scene();
    this.quadGeo = new THREE.PlaneGeometry(2, 2);
    this.quadMat = new THREE.ShaderMaterial({
      uniforms: {
        tColor: { value: rt.texture },
        tDepth: { value: depthTex },
        uTexel: { value: new THREE.Vector2(1 / pw, 1 / ph) },
        uPixelRes: { value: new THREE.Vector2(pw, ph) },
        uNear: { value: 0.1 },
        uFar: { value: 120.0 },
        uNightAmt: { value: 0.0 },
        uSunsetAmt: { value: 0.0 },
        uQuantLevels: { value: this.pixelMode === 'retro' ? 16.0 : 26.0 },
        uDitherAmt: { value: this.pixelMode === 'retro' ? 0.65 : 0.42 },
      },
      vertexShader: _PX3D_VERT,
      fragmentShader: _PX3D_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: true,
    });

    const mesh = new THREE.Mesh(this.quadGeo, this.quadMat);
    mesh.frustumCulled = false;
    this.quadScene.add(mesh);
  }

  _bindCanvasEvents() {
    if (!this.canvas) return;
    this.canvas.addEventListener('contextmenu', e => e.preventDefault());
    this.canvas.addEventListener('pointerdown', e => {
      this.camTween = null;
      this.pointerDownPos = { x: e.clientX, y: e.clientY };
    });
    this.canvas.addEventListener('wheel', () => {
      this.camTween = null;
    }, { passive: true });
    this.canvas.addEventListener('pointerup', e => {
      if (!this.active || this.mode !== 'roam' || e.button !== 0) return;
      const moved = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
      if (moved >= 5) return;

      const rect = this.canvas.getBoundingClientRect();
      this.pointerNDC.x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      this.pointerNDC.y = -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
      this.raycaster.setFromCamera(this.pointerNDC, this.camera);
      const targets = [...this.trainSys.trains.map(t => t.root), this.worldRoot];
      const hits = this.raycaster.intersectObjects(targets, true);
      for (const h of hits) {
        if (h.object?.userData?.interactType) {
          this.onToyInteract?.(h.object.userData, h.point);
          break;
        }
      }
    });
  }

  resize(w, h) {
    if (!this.initialized || !this.renderer) return;
    const width = Math.max(240, w || window.innerWidth || 1280);
    const height = Math.max(200, h || window.innerHeight || 720);
    const aspect = width / Math.max(1, height);
    this.camera.fov = aspect < 1.25 ? Math.min(56, 44 * (1.28 / Math.max(0.75, aspect))) : 44;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(width, height, false);

    const { pw, ph } = this._computeVirtualSize(width, height);
    if (pw !== this.pw || ph !== this.ph) {
      this.pw = pw;
      this.ph = ph;
      this.rt?.setSize(pw, ph);
      if (this.quadMat) {
        this.quadMat.uniforms.uTexel.value.set(1 / pw, 1 / ph);
        this.quadMat.uniforms.uPixelRes.value.set(pw, ph);
      }
    }
  }

  setPixelMode(mode) {
    this.pixelMode = mode === 'retro' ? 'retro' : 'hd';
    if (this.quadMat) {
      this.quadMat.uniforms.uQuantLevels.value = this.pixelMode === 'retro' ? 16.0 : 26.0;
      this.quadMat.uniforms.uDitherAmt.value = this.pixelMode === 'retro' ? 0.65 : 0.42;
    }
    if (this.initialized) {
      this.resize(window.innerWidth, window.innerHeight);
    }
  }

  rebuildAllTiles(state) {
    if (!this.initialized) return;
    if (this.staticBatchGroup) {
      disposeStaticWorldBatch(this.staticBatchGroup);
      this.staticBatchGroup = null;
    }
    for (const g of this.tileGroups) {
      if (g) disposeTileGroup(g);
    }
    while (this.worldRoot.children.length > 0) {
      this.worldRoot.remove(this.worldRoot.children[0]);
    }
    this.tileGroups.fill(null);

    for (let z = 0; z < GRID_SIZE; z++) {
      for (let x = 0; x < GRID_SIZE; x++) {
        this._rebuildSingleTile(state, x, z);
      }
    }
    this._recollectDynamicRefs();
    this._refreshStaticBatch();
    if (this.renderer?.shadowMap) this.renderer.shadowMap.needsUpdate = true;
  }

  _rebuildSingleTile(state, gx, gz) {
    const idx = state.idx(gx, gz);
    const old = this.tileGroups[idx];
    if (old) {
      disposeTileGroup(old);
      this.worldRoot.remove(old);
    }
    const localDyn = { crossings: [], lighthouses: [], onsens: [], trees: [], cats: [] };
    const grp = buildTileGroup(state, gx, gz, this.assets, localDyn);
    grp.userData.dyn = localDyn;
    this.tileGroups[idx] = grp;
    this.worldRoot.add(grp);
  }

  rebuildSingleTileAndBatch(state, gx, gz) {
    if (!this.initialized) return;
    if (this.staticBatchGroup) {
      disposeStaticWorldBatch(this.staticBatchGroup);
      this.staticBatchGroup = null;
    }
    this._rebuildSingleTile(state, gx, gz);
    this._recollectDynamicRefs();
    this._refreshStaticBatch();
    if (this.renderer?.shadowMap) this.renderer.shadowMap.needsUpdate = true;
  }

  _recollectDynamicRefs() {
    const next = { crossings: [], lighthouses: [], onsens: [], trees: [], cats: [] };
    for (const grp of this.tileGroups) {
      if (!grp?.userData?.dyn) continue;
      next.crossings.push(...grp.userData.dyn.crossings);
      next.lighthouses.push(...grp.userData.dyn.lighthouses);
      next.onsens.push(...grp.userData.dyn.onsens);
      next.trees.push(...grp.userData.dyn.trees);
      next.cats.push(...grp.userData.dyn.cats);
    }
    this.dynamicRefs = next;
  }

  _refreshStaticBatch() {
    if (this.staticBatchGroup) {
      disposeStaticWorldBatch(this.staticBatchGroup);
      this.staticBatchGroup = null;
    }
    this.staticBatchGroup = buildStaticWorldBatch(this.tileGroups);
    this.scene.add(this.staticBatchGroup);
  }

  syncWorldIfNeeded(state, rev, opts = {}) {
    if (!this.initialized || !state) return;
    const trainCount = opts.trainCount ?? 1;
    const skinId = opts.skinId || 'enoden';
    const speedMult = opts.speedMult ?? 1.0;
    const timeMode = opts.timeMode || 'day';
    const weatherMode = opts.weatherMode || 'sakura';

    if (rev !== this.worldRevision) {
      this.worldRevision = rev;
      this.rebuildAllTiles(state);
      this.trainSys.ensureTrainCount(state, trainCount, skinId);
      this.trainSys.rebuildCritters(state);
    } else {
      this.trainSys.ensureTrainCount(state, trainCount, skinId);
      this.trainSys.setAllTrainsSkin(skinId);
    }

    this.trainSys.speedMultiplier = speedMult;
    if (opts.activeTrainIdx !== undefined && this.trainSys.trains.length > 0) {
      this.trainSys.activeTrainIdx = opts.activeTrainIdx % this.trainSys.trains.length;
    }
    this.setTimeMode(timeMode);
    this.setWeatherMode(weatherMode);
    if (opts.pixelMode) this.setPixelMode(opts.pixelMode);
  }

  enterMode(mode, state, opts = {}) {
    if (!this.ensureInit(state, opts)) return false;
    this.syncWorldIfNeeded(state, opts.worldRevision ?? 0, opts);

    this.containerEl.classList.remove('hidden');
    this.active = true;
    this.mode = mode;
    this.resize(window.innerWidth, window.innerHeight);

    let spot = null;
    if (mode === 'follow') {
      this.controls.enabled = false;
      this.roamKeys.clear();
      this.trainSys.revalidateAllTrains(state);
      const tr = this.trainSys.getActiveTrain();
      if (!tr || !tr.active) {
        this.exitMode();
        return false;
      }
      this.camera.near = 0.05;
      this.camera.updateProjectionMatrix();
      this.tunnelCamBlend = this._sampleTunnelFactor(state, tr);
      this.inTunnelState = this.tunnelCamBlend > 0.55;
      this.onTunnelStateChange?.(this.inTunnelState);
      this._snapFollowCamera(tr);
    } else if (mode === 'roam') {
      this.camera.near = 0.1;
      this.resize(window.innerWidth, window.innerHeight);
      this.controls.enabled = true;
      this.controls.minDistance = 1.1;
      this.controls.maxDistance = 11.5;
      this.roamSpots = this.collectSpots(state);
      spot = this.jumpToNextSpot(true);
    }
    this.renderFrame();
    return { ok: true, spot };
  }

  exitMode() {
    this.active = false;
    this.mode = null;
    this.camTween = null;
    this.roamKeys.clear();
    this.tunnelCamBlend = 0;
    this.inTunnelState = false;
    if (this.tunnelLight) this.tunnelLight.intensity = 0;
    if (this.initialized && this.camera) {
      this.camera.near = 0.1;
      this.atmosphere?.setShadowFocus(0, 0, 8.4);
      this.resize(window.innerWidth, window.innerHeight);
    }
    if (this.containerEl) {
      this.containerEl.classList.add('hidden');
    }
  }

  setCabView(flag) {
    this.cabView = Boolean(flag);
    if (this.initialized && this.active && this.mode === 'follow') {
      const tr = this.trainSys.getActiveTrain();
      if (tr?.active) this._snapFollowCamera(tr);
    }
    return this.cabView;
  }

  toggleCabView() {
    return this.setCabView(!this.cabView);
  }

  nextTrain() {
    if (!this.initialized || !this.trainSys.trains.length) return 0;
    this.trainSys.activeTrainIdx = (this.trainSys.activeTrainIdx + 1) % this.trainSys.trains.length;
    const tr = this.trainSys.getActiveTrain();
    if (tr?.active && this.mode === 'follow') {
      this._snapFollowCamera(tr);
    }
    return this.trainSys.activeTrainIdx;
  }

  setTimeMode(mode) {
    if (this.initialized && this.atmosphere) this.atmosphere.setTimeMode(mode);
  }

  setWeatherMode(mode) {
    if (this.initialized && this.atmosphere) this.atmosphere.setWeatherMode(mode);
  }

  setSpeed(mult) {
    if (this.initialized && this.trainSys) this.trainSys.speedMultiplier = mult;
  }

  setSkin(skinId) {
    if (this.initialized && this.trainSys) this.trainSys.setAllTrainsSkin(skinId);
  }

  ensureTrainCount(state, count, skinId) {
    if (this.initialized && this.trainSys) this.trainSys.ensureTrainCount(state, count, skinId);
  }

  flipTrains(state) {
    if (this.initialized && this.trainSys) this.trainSys.flipTrains(state);
  }

  triggerHorn() {
    if (!this.initialized || !this.trainSys) return;
    const tr = this.trainSys.getActiveTrain();
    if (tr) tr.bounceTimer = 0.3;
  }

  bounceTrain(trainId) {
    if (this.initialized && this.trainSys) this.trainSys.bounceTrain(trainId);
  }

  triggerTreeShake(gx, gz, point) {
    if (!this.initialized) return;
    const tr = this.dynamicRefs.trees.find(item => item.gx === gx && item.gz === gz);
    if (tr) tr.shakeTimer = 0.5;
    if (point) this.atmosphere.burstPetals(point.x, point.y + 0.15, point.z, 18);
  }

  triggerCatBounce(gx, gz) {
    if (!this.initialized) return;
    const cat = this.dynamicRefs.cats.find(c => c.gx === gx && c.gz === gz);
    if (cat) cat.bounceTimer = 0.4;
  }

  spawnOnsenSteam(point) {
    if (!this.initialized || !point) return;
    for (let i = 0; i < 6; i++) {
      this.atmosphere.spawnSteam(point.x, point.y + 0.1, point.z, 1.35);
    }
  }

  collectSpots(state) {
    const spots = [];
    for (let gz = 0; gz < GRID_SIZE; gz++) {
      for (let gx = 0; gx < GRID_SIZE; gx++) {
        if (!isInsideBottle(gx, gz)) continue;
        const tile = state.getTile(gx, gz);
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

  jumpToNextSpot(isFirst = false, state = null) {
    if (state && (!this.roamSpots || this.roamSpots.length === 0)) {
      this.roamSpots = this.collectSpots(state);
    }
    if (!this.roamSpots || this.roamSpots.length === 0) {
      const { wx, wz } = gridToWorld(6, 6);
      this.roamSpots = [{ priority: 9, label: '海岛中心', gx: 6, gz: 6, wx, wz, y: LEVEL_H }];
    }
    this.roamSpotIdx = isFirst ? 0 : (this.roamSpotIdx + 1) % this.roamSpots.length;
    const spot = this.roamSpots[this.roamSpotIdx];
    if (!this.initialized) return spot;

    const targetY = Math.max(0.2, Math.min(5.5, spot.y + 0.55));
    this.controls.target.set(spot.wx, targetY, spot.wz);

    const offsetX = spot.wx >= 0 ? -2.2 : 2.2;
    const offsetZ = spot.wz >= 0 ? -1.8 : 2.1;
    let cx = spot.wx + offsetX;
    let cz = spot.wz + offsetZ;
    const r = Math.hypot(cx, cz);
    if (r > 7.6) {
      const s = 7.6 / r;
      cx *= s;
      cz *= s;
    }
    const cy = Math.max(0.95, Math.min(6.8, spot.y + 1.45));
    const toTarget = new THREE.Vector3(spot.wx, targetY, spot.wz);
    const toPos = new THREE.Vector3(cx, cy, cz);
    if (isFirst) {
      this.camTween = null;
      this.controls.target.copy(toTarget);
      this.camera.position.copy(toPos);
      this.controls.update();
    } else {
      this.camTween = {
        fromPos: this.camera.position.clone(),
        fromTarget: this.controls.target.clone(),
        toPos,
        toTarget,
        age: 0,
        duration: 0.42,
      };
    }
    this.atmosphere?.setShadowFocus(spot.wx, spot.wz, 5.2);
    if (this.renderer?.shadowMap) this.renderer.shadowMap.needsUpdate = true;
    return spot;
  }

  _sampleTunnelFactor(state, tr) {
    if (!tr || !tr.active || tr.phase !== 'inside' || !state) return 0;
    const fwdX = Math.sin(tr.headYaw);
    const fwdZ = Math.cos(tr.headYaw);
    const check = (wx, wz) => {
      const { gx, gz } = worldToGrid(wx, wz);
      return isTunnelTile(state.getTile(gx, gz));
    };
    let w = 0;
    if (check(tr.headPos.x, tr.headPos.z)) w = 1.0;
    if (check(tr.headPos.x + fwdX * 0.82, tr.headPos.z + fwdZ * 0.82)) w = 1.0;
    if (check(tr.headPos.x - fwdX * 0.65, tr.headPos.z - fwdZ * 0.65)) w = Math.max(w, 0.8);
    return w;
  }

  _computeFollowPose(tr, tunnelT = 0) {
    const clampedX = Math.max(-9.2, Math.min(9.2, tr.headPos.x));
    const fwdX = Math.sin(tr.headYaw);
    const fwdZ = Math.cos(tr.headYaw);
    const openPos = this.cabView
      ? new THREE.Vector3(clampedX + fwdX * 0.46, tr.headPos.y + 0.58, tr.headPos.z + fwdZ * 0.46)
      : new THREE.Vector3(clampedX - fwdX * 2.15, tr.headPos.y + 1.25, tr.headPos.z - fwdZ * 2.15);
    const openLook = this.cabView
      ? new THREE.Vector3(clampedX + fwdX * 4.2, tr.headPos.y + 0.46, tr.headPos.z + fwdZ * 4.2)
      : new THREE.Vector3(clampedX + fwdX * 1.4, tr.headPos.y + 0.35, tr.headPos.z + fwdZ * 1.4);
    const baseRate = this.cabView ? 8.5 : 4.5;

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

  _updateFollowCamera(dt, state) {
    const tr = this.trainSys.getActiveTrain();
    if (!tr || !tr.active || tr.phase === 'wait') return;

    const targetTunnel = this._sampleTunnelFactor(state, tr);
    const blendRate = targetTunnel > this.tunnelCamBlend ? 7.5 : 4.2;
    this.tunnelCamBlend += (targetTunnel - this.tunnelCamBlend) * Math.min(1, dt * blendRate);

    const clampedX = Math.max(-9.2, Math.min(9.2, tr.headPos.x));
    const fwdX = Math.sin(tr.headYaw);
    const fwdZ = Math.cos(tr.headYaw);
    if (this.tunnelLight) {
      this.tunnelLight.position.set(clampedX + fwdX * 0.65, tr.headPos.y + 0.34, tr.headPos.z + fwdZ * 0.65);
      this.tunnelLight.intensity = this.tunnelCamBlend * 2.4;
    }

    const aspect = Math.max(0.5, (window.innerWidth || 1280) / Math.max(1, window.innerHeight || 720));
    const baseFov = aspect < 1.25 ? Math.min(56, 44 * (1.28 / Math.max(0.75, aspect))) : 44;
    const nextFov = baseFov + this.tunnelCamBlend * 8.0;
    if (Math.abs(this.camera.fov - nextFov) > 0.05) {
      this.camera.fov = nextFov;
      this.camera.updateProjectionMatrix();
    }

    const inTunnelNow = this.tunnelCamBlend > 0.55;
    if (inTunnelNow !== this.inTunnelState) {
      this.inTunnelState = inTunnelNow;
      this.onTunnelStateChange?.(inTunnelNow);
    }

    const pose = this._computeFollowPose(tr, this.tunnelCamBlend);
    const lerpK = Math.min(1, dt * pose.lerpRate);
    this.camera.position.lerp(pose.pos, lerpK);
    this.controls.target.lerp(pose.look, lerpK);
    this.camera.lookAt(this.controls.target);
  }

  _updateRoamCamera(dt) {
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
        if (camR > 7.8) {
          const s = 7.8 / camR;
          this.camera.position.x *= s;
          this.camera.position.z *= s;
        }
        this.camera.position.y = Math.max(0.95, Math.min(6.8, this.camera.position.y));

        const tgtR = Math.hypot(this.controls.target.x, this.controls.target.z);
        if (tgtR > 7.5) {
          const s = 7.5 / tgtR;
          this.controls.target.x *= s;
          this.controls.target.z *= s;
        }
        this.controls.target.y = Math.max(0.2, Math.min(5.5, this.controls.target.y));
      }
    }
    this.controls.update();
  }

  update(dt, elapsedTime, state, callbacks = {}) {
    if (!this.initialized || !this.active) return;

    this.baseRig.updateWater(elapsedTime);
    this.atmosphere.update(dt, elapsedTime);
    this.baseRig.updateBottleAmbient(elapsedTime, dt, this.atmosphere.currentNightAmt);

    this.trainSys.update(
      dt,
      elapsedTime,
      state,
      this.dynamicRefs,
      this.atmosphere.currentNightAmt,
      {
        onRailClack: spd => callbacks.onRailClack?.(spd),
        onCrossingBell: () => callbacks.onCrossingBell?.(),
        onStationStop: () => callbacks.onStationStop?.(),
        onSteamPuff: (x, y, z) => this.atmosphere.spawnSteam(x, y, z, 0.85),
        onOnsenSteam: (x, y, z) => this.atmosphere.spawnSteam(x, y, z, 1.0),
      }
    );

    if (this.mode === 'follow') {
      this._updateFollowCamera(dt, state);
      this.atmosphere?.setShadowFocus(this.controls.target.x, this.controls.target.z, 5.2);
    } else if (this.mode === 'roam') {
      if (this.camTween) {
        this.camTween.age += dt;
        const p = Math.min(1, this.camTween.age / this.camTween.duration);
        const k = MOTION_EASE.easeInOut(p);
        this.camera.position.lerpVectors(this.camTween.fromPos, this.camTween.toPos, k);
        this.controls.target.lerpVectors(this.camTween.fromTarget, this.camTween.toTarget, k);
        this.camera.lookAt(this.controls.target);
        if (p >= 1) this.camTween = null;
      } else {
        this._updateRoamCamera(dt);
      }
      this.atmosphere?.setShadowFocus(this.controls.target.x, this.controls.target.z, 5.2);
    }
    this._shadowFrame = (this._shadowFrame + 1) % 2;
    if (this._shadowFrame === 0 && this.renderer?.shadowMap) {
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.renderFrame();
  }

  renderFrame() {
    if (!this.initialized || !this.rt) return;
    const nightAmt = this.atmosphere?.currentNightAmt || 0;
    const tMode = this.atmosphere?.timeMode || 'day';
    const sunsetAmt = tMode === 'sunset' ? 1.0 : 0.0;
    const u = this.quadMat.uniforms;
    u.uNear.value = this.camera.near || 0.1;
    u.uFar.value = this.camera.far || 120;
    u.uNightAmt.value = nightAmt;
    u.uSunsetAmt.value = sunsetAmt;

    this.renderer.setRenderTarget(this.rt);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);

    this.renderer.setRenderTarget(null);
    this.renderer.render(this.quadScene, this.quadCam);
  }

  dispose() {
    this.active = false;
    if (!this.initialized) return;
    if (this.staticBatchGroup) {
      disposeStaticWorldBatch(this.staticBatchGroup);
      this.staticBatchGroup = null;
    }
    if (this.rt) {
      this.rt.depthTexture?.dispose?.();
      this.rt.dispose();
    }
    this.quadGeo?.dispose?.();
    this.quadMat?.dispose?.();
    this.renderer?.dispose?.();
    this.initialized = false;
  }
}
