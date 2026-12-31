import * as THREE from 'three';
import {
  createVolumetricBeamMaterial,
  applyWatercolorToon,
  createInvertedHullOutlineMesh,
} from './meshMaterials.js';
import { normalizeShiootoMaterialKey } from './glbAssetLoader.js';
import { getLoadedModelTemplate } from './modelRegistry.js';

export function _trMergeMeshes(meshes, material, withVertexColors = true) {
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

export function _trAttachEndLights(car, skin, zDir, trainId, isSteamLoco = Boolean(skin?.isSteam && zDir > 0)) {
  const headlightMat = new THREE.MeshLambertMaterial({
    color: '#fff8d4',
    emissive: '#ffe68a',
    emissiveIntensity: 0.9,
  });
  const hlY = isSteamLoco && zDir > 0 ? 0.25 : 0.17;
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
  const tlY = isSteamLoco && zDir > 0 ? 0.095 : 0.145;
  const tlZ = zDir * (isSteamLoco && zDir > 0 ? 0.356 : 0.364);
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
  headSpot.visible = true;
  headSpot.position.set(0, 0.22, zDir * 0.38);
  headSpot.target.position.set(0, 0.05, zDir * 3.2);
  car.add(headSpot);
  car.add(headSpot.target);

  return { headlightMat, tailLightMat, beamMat, beamMesh, headSpot };
}

export function _trSetEndLightState(endRig, isLeading, lightGain, carAlpha) {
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
    endRig.headSpot.intensity = hsInt > 0.03 ? hsInt : 0;
  }
}

function _trResolveTrainSlotColor(matKey, skin, baseColorFactor) {
  if (matKey === 'train_primary') return new THREE.Color(skin?.primary || '#3f7652');
  if (matKey === 'train_secondary') return new THREE.Color(skin?.secondary || '#f4ecd6');
  if (matKey === 'train_roof') return new THREE.Color(skin?.roof || '#6d777e');
  if (matKey === 'train_accent') return new THREE.Color(skin?.accent || '#d6a447');
  if (matKey === 'train_dark') return new THREE.Color('#3c3634');
  if (matKey === 'train_wheel') return new THREE.Color('#54565c');
  if (matKey === 'train_insulator') return new THREE.Color('#f4f0e8');
  if (Array.isArray(baseColorFactor) && baseColorFactor.length >= 3) {
    return new THREE.Color().setRGB(baseColorFactor[0], baseColorFactor[1], baseColorFactor[2]);
  }
  return new THREE.Color('#cccccc');
}

function _trBakeTemplateMeshes(items, material, withVertexColors = true) {
  if (!items || items.length === 0) return null;
  const prepared = [];
  let totalVerts = 0;

  for (const entry of items) {
    const srcGeo = entry.geometry;
    if (!srcGeo) continue;
    const g = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    const count = g.attributes.position?.count || 0;
    if (count > 0) {
      const col = entry.color;
      prepared.push({ g, count, r: col ? col.r : 1, gg: col ? col.g : 1, b: col ? col.b : 1 });
      totalVerts += count;
    } else {
      g.dispose();
    }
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
  return new THREE.Mesh(mergedGeo, material);
}

export function createCarMesh(skin, isLead, trainId, opts = {}) {
  const car = new THREE.Group();
  const hasCab = opts.hasCab !== undefined ? Boolean(opts.hasCab) : isLead;
  const dualCab = Boolean(opts.dualCab);
  const isSteamLoco = Boolean(skin?.isSteam && isLead);

  const winMat = new THREE.MeshLambertMaterial({
    color: '#ffeec2',
    emissive: '#ffcf6b',
    emissiveIntensity: 0.65,
  });
  // 哑光手绘水彩质感（关闭高光 sheen，与全岛木造车站/神社/町屋材质完全统一）
  const bodyMat = applyWatercolorToon(new THREE.MeshLambertMaterial({ vertexColors: true }), {
    vibrant: true,
    toneProfile: 'wood',
    sheen: 0,
  });

  // 优先使用 Blender 原创海滨电车 / 复古小蒸机 GLB 模板（按涂装皮肤实时着淡彩，保持双 Draw Call）
  const glbId = isSteamLoco
    ? 'train_steam_loco'
    : (dualCab ? 'train_tram_single' : 'train_tram_car');
  const glbTemplate = getLoadedModelTemplate(glbId);
  let bodyMesh = null;
  let winMesh = null;

  if (glbTemplate && Array.isArray(glbTemplate.meshes) && glbTemplate.meshes.length > 0) {
    const bodyItems = [];
    const winItems = [];
    for (const item of glbTemplate.meshes) {
      if (skin?.isSteam && !isLead && typeof item.name === 'string' && item.name.startsWith('Pantograph')) {
        continue;
      }
      const matKey = normalizeShiootoMaterialKey(item.materialName);
      if (matKey === 'train_window') {
        winItems.push({ geometry: item.geometry, color: null });
      } else {
        bodyItems.push({
          geometry: item.geometry,
          color: _trResolveTrainSlotColor(matKey, skin, item.baseColorFactor),
        });
      }
    }
    bodyMesh = _trBakeTemplateMeshes(bodyItems, bodyMat, true);
    winMesh = _trBakeTemplateMeshes(winItems, winMat, false);
  } else {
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

    bodyMesh = _trMergeMeshes(bodyParts, bodyMat, true);
    winMesh = _trMergeMeshes(winParts, winMat, false);

    primaryMat.dispose();
    secondaryMat.dispose();
    roofMat.dispose();
    accentMat.dispose();
    darkMat.dispose();
    for (const m of extraMats) m.dispose();
  }

  let depthPrepassMesh = null;
  let outlineMesh = null;
  if (bodyMesh) {
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    bodyMesh.userData = { interactType: 'train', trainId };
    car.add(bodyMesh);

    // 球门淡入淡出专用纯深度预通道（仅透明态开启：先写入最外层车身/车顶深度，阻止内部淡色上车壁覆写车顶）
    const depthPrepassMat = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: true,
      transparent: true,
    });
    depthPrepassMesh = new THREE.Mesh(bodyMesh.geometry, depthPrepassMat);
    depthPrepassMesh.visible = false;
    depthPrepassMesh.castShadow = false;
    depthPrepassMesh.receiveShadow = false;
    depthPrepassMesh.renderOrder = 10;
    depthPrepassMesh.raycast = () => {};
    depthPrepassMesh.userData = { isDepthPrepass: true };
    car.add(depthPrepassMesh);

    outlineMesh = createInvertedHullOutlineMesh(bodyMesh.geometry, 0.72);
    if (outlineMesh) {
      car.add(outlineMesh);
    }
  }
  if (winMesh) {
    winMesh.castShadow = false;
    winMesh.receiveShadow = false;
    winMesh.userData = { interactType: 'train', trainId };
    car.add(winMesh);
  }

  // 头灯、双点红尾灯与柔和体积光束（不投射阴影、外围羽化，配真实聚光灯）
  const frontEnd = (hasCab || isLead) ? _trAttachEndLights(car, skin, 1, trainId, isSteamLoco) : null;
  const rearEnd = dualCab ? _trAttachEndLights(car, skin, -1, trainId, false) : null;

  const fadeMats = [bodyMat, winMat];
  if (frontEnd?.headlightMat) fadeMats.push(frontEnd.headlightMat);
  if (frontEnd?.tailLightMat) fadeMats.push(frontEnd.tailLightMat);
  if (rearEnd?.headlightMat) fadeMats.push(rearEnd.headlightMat);
  if (rearEnd?.tailLightMat) fadeMats.push(rearEnd.tailLightMat);
  const fadeMatSet = new Set(fadeMats);
  const fadeMeshes = [];
  car.traverse(obj => {
    if (obj.isMesh && !obj.userData?.isDepthPrepass && fadeMatSet.has(obj.material)) {
      fadeMeshes.push(obj);
    }
  });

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
    fadeMeshes,
    depthPrepassMesh,
    outlineMesh,
    shadowMeshes,
  };
}

export function setCarAlpha(car, alpha) {
  if (!car || !car.group) return;
  const vis = alpha > 0.01;
  car.group.visible = vis;
  if (!vis) return;
  const useTransp = alpha < 0.995;
  if (car.outlineMesh) {
    car.outlineMesh.visible = !useTransp;
  }
  if (car.depthPrepassMesh) {
    car.depthPrepassMesh.visible = useTransp;
    car.depthPrepassMesh.renderOrder = 10;
  }
  if (Array.isArray(car.fadeMeshes)) {
    const order = useTransp ? 11 : 0;
    for (const m of car.fadeMeshes) {
      m.renderOrder = order;
    }
  }
  if (Array.isArray(car.fadeMats)) {
    for (const mat of car.fadeMats) {
      if (mat.transparent !== useTransp) {
        mat.transparent = useTransp;
        mat.depthWrite = !useTransp;
        mat.depthFunc = THREE.LessEqualDepth;
        mat.needsUpdate = true;
      }
      mat.opacity = alpha;
    }
  }
  const cast = alpha >= 0.55;
  if (Array.isArray(car.shadowMeshes)) {
    for (const m of car.shadowMeshes) {
      m.castShadow = cast;
    }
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
let _TR_UMBRELLA_PROP_GEO = null;
let _TR_FOOTPRINT_GEO = null;
let _TR_FLASH_TEX = null;

export const _TR_UMBRELLA_PALETTE = [
  '#e26b5c',
  '#5d82ab',
  '#f0a6b7',
  '#f5ecd6',
  '#84b08a',
  '#e5bd67',
];

export function _trGetUmbrellaPropGeo() {
  if (_TR_UMBRELLA_PROP_GEO) return _TR_UMBRELLA_PROP_GEO;
  const parts = [];
  const mats = [];
  const mk = hex => {
    const m = new THREE.MeshBasicMaterial({ color: hex });
    mats.push(m);
    return m;
  };
  // 淡彩和纸伞盖（白色顶点色，运行期由 InstancedMesh instanceColor 赋予每把伞独特色调）
  const canopy = new THREE.Mesh(new THREE.ConeGeometry(0.115, 0.056, 8, 1, false), mk('#ffffff'));
  canopy.position.set(0, 0.142, 0);
  parts.push(canopy);
  // 素木伞尖与细木伞柄（乘暖灰保持木质感）
  const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.009, 0.018, 6), mk('#7a5b44'));
  tip.position.set(0, 0.175, 0);
  parts.push(tip);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0045, 0.135, 6), mk('#6b4f3a'));
  shaft.position.set(0, 0.068, 0);
  parts.push(shaft);

  const dummyMat = new THREE.MeshBasicMaterial();
  const merged = _trMergeMeshes(parts, dummyMat, true);
  dummyMat.dispose();
  for (const m of mats) m.dispose();
  if (merged?.geometry) {
    merged.geometry.userData.sharedCache = true;
    _TR_UMBRELLA_PROP_GEO = merged.geometry;
  }
  return _TR_UMBRELLA_PROP_GEO;
}

export function _trGetSnowFootprintGeo() {
  if (_TR_FOOTPRINT_GEO) return _TR_FOOTPRINT_GEO;
  const geo = new THREE.CircleGeometry(0.022, 8);
  geo.rotateX(-Math.PI / 2);
  geo.scale(0.68, 1, 1.35);
  geo.userData.sharedCache = true;
  _TR_FOOTPRINT_GEO = geo;
  return _TR_FOOTPRINT_GEO;
}

export function _trGetPhonePropGeo() {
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

export function _trGetDrinkPropGeo() {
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

export function _trGetFlashTexture() {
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

export function _trGetVillagerShadowGeo() {
  if (!_TR_VILLAGER_SHADOW_GEO) {
    const geo = new THREE.CircleGeometry(0.066, 10);
    geo.rotateX(-Math.PI / 2);
    geo.userData.sharedCache = true;
    _TR_VILLAGER_SHADOW_GEO = geo;
  }
  return _TR_VILLAGER_SHADOW_GEO;
}

export function _trGetVillagerGeo(archetypeIdx) {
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

export function _trBuildRowboatMesh(sharedMat) {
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

export function _trBuildSeagullGeometries() {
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
