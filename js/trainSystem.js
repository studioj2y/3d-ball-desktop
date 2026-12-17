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
  worldToGrid,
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
import { createVolumetricBeamMaterial, applyWatercolorToon } from './meshBuilder.js';
import { onTwos, MOTION_EASE } from './motionAndQuality.js';
import { isWalkableRoadTile, getRoadWalkLevel, canStepBetweenRoadTiles, sampleRoadSurfaceY } from './sceneRules.js';
import {
  STATION_WAIT_TIMEOUT_SEC,
  buildVillagerWalkPath,
  pickVillagerProfile,
  computeVillagerLaneOffset,
  stepVillagerBehavior,
  buildReversedPushPullTrail,
  resolveVillagerCollisions,
  createPossessionState,
  buildWanderRoute,
  shouldYieldAtCrossing,
  pickRideCarIndex,
  computeStopsToRide,
  findStationAlightRoadCell,
  evaluateStationStopAction,
  cycleRideAlightIntent,
  toggleRideViewMode,
} from './uxHelpers.js';
import { TrainCabinRig } from './trainCabinRig.js';

function _trWrapAngle(rad) {
  if (!Number.isFinite(rad)) return 0;
  return ((((rad + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI;
}

function _trCountRailStations(state) {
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

function _trAttachEndLights(car, skin, zDir, trainId) {
  const headlightMat = new THREE.MeshLambertMaterial({
    color: '#fff8d4',
    emissive: '#ffe68a',
    emissiveIntensity: 0.9,
  });
  const hlY = skin.isSteam && zDir > 0 ? 0.25 : 0.17;
  const hl = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 8), headlightMat);
  hl.position.set(0, hlY, zDir * 0.365);
  hl.castShadow = false;
  hl.receiveShadow = false;
  hl.userData = { interactType: 'train', trainId };
  car.add(hl);

  const tailLightMat = new THREE.MeshLambertMaterial({
    color: '#7a1c24',
    emissive: '#ff3838',
    emissiveIntensity: 0.05,
  });
  const tlY = skin.isSteam && zDir > 0 ? 0.095 : 0.145;
  const tlZ = zDir * (skin.isSteam && zDir > 0 ? 0.356 : 0.364);
  for (const sx of [-0.105, 0.105]) {
    const tl = new THREE.Mesh(new THREE.SphereGeometry(0.020, 6, 6), tailLightMat);
    tl.position.set(sx, tlY, tlZ);
    tl.castShadow = false;
    tl.receiveShadow = false;
    tl.userData = { interactType: 'train', trainId };
    car.add(tl);
  }

  const beamMat = createVolumetricBeamMaterial('#ffeaa1', 0.02);
  const coneGeo = new THREE.ConeGeometry(0.24, 1.35, 10, 1, true);
  coneGeo.translate(0, -0.675, 0);
  coneGeo.rotateX(zDir > 0 ? -Math.PI / 2 : Math.PI / 2);
  const beamMesh = new THREE.Mesh(coneGeo, beamMat);
  beamMesh.position.set(0, 0.18, zDir * 0.38);
  beamMesh.visible = false;
  beamMesh.castShadow = false;
  beamMesh.receiveShadow = false;
  beamMesh.raycast = () => {};
  car.add(beamMesh);

  const headSpot = new THREE.SpotLight('#ffe8a6', 0, 5.8, Math.PI * 0.25, 0.72, 1.6);
  headSpot.castShadow = false;
  headSpot.visible = false;
  headSpot.position.set(0, 0.22, zDir * 0.38);
  headSpot.target.position.set(0, 0.05, zDir * 3.2);
  car.add(headSpot);
  car.add(headSpot.target);

  return { headlightMat, tailLightMat, beamMat, beamMesh, headSpot };
}

function _trSetEndLightState(endRig, isLeading, lightGain, carAlpha) {
  if (!endRig) return;
  if (endRig.headlightMat) {
    endRig.headlightMat.emissiveIntensity = isLeading ? (0.85 + lightGain * 1.35) : 0.04;
  }
  if (endRig.tailLightMat) {
    endRig.tailLightMat.emissiveIntensity = isLeading ? 0.04 : (1.25 + lightGain * 1.45);
  }
  if (endRig.beamMat) {
    const beamOp = isLeading ? lightGain * 0.24 * carAlpha : 0;
    endRig.beamMat.uniforms.uOpacity.value = beamOp;
    if (endRig.beamMesh) endRig.beamMesh.visible = beamOp > 0.01;
  }
  if (endRig.headSpot) {
    const hsInt = isLeading ? lightGain * 3.8 * carAlpha : 0;
    endRig.headSpot.intensity = hsInt;
    endRig.headSpot.visible = hsInt > 0.03;
  }
}

function createCarMesh(skin, isLead, trainId, opts = {}) {
  const car = new THREE.Group();
  const hasCab = opts.hasCab !== undefined ? Boolean(opts.hasCab) : isLead;
  const dualCab = Boolean(opts.dualCab);

  const primaryMat = new THREE.MeshBasicMaterial({ color: skin.primary });
  const secondaryMat = new THREE.MeshBasicMaterial({ color: skin.secondary });
  const roofMat = new THREE.MeshBasicMaterial({ color: skin.roof });
  const accentMat = new THREE.MeshBasicMaterial({ color: skin.accent });
  const darkMat = new THREE.MeshBasicMaterial({ color: '#2b2e33' });
  const extraMats = [];
  const mkMat = hex => {
    const m = new THREE.MeshBasicMaterial({ color: hex });
    extraMats.push(m);
    return m;
  };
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
    // 日系复古海滨电车厢（精雕转向架滚轮、内凹窗框中柱、丸形头标与菱形受电弓）
    const underframe = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.04, 0.70), darkMat);
    underframe.position.y = 0.075;
    bodyParts.push(underframe);

    const wheelMat = mkMat('#464a52');
    const wheelGeo = new THREE.CylinderGeometry(0.036, 0.036, 0.022, 8);
    wheelGeo.rotateZ(Math.PI / 2);
    for (const bz of [-0.21, 0.21]) {
      const bogie = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.055, 0.18), darkMat);
      bogie.position.set(0, 0.052, bz);
      bodyParts.push(bogie);
      for (const az of [-0.048, 0.048]) {
        for (const sx of [-0.122, 0.122]) {
          const wh = new THREE.Mesh(wheelGeo, wheelMat);
          wh.position.set(sx, 0.036, bz + az);
          bodyParts.push(wh);
        }
      }
    }
    for (const cz of [-0.372, 0.372]) {
      const coupler = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.026, 0.045), darkMat);
      coupler.position.set(0, 0.068, cz);
      bodyParts.push(coupler);
    }

    // 下裙饰条 + 下半车身 + 上半奶油车身 + 金色腰线
    const skirtTrim = new THREE.Mesh(new THREE.BoxGeometry(0.334, 0.022, 0.724), darkMat);
    skirtTrim.position.y = 0.095;
    bodyParts.push(skirtTrim);

    const lowerBody = new THREE.Mesh(new THREE.BoxGeometry(0.33, 0.145, 0.72), primaryMat);
    lowerBody.position.y = 0.155;
    bodyParts.push(lowerBody);

    const upperBody = new THREE.Mesh(new THREE.BoxGeometry(0.324, 0.155, 0.705), secondaryMat);
    upperBody.position.y = 0.305;
    bodyParts.push(upperBody);

    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.338, 0.024, 0.728), accentMat);
    stripe.position.y = 0.228;
    bodyParts.push(stripe);

    // 侧面车门细槽 + 内凹深色窗框 + 暖光车窗 + 中柱
    for (const dz of [-0.115, 0.115]) {
      const seam = new THREE.Mesh(new THREE.BoxGeometry(0.333, 0.24, 0.010), darkMat);
      seam.position.set(0, 0.225, dz);
      bodyParts.push(seam);
    }
    for (const wz of [-0.21, 0, 0.21]) {
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.332, 0.106, 0.152), darkMat);
      frame.position.set(0, 0.31, wz);
      bodyParts.push(frame);

      const sideWin = new THREE.Mesh(new THREE.BoxGeometry(0.338, 0.092, 0.136), winMat);
      sideWin.position.set(0, 0.31, wz);
      winParts.push(sideWin);

      const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.340, 0.094, 0.012), secondaryMat);
      mullion.position.set(0, 0.31, wz);
      bodyParts.push(mullion);
    }

    // 前后挡风玻璃框 + 中柱 + 遮阳眉檐
    const endFrame = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.112, 0.718), darkMat);
    endFrame.position.set(0, 0.31, 0);
    bodyParts.push(endFrame);

    const endWin = new THREE.Mesh(new THREE.BoxGeometry(0.215, 0.096, 0.722), winMat);
    endWin.position.set(0, 0.31, 0);
    winParts.push(endWin);

    const endPillar = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.102, 0.726), secondaryMat);
    endPillar.position.set(0, 0.31, 0);
    bodyParts.push(endPillar);

    for (const bz of [-0.362, 0.362]) {
      const brow = new THREE.Mesh(new THREE.BoxGeometry(0.31, 0.020, 0.045), roofMat);
      brow.position.set(0, 0.378, bz);
      bodyParts.push(brow);
    }

    // 驾驶室前端（两节对称车厢前后均配；单节双头车厢前后两端均配）与受电弓
    const addEndCabDetails = zSign => {
      const headRimMat = mkMat('#e65242');
      const headFaceMat = mkMat('#f7e4a1');
      const boardMat = mkMat('#26303d');

      const headRim = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.012, 12), headRimMat);
      headRim.rotation.x = Math.PI / 2;
      headRim.position.set(0, 0.218, zSign * 0.364);
      bodyParts.push(headRim);

      const headFace = new THREE.Mesh(new THREE.CylinderGeometry(0.031, 0.031, 0.015, 12), headFaceMat);
      headFace.rotation.x = Math.PI / 2;
      headFace.position.set(0, 0.218, zSign * 0.365);
      bodyParts.push(headFace);

      const destBoard = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.024, 0.014), boardMat);
      destBoard.position.set(0, 0.368, zSign * 0.358);
      bodyParts.push(destBoard);

      const hlBezel = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.046, 0.020, 10), accentMat);
      hlBezel.rotation.x = Math.PI / 2;
      hlBezel.position.set(0, 0.17, zSign * 0.362);
      bodyParts.push(hlBezel);
    };
    if (hasCab) addEndCabDetails(1);
    if (dualCab) addEndCabDetails(-1);

    // 弧形桶拱车顶 + 雨槽边饰 + 双冷气机箱 + 通风帽
    const roofDeck = new THREE.Mesh(new THREE.BoxGeometry(0.328, 0.024, 0.70), roofMat);
    roofDeck.position.y = 0.392;
    bodyParts.push(roofDeck);

    const roofCrown = new THREE.Mesh(new THREE.CylinderGeometry(0.162, 0.162, 0.695, 10), roofMat);
    roofCrown.rotation.x = Math.PI / 2;
    roofCrown.scale.set(1.0, 1.0, 0.26);
    roofCrown.position.y = 0.402;
    bodyParts.push(roofCrown);

    for (const gx of [-0.164, 0.164]) {
      const gutter = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.016, 0.705), darkMat);
      gutter.position.set(gx, 0.388, 0);
      bodyParts.push(gutter);
    }
    for (const az of [-0.02, 0.18]) {
      const acPod = new THREE.Mesh(new THREE.BoxGeometry(0.175, 0.038, 0.145), secondaryMat);
      acPod.position.set(0, 0.448, az);
      bodyParts.push(acPod);
      const acVent = new THREE.Mesh(new THREE.BoxGeometry(0.182, 0.018, 0.105), darkMat);
      acVent.position.set(0, 0.446, az);
      bodyParts.push(acVent);
    }
    for (const vz of [-0.28, 0.29]) {
      const ventCap = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.028, 0.022, 8), roofMat);
      ventCap.position.set(0, 0.442, vz);
      bodyParts.push(ventCap);
    }

    // 菱形集电弓 + 白色绝缘瓷瓶 + 双受电滑板（双节对称车厢前后节均配，保证正反向视觉对称）
    if (hasCab) {
      const insulMat = mkMat('#f4f0e8');
      const pantoBase = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.016, 0.15), darkMat);
      pantoBase.position.set(0, 0.436, -0.21);
      bodyParts.push(pantoBase);
      for (const ix of [-0.055, 0.055]) {
        for (const iz of [-0.055, 0.055]) {
          const ins = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.012, 0.024, 6), insulMat);
          ins.position.set(ix, 0.425, -0.21 + iz);
          bodyParts.push(ins);
        }
      }
      for (const sx of [-0.052, 0.052]) {
        const lowerArm = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.068, 0.012), darkMat);
        lowerArm.position.set(sx, 0.464, -0.232);
        lowerArm.rotation.x = -0.58;
        bodyParts.push(lowerArm);

        const upperArm = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.068, 0.012), darkMat);
        upperArm.position.set(sx, 0.506, -0.228);
        upperArm.rotation.x = 0.58;
        bodyParts.push(upperArm);
      }
      for (const pz of [-0.225, -0.195]) {
        const bow = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.010, 0.014), accentMat);
        bow.position.set(0, 0.530, pz);
        bodyParts.push(bow);
      }
    }
  }

  const bodyMat = applyWatercolorToon(new THREE.MeshLambertMaterial({ vertexColors: true }), {
    vibrant: true,
    sheen: 0.36,
    gloss: 46.0,
  });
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
  for (const m of extraMats) m.dispose();

  // 头灯、双点红尾灯与柔和体积光束（不投射阴影、外围羽化，配真实聚光灯）
  const frontEnd = (hasCab || isLead) ? _trAttachEndLights(car, skin, 1, trainId) : null;
  const rearEnd = dualCab ? _trAttachEndLights(car, skin, -1, trainId) : null;

  const fadeMats = [bodyMat, winMat];
  if (frontEnd?.headlightMat) fadeMats.push(frontEnd.headlightMat);
  if (frontEnd?.tailLightMat) fadeMats.push(frontEnd.tailLightMat);
  if (rearEnd?.headlightMat) fadeMats.push(rearEnd.headlightMat);
  if (rearEnd?.tailLightMat) fadeMats.push(rearEnd.tailLightMat);

  const shadowMeshes = bodyMesh ? [bodyMesh] : [];

  return {
    group: car,
    winMat,
    frontEnd,
    rearEnd,
    beamMat: frontEnd?.beamMat || null,
    beamMesh: frontEnd?.beamMesh || null,
    headSpot: frontEnd?.headSpot || null,
    fadeMats,
    shadowMeshes,
  };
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

export const _TS_VILLAGER_THEMES = [
  { coat: '#d47c62', lower: '#3d4f68', hair: '#3b2d28', hat: null, hatStyle: null, scarf: '#efe4d0' },
  { coat: '#7fa88e', lower: '#4a4e58', hair: '#4a352a', hat: '#e3c48a', hatStyle: 'sunhat', scarf: null },
  { coat: '#d9c5a0', lower: '#4e463f', hair: '#2e2725', hat: '#4f627d', hatStyle: 'beret', scarf: '#c85a46' },
  { coat: '#c98a9a', lower: '#3c4559', hair: '#2c2524', hat: null, hatStyle: 'bun', scarf: '#f2e8d5' },
  { coat: '#74a9cf', lower: '#3a4a63', hair: '#312622', hat: '#f2c94c', hatStyle: 'kidcap', scarf: null, backpack: '#d96b59' },
  // 夏日祭浴衣主题（5-6 成人浴衣，7 儿童浴衣）
  { coat: '#2f4b78', lower: '#29426b', hair: '#2a2423', hat: null, hatStyle: 'bun', scarf: null, obi: '#f2c14e', isYukata: true },
  { coat: '#e37b78', lower: '#d66b69', hair: '#332824', hat: null, hatStyle: null, scarf: null, obi: '#f7eed8', isYukata: true },
  { coat: '#5ba8b8', lower: '#4c93a3', hair: '#2c2420', hat: '#fbf5e8', hatStyle: 'hachimaki', scarf: null, obi: '#eb5e48', isYukata: true },
];

const _TR_VILLAGER_GEO_CACHE = new Array(_TS_VILLAGER_THEMES.length).fill(null);
let _TR_VILLAGER_SHADOW_GEO = null;
let _TR_PHONE_PROP_GEO = null;
let _TR_DRINK_PROP_GEO = null;
let _TR_FLASH_TEX = null;

function _trGetPhonePropGeo() {
  if (_TR_PHONE_PROP_GEO) return _TR_PHONE_PROP_GEO;
  const parts = [];
  const mats = [];
  const mk = hex => {
    const m = new THREE.MeshBasicMaterial({ color: hex });
    mats.push(m);
    return m;
  };
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.036, 0.007), mk('#2e3440'));
  parts.push(body);
  const screen = new THREE.Mesh(new THREE.BoxGeometry(0.017, 0.028, 0.002), mk('#cdefff'));
  screen.position.set(0, 0, -0.004);
  parts.push(screen);
  const lens = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.007, 0.002), mk('#f4f7fc'));
  lens.position.set(0.004, 0.010, 0.004);
  parts.push(lens);

  const dummyMat = new THREE.MeshBasicMaterial();
  const merged = _trMergeMeshes(parts, dummyMat, true);
  dummyMat.dispose();
  for (const m of mats) m.dispose();
  if (merged?.geometry) {
    merged.geometry.userData.sharedCache = true;
    _TR_PHONE_PROP_GEO = merged.geometry;
  }
  return _TR_PHONE_PROP_GEO;
}

function _trGetDrinkPropGeo() {
  if (_TR_DRINK_PROP_GEO) return _TR_DRINK_PROP_GEO;
  const parts = [];
  const mats = [];
  const mk = hex => {
    const m = new THREE.MeshBasicMaterial({ color: hex });
    mats.push(m);
    return m;
  };
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.013, 0.036, 7), mk('#8ad9e6'));
  parts.push(body);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.010, 0.010, 7), mk('#a6e5ef'));
  neck.position.set(0, 0.022, 0);
  parts.push(neck);
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.006, 7), mk('#f7eed8'));
  cap.position.set(0, 0.029, 0);
  parts.push(cap);

  const dummyMat = new THREE.MeshBasicMaterial();
  const merged = _trMergeMeshes(parts, dummyMat, true);
  dummyMat.dispose();
  for (const m of mats) m.dispose();
  if (merged?.geometry) {
    merged.geometry.userData.sharedCache = true;
    _TR_DRINK_PROP_GEO = merged.geometry;
  }
  return _TR_DRINK_PROP_GEO;
}

function _trGetFlashTexture() {
  if (_TR_FLASH_TEX) return _TR_FLASH_TEX;
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(32, 32, 1, 32, 32, 30);
    grad.addColorStop(0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.24, 'rgba(255, 250, 224, 0.92)');
    grad.addColorStop(0.55, 'rgba(255, 232, 168, 0.36)');
    grad.addColorStop(1, 'rgba(255, 232, 168, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);

    // 十字星芒高光
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.beginPath();
    ctx.moveTo(32, 4);
    ctx.lineTo(35, 29);
    ctx.lineTo(60, 32);
    ctx.lineTo(35, 35);
    ctx.lineTo(32, 60);
    ctx.lineTo(29, 35);
    ctx.lineTo(4, 32);
    ctx.lineTo(29, 29);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  _TR_FLASH_TEX = tex;
  return _TR_FLASH_TEX;
}

function _trGetVillagerShadowGeo() {
  if (!_TR_VILLAGER_SHADOW_GEO) {
    const geo = new THREE.CircleGeometry(0.066, 10);
    geo.rotateX(-Math.PI / 2);
    geo.userData.sharedCache = true;
    _TR_VILLAGER_SHADOW_GEO = geo;
  }
  return _TR_VILLAGER_SHADOW_GEO;
}

function _trGetVillagerGeo(archetypeIdx) {
  const idx = archetypeIdx % _TS_VILLAGER_THEMES.length;
  if (_TR_VILLAGER_GEO_CACHE[idx]) return _TR_VILLAGER_GEO_CACHE[idx];

  const cfg = _TS_VILLAGER_THEMES[idx];
  const parts = [];
  const mats = [];
  const mkMat = hex => {
    const m = new THREE.MeshBasicMaterial({ color: hex });
    mats.push(m);
    return m;
  };
  const addPart = (geom, hex, px, py, pz, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(geom, mkMat(hex));
    m.position.set(px, py, pz);
    m.rotation.set(rx, ry, rz);
    parts.push(m);
    return m;
  };

  // 下装 + 上衣外套 + 领饰 / 浴衣腰带与宽袖
  addPart(new THREE.CylinderGeometry(0.040, 0.046, 0.054, 8), cfg.lower, 0, 0.027, 0);
  addPart(new THREE.CylinderGeometry(0.038, 0.050, 0.090, 8), cfg.coat, 0, 0.095, 0);
  if (cfg.obi) {
    addPart(new THREE.CylinderGeometry(0.047, 0.049, 0.026, 8), cfg.obi, 0, 0.068, 0);
    addPart(new THREE.BoxGeometry(0.038, 0.032, 0.018), cfg.obi, 0, 0.072, -0.046);
  }
  if (cfg.scarf) {
    addPart(new THREE.TorusGeometry(0.033, 0.010, 5, 10), cfg.scarf, 0, 0.132, 0.002, Math.PI / 2, 0, 0);
  }

  // 左右垂臂
  const sleeveR = cfg.isYukata ? 0.0145 : 0.012;
  for (const sx of [-0.049, 0.049]) {
    addPart(new THREE.CylinderGeometry(sleeveR, cfg.isYukata ? 0.015 : 0.010, 0.062, 6), cfg.coat, sx, 0.104, 0.004, -0.1, 0, sx < 0 ? 0.12 : -0.12);
  }

  // 头部、双眼与发型/帽子
  addPart(new THREE.SphereGeometry(0.042, 9, 8), '#f6d8bf', 0, 0.172, 0);
  for (const ex of [-0.014, 0.014]) {
    addPart(new THREE.SphereGeometry(0.0048, 5, 5), '#262124', ex, 0.174, 0.038);
  }
  addPart(
    new THREE.SphereGeometry(0.045, 9, 7, 0, Math.PI * 2, 0, Math.PI * 0.62),
    cfg.hair,
    0,
    0.176,
    -0.005,
    -0.24,
    0,
    0
  );
  addPart(new THREE.BoxGeometry(0.064, 0.044, 0.026), cfg.hair, 0, 0.164, -0.029);

  if (cfg.hatStyle === 'sunhat' && cfg.hat) {
    addPart(new THREE.CylinderGeometry(0.064, 0.068, 0.009, 10), cfg.hat, 0, 0.200, -0.003, -0.08, 0, 0);
    addPart(new THREE.CylinderGeometry(0.035, 0.044, 0.024, 9), cfg.hat, 0, 0.214, -0.003, -0.08, 0, 0);
    addPart(new THREE.BoxGeometry(0.028, 0.034, 0.016), '#9e754f', 0.044, 0.084, -0.01);
  } else if (cfg.hatStyle === 'beret' && cfg.hat) {
    addPart(new THREE.CylinderGeometry(0.052, 0.044, 0.020, 9), cfg.hat, 0.007, 0.206, -0.004, 0, 0, -0.20);
  } else if (cfg.hatStyle === 'bun') {
    addPart(new THREE.SphereGeometry(0.020, 7, 6), cfg.hair, 0, 0.194, -0.042);
    addPart(new THREE.TorusGeometry(0.014, 0.004, 4, 8), '#f0a6ba', 0, 0.192, -0.032, 0.3, 0, 0);
  } else if (cfg.hatStyle === 'kidcap' && cfg.hat) {
    addPart(new THREE.SphereGeometry(0.047, 9, 6, 0, Math.PI * 2, 0, Math.PI * 0.56), cfg.hat, 0, 0.180, 0.002, 0.08, 0, 0);
    addPart(new THREE.CylinderGeometry(0.032, 0.036, 0.006, 8, 1, false, -0.9, 1.8), cfg.hat, 0, 0.190, 0.032, 0.16, 0, 0);
  } else if (cfg.hatStyle === 'hachimaki' && cfg.hat) {
    addPart(new THREE.TorusGeometry(0.043, 0.006, 5, 12), cfg.hat, 0, 0.186, 0.001, Math.PI / 2 - 0.12, 0, 0);
    addPart(new THREE.BoxGeometry(0.016, 0.014, 0.014), cfg.obi || '#e65548', -0.038, 0.186, -0.022);
  }
  if (cfg.backpack) {
    addPart(new THREE.BoxGeometry(0.054, 0.068, 0.028), cfg.backpack, 0, 0.102, -0.052);
  }

  const dummyMat = new THREE.MeshBasicMaterial();
  const mergedBody = _trMergeMeshes(parts, dummyMat, true);
  dummyMat.dispose();
  for (const m of mats) m.dispose();

  const geo = mergedBody ? mergedBody.geometry : null;
  if (geo) {
    geo.userData.sharedCache = true;
    _TR_VILLAGER_GEO_CACHE[idx] = geo;
  }
  return geo;
}

function _trBuildRowboatMesh(sharedMat) {
  const parts = [];
  const mats = [];
  const mkMat = hex => {
    const m = new THREE.MeshBasicMaterial({ color: hex });
    mats.push(m);
    return m;
  };
  const addPart = (geom, hex, px, py, pz, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
    const m = new THREE.Mesh(geom, mkMat(hex));
    m.position.set(px, py, pz);
    m.rotation.set(rx, ry, rz);
    m.scale.set(sx, sy, sz);
    parts.push(m);
  };

  // 微缩和船：流线型木船体 + 弦缘木边 + 弧形竹编蓬 + 船头小灯笼 + 双桨
  addPart(new THREE.CylinderGeometry(0.11, 0.075, 0.44, 8), '#9a6239', 0, 0.025, 0, Math.PI / 2, 0, 0, 1.0, 1.0, 0.45);
  addPart(new THREE.BoxGeometry(0.18, 0.018, 0.32), '#c48f5c', 0, 0.044, 0);
  addPart(new THREE.BoxGeometry(0.16, 0.024, 0.05), '#78492a', 0, 0.058, 0.16, -0.35, 0, 0);
  addPart(new THREE.BoxGeometry(0.15, 0.024, 0.05), '#78492a', 0, 0.056, -0.16, 0.30, 0, 0);

  // 竹蓬船舱与暖黄提灯
  addPart(new THREE.CylinderGeometry(0.088, 0.088, 0.18, 8, 1, false, 0, Math.PI), '#efe3ca', 0, 0.054, -0.02, Math.PI / 2, 0, Math.PI / 2);
  addPart(new THREE.BoxGeometry(0.17, 0.018, 0.19), '#b58754', 0, 0.054, -0.02);
  addPart(new THREE.SphereGeometry(0.020, 6, 6), '#ffd478', 0, 0.084, 0.17);

  // 左右木桨
  for (const sx of [-1, 1]) {
    addPart(new THREE.CylinderGeometry(0.006, 0.006, 0.22, 5), '#b88652', sx * 0.12, 0.042, 0.02, 0.2, 0, sx * 1.12);
    addPart(new THREE.BoxGeometry(0.024, 0.055, 0.008), '#9b6b3e', sx * 0.21, 0.006, 0.03, 0.2, 0, sx * 1.12);
  }

  const mesh = _trMergeMeshes(parts, sharedMat, true);
  for (const m of mats) m.dispose();
  return mesh;
}

function _trBuildSeagullGeometries() {
  const dummyMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const mats = [];
  const mkMat = hex => {
    const m = new THREE.MeshBasicMaterial({ color: hex });
    mats.push(m);
    return m;
  };
  const bodyParts = [];
  const addB = (geom, hex, px, py, pz, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
    const m = new THREE.Mesh(geom, mkMat(hex));
    m.position.set(px, py, pz);
    m.rotation.set(rx, ry, rz);
    m.scale.set(sx, sy, sz);
    bodyParts.push(m);
  };
  // 流线雪白躯干 + 浅灰背羽 + 小橙喙 + 尾扇
  addB(new THREE.SphereGeometry(0.032, 7, 6), '#ffffff', 0, 0, 0, 0, 0, 0, 0.78, 0.72, 2.25);
  addB(new THREE.SphereGeometry(0.024, 6, 5), '#eef4f8', 0, 0.012, 0.052);
  addB(new THREE.ConeGeometry(0.009, 0.028, 5), '#f29f46', 0, 0.008, 0.082, Math.PI / 2, 0, 0);
  addB(new THREE.BoxGeometry(0.042, 0.010, 0.045), '#d4dde6', 0, 0.006, -0.072);

  const bodyMerged = _trMergeMeshes(bodyParts, dummyMat, true);
  const bodyGeo = bodyMerged ? bodyMerged.geometry : new THREE.BoxGeometry(0.05, 0.04, 0.16);

  // 折角海鸥双节翼 + 浅灰翼梢
  const wingParts = [];
  const inner = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.013, 0.058), mkMat('#f7f9fb'));
  inner.position.set(0.05, 0.008, 0);
  inner.rotation.z = 0.14;
  wingParts.push(inner);

  const outer = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.010, 0.044), mkMat('#cad5e0'));
  outer.position.set(0.135, -0.002, -0.012);
  outer.rotation.set(0, -0.22, -0.18);
  wingParts.push(outer);

  const wingMerged = _trMergeMeshes(wingParts, dummyMat, true);
  const wingGeo = wingMerged ? wingMerged.geometry : new THREE.BoxGeometry(0.16, 0.015, 0.06);

  for (const m of mats) m.dispose();
  dummyMat.dispose();
  return { bodyGeo, wingGeo };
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

  buildVisuals() {
    while (this.root.children.length > 0) {
      this.root.remove(this.root.children[0]);
    }
    this.cars = [];
    this._suppressedCar = null;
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
      const outsideDist = Math.max(0, Math.abs(c.group.position.x) - 6.95);
      const carAlpha = outsideDist > 0 ? Math.max(0, 1 - outsideDist / 3.0) : 1;
      setCarAlpha(c, carAlpha);
      if (c === this._suppressedCar) {
        c.group.visible = false;
      }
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

    // 蒸汽机车噗噗冒白烟（仅从机车本节烟囱冒出）
    const steamCar = this.cars[0];
    const steamPos = steamCar ? steamCar.group.position : this.headPos;
    const steamYaw = steamCar ? steamCar.group.rotation.y : this.headYaw;
    if (this.skin.isSteam && speedMult > 0.05 && this.stopTimer <= 0 && Math.abs(steamPos.x) < _TS_STEAM_CUTOFF_X) {
      this.smokeTimer += dt * (0.8 + speedMult);
      if (this.smokeTimer >= 0.24) {
        this.smokeTimer = 0;
        if (callbacks?.onSteamPuff) {
          const sx = steamPos.x + Math.sin(steamYaw) * 0.24;
          const sz = steamPos.z + Math.cos(steamYaw) * 0.24;
          callbacks.onSteamPuff(sx, steamPos.y + 0.48, sz);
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
    this.villagers = [];
    this.villagerArchInsts = [];
    this.villagerShadowInst = null;
    this.villagerPhoneInst = null;
    this.villagerDrinkInst = null;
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
  }

  dispose() {
    this._restoreHiddenRideCar();
    this.cabinRig?.dispose?.();
  }

  _setHiddenRideCar(train, car) {
    if (!car) return;
    if (this._hiddenRideCar && this._hiddenRideCar !== car) {
      this._restoreHiddenRideCar();
    }
    this._hiddenRideTrain = train || null;
    this._hiddenRideCar = car;
    if (train) {
      train._suppressedCar = car;
    }
    if (car.group) {
      car.group.visible = false;
    }
  }

  _restoreHiddenRideCar() {
    const prevTrain = this._hiddenRideTrain;
    const prevCar = this._hiddenRideCar;
    if (prevTrain) {
      prevTrain._suppressedCar = null;
    }
    if (prevCar && prevCar.group) {
      prevCar.group.visible = !(prevTrain && prevTrain.phase === 'wait');
    }
    this._hiddenRideCar = null;
    this._hiddenRideTrain = null;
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
          if (m && !disposedMats.has(m)) {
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

    const maxVillagers = roadCells.length > 0
      ? Math.min(24, Math.max(Math.min(6, roadCells.length * 2), Math.round(roadCells.length * 1.35)))
      : 0;
    if (maxVillagers > 0) {
      const sharedVillagerMat = applyWatercolorToon(new THREE.MeshLambertMaterial({ vertexColors: true }), { vibrant: true });
      const sharedPropMat = new THREE.MeshLambertMaterial({
        vertexColors: true,
        emissive: '#334455',
        emissiveIntensity: 0.18,
      });
      const contactShadowMat = new THREE.MeshBasicMaterial({
        color: '#241a14',
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
      });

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
        const archIdx = (inFestival || inSnowOnsen) ? (prof.isChild ? 7 : 5 + (i % 2)) : prof.archIdx;
        const desc = {
          id: i,
          archIdx,
          isChild: prof.isChild,
          inFestival,
          inSakuraApproach,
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
      const sharedBoatMat = applyWatercolorToon(new THREE.MeshLambertMaterial({ vertexColors: true }), { vibrant: true });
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
    const gullMat = applyWatercolorToon(new THREE.MeshLambertMaterial({ vertexColors: true }));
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
   * 返回可被射线拾取的游客 InstancedMesh 列表
   */
  getVillagerHitMeshes() {
    return this.villagerArchInsts || [];
  }

  /**
   * 根据射线命中对象与 instanceId 解析对应的游客描述对象
   */
  resolveVillagerFromHit(hit) {
    return hit?.object?.userData?._villagerBucket?.[hit.instanceId] || null;
  }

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
  }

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
  }

  _pushRecentPoi(ps, key) {
    if (!ps || !key) return;
    if (!Array.isArray(ps.recentPois)) ps.recentPois = [];
    ps.recentPois.push(key);
    if (ps.recentPois.length > 3) {
      ps.recentPois.splice(0, ps.recentPois.length - 3);
    }
  }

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
  }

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

    if (ps.rideViewMode === 'cabin') {
      const targetCar = tr.cars[ps.rideCarIdx];
      if (targetCar) {
        this._setHiddenRideCar(tr, targetCar);
      }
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
  }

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
  }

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
  }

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
  }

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
  }

  /**
   * 获取当前被附身游客的第一人称眼位与行为姿态
   */
  getPossessedPose() {
    return this._possessedPose || null;
  }

  consumePossessInvalidReason() {
    const r = this._possessInvalidReason;
    this._possessInvalidReason = null;
    return r;
  }

  /**
   * 获取当前随车车厢前景场景（仅在乘车 + 车内视角且前景可见时返回 THREE.Scene）
   */
  getPossessedCabinScene() {
    if (
      this.possessedVillager &&
      this.possessState?.phase === 'ride' &&
      this.possessState.rideViewMode === 'cabin' &&
      this.cabinRig?.visible
    ) {
      return this.cabinRig.scene;
    }
    return null;
  }

  /**
   * 切换附身乘车视角（车内 <-> 车外），并立即隐藏或恢复对应车厢网格
   */
  togglePossessedRideViewMode() {
    const ps = this.possessState;
    if (!this.possessedVillager || !ps || ps.phase !== 'ride') return null;
    ps.rideViewMode = toggleRideViewMode(ps.rideViewMode);
    const tr = this.trains.find(t => t.id === ps.rideTrainId && t.active) || null;
    if (ps.rideViewMode === 'cabin' && tr) {
      const carIdx = Math.max(0, Math.min(Math.max(0, tr.cars.length - 1), ps.rideCarIdx | 0));
      const targetCar = tr.cars[carIdx];
      if (targetCar) this._setHiddenRideCar(tr, targetCar);
      this.cabinRig?.setSkin(tr.skin);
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
  }

  /**
   * 循环切换乘车下车意图（auto -> next -> stay -> auto）
   */
  cyclePossessedAlightIntent() {
    const ps = this.possessState;
    if (!this.possessedVillager || !ps || ps.phase !== 'ride') return null;
    ps.alightIntent = cycleRideAlightIntent(ps.alightIntent);
    this._syncPossessedPose(0);
    return ps.alightIntent;
  }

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
  }

  /**
   * 召唤距离指定夏日祭摊位最近的一位游客，沿着邻接道路走向摊位前并弹出开心表情
   */
  summonNearestFestivalVillagerToStall(gx, gz, state) {
    return this.summonNearestVillagerToCell(gx, gz, state, ['🍡', '🏮', '🍧']);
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
        lh.beamMat.uniforms.uOpacity.value = 0.015 + nightAmt * 0.24;
      }
      if (lh.spotLight) {
        const sInt = (idx < 2 && nightAmt > 0.05) ? (0.25 + nightAmt * 8.2) : 0;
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
