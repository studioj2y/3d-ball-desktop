import * as THREE from 'three';
import {
  DIR_W,
  DIR_E,
  DIR_INFO,
  DIRS,
  HALF_GRID,
  TILE_SIZE,
  RAIL_Y,
  TRAIN_SKIN_MAP,
} from './constants.js';
import {
  sampleTileSegment,
  getSegmentArcLength,
  pickExitDir,
  findBestSpawnTrack,
  isTunnelTile,
  PORTAL_WEST,
  PORTAL_EAST,
  detectPortalRoute,
  maskToDirs,
} from './railGraph.js';
import { buildReversedPushPullTrail } from './uxHelpers.js';
import {
  _trSetEndLightState,
  createCarMesh,
  setCarAlpha,
} from './trainModels.js';

export function _trWrapAngle(rad) {
  if (!Number.isFinite(rad)) return 0;
  return ((((rad + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI;
}

export function _trCountRailStations(state) {
  if (!state || !state.size || typeof state.getTile !== 'function') return 0;
  let count = 0;
  for (let z = 0; z < state.size; z++) {
    for (let x = 0; x < state.size; x++) {
      const tile = state.getTile(x, z);
      if (tile?.building?.type !== 'station') continue;
      for (const dir of DIRS) {
        const info = DIR_INFO[dir];
        const nb = state.getTile(x + info.dx, z + info.dz);
        if (nb && nb.trackMask > 0) {
          count++;
          break;
        }
      }
    }
  }
  return count;
}

export const _TS_GATE_X = HALF_GRID + 0.5;
export const _TS_SKY_START_X = _TS_GATE_X + 3.2;
export const _TS_SKY_END_X = _TS_GATE_X + 4.4;
export const _TS_STEAM_CUTOFF_X = _TS_GATE_X + 1.5;
export const _TS_PORTAL_Z = (PORTAL_WEST.gz - HALF_GRID) * TILE_SIZE;

/**
 * 计算单节车厢穿过球门环后的透明度：
 * 球内（含海上栈桥至金色门环 |x| <= _TS_GATE_X - 0.05）保持完全不透明，驶出球门后在 3.0 格天际轨内平滑淡隐。
 */
export function computePortalCarAlpha(xPos, gateX = _TS_GATE_X) {
  const fadeStartX = gateX - 0.05;
  const outsideDist = Math.max(0, Math.abs(Number(xPos) || 0) - fadeStartX);
  return outsideDist > 0 ? Math.max(0, 1 - outsideDist / 3.0) : 1;
}

export class TrainInstance {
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
    this.pendingStationCell = null;
    this.stoppedStationCell = null;
    this.stationStopSeq = 0;
    this.lastStationKey = '';
    this.bounceTimer = 0;
    this.smokeTimer = 0;
    this.clackAccum = 0;
    this._suppressedCar = null;

    // 弧长历史轨迹缓冲，用于多节车厢平滑滞后跟随与无穿透推拉折返
    this.leadIdx = 0;
    this.singleFrontEnd = 0;
    this.totalDist = 0;
    this.trail = []; // { s, x, y, z, yaw, phase, portalSide, gx, gz, entryDir, exitDir, t }
    this.headPos = new THREE.Vector3(-(_TS_GATE_X + 1.6), RAIL_Y, _TS_PORTAL_Z);
    this.headYaw = Math.PI * 0.5;
  }

  _disposeVisualCars() {
    for (const c of this.cars) {
      c?.group?.traverse?.(obj => {
        if (obj.isMesh) {
          if (obj.geometry && !obj.geometry.userData?.shared && !obj.userData?.isDepthPrepass) {
            obj.geometry.dispose();
          }
          if (obj.material) {
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const m of mats) {
              if (m && !m.userData?.shared) m.dispose?.();
            }
          }
        }
      });
    }
    while (this.root.children.length > 0) {
      this.root.remove(this.root.children[0]);
    }
    this.cars = [];
    this._suppressedCar = null;
    this._suppressedCarAlpha = 0;
  }

  buildVisuals() {
    this._disposeVisualCars();
    const numCars = this.skin.cars || 1;
    const isSym2Car = numCars >= 2;
    const dualCab = numCars === 1;
    for (let i = 0; i < numCars; i++) {
      const c = createCarMesh(this.skin, i === 0, this.id, {
        hasCab: i === 0 || isSym2Car,
        dualCab,
      });
      this.cars.push(c);
      this.root.add(c.group);
    }
    this.leadIdx = 0;
    this.singleFrontEnd = 0;
  }

  setSkin(skinId) {
    this.skinId = skinId;
    this.skin = TRAIN_SKIN_MAP[skinId] || TRAIN_SKIN_MAP.enoden;
    this.buildVisuals();
  }

  destroy() {
    this._disposeVisualCars();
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
        phase: this.phase,
        portalSide: this.portalSide,
        gx: this.gx,
        gz: this.gz,
        entryDir: this.entryDir,
        exitDir: this.exitDir,
        t: this.t,
      });
      if (this.trail.length > 140) this.trail.shift();
    }
  }

  startFromPortal(state, side, initialAdvance = 0) {
    this.portalSide = side;
    this.phase = 'approach';
    this.active = true;
    this.root.visible = true;
    this.leadIdx = 0;
    this.singleFrontEnd = 0;
    this.stopTimer = 0;
    this.pendingStationStop = false;
    this.pendingStationCell = null;
    this.stoppedStationCell = null;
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
        phase: 'approach',
        portalSide: side,
        gx: 0,
        gz: 0,
        entryDir: 0,
        exitDir: 0,
        t: 0,
      });
    }

    if (initialAdvance > 0) {
      this.advanceStep(state, initialAdvance);
    }
    this.syncCars(0, 0);
    return true;
  }

  _seedBackTrackMeta(state, gx, gz, entryDir, exitDir, t, backDist) {
    const curLen = Math.max(0.25, getSegmentArcLength(entryDir, exitDir));
    const curBack = t * curLen;
    if (backDist <= curBack || entryDir === 0) {
      const bt = curLen > 0 ? Math.max(0.001, t - backDist / curLen) : t;
      return { phase: 'inside', portalSide: 'west', gx, gz, entryDir, exitDir, t: bt };
    }
    let cGx = gx;
    let cGz = gz;
    let cEntry = entryDir;
    let rem = backDist - curBack;
    for (let step = 0; step < 3; step++) {
      const info = DIR_INFO[cEntry];
      if (!info) break;
      const px = cGx + info.dx;
      const pz = cGz + info.dz;
      const prevTile = state.getTile(px, pz);
      if (!prevTile || !(prevTile.trackMask & info.opp)) break;
      const pExit = info.opp;
      const dirs = maskToDirs(prevTile.trackMask);
      let pEntry = 0;
      if (dirs.length === 2) {
        pEntry = dirs[0] === pExit ? dirs[1] : dirs[0];
      } else if (dirs.length >= 3) {
        const others = dirs.filter(d => d !== pExit);
        pEntry = others[0] || 0;
      }
      const pLen = Math.max(0.25, getSegmentArcLength(pEntry, pExit));
      if (rem <= pLen || pEntry === 0) {
        const pt = Math.max(0.001, 1 - rem / pLen);
        return { phase: 'inside', portalSide: 'west', gx: px, gz: pz, entryDir: pEntry, exitDir: pExit, t: pt };
      }
      rem -= pLen;
      cGx = px;
      cGz = pz;
      cEntry = pEntry;
    }
    return { phase: 'inside', portalSide: 'west', gx: cGx, gz: cGz, entryDir: cEntry, exitDir, t: 0.01 };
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
    this.leadIdx = 0;
    this.singleFrontEnd = 0;
    this.stopTimer = 0;
    this.pendingStationStop = false;
    this.pendingStationCell = null;
    this.stoppedStationCell = null;
    this.lastStationKey = '';
    this.trail = [];
    this.totalDist = 0;

    const cur = sampleTileSegment(this.gx, this.gz, this.entryDir, this.exitDir, this.t);
    const yaw = Math.atan2(cur.tx, cur.tz);
    this.headPos.set(cur.wx, cur.wy, cur.wz);
    this.headYaw = yaw;

    for (let k = 24; k >= 0; k--) {
      const back = k * 0.05;
      const meta = this._seedBackTrackMeta(state, this.gx, this.gz, this.entryDir, this.exitDir, this.t, back);
      const bPt = sampleTileSegment(meta.gx, meta.gz, meta.entryDir, meta.exitDir, meta.t);
      const bYaw = Math.atan2(bPt.tx, bPt.tz);
      this.trail.push({
        s: -back,
        x: k === 0 ? cur.wx : bPt.wx,
        y: k === 0 ? cur.wy : bPt.wy,
        z: k === 0 ? cur.wz : bPt.wz,
        yaw: k === 0 ? yaw : bYaw,
        ...meta,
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
          this.t = 0.995;
          const cur = sampleTileSegment(this.gx, this.gz, this.entryDir, this.exitDir, this.t);
          this.headPos.set(cur.wx, cur.wy, cur.wz);
          this.headYaw = Math.atan2(cur.tx, cur.tz);
          this.recordTrailPoint();
          this.reversePushPull(state, 0.9);
          return;
        }

        // 检查是否正从西或东玻璃球门环穿出天际
        if (this.gx === PORTAL_WEST.gx && this.gz === PORTAL_WEST.gz && this.exitDir === DIR_W) {
          this.phase = 'depart';
          this.stoppedStationCell = null;
          this.pendingStationCell = null;
          this.headPos.set(-_TS_GATE_X, RAIL_Y, _TS_PORTAL_Z);
          this.headYaw = Math.atan2(-1, 0);
          this.recordTrailPoint();
          continue;
        }
        if (this.gx === PORTAL_EAST.gx && this.gz === PORTAL_EAST.gz && this.exitDir === DIR_E) {
          this.phase = 'depart';
          this.stoppedStationCell = null;
          this.pendingStationCell = null;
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
          this.t = 0.995;
          const cur = sampleTileSegment(this.gx, this.gz, this.entryDir, this.exitDir, this.t);
          this.headPos.set(cur.wx, cur.wy, cur.wz);
          this.headYaw = Math.atan2(cur.tx, cur.tz);
          this.recordTrailPoint();
          this.reversePushPull(state, 0.85);
          return;
        }
        this.stoppedStationCell = null;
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
      const sx = this.gx + info.dx;
      const sz = this.gz + info.dz;
      const nb = state.getTile(sx, sz);
      if (nb && nb.building && nb.building.type === 'station') {
        this.pendingStationStop = true;
        this.pendingStationCell = { x: sx, z: sz };
        this.lastStationKey = key;
        return;
      }
    }
    this.pendingStationCell = null;
    this.lastStationKey = '';
  }

  reversePushPull(state, stopSec = 0.85) {
    if (!this.active) return;

    if (this.cars.length > 1) {
      // 将当前瞬时车头压入轨迹末点，保证截取的 [totalDist - 0.82, totalDist] 与双节间距完全吻合
      this.trail.push({
        s: this.totalDist,
        x: this.headPos.x,
        y: this.headPos.y,
        z: this.headPos.z,
        yaw: this.headYaw,
        phase: this.phase,
        portalSide: this.portalSide,
        gx: this.gx,
        gz: this.gz,
        entryDir: this.entryDir,
        exitDir: this.exitDir,
        t: this.t,
      });
      const { leadPoint, reversedTrail } = buildReversedPushPullTrail(this.trail, this.totalDist, 0.82);
      if (leadPoint && (leadPoint.phase !== 'inside' || state.getTile(leadPoint.gx, leadPoint.gz)?.trackMask > 0)) {
        this.leadIdx = 1 - this.leadIdx;
        this.phase = leadPoint.phase;
        this.portalSide = leadPoint.portalSide;
        this.gx = leadPoint.gx;
        this.gz = leadPoint.gz;
        this.entryDir = leadPoint.entryDir;
        this.exitDir = leadPoint.exitDir;
        this.t = leadPoint.t;
        this.headPos.set(leadPoint.x, leadPoint.y, leadPoint.z);
        this.headYaw = leadPoint.yaw;
        this.trail = reversedTrail;
        this.totalDist = 0;
        this.stopTimer = stopSec;
        this.pendingStationStop = false;
        this.pendingStationCell = null;
        this.stoppedStationCell = null;
        this.lastStationKey = '';
        return;
      }
    }

    // 单节双驾驶室电车（或后方轨道刚被拆除时的兜底）：车身原地不转向，仅切换前后车灯方向后逆行
    if (this.cars.length === 1) {
      this.singleFrontEnd = 1 - this.singleFrontEnd;
    }
    if (this.phase === 'inside') {
      const oldEntry = this.entryDir;
      const oldExit = this.exitDir;
      if (oldExit === 0) {
        this.entryDir = 0;
        this.exitDir = oldEntry;
      } else if (oldEntry === 0) {
        this.entryDir = oldExit;
        this.exitDir = 0;
      } else {
        this.entryDir = oldExit;
        this.exitDir = oldEntry;
      }
      this.t = Math.max(0.001, Math.min(0.999, 1 - this.t));
      this.headYaw += Math.PI;
    } else if (this.phase === 'approach') {
      this.phase = 'depart';
      this.headYaw += Math.PI;
    } else if (this.phase === 'depart') {
      this.phase = 'approach';
      this.headYaw += Math.PI;
    }
    this.stopTimer = stopSec;
    this.pendingStationStop = false;
    this.pendingStationCell = null;
    this.stoppedStationCell = null;
    this.lastStationKey = '';
  }

  flipDirection(state) {
    this.reversePushPull(state, 0.15);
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
        _trSetEndLightState(c.frontEnd, false, 0, 0);
        _trSetEndLightState(c.rearEnd, false, 0, 0);
      }
      return;
    }

    if (this.cars.length > 1) {
      const leadCar = this.cars[this.leadIdx] || this.cars[0];
      const rearCar = this.cars[1 - this.leadIdx];
      leadCar.group.position.set(this.headPos.x, this.headPos.y + bounceY, this.headPos.z);
      leadCar.group.rotation.y = this.headYaw;

      const p2 = this.sampleTrailAt(this.totalDist - 0.82);
      rearCar.group.position.set(p2.x, p2.y + bounceY, p2.z);
      rearCar.group.rotation.y = p2.yaw + Math.PI;
    } else if (this.cars.length === 1) {
      const single = this.cars[0];
      single.group.position.set(this.headPos.x, this.headPos.y + bounceY, this.headPos.z);
      single.group.rotation.y = this.singleFrontEnd === 0 ? this.headYaw : this.headYaw + Math.PI;
    }

    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      let carAlpha = computePortalCarAlpha(c.group.position.x);
      if (c === this._suppressedCar) {
        carAlpha = Math.min(carAlpha, Number.isFinite(this._suppressedCarAlpha) ? this._suppressedCarAlpha : 0);
      }
      setCarAlpha(c, carAlpha);
      c.winMat.emissiveIntensity = 0.22 + lightGain * 1.45;
      if (this.cars.length === 1) {
        const frontIsLead = this.singleFrontEnd === 0;
        _trSetEndLightState(c.frontEnd, frontIsLead, lightGain, carAlpha);
        _trSetEndLightState(c.rearEnd, !frontIsLead, lightGain, carAlpha);
      } else {
        const isLeadCar = i === this.leadIdx;
        _trSetEndLightState(c.frontEnd, isLeadCar, lightGain, carAlpha);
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
      this.stoppedStationCell = null;
      this.pendingStationCell = null;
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
      this.stationStopSeq += 1;
      this.stoppedStationCell = this.pendingStationCell
        ? { x: this.pendingStationCell.x, z: this.pendingStationCell.z }
        : null;
      this.pendingStationCell = null;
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

    // 蒸汽机车噗噗冒白烟（仅从机车本节烟囱冒出；雪天/冬季冷空气自动加浓加密）
    const steamCar = this.cars[0];
    const steamPos = steamCar ? steamCar.group.position : this.headPos;
    const steamYaw = steamCar ? steamCar.group.rotation.y : this.headYaw;
    const eco = callbacks?.ecoMultipliers;
    const steamInterval = 0.24 * (eco?.steamIntervalMult || 1.0);
    const steamScale = eco?.steamScale || 1.0;
    if (this.skin.isSteam && speedMult > 0.05 && this.stopTimer <= 0 && Math.abs(steamPos.x) < _TS_STEAM_CUTOFF_X) {
      this.smokeTimer += dt * (0.8 + speedMult);
      if (this.smokeTimer >= steamInterval) {
        this.smokeTimer = 0;
        if (callbacks?.onSteamPuff) {
          const sx = steamPos.x + Math.sin(steamYaw) * 0.24;
          const sz = steamPos.z + Math.cos(steamYaw) * 0.24;
          callbacks.onSteamPuff(sx, steamPos.y + 0.48, sz, steamScale);
        }
      }
    }

    const tile = this.phase === 'inside' ? state.getTile(this.gx, this.gz) : null;
    const inTunnel = isTunnelTile(tile);
    const lightGain = Math.max(nightAmt, inTunnel ? 0.95 : 0);
    this.syncCars(bounceY, lightGain);
  }
}
