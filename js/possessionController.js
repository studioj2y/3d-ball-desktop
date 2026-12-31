import {
  DIR_INFO,
  DIRS,
  HALF_GRID,
  TILE_SIZE,
} from './constants.js';
import {
  gridToWorld,
  worldToGrid,
} from './railGraph.js';
import {
  isWalkableRoadTile,
  getRoadWalkLevel,
  canStepBetweenRoadTiles,
  sampleRoadSurfaceY,
} from './sceneRules.js';
import {
  createPossessionState,
  buildWanderRoute,
  cycleRideAlightIntent,
  toggleRideViewMode,
} from './uxHelpers.js';
import { _trWrapAngle, computePortalCarAlpha } from './trainInstance.js';
import { setCarAlpha } from './trainModels.js';

export function installPossessionMethods(proto) {
  Object.assign(proto, {
    _setHiddenRideCar(train, car, alpha = 0) {
      if (!car) return;
      if (this._hiddenRideCar && this._hiddenRideCar !== car) {
        this._restoreHiddenRideCar();
      }
      const clampedAlpha = Math.max(0, Math.min(1, Number.isFinite(Number(alpha)) ? Number(alpha) : 0));
      this._hiddenRideTrain = train || null;
      this._hiddenRideCar = car;
      if (train) {
        train._suppressedCar = car;
        train._suppressedCarAlpha = clampedAlpha;
      }
      if (clampedAlpha <= 0.01) {
        if (car.group) car.group.visible = false;
      } else {
        const portalAlpha = computePortalCarAlpha(car.group?.position?.x || 0);
        setCarAlpha(car, Math.min(portalAlpha, clampedAlpha));
      }
    },

    _restoreHiddenRideCar() {
      const prevTrain = this._hiddenRideTrain;
      const prevCar = this._hiddenRideCar;
      if (prevTrain) {
        prevTrain._suppressedCar = null;
        prevTrain._suppressedCarAlpha = 1;
      }
      if (prevCar && prevCar.group) {
        if (prevTrain && prevTrain.phase === 'wait') {
          prevCar.group.visible = false;
        } else {
          const portalAlpha = computePortalCarAlpha(prevCar.group.position?.x || 0);
          setCarAlpha(prevCar, portalAlpha);
        }
      }
      this._hiddenRideCar = null;
      this._hiddenRideTrain = null;
      this._cabinTransitionActive = false;
    },

    /**
     * 返回可被射线拾取的游客 InstancedMesh 列表
     */
    getVillagerHitMeshes() {
      return this.villagerArchInsts || [];
    },

    /**
     * 根据射线命中对象与 instanceId 解析对应的游客描述对象
     */
    resolveVillagerFromHit(hit) {
      return hit?.object?.userData?._villagerBucket?.[hit.instanceId] || null;
    },

    _findWalkableCellNear(state, wx, wz, fallbackNode = null) {
      if (!state || typeof state.inBounds !== 'function') return null;
      if (fallbackNode && state.inBounds(fallbackNode.x, fallbackNode.z)) {
        if (isWalkableRoadTile(state.getTile(fallbackNode.x, fallbackNode.z))) {
          return { gx: fallbackNode.x, gz: fallbackNode.z };
        }
      }
      const g = worldToGrid(wx, wz);
      if (state.inBounds(g.gx, g.gz) && isWalkableRoadTile(state.getTile(g.gx, g.gz))) {
        return g;
      }
      let best = null;
      let bestD2 = Infinity;
      for (let dz = -2; dz <= 2; dz++) {
        for (let dx = -2; dx <= 2; dx++) {
          const cx = g.gx + dx;
          const cz = g.gz + dz;
          if (!state.inBounds(cx, cz)) continue;
          if (!isWalkableRoadTile(state.getTile(cx, cz))) continue;
          const w = gridToWorld(cx, cz);
          const d2 = (w.wx - wx) ** 2 + (w.wz - wz) ** 2;
          if (d2 < bestD2) {
            bestD2 = d2;
            best = { gx: cx, gz: cz };
          }
        }
      }
      return best;
    },

    _planNextPossessRoute(v, state) {
      const ps = this.possessState;
      if (!v || !ps || !state) return false;
      const prevLast = ps.route && ps.route.length > 0 ? ps.route[ps.route.length - 1] : null;
      const vx = v.rawX ?? v.px ?? v.cx ?? 0;
      const vz = v.rawZ ?? v.pz ?? v.cz ?? 0;
      const cell = this._findWalkableCellNear(state, vx, vz, prevLast);
      if (!cell) {
        ps.route = [];
        ps.routePoi = null;
        ps.routeIdx = 0;
        ps.segFrac = 0;
        return false;
      }
      const res = buildWanderRoute(state, cell.gx, cell.gz, {
        activeScenes: this._possessActiveScenes || null,
        recentPois: ps.recentPois,
        preferStations: this.trains.some(t => t.active),
      });
      ps.route = Array.isArray(res.path) ? res.path : [];
      ps.routePoi = res.poi || null;
      ps.routeIdx = 0;
      ps.segFrac = 0;
      ps.yieldAtCrossing = false;
      if (res.key) {
        this._pushRecentPoi(ps, res.key);
      }
      return ps.route.length > 0;
    },

    _pushRecentPoi(ps, key) {
      if (!ps || !key) return;
      if (!Array.isArray(ps.recentPois)) ps.recentPois = [];
      ps.recentPois.push(key);
      if (ps.recentPois.length > 3) {
        ps.recentPois.splice(0, ps.recentPois.length - 3);
      }
    },

    _computeTrainCarPose(tr, carIdx) {
      if (!tr) return null;
      if (tr.phase === 'wait') {
        const heldPos = this._lastRideCarPos
          ? { ...this._lastRideCarPos }
          : { x: tr.headPos.x, y: tr.headPos.y, z: tr.headPos.z };
        const heldYaw = Number.isFinite(this._smoothedRideYaw) ? this._smoothedRideYaw : tr.headYaw;
        return { carPos: heldPos, travelYaw: heldYaw, isWait: true };
      }
      const maxIdx = Math.max(0, (tr.cars?.length || 1) - 1);
      const idx = Math.max(0, Math.min(maxIdx, carIdx | 0));
      const carGrp = tr.cars?.[idx]?.group;
      if (tr.cars.length > 1) {
        if (idx === tr.leadIdx) {
          return {
            carPos: {
              x: tr.headPos.x,
              y: carGrp ? carGrp.position.y : tr.headPos.y,
              z: tr.headPos.z,
            },
            travelYaw: tr.headYaw,
            isWait: false,
          };
        }
        const p2 = tr.sampleTrailAt(tr.totalDist - 0.82);
        return {
          carPos: {
            x: p2.x,
            y: carGrp ? carGrp.position.y : p2.y,
            z: p2.z,
          },
          travelYaw: p2.yaw,
          isWait: false,
        };
      }
      return {
        carPos: {
          x: tr.headPos.x,
          y: carGrp ? carGrp.position.y : tr.headPos.y,
          z: tr.headPos.z,
        },
        travelYaw: tr.headYaw,
        isWait: false,
      };
    },

    _syncRideState(v, ps, tr, stepDt, snap = false) {
      if (!v || !ps || !tr) return null;
      const maxIdx = Math.max(0, (tr.cars?.length || 1) - 1);
      ps.rideCarIdx = Math.max(0, Math.min(maxIdx, ps.rideCarIdx | 0));

      const sampled = this._computeTrainCarPose(tr, ps.rideCarIdx);
      if (!sampled) return null;
      const { carPos, travelYaw, isWait } = sampled;
      if (!isWait) {
        this._lastRideCarPos = { ...carPos };
      }

      let yawRate = 0;
      if (snap || !Number.isFinite(this._smoothedRideYaw)) {
        this._smoothedRideYaw = _trWrapAngle(travelYaw);
        yawRate = 0;
      } else if (!isWait) {
        const dYaw = _trWrapAngle(travelYaw - this._smoothedRideYaw);
        const stepYaw = dYaw * Math.min(1, Math.max(0, stepDt) * 6.5);
        this._smoothedRideYaw = _trWrapAngle(this._smoothedRideYaw + stepYaw);
        yawRate = stepDt > 1e-4 ? stepYaw / stepDt : 0;
      }

      const smoothedYaw = this._smoothedRideYaw;
      const speed = (isWait || tr.stopTimer > 0) ? 0 : (1.45 * this.speedMultiplier);

      v.rawX = carPos.x;
      v.rawZ = carPos.z;
      v.py = carPos.y;
      v.px = carPos.x;
      v.pz = carPos.z;
      v.sepX = 0;
      v.sepZ = 0;
      v.curYaw = smoothedYaw;

      if (this._cabinTransitionActive) {
        this.cabinRig?.updatePose(carPos, smoothedYaw, yawRate, speed, isWait ? 0 : stepDt);
      } else if (ps.rideViewMode === 'cabin') {
        const targetCar = tr.cars[ps.rideCarIdx];
        if (targetCar) {
          this._setHiddenRideCar(tr, targetCar, 0);
        }
        this.cabinRig?.setOpacity?.(1);
        this.cabinRig?.setVisible(true);
        this.cabinRig?.updatePose(carPos, smoothedYaw, yawRate, speed, isWait ? 0 : stepDt);
      } else {
        this._restoreHiddenRideCar();
        this.cabinRig?.setVisible(false);
      }

      this._ridePoseCache = {
        rideTrain: tr,
        rideCarIdx: ps.rideCarIdx,
        carPos: { ...carPos },
        travelYaw: smoothedYaw,
      };
      return this._ridePoseCache;
    },

    _samplePossessRoadY(state, curNode, nextNode, frac) {
      if (!curNode) return 0.565;
      const curTile = state?.getTile?.(curNode.x, curNode.z);
      const nextTile = nextNode ? state?.getTile?.(nextNode.x, nextNode.z) : null;
      if (!nextNode || curNode === nextNode) {
        return curTile ? sampleRoadSurfaceY(curTile, 0.5) : (curNode.y || 0.565);
      }
      const f = Math.max(0, Math.min(1, frac));
      const curTaiko = Boolean(curNode.isTaiko);
      const nextTaiko = Boolean(nextNode.isTaiko);
      if (curTaiko || nextTaiko) {
        if (f < 0.5) {
          if (curTaiko) {
            return sampleRoadSurfaceY(curTile, 0.5 + f);
          }
          const y0 = curTile ? sampleRoadSurfaceY(curTile, 0.5) : curNode.y;
          const yEdge = nextTile ? sampleRoadSurfaceY(nextTile, 0) : nextNode.y;
          return y0 + (yEdge - y0) * (f * 2);
        }
        if (nextTaiko) {
          return sampleRoadSurfaceY(nextTile, f - 0.5);
        }
        const yEdge = curTile ? sampleRoadSurfaceY(curTile, 1.0) : curNode.y;
        const y1 = nextTile ? sampleRoadSurfaceY(nextTile, 0.5) : nextNode.y;
        return yEdge + (y1 - yEdge) * ((f - 0.5) * 2);
      }
      const yA = curTile ? sampleRoadSurfaceY(curTile, 0.5) : (curNode.y || 0.565);
      const yB = nextTile ? sampleRoadSurfaceY(nextTile, 0.5) : (nextNode.y || yA);
      return yA + (yB - yA) * f;
    },

    _syncPossessedPose(hop = 0) {
      const v = this.possessedVillager;
      const ps = this.possessState;
      if (!v || !ps || ps._poseInvalid) {
        this._possessedPose = null;
        return null;
      }
      const px = Number.isFinite(v.px) ? v.px : (v.rawX ?? v.cx ?? 0);
      const pz = Number.isFinite(v.pz) ? v.pz : (v.rawZ ?? v.cz ?? 0);
      const py = Number.isFinite(v.py) ? v.py : (v.baseY ?? 0);
      const scaleY = Number.isFinite(v.scaleY) ? v.scaleY : 0.84;
      const isRiding = ps.phase === 'ride';
      const rideCache = isRiding ? this._ridePoseCache : null;
      const baseYaw = Number.isFinite(v.curYaw) ? v.curYaw : (v.phase || 0);
      this._possessedPose = {
        eyeX: px,
        eyeY: py + 0.195 * scaleY + hop * 0.35,
        eyeZ: pz,
        yaw: baseYaw,
        action: v.action || 'walk',
        isChild: Boolean(v.isChild),
        phase: ps.phase,
        yieldAtCrossing: Boolean(ps.yieldAtCrossing),
        rideViewMode: ps.rideViewMode || 'cabin',
        alightIntent: ps.alightIntent || 'auto',
        rideTrain: rideCache?.rideTrain || null,
        rideCarIdx: isRiding ? (ps.rideCarIdx | 0) : 0,
        carPos: rideCache?.carPos ? { ...rideCache.carPos } : null,
        travelYaw: (isRiding && Number.isFinite(rideCache?.travelYaw)) ? rideCache.travelYaw : baseYaw,
      };
      return this._possessedPose;
    },

    /**
     * 附身指定游客：初始化长距离路网游走状态与第一人称视角位姿
     */
    setPossessedVillager(villager, state, activeScenes = null) {
      if (!villager || !this.villagers.includes(villager)) return false;
      this._restoreHiddenRideCar();
      this.cabinRig?.setVisible(false);
      this._smoothedRideYaw = null;
      this._lastRideCarPos = null;
      this._ridePoseCache = null;
      this._possessInvalidReason = null;

      if (this.possessedVillager && this.possessedVillager !== villager) {
        this.possessedVillager.isPossessed = false;
      }
      this.possessedVillager = villager;
      villager.isPossessed = true;
      villager.forcedGoal = null;
      villager.action = 'walk';
      villager.actionAge = 0;
      villager.actionTimer = 4.0;
      villager.flashTimer = 0;

      this.possessState = createPossessionState(villager.id ?? 0);
      this.possessState.stepAccum = 0;
      this.possessState.stepIndex = 0;
      this._possessActiveScenes = activeScenes || null;
      this._planNextPossessRoute(villager, state);

      const ps = this.possessState;
      if (ps.route.length >= 2) {
        const p0 = ps.route[0];
        const p1 = ps.route[1];
        const vx = villager.px ?? villager.rawX ?? villager.cx ?? p0.wx;
        const vz = villager.pz ?? villager.rawZ ?? villager.cz ?? p0.wz;
        villager.curOffX = Math.max(-0.45, Math.min(0.45, vx - p0.wx));
        villager.curOffZ = Math.max(-0.45, Math.min(0.45, vz - p0.wz));
        villager.rawX = p0.wx + villager.curOffX;
        villager.rawZ = p0.wz + villager.curOffZ;
        villager.px = villager.rawX;
        villager.pz = villager.rawZ;
        villager.py = this._samplePossessRoadY(state, p0, p1, 0);
        if (!Number.isFinite(villager.curYaw)) {
          villager.curYaw = Math.atan2(p1.wx - p0.wx, p1.wz - p0.wz);
        }
      } else if (ps.route.length === 1) {
        const p0 = ps.route[0];
        villager.py = this._samplePossessRoadY(state, p0, null, 0);
        if (!Number.isFinite(villager.curYaw)) {
          villager.curYaw = villager.phase || 0;
        }
      }

      this._syncPossessedPose(0);
      return true;
    },

    /**
     * 退出游客附身状态并清理第一人称位姿缓存与车厢前景状态
     */
    clearPossessedVillager() {
      this._restoreHiddenRideCar();
      this.cabinRig?.setVisible(false);
      if (this.possessedVillager) {
        this.possessedVillager.isPossessed = false;
      }
      this.possessedVillager = null;
      this.possessState = null;
      this._possessActiveScenes = null;
      this._possessedPose = null;
      this._smoothedRideYaw = null;
      this._lastRideCarPos = null;
      this._ridePoseCache = null;
    },

    /**
     * 获取当前被附身游客的第一人称眼位与行为姿态
     */
    getPossessedPose() {
      return this._possessedPose || null;
    },

    consumePossessInvalidReason() {
      const r = this._possessInvalidReason;
      this._possessInvalidReason = null;
      return r;
    },

    /**
     * 获取当前随车车厢前景场景（仅在乘车 + 车内视角且前景可见时返回 THREE.Scene）
     */
    getPossessedCabinScene() {
      if (
        this.cabinRig?.visible &&
        (this.cabinRig.opacity ?? 1) > 0.01 &&
        ((this.possessedVillager &&
          this.possessState?.phase === 'ride' &&
          (this.possessState.rideViewMode === 'cabin' || this._cabinTransitionActive)) ||
          this._cabinTransitionActive)
      ) {
        return this.cabinRig.scene;
      }
      return null;
    },

    /**
     * Walk-In / Walk-Out 过渡期交叉混合车厢内饰与外车壳透明度（零跳变、零白顶穿帮）
     */
    setCabinTransitionBlend(cabinAlpha, carAlpha, explicitTrain = null, explicitCarIdx = null) {
      const cabA = Math.max(0, Math.min(1, Number.isFinite(Number(cabinAlpha)) ? Number(cabinAlpha) : 0));
      const carA = Math.max(0, Math.min(1, Number.isFinite(Number(carAlpha)) ? Number(carAlpha) : 1));
      const inBlend = (cabA > 0.01 && cabA < 0.995) || (carA > 0.01 && carA < 0.995);

      const ps = this.possessState;
      const tr = explicitTrain || (ps?.rideTrainId !== null && ps?.rideTrainId !== undefined
        ? this.trains.find(t => t.id === ps.rideTrainId && t.active) || null
        : null);
      const carIdx = explicitCarIdx !== null && explicitCarIdx !== undefined
        ? explicitCarIdx
        : (ps ? ps.rideCarIdx : 0);
      const targetCar = tr && tr.cars?.length > 0
        ? tr.cars[Math.max(0, Math.min(tr.cars.length - 1, carIdx | 0))]
        : null;

      if (cabA > 0.01) {
        if (tr?.skin && this.cabinRig?._skinId !== tr.skin.id) {
          this.cabinRig.setSkin(tr.skin);
        }
        this.cabinRig?.setVisible(true);
        this.cabinRig?.setOpacity?.(cabA);
      } else {
        this.cabinRig?.setVisible(false);
      }

      if (targetCar && tr) {
        if (carA < 0.995) {
          this._setHiddenRideCar(tr, targetCar, carA);
        } else {
          this._restoreHiddenRideCar();
        }
      } else if (carA >= 0.995) {
        this._restoreHiddenRideCar();
      }
      this._cabinTransitionActive = inBlend;
    },

    /**
     * 切换附身乘车视角（车内 <-> 车外），并立即隐藏或恢复对应车厢网格
     */
    togglePossessedRideViewMode() {
      const ps = this.possessState;
      if (!this.possessedVillager || !ps || ps.phase !== 'ride') return null;
      this._cabinTransitionActive = false;
      ps.rideViewMode = toggleRideViewMode(ps.rideViewMode);
      const tr = this.trains.find(t => t.id === ps.rideTrainId && t.active) || null;
      if (ps.rideViewMode === 'cabin' && tr) {
        const carIdx = Math.max(0, Math.min(Math.max(0, tr.cars.length - 1), ps.rideCarIdx | 0));
        const targetCar = tr.cars[carIdx];
        if (targetCar) this._setHiddenRideCar(tr, targetCar, 0);
        this.cabinRig?.setSkin(tr.skin);
        this.cabinRig?.setOpacity?.(1);
        this.cabinRig?.setVisible(true);
        if (this._ridePoseCache?.carPos) {
          this.cabinRig?.updatePose(this._ridePoseCache.carPos, this._ridePoseCache.travelYaw, 0, 0, 0);
        }
      } else {
        this._restoreHiddenRideCar();
        this.cabinRig?.setVisible(false);
      }
      this._syncPossessedPose(0);
      return ps.rideViewMode;
    },

    /**
     * 循环切换乘车下车意图（auto -> next -> stay -> auto）
     */
    cyclePossessedAlightIntent() {
      const ps = this.possessState;
      if (!this.possessedVillager || !ps || ps.phase !== 'ride') return null;
      ps.alightIntent = cycleRideAlightIntent(ps.alightIntent);
      this._syncPossessedPose(0);
      return ps.alightIntent;
    },

    /**
     * 召唤距离指定目标格最近的一位非附身游客，沿邻接可步行道路走近并弹出开心表情
     */
    summonNearestVillagerToCell(gx, gz, state, emojis = null) {
      if (!state || !this.villagers || this.villagers.length === 0) return false;
      const targetTile = state.getTile?.(gx, gz);
      const { wx: stallWx, wz: stallWz } = gridToWorld(gx, gz);

      const adjRoads = [];
      for (const dir of DIRS) {
        const info = DIR_INFO[dir];
        const rx = gx + info.dx;
        const rz = gz + info.dz;
        const nb = state.getTile?.(rx, rz);
        if (
          isWalkableRoadTile(nb) &&
          (!targetTile || Math.abs(getRoadWalkLevel(nb) - targetTile.level) <= 1)
        ) {
          const w = gridToWorld(rx, rz);
          adjRoads.push({
            rx,
            rz,
            wx: w.wx,
            wz: w.wz,
            y: sampleRoadSurfaceY(nb, 0.5),
            hasTrack: Boolean(nb.trackMask),
          });
        }
      }
      if (adjRoads.length === 0) return false;

      let bestV = null;
      let bestScore = Infinity;
      for (const v of this.villagers) {
        if (!v || !v.inst || v.isPossessed) continue;
        const vx = v.px ?? v.rawX ?? v.cx ?? 0;
        const vz = v.pz ?? v.rawZ ?? v.cz ?? 0;
        const vy = v.py ?? v.baseY ?? 0;
        const targetY = adjRoads[0].y;
        const dyPen = Math.abs(vy - targetY) * 4;
        const dSq = (vx - stallWx) ** 2 + (vz - stallWz) ** 2 + dyPen * dyPen;
        if (dSq < bestScore) {
          bestScore = dSq;
          bestV = v;
        }
      }
      if (!bestV) return false;

      const vx = bestV.px ?? bestV.rawX ?? bestV.cx ?? 0;
      const vz = bestV.pz ?? bestV.rawZ ?? bestV.cz ?? 0;
      adjRoads.sort((a, b) => ((a.hasTrack ? 1 : 0) - (b.hasTrack ? 1 : 0)) || (((a.wx - vx) ** 2 + (a.wz - vz) ** 2) - ((b.wx - vx) ** 2 + (b.wz - vz) ** 2)));
      const roadTarget = adjRoads[0];

      const toStallDx = stallWx - roadTarget.wx;
      const toStallDz = stallWz - roadTarget.wz;
      const toStallLen = Math.max(0.001, Math.hypot(toStallDx, toStallDz));
      const goalWx = roadTarget.wx + (toStallDx / toStallLen) * 0.18;
      const goalWz = roadTarget.wz + (toStallDz / toStallLen) * 0.18;

      // 尝试沿可步行道路规划折返点，避开直线穿过建筑
      let waypoints = null;
      if (typeof state.inBounds === 'function') {
        let bestStart = null;
        let bestStartDist = Infinity;
        const startGx = Math.round(vx / TILE_SIZE + HALF_GRID);
        const startGz = Math.round(vz / TILE_SIZE + HALF_GRID);
        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            const cx = startGx + dx;
            const cz = startGz + dz;
            if (!state.inBounds(cx, cz)) continue;
            const t = state.getTile(cx, cz);
            if (isWalkableRoadTile(t)) {
              const cw = gridToWorld(cx, cz);
              const d2 = (cw.wx - vx) ** 2 + (cw.wz - vz) ** 2;
              if (d2 < bestStartDist) {
                bestStartDist = d2;
                bestStart = { x: cx, z: cz, tile: t };
              }
            }
          }
        }
        if (bestStart && !(bestStart.x === roadTarget.rx && bestStart.z === roadTarget.rz)) {
          const startKey = `${bestStart.x},${bestStart.z}`;
          const goalKey = `${roadTarget.rx},${roadTarget.rz}`;
          const visited = new Map([[startKey, null]]);
          const q = [bestStart];
          let found = false;
          let head = 0;
          while (head < q.length && head < 64) {
            const cur = q[head++];
            const ck = `${cur.x},${cur.z}`;
            if (ck === goalKey) {
              found = true;
              break;
            }
            for (const dir of DIRS) {
              const info = DIR_INFO[dir];
              const nx = cur.x + info.dx;
              const nz = cur.z + info.dz;
              if (!state.inBounds(nx, nz)) continue;
              const nk = `${nx},${nz}`;
              if (visited.has(nk)) continue;
              const nb = state.getTile(nx, nz);
              if (!canStepBetweenRoadTiles(cur.tile, nb)) continue;
              visited.set(nk, ck);
              q.push({ x: nx, z: nz, tile: nb });
            }
          }
          if (found) {
            const rev = [];
            let curK = goalKey;
            while (curK && curK !== startKey) {
              const [cx, cz] = curK.split(',').map(Number);
              const ct = state.getTile(cx, cz);
              const cw = gridToWorld(cx, cz);
              rev.push({
                wx: curK === goalKey ? goalWx : cw.wx,
                wz: curK === goalKey ? goalWz : cw.wz,
                y: sampleRoadSurfaceY(ct, 0.5),
              });
              curK = visited.get(curK);
            }
            rev.reverse();
            if (rev.length > 0) waypoints = rev;
          }
        }
      }

      bestV.forcedGoal = {
        gx: roadTarget.rx,
        gz: roadTarget.rz,
        stallGx: gx,
        stallGz: gz,
        wx: goalWx,
        wz: goalWz,
        lookX: stallWx,
        lookZ: stallWz,
        y: roadTarget.y,
        timer: 2.8,
        arrived: false,
        emoteShown: false,
        emojis: Array.isArray(emojis) && emojis.length > 0 ? emojis : null,
        waypoints,
        wpIdx: 0,
      };
      bestV.action = 'walk';
      bestV.actionAge = 0;
      bestV.actionTimer = 4.5;
      return true;
    },

    /**
     * 召唤距离指定夏日祭摊位最近的一位游客，沿着邻接道路走向摊位前并弹出开心表情
     */
    summonNearestFestivalVillagerToStall(gx, gz, state) {
      return this.summonNearestVillagerToCell(gx, gz, state, ['🍡', '🏮', '🍧']);
    },
  });
}
