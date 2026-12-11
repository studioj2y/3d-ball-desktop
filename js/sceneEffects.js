import * as THREE from 'three';
import { LEVEL_H, WATER_Y } from './constants.js';
import { gridToWorld, isInsideBottle, BOTTLE_RADIUS } from './railGraph.js';
import { sampleRoadSurfaceY } from './sceneRules.js';

const _SE_MAX_FIREWORK_PARTICLES = 260;
const _SE_MAX_PETAL_PARTICLES = 120;
const _SE_MANUAL_COOLDOWN_SEC = 1.5;

const _SE_FIREWORK_PALETTE = ['#ffe082', '#ff9eb8', '#8ce8d0', '#8ec5ff'];
const _SE_FIREWORK_RGB = _SE_FIREWORK_PALETTE.map(hex => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
});
const _SE_PETAL_COLORS = ['#ff9fc0', '#ffb9d2', '#ffe0ec'];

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
    }
  }

  update(dt, timeMode, activeScenes, state, audio) {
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

    // 4. 更新花瓣粒子池并写入 InstancedMesh（零分配）
    let petalActiveCount = 0;
    const dummy = this._dummy;
    for (let i = 0; i < _SE_MAX_PETAL_PARTICLES; i++) {
      const p = this._petalPool[i];
      if (!p.active) continue;
      p.age += stepDt;
      if (p.age >= p.life) {
        p.active = false;
        continue;
      }

      const prog = p.age / p.life;
      if (p.isBurst) {
        p.vy -= 0.72 * stepDt;
        p.x += (p.vx + Math.sin(this._elapsedSec * p.swayFreq + p.phase) * p.swayAmp) * stepDt;
        p.y += Math.max(-0.48, p.vy) * stepDt;
        p.z += (p.vz + Math.cos(this._elapsedSec * p.swayFreq * 0.8 + p.phase) * p.swayAmp) * stepDt;
      } else {
        const sway = Math.sin(this._elapsedSec * p.swayFreq + p.phase) * p.swayAmp;
        p.x += (p.vx + sway * 0.55) * stepDt;
        p.y += p.vy * stepDt;
        p.z += (p.vz + Math.cos(this._elapsedSec * p.swayFreq * 0.85 + p.phase) * p.swayAmp * 0.55) * stepDt;
      }
      p.rx += 2.6 * stepDt;
      p.ry += 1.9 * stepDt;
      p.rz += 2.2 * stepDt;

      const fadeIn = Math.min(1, prog / 0.14);
      const fadeOut = prog < 0.7 ? 1.0 : Math.max(0.02, (1 - prog) / 0.3);
      const sc = fadeIn * fadeOut;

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
  }

  dispose() {
    this.fireworkGeo?.dispose?.();
    this.fireworkMat?.dispose?.();
    this._glowTex?.dispose?.();
    this.petalGeo?.dispose?.();
    this.petalMat?.dispose?.();
    this.petalInst?.dispose?.();
    if (this.group?.parent) {
      this.group.parent.remove(this.group);
    }
  }
}
