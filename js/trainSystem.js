import * as THREE from 'three';
import {
  DIR_W,
  DIR_E,
  DIR_INFO,
  DIRS,
  HALF_GRID,
  TILE_SIZE,
  LEVEL_H,
  RAIL_Y,
  TRAIN_SKIN_MAP,
  WATER_Y,
} from './constants.js';
import {
  gridToWorld,
  sampleTileSegment,
  getSegmentArcLength,
  pickExitDir,
  findBestSpawnTrack,
  isTunnelTile,
  BOTTLE_RADIUS,
  PORTAL_WEST,
  PORTAL_EAST,
  detectPortalRoute,
  maskToDirs,
} from './railGraph.js';
import { createVolumetricBeamMaterial } from './meshBuilder.js';
import { onTwos, MOTION_EASE } from './motionAndQuality.js';

const _TS_GATE_X = HALF_GRID + 0.5;
const _TS_SKY_START_X = _TS_GATE_X + 3.2;
const _TS_SKY_END_X = _TS_GATE_X + 4.4;
const _TS_STEAM_CUTOFF_X = _TS_GATE_X + 1.5;
const _TS_PORTAL_Z = (PORTAL_WEST.gz - HALF_GRID) * TILE_SIZE;

function _trMergeMeshes(meshes, material, withVertexColors = true) {
  if (!meshes || meshes.length === 0) return null;
  const mat4 = new THREE.Matrix4();
  const prepared = [];
  let totalVerts = 0;

  for (const m of meshes) {
    m.updateMatrix();
    const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
    g.applyMatrix4(m.matrix);
    if (!g.attributes.normal) g.computeVertexNormals();
    const count = g.attributes.position?.count || 0;
    if (count > 0) {
      const col = m.material?.color;
      prepared.push({ g, count, r: col ? col.r : 1, gg: col ? col.g : 1, b: col ? col.b : 1 });
      totalVerts += count;
    } else {
      g.dispose();
    }
    m.geometry.dispose();
  }
  if (totalVerts === 0) return null;

  const posArr = new Float32Array(totalVerts * 3);
  const normArr = new Float32Array(totalVerts * 3);
  const colArr = withVertexColors ? new Float32Array(totalVerts * 3) : null;
  let vOff = 0;

  for (const item of prepared) {
    const { g, count, r, gg, b } = item;
    posArr.set(g.attributes.position.array.subarray(0, count * 3), vOff * 3);
    normArr.set(g.attributes.normal.array.subarray(0, count * 3), vOff * 3);
    if (colArr) {
      for (let i = 0; i < count; i++) {
        const idx = (vOff + i) * 3;
        colArr[idx] = r;
        colArr[idx + 1] = gg;
        colArr[idx + 2] = b;
      }
    }
    vOff += count;
    g.dispose();
  }

  const mergedGeo = new THREE.BufferGeometry();
  mergedGeo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  mergedGeo.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
  if (colArr) {
    mergedGeo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
  }
  mergedGeo.computeBoundingSphere();
  void mat4;
  return new THREE.Mesh(mergedGeo, material);
}

function createCarMesh(skin, isLead, trainId) {
  const car = new THREE.Group();

  const primaryMat = new THREE.MeshBasicMaterial({ color: skin.primary });
  const secondaryMat = new THREE.MeshBasicMaterial({ color: skin.secondary });
  const roofMat = new THREE.MeshBasicMaterial({ color: skin.roof });
  const accentMat = new THREE.MeshBasicMaterial({ color: skin.accent });
  const darkMat = new THREE.MeshBasicMaterial({ color: '#2b2e33' });
  const winMat = new THREE.MeshLambertMaterial({
    color: '#ffeec2',
    emissive: '#ffcf6b',
    emissiveIntensity: 0.65,
  });

  const bodyParts = [];
  const winParts = [];

  if (skin.isSteam && isLead) {
    // 复古蒸汽机车头
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.08, 0.7), darkMat);
    chassis.position.y = 0.07;
    bodyParts.push(chassis);

    // 圆形卧式锅炉
    const boiler = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.44, 10), darkMat);
    boiler.rotation.x = Math.PI / 2;
    boiler.position.set(0, 0.22, 0.1);
    bodyParts.push(boiler);

    // 黄铜环
    for (const bz of [-0.04, 0.16]) {
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.146, 0.146, 0.025, 10), accentMat);
      band.rotation.x = Math.PI / 2;
      band.position.set(0, 0.22, bz);
      bodyParts.push(band);
    }

    // 烟囱
    const chimney = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.035, 0.16, 8), darkMat);
    chimney.position.set(0, 0.38, 0.24);
    bodyParts.push(chimney);

    // 驾驶室
    const cab = new THREE.Mesh(new THREE.BoxGeometry(0.33, 0.3, 0.24), primaryMat);
    cab.position.set(0, 0.25, -0.2);
    bodyParts.push(cab);

    const cabRoof = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.04, 0.28), roofMat);
    cabRoof.position.set(0, 0.41, -0.2);
    bodyParts.push(cabRoof);

    const cabWin = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.1, 0.12), winMat);
    cabWin.position.set(0, 0.29, -0.2);
    winParts.push(cabWin);
  } else {
    // 日系复古海滨电车厢
    const bogie = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.07, 0.64), darkMat);
    bogie.position.y = 0.055;
    bodyParts.push(bogie);

    // 下半车身
    const lowerBody = new THREE.Mesh(new THREE.BoxGeometry(0.33, 0.15, 0.72), primaryMat);
    lowerBody.position.y = 0.155;
    bodyParts.push(lowerBody);

    // 上半奶油/拼色车身
    const upperBody = new THREE.Mesh(new THREE.BoxGeometry(0.325, 0.16, 0.71), secondaryMat);
    upperBody.position.y = 0.305;
    bodyParts.push(upperBody);

    // 金色或亮色腰线
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.336, 0.025, 0.725), accentMat);
    stripe.position.y = 0.23;
    bodyParts.push(stripe);

    // 侧面暖光车窗（每侧三扇）
    for (const wz of [-0.21, 0, 0.21]) {
      const sideWin = new THREE.Mesh(new THREE.BoxGeometry(0.338, 0.095, 0.14), winMat);
      sideWin.position.set(0, 0.31, wz);
      winParts.push(sideWin);
    }

    // 前后挡风窗
    const endWin = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.1, 0.722), winMat);
    endWin.position.set(0, 0.31, 0);
    winParts.push(endWin);

    // 车顶与冷气设备
    const roof = new THREE.Mesh(new THREE.BoxGeometry(0.31, 0.045, 0.68), roofMat);
    roof.position.y = 0.405;
    bodyParts.push(roof);

    const acBox = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.04, 0.24), secondaryMat);
    acBox.position.y = 0.445;
    bodyParts.push(acBox);

    // 主车配备受电弓
    if (isLead) {
      const pantoBase = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.02, 0.14), darkMat);
      pantoBase.position.set(0, 0.435, -0.2);
      bodyParts.push(pantoBase);
      const pantoTop = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.015, 0.03), accentMat);
      pantoTop.position.set(0, 0.51, -0.2);
      bodyParts.push(pantoTop);
      for (const sx of [-0.05, 0.05]) {
        const strut = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.08, 0.015), darkMat);
        strut.position.set(sx, 0.47, -0.2);
        bodyParts.push(strut);
      }
    }
  }

  const bodyMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const bodyMesh = _trMergeMeshes(bodyParts, bodyMat, true);
  if (bodyMesh) {
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    bodyMesh.userData = { interactType: 'train', trainId };
    car.add(bodyMesh);
  }
  const winMesh = _trMergeMeshes(winParts, winMat, false);
  if (winMesh) {
    winMesh.castShadow = false;
    winMesh.receiveShadow = false;
    winMesh.userData = { interactType: 'train', trainId };
    car.add(winMesh);
  }

  primaryMat.dispose();
  secondaryMat.dispose();
  roofMat.dispose();
  accentMat.dispose();
  darkMat.dispose();

  // 头灯与柔和体积光束（不投射阴影、外围羽化，配真实聚光灯）
  let beamMat = null;
  let beamMesh = null;
  let headSpot = null;
  let headlightMat = null;
  if (isLead) {
    headlightMat = new THREE.MeshLambertMaterial({
      color: '#fff8d4',
      emissive: '#ffe68a',
      emissiveIntensity: 1.4,
    });
    const hl = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 8), headlightMat);
    hl.position.set(0, skin.isSteam ? 0.25 : 0.17, 0.365);
    hl.castShadow = false;
    hl.receiveShadow = false;
    hl.userData = { interactType: 'train', trainId };
    car.add(hl);

    beamMat = createVolumetricBeamMaterial('#ffeaa1', 0.02);
    const coneGeo = new THREE.ConeGeometry(0.24, 1.35, 10, 1, true);
    coneGeo.translate(0, -0.675, 0);
    coneGeo.rotateX(-Math.PI / 2);
    beamMesh = new THREE.Mesh(coneGeo, beamMat);
    beamMesh.position.set(0, 0.18, 0.38);
    beamMesh.visible = false;
    beamMesh.castShadow = false;
    beamMesh.receiveShadow = false;
    beamMesh.raycast = () => {};
    car.add(beamMesh);

    headSpot = new THREE.SpotLight('#ffe8a6', 0, 5.8, Math.PI * 0.25, 0.72, 1.6);
    headSpot.castShadow = false;
    headSpot.visible = false;
    headSpot.position.set(0, 0.22, 0.38);
    headSpot.target.position.set(0, 0.05, 3.2);
    car.add(headSpot);
    car.add(headSpot.target);
  }

  const fadeMats = [bodyMat, winMat];
  if (headlightMat) fadeMats.push(headlightMat);

  const shadowMeshes = bodyMesh ? [bodyMesh] : [];

  return { group: car, winMat, beamMat, beamMesh, headSpot, fadeMats, shadowMeshes };
}

function setCarAlpha(car, alpha) {
  const vis = alpha > 0.01;
  car.group.visible = vis;
  if (!vis) return;
  const useTransp = alpha < 0.995;
  for (const mat of car.fadeMats) {
    if (mat.transparent !== useTransp) {
      mat.transparent = useTransp;
      mat.depthWrite = !useTransp;
      mat.needsUpdate = true;
    }
    mat.opacity = alpha;
  }
  const cast = alpha >= 0.55;
  for (const m of car.shadowMeshes) {
    m.castShadow = cast;
  }
}

class TrainInstance {
  constructor(id, skinId, parentScene) {
    this.id = id;
    this.skinId = skinId;
    this.skin = TRAIN_SKIN_MAP[skinId] || TRAIN_SKIN_MAP.enoden;
    this.parentScene = parentScene;

    this.cars = [];
    this.root = new THREE.Group();
    this.buildVisuals();
    parentScene.add(this.root);

    // 寻路与穿球旅途阶段状态
    this.phase = 'inside'; // 'approach' | 'inside' | 'depart' | 'wait'
    this.portalSide = 'west';
    this.gx = 0;
    this.gz = 0;
    this.entryDir = 0;
    this.exitDir = 0;
    this.t = 0;
    this.active = false;
    this.reversed = false;

    // 停站/等待/折返/动效状态
    this.waitTimer = 0;
    this.stopTimer = 0;
    this.pendingStationStop = false;
    this.lastStationKey = '';
    this.bounceTimer = 0;
    this.smokeTimer = 0;
    this.clackAccum = 0;

    // 弧长历史轨迹缓冲，用于多节车厢平滑滞后跟随
    this.totalDist = 0;
    this.trail = []; // { s, x, y, z, yaw }
    this.headPos = new THREE.Vector3(-(_TS_GATE_X + 1.6), RAIL_Y, _TS_PORTAL_Z);
    this.headYaw = Math.PI * 0.5;
  }

  buildVisuals() {
    while (this.root.children.length > 0) {
      this.root.remove(this.root.children[0]);
    }
    this.cars = [];
    const numCars = this.skin.cars || 1;
    for (let i = 0; i < numCars; i++) {
      const c = createCarMesh(this.skin, i === 0, this.id);
      this.cars.push(c);
      this.root.add(c.group);
    }
  }

  setSkin(skinId) {
    this.skinId = skinId;
    this.skin = TRAIN_SKIN_MAP[skinId] || TRAIN_SKIN_MAP.enoden;
    this.buildVisuals();
  }

  destroy() {
    this.parentScene.remove(this.root);
  }

  canEnterPortal(state, side) {
    const p = side === 'west' ? PORTAL_WEST : PORTAL_EAST;
    const tile = state.getTile(p.gx, p.gz);
    return Boolean(tile && (tile.trackMask & p.dir) && maskToDirs(tile.trackMask).length >= 1);
  }

  recordTrailPoint() {
    const last = this.trail[this.trail.length - 1];
    if (!last || this.totalDist - last.s >= 0.03) {
      this.trail.push({
        s: this.totalDist,
        x: this.headPos.x,
        y: this.headPos.y,
        z: this.headPos.z,
        yaw: this.headYaw,
      });
      if (this.trail.length > 120) this.trail.shift();
    }
  }

  startFromPortal(state, side, initialAdvance = 0) {
    this.portalSide = side;
    this.phase = 'approach';
    this.active = true;
    this.root.visible = true;
    this.stopTimer = 0;
    this.pendingStationStop = false;
    this.lastStationKey = '';
    this.trail = [];
    this.totalDist = 0;

    const sign = side === 'west' ? 1 : -1;
    const startWx = side === 'west' ? -_TS_SKY_START_X : _TS_SKY_START_X;
    this.headPos.set(startWx, RAIL_Y, _TS_PORTAL_Z);
    this.headYaw = Math.atan2(sign, 0);

    for (let k = 24; k >= 0; k--) {
      const back = k * 0.05;
      this.trail.push({
        s: -back,
        x: startWx - sign * back,
        y: RAIL_Y,
        z: _TS_PORTAL_Z,
        yaw: this.headYaw,
      });
    }

    if (initialAdvance > 0) {
      this.advanceStep(state, initialAdvance);
    }
    this.syncCars(0, 0);
    return true;
  }

  placeOnTrack(state, offsetSteps = 0) {
    if (detectPortalRoute(state)) {
      return this.startFromPortal(state, 'west', 1.6 + offsetSteps * 0.55);
    }

    const start = findBestSpawnTrack(state);
    if (!start) {
      this.active = false;
      this.root.visible = false;
      return false;
    }

    this.phase = 'inside';
    this.gx = start.gx;
    this.gz = start.gz;
    this.entryDir = start.entryDir;
    this.exitDir = start.exitDir;
    this.t = 0.25;
    this.active = true;
    this.root.visible = true;
    this.stopTimer = 0;
    this.pendingStationStop = false;
    this.lastStationKey = '';
    this.trail = [];
    this.totalDist = 0;

    const cur = sampleTileSegment(this.gx, this.gz, this.entryDir, this.exitDir, this.t);
    const yaw = Math.atan2(cur.tx, cur.tz);
    this.headPos.set(cur.wx, cur.wy, cur.wz);
    this.headYaw = yaw;

    for (let k = 24; k >= 0; k--) {
      const back = k * 0.05;
      this.trail.push({
        s: -back,
        x: cur.wx - cur.tx * back,
        y: cur.wy,
        z: cur.wz - cur.tz * back,
        yaw,
      });
    }

    for (let i = 0; i < offsetSteps; i++) {
      this.advanceStep(state, 0.55);
    }
    this.syncCars(0, 0);
    return true;
  }

  advanceStep(state, stepDist) {
    if (!this.active) return;
    let remaining = stepDist;
    let guard = 0;

    while (remaining > 0.0001 && guard < 24) {
      guard++;

      if (this.phase === 'approach') {
        const sign = this.portalSide === 'west' ? 1 : -1;
        const gateX = this.portalSide === 'west' ? -_TS_GATE_X : _TS_GATE_X;
        const distToGate = Math.abs(gateX - this.headPos.x);
        this.headYaw = Math.atan2(sign, 0);
        if (remaining < distToGate) {
          this.headPos.x += sign * remaining;
          this.headPos.y = RAIL_Y;
          this.headPos.z = _TS_PORTAL_Z;
          this.totalDist += remaining;
          this.recordTrailPoint();
          remaining = 0;
        } else {
          this.headPos.set(gateX, RAIL_Y, _TS_PORTAL_Z);
          this.totalDist += distToGate;
          this.recordTrailPoint();
          remaining -= distToGate;

          const portal = this.portalSide === 'west' ? PORTAL_WEST : PORTAL_EAST;
          const tile = state.getTile(portal.gx, portal.gz);
          if (!tile || !(tile.trackMask & portal.dir)) {
            this.phase = 'depart';
            this.headYaw = Math.atan2(-sign, 0);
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
        const sign = Math.sin(this.headYaw) >= 0 ? 1 : -1;
        const endX = sign > 0 ? _TS_SKY_END_X : -_TS_SKY_END_X;
        const distToEnd = Math.abs(endX - this.headPos.x);
        this.headYaw = Math.atan2(sign, 0);
        if (remaining < distToEnd) {
          this.headPos.x += sign * remaining;
          this.headPos.y = RAIL_Y;
          this.headPos.z = _TS_PORTAL_Z;
          this.totalDist += remaining;
          this.recordTrailPoint();
          remaining = 0;
        } else {
          this.phase = 'wait';
          this.waitTimer = 0.45;
          remaining = 0;
        }
        continue;
      }

      if (this.phase === 'wait') {
        remaining = 0;
        continue;
      }

      const tile = state.getTile(this.gx, this.gz);
      if (!tile || !tile.trackMask) {
        this.placeOnTrack(state, 0);
        return;
      }
      const arcLen = Math.max(0.25, getSegmentArcLength(this.entryDir, this.exitDir));
      const dtFrac = remaining / arcLen;
      if (this.t + dtFrac < 1) {
        this.t += dtFrac;
        remaining = 0;
        const cur = sampleTileSegment(this.gx, this.gz, this.entryDir, this.exitDir, this.t);
        this.headPos.set(cur.wx, cur.wy, cur.wz);
        this.headYaw = Math.atan2(cur.tx, cur.tz);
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
          this.headPos.set(cur.wx, cur.wy, cur.wz);
          this.headYaw = Math.atan2(cur.tx, cur.tz);
          this.recordTrailPoint();
          return;
        }

        // 检查是否正从西或东玻璃球门环穿出天际
        if (this.gx === PORTAL_WEST.gx && this.gz === PORTAL_WEST.gz && this.exitDir === DIR_W) {
          this.phase = 'depart';
          this.headPos.set(-_TS_GATE_X, RAIL_Y, _TS_PORTAL_Z);
          this.headYaw = Math.atan2(-1, 0);
          this.recordTrailPoint();
          continue;
        }
        if (this.gx === PORTAL_EAST.gx && this.gz === PORTAL_EAST.gz && this.exitDir === DIR_E) {
          this.phase = 'depart';
          this.headPos.set(_TS_GATE_X, RAIL_Y, _TS_PORTAL_Z);
          this.headYaw = Math.atan2(1, 0);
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
          this.headPos.set(cur.wx, cur.wy, cur.wz);
          this.headYaw = Math.atan2(cur.tx, cur.tz);
          this.recordTrailPoint();
          return;
        }
        this.gx = nx;
        this.gz = nz;
        this.entryDir = info.opp;
        this.exitDir = pickExitDir(nextTile, this.entryDir);
        this.t = 0;
        const cur = sampleTileSegment(this.gx, this.gz, this.entryDir, this.exitDir, 0);
        this.headPos.set(cur.wx, cur.wy, cur.wz);
        this.headYaw = Math.atan2(cur.tx, cur.tz);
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
      if (nb && nb.building && nb.building.type === 'station') {
        this.pendingStationStop = true;
        this.lastStationKey = key;
        return;
      }
    }
    this.lastStationKey = '';
  }

  flipDirection(state) {
    if (!this.active) return;
    if (this.phase === 'inside') {
      const oldEntry = this.entryDir;
      const oldExit = this.exitDir;
      if (oldExit === 0) {
        this.entryDir = 0;
        this.exitDir = oldEntry;
        this.t = 1 - this.t;
      } else if (oldEntry === 0) {
        this.entryDir = oldExit;
        this.exitDir = 0;
        this.t = 1 - this.t;
      } else {
        this.entryDir = oldExit;
        this.exitDir = oldEntry;
        this.t = 1 - this.t;
      }
      this.stopTimer = 0.15;
    } else if (this.phase === 'approach') {
      this.phase = 'depart';
      this.headYaw += Math.PI;
    } else if (this.phase === 'depart') {
      this.phase = 'approach';
      this.headYaw += Math.PI;
    }
  }

  sampleTrailAt(targetS) {
    const arr = this.trail;
    if (arr.length === 0) {
      return { x: this.headPos.x, y: this.headPos.y, z: this.headPos.z, yaw: this.headYaw };
    }
    if (targetS <= arr[0].s) return arr[0];
    if (targetS >= arr[arr.length - 1].s) return arr[arr.length - 1];

    for (let i = arr.length - 2; i >= 0; i--) {
      if (arr[i].s <= targetS) {
        const a = arr[i];
        const b = arr[i + 1];
        const span = b.s - a.s || 1;
        const alpha = (targetS - a.s) / span;
        let dYaw = b.yaw - a.yaw;
        while (dYaw > Math.PI) dYaw -= Math.PI * 2;
        while (dYaw < -Math.PI) dYaw += Math.PI * 2;
        return {
          x: a.x + (b.x - a.x) * alpha,
          y: a.y + (b.y - a.y) * alpha,
          z: a.z + (b.z - a.z) * alpha,
          yaw: a.yaw + dYaw * alpha,
        };
      }
    }
    return arr[0];
  }

  syncCars(bounceY, lightGain = 0) {
    if (!this.active || this.phase === 'wait') {
      for (const c of this.cars) {
        c.group.visible = false;
        if (c.headSpot) c.headSpot.intensity = 0;
      }
      return;
    }

    this.cars[0].group.position.set(this.headPos.x, this.headPos.y + bounceY, this.headPos.z);
    this.cars[0].group.rotation.y = this.headYaw;

    if (this.cars.length > 1) {
      const p2 = this.sampleTrailAt(this.totalDist - 0.82);
      this.cars[1].group.position.set(p2.x, p2.y + bounceY, p2.z);
      this.cars[1].group.rotation.y = p2.yaw;
    }

    for (const c of this.cars) {
      const outsideDist = Math.max(0, Math.abs(c.group.position.x) - 6.95);
      const carAlpha = outsideDist > 0 ? Math.max(0, 1 - outsideDist / 3.0) : 1;
      setCarAlpha(c, carAlpha);
      c.winMat.emissiveIntensity = 0.22 + lightGain * 1.45;
      if (c.beamMat) {
        const beamOp = lightGain * 0.24 * carAlpha;
        c.beamMat.uniforms.uOpacity.value = beamOp;
        if (c.beamMesh) c.beamMesh.visible = beamOp > 0.01;
      }
      if (c.headSpot) {
        const hsInt = lightGain * 3.8 * carAlpha;
        c.headSpot.intensity = hsInt;
        c.headSpot.visible = hsInt > 0.03;
      }
    }
  }

  update(dt, state, speedMult, nightAmt, callbacks) {
    if (!this.active) return;

    if (this.bounceTimer > 0) {
      this.bounceTimer = Math.max(0, this.bounceTimer - dt);
    }
    const bounceY = this.bounceTimer > 0 ? Math.sin((this.bounceTimer / 0.35) * Math.PI) * 0.14 : 0;

    if (this.phase === 'wait') {
      this.waitTimer -= dt * Math.max(0.4, speedMult);
      if (this.waitTimer <= 0) {
        if (this.canEnterPortal(state, 'west')) this.startFromPortal(state, 'west', 0);
        else if (this.canEnterPortal(state, 'east')) this.startFromPortal(state, 'east', 0);
        else this.placeOnTrack(state, 0);
      }
      this.syncCars(0, nightAmt);
      return;
    }

    if (this.phase === 'inside' && this.pendingStationStop && this.t >= 0.42) {
      this.pendingStationStop = false;
      this.stopTimer = 2.0;
      if (callbacks?.onStationStop) callbacks.onStationStop(this.headPos);
    }

    if (this.stopTimer > 0) {
      this.stopTimer = Math.max(0, this.stopTimer - dt);
    } else if (speedMult > 0.01) {
      const baseSpeed = 1.45;
      const dist = baseSpeed * speedMult * dt;
      this.advanceStep(state, dist);
      this.clackAccum += dist;

      if (this.clackAccum >= 0.95 && this.phase === 'inside') {
        this.clackAccum -= 0.95;
        if (callbacks?.onRailClack) callbacks.onRailClack(speedMult);
      }
    }

    // 蒸汽机车噗噗冒白烟
    if (this.skin.isSteam && speedMult > 0.05 && this.stopTimer <= 0 && Math.abs(this.headPos.x) < _TS_STEAM_CUTOFF_X) {
      this.smokeTimer += dt * (0.8 + speedMult);
      if (this.smokeTimer >= 0.24) {
        this.smokeTimer = 0;
        if (callbacks?.onSteamPuff) {
          const sx = this.headPos.x + Math.sin(this.headYaw) * 0.24;
          const sz = this.headPos.z + Math.cos(this.headYaw) * 0.24;
          callbacks.onSteamPuff(sx, this.headPos.y + 0.48, sz);
        }
      }
    }

    const tile = this.phase === 'inside' ? state.getTile(this.gx, this.gz) : null;
    const inTunnel = isTunnelTile(tile);
    const lightGain = Math.max(nightAmt, inTunnel ? 0.95 : 0);
    this.syncCars(bounceY, lightGain);
  }
}

export class TrainAndLifeSystem {
  constructor(scene) {
    this.scene = scene;
    this.trains = [];
    this.speedMultiplier = 1.0;
    this.activeTrainIdx = 0;

    // 生态微生灵集合（InstancedMesh 批渲染）
    this.crittersGroup = new THREE.Group();
    this.scene.add(this.crittersGroup);
    this._dummy = new THREE.Object3D();
    this._lastCritterStep = -1;
    this.villagers = [];
    this.villagerBodyInst = null;
    this.villagerHeadInst = null;
    this.seagulls = [];
    this.gullBodyInst = null;
    this.gullWingInst = null;
    this.boats = [];
  }

  ensureTrainCount(state, count, skinId) {
    while (this.trains.length < count) {
      const tr = new TrainInstance(this.trains.length, skinId, this.scene);
      tr.placeOnTrack(state, this.trains.length * 10);
      this.trains.push(tr);
    }
    while (this.trains.length > count) {
      const rem = this.trains.pop();
      rem.destroy();
    }
    if (this.activeTrainIdx >= this.trains.length) {
      this.activeTrainIdx = Math.max(0, this.trains.length - 1);
    }
  }

  setAllTrainsSkin(skinId) {
    for (const tr of this.trains) {
      tr.setSkin(skinId);
    }
  }

  flipTrains(state) {
    for (const tr of this.trains) {
      tr.flipDirection(state);
    }
  }

  bounceTrain(trainId) {
    const tr = this.trains[trainId];
    if (tr) tr.bounceTimer = 0.35;
  }

  revalidateAllTrains(state) {
    for (let i = 0; i < this.trains.length; i++) {
      const tr = this.trains[i];
      if (!tr.active) {
        tr.placeOnTrack(state, i * 10);
        continue;
      }
      if (tr.phase !== 'inside') {
        if (!tr.canEnterPortal(state, tr.portalSide)) {
          tr.placeOnTrack(state, i * 10);
        }
        continue;
      }
      const t = state.getTile(tr.gx, tr.gz);
      if (!t || !t.trackMask) {
        tr.placeOnTrack(state, i * 10);
      } else if (tr.entryDir !== 0 && !(t.trackMask & tr.entryDir)) {
        tr.placeOnTrack(state, i * 10);
      } else if (tr.exitDir !== 0 && !(t.trackMask & tr.exitDir)) {
        tr.exitDir = pickExitDir(t, tr.entryDir);
      }
    }
  }

  /**
   * 重建微缩生灵：Instanced 散步小居民与海鸥 + 合并顶点色海上小船
   */
  rebuildCritters(state) {
    this.crittersGroup.traverse(o => {
      if ((o.isMesh || o.isInstancedMesh) && o.geometry) o.geometry.dispose();
      if (o.material) {
        if (Array.isArray(o.material)) o.material.forEach(m => m?.dispose?.());
        else o.material.dispose?.();
      }
    });
    while (this.crittersGroup.children.length > 0) {
      this.crittersGroup.remove(this.crittersGroup.children[0]);
    }
    this.villagers = [];
    this.villagerBodyInst = null;
    this.villagerHeadInst = null;
    this.seagulls = [];
    this.gullBodyInst = null;
    this.gullWingInst = null;
    this.boats = [];
    this._lastCritterStep = -1;

    const villagerColors = ['#e07a5f', '#81b29a', '#f2cc8f', '#6d9dc5', '#e5989b', '#9b8ec4'];

    // 1. 在道路与车站旁边放置漫步小居民（2 个 InstancedMesh，零阴影消耗）
    const roadCells = [];
    const seaCells = [];
    for (let z = 0; z < state.size; z++) {
      for (let x = 0; x < state.size; x++) {
        const tile = state.getTile(x, z);
        if (tile.road && tile.level >= 1 && !tile.trackMask) {
          roadCells.push({ x, z, level: tile.level });
        }
        if (tile.level === 0 && !tile.trackMask && !tile.road) {
          const { wx, wz } = gridToWorld(x, z);
          if (Math.hypot(wx, wz) < BOTTLE_RADIUS - 1.2) {
            seaCells.push({ x, z });
          }
        }
      }
    }

    const maxVillagers = Math.min(10, roadCells.length);
    if (maxVillagers > 0) {
      const vBodyGeo = new THREE.CylinderGeometry(0.036, 0.044, 0.11, 7);
      vBodyGeo.translate(0, 0.06, 0);
      const vHeadGeo = new THREE.SphereGeometry(0.034, 8, 6);
      vHeadGeo.translate(0, 0.14, 0);
      this.villagerBodyInst = new THREE.InstancedMesh(
        vBodyGeo,
        new THREE.MeshLambertMaterial({ color: '#ffffff' }),
        maxVillagers
      );
      this.villagerHeadInst = new THREE.InstancedMesh(
        vHeadGeo,
        new THREE.MeshLambertMaterial({ color: '#f7d8c0' }),
        maxVillagers
      );
      for (const inst of [this.villagerBodyInst, this.villagerHeadInst]) {
        inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        inst.castShadow = false;
        inst.receiveShadow = false;
        inst.frustumCulled = false;
        inst.raycast = () => {};
        this.crittersGroup.add(inst);
      }

      const tmpColor = new THREE.Color();
      for (let i = 0; i < maxVillagers; i++) {
        const cell = roadCells[Math.floor((i * roadCells.length) / maxVillagers)];
        const { wx, wz } = gridToWorld(cell.x, cell.z);
        const baseY = cell.level * LEVEL_H + 0.025;
        tmpColor.set(villagerColors[i % villagerColors.length]);
        this.villagerBodyInst.setColorAt(i, tmpColor);
        this._dummy.position.set(wx, baseY, wz);
        this._dummy.rotation.set(0, 0, 0);
        this._dummy.scale.set(1, 1, 1);
        this._dummy.updateMatrix();
        this.villagerBodyInst.setMatrixAt(i, this._dummy.matrix);
        this.villagerHeadInst.setMatrixAt(i, this._dummy.matrix);
        this.villagers.push({
          cx: wx,
          cz: wz,
          baseY,
          phase: i * 1.7,
          radius: 0.16,
        });
      }
      if (this.villagerBodyInst.instanceColor) {
        this.villagerBodyInst.instanceColor.needsUpdate = true;
      }
      this.villagerBodyInst.instanceMatrix.needsUpdate = true;
      this.villagerHeadInst.instanceMatrix.needsUpdate = true;
    }

    // 2. 在空白外海放 2 只小木船随浪摇晃（每艘合并为 1 个顶点色 Mesh）
    if (seaCells.length > 0) {
      const picks = [seaCells[2] || seaCells[0], seaCells[Math.floor(seaCells.length * 0.75)]].filter(Boolean);
      const boatMat = new THREE.MeshBasicMaterial({ color: '#a86b3e' });
      const canopyMat = new THREE.MeshBasicMaterial({ color: '#f3ebd8' });
      const sharedBoatMat = new THREE.MeshLambertMaterial({ vertexColors: true });
      picks.slice(0, 2).forEach((sc, idx) => {
        const { wx, wz } = gridToWorld(sc.x, sc.z);
        const hull = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.07, 0.42), boatMat);
        const cabin = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 0.16), canopyMat);
        cabin.position.set(0, 0.065, -0.02);
        const boatMesh = _trMergeMeshes([hull, cabin], sharedBoatMat, true);
        if (boatMesh) {
          boatMesh.position.set(wx, WATER_Y + 0.02, wz);
          boatMesh.rotation.y = idx * 1.4 + 0.5;
          boatMesh.castShadow = false;
          boatMesh.receiveShadow = false;
          boatMesh.raycast = () => {};
          this.crittersGroup.add(boatMesh);
          this.boats.push({ mesh: boatMesh, baseY: WATER_Y + 0.02, phase: idx * 2.1 });
        }
      });
      boatMat.dispose();
      canopyMat.dispose();
    }

    // 3. 盘旋海鸥 3 只（躯干 + 翅膀共用 2 个 InstancedMesh）
    const gullMat = new THREE.MeshLambertMaterial({ color: '#ffffff' });
    this.gullBodyInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.05, 0.04, 0.16), gullMat, 3);
    const wingGeo = new THREE.BoxGeometry(0.16, 0.015, 0.06);
    wingGeo.translate(0.08, 0, 0);
    this.gullWingInst = new THREE.InstancedMesh(wingGeo, gullMat, 6);
    for (const inst of [this.gullBodyInst, this.gullWingInst]) {
      inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      inst.castShadow = false;
      inst.receiveShadow = false;
      inst.frustumCulled = false;
      inst.raycast = () => {};
      this.crittersGroup.add(inst);
    }
    for (let i = 0; i < 3; i++) {
      this.seagulls.push({
        cx: (i - 1) * 2.8,
        cz: (i % 2 === 0 ? -2.9 : 3.2),
        radius: 2.8 + i * 0.7,
        height: 3.4 + i * 0.45,
        speed: 0.42 + i * 0.08,
        phase: i * 2.0,
      });
    }
  }

  getActiveTrain() {
    return this.trains[this.activeTrainIdx] || this.trains[0] || null;
  }

  update(dt, time, state, dynamicRefs, nightAmt, callbacks) {
    // 1. 更新所有电车
    for (const tr of this.trains) {
      tr.update(dt, state, this.speedMultiplier, nightAmt, callbacks);
    }

    // 2. 更新道口栏杆与交错红灯
    for (const cr of dynamicRefs.crossings) {
      let minDist = 999;
      for (const tr of this.trains) {
        if (!tr.active || tr.phase === 'wait') continue;
        const d = Math.hypot(tr.headPos.x - cr.wx, tr.headPos.z - cr.wz);
        if (d < minDist) minDist = d;
      }
      const needClose = minDist < 2.5;
      const target = needClose ? 1 : 0;
      cr.closedAmt += (target - cr.closedAmt) * Math.min(1, dt * 6.5);

      for (const ap of cr.armPivots) {
        // 0 = 抬起 (1.28 rad), 1 = 平放 (0.04 rad)
        const angle = (1 - cr.closedAmt) * 1.24 + 0.04;
        ap.pivot.rotation.z = ap.side > 0 ? angle : -angle;
      }

      if (needClose) {
        const blink = Math.sin(time * 12) > 0;
        cr.alertMats[0].emissiveIntensity = blink ? 2.4 : 0.1;
        cr.alertMats[1].emissiveIntensity = blink ? 0.1 : 2.4;
        if (time - cr.lastBellTime > 0.72) {
          cr.lastBellTime = time;
          if (callbacks?.onCrossingBell) callbacks.onCrossingBell();
        }
      } else {
        cr.alertMats[0].emissiveIntensity = 0.08;
        cr.alertMats[1].emissiveIntensity = 0.08;
      }
    }

    // 3. 更新灯塔旋转体积光与真实聚光灯（白天或超出 2 盏时主动关闭，避免无效光照着色开销）
    dynamicRefs.lighthouses.forEach((lh, idx) => {
      lh.beamPivot.rotation.y = time * 0.75 + lh.phase;
      if (lh.beamMat?.uniforms?.uOpacity) {
        lh.beamMat.uniforms.uOpacity.value = 0.03 + nightAmt * 0.26;
      }
      if (lh.spotLight) {
        const sInt = (idx < 2 && nightAmt > 0.05) ? (0.15 + nightAmt * 7.5) : 0;
        lh.spotLight.intensity = sInt;
        lh.spotLight.visible = sInt > 0.03;
      }
    });

    // 4. 更新温泉热气粒子触发
    for (const on of dynamicRefs.onsens) {
      on.timer += dt;
      if (on.timer >= 0.42) {
        on.timer = 0;
        if (callbacks?.onOnsenSteam) callbacks.onOnsenSteam(on.wx, on.wy, on.wz);
      }
    }

    // 5. 樱花树与猫猫姿态动画（一拍二错相呼吸 + 统一沉降/跳跃曲线）
    for (const tr of dynamicRefs.trees) {
      if (tr.shakeTimer > 0) {
        tr.shakeTimer = Math.max(0, tr.shakeTimer - dt);
        const prog = 1 - tr.shakeTimer / 0.5;
        tr.mesh.rotation.z = MOTION_EASE.settle(prog) * 0.14;
      } else {
        const poseT = onTwos(time, (tr.gx * 0.17 + tr.gz * 0.23) % 1);
        tr.mesh.rotation.z = Math.sin(poseT * 1.45 + tr.gx * 0.7) * 0.028;
      }
    }
    for (const cat of dynamicRefs.cats) {
      if (cat.bounceTimer > 0) {
        cat.bounceTimer = Math.max(0, cat.bounceTimer - dt);
        const prog = 1 - Math.min(1, cat.bounceTimer / 0.35);
        cat.mesh.position.y = cat.baseY + MOTION_EASE.arc(prog) * 0.13;
      } else {
        cat.mesh.position.y = cat.baseY;
      }
    }

    // 6. 位移一拍一平滑（海鸥巡游），姿态一拍二错相（居民步态/船身摇曳）按 12fps 节流上传矩阵
    const critterStep = Math.floor(time * 12);
    if (critterStep !== this._lastCritterStep) {
      this._lastCritterStep = critterStep;
      const stepT = critterStep / 12;
      if (this.villagers.length > 0 && this.villagerBodyInst && this.villagerHeadInst) {
        this._dummy.rotation.set(0, 0, 0);
        this._dummy.scale.set(1, 1, 1);
        for (let i = 0; i < this.villagers.length; i++) {
          const v = this.villagers[i];
          const a = stepT * 0.9 + v.phase;
          const poseT = onTwos(stepT, v.phase * 0.13);
          this._dummy.position.set(
            v.cx + Math.cos(a) * v.radius,
            v.baseY + Math.abs(Math.sin(poseT * 6.0 + v.phase)) * 0.017,
            v.cz + Math.sin(a * 0.8) * v.radius
          );
          this._dummy.updateMatrix();
          this.villagerBodyInst.setMatrixAt(i, this._dummy.matrix);
          this.villagerHeadInst.setMatrixAt(i, this._dummy.matrix);
        }
        this.villagerBodyInst.instanceMatrix.needsUpdate = true;
        this.villagerHeadInst.instanceMatrix.needsUpdate = true;
      }
      for (const b of this.boats) {
        const poseT = onTwos(stepT, b.phase * 0.19);
        b.mesh.position.y = b.baseY + Math.sin(poseT * 1.8 + b.phase) * 0.02;
        b.mesh.rotation.z = Math.sin(poseT * 1.4 + b.phase) * 0.06;
        b.mesh.rotation.x = Math.cos(poseT * 1.2 + b.phase) * 0.038;
      }
    }

    if (this.seagulls.length > 0 && this.gullBodyInst && this.gullWingInst) {
      this._dummy.scale.set(1, 1, 1);
      for (let i = 0; i < this.seagulls.length; i++) {
        const g = this.seagulls[i];
        const a = time * g.speed + g.phase;
        const nx = g.cx + Math.cos(a) * g.radius;
        const nz = g.cz + Math.sin(a) * g.radius;
        const ny = g.height + Math.sin(time * 1.6 + g.phase) * 0.22;
        const yaw = Math.atan2(-Math.sin(a), Math.cos(a));
        this._dummy.position.set(nx, ny, nz);
        this._dummy.rotation.set(0, yaw, 0);
        this._dummy.updateMatrix();
        this.gullBodyInst.setMatrixAt(i, this._dummy.matrix);

        const poseT = onTwos(time, g.phase * 0.21);
        const flap = Math.sin(poseT * 7.8 + g.phase) * 0.48;
        this._dummy.rotation.set(0, yaw, flap);
        this._dummy.updateMatrix();
        this.gullWingInst.setMatrixAt(i * 2, this._dummy.matrix);
        this._dummy.rotation.set(0, yaw + Math.PI, flap);
        this._dummy.updateMatrix();
        this.gullWingInst.setMatrixAt(i * 2 + 1, this._dummy.matrix);
      }
      this.gullBodyInst.instanceMatrix.needsUpdate = true;
      this.gullWingInst.instanceMatrix.needsUpdate = true;
    }
  }
}
