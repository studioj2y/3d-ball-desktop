import * as THREE from 'three';
import { GRID_SIZE, LEVEL_H } from './constants.js';
import {
  gridToWorld,
  worldToGrid,
  isTunnelTile,
  isInsideBottle,
} from './railGraph.js';
import {
  computeCabinCameraPose,
  evaluateWalkInTransition,
  computeQuadBezierPoint,
  computeTrainLocalPoint,
} from './trainCabinRig.js';
import { syncTopBannerBodyClass, stepPossessLookReturn, pickNextPossessionVillager } from './uxHelpers.js';
import { isIntroScreenOpen } from './introScreen.js';

export function installAppCameraMethods(proto) {
  Object.assign(proto, {
    startCameraTween(toPos, toTarget, duration = 0.45, opts = {}) {
      const fromPos = this.camera.position.clone();
      const dstPos = toPos.clone();
      const arcLift = Number.isFinite(opts?.arcLift) ? Math.max(0, opts.arcLift) : 0;
      let viaPos = null;
      if (arcLift > 0.01) {
        viaPos = fromPos.clone().lerp(dstPos, 0.5);
        viaPos.y = Math.max(fromPos.y, dstPos.y) + arcLift;
      }
      this.camTween = {
        fromPos,
        viaPos,
        fromTarget: this.controls.target.clone(),
        toPos: dstPos,
        toTarget: toTarget.clone(),
        fromFov: this.camera.fov,
        toFov: Number.isFinite(opts?.toFov) ? opts.toFov : null,
        fromNear: this.camera.near,
        toNear: Number.isFinite(opts?.toNear) ? opts.toNear : null,
        age: 0,
        duration: Math.max(0.12, duration),
      };
    },

    _cancelWalkInTransition(restoreBlend = false) {
      if (!this._walkInTrans) return;
      const prev = this._walkInTrans;
      this._walkInTrans = null;
      if (restoreBlend && prev.hasCabinBlend) {
        const ps = this.trainSys?.possessState;
        if (this.possessedVillager && ps?.phase === 'ride' && ps.rideViewMode === 'cabin') {
          this.trainSys?.setCabinTransitionBlend?.(1, 0);
        } else {
          this.trainSys?.setCabinTransitionBlend?.(0, 1);
        }
      }
    },

    _pickTrainSideSign(carPos, travelYaw) {
      if (!carPos) return 1;
      const yaw = Number.isFinite(travelYaw) ? travelYaw : 0;
      const rightX = Math.cos(yaw);
      const rightZ = -Math.sin(yaw);
      const dot = (this.camera.position.x - carPos.x) * rightX + (this.camera.position.z - carPos.z) * rightZ;
      return dot >= 0 ? 1 : -1;
    },

    _startWalkInTransition(kind, opts = {}) {
      const direction = opts.direction || (kind.endsWith('_out') ? 'out' : 'in');
      const hasCabinBlend = kind === 'cabin_in' || kind === 'cabin_out' || kind === 'alight_out';
      const fromPos = this.camera.position.clone();
      const fromLook = this.controls.target.clone();
      const fromFov = this.camera.fov;
      const fromNear = this.camera.near;
      const sideSign = opts.sideSign ?? this._pickTrainSideSign(opts.carPos, opts.travelYaw);

      this._walkInTrans = {
        kind,
        direction,
        hasCabinBlend,
        age: 0,
        duration: Math.max(0.24, Number(opts.duration) || 0.74),
        fromPos,
        fromLook,
        fromFov,
        fromNear,
        sideSign,
        alightTrain: opts.alightTrain || null,
        alightCarIdx: Number.isFinite(opts.alightCarIdx) ? opts.alightCarIdx : 0,
      };

      if (hasCabinBlend) {
        const st0 = evaluateWalkInTransition(0, direction);
        this.trainSys?.setCabinTransitionBlend?.(
          st0.cabinOpacity,
          st0.carOpacity,
          this._walkInTrans.alightTrain,
          this._walkInTrans.alightCarIdx
        );
      }
    },

    toggleFollowCabView() {
      this.followCabView = !this.followCabView;
      document.getElementById('btn-follow-cab')?.classList.toggle('active', this.followCabView);
      const lbl = document.getElementById('follow-banner-text');
      if (lbl && !this._lastBannerInTunnel) {
        lbl.textContent = this.followCabView ? '🚂 驾驶室车头第一视角' : '🎥 正在随小电车巡游';
      }
      if (this.followCam) {
        const tr = this.trainSys.getActiveTrain();
        if (tr?.active && tr.phase !== 'wait') {
          this._startWalkInTransition('follow_cab', {
            direction: this.followCabView ? 'in' : 'out',
            duration: 0.68,
            carPos: tr.headPos,
            travelYaw: tr.headYaw,
          });
        }
      }
    },

    togglePossessedRideView() {
      const prevPose = this.trainSys?.getPossessedPose?.();
      const nextMode = this.trainSys?.togglePossessedRideViewMode?.();
      if (!nextMode) return null;
      this._possessLookYaw = 0;
      this._possessLookPitch = 0;
      this._possessLookIdleSec = 0;
      const pose = this.trainSys.getPossessedPose();
      if (pose) this._syncPossessBannerUi(pose);
      const refPos = pose?.carPos || prevPose?.carPos || null;
      const refYaw = pose?.travelYaw ?? prevPose?.travelYaw ?? 0;
      this._startWalkInTransition(nextMode === 'cabin' ? 'cabin_in' : 'cabin_out', {
        direction: nextMode === 'cabin' ? 'in' : 'out',
        duration: nextMode === 'cabin' ? 0.78 : 0.74,
        carPos: refPos,
        travelYaw: refYaw,
      });
      return nextMode;
    },

    startBoardTrainWalkIn(tr) {
      if (!this.possessedVillager) return;
      const pose = this.trainSys?.getPossessedPose?.();
      this._possessLookYaw = 0;
      this._possessLookPitch = 0;
      this._possessLookIdleSec = 0;
      this._startWalkInTransition('cabin_in', {
        direction: 'in',
        duration: 0.82,
        carPos: pose?.carPos || tr?.headPos || null,
        travelYaw: pose?.travelYaw ?? tr?.headYaw ?? 0,
      });
    },

    startAlightTrainWalkOut(tr) {
      if (!this.possessedVillager) return;
      const ps = this.trainSys?.possessState;
      if (ps?.rideViewMode !== 'cabin') return;
      this._startWalkInTransition('alight_out', {
        direction: 'out',
        duration: 0.42,
        carPos: tr?.headPos || null,
        travelYaw: tr?.headYaw ?? 0,
        alightTrain: tr || null,
        alightCarIdx: ps?.rideCarIdx ?? 0,
      });
    },

    resetDefaultCamera() {
      if (this.possessedVillager) this.exitPossessionMode(null, { skipTween: true });
      if (this.followCam) this.toggleFollowCam(false);
      if (this.roamMode) this.toggleRoamMode(false);
      this.startCameraTween(new THREE.Vector3(-23.8, 13.0, 33.0), new THREE.Vector3(0, -0.7, 0), 0.48);
      this.showToast('🔭', '已复位视角');
    },

    toggleFollowCam(forceState) {
      const next = typeof forceState === 'boolean' ? forceState : !this.followCam;
      if (next) this.dismissQuickControlsCard(false);
      if (next && !this.trainSys.getActiveTrain()?.active) {
        if (this.possessedVillager) {
          this.exitPossessionMode();
        }
        this.showToast('🛤️', '先铺一段铁轨放上小电车再跟车巡游吧！');
        return;
      }
      if (next && this.possessedVillager) {
        this.exitPossessionMode(null, { skipTween: true });
      }
      if (next && this.roamMode) {
        this.toggleRoamMode(false);
      }
      if (next && !this.followCam) {
        this.savedCameraPos.copy(this.camera.position);
        this.savedCameraTarget.copy(this.controls.target);
        this._savedFollowNear = this.camera.near;
      }
      this._cancelWalkInTransition(false);
      this.camTween = null;
      this.followCam = next;
      this.controls.enabled = !next;
      if (next) {
        const tr = this.trainSys.getActiveTrain();
        this.tunnelCamBlend = this._sampleTunnelFactor(tr);
        this._lastBannerInTunnel = this.tunnelCamBlend > 0.55;
        this.audio.setTunnelMuffle(this._lastBannerInTunnel ? 1 : 0);
        const lbl = document.getElementById('follow-banner-text');
        if (lbl) {
          lbl.textContent = this._lastBannerInTunnel
            ? '🚇 正在穿越山腹红砖隧道…'
            : (this.followCabView ? '🚂 驾驶室车头第一视角' : '🎥 正在随小电车巡游');
        }
        if (tr?.active && tr.phase !== 'wait') {
          this._startWalkInTransition('follow_in', {
            direction: 'in',
            duration: 0.72,
            carPos: tr.headPos,
            travelYaw: tr.headYaw,
          });
        } else {
          this.camera.near = 0.05;
          this.camera.updateProjectionMatrix();
        }
      } else {
        this.tunnelCamBlend = 0;
        this._lastBannerInTunnel = false;
        this.audio.setTunnelMuffle(0);
        if (this.tunnelLight) {
          this.tunnelLight.intensity = 0;
        }
      }
      document.getElementById('follow-banner').classList.toggle('hidden', !next);
      document.getElementById('btn-follow').classList.toggle('active', next);
      syncTopBannerBodyClass();
      if (!next) {
        this.atmosphere.setShadowFocus(0, 0, 10.2);
        this.requestShadowRefresh();
        const targetFov = this.getOverviewBaseFov();
        const targetNear = this._savedFollowNear ?? 0.2;
        this._savedFollowNear = null;
        this.startCameraTween(this.savedCameraPos, this.savedCameraTarget, 0.56, {
          toFov: targetFov,
          toNear: targetNear,
          arcLift: 1.4,
        });
      } else {
        this.requestShadowRefresh();
      }
    },

    collectRoamSpots() {
      const spots = [];
      for (let gz = 0; gz < GRID_SIZE; gz++) {
        for (let gx = 0; gx < GRID_SIZE; gx++) {
          if (!isInsideBottle(gx, gz)) continue;
          const tile = this.state.getTile(gx, gz);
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
    },

    toggleRoamMode(forceState) {
      const next = typeof forceState === 'boolean' ? forceState : !this.roamMode;
      if (next === this.roamMode) return;
      if (next) {
        this.dismissQuickControlsCard(false);
        if (this.possessedVillager) {
          this.exitPossessionMode(null, { skipTween: true });
        }
        if (this.followCam) this.toggleFollowCam(false);
        this.savedCameraPos.copy(this.camera.position);
        this.savedCameraTarget.copy(this.controls.target);
        this.roamMode = true;
        this.controls.enabled = true;
        this.controls.minDistance = 1.2;
        this.controls.maxDistance = 12.0;
        this.roamSpots = this.collectRoamSpots();
        this.jumpToNextRoamSpot(true);
      } else {
        this.roamMode = false;
        this.roamKeys.clear();
        this.controls.minDistance = 9.0;
        this.controls.maxDistance = 88.0;
        this.atmosphere.setShadowFocus(0, 0, 10.2);
        this.requestShadowRefresh();
        this.startCameraTween(this.savedCameraPos, this.savedCameraTarget, 0.45);
      }
      document.getElementById('roam-banner')?.classList.toggle('hidden', !this.roamMode);
      document.getElementById('btn-roam')?.classList.toggle('active', this.roamMode);
      syncTopBannerBodyClass();
      this.refreshInteractControls();
    },

    jumpToNextRoamSpot(isFirst = false) {
      if (!this.roamSpots || this.roamSpots.length === 0) {
        this.roamSpots = this.collectRoamSpots();
      }
      if (isFirst) {
        this.roamSpotIdx = 0;
      } else {
        this.roamSpotIdx = (this.roamSpotIdx + 1) % this.roamSpots.length;
      }
      const spot = this.roamSpots[this.roamSpotIdx];
      const targetY = Math.max(0.2, Math.min(5.5, spot.y + 0.55));
      const toTarget = new THREE.Vector3(spot.wx, targetY, spot.wz);

      // 将镜头置于略向南偏西的站台/街道视线高度，限制在玻璃球内部 radius <= 9.4
      const offsetX = spot.wx >= 0 ? -2.2 : 2.2;
      const offsetZ = spot.wz >= 0 ? -1.8 : 2.1;
      let cx = spot.wx + offsetX;
      let cz = spot.wz + offsetZ;
      const r = Math.hypot(cx, cz);
      if (r > 9.4) {
        const s = 9.4 / r;
        cx *= s;
        cz *= s;
      }
      const cy = Math.max(0.95, Math.min(6.8, spot.y + 1.45));
      this.startCameraTween(new THREE.Vector3(cx, cy, cz), toTarget, 0.45);
      this.atmosphere.setShadowFocus(spot.wx, spot.wz, 5.0);
      this.requestShadowRefresh();

      const lbl = document.getElementById('roam-banner-text');
      if (lbl) {
        lbl.textContent = `🕊️ 自由漫游 · ${spot.label}（WASD/方向键移动 · E/R 升降 · 拖拽环视）`;
      }
    },

    updateRoamCamera(dt) {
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
          if (camR > 9.6) {
            const s = 9.6 / camR;
            this.camera.position.x *= s;
            this.camera.position.z *= s;
          }
          this.camera.position.y = Math.max(0.95, Math.min(7.2, this.camera.position.y));

          const tgtR = Math.hypot(this.controls.target.x, this.controls.target.z);
          if (tgtR > 9.2) {
            const s = 9.2 / tgtR;
            this.controls.target.x *= s;
            this.controls.target.z *= s;
          }
          this.controls.target.y = Math.max(0.2, Math.min(5.5, this.controls.target.y));
        }
      }
      this.controls.update();
    },

    hideVillagerPossessBubble() {
      this._pendingPossessVillager = null;
      document.getElementById('villager-possess-bubble')?.classList.add('hidden');
    },

    showVillagerPossessBubble(villager) {
      if (!villager || this.possessedVillager) {
        this.hideVillagerPossessBubble();
        return;
      }
      this._pendingPossessVillager = villager;
      this._updateVillagerPossessBubblePosition(true);
    },

    _updateVillagerPossessBubblePosition(forceShow = false) {
      const v = this._pendingPossessVillager;
      const bubble = document.getElementById('villager-possess-bubble');
      if (!v || !bubble || this.possessedVillager || !this.trainSys?.villagers?.includes(v)) {
        if (this._pendingPossessVillager || (bubble && !bubble.classList.contains('hidden'))) {
          this.hideVillagerPossessBubble();
        }
        return;
      }
      if (isIntroScreenOpen() || document.body.classList.contains('ui-hidden') || document.body.classList.contains('compact-mode')) {
        bubble.classList.add('hidden');
        return;
      }
      const vx = v.px ?? v.rawX ?? v.cx ?? 0;
      const vy = (v.py ?? v.baseY ?? 0) + 0.34 * (v.scaleY || 0.84);
      const vz = v.pz ?? v.rawZ ?? v.cz ?? 0;
      const tmp = this._possessBubbleVec || (this._possessBubbleVec = new THREE.Vector3());
      const camDir = this._possessBubbleDir || (this._possessBubbleDir = new THREE.Vector3());
      tmp.set(vx, vy, vz);
      this.camera.getWorldDirection(camDir);
      if (
        (tmp.x - this.camera.position.x) * camDir.x +
        (tmp.y - this.camera.position.y) * camDir.y +
        (tmp.z - this.camera.position.z) * camDir.z <= 0.05
      ) {
        bubble.classList.add('hidden');
        return;
      }
      this.camera.updateMatrixWorld();
      tmp.project(this.camera);
      if (tmp.z < -1 || tmp.z > 1) {
        bubble.classList.add('hidden');
        return;
      }
      const sx = (tmp.x * 0.5 + 0.5) * window.innerWidth;
      const sy = (-tmp.y * 0.5 + 0.5) * window.innerHeight;
      if (sx < 40 || sx > window.innerWidth - 40 || sy < 44 || sy > window.innerHeight - 60) {
        bubble.classList.add('hidden');
        return;
      }
      bubble.style.left = `${sx.toFixed(1)}px`;
      bubble.style.top = `${sy.toFixed(1)}px`;
      if (forceShow || bubble.classList.contains('hidden')) {
        bubble.classList.remove('hidden');
      }
    },

    enterPossessionMode(villager) {
      if (!villager || !this.trainSys?.villagers?.includes(villager)) return false;
      this.hideVillagerPossessBubble();
      this.dismissQuickControlsCard(false);
      this.closeAllPopovers();
      this._cancelHoldDemolish();
      this.releaseSpaceInteract();

      const wasSubMode = this.followCam || this.roamMode;
      const wasAlreadyPossessing = Boolean(this.possessedVillager);
      if (this.followCam) this.toggleFollowCam(false);
      if (this.roamMode) this.toggleRoamMode(false);
      this.camTween = null;

      if (!wasSubMode && !wasAlreadyPossessing) {
        this.savedCameraPos.copy(this.camera.position);
        this.savedCameraTarget.copy(this.controls.target);
      }
      if (!wasAlreadyPossessing) {
        this._savedPossessNear = this.camera.near;
      }

      const ok = this.trainSys.setPossessedVillager(villager, this.state, this.activeScenes || null);
      if (!ok) return false;

      this.possessedVillager = villager;
      this.controls.enabled = false;
      this._possessLookYaw = 0;
      this._possessLookPitch = 0;
      this._possessLookIdleSec = 0;
      this._possessLookDragging = false;
      this._possessLookDrag = null;
      this._possessPinchDist = null;
      this._possessBannerPhotoPrompt = null;
      this._possessBannerTextCache = '';

      document.body.classList.add('possessing-mode');
      document.getElementById('possess-banner')?.classList.remove('hidden');
      document.getElementById('traveler-bubbles')?.classList.add('hidden');
      syncTopBannerBodyClass();
      this.refreshInteractControls();

      const tipEl = document.getElementById('tool-tip');
      if (tipEl) {
        tipEl.textContent = '👀 第一人称跟随 · 拖动环视 · 滚轮/双指调焦 · Esc 退出';
      }

      const pose = this.trainSys.getPossessedPose();
      if (pose) {
        this._syncPossessBannerUi(pose);
      }
      this._startWalkInTransition('possess_in', {
        direction: 'in',
        duration: wasAlreadyPossessing ? 0.46 : 0.72,
      });
      this.requestShadowRefresh();
      return true;
    },

    exitPossessionMode(reasonToast = null, opts = {}) {
      if (!this.possessedVillager) return;
      this._cancelWalkInTransition(false);
      this.trainSys?.clearPossessedVillager?.();
      this.possessedVillager = null;
      this._possessLookYaw = 0;
      this._possessLookPitch = 0;
      this._possessLookIdleSec = 0;
      this._possessLookDragging = false;
      this._possessLookDrag = null;
      this._possessPinchDist = null;
      this._possessBannerPhotoPrompt = null;
      this._possessBannerTextCache = '';
      this.tunnelCamBlend = 0;
      this._lastBannerInTunnel = false;
      this.audio?.setTunnelMuffle?.(0);
      if (this.tunnelLight) {
        this.tunnelLight.intensity = 0;
      }

      const targetNear = this._savedPossessNear ?? 0.2;
      this._savedPossessNear = null;
      const targetFov = this.getOverviewBaseFov();

      document.body.classList.remove('possessing-mode');
      document.getElementById('possess-banner')?.classList.add('hidden');
      document.getElementById('btn-possess-photo')?.classList.remove('photo-prompt');
      const viewBtn = document.getElementById('btn-possess-view');
      if (viewBtn) {
        viewBtn.classList.add('hidden');
        viewBtn.classList.remove('active');
        viewBtn.textContent = '🚂 车外视角';
      }
      const alightBtn = document.getElementById('btn-possess-alight');
      if (alightBtn) {
        alightBtn.classList.add('hidden');
        alightBtn.classList.remove('alight-scheduled', 'alight-stay');
        alightBtn.textContent = '🚉 下一站下车';
      }
      const txtEl = document.getElementById('possess-banner-text');
      if (txtEl) txtEl.textContent = '🚶 正在跟随 · 一位游客';
      document.getElementById('traveler-bubbles')?.classList.remove('hidden');
      syncTopBannerBodyClass();

      const tipEl = document.getElementById('tool-tip');
      if (tipEl) {
        tipEl.textContent = this._getDefaultToolTip(this.currentTool);
      }

      this.controls.enabled = true;
      this.refreshInteractControls();
      this.atmosphere.setShadowFocus(0, 0, 10.2);
      this.requestShadowRefresh();

      if (opts?.skipTween) {
        this.camera.near = targetNear;
        this.camera.fov = targetFov;
        this.camera.updateProjectionMatrix();
        this.camera.position.copy(this.savedCameraPos);
        this.controls.target.copy(this.savedCameraTarget);
        this.camTween = null;
      } else {
        this.startCameraTween(this.savedCameraPos, this.savedCameraTarget, 0.56, {
          toFov: targetFov,
          toNear: targetNear,
          arcLift: 1.6,
        });
      }

      if (reasonToast) {
        this.showToast('👀', reasonToast);
      }
    },

    switchPossessedVillager() {
      if (!this.possessedVillager || !this.trainSys?.villagers) return false;
      const nextV = pickNextPossessionVillager(this.trainSys.villagers, this.possessedVillager);
      if (!nextV) {
        this.showToast('👀', '附近暂时没有其他可切换的游客哦');
        return false;
      }
      this._cancelWalkInTransition(false);
      const ok = this.trainSys.setPossessedVillager(nextV, this.state, this.activeScenes || null);
      if (!ok) return false;
      this.possessedVillager = nextV;
      this._possessLookYaw = 0;
      this._possessLookPitch = 0;
      this._possessLookIdleSec = 0;
      this._possessLookDragging = false;
      this._possessLookDrag = null;
      this._possessBannerPhotoPrompt = null;
      this._possessBannerTextCache = '';
      this.tunnelCamBlend = 0;
      this._lastBannerInTunnel = false;
      this.audio?.setTunnelMuffle?.(0);
      if (this.tunnelLight) {
        this.tunnelLight.intensity = 0;
      }
      const pose = this.trainSys.getPossessedPose();
      if (pose) {
        this._syncPossessBannerUi(pose);
      }
      this._startWalkInTransition('possess_in', {
        direction: 'in',
        duration: 0.46,
      });
      this.showToast('🔄', '已切换跟随另一位游客');
      return true;
    },

    _syncPossessBannerUi(pose) {
      if (!pose) return;
      const textEl = document.getElementById('possess-banner-text');
      const photoBtn = document.getElementById('btn-possess-photo');
      const viewBtn = document.getElementById('btn-possess-view');
      const alightBtn = document.getElementById('btn-possess-alight');

      const isRiding = pose.phase === 'ride';
      const isPhoto = pose.phase === 'walk' && pose.action === 'photo';
      let nextText = '🚶 正在跟随 · 一位游客';
      if (isRiding) {
        if (this.tunnelCamBlend > 0.55) {
          nextText = '🚇 正在穿越山腹红砖隧道…';
        } else {
          nextText = pose.rideViewMode === 'exterior'
            ? '🚃 正在乘车巡游（车外）'
            : '🚃 正在乘车巡游（车内）';
        }
      } else if (pose.phase === 'waitStation') {
        nextText = '🚉 正在站台候车…';
      } else if (pose.phase === 'alight') {
        nextText = '🚉 正在下车…';
      } else if (isPhoto) {
        nextText = '📷 TA 在拍照，你也来一张？';
      } else if (pose.yieldAtCrossing) {
        nextText = '道口栏杆已放下，正在等电车…';
      }

      if (textEl && this._possessBannerTextCache !== nextText) {
        this._possessBannerTextCache = nextText;
        textEl.textContent = nextText;
      }
      if (photoBtn && this._possessBannerPhotoPrompt !== isPhoto) {
        this._possessBannerPhotoPrompt = isPhoto;
        photoBtn.classList.toggle('photo-prompt', isPhoto);
      }
      if (viewBtn) {
        viewBtn.classList.toggle('hidden', !isRiding);
        if (isRiding) {
          const isExt = pose.rideViewMode === 'exterior';
          const vLabel = isExt ? '🪟 车厢视角' : '🚂 车外视角';
          if (viewBtn.textContent !== vLabel) viewBtn.textContent = vLabel;
          viewBtn.classList.toggle('active', isExt);
        }
      }
      if (alightBtn) {
        alightBtn.classList.toggle('hidden', !isRiding);
        if (isRiding) {
          const intent = pose.alightIntent || 'auto';
          const aLabel = intent === 'next'
            ? '✅ 将在下一站下车'
            : (intent === 'stay' ? '🔁 继续坐车' : '🚉 下一站下车');
          if (alightBtn.textContent !== aLabel) alightBtn.textContent = aLabel;
          alightBtn.classList.toggle('alight-scheduled', intent === 'next');
          alightBtn.classList.toggle('alight-stay', intent === 'stay');
        }
      }
    },

    _syncPossessTunnelFx(tr, dt, snap = false, cabinMuffle = 0) {
      if (tr && tr.active && tr.phase !== 'wait') {
        const targetTunnel = this._sampleTunnelFactor(tr);
        const blendRate = targetTunnel > this.tunnelCamBlend ? 7.5 : 4.2;
        this.tunnelCamBlend = snap
          ? targetTunnel
          : this.tunnelCamBlend + (targetTunnel - this.tunnelCamBlend) * Math.min(1, dt * blendRate);

        const clampedX = Math.max(-9.2, Math.min(9.2, tr.headPos.x));
        const fwdX = Math.sin(tr.headYaw);
        const fwdZ = Math.cos(tr.headYaw);
        if (this.tunnelLight) {
          this.tunnelLight.position.set(clampedX + fwdX * 0.65, tr.headPos.y + 0.34, tr.headPos.z + fwdZ * 0.65);
          const tInt = this.tunnelCamBlend * 2.4;
          this.tunnelLight.intensity = tInt > 0.03 ? tInt : 0;
        }
        const inTunnelNow = this.tunnelCamBlend > 0.55;
        this._lastBannerInTunnel = inTunnelNow;
        this.audio?.setTunnelMuffle?.(Math.max(inTunnelNow ? 1 : 0, cabinMuffle));
      } else {
        this.tunnelCamBlend = snap ? 0 : Math.max(0, this.tunnelCamBlend - dt * 5.0);
        if (this.tunnelLight) {
          const tInt = this.tunnelCamBlend * 2.4;
          this.tunnelLight.intensity = tInt > 0.03 ? tInt : 0;
        }
        if (this._lastBannerInTunnel && this.tunnelCamBlend <= 0.25) {
          this._lastBannerInTunnel = false;
        }
        this.audio?.setTunnelMuffle?.(cabinMuffle);
      }
    },

    updatePossessedCamera(dt, snap = false) {
      if (!this.possessedVillager) return;
      const pose = this.trainSys?.getPossessedPose?.();
      if (!pose || !this.trainSys?.villagers?.includes(this.possessedVillager)) {
        const reason = this.trainSys?.consumePossessInvalidReason?.() || '布局变化，已回到俯瞰视角';
        this.exitPossessionMode(reason);
        return;
      }

      if (!this._possessLookDragging && !snap) {
        this._possessLookIdleSec += dt;
        const nextLook = stepPossessLookReturn(
          this._possessLookYaw,
          this._possessLookPitch,
          this._possessLookIdleSec,
          dt
        );
        this._possessLookYaw = nextLook.yaw;
        this._possessLookPitch = nextLook.pitch;
      }

      const wt = this._walkInTrans;
      const isCabinTarget = pose.phase === 'ride' && pose.rideViewMode === 'cabin' && Boolean(pose.carPos);
      const isExtRideTarget = pose.phase === 'ride' && pose.rideViewMode === 'exterior' && Boolean(pose.rideTrain);

      // 1. 乘车车内 ↔ 车外 / 上车穿窗 Walk-In / Walk-Out 弧线过渡
      if (wt && (wt.kind === 'cabin_in' || wt.kind === 'cabin_out') && pose.phase === 'ride' && pose.carPos) {
        wt.age += dt;
        const rawT = Math.min(1, wt.age / wt.duration);
        const st = evaluateWalkInTransition(rawT, wt.direction);
        this._syncPossessTunnelFx(pose.rideTrain, dt, snap, st.cabinMuffle);

        const toPos = this._walkTmpToPos || (this._walkTmpToPos = new THREE.Vector3());
        const toLook = this._walkTmpToLook || (this._walkTmpToLook = new THREE.Vector3());
        let toFov = 50;
        let toNear = 0.025;
        if (isCabinTarget) {
          const cab = computeCabinCameraPose(pose.carPos, pose.travelYaw, this._possessLookYaw, this._possessLookPitch);
          toPos.set(cab.eyeX, cab.eyeY, cab.eyeZ);
          toLook.set(cab.lookX, cab.lookY, cab.lookZ);
          toFov = 50;
          toNear = 0.025;
        } else if (pose.rideTrain) {
          const extPose = this._computeFollowPose(pose.rideTrain, this.tunnelCamBlend, true);
          toPos.copy(extPose.pos);
          toLook.copy(extPose.look);
          toFov = 32;
          toNear = 0.04;
        }

        // 实时绑定移动车厢的最近侧窗外缘作为弧线途径点，实现丝滑穿窗进出
        const via = this._walkTmpVia || (this._walkTmpVia = new THREE.Vector3());
        computeTrainLocalPoint(pose.carPos, pose.travelYaw, wt.sideSign * 0.62, 0.36, -0.16, via);
        computeQuadBezierPoint(wt.fromPos, via, toPos, st.posT, this.camera.position);
        this.controls.target.lerpVectors(wt.fromLook, toLook, st.lookT);

        const nextFov = wt.fromFov + (toFov - wt.fromFov) * st.fovT;
        const nextNear = wt.fromNear + (toNear - wt.fromNear) * st.posT;
        if (Math.abs(this.camera.fov - nextFov) > 0.04 || Math.abs(this.camera.near - nextNear) > 1e-4) {
          this.camera.fov = nextFov;
          this.camera.near = nextNear;
          this.camera.updateProjectionMatrix();
        }
        this.camera.lookAt(this.controls.target);

        this.trainSys?.setCabinTransitionBlend?.(st.cabinOpacity, st.carOpacity);
        this.atmosphere.setShadowFocus(pose.carPos.x, pose.carPos.z, 5.2);
        this._syncPossessBannerUi(pose);

        if (rawT >= 1) {
          this._walkInTrans = null;
          this.trainSys?.setCabinTransitionBlend?.(isCabinTarget ? 1 : 0, isCabinTarget ? 0 : 1);
        }
        return;
      }

      // 2. 下车离舱时同步柔和淡出车厢内饰并实化外车壳
      if (wt && wt.kind === 'alight_out') {
        wt.age += dt;
        const rawT = Math.min(1, wt.age / wt.duration);
        const st = evaluateWalkInTransition(rawT, 'out');
        this.trainSys?.setCabinTransitionBlend?.(st.cabinOpacity, st.carOpacity, wt.alightTrain, wt.alightCarIdx);
        if (rawT >= 1 || pose.phase !== 'alight') {
          this._walkInTrans = null;
          this.trainSys?.setCabinTransitionBlend?.(0, 1, wt.alightTrain, wt.alightCarIdx);
        }
      }

      // 3. 计算稳态目标位姿（车内 / 车外乘车 / 地面游客第一人称）
      const desiredNear = isCabinTarget ? 0.025 : 0.04;
      const desiredFov = isExtRideTarget ? 32 : 50;

      if (isCabinTarget) {
        this._syncPossessTunnelFx(pose.rideTrain, dt, snap, 0.28);
        if (Math.abs(this.camera.near - desiredNear) > 1e-5) {
          this.camera.near = desiredNear;
          this.camera.updateProjectionMatrix();
        }
        const cab = computeCabinCameraPose(
          pose.carPos,
          pose.travelYaw,
          this._possessLookYaw,
          this._possessLookPitch
        );
        this.camera.position.set(cab.eyeX, cab.eyeY, cab.eyeZ);
        this.controls.target.set(cab.lookX, cab.lookY, cab.lookZ);
        this.camera.lookAt(this.controls.target);
        this.atmosphere.setShadowFocus(pose.carPos.x, pose.carPos.z, 5.2);
        this._syncPossessBannerUi(pose);
        return;
      }

      if (isExtRideTarget) {
        this._syncPossessTunnelFx(pose.rideTrain, dt, snap, 0);
        if (Math.abs(this.camera.near - desiredNear) > 1e-5 || Math.abs(this.camera.fov - desiredFov) > 0.08) {
          this.camera.near = desiredNear;
          this.camera.fov += (desiredFov - this.camera.fov) * (snap ? 1 : Math.min(1, dt * 8));
          this.camera.updateProjectionMatrix();
        }
        if (pose.rideTrain.phase !== 'wait') {
          const extPose = this._computeFollowPose(pose.rideTrain, this.tunnelCamBlend, true);
          if (snap) {
            this.camera.position.copy(extPose.pos);
            this.controls.target.copy(extPose.look);
          } else {
            const lerpK = Math.min(1, dt * extPose.lerpRate);
            this.camera.position.lerp(extPose.pos, lerpK);
            this.controls.target.lerp(extPose.look, lerpK);
          }
          this.camera.lookAt(this.controls.target);
          this.atmosphere.setShadowFocus(this.controls.target.x, this.controls.target.z, 5.2);
        }
        this._syncPossessBannerUi(pose);
        return;
      }

      this._syncPossessTunnelFx(null, dt, snap, 0);

      const eyePos = this._possessTmpEye || (this._possessTmpEye = new THREE.Vector3());
      eyePos.set(pose.eyeX, pose.eyeY, pose.eyeZ);

      const totalYaw = pose.yaw + this._possessLookYaw;
      const totalPitch = this._possessLookPitch;
      const cosPitch = Math.cos(totalPitch);
      const lookDist = 4.0;
      const lookTgt = this._possessTmpLook || (this._possessTmpLook = new THREE.Vector3());
      lookTgt.set(
        pose.eyeX + Math.sin(totalYaw) * cosPitch * lookDist,
        pose.eyeY + Math.sin(totalPitch) * lookDist,
        pose.eyeZ + Math.cos(totalYaw) * cosPitch * lookDist
      );

      // 4. 俯瞰 → 游客第一人称 Walk-In 俯冲滑入过渡
      if (wt && wt.kind === 'possess_in' && !snap) {
        wt.age += dt;
        const rawT = Math.min(1, wt.age / wt.duration);
        const st = evaluateWalkInTransition(rawT, 'in');
        const via = this._walkTmpVia || (this._walkTmpVia = new THREE.Vector3());
        via.lerpVectors(wt.fromPos, eyePos, 0.52);
        via.y = Math.max(via.y, eyePos.y + 1.15);
        computeQuadBezierPoint(wt.fromPos, via, eyePos, st.posT, this.camera.position);
        this.controls.target.lerpVectors(wt.fromLook, lookTgt, st.lookT);
        const nextFov = wt.fromFov + (50 - wt.fromFov) * st.fovT;
        const nextNear = wt.fromNear + (0.04 - wt.fromNear) * st.posT;
        if (Math.abs(this.camera.fov - nextFov) > 0.04 || Math.abs(this.camera.near - nextNear) > 1e-4) {
          this.camera.fov = nextFov;
          this.camera.near = nextNear;
          this.camera.updateProjectionMatrix();
        }
        this.camera.lookAt(this.controls.target);
        this.atmosphere.setShadowFocus(pose.eyeX, pose.eyeZ, 4.8);
        this._syncPossessBannerUi(pose);
        if (rawT >= 1) this._walkInTrans = null;
        return;
      }

      if (Math.abs(this.camera.near - desiredNear) > 1e-5) {
        this.camera.near = desiredNear;
        this.camera.updateProjectionMatrix();
      }
      if (snap) {
        this.camera.position.copy(eyePos);
        this.controls.target.copy(lookTgt);
      } else {
        const posK = Math.min(1, dt * 16);
        const lookK = this._possessLookDragging ? Math.min(1, dt * 26) : Math.min(1, dt * 10);
        this.camera.position.lerp(eyePos, posK);
        this.controls.target.lerp(lookTgt, lookK);
      }
      this.camera.lookAt(this.controls.target);
      this.atmosphere.setShadowFocus(pose.eyeX, pose.eyeZ, 4.8);
      this._syncPossessBannerUi(pose);
    },

    _sampleTunnelFactor(tr) {
      if (!tr || !tr.active || tr.phase !== 'inside') return 0;
      const fwdX = Math.sin(tr.headYaw);
      const fwdZ = Math.cos(tr.headYaw);
      const check = (wx, wz) => {
        const { gx, gz } = worldToGrid(wx, wz);
        return isTunnelTile(this.state.getTile(gx, gz));
      };
      let w = 0;
      if (check(tr.headPos.x, tr.headPos.z)) w = 1.0;
      if (check(tr.headPos.x + fwdX * 0.82, tr.headPos.z + fwdZ * 0.82)) w = 1.0;
      if (check(tr.headPos.x - fwdX * 0.65, tr.headPos.z - fwdZ * 0.65)) w = Math.max(w, 0.8);
      return w;
    },

    _computeFollowPose(tr, tunnelT = 0, forceExterior = false) {
      const clampedX = Math.max(-9.2, Math.min(9.2, tr.headPos.x));
      const fwdX = Math.sin(tr.headYaw);
      const fwdZ = Math.cos(tr.headYaw);
      const useCab = !forceExterior && this.followCabView;
      const openPos = useCab
        ? new THREE.Vector3(clampedX + fwdX * 0.46, tr.headPos.y + 0.58, tr.headPos.z + fwdZ * 0.46)
        : new THREE.Vector3(clampedX - fwdX * 2.15, tr.headPos.y + 1.25, tr.headPos.z - fwdZ * 2.15);
      const openLook = useCab
        ? new THREE.Vector3(clampedX + fwdX * 4.2, tr.headPos.y + 0.46, tr.headPos.z + fwdZ * 4.2)
        : new THREE.Vector3(clampedX + fwdX * 1.4, tr.headPos.y + 0.35, tr.headPos.z + fwdZ * 1.4);
      const baseRate = useCab ? 8.5 : 4.5;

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
    },

    _snapFollowCamera(tr) {
      if (!tr || !tr.active) return;
      const pose = this._computeFollowPose(tr, this.tunnelCamBlend);
      this.camera.position.copy(pose.pos);
      this.controls.target.copy(pose.look);
      this.camera.lookAt(pose.look);
    },

    updateFollowCamera(dt) {
      const tr = this.trainSys.getActiveTrain();
      if (!tr || !tr.active) {
        this.toggleFollowCam(false);
        return;
      }
      if (tr.phase === 'wait') return;

      const targetTunnel = this._sampleTunnelFactor(tr);
      const blendRate = targetTunnel > this.tunnelCamBlend ? 7.5 : 4.2;
      this.tunnelCamBlend += (targetTunnel - this.tunnelCamBlend) * Math.min(1, dt * blendRate);

      const clampedX = Math.max(-9.2, Math.min(9.2, tr.headPos.x));
      const fwdX = Math.sin(tr.headYaw);
      const fwdZ = Math.cos(tr.headYaw);
      if (this.tunnelLight) {
        this.tunnelLight.position.set(clampedX + fwdX * 0.65, tr.headPos.y + 0.34, tr.headPos.z + fwdZ * 0.65);
        const tInt = this.tunnelCamBlend * 2.4;
        this.tunnelLight.intensity = tInt > 0.03 ? tInt : 0;
      }

      const aspect = window.innerWidth / Math.max(1, window.innerHeight);
      const baseFov = aspect < 1.25 ? Math.min(40, 28 * (1.28 / Math.max(0.75, aspect))) : 28;
      const cabBoost = this.followCabView ? 8.0 : 0;
      const nextFov = baseFov + cabBoost + this.tunnelCamBlend * 8.0;

      const inTunnelNow = this.tunnelCamBlend > 0.55;
      if (inTunnelNow !== this._lastBannerInTunnel) {
        this._lastBannerInTunnel = inTunnelNow;
        this.audio.setTunnelMuffle(inTunnelNow ? 1 : 0);
        const lbl = document.getElementById('follow-banner-text');
        if (lbl) {
          lbl.textContent = inTunnelNow
            ? '🚇 正在穿越山腹红砖隧道…'
            : (this.followCabView ? '🚂 驾驶室车头第一视角' : '🎥 正在随小电车巡游');
        }
      }

      const pose = this._computeFollowPose(tr, this.tunnelCamBlend);
      const wt = this._walkInTrans;
      if (wt && (wt.kind === 'follow_in' || wt.kind === 'follow_cab')) {
        wt.age += dt;
        const rawT = Math.min(1, wt.age / wt.duration);
        const st = evaluateWalkInTransition(rawT, wt.direction);
        const via = this._walkTmpVia || (this._walkTmpVia = new THREE.Vector3());
        if (wt.kind === 'follow_cab') {
          computeTrainLocalPoint(tr.headPos, tr.headYaw, wt.sideSign * 0.68, 0.92, -0.35, via);
        } else {
          via.lerpVectors(wt.fromPos, pose.pos, 0.5);
          via.y = Math.max(via.y, pose.pos.y + 1.5);
        }
        computeQuadBezierPoint(wt.fromPos, via, pose.pos, st.posT, this.camera.position);
        this.controls.target.lerpVectors(wt.fromLook, pose.look, st.lookT);
        const curFov = wt.fromFov + (nextFov - wt.fromFov) * st.fovT;
        const curNear = wt.fromNear + (0.05 - wt.fromNear) * st.posT;
        if (Math.abs(this.camera.fov - curFov) > 0.04 || Math.abs(this.camera.near - curNear) > 1e-4) {
          this.camera.fov = curFov;
          this.camera.near = curNear;
          this.camera.updateProjectionMatrix();
        }
        this.camera.lookAt(this.controls.target);
        if (rawT >= 1) this._walkInTrans = null;
        return;
      }

      if (Math.abs(this.camera.fov - nextFov) > 0.05 || Math.abs(this.camera.near - 0.05) > 1e-4) {
        this.camera.fov += (nextFov - this.camera.fov) * Math.min(1, dt * 8);
        this.camera.near = 0.05;
        this.camera.updateProjectionMatrix();
      }

      const lerpK = Math.min(1, dt * pose.lerpRate);
      this.camera.position.lerp(pose.pos, lerpK);
      this.controls.target.lerp(pose.look, lerpK);
      this.camera.lookAt(this.controls.target);
    },
  });
}
