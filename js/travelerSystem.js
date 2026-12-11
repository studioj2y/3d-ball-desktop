/**
 * 岛上旅人 3D 渲染与交互系统
 * - 9 位低多边形旅人（含站长喵丸）+ 半径 0.35 隐形碰撞球
 * - 头顶 DOM 气泡（#traveler-bubbles）与离屏边缘箭头（#traveler-arrows），每帧 <= 3 次投影
 */

import * as THREE from 'three';
import { WISHES } from './constants.js';
import { getTravelerAvatarUrl } from './travelerArt.js';
import {
  TRAVELER_VISUALS,
  TRAVELER_BUBBLE_ICONS,
  CLUE_TRAVELER_VISUAL,
  TravelerStateMachine,
} from './travelerLogic.js';

const _tsTmpVec = new THREE.Vector3();
const _tsTmpCamDir = new THREE.Vector3();
const _tsTmpDiff = new THREE.Vector3();

function _tsMakeMat(materials, color) {
  const mat = new THREE.MeshBasicMaterial({ color });
  materials.push(mat);
  return mat;
}

function _tsMergeVertexColored(rootGroup, targetMat) {
  rootGroup.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(rootGroup.matrixWorld).invert();
  const relMat = new THREE.Matrix4();
  const meshes = [];
  rootGroup.traverse(o => {
    if (o.isMesh && o.geometry) meshes.push(o);
  });
  if (meshes.length === 0) return null;

  const prepared = [];
  let totalVerts = 0;
  for (const m of meshes) {
    const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
    relMat.multiplyMatrices(invRoot, m.matrixWorld);
    g.applyMatrix4(relMat);
    if (!g.attributes.normal) g.computeVertexNormals();
    const count = g.attributes.position?.count || 0;
    if (count > 0) {
      const col = m.material?.color;
      prepared.push({ g, count, r: col ? col.r : 1, gg: col ? col.g : 1, b: col ? col.b : 1 });
      totalVerts += count;
    } else {
      g.dispose();
    }
  }
  for (const m of meshes) {
    if (m.parent) m.parent.remove(m);
    if (m.geometry && !m.userData?.sharedGeo) m.geometry.dispose();
  }
  if (totalVerts === 0) return null;

  const posArr = new Float32Array(totalVerts * 3);
  const normArr = new Float32Array(totalVerts * 3);
  const colArr = new Float32Array(totalVerts * 3);
  let vOff = 0;
  for (const item of prepared) {
    const { g, count, r, gg, b } = item;
    posArr.set(g.attributes.position.array.subarray(0, count * 3), vOff * 3);
    normArr.set(g.attributes.normal.array.subarray(0, count * 3), vOff * 3);
    for (let i = 0; i < count; i++) {
      const idx = (vOff + i) * 3;
      colArr[idx] = r;
      colArr[idx + 1] = gg;
      colArr[idx + 2] = b;
    }
    vOff += count;
    g.dispose();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
  geo.computeBoundingSphere();
  const merged = new THREE.Mesh(geo, targetMat);
  merged.castShadow = true;
  merged.receiveShadow = false;
  merged.raycast = () => {};
  rootGroup.add(merged);
  return merged;
}

function _tsBuildHat(hatStyle, hatColor, materials) {
  const hatMat = _tsMakeMat(materials, hatColor, 0.76, 0.02);
  const hatGrp = new THREE.Group();

  if (hatStyle === 'sunhat') {
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.072, 0.01, 12), hatMat);
    brim.position.y = 0.0;
    hatGrp.add(brim);
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.046, 0.028, 10), hatMat);
    crown.position.y = 0.016;
    hatGrp.add(crown);
    hatGrp.position.set(0, 0.204, -0.004);
    hatGrp.rotation.x = -0.08;
  } else if (hatStyle === 'cloche') {
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.049, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.58), hatMat);
    dome.position.y = -0.004;
    hatGrp.add(dome);
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.062, 0.012, 12), hatMat);
    brim.position.y = -0.005;
    hatGrp.add(brim);
    hatGrp.position.set(0, 0.194, -0.003);
    hatGrp.rotation.x = -0.06;
  } else if (hatStyle === 'beret') {
    const puff = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.046, 0.024, 10), hatMat);
    puff.position.set(0.008, 0.006, -0.004);
    puff.rotation.z = -0.22;
    hatGrp.add(puff);
    hatGrp.position.set(0, 0.205, -0.004);
  } else {
    // 站务/铁道帽（带帽檐）
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.042, 0.028, 10), hatMat);
    crown.position.y = 0.012;
    hatGrp.add(crown);
    const visorMat = _tsMakeMat(materials, '#1e242c', 0.65, 0.08);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.008, 0.038), visorMat);
    visor.position.set(0, -0.001, 0.036);
    visor.rotation.x = 0.14;
    hatGrp.add(visor);
    hatGrp.position.set(0, 0.202, 0);
  }
  return hatGrp;
}

function _tsAttachHumanProp(cfg, bodyPivot, headGroup, rightHandPivot, materials) {
  switch (cfg.prop) {
    case 'scarf': {
      const scarfMat = _tsMakeMat(materials, '#D15B41', 0.8, 0.02);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.036, 0.012, 6, 12), scarfMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(0, 0.132, 0.003);
      bodyPivot.add(ring);
      const tail = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.065, 0.014), scarfMat);
      tail.position.set(0.028, 0.10, 0.042);
      tail.rotation.set(-0.18, 0, -0.15);
      bodyPivot.add(tail);
      const packMat = _tsMakeMat(materials, '#7f5b42', 0.85, 0.02);
      const pack = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.075, 0.036), packMat);
      pack.position.set(0, 0.10, -0.056);
      bodyPivot.add(pack);
      break;
    }
    case 'camera': {
      const bodyMat = _tsMakeMat(materials, '#2b2724', 0.55, 0.2);
      const trimMat = _tsMakeMat(materials, '#ddd5c7', 0.45, 0.35);
      const cam = new THREE.Group();
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.030, 0.022), bodyMat);
      cam.add(box);
      const top = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.009, 0.022), trimMat);
      top.position.y = 0.018;
      cam.add(top);
      const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.016, 8), trimMat);
      lens.rotation.x = Math.PI / 2;
      lens.position.set(0, 0, 0.016);
      cam.add(lens);
      cam.position.set(0, 0.106, 0.055);
      bodyPivot.add(cam);
      break;
    }
    case 'whistle': {
      const goldMat = _tsMakeMat(materials, '#e8bf48', 0.32, 0.72);
      const cordMat = _tsMakeMat(materials, '#f0e4cc', 0.8, 0.02);
      const cord = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.004, 5, 10), cordMat);
      cord.rotation.x = Math.PI / 2 + 0.35;
      cord.position.set(0, 0.125, 0.018);
      bodyPivot.add(cord);
      const whistle = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.024, 8), goldMat);
      whistle.rotation.z = Math.PI / 2;
      whistle.position.set(0, 0.105, 0.054);
      bodyPivot.add(whistle);
      break;
    }
    case 'glasses': {
      const rimMat = _tsMakeMat(materials, '#3a3c42', 0.4, 0.65);
      for (const sx of [-0.015, 0.015]) {
        const frame = new THREE.Mesh(new THREE.TorusGeometry(0.0115, 0.0022, 6, 12), rimMat);
        frame.position.set(sx, 0.003, 0.042);
        headGroup.add(frame);
      }
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.003, 0.003), rimMat);
      bridge.position.set(0, 0.004, 0.042);
      headGroup.add(bridge);
      break;
    }
    case 'ramen': {
      const bowlMat = _tsMakeMat(materials, '#f7f1e3', 0.55, 0.04);
      const soupMat = _tsMakeMat(materials, '#b26836', 0.6, 0.02);
      const stickMat = _tsMakeMat(materials, '#cfa166', 0.75, 0.02);
      const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.030, 0.018, 0.024, 10), bowlMat);
      bowl.position.set(0, 0.104, 0.068);
      bodyPivot.add(bowl);
      const soup = new THREE.Mesh(new THREE.CylinderGeometry(0.027, 0.027, 0.005, 10), soupMat);
      soup.position.set(0, 0.114, 0.068);
      bodyPivot.add(soup);
      const chop = new THREE.Mesh(new THREE.CylinderGeometry(0.0022, 0.0018, 0.052, 5), stickMat);
      chop.position.set(0.016, 0.123, 0.068);
      chop.rotation.set(0.5, 0, -0.55);
      bodyPivot.add(chop);
      break;
    }
    case 'brush': {
      const woodMat = _tsMakeMat(materials, '#9c683d', 0.78, 0.02);
      const tipMat = _tsMakeMat(materials, '#2d2624', 0.85, 0.02);
      const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.005, 0.088, 6), woodMat);
      handle.position.set(0.005, -0.028, 0.026);
      handle.rotation.x = 0.65;
      rightHandPivot.add(handle);
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.007, 0.02, 6), tipMat);
      tip.position.set(0.005, -0.002, 0.056);
      tip.rotation.x = 0.65;
      rightHandPivot.add(tip);
      break;
    }
    case 'hairpin': {
      const pinMat = _tsMakeMat(materials, '#c57753', 0.7, 0.05);
      const flowerMat = _tsMakeMat(materials, '#f4a5b8', 0.72, 0.02);
      const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.0025, 0.002, 0.068, 5), pinMat);
      pin.position.set(0.026, 0.028, -0.018);
      pin.rotation.z = -0.75;
      headGroup.add(pin);
      const flower = new THREE.Mesh(new THREE.SphereGeometry(0.012, 7, 6), flowerMat);
      flower.position.set(0.042, 0.038, -0.012);
      headGroup.add(flower);
      break;
    }
    case 'flowers': {
      const leafMat = _tsMakeMat(materials, '#79a864', 0.8, 0.02);
      const pinkMat = _tsMakeMat(materials, '#f2a8bd', 0.76, 0.02);
      const yelMat = _tsMakeMat(materials, '#f7da74', 0.76, 0.02);
      const wreath = new THREE.Mesh(new THREE.TorusGeometry(0.042, 0.007, 6, 12), leafMat);
      wreath.rotation.x = Math.PI / 2 - 0.12;
      wreath.position.set(0, 0.026, -0.002);
      headGroup.add(wreath);
      for (const [bx, bz, m] of [[-0.024, 0.034, pinkMat], [0.0, 0.042, yelMat], [0.024, 0.034, pinkMat]]) {
        const bud = new THREE.Mesh(new THREE.SphereGeometry(0.009, 6, 6), m);
        bud.position.set(bx, 0.031, bz);
        headGroup.add(bud);
      }
      // 手捧野花束
      const bouquet = new THREE.Group();
      const wrap = new THREE.Mesh(new THREE.ConeGeometry(0.020, 0.042, 7), leafMat);
      wrap.rotation.x = Math.PI;
      bouquet.add(wrap);
      const b1 = new THREE.Mesh(new THREE.SphereGeometry(0.012, 6, 6), pinkMat);
      b1.position.set(-0.008, 0.020, 0.004);
      bouquet.add(b1);
      const b2 = new THREE.Mesh(new THREE.SphereGeometry(0.011, 6, 6), yelMat);
      b2.position.set(0.009, 0.022, -0.002);
      bouquet.add(b2);
      bouquet.position.set(0.012, -0.038, 0.024);
      rightHandPivot.add(bouquet);
      break;
    }
    case 'fan': {
      const bambooMat = _tsMakeMat(materials, '#c69d63', 0.78, 0.02);
      const paperMat = _tsMakeMat(materials, '#fbf4e6', 0.82, 0.02);
      const redMat = _tsMakeMat(materials, '#e35d49', 0.72, 0.03);
      const fan = new THREE.Group();
      const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.0024, 0.0028, 0.046, 6), bambooMat);
      handle.position.set(0, 0.012, 0);
      fan.add(handle);
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.0042, 14), paperMat);
      disc.rotation.x = Math.PI / 2;
      disc.position.set(0, 0.044, 0);
      fan.add(disc);
      const crest = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.0052, 12), redMat);
      crest.rotation.x = Math.PI / 2;
      crest.position.set(0, 0.048, 0);
      fan.add(crest);
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.0032, 0.022, 0.0056), bambooMat);
      rib.position.set(0, 0.032, 0);
      fan.add(rib);
      fan.position.set(0.010, -0.046, 0.030);
      fan.rotation.set(0.55, -0.25, -0.10);
      rightHandPivot.add(fan);
      break;
    }
    default:
      break;
  }
}

function _tsBuildHumanMesh(wishId, cfg, hitGeo, hitMat, shadowGeo, shadowMat) {
  const root = new THREE.Group();
  const materials = [];

  const contact = new THREE.Mesh(shadowGeo, shadowMat);
  contact.position.y = 0.004;
  contact.userData.sharedGeo = true;
  contact.raycast = () => {};
  root.add(contact);

  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const accentMat = _tsMakeMat(materials, cfg.accent, 0.8, 0.03);
  const coatMat = _tsMakeMat(materials, cfg.coat, 0.78, 0.03);
  const skinMat = _tsMakeMat(materials, cfg.skin, 0.82, 0.02);
  const eyeMat = _tsMakeMat(materials, '#232024', 0.5, 0.05);

  const lower = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.048, 0.054, 8), accentMat);
  lower.position.y = 0.027;
  bodyPivot.add(lower);

  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.040, 0.052, 0.094, 8), coatMat);
  torso.position.y = 0.096;
  bodyPivot.add(torso);

  // 左右手臂枢轴（右臂用于离开时挥手）
  const armGeo = new THREE.CylinderGeometry(0.013, 0.011, 0.068, 6);
  const armL = new THREE.Group();
  armL.position.set(-0.052, 0.130, 0);
  const armLMesh = new THREE.Mesh(armGeo, coatMat);
  armLMesh.position.y = -0.030;
  armL.add(armLMesh);
  bodyPivot.add(armL);

  const armR = new THREE.Group();
  armR.position.set(0.052, 0.130, 0);
  const armRMesh = new THREE.Mesh(armGeo, coatMat);
  armRMesh.position.y = -0.030;
  armR.add(armRMesh);
  bodyPivot.add(armR);

  // 头部与五官
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.174, 0);
  bodyPivot.add(headGroup);

  const headMesh = new THREE.Mesh(new THREE.SphereGeometry(0.044, 10, 10), skinMat);
  headGroup.add(headMesh);

  for (const ex of [-0.015, 0.015]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.0052, 6, 6), eyeMat);
    eye.position.set(ex, 0.002, 0.039);
    headGroup.add(eye);
  }

  if (cfg.hair) {
    const hairMat = _tsMakeMat(materials, cfg.hair, 0.84, 0.02);
    const hairCap = new THREE.Mesh(
      new THREE.SphereGeometry(0.047, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.62),
      hairMat
    );
    hairCap.position.set(0, 0.003, -0.006);
    hairCap.rotation.x = -0.25;
    headGroup.add(hairCap);
    const backHair = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.048, 0.030), hairMat);
    backHair.position.set(0, -0.010, -0.031);
    headGroup.add(backHair);
  }

  if (cfg.hat) {
    const hatGrp = _tsBuildHat(cfg.hatStyle || 'cap', cfg.hat, materials);
    bodyPivot.add(hatGrp);
  }

  _tsAttachHumanProp(cfg, bodyPivot, headGroup, armR, materials);

  bodyPivot.remove(armR);
  const sharedMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  _tsMergeVertexColored(bodyPivot, sharedMat);
  bodyPivot.add(armR);
  _tsMergeVertexColored(armR, sharedMat);
  for (const m of materials) m.dispose();

  const hitMesh = new THREE.Mesh(hitGeo, hitMat);
  hitMesh.position.y = 0.14;
  hitMesh.castShadow = false;
  hitMesh.receiveShadow = false;
  hitMesh.userData = { interactType: 'traveler', wishId, sharedGeo: true };
  root.add(hitMesh);

  return {
    group: root,
    bodyPivot,
    armR,
    hitMesh,
    materials: [sharedMat],
  };
}

function _tsBuildCatMesh(wishId, cfg, hitGeo, hitMat, shadowGeo, shadowMat) {
  const root = new THREE.Group();
  const materials = [];

  const contact = new THREE.Mesh(shadowGeo, shadowMat);
  contact.position.y = 0.004;
  contact.userData.sharedGeo = true;
  contact.raycast = () => {};
  root.add(contact);

  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const furOrange = _tsMakeMat(materials, cfg.skin, 0.8, 0.02);
  const furWhite = _tsMakeMat(materials, cfg.skinSecondary || '#FAF3E8', 0.82, 0.02);
  const vestMat = _tsMakeMat(materials, cfg.coat, 0.78, 0.03);
  const redMat = _tsMakeMat(materials, cfg.accent, 0.72, 0.05);
  const eyeMat = _tsMakeMat(materials, '#232024', 0.45, 0.08);

  // 坐姿猫身（米金站长马甲 + 奶油白胸脯）
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.052, 0.092, 8), vestMat);
  body.position.y = 0.048;
  bodyPivot.add(body);

  const belly = new THREE.Mesh(new THREE.SphereGeometry(0.034, 8, 8), furWhite);
  belly.scale.set(0.85, 1.15, 0.75);
  belly.position.set(0, 0.048, 0.026);
  bodyPivot.add(belly);

  // 小白爪
  for (const px of [-0.022, 0.022]) {
    const paw = new THREE.Mesh(new THREE.SphereGeometry(0.015, 7, 7), furWhite);
    paw.position.set(px, 0.015, 0.042);
    bodyPivot.add(paw);
  }

  // 右爪用于告别挥手
  const armR = new THREE.Group();
  armR.position.set(0.042, 0.075, 0.018);
  const armRMesh = new THREE.Mesh(new THREE.SphereGeometry(0.014, 7, 7), furWhite);
  armRMesh.position.set(0, -0.018, 0.010);
  armR.add(armRMesh);
  bodyPivot.add(armR);

  // 翘起的小橘尾
  const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.012, 0.075, 6), furOrange);
  tail.position.set(0, 0.046, -0.055);
  tail.rotation.x = -0.65;
  bodyPivot.add(tail);

  // 猫头 + 白嘴套 + 三角耳
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.044, 10, 10), furOrange);
  head.position.set(0, 0.130, 0.004);
  bodyPivot.add(head);

  const muzzle = new THREE.Mesh(new THREE.SphereGeometry(0.024, 8, 8), furWhite);
  muzzle.scale.set(1.15, 0.78, 0.8);
  muzzle.position.set(0, 0.120, 0.036);
  bodyPivot.add(muzzle);

  for (const ex of [-0.016, 0.016]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.0056, 6, 6), eyeMat);
    eye.position.set(ex, 0.135, 0.043);
    bodyPivot.add(eye);
  }

  for (const sx of [-0.028, 0.028]) {
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.016, 0.034, 4), furOrange);
    ear.position.set(sx, 0.174, 0.002);
    ear.rotation.z = sx < 0 ? 0.25 : -0.25;
    bodyPivot.add(ear);
  }

  // 红色领结
  for (const bx of [-0.015, 0.015]) {
    const wing = new THREE.Mesh(new THREE.ConeGeometry(0.012, 0.022, 4), redMat);
    wing.rotation.z = bx < 0 ? -Math.PI / 2 : Math.PI / 2;
    wing.position.set(bx, 0.092, 0.044);
    bodyPivot.add(wing);
  }
  const knot = new THREE.Mesh(new THREE.SphereGeometry(0.008, 6, 6), redMat);
  knot.position.set(0, 0.092, 0.046);
  bodyPivot.add(knot);

  // 站长帽（#293D5C）
  if (cfg.hat) {
    const cap = _tsBuildHat('cap', cfg.hat, materials);
    cap.scale.set(0.84, 0.84, 0.84);
    cap.position.set(0, 0.166, 0.006);
    bodyPivot.add(cap);
  }

  bodyPivot.remove(armR);
  const sharedMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  _tsMergeVertexColored(bodyPivot, sharedMat);
  bodyPivot.add(armR);
  _tsMergeVertexColored(armR, sharedMat);
  for (const m of materials) m.dispose();

  const hitMesh = new THREE.Mesh(hitGeo, hitMat);
  hitMesh.position.y = 0.13;
  hitMesh.castShadow = false;
  hitMesh.receiveShadow = false;
  hitMesh.userData = { interactType: 'traveler', wishId, sharedGeo: true };
  root.add(hitMesh);

  return {
    group: root,
    bodyPivot,
    armR,
    hitMesh,
    materials: [sharedMat],
  };
}

function _tsBuildTravelerMesh(wishId, hitGeo, hitMat, shadowGeo, shadowMat, visualOverride = null) {
  const cfg = visualOverride || TRAVELER_VISUALS[wishId] || TRAVELER_VISUALS.wish_loop_bridge;
  if (cfg.isCat) {
    return _tsBuildCatMesh(wishId, cfg, hitGeo, hitMat, shadowGeo, shadowMat);
  }
  return _tsBuildHumanMesh(wishId, cfg, hitGeo, hitMat, shadowGeo, shadowMat);
}

function _tsSetEntryOpacity(vis, alpha) {
  if (!vis || Math.abs((vis.lastAlpha ?? 1) - alpha) < 0.01) return;
  vis.lastAlpha = alpha;
  const isTransparent = alpha < 0.995;
  for (const mat of vis.materials) {
    if (mat.transparent !== isTransparent) {
      mat.transparent = isTransparent;
      mat.depthWrite = !isTransparent;
      mat.needsUpdate = true;
    }
    mat.opacity = alpha;
  }
}

function _tsDisposeVisual(vis) {
  if (!vis) return;
  vis.group?.parent?.remove?.(vis.group);
  vis.group?.traverse?.(o => {
    if (o.isMesh && o.geometry && !o.userData?.sharedGeo) {
      o.geometry.dispose?.();
    }
  });
  for (const mat of vis.materials || []) {
    mat.dispose?.();
  }
  vis.bubbleEl?.remove?.();
  vis.arrowEl?.remove?.();
}

function _tsGetArrowGlyph(dx, dy) {
  const ang = Math.atan2(dy, dx);
  const dirs = ['→', '↘', '↓', '↙', '←', '↖', '↑', '↗'];
  const idx = Math.round(ang / (Math.PI / 4));
  return dirs[((idx % 8) + 8) % 8];
}

function _tsClampArrowToViewport(sx, sy, vw, vh, padX = 46, padY = 58) {
  const cx = vw * 0.5;
  const cy = vh * 0.5;
  let dx = sx - cx;
  let dy = sy - cy;
  if (Math.hypot(dx, dy) < 1e-3) {
    dx = 0;
    dy = -1;
  }
  const maxX = Math.max(20, cx - padX);
  const maxY = Math.max(20, cy - padY);
  const scaleX = Math.abs(dx) > 1e-4 ? maxX / Math.abs(dx) : Infinity;
  const scaleY = Math.abs(dy) > 1e-4 ? maxY / Math.abs(dy) : Infinity;
  const t = Math.min(scaleX, scaleY, 1);
  return {
    ax: cx + dx * t,
    ay: cy + dy * t,
    dx,
    dy,
  };
}

/**
 * 3D 岛上旅人系统：管理小人模型、碰撞球、头顶气泡与屏幕边缘箭头
 */
export class TravelerSystem {
  constructor(scene, { bubblesEl = null, arrowsEl = null, onSelectTraveler = null } = {}) {
    this.scene = scene;
    this.bubblesEl = bubblesEl;
    this.arrowsEl = arrowsEl;
    this.onSelectTraveler = typeof onSelectTraveler === 'function' ? onSelectTraveler : null;

    this.logic = new TravelerStateMachine();
    this.root = new THREE.Group();
    this.root.name = 'travelersRoot';
    this.scene?.add?.(this.root);

    this.hitGeo = new THREE.SphereGeometry(0.35, 10, 8);
    this.hitMat = new THREE.MeshBasicMaterial({ visible: false });
    this.shadowGeo = new THREE.CircleGeometry(0.085, 12);
    this.shadowGeo.rotateX(-Math.PI / 2);
    this.shadowMat = new THREE.MeshBasicMaterial({
      color: '#1b1a20',
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    });

    this.visuals = new Map();
    this._lastSyncSig = '';
  }

  _ensureDomElements(entry, vis) {
    const isClue = entry.kind === 'clue';
    const wishMeta = isClue ? null : WISHES.find(w => w.id === entry.wishId);
    const travelerName = isClue ? '过路旅人' : (wishMeta?.traveler || '旅人');
    const avatarUrl = isClue ? '' : getTravelerAvatarUrl(entry.wishId, '3d');

    if (this.bubblesEl && !vis.bubbleEl && typeof document !== 'undefined') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'traveler-bubble hidden';
      btn.dataset.wishId = entry.wishId;
      btn.title = isClue
        ? `${travelerName} · ${entry.title || '听听小镇传闻'}`
        : `${travelerName} · 点击查看心愿`;
      btn.addEventListener('pointerdown', e => e.stopPropagation());
      btn.addEventListener('click', e => {
        e.stopPropagation();
        this.onSelectTraveler?.(entry.wishId);
      });
      this.bubblesEl.appendChild(btn);
      vis.bubbleEl = btn;
      vis.isClue = isClue;
      vis.avatarUrl = avatarUrl;
      vis.travelerName = travelerName;
    }

    if (this.arrowsEl && !vis.arrowEl && typeof document !== 'undefined') {
      const arr = document.createElement('button');
      arr.type = 'button';
      arr.className = isClue ? 'traveler-arrow clue hidden' : 'traveler-arrow hidden';
      arr.dataset.wishId = entry.wishId;
      arr.title = `定位 ${travelerName}`;
      arr.innerHTML = isClue
        ? '<span class="ta-clue-badge" aria-hidden="true">🔮</span><span class="ta-dir">→</span>'
        : `<img class="ta-avatar" src="${avatarUrl}" alt="${travelerName}" /><span class="ta-dir">→</span>`;
      arr.addEventListener('pointerdown', e => e.stopPropagation());
      arr.addEventListener('click', e => {
        e.stopPropagation();
        this.onSelectTraveler?.(entry.wishId);
      });
      this.arrowsEl.appendChild(arr);
      vis.arrowEl = arr;
      vis.arrowDirEl = arr.querySelector('.ta-dir');
    }
  }

  _updateBubbleContent(entry, vis) {
    if (!vis?.bubbleEl) return;
    const isClue = entry.kind === 'clue';
    const dotsSig = (entry.checklist || []).map(c => (c.ok ? '1' : '0')).join('');
    const renderKey = `${entry.kind || 'wish'}|${entry.phase}|${dotsSig}`;
    if (vis.bubbleRenderKey === renderKey) return;
    vis.bubbleRenderKey = renderKey;

    const btn = vis.bubbleEl;
    btn.classList.remove('waiting', 'heard', 'ready', 'clue');
    if (isClue) {
      btn.classList.add('clue', 'waiting');
      btn.innerHTML = '<span class="tb-clue-badge" aria-hidden="true">🔮</span><span class="tb-text">💬</span>';
      return;
    }

    const avatarHtml = `<img class="tb-avatar" src="${vis.avatarUrl || ''}" alt="${vis.travelerName || '旅人'}" />`;

    if (entry.phase === 'ready') {
      btn.classList.add('ready');
      btn.innerHTML = `${avatarHtml}<span class="tb-text">！</span>`;
    } else if (entry.phase === 'heard') {
      btn.classList.add('heard');
      const icon = TRAVELER_BUBBLE_ICONS[entry.wishId] || '✉️';
      const dots = (entry.checklist || [])
        .map(c => `<span class="tb-dot${c.ok ? ' ok' : ''}"></span>`)
        .join('');
      btn.innerHTML = `${avatarHtml}<span class="tb-icon">${icon}</span><span class="tb-dots">${dots}</span>`;
    } else {
      btn.classList.add('waiting');
      btn.innerHTML = `${avatarHtml}<span class="tb-text">…</span>`;
    }
  }

  _syncVisuals() {
    const activeIds = new Set(this.logic.entries.map(e => e.wishId));
    for (const [wishId, vis] of this.visuals.entries()) {
      if (!activeIds.has(wishId)) {
        _tsDisposeVisual(vis);
        this.visuals.delete(wishId);
      }
    }

    for (const entry of this.logic.entries) {
      let vis = this.visuals.get(entry.wishId);
      if (!vis) {
        const visualCfg = entry.visual || (entry.kind === 'clue' ? CLUE_TRAVELER_VISUAL : null);
        vis = _tsBuildTravelerMesh(
          entry.wishId,
          this.hitGeo,
          this.hitMat,
          this.shadowGeo,
          this.shadowMat,
          visualCfg
        );
        vis.lastAlpha = 1;
        vis.bubbleEl = null;
        vis.arrowEl = null;
        vis.bubbleRenderKey = '';
        vis._lastBx = -9999;
        vis._lastBy = -9999;
        vis._lastAx = -9999;
        vis._lastAy = -9999;
        vis._lastBubbleHidden = true;
        vis._lastArrowHidden = true;
        vis._lastShowAvatar = false;
        vis._lastArrowReady = false;
        vis._lastArrowDir = '';
        this.root.add(vis.group);
        this.visuals.set(entry.wishId, vis);
      }
      this._ensureDomElements(entry, vis);
      vis.group.visible = entry.phase !== 'due';
      vis.hitMesh.visible = entry.phase !== 'due' && entry.phase !== 'leaving';
      if (entry.phase !== 'due') {
        vis.group.position.set(entry.wx, entry.wy, entry.wz);
        vis.group.rotation.y = entry.yaw;
      }
      if (entry.phase === 'waiting' || entry.phase === 'heard' || entry.phase === 'ready') {
        this._updateBubbleContent(entry, vis);
      } else {
        vis.bubbleEl?.classList.add('hidden');
        vis.arrowEl?.classList.add('hidden');
      }
    }
  }

  syncFromState(state, wishStatuses, opts = {}) {
    this.logic.syncFromState(state, wishStatuses, opts);
    this._syncVisuals();
  }

  notifyStationStop(headPos, state) {
    const advanced = this.logic.notifyStationStop(headPos, state);
    this._syncVisuals();
    return advanced;
  }

  markHeard(wishId, state) {
    const ok = this.logic.markHeard(wishId, state);
    if (ok) {
      this._syncVisuals();
    }
    return ok;
  }

  startLeaving(wishId, state) {
    const ok = this.logic.startLeaving(wishId, state);
    this._syncVisuals();
    return ok;
  }

  updateClueTravelers(state, dt, opts = {}) {
    const prevLen = this.logic.entries.length;
    const prevClue = this.logic.getActiveClueEntry();
    const spawned = this.logic.syncClueTravelers(state, dt, opts);
    const nextClue = this.logic.getActiveClueEntry();
    if (spawned || prevLen !== this.logic.entries.length || prevClue !== nextClue) {
      this._syncVisuals();
    }
    return spawned;
  }

  dismissClueTraveler(sceneId, state) {
    const ok = this.logic.dismissClueTraveler(sceneId, state);
    if (ok) {
      this._syncVisuals();
    }
    return ok;
  }

  relocateIfBlocked(state) {
    const moved = this.logic.relocateIfBlocked(state);
    this._syncVisuals();
    return moved;
  }

  getActiveEntries() {
    return this.logic.getActiveEntries();
  }

  getTravelerWorldPos(wishId) {
    const entry = this.logic.getEntry(wishId);
    if (!entry || entry.phase === 'due') return null;
    const vis = this.visuals.get(wishId);
    if (vis) {
      return vis.group.position.clone();
    }
    return new THREE.Vector3(entry.wx, entry.wy, entry.wz);
  }

  getHitMeshes() {
    const meshes = [];
    for (const entry of this.logic.entries) {
      if (entry.phase === 'due' || entry.phase === 'leaving') continue;
      const vis = this.visuals.get(entry.wishId);
      if (vis?.hitMesh) {
        meshes.push(vis.hitMesh);
      }
    }
    return meshes;
  }

  update(dt, time, camera, state, opts = {}) {
    this.logic.step(dt, state);
    const syncSig = this.logic.entries.map(e => `${e.wishId}:${e.phase}`).join('|');
    if (syncSig !== this._lastSyncSig) {
      this._lastSyncSig = syncSig;
      this._syncVisuals();
    }

    const entries = this.logic.entries;
    const maxLoop = Math.min(3, entries.length);
    const hideBubbles = Boolean(opts?.hideBubbles);
    const showAvatarDist = Number.isFinite(opts?.showAvatarDist) ? opts.showAvatarDist : 12;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 0;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 0;
    const canProject = !hideBubbles && Boolean(camera) && vw > 0 && vh > 0;

    if (canProject) {
      camera.getWorldDirection(_tsTmpCamDir);
    }

    for (let idx = 0; idx < maxLoop; idx++) {
      const entry = entries[idx];
      const vis = this.visuals.get(entry.wishId);
      if (!vis) continue;

      if (entry.phase === 'due') {
        vis.group.visible = false;
        vis.hitMesh.visible = false;
        if (!vis._lastBubbleHidden) {
          vis.bubbleEl?.classList.add('hidden');
          vis._lastBubbleHidden = true;
        }
        if (!vis._lastArrowHidden) {
          vis.arrowEl?.classList.add('hidden');
          vis._lastArrowHidden = true;
        }
        continue;
      }

      vis.group.visible = true;
      vis.hitMesh.visible = entry.phase !== 'leaving';

      // 1. 角色姿态与位移动画（60fps 丝滑行走步态）
      if (entry.phase === 'arriving' || entry.relocateTimer !== null) {
        const walkT = time + entry.seed * 0.13;
        const bob = Math.abs(Math.sin(walkT * 10.5)) * 0.022;
        vis.group.position.set(entry.wx, entry.wy + bob, entry.wz);
        vis.group.rotation.y = entry.yaw;
        vis.bodyPivot.rotation.z = Math.sin(walkT * 10.5) * 0.08;
        vis.armR.rotation.z = 0;
        vis.armR.rotation.x = Math.sin(walkT * 10.5) * 0.35;
        _tsSetEntryOpacity(vis, 1);
      } else if (entry.phase === 'leaving') {
        if (entry.leaveElapsed < entry.leaveWaveDuration) {
          const wt = entry.leaveElapsed / Math.max(0.01, entry.leaveWaveDuration);
          const hop = Math.abs(Math.sin(wt * Math.PI * 2)) * 0.025;
          vis.group.position.set(entry.wx, entry.wy + hop, entry.wz);
          if (camera) {
            vis.group.rotation.y = Math.atan2(camera.position.x - entry.wx, camera.position.z - entry.wz);
          }
          vis.bodyPivot.rotation.z = Math.sin(wt * Math.PI * 4) * 0.16;
          vis.armR.rotation.x = 0;
          vis.armR.rotation.z = 2.1 - Math.sin(wt * Math.PI * 6) * 0.45;
          _tsSetEntryOpacity(vis, 1);
        } else {
          const walkT = time + entry.seed * 0.13;
          const bob = Math.abs(Math.sin(walkT * 10.0)) * 0.020;
          vis.group.position.set(entry.wx, entry.wy + bob, entry.wz);
          vis.group.rotation.y = entry.yaw;
          vis.bodyPivot.rotation.z = Math.sin(walkT * 10.0) * 0.08;
          vis.armR.rotation.z = 0;
          vis.armR.rotation.x = Math.sin(walkT * 10.0) * 0.3;
          _tsSetEntryOpacity(vis, entry.leaveAlpha);
        }
      } else {
        // 待机踱步（格内半径 <= 0.25，起止平滑过渡无跳变）
        const paceBlend = Math.min(1, (entry.idleAge || 0) / 0.6);
        const a = time * 0.72 + entry.seed;
        const rx = 0.22 * paceBlend;
        const rz = 0.19 * paceBlend;
        const px = entry.wx + Math.cos(a) * rx;
        const pz = entry.wz + Math.sin(a * 0.85) * rz;
        const vx = -Math.sin(a) * 0.22 * 0.72;
        const vz = Math.cos(a * 0.85) * 0.19 * 0.72 * 0.85;
        const paceT = time + entry.seed * 0.17;
        const stepBob = Math.abs(Math.sin(paceT * 5.2 + entry.seed)) * 0.015;
        const readyHop = entry.phase === 'ready' ? Math.max(0, Math.sin(paceT * 6.5)) * 0.024 : 0;

        vis.group.position.set(px, entry.wy + stepBob + readyHop, pz);
        vis.group.rotation.y = Math.atan2(vx, vz);
        vis.bodyPivot.rotation.z = Math.sin(paceT * 5.2 + entry.seed) * 0.04;
        vis.armR.rotation.z = 0;
        vis.armR.rotation.x = 0;
        _tsSetEntryOpacity(vis, 1);
      }

      // 2. DOM 气泡与边缘箭头（translate 合成零回流 + 位置脏检测）
      const showUiForPhase = entry.phase === 'waiting' || entry.phase === 'heard' || entry.phase === 'ready';
      if (!canProject || !showUiForPhase) {
        if (!vis._lastBubbleHidden) {
          vis.bubbleEl?.classList.add('hidden');
          vis._lastBubbleHidden = true;
        }
        if (!vis._lastArrowHidden) {
          vis.arrowEl?.classList.add('hidden');
          vis._lastArrowHidden = true;
        }
        continue;
      }

      this._updateBubbleContent(entry, vis);

      const pos = vis.group.position;
      _tsTmpVec.set(pos.x, pos.y + 0.34, pos.z);
      _tsTmpDiff.subVectors(_tsTmpVec, camera.position);
      const camDist = _tsTmpDiff.length();
      const behind = _tsTmpDiff.dot(_tsTmpCamDir) <= 0.05;
      _tsTmpVec.project(camera);

      const ndcX = behind ? -_tsTmpVec.x : _tsTmpVec.x;
      const ndcY = behind ? -_tsTmpVec.y : _tsTmpVec.y;
      const sx = (ndcX * 0.5 + 0.5) * vw;
      const sy = (-ndcY * 0.5 + 0.5) * vh;
      const inDepth = !behind && _tsTmpVec.z >= -1 && _tsTmpVec.z <= 1;
      const onScreen = inDepth && sx >= 24 && sx <= vw - 24 && sy >= 28 && sy <= vh - 24;

      if (onScreen) {
        if (vis.bubbleEl) {
          if (vis._lastBubbleHidden) {
            vis.bubbleEl.classList.remove('hidden');
            vis._lastBubbleHidden = false;
          }
          const showAv = camDist < showAvatarDist;
          if (showAv !== vis._lastShowAvatar) {
            vis.bubbleEl.classList.toggle('show-avatar', showAv);
            vis._lastShowAvatar = showAv;
          }
          if (Math.abs(sx - vis._lastBx) >= 0.4 || Math.abs(sy - vis._lastBy) >= 0.4) {
            vis._lastBx = sx;
            vis._lastBy = sy;
            vis.bubbleEl.style.translate = `${sx.toFixed(1)}px ${sy.toFixed(1)}px`;
          }
        }
        if (!vis._lastArrowHidden) {
          vis.arrowEl?.classList.add('hidden');
          vis._lastArrowHidden = true;
        }
      } else {
        if (!vis._lastBubbleHidden) {
          vis.bubbleEl?.classList.add('hidden');
          vis._lastBubbleHidden = true;
        }
        if (vis.arrowEl && (entry.phase === 'waiting' || entry.phase === 'ready')) {
          const { ax, ay, dx, dy } = _tsClampArrowToViewport(sx, sy, vw, vh);
          if (vis._lastArrowHidden) {
            vis.arrowEl.classList.remove('hidden');
            vis._lastArrowHidden = false;
          }
          const isReady = entry.phase === 'ready';
          if (isReady !== vis._lastArrowReady) {
            vis.arrowEl.classList.toggle('ready', isReady);
            vis._lastArrowReady = isReady;
          }
          if (Math.abs(ax - vis._lastAx) >= 0.4 || Math.abs(ay - vis._lastAy) >= 0.4) {
            vis._lastAx = ax;
            vis._lastAy = ay;
            vis.arrowEl.style.translate = `${ax.toFixed(1)}px ${ay.toFixed(1)}px`;
          }
          const glyph = _tsGetArrowGlyph(dx, dy);
          if (vis.arrowDirEl && glyph !== vis._lastArrowDir) {
            vis._lastArrowDir = glyph;
            vis.arrowDirEl.textContent = glyph;
          }
        } else if (!vis._lastArrowHidden) {
          vis.arrowEl?.classList.add('hidden');
          vis._lastArrowHidden = true;
        }
      }
    }
  }

  dispose() {
    for (const vis of this.visuals.values()) {
      _tsDisposeVisual(vis);
    }
    this.visuals.clear();
    this.root?.parent?.remove?.(this.root);
    this.hitGeo?.dispose?.();
    this.hitMat?.dispose?.();
    this.shadowGeo?.dispose?.();
    this.shadowMat?.dispose?.();
  }
}
