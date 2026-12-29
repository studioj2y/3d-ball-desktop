import * as THREE from 'three';
import {
  LEVEL_H,
  DIR_N,
  DIR_E,
  DIR_S,
  DIRS,
  DIR_INFO,
} from './constants.js';
import {
  gridToWorld,
  getNearestFacingAngle,
} from './railGraph.js';
import {
  addContactShadow,
  mergeStaticGroupByMaterial,
  createVolumetricBeamMaterial,
} from './meshMaterials.js';
import { instantiateModelIntoGroup } from './modelRegistry.js';

function _mbldDirToYaw(dir) {
  if (dir === DIR_S) return 0;
  if (dir === DIR_E) return Math.PI / 2;
  if (dir === DIR_N) return Math.PI;
  return -Math.PI / 2;
}

export function buildBuildingPart(state, gx, gz, tile, group, assets, dynamicRefs, sceneContext = null) {
  if (tile.level === 0) return;
  const b = tile.building;
  const baseY = tile.level * LEVEL_H;
  const roofMat = assets.getPaletteRoofMat(b.color);
  const facing = getNearestFacingAngle(state, gx, gz, b.type === 'station');

  const bGroup = new THREE.Group();
  bGroup.position.set(0, baseY, 0);
  bGroup.rotation.y = facing;

  const aoSizes = {
    station: [0.98, 0.88],
    house: [0.94, 0.94],
    onsen: [0.98, 0.98],
    shrine: [0.92, 0.92],
    lighthouse: [0.82, 0.82],
  };
  const [aoW, aoD] = aoSizes[b.type] || [0.9, 0.9];
  addContactShadow(bGroup, assets, aoW, aoD, 0.008);

  if (b.type === 'station') {
    buildStationMesh(bGroup, roofMat, assets, gx, gz);
  } else if (b.type === 'house') {
    buildHouseMesh(state, gx, gz, b, bGroup, roofMat, assets, dynamicRefs, tile.level, sceneContext);
  } else if (b.type === 'onsen') {
    buildOnsenMesh(state, bGroup, roofMat, assets, gx, gz, baseY, dynamicRefs, sceneContext);
  } else if (b.type === 'shrine') {
    buildShrineMesh(bGroup, assets, gx, gz);
  } else if (b.type === 'lighthouse') {
    buildLighthouseMesh(bGroup, assets, gx, gz, baseY, dynamicRefs);
  }

  group.add(bGroup);
}

/**
 * 复用精雕构件 1：日式切妻和瓦屋顶（含微翘飞檐、大栋屋脊与鬼瓦、封实山墙、破风板与檐下椽木）
 */
export function buildGabledJapaneseRoof(width, depth, height, roofMat, gableMat, assets, opts = {}) {
  const overhangX = opts.overhangX ?? 0.08;
  const overhangZ = opts.overhangZ ?? 0.08;
  const halfD = depth * 0.5;
  const run = halfD + overhangZ;
  const pitch = Math.atan2(height, halfD);
  const dy = Math.tan(pitch) * run;
  const slopeLen = Math.hypot(run, dy);
  const fullW = width + overhangX * 2;

  const rg = new THREE.Group();

  // 左右水密山墙三角体
  const gShape = new THREE.Shape();
  gShape.moveTo(-halfD, 0);
  gShape.lineTo(0, height);
  gShape.lineTo(halfD, 0);
  gShape.closePath();
  const gableW = Math.max(0.1, width - 0.014);
  const gableGeo = new THREE.ExtrudeGeometry(gShape, {
    depth: gableW,
    steps: 1,
    curveSegments: 1,
    bevelEnabled: false,
  });
  gableGeo.translate(0, 0, -gableW * 0.5);
  gableGeo.rotateY(Math.PI / 2);
  rg.add(new THREE.Mesh(gableGeo, gableMat));

  // 前后主瓦坡（绕 +X 旋转 +pitch 使 +Z 端自然下斜）
  const slopeGeo = new THREE.BoxGeometry(fullW, 0.036, slopeLen);
  const flareGeo = new THREE.BoxGeometry(fullW + 0.032, 0.024, 0.088);
  const bargeGeo = new THREE.BoxGeometry(0.024, 0.042, slopeLen * 0.98);
  const rafterGeo = new THREE.BoxGeometry(0.02, 0.02, slopeLen * 0.96);

  for (const side of [1, -1]) {
    const slope = new THREE.Mesh(slopeGeo, roofMat);
    slope.position.set(0, height - dy * 0.5 + 0.015, side * run * 0.5);
    slope.rotation.x = side * pitch;
    rg.add(slope);

    // 微翘飞檐外唇边
    const flare = new THREE.Mesh(flareGeo, roofMat);
    flare.position.set(0, height - dy + 0.018, side * (run + 0.024));
    flare.rotation.x = side * pitch * 0.34;
    flare.userData.noCastShadow = true;
    rg.add(flare);

    // 山墙两侧深木破风板
    for (const sx of [-fullW * 0.5 + overhangX * 0.35, fullW * 0.5 - overhangX * 0.35]) {
      const barge = new THREE.Mesh(bargeGeo, assets.mat('woodDark'));
      barge.position.set(sx, height - dy * 0.5 + 0.002, side * run * 0.5);
      barge.rotation.x = side * pitch;
      barge.userData.noCastShadow = true;
      rg.add(barge);
    }

    // 檐下露明小椽木
    for (let i = 0; i < 4; i++) {
      const rx = (-0.36 + (i / 3) * 0.72) * width;
      const rafter = new THREE.Mesh(rafterGeo, assets.mat('woodDark'));
      rafter.position.set(rx, height - dy * 0.5 - 0.012, side * run * 0.5);
      rafter.rotation.x = side * pitch;
      rafter.userData.noCastShadow = true;
      rg.add(rafter);
    }
  }

  // 立体屋脊大栋 + 两端鬼瓦封头
  const ridge = new THREE.Mesh(new THREE.BoxGeometry(fullW + 0.028, 0.052, 0.068), roofMat);
  ridge.position.set(0, height + 0.032, 0);
  rg.add(ridge);

  for (const sideX of [-1, 1]) {
    const oni = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.082, 0.078), assets.mat('charcoal'));
    oni.position.set(sideX * (fullW * 0.5 + 0.012), height + 0.048, 0);
    oni.rotation.z = sideX * -0.14;
    oni.userData.noCastShadow = true;
    rg.add(oni);
  }

  return rg;
}

/**
 * 复用精雕构件 2：立体木框格栅窗（外凸木框 + 突出窗台 + 格栅透暖光窗面）
 */
export function buildFramedWindow(w, h, assets) {
  const wg = new THREE.Group();
  const glass = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.016), assets.mat('windowWarm'));
  glass.position.z = 0.008;
  glass.userData.noCastShadow = true;
  wg.add(glass);

  const frameMat = assets.mat('woodDark');
  const topBar = new THREE.Mesh(new THREE.BoxGeometry(w + 0.036, 0.02, 0.032), frameMat);
  topBar.position.set(0, h * 0.5 + 0.006, 0.012);
  topBar.userData.noCastShadow = true;
  wg.add(topBar);

  const sill = new THREE.Mesh(new THREE.BoxGeometry(w + 0.054, 0.022, 0.044), frameMat);
  sill.position.set(0, -h * 0.5 - 0.008, 0.016);
  sill.userData.noCastShadow = true;
  wg.add(sill);

  for (const sx of [-w * 0.5 - 0.008, w * 0.5 + 0.008]) {
    const sidePost = new THREE.Mesh(new THREE.BoxGeometry(0.02, h + 0.012, 0.03), frameMat);
    sidePost.position.set(sx, 0, 0.012);
    sidePost.userData.noCastShadow = true;
    wg.add(sidePost);
  }
  return wg;
}

/**
 * 复用精雕构件 3：和风推拉木格门 + 门前踏脚石阶
 */
export function buildSlidingWoodDoor(w, h, assets) {
  const dg = new THREE.Group();
  const frameMat = assets.mat('woodDark');

  for (const sx of [-w * 0.5 - 0.01, w * 0.5 + 0.01]) {
    const jamb = new THREE.Mesh(new THREE.BoxGeometry(0.022, h + 0.01, 0.032), frameMat);
    jamb.position.set(sx, h * 0.5, 0.012);
    jamb.userData.noCastShadow = true;
    dg.add(jamb);
  }
  const lintel = new THREE.Mesh(new THREE.BoxGeometry(w + 0.044, 0.024, 0.036), frameMat);
  lintel.position.set(0, h + 0.008, 0.014);
  lintel.userData.noCastShadow = true;
  dg.add(lintel);

  for (let i = 0; i < 2; i++) {
    const leafW = w * 0.52;
    const lx = (i === 0 ? -1 : 1) * w * 0.23;
    const lz = i === 0 ? 0.008 : 0.017;
    const lowPanel = new THREE.Mesh(new THREE.BoxGeometry(leafW, h * 0.45, 0.014), assets.mat('woodWarm'));
    lowPanel.position.set(lx, h * 0.225, lz);
    lowPanel.userData.noCastShadow = true;
    dg.add(lowPanel);

    const shojiTop = new THREE.Mesh(new THREE.BoxGeometry(leafW, h * 0.52, 0.014), assets.mat('windowWarm'));
    shojiTop.position.set(lx, h * 0.72, lz);
    shojiTop.userData.noCastShadow = true;
    dg.add(shojiTop);
  }

  const stepStone = new THREE.Mesh(new THREE.BoxGeometry(w + 0.06, 0.026, 0.075), assets.mat('stone'));
  stepStone.position.set(0, 0.013, 0.038);
  stepStone.userData.noCastShadow = true;
  dg.add(stepStone);
  return dg;
}

export function buildStationMesh(bGroup, roofMat, assets, gx, gz) {
  const glbRes = instantiateModelIntoGroup('station', bGroup, assets, {
    gx,
    gz,
    roofMat,
    interactType: 'building',
    noCastShadowKeys: new Set(['lampWarm', 'windowWarm', 'stationSignMat', 'vendingGlow', 'yellowSign']),
  });
  if (glbRes.ok) return;

  // 砌石侧壁月台基座 + 顶面石板铺装
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.11, 0.86), assets.mat('stone'));
  plinth.position.set(0, 0.055, 0.04);
  bGroup.add(plinth);

  const deck = new THREE.Mesh(new THREE.BoxGeometry(0.90, 0.024, 0.84), assets.mat('roadStone'));
  deck.position.set(0, 0.12, 0.04);
  bGroup.add(deck);

  // 月台警示黄边 + 左侧两级登台小石阶
  const warnLine = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.014, 0.055), assets.mat('yellowSign'));
  warnLine.position.set(0, 0.134, 0.425);
  warnLine.userData.noCastShadow = true;
  bGroup.add(warnLine);

  for (let st = 0; st < 2; st++) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.048, 0.24), assets.mat('roadTrim'));
    step.position.set(-0.48 - st * 0.05, 0.085 - st * 0.045, 0.24);
    step.userData.noCastShadow = true;
    bGroup.add(step);
  }

  // 昭和木造候车小屋（原木腰墙 + 奶油灰泥 + 外露角柱）
  const baseY = 0.132;
  const cx = -0.07;
  const cz = -0.14;
  const woodLower = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.13, 0.42), assets.mat('woodWarm'));
  woodLower.position.set(cx, baseY + 0.065, cz);
  woodLower.userData = { interactType: 'building', gx, gz };
  bGroup.add(woodLower);

  const plasterUpper = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.22, 0.40), assets.mat('wallCream'));
  plasterUpper.position.set(cx, baseY + 0.24, cz);
  plasterUpper.userData = { interactType: 'building', gx, gz };
  bGroup.add(plasterUpper);

  for (const sx of [-0.31, 0.31]) {
    for (const sz of [-0.20, 0.20]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.35, 0.038), assets.mat('woodDark'));
      post.position.set(cx + sx, baseY + 0.175, cz + sz);
      bGroup.add(post);
    }
  }

  // 立体格子窗 + 推拉木门 + 复古圆挂钟
  const win = buildFramedWindow(0.24, 0.145, assets);
  win.position.set(cx - 0.15, baseY + 0.21, cz + 0.205);
  bGroup.add(win);

  const door = buildSlidingWoodDoor(0.19, 0.22, assets);
  door.position.set(cx + 0.14, baseY, cz + 0.205);
  bGroup.add(door);

  const clockRim = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.046, 0.022, 12), assets.mat('charcoal'));
  clockRim.rotation.x = Math.PI / 2;
  clockRim.position.set(cx + 0.14, baseY + 0.295, cz + 0.21);
  clockRim.userData.noCastShadow = true;
  bGroup.add(clockRim);
  const clockFace = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.026, 12), assets.mat('white'));
  clockFace.rotation.x = Math.PI / 2;
  clockFace.position.set(cx + 0.14, baseY + 0.295, cz + 0.212);
  clockFace.userData.noCastShadow = true;
  bGroup.add(clockFace);

  // 小屋切妻瓦顶
  const mainRoof = buildGabledJapaneseRoof(0.66, 0.44, 0.21, roofMat, assets.mat('wallCream'), assets);
  mainRoof.position.set(cx, baseY + 0.35, cz);
  bGroup.add(mainRoof);

  // 月台前延斜雨棚 + 石础木柱 + 肘木斜撑 + 温暖吊灯
  const awning = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.036, 0.38), roofMat);
  awning.position.set(0, baseY + 0.32, 0.24);
  awning.rotation.x = 0.20;
  bGroup.add(awning);

  for (const px of [-0.34, 0.34]) {
    const stoneFoot = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.04, 0.045, 6), assets.mat('stoneDark'));
    stoneFoot.position.set(px, baseY + 0.022, 0.33);
    stoneFoot.userData.noCastShadow = true;
    bGroup.add(stoneFoot);

    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.026, 0.28, 6), assets.mat('woodDark'));
    col.position.set(px, baseY + 0.16, 0.33);
    bGroup.add(col);

    const strut = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.022, 0.12), assets.mat('woodDark'));
    strut.position.set(px, baseY + 0.26, 0.28);
    strut.rotation.x = -0.68;
    strut.userData.noCastShadow = true;
    bGroup.add(strut);
  }

  const lampHood = new THREE.Mesh(new THREE.ConeGeometry(0.042, 0.026, 8), assets.mat('charcoal'));
  lampHood.position.set(0, baseY + 0.29, 0.28);
  lampHood.userData.noCastShadow = true;
  bGroup.add(lampHood);
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.028, 8, 8), assets.mat('lampWarm'));
  bulb.position.set(0, baseY + 0.275, 0.28);
  bulb.userData.noCastShadow = true;
  bGroup.add(bulb);

  // 复古饮品自动贩卖机（带贴图正面展柜）
  const vendBody = new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.25, 0.105), assets.mat('white'));
  vendBody.position.set(0.355, baseY + 0.125, -0.16);
  bGroup.add(vendBody);
  const vendFront = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.244, 0.012), assets.mat('vendingGlow'));
  vendFront.position.set(0.355, baseY + 0.125, -0.104);
  vendFront.userData.noCastShadow = true;
  bGroup.add(vendFront);

  // 复古搪瓷「潮音町」双面站名立牌
  for (const sx of [-0.42, -0.26]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.27, 6), assets.mat('charcoal'));
    post.position.set(sx, baseY + 0.135, 0.17);
    post.userData.noCastShadow = true;
    bGroup.add(post);
  }
  const signBack = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.115, 0.018), assets.mat('charcoal'));
  signBack.position.set(-0.34, baseY + 0.22, 0.17);
  bGroup.add(signBack);
  const signFront = new THREE.Mesh(new THREE.BoxGeometry(0.232, 0.108, 0.006), assets.mat('stationSignMat'));
  signFront.position.set(-0.34, baseY + 0.22, 0.181);
  signFront.userData.noCastShadow = true;
  bGroup.add(signFront);

  // 站台木长椅（桌腿 + 座板 + 靠背）+ 小红邮筒
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.022, 0.095), assets.mat('woodWarm'));
  seat.position.set(0.04, baseY + 0.055, 0.24);
  seat.userData.noCastShadow = true;
  bGroup.add(seat);
  const backRest = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.045, 0.018), assets.mat('woodWarm'));
  backRest.position.set(0.04, baseY + 0.095, 0.20);
  backRest.rotation.x = -0.15;
  backRest.userData.noCastShadow = true;
  bGroup.add(backRest);
  for (const lx of [-0.06, 0.14]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.055, 0.085), assets.mat('woodDark'));
    leg.position.set(lx, baseY + 0.027, 0.24);
    leg.userData.noCastShadow = true;
    bGroup.add(leg);
  }

  const mailPost = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.032, 0.16, 8), assets.mat('vermilion'));
  mailPost.position.set(0.37, baseY + 0.08, 0.04);
  mailPost.userData.noCastShadow = true;
  bGroup.add(mailPost);
  const mailCap = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.068, 0.068), assets.mat('vermilion'));
  mailCap.position.set(0.37, baseY + 0.165, 0.04);
  mailCap.userData.noCastShadow = true;
  bGroup.add(mailCap);
}

function _mbldAttachFestivalStallFacade(state, gx, gz, tileLevel, bGroup, assets, sceneContext) {
  let roadYaw = bGroup.rotation.y;
  for (const dir of DIRS) {
    const info = DIR_INFO[dir];
    const nx = gx + info.dx;
    const nz = gz + info.dz;
    const nb = state.getTile(nx, nz);
    if (nb && nb.road && nb.level === tileLevel && sceneContext?.festivalRoads?.has(`${nx},${nz}`)) {
      roadYaw = dir === DIR_S ? 0 : (dir === DIR_E ? Math.PI / 2 : (dir === DIR_N ? Math.PI : -Math.PI / 2));
      break;
    }
  }

  const stallGroup = new THREE.Group();
  stallGroup.rotation.y = roadYaw - bGroup.rotation.y;
  const yBase = 0.045;

  // 木制摊位柜台 + 支柱 + 红白条纹遮篷与暖帘 + 垂挂纸幡
  const counterBody = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.11, 0.12), assets.mat('woodWarm'));
  counterBody.position.set(0, yBase + 0.055, 0.42);
  stallGroup.add(counterBody);

  const counterTop = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.022, 0.15), assets.mat('woodLight'));
  counterTop.position.set(0, yBase + 0.12, 0.43);
  stallGroup.add(counterTop);

  for (const px of [-0.26, 0.26]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.24, 6), assets.mat('woodDark'));
    post.position.set(px, yBase + 0.18, 0.47);
    stallGroup.add(post);
  }

  for (let i = 0; i < 5; i++) {
    const sx = -0.22 + i * 0.11;
    const stripeMat = assets.mat(i % 2 === 0 ? 'vermilion' : 'wallCream');
    const canopyStripe = new THREE.Mesh(new THREE.BoxGeometry(0.108, 0.020, 0.16), stripeMat);
    canopyStripe.position.set(sx, yBase + 0.285, 0.44);
    canopyStripe.rotation.x = 0.22;
    stallGroup.add(canopyStripe);

    const norenStripe = new THREE.Mesh(new THREE.BoxGeometry(0.104, 0.050, 0.014), stripeMat);
    norenStripe.position.set(sx, yBase + 0.232, 0.492);
    stallGroup.add(norenStripe);
  }

  // 侧边挂帘纸幡
  const banner = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.12, 0.012), assets.mat('paperWhite'));
  banner.position.set(-0.295, yBase + 0.20, 0.475);
  stallGroup.add(banner);
  const bannerTop = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.016, 0.016), assets.mat('vermilion'));
  bannerTop.position.set(-0.295, yBase + 0.262, 0.475);
  stallGroup.add(bannerTop);

  // 按格子哈希分配 4 种夏日祭特色摊位小件
  const stallKind = ((gx * 37 + gz * 73) % 4 + 4) % 4;
  if (stallKind === 0) {
    // 0: 金鱼捞水盘
    const trayRim = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.026, 0.11), assets.mat('woodWarm'));
    trayRim.position.set(0, yBase + 0.144, 0.435);
    stallGroup.add(trayRim);
    const water = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.016, 0.082), assets.mat('onsenWater'));
    water.position.set(0, yBase + 0.152, 0.435);
    stallGroup.add(water);
    for (const [fx, fz] of [[-0.06, 0.425], [0.02, 0.445], [0.07, 0.43]]) {
      const fish = new THREE.Mesh(new THREE.SphereGeometry(0.012, 6, 5), assets.mat('catOrange'));
      fish.scale.set(1.4, 0.7, 0.85);
      fish.position.set(fx, yBase + 0.162, fz);
      stallGroup.add(fish);
    }
    const poiRing = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.006, 8), assets.mat('paperWhite'));
    poiRing.position.set(0.18, yBase + 0.136, 0.44);
    stallGroup.add(poiRing);
  } else if (stallKind === 1) {
    // 1: 苹果糖陈列架
    const rack = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.026, 0.075), assets.mat('woodWarm'));
    rack.position.set(0, yBase + 0.144, 0.435);
    stallGroup.add(rack);
    for (const ax of [-0.09, -0.03, 0.03, 0.09]) {
      const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.055, 5), assets.mat('woodLight'));
      stick.position.set(ax, yBase + 0.18, 0.435);
      stallGroup.add(stick);
      const apple = new THREE.Mesh(new THREE.SphereGeometry(0.022, 7, 6), assets.mat('redAlert'));
      apple.position.set(ax, yBase + 0.21, 0.435);
      stallGroup.add(apple);
    }
  } else if (stallKind === 2) {
    // 2: 狐狸面具展板
    const board = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.125, 0.016), assets.mat('woodWarm'));
    board.position.set(0, yBase + 0.195, 0.415);
    board.rotation.x = -0.18;
    stallGroup.add(board);
    for (const mx of [-0.095, 0, 0.095]) {
      const mask = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.052, 0.018), assets.mat('wallCream'));
      mask.position.set(mx, yBase + 0.195, 0.428);
      mask.rotation.x = -0.18;
      stallGroup.add(mask);
      for (const ex of [-0.017, 0.017]) {
        const ear = new THREE.Mesh(new THREE.ConeGeometry(0.012, 0.022, 4), assets.mat('vermilion'));
        ear.position.set(mx + ex, yBase + 0.228, 0.426);
        stallGroup.add(ear);
      }
    }
  } else {
    // 3: 夏日刨冰摊台
    const shaver = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.09, 0.068), assets.mat('onsenWater'));
    shaver.position.set(-0.13, yBase + 0.175, 0.435);
    stallGroup.add(shaver);
    for (const [cx, coneMatKey] of [[0.02, 'onsenWater'], [0.12, 'sakura1']]) {
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.018, 0.032, 7), assets.mat('white'));
      cup.position.set(cx, yBase + 0.148, 0.44);
      stallGroup.add(cup);
      const ice = new THREE.Mesh(new THREE.ConeGeometry(0.026, 0.042, 7), assets.mat(coneMatKey));
      ice.position.set(cx, yBase + 0.182, 0.44);
      stallGroup.add(ice);
    }
    const iceFlag = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.062, 0.010), assets.mat('onsenWater'));
    iceFlag.position.set(0.22, yBase + 0.21, 0.465);
    stallGroup.add(iceFlag);
  }

  stallGroup.traverse(o => {
    if (o.isMesh) {
      o.userData = { interactType: 'festival_stall', festivalStall: true, gx, gz, noCastShadow: true };
    }
  });
  bGroup.add(stallGroup);
}

function _mbldAttachHarborStallFacade(state, gx, gz, tileLevel, bGroup, assets, sceneContext) {
  let roadYaw = bGroup.rotation.y;
  let foundCoastRoad = false;
  for (const dir of DIRS) {
    const info = DIR_INFO[dir];
    const nx = gx + info.dx;
    const nz = gz + info.dz;
    const nb = state.getTile(nx, nz);
    const matchingLevel = nb && nb.road && (nb.level === tileLevel || (nb.level === 0 && !nb.trackMask && tileLevel === 1));
    if (matchingLevel && sceneContext?.harborCoastRoads?.has(`${nx},${nz}`)) {
      roadYaw = _mbldDirToYaw(dir);
      foundCoastRoad = true;
      break;
    }
  }
  if (!foundCoastRoad) {
    for (const dir of DIRS) {
      const info = DIR_INFO[dir];
      const nx = gx + info.dx;
      const nz = gz + info.dz;
      const nb = state.getTile(nx, nz);
      const matchingLevel = nb && nb.road && (nb.level === tileLevel || (nb.level === 0 && !nb.trackMask && tileLevel === 1));
      if (matchingLevel) {
        roadYaw = _mbldDirToYaw(dir);
        break;
      }
    }
  }

  const stallGroup = new THREE.Group();
  stallGroup.rotation.y = roadYaw - bGroup.rotation.y;
  const yBase = 0.045;

  // 木制鲜鱼摊台与台面
  const counterBody = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.11, 0.12), assets.mat('woodWarm'));
  counterBody.position.set(0, yBase + 0.055, 0.42);
  stallGroup.add(counterBody);

  const counterTop = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.022, 0.15), assets.mat('woodLight'));
  counterTop.position.set(0, yBase + 0.12, 0.43);
  stallGroup.add(counterTop);

  for (const px of [-0.26, 0.26]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.24, 6), assets.mat('woodDark'));
    post.position.set(px, yBase + 0.18, 0.47);
    stallGroup.add(post);
  }

  // 蓝白条纹早市遮阳篷（#4d7ea8 / #f5f1e6）
  for (let i = 0; i < 5; i++) {
    const sx = -0.22 + i * 0.11;
    const stripeMat = assets.mat(i % 2 === 0 ? 'harborBlue' : 'harborCream');
    const canopyStripe = new THREE.Mesh(new THREE.BoxGeometry(0.108, 0.020, 0.165), stripeMat);
    canopyStripe.position.set(sx, yBase + 0.285, 0.44);
    canopyStripe.rotation.x = 0.24;
    stallGroup.add(canopyStripe);

    const valance = new THREE.Mesh(new THREE.BoxGeometry(0.104, 0.046, 0.014), stripeMat);
    valance.position.set(sx, yBase + 0.236, 0.494);
    stallGroup.add(valance);
  }

  // 冰鲜浅木盘 + 银鱼点缀
  const fishTray = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.024, 0.10), assets.mat('woodLight'));
  fishTray.position.set(-0.08, yBase + 0.142, 0.435);
  stallGroup.add(fishTray);
  const iceBed = new THREE.Mesh(new THREE.BoxGeometry(0.23, 0.012, 0.078), assets.mat('harborCream'));
  iceBed.position.set(-0.08, yBase + 0.152, 0.435);
  stallGroup.add(iceBed);
  for (const [fx, fz] of [[-0.14, 0.425], [-0.08, 0.442], [-0.02, 0.428]]) {
    const fish = new THREE.Mesh(new THREE.SphereGeometry(0.015, 6, 5), assets.mat('harborFish'));
    fish.scale.set(1.65, 0.55, 0.72);
    fish.position.set(fx, yBase + 0.163, fz);
    fish.rotation.y = 0.18;
    stallGroup.add(fish);
  }

  // 编织鱼篓与木框点缀
  const basket = new THREE.Mesh(new THREE.CylinderGeometry(0.050, 0.040, 0.068, 8), assets.mat('harborBasket'));
  basket.position.set(0.17, yBase + 0.162, 0.435);
  stallGroup.add(basket);
  const basketRim = new THREE.Mesh(new THREE.CylinderGeometry(0.054, 0.052, 0.012, 8), assets.mat('woodDark'));
  basketRim.position.set(0.17, yBase + 0.196, 0.435);
  stallGroup.add(basketRim);

  stallGroup.traverse(o => {
    if (o.isMesh) {
      o.userData = { interactType: 'harbor_market', harborStall: true, gx, gz, noCastShadow: true };
    }
  });
  bGroup.add(stallGroup);
}

export function resolveHouseModelId(b) {
  const floors = Math.max(1, Math.min(2, b?.floors || 1));
  if (floors >= 2) return 'house_machiya_2f';
  const v = (((b?.variant || 0) % 3) + 3) % 3;
  if (v === 0) return 'house_cafe';
  if (v === 1) return 'house_fishshop';
  return 'house_bookstore';
}

function _mbldAttachRoofCat(gx, gz, pos, bGroup, assets, dynamicRefs) {
  if ((gx * 7 + gz * 13) % 3 !== 0) return;
  const cat = new THREE.Group();
  cat.userData.noMerge = true;
  cat.position.set(pos[0], pos[1], pos[2]);
  const cBody = new THREE.Mesh(new THREE.SphereGeometry(0.052, 8, 8), assets.mat('catOrange'));
  cBody.scale.set(1.2, 0.85, 0.9);
  cBody.userData = { interactType: 'cat', gx, gz };
  cat.add(cBody);
  const cHead = new THREE.Mesh(new THREE.SphereGeometry(0.038, 8, 8), assets.mat('catOrange'));
  cHead.position.set(0.048, 0.038, 0.015);
  cHead.userData = { interactType: 'cat', gx, gz };
  cat.add(cHead);
  for (const ez of [-0.018, 0.018]) {
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.014, 0.028, 4), assets.mat('catOrange'));
    ear.position.set(0.048, 0.075, 0.015 + ez);
    ear.userData.noCastShadow = true;
    cat.add(ear);
  }
  const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.012, 0.065, 5), assets.mat('catOrange'));
  tail.position.set(-0.055, 0.03, 0);
  tail.rotation.z = 0.65;
  tail.userData.noCastShadow = true;
  cat.add(tail);

  cat.traverse(o => {
    if (o.isMesh) {
      o.userData = { interactType: 'cat', gx, gz, noShadow: true };
    }
  });
  mergeStaticGroupByMaterial(cat, { gx, gz });
  bGroup.add(cat);
  dynamicRefs.cats.push({ mesh: cat, baseY: cat.position.y, gx, gz, bounceTimer: 0 });
}

export function buildHouseMesh(state, gx, gz, b, bGroup, roofMat, assets, dynamicRefs, tileLevel = 1, sceneContext = null) {
  const floors = Math.max(1, Math.min(2, b.floors || 1));
  const glbId = resolveHouseModelId(b);
  const glbRes = instantiateModelIntoGroup(glbId, bGroup, assets, {
    gx,
    gz,
    roofMat,
    interactType: 'building',
    noCastShadowKeys: new Set(['lampWarm', 'lanternWarm', 'windowWarm']),
  });
  if (glbRes.ok) {
    const catPos = glbRes.anchors?.CatOrigin || [0.14, floors === 2 ? 0.96 : 0.67, floors === 2 ? -0.02 : 0];
    _mbldAttachRoofCat(gx, gz, catPos, bGroup, assets, dynamicRefs);
    const cellKey = `${gx},${gz}`;
    if (sceneContext?.festivalStalls?.has(cellKey)) {
      _mbldAttachFestivalStallFacade(state, gx, gz, tileLevel, bGroup, assets, sceneContext);
    } else if (sceneContext?.harborStalls?.has(cellKey)) {
      _mbldAttachHarborStallFacade(state, gx, gz, tileLevel, bGroup, assets, sceneContext);
    }
    return;
  }

  const nearRoad = DIRS.some(d => {
    const info = DIR_INFO[d];
    return state.getTile(gx + info.dx, gz + info.dz)?.road;
  });

  // 落地石砌台基
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.045, 0.70), assets.mat('stoneDark'));
  plinth.position.set(0, 0.0225, 0);
  bGroup.add(plinth);

  const yBase = 0.045;
  const h1 = 0.39;
  const dadoMat = b.variant === 2 ? assets.mat('woodDark') : assets.mat('woodWarm');
  const lowerWall = new THREE.Mesh(new THREE.BoxGeometry(0.70, 0.14, 0.66), dadoMat);
  lowerWall.position.set(0, yBase + 0.07, 0);
  lowerWall.userData = { interactType: 'building', gx, gz };
  bGroup.add(lowerWall);

  const upperWall = new THREE.Mesh(new THREE.BoxGeometry(0.69, h1 - 0.14, 0.65), assets.mat('wallCream'));
  upperWall.position.set(0, yBase + 0.14 + (h1 - 0.14) * 0.5, 0);
  upperWall.userData = { interactType: 'building', gx, gz };
  bGroup.add(upperWall);

  // 四角外露深木角柱
  for (const sx of [-0.34, 0.34]) {
    for (const sz of [-0.32, 0.32]) {
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.042, h1, 0.042), assets.mat('woodDark'));
      col.position.set(sx, yBase + h1 * 0.5, sz);
      bGroup.add(col);
    }
  }

  // 一层立体推拉木门与前后/侧立面格子窗
  const door = buildSlidingWoodDoor(0.18, 0.24, assets);
  door.position.set(-0.14, yBase, 0.328);
  bGroup.add(door);

  const win1 = buildFramedWindow(0.24, 0.15, assets);
  win1.position.set(0.14, yBase + 0.22, 0.328);
  bGroup.add(win1);

  for (const side of [-1, 1]) {
    const sideWin = buildFramedWindow(0.18, 0.13, assets);
    sideWin.position.set(side * 0.348, yBase + 0.22, 0.02);
    sideWin.rotation.y = side * Math.PI * 0.5;
    bGroup.add(sideWin);
  }

  // 街角小店（出挑木檐 + 斜撑 + 三幅暖帘 + 提灯）或住宅（花箱 + 小烟囱）
  if (b.variant === 0 || nearRoad) {
    const eave = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.036, 0.18), roofMat);
    eave.position.set(0, yBase + 0.33, 0.39);
    eave.rotation.x = 0.24;
    bGroup.add(eave);

    for (const bx of [-0.3, 0.3]) {
      const brace = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.022, 0.11), assets.mat('woodDark'));
      brace.position.set(bx, yBase + 0.28, 0.36);
      brace.rotation.x = -0.65;
      brace.userData.noCastShadow = true;
      bGroup.add(brace);
    }

    const norenMat = b.variant === 1 ? assets.mat('vermilion') : roofMat;
    for (const nx of [-0.21, -0.14, -0.07]) {
      const flap = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.085, 0.016), norenMat);
      flap.position.set(nx, yBase + 0.25, 0.42);
      flap.userData.noCastShadow = true;
      bGroup.add(flap);
    }
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.24, 6), assets.mat('woodLight'));
    rod.rotation.z = Math.PI / 2;
    rod.position.set(-0.14, yBase + 0.295, 0.42);
    rod.userData.noCastShadow = true;
    bGroup.add(rod);

    // 上下黑帽温暖红灯笼
    const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 8), assets.mat('lanternWarm'));
    lantern.scale.set(0.85, 1.25, 0.85);
    lantern.position.set(0.28, yBase + 0.24, 0.42);
    lantern.userData.noCastShadow = true;
    bGroup.add(lantern);
    for (const cy of [yBase + 0.285, yBase + 0.195]) {
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.012, 8), assets.mat('charcoal'));
      cap.position.set(0.28, cy, 0.42);
      cap.userData.noCastShadow = true;
      bGroup.add(cap);
    }
  } else {
    const pot = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.065, 0.09), assets.mat('woodWarm'));
    pot.position.set(0.14, yBase + 0.032, 0.38);
    bGroup.add(pot);
    const bush = new THREE.Mesh(new THREE.SphereGeometry(0.055, 6, 6), assets.mat('shrub'));
    bush.position.set(0.14, yBase + 0.085, 0.38);
    bGroup.add(bush);
    const flowerDot = new THREE.Mesh(new THREE.SphereGeometry(0.022, 6, 6), assets.mat('sakura1'));
    flowerDot.position.set(0.16, yBase + 0.125, 0.39);
    flowerDot.userData.noCastShadow = true;
    bGroup.add(flowerDot);

    const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.28, 0.085), assets.mat('brick'));
    chimney.position.set(-0.24, yBase + h1 + 0.14, -0.18);
    bGroup.add(chimney);
  }

  let roofBaseY = yBase + h1;
  let roofW = 0.71;
  let roofD = 0.66;
  const roofH = floors === 2 ? 0.23 : 0.25;

  if (floors === 2) {
    // 一二层之间周圈庇（腰檐）
    const beltEave = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.03, 0.15), roofMat);
    beltEave.position.set(0, roofBaseY - 0.01, 0.36);
    beltEave.rotation.x = 0.28;
    bGroup.add(beltEave);

    const h2 = 0.33;
    const body2 = new THREE.Mesh(new THREE.BoxGeometry(0.62, h2, 0.58), assets.mat('wallPlaster'));
    body2.position.set(0, roofBaseY + h2 * 0.5, -0.02);
    body2.userData = { interactType: 'building', gx, gz };
    bGroup.add(body2);

    const win2 = buildFramedWindow(0.32, 0.135, assets);
    win2.position.set(0, roofBaseY + 0.18, 0.273);
    bGroup.add(win2);

    // 二层日式木格栏阳台
    const balDeck = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.036, 0.11), assets.mat('woodDark'));
    balDeck.position.set(0, roofBaseY + 0.022, 0.32);
    bGroup.add(balDeck);
    const balRail = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.022, 0.024), assets.mat('woodWarm'));
    balRail.position.set(0, roofBaseY + 0.105, 0.365);
    balRail.userData.noCastShadow = true;
    bGroup.add(balRail);
    for (let i = 0; i < 6; i++) {
      const bx = -0.25 + (i / 5) * 0.50;
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.08, 0.018), assets.mat('woodDark'));
      post.position.set(bx, roofBaseY + 0.065, 0.365);
      post.userData.noCastShadow = true;
      bGroup.add(post);
    }

    roofBaseY += h2;
    roofW = 0.64;
    roofD = 0.58;
  }

  // 和风微翘飞檐切妻瓦顶
  const mainRoof = buildGabledJapaneseRoof(roofW, roofD, roofH, roofMat, assets.mat('wallPlaster'), assets);
  mainRoof.position.set(0, roofBaseY, floors === 2 ? -0.02 : 0);
  bGroup.add(mainRoof);

  // 停在屋脊上方打盹的小橘猫（带小翘尾巴，旋转视角一目了然）
  _mbldAttachRoofCat(gx, gz, [0.16, roofBaseY + roofH + 0.075, floors === 2 ? -0.02 : 0], bGroup, assets, dynamicRefs);

  const cellKey = `${gx},${gz}`;
  if (sceneContext?.festivalStalls?.has(cellKey)) {
    _mbldAttachFestivalStallFacade(state, gx, gz, tileLevel, bGroup, assets, sceneContext);
  } else if (sceneContext?.harborStalls?.has(cellKey)) {
    _mbldAttachHarborStallFacade(state, gx, gz, tileLevel, bGroup, assets, sceneContext);
  }
}

function _mbldAttachSnowOnsenDecor(state, gx, gz, bGroup, assets) {
  // 1. 世界对齐外围低矮竹篱（仅在非道路侧布置，位于 0.465 外缘避免与既有汤屋/篱笆重面）
  const fenceGroup = new THREE.Group();
  fenceGroup.rotation.y = -bGroup.rotation.y;

  const nonRoadDirs = [];
  for (const dir of DIRS) {
    const info = DIR_INFO[dir];
    const nb = state.getTile(gx + info.dx, gz + info.dz);
    if (!nb || !nb.road) {
      nonRoadDirs.push(dir);
    }
  }

  for (const dir of nonRoadDirs) {
    const seg = new THREE.Group();
    seg.rotation.y = _mbldDirToYaw(dir);
    for (let i = 0; i < 5; i++) {
      const bx = -0.32 + i * 0.16;
      const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.013, 0.23, 6), assets.mat('woodLight'));
      stalk.position.set(bx, 0.115, 0.465);
      seg.add(stalk);
    }
    for (const ry of [0.075, 0.185]) {
      const tieRail = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.016, 0.016), assets.mat('woodWarm'));
      tieRail.position.set(0, ry, 0.465);
      seg.add(tieRail);
    }
    for (const px of [-0.36, 0.36]) {
      const endPost = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.016, 0.26, 6), assets.mat('woodDark'));
      endPost.position.set(px, 0.13, 0.465);
      seg.add(endPost);
    }
    fenceGroup.add(seg);
  }

  fenceGroup.traverse(o => {
    if (o.isMesh) {
      o.userData = { interactType: 'snow_onsen', gx, gz, noCastShadow: true };
    }
  });
  bGroup.add(fenceGroup);

  // 2. 庭院暖光纸灯笼（置于露天庭院左侧空旷处，避开屋檐、石灯笼与汤池，复用 lanternWarm 接入昼夜暖光）
  // 3. 露天汤池旁原木浴凳、桧木浴桶与折巾（置于 bGroup 局部 (-0.26, 0, 0.42)）
  const bathProps = new THREE.Group();

  const lanternPositions = [
    [-0.43, 0.43],
    [-0.43, 0.08],
  ];
  for (const [lx, lz] of lanternPositions) {
    const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.017, 0.22, 6), assets.mat('woodDark'));
    stand.position.set(lx, 0.11, lz);
    bathProps.add(stand);

    const paperGlow = new THREE.Mesh(new THREE.BoxGeometry(0.060, 0.078, 0.060), assets.mat('lanternWarm'));
    paperGlow.position.set(lx, 0.258, lz);
    bathProps.add(paperGlow);

    const roof = new THREE.Mesh(new THREE.ConeGeometry(0.058, 0.034, 4), assets.mat('woodDark'));
    roof.position.set(lx, 0.314, lz);
    roof.rotation.y = Math.PI / 4;
    bathProps.add(roof);
  }

  const stoolTop = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.018, 0.072), assets.mat('woodWarm'));
  stoolTop.position.set(-0.26, 0.062, 0.42);
  bathProps.add(stoolTop);

  for (const lx of [-0.04, 0.04]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.056, 0.060), assets.mat('woodDark'));
    leg.position.set(-0.26 + lx, 0.030, 0.42);
    bathProps.add(leg);
  }

  const bucket = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.028, 0.042, 8), assets.mat('woodLight'));
  bucket.position.set(-0.28, 0.092, 0.415);
  bathProps.add(bucket);
  const bucketHoop = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.033, 0.008, 8), assets.mat('woodDark'));
  bucketHoop.position.set(-0.28, 0.096, 0.415);
  bathProps.add(bucketHoop);

  const towel = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.014, 0.036), assets.mat('harborCream'));
  towel.position.set(-0.23, 0.078, 0.425);
  towel.rotation.y = 0.25;
  bathProps.add(towel);

  bathProps.traverse(o => {
    if (o.isMesh) {
      o.userData = { interactType: 'snow_onsen', gx, gz, noCastShadow: true };
    }
  });
  bGroup.add(bathProps);
}

export function buildOnsenMesh(state, bGroup, roofMat, assets, gx, gz, baseY, dynamicRefs, sceneContext = null) {
  const glbRes = instantiateModelIntoGroup('onsen', bGroup, assets, {
    gx,
    gz,
    roofMat,
    interactType: 'onsen',
    noCastShadowKeys: new Set(['lanternWarm', 'windowWarm', 'onsenNorenMat', 'onsenWater']),
  });
  if (glbRes.ok) {
    if (sceneContext?.snowOnsenCells?.has(`${gx},${gz}`)) {
      _mbldAttachSnowOnsenDecor(state, gx, gz, bGroup, assets);
    }
    const { wx, wz } = gridToWorld(gx, gz);
    const steamY = glbRes.anchors?.SteamOrigin?.[1] ?? 0.18;
    dynamicRefs.onsens.push({ gx, gz, wx, wy: baseY + steamY, wz, timer: Math.random() });
    return;
  }

  // 石砌台基 + 原木框架汤屋主楼
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.80, 0.045, 0.44), assets.mat('stone'));
  plinth.position.set(0, 0.0225, -0.2);
  bGroup.add(plinth);

  const yHouse = 0.045;
  const house = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.36, 0.40), assets.mat('woodLight'));
  house.position.set(0, yHouse + 0.18, -0.2);
  house.userData = { interactType: 'onsen', gx, gz };
  bGroup.add(house);

  for (const sx of [-0.37, 0.37]) {
    for (const sz of [-0.39, -0.01]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.36, 0.036), assets.mat('woodDark'));
      post.position.set(sx, yHouse + 0.18, sz);
      bGroup.add(post);
    }
  }

  // 主体切妻瓦顶 + 屋顶精巧排烟阁楼（汤气楼）
  const mainRoof = buildGabledJapaneseRoof(0.78, 0.42, 0.21, roofMat, assets.mat('woodLight'), assets);
  mainRoof.position.set(0, yHouse + 0.36, -0.2);
  bGroup.add(mainRoof);

  const cupolaBase = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.10, 0.18), assets.mat('woodDark'));
  cupolaBase.position.set(0, yHouse + 0.56, -0.2);
  bGroup.add(cupolaBase);
  const cupolaRoof = buildGabledJapaneseRoof(0.26, 0.20, 0.10, roofMat, assets.mat('woodDark'), assets, { overhangX: 0.04, overhangZ: 0.04 });
  cupolaRoof.position.set(0, yHouse + 0.61, -0.2);
  bGroup.add(cupolaRoof);

  // 格子暖窗 + 「ゆ」字入口红暖帘
  const win = buildFramedWindow(0.24, 0.135, assets);
  win.position.set(-0.16, yHouse + 0.19, 0.004);
  bGroup.add(win);

  const door = buildSlidingWoodDoor(0.18, 0.22, assets);
  door.position.set(0.18, yHouse, 0.004);
  bGroup.add(door);

  const noren = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.13, 0.014), assets.mat('onsenNorenMat'));
  noren.position.set(0.18, yHouse + 0.175, 0.032);
  noren.userData.noCastShadow = true;
  bGroup.add(noren);

  // 天然溪石围砌露天汤池 + 暖波汤水 + 竹水口 + 小木桶
  const poolCx = -0.04;
  const poolCz = 0.22;
  const water = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.27, 0.11, 12), assets.mat('onsenWater'));
  water.position.set(poolCx, 0.055, poolCz);
  water.scale.set(1.22, 1, 0.82);
  water.userData = { interactType: 'onsen', gx, gz };
  bGroup.add(water);

  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + (i % 2) * 0.12;
    const rad = 0.068 + (i % 3) * 0.016;
    const boulder = new THREE.Mesh(new THREE.DodecahedronGeometry(rad, 0), assets.mat(i % 2 === 0 ? 'stone' : 'stoneDark'));
    boulder.position.set(poolCx + Math.cos(a) * 0.34, 0.068 + (i % 2) * 0.012, poolCz + Math.sin(a) * 0.24);
    boulder.scale.set(1.2, 0.85, 1.0);
    boulder.rotation.y = a;
    boulder.userData = { interactType: 'onsen', gx, gz };
    bGroup.add(boulder);
  }

  const spout = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.16, 6), assets.mat('woodLight'));
  spout.position.set(-0.22, 0.16, 0.14);
  spout.rotation.x = 1.1;
  spout.userData.noCastShadow = true;
  bGroup.add(spout);

  const tub = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.032, 0.035, 8), assets.mat('woodWarm'));
  tub.position.set(0.08, 0.115, 0.23);
  tub.userData.noCastShadow = true;
  bGroup.add(tub);

  // 透缝细竹围栏与多段石灯笼
  for (let i = 0; i < 7; i++) {
    const bamboo = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.016, 0.26, 6), assets.mat('woodLight'));
    bamboo.position.set(0.41, 0.13, 0.04 + (i / 6) * 0.36);
    bamboo.userData.noCastShadow = true;
    bGroup.add(bamboo);
  }
  for (const ry of [0.08, 0.20]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.018, 0.40), assets.mat('woodWarm'));
    rail.position.set(0.41, ry, 0.22);
    rail.userData.noCastShadow = true;
    bGroup.add(rail);
  }

  const lanBase = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.055, 0.15, 6), assets.mat('stone'));
  lanBase.position.set(0.32, 0.075, 0.38);
  bGroup.add(lanBase);
  const lantern = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.065, 0.06), assets.mat('lanternWarm'));
  lantern.position.set(0.32, 0.18, 0.38);
  bGroup.add(lantern);
  const lanRoof = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.055, 4), assets.mat('stoneDark'));
  lanRoof.position.set(0.32, 0.235, 0.38);
  lanRoof.rotation.y = Math.PI / 4;
  bGroup.add(lanRoof);

  if (sceneContext?.snowOnsenCells?.has(`${gx},${gz}`)) {
    _mbldAttachSnowOnsenDecor(state, gx, gz, bGroup, assets);
  }

  const { wx, wz } = gridToWorld(gx, gz);
  dynamicRefs.onsens.push({ gx, gz, wx, wy: baseY + 0.18, wz, timer: Math.random() });
}

export function buildShrineMesh(bGroup, assets, gx, gz) {
  const glbRes = instantiateModelIntoGroup('shrine', bGroup, assets, {
    gx,
    gz,
    interactType: 'building',
    noCastShadowKeys: new Set(['lanternWarm', 'windowWarm', 'paperWhite']),
  });
  if (glbRes.ok) return;

  // 石板参道与两侧缘石
  const path = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.028, 0.84), assets.mat('roadStone'));
  path.position.set(0, 0.014, 0);
  bGroup.add(path);
  for (const sx of [-0.18, 0.18]) {
    const curb = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.04, 0.84), assets.mat('stoneDark'));
    curb.position.set(sx, 0.02, 0);
    curb.userData.noCastShadow = true;
    bGroup.add(curb);
  }

  // 反翘明神鸟居（含石龟腹底座、贯木、注连绳、白纸垂与反翘笠木）
  const torii = new THREE.Group();
  torii.position.set(0, 0, 0.28);
  for (const sx of [-0.21, 0.21]) {
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.058, 0.09, 8), assets.mat('charcoal'));
    foot.position.set(sx, 0.045, 0);
    torii.add(foot);
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.038, 0.50, 8), assets.mat('vermilion'));
    col.position.set(sx, 0.29, 0);
    col.userData = { interactType: 'building', gx, gz };
    torii.add(col);
  }
  const nuki = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.042, 0.046), assets.mat('vermilion'));
  nuki.position.set(0, 0.42, 0);
  torii.add(nuki);

  const plaque = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.11, 0.06), assets.mat('copper'));
  plaque.position.set(0, 0.48, 0.005);
  plaque.userData.noCastShadow = true;
  torii.add(plaque);

  // 分三段营造优雅上翘的笠木与岛木
  const kCenter = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.052, 0.078), assets.mat('vermilion'));
  kCenter.position.set(0, 0.535, 0);
  torii.add(kCenter);
  const kTopC = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.024, 0.088), assets.mat('charcoal'));
  kTopC.position.set(0, 0.57, 0);
  torii.add(kTopC);
  for (const side of [-1, 1]) {
    const wing = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.05, 0.078), assets.mat('vermilion'));
    wing.position.set(side * 0.28, 0.55, 0);
    wing.rotation.z = side * 0.24;
    torii.add(wing);

    const wingTop = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.024, 0.088), assets.mat('charcoal'));
    wingTop.position.set(side * 0.285, 0.585, 0);
    wingTop.rotation.z = side * 0.24;
    torii.add(wingTop);
  }

  // 注连绳与三片白纸垂
  const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.018, 0.38, 6), assets.mat('woodLight'));
  rope.rotation.z = Math.PI / 2;
  rope.position.set(0, 0.39, 0.032);
  rope.userData.noCastShadow = true;
  torii.add(rope);
  for (const px of [-0.11, 0, 0.11]) {
    const shide = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.055, 0.008), assets.mat('paperWhite'));
    shide.position.set(px, 0.355, 0.034);
    shide.rotation.z = 0.18;
    shide.userData.noCastShadow = true;
    torii.add(shide);
  }
  bGroup.add(torii);

  // 高架神道小社殿（高台木基 + 木阶 + 前廊赛钱箱 + 切妻瓦顶 + 千木与坚鱼木）
  const podium = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.075, 0.42), assets.mat('woodDark'));
  podium.position.set(0, 0.0375, -0.21);
  bGroup.add(podium);
  const sStep = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.038, 0.08), assets.mat('woodWarm'));
  sStep.position.set(0, 0.019, 0.035);
  bGroup.add(sStep);

  const shrineBody = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.25, 0.32), assets.mat('woodWarm'));
  shrineBody.position.set(0, 0.075 + 0.125, -0.22);
  shrineBody.userData = { interactType: 'building', gx, gz };
  bGroup.add(shrineBody);

  const offerBox = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.055, 0.07), assets.mat('woodLight'));
  offerBox.position.set(0, 0.105, -0.02);
  offerBox.userData.noCastShadow = true;
  bGroup.add(offerBox);

  const shrineRoof = buildGabledJapaneseRoof(
    0.42,
    0.34,
    0.18,
    assets.mat('roof_charcoal'),
    assets.mat('woodWarm'),
    assets,
    { overhangX: 0.06, overhangZ: 0.06 }
  );
  shrineRoof.position.set(0, 0.325, -0.22);
  bGroup.add(shrineRoof);

  // 社殿顶千木与坚鱼木（黄铜与木饰）
  for (const sx of [-0.17, 0.17]) {
    for (const tilt of [-0.45, 0.45]) {
      const chigi = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.14, 0.022), assets.mat('copper'));
      chigi.position.set(sx, 0.54, -0.22);
      chigi.rotation.x = tilt;
      chigi.userData.noCastShadow = true;
      bGroup.add(chigi);
    }
  }
  for (const kx of [-0.07, 0.07]) {
    const billet = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.09, 6), assets.mat('copper'));
    billet.rotation.x = Math.PI / 2;
    billet.position.set(kx, 0.555, -0.22);
    billet.userData.noCastShadow = true;
    bGroup.add(billet);
  }

  // 多层和风石灯笼（左右对称）
  for (const lx of [-0.32, 0.32]) {
    const lFoot = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.055, 0.04, 6), assets.mat('stoneDark'));
    lFoot.position.set(lx, 0.02, 0.04);
    bGroup.add(lFoot);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.028, 0.12, 6), assets.mat('stone'));
    pole.position.set(lx, 0.10, 0.04);
    bGroup.add(pole);
    const glow = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.065, 0.06), assets.mat('lanternWarm'));
    glow.position.set(lx, 0.19, 0.04);
    bGroup.add(glow);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.078, 0.055, 4), assets.mat('stoneDark'));
    cap.position.set(lx, 0.25, 0.04);
    cap.rotation.y = Math.PI / 4;
    bGroup.add(cap);
    const jewel = new THREE.Mesh(new THREE.SphereGeometry(0.018, 6, 6), assets.mat('copper'));
    jewel.position.set(lx, 0.285, 0.04);
    jewel.userData.noCastShadow = true;
    bGroup.add(jewel);
  }
}

function _mbldAttachLighthouseBeacon(bGroup, gx, gz, beaconPos, dynamicRefs) {
  // 旋转金色探照体积光束 + 真实局部聚光灯（永不投射阴影、柔软边缘，绝不产生固体影子）
  const beamPivot = new THREE.Group();
  beamPivot.userData.noMerge = true;
  beamPivot.position.set(beaconPos[0], beaconPos[1], beaconPos[2]);

  const beamMat = createVolumetricBeamMaterial('#ffe89c', 0.03);
  const beamGeo = new THREE.ConeGeometry(0.62, 3.2, 18, 1, true);
  beamGeo.translate(0, -1.6, 0);
  beamGeo.rotateX(-Math.PI / 2);
  const beamMesh = new THREE.Mesh(beamGeo, beamMat);
  beamMesh.userData.noShadow = true;
  beamMesh.userData.noCastShadow = true;
  beamMesh.castShadow = false;
  beamMesh.receiveShadow = false;
  beamMesh.raycast = () => {};
  beamPivot.add(beamMesh);

  const innerGeo = new THREE.ConeGeometry(0.28, 2.0, 14, 1, true);
  innerGeo.translate(0, -1.0, 0);
  innerGeo.rotateX(-Math.PI / 2);
  const innerMesh = new THREE.Mesh(innerGeo, beamMat);
  innerMesh.userData.noShadow = true;
  innerMesh.userData.noCastShadow = true;
  innerMesh.castShadow = false;
  innerMesh.receiveShadow = false;
  innerMesh.raycast = () => {};
  beamPivot.add(innerMesh);

  const spotLight = new THREE.SpotLight('#ffe49e', 0, 12.0, Math.PI * 0.22, 0.72, 1.45);
  spotLight.castShadow = false;
  spotLight.visible = true;
  spotLight.position.set(0, 0, 0);
  spotLight.target.position.set(0, -0.55, 3.6);
  beamPivot.add(spotLight);
  beamPivot.add(spotLight.target);

  bGroup.add(beamPivot);

  dynamicRefs.lighthouses.push({
    gx,
    gz,
    beamPivot,
    beamMat,
    spotLight,
    phase: (gx + gz) * 0.7,
  });
}

export function buildLighthouseMesh(bGroup, assets, gx, gz, baseY, dynamicRefs) {
  // 优先实例化 Blender 导出的精修低模灯塔（assets/models/lighthouse.glb），未就绪时无缝回退程序化几何
  const glbRes = instantiateModelIntoGroup('lighthouse', bGroup, assets, {
    gx,
    gz,
    interactType: 'building',
    noCastShadowKeys: new Set(['lampWarm']),
  });
  if (glbRes.ok) {
    const beaconPos = glbRes.anchors?.BeaconOrigin || [0, 1.19, 0];
    _mbldAttachLighthouseBeacon(bGroup, gx, gz, beaconPos, dynamicRefs);
    return;
  }

  // 纹理石基座 + 小台阶与红门
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.38, 0.14, 12), assets.mat('stone'));
  base.position.y = 0.07;
  bGroup.add(base);

  const stoop = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.07, 0.12), assets.mat('stoneDark'));
  stoop.position.set(0, 0.035, 0.36);
  bGroup.add(stoop);

  const entryDoor = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.17, 0.04), assets.mat('vermilion'));
  entryDoor.position.set(0, 0.225, 0.225);
  bGroup.add(entryDoor);

  // 红白相间灯塔柱（四段拼接 + 铜圈圆舷窗）
  const segHeights = [0.26, 0.24, 0.22, 0.2];
  const rBottom = [0.24, 0.21, 0.185, 0.16];
  const rTop = [0.21, 0.185, 0.16, 0.14];
  let curY = 0.14;
  for (let i = 0; i < segHeights.length; i++) {
    const h = segHeights[i];
    const mat = (i % 2 === 0) ? assets.mat('white') : assets.mat('vermilion');
    const seg = new THREE.Mesh(new THREE.CylinderGeometry(rTop[i], rBottom[i], h, 14), mat);
    seg.position.y = curY + h * 0.5;
    seg.userData = { interactType: 'building', gx, gz };
    bGroup.add(seg);

    if (i === 1 || i === 2) {
      const portholeZ = rBottom[i] * 0.94;
      const phRim = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.008, 6, 12), assets.mat('copper'));
      phRim.position.set(0, curY + h * 0.5, portholeZ);
      phRim.userData.noCastShadow = true;
      bGroup.add(phRim);
      const phGlass = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.016, 10), assets.mat('lampWarm'));
      phGlass.rotation.x = Math.PI / 2;
      phGlass.position.set(0, curY + h * 0.5, portholeZ - 0.004);
      phGlass.userData.noCastShadow = true;
      bGroup.add(phGlass);
    }
    curY += h;
  }

  // 黑色铁艺观景平台 + 环形细铁护栏
  const gallery = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.19, 0.05, 14), assets.mat('charcoal'));
  gallery.position.y = curY + 0.025;
  bGroup.add(gallery);

  const railRing = new THREE.Mesh(new THREE.TorusGeometry(0.205, 0.01, 6, 20), assets.mat('charcoal'));
  railRing.rotation.x = Math.PI / 2;
  railRing.position.y = curY + 0.115;
  railRing.userData.noCastShadow = true;
  bGroup.add(railRing);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const stan = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.07, 5), assets.mat('charcoal'));
    stan.position.set(Math.cos(a) * 0.205, curY + 0.08, Math.sin(a) * 0.205);
    stan.userData.noCastShadow = true;
    bGroup.add(stan);
  }

  // 发光灯室 + 细黑竖窗棱 + 红穹顶 + 金色风向避雷尖
  const lanternRoom = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.115, 0.16, 12), assets.mat('lampWarm'));
  lanternRoom.position.y = curY + 0.13;
  bGroup.add(lanternRoom);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.165, 0.012), assets.mat('charcoal'));
    bar.position.set(Math.cos(a) * 0.118, curY + 0.13, Math.sin(a) * 0.118);
    bar.userData.noCastShadow = true;
    bGroup.add(bar);
  }

  const dome = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.13, 12), assets.mat('vermilion'));
  dome.position.y = curY + 0.265;
  bGroup.add(dome);
  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.01, 0.08, 6), assets.mat('copper'));
  spire.position.y = curY + 0.355;
  spire.userData.noCastShadow = true;
  bGroup.add(spire);

  _mbldAttachLighthouseBeacon(bGroup, gx, gz, [0, curY + 0.13, 0], dynamicRefs);
}
