import * as THREE from 'three';
import { GRID_SIZE, TILE_SIZE, HALF_GRID, LEVEL_H, WATER_Y } from './constants.js';
import { gridToWorld, isInsideBottle, BOTTLE_RADIUS } from './railGraph.js';
import { mergeStaticGroupByMaterial, applyWatercolorToon } from './meshBuilder.js';
import { applySeasonMaterialTints } from './meshMaterials.js';
import { pickTownLightPositions } from './uxHelpers.js';

export const SEASON_PRESETS = {
  spring: {
    grassTint: new THREE.Color('#ffffff'),
    foliageTint: new THREE.Color('#ffffff'),
    waterTint: new THREE.Color('#ffffff'),
    sunTint: new THREE.Color('#ffffff'),
  },
  summer: {
    grassTint: new THREE.Color('#eefce6'),
    foliageTint: new THREE.Color('#f0fde8'),
    waterTint: new THREE.Color('#e2f9ff'),
    sunTint: new THREE.Color('#fff9ec'),
  },
  autumn: {
    grassTint: new THREE.Color('#f2d9a8'),
    foliageTint: new THREE.Color('#f7c99a'),
    waterTint: new THREE.Color('#d8e4f0'),
    sunTint: new THREE.Color('#ffebd0'),
  },
  winter: {
    grassTint: new THREE.Color('#dce9ee'),
    foliageTint: new THREE.Color('#dde8ef'),
    waterTint: new THREE.Color('#d6e7f2'),
    sunTint: new THREE.Color('#f2f7ff'),
  },
};

export function computeNearCameraScale(px, py, pz, camPos, innerDist = 0.75, outerDist = 1.65) {
  if (
    !camPos ||
    !Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz) ||
    !Number.isFinite(camPos.x) || !Number.isFinite(camPos.y) || !Number.isFinite(camPos.z)
  ) {
    return 1;
  }
  const d = Math.hypot(px - camPos.x, py - camPos.y, pz - camPos.z);
  if (d <= innerDist) return 0;
  if (d >= outerDist) return 1;
  const t = (d - innerDist) / Math.max(1e-5, outerDist - innerDist);
  return t * t * (3 - 2 * t);
}

export function computeCloudShadowOpacity(nightAmt = 0, sunsetAmt = 0) {
  const dayFactor = Math.max(0, 1 - (Number(nightAmt) || 0) * 2.2 - (Number(sunsetAmt) || 0) * 1.4);
  return 0.115 * dayFactor;
}

export function computeChimneySmokeOpacity(nightAmt = 0, sunsetAmt = 0) {
  const fade = Math.max(0, 1 - Math.max(0, ((Number(nightAmt) || 0) - 0.35) / 0.45));
  const duskBoost = 1 - (Number(sunsetAmt) || 0) * 0.25;
  return 0.42 * fade * Math.max(0.5, duskBoost);
}

export function pickChimneyPositions(state, maxChimneys = 6) {
  if (!state || typeof state.getTile !== 'function') return [];
  const cap = Math.max(0, maxChimneys | 0);
  if (cap === 0) return [];
  const gridSize = Number.isFinite(state.size) ? state.size : GRID_SIZE;
  const minDistSq = 2.2 * 2.2;
  const picked = [];

  for (let gz = 0; gz < gridSize; gz++) {
    for (let gx = 0; gx < gridSize; gx++) {
      if (picked.length >= cap) return picked;
      if (!isInsideBottle(gx, gz)) continue;
      const tile = state.getTile(gx, gz);
      if (!tile || tile.level < 1 || !tile.building) continue;
      const bType = tile.building.type;
      if (bType !== 'house' && bType !== 'onsen') continue;

      const { wx, wz } = gridToWorld(gx, gz);
      const cx = wx + 0.14;
      const cy = tile.level * LEVEL_H + (bType === 'onsen' ? 0.62 : (tile.building.floors >= 2 ? 0.88 : 0.64));
      const cz = wz - 0.12;

      let tooClose = false;
      for (let i = 0; i < picked.length; i++) {
        const dx = cx - picked[i].wx;
        const dz = cz - picked[i].wz;
        if (dx * dx + dz * dz < minDistSq) {
          tooClose = true;
          break;
        }
      }
      if (!tooClose) {
        picked.push({ gx, gz, wx: cx, wy: cy, wz: cz });
      }
    }
  }
  return picked;
}

const _ATM_CLOUD_SHADOW_SEEDS = [
  { x: -4.2, z: -3.1, sx: 3.6, sz: 2.3, rot: 0.35 },
  { x: 1.8, z: -4.5, sx: 4.1, sz: 2.7, rot: -0.22 },
  { x: -1.4, z: 1.6, sx: 3.2, sz: 2.1, rot: 0.58 },
  { x: 4.4, z: 2.4, sx: 3.8, sz: 2.5, rot: 0.12 },
  { x: -3.8, z: 4.1, sx: 2.9, sz: 2.0, rot: -0.45 },
];
const _ATM_CHIMNEY_MAX_PUFFS = 24;

function _atmCreateCloudShadowTexture() {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, 128, 128);
  const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 60);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.45, 'rgba(255, 255, 255, 0.72)');
  grad.addColorStop(0.78, 'rgba(255, 255, 255, 0.22)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

const TIME_PRESETS = {
  day: {
    skyTop: new THREE.Color('#64b5eb'),
    skyMid: new THREE.Color('#c9e6fa'),
    skyBot: new THREE.Color('#fcf4e4'),
    fog: new THREE.Color('#f4ede1'),
    sunColor: new THREE.Color('#fff0cc'),
    sunIntensity: 2.38,
    sunPos: new THREE.Vector3(-9.5, 14, 7.5),
    hemiSky: new THREE.Color('#eef6ff'),
    hemiGround: new THREE.Color('#958eb8'),
    hemiIntensity: 0.90,
    waterColor: new THREE.Color('#ffffff'),
    cloudColor: new THREE.Color('#ffffff'),
    beamColor: new THREE.Color('#fff6ce'),
    beamAlpha: 0.14,
    nightAmt: 0.0,
    sunsetAmt: 0.0,
  },
  sunset: {
    skyTop: new THREE.Color('#4e3b6e'),
    skyMid: new THREE.Color('#cc6e6c'),
    skyBot: new THREE.Color('#f7c88d'),
    fog: new THREE.Color('#e2ab8e'),
    sunColor: new THREE.Color('#ffae6b'),
    sunIntensity: 2.35,
    sunPos: new THREE.Vector3(-15.5, 4.6, 9.2),
    hemiSky: new THREE.Color('#7d72b5'),
    hemiGround: new THREE.Color('#543554'),
    hemiIntensity: 0.72,
    waterColor: new THREE.Color('#e2bea4'),
    cloudColor: new THREE.Color('#f5caa8'),
    beamColor: new THREE.Color('#ffc47d'),
    beamAlpha: 0.19,
    nightAmt: 0.45,
    sunsetAmt: 1.0,
  },
  night: {
    skyTop: new THREE.Color('#0d1428'),
    skyMid: new THREE.Color('#182444'),
    skyBot: new THREE.Color('#293961'),
    fog: new THREE.Color('#17223e'),
    sunColor: new THREE.Color('#b9ceff'),
    sunIntensity: 0.96,
    sunPos: new THREE.Vector3(-8.5, 12.5, -9.5),
    hemiSky: new THREE.Color('#435d96'),
    hemiGround: new THREE.Color('#161f40'),
    hemiIntensity: 0.50,
    waterColor: new THREE.Color('#52749e'),
    cloudColor: new THREE.Color('#303e66'),
    beamColor: new THREE.Color('#a4bdf8'),
    beamAlpha: 0.055,
    nightAmt: 1.0,
    sunsetAmt: 0.0,
  },
};

function createCrescentMoonTexture() {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, 128, 128);
  ctx.fillStyle = '#fff3bf';
  ctx.beginPath();
  ctx.arc(64, 64, 42, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath();
  ctx.arc(80, 52, 36, 0, Math.PI * 2);
  ctx.fill();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const STUDIO_BACKDROP_PRESETS = {
  day: {
    floor: new THREE.Color('#25272d'),
    far: new THREE.Color('#17191e'),
    line: new THREE.Color('#41454f'),
    pool: new THREE.Color('#ffe8c4'),
    poolStrength: 0.28,
  },
  sunset: {
    floor: new THREE.Color('#2b212a'),
    far: new THREE.Color('#1a141c'),
    line: new THREE.Color('#4d3b4c'),
    pool: new THREE.Color('#ffb578'),
    poolStrength: 0.34,
  },
  night: {
    floor: new THREE.Color('#151a28'),
    far: new THREE.Color('#0d111c'),
    line: new THREE.Color('#2a3550'),
    pool: new THREE.Color('#6f93d6'),
    poolStrength: 0.22,
  },
};

export class AtmosphereSystem {
  constructor(scene, assets, waterMat) {
    this.scene = scene;
    this.assets = assets;
    this.waterMat = waterMat;

    this.timeMode = 'day';
    this.weatherMode = 'sakura';
    this.seasonMode = 'spring';
    this.backdropMode = 'sky';
    this._curGrassTint = SEASON_PRESETS.spring.grassTint.clone();
    this._curFoliageTint = SEASON_PRESETS.spring.foliageTint.clone();
    this._curWaterTint = SEASON_PRESETS.spring.waterTint.clone();
    this._curSunTint = SEASON_PRESETS.spring.sunTint.clone();
    this._tmpTargetWater = new THREE.Color();
    this._tmpTargetSun = new THREE.Color();
    this._seasonConverged = true;
    this.currentNightAmt = 0;
    this.currentSunsetAmt = 0;
    this._timeConverged = false;
    this._envMaterials = [];
    this._cloudAccum = 0;
    this._cloudShadowAccum = 0;
    this._weatherAccum = 0;
    this._chimneySpawnAccum = 0;
    this._chimneyAnchorCursor = 0;

    // 1. 天空渐变穹顶 + 灯光组 + 城镇夜暖点光源
    this.skyMat = new THREE.ShaderMaterial({
      uniforms: {
        uTopColor: { value: TIME_PRESETS.day.skyTop.clone() },
        uMidColor: { value: TIME_PRESETS.day.skyMid.clone() },
        uBotColor: { value: TIME_PRESETS.day.skyBot.clone() },
      },
      vertexShader: `
        varying vec3 vLocalDir;
        void main() {
          vLocalDir = normalize(position);
          vec4 clipPos = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_Position = clipPos.xyww;
        }
      `,
      fragmentShader: `
        uniform vec3 uTopColor;
        uniform vec3 uMidColor;
        uniform vec3 uBotColor;
        varying vec3 vLocalDir;
        void main() {
          float h = clamp(vLocalDir.y * 0.5 + 0.5, 0.0, 1.0);
          vec3 col = h < 0.52
            ? mix(uBotColor, uMidColor, smoothstep(0.15, 0.52, h))
            : mix(uMidColor, uTopColor, smoothstep(0.52, 0.92, h));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
      side: THREE.BackSide,
      depthWrite: false,
      depthFunc: THREE.LessEqualDepth,
    });
    const skyDome = new THREE.Mesh(new THREE.SphereGeometry(130, 20, 14), this.skyMat);
    skyDome.renderOrder = 999;
    skyDome.raycast = () => {};
    scene.add(skyDome);
    this.skyDome = skyDome;

    // 1a. 极简微缩展台地板（Studio 模式：深炭灰展台 + 抗锯齿细线网格 + 悬浮柔和投影 + 聚光池）
    this.studioFloorMat = new THREE.ShaderMaterial({
      uniforms: {
        uFloorColor: { value: STUDIO_BACKDROP_PRESETS.day.floor.clone() },
        uFarColor: { value: STUDIO_BACKDROP_PRESETS.day.far.clone() },
        uLineColor: { value: STUDIO_BACKDROP_PRESETS.day.line.clone() },
        uPoolColor: { value: STUDIO_BACKDROP_PRESETS.day.pool.clone() },
        uPoolStrength: { value: STUDIO_BACKDROP_PRESETS.day.poolStrength },
        uTileSpan: { value: 3.6 },
        uIslandRadius: { value: BOTTLE_RADIUS + 0.15 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uFloorColor;
        uniform vec3 uFarColor;
        uniform vec3 uLineColor;
        uniform vec3 uPoolColor;
        uniform float uPoolStrength;
        uniform float uTileSpan;
        uniform float uIslandRadius;
        varying vec3 vWorldPos;

        void main() {
          vec2 p = vWorldPos.xz;
          float away = dot(p, p);

          // fwidth 抗锯齿建筑细线网格（任意视角零闪烁）
          vec2 g = p / max(0.2, uTileSpan);
          vec2 w = max(fwidth(g), vec2(0.0001));
          vec2 q = abs(fract(g - 0.5) - 0.5) / w;
          vec2 lineAxes = (1.0 - smoothstep(0.45, 1.35, q)) * (1.0 - smoothstep(0.14, 0.45, w));
          float gridLine = max(lineAxes.x, lineAxes.y) * exp(-away / 780.0) * 0.55;

          vec3 baseCol = mix(uFarColor, uFloorColor, exp(-away / 460.0));
          baseCol = mix(baseCol, uLineColor, gridLine);

          // 浮空岛正下方柔边接触阴影 + 偏斜阳光聚光池
          float dist = length(p);
          float contact = smoothstep(uIslandRadius * 0.62, uIslandRadius * 1.48, dist) * 0.58 + 0.42;
          vec2 poolDelta = p - vec2(2.6, -2.1);
          float pool = exp(-dot(poolDelta, poolDelta) / 260.0) * uPoolStrength;
          vec3 col = baseCol * (1.0 + uPoolColor * pool) * contact;

          // 极轻有序抖动，彻底消除暗部渐变 8-bit 色彩断层
          float dither = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
          gl_FragColor = vec4(max(vec3(0.0), col + dither * 0.0022), 1.0);
          #include <colorspace_fragment>
        }
      `,
      depthWrite: true,
      depthTest: true,
      toneMapped: false,
    });
    const studioGeo = new THREE.CircleGeometry(140, 64);
    studioGeo.rotateX(-Math.PI / 2);
    this.studioFloorMesh = new THREE.Mesh(studioGeo, this.studioFloorMat);
    this.studioFloorMesh.position.y = -7.65;
    this.studioFloorMesh.visible = false;
    this.studioFloorMesh.castShadow = false;
    this.studioFloorMesh.receiveShadow = false;
    this.studioFloorMesh.raycast = () => {};
    this.studioFloorMesh.renderOrder = -2;
    scene.add(this.studioFloorMesh);

    this.envMaps = {};

    this.hemiLight = new THREE.HemisphereLight('#f4f9ff', '#d2c2d0', 1.12);
    scene.add(this.hemiLight);

    this.dirLight = new THREE.DirectionalLight('#fff4d6', 2.18);
    this.dirLight.position.copy(TIME_PRESETS.day.sunPos);
    this.dirLight.castShadow = true;
    this.dirLight.shadow.mapSize.width = 1536;
    this.dirLight.shadow.mapSize.height = 1536;
    this.dirLight.shadow.camera.near = 2;
    this.dirLight.shadow.camera.far = 52;
    const d = 10.2;
    this.dirLight.shadow.camera.left = -d;
    this.dirLight.shadow.camera.right = d;
    this.dirLight.shadow.camera.top = d;
    this.dirLight.shadow.camera.bottom = -d;
    this.dirLight.shadow.bias = -0.00045;
    this.dirLight.shadow.normalBias = 0.022;
    this.dirLight.shadow.radius = 2.0;
    this._shadowTarget = new THREE.Object3D();
    scene.add(this._shadowTarget);
    this.dirLight.target = this._shadowTarget;
    this._shadowCenter = new THREE.Vector3(0, 0, 0);
    this._shadowHalf = d;
    this._sunOffset = TIME_PRESETS.day.sunPos.clone();
    scene.add(this.dirLight);

    // 4 盏恒定可见的柔光点光源（保持 visible=true 仅调节 intensity，彻底杜绝昼夜切换触发 WebGL 着色器重编译卡顿）
    this.townLights = [];
    this._activeTownLights = 2;
    const defaultAnchors = [
      [-1.5, 1.5, 0.4],
      [1.8, 1.5, -0.8],
      [-2.8, 1.5, -2.0],
      [2.6, 1.5, 2.2],
    ];
    for (const [lx, ly, lz] of defaultAnchors) {
      const pl = new THREE.PointLight('#ffb266', 0, 7.6, 1.0);
      pl.castShadow = false;
      pl.visible = true;
      pl.position.set(lx, ly, lz);
      scene.add(pl);
      this.townLights.push(pl);
    }

    scene.background = TIME_PRESETS.day.skyMid.clone();
    scene.fog = new THREE.FogExp2('#f5efe4', 0.00075);

    // 1b. 夜晚繁星点阵 + 天空弯月
    const starCount = 220;
    const starPositions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const th = Math.random() * Math.PI * 2;
      const phi = Math.acos(Math.random() * 0.85 + 0.08);
      const r = 92 + Math.random() * 14;
      starPositions[i * 3] = r * Math.sin(phi) * Math.cos(th);
      starPositions[i * 3 + 1] = r * Math.cos(phi);
      starPositions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(th);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    this.starMat = new THREE.PointsMaterial({
      color: '#fff6d6',
      size: 0.42,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.starField = new THREE.Points(starGeo, this.starMat);
    this.starField.raycast = () => {};
    scene.add(this.starField);

    this.moonMat = new THREE.SpriteMaterial({
      map: createCrescentMoonTexture(),
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.moonSprite = new THREE.Sprite(this.moonMat);
    this.moonSprite.position.set(52, 26, -42);
    this.moonSprite.scale.set(6.2, 6.2, 1);
    this.moonSprite.raycast = () => {};
    scene.add(this.moonSprite);

    // 1c. 14 朵绕岛悬浮飘动的 3D 云海团（InstancedMesh 单 Draw Call + 绘本色阶云底）
    this.cloudMat = applyWatercolorToon(new THREE.MeshLambertMaterial({
      color: '#ffffff',
      emissive: '#e8f4ff',
      emissiveIntensity: 0.10,
      transparent: true,
      opacity: 0.96,
    }));
    const cloudProto = new THREE.Group();
    const puffSpecs = [
      [-1.05, 0.0, 0.08, 0.78],
      [-0.28, 0.2, -0.14, 1.0],
      [0.45, 0.06, 0.14, 0.88],
      [1.15, 0.18, -0.08, 0.72],
    ];
    for (const [px, py, pz, pr] of puffSpecs) {
      const pm = new THREE.Mesh(new THREE.IcosahedronGeometry(pr, 1), this.cloudMat);
      pm.scale.set(1.38, 0.72, 1.1);
      pm.position.set(px, py, pz);
      cloudProto.add(pm);
    }
    mergeStaticGroupByMaterial(cloudProto);
    const cloudGeo = cloudProto.children[0].geometry;
    this.cloudInst = new THREE.InstancedMesh(cloudGeo, this.cloudMat, 14);
    this.cloudInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.cloudInst.castShadow = false;
    this.cloudInst.receiveShadow = false;
    this.cloudInst.frustumCulled = false;
    this.cloudInst.raycast = () => {};
    scene.add(this.cloudInst);

    this.clouds = [];
    const cloudDummy = new THREE.Object3D();
    for (let i = 0; i < 14; i++) {
      const ang = (i / 14) * Math.PI * 2 + (i % 2) * 0.25;
      const isLowFloor = i % 3 === 0;
      const dist = isLowFloor ? 15.5 + (i % 4) * 3.8 : 38 + (i % 4) * 4.2;
      const cy = isLowFloor ? (-11.6 - (i % 3) * 1.5) : (-4.2 + (i % 5) * 2.2);
      const sc = isLowFloor ? 1.45 : (1.35 + (i % 3) * 0.4);
      const cx = Math.cos(ang) * dist;
      const cz = Math.sin(ang) * dist;
      cloudDummy.position.set(cx, cy, cz);
      cloudDummy.rotation.set(0, Math.atan2(-cx, -cz), 0);
      cloudDummy.scale.setScalar(sc);
      cloudDummy.updateMatrix();
      this.cloudInst.setMatrixAt(i, cloudDummy.matrix);
      this.clouds.push({
        angle: ang,
        dist,
        baseY: cy,
        scale: sc,
        speed: 0.016 + (i % 4) * 0.005,
      });
    }
    this.cloudInst.instanceMatrix.needsUpdate = true;

    // 1d. 3 束柔和斜射丁达尔体积光柱
    this.sunBeamMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: TIME_PRESETS.day.beamColor.clone() },
        uOpacity: { value: TIME_PRESETS.day.beamAlpha },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec2 vUv;
        void main() {
          float edgeX = smoothstep(0.0, 0.42, vUv.x) * smoothstep(1.0, 0.58, vUv.x);
          float fadeY = smoothstep(0.0, 0.45, vUv.y) * smoothstep(1.0, 0.75, vUv.y);
          gl_FragColor = vec4(uColor, uOpacity * edgeX * fadeY);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const beamGroup = new THREE.Group();
    const beamOffsets = [
      [-6.5, 5.8, -3.5, 4.2, 22],
      [-2.2, 6.4, -5.5, 5.2, 24],
      [-8.5, 4.5, 1.5, 3.8, 20],
    ];
    for (const [bx, by, bz, bw, bh] of beamOffsets) {
      const bm = new THREE.Mesh(new THREE.PlaneGeometry(bw, bh), this.sunBeamMat);
      bm.position.set(bx, by, bz);
      bm.rotation.set(0.28, 0.55, -0.52);
      bm.castShadow = false;
      bm.receiveShadow = false;
      bm.raycast = () => {};
      beamGroup.add(bm);
    }
    mergeStaticGroupByMaterial(beamGroup);
    this.sunBeamGroup = beamGroup;
    scene.add(beamGroup);

    // 1e. 白天海面柔光漂浮云影（InstancedMesh 5 团，无阴影/无深度写入，贴近海面滑行）
    this._cloudShadowTex = _atmCreateCloudShadowTexture();
    this.cloudShadowMat = new THREE.MeshBasicMaterial({
      color: '#384c68',
      map: this._cloudShadowTex,
      transparent: true,
      opacity: 0.115,
      depthWrite: false,
    });
    this.cloudShadowInst = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), this.cloudShadowMat, 5);
    this.cloudShadowInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.cloudShadowInst.castShadow = false;
    this.cloudShadowInst.receiveShadow = false;
    this.cloudShadowInst.frustumCulled = false;
    this.cloudShadowInst.raycast = () => {};
    this.cloudShadowInst.renderOrder = 1;
    scene.add(this.cloudShadowInst);

    this.cloudShadows = _ATM_CLOUD_SHADOW_SEEDS.map(s => ({
      x: s.x,
      z: s.z,
      sx: s.sx,
      sz: s.sz,
      rot: s.rot,
    }));
    const csInitDummy = new THREE.Object3D();
    for (let i = 0; i < this.cloudShadows.length; i++) {
      const cs = this.cloudShadows[i];
      csInitDummy.position.set(cs.x, WATER_Y + 0.025, cs.z);
      csInitDummy.rotation.set(-Math.PI * 0.5, 0, cs.rot);
      csInitDummy.scale.set(cs.sx, cs.sz, 1);
      csInitDummy.updateMatrix();
      this.cloudShadowInst.setMatrixAt(i, csInitDummy.matrix);
    }
    this.cloudShadowInst.instanceMatrix.needsUpdate = true;

    // 2. 漂浮天气粒子池（花瓣 / 雨滴 / 雪花 —— InstancedMesh 单 Draw Call）
    this.weatherParticles = [];
    this._dummy = new THREE.Object3D();
    this._weatherScale = new THREE.Vector3(1, 1, 1);

    const petalGeo = new THREE.BoxGeometry(0.09, 0.015, 0.06);
    this.petalMat = new THREE.MeshBasicMaterial({ color: '#f9bfd0', transparent: true, opacity: 0.9, depthWrite: false });
    this.snowMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.88, depthWrite: false });
    this.rainMat = new THREE.MeshBasicMaterial({ color: '#c4e4ff', transparent: true, opacity: 0.52, depthWrite: false });

    this.weatherMesh = new THREE.InstancedMesh(petalGeo, this.petalMat, 110);
    this.weatherMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.weatherMesh.castShadow = false;
    this.weatherMesh.receiveShadow = false;
    this.weatherMesh.frustumCulled = false;
    this.weatherMesh.raycast = () => {};
    scene.add(this.weatherMesh);

    for (let i = 0; i < 110; i++) {
      this.weatherParticles.push({
        x: (Math.random() - 0.5) * 16,
        y: 0.5 + Math.random() * 7.2,
        z: (Math.random() - 0.5) * 16,
        vx: (Math.random() - 0.5) * 0.4,
        vy: -(0.6 + Math.random() * 0.6),
        vz: (Math.random() - 0.5) * 0.4,
        phase: Math.random() * Math.PI * 2,
        restTimer: 0,
        restDuration: 0,
        restY: 0.2,
      });
    }

    // 3. 夜晚萤火虫粒子（InstancedMesh 单 Draw Call）
    this.fireflies = [];
    const ffGeo = new THREE.SphereGeometry(0.036, 6, 6);
    this.ffMat = new THREE.MeshBasicMaterial({
      color: '#ffe985',
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.fireflyMesh = new THREE.InstancedMesh(ffGeo, this.ffMat, 28);
    this.fireflyMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.fireflyMesh.castShadow = false;
    this.fireflyMesh.receiveShadow = false;
    this.fireflyMesh.frustumCulled = false;
    this.fireflyMesh.visible = false;
    this.fireflyMesh.raycast = () => {};
    scene.add(this.fireflyMesh);

    for (let i = 0; i < 28; i++) {
      const bx = (Math.random() - 0.5) * 14;
      const by = 0.7 + Math.random() * 1.8;
      const bz = (Math.random() - 0.5) * 14;
      this.fireflies.push({ bx, by, bz, phase: Math.random() * 6.28 });
    }

    // 4. 短生命周期特效粒子池（InstancedMesh 预分配池，零逐帧堆分配/Draw Call 爆炸）
    this.steamList = [];
    this.petalFxList = [];
    this.dustList = [];
    this.steamGeo = new THREE.SphereGeometry(0.09, 6, 5);
    this.petalFxGeo = new THREE.BoxGeometry(0.08, 0.014, 0.055);
    this.dustGeo = new THREE.SphereGeometry(0.055, 5, 5);

    const makeFxInst = (geo, mat, maxCount) => {
      const inst = new THREE.InstancedMesh(geo, mat, maxCount);
      inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      inst.count = 0;
      inst.visible = false;
      inst.castShadow = false;
      inst.receiveShadow = false;
      inst.frustumCulled = false;
      inst.raycast = () => {};
      scene.add(inst);
      return inst;
    };
    this.steamInst = makeFxInst(
      this.steamGeo,
      new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.46, depthWrite: false }),
      90
    );
    this.petalFxInst = makeFxInst(
      this.petalFxGeo,
      new THREE.MeshBasicMaterial({ color: '#f9b7c9', transparent: true, opacity: 0.9, depthWrite: false }),
      64
    );
    this.dustInst = makeFxInst(
      this.dustGeo,
      new THREE.MeshBasicMaterial({ color: '#fff8e0', transparent: true, opacity: 0.82, depthWrite: false }),
      40
    );

    // 5. 白天/黄昏屋顶轻烟池（预分配 24 槽位，零逐帧堆分配，无阴影/无深度写入）
    this.chimneyAnchors = [];
    this.chimneyPuffs = Array.from({ length: _ATM_CHIMNEY_MAX_PUFFS }, () => ({
      active: false,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      age: 0,
      life: 4.2,
      phase: 0,
    }));
    this.chimneySmokeMat = new THREE.MeshBasicMaterial({
      color: '#faf5eb',
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.chimneySmokeInst = makeFxInst(
      new THREE.SphereGeometry(0.085, 6, 5),
      this.chimneySmokeMat,
      _ATM_CHIMNEY_MAX_PUFFS
    );
  }

  initEnvironment(renderer) {
    if (!renderer || typeof THREE.PMREMGenerator !== 'function') return;
    // 仅当场景中存在保留 PBR 的 MeshStandard/Physical 材质时才生成 PMREM，避免对 MeshLambertMaterial 误套 Multiply envMap 及无谓开销
    const candidates = [
      this.waterMat,
      this.assets?.mats?.steel,
      this.assets?.mats?.copper,
      this.assets?.mats?.onsenWater,
      this.assets?.mats?.windowWarm,
    ].filter(m => m && (m.isMeshStandardMaterial || m.isMeshPhysicalMaterial));
    if (candidates.length === 0) {
      this._envMaterials = [];
      return;
    }
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envScene = new THREE.Scene();
      const geo = new THREE.SphereGeometry(12, 16, 12);
      const envMat = new THREE.ShaderMaterial({
        uniforms: {
          uTop: { value: new THREE.Color() },
          uMid: { value: new THREE.Color() },
          uBot: { value: new THREE.Color() },
          uGain: { value: 0.56 },
        },
        vertexShader: `
          varying vec3 vDir;
          void main() {
            vDir = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform vec3 uTop;
          uniform vec3 uMid;
          uniform vec3 uBot;
          uniform float uGain;
          varying vec3 vDir;
          void main() {
            float h = clamp(vDir.y * 0.5 + 0.5, 0.0, 1.0);
            vec3 c = h < 0.52
              ? mix(uBot, uMid, smoothstep(0.15, 0.52, h))
              : mix(uMid, uTop, smoothstep(0.52, 0.92, h));
            gl_FragColor = vec4(c * uGain, 1.0);
          }
        `,
        side: THREE.BackSide,
        depthWrite: false,
      });
      const dome = new THREE.Mesh(geo, envMat);
      envScene.add(dome);

      for (const mode of ['day', 'sunset', 'night']) {
        const p = TIME_PRESETS[mode];
        envMat.uniforms.uTop.value.copy(p.skyTop);
        envMat.uniforms.uMid.value.copy(p.skyMid);
        envMat.uniforms.uBot.value.copy(p.hemiGround);
        envMat.uniforms.uGain.value = mode === 'night' ? 0.52 : (mode === 'sunset' ? 0.55 : 0.62);
        this.envMaps[mode] = pmrem.fromScene(envScene, 0.04).texture;
      }

      geo.dispose();
      envMat.dispose();
      pmrem.dispose();

      if (this.envMaps[this.timeMode]) {
        this._envMaterials = candidates;
        this._applyEnvMap(this.envMaps[this.timeMode]);
      }
    } catch {
      // 环境不支持 PMREM 时静默跳过
    }
  }

  _applyEnvMap(tex) {
    if (!tex || !this._envMaterials) return;
    for (const m of this._envMaterials) {
      if (m.envMap !== tex) {
        const firstBind = !m.envMap;
        m.envMap = tex;
        m.envMapIntensity = 0.65;
        if (firstBind) m.needsUpdate = true;
      }
    }
  }

  syncChimneys(state) {
    this.chimneyAnchors = pickChimneyPositions(state, 6);
  }

  syncTownLights(state) {
    this.syncChimneys(state);
    if (!this.townLights?.length) return;
    const picked = pickTownLightPositions(state, this.townLights.length, 2.6);
    if (picked.length === 0) {
      const fallback = [[-1.2, 1.4, 0.2], [1.8, 1.4, -0.8]];
      this._activeTownLights = fallback.length;
      for (let i = 0; i < this.townLights.length; i++) {
        const pl = this.townLights[i];
        if (i < fallback.length) {
          pl.position.set(fallback[i][0], fallback[i][1], fallback[i][2]);
        } else {
          pl.intensity = 0;
        }
      }
      return;
    }
    this._activeTownLights = picked.length;
    for (let i = 0; i < this.townLights.length; i++) {
      const pl = this.townLights[i];
      if (i < picked.length) {
        pl.position.set(picked[i].x, picked[i].y, picked[i].z);
      } else {
        pl.intensity = 0;
      }
    }
  }

  setTimeMode(mode) {
    if (TIME_PRESETS[mode]) {
      this.timeMode = mode;
      this._timeConverged = false;
      if (this.envMaps[mode]) {
        this._applyEnvMap(this.envMaps[mode]);
      }
    }
  }

  setBackdropMode(mode, instant = false) {
    const next = mode === 'studio' ? 'studio' : 'sky';
    this.backdropMode = next;
    const isStudio = next === 'studio';
    if (this.studioFloorMesh) this.studioFloorMesh.visible = isStudio;
    if (this.skyDome) this.skyDome.visible = !isStudio;
    if (this.cloudInst) this.cloudInst.visible = !isStudio;
    if (isStudio) {
      if (this.starField) this.starField.visible = false;
      if (this.moonSprite) this.moonSprite.visible = false;
    }
    this._timeConverged = false;
    if (instant) {
      const target = TIME_PRESETS[this.timeMode] || TIME_PRESETS.day;
      const stTarget = STUDIO_BACKDROP_PRESETS[this.timeMode] || STUDIO_BACKDROP_PRESETS.day;
      if (isStudio) {
        this.scene.background.copy(stTarget.far);
        this.scene.fog.color.copy(stTarget.far);
        this.scene.fog.density = 0.00035;
        if (this.studioFloorMat) {
          this.studioFloorMat.uniforms.uFloorColor.value.copy(stTarget.floor);
          this.studioFloorMat.uniforms.uFarColor.value.copy(stTarget.far);
          this.studioFloorMat.uniforms.uLineColor.value.copy(stTarget.line);
          this.studioFloorMat.uniforms.uPoolColor.value.copy(stTarget.pool);
          this.studioFloorMat.uniforms.uPoolStrength.value = stTarget.poolStrength;
        }
      } else {
        this.scene.background.copy(target.skyMid);
        this.scene.fog.color.copy(target.fog);
        this.scene.fog.density = 0.00075;
      }
    }
  }

  setSeasonMode(mode, instant = false) {
    const next = SEASON_PRESETS[mode] ? mode : 'spring';
    this.seasonMode = next;
    this._seasonConverged = false;
    this._timeConverged = false;
    if (instant) {
      const sp = SEASON_PRESETS[next];
      this._curGrassTint.copy(sp.grassTint);
      this._curFoliageTint.copy(sp.foliageTint);
      this._curWaterTint.copy(sp.waterTint);
      this._curSunTint.copy(sp.sunTint);
      applySeasonMaterialTints(this.assets, this._curGrassTint, this._curFoliageTint);
      this._seasonConverged = true;
    }
  }

  setWeatherMode(mode) {
    this.weatherMode = mode;
    for (let i = 0; i < this.weatherParticles.length; i++) {
      const p = this.weatherParticles[i];
      p.restTimer = 0;
      p.restDuration = 0;
    }
    if (mode === 'rain') {
      this.weatherMesh.material = this.rainMat;
      this._weatherScale.set(0.32, 16, 0.32);
    } else if (mode === 'snow') {
      this.weatherMesh.material = this.snowMat;
      this._weatherScale.set(0.85, 3.2, 0.9);
    } else {
      this.weatherMesh.material = this.petalMat;
      this._weatherScale.set(1, 1, 1);
    }
  }

  spawnSteam(x, y, z, scale = 1.0) {
    if (this.steamList.length >= 90) return;
    this.steamList.push({
      x: x + (Math.random() - 0.5) * 0.14,
      y,
      z: z + (Math.random() - 0.5) * 0.14,
      vx: (Math.random() - 0.5) * 0.16,
      vy: 0.42 + Math.random() * 0.2,
      vz: (Math.random() - 0.5) * 0.16,
      age: 0,
      life: 1.5,
      baseScale: scale,
    });
  }

  burstPetals(x, y, z, count = 14) {
    for (let i = 0; i < count; i++) {
      if (this.petalFxList.length >= 64) break;
      this.petalFxList.push({
        x: x + (Math.random() - 0.5) * 0.45,
        y: y + (Math.random() - 0.3) * 0.25,
        z: z + (Math.random() - 0.5) * 0.45,
        vx: (Math.random() - 0.5) * 1.1,
        vy: 0.35 + Math.random() * 0.55,
        vz: (Math.random() - 0.5) * 1.1,
        rx: Math.random() * 3,
        rz: Math.random() * 3,
        age: 0,
        life: 2.0,
      });
    }
  }

  burstDust(x, y, z) {
    for (let i = 0; i < 8; i++) {
      if (this.dustList.length >= 40) break;
      const ang = (i / 8) * Math.PI * 2;
      this.dustList.push({
        x: x + Math.cos(ang) * 0.22,
        y: y + 0.08,
        z: z + Math.sin(ang) * 0.22,
        vx: Math.cos(ang) * 0.9,
        vy: 0.3 + Math.random() * 0.28,
        vz: Math.sin(ang) * 0.9,
        age: 0,
        life: 0.48,
      });
    }
  }

  _updateFxBucket(list, inst, dt, kind, cameraPos = null) {
    if (list.length === 0) {
      inst.count = 0;
      inst.visible = false;
      return;
    }
    const dummy = this._dummy;
    for (let i = list.length - 1; i >= 0; i--) {
      const fp = list[i];
      fp.age += dt;
      if (fp.age >= fp.life) {
        const last = list.pop();
        if (i < list.length) list[i] = last;
        continue;
      }
      const prog = fp.age / fp.life;
      let sc = 1;
      if (kind === 'steam') {
        fp.x += fp.vx * dt;
        fp.y += fp.vy * dt;
        fp.z += fp.vz * dt;
        const fade = prog < 0.62 ? 1.0 : Math.max(0.02, (1.0 - prog) / 0.38);
        dummy.rotation.set(0, 0, 0);
        sc = (0.55 + prog * 1.25) * fade * fp.baseScale;
      } else if (kind === 'dust') {
        fp.x += fp.vx * dt;
        fp.y += fp.vy * dt;
        fp.z += fp.vz * dt;
        dummy.rotation.set(0, 0, 0);
        sc = Math.max(0.02, 1.0 - prog * prog);
      } else {
        fp.vy -= 1.05 * dt;
        fp.x += fp.vx * dt;
        fp.y += Math.max(-0.55, fp.vy) * dt;
        fp.z += fp.vz * dt;
        fp.rx += 3.5 * dt;
        fp.rz += 2.6 * dt;
        const fade = prog < 0.7 ? 1.0 : Math.max(0.02, (1.0 - prog) / 0.3);
        dummy.rotation.set(fp.rx, 0, fp.rz);
        sc = fade;
      }
      const camScale = computeNearCameraScale(fp.x, fp.y, fp.z, cameraPos, 0.65, 1.45);
      dummy.scale.setScalar(sc * camScale);
      dummy.position.set(fp.x, fp.y, fp.z);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.count = list.length;
    inst.visible = list.length > 0;
    if (list.length > 0) {
      inst.instanceMatrix.needsUpdate = true;
    }
  }

  setShadowFocus(cx = 0, cz = 0, halfExtent = 10.2) {
    this._shadowCenter.set(cx, 0, cz);
    if (Math.abs(this._shadowHalf - halfExtent) > 0.05) {
      this._shadowHalf = halfExtent;
      const sc = this.dirLight.shadow.camera;
      sc.left = -halfExtent;
      sc.right = halfExtent;
      sc.top = halfExtent;
      sc.bottom = -halfExtent;
      sc.updateProjectionMatrix();
    }
    this._shadowTarget.position.copy(this._shadowCenter);
    this.dirLight.position.copy(this._shadowCenter).add(this._sunOffset);
  }

  setShadowMapSize(size) {
    const next = Math.max(512, Math.min(2048, Math.round(Number(size) || 1024)));
    if (!this.dirLight?.shadow) return false;
    if (this.dirLight.shadow.mapSize.width === next && this.dirLight.shadow.mapSize.height === next) {
      return false;
    }
    this.dirLight.shadow.mapSize.set(next, next);
    if (this.dirLight.shadow.map) {
      this.dirLight.shadow.map.dispose();
      this.dirLight.shadow.map = null;
    }
    return true;
  }

  update(dt, time, cameraPos = null, state = null) {
    const target = TIME_PRESETS[this.timeMode] || TIME_PRESETS.day;
    const seasonTarget = SEASON_PRESETS[this.seasonMode] || SEASON_PRESETS.spring;

    if (!this._seasonConverged) {
      const sLerp = Math.min(1, dt * 3.2);
      this._curGrassTint.lerp(seasonTarget.grassTint, sLerp);
      this._curFoliageTint.lerp(seasonTarget.foliageTint, sLerp);
      this._curWaterTint.lerp(seasonTarget.waterTint, sLerp);
      this._curSunTint.lerp(seasonTarget.sunTint, sLerp);
      if (
        Math.abs(this._curGrassTint.r - seasonTarget.grassTint.r) < 0.003 &&
        Math.abs(this._curGrassTint.g - seasonTarget.grassTint.g) < 0.003 &&
        Math.abs(this._curGrassTint.b - seasonTarget.grassTint.b) < 0.003
      ) {
        this._curGrassTint.copy(seasonTarget.grassTint);
        this._curFoliageTint.copy(seasonTarget.foliageTint);
        this._curWaterTint.copy(seasonTarget.waterTint);
        this._curSunTint.copy(seasonTarget.sunTint);
        this._seasonConverged = true;
      }
      applySeasonMaterialTints(this.assets, this._curGrassTint, this._curFoliageTint);
      this._timeConverged = false;
    }

    if (!this._timeConverged) {
      const lerpSpeed = Math.min(1, dt * 4.2);
      const isStudio = this.backdropMode === 'studio';
      const stTarget = STUDIO_BACKDROP_PRESETS[this.timeMode] || STUDIO_BACKDROP_PRESETS.day;
      this._tmpTargetSun.copy(target.sunColor).multiply(this._curSunTint);
      this._tmpTargetWater.copy(target.waterColor).multiply(this._curWaterTint);
      this.skyMat.uniforms.uTopColor.value.lerp(target.skyTop, lerpSpeed);
      this.skyMat.uniforms.uMidColor.value.lerp(target.skyMid, lerpSpeed);
      this.skyMat.uniforms.uBotColor.value.lerp(target.skyBot, lerpSpeed);
      if (isStudio) {
        this.scene.background.lerp(stTarget.far, lerpSpeed);
        this.scene.fog.color.lerp(stTarget.far, lerpSpeed);
        this.scene.fog.density += (0.00035 - this.scene.fog.density) * lerpSpeed;
        if (this.studioFloorMat) {
          this.studioFloorMat.uniforms.uFloorColor.value.lerp(stTarget.floor, lerpSpeed);
          this.studioFloorMat.uniforms.uFarColor.value.lerp(stTarget.far, lerpSpeed);
          this.studioFloorMat.uniforms.uLineColor.value.lerp(stTarget.line, lerpSpeed);
          this.studioFloorMat.uniforms.uPoolColor.value.lerp(stTarget.pool, lerpSpeed);
          this.studioFloorMat.uniforms.uPoolStrength.value += (stTarget.poolStrength - this.studioFloorMat.uniforms.uPoolStrength.value) * lerpSpeed;
        }
      } else {
        this.scene.background.lerp(target.skyMid, lerpSpeed);
        this.scene.fog.color.lerp(target.fog, lerpSpeed);
        this.scene.fog.density += (0.00075 - this.scene.fog.density) * lerpSpeed;
      }
      this.dirLight.color.lerp(this._tmpTargetSun, lerpSpeed);
      this.dirLight.intensity += (target.sunIntensity - this.dirLight.intensity) * lerpSpeed;
      this._sunOffset.lerp(target.sunPos, lerpSpeed);
      this._shadowTarget.position.copy(this._shadowCenter);
      this.dirLight.position.copy(this._shadowCenter).add(this._sunOffset);
      this.hemiLight.color.lerp(target.hemiSky, lerpSpeed);
      this.hemiLight.groundColor.lerp(target.hemiGround, lerpSpeed);
      this.hemiLight.intensity += (target.hemiIntensity - this.hemiLight.intensity) * lerpSpeed;
      this.waterMat.color.lerp(this._tmpTargetWater, lerpSpeed);
      this.cloudMat.color.lerp(target.cloudColor, lerpSpeed);
      this.sunBeamMat.uniforms.uColor.value.lerp(target.beamColor, lerpSpeed);
      this.sunBeamMat.uniforms.uOpacity.value += (target.beamAlpha - this.sunBeamMat.uniforms.uOpacity.value) * lerpSpeed;
      if (this.sunBeamGroup) this.sunBeamGroup.visible = this.sunBeamMat.uniforms.uOpacity.value > 0.005;

      this.currentNightAmt += (target.nightAmt - this.currentNightAmt) * lerpSpeed;
      this.currentSunsetAmt += ((target.sunsetAmt || 0) - this.currentSunsetAmt) * lerpSpeed;
      this.assets.setNightGlow(this.currentNightAmt);
      this.cloudMat.emissiveIntensity = Math.max(0, 1 - this.currentNightAmt) * 0.22;

      const plInt = this.currentSunsetAmt * 1.55 + Math.max(0, this.currentNightAmt - 0.35) * 3.4;
      const plVis = plInt > 0.03;
      for (let i = 0; i < this.townLights.length; i++) {
        const pl = this.townLights[i];
        const on = i < this._activeTownLights && plVis;
        pl.intensity = on ? plInt : 0;
      }

      if (
        this._seasonConverged &&
        Math.abs(target.nightAmt - this.currentNightAmt) < 0.004 &&
        Math.abs((target.sunsetAmt || 0) - this.currentSunsetAmt) < 0.004 &&
        this._sunOffset.distanceToSquared(target.sunPos) < 1e-3
      ) {
        this.currentNightAmt = target.nightAmt;
        this.currentSunsetAmt = target.sunsetAmt || 0;
        this._sunOffset.copy(target.sunPos);
        this.skyMat.uniforms.uTopColor.value.copy(target.skyTop);
        this.skyMat.uniforms.uMidColor.value.copy(target.skyMid);
        this.skyMat.uniforms.uBotColor.value.copy(target.skyBot);
        if (isStudio) {
          this.scene.background.copy(stTarget.far);
          this.scene.fog.color.copy(stTarget.far);
          this.scene.fog.density = 0.00035;
          if (this.studioFloorMat) {
            this.studioFloorMat.uniforms.uFloorColor.value.copy(stTarget.floor);
            this.studioFloorMat.uniforms.uFarColor.value.copy(stTarget.far);
            this.studioFloorMat.uniforms.uLineColor.value.copy(stTarget.line);
            this.studioFloorMat.uniforms.uPoolColor.value.copy(stTarget.pool);
            this.studioFloorMat.uniforms.uPoolStrength.value = stTarget.poolStrength;
          }
        } else {
          this.scene.background.copy(target.skyMid);
          this.scene.fog.color.copy(target.fog);
          this.scene.fog.density = 0.00075;
        }
        this.dirLight.color.copy(this._tmpTargetSun);
        this.dirLight.intensity = target.sunIntensity;
        this.dirLight.position.copy(this._shadowCenter).add(this._sunOffset);
        this.hemiLight.color.copy(target.hemiSky);
        this.hemiLight.groundColor.copy(target.hemiGround);
        this.hemiLight.intensity = target.hemiIntensity;
        this.waterMat.color.copy(this._tmpTargetWater);
        this.cloudMat.color.copy(target.cloudColor);
        this.sunBeamMat.uniforms.uColor.value.copy(target.beamColor);
        this.sunBeamMat.uniforms.uOpacity.value = target.beamAlpha;
        if (this.sunBeamGroup) this.sunBeamGroup.visible = target.beamAlpha > 0.005;
        this.assets.setNightGlow(this.currentNightAmt);
        this.cloudMat.emissiveIntensity = Math.max(0, 1 - this.currentNightAmt) * 0.22;
        const finalPlInt = this.currentSunsetAmt * 1.55 + Math.max(0, this.currentNightAmt - 0.35) * 3.4;
        for (let i = 0; i < this.townLights.length; i++) {
          const pl = this.townLights[i];
          const on = i < this._activeTownLights && finalPlInt > 0.03;
          pl.intensity = on ? finalPlInt : 0;
        }
        this._timeConverged = true;
      }
    }

    const isStudioBackdrop = this.backdropMode === 'studio';
    const nightSkyVis = !isStudioBackdrop && this.currentNightAmt > 0.28;
    this.starField.visible = nightSkyVis;
    this.moonSprite.visible = nightSkyVis;
    if (nightSkyVis) {
      const nFade = Math.max(0, (this.currentNightAmt - 0.28) / 0.72);
      this.starMat.opacity = nFade * (0.68 + 0.25 * Math.sin(time * 1.9));
      this.moonMat.opacity = nFade * 0.92;
    }

    if (!isStudioBackdrop) {
      this._cloudAccum += dt;
      if (this._cloudAccum >= 0.032) {
        const cDt = this._cloudAccum;
        this._cloudAccum = 0;
        const dummy = this._dummy;
        for (let i = 0; i < this.clouds.length; i++) {
          const cl = this.clouds[i];
          cl.angle += cl.speed * cDt;
          const cx = Math.cos(cl.angle) * cl.dist;
          const cz = Math.sin(cl.angle) * cl.dist;
          const cy = cl.baseY + Math.sin(time * 0.6 + cl.angle) * 0.16;
          dummy.position.set(cx, cy, cz);
          dummy.rotation.set(0, Math.atan2(-cx, -cz), 0);
          dummy.scale.setScalar(cl.scale);
          dummy.updateMatrix();
          this.cloudInst.setMatrixAt(i, dummy.matrix);
        }
        this.cloudInst.instanceMatrix.needsUpdate = true;
      }
    }

    // 白天海面云影飘动（30Hz 节流，黄昏与夜晚自动淡隐）
    const csOp = computeCloudShadowOpacity(this.currentNightAmt, this.currentSunsetAmt);
    this.cloudShadowMat.opacity = csOp;
    this.cloudShadowInst.visible = csOp > 0.004;
    if (this.cloudShadowInst.visible) {
      this._cloudShadowAccum += dt;
      if (this._cloudShadowAccum >= 0.032) {
        const csDt = this._cloudShadowAccum;
        this._cloudShadowAccum = 0;
        const maxR = BOTTLE_RADIUS - 1.6;
        const dummy = this._dummy;
        for (let i = 0; i < this.cloudShadows.length; i++) {
          const cs = this.cloudShadows[i];
          cs.x += 0.38 * csDt;
          cs.z += 0.14 * csDt;
          let r = Math.hypot(cs.x, cs.z);
          if (r > maxR) {
            if (cs.x * 0.38 + cs.z * 0.14 > 0) {
              const scaleBack = (maxR * 0.96) / r;
              cs.x = -cs.x * scaleBack;
              cs.z = -cs.z * scaleBack;
            } else {
              const scaleClamp = (maxR * 0.96) / r;
              cs.x *= scaleClamp;
              cs.z *= scaleClamp;
            }
            r = Math.hypot(cs.x, cs.z);
          }
          const edgeBlend = Math.min(1, Math.max(0.15, (maxR - r) / 1.1));
          dummy.position.set(cs.x, WATER_Y + 0.025, cs.z);
          dummy.rotation.set(-Math.PI * 0.5, 0, cs.rot);
          dummy.scale.set(cs.sx * edgeBlend, cs.sz * edgeBlend, 1);
          dummy.updateMatrix();
          this.cloudShadowInst.setMatrixAt(i, dummy.matrix);
        }
        this.cloudShadowInst.instanceMatrix.needsUpdate = true;
      }
    }

    // 夜晚萤火虫漂浮与呼吸闪烁
    const showFirefly = this.currentNightAmt > 0.35;
    this.fireflyMesh.visible = showFirefly;
    if (showFirefly) {
      this.ffMat.opacity = Math.max(0, (this.currentNightAmt - 0.35) / 0.65) * (0.55 + 0.4 * Math.sin(time * 3.5));
      this._dummy.rotation.set(0, 0, 0);
      for (let i = 0; i < this.fireflies.length; i++) {
        const f = this.fireflies[i];
        const fx = f.bx + Math.sin(time * 0.8 + f.phase) * 0.45;
        const fy = f.by + Math.sin(time * 1.3 + f.phase) * 0.25;
        const fz = f.bz + Math.cos(time * 0.7 + f.phase) * 0.45;
        const camScale = computeNearCameraScale(fx, fy, fz, cameraPos, 0.65, 1.45);
        this._dummy.position.set(fx, fy, fz);
        this._dummy.scale.setScalar(camScale);
        this._dummy.updateMatrix();
        this.fireflyMesh.setMatrixAt(i, this._dummy.matrix);
      }
      this.fireflyMesh.instanceMatrix.needsUpdate = true;
    }

    // 天气粒子更新（樱花/雪花按 30Hz 节流上传矩阵且落地短暂停留，暴雨满帧丝滑且不落地停留）
    const activeWeather = this.weatherMode !== 'clear';
    this.weatherMesh.visible = activeWeather;
    if (activeWeather) {
      const weatherStep = this.weatherMode === 'rain' ? 0 : 0.032;
      this._weatherAccum += dt;
      if (this._weatherAccum >= weatherStep) {
        const wDt = this._weatherAccum;
        this._weatherAccum = 0;
        const wsx = this._weatherScale.x;
        const wsy = this._weatherScale.y;
        const wsz = this._weatherScale.z;
        const hasState = Boolean(state && typeof state.getTile === 'function');
        for (let i = 0; i < this.weatherParticles.length; i++) {
          const p = this.weatherParticles[i];
          if (this.weatherMode === 'rain') {
            p.restTimer = 0;
            p.y -= 7.8 * wDt;
            p.x -= 1.0 * wDt;
            if (p.y < 0.2) {
              p.y = 6.6 + Math.random() * 1.8;
              p.x = (Math.random() - 0.5) * 16;
              p.z = (Math.random() - 0.5) * 16;
            }
            const camScale = computeNearCameraScale(p.x, p.y, p.z, cameraPos, 0.75, 1.65);
            this._dummy.rotation.set(0, 0, 0.14);
            this._dummy.scale.set(wsx * camScale, wsy * camScale, wsz * camScale);
          } else if (p.restTimer > 0) {
            p.restTimer -= wDt;
            if (p.restTimer <= 0) {
              p.restTimer = 0;
              p.restDuration = 0;
              p.y = 6.6 + Math.random() * 1.8;
              p.x = (Math.random() - 0.5) * 16;
              p.z = (Math.random() - 0.5) * 16;
              const camScale = computeNearCameraScale(p.x, p.y, p.z, cameraPos, 0.65, 1.45);
              if (this.weatherMode === 'snow') {
                this._dummy.rotation.set(0, 0, 0);
              } else {
                this._dummy.rotation.set(time * 2.2 + p.phase, 0, time * 1.7 + p.phase);
              }
              this._dummy.scale.set(wsx * camScale, wsy * camScale, wsz * camScale);
            } else {
              p.y = p.restY;
              const fadeWindow = Math.max(1e-4, p.restDuration * 0.35);
              const restFade = p.restTimer < fadeWindow ? Math.max(0, p.restTimer / fadeWindow) : 1;
              const camScale = computeNearCameraScale(p.x, p.y, p.z, cameraPos, 0.65, 1.45);
              const s = restFade * camScale;
              this._dummy.rotation.set(0, p.phase, 0);
              this._dummy.scale.set(wsx * s, wsy * s, wsz * s);
            }
          } else {
            if (this.weatherMode === 'snow') {
              p.y -= 0.95 * wDt;
              p.x += Math.sin(time * 1.4 + p.phase) * 0.35 * wDt;
              p.z += Math.cos(time * 1.1 + p.phase) * 0.3 * wDt;
              this._dummy.rotation.set(0, 0, 0);
            } else {
              p.y -= 0.65 * wDt;
              p.x += (0.45 + Math.sin(time * 1.8 + p.phase) * 0.35) * wDt;
              p.z += Math.cos(time * 1.3 + p.phase) * 0.28 * wDt;
              this._dummy.rotation.set(time * 2.2 + p.phase, 0, time * 1.7 + p.phase);
            }
            let surfY = 0.2;
            if (hasState) {
              const gx = Math.round(p.x / TILE_SIZE + HALF_GRID);
              const gz = Math.round(p.z / TILE_SIZE + HALF_GRID);
              const tile = state.getTile(gx, gz);
              surfY = tile ? Math.max(WATER_Y + 0.03, tile.level * LEVEL_H + 0.03) : WATER_Y + 0.03;
            }
            if (p.y <= surfY) {
              p.y = surfY;
              p.restY = surfY;
              p.restDuration = this.weatherMode === 'snow'
                ? (1.8 + Math.random() * 1.2)
                : (2.2 + Math.random() * 1.6);
              p.restTimer = p.restDuration;
              this._dummy.rotation.set(0, p.phase, 0);
            }
            const camScale = computeNearCameraScale(p.x, p.y, p.z, cameraPos, 0.65, 1.45);
            this._dummy.scale.set(wsx * camScale, wsy * camScale, wsz * camScale);
          }
          this._dummy.position.set(p.x, p.y, p.z);
          this._dummy.updateMatrix();
          this.weatherMesh.setMatrixAt(i, this._dummy.matrix);
        }
        this.weatherMesh.instanceMatrix.needsUpdate = true;
      }
    }

    // 白天/黄昏屋顶轻烟更新（夜晚自动消隐）
    const smOp = computeChimneySmokeOpacity(this.currentNightAmt, this.currentSunsetAmt);
    this.chimneySmokeMat.opacity = smOp;
    if (smOp <= 0.01 || this.chimneyAnchors.length === 0) {
      for (let i = 0; i < this.chimneyPuffs.length; i++) {
        this.chimneyPuffs[i].active = false;
      }
      this._chimneySpawnAccum = 0;
      this.chimneySmokeInst.count = 0;
      this.chimneySmokeInst.visible = false;
    } else {
      this._chimneySpawnAccum += dt;
      while (this._chimneySpawnAccum >= 0.75) {
        this._chimneySpawnAccum -= 0.75;
        let slot = null;
        for (let i = 0; i < this.chimneyPuffs.length; i++) {
          if (!this.chimneyPuffs[i].active) {
            slot = this.chimneyPuffs[i];
            break;
          }
        }
        if (!slot) break;
        const anc = this.chimneyAnchors[this._chimneyAnchorCursor % this.chimneyAnchors.length];
        this._chimneyAnchorCursor++;
        slot.active = true;
        slot.x = anc.wx + (Math.random() - 0.5) * 0.04;
        slot.y = anc.wy;
        slot.z = anc.wz + (Math.random() - 0.5) * 0.04;
        slot.vx = 0.075 + (Math.random() - 0.5) * 0.02;
        slot.vy = 0.24 + Math.random() * 0.04;
        slot.vz = 0.028 + (Math.random() - 0.5) * 0.02;
        slot.age = 0;
        slot.life = 3.9 + Math.random() * 0.6;
        slot.phase = Math.random() * Math.PI * 2;
      }
      if (this._chimneySpawnAccum > 2.25) this._chimneySpawnAccum = 0;

      let puffCount = 0;
      const dummy = this._dummy;
      for (let i = 0; i < this.chimneyPuffs.length; i++) {
        const pf = this.chimneyPuffs[i];
        if (!pf.active) continue;
        pf.age += dt;
        if (pf.age >= pf.life) {
          pf.active = false;
          continue;
        }
        const prog = pf.age / pf.life;
        pf.x += (pf.vx + Math.sin(time * 1.15 + pf.phase) * 0.035) * dt;
        pf.y += pf.vy * dt;
        pf.z += (pf.vz + Math.cos(time * 0.95 + pf.phase) * 0.03) * dt;

        const baseScale = prog < 0.65
          ? 0.25 + (prog / 0.65) * 1.2
          : 1.45 * Math.max(0, (1 - prog) / 0.35);
        const camScale = computeNearCameraScale(pf.x, pf.y, pf.z, cameraPos, 0.65, 1.45);
        const sc = baseScale * camScale;

        dummy.position.set(pf.x, pf.y, pf.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(sc, sc * 0.88, sc);
        dummy.updateMatrix();
        this.chimneySmokeInst.setMatrixAt(puffCount, dummy.matrix);
        puffCount++;
      }
      this.chimneySmokeInst.count = puffCount;
      this.chimneySmokeInst.visible = puffCount > 0;
      if (puffCount > 0) {
        this.chimneySmokeInst.instanceMatrix.needsUpdate = true;
      }
    }

    // 特效粒子池更新
    this._updateFxBucket(this.steamList, this.steamInst, dt, 'steam', cameraPos);
    this._updateFxBucket(this.petalFxList, this.petalFxInst, dt, 'petal', cameraPos);
    this._updateFxBucket(this.dustList, this.dustInst, dt, 'dust', cameraPos);
  }
}
