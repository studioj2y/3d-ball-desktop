/**
 * 二期附身乘车专用：3D 随车微缩车厢内饰前景场景（TrainCabinRig）与车厢晃动/机位纯数学辅助
 * - 独立 THREE.Scene，通过 InkPostPipeline 的第二遍清深度前景通道叠加到移轴/墨线世界之上
 * - 全网格禁用阴影与射线拾取，提供三面宽幅全景明窗与弹簧物理晃动吊环
 */

import * as THREE from 'three';
import { clampCabinLookOffsets } from './uxHelpers.js';

const _CR_SEAT_X = -0.045;
const _CR_SEAT_Y = 0.275;
const _CR_SEAT_Z = -0.05;
const _CR_DEFAULT_GAZE_YAW = 0.30;
const _CR_LOOK_DIST = 4.0;

const _CR_MAX_ROLL = 0.38;
const _CR_MAX_PITCH = 0.24;
const _CR_MAX_VEL = 8.0;
const _CR_SWAY_STIFFNESS = 28.0;
const _CR_SWAY_DAMPING = 6.5;
const _CR_SWAY_MAX_SUBSTEP = 0.02;

const _CR_WARM_CREAM = new THREE.Color('#f4eee1');
const _CR_DAY_HEMI_SKY = new THREE.Color('#f4f9ff');
const _CR_DAY_HEMI_GROUND = new THREE.Color('#d2c2d0');
const _CR_SUNSET_HEMI_SKY = new THREE.Color('#9a7ea8');
const _CR_SUNSET_HEMI_GROUND = new THREE.Color('#5a3d52');
const _CR_NIGHT_HEMI_SKY = new THREE.Color('#435d96');
const _CR_NIGHT_HEMI_GROUND = new THREE.Color('#161f40');
const _CR_DAY_SUN = new THREE.Color('#fff4d6');
const _CR_SUNSET_SUN = new THREE.Color('#ffae6b');
const _CR_NIGHT_SUN = new THREE.Color('#b9ceff');
const _CR_TMP_COLOR = new THREE.Color();

function _crNoopRaycast() {}

function _crConfigureMesh(mesh) {
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.raycast = _crNoopRaycast;
  return mesh;
}

function _crSoftenTint(hex, fallbackHex, creamMix = 0.28) {
  _CR_TMP_COLOR.set(hex || fallbackHex);
  _CR_TMP_COLOR.lerp(_CR_WARM_CREAM, creamMix);
  return _CR_TMP_COLOR.clone();
}

/**
 * 阻尼谐振弹簧解算车厢吊环晃动（由横向离心加速度 yawRate * speed 与纵向行驶感驱动）
 */
export function computeCabinSway(yawRate, speed, dt, swayState) {
  let roll = Number.isFinite(swayState?.roll) ? swayState.roll : 0;
  let pitch = Number.isFinite(swayState?.pitch) ? swayState.pitch : 0;
  let velRoll = Number.isFinite(swayState?.velRoll) ? swayState.velRoll : 0;
  let velPitch = Number.isFinite(swayState?.velPitch) ? swayState.velPitch : 0;

  roll = Math.max(-_CR_MAX_ROLL, Math.min(_CR_MAX_ROLL, roll));
  pitch = Math.max(-_CR_MAX_PITCH, Math.min(_CR_MAX_PITCH, pitch));
  velRoll = Math.max(-_CR_MAX_VEL, Math.min(_CR_MAX_VEL, velRoll));
  velPitch = Math.max(-_CR_MAX_VEL, Math.min(_CR_MAX_VEL, velPitch));

  const yr = Number.isFinite(yawRate) ? Math.max(-20, Math.min(20, yawRate)) : 0;
  const spd = Number.isFinite(speed) ? Math.max(-20, Math.min(20, speed)) : 0;
  const latAcc = yr * spd;

  const targetRoll = Math.max(-_CR_MAX_ROLL, Math.min(_CR_MAX_ROLL, latAcc * 0.24));
  const targetPitch = Math.max(
    -_CR_MAX_PITCH,
    Math.min(_CR_MAX_PITCH, spd * 0.022 + Math.abs(latAcc) * 0.025)
  );

  const totalDt = Math.max(0, Math.min(0.5, Number.isFinite(dt) ? dt : 0));
  if (totalDt <= 0) {
    return { roll, pitch, velRoll, velPitch };
  }

  const steps = Math.max(1, Math.ceil(totalDt / _CR_SWAY_MAX_SUBSTEP));
  const stepDt = totalDt / steps;

  for (let i = 0; i < steps; i++) {
    const accR = (targetRoll - roll) * _CR_SWAY_STIFFNESS - velRoll * _CR_SWAY_DAMPING;
    velRoll = Math.max(-_CR_MAX_VEL, Math.min(_CR_MAX_VEL, velRoll + accR * stepDt));
    roll += velRoll * stepDt;
    if (roll > _CR_MAX_ROLL) {
      roll = _CR_MAX_ROLL;
      if (velRoll > 0) velRoll = 0;
    } else if (roll < -_CR_MAX_ROLL) {
      roll = -_CR_MAX_ROLL;
      if (velRoll < 0) velRoll = 0;
    }

    const accP = (targetPitch - pitch) * _CR_SWAY_STIFFNESS - velPitch * _CR_SWAY_DAMPING;
    velPitch = Math.max(-_CR_MAX_VEL, Math.min(_CR_MAX_VEL, velPitch + accP * stepDt));
    pitch += velPitch * stepDt;
    if (pitch > _CR_MAX_PITCH) {
      pitch = _CR_MAX_PITCH;
      if (velPitch > 0) velPitch = 0;
    } else if (pitch < -_CR_MAX_PITCH) {
      pitch = -_CR_MAX_PITCH;
      if (velPitch < 0) velPitch = 0;
    }
  }

  return { roll, pitch, velRoll, velPitch };
}

/**
 * 计算随车车厢内第一人称乘客眼位与前瞻目标点（与车厢 rotation.y = travelYaw 严格对齐）
 */
export function computeCabinCameraPose(carPos, travelYaw, lookYaw = 0, lookPitch = 0) {
  const cx = Number.isFinite(carPos?.x) ? carPos.x : 0;
  const cy = Number.isFinite(carPos?.y) ? carPos.y : 0;
  const cz = Number.isFinite(carPos?.z) ? carPos.z : 0;
  const yaw = Number.isFinite(travelYaw) ? travelYaw : 0;

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const eyeX = cx + _CR_SEAT_X * cosY + _CR_SEAT_Z * sinY;
  const eyeY = cy + _CR_SEAT_Y;
  const eyeZ = cz - _CR_SEAT_X * sinY + _CR_SEAT_Z * cosY;

  const clamped = clampCabinLookOffsets(lookYaw, lookPitch);
  const totalYaw = yaw + _CR_DEFAULT_GAZE_YAW + clamped.yaw;
  const totalPitch = clamped.pitch;
  const cosPitch = Math.cos(totalPitch);

  return {
    eyeX,
    eyeY,
    eyeZ,
    lookX: eyeX + Math.sin(totalYaw) * cosPitch * _CR_LOOK_DIST,
    lookY: eyeY + Math.sin(totalPitch) * _CR_LOOK_DIST,
    lookZ: eyeZ + Math.cos(totalYaw) * cosPitch * _CR_LOOK_DIST,
  };
}

function _crSmoothstep(edge0, edge1, x) {
  const span = Math.max(1e-5, edge1 - edge0);
  const t = Math.max(0, Math.min(1, (x - edge0) / span));
  return t * t * (3 - 2 * t);
}

function _crEaseInOutCubic(t) {
  const c = Math.max(0, Math.min(1, Number(t) || 0));
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

/**
 * 评估无缝「走进/走出（Walk-In / Walk-Out）」镜头的统一编排曲线：
 * - posT / lookT / fovT：平滑推拉与前瞻视线曲线（lookT 略领先 posT 模拟自然移步转头）
 * - carOpacity / cabinOpacity：在穿窗窗口（0.36..0.78）形成重叠交叉淡隐，零黑帧零跳变
 * - cabinMuffle：车厢内包裹感低通系数（0..0.28）
 */
export function evaluateWalkInTransition(rawT, direction = 'in') {
  const t = Math.max(0, Math.min(1, Number(rawT) || 0));
  const isOut = direction === 'out';
  const posT = _crEaseInOutCubic(t);
  const lookT = _crSmoothstep(0, 0.86, t);
  const fovT = _crEaseInOutCubic(t);

  if (!isOut) {
    const carOpacity = 1 - _crSmoothstep(0.36, 0.68, t);
    const cabinOpacity = _crSmoothstep(0.44, 0.78, t);
    const cabinMuffle = _crSmoothstep(0.45, 0.85, t) * 0.28;
    return { t, posT, lookT, fovT, carOpacity, cabinOpacity, cabinMuffle };
  }
  const cabinOpacity = 1 - _crSmoothstep(0.22, 0.56, t);
  const carOpacity = _crSmoothstep(0.32, 0.64, t);
  const cabinMuffle = (1 - _crSmoothstep(0.15, 0.55, t)) * 0.28;
  return { t, posT, lookT, fovT, carOpacity, cabinOpacity, cabinMuffle };
}

/**
 * 二次贝塞尔曲线采样（用于穿过侧窗/车门弧线滑入，避免直线斜穿车顶）
 */
export function computeQuadBezierPoint(p0, via, p2, t, out = new THREE.Vector3()) {
  const u = Math.max(0, Math.min(1, Number(t) || 0));
  const inv = 1 - u;
  const a = inv * inv;
  const b = 2 * inv * u;
  const c = u * u;
  out.set(
    a * p0.x + b * via.x + c * p2.x,
    a * p0.y + b * via.y + c * p2.y,
    a * p0.z + b * via.z + c * p2.z
  );
  return out;
}

/**
 * 将列车车厢局部坐标（右侧偏移 / 高度偏移 / 前向偏移）实时变换到世界坐标
 */
export function computeTrainLocalPoint(
  carPos,
  travelYaw,
  localRight = 0,
  localUp = 0,
  localForward = 0,
  out = new THREE.Vector3()
) {
  const cx = Number.isFinite(carPos?.x) ? carPos.x : 0;
  const cy = Number.isFinite(carPos?.y) ? carPos.y : 0;
  const cz = Number.isFinite(carPos?.z) ? carPos.z : 0;
  const yaw = Number.isFinite(travelYaw) ? travelYaw : 0;
  const fwdX = Math.sin(yaw);
  const fwdZ = Math.cos(yaw);
  const rightX = Math.cos(yaw);
  const rightZ = -Math.sin(yaw);
  out.set(
    cx + rightX * localRight + fwdX * localForward,
    cy + localUp,
    cz + rightZ * localRight + fwdZ * localForward
  );
  return out;
}

/**
 * 3D 随车微缩车厢内饰前景 Rig（开放式全景明窗、木窗棂、暖光顶灯与晃动吊环）
 */
export class TrainCabinRig {
  constructor() {
    this.scene = new THREE.Scene();
    this.root = new THREE.Group();
    this.visible = false;
    this.root.visible = false;
    this.scene.add(this.root);

    this._sway = { roll: 0, pitch: 0, velRoll: 0, velPitch: 0 };
    this._skinId = null;
    this._strapPivots = [];
    this._disposed = false;
    this.opacity = 1;

    this.hemiLight = new THREE.HemisphereLight('#f4f9ff', '#d2c2d0', 1.15);
    this.scene.add(this.hemiLight);

    this.dirLight = new THREE.DirectionalLight('#fff4d6', 1.45);
    this.dirLight.position.set(-6, 10, 5);
    this.dirLight.castShadow = false;
    this.scene.add(this.dirLight);

    this.cabinLight = new THREE.PointLight('#ffdca0', 0, 1.8, 1.4);
    this.cabinLight.position.set(0, 0.39, 0);
    this.cabinLight.castShadow = false;
    this.cabinLight.visible = true;
    this.root.add(this.cabinLight);

    this._floorMat = new THREE.MeshLambertMaterial({ color: '#a87d56' });
    this._aisleMat = new THREE.MeshLambertMaterial({ color: '#8a6648' });
    this._woodMat = new THREE.MeshLambertMaterial({ color: '#9c7150' });
    this._wainscotMat = new THREE.MeshLambertMaterial({ color: '#6b9174' });
    this._seatMat = new THREE.MeshLambertMaterial({ color: '#d8cfb8' });
    this._accentMat = new THREE.MeshLambertMaterial({ color: '#d6a447' });
    this._ceilingMat = new THREE.MeshLambertMaterial({ color: '#f4eee1' });
    this._lampMat = new THREE.MeshLambertMaterial({
      color: '#fff9e8',
      emissive: '#ffdc96',
      emissiveIntensity: 0.08,
    });
    this._railMat = new THREE.MeshLambertMaterial({ color: '#cfc6b4' });
    this._strapMat = new THREE.MeshLambertMaterial({ color: '#efe6d2' });
    this._allMats = [
      this._floorMat,
      this._aisleMat,
      this._woodMat,
      this._wainscotMat,
      this._seatMat,
      this._accentMat,
      this._ceilingMat,
      this._lampMat,
      this._railMat,
      this._strapMat,
    ];

    this._buildCabinGeometry();
    this.setSkin(null);
  }

  _addBox(w, h, d, mat, x, y, z, rx = 0, ry = 0, rz = 0) {
    const mesh = _crConfigureMesh(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat));
    mesh.position.set(x, y, z);
    if (rx || ry || rz) mesh.rotation.set(rx, ry, rz);
    this.root.add(mesh);
    return mesh;
  }

  _buildCabinGeometry() {
    // 1. 地板与中央过道木纹垫条 (floor y = 0.08)
    this._addBox(0.36, 0.014, 0.78, this._floorMat, 0, 0.08, 0);
    this._addBox(0.13, 0.004, 0.74, this._aisleMat, 0, 0.089, 0);

    // 2. 下半护墙板（两侧 + 前后下隔板，留出 y = 0.22..0.385 宽幅通透全景明窗）
    for (const sx of [-1, 1]) {
      this._addBox(0.012, 0.14, 0.76, this._wainscotMat, sx * 0.174, 0.15, 0);
      this._addBox(0.008, 0.012, 0.75, this._accentMat, sx * 0.166, 0.212, 0);
      // 暖木窗台
      this._addBox(0.022, 0.012, 0.76, this._woodMat, sx * 0.165, 0.222, 0);
      // 侧边长椅底座、坐垫与靠背
      this._addBox(0.068, 0.056, 0.66, this._woodMat, sx * 0.132, 0.114, 0);
      this._addBox(0.072, 0.020, 0.65, this._seatMat, sx * 0.130, 0.150, 0);
      this._addBox(0.016, 0.058, 0.65, this._seatMat, sx * 0.160, 0.186, 0);
    }

    for (const sz of [-1, 1]) {
      this._addBox(0.36, 0.14, 0.014, this._wainscotMat, 0, 0.15, sz * 0.382);
      this._addBox(0.348, 0.012, 0.024, this._woodMat, 0, 0.222, sz * 0.372);
    }

    // 3. 四角立柱 + 每侧 2 根中柱（每侧形成 3 扇宽幅开放全景窗，前后为宽幅无遮挡挡风框）
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this._addBox(0.020, 0.34, 0.020, this._woodMat, sx * 0.171, 0.25, sz * 0.376);
      }
      for (const mz of [-0.125, 0.125]) {
        this._addBox(0.018, 0.17, 0.022, this._woodMat, sx * 0.171, 0.305, mz);
      }
      // 上窗楣横梁
      this._addBox(0.016, 0.036, 0.76, this._ceilingMat, sx * 0.172, 0.398, 0);
    }
    for (const sz of [-1, 1]) {
      this._addBox(0.36, 0.036, 0.016, this._ceilingMat, 0, 0.398, sz * 0.380);
    }

    // 4. 奶油色微拱天花板（主顶板 + 两侧斜弧收边 + 木饰横肋）
    this._addBox(0.26, 0.014, 0.78, this._ceilingMat, 0, 0.422, 0);
    for (const sx of [-1, 1]) {
      this._addBox(0.076, 0.014, 0.78, this._ceilingMat, sx * 0.148, 0.412, 0, 0, 0, -sx * 0.26);
    }
    for (const rz of [-0.22, 0, 0.22]) {
      this._addBox(0.31, 0.008, 0.014, this._woodMat, 0, 0.414, rz);
    }

    // 5. 2 条自发光暖光顶灯带
    for (const lz of [-0.17, 0.17]) {
      this._addBox(0.044, 0.008, 0.22, this._lampMat, 0, 0.412, lz);
    }

    // 6. 顶置金属扶手杆与吊装立柱
    const railGeo = new THREE.CylinderGeometry(0.004, 0.004, 0.66, 8);
    railGeo.rotateX(Math.PI / 2);
    const stanchionGeo = new THREE.CylinderGeometry(0.0035, 0.0035, 0.042, 6);
    for (const sx of [-1, 1]) {
      const rail = _crConfigureMesh(new THREE.Mesh(railGeo, this._railMat));
      rail.position.set(sx * 0.082, 0.382, 0);
      this.root.add(rail);
      for (const sz of [-0.30, 0.30]) {
        const st = _crConfigureMesh(new THREE.Mesh(stanchionGeo, this._railMat));
        st.position.set(sx * 0.082, 0.402, sz);
        this.root.add(st);
      }
    }

    // 7. 4 个铰接吊环（吊带 + 圆环），随车厢转弯与加速晃动
    const stemGeo = new THREE.BoxGeometry(0.006, 0.036, 0.004);
    const ringGeo = new THREE.TorusGeometry(0.017, 0.0035, 6, 12);
    const strapSpecs = [
      { x: 0.082, z: 0.20, gain: 1.04 },
      { x: 0.082, z: -0.02, gain: 0.96 },
      { x: -0.082, z: 0.20, gain: 1.00 },
      { x: -0.082, z: -0.02, gain: 0.94 },
    ];
    for (const spec of strapSpecs) {
      const pivot = new THREE.Group();
      pivot.position.set(spec.x, 0.382, spec.z);
      const stem = _crConfigureMesh(new THREE.Mesh(stemGeo, this._strapMat));
      stem.position.set(0, -0.018, 0);
      pivot.add(stem);
      const ring = _crConfigureMesh(new THREE.Mesh(ringGeo, this._strapMat));
      ring.position.set(0, -0.050, 0);
      pivot.add(ring);
      this.root.add(pivot);
      this._strapPivots.push({ pivot, gain: spec.gain });
    }

    // 统一兜底确保全网格禁阴影、禁射线拾取
    this.scene.traverse(obj => {
      if (obj.isMesh) _crConfigureMesh(obj);
    });
  }

  setSkin(skin) {
    const primaryHex = skin?.primary || '#3f7652';
    const secondaryHex = skin?.secondary || '#f4ecd6';
    const accentHex = skin?.accent || '#d6a447';
    this._skinId = skin?.id || null;

    this._wainscotMat.color.copy(_crSoftenTint(primaryHex, '#3f7652', 0.32));
    this._seatMat.color.copy(_crSoftenTint(secondaryHex, '#f4ecd6', 0.22));
    this._accentMat.color.copy(_crSoftenTint(accentHex, '#d6a447', 0.16));
  }

  syncLighting(atmosphere, tunnelBlend = 0) {
    const nightAmt = Math.max(0, Math.min(1, Number(atmosphere?.currentNightAmt ?? atmosphere?.nightAmt) || 0));
    const sunsetAmt = Math.max(0, Math.min(1, Number(atmosphere?.currentSunsetAmt ?? atmosphere?.sunsetAmt) || 0));
    const tunnel = Math.max(0, Math.min(1, Number(tunnelBlend) || 0));
    const extDim = 1 - tunnel * 0.65;

    if (atmosphere?.hemiLight) {
      this.hemiLight.color.copy(atmosphere.hemiLight.color);
      this.hemiLight.groundColor.copy(atmosphere.hemiLight.groundColor);
      this.hemiLight.intensity = Math.max(0.35, atmosphere.hemiLight.intensity * 0.95) * extDim;
    } else {
      this.hemiLight.color.copy(_CR_DAY_HEMI_SKY)
        .lerp(_CR_SUNSET_HEMI_SKY, sunsetAmt)
        .lerp(_CR_NIGHT_HEMI_SKY, nightAmt);
      this.hemiLight.groundColor.copy(_CR_DAY_HEMI_GROUND)
        .lerp(_CR_SUNSET_HEMI_GROUND, sunsetAmt)
        .lerp(_CR_NIGHT_HEMI_GROUND, nightAmt);
      this.hemiLight.intensity = (1.15 - sunsetAmt * 0.32 - nightAmt * 0.52) * extDim;
    }

    if (atmosphere?.dirLight) {
      this.dirLight.color.copy(atmosphere.dirLight.color);
      this.dirLight.position.copy(atmosphere.dirLight.position);
      if (atmosphere.dirLight.target?.position) {
        this.dirLight.position.sub(atmosphere.dirLight.target.position);
      }
      this.dirLight.intensity = Math.max(0.28, atmosphere.dirLight.intensity * 0.65) * extDim;
    } else {
      this.dirLight.color.copy(_CR_DAY_SUN)
        .lerp(_CR_SUNSET_SUN, sunsetAmt)
        .lerp(_CR_NIGHT_SUN, nightAmt);
      this.dirLight.intensity = (1.45 - nightAmt * 0.72) * extDim;
    }

    const warmGlow = Math.max(tunnel, nightAmt * 0.95, sunsetAmt * 0.52);
    this.cabinLight.intensity = warmGlow > 0.005 ? warmGlow * 1.15 : 0;
    this._lampMat.emissiveIntensity = 0.08 + warmGlow * 1.45;
  }

  updatePose(carPos, travelYaw, yawRate = 0, speed = 0, dt = 0) {
    const cx = Number.isFinite(carPos?.x) ? carPos.x : 0;
    const cy = Number.isFinite(carPos?.y) ? carPos.y : 0;
    const cz = Number.isFinite(carPos?.z) ? carPos.z : 0;
    const yaw = Number.isFinite(travelYaw) ? travelYaw : 0;

    this.root.position.set(cx, cy, cz);
    this.root.rotation.set(0, yaw, 0);

    this._sway = computeCabinSway(yawRate, speed, dt, this._sway);
    for (const item of this._strapPivots) {
      item.pivot.rotation.set(
        this._sway.pitch * item.gain,
        0,
        this._sway.roll * item.gain
      );
    }
    return this._sway;
  }

  setOpacity(alpha) {
    const a = Math.max(0, Math.min(1, Number.isFinite(Number(alpha)) ? Number(alpha) : 1));
    this.opacity = a;
    const useTransp = a < 0.995;
    for (const mat of this._allMats) {
      if (!mat) continue;
      if (mat.transparent !== useTransp) {
        mat.transparent = useTransp;
        mat.depthWrite = true;
        mat.needsUpdate = true;
      }
      mat.opacity = a;
    }
  }

  setVisible(vis) {
    const next = Boolean(vis);
    this.visible = next;
    this.root.visible = next;
    if (!next) {
      this._sway = { roll: 0, pitch: 0, velRoll: 0, velPitch: 0 };
      for (const item of this._strapPivots) {
        item.pivot.rotation.set(0, 0, 0);
      }
      if (this.opacity !== 1) {
        this.setOpacity(1);
      }
    }
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this.setVisible(false);

    const geos = new Set();
    const mats = new Set();
    this.scene.traverse(obj => {
      if (obj.isMesh) {
        if (obj.geometry) geos.add(obj.geometry);
        if (obj.material) {
          const list = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of list) {
            if (m) mats.add(m);
          }
        }
      }
    });
    for (const g of geos) g.dispose?.();
    for (const m of mats) m.dispose?.();

    while (this.root.children.length > 0) {
      this.root.remove(this.root.children[0]);
    }
    this._strapPivots = [];
  }
}
