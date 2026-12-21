import * as THREE from 'three';
import { LEVEL_H, WATER_Y, TILE_SIZE, HALF_GRID } from './constants.js';
import { gridToWorld, isInsideBottle, BOTTLE_RADIUS } from './railGraph.js';
import { sampleRoadSurfaceY } from './sceneRules.js';
import { computeNearCameraScale } from './atmosphere.js';

const _SE_MAX_FIREWORK_PARTICLES = 260;
const _SE_MAX_PETAL_PARTICLES = 120;
const _SE_MAX_SEAGULLS = 12;
const _SE_MAX_ONSEN_STEAM = 48;
const _SE_MAX_CAPE_FIREFLIES = 80;
const _SE_MAX_CAPE_STARS = 60;
const _SE_MANUAL_COOLDOWN_SEC = 1.5;

const _SE_FIREWORK_PALETTE = ['#ffe082', '#ff9eb8', '#8ce8d0', '#8ec5ff'];
const _SE_FIREWORK_RGB = _SE_FIREWORK_PALETTE.map(hex => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
});
const _SE_PETAL_COLORS = ['#ff9fc0', '#ffb9d2', '#ffe0ec'];
const _SE_SEAGULL_COLORS = ['#f8fafc', '#d6e0ea'];
const _SE_FIREFLY_PALETTE = ['#ffe98a', '#b8f5b0'];
const _SE_FIREFLY_RGB = _SE_FIREFLY_PALETTE.map(hex => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
});
const _SE_CAPE_STAR_PALETTE = ['#fff3c4', '#c8e4ff'];
const _SE_CAPE_STAR_RGB = _SE_CAPE_STAR_PALETTE.map(hex => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
});

function _seCreateSeagullGeometry() {
  // 轻量 V 字翼海鸥几何（双翼 + 纤细机身三角片，无阴影/双面轻量渲染）
  const positions = new Float32Array([
    // 左翼（内段 + 翼尖）
    0, 0, 0.04,   -0.065, 0.022, 0.005,   0, 0, -0.04,
    -0.065, 0.022, 0.005,   -0.13, 0.004, -0.032,   0, 0, -0.04,
    // 右翼（内段 + 翼尖）
    0, 0, 0.04,   0, 0, -0.04,   0.065, 0.022, 0.005,
    0.065, 0.022, 0.005,   0, 0, -0.04,   0.13, 0.004, -0.032,
    // 机身与尾羽
    0, 0.012, 0.075,   -0.016, 0, -0.055,   0.016, 0, -0.055,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

function _seExtractCellXY(cell) {
  if (!cell) return null;
  if (Array.isArray(cell)) return [cell[0], cell[1]];
  if (Number.isFinite(cell.x) && Number.isFinite(cell.z)) return [cell.x, cell.z];
  if (Number.isFinite(cell.gx) && Number.isFinite(cell.gz)) return [cell.gx, cell.gz];
  return null;
}

function _seCreateGlowTexture() {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(32, 32, 1, 32, 32, 30);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.28, 'rgba(255, 255, 255, 0.86)');
  grad.addColorStop(0.62, 'rgba(255, 255, 255, 0.28)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * 根据时段计算下一次夏日祭海面烟花间隔（白天不燃放，黄昏 8..12s，夜晚 2..4s）
 */
export function computeFireworkInterval(timeMode, rng = Math.random) {
  if (timeMode !== 'sunset' && timeMode !== 'night') return null;
  const raw = typeof rng === 'function' ? Number(rng()) : Math.random();
  const r = Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : 0.5;
  return timeMode === 'sunset' ? 8 + r * 4 : 2 + r * 2;
}

/**
 * 寻找距离给定道路格最近的小瓶内部水面格（level === 0）世界坐标，无水面时回退海缘或中心
 */
export function findNearestSeaWorldPos(state, roadCells, fallbackCenter = null) {
  const refs = [];
  let sumX = 0;
  let sumZ = 0;

  if (Array.isArray(roadCells)) {
    for (const c of roadCells) {
      const xy = _seExtractCellXY(c);
      if (!xy) continue;
      const w = gridToWorld(xy[0], xy[1]);
      refs.push(w);
      sumX += w.wx;
      sumZ += w.wz;
    }
  }

  let cx = 0;
  let cz = 0;
  if (refs.length > 0) {
    cx = sumX / refs.length;
    cz = sumZ / refs.length;
  } else if (fallbackCenter) {
    cx = Number(fallbackCenter.wx ?? fallbackCenter.x ?? 0) || 0;
    cz = Number(fallbackCenter.wz ?? fallbackCenter.z ?? 0) || 0;
    refs.push({ wx: cx, wz: cz });
  }

  if (state && typeof state.size === 'number' && typeof state.getTile === 'function') {
    let bestOpen = null;
    let bestOpenMin = Infinity;
    let bestOpenCent = Infinity;
    let bestAny = null;
    let bestAnyMin = Infinity;
    let bestAnyCent = Infinity;

    for (let z = 0; z < state.size; z++) {
      for (let x = 0; x < state.size; x++) {
        if (!isInsideBottle(x, z)) continue;
        const tile = state.getTile(x, z);
        if (!tile || tile.level !== 0 || tile.building) continue;

        const { wx, wz } = gridToWorld(x, z);
        let minD = Infinity;
        if (refs.length > 0) {
          for (let i = 0; i < refs.length; i++) {
            const dx = wx - refs[i].wx;
            const dz = wz - refs[i].wz;
            const d2 = dx * dx + dz * dz;
            if (d2 < minD) minD = d2;
          }
        } else {
          minD = wx * wx + wz * wz;
        }
        const cDx = wx - cx;
        const cDz = wz - cz;
        const cD = cDx * cDx + cDz * cDz;

        const isOpenWater = !tile.road && !tile.trackMask;
        if (isOpenWater) {
          if (minD < bestOpenMin - 1e-6 || (Math.abs(minD - bestOpenMin) <= 1e-6 && cD < bestOpenCent)) {
            bestOpenMin = minD;
            bestOpenCent = cD;
            bestOpen = { wx, wz };
          }
        } else if (minD < bestAnyMin - 1e-6 || (Math.abs(minD - bestAnyMin) <= 1e-6 && cD < bestAnyCent)) {
          bestAnyMin = minD;
          bestAnyCent = cD;
          bestAny = { wx, wz };
        }
      }
    }

    if (bestOpen) return bestOpen;
    if (bestAny) return bestAny;
  }

  const len = Math.hypot(cx, cz);
  if (len > 0.1) {
    const edgeR = Math.max(1, BOTTLE_RADIUS - 0.6);
    return { wx: (cx / len) * edgeR, wz: (cz / len) * edgeR };
  }
  return { wx: 0, wz: 0 };
}

/**
 * 判断手动点击天空/海面放烟花是否满足时段与冷却要求
 */
export function canLaunchManualFirework(timeMode, lastLaunchSec, nowSec, cooldownSec = _SE_MANUAL_COOLDOWN_SEC) {
  if (timeMode !== 'sunset' && timeMode !== 'night') return false;
  if (!Number.isFinite(nowSec)) return false;
  const last = Number.isFinite(lastLaunchSec) ? lastLaunchSec : -Infinity;
  const cd = Math.max(0, Number.isFinite(cooldownSec) ? cooldownSec : _SE_MANUAL_COOLDOWN_SEC);
  return (nowSec - last) >= cd;
}

/**
 * 按时段返回单个渔港早市实例的海鸥数量（白天 6、黄昏 3、夜晚 0）
 */
export function computeSeagullCountForTime(timeMode) {
  if (timeMode === 'day') return 6;
  if (timeMode === 'sunset') return 3;
  return 0;
}

/**
 * 按天气返回雪见汤烟的蒸汽每秒生成速率（雪天 12、其他 5.5）
 */
export function computeOnsenSteamRate(weatherMode) {
  return weatherMode === 'snow' ? 12 : 5.5;
}

/**
 * 判断当前时段是否显示萤火海岬的萤火与海面星芒（黄昏/夜晚）
 */
export function shouldShowCapeFireflies(timeMode) {
  return timeMode === 'sunset' || timeMode === 'night';
}

/**
 * 场景动态粒子系统（池化零分配）：
 * 1. 夏日祭海面加性光晕烟花（Points 260 粒子池，无阴影/无深度写入）
 * 2. 落樱参道沿石阶向下的花瓣溪流与点击花瓣爆发（InstancedMesh 120 粒子池）
 */
export class SceneEffectsSystem {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'sceneEffectsGroup';
    if (scene && typeof scene.add === 'function') {
      scene.add(this.group);
    }

    this._elapsedSec = 0;
    this._lastManualSec = -Infinity;
    this._fireworkTimer = null;
    this._prevTimeMode = null;
    this._festivalCursor = 0;
    this._petalSpawnAccum = 0;
    this._edgeCursor = 0;
    this._reusableEdges = [];
    this._pendingDouble = { active: false, timer: 0, wx: 0, wz: 0, scale: 1.0 };
    this._steamSpawnAccum = 0;
    this._onsenCursor = 0;
    this._capeAnchorCursor = 0;
    this._reusableHarborCenters = Array.from({ length: 16 }, () => ({ wx: 0, wz: 0 }));
    this._reusableOnsenCenters = Array.from({ length: 16 }, () => ({ wx: 0, wy: 0, wz: 0 }));
    this._reusableCapeAnchors = Array.from({ length: 48 }, () => ({ wx: 0, wy: 0, wz: 0 }));
    this._reusableCapeWaters = Array.from({ length: 60 }, () => ({ wx: 0, wz: 0 }));

    // 1. 烟花粒子池（THREE.Points，AdditiveBlending，depthWrite=false，castShadow=false，receiveShadow=false）
    this._fwPool = Array.from({ length: _SE_MAX_FIREWORK_PARTICLES }, () => ({
      active: false,
      isRocket: false,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      r: 1,
      g: 1,
      b: 1,
      age: 0,
      life: 1,
      scale: 1,
      colorIdx: 0,
    }));
    this._fwPositions = new Float32Array(_SE_MAX_FIREWORK_PARTICLES * 3);
    this._fwColors = new Float32Array(_SE_MAX_FIREWORK_PARTICLES * 3);
    this._fwPosAttr = new THREE.BufferAttribute(this._fwPositions, 3);
    this._fwPosAttr.setUsage(THREE.DynamicDrawUsage);
    this._fwColAttr = new THREE.BufferAttribute(this._fwColors, 3);
    this._fwColAttr.setUsage(THREE.DynamicDrawUsage);

    this.fireworkGeo = new THREE.BufferGeometry();
    this.fireworkGeo.setAttribute('position', this._fwPosAttr);
    this.fireworkGeo.setAttribute('color', this._fwColAttr);
    this.fireworkGeo.setDrawRange(0, 0);

    this._glowTex = _seCreateGlowTexture();
    this.fireworkMat = new THREE.PointsMaterial({
      size: 0.32,
      sizeAttenuation: true,
      map: this._glowTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.fireworkPoints = new THREE.Points(this.fireworkGeo, this.fireworkMat);
    this.fireworkPoints.castShadow = false;
    this.fireworkPoints.receiveShadow = false;
    this.fireworkPoints.frustumCulled = false;
    this.fireworkPoints.visible = false;
    this.fireworkPoints.raycast = () => {};
    this.group.add(this.fireworkPoints);

    // 2. 樱花参道石阶花瓣溪流粒子池（InstancedMesh 120 粒子，depthWrite=false，castShadow=false，receiveShadow=false）
    this._petalPool = Array.from({ length: _SE_MAX_PETAL_PARTICLES }, () => ({
      active: false,
      isBurst: false,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      swayAmp: 0.22,
      swayFreq: 3.0,
      rx: 0,
      ry: 0,
      rz: 0,
      phase: 0,
      age: 0,
      life: 1,
      restTimer: 0,
      restDuration: 0,
      restY: 0,
    }));
    this._dummy = new THREE.Object3D();

    this.petalGeo = new THREE.BoxGeometry(0.075, 0.012, 0.050);
    this.petalMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    });
    this.petalInst = new THREE.InstancedMesh(this.petalGeo, this.petalMat, _SE_MAX_PETAL_PARTICLES);
    this.petalInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.petalInst.castShadow = false;
    this.petalInst.receiveShadow = false;
    this.petalInst.frustumCulled = false;
    this.petalInst.count = 0;
    this.petalInst.visible = false;
    this.petalInst.raycast = () => {};

    const tmpCol = new THREE.Color();
    for (let i = 0; i < _SE_MAX_PETAL_PARTICLES; i++) {
      tmpCol.set(_SE_PETAL_COLORS[i % _SE_PETAL_COLORS.length]);
      this.petalInst.setColorAt(i, tmpCol);
    }
    if (this.petalInst.instanceColor) {
      this.petalInst.instanceColor.needsUpdate = true;
    }
    this.group.add(this.petalInst);

    // 3. 渔港早市盘旋海鸥池（InstancedMesh 12 只，零分配/无阴影/无深度写入）
    this._gullPool = Array.from({ length: _SE_MAX_SEAGULLS }, (_, i) => ({
      active: false,
      angle: (i / _SE_MAX_SEAGULLS) * Math.PI * 2,
      radius: 0.92 + (i % 4) * 0.34,
      baseY: 1.72 + (i % 5) * 0.24,
      speed: (i % 2 === 0 ? 1 : -1) * (0.42 + (i % 3) * 0.11),
      flapPhase: i * 1.13,
      flapSpeed: 5.2 + (i % 4) * 0.65,
      centerX: 0,
      centerZ: 0,
      x: 0,
      y: 2.0,
      z: 0,
      excitedTimer: 0,
      swoopY: 0,
      swoopR: 0,
    }));
    this.seagullGeo = _seCreateSeagullGeometry();
    this.seagullMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.seagullInst = new THREE.InstancedMesh(this.seagullGeo, this.seagullMat, _SE_MAX_SEAGULLS);
    this.seagullInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.seagullInst.castShadow = false;
    this.seagullInst.receiveShadow = false;
    this.seagullInst.frustumCulled = false;
    this.seagullInst.count = 0;
    this.seagullInst.visible = false;
    this.seagullInst.raycast = () => {};
    for (let i = 0; i < _SE_MAX_SEAGULLS; i++) {
      tmpCol.set(_SE_SEAGULL_COLORS[i % _SE_SEAGULL_COLORS.length]);
      this.seagullInst.setColorAt(i, tmpCol);
    }
    if (this.seagullInst.instanceColor) {
      this.seagullInst.instanceColor.needsUpdate = true;
    }
    this.group.add(this.seagullInst);

    // 4. 雪见汤烟蒸汽球池（InstancedMesh 48 团，零分配/无阴影/无深度写入）
    this._steamPool = Array.from({ length: _SE_MAX_ONSEN_STEAM }, () => ({
      active: false,
      isBurst: false,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      age: 0,
      life: 1,
      startScale: 0.55,
      endScale: 1.65,
      driftPhase: 0,
    }));
    this.onsenSteamGeo = new THREE.SphereGeometry(0.085, 7, 6);
    this.onsenSteamMat = new THREE.MeshBasicMaterial({
      color: '#f7f4ee',
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.onsenSteamInst = new THREE.InstancedMesh(this.onsenSteamGeo, this.onsenSteamMat, _SE_MAX_ONSEN_STEAM);
    this.onsenSteamInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.onsenSteamInst.castShadow = false;
    this.onsenSteamInst.receiveShadow = false;
    this.onsenSteamInst.frustumCulled = false;
    this.onsenSteamInst.count = 0;
    this.onsenSteamInst.visible = false;
    this.onsenSteamInst.raycast = () => {};
    this.group.add(this.onsenSteamInst);

    // 5. 萤火海岬漂浮萤火虫池（THREE.Points 80 粒，AdditiveBlending，无阴影/无深度写入）
    this._fireflyPool = Array.from({ length: _SE_MAX_CAPE_FIREFLIES }, (_, i) => ({
      active: false,
      isBurst: false,
      x: 0,
      y: 0,
      z: 0,
      baseX: 0,
      baseY: 0,
      baseZ: 0,
      radius: 0.32,
      angle: i * 0.7,
      angVel: 1.2,
      riseVel: 0,
      phase: i * 0.91,
      pulseFreq: 2.2 + (i % 5) * 0.35,
      age: 0,
      life: 3.5,
      colorIdx: i % _SE_FIREFLY_RGB.length,
    }));
    this._ffPositions = new Float32Array(_SE_MAX_CAPE_FIREFLIES * 3);
    this._ffColors = new Float32Array(_SE_MAX_CAPE_FIREFLIES * 3);
    this._ffPosAttr = new THREE.BufferAttribute(this._ffPositions, 3);
    this._ffPosAttr.setUsage(THREE.DynamicDrawUsage);
    this._ffColAttr = new THREE.BufferAttribute(this._ffColors, 3);
    this._ffColAttr.setUsage(THREE.DynamicDrawUsage);
    this.capeFireflyGeo = new THREE.BufferGeometry();
    this.capeFireflyGeo.setAttribute('position', this._ffPosAttr);
    this.capeFireflyGeo.setAttribute('color', this._ffColAttr);
    this.capeFireflyGeo.setDrawRange(0, 0);
    this.capeFireflyMat = new THREE.PointsMaterial({
      size: 0.21,
      sizeAttenuation: true,
      map: this._glowTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.capeFireflyPoints = new THREE.Points(this.capeFireflyGeo, this.capeFireflyMat);
    this.capeFireflyPoints.castShadow = false;
    this.capeFireflyPoints.receiveShadow = false;
    this.capeFireflyPoints.frustumCulled = false;
    this.capeFireflyPoints.visible = false;
    this.capeFireflyPoints.raycast = () => {};
    this.group.add(this.capeFireflyPoints);

    // 6. 萤火海岬海面星芒闪烁池（THREE.Points 60 粒，AdditiveBlending，无阴影/无深度写入）
    this._capeStarPositions = new Float32Array(_SE_MAX_CAPE_STARS * 3);
    this._capeStarColors = new Float32Array(_SE_MAX_CAPE_STARS * 3);
    this._capeStarPosAttr = new THREE.BufferAttribute(this._capeStarPositions, 3);
    this._capeStarPosAttr.setUsage(THREE.DynamicDrawUsage);
    this._capeStarColAttr = new THREE.BufferAttribute(this._capeStarColors, 3);
    this._capeStarColAttr.setUsage(THREE.DynamicDrawUsage);
    this.capeStarGeo = new THREE.BufferGeometry();
    this.capeStarGeo.setAttribute('position', this._capeStarPosAttr);
    this.capeStarGeo.setAttribute('color', this._capeStarColAttr);
    this.capeStarGeo.setDrawRange(0, 0);
    this.capeStarMat = new THREE.PointsMaterial({
      size: 0.22,
      sizeAttenuation: true,
      map: this._glowTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.86,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.capeStarPoints = new THREE.Points(this.capeStarGeo, this.capeStarMat);
    this.capeStarPoints.castShadow = false;
    this.capeStarPoints.receiveShadow = false;
    this.capeStarPoints.frustumCulled = false;
    this.capeStarPoints.visible = false;
    this.capeStarPoints.raycast = () => {};
    this.group.add(this.capeStarPoints);
  }

  _allocFireworkSlot(allowSteal = true) {
    let oldestIdx = -1;
    let oldestRatio = -1;
    for (let i = 0; i < _SE_MAX_FIREWORK_PARTICLES; i++) {
      const s = this._fwPool[i];
      if (!s.active) return s;
      if (allowSteal && !s.isRocket) {
        const ratio = s.age / Math.max(0.05, s.life);
        if (ratio > oldestRatio) {
          oldestRatio = ratio;
          oldestIdx = i;
        }
      }
    }
    return oldestIdx >= 0 ? this._fwPool[oldestIdx] : null;
  }

  _allocPetalSlot(allowStealStream = true) {
    let oldestStreamIdx = -1;
    let oldestRatio = -1;
    for (let i = 0; i < _SE_MAX_PETAL_PARTICLES; i++) {
      const p = this._petalPool[i];
      if (!p.active) return p;
      if (allowStealStream && !p.isBurst) {
        const ratio = p.age / Math.max(0.05, p.life);
        if (ratio > oldestRatio) {
          oldestRatio = ratio;
          oldestStreamIdx = i;
        }
      }
    }
    return oldestStreamIdx >= 0 ? this._petalPool[oldestStreamIdx] : null;
  }

  _allocSteamSlot(allowStealAmbient = true) {
    let oldestIdx = -1;
    let oldestRatio = -1;
    for (let i = 0; i < _SE_MAX_ONSEN_STEAM; i++) {
      const s = this._steamPool[i];
      if (!s.active) return s;
      if (allowStealAmbient && !s.isBurst) {
        const ratio = s.age / Math.max(0.05, s.life);
        if (ratio > oldestRatio) {
          oldestRatio = ratio;
          oldestIdx = i;
        }
      }
    }
    return oldestIdx >= 0 ? this._steamPool[oldestIdx] : null;
  }

  _allocFireflySlot(allowStealAmbient = true) {
    let oldestIdx = -1;
    let oldestRatio = -1;
    for (let i = 0; i < _SE_MAX_CAPE_FIREFLIES; i++) {
      const f = this._fireflyPool[i];
      if (!f.active) return f;
      if (allowStealAmbient && !f.isBurst) {
        const ratio = f.age / Math.max(0.05, f.life);
        if (ratio > oldestRatio) {
          oldestRatio = ratio;
          oldestIdx = i;
        }
      }
    }
    return oldestIdx >= 0 ? this._fireflyPool[oldestIdx] : null;
  }

  _spawnFirework(wx, wz, scale = 1.0) {
    const rocket = this._allocFireworkSlot(true);
    if (!rocket) return;
    const colorIdx = Math.floor(Math.random() * _SE_FIREWORK_RGB.length);
    const rgb = _SE_FIREWORK_RGB[colorIdx];
    const rocketLife = 0.22;
    const targetPeakY = 2.4 + scale * 0.75 + Math.random() * 0.55;
    const startY = WATER_Y + 0.28;

    rocket.active = true;
    rocket.isRocket = true;
    rocket.x = wx;
    rocket.y = startY;
    rocket.z = wz;
    rocket.vx = (Math.random() - 0.5) * 0.35;
    rocket.vy = (targetPeakY - startY) / rocketLife;
    rocket.vz = (Math.random() - 0.5) * 0.35;
    rocket.r = 1.0;
    rocket.g = 0.94;
    rocket.b = 0.74;
    rocket.age = 0;
    rocket.life = rocketLife;
    rocket.scale = scale;
    rocket.colorIdx = colorIdx;

    // 发射尾迹微光
    for (let t = 0; t < 3; t++) {
      const mote = this._allocFireworkSlot(false);
      if (!mote) break;
      mote.active = true;
      mote.isRocket = false;
      mote.x = wx + (Math.random() - 0.5) * 0.08;
      mote.y = startY + t * 0.05;
      mote.z = wz + (Math.random() - 0.5) * 0.08;
      mote.vx = (Math.random() - 0.5) * 0.25;
      mote.vy = 0.6 + Math.random() * 0.5;
      mote.vz = (Math.random() - 0.5) * 0.25;
      mote.r = rgb[0];
      mote.g = rgb[1];
      mote.b = rgb[2];
      mote.age = 0;
      mote.life = 0.28 + Math.random() * 0.14;
      mote.scale = scale;
      mote.colorIdx = colorIdx;
    }
  }

  _spawnBurstAt(wx, wy, wz, scale = 1.0, primaryIdx = 0) {
    const count = scale < 0.8 ? 26 : 42;
    const primaryRgb = _SE_FIREWORK_RGB[primaryIdx % _SE_FIREWORK_RGB.length];
    const accentRgb = _SE_FIREWORK_RGB[(primaryIdx + 1 + Math.floor(Math.random() * 2)) % _SE_FIREWORK_RGB.length];
    const baseSpeed = (1.15 + scale * 0.85);

    for (let i = 0; i < count; i++) {
      const slot = this._allocFireworkSlot(false);
      if (!slot) break;
      const theta = Math.random() * Math.PI * 2;
      const cosPhi = Math.random() * 2 - 1;
      const sinPhi = Math.sqrt(Math.max(0, 1 - cosPhi * cosPhi));
      const speed = baseSpeed * (0.58 + Math.random() * 0.52);
      const useAccent = i % 4 === 0;
      const rgb = useAccent ? accentRgb : primaryRgb;

      slot.active = true;
      slot.isRocket = false;
      slot.x = wx;
      slot.y = wy;
      slot.z = wz;
      slot.vx = Math.cos(theta) * sinPhi * speed;
      slot.vy = cosPhi * speed + 0.35;
      slot.vz = Math.sin(theta) * sinPhi * speed;
      slot.r = rgb[0];
      slot.g = rgb[1];
      slot.b = rgb[2];
      slot.age = 0;
      slot.life = 0.95 + Math.random() * 0.55;
      slot.scale = scale;
      slot.colorIdx = primaryIdx;
    }
  }

  _spawnStreamPetal(edge, state) {
    const p = this._allocPetalSlot(false);
    if (!p || !edge?.from || !edge?.to) return;

    const fromW = gridToWorld(edge.from.x, edge.from.z);
    const toW = gridToWorld(edge.to.x, edge.to.z);
    const fromTile = state?.getTile?.(edge.from.x, edge.from.z);
    const toTile = state?.getTile?.(edge.to.x, edge.to.z);
    const fromY = fromTile ? sampleRoadSurfaceY(fromTile, 0.5) : ((edge.from.level || 1) * LEVEL_H + 0.015);
    const toY = toTile ? sampleRoadSurfaceY(toTile, 0.5) : ((edge.to.level || 1) * LEVEL_H + 0.015);

    const dx = toW.wx - fromW.wx;
    const dz = toW.wz - fromW.wz;
    const len = Math.max(0.001, Math.hypot(dx, dz));
    const ux = dx / len;
    const uz = dz / len;
    const perpX = -uz;
    const perpZ = ux;

    const lateral = (Math.random() - 0.5) * 0.52;
    const backOff = -0.18 + Math.random() * 0.28;
    const startY = fromY + 0.36 + Math.random() * 0.42;
    const life = 1.9 + Math.random() * 0.7;
    const speed = 0.68 + Math.random() * 0.28;

    p.active = true;
    p.isBurst = false;
    p.x = fromW.wx + ux * backOff + perpX * lateral;
    p.y = startY;
    p.z = fromW.wz + uz * backOff + perpZ * lateral;
    p.vx = ux * speed;
    p.vz = uz * speed;
    p.vy = -Math.max(0.24, (startY - (toY + 0.04)) / life);
    p.swayAmp = 0.16 + Math.random() * 0.14;
    p.swayFreq = 2.6 + Math.random() * 1.4;
    p.rx = Math.random() * Math.PI;
    p.ry = Math.random() * Math.PI;
    p.rz = Math.random() * Math.PI;
    p.phase = Math.random() * Math.PI * 2;
    p.age = 0;
    p.life = life;
    p.restTimer = 0;
    p.restDuration = 0;
    p.restY = 0;
  }

  /**
   * 互动点击天空/海面时在指定世界坐标上空燃放一发烟花（受时段与 1.5s 冷却限制）
   */
  launchManualFirework(wx, wz, timeMode, audio, nowSec) {
    const tNow = Number.isFinite(nowSec) ? nowSec : this._elapsedSec;
    if (!canLaunchManualFirework(timeMode, this._lastManualSec, tNow, _SE_MANUAL_COOLDOWN_SEC)) {
      return false;
    }
    this._lastManualSec = tNow;
    this._spawnFirework(wx, wz, 1.0);
    audio?.playFirework?.(1.0);
    return true;
  }

  /**
   * 互动点击樱花参道时从粒子池爆发一阵落樱花瓣（约 24 片）
   */
  burstApproachPetals(wx, wy, wz, count = 24) {
    const n = Math.max(1, Math.min(48, count | 0));
    for (let i = 0; i < n; i++) {
      const p = this._allocPetalSlot(true);
      if (!p) break;
      const ang = Math.random() * Math.PI * 2;
      const spd = 0.35 + Math.random() * 0.85;
      p.active = true;
      p.isBurst = true;
      p.x = wx + (Math.random() - 0.5) * 0.45;
      p.y = wy + 0.12 + (Math.random() - 0.3) * 0.25;
      p.z = wz + (Math.random() - 0.5) * 0.45;
      p.vx = Math.cos(ang) * spd;
      p.vy = 0.28 + Math.random() * 0.55;
      p.vz = Math.sin(ang) * spd;
      p.swayAmp = 0.24;
      p.swayFreq = 3.2;
      p.rx = Math.random() * Math.PI;
      p.ry = Math.random() * Math.PI;
      p.rz = Math.random() * Math.PI;
      p.phase = Math.random() * Math.PI * 2;
      p.age = 0;
      p.life = 1.85 + Math.random() * 0.55;
      p.restTimer = 0;
      p.restDuration = 0;
      p.restY = 0;
    }
  }

  /**
   * 互动惊飞渔港海鸥：使 (wx, wz) 附近盘旋海鸥向上/向外掠飞约 2.5s，并播放海鸥鸣叫
   */
  scatterHarborGulls(wx, wz, audio) {
    const cx = Number.isFinite(wx) ? wx : 0;
    const cz = Number.isFinite(wz) ? wz : 0;
    let excited = 0;
    for (let i = 0; i < _SE_MAX_SEAGULLS; i++) {
      const g = this._gullPool[i];
      if (!g.active) continue;
      const dist = Math.hypot(g.x - cx, g.z - cz);
      const centerDist = Math.hypot(g.centerX - cx, g.centerZ - cz);
      if (dist <= 5.5 || centerDist <= 5.5) {
        g.excitedTimer = 2.5;
        g.swoopY = Math.max(g.swoopY, 0.32);
        g.swoopR = Math.max(g.swoopR, 0.35);
        excited++;
      }
    }
    audio?.playSeagull?.();
    return excited;
  }

  /**
   * 互动点击温泉时从 (wx, wy, wz) 涌起一团温热汤雾
   */
  burstOnsenSteam(wx, wy, wz, count = 14) {
    const n = Math.max(1, Math.min(32, count | 0));
    const bx = Number.isFinite(wx) ? wx : 0;
    const by = Number.isFinite(wy) ? wy : 0.6;
    const bz = Number.isFinite(wz) ? wz : 0;
    for (let i = 0; i < n; i++) {
      const s = this._allocSteamSlot(true);
      if (!s) break;
      const ang = Math.random() * Math.PI * 2;
      const rSpd = 0.08 + Math.random() * 0.22;
      s.active = true;
      s.isBurst = true;
      s.x = bx + (Math.random() - 0.5) * 0.34;
      s.y = by + Math.random() * 0.14;
      s.z = bz + (Math.random() - 0.5) * 0.34;
      s.vx = Math.cos(ang) * rSpd;
      s.vy = 0.44 + Math.random() * 0.36;
      s.vz = Math.sin(ang) * rSpd;
      s.age = 0;
      s.life = 1.45 + Math.random() * 0.65;
      s.startScale = 0.65 + Math.random() * 0.25;
      s.endScale = 1.85 + Math.random() * 0.45;
      s.driftPhase = Math.random() * Math.PI * 2;
    }
  }

  /**
   * 互动点击萤火海岬：黄昏/夜晚沿螺旋升起一阵萤火并播放轻柔星芒音效，白天返回 false
   */
  burstCapeFireflies(wx, wy, wz, audio, timeMode) {
    if (!shouldShowCapeFireflies(timeMode)) return false;
    const bx = Number.isFinite(wx) ? wx : 0;
    const by = Number.isFinite(wy) ? wy : 0.6;
    const bz = Number.isFinite(wz) ? wz : 0;
    const burstCount = 20;
    for (let i = 0; i < burstCount; i++) {
      const f = this._allocFireflySlot(true);
      if (!f) break;
      const ang = (i / burstCount) * Math.PI * 2 + Math.random() * 0.3;
      const rad = 0.16 + Math.random() * 0.36;
      f.active = true;
      f.isBurst = true;
      f.baseX = bx;
      f.baseY = by + 0.08;
      f.baseZ = bz;
      f.radius = rad;
      f.angle = ang;
      f.angVel = (i % 2 === 0 ? 1 : -1) * (2.6 + Math.random() * 1.4);
      f.riseVel = 0.52 + Math.random() * 0.44;
      f.x = bx + Math.cos(ang) * rad;
      f.y = by + 0.08 + Math.random() * 0.12;
      f.z = bz + Math.sin(ang) * rad;
      f.phase = Math.random() * Math.PI * 2;
      f.pulseFreq = 4.2 + Math.random() * 2.4;
      f.age = 0;
      f.life = 1.65 + Math.random() * 0.75;
      f.colorIdx = i % _SE_FIREFLY_RGB.length;
    }
    audio?.playFireflyChime?.();
    return true;
  }

  update(dt, timeMode, activeScenes, state, audio, weatherMode = 'clear', cameraPos = null) {
    const stepDt = Math.max(0, Math.min(0.1, Number.isFinite(dt) ? dt : 0));
    this._elapsedSec += stepDt;

    // 1. 调度夏日祭自动烟花
    const festivals = activeScenes?.get?.('summer_festival');
    const hasFestival = Array.isArray(festivals) && festivals.length > 0;
    const isFwTime = timeMode === 'sunset' || timeMode === 'night';

    if (!hasFestival || !isFwTime) {
      this._fireworkTimer = null;
      this._pendingDouble.active = false;
    } else {
      if (this._fireworkTimer === null || this._prevTimeMode !== timeMode) {
        this._fireworkTimer = computeFireworkInterval(timeMode);
      }
      if (this._fireworkTimer !== null) {
        this._fireworkTimer -= stepDt;
        if (this._fireworkTimer <= 0) {
          const inst = festivals[this._festivalCursor % festivals.length];
          this._festivalCursor++;
          const seaPos = findNearestSeaWorldPos(state, inst?.roadCells);
          const jx = (Math.random() - 0.5) * 0.9;
          const jz = (Math.random() - 0.5) * 0.9;
          const fwScale = timeMode === 'sunset' ? 0.6 : 1.0;
          this._spawnFirework(seaPos.wx + jx, seaPos.wz + jz, fwScale);
          audio?.playFirework?.(fwScale);
          if (timeMode === 'night' && Math.random() < 0.25 && !this._pendingDouble.active) {
            this._pendingDouble.active = true;
            this._pendingDouble.timer = 0.36;
            this._pendingDouble.wx = seaPos.wx - jx * 0.7;
            this._pendingDouble.wz = seaPos.wz - jz * 0.7;
            this._pendingDouble.scale = 0.9;
          }
          this._fireworkTimer = computeFireworkInterval(timeMode);
        }
      }
    }
    this._prevTimeMode = timeMode;

    if (this._pendingDouble.active) {
      this._pendingDouble.timer -= stepDt;
      if (this._pendingDouble.timer <= 0) {
        this._pendingDouble.active = false;
        if (hasFestival && timeMode === 'night') {
          this._spawnFirework(this._pendingDouble.wx, this._pendingDouble.wz, this._pendingDouble.scale);
          audio?.playFirework?.(this._pendingDouble.scale);
        }
      }
    }

    // 2. 更新烟花粒子池并紧凑写入缓冲（零分配）
    const fwDrag = Math.exp(-1.75 * stepDt);
    let fwActiveCount = 0;
    for (let i = 0; i < _SE_MAX_FIREWORK_PARTICLES; i++) {
      const s = this._fwPool[i];
      if (!s.active) continue;
      s.age += stepDt;
      if (s.age >= s.life) {
        s.active = false;
        if (s.isRocket) {
          this._spawnBurstAt(s.x, s.y, s.z, s.scale, s.colorIdx);
        }
        continue;
      }

      if (s.isRocket) {
        s.x += s.vx * stepDt;
        s.y += s.vy * stepDt;
        s.z += s.vz * stepDt;
      } else {
        s.vx *= fwDrag;
        s.vz *= fwDrag;
        s.vy = s.vy * fwDrag - 1.45 * stepDt;
        s.x += s.vx * stepDt;
        s.y += s.vy * stepDt;
        s.z += s.vz * stepDt;
      }

      const prog = s.age / s.life;
      const fade = s.isRocket ? 1.0 : Math.pow(Math.max(0, 1 - prog), 1.35);
      const p3 = fwActiveCount * 3;
      this._fwPositions[p3] = s.x;
      this._fwPositions[p3 + 1] = s.y;
      this._fwPositions[p3 + 2] = s.z;
      this._fwColors[p3] = s.r * fade;
      this._fwColors[p3 + 1] = s.g * fade;
      this._fwColors[p3 + 2] = s.b * fade;
      fwActiveCount++;
    }

    this.fireworkGeo.setDrawRange(0, fwActiveCount);
    this.fireworkPoints.visible = fwActiveCount > 0;
    if (fwActiveCount > 0) {
      this._fwPosAttr.needsUpdate = true;
      this._fwColAttr.needsUpdate = true;
    }

    // 3. 收集樱花参道石阶落差边并连续飘落花瓣溪流
    this._reusableEdges.length = 0;
    const approaches = activeScenes?.get?.('sakura_approach');
    if (Array.isArray(approaches)) {
      for (let a = 0; a < approaches.length; a++) {
        const edges = approaches[a]?.stairEdges;
        if (!Array.isArray(edges)) continue;
        for (let e = 0; e < edges.length; e++) {
          this._reusableEdges.push(edges[e]);
        }
      }
    }

    if (this._reusableEdges.length > 0) {
      let activeStreamCount = 0;
      for (let i = 0; i < _SE_MAX_PETAL_PARTICLES; i++) {
        if (this._petalPool[i].active && !this._petalPool[i].isBurst) activeStreamCount++;
      }
      this._petalSpawnAccum += stepDt * 22;
      while (this._petalSpawnAccum >= 1 && activeStreamCount < 76) {
        this._petalSpawnAccum -= 1;
        const edge = this._reusableEdges[this._edgeCursor % this._reusableEdges.length];
        this._edgeCursor++;
        this._spawnStreamPetal(edge, state);
        activeStreamCount++;
      }
      if (this._petalSpawnAccum > 4) this._petalSpawnAccum = 0;
    } else {
      this._petalSpawnAccum = 0;
    }

    // 4. 更新花瓣粒子池并写入 InstancedMesh（零分配，溪流花瓣落地短暂停留并支持近相机淡隐）
    let petalActiveCount = 0;
    const dummy = this._dummy;
    const hasState = Boolean(state && typeof state.getTile === 'function');
    for (let i = 0; i < _SE_MAX_PETAL_PARTICLES; i++) {
      const p = this._petalPool[i];
      if (!p.active) continue;

      if (p.restTimer > 0) {
        p.restTimer -= stepDt;
        if (p.restTimer <= 0) {
          p.restTimer = 0;
          p.restDuration = 0;
          p.active = false;
          continue;
        }
        p.y = p.restY;
        const restFade = p.restTimer < 0.5 ? Math.max(0, p.restTimer / 0.5) : 1.0;
        const camScale = computeNearCameraScale(p.x, p.y, p.z, cameraPos, 0.65, 1.45);
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(0, p.phase, 0);
        dummy.scale.setScalar(restFade * camScale);
        dummy.updateMatrix();
        this.petalInst.setMatrixAt(petalActiveCount, dummy.matrix);
        petalActiveCount++;
        continue;
      }

      p.age += stepDt;
      if (p.isBurst) {
        if (p.age >= p.life) {
          p.active = false;
          continue;
        }
        p.vy -= 0.72 * stepDt;
        p.x += (p.vx + Math.sin(this._elapsedSec * p.swayFreq + p.phase) * p.swayAmp) * stepDt;
        p.y += Math.max(-0.48, p.vy) * stepDt;
        p.z += (p.vz + Math.cos(this._elapsedSec * p.swayFreq * 0.8 + p.phase) * p.swayAmp) * stepDt;
      } else {
        const sway = Math.sin(this._elapsedSec * p.swayFreq + p.phase) * p.swayAmp;
        p.x += (p.vx + sway * 0.55) * stepDt;
        p.y += p.vy * stepDt;
        p.z += (p.vz + Math.cos(this._elapsedSec * p.swayFreq * 0.85 + p.phase) * p.swayAmp * 0.55) * stepDt;

        let surfY = WATER_Y + 0.03;
        if (hasState) {
          const gx = Math.round(p.x / TILE_SIZE + HALF_GRID);
          const gz = Math.round(p.z / TILE_SIZE + HALF_GRID);
          const tile = state.getTile(gx, gz);
          if (tile) {
            surfY = Math.max(WATER_Y + 0.03, tile.level * LEVEL_H + 0.03);
          }
        }
        if (p.y <= surfY) {
          p.y = surfY;
          p.restY = surfY;
          p.restDuration = 1.35 + Math.random() * 0.35;
          p.restTimer = p.restDuration;
          const camScale = computeNearCameraScale(p.x, p.y, p.z, cameraPos, 0.65, 1.45);
          dummy.position.set(p.x, p.y, p.z);
          dummy.rotation.set(0, p.phase, 0);
          dummy.scale.setScalar(camScale);
          dummy.updateMatrix();
          this.petalInst.setMatrixAt(petalActiveCount, dummy.matrix);
          petalActiveCount++;
          continue;
        }
        if (p.age >= p.life) {
          p.active = false;
          continue;
        }
      }

      p.rx += 2.6 * stepDt;
      p.ry += 1.9 * stepDt;
      p.rz += 2.2 * stepDt;

      const prog = p.age / p.life;
      const fadeIn = Math.min(1, prog / 0.14);
      const fadeOut = prog < 0.7 ? 1.0 : Math.max(0.02, (1 - prog) / 0.3);
      const camScale = computeNearCameraScale(p.x, p.y, p.z, cameraPos, 0.65, 1.45);
      const sc = fadeIn * fadeOut * camScale;

      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(p.rx, p.ry, p.rz);
      dummy.scale.setScalar(sc);
      dummy.updateMatrix();
      this.petalInst.setMatrixAt(petalActiveCount, dummy.matrix);
      petalActiveCount++;
    }

    this.petalInst.count = petalActiveCount;
    this.petalInst.visible = petalActiveCount > 0;
    if (petalActiveCount > 0) {
      this.petalInst.instanceMatrix.needsUpdate = true;
    }

    // 5. 渔港早市盘旋海鸥池（零分配更新）
    const harbors = activeScenes?.get?.('harbor_market');
    let harborCenterCount = 0;
    if (Array.isArray(harbors)) {
      for (let h = 0; h < harbors.length && harborCenterCount < this._reusableHarborCenters.length; h++) {
        const inst = harbors[h];
        const srcCells = (Array.isArray(inst?.waterCells) && inst.waterCells.length > 0)
          ? inst.waterCells
          : (Array.isArray(inst?.coastRoadCells) && inst.coastRoadCells.length > 0 ? inst.coastRoadCells : inst?.roadCells);
        if (!Array.isArray(srcCells) || srcCells.length === 0) continue;
        let sx = 0;
        let sz = 0;
        let n = 0;
        for (let c = 0; c < srcCells.length; c++) {
          const xy = _seExtractCellXY(srcCells[c]);
          if (!xy) continue;
          const w = gridToWorld(xy[0], xy[1]);
          sx += w.wx;
          sz += w.wz;
          n++;
        }
        if (n > 0) {
          this._reusableHarborCenters[harborCenterCount].wx = sx / n;
          this._reusableHarborCenters[harborCenterCount].wz = sz / n;
          harborCenterCount++;
        }
      }
    }

    const perHarborGulls = computeSeagullCountForTime(timeMode);
    const targetGullCount = harborCenterCount > 0
      ? Math.min(_SE_MAX_SEAGULLS, harborCenterCount * perHarborGulls)
      : 0;

    let gullActiveCount = 0;
    for (let i = 0; i < _SE_MAX_SEAGULLS; i++) {
      const g = this._gullPool[i];
      if (i >= targetGullCount) {
        g.active = false;
        g.excitedTimer = 0;
        continue;
      }
      const hc = this._reusableHarborCenters[i % harborCenterCount];
      g.centerX = hc.wx;
      g.centerZ = hc.wz;
      g.active = true;

      const isExcited = g.excitedTimer > 0;
      if (isExcited) {
        g.excitedTimer = Math.max(0, g.excitedTimer - stepDt);
        g.swoopY = Math.min(0.62, g.swoopY + stepDt * 0.95);
        g.swoopR = Math.min(0.75, g.swoopR + stepDt * 1.10);
      } else {
        g.swoopY = Math.max(0, g.swoopY - stepDt * 0.45);
        g.swoopR = Math.max(0, g.swoopR - stepDt * 0.55);
      }

      const speedMult = isExcited ? 1.85 : 1.0;
      const flapMult = isExcited ? 2.2 : 1.0;
      g.angle += g.speed * speedMult * stepDt;
      g.flapPhase += g.flapSpeed * flapMult * stepDt;

      const curRadius = g.radius + g.swoopR;
      const flapBob = Math.sin(g.flapPhase) * (isExcited ? 0.08 : 0.045);
      g.x = g.centerX + Math.cos(g.angle) * curRadius;
      g.z = g.centerZ + Math.sin(g.angle) * curRadius;
      g.y = Math.max(1.6, Math.min(2.8 + g.swoopY, g.baseY + g.swoopY + flapBob));

      // 朝向切线方向（本地 +Z 机头对齐切线速度），使用 YXZ 欧拉序先内倾滚转、再俯仰、最后航向
      const dirSign = g.speed >= 0 ? 1 : -1;
      const heading = Math.atan2(-dirSign * Math.sin(g.angle), dirSign * Math.cos(g.angle));
      dummy.position.set(g.x, g.y, g.z);
      dummy.rotation.set(Math.sin(g.flapPhase) * 0.14, heading, dirSign * (isExcited ? 0.34 : 0.20), 'YXZ');
      dummy.scale.set(1.0, 0.72 + 0.48 * Math.sin(g.flapPhase), 1.0);
      dummy.updateMatrix();
      this.seagullInst.setMatrixAt(gullActiveCount, dummy.matrix);
      gullActiveCount++;
    }
    dummy.rotation.order = 'XYZ';
    this.seagullInst.count = gullActiveCount;
    this.seagullInst.visible = gullActiveCount > 0;
    if (gullActiveCount > 0) {
      this.seagullInst.instanceMatrix.needsUpdate = true;
    }

    // 6. 雪见汤烟蒸汽球池（零分配更新，雪天速率翻倍且雾幕更广）
    const snowOnsens = activeScenes?.get?.('snow_onsen');
    let onsenCenterCount = 0;
    if (Array.isArray(snowOnsens)) {
      for (let o = 0; o < snowOnsens.length && onsenCenterCount < this._reusableOnsenCenters.length; o++) {
        const cell = snowOnsens[o]?.onsenCell;
        const xy = _seExtractCellXY(cell);
        if (!xy) continue;
        const w = gridToWorld(xy[0], xy[1]);
        const lv = Number.isFinite(cell?.level) ? cell.level : (state?.getTile?.(xy[0], xy[1])?.level || 1);
        this._reusableOnsenCenters[onsenCenterCount].wx = w.wx;
        this._reusableOnsenCenters[onsenCenterCount].wy = lv * LEVEL_H + 0.22;
        this._reusableOnsenCenters[onsenCenterCount].wz = w.wz;
        onsenCenterCount++;
      }
    }

    if (onsenCenterCount > 0) {
      const isSnow = weatherMode === 'snow';
      const steamRate = computeOnsenSteamRate(weatherMode);
      const maxAmbientSteam = isSnow ? 38 : 20;
      let activeAmbientSteam = 0;
      for (let i = 0; i < _SE_MAX_ONSEN_STEAM; i++) {
        if (this._steamPool[i].active && !this._steamPool[i].isBurst) activeAmbientSteam++;
      }
      this._steamSpawnAccum += stepDt * steamRate;
      while (this._steamSpawnAccum >= 1 && activeAmbientSteam < maxAmbientSteam) {
        this._steamSpawnAccum -= 1;
        const slot = this._allocSteamSlot(false);
        if (!slot) break;
        const oc = this._reusableOnsenCenters[this._onsenCursor % onsenCenterCount];
        this._onsenCursor++;
        const spread = isSnow ? 0.34 : 0.18;
        slot.active = true;
        slot.isBurst = false;
        slot.x = oc.wx + (Math.random() - 0.5) * spread * 2;
        slot.y = oc.wy + Math.random() * 0.08;
        slot.z = oc.wz + (Math.random() - 0.5) * spread * 2;
        slot.vx = (Math.random() - 0.5) * (isSnow ? 0.16 : 0.08);
        slot.vy = (isSnow ? 0.30 : 0.26) + Math.random() * 0.14;
        slot.vz = (Math.random() - 0.5) * (isSnow ? 0.16 : 0.08);
        slot.age = 0;
        slot.life = (isSnow ? 2.2 : 1.7) + Math.random() * 0.6;
        slot.startScale = isSnow ? 0.65 : 0.52;
        slot.endScale = isSnow ? 2.15 : 1.58;
        slot.driftPhase = Math.random() * Math.PI * 2;
        activeAmbientSteam++;
      }
      if (this._steamSpawnAccum > 4) this._steamSpawnAccum = 0;
    } else {
      this._steamSpawnAccum = 0;
    }

    let steamActiveCount = 0;
    for (let i = 0; i < _SE_MAX_ONSEN_STEAM; i++) {
      const s = this._steamPool[i];
      if (!s.active) continue;
      s.age += stepDt;
      if (s.age >= s.life) {
        s.active = false;
        continue;
      }
      const prog = s.age / s.life;
      s.x += (s.vx + Math.sin(this._elapsedSec * 1.4 + s.driftPhase) * 0.05) * stepDt;
      s.y += s.vy * stepDt;
      s.z += (s.vz + Math.cos(this._elapsedSec * 1.2 + s.driftPhase) * 0.05) * stepDt;

      const fadeIn = Math.min(1, prog / 0.18);
      const fadeOut = prog < 0.68 ? 1.0 : Math.max(0.02, (1 - prog) / 0.32);
      const grow = s.startScale + (s.endScale - s.startScale) * prog;
      const camScale = computeNearCameraScale(s.x, s.y, s.z, cameraPos, 0.65, 1.45);
      const sc = grow * fadeIn * fadeOut * camScale;

      dummy.position.set(s.x, s.y, s.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(sc, sc * 0.85, sc);
      dummy.updateMatrix();
      this.onsenSteamInst.setMatrixAt(steamActiveCount, dummy.matrix);
      steamActiveCount++;
    }
    this.onsenSteamInst.count = steamActiveCount;
    this.onsenSteamInst.visible = steamActiveCount > 0;
    if (steamActiveCount > 0) {
      this.onsenSteamInst.instanceMatrix.needsUpdate = true;
    }

    // 7. 萤火海岬：漂浮萤火虫 + 海面星芒闪烁（仅黄昏与夜晚）
    const showCape = shouldShowCapeFireflies(timeMode);
    const capes = activeScenes?.get?.('starlight_cape');
    let capeAnchorCount = 0;
    let capeWaterCount = 0;
    if (showCape && Array.isArray(capes)) {
      for (let c = 0; c < capes.length; c++) {
        const inst = capes[c];
        if (inst?.lighthouseCell && capeAnchorCount < this._reusableCapeAnchors.length) {
          const xy = _seExtractCellXY(inst.lighthouseCell);
          if (xy) {
            const w = gridToWorld(xy[0], xy[1]);
            const lv = Number.isFinite(inst.lighthouseCell.level) ? inst.lighthouseCell.level : 1;
            const slot = this._reusableCapeAnchors[capeAnchorCount++];
            slot.wx = w.wx;
            slot.wy = lv * LEVEL_H + 0.36;
            slot.wz = w.wz;
          }
        }
        if (Array.isArray(inst?.floraCells)) {
          for (let f = 0; f < inst.floraCells.length && capeAnchorCount < this._reusableCapeAnchors.length; f++) {
            const fc = inst.floraCells[f];
            const xy = _seExtractCellXY(fc);
            if (!xy) continue;
            const w = gridToWorld(xy[0], xy[1]);
            const lv = Number.isFinite(fc.level) ? fc.level : 1;
            const slot = this._reusableCapeAnchors[capeAnchorCount++];
            slot.wx = w.wx;
            slot.wy = lv * LEVEL_H + 0.28;
            slot.wz = w.wz;
          }
        }
        if (Array.isArray(inst?.waterCells)) {
          for (let wi = 0; wi < inst.waterCells.length && capeWaterCount < this._reusableCapeWaters.length; wi++) {
            const xy = _seExtractCellXY(inst.waterCells[wi]);
            if (!xy) continue;
            const w = gridToWorld(xy[0], xy[1]);
            const slot = this._reusableCapeWaters[capeWaterCount++];
            slot.wx = w.wx;
            slot.wz = w.wz;
          }
        }
      }
    }

    if (!showCape) {
      for (let i = 0; i < _SE_MAX_CAPE_FIREFLIES; i++) {
        this._fireflyPool[i].active = false;
      }
      this.capeFireflyGeo.setDrawRange(0, 0);
      this.capeFireflyPoints.visible = false;
      this.capeStarGeo.setDrawRange(0, 0);
      this.capeStarPoints.visible = false;
    } else {
      // 维护环境萤火虫
      const targetAmbientFF = capeAnchorCount > 0 ? Math.min(52, capeAnchorCount * 5) : 0;
      let activeAmbientFF = 0;
      for (let i = 0; i < _SE_MAX_CAPE_FIREFLIES; i++) {
        const f = this._fireflyPool[i];
        if (f.active && !f.isBurst) {
          if (targetAmbientFF === 0) {
            f.active = false;
          } else {
            activeAmbientFF++;
          }
        }
      }
      while (activeAmbientFF < targetAmbientFF) {
        const slot = this._allocFireflySlot(false);
        if (!slot) break;
        const anc = this._reusableCapeAnchors[this._capeAnchorCursor % capeAnchorCount];
        this._capeAnchorCursor++;
        slot.active = true;
        slot.isBurst = false;
        slot.baseX = anc.wx + (Math.random() - 0.5) * 0.55;
        slot.baseY = anc.wy + Math.random() * 0.45;
        slot.baseZ = anc.wz + (Math.random() - 0.5) * 0.55;
        slot.radius = 0.16 + Math.random() * 0.28;
        slot.angle = Math.random() * Math.PI * 2;
        slot.angVel = (Math.random() < 0.5 ? 1 : -1) * (0.65 + Math.random() * 0.65);
        slot.riseVel = 0;
        slot.x = slot.baseX;
        slot.y = slot.baseY;
        slot.z = slot.baseZ;
        slot.phase = Math.random() * Math.PI * 2;
        slot.pulseFreq = 2.0 + Math.random() * 1.8;
        slot.age = 0;
        slot.life = 3.2 + Math.random() * 2.4;
        slot.colorIdx = Math.random() < 0.62 ? 0 : 1;
        activeAmbientFF++;
      }

      let ffActiveCount = 0;
      for (let i = 0; i < _SE_MAX_CAPE_FIREFLIES; i++) {
        const f = this._fireflyPool[i];
        if (!f.active) continue;
        f.age += stepDt;
        if (f.age >= f.life) {
          f.active = false;
          continue;
        }
        const prog = f.age / f.life;
        f.angle += f.angVel * stepDt;
        if (f.isBurst) {
          f.radius += 0.18 * stepDt;
          f.y += f.riseVel * stepDt;
          f.x = f.baseX + Math.cos(f.angle) * f.radius;
          f.z = f.baseZ + Math.sin(f.angle) * f.radius;
        } else {
          f.x = f.baseX + Math.cos(f.angle) * f.radius;
          f.z = f.baseZ + Math.sin(f.angle * 0.8 + f.phase) * f.radius;
          f.y = f.baseY + Math.sin(this._elapsedSec * 1.4 + f.phase) * 0.16;
        }
        const env = Math.min(1, prog / 0.15) * (prog < 0.72 ? 1 : Math.max(0, (1 - prog) / 0.28));
        const pulse = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(this._elapsedSec * f.pulseFreq + f.phase));
        const glow = env * pulse;
        const rgb = _SE_FIREFLY_RGB[f.colorIdx % _SE_FIREFLY_RGB.length];
        const p3 = ffActiveCount * 3;
        this._ffPositions[p3] = f.x;
        this._ffPositions[p3 + 1] = f.y;
        this._ffPositions[p3 + 2] = f.z;
        this._ffColors[p3] = rgb[0] * glow;
        this._ffColors[p3 + 1] = rgb[1] * glow;
        this._ffColors[p3 + 2] = rgb[2] * glow;
        ffActiveCount++;
      }
      this.capeFireflyGeo.setDrawRange(0, ffActiveCount);
      this.capeFireflyPoints.visible = ffActiveCount > 0;
      if (ffActiveCount > 0) {
        this._ffPosAttr.needsUpdate = true;
        this._ffColAttr.needsUpdate = true;
      }

      // 海面星芒闪烁点（悬于 starlight_cape 水面正上方）
      let starCount = 0;
      if (capeWaterCount > 0) {
        const starsPerCell = Math.max(1, Math.min(5, Math.floor(_SE_MAX_CAPE_STARS / capeWaterCount)));
        for (let wi = 0; wi < capeWaterCount && starCount < _SE_MAX_CAPE_STARS; wi++) {
          const wc = this._reusableCapeWaters[wi];
          for (let s = 0; s < starsPerCell && starCount < _SE_MAX_CAPE_STARS; s++) {
            const hash = (wi * 31 + s * 17) * 1.6180339;
            const ox = Math.sin(hash * 7.3) * 0.36;
            const oz = Math.cos(hash * 5.9) * 0.36;
            const twinkleWave = 0.5 + 0.5 * Math.sin(this._elapsedSec * (2.4 + (s % 3) * 0.7) + hash * 4.1);
            const twinkle = 0.22 + 0.78 * twinkleWave * twinkleWave;
            const rgb = _SE_CAPE_STAR_RGB[(wi + s) % _SE_CAPE_STAR_RGB.length];
            const p3 = starCount * 3;
            this._capeStarPositions[p3] = wc.wx + ox;
            this._capeStarPositions[p3 + 1] = WATER_Y + 0.055;
            this._capeStarPositions[p3 + 2] = wc.wz + oz;
            this._capeStarColors[p3] = rgb[0] * twinkle;
            this._capeStarColors[p3 + 1] = rgb[1] * twinkle;
            this._capeStarColors[p3 + 2] = rgb[2] * twinkle;
            starCount++;
          }
        }
      }
      this.capeStarGeo.setDrawRange(0, starCount);
      this.capeStarPoints.visible = starCount > 0;
      if (starCount > 0) {
        this._capeStarPosAttr.needsUpdate = true;
        this._capeStarColAttr.needsUpdate = true;
      }
    }
  }

  dispose() {
    this.fireworkGeo?.dispose?.();
    this.fireworkMat?.dispose?.();
    this._glowTex?.dispose?.();
    this.petalGeo?.dispose?.();
    this.petalMat?.dispose?.();
    this.petalInst?.dispose?.();
    this.seagullGeo?.dispose?.();
    this.seagullMat?.dispose?.();
    this.seagullInst?.dispose?.();
    this.onsenSteamGeo?.dispose?.();
    this.onsenSteamMat?.dispose?.();
    this.onsenSteamInst?.dispose?.();
    this.capeFireflyGeo?.dispose?.();
    this.capeFireflyMat?.dispose?.();
    this.capeStarGeo?.dispose?.();
    this.capeStarMat?.dispose?.();
    if (this.group?.parent) {
      this.group.parent.remove(this.group);
    }
  }
}
