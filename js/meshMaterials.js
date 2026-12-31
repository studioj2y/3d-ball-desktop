import * as THREE from 'three';
import { PALETTE_MAP } from './constants.js';
import {
  createRoofTileTextures,
  createPlasterTextures,
  createWoodPlankTextures,
  createStoneMasonryTextures,
  createGroundTextures,
  createWindowGridTextures,
  createStationSignTexture,
  createOnsenNorenTexture,
  createVendingTexture,
  createContactShadowTexture,
  createEdgeAoTexture,
} from './proceduralTextures.js';

// 3D 版专属吉卜力梦幻晴空屋顶色板（不影响 SS 版共享常量）
const _MM_GHIBLI_ROOF_HEX = {
  slate: '#4e84b0',
  vermilion: '#eb5c48',
  wood: '#d28648',
  matcha: '#5fb06a',
  sakura: '#f795b6',
};

/**
 * 分材质冷暗部 → 暖亮部色相偏移配置（吸收绘本/水彩笔触冷暖偏移原则，适配高明度海岸箱庭）
 */
export const WC_TONE_PROFILES = {
  default: {
    // 绘本赛璐璐冷暖反差：受光面暖奶油、背光面清透冷靛紫（吸收 pixel-worlds/drawn 配色逻辑）
    shadowTint: [0.76, 0.77, 1.04],
    shadowStrength: 0.72,
    litTint: [1.06, 1.03, 0.93],
    litStrength: 0.56,
  },
  foliage: {
    // 绿植/草地/树冠：背光偏冷青蓝、受光面偏暖嫩黄绿，清脆通透不发灰
    shadowTint: [0.74, 0.90, 1.05],
    shadowStrength: 0.70,
    litTint: [1.07, 1.05, 0.89],
    litStrength: 0.54,
  },
  stone: {
    // 石材/崖壁/石灯笼/道床：背光偏清透冷紫蓝、受光面偏暖米石
    shadowTint: [0.76, 0.81, 1.05],
    shadowStrength: 0.74,
    litTint: [1.06, 1.02, 0.92],
    litStrength: 0.54,
  },
  wood: {
    // 木构/树干/电车/暖砖：背光偏深紫靛阴翳、受光面偏暖杏赭
    shadowTint: [0.78, 0.74, 1.04],
    shadowStrength: 0.72,
    litTint: [1.07, 1.01, 0.90],
    litStrength: 0.56,
  },
};

const _MM_WC_FOLIAGE_KEYS = new Set([
  'grass1', 'grass2', 'grass3',
  'treeVertexCol', 'pine', 'shrub', 'seaMoss', 'meadowFern',
  'sakura1', 'sakura2', 'maple1', 'maple2',
  'meadowFlowerPink', 'meadowFlowerGold', 'meadowFlowerSky', 'meadowFlowerCream',
]);
const _MM_WC_STONE_KEYS = new Set([
  'stone', 'stoneDark', 'roadStone', 'roadTrim', 'ballast',
  'seaRock', 'seaRockDark', 'tetrapodConcrete', 'tetrapodConcreteDark',
]);
const _MM_WC_WOOD_KEYS = new Set([
  'woodDark', 'woodWarm', 'woodLight', 'sleeper', 'trunk', 'brick', 'charcoal',
  'harborBlue', 'harborCream', 'harborFish', 'harborBasket',
]);

export function resolveMaterialToneProfile(key) {
  if (_MM_WC_FOLIAGE_KEYS.has(key)) return 'foliage';
  if (_MM_WC_STONE_KEYS.has(key)) return 'stone';
  if (_MM_WC_WOOD_KEYS.has(key)) return 'wood';
  return 'default';
}

/**
 * 旋转无关的树冠/植被三段式 AO 顶点色烘焙（冷暗部 → 基础中调 → 暖受光面）
 * 适配昼/黄昏/夜动态光照及随机朝向旋转，不产生错位死光。
 */
export function computeBakedFoliageVertexColor(baseCol, shadowCol, highlightCol, normY, aoFactor, target = new THREE.Color()) {
  const ny = Math.max(-1, Math.min(1, Number(normY) || 0));
  const ao = Math.max(0, Math.min(1, Number(aoFactor) || 0));
  const t = Math.max(0, Math.min(1, (0.5 * ny + 0.5) * (0.38 + 0.62 * ao)));
  if (t < 0.5) {
    const k = t * 2.0;
    target.setRGB(
      shadowCol.r + (baseCol.r - shadowCol.r) * k,
      shadowCol.g + (baseCol.g - shadowCol.g) * k,
      shadowCol.b + (baseCol.b - shadowCol.b) * k
    );
  } else {
    const k = (t - 0.5) * 2.0;
    target.setRGB(
      baseCol.r + (highlightCol.r - baseCol.r) * k,
      baseCol.g + (highlightCol.g - baseCol.g) * k,
      baseCol.b + (highlightCol.b - baseCol.b) * k
    );
  }
  return target;
}

/**
 * 为 MeshLambertMaterial 注入三阶水彩卡通着色（分材质冷暖色相偏移、微手绘斜纹 + 草地世界空间渐变斑驳）
 */
export function applyWatercolorToon(mat, opts = {}) {
  if (!mat || !mat.isMeshLambertMaterial || mat.userData?.wcToonApplied) return mat;
  const grassMode = Boolean(opts.grassMode);
  const vibrant = Boolean(opts.vibrant);
  const sheen = Math.max(0, Number(opts.sheen) || 0);
  const gloss = Math.max(4, Number(opts.gloss) || 28);
  const toneProfile = WC_TONE_PROFILES[opts.toneProfile] ? opts.toneProfile : 'default';
  const profile = WC_TONE_PROFILES[toneProfile];
  const wcUniforms = {
    uWcShadowTint: {
      value: new THREE.Vector4(
        profile.shadowTint[0],
        profile.shadowTint[1],
        profile.shadowTint[2],
        profile.shadowStrength
      ),
    },
    uWcLitTint: {
      value: new THREE.Vector4(
        profile.litTint[0],
        profile.litTint[1],
        profile.litTint[2],
        profile.litStrength
      ),
    },
    uWcMode: {
      value: new THREE.Vector4(
        grassMode ? 1.0 : 0.0,
        vibrant ? 1.07 : 0.91,
        sheen,
        gloss
      ),
    },
  };
  mat.userData = {
    ...(mat.userData || {}),
    wcToonApplied: true,
    wcGrassMode: grassMode,
    wcVibrant: vibrant,
    wcSheen: sheen,
    wcToneProfile: toneProfile,
    wcUniforms,
  };
  // 统一程序缓存键：所有冷暖偏移/草地/高光均走轻量 uniform，避免 16× 组合着色器编译卡顿
  mat.customProgramCacheKey = () => 'wc_toon_unified_v9';

  mat.onBeforeCompile = shader => {
    shader.uniforms.uWcShadowTint = wcUniforms.uWcShadowTint;
    shader.uniforms.uWcLitTint = wcUniforms.uWcLitTint;
    shader.uniforms.uWcMode = wcUniforms.uWcMode;

    shader.vertexShader = 'varying vec3 vWcWorldPos;\n' + shader.vertexShader.replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      vec4 _wcWp = vec4( transformed, 1.0 );
      #ifdef USE_INSTANCING
        _wcWp = instanceMatrix * _wcWp;
      #endif
      _wcWp = modelMatrix * _wcWp;
      vWcWorldPos = _wcWp.xyz;`
    );

    const fragHelpers = /* glsl */ `
uniform vec4 uWcShadowTint;
uniform vec4 uWcLitTint;
uniform vec4 uWcMode;
varying vec3 vWcWorldPos;
float _wcHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float _wcNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(_wcHash(i), _wcHash(i + vec2(1.0, 0.0)), u.x),
    mix(_wcHash(i + vec2(0.0, 1.0)), _wcHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
`;
    let frag = fragHelpers + shader.fragmentShader;

    frag = frag.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      if (uWcMode.x > 0.5) {
        float _wcG1 = _wcNoise(vWcWorldPos.xz * 0.38);
        float _wcG2 = _wcNoise(vWcWorldPos.xz * 1.15 + vec2(4.3, -2.7));
        float _wcMeadow = clamp(_wcG1 * 0.68 + _wcG2 * 0.32, 0.0, 1.0);
        vec3 _wcGrassTint = mix(vec3(0.94, 0.98, 0.93), vec3(1.05, 1.04, 0.93), _wcMeadow);
        diffuseColor.rgb *= _wcGrassTint;
      }
      float _wcBaseL = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
      diffuseColor.rgb = max(vec3(0.0), mix(vec3(_wcBaseL), diffuseColor.rgb, uWcMode.y));`
    );

    frag = frag.replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>
      vec3 _wcAlbedo = max(diffuseColor.rgb, vec3(0.03));
      vec3 _wcDirRatio = reflectedLight.directDiffuse / _wcAlbedo;
      float _wcLuma = dot(_wcDirRatio, vec3(0.299, 0.587, 0.114));
      vec3 _wcLightHue = _wcDirRatio / max(_wcLuma, 0.001);
      // 绘本赛璐璐明暗阶梯 + 世界空间水粉笔触微毛边（吸收 pixel-worlds/drawn 核心着色配方）
      float _wcBrushN = _wcNoise(vWcWorldPos.xz * 2.15 + vec2(vWcWorldPos.y * 3.1, -vWcWorldPos.y * 2.2));
      float _wcBrush = (_wcBrushN - 0.5) * 0.13 * smoothstep(0.04, 0.22, _wcLuma);
      float _wcNoisedLuma = _wcLuma + _wcBrush;
      float _wcCelT = smoothstep(0.15, 0.29, _wcNoisedLuma);
      float _wcHighT = smoothstep(0.60, 0.76, _wcNoisedLuma);
      float _wcGain = 0.09 + _wcCelT * 0.66 + _wcHighT * 0.18;
      float _wcNightScale = smoothstep(0.0, 0.45, _wcLuma);
      float _wcToonMag = mix(_wcLuma, _wcGain * mix(0.38, 0.86, _wcNightScale), 0.72);
      float _wcFinalMag = _wcLuma > 0.84 ? _wcLuma * 0.99 : _wcToonMag;
      reflectedLight.directDiffuse = _wcAlbedo * _wcLightHue * _wcFinalMag;

      // 冷靛紫阴影色偏 + 暗部微弱视向补光（保持阴影中立体的建筑与岩石结构）
      float _wcShadowAmt = 1.0 - _wcCelT;
      float _wcHatch = 0.985 + 0.015 * sin((vWcWorldPos.x + vWcWorldPos.z + vWcWorldPos.y) * 18.0);
      vec3 _wcShadowTint = mix(vec3(1.0), uWcShadowTint.rgb * _wcHatch, _wcShadowAmt * uWcShadowTint.w);
      reflectedLight.indirectDiffuse *= _wcShadowTint;

      vec3 _wcV = normalize(vViewPosition);
      float _wcNdotV = max(dot(normal, _wcV), 0.0);
      float _wcViewFill = smoothstep(0.32, 0.62, _wcNdotV) * 0.11 * _wcShadowAmt;
      reflectedLight.indirectDiffuse += _wcAlbedo * vec3(0.42, 0.40, 0.58) * _wcViewFill;

      // 受光面暖奶油提亮 + 柔和暖光逆光轮廓光（Rim Light，昼/黄昏显现、夜间自然退隐）
      float _wcLitAmt = smoothstep(0.34, 0.56, _wcNoisedLuma);
      reflectedLight.directDiffuse *= mix(vec3(1.0), uWcLitTint.rgb, _wcLitAmt * uWcLitTint.w);
      float _wcRimBand = smoothstep(0.56, 0.80, 1.0 - _wcNdotV);
      float _wcSunVis = smoothstep(0.18, 0.52, _wcLuma);
      float _wcRim = _wcRimBand * _wcSunVis * mix(0.14, 0.06, uWcMode.x);
      reflectedLight.directDiffuse += (_wcAlbedo * 0.55 + vec3(0.14)) * vec3(1.0, 0.88, 0.68) * _wcRim;
      if (uWcMode.z > 0.001) {
        #if NUM_DIR_LIGHTS > 0
          vec3 _wcH = normalize(directionalLights[0].direction + _wcV);
          float _wcSpec = pow(max(dot(normal, _wcH), 0.0), uWcMode.w);
          float _wcSpecRim = pow(1.0 - _wcNdotV, 3.2);
          float _wcSpecMask = smoothstep(0.08, 0.32, _wcLuma);
          reflectedLight.directDiffuse += directionalLights[0].color * (_wcSpec * (uWcMode.z * 0.42) + _wcSpecRim * (uWcMode.z * 0.14)) * _wcSpecMask;
        #endif
      }`
    );

    shader.fragmentShader = frag;
  };
  mat.needsUpdate = true;
  return mat;
}

export function buildShaderPrewarmSignature(mat, isInstanced = false, receiveShadow = false) {
  if (!mat) return '';
  const rawCacheKey = typeof mat.customProgramCacheKey === 'function' ? mat.customProgramCacheKey() : '';
  const cacheKey = mat.isShaderMaterial ? `${rawCacheKey}:${mat.uuid}` : rawCacheKey;
  const side = mat.side ?? THREE.FrontSide;
  const blending = mat.blending ?? THREE.NormalBlending;
  return [
    mat.type || 'Material',
    cacheKey,
    mat.map ? 1 : 0,
    mat.emissiveMap ? 1 : 0,
    mat.alphaMap ? 1 : 0,
    mat.vertexColors ? 1 : 0,
    mat.transparent ? 1 : 0,
    mat.flatShading ? 1 : 0,
    mat.fog === false ? 0 : 1,
    side,
    blending,
    isInstanced ? 1 : 0,
    receiveShadow ? 1 : 0,
  ].join('|');
}

/**
 * 为硬角与曲面网格计算闭合平滑外扩法线（重合顶点法线求和归一化，避免反面挤出墨线在棱角处裂口）
 * weight 编码进向量长度，单属性实现逐部件可变线宽。
 */
export function computeClosedOutlineNormals(posArr, normArr, weight = 1.0) {
  const count = Math.floor((posArr?.length || 0) / 3);
  const out = new Float32Array(count * 3);
  if (count === 0) return out;
  const w = Number.isFinite(weight) ? weight : 1.0;
  // 使用整数数值键（零字符串分配，V8 提速 10×），范围支持 [-65, +65] 世界坐标 2mm 精度
  const sums = new Map();
  const keys = new Float64Array(count);

  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    const qx = Math.round(posArr[i3] * 500) + 32768;
    const qy = Math.round(posArr[i3 + 1] * 500) + 32768;
    const qz = Math.round(posArr[i3 + 2] * 500) + 32768;
    const key = qx + qy * 65536 + qz * 4294967296;
    keys[i] = key;
    const nx = normArr[i3];
    const ny = normArr[i3 + 1];
    const nz = normArr[i3 + 2];
    let entry = sums.get(key);
    if (!entry) {
      entry = { x: nx, y: ny, z: nz, dirs: [nx, ny, nz] };
      sums.set(key, entry);
    } else {
      // 同一点处对共面三角形的重复法线去重，确保三角化盒体棱角三面等权平均、外扩无偏斜裂口
      const dirs = entry.dirs;
      let dup = false;
      for (let k = 0; k < dirs.length; k += 3) {
        if (dirs[k] * nx + dirs[k + 1] * ny + dirs[k + 2] * nz > 0.995) {
          dup = true;
          break;
        }
      }
      if (!dup) {
        dirs.push(nx, ny, nz);
        entry.x += nx;
        entry.y += ny;
        entry.z += nz;
      }
    }
  }

  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    const entry = sums.get(keys[i]);
    const len = Math.hypot(entry.x, entry.y, entry.z);
    if (len > 1e-6) {
      const inv = w / len;
      out[i3] = entry.x * inv;
      out[i3 + 1] = entry.y * inv;
      out[i3 + 2] = entry.z * inv;
    } else {
      out[i3] = normArr[i3] * w;
      out[i3 + 1] = normArr[i3 + 1] * w;
      out[i3 + 2] = normArr[i3 + 2] * w;
    }
  }
  return out;
}

const _MM_INK_DAY_COL = new THREE.Color('#241a38');
const _MM_INK_SUNSET_COL = new THREE.Color('#341936');
const _MM_INK_NIGHT_COL = new THREE.Color('#0c132a');
const _MM_INK_TMP_COL = new THREE.Color();
let _MM_SHARED_INK_MAT = null;

/**
 * 全局共享反面挤出几何墨线材质（单例 1 个 WebGL Program，支持距镜头自适应线宽与昼夜墨色联动）
 */
export function getSharedInkOutlineMaterial() {
  if (_MM_SHARED_INK_MAT) return _MM_SHARED_INK_MAT;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uInkColor: { value: _MM_INK_DAY_COL.clone() },
      uOutlineWidth: { value: 0.0108 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aOutlineNormal;
      uniform float uOutlineWidth;
      void main() {
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        float dist = max(1.0, -mvPos.z);
        // 近景细腻如针管笔、总览清脆闭合的自适应笔触线宽
        float w = clamp(uOutlineWidth * (0.52 + dist * 0.030), uOutlineWidth * 0.42, uOutlineWidth * 1.95);
        vec3 extruded = position + aOutlineNormal * w;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(extruded, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uInkColor;
      void main() {
        gl_FragColor = vec4(uInkColor, 1.0);
      }
    `,
    side: THREE.BackSide,
    depthWrite: true,
    depthTest: true,
    transparent: false,
    toneMapped: false,
  });
  mat.userData = { shared: true, isInkOutlineMat: true };
  _MM_SHARED_INK_MAT = mat;
  return _MM_SHARED_INK_MAT;
}

export function setInkOutlineUniforms(opts = {}) {
  const mat = getSharedInkOutlineMaterial();
  if (typeof opts.enabled === 'boolean') {
    mat.visible = opts.enabled;
  }
  if (Number.isFinite(opts.width) && opts.width > 0) {
    mat.uniforms.uOutlineWidth.value = opts.width;
  }
  if (opts.color) {
    mat.uniforms.uInkColor.value.set(opts.color);
  } else if (Number.isFinite(opts.nightAmt) || Number.isFinite(opts.sunsetAmt)) {
    const night = Math.max(0, Math.min(1, Number(opts.nightAmt) || 0));
    const sunset = Math.max(0, Math.min(1, Number(opts.sunsetAmt) || 0));
    _MM_INK_TMP_COL.copy(_MM_INK_DAY_COL).lerp(_MM_INK_SUNSET_COL, sunset).lerp(_MM_INK_NIGHT_COL, night);
    mat.uniforms.uInkColor.value.copy(_MM_INK_TMP_COL);
  }
  return mat;
}

/**
 * 为任意静态/动态网格构建轻量反面挤出闭合墨线子网格（共享单例材质，不投射阴影、不参与射线拾取）
 */
export function createInvertedHullOutlineMesh(sourceGeo, weight = 1.0) {
  if (!sourceGeo?.attributes?.position) return null;
  const g = sourceGeo.index ? sourceGeo.toNonIndexed() : sourceGeo.clone();
  if (!g.attributes.normal) g.computeVertexNormals();
  const posArr = g.attributes.position.array;
  const normArr = g.attributes.normal.array;
  const outNormals = computeClosedOutlineNormals(posArr, normArr, weight);

  const outlineGeo = new THREE.BufferGeometry();
  outlineGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(posArr), 3));
  outlineGeo.setAttribute('aOutlineNormal', new THREE.BufferAttribute(outNormals, 3));
  outlineGeo.computeBoundingSphere();
  g.dispose();

  const mesh = new THREE.Mesh(outlineGeo, getSharedInkOutlineMaterial());
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.raycast = () => {};
  mesh.userData = { isInkOutline: true };
  return mesh;
}

/**
 * 柔和边缘与轴向渐隐体积光锥材质（永不投射阴影、无硬切面）
 */
export function createVolumetricBeamMaterial(colorHex, initialOpacity = 0.03) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: initialOpacity },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        float axial = smoothstep(0.0, 0.88, vUv.y) * smoothstep(1.0, 0.88, vUv.y);
        float fresnelEdge = pow(abs(dot(normalize(vNormalView), normalize(vViewDir))), 2.15);
        float alpha = clamp(uOpacity * axial * fresnelEdge, 0.0, 1.0);
        vec3 coreTint = mix(uColor, vec3(1.0, 0.96, 0.84), smoothstep(0.55, 0.96, vUv.y) * 0.45);
        gl_FragColor = vec4(coreTint, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

const _MM_TINT_NEUTRAL_HEX = '#e0e0e0';
const _MM_TINT_COMPENSATE = 1 / Math.pow(224 / 255, 2.2);

function _mmCreateTintedColor(hex) {
  return new THREE.Color(hex).multiplyScalar(_MM_TINT_COMPENSATE);
}

const _MM_STATIC_TINT_TEX_CACHE = new Map();

export function _getStaticTintTexMat(sampleMat) {
  const mapKey = sampleMat?.userData?.tintMapKey || sampleMat?.map?.uuid || 'tex';
  const prof = sampleMat?.userData?.wcToneProfile || 'default';
  const vib = sampleMat?.userData?.wcVibrant ? 1 : 0;
  const grass = sampleMat?.userData?.wcGrassMode ? 1 : 0;
  const sheen = Math.round((sampleMat?.userData?.wcSheen || 0) * 100);
  const side = sampleMat?.side ?? THREE.FrontSide;
  const cacheKey = `${mapKey}|${prof}|${vib}|${grass}|${sheen}|${side}`;
  let mat = _MM_STATIC_TINT_TEX_CACHE.get(cacheKey);
  if (!mat) {
    mat = new THREE.MeshLambertMaterial({
      color: '#ffffff',
      map: sampleMat.map,
      vertexColors: true,
      side,
    });
    if (sampleMat?.userData?.wcToonApplied) {
      applyWatercolorToon(mat, {
        grassMode: Boolean(grass),
        vibrant: Boolean(vib),
        sheen: (sampleMat.userData.wcSheen || 0),
        gloss: 24.0,
        toneProfile: prof,
      });
    }
    mat.userData = { ...(mat.userData || {}), tintMapKey: mapKey };
    _MM_STATIC_TINT_TEX_CACHE.set(cacheKey, mat);
  }
  return mat;
}

const _MM_STATIC_FLAT_CACHE = new Map();

export function _getStaticFlatMat(toneProfile = 'default', vibrant = false, side = THREE.FrontSide) {
  const prof = WC_TONE_PROFILES[toneProfile] ? toneProfile : 'default';
  const vib = vibrant ? 1 : 0;
  const cacheKey = `${prof}|${vib}|${side}`;
  let mat = _MM_STATIC_FLAT_CACHE.get(cacheKey);
  if (!mat) {
    mat = applyWatercolorToon(
      new THREE.MeshLambertMaterial({ vertexColors: true, side }),
      { toneProfile: prof, vibrant: Boolean(vibrant) }
    );
    _MM_STATIC_FLAT_CACHE.set(cacheKey, mat);
  }
  return mat;
}

const _MM_SEASON_GRASS_MATS = ['grass1', 'grass2', 'grass3'];
const _MM_SEASON_FOLIAGE_MATS = ['pine', 'shrub', 'seaMoss', 'meadowFern', 'treeVertexCol'];

/**
 * 零重建/零增 Draw Call 四季调色板染色：
 * 仅对静态合批共享草地/植被材质与单体共享草木材质乘上当前季节色温，保持建筑/木构/石材本色。
 */
export function applySeasonMaterialTints(assets, grassTint, foliageTint) {
  if (!grassTint || !foliageTint) return;
  for (const mat of _MM_STATIC_TINT_TEX_CACHE.values()) {
    if (mat?.userData?.wcGrassMode && mat.color) {
      mat.color.copy(grassTint);
    }
  }
  for (const mat of _MM_STATIC_FLAT_CACHE.values()) {
    if (mat?.userData?.wcToneProfile === 'foliage' && mat.color) {
      mat.color.copy(foliageTint);
    }
  }
  const mats = assets?.mats;
  if (!mats) return;
  for (const key of _MM_SEASON_GRASS_MATS) {
    const m = mats[key];
    if (m && m.color) {
      if (!m.userData._seasonBaseColor) m.userData._seasonBaseColor = m.color.clone();
      m.color.copy(m.userData._seasonBaseColor).multiply(grassTint);
    }
  }
  for (const key of _MM_SEASON_FOLIAGE_MATS) {
    const m = mats[key];
    if (m && m.color) {
      if (!m.userData._seasonBaseColor) m.userData._seasonBaseColor = m.color.clone();
      m.color.copy(m.userData._seasonBaseColor).multiply(foliageTint);
    }
  }
}

/**
 * 共享材质库与动态引用管理器
 */
export class SceneAssets {
  constructor() {
    this.mats = {};
    this.geos = {};
    this.emissiveWindows = []; // 夜晚自动点亮的窗户/灯箱
    this.emissiveLanterns = []; // 暖红/橙灯笼与桥灯
    this.createSharedMaterials();
  }

  mat(key, factory) {
    if (!this.mats[key] && typeof factory === 'function') {
      const m = factory();
      if (m && m.isMeshLambertMaterial && !m.transparent && key !== 'tunnelDark' && key !== 'tunnelLiner') {
        const isRoof = key.startsWith('roof_');
        const isAccent =
          key === 'vermilion' ||
          key === 'yellowSign' ||
          key === 'redAlert' ||
          key === 'onsenNorenMat' ||
          key === 'catOrange' ||
          key === 'treeVertexCol' ||
          key === 'meadowFlowerPink' ||
          key === 'meadowFlowerGold' ||
          key === 'meadowFlowerSky' ||
          key === 'meadowFlowerCream' ||
          isRoof;
        applyWatercolorToon(m, {
          grassMode: key === 'grass1' || key === 'grass2' || key === 'grass3',
          vibrant: isAccent,
          sheen: isRoof ? 0.28 : 0,
          gloss: 24.0,
          toneProfile: resolveMaterialToneProfile(key),
        });
      }
      this.mats[key] = m;
    }
    return this.mats[key];
  }

  geo(key, factory) {
    if (!this.geos[key]) {
      const g = factory();
      if (!g.userData) g.userData = {};
      g.userData.shared = true;
      this.geos[key] = g;
    }
    return this.geos[key];
  }

  createSharedMaterials() {
    // 1. 程序化绘本纹理集合（同纹族共享中性底纹 + 线性色值着色，便于静态跨色合批大幅压缩 Draw Call）
    const texOpts = { bump: false };
    const sharedGrassTex = createGroundTextures(_MM_TINT_NEUTRAL_HEX, 'grass', texOpts);
    const sandTex = createGroundTextures('#f7e8c4', 'sand', texOpts);
    const ballastTex = createGroundTextures('#88827a', 'ballast', texOpts);

    const sharedCliffTex = createStoneMasonryTextures(_MM_TINT_NEUTRAL_HEX, 'cliffStone', texOpts);
    const sharedCobbleTex = createStoneMasonryTextures(_MM_TINT_NEUTRAL_HEX, 'cobble', texOpts);
    const brickTex = createStoneMasonryTextures('#bf5b48', 'brick', texOpts);

    const sharedWood6HTex = createWoodPlankTextures(_MM_TINT_NEUTRAL_HEX, 6, false, texOpts);
    const woodLightTex = createWoodPlankTextures('#dab186', 6, true, texOpts);
    const sleeperTex = createWoodPlankTextures('#644632', 4, false, texOpts);
    const trunkTex = createWoodPlankTextures('#745240', 8, true, texOpts);

    const sharedPlasterTex = createPlasterTextures(_MM_TINT_NEUTRAL_HEX, texOpts);
    this._sharedRoofMap = createRoofTileTextures(_MM_TINT_NEUTRAL_HEX, texOpts).map;
    const winTex = createWindowGridTextures();
    const vendTex = createVendingTexture();

    const makeTintedLambert = (map, hex, tintMapKey) => {
      const m = new THREE.MeshLambertMaterial({ map, color: _mmCreateTintedColor(hex) });
      m.userData = { ...(m.userData || {}), tintMapKey };
      return m;
    };

    // 地形与自然材质（纸艺哑光底，让建筑与绿意主色更突出）
    this.mat('grass1', () => makeTintedLambert(sharedGrassTex.map, '#92c46e', 'grass'));
    this.mat('grass2', () => makeTintedLambert(sharedGrassTex.map, '#80b563', 'grass'));
    this.mat('grass3', () => makeTintedLambert(sharedGrassTex.map, '#a6d280', 'grass'));
    this.mat('sand', () => new THREE.MeshLambertMaterial({ map: sandTex.map }));
    this.mat('stone', () => makeTintedLambert(sharedCliffTex.map, '#d4c7b4', 'cliff'));
    this.mat('stoneDark', () => makeTintedLambert(sharedCliffTex.map, '#b3a596', 'cliff'));
    this.mat('foam', () => new THREE.MeshLambertMaterial({ color: '#f2fafc', transparent: true, opacity: 0.78 }));
    this.mat('seaRock', () => new THREE.MeshLambertMaterial({ color: '#7e8e94' }));
    this.mat('seaRockDark', () => new THREE.MeshLambertMaterial({ color: '#617178' }));
    this.mat('seaMoss', () => new THREE.MeshLambertMaterial({ color: '#6ca360' }));
    this.mat('tetrapodConcrete', () => new THREE.MeshLambertMaterial({ color: '#cbc8c0' }));
    this.mat('tetrapodConcreteDark', () => new THREE.MeshLambertMaterial({ color: '#b4b2aa' }));
    this.mat('contactShadow', () => new THREE.MeshBasicMaterial({
      map: createContactShadowTexture(),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }));

    // 铁轨、道床、隧道、桥木材质（全量轻量 Lambert + 水彩高光，零 PBR/PMREM 采样开销）
    this.mat('ballast', () => new THREE.MeshLambertMaterial({ map: ballastTex.map }));
    this.mat('sleeper', () => new THREE.MeshLambertMaterial({ map: sleeperTex.map }));
    this.mat('steel', () => applyWatercolorToon(new THREE.MeshLambertMaterial({ color: '#c4cdd6' }), {
      toneProfile: 'stone',
      sheen: 0.48,
      gloss: 36.0,
    }));
    this.mat('woodDark', () => makeTintedLambert(sharedWood6HTex.map, '#6e4831', 'wood6h'));
    this.mat('woodWarm', () => makeTintedLambert(sharedWood6HTex.map, '#a67048', 'wood6h'));
    this.mat('woodLight', () => new THREE.MeshLambertMaterial({ map: woodLightTex.map }));
    this.mat('brick', () => new THREE.MeshLambertMaterial({ map: brickTex.map }));
    this.mat('catenaryPole', () => new THREE.MeshLambertMaterial({ color: '#5f6b75' }));
    this.mat('catenaryWire', () => new THREE.MeshLambertMaterial({ color: '#3d434a' }));
    this.mat('tunnelDark', () => new THREE.MeshLambertMaterial({ color: '#241c18' }));
    this.mat('tunnelLiner', () => new THREE.MeshLambertMaterial({ color: '#422d26' }));
    this.mat('tunnelLamp', () => new THREE.MeshLambertMaterial({ color: '#ffe5a8', emissive: '#ffbe55', emissiveIntensity: 1.85 }));

    // 道路与红桥
    this.mat('roadStone', () => makeTintedLambert(sharedCobbleTex.map, '#dfd9cd', 'cobble'));
    this.mat('roadTrim', () => makeTintedLambert(sharedCobbleTex.map, '#bdb5a7', 'cobble'));
    this.mat('vermilion', () => new THREE.MeshLambertMaterial({ color: '#e64f3e' }));
    this.mat('yellowSign', () => new THREE.MeshLambertMaterial({ color: '#f7c93e' }));
    this.mat('redAlert', () => new THREE.MeshLambertMaterial({ color: '#ea4338' }));

    // 建筑通用材质与专用装饰贴图（仅铜/水面/窗贴图保留 Standard+IBL）
    this.mat('wallCream', () => makeTintedLambert(sharedPlasterTex.map, '#fbf5e8', 'plaster'));
    this.mat('wallPlaster', () => makeTintedLambert(sharedPlasterTex.map, '#f7efe0', 'plaster'));
    this.mat('white', () => makeTintedLambert(sharedPlasterTex.map, '#f6f0e4', 'plaster'));
    this.mat('charcoal', () => new THREE.MeshLambertMaterial({ color: '#3c3430' }));
    this.mat('roof_charcoal', () => makeTintedLambert(this._sharedRoofMap, '#414c5c', 'roof'));
    this.mat('copper', () => applyWatercolorToon(new THREE.MeshLambertMaterial({ color: '#9c7846' }), {
      toneProfile: 'wood',
      sheen: 0.42,
      gloss: 32.0,
    }));
    this.mat('paperWhite', () => new THREE.MeshLambertMaterial({ color: '#faf6ed', side: THREE.DoubleSide }));
    this.mat('onsenWater', () => applyWatercolorToon(new THREE.MeshLambertMaterial({ color: '#75ccd6' }), {
      toneProfile: 'default',
      sheen: 0.45,
      gloss: 40.0,
    }));
    this.mat('catOrange', () => new THREE.MeshLambertMaterial({ color: '#f29b42' }));
    this.mat('harborBlue', () => new THREE.MeshLambertMaterial({ color: '#4d7ea8' }));
    this.mat('harborCream', () => new THREE.MeshLambertMaterial({ color: '#f5f1e6' }));
    this.mat('harborFish', () => new THREE.MeshLambertMaterial({ color: '#b4c6d4' }));
    this.mat('harborBasket', () => new THREE.MeshLambertMaterial({ color: '#c9a36a' }));

    this.mat('stationSignMat', () => new THREE.MeshLambertMaterial({ map: createStationSignTexture() }));
    this.mat('onsenNorenMat', () => new THREE.MeshLambertMaterial({ map: createOnsenNorenTexture('#e24c3b'), side: THREE.DoubleSide }));

    // 植物色（明快点缀色 + 草坡零星野花高饱和点缀）
    this.mat('trunk', () => new THREE.MeshLambertMaterial({ map: trunkTex.map }));
    this.mat('sakura1', () => new THREE.MeshLambertMaterial({ color: '#ff9fc0' }));
    this.mat('sakura2', () => new THREE.MeshLambertMaterial({ color: '#f584ae' }));
    this.mat('maple1', () => new THREE.MeshLambertMaterial({ color: '#f26538' }));
    this.mat('maple2', () => new THREE.MeshLambertMaterial({ color: '#ffa33d' }));
    this.mat('pine', () => new THREE.MeshLambertMaterial({ color: '#3e8558' }));
    this.mat('shrub', () => new THREE.MeshLambertMaterial({ color: '#64ad54' }));
    this.mat('meadowFlowerPink', () => new THREE.MeshLambertMaterial({ color: '#ff8ab4' }));
    this.mat('meadowFlowerGold', () => new THREE.MeshLambertMaterial({ color: '#f2d36b' }));
    this.mat('meadowFlowerSky', () => new THREE.MeshLambertMaterial({ color: '#78bdf5' }));
    this.mat('meadowFlowerCream', () => new THREE.MeshLambertMaterial({ color: '#f4efe0' }));
    this.mat('meadowFern', () => new THREE.MeshLambertMaterial({ color: '#5c9a63' }));
    this.mat('treeVertexCol', () => new THREE.MeshLambertMaterial({ vertexColors: true }));
    this.mat('satVertexCol', () => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    this.mat('edgeAo', () => new THREE.MeshBasicMaterial({
      map: createEdgeAoTexture(),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }));

    // 发光材质（支持木格栅透暖光与昼夜强弱调节，采用轻量 Lambert 免 PBR 开销）
    const winMat = new THREE.MeshLambertMaterial({
      map: winTex.map,
      emissive: '#ffce6e',
      emissiveMap: winTex.emissiveMap,
      emissiveIntensity: 0.16,
    });
    this.mats['windowWarm'] = winMat;
    this.emissiveWindows.push(winMat);

    const lanternMat = new THREE.MeshLambertMaterial({
      color: '#ff9c5e',
      emissive: '#ff7b3b',
      emissiveIntensity: 0.55,
    });
    this.mats['lanternWarm'] = lanternMat;
    this.emissiveLanterns.push(lanternMat);

    const lampMat = new THREE.MeshLambertMaterial({
      color: '#fff1c4',
      emissive: '#ffd573',
      emissiveIntensity: 0.65,
    });
    this.mats['lampWarm'] = lampMat;
    this.emissiveLanterns.push(lampMat);

    const vendMat = new THREE.MeshLambertMaterial({
      map: vendTex.map,
      emissive: '#ffffff',
      emissiveMap: vendTex.emissiveMap,
      emissiveIntensity: 0.42,
    });
    this.mats['vendingGlow'] = vendMat;
    this.emissiveWindows.push(vendMat);
  }

  getPaletteRoofMat(colorId) {
    const p = PALETTE_MAP[colorId] || PALETTE_MAP.slate;
    const roofHex = _MM_GHIBLI_ROOF_HEX[p.id] || p.hex;
    return this.mat(`roof_${p.id}`, () => {
      const m = new THREE.MeshLambertMaterial({
        map: this._sharedRoofMap,
        color: _mmCreateTintedColor(roofHex),
      });
      m.userData = { ...(m.userData || {}), tintMapKey: 'roof' };
      return m;
    });
  }

  setNightGlow(nightAmount) {
    // nightAmount: 0 (白天), 0.55 (黄昏), 1.0 (夜晚)
    for (const m of this.emissiveWindows) {
      m.emissiveIntensity = 0.12 + nightAmount * 1.45;
    }
    for (const m of this.emissiveLanterns) {
      m.emissiveIntensity = 0.45 + nightAmount * 1.65;
    }
  }
}

export function addCastShadow(obj) {
  obj.traverse(child => {
    if (child.isMesh) {
      if (child.userData?.noShadow) {
        child.castShadow = false;
        child.receiveShadow = false;
      } else if (child.userData?.noCastShadow) {
        child.castShadow = false;
        child.receiveShadow = true;
      } else {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    }
  });
  return obj;
}

export function addContactShadow(parent, assets, w, d, y = 0.008) {
  const geo = assets.geo('contact_ao_plane', () => {
    const g = new THREE.PlaneGeometry(1, 1);
    g.rotateX(-Math.PI / 2);
    return g;
  });
  const m = new THREE.Mesh(geo, assets.mat('contactShadow'));
  m.position.set(0, y, 0);
  m.scale.set(w, 1, d);
  m.userData.noShadow = true;
  m.raycast = () => {};
  parent.add(m);
  return m;
}

/**
 * 按材质与交互属性合并静态子网格（大幅削减 Draw Call，跳过带 noMerge 的动态组）
 */
export function mergeStaticGroupByMaterial(rootGroup, tileMeta = null) {
  rootGroup.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(rootGroup.matrixWorld).invert();
  const meshes = [];
  const protectedGeos = new Set();

  const walk = (obj, inNoMerge) => {
    const blocked = inNoMerge || Boolean(obj.userData?.noMerge);
    if (obj.isMesh && obj.geometry) {
      if (blocked) {
        protectedGeos.add(obj.geometry);
      } else if (!Array.isArray(obj.material)) {
        meshes.push(obj);
      }
    }
    if (obj.children) {
      for (const ch of obj.children) walk(ch, blocked);
    }
  };
  walk(rootGroup, false);

  const buckets = new Map();
  for (const m of meshes) {
    const it = m.userData?.interactType || '';
    const hs = m.userData?.harborStall ? '1' : '0';
    const fs = m.userData?.festivalStall ? '1' : '0';
    const noRay = m.raycast !== THREE.Mesh.prototype.raycast ? '1' : '0';
    const key = `${m.material.uuid}|${m.castShadow ? 1 : 0}|${m.receiveShadow ? 1 : 0}|${it}|${hs}|${fs}|${noRay}`;
    let arr = buckets.get(key);
    if (!arr) {
      arr = [];
      buckets.set(key, arr);
    }
    arr.push(m);
  }

  const relMat = new THREE.Matrix4();
  const toPruneParents = new Set();

  for (const groupMeshes of buckets.values()) {
    if (groupMeshes.length < 2) continue;

    const prepared = [];
    let totalVerts = 0;
    for (const m of groupMeshes) {
      const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      relMat.multiplyMatrices(invRoot, m.matrixWorld);
      g.applyMatrix4(relMat);
      if (!g.attributes.normal) g.computeVertexNormals();
      const count = g.attributes.position.count;
      if (count > 0) {
        prepared.push(g);
        totalVerts += count;
      } else {
        g.dispose();
      }
    }
    if (totalVerts === 0) continue;

    const posArr = new Float32Array(totalVerts * 3);
    const normArr = new Float32Array(totalVerts * 3);
    const uvArr = new Float32Array(totalVerts * 2);
    let vOff = 0;

    for (const g of prepared) {
      const pAttr = g.attributes.position;
      const nAttr = g.attributes.normal;
      const uAttr = g.attributes.uv;
      const count = pAttr.count;
      posArr.set(pAttr.array.subarray(0, count * 3), vOff * 3);
      normArr.set(nAttr.array.subarray(0, count * 3), vOff * 3);
      if (uAttr) {
        uvArr.set(uAttr.array.subarray(0, count * 2), vOff * 2);
      }
      vOff += count;
      g.dispose();
    }

    const mergedGeo = new THREE.BufferGeometry();
    mergedGeo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
    mergedGeo.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
    mergedGeo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
    mergedGeo.computeBoundingSphere();

    const sample = groupMeshes[0];
    const mergedMesh = new THREE.Mesh(mergedGeo, sample.material);
    mergedMesh.castShadow = sample.castShadow;
    mergedMesh.receiveShadow = sample.receiveShadow;
    if (sample.raycast !== THREE.Mesh.prototype.raycast) {
      mergedMesh.raycast = () => {};
    }
    const it = sample.userData?.interactType;
    const keepNoCast = Boolean(sample.userData?.noCastShadow);
    const keepNoShadow = Boolean(sample.userData?.noShadow);
    const keepHarborStall = Boolean(sample.userData?.harborStall);
    const keepFestivalStall = Boolean(sample.userData?.festivalStall);
    if (it || keepNoCast || keepNoShadow || keepHarborStall || keepFestivalStall) {
      const nextUd = {};
      if (it) {
        nextUd.interactType = it;
        if (tileMeta) {
          nextUd.gx = tileMeta.gx;
          nextUd.gz = tileMeta.gz;
        }
      }
      if (keepNoCast) nextUd.noCastShadow = true;
      if (keepNoShadow) nextUd.noShadow = true;
      if (keepHarborStall) nextUd.harborStall = true;
      if (keepFestivalStall) nextUd.festivalStall = true;
      mergedMesh.userData = nextUd;
    }
    rootGroup.add(mergedMesh);

    for (const m of groupMeshes) {
      if (m.parent) {
        if (m.parent !== rootGroup) toPruneParents.add(m.parent);
        m.parent.remove(m);
      }
      if (!protectedGeos.has(m.geometry) && !m.geometry.userData?.shared) {
        m.geometry.dispose();
      }
    }
  }

  for (const p of toPruneParents) {
    if (p.children.length === 0 && !p.userData?.noMerge && p.parent) {
      p.parent.remove(p);
    }
  }
  return rootGroup;
}

/**
 * 将同组多颜色静态子网格烘焙为单个带顶点色的高效 Mesh（大幅减少 Draw Call 与材质切换）
 */
export function _mbMergeToVertexColoredMesh(rootGroup, material, opts = {}) {
  const {
    preserveRelative = true,
    keepTag = false,
  } = opts;
  rootGroup.updateMatrixWorld(true);
  const invRoot = preserveRelative ? new THREE.Matrix4().copy(rootGroup.matrixWorld).invert() : null;
  const relMat = new THREE.Matrix4();
  const children = [];
  rootGroup.traverse(obj => {
    if (obj.isMesh && obj.geometry) children.push(obj);
  });
  if (children.length === 0) return null;

  const prepared = [];
  let totalVerts = 0;
  let firstTag = null;
  const _tmpColA = new THREE.Color();
  const _tmpColB = new THREE.Color();
  const _tmpColC = new THREE.Color();
  const _tmpOut = new THREE.Color();
  for (const m of children) {
    if (!firstTag && m.userData?.interactType) {
      firstTag = m.userData;
    }
    const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
    if (invRoot) {
      relMat.multiplyMatrices(invRoot, m.matrixWorld);
      g.applyMatrix4(relMat);
    } else {
      g.applyMatrix4(m.matrixWorld);
    }
    if (!g.attributes.normal) g.computeVertexNormals();
    const count = g.attributes.position?.count || 0;
    if (count > 0) {
      const col = m.userData?.bakeColor ? new THREE.Color(m.userData.bakeColor) : m.material?.color;
      prepared.push({
        g,
        count,
        r: col ? col.r : 1,
        gg: col ? col.g : 1,
        b: col ? col.b : 1,
        bakeAo: m.userData?.bakeAo || null,
      });
      totalVerts += count;
    } else {
      g.dispose();
    }
  }
  if (totalVerts === 0) return null;

  const posArr = new Float32Array(totalVerts * 3);
  const normArr = new Float32Array(totalVerts * 3);
  const colArr = new Float32Array(totalVerts * 3);
  let vOff = 0;
  for (const item of prepared) {
    const { g, count, r, gg, b, bakeAo } = item;
    const pSub = g.attributes.position.array;
    const nSub = g.attributes.normal.array;
    posArr.set(pSub.subarray(0, count * 3), vOff * 3);
    normArr.set(nSub.subarray(0, count * 3), vOff * 3);
    if (bakeAo) {
      _tmpColA.set(bakeAo.shadowHex);
      _tmpColB.setRGB(r, gg, b);
      _tmpColC.set(bakeAo.highlightHex);
      const minY = (bakeAo.centerY ?? 0.5) - (bakeAo.spanY ?? 0.4) * 0.5;
      const invSpanY = 1 / Math.max(0.001, bakeAo.spanY ?? 0.4);
      const cx = bakeAo.centerX ?? 0;
      const cz = bakeAo.centerZ ?? 0;
      const invMaxR = 1 / Math.max(0.001, bakeAo.maxR ?? 0.34);
      const mode = bakeAo.mode || 'crown';
      for (let i = 0; i < count; i++) {
        const si = i * 3;
        const vx = pSub[si];
        const vy = pSub[si + 1];
        const vz = pSub[si + 2];
        const ny = nSub[si + 1];
        const hT = Math.max(0, Math.min(1, (vy - minY) * invSpanY));
        const rT = Math.max(0, Math.min(1, Math.hypot(vx - cx, vz - cz) * invMaxR));
        let ao;
        if (mode === 'trunk') {
          ao = Math.max(0.12, Math.min(1, 0.82 - hT * 0.58 + Math.max(0, ny) * 0.14));
        } else if (mode === 'pine') {
          ao = Math.max(0, Math.min(1, 0.16 + hT * 0.64 + rT * 0.20));
        } else {
          ao = Math.max(0, Math.min(1, 0.18 + hT * 0.58 + rT * 0.24));
        }
        computeBakedFoliageVertexColor(_tmpColB, _tmpColA, _tmpColC, ny, ao, _tmpOut);
        const idx = (vOff + i) * 3;
        colArr[idx] = _tmpOut.r;
        colArr[idx + 1] = _tmpOut.g;
        colArr[idx + 2] = _tmpOut.b;
      }
    } else {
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
  mergedGeo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
  mergedGeo.computeBoundingSphere();

  for (const m of children) {
    if (m.parent) m.parent.remove(m);
    if (m.geometry && !m.geometry.userData?.shared) m.geometry.dispose();
  }

  const mergedMesh = new THREE.Mesh(mergedGeo, material);
  if (keepTag && firstTag) {
    mergedMesh.userData = { ...firstTag };
  }
  rootGroup.add(mergedMesh);
  return mergedMesh;
}

export function disposeTileGroup(group) {
  if (!group) return;
  group.traverse(obj => {
    if (obj.isMesh && obj.geometry && !obj.geometry.userData?.shared) {
      obj.geometry.dispose();
    }
  });
}
