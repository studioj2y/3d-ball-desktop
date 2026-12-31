import * as THREE from 'three';
import {
  HALF_GRID,
  TILE_SIZE,
  WATER_Y,
  RAIL_Y,
} from './constants.js';
import {
  BOTTLE_RADIUS,
  PORTAL_WEST,
} from './railGraph.js';
import {
  applyWatercolorToon,
  mergeStaticGroupByMaterial,
  _mbMergeToVertexColoredMesh,
  createInvertedHullOutlineMesh,
} from './meshMaterials.js';

/**
 * 制作黄铜铭牌 CanvasTexture
 */
export function createPlaqueTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  // 黄铜拉丝底色
  const grad = ctx.createLinearGradient(0, 0, 512, 128);
  grad.addColorStop(0, '#d7b25a');
  grad.addColorStop(0.5, '#f0d484');
  grad.addColorStop(1, '#b88f3b');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 128);

  // 边框与铆钉
  ctx.strokeStyle = '#6f511c';
  ctx.lineWidth = 6;
  ctx.strokeRect(10, 10, 492, 108);
  ctx.fillStyle = '#5e4214';
  for (const [rx, ry] of [[24, 24], [488, 24], [24, 104], [488, 104]]) {
    ctx.beginPath();
    ctx.arc(rx, ry, 5, 0, Math.PI * 2);
    ctx.fill();
  }

  // 文字
  ctx.fillStyle = '#3b2809';
  ctx.font = 'bold 34px "Microsoft YaHei", "PingFang SC", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('潮音电车箱 · SHIO-OTO', 256, 52);
  ctx.font = '600 18px Georgia, serif';
  ctx.fillStyle = '#593d12';
  ctx.fillText('SEASIDE MINIATURE RAILWAY DIORAMA', 256, 88);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 构建 3D 「瓶中浮空站台」圆形浮空岛底座、深锥岩底、碧海、穿球门环与透明玻璃球
 */
export function createDioramaBase(scene, assets) {
  const baseGroup = new THREE.Group();
  const radiusWater = BOTTLE_RADIUS + 0.11; // 8.96 for 18x18
  const sphereR = radiusWater + 0.99;       // 9.95
  const sphereCenterY = 0.25;
  const rockTopR = radiusWater + 0.12;      // 9.08
  const rockHeight = 6.8;
  const rimR = radiusWater + 0.09;          // 9.05
  const skyStartX = radiusWater + 0.04;     // 9.00
  const baseScale = radiusWater / 6.96;

  const brassMat = applyWatercolorToon(new THREE.MeshLambertMaterial({ color: '#d9b563' }), {
    toneProfile: 'wood',
    sheen: 0.52,
    gloss: 34.0,
  });
  const portalLampMat = new THREE.MeshLambertMaterial({
    color: '#fff2ba',
    emissive: '#ffd86b',
    emissiveIntensity: 0.75,
  });
  const seabedMat = new THREE.MeshLambertMaterial({ color: '#ffffff' });
  const stoneRimHiMat = assets?.mat('stone') || applyWatercolorToon(new THREE.MeshLambertMaterial({ color: '#c4b9a8' }));
  const mossMat = new THREE.MeshLambertMaterial({ color: '#68b256' });
  const mossDeepMat = new THREE.MeshLambertMaterial({ color: '#4f914a' });
  const mossBrightMat = new THREE.MeshLambertMaterial({ color: '#84c466' });
  const mossMergedMat =
    assets?.mat('mossVertexCol', () => new THREE.MeshLambertMaterial({ vertexColors: true })) ||
    applyWatercolorToon(new THREE.MeshLambertMaterial({ vertexColors: true }), { toneProfile: 'foliage' });

  // 1. 柔和手绘分层海岸岩锥（光滑曲面 + 暖砂岩 → 赭红土 → 暮紫石 → 深靛基岩地质色带，告别低模硬折面）
  const rockGeo = new THREE.CylinderGeometry(rockTopR, 0.26, rockHeight, 56, 18, false);
  const rPos = rockGeo.attributes.position;
  const rCols = new Float32Array(rPos.count * 3);
  const cSand = new THREE.Color('#f6dca8');
  const cOchre = new THREE.Color('#e5ab80');
  const cMauve = new THREE.Color('#bc99ba');
  const cIndigo = new THREE.Color('#968cba');
  const cDeep = new THREE.Color('#8079ab');
  const tmpCol = new THREE.Color();
  const rockHalfH = rockHeight * 0.5;
  const smoothstep01 = (e0, e1, x) => {
    const t = Math.max(0, Math.min(1, (x - e0) / Math.max(1e-5, e1 - e0)));
    return t * t * (3 - 2 * t);
  };

  for (let i = 0; i < rPos.count; i++) {
    const x = rPos.getX(i);
    const y = rPos.getY(i);
    const z = rPos.getZ(i);
    const horizR = Math.hypot(x, z);
    const tDown = Math.max(0, Math.min(1, (rockHalfH - y) / rockHeight));
    const theta = horizR > 0.001 ? Math.atan2(z, x) : 0;
    let ledgeWave = 0;

    if (horizR > 0.08 && tDown > 0.025) {
      const prof = Math.pow(Math.max(0, 1 - Math.pow(tDown, 1.44)), 0.62);
      const baseTargetR = Math.max(0.24, rockTopR * prof);
      const strataMask = Math.sin(tDown * Math.PI);
      ledgeWave = Math.sin(tDown * Math.PI * 5.0 + Math.sin(theta * 3.0) * 0.55);
      const crag = tDown < 0.95
        ? (
            Math.sin(theta * 5 + tDown * 3.2) * 0.42 +
            Math.cos(theta * 8 - tDown * 2.4) * 0.26 +
            Math.sin(theta * 13 + tDown * 5.2) * 0.11 +
            ledgeWave * 0.16
          ) * (0.66 * strataMask)
        : 0;
      const targetR = Math.max(0.22, baseTargetR + crag);
      const scale = targetR / horizR;
      rPos.setX(i, x * scale);
      rPos.setZ(i, z * scale);
    }

    // 波浪形手绘地质分带（仿 pixel-worlds/drawn 截面土层与紫岩过渡）
    const strataShift = Math.sin(theta * 3.0) * 0.042 + Math.cos(theta * 6.0 + 0.8) * 0.022;
    const tb = Math.max(0, Math.min(1, tDown + strataShift));
    tmpCol.copy(cSand);
    tmpCol.lerp(cOchre, smoothstep01(0.14, 0.24, tb));
    tmpCol.lerp(cMauve, smoothstep01(0.38, 0.50, tb));
    tmpCol.lerp(cIndigo, smoothstep01(0.64, 0.76, tb));
    tmpCol.lerp(cDeep, smoothstep01(0.84, 0.98, tb));
    const creviceShade = Math.max(0.91, 1.0 - Math.max(0, -ledgeWave) * 0.07);
    tmpCol.multiplyScalar(creviceShade);
    rCols[i * 3] = tmpCol.r;
    rCols[i * 3 + 1] = tmpCol.g;
    rCols[i * 3 + 2] = tmpCol.b;
  }
  rockGeo.setAttribute('color', new THREE.BufferAttribute(rCols, 3));
  rockGeo.computeVertexNormals();

  const rockMat = applyWatercolorToon(new THREE.MeshLambertMaterial({
    vertexColors: true,
    flatShading: false,
  }), { toneProfile: 'stone' });
  const rockMesh = new THREE.Mesh(rockGeo, rockMat);
  rockMesh.position.y = WATER_Y - rockHalfH - 0.05;
  rockMesh.castShadow = false;
  rockMesh.receiveShadow = false;
  rockMesh.userData = { isDioramaRockBase: true };
  baseGroup.add(rockMesh);

  const rockOutline = createInvertedHullOutlineMesh(rockGeo, 1.35);
  if (rockOutline) {
    rockOutline.position.copy(rockMesh.position);
    baseGroup.add(rockOutline);
  }

  // 1b. 7 处圆润海蚀岩台与副岩柱（柔和着色 + 明亮紫岩分层，合并单 Draw Call）
  const spireGroup = new THREE.Group();
  const spireUpperMat = applyWatercolorToon(new THREE.MeshLambertMaterial({ color: '#e5ab80' }));
  const spireMidMat = applyWatercolorToon(new THREE.MeshLambertMaterial({ color: '#bc99ba' }));
  const spireTipMat = applyWatercolorToon(new THREE.MeshLambertMaterial({ color: '#968cba' }));
  const buttressSpecs = [
    { angle: 0.72, radial: 5.55 * baseScale, topY: -0.75, h: 2.8, topR: 1.35, botR: 0.28, segs: 12 },
    { angle: 1.48, radial: 5.20 * baseScale, topY: -1.10, h: 3.1, topR: 1.05, botR: 0.22, segs: 11 },
    { angle: 2.24, radial: 5.40 * baseScale, topY: -0.95, h: 3.6, topR: 1.42, botR: 0.26, segs: 12 },
    { angle: 3.25, radial: 5.65 * baseScale, topY: -0.82, h: 2.6, topR: 1.18, botR: 0.25, segs: 11 },
    { angle: 4.18, radial: 5.05 * baseScale, topY: -1.25, h: 3.9, topR: 1.34, botR: 0.22, segs: 12 },
    { angle: 5.02, radial: 5.75 * baseScale, topY: -0.88, h: 2.4, topR: 1.08, botR: 0.26, segs: 11 },
    { angle: 5.80, radial: 5.25 * baseScale, topY: -1.02, h: 3.2, topR: 1.24, botR: 0.22, segs: 12 },
  ];
  for (let i = 0; i < buttressSpecs.length; i++) {
    const sp = buttressSpecs[i];
    const cx = Math.cos(sp.angle) * sp.radial;
    const cz = Math.sin(sp.angle) * sp.radial;
    const capShelf = new THREE.Mesh(
      new THREE.CylinderGeometry(sp.topR, sp.topR * 0.82, sp.h * 0.28, sp.segs),
      spireUpperMat
    );
    capShelf.position.set(cx, sp.topY - sp.h * 0.14, cz);
    capShelf.rotation.y = sp.angle;
    spireGroup.add(capShelf);

    const spireBody = new THREE.Mesh(
      new THREE.CylinderGeometry(sp.topR * 0.80, sp.botR, sp.h * 0.72, sp.segs),
      i % 2 === 0 ? spireMidMat : spireTipMat
    );
    spireBody.position.set(cx * 0.96, sp.topY - sp.h * 0.64, cz * 0.96);
    spireBody.rotation.y = sp.angle + 0.35;
    spireGroup.add(spireBody);
  }
  const mergedSpires = _mbMergeToVertexColoredMesh(spireGroup, rockMat);
  if (mergedSpires) {
    mergedSpires.castShadow = false;
    mergedSpires.receiveShadow = false;
    mergedSpires.raycast = () => {};
    baseGroup.add(mergedSpires);
    const spireOutline = createInvertedHullOutlineMesh(mergedSpires.geometry, 1.12);
    if (spireOutline) baseGroup.add(spireOutline);
  }
  spireUpperMat.dispose();
  spireMidMat.dispose();
  spireTipMat.dispose();

  const portalZ = (PORTAL_WEST.gz - HALF_GRID) * TILE_SIZE; // -0.5

  // 1c. 24 簇蓬松双色海岸垂苔与细藤蔓（合并单 Draw Call）
  const mossGroup = new THREE.Group();
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2 + 0.16;
    const vx = Math.cos(a) * (radiusWater - 0.01);
    const vz = Math.sin(a) * (radiusWater - 0.01);
    if (Math.abs(vz - portalZ) < 0.74 && Math.abs(vx) > radiusWater - 1.2) continue;
    if (vz > radiusWater - 0.65 && Math.abs(vx) < 0.95) continue;

    const cushionMat = i % 3 === 0 ? mossBrightMat : i % 2 === 0 ? mossMat : mossDeepMat;
    const rMain = 0.25 + (i % 3) * 0.05;
    const domeA = new THREE.Mesh(new THREE.IcosahedronGeometry(rMain, 1), cushionMat);
    domeA.scale.set(1.2, 0.72, 1.0);
    domeA.position.set(vx * 0.985, WATER_Y - 0.14, vz * 0.985);
    mossGroup.add(domeA);

    const sideA = a + (i % 2 === 0 ? 0.045 : -0.045);
    const domeB = new THREE.Mesh(new THREE.IcosahedronGeometry(rMain * 0.78, 0), i % 2 === 0 ? mossDeepMat : mossBrightMat);
    domeB.scale.set(1.05, 0.85, 0.95);
    domeB.position.set(Math.cos(sideA) * (radiusWater - 0.02), WATER_Y - 0.28, Math.sin(sideA) * (radiusWater - 0.02));
    mossGroup.add(domeB);

    const vineLen = 0.48 + (i % 4) * 0.22;
    const vine = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.012, vineLen, 5), mossDeepMat);
    vine.position.set(vx * 0.975, WATER_Y - 0.26 - vineLen * 0.5, vz * 0.975);
    mossGroup.add(vine);
  }
  const mergedMoss = _mbMergeToVertexColoredMesh(mossGroup, mossMergedMat);
  if (mergedMoss) {
    mergedMoss.castShadow = false;
    mergedMoss.receiveShadow = true;
    mergedMoss.raycast = () => {};
    baseGroup.add(mergedMoss);
  }
  mossMat.dispose();
  mossDeepMat.dispose();
  mossBrightMat.dispose();

  // 1d. 5 块绕浮空锥体缓慢上下呼吸的层状悬浮小岩岛（每块合并单 Draw Call）
  const satellites = [];
  const satDefs = [
    { x: -4.9 * baseScale, y: -2.7, z: 3.6 * baseScale, r: 0.48, grass: true, phase: 0.3 },
    { x: 5.2 * baseScale, y: -3.4, z: 2.9 * baseScale, r: 0.50, grass: true, phase: 1.9 },
    { x: -3.8 * baseScale, y: -2.9, z: -4.5 * baseScale, r: 0.40, grass: true, phase: 3.4 },
    { x: 4.3 * baseScale, y: -4.3, z: -4.2 * baseScale, r: 0.44, grass: true, phase: 4.9 },
    { x: -1.1 * baseScale, y: -4.7, z: 4.9 * baseScale, r: 0.36, grass: false, phase: 5.7 },
  ];
  const satRockUpperMat = new THREE.MeshLambertMaterial({ color: '#e5ab80' });
  const satRockTipMat = new THREE.MeshLambertMaterial({ color: '#968cba' });
  const satGrassMat = new THREE.MeshLambertMaterial({ color: '#8db56a' });
  const satMergedMat =
    assets?.mat('satVertexCol', () => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: false })) ||
    applyWatercolorToon(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: false }), { toneProfile: 'stone' });
  for (const sd of satDefs) {
    const g = new THREE.Group();
    const topSlab = new THREE.Mesh(new THREE.CylinderGeometry(sd.r * 1.05, sd.r * 0.92, sd.r * 0.42, 11), satRockUpperMat);
    topSlab.position.y = sd.r * 0.25;
    g.add(topSlab);

    const botCone = new THREE.Mesh(new THREE.CylinderGeometry(sd.r * 0.88, sd.r * 0.16, sd.r * 0.95, 11), satRockTipMat);
    botCone.position.y = -sd.r * 0.42;
    botCone.rotation.y = 0.45;
    g.add(botCone);

    if (sd.grass) {
      const cap = new THREE.Mesh(new THREE.IcosahedronGeometry(sd.r * 0.92, 1), satGrassMat);
      cap.scale.set(1.12, 0.36, 1.04);
      cap.position.y = sd.r * 0.52;
      g.add(cap);
    }
    const mergedSat = _mbMergeToVertexColoredMesh(g, satMergedMat);
    if (mergedSat) {
      mergedSat.castShadow = false;
      mergedSat.receiveShadow = false;
      mergedSat.raycast = () => {};
      const satOutline = createInvertedHullOutlineMesh(mergedSat.geometry, 0.95);
      if (satOutline) g.add(satOutline);
    }
    g.position.set(sd.x, sd.y, sd.z);
    baseGroup.add(g);
    satellites.push({ group: g, baseY: sd.y, phase: sd.phase });
  }
  satRockUpperMat.dispose();
  satRockTipMat.dispose();
  satGrassMat.dispose();

  // 2. 圆形石碗护岸堤（合并为单个 Mesh，在东西穿球门与南瀑布处自动留出豁口）
  const rimGroup = new THREE.Group();
  const rimSegs = 80;
  for (let i = 0; i < rimSegs; i++) {
    const a = ((i + 0.5) / rimSegs) * Math.PI * 2;
    const rx = Math.cos(a) * rimR;
    const rz = Math.sin(a) * rimR;
    if (Math.abs(rz - portalZ) < 0.38 && Math.abs(rx) > radiusWater - 0.8) continue; // 东西铁路出口
    if (rz > radiusWater - 0.5 && Math.abs(rx) < 0.4) continue; // 南缘瀑布出口
    const segLen = (Math.PI * 2 * rimR) / rimSegs + 0.04;
    const stoneSeg = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, segLen), stoneRimHiMat);
    stoneSeg.position.set(rx, WATER_Y + 0.04, rz);
    stoneSeg.rotation.y = -a;
    stoneSeg.castShadow = true;
    stoneSeg.receiveShadow = true;
    rimGroup.add(stoneSeg);
  }
  mergeStaticGroupByMaterial(rimGroup);
  for (const ch of rimGroup.children) {
    if (ch.isMesh && ch.geometry) {
      const rimOutline = createInvertedHullOutlineMesh(ch.geometry, 0.78);
      if (rimOutline) rimGroup.add(rimOutline);
      break;
    }
  }
  baseGroup.add(rimGroup);

  // 3. 圆形海底深盆与动态极坐标碧海圆盘
  const seabed = new THREE.Mesh(new THREE.CircleGeometry(radiusWater - 0.01, 56), seabedMat);
  seabed.rotation.x = -Math.PI / 2;
  seabed.position.y = 0.02;
  seabed.receiveShadow = true;
  baseGroup.add(seabed);

  const hitPlane = new THREE.Mesh(
    new THREE.CircleGeometry(radiusWater - 0.01, 48),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  hitPlane.rotation.x = -Math.PI / 2;
  hitPlane.position.y = WATER_Y;
  hitPlane.name = 'gridHitPlane';
  baseGroup.add(hitPlane);

  // 极坐标圆盘水体几何体（均衡分段承载交互式水波与着色器涟漪）
  const rings = 24;
  const sectors = 56;
  const vertCount = 1 + rings * sectors;
  const wPositions = new Float32Array(vertCount * 3);
  const wColors = new Float32Array(vertCount * 3);
  const shallowCol = new THREE.Color('#82ecec');
  const midCol = new THREE.Color('#42b8dc');
  const deepCol = new THREE.Color('#247cb5');
  const wColTmp = new THREE.Color();

  wPositions[0] = 0;
  wPositions[1] = 0;
  wPositions[2] = 0;
  wColors[0] = shallowCol.r;
  wColors[1] = shallowCol.g;
  wColors[2] = shallowCol.b;

  let vIdx = 1;
  for (let ri = 1; ri <= rings; ri++) {
    const frac = ri / rings;
    const rad = frac * radiusWater;
    if (frac < 0.62) wColTmp.lerpColors(shallowCol, midCol, frac / 0.62);
    else wColTmp.lerpColors(midCol, deepCol, (frac - 0.62) / 0.38);

    for (let si = 0; si < sectors; si++) {
      const th = (si / sectors) * Math.PI * 2;
      const vx = Math.cos(th) * rad;
      const vz = Math.sin(th) * rad;
      wPositions[vIdx * 3] = vx;
      wPositions[vIdx * 3 + 1] = 0;
      wPositions[vIdx * 3 + 2] = vz;
      wColors[vIdx * 3] = wColTmp.r;
      wColors[vIdx * 3 + 1] = wColTmp.g;
      wColors[vIdx * 3 + 2] = wColTmp.b;
      vIdx++;
    }
  }

  const wIndices = [];
  for (let si = 0; si < sectors; si++) {
    const next = (si + 1) % sectors;
    wIndices.push(0, 1 + next, 1 + si);
  }
  for (let ri = 1; ri < rings; ri++) {
    const rowA = 1 + (ri - 1) * sectors;
    const rowB = 1 + ri * sectors;
    for (let si = 0; si < sectors; si++) {
      const next = (si + 1) % sectors;
      const a = rowA + si;
      const b = rowA + next;
      const c = rowB + si;
      const d = rowB + next;
      wIndices.push(a, b, c, b, d, c);
    }
  }

  const waterGeo = new THREE.BufferGeometry();
  waterGeo.setAttribute('position', new THREE.BufferAttribute(wPositions, 3));
  waterGeo.setAttribute('color', new THREE.BufferAttribute(wColors, 3));
  waterGeo.setIndex(wIndices);
  waterGeo.computeVertexNormals();

  const waterUniforms = { uWaterTime: { value: 0 } };
  const waterMat = new THREE.MeshLambertMaterial({
    color: '#ffffff',
    vertexColors: true,
    transparent: true,
    opacity: 0.86,
    depthWrite: false,
  });
  waterMat.onBeforeCompile = shader => {
    shader.uniforms.uWaterTime = waterUniforms.uWaterTime;
    shader.vertexShader = 'uniform float uWaterTime;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <beginnormal_vertex>',
      `float _wArgX = position.x * 1.1 + uWaterTime * 1.7;
      float _wArgZ = position.z * 1.3 + uWaterTime * 1.3;
      vec3 objectNormal = normalize(vec3(-0.0165 * cos(_wArgX), 1.0, 0.0156 * sin(_wArgZ)));`
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `vec3 transformed = vec3(position);
      transformed.y += sin(_wArgX) * 0.015 + cos(_wArgZ) * 0.012;`
    );
  };
  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.position.y = WATER_Y;
  waterMesh.receiveShadow = false;
  baseGroup.add(waterMesh);

  // 4. 南侧拱形溢流云瀑（流动 GLSL 着色器水纹 + 拉长落水条纹 + 翻涌底部云雾，depthWrite:false 免描边）
  const fallH = WATER_Y + 4.8;
  const fallSegsX = 8;
  const fallSegsY = 22;
  const fallVerts = [];
  const fallUvs = [];
  const fallIndices = [];

  for (let iy = 0; iy <= fallSegsY; iy++) {
    const ty = iy / fallSegsY; // 0=缺口顶部, 1=底部云雾
    const archCurve = 1.0 - Math.pow(1.0 - ty, 2.6);
    const wy = ty < 0.12
      ? WATER_Y + Math.sin((ty / 0.12) * Math.PI) * 0.025 - ty * 0.45
      : WATER_Y - 0.054 - ((ty - 0.12) / 0.88) * (fallH - 0.054);
    const wz = radiusWater - 0.12 + archCurve * 0.34;
    const halfW = 0.28 + ty * 0.16;
    for (let ix = 0; ix <= fallSegsX; ix++) {
      const tx = ix / fallSegsX;
      const wx = (tx - 0.5) * 2.0 * halfW;
      const bowZ = (1.0 - Math.abs(tx - 0.5) * 2.0) * 0.045;
      fallVerts.push(wx, wy, wz + bowZ);
      fallUvs.push(tx, ty);
    }
  }
  for (let iy = 0; iy < fallSegsY; iy++) {
    for (let ix = 0; ix < fallSegsX; ix++) {
      const a = iy * (fallSegsX + 1) + ix;
      const b = a + 1;
      const c = a + (fallSegsX + 1);
      const d = c + 1;
      fallIndices.push(a, c, b, b, c, d);
    }
  }

  const fallGeo = new THREE.BufferGeometry();
  fallGeo.setAttribute('position', new THREE.Float32BufferAttribute(fallVerts, 3));
  fallGeo.setAttribute('uv', new THREE.Float32BufferAttribute(fallUvs, 2));
  fallGeo.setIndex(fallIndices);
  fallGeo.computeVertexNormals();

  const fallMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uNightAmt: { value: 0 },
      uSunsetAmt: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uNightAmt;
      uniform float uSunsetAmt;
      varying vec2 vUv;

      float wfHash(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.17);
        return fract(p.x * p.y);
      }

      float wfNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(wfHash(i), wfHash(i + vec2(1.0, 0.0)), f.x),
          mix(wfHash(i + vec2(0.0, 1.0)), wfHash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      void main() {
        float edgeFeather = smoothstep(0.0, 0.22, vUv.x) * smoothstep(1.0, 0.78, vUv.x);
        float bottomFade = 1.0 - smoothstep(0.76, 1.0, vUv.y);
        float s1 = wfNoise(vec2(vUv.x * 11.0, vUv.y * 5.2 - uTime * 1.85));
        float s2 = wfNoise(vec2(vUv.x * 19.0 + 3.7, vUv.y * 8.4 - uTime * 2.55));
        float streaks = pow(clamp(s1 * 0.55 + s2 * 0.55, 0.0, 1.0), 1.45);
        float crestFoam = (1.0 - smoothstep(0.0, 0.16, vUv.y)) * (0.65 + 0.35 * s2);
        float foam = clamp(streaks * 0.85 + crestFoam, 0.0, 1.0);

        vec3 dayBase = vec3(0.56, 0.87, 0.96);
        vec3 sunsetBase = vec3(0.92, 0.69, 0.58);
        vec3 nightBase = vec3(0.30, 0.45, 0.69);
        vec3 waterCol = mix(dayBase, sunsetBase, clamp(uSunsetAmt, 0.0, 1.0));
        waterCol = mix(waterCol, nightBase, clamp(uNightAmt, 0.0, 1.0));

        vec3 foamCol = mix(vec3(0.95, 0.99, 1.0), vec3(1.0, 0.91, 0.82), clamp(uSunsetAmt, 0.0, 1.0) * 0.8);
        foamCol = mix(foamCol, vec3(0.72, 0.84, 0.98), clamp(uNightAmt, 0.0, 1.0) * 0.82);

        vec3 col = mix(waterCol, foamCol, foam * 0.78);
        float alpha = edgeFeather * bottomFade * (0.58 + foam * 0.32);
        if (alpha <= 0.02) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const fallRibbon = new THREE.Mesh(fallGeo, fallMat);
  fallRibbon.castShadow = false;
  fallRibbon.receiveShadow = false;
  fallRibbon.userData.noShadow = true;
  fallRibbon.raycast = () => {};
  baseGroup.add(fallRibbon);

  // 顶部溢口细白浪花条
  const crestMat = new THREE.MeshBasicMaterial({ color: '#f3fcff', transparent: true, opacity: 0.74, depthWrite: false });
  const crestMesh = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.045, 0.14), crestMat);
  crestMesh.position.set(0, WATER_Y + 0.016, radiusWater - 0.02);
  crestMesh.castShadow = false;
  crestMesh.userData.noShadow = true;
  crestMesh.raycast = () => {};
  baseGroup.add(crestMesh);

  // 28 条加速下落水丝粒子（随重力拉伸）
  const waterfallDrops = [];
  const dropGeo = new THREE.CylinderGeometry(0.018, 0.032, 0.14, 5);
  const dropMat = new THREE.MeshBasicMaterial({ color: '#eefcff', transparent: true, opacity: 0.70, depthWrite: false });
  const dropInst = new THREE.InstancedMesh(dropGeo, dropMat, 28);
  dropInst.castShadow = false;
  dropInst.receiveShadow = false;
  dropInst.raycast = () => {};
  dropInst.frustumCulled = false;
  baseGroup.add(dropInst);
  const dropDummy = new THREE.Object3D();
  for (let i = 0; i < 28; i++) {
    waterfallDrops.push({
      age: (i / 28) * 1.45,
      life: 1.45,
      ox: (Math.random() - 0.5) * 0.54,
      oz: radiusWater + 0.14 + Math.random() * 0.14,
    });
  }

  // 9 团在瀑布底端缓慢翻涌扩散的半透明云雾
  const mistMat = new THREE.MeshBasicMaterial({ color: '#f2fbff', transparent: true, opacity: 0.34, depthWrite: false });
  const mistPuffs = [];
  const mistGeo = new THREE.IcosahedronGeometry(0.36, 1);
  const mistInst = new THREE.InstancedMesh(mistGeo, mistMat, 9);
  mistInst.castShadow = false;
  mistInst.receiveShadow = false;
  mistInst.raycast = () => {};
  mistInst.frustumCulled = false;
  baseGroup.add(mistInst);
  for (let i = 0; i < 9; i++) {
    mistPuffs.push({
      age: (i / 9) * 2.2,
      life: 2.2,
      ox: ((i % 3) - 1) * 0.32,
      oz: radiusWater + 0.20 + (Math.floor(i / 3) - 1) * 0.16,
    });
  }
  const dropColDay = new THREE.Color('#eefcff');
  const dropColSunset = new THREE.Color('#ffe7d1');
  const dropColNight = new THREE.Color('#b6cff5');
  const mistColTmp = new THREE.Color();

  // 5. 东西金色穿球门环（去除发白玻璃球罩与赤道框，提升浮空海岛通透度）
  const portalRingGeo = new THREE.TorusGeometry(0.68, 0.055, 10, 24);
  const portalGroup = new THREE.Group();

  for (const pxPos of [-rimR, rimR]) {
    const pRing = new THREE.Mesh(portalRingGeo, brassMat);
    pRing.position.set(pxPos, RAIL_Y + 0.24, portalZ);
    pRing.rotation.y = Math.PI / 2;
    pRing.castShadow = false;
    pRing.raycast = () => {};
    portalGroup.add(pRing);

    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.085, 8, 8), portalLampMat);
    lamp.position.set(pxPos, RAIL_Y + 0.94, portalZ);
    lamp.castShadow = false;
    lamp.raycast = () => {};
    portalGroup.add(lamp);
  }
  mergeStaticGroupByMaterial(portalGroup);
  baseGroup.add(portalGroup);

  // 6. 球外渐隐天际轨道栈桥 (|x| = skyStartX..skyStartX+4.2) — 合并为单个 ShaderMesh
  const skyGroup = new THREE.Group();
  const sleeperBaseGeo = new THREE.BoxGeometry(0.06, 0.024, 0.34);
  const railBaseGeo = new THREE.BoxGeometry(0.30, 0.026, 0.026);
  const sleeperColMat = new THREE.MeshBasicMaterial({ color: '#6c4932' });
  const railColMat = new THREE.MeshBasicMaterial({ color: '#dce4ec' });
  for (const side of [-1, 1]) {
    for (let i = 0; i < 14; i++) {
      const frac = i / 14;
      const op = 0.85 * Math.pow(1 - frac, 1.35);
      if (op <= 0.03) continue;
      const wx = side * (skyStartX + (i + 0.5) * 0.3);

      const sl = new THREE.Mesh(sleeperBaseGeo, sleeperColMat);
      sl.position.set(wx, RAIL_Y - 0.02, portalZ);
      skyGroup.add(sl);

      for (const rzSide of [-0.12, 0.12]) {
        const rail = new THREE.Mesh(railBaseGeo, railColMat);
        rail.position.set(wx, RAIL_Y + 0.008, portalZ + rzSide);
        skyGroup.add(rail);
      }
    }
  }
  const skyFadeMat = new THREE.ShaderMaterial({
    vertexShader: `
      varying vec3 vColor;
      varying float vAbsX;
      void main() {
        vColor = color;
        vAbsX = abs(position.x);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vColor;
      varying float vAbsX;
      void main() {
        float frac = clamp((vAbsX - ${skyStartX.toFixed(2)}) / 4.2, 0.0, 1.0);
        float alpha = 0.85 * pow(max(0.0, 1.0 - frac), 1.35);
        if (alpha <= 0.02) discard;
        gl_FragColor = vec4(vColor, alpha);
      }
    `,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
  });
  const skyMesh = _mbMergeToVertexColoredMesh(skyGroup, skyFadeMat, { preserveRelative: false });
  if (skyMesh) {
    skyMesh.castShadow = false;
    skyMesh.receiveShadow = false;
    skyMesh.raycast = () => {};
    baseGroup.add(skyMesh);
  }
  sleeperBaseGeo.dispose();
  railBaseGeo.dispose();
  sleeperColMat.dispose();
  railColMat.dispose();

  scene.add(baseGroup);
  return {
    baseGroup,
    hitPlane,
    seabedMesh: seabed,
    seabedMat,
    waterMesh,
    waterMat,
    radiusWater,
    updateWater(time) {
      waterUniforms.uWaterTime.value = time;
    },
    updateBottleAmbient(time, dt, nightAmt, sunsetAmt = 0) {
      portalLampMat.emissiveIntensity = 0.5 + sunsetAmt * 0.8 + nightAmt * 1.6;
      fallMat.uniforms.uTime.value = time;
      fallMat.uniforms.uNightAmt.value = nightAmt;
      fallMat.uniforms.uSunsetAmt.value = sunsetAmt;

      mistColTmp.copy(dropColDay).lerp(dropColSunset, Math.max(0, Math.min(1, sunsetAmt)));
      mistColTmp.lerp(dropColNight, Math.max(0, Math.min(1, nightAmt)));
      dropMat.color.copy(mistColTmp);
      mistMat.color.copy(mistColTmp);
      crestMat.color.copy(mistColTmp);

      for (const sat of satellites) {
        sat.group.position.y = sat.baseY + Math.sin(time * 1.4 + sat.phase) * 0.14;
      }
      for (let i = 0; i < waterfallDrops.length; i++) {
        const wd = waterfallDrops[i];
        wd.age += dt;
        if (wd.age >= wd.life) {
          wd.age = 0;
          wd.ox = (Math.random() - 0.5) * 0.54;
        }
        const prog = wd.age / wd.life;
        const accelY = prog * prog * 0.45 + prog * 0.55;
        dropDummy.position.set(wd.ox * (1 + prog * 0.35), WATER_Y - 0.12 - accelY * 4.85, wd.oz);
        dropDummy.rotation.set(0, 0, 0);
        dropDummy.scale.set(0.85 - prog * 0.25, 0.9 + prog * 2.1, 0.85 - prog * 0.25);
        dropDummy.updateMatrix();
        dropInst.setMatrixAt(i, dropDummy.matrix);
      }
      dropInst.instanceMatrix.needsUpdate = true;

      for (let i = 0; i < mistPuffs.length; i++) {
        const mp = mistPuffs[i];
        mp.age += dt;
        if (mp.age >= mp.life) {
          mp.age = 0;
        }
        const p = mp.age / mp.life;
        const swell = Math.sin(p * Math.PI);
        const sXZ = (0.75 + p * 1.05) * (0.45 + swell * 0.75);
        const sY = (0.45 + p * 0.55) * (0.45 + swell * 0.75);
        dropDummy.position.set(
          mp.ox * (1 + p * 0.9),
          -4.68 + Math.sin(time * 1.6 + i) * 0.10 - p * 0.25,
          mp.oz + p * 0.28
        );
        dropDummy.rotation.set(0, time * 0.35 + i, 0);
        dropDummy.scale.set(sXZ, sY, sXZ);
        dropDummy.updateMatrix();
        mistInst.setMatrixAt(i, dropDummy.matrix);
      }
      mistInst.instanceMatrix.needsUpdate = true;
    },
  };
}
