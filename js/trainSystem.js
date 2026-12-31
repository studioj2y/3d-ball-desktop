import * as THREE from 'three';
import {
  LEVEL_H,
  WATER_Y,
} from './constants.js';
import {
  gridToWorld,
  worldToGrid,
  pickExitDir,
  BOTTLE_RADIUS,
} from './railGraph.js';
import { pickFootstepSurface } from './audioEngine.js';
import { applyWatercolorToon } from './meshMaterials.js';
import { onTwos, MOTION_EASE } from './motionAndQuality.js';
import { sampleRoadSurfaceY } from './sceneRules.js';
import {
  STATION_WAIT_TIMEOUT_SEC,
  buildVillagerWalkPath,
  pickVillagerProfile,
  computeVillagerLaneOffset,
  stepVillagerBehavior,
  shouldVillagerHoldUmbrella,
  shouldEmitSnowFootprint,
  resolveVillagerCollisions,
  shouldYieldAtCrossing,
  pickRideCarIndex,
  computeStopsToRide,
  findStationAlightRoadCell,
  evaluateStationStopAction,
  findNearbyTreesForWave,
  pickHornReactingVillagers,
  computeWeatherEcoMultipliers,
  evaluateSceneResonance,
} from './uxHelpers.js';
import { TrainCabinRig } from './trainCabinRig.js';
import {
  _TS_VILLAGER_THEMES,
  _TR_UMBRELLA_PALETTE,
  _trGetPhonePropGeo,
  _trGetDrinkPropGeo,
  _trGetUmbrellaPropGeo,
  _trGetSnowFootprintGeo,
  _trGetFlashTexture,
  _trGetVillagerShadowGeo,
  _trGetVillagerGeo,
  _trBuildRowboatMesh,
  _trBuildSeagullGeometries,
} from './trainModels.js';
import {
  _trWrapAngle,
  _trCountRailStations,
  TrainInstance,
} from './trainInstance.js';
import { installPossessionMethods } from './possessionController.js';

export { _TS_VILLAGER_THEMES } from './trainModels.js';
export { TrainInstance } from './trainInstance.js';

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
    this.villagers = [];
    this.villagerArchInsts = [];
    this.villagerShadowInst = null;
    this.villagerPhoneInst = null;
    this.villagerDrinkInst = null;
    this.villagerUmbrellaInst = null;
    this.villagerFootprintInst = null;
    this.snowFootprints = [];
    this._snowFootprintCursor = 0;
    this.villagerFlashSprites = [];
    this._lastGlobalEmoteTime = -10;
    this.seagulls = [];
    this.gullBodyInst = null;
    this.gullWingInst = null;
    this.boats = [];
    this.possessedVillager = null;
    this.possessState = null;
    this._possessActiveScenes = null;
    this._possessedPose = null;
    this._possessInvalidReason = null;
    this.cabinRig = new TrainCabinRig();
    this._hiddenRideCar = null;
    this._hiddenRideTrain = null;
    this._smoothedRideYaw = null;
    this._lastRideCarPos = null;
    this._ridePoseCache = null;
    this._critterMats = null;
    this._spotOriginTmp = new THREE.Vector3();
    this._spotTargetTmp = new THREE.Vector3();
    this._lastPassFestivalTime = -20;
    this._lastPassCapeTime = -20;

    // 场景级固定数量 SpotLight 池（2 列车头灯 + 2 灯塔光束，常驻 visible=true 仅调 intensity 与位姿）：
    // 保证 NUM_SPOT_LIGHTS 恒定为 4，彻底杜绝建造/拆除灯塔、增减列车或切换涂装触发全场景 5.7 秒着色器重编译！
    this.trainSpotPool = [];
    for (let i = 0; i < 2; i++) {
      const sl = new THREE.SpotLight('#ffe8a6', 0, 5.8, Math.PI * 0.25, 0.72, 1.6);
      sl.castShadow = false;
      sl.visible = true;
      this.scene.add(sl);
      this.scene.add(sl.target);
      this.trainSpotPool.push(sl);
    }
    this.lighthouseSpotPool = [];
    for (let i = 0; i < 2; i++) {
      const sl = new THREE.SpotLight('#ffe49e', 0, 12.0, Math.PI * 0.22, 0.72, 1.45);
      sl.castShadow = false;
      sl.visible = true;
      this.scene.add(sl);
      this.scene.add(sl.target);
      this.lighthouseSpotPool.push(sl);
    }
  }

  _getCritterMats() {
    if (!this._critterMats) {
      const markShared = m => {
        m.userData = { ...(m.userData || {}), sharedCritterMat: true };
        return m;
      };
      this._critterMats = {
        villager: markShared(applyWatercolorToon(new THREE.MeshLambertMaterial({ vertexColors: true }), { vibrant: true })),
        prop: markShared(new THREE.MeshLambertMaterial({
          vertexColors: true,
          emissive: '#334455',
          emissiveIntensity: 0.18,
        })),
        contactShadow: markShared(new THREE.MeshBasicMaterial({
          color: '#241a14',
          transparent: true,
          opacity: 0.24,
          depthWrite: false,
        })),
        umbrella: markShared(applyWatercolorToon(new THREE.MeshLambertMaterial({ vertexColors: true }), { vibrant: true })),
        footprint: markShared(new THREE.MeshBasicMaterial({
          color: '#7d97b2',
          transparent: true,
          opacity: 0.36,
          depthWrite: false,
        })),
        boat: markShared(applyWatercolorToon(new THREE.MeshLambertMaterial({ vertexColors: true }), { vibrant: true })),
        gull: markShared(applyWatercolorToon(new THREE.MeshLambertMaterial({ vertexColors: true }))),
      };
    }
    return this._critterMats;
  }

  dispose() {
    this._restoreHiddenRideCar();
    this.cabinRig?.dispose?.();
    if (this._critterMats) {
      for (const m of Object.values(this._critterMats)) {
        m?.dispose?.();
      }
      this._critterMats = null;
    }
    for (const sl of [...(this.trainSpotPool || []), ...(this.lighthouseSpotPool || [])]) {
      if (sl?.target?.parent) sl.target.parent.remove(sl.target);
      if (sl?.parent) sl.parent.remove(sl);
    }
    this.trainSpotPool = [];
    this.lighthouseSpotPool = [];
  }

  ensureTrainCount(state, count, skinId) {
    while (this.trains.length < count) {
      const tr = new TrainInstance(this.trains.length, skinId, this.scene);
      tr.placeOnTrack(state, this.trains.length * 10);
      this.trains.push(tr);
    }
    while (this.trains.length > count) {
      const rem = this.trains.pop();
      if (rem === this._hiddenRideTrain) {
        this._restoreHiddenRideCar();
      }
      rem.destroy();
    }
    if (this.activeTrainIdx >= this.trains.length) {
      this.activeTrainIdx = Math.max(0, this.trains.length - 1);
    }
  }

  setAllTrainsSkin(skinId, state = null) {
    const ps = this.possessState;
    const wasRiding = Boolean(this.possessedVillager && ps && ps.phase === 'ride');
    if (wasRiding) {
      this._restoreHiddenRideCar();
    }
    for (const tr of this.trains) {
      tr.setSkin(skinId);
      tr.syncCars(0, 0);
    }
    if (wasRiding) {
      const newTrain =
        this.trains.find(t => t.id === ps.rideTrainId && t.active) ||
        this.trains.find(t => t.active) ||
        this.trains[0] ||
        null;
      if (newTrain) {
        ps.rideTrainId = newTrain.id;
        ps.rideCarIdx = pickRideCarIndex(newTrain);
        this.cabinRig?.setSkin(newTrain.skin);
        this._syncRideState(this.possessedVillager, ps, newTrain, 0, true);
        this._syncPossessedPose(0);
      } else {
        this.cabinRig?.setVisible(false);
      }
    }
    void state;
  }

  setTrainSkin(skinId, state = null) {
    return this.setAllTrainsSkin(skinId, state);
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
   * 重建微缩生灵：Instanced 散步小居民（含祭典浴衣/参道行为标记）与海鸥 + 合并顶点色海上小船
   */
  rebuildCritters(state, sceneContext = null) {
    this.clearPossessedVillager();
    const disposedMats = new Set();
    this.crittersGroup.traverse(o => {
      if ((o.isMesh || o.isInstancedMesh) && o.geometry && !o.geometry.userData?.sharedCache) {
        o.geometry.dispose();
      }
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (m && !m.userData?.sharedCritterMat && !disposedMats.has(m)) {
            disposedMats.add(m);
            m.dispose?.();
          }
        }
      }
    });
    while (this.crittersGroup.children.length > 0) {
      this.crittersGroup.remove(this.crittersGroup.children[0]);
    }
    this.villagers = [];
    this.villagerArchInsts = [];
    this.villagerShadowInst = null;
    this.villagerPhoneInst = null;
    this.villagerDrinkInst = null;
    this.villagerUmbrellaInst = null;
    this.villagerFootprintInst = null;
    this.snowFootprints = [];
    this._snowFootprintCursor = 0;
    this.villagerFlashSprites = [];
    this.seagulls = [];
    this.gullBodyInst = null;
    this.gullWingInst = null;
    this.boats = [];

    // 1. 在道路两侧放置立体和风散步游客（含儿童比例、路边靠边行走与拍照/喝水/表情包行为）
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

    const cm = this._getCritterMats();
    const maxVillagers = roadCells.length > 0
      ? Math.min(24, Math.max(Math.min(6, roadCells.length * 2), Math.round(roadCells.length * 1.35)))
      : 0;
    if (maxVillagers > 0) {
      const sharedVillagerMat = cm.villager;
      const sharedPropMat = cm.prop;
      const contactShadowMat = cm.contactShadow;

      const buckets = Array.from({ length: _TS_VILLAGER_THEMES.length }, () => []);
      for (let i = 0; i < maxVillagers; i++) {
        const cell = roadCells[Math.floor((i * roadCells.length) / maxVillagers)];
        const path = buildVillagerWalkPath(state, cell.x, cell.z, 4);
        const { wx, wz } = gridToWorld(cell.x, cell.z);
        const baseY = cell.level * LEVEL_H + 0.015;
        const prof = pickVillagerProfile(i);
        const cellKey = `${cell.x},${cell.z}`;
        const inFestival = Boolean(sceneContext?.festivalRoads?.has(cellKey));
        const inSnowOnsen = Boolean(sceneContext?.snowOnsenRoads?.has(cellKey));
        const inSakuraApproach = Boolean(sceneContext?.sakuraApproachRoads?.has(cellKey));
        // 检测该路格是否临海，供黄昏面海看夕阳行为使用
        let hasSeaView = false;
        let seaYaw = 0;
        for (const [dx, dz] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) {
          const nb = state.getTile(cell.x + dx, cell.z + dz);
          if (!nb || nb.level === 0) {
            hasSeaView = true;
            seaYaw = Math.atan2(dx, dz);
            break;
          }
        }
        const archIdx = (inFestival || inSnowOnsen) ? (prof.isChild ? 7 : 5 + (i % 2)) : prof.archIdx;
        const desc = {
          id: i,
          archIdx,
          isChild: prof.isChild,
          inFestival,
          inSakuraApproach,
          hasSeaView,
          seaYaw,
          strideAccum: 0,
          footSide: i % 2 === 0 ? 1 : -1,
          lastFootX: wx,
          lastFootZ: wz,
          forcedGoal: null,
          scaleXZ: prof.scaleXZ,
          scaleY: prof.scaleY,
          shadowIdx: i,
          path,
          cx: wx,
          cz: wz,
          baseY,
          py: baseY,
          rawX: wx,
          rawZ: wz,
          px: wx,
          pz: wz,
          sepX: 0,
          sepZ: 0,
          phase: i * 1.7,
          speed: prof.speed,
          hopFreq: prof.hopFreq,
          hopAmp: prof.hopAmp,
          laneSign: i % 2 === 0 ? 1 : -1,
          laneMag: prof.laneMag,
          walkDist: i * 0.92 + (i % 3) * 0.37,
          curOffX: 0,
          curOffZ: 0,
          radius: 0.14,
          curYaw: null,
          action: 'walk',
          actionAge: 0,
          actionDur: prof.initialWalkTimer,
          actionTimer: prof.initialWalkTimer,
          lastAction: null,
          flashTimer: 0,
          flashDone: false,
          flash2Done: false,
          photoDoubleSnap: i % 3 === 0,
          emoteSent: false,
          walkEmoteCooldown: 4 + (i % 5) * 2.5,
          lookSide: i % 2 === 0 ? 1 : -1,
        };
        buckets[desc.archIdx].push(desc);
        this.villagers.push(desc);
      }

      for (let archIdx = 0; archIdx < buckets.length; archIdx++) {
        const bucket = buckets[archIdx];
        if (bucket.length === 0) continue;
        const geo = _trGetVillagerGeo(archIdx);
        if (!geo) continue;
        const inst = new THREE.InstancedMesh(geo, sharedVillagerMat, bucket.length);
        inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        inst.castShadow = false;
        inst.receiveShadow = false;
        inst.frustumCulled = false;
        // 保留默认 InstancedMesh.prototype.raycast，供互动与附身拾取游客
        // 预设覆盖全岛的包围球，避免首次射线检测缓存出生点小包围球导致游客走动后无法命中
        inst.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), BOTTLE_RADIUS + 4);
        inst.userData._villagerBucket = bucket;
        this.crittersGroup.add(inst);
        this.villagerArchInsts.push(inst);

        for (let bi = 0; bi < bucket.length; bi++) {
          const v = bucket[bi];
          v.inst = inst;
          v.instIdx = bi;
          this._dummy.position.set(v.cx, v.baseY, v.cz);
          this._dummy.rotation.set(0, v.phase, 0);
          this._dummy.scale.set(v.scaleXZ, v.scaleY, v.scaleXZ);
          this._dummy.updateMatrix();
          inst.setMatrixAt(bi, this._dummy.matrix);
        }
        inst.instanceMatrix.needsUpdate = true;
      }

      const shadowInst = new THREE.InstancedMesh(_trGetVillagerShadowGeo(), contactShadowMat, maxVillagers);
      shadowInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      shadowInst.castShadow = false;
      shadowInst.receiveShadow = false;
      shadowInst.frustumCulled = false;
      shadowInst.raycast = () => {};
      for (const v of this.villagers) {
        this._dummy.position.set(v.cx, v.baseY + 0.004, v.cz);
        this._dummy.rotation.set(0, 0, 0);
        this._dummy.scale.set(v.scaleXZ, 1, v.scaleXZ);
        this._dummy.updateMatrix();
        shadowInst.setMatrixAt(v.shadowIdx, this._dummy.matrix);
      }
      shadowInst.instanceMatrix.needsUpdate = true;
      this.crittersGroup.add(shadowInst);
      this.villagerShadowInst = shadowInst;

      const phoneGeo = _trGetPhonePropGeo();
      if (phoneGeo) {
        const phoneInst = new THREE.InstancedMesh(phoneGeo, sharedPropMat, maxVillagers);
        phoneInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        phoneInst.castShadow = false;
        phoneInst.receiveShadow = false;
        phoneInst.frustumCulled = false;
        phoneInst.raycast = () => {};
        this._dummy.position.set(0, -10, 0);
        this._dummy.scale.set(0, 0, 0);
        this._dummy.updateMatrix();
        for (let i = 0; i < maxVillagers; i++) phoneInst.setMatrixAt(i, this._dummy.matrix);
        phoneInst.instanceMatrix.needsUpdate = true;
        this.crittersGroup.add(phoneInst);
        this.villagerPhoneInst = phoneInst;
      }

      const drinkGeo = _trGetDrinkPropGeo();
      if (drinkGeo) {
        const drinkInst = new THREE.InstancedMesh(drinkGeo, sharedPropMat, maxVillagers);
        drinkInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        drinkInst.castShadow = false;
        drinkInst.receiveShadow = false;
        drinkInst.frustumCulled = false;
        drinkInst.raycast = () => {};
        this._dummy.position.set(0, -10, 0);
        this._dummy.scale.set(0, 0, 0);
        this._dummy.updateMatrix();
        for (let i = 0; i < maxVillagers; i++) drinkInst.setMatrixAt(i, this._dummy.matrix);
        drinkInst.instanceMatrix.needsUpdate = true;
        this.crittersGroup.add(drinkInst);
        this.villagerDrinkInst = drinkInst;
      }

      // 雨天淡彩和纸伞（单一 InstancedMesh，零阴影、零射线拦截）
      const umbrellaGeo = _trGetUmbrellaPropGeo();
      if (umbrellaGeo) {
        const umbrellaMat = cm.umbrella;
        const umbrellaInst = new THREE.InstancedMesh(umbrellaGeo, umbrellaMat, maxVillagers);
        umbrellaInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        umbrellaInst.castShadow = false;
        umbrellaInst.receiveShadow = false;
        umbrellaInst.frustumCulled = false;
        umbrellaInst.raycast = () => {};
        this._dummy.position.set(0, -10, 0);
        this._dummy.rotation.set(0, 0, 0);
        this._dummy.scale.set(0, 0, 0);
        this._dummy.updateMatrix();
        const tmpCol = new THREE.Color();
        for (let i = 0; i < maxVillagers; i++) {
          umbrellaInst.setMatrixAt(i, this._dummy.matrix);
          tmpCol.set(_TR_UMBRELLA_PALETTE[i % _TR_UMBRELLA_PALETTE.length]);
          umbrellaInst.setColorAt(i, tmpCol);
        }
        umbrellaInst.instanceMatrix.needsUpdate = true;
        if (umbrellaInst.instanceColor) umbrellaInst.instanceColor.needsUpdate = true;
        this.crittersGroup.add(umbrellaInst);
        this.villagerUmbrellaInst = umbrellaInst;
      }

      // 雪天淡青灰小脚印（96 槽位环形缓冲 InstancedMesh，不投阴影、不写深度、不拦截拾取）
      const fpGeo = _trGetSnowFootprintGeo();
      if (fpGeo) {
        const maxFp = 96;
        const fpMat = cm.footprint;
        const fpInst = new THREE.InstancedMesh(fpGeo, fpMat, maxFp);
        fpInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        fpInst.castShadow = false;
        fpInst.receiveShadow = false;
        fpInst.frustumCulled = false;
        fpInst.raycast = () => {};
        this._dummy.position.set(0, -10, 0);
        this._dummy.rotation.set(0, 0, 0);
        this._dummy.scale.set(0, 0, 0);
        this._dummy.updateMatrix();
        for (let i = 0; i < maxFp; i++) fpInst.setMatrixAt(i, this._dummy.matrix);
        fpInst.instanceMatrix.needsUpdate = true;
        this.crittersGroup.add(fpInst);
        this.villagerFootprintInst = fpInst;
        this.snowFootprints = Array.from({ length: maxFp }, () => ({
          x: 0,
          y: -10,
          z: 0,
          yaw: 0,
          age: 99,
          maxAge: 7.0,
        }));
        this._snowFootprintCursor = 0;
      }

      const flashTex = _trGetFlashTexture();
      if (flashTex) {
        for (let fi = 0; fi < 6; fi++) {
          const spMat = new THREE.SpriteMaterial({
            map: flashTex,
            color: '#fffef4',
            transparent: true,
            opacity: 0,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            depthTest: true,
          });
          const sp = new THREE.Sprite(spMat);
          sp.visible = false;
          sp.raycast = () => {};
          this.crittersGroup.add(sp);
          this.villagerFlashSprites.push(sp);
        }
      }
    }

    // 2. 在空白外海放 2 只细腻日系木船随浪摇晃（每艘合并为 1 个顶点色 Mesh）
    if (seaCells.length > 0) {
      const picks = [seaCells[2] || seaCells[0], seaCells[Math.floor(seaCells.length * 0.75)]].filter(Boolean);
      const sharedBoatMat = cm.boat;
      picks.slice(0, 2).forEach((sc, idx) => {
        const { wx, wz } = gridToWorld(sc.x, sc.z);
        const boatMesh = _trBuildRowboatMesh(sharedBoatMat);
        if (boatMesh) {
          boatMesh.position.set(wx, WATER_Y + 0.016, wz);
          boatMesh.rotation.y = idx * 1.4 + 0.5;
          boatMesh.castShadow = false;
          boatMesh.receiveShadow = false;
          boatMesh.raycast = () => {};
          this.crittersGroup.add(boatMesh);
          this.boats.push({ mesh: boatMesh, baseY: WATER_Y + 0.016, phase: idx * 2.1 });
        }
      });
    }

    // 3. 盘旋海鸥 3 只（流线顶点色躯干 + 折角翼共用 2 个 InstancedMesh）
    const gullMat = cm.gull;
    const { bodyGeo: gullBodyGeo, wingGeo: gullWingGeo } = _trBuildSeagullGeometries();
    this.gullBodyInst = new THREE.InstancedMesh(gullBodyGeo, gullMat, 3);
    this.gullWingInst = new THREE.InstancedMesh(gullWingGeo, gullMat, 6);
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

  /**
   * #20 Systems That Collide：列车鸣笛 / 进站声波触发全岛跨系统生态共振
   * （沿途樱花吹雪、屋顶猫跳起、海鸥振翅盘旋、海面涟漪、附近游客转身欢呼、夏日祭烟花/萤火/温泉汤雾）
   */
  triggerHornWave(train, state, dynamicRefs, time = 0, opts = {}) {
    const tr = train || this.getActiveTrain();
    const wx = tr?.headPos?.x ?? 0;
    const wz = tr?.headPos?.z ?? 0;
    const wy = tr?.headPos?.y ?? 0.55;
    const isStationArrival = Boolean(opts.isStationArrival);
    const treeRadius = isStationArrival ? 2.6 : 3.8;
    const trees = findNearbyTreesForWave(wx, wz, dynamicRefs?.trees || [], {
      radius: treeRadius,
      nowSec: time,
      cooldownSec: isStationArrival ? 1.5 : 0.45,
    });
    let sakuraHit = 0;
    for (const tree of trees) {
      tree.shakeTimer = Math.max(tree.shakeTimer || 0, 0.52);
      tree._lastWaveTime = time;
      if (tree.isSakura) {
        sakuraHit++;
        opts.onSakuraPetalBurst?.(tree.wx, tree.wy, tree.wz, isStationArrival ? 10 : 14);
      }
    }

    // 附近屋顶橘猫惊奇小跳
    let catsBounced = 0;
    const cats = dynamicRefs?.cats || [];
    const catRadSq = (isStationArrival ? 3.0 : 4.5) ** 2;
    for (const cat of cats) {
      const cp = gridToWorld(cat.gx, cat.gz);
      const dx = cp.wx - wx;
      const dz = cp.wz - wz;
      if (dx * dx + dz * dz <= catRadSq) {
        cat.bounceTimer = 0.35;
        catsBounced++;
      }
    }

    // 海鸥受汽笛鼓舞振翅高飞盘旋
    if (!isStationArrival) {
      for (const g of this.seagulls) {
        g.boostTimer = Math.max(g.boostTimer || 0, 2.6);
      }
    }

    // 若列车在海上栈桥或紧邻水面，汽笛震出一圈清透水波
    let nearSea = false;
    if (state && typeof state.getTile === 'function') {
      const gCell = worldToGrid(wx, wz);
      for (let dz = -1; dz <= 1 && !nearSea; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const t = state.getTile(gCell.gx + dx, gCell.gz + dz);
          if (t && t.level === 0) {
            nearSea = true;
            break;
          }
        }
      }
      if (nearSea && !isStationArrival) {
        opts.onWaterSplash?.(wx, wz, 0.048, 0.24);
      }
    }

    // 彩蛋场景共振（夏日祭烟花、星光海角萤火、温泉汤雾）
    const res = evaluateSceneResonance({
      wx,
      wz,
      timeMode: opts.timeMode || 'day',
      activeScenes: opts.activeScenes || this._possessActiveScenes || [],
      onsens: dynamicRefs?.onsens || [],
      radius: isStationArrival ? 3.2 : 4.2,
    });
    if (!isStationArrival && res.triggerFestivalFirework && res.festivalAnchor) {
      opts.onFestivalFirework?.(res.festivalAnchor.wx, res.festivalAnchor.wz);
    }
    if (!isStationArrival && res.triggerCapeFireflies && res.capeAnchor) {
      opts.onCapeFireflies?.(res.capeAnchor.wx, wy + 0.15, res.capeAnchor.wz);
    }
    for (const on of res.nearbyOnsens) {
      opts.onOnsenBurst?.(on.wx, on.wy, on.wz, isStationArrival ? 6 : 12);
    }

    // 附近游客转身欢呼跳跃 + 情境表情包
    const reactors = pickHornReactingVillagers(wx, wz, this.villagers, {
      radius: isStationArrival ? 2.8 : 4.0,
      maxCount: isStationArrival ? 3 : 4,
      excludeVillager: this.possessedVillager,
      context: {
        nearFestivalNight: res.triggerFestivalFirework,
        nearSakura: sakuraHit > 0,
        nearSea,
      },
    });
    for (const r of reactors) {
      r.villager._cheerTimer = isStationArrival ? 0.95 : 1.15;
      r.villager._cheerYaw = r.cheerYaw;
      opts.onVillagerEmote?.(
        r.villager.rawX ?? r.villager.px ?? wx,
        (r.villager.py ?? 0.5) + 0.26 * (r.villager.scaleY || 1),
        r.villager.rawZ ?? r.villager.pz ?? wz,
        r.emoji
      );
    }

    return {
      treesShaken: trees.length,
      sakuraHit,
      catsBounced,
      villagersCheered: reactors.length,
      resonance: res,
    };
  }

  update(dt, time, state, dynamicRefs, nightAmt, callbacks) {
    const envMood = callbacks?.envMood || {};
    const ecoMultipliers = computeWeatherEcoMultipliers(envMood);
    const trainCb = callbacks ? { ...callbacks, ecoMultipliers } : { ecoMultipliers };

    // 1. 更新所有电车 + 同步固定池化列车头灯聚光灯（最多 2 盏，零动态增删光源）
    for (const tr of this.trains) {
      tr.update(dt, state, this.speedMultiplier, nightAmt, trainCb);
    }

    // 1b. #20 Systems That Collide：电车行驶气流带动沿途樱花吹雪、海鸥盘旋与夜间场景轻共振
    const activeSceneList = callbacks?.activeScenes || this._possessActiveScenes || [];
    for (const tr of this.trains) {
      if (!tr || !tr.active || tr.phase !== 'inside' || tr.stopTimer > 0 || !tr.headPos) continue;
      const hx = tr.headPos.x;
      const hz = tr.headPos.z;
      const passTrees = findNearbyTreesForWave(hx, hz, dynamicRefs?.trees || [], {
        radius: 1.65,
        nowSec: time,
        cooldownSec: 2.6,
      });
      for (const tree of passTrees) {
        tree.shakeTimer = Math.max(tree.shakeTimer || 0, 0.45);
        tree._lastWaveTime = time;
        if (tree.isSakura) {
          callbacks?.onSakuraPetalBurst?.(tree.wx, tree.wy, tree.wz, 8);
        }
      }
      const curTile = state?.getTile?.(tr.gx, tr.gz);
      if (curTile && curTile.level === 0) {
        for (const g of this.seagulls) {
          if ((g.boostTimer || 0) < 0.2) g.boostTimer = 1.4;
        }
      }
      if (envMood.timeMode === 'sunset' || envMood.timeMode === 'night') {
        const res = evaluateSceneResonance({
          wx: hx,
          wz: hz,
          timeMode: envMood.timeMode,
          activeScenes: activeSceneList,
          onsens: [],
          radius: 2.8,
        });
        if (res.triggerFestivalFirework && res.festivalAnchor && time - this._lastPassFestivalTime >= 9.0) {
          this._lastPassFestivalTime = time;
          callbacks?.onFestivalFirework?.(res.festivalAnchor.wx, res.festivalAnchor.wz);
        }
        if (res.triggerCapeFireflies && res.capeAnchor && time - this._lastPassCapeTime >= 6.0) {
          this._lastPassCapeTime = time;
          callbacks?.onCapeFireflies?.(res.capeAnchor.wx, tr.headPos.y + 0.15, res.capeAnchor.wz);
        }
      }
    }
    let trainSpotUsed = 0;
    const trainLightGain = Math.max(0, Math.min(1, (nightAmt - 0.15) / 0.55));
    if (trainLightGain > 0.01) {
      for (const tr of this.trains) {
        if (trainSpotUsed >= this.trainSpotPool.length) break;
        if (!tr || !tr.active || tr.phase === 'wait' || !tr.cars || tr.cars.length === 0) continue;
        const leadCar = tr.cars.length > 1 ? (tr.cars[tr.leadIdx] || tr.cars[0]) : tr.cars[0];
        if (!leadCar?.group?.visible) continue;
        const zDir = tr.cars.length === 1 && tr.singleFrontEnd === 1 ? -1 : 1;
        leadCar.group.updateMatrixWorld(true);
        const sl = this.trainSpotPool[trainSpotUsed++];
        this._spotOriginTmp.set(0, 0.22, zDir * 0.38).applyMatrix4(leadCar.group.matrixWorld);
        this._spotTargetTmp.set(0, 0.05, zDir * 3.2).applyMatrix4(leadCar.group.matrixWorld);
        sl.position.copy(this._spotOriginTmp);
        sl.target.position.copy(this._spotTargetTmp);
        sl.target.updateMatrixWorld();
        const hsInt = trainLightGain * 3.8;
        sl.intensity = hsInt > 0.03 ? hsInt : 0;
      }
    }
    for (let i = trainSpotUsed; i < this.trainSpotPool.length; i++) {
      this.trainSpotPool[i].intensity = 0;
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

    // 3. 更新灯塔旋转体积光 + 同步固定池化灯塔聚光灯（最多 2 盏，彻底消除建造灯塔重编译卡顿）
    const lighthouses = dynamicRefs?.lighthouses || [];
    let lhSpotUsed = 0;
    for (let idx = 0; idx < lighthouses.length; idx++) {
      const lh = lighthouses[idx];
      lh.beamPivot.rotation.y = time * 0.75 + lh.phase;
      if (lh.beamMat?.uniforms?.uOpacity) {
        lh.beamMat.uniforms.uOpacity.value = 0.015 + nightAmt * 0.24;
      }
      if (lhSpotUsed < this.lighthouseSpotPool.length && nightAmt > 0.05) {
        const sl = this.lighthouseSpotPool[lhSpotUsed++];
        lh.beamPivot.updateMatrixWorld(true);
        this._spotOriginTmp.set(0, 0, 0).applyMatrix4(lh.beamPivot.matrixWorld);
        this._spotTargetTmp.set(0, -0.55, 3.6).applyMatrix4(lh.beamPivot.matrixWorld);
        sl.position.copy(this._spotOriginTmp);
        sl.target.position.copy(this._spotTargetTmp);
        sl.target.updateMatrixWorld();
        const sInt = 0.25 + nightAmt * 8.2;
        sl.intensity = sInt > 0.03 ? sInt : 0;
      }
    }
    for (let i = lhSpotUsed; i < this.lighthouseSpotPool.length; i++) {
      this.lighthouseSpotPool[i].intensity = 0;
    }

    // 4. 更新温泉热气粒子触发（雨雪/冬季自动加浓加密，营造冷暖反差汤雾感）
    const onsens = dynamicRefs?.onsens || [];
    for (const on of onsens) {
      on.timer += dt;
      if (on.timer >= ecoMultipliers.onsenInterval) {
        on.timer = 0;
        if (callbacks?.onOnsenSteam) {
          callbacks.onOnsenSteam(on.wx, on.wy, on.wz, ecoMultipliers.onsenSteamScale);
        }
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

    // 6. 居民沿路边散步、二维碰撞避让、停留拍照/喝水/表情包气泡 与海面小船统一 60fps 丝滑插值
    if (this.villagers.length > 0 && this.villagerShadowInst) {
      const stepDt = Math.max(0.016, dt);
      const yawLerp = Math.min(1, stepDt * 10);
      const laneLerp = Math.min(1, stepDt * 5.5);
      const envMood = callbacks?.envMood || {};
      let flashUsed = 0;

      if (callbacks?.activeScenes !== undefined) {
        this._possessActiveScenes = callbacks.activeScenes;
      }

      for (const v of this.villagers) {
        if (!v.inst) continue;

        const firstFrame = v.curYaw === null;
        let beh = null;
        let targetYaw = v.curYaw || 0;
        let pitchX = 0;
        let waddleZ = 0;
        let hop = 0;
        let sip = 0;

        if (v === this.possessedVillager && this.possessState) {
          const ps = this.possessState;
          switch (ps.phase) {
            case 'waitStation': {
              ps.stationWaitElapsed += dt;
              ps.yieldAtCrossing = false;
              v.action = 'wait';
              v.actionAge += dt;

              if (ps.stationRoadCell && Number.isFinite(ps.stationRoadCell.x) && Number.isFinite(ps.stationRoadCell.z)) {
                const rTile = state?.getTile?.(ps.stationRoadCell.x, ps.stationRoadCell.z);
                const rw = gridToWorld(ps.stationRoadCell.x, ps.stationRoadCell.z);
                v.rawX = rw.wx;
                v.rawZ = rw.wz;
                v.py = rTile ? sampleRoadSurfaceY(rTile, 0.5) : (v.py ?? v.baseY ?? 0.565);
              }
              if (ps.stationCell && Number.isFinite(ps.stationCell.x) && Number.isFinite(ps.stationCell.z)) {
                const stW = gridToWorld(ps.stationCell.x, ps.stationCell.z);
                const ldx = stW.wx - (v.rawX ?? 0);
                const ldz = stW.wz - (v.rawZ ?? 0);
                if (Math.hypot(ldx, ldz) > 0.05) {
                  targetYaw = Math.atan2(ldx, ldz);
                }
              }

              const boardedTrain = this.trains.find(t => {
                if (!t || !t.active || t.phase !== 'inside' || t.stopTimer <= 0) return false;
                if (!ps.stationCell) return false;
                const sc = t.stoppedStationCell;
                if (sc && sc.x === ps.stationCell.x && sc.z === ps.stationCell.z) return true;
                return Math.abs(t.gx - ps.stationCell.x) + Math.abs(t.gz - ps.stationCell.z) === 1;
              });

              if (boardedTrain) {
                ps.phase = 'ride';
                ps.stepAccum = 0;
                ps.rideTrainId = boardedTrain.id;
                ps.rideCarIdx = pickRideCarIndex(boardedTrain);
                ps.rideViewMode = 'cabin';
                ps.alightIntent = 'auto';
                ps.stopsRemaining = computeStopsToRide(_trCountRailStations(state));
                ps.boardedStopSeq = boardedTrain.stationStopSeq;
                ps.lastStopSeqSeen = boardedTrain.stationStopSeq;
                ps.stationWaitElapsed = 0;
                ps._warnedNoRoadStopSeq = -1;
                v.action = 'ride';
                v.actionAge = 0;
                this.cabinRig?.setSkin(boardedTrain.skin);
                this._syncRideState(v, ps, boardedTrain, 0, true);
                targetYaw = v.curYaw;
                callbacks?.onBoardTrain?.(boardedTrain);
              } else {
                const hasActiveTrain = this.trains.some(t => t.active);
                if (ps.stationWaitElapsed >= STATION_WAIT_TIMEOUT_SEC || !hasActiveTrain) {
                  const timedOut = ps.stationWaitElapsed >= STATION_WAIT_TIMEOUT_SEC;
                  if (ps.stationRoadCell) {
                    this._pushRecentPoi(ps, `station:${ps.stationRoadCell.x},${ps.stationRoadCell.z}`);
                  } else if (ps.routePoi?.key) {
                    this._pushRecentPoi(ps, ps.routePoi.key);
                  }
                  ps.stationCell = null;
                  ps.stationRoadCell = null;
                  ps.stationWaitElapsed = 0;
                  ps.phase = 'walk';
                  ps.waitTimer = 0;
                  v.action = 'walk';
                  v.actionAge = 0;
                  this._planNextPossessRoute(v, state);
                  if (timedOut) {
                    callbacks?.onStationWaitTimeout?.();
                  }
                }
              }
              break;
            }
            case 'ride': {
              ps.yieldAtCrossing = false;
              v.action = 'ride';
              v.actionAge += dt;
              const tr = this.trains.find(t => t.id === ps.rideTrainId && t.active) || null;
              if (!tr) {
                this._restoreHiddenRideCar();
                this.cabinRig?.setVisible(false);
                ps.rideTrainId = null;
                ps.rideCarIdx = 0;
                ps.alightFrom = null;
                ps.alightTo = null;
                this._smoothedRideYaw = null;
                this._lastRideCarPos = null;
                this._ridePoseCache = null;

                const dropCell = this._findWalkableCellNear(state, v.px ?? v.rawX ?? 0, v.pz ?? v.rawZ ?? 0);
                if (dropCell) {
                  const dtile = state.getTile(dropCell.gx, dropCell.gz);
                  const dw = gridToWorld(dropCell.gx, dropCell.gz);
                  v.rawX = dw.wx;
                  v.rawZ = dw.wz;
                  v.px = dw.wx;
                  v.pz = dw.wz;
                  v.py = sampleRoadSurfaceY(dtile, 0.5);
                  v.curOffX = 0;
                  v.curOffZ = 0;
                  ps.phase = 'walk';
                  ps.waitTimer = 0;
                  v.action = 'walk';
                  v.actionAge = 0;
                  this._planNextPossessRoute(v, state);
                  callbacks?.onRideTrainLost?.(true);
                } else {
                  ps._poseInvalid = true;
                  this._possessInvalidReason = '列车变动，已回到俯瞰视角';
                  this._possessedPose = null;
                  callbacks?.onRideTrainLost?.(false);
                }
                break;
              }

              const rideCache = this._syncRideState(v, ps, tr, stepDt, false);
              targetYaw = v.curYaw;

              if (tr.phase === 'inside' && tr.stopTimer > 0 && tr.stoppedStationCell) {
                const alightRoad = findStationAlightRoadCell(state, tr.stoppedStationCell);
                const res = evaluateStationStopAction(ps, tr.stationStopSeq, Boolean(alightRoad));
                ps.stopsRemaining = res.nextStopsRemaining;
                ps.lastStopSeqSeen = res.nextLastStopSeqSeen;

                if (
                  ps.alightIntent === 'next' &&
                  !alightRoad &&
                  tr.stationStopSeq !== ps.boardedStopSeq &&
                  ps._warnedNoRoadStopSeq !== tr.stationStopSeq
                ) {
                  ps._warnedNoRoadStopSeq = tr.stationStopSeq;
                  callbacks?.onAlightSkippedNoRoad?.();
                }

                if (res.shouldAlight && alightRoad && rideCache?.carPos) {
                  this._restoreHiddenRideCar();
                  this.cabinRig?.setVisible(false);
                  const scaleY = Number.isFinite(v.scaleY) ? v.scaleY : 0.84;
                  const eyeOffset = 0.195 * scaleY;
                  const stW = gridToWorld(tr.stoppedStationCell.x, tr.stoppedStationCell.z);
                  const adx = alightRoad.wx - stW.wx;
                  const adz = alightRoad.wz - stW.wz;
                  const faceAwayYaw = Math.hypot(adx, adz) > 1e-4
                    ? Math.atan2(adx, adz)
                    : rideCache.travelYaw;

                  ps.phase = 'alight';
                  ps.alightElapsed = 0;
                  ps.alightFrom = {
                    x: rideCache.carPos.x,
                    y: rideCache.carPos.y + 0.275,
                    z: rideCache.carPos.z,
                    yaw: rideCache.travelYaw,
                  };
                  ps.alightTo = {
                    x: alightRoad.wx,
                    y: alightRoad.y + eyeOffset,
                    z: alightRoad.wz,
                    yaw: faceAwayYaw,
                    roadCell: alightRoad,
                    stationCell: { x: tr.stoppedStationCell.x, z: tr.stoppedStationCell.z },
                  };
                  v.action = 'alight';
                  v.actionAge = 0;
                  v.rawX = ps.alightFrom.x;
                  v.rawZ = ps.alightFrom.z;
                  v.px = ps.alightFrom.x;
                  v.pz = ps.alightFrom.z;
                  v.py = ps.alightFrom.y - eyeOffset;
                  v.curYaw = ps.alightFrom.yaw;
                  targetYaw = ps.alightFrom.yaw;
                  callbacks?.onAlightTrain?.(tr);
                }
              }
              break;
            }
            case 'alight': {
              ps.yieldAtCrossing = false;
              v.action = 'alight';
              v.actionAge += dt;
              ps.alightElapsed += dt;
              const from = ps.alightFrom;
              const to = ps.alightTo;
              const scaleY = Number.isFinite(v.scaleY) ? v.scaleY : 0.84;
              const eyeOffset = 0.195 * scaleY;

              if (!from || !to || ps.alightElapsed >= 0.6) {
                const rc = to?.roadCell;
                if (rc) {
                  v.rawX = rc.wx;
                  v.rawZ = rc.wz;
                  v.px = rc.wx;
                  v.pz = rc.wz;
                  v.py = rc.y;
                  v.curOffX = 0;
                  v.curOffZ = 0;
                  v.curYaw = Number.isFinite(to.yaw) ? to.yaw : (v.curYaw || 0);
                  targetYaw = v.curYaw;
                  this._pushRecentPoi(ps, `station:${rc.x},${rc.z}`);
                }
                ps.stationCell = null;
                ps.stationRoadCell = null;
                ps.stationWaitElapsed = 0;
                ps.rideTrainId = null;
                ps.rideCarIdx = 0;
                ps.rideViewMode = 'cabin';
                ps.alightIntent = 'auto';
                ps.stopsRemaining = 0;
                ps.boardedStopSeq = -1;
                ps.lastStopSeqSeen = -1;
                ps.alightElapsed = 0;
                ps.alightFrom = null;
                ps.alightTo = null;
                this._smoothedRideYaw = null;
                this._lastRideCarPos = null;
                this._ridePoseCache = null;
                ps.phase = 'walk';
                ps.waitTimer = 0;
                v.action = 'walk';
                v.actionAge = 0;
                this._planNextPossessRoute(v, state);
              } else {
                const rawT = Math.max(0, Math.min(1, ps.alightElapsed / 0.6));
                const s = rawT * rawT * (3 - 2 * rawT);
                const eyeX = from.x + (to.x - from.x) * s;
                const eyeY = from.y + (to.y - from.y) * s;
                const eyeZ = from.z + (to.z - from.z) * s;
                const dYaw = _trWrapAngle(to.yaw - from.yaw);
                const curYaw = _trWrapAngle(from.yaw + dYaw * s);
                v.rawX = eyeX;
                v.rawZ = eyeZ;
                v.px = eyeX;
                v.pz = eyeZ;
                v.py = eyeY - eyeOffset;
                v.curYaw = curYaw;
                targetYaw = curYaw;
              }
              break;
            }
            case 'walk':
            default: {
              if (ps.waitTimer > 0) {
                ps.waitTimer = Math.max(0, ps.waitTimer - dt);
                v.actionAge += dt;
                ps.yieldAtCrossing = false;
                const lastNode = ps.route[ps.route.length - 1];
                if (lastNode) {
                  const { ox, oz } = computeVillagerLaneOffset(
                    Math.sin(v.curYaw || 0),
                    Math.cos(v.curYaw || 0),
                    v.laneSign,
                    lastNode.isTaiko ? 0 : v.laneMag * 0.55,
                    time,
                    v.phase
                  );
                  v.curOffX += (ox - (v.curOffX || 0)) * laneLerp;
                  v.curOffZ += (oz - (v.curOffZ || 0)) * laneLerp;
                  v.rawX = lastNode.wx + v.curOffX;
                  v.rawZ = lastNode.wz + v.curOffZ;
                  v.py = this._samplePossessRoadY(state, lastNode, null, 0);
                }
                if (ps.routePoi && Number.isFinite(ps.routePoi.lookX) && Number.isFinite(ps.routePoi.lookZ)) {
                  const lookW = gridToWorld(ps.routePoi.lookX, ps.routePoi.lookZ);
                  const ldx = lookW.wx - (v.rawX ?? 0);
                  const ldz = lookW.wz - (v.rawZ ?? 0);
                  if (Math.hypot(ldx, ldz) > 0.05) {
                    const baseLookYaw = Math.atan2(ldx, ldz);
                    targetYaw = v.action === 'photo'
                      ? baseLookYaw
                      : baseLookYaw + Math.sin(v.actionAge * 1.6) * 0.16;
                  }
                }
                if (v.action === 'emote') {
                  hop = Math.abs(Math.sin(v.actionAge * (v.isChild ? 7.5 : 4.2))) * 0.008;
                }
                if (ps.waitTimer <= 0) {
                  v.action = 'walk';
                  v.actionAge = 0;
                  ps.route = [];
                  ps.routePoi = null;
                  ps.routeIdx = 0;
                  ps.segFrac = 0;
                }
              } else {
                if (!Array.isArray(ps.route) || ps.route.length < 2 || ps.routeIdx >= ps.route.length - 1) {
                  this._planNextPossessRoute(v, state);
                }

                if (ps.route.length >= 2 && ps.routeIdx < ps.route.length - 1) {
                  v.action = 'walk';
                  let curNode = ps.route[ps.routeIdx];
                  let nextNode = ps.route[ps.routeIdx + 1];
                  const yielding = shouldYieldAtCrossing(nextNode, dynamicRefs.crossings, 0.15) && ps.segFrac < 0.52;
                  if (yielding) {
                    ps.yieldAtCrossing = true;
                    const dx = nextNode.wx - curNode.wx;
                    const dz = nextNode.wz - curNode.wz;
                    if (Math.hypot(dx, dz) > 1e-4) targetYaw = Math.atan2(dx, dz);
                  } else {
                    ps.yieldAtCrossing = false;
                    const segLen = Math.max(0.25, Math.hypot(nextNode.wx - curNode.wx, nextNode.wz - curNode.wz));
                    const walkSpeed = (v.speed || 0.36) * 1.15;
                    ps.segFrac += (walkSpeed / segLen) * dt;
                    while (ps.segFrac >= 1 && ps.routeIdx < ps.route.length - 1) {
                      ps.segFrac -= 1;
                      ps.routeIdx++;
                      if (ps.routeIdx < ps.route.length - 1) {
                        const upNext = ps.route[ps.routeIdx + 1];
                        if (shouldYieldAtCrossing(upNext, dynamicRefs.crossings, 0.15)) {
                          ps.segFrac = 0;
                          ps.yieldAtCrossing = true;
                          break;
                        }
                      }
                    }

                    if (ps.routeIdx >= ps.route.length - 1) {
                      const arrNode = ps.route[ps.route.length - 1];
                      ps.routeIdx = ps.route.length - 1;
                      ps.segFrac = 0;
                      ps.yieldAtCrossing = false;
                      const poiKind = ps.routePoi?.kind || null;
                      if (poiKind === 'station' && this.trains.some(t => t.active)) {
                        ps.phase = 'waitStation';
                        ps.stepAccum = 0;
                        ps.waitTimer = 0;
                        ps.stationCell = { x: ps.routePoi.lookX, z: ps.routePoi.lookZ };
                        ps.stationRoadCell = { x: ps.routePoi.x, z: ps.routePoi.z };
                        ps.stationWaitElapsed = 0;
                        v.action = 'wait';
                        v.actionAge = 0;
                        v.rawX = arrNode.wx;
                        v.rawZ = arrNode.wz;
                        v.py = this._samplePossessRoadY(state, arrNode, null, 0);
                        if (Number.isFinite(ps.stationCell.x) && Number.isFinite(ps.stationCell.z)) {
                          const stW = gridToWorld(ps.stationCell.x, ps.stationCell.z);
                          const ldx = stW.wx - v.rawX;
                          const ldz = stW.wz - v.rawZ;
                          if (Math.hypot(ldx, ldz) > 0.05) {
                            targetYaw = Math.atan2(ldx, ldz);
                          }
                        }
                      } else {
                        ps.waitTimer = 3.0 + Math.random() * 2.0;
                        ps.stepAccum = 0;
                        let arrAction = 'emote';
                        if (
                          poiKind === 'shrine' ||
                          poiKind === 'sakura_approach' ||
                          poiKind === 'coast' ||
                          poiKind === 'lighthouse' ||
                          poiKind === 'starlight_cape'
                        ) {
                          arrAction = 'photo';
                        } else if (poiKind === 'stall' || poiKind === 'harbor_market' || poiKind === 'snow_onsen') {
                          arrAction = v.lastAction === 'photo' ? 'drink' : 'photo';
                        } else {
                          arrAction = v.lastAction === 'drink' ? 'emote' : 'drink';
                        }
                        v.action = arrAction;
                        v.lastAction = arrAction;
                        v.actionAge = 0;
                        v.actionDur = ps.waitTimer;
                        v.actionTimer = ps.waitTimer;
                        v.rawX = arrNode.wx + (v.curOffX || 0);
                        v.rawZ = arrNode.wz + (v.curOffZ || 0);
                        v.py = this._samplePossessRoadY(state, arrNode, null, 0);
                        if (ps.routePoi && Number.isFinite(ps.routePoi.lookX) && Number.isFinite(ps.routePoi.lookZ)) {
                          const lookW = gridToWorld(ps.routePoi.lookX, ps.routePoi.lookZ);
                          const ldx = lookW.wx - v.rawX;
                          const ldz = lookW.wz - v.rawZ;
                          if (Math.hypot(ldx, ldz) > 0.05) {
                            targetYaw = Math.atan2(ldx, ldz);
                          }
                        }
                      }
                    } else {
                      curNode = ps.route[ps.routeIdx];
                      nextNode = ps.route[ps.routeIdx + 1];
                      const f = Math.max(0, Math.min(1, ps.segFrac));
                      const bx = curNode.wx + (nextNode.wx - curNode.wx) * f;
                      const bz = curNode.wz + (nextNode.wz - curNode.wz) * f;
                      const tx = nextNode.wx - curNode.wx;
                      const tz = nextNode.wz - curNode.wz;
                      const onBridge = Boolean(curNode.isTaiko || nextNode.isTaiko);
                      const { ox, oz } = computeVillagerLaneOffset(
                        tx,
                        tz,
                        v.laneSign,
                        onBridge ? 0 : v.laneMag * 0.55,
                        time,
                        v.phase
                      );
                      v.curOffX += (ox - (v.curOffX || 0)) * laneLerp;
                      v.curOffZ += (oz - (v.curOffZ || 0)) * laneLerp;
                      v.rawX = bx + v.curOffX;
                      v.rawZ = bz + v.curOffZ;
                      v.py = this._samplePossessRoadY(state, curNode, nextNode, f);
                      if (Math.hypot(tx, tz) > 1e-4) {
                        targetYaw = Math.atan2(tx, tz);
                      }
                      if (!ps.yieldAtCrossing) {
                        const walkPhase = time * v.hopFreq + v.phase;
                        hop = Math.abs(Math.sin(walkPhase)) * v.hopAmp;
                        waddleZ = Math.sin(walkPhase) * 0.055;
                        if (ps.phase === 'walk' && v.action === 'walk') {
                          ps.stepAccum = (ps.stepAccum || 0) + walkSpeed * dt;
                          while (ps.stepAccum >= 0.42) {
                            ps.stepAccum -= 0.42;
                            const g = worldToGrid(v.rawX, v.rawZ);
                            const tile = state?.inBounds?.(g.gx, g.gz)
                              ? state.getTile(g.gx, g.gz)
                              : (curNode ? state?.getTile?.(curNode.x, curNode.z) : null);
                            const surface = pickFootstepSurface(tile);
                            const foot = (ps.stepIndex || 0) & 1;
                            const seed = (ps.stepIndex || 0) + 1;
                            ps.stepIndex = seed;
                            callbacks?.onPossessFootstep?.(surface, foot, seed);
                          }
                        }
                      }
                    }
                  }
                } else {
                  ps.waitTimer = 3.2;
                  v.action = v.lastAction === 'photo' ? 'emote' : 'photo';
                  v.lastAction = v.action;
                  v.actionAge = 0;
                  const standNode = ps.route[0];
                  if (standNode) {
                    v.rawX = standNode.wx;
                    v.rawZ = standNode.wz;
                    v.py = this._samplePossessRoadY(state, standNode, null, 0);
                  }
                }
              }
              break;
            }
          }
        } else if (v.forcedGoal) {
          const fg = v.forcedGoal;
          const curX = v.rawX ?? v.cx ?? 0;
          const curZ = v.rawZ ?? v.cz ?? 0;
          const curY = v.py ?? v.baseY ?? fg.y;

          if (!fg.arrived) {
            const hasWp = Array.isArray(fg.waypoints) && fg.wpIdx < fg.waypoints.length;
            const wp = hasWp ? fg.waypoints[fg.wpIdx] : null;
            const tgtX = wp ? wp.wx : fg.wx;
            const tgtZ = wp ? wp.wz : fg.wz;
            const tgtY = wp ? wp.y : fg.y;
            const dx = tgtX - curX;
            const dz = tgtZ - curZ;
            const dist = Math.hypot(dx, dz);
            const spd = Math.max(0.55, (v.speed || 0.36) * 1.65);

            if (dist <= spd * stepDt + 0.04) {
              if (hasWp && fg.wpIdx < fg.waypoints.length - 1) {
                fg.wpIdx++;
                v.rawX = tgtX;
                v.rawZ = tgtZ;
                v.py = tgtY;
                targetYaw = Math.atan2(dx || 0.001, dz || 0.001);
              } else {
                v.rawX = fg.wx;
                v.rawZ = fg.wz;
                v.py = fg.y;
                fg.arrived = true;
                v.action = 'emote';
                v.actionAge = 0;
                v.actionDur = fg.timer;
                v.actionTimer = fg.timer;
                v.emoteSent = true;
                targetYaw = Math.atan2(fg.lookX - v.rawX, fg.lookZ - v.rawZ);
              }
            } else {
              const frac = (spd * stepDt) / dist;
              v.rawX = curX + dx * frac;
              v.rawZ = curZ + dz * frac;
              v.py = curY + (tgtY - curY) * Math.min(1, stepDt * 8);
              targetYaw = Math.atan2(dx, dz);
              const walkPhase = time * v.hopFreq + v.phase;
              hop = Math.abs(Math.sin(walkPhase)) * v.hopAmp;
              waddleZ = Math.sin(walkPhase) * 0.055;
            }
          } else {
            v.rawX = fg.wx;
            v.rawZ = fg.wz;
            v.py = fg.y;
            v.action = 'emote';
            v.actionAge += stepDt;
            fg.timer -= stepDt;
            targetYaw = Math.atan2(fg.lookX - v.rawX, fg.lookZ - v.rawZ) + Math.sin(v.actionAge * 3.2) * 0.25;
            hop = v.isChild
              ? Math.abs(Math.sin(v.actionAge * 9.0)) * 0.024
              : Math.abs(Math.sin(v.actionAge * 5.0)) * 0.010;
            waddleZ = Math.sin(v.actionAge * 5.0) * 0.045;

            if (!fg.emoteShown) {
              fg.emoteShown = true;
              const stallEmojis = Array.isArray(fg.emojis) && fg.emojis.length > 0 ? fg.emojis : ['🍡', '🏮', '🍧'];
              const pickEmoji = stallEmojis[((fg.stallGx * 37 + fg.stallGz * 73) % stallEmojis.length + stallEmojis.length) % stallEmojis.length];
              beh = { flashTriggered: false, emoteEmoji: pickEmoji };
              if (callbacks?.onVillagerEmote) {
                this._lastGlobalEmoteTime = time;
                callbacks.onVillagerEmote(v.rawX, v.py + 0.24 * v.scaleY, v.rawZ, pickEmoji);
                beh = null;
              }
            }

            if (fg.timer <= 0) {
              v.path = buildVillagerWalkPath(state, fg.gx, fg.gz, 4);
              if (v.path && v.path.length >= 2) {
                v.cx = v.path[0].wx;
                v.cz = v.path[0].wz;
                v.curOffX = fg.wx - v.cx;
                v.curOffZ = fg.wz - v.cz;
              } else {
                v.cx = fg.wx;
                v.cz = fg.wz;
              }
              v.baseY = fg.y;
              v.walkDist = 0;
              v.forcedGoal = null;
              v.action = 'walk';
              v.actionAge = 0;
              v.actionTimer = 3.5;
            }
          }
        } else {
          const prevAction = v.action;
          beh = stepVillagerBehavior(v, dt, time, envMood);
          if (v.inSakuraApproach && prevAction === 'walk' && v.action === 'drink' && Math.random() < 0.65) {
            v.action = Math.random() < 0.68 ? 'photo' : 'emote';
          } else if (v.inFestival && prevAction === 'walk' && v.action === 'drink' && Math.random() < 0.45) {
            v.action = 'emote';
          }
          if (v.inFestival && beh?.emoteEmoji && (v.action === 'emote' || v.action === 'drink') && Math.random() < 0.5) {
            const stallEmojis = ['🍡', '🏮', '🍧'];
            beh.emoteEmoji = stallEmojis[Math.floor(Math.random() * stallEmojis.length)];
          }

          let bx = v.cx;
          let py = v.baseY;
          let bz = v.cz;
          let tx = Math.cos(v.phase);
          let tz = Math.sin(v.phase);

          if (v.path && v.path.length >= 2) {
            const segMax = v.path.length - 1;
            const totalDist = ((v.walkDist % (segMax * 2)) + segMax * 2) % (segMax * 2);
            const forward = totalDist <= segMax;
            const u = forward ? totalDist : segMax * 2 - totalDist;
            const segIdx = Math.min(segMax - 1, Math.floor(u));
            const frac = u - segIdx;
            const pA = v.path[segIdx];
            const pB = v.path[segIdx + 1];
            bx = pA.wx + (pB.wx - pA.wx) * frac;
            py = pA.y + (pB.y - pA.y) * frac;
            bz = pA.wz + (pB.wz - pA.wz) * frac;
            tx = forward ? (pB.wx - pA.wx) : (pA.wx - pB.wx);
            tz = forward ? (pB.wz - pA.wz) : (pA.wz - pB.wz);
          } else {
            const a = v.walkDist * 2.2 + v.phase;
            const anchorX = v.cx + v.laneSign * 0.14;
            const anchorZ = v.cz + (v.phase % 2 > 1 ? 0.12 : -0.12);
            bx = anchorX + Math.cos(a) * v.radius;
            bz = anchorZ + Math.sin(a) * v.radius;
            tx = -Math.sin(a);
            tz = Math.cos(a);
          }

          const { ox, oz } = computeVillagerLaneOffset(tx, tz, v.laneSign, v.laneMag, time, v.phase);
          if (firstFrame) {
            v.curOffX = ox;
            v.curOffZ = oz;
          } else {
            v.curOffX += (ox - v.curOffX) * laneLerp;
            v.curOffZ += (oz - v.curOffZ) * laneLerp;
          }
          v.rawX = bx + v.curOffX;
          v.rawZ = bz + v.curOffZ;
          v.py = py;

          const baseYaw = Math.atan2(tx, tz);
          targetYaw = baseYaw;

          if (v.action === 'photo') {
            targetYaw = baseYaw + v.lookSide * (Math.PI * 0.45);
            pitchX = 0.05;
          } else if (v.action === 'gaze') {
            targetYaw = v.hasSeaView ? v.seaYaw : (baseYaw + v.lookSide * (Math.PI * 0.5));
            pitchX = -0.04;
            waddleZ = Math.sin(v.actionAge * 1.6) * 0.018;
          } else if (v.action === 'drink') {
            targetYaw = baseYaw + v.lookSide * 0.65;
            sip = Math.max(0, Math.sin(v.actionAge * 4.2));
            pitchX = -0.18 * sip;
            waddleZ = Math.sin(v.actionAge * 2.1) * 0.025;
          } else if (v.action === 'emote') {
            targetYaw = baseYaw + Math.sin(v.actionAge * 3.2) * 0.45;
            hop = v.isChild
              ? Math.abs(Math.sin(v.actionAge * 9.0)) * 0.024
              : Math.abs(Math.sin(v.actionAge * 5.0)) * 0.008;
            waddleZ = Math.sin(v.actionAge * 5.0) * 0.04;
          } else {
            const walkPhase = time * v.hopFreq + v.phase;
            hop = Math.abs(Math.sin(walkPhase)) * v.hopAmp;
            waddleZ = Math.sin(walkPhase) * 0.055;
          }
        }

        // 汽笛/进站欢呼叠加（非附身游客转身朝向列车轻跳挥手）
        if (v !== this.possessedVillager && v._cheerTimer > 0) {
          v._cheerTimer = Math.max(0, v._cheerTimer - stepDt);
          if (Number.isFinite(v._cheerYaw)) {
            targetYaw = v._cheerYaw;
          }
          hop = Math.max(hop, Math.abs(Math.sin(v._cheerTimer * 12.0)) * 0.026);
          waddleZ = Math.sin(v._cheerTimer * 10.0) * 0.075;
        }

        const skipYawLerp =
          v === this.possessedVillager &&
          (this.possessState?.phase === 'ride' || this.possessState?.phase === 'alight');
        if (!skipYawLerp) {
          if (firstFrame) {
            v.curYaw = targetYaw;
          } else {
            const diff = ((targetYaw - v.curYaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
            v.curYaw += diff * yawLerp;
          }
        }
        v._beh = beh;
        v._pitchX = pitchX;
        v._waddleZ = waddleZ;
        v._hop = hop;
        v._sip = sip;
      }

      resolveVillagerCollisions(this.villagers, stepDt);

      this._dummy.rotation.order = 'YXZ';
      for (const v of this.villagers) {
        if (!v.inst) continue;
        if (v === this.possessedVillager) {
          if (this.possessState?.phase === 'ride' || this.possessState?.phase === 'alight') {
            v.sepX = 0;
            v.sepZ = 0;
            v.px = v.rawX;
            v.pz = v.rawZ;
          }
          this._syncPossessedPose(v._hop || 0);
          this._dummy.position.set(0, -10, 0);
          this._dummy.rotation.set(0, 0, 0);
          this._dummy.scale.set(0, 0, 0);
          this._dummy.updateMatrix();
          v.inst.setMatrixAt(v.instIdx, this._dummy.matrix);
          this.villagerShadowInst.setMatrixAt(v.shadowIdx, this._dummy.matrix);
          if (this.villagerPhoneInst) this.villagerPhoneInst.setMatrixAt(v.shadowIdx, this._dummy.matrix);
          if (this.villagerDrinkInst) this.villagerDrinkInst.setMatrixAt(v.shadowIdx, this._dummy.matrix);
          if (this.villagerUmbrellaInst) this.villagerUmbrellaInst.setMatrixAt(v.shadowIdx, this._dummy.matrix);
          continue;
        }
        const px = v.px;
        const pz = v.pz;
        const py = v.py;
        const hop = v._hop || 0;
        const sip = v._sip || 0;

        this._dummy.position.set(px, py + hop, pz);
        this._dummy.rotation.set(v._pitchX || 0, v.curYaw || 0, v._waddleZ || 0);
        this._dummy.scale.set(v.scaleXZ, v.scaleY, v.scaleXZ);
        this._dummy.updateMatrix();
        v.inst.setMatrixAt(v.instIdx, this._dummy.matrix);

        const shadowScale = v.scaleXZ * (1 - hop * 7.0);
        this._dummy.position.set(px, py + 0.004, pz);
        this._dummy.rotation.set(0, 0, 0);
        this._dummy.scale.set(shadowScale, 1, shadowScale);
        this._dummy.updateMatrix();
        this.villagerShadowInst.setMatrixAt(v.shadowIdx, this._dummy.matrix);

        const fwdX = Math.sin(v.curYaw || 0);
        const fwdZ = Math.cos(v.curYaw || 0);

        if (this.villagerPhoneInst) {
          if (v.action === 'photo') {
            const pDist = 0.092 * v.scaleXZ;
            const pScale = v.scaleXZ * 1.15;
            this._dummy.position.set(px + fwdX * pDist, py + 0.145 * v.scaleY + hop, pz + fwdZ * pDist);
            this._dummy.rotation.set(-0.08, v.curYaw || 0, 0);
            this._dummy.scale.set(pScale, pScale, pScale);
          } else {
            this._dummy.position.set(0, -10, 0);
            this._dummy.rotation.set(0, 0, 0);
            this._dummy.scale.set(0, 0, 0);
          }
          this._dummy.updateMatrix();
          this.villagerPhoneInst.setMatrixAt(v.shadowIdx, this._dummy.matrix);
        }

        if (this.villagerDrinkInst) {
          if (v.action === 'drink') {
            const dDist = 0.072 * v.scaleXZ;
            const dScale = v.scaleXZ * 1.15;
            this._dummy.position.set(px + fwdX * dDist, py + (0.125 + sip * 0.032) * v.scaleY, pz + fwdZ * dDist);
            this._dummy.rotation.set(-0.25 - sip * 0.72, v.curYaw || 0, 0);
            this._dummy.scale.set(dScale, dScale, dScale);
          } else {
            this._dummy.position.set(0, -10, 0);
            this._dummy.rotation.set(0, 0, 0);
            this._dummy.scale.set(0, 0, 0);
          }
          this._dummy.updateMatrix();
          this.villagerDrinkInst.setMatrixAt(v.shadowIdx, this._dummy.matrix);
        }

        if (this.villagerUmbrellaInst) {
          const holdUmb = shouldVillagerHoldUmbrella(v, envMood.weatherMode);
          if (holdUmb) {
            const uScale = v.scaleXZ * 1.05;
            this._dummy.position.set(px + fwdX * 0.015 * v.scaleXZ, py + 0.135 * v.scaleY + hop, pz + fwdZ * 0.015 * v.scaleXZ);
            this._dummy.rotation.set(0.08 + (v._pitchX || 0) * 0.4, v.curYaw || 0, (v._waddleZ || 0) * 0.65);
            this._dummy.scale.set(uScale, uScale, uScale);
          } else {
            this._dummy.position.set(0, -10, 0);
            this._dummy.rotation.set(0, 0, 0);
            this._dummy.scale.set(0, 0, 0);
          }
          this._dummy.updateMatrix();
          this.villagerUmbrellaInst.setMatrixAt(v.shadowIdx, this._dummy.matrix);
        }

        // 雪天在石板路上交替留下缓缓消隐的小脚印
        if (this.villagerFootprintInst && this.snowFootprints.length > 0) {
          const moved = Math.hypot(px - (v.lastFootX ?? px), pz - (v.lastFootZ ?? pz));
          v.lastFootX = px;
          v.lastFootZ = pz;
          if (envMood.weatherMode === 'snow' && v.action === 'walk') {
            v.strideAccum = (v.strideAccum || 0) + moved;
            if (shouldEmitSnowFootprint(envMood.weatherMode, v.action, v.strideAccum)) {
              v.strideAccum = 0;
              v.footSide = -(v.footSide || 1);
              const sideX = Math.cos(v.curYaw || 0) * 0.022 * v.footSide * v.scaleXZ;
              const sideZ = -Math.sin(v.curYaw || 0) * 0.022 * v.footSide * v.scaleXZ;
              const slot = this.snowFootprints[this._snowFootprintCursor];
              this._snowFootprintCursor = (this._snowFootprintCursor + 1) % this.snowFootprints.length;
              slot.x = px + sideX;
              slot.y = py + 0.005;
              slot.z = pz + sideZ;
              slot.yaw = v.curYaw || 0;
              slot.age = 0;
            }
          } else {
            v.strideAccum = 0;
          }
        }

        if (v.flashTimer > 0 && flashUsed < this.villagerFlashSprites.length) {
          const sp = this.villagerFlashSprites[flashUsed++];
          const norm = Math.min(1, v.flashTimer / 0.20);
          const flashCurve = norm > 0.8 ? (1 - norm) / 0.2 : Math.pow(norm / 0.8, 1.5);
          const fDist = 0.125 * v.scaleXZ;
          const fSize = 0.10 + flashCurve * 0.36;
          sp.position.set(px + fwdX * fDist, py + 0.155 * v.scaleY, pz + fwdZ * fDist);
          sp.scale.set(fSize, fSize, 1);
          sp.material.opacity = Math.min(1, flashCurve * (0.95 + nightAmt * 0.25));
          sp.visible = sp.material.opacity > 0.02;
        }

        if (v._beh?.emoteEmoji && callbacks?.onVillagerEmote && (time - this._lastGlobalEmoteTime >= 1.15)) {
          this._lastGlobalEmoteTime = time;
          callbacks.onVillagerEmote(px, py + 0.24 * v.scaleY, pz, v._beh.emoteEmoji);
        }
      }
      this._dummy.rotation.order = 'XYZ';

      for (let fi = flashUsed; fi < this.villagerFlashSprites.length; fi++) {
        this.villagerFlashSprites[fi].visible = false;
      }
      for (const inst of this.villagerArchInsts) {
        inst.instanceMatrix.needsUpdate = true;
      }
      this.villagerShadowInst.instanceMatrix.needsUpdate = true;
      if (this.villagerPhoneInst) this.villagerPhoneInst.instanceMatrix.needsUpdate = true;
      if (this.villagerDrinkInst) this.villagerDrinkInst.instanceMatrix.needsUpdate = true;
      if (this.villagerUmbrellaInst) this.villagerUmbrellaInst.instanceMatrix.needsUpdate = true;

      if (this.villagerFootprintInst && this.snowFootprints.length > 0) {
        const isSnow = envMood.weatherMode === 'snow';
        let anyDirty = false;
        for (let fi = 0; fi < this.snowFootprints.length; fi++) {
          const fp = this.snowFootprints[fi];
          if (fp.age < fp.maxAge) {
            fp.age += isSnow ? stepDt : stepDt * 3.5;
            anyDirty = true;
            if (fp.age >= fp.maxAge) {
              this._dummy.position.set(0, -10, 0);
              this._dummy.rotation.set(0, 0, 0);
              this._dummy.scale.set(0, 0, 0);
            } else {
              const fade = Math.max(0, 1 - fp.age / fp.maxAge);
              const sc = 0.55 + fade * 0.45;
              this._dummy.position.set(fp.x, fp.y, fp.z);
              this._dummy.rotation.set(0, fp.yaw, 0);
              this._dummy.scale.set(sc, 1, sc);
            }
            this._dummy.updateMatrix();
            this.villagerFootprintInst.setMatrixAt(fi, this._dummy.matrix);
          }
        }
        if (anyDirty) {
          this.villagerFootprintInst.instanceMatrix.needsUpdate = true;
        }
      }
    }

    for (const b of this.boats) {
      b.mesh.position.y = b.baseY + Math.sin(time * 1.8 + b.phase) * 0.02;
      b.mesh.rotation.z = Math.sin(time * 1.4 + b.phase) * 0.06;
      b.mesh.rotation.x = Math.cos(time * 1.2 + b.phase) * 0.038;
    }

    if (this.seagulls.length > 0 && this.gullBodyInst && this.gullWingInst) {
      this._dummy.scale.set(1, 1, 1);
      for (let i = 0; i < this.seagulls.length; i++) {
        const g = this.seagulls[i];
        if (g.boostTimer > 0) {
          g.boostTimer = Math.max(0, g.boostTimer - dt);
        }
        const boostK = g.boostTimer > 0 ? Math.min(1, g.boostTimer / 0.6) : 0;
        g.orbitAngle = (g.orbitAngle ?? (time * g.speed + g.phase)) + dt * g.speed * (1 + boostK * 0.85);
        const a = g.orbitAngle;
        const rad = g.radius * (1 + boostK * 0.14);
        const nx = g.cx + Math.cos(a) * rad;
        const nz = g.cz + Math.sin(a) * rad;
        const ny = g.height + Math.sin(time * 1.6 + g.phase) * 0.22 + boostK * 0.28 * Math.sin((g.boostTimer || 0) * 2.4);
        const yaw = Math.atan2(-Math.sin(a), Math.cos(a));
        this._dummy.position.set(nx, ny, nz);
        this._dummy.rotation.set(0, yaw, 0);
        this._dummy.updateMatrix();
        this.gullBodyInst.setMatrixAt(i, this._dummy.matrix);

        const poseT = onTwos(time, g.phase * 0.21);
        const flapFreq = boostK > 0.05 ? 14.5 : 7.8;
        const flap = Math.sin(poseT * flapFreq + g.phase) * (0.48 + boostK * 0.20);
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

installPossessionMethods(TrainAndLifeSystem.prototype);
