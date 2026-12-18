import * as THREE from 'three';
import { GRID_SIZE, LEVEL_H } from './constants.js';
import {
  gridToWorld,
  worldToGrid,
  isTunnelTile,
  isInsideBottle,
} from './railGraph.js';
import { computeCabinCameraPose } from './trainCabinRig.js';
import { syncTopBannerBodyClass, stepPossessLookReturn, pickNextPossessionVillager } from './uxHelpers.js';
import { isIntroScreenOpen } from './introScreen.js';

export function installAppCameraMethods(proto) {
  Object.assign(proto, {
    startCameraTween(toPos, toTarget, duration = 0.45) {
      this.camTween = {
        fromPos: this.camera.position.clone(),
        fromTarget: this.controls.target.clone(),
        toPos: toPos.clone(),
        toTarget: toTarget.clone(),
        age: 0,
        duration: Math.max(0.12, duration),
      };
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
      } else if (!next && this.followCam) {
        this.camera.position.copy(this.savedCameraPos);
        this.controls.target.copy(this.savedCameraTarget);
      }
      this.followCam = next;
      this.controls.enabled = !next;
      if (next) {
        this.camera.near = 0.05;
        this.camera.updateProjectionMatrix();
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
        if (tr?.active && tr.phase !== 'wait') this._snapFollowCamera(tr);
      } else {
        this.tunnelCamBlend = 0;
        this._lastBannerInTunnel = false;
        this.audio.setTunnelMuffle(0);
        if (this.tunnelLight) {
          this.tunnelLight.intensity = 0;
          this.tunnelLight.visible = false;
        }
        this.camera.near = 0.1;
        this.onWindowResize();
      }
      document.getElementById('follow-banner').classList.toggle('hidden', !next);
      document.getElementById('btn-follow').classList.toggle('active', next);
      syncTopBannerBodyClass();
      if (!next) {
        this.atmosphere.setShadowFocus(0, 0, 10.2);
        this.requestShadowRefresh();
        this.startCameraTween(this.savedCameraPos, this.savedCameraTarget, 0.42);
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
      this.camera.near = 0.04;
      if (!wasAlreadyPossessing) {
        this.camera.fov = 50;
      }
      this.camera.updateProjectionMatrix();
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
      this.updatePossessedCamera(0, true);
      this.requestShadowRefresh();
      return true;
    },

    exitPossessionMode(reasonToast = null, opts = {}) {
      if (!this.possessedVillager) return;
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
        this.tunnelLight.visible = false;
      }

      this.camera.near = this._savedPossessNear ?? 0.1;
      this._savedPossessNear = null;
      this.onWindowResize();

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
        this.camera.position.copy(this.savedCameraPos);
        this.controls.target.copy(this.savedCameraTarget);
        this.camTween = null;
      } else {
        this.startCameraTween(this.savedCameraPos, this.savedCameraTarget, 0.48);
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
        this.tunnelLight.visible = false;
      }
      const pose = this.trainSys.getPossessedPose();
      if (pose) {
        this._syncPossessBannerUi(pose);
      }
      this.updatePossessedCamera(0, true);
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

    _syncPossessTunnelFx(tr, dt, snap = false) {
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
          this.tunnelLight.intensity = tInt;
          this.tunnelLight.visible = tInt > 0.03;
        }
        const inTunnelNow = this.tunnelCamBlend > 0.55;
        if (inTunnelNow !== this._lastBannerInTunnel) {
          this._lastBannerInTunnel = inTunnelNow;
          this.audio?.setTunnelMuffle?.(inTunnelNow ? 1 : 0);
        }
      } else {
        this.tunnelCamBlend = snap ? 0 : Math.max(0, this.tunnelCamBlend - dt * 5.0);
        if (this.tunnelLight) {
          const tInt = this.tunnelCamBlend * 2.4;
          this.tunnelLight.intensity = tInt;
          this.tunnelLight.visible = tInt > 0.03;
        }
        if (this._lastBannerInTunnel && this.tunnelCamBlend <= 0.25) {
          this._lastBannerInTunnel = false;
          this.audio?.setTunnelMuffle?.(0);
        }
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

      const desiredNear = (pose.phase === 'ride' && pose.rideViewMode === 'cabin') ? 0.025 : 0.04;
      if (Math.abs(this.camera.near - desiredNear) > 1e-5) {
        this.camera.near = desiredNear;
        this.camera.updateProjectionMatrix();
      }

      if (pose.phase === 'ride' && pose.rideViewMode === 'cabin' && pose.carPos) {
        this._syncPossessTunnelFx(pose.rideTrain, dt, snap);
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

      if (pose.phase === 'ride' && pose.rideViewMode === 'exterior' && pose.rideTrain) {
        this._syncPossessTunnelFx(pose.rideTrain, dt, snap);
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

      this._syncPossessTunnelFx(null, dt, snap);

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
        this.tunnelLight.intensity = tInt;
        this.tunnelLight.visible = tInt > 0.03;
      }

      const aspect = window.innerWidth / Math.max(1, window.innerHeight);
      const baseFov = aspect < 1.25 ? Math.min(40, 28 * (1.28 / Math.max(0.75, aspect))) : 28;
      const nextFov = baseFov + this.tunnelCamBlend * 8.0;
      if (Math.abs(this.camera.fov - nextFov) > 0.05) {
        this.camera.fov = nextFov;
        this.camera.updateProjectionMatrix();
      }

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
      const lerpK = Math.min(1, dt * pose.lerpRate);
      this.camera.position.lerp(pose.pos, lerpK);
      this.controls.target.lerp(pose.look, lerpK);
      this.camera.lookAt(this.controls.target);
    },
  });
}
