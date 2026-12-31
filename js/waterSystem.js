/**
 * 淡水彩风格化海面 + 交互式高度场涟漪系统
 * 借鉴 jeantimex/webgpu-water (MIT) 的乒乓高度场波动方程、法线重建与焦散压缩算法，
 * 以 Three.js WebGL GLSL 落地并融合手绘绘本海水配色、拍岸白沫、菲涅尔天光与碎金波纹。
 */

import * as THREE from 'three';
import {
  WATER_SIM_SIZE,
  SHORE_SDF_SIZE,
  worldToWaterUV,
  buildShoreDistanceField,
} from './waterMath.js';

const _WS_DROP_RADIUS = 0.028;
const _WS_DROP_STRENGTH = 0.22;
const _WS_MAX_DROPS_PER_PASS = 4;
const _WS_MAX_SUBSTEPS = 1;
const _WS_GPU_SIM_SIZE = 128;

const _WS_QUAD_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const _WS_SIM_HELPERS = /* glsl */ `
  vec4 _wsDecode(vec4 raw, float biasMode) {
    return mix(raw, raw * 2.0 - 1.0, biasMode);
  }
  vec4 _wsEncode(vec4 val, float biasMode) {
    return mix(val, clamp(val * 0.5 + 0.5, 0.0, 1.0), biasMode);
  }
`;

const _WS_CLEAR_FRAG = /* glsl */ `
  precision highp float;
  uniform float uBiasMode;
  void main() {
    float c = uBiasMode > 0.5 ? 0.5 : 0.0;
    gl_FragColor = vec4(c, c, c, c);
  }
`;

const _WS_DROP_FRAG = /* glsl */ `
  precision mediump float;
  uniform sampler2D tHeight;
  uniform sampler2D tShore;
  uniform int uDropCount;
  uniform vec4 uDrops[4];
  uniform float uBiasMode;
  varying vec2 vUv;

  ${_WS_SIM_HELPERS}

  void main() {
    vec4 info = _wsDecode(texture2D(tHeight, vUv), uBiasMode);
    float obstacle = texture2D(tShore, vUv).b;
    float mask = 1.0 - smoothstep(0.35, 0.65, obstacle);
    float deltaH = 0.0;
    for (int i = 0; i < 4; i++) {
      if (i >= uDropCount) break;
      vec4 dr = uDrops[i];
      float d = length(vUv - dr.xy) / max(0.002, dr.z);
      float drop = max(0.0, 1.0 - d);
      drop = 0.5 - cos(drop * 3.14159265) * 0.5;
      deltaH += drop * dr.w;
    }
    info.r = clamp(info.r - deltaH * mask, -0.55, 0.55);
    gl_FragColor = _wsEncode(info, uBiasMode);
  }
`;

const _WS_UPDATE_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D tHeight;
  uniform sampler2D tShore;
  uniform vec2 uDelta;
  uniform float uBiasMode;
  varying vec2 vUv;

  ${_WS_SIM_HELPERS}

  float _wsSampleH(vec2 uv, float hCenter) {
    vec2 cuv = clamp(uv, vec2(0.0), vec2(1.0));
    float h = _wsDecode(texture2D(tHeight, cuv), uBiasMode).r;
    float obs = texture2D(tShore, cuv).b;
    // 遇到岛屿堤岸或石碗边界按零斜率 Neumann 反射
    return mix(h, hCenter, step(0.5, obs));
  }

  void main() {
    vec4 info = _wsDecode(texture2D(tHeight, vUv), uBiasMode);
    float obs = texture2D(tShore, vUv).b;
    if (obs > 0.5) {
      gl_FragColor = _wsEncode(vec4(0.0), uBiasMode);
      return;
    }

    float hC = info.r;
    float avg = (
      _wsSampleH(vUv - vec2(uDelta.x, 0.0), hC) +
      _wsSampleH(vUv + vec2(uDelta.x, 0.0), hC) +
      _wsSampleH(vUv - vec2(0.0, uDelta.y), hC) +
      _wsSampleH(vUv + vec2(0.0, uDelta.y), hC)
    ) * 0.25;

    float vel = info.g + (avg - hC) * 1.92;
    vel *= 0.986;
    float nextH = clamp(hC + vel, -0.55, 0.55);
    vel = clamp(vel, -0.55, 0.55);

    gl_FragColor = _wsEncode(vec4(nextH, vel, info.b, info.a), uBiasMode);
  }
`;

const _WS_NORMAL_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D tHeight;
  uniform sampler2D tShore;
  uniform vec2 uDelta;
  uniform float uBiasMode;
  varying vec2 vUv;

  ${_WS_SIM_HELPERS}

  void main() {
    vec4 info = _wsDecode(texture2D(tHeight, vUv), uBiasMode);
    float obs = texture2D(tShore, vUv).b;
    if (obs > 0.5) {
      gl_FragColor = _wsEncode(vec4(0.0), uBiasMode);
      return;
    }

    float hL = _wsDecode(texture2D(tHeight, clamp(vUv - vec2(uDelta.x, 0.0), vec2(0.0), vec2(1.0))), uBiasMode).r;
    float hR = _wsDecode(texture2D(tHeight, clamp(vUv + vec2(uDelta.x, 0.0), vec2(0.0), vec2(1.0))), uBiasMode).r;
    float hD = _wsDecode(texture2D(tHeight, clamp(vUv - vec2(0.0, uDelta.y), vec2(0.0), vec2(1.0))), uBiasMode).r;
    float hU = _wsDecode(texture2D(tHeight, clamp(vUv + vec2(0.0, uDelta.y), vec2(0.0), vec2(1.0))), uBiasMode).r;

    float nx = clamp((hL - hR) * 3.8, -1.0, 1.0);
    float nz = clamp((hD - hU) * 3.8, -1.0, 1.0);
    gl_FragColor = _wsEncode(vec4(info.r, info.g, nx, nz), uBiasMode);
  }
`;

const _WS_WATER_FRAG_HELPERS = /* glsl */ `
  uniform float uWaterTime;
  uniform float uWaterRadius;
  uniform sampler2D tWaterHeight;
  uniform sampler2D tShoreSdf;
  uniform float uBiasMode;
  uniform float uNightAmt;
  uniform float uSunsetAmt;
  uniform float uWeatherRain;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uSkyMid;
  uniform vec3 uSkyBot;

  varying vec3 vWaterWorldPos;
  varying vec2 vWaterUv;

  float _wsHash(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.17);
    return fract(p.x * p.y);
  }

  float _wsNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(_wsHash(i), _wsHash(i + vec2(1.0, 0.0)), f.x),
      mix(_wsHash(i + vec2(0.0, 1.0)), _wsHash(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }

  float _wsCausticLayer(vec2 p, float t) {
    vec2 a = vec2(p.x * 1.45 + t * 0.24, p.y * 1.35 - t * 0.19);
    vec2 b = vec2(p.x * 1.15 - t * 0.17, p.y * 1.65 + t * 0.22);
    float w1 = abs(sin(a.x + sin(a.y * 1.3)) + cos(b.y + cos(b.x * 1.2))) * 0.5;
    return pow(clamp(1.0 - w1, 0.0, 1.0), 4.0);
  }
`;

export class InteractiveWaterSystem {
  constructor(renderer, radiusWater = 8.96) {
    this.renderer = renderer;
    this.radiusWater = radiusWater;
    this.supported = Boolean(renderer);
    this.biasMode = false;
    this._stepInterval = 1 / 30;
    this._simAccum = 0;
    this._pendingDrops = [];
    this._dropUniforms = [
      new THREE.Vector4(0.5, 0.5, _WS_DROP_RADIUS, 0),
      new THREE.Vector4(0.5, 0.5, _WS_DROP_RADIUS, 0),
      new THREE.Vector4(0.5, 0.5, _WS_DROP_RADIUS, 0),
      new THREE.Vector4(0.5, 0.5, _WS_DROP_RADIUS, 0),
    ];
    this._sunsetAmt = 0;
    this._rainAmt = 0;

    this._rtA = null;
    this._rtB = null;
    this._readRT = null;
    this._writeRT = null;
    this._shoreTex = null;
    this._quadScene = null;
    this._quadCam = null;
    this._quadMesh = null;
    this._quadGeo = null;
    this._clearMat = null;
    this._dropMat = null;
    this._updateMat = null;
    this._normalMat = null;
    this._attachedMats = new Set();

    const emptyTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
    emptyTex.needsUpdate = true;
    this._fallbackTex = emptyTex;

    const initShore = new Uint8Array(SHORE_SDF_SIZE * SHORE_SDF_SIZE * 4);
    for (let i = 0; i < initShore.length; i += 4) {
      initShore[i] = 255;
      initShore[i + 1] = 255;
      initShore[i + 2] = 0;
      initShore[i + 3] = 255;
    }
    this._shoreTex = new THREE.DataTexture(initShore, SHORE_SDF_SIZE, SHORE_SDF_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
    this._shoreTex.flipY = false;
    this._shoreTex.minFilter = THREE.LinearFilter;
    this._shoreTex.magFilter = THREE.LinearFilter;
    this._shoreTex.wrapS = THREE.ClampToEdgeWrapping;
    this._shoreTex.wrapT = THREE.ClampToEdgeWrapping;
    this._shoreTex.needsUpdate = true;

    this.uniforms = {
      uWaterTime: { value: 0 },
      uWaterRadius: { value: radiusWater },
      tWaterHeight: { value: this._fallbackTex },
      tShoreSdf: { value: this._shoreTex },
      uBiasMode: { value: 0 },
      uRippleAmp: { value: 0.24 },
      uUseVertexTex: { value: 0 },
      uSunDir: { value: new THREE.Vector3(-9.5, 14, 7.5).normalize() },
      uSunColor: { value: new THREE.Color('#fff5dc') },
      uSkyMid: { value: new THREE.Color('#a8e0ff') },
      uSkyBot: { value: new THREE.Color('#fff6f0') },
      uNightAmt: { value: 0 },
      uSunsetAmt: { value: 0 },
      uWeatherRain: { value: 0 },
    };

    if (renderer) {
      this._initGpuSimulation(renderer);
    }
  }

  _probeHalfFloatRT(renderer) {
    const caps = renderer.capabilities;
    const isWebGL2 = Boolean(caps?.isWebGL2);
    const hasExt = Boolean(
      renderer.extensions?.get?.('EXT_color_buffer_half_float') ||
      renderer.extensions?.get?.('EXT_color_buffer_float') ||
      renderer.extensions?.get?.('OES_texture_half_float')
    );
    if (!isWebGL2 && !hasExt) return false;

    const testRT = new THREE.WebGLRenderTarget(16, 16, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: THREE.HalfFloatType,
      depthBuffer: false,
      stencilBuffer: false,
    });
    let complete = false;
    const prevTarget = renderer.getRenderTarget();
    try {
      renderer.setRenderTarget(testRT);
      const gl = renderer.getContext();
      complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    } catch {
      complete = false;
    } finally {
      renderer.setRenderTarget(prevTarget);
      testRT.dispose();
    }
    return complete;
  }

  _initGpuSimulation(renderer) {
    const canHalfFloat = this._probeHalfFloatRT(renderer);
    const texType = canHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType;
    this.biasMode = !canHalfFloat;
    this.uniforms.uBiasMode.value = this.biasMode ? 1.0 : 0.0;

    // 顶点着色器读取浮雕高度需显卡支持顶点纹理采样
    const gl = renderer.getContext();
    const maxVtxTex = gl ? gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS) : 0;
    this.uniforms.uUseVertexTex.value = maxVtxTex > 0 ? 1.0 : 0.0;

    const rtOpts = {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      format: THREE.RGBAFormat,
      type: texType,
      depthBuffer: false,
      stencilBuffer: false,
    };
    const simSize = Math.min(WATER_SIM_SIZE, _WS_GPU_SIM_SIZE);
    this._rtA = new THREE.WebGLRenderTarget(simSize, simSize, rtOpts);
    this._rtB = new THREE.WebGLRenderTarget(simSize, simSize, rtOpts);
    this._readRT = this._rtA;
    this._writeRT = this._rtB;
    this.uniforms.tWaterHeight.value = this._readRT.texture;

    this._quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this._quadScene = new THREE.Scene();
    this._quadGeo = new THREE.PlaneGeometry(2, 2);

    const delta = new THREE.Vector2(1 / simSize, 1 / simSize);
    this._clearMat = new THREE.ShaderMaterial({
      uniforms: { uBiasMode: { value: this.uniforms.uBiasMode.value } },
      vertexShader: _WS_QUAD_VERT,
      fragmentShader: _WS_CLEAR_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this._dropMat = new THREE.ShaderMaterial({
      uniforms: {
        tHeight: { value: null },
        tShore: { value: this._shoreTex },
        uDropCount: { value: 0 },
        uDrops: { value: this._dropUniforms },
        uBiasMode: { value: this.uniforms.uBiasMode.value },
      },
      vertexShader: _WS_QUAD_VERT,
      fragmentShader: _WS_DROP_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this._updateMat = new THREE.ShaderMaterial({
      uniforms: {
        tHeight: { value: null },
        tShore: { value: this._shoreTex },
        uDelta: { value: delta },
        uBiasMode: { value: this.uniforms.uBiasMode.value },
      },
      vertexShader: _WS_QUAD_VERT,
      fragmentShader: _WS_UPDATE_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this._normalMat = new THREE.ShaderMaterial({
      uniforms: {
        tHeight: { value: null },
        tShore: { value: this._shoreTex },
        uDelta: { value: delta },
        uBiasMode: { value: this.uniforms.uBiasMode.value },
      },
      vertexShader: _WS_QUAD_VERT,
      fragmentShader: _WS_NORMAL_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });

    this._quadMesh = new THREE.Mesh(this._quadGeo, this._clearMat);
    this._quadMesh.frustumCulled = false;
    this._quadScene.add(this._quadMesh);

    this._runOffscreen(() => {
      this._renderPass(this._clearMat, this._rtA);
      this._renderPass(this._clearMat, this._rtB);
    });
  }

  _runOffscreen(fn) {
    const r = this.renderer;
    if (!r) return;
    const prevTarget = r.getRenderTarget();
    const prevAutoClear = r.autoClear;
    const prevShadowEnabled = r.shadowMap.enabled;
    const prevShadowAuto = r.shadowMap.autoUpdate;
    const prevShadowNeeds = r.shadowMap.needsUpdate;
    try {
      r.shadowMap.enabled = false;
      r.shadowMap.autoUpdate = false;
      r.autoClear = false;
      fn();
    } finally {
      r.setRenderTarget(prevTarget);
      r.autoClear = prevAutoClear;
      r.shadowMap.enabled = prevShadowEnabled;
      r.shadowMap.autoUpdate = prevShadowAuto;
      r.shadowMap.needsUpdate = prevShadowNeeds;
    }
  }

  _renderPass(mat, target) {
    this._quadMesh.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this._quadScene, this._quadCam);
  }

  _swapBuffers() {
    const tmp = this._readRT;
    this._readRT = this._writeRT;
    this._writeRT = tmp;
  }

  attachToMaterial(waterMat) {
    if (!waterMat || this._attachedMats.has(waterMat)) return;
    this._attachedMats.add(waterMat);
    waterMat.transparent = true;
    waterMat.depthWrite = false;
    if (waterMat.isMeshStandardMaterial) {
      waterMat.roughness = 0.14;
      waterMat.metalness = 0.08;
    }
    waterMat.customProgramCacheKey = () => 'shiooto-interactive-water-v6';

    const uniforms = this.uniforms;
    waterMat.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, uniforms);

      shader.vertexShader =
        `uniform float uWaterTime;\nuniform float uWaterRadius;\nuniform sampler2D tWaterHeight;\nuniform float uBiasMode;\nuniform float uRippleAmp;\nuniform float uUseVertexTex;\nvarying vec3 vWaterWorldPos;\nvarying vec2 vWaterUv;\n` +
        shader.vertexShader;

      shader.vertexShader = shader.vertexShader.replace(
        '#include <beginnormal_vertex>',
        `float _wArgX = position.x * 1.05 + uWaterTime * 1.55;
        float _wArgZ = position.z * 1.22 + uWaterTime * 1.25;
        vec3 objectNormal = normalize(vec3(-0.015 * cos(_wArgX), 1.0, 0.014 * sin(_wArgZ)));`
      );

      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `vec3 transformed = vec3(position);
        vWaterUv = clamp(position.xz / (2.0 * uWaterRadius) + 0.5, 0.0, 1.0);
        float _wsVertexH = 0.0;
        if (uUseVertexTex > 0.5) {
          float _wsRawH = texture2D(tWaterHeight, vWaterUv).r;
          _wsVertexH = mix(_wsRawH, _wsRawH * 2.0 - 1.0, uBiasMode);
        }
        transformed.y += sin(_wArgX) * 0.013 + cos(_wArgZ) * 0.010 + _wsVertexH * uRippleAmp;
        vWaterWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

      shader.fragmentShader = _WS_WATER_FRAG_HELPERS + '\n' + shader.fragmentShader;

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec4 _wsShore = texture2D(tShoreSdf, vWaterUv);
        vec4 _wsSimRaw = texture2D(tWaterHeight, vWaterUv);
        vec4 _wsSim = mix(_wsSimRaw, _wsSimRaw * 2.0 - 1.0, uBiasMode);
        float _wsH = _wsSim.r;
        float _wsNx = _wsSim.b;
        float _wsNz = _wsSim.a;

        // 结合高度场梯度（近岸平滑衰减防方格畸变）、三向非正交轻柔慢波构建世界法线
        float _wsW1 = vWaterWorldPos.x * 0.92 + vWaterWorldPos.z * 0.34 + uWaterTime * 1.15;
        float _wsW2 = -vWaterWorldPos.x * 0.48 + vWaterWorldPos.z * 1.18 - uWaterTime * 0.95;
        float _wsW3 = vWaterWorldPos.x * 1.55 - vWaterWorldPos.z * 1.38 + uWaterTime * 1.45;
        float _wsSwellAmp = mix(1.0, 0.58, uNightAmt);
        float _wsSwellX = (-0.015 * cos(_wsW1) + 0.010 * cos(_wsW2) - 0.008 * cos(_wsW3)) * _wsSwellAmp;
        float _wsSwellZ = (-0.006 * cos(_wsW1) - 0.014 * cos(_wsW2) + 0.008 * cos(_wsW3)) * _wsSwellAmp;
        float _wsSimFade = smoothstep(0.04, 0.19, _wsShore.r) * smoothstep(0.03, 0.12, _wsShore.g);
        float _wsNScale = mix(0.24, 0.13, uNightAmt) * _wsSimFade;
        vec3 _wsWorldN = normalize(vec3(_wsNx * _wsNScale + _wsSwellX, 1.0, _wsNz * _wsNScale + _wsSwellZ));

        // 1. 清透琉璃海面色彩（透出下方阳光浅滩沙地与水下焦散，撤除乳灰浑浊层）
        float _wsDepth = _wsShore.a;
        float _wsPatchW = _wsNoise(vWaterWorldPos.xz * 0.62 + vec2(uWaterTime * 0.08, -uWaterTime * 0.06)) - 0.5;
        float _wsPatchStep = smoothstep(-0.04, 0.14, _wsPatchW);
        vec3 _wsColShallow = vec3(0.34, 0.86, 0.94);
        vec3 _wsColMid = vec3(0.14, 0.64, 0.86);
        vec3 _wsColDeep = vec3(0.09, 0.45, 0.74);
        vec3 _wsSeaPatch = mix(_wsColMid, _wsColShallow, _wsPatchStep * 0.42);
        float _wsDeepBand = smoothstep(0.28, 0.80, _wsDepth + _wsPatchW * 0.12);
        float _wsShallowBand = 1.0 - smoothstep(0.04, 0.32, _wsShore.r + _wsPatchW * 0.07);
        vec3 _wsWaterBase = mix(_wsSeaPatch, _wsColDeep, _wsDeepBand * 0.54);
        _wsWaterBase = mix(_wsWaterBase, _wsColShallow, _wsShallowBand * 0.75);
        diffuseColor.rgb = mix(diffuseColor.rgb * _wsWaterBase * 1.12, _wsWaterBase * 1.06, mix(0.74, 0.46, uNightAmt));

        // 2. 轻盈手绘白色波弧丝带 + 水面微折射高光
        float _wsWarp = _wsNoise(vWaterWorldPos.xz * 0.96 + vec2(uWaterTime * 0.14, -uWaterTime * 0.11));
        vec2 _wsSwirlP = vWaterWorldPos.xz * 1.48 + vec2(_wsWarp * 1.45 + _wsNx * 0.35 + uWaterTime * 0.12, -_wsWarp * 1.35 + _wsNz * 0.35 - uWaterTime * 0.09);
        float _wsSwirlField = _wsNoise(_wsSwirlP) - 0.5;
        float _wsBreakMask = smoothstep(0.32, 0.64, _wsNoise(vWaterWorldPos.xz * 0.72 + vec2(-uWaterTime * 0.05, uWaterTime * 0.07) + vec2(5.2, -3.1)));
        float _wsSwirlRibbon = smoothstep(0.026, 0.010, abs(_wsSwirlField)) * _wsBreakMask * smoothstep(0.06, 0.24, _wsShore.r) * smoothstep(0.04, 0.15, _wsShore.g);
        float _wsWeatherFade = mix(1.0, 0.45, clamp(uWeatherRain, 0.0, 1.0));
        vec3 _wsSwirlCol = mix(vec3(0.96, 1.0, 1.0), vec3(1.0, 0.89, 0.78), uSunsetAmt * 0.82);
        _wsSwirlCol = mix(_wsSwirlCol, vec3(0.45, 0.62, 0.86), uNightAmt * 0.85);
        diffuseColor.rgb = mix(diffuseColor.rgb, _wsSwirlCol, _wsSwirlRibbon * mix(0.50, 0.12, uNightAmt) * _wsWeatherFade);

        vec2 _wsCausticUv = vWaterWorldPos.xz * 0.92 + _wsWorldN.xz * 0.55;
        float _wsCaustic = _wsCausticLayer(_wsCausticUv, uWaterTime);
        float _wsShallowMask = (1.0 - smoothstep(0.12, 0.72, _wsShore.r)) * smoothstep(0.02, 0.08, _wsShore.r);
        vec3 _wsCausticTint = mix(vec3(0.95, 1.0, 0.98), vec3(1.0, 0.84, 0.66), uSunsetAmt);
        _wsCausticTint = mix(_wsCausticTint, vec3(0.45, 0.65, 0.92), uNightAmt);
        diffuseColor.rgb += _wsCausticTint * _wsCaustic * _wsShallowMask * mix(0.14, 0.01, uNightAmt) * _wsWeatherFade;

        // 3. 海岸呼吸白沫 & 真实玻璃透明深度曲线（近岸 0.36 透底见沙与桩脚，外海 0.84 晶莹湛蓝）
        float _wsWobble = (_wsNoise(vWaterWorldPos.xz * 2.1 + uWaterTime * 0.28) - 0.5) * 0.050;
        float _wsShoreDist = _wsShore.r + _wsWobble;
        float _wsWaveScroll = fract(_wsShoreDist * 4.4 - uWaterTime * 0.38);
        float _wsSurfBand = smoothstep(0.06, 0.14, _wsWaveScroll) * (1.0 - smoothstep(0.20, 0.34, _wsWaveScroll));
        float _wsCoastGlow = 1.0 - smoothstep(0.008, 0.19, _wsShoreDist);
        float _wsRimFoam = (1.0 - smoothstep(0.02, 0.10, _wsShore.g + _wsWobble * 0.5)) * 0.50;
        float _wsSurfVis = mix(0.55, 0.20, uNightAmt);
        float _wsFoam = clamp(_wsCoastGlow * (0.46 + _wsSurfVis * _wsSurfBand) + _wsRimFoam * mix(1.0, 0.45, uNightAmt), 0.0, 0.86);
        vec3 _wsFoamCol = mix(vec3(0.98, 1.0, 1.0), vec3(1.0, 0.90, 0.82), uSunsetAmt * 0.75);
        _wsFoamCol = mix(_wsFoamCol, vec3(0.32, 0.44, 0.62), uNightAmt * 0.88);
        diffuseColor.rgb = mix(diffuseColor.rgb, _wsFoamCol, _wsFoam * mix(0.84, 0.36, uNightAmt));

        float _wsShoreClear = smoothstep(0.04, 0.42, _wsShore.r);
        float _wsGlassAlpha = mix(0.36, 0.82, clamp(_wsDepth * 0.62 + _wsShoreClear * 0.38, 0.0, 1.0));
        diffuseColor.a = clamp(_wsGlassAlpha + _wsFoam * 0.42 + _wsSwirlRibbon * 0.28, 0.34, 0.95);`
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        normal = normalize(mat3(viewMatrix) * _wsWorldN);`
      );

      if (waterMat.isMeshStandardMaterial) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          roughnessFactor = mix(roughnessFactor, 0.32, uNightAmt);`
        );
      }

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        vec3 _wsViewDir = normalize(cameraPosition - vWaterWorldPos);
        float _wsNdotV = max(dot(_wsWorldN, _wsViewDir), 0.0);
        // 仅在掠射角叠加清透玻璃高光，移除白天乳灰雾膜感
        float _wsFresnel = pow(1.0 - _wsNdotV, 4.8);
        vec3 _wsGlassSheen = mix(vec3(0.72, 0.95, 1.0), mix(uSkyBot, uSkyMid, 0.42), clamp(uSunsetAmt + uNightAmt * 0.7, 0.0, 1.0));
        totalEmissiveRadiance += _wsGlassSheen * _wsFresnel * mix(0.14, 0.30, clamp(uSunsetAmt + uNightAmt * 0.45, 0.0, 1.0));

        vec3 _wsL = normalize(uSunDir);
        vec3 _wsHVec = normalize(_wsL + _wsViewDir);
        float _wsSpecCore = pow(max(dot(_wsWorldN, _wsHVec), 0.0), mix(96.0, 56.0, uSunsetAmt));
        float _wsGlintMask = smoothstep(0.48, 0.76, _wsNoise(vWaterWorldPos.xz * 3.8 + _wsWorldN.xz * 2.2 + uWaterTime * 1.1));
        float _wsGlint = pow(max(dot(_wsWorldN, _wsHVec), 0.0), 28.0) * _wsGlintMask;
        float _wsSpecStrength = mix(0.45, 0.78, uSunsetAmt) + uNightAmt * 0.14;
        vec3 _wsSpecTint = mix(uSunColor, vec3(1.0, 0.76, 0.46), uSunsetAmt * 0.55);
        totalEmissiveRadiance += _wsSpecTint * (_wsSpecCore * 0.58 + _wsGlint * 0.28) * _wsSpecStrength * _wsWeatherFade;

        // 交互涟漪波峰微光
        float _wsCrest = smoothstep(0.015, 0.11, abs(_wsH)) * _wsSimFade;
        totalEmissiveRadiance += mix(vec3(0.45, 0.82, 0.92), vec3(0.62, 0.75, 0.96), uNightAmt) * _wsCrest * mix(0.14, 0.05, uNightAmt);`
      );
    };
    waterMat.needsUpdate = true;
  }

  /**
   * 为海底圆盘挂载阳光浅滩沙地与水下折射焦散着色器，使浅水区真正透底呈现玻璃海透明质感
   */
  attachToSeabedMaterial(seabedMat) {
    if (!seabedMat || this._attachedMats.has(seabedMat)) return;
    this._attachedMats.add(seabedMat);
    seabedMat.customProgramCacheKey = () => 'shiooto-sunlit-seabed-v1';

    const uniforms = this.uniforms;
    seabedMat.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader =
        `uniform float uWaterRadius;\nvarying vec3 vBedWorldPos;\nvarying vec2 vBedUv;\n` +
        shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 _sbWp = modelMatrix * vec4(transformed, 1.0);
        vBedWorldPos = _sbWp.xyz;
        vBedUv = clamp(_sbWp.xz / (2.0 * uWaterRadius) + 0.5, 0.0, 1.0);`
      );

      shader.fragmentShader =
        `uniform float uWaterTime;\nuniform sampler2D tShoreSdf;\nuniform float uNightAmt;\nuniform float uSunsetAmt;\nuniform float uWeatherRain;\nvarying vec3 vBedWorldPos;\nvarying vec2 vBedUv;\n` +
        `float _sbCausticLayer(vec2 p, float t) {
          vec2 a = vec2(p.x * 1.65 + t * 0.28, p.y * 1.55 - t * 0.21);
          vec2 b = vec2(p.x * 1.32 - t * 0.19, p.y * 1.82 + t * 0.24);
          float w = abs(sin(a.x + sin(a.y * 1.25)) + cos(b.y + cos(b.x * 1.2))) * 0.5;
          return pow(clamp(1.0 - w, 0.0, 1.0), 3.6);
        }\n` +
        shader.fragmentShader;

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec4 _sbShore = texture2D(tShoreSdf, vBedUv);
        float _sbDist = _sbShore.r;
        float _sbDepth = _sbShore.a;
        vec3 _sbSand = vec3(0.92, 0.86, 0.72);
        vec3 _sbLagoon = vec3(0.42, 0.86, 0.88);
        vec3 _sbDeep = vec3(0.14, 0.48, 0.72);
        float _sbMidT = smoothstep(0.05, 0.34, _sbDist);
        float _sbDeepT = smoothstep(0.26, 0.82, _sbDepth);
        vec3 _sbBase = mix(_sbSand, _sbLagoon, _sbMidT);
        _sbBase = mix(_sbBase, _sbDeep, _sbDeepT * 0.78);
        float _sbCaustic = _sbCausticLayer(vBedWorldPos.xz * 1.05, uWaterTime);
        float _sbCausticMask = (1.0 - smoothstep(0.18, 0.78, _sbDist)) * mix(1.0, 0.35, clamp(uWeatherRain, 0.0, 1.0));
        vec3 _sbCausticTint = mix(vec3(0.95, 1.0, 0.94), vec3(1.0, 0.84, 0.64), uSunsetAmt);
        _sbCausticTint = mix(_sbCausticTint, vec3(0.32, 0.48, 0.76), uNightAmt);
        _sbBase += _sbCausticTint * _sbCaustic * _sbCausticMask * mix(0.32, 0.04, uNightAmt);
        diffuseColor.rgb *= _sbBase;`
      );
    };
    seabedMat.needsUpdate = true;
  }

  updateShoreMap(state) {
    if (!state || !this._shoreTex) return;
    const nextData = buildShoreDistanceField(state, SHORE_SDF_SIZE, this.radiusWater);
    this._shoreTex.image.data.set(nextData);
    this._shoreTex.needsUpdate = true;
  }

  addDropWorld(wx, wz, radius = _WS_DROP_RADIUS, strength = _WS_DROP_STRENGTH) {
    if (!this.supported || !this._rtA) return;
    const { u, v } = worldToWaterUV(wx, wz, this.radiusWater);
    if (u <= 0.02 || u >= 0.98 || v <= 0.02 || v >= 0.98) return;
    if (this._pendingDrops.length >= 10) this._pendingDrops.shift();
    this._pendingDrops.push({ u, v, radius, strength });
  }

  setQualityTier(tier, simHz = null) {
    if (Number.isFinite(simHz) && simHz > 0) {
      this._stepInterval = 1 / Math.max(15, Math.min(60, simHz));
      return;
    }
    this._stepInterval = tier <= 1 ? 1 / 20 : 1 / 30;
  }

  step(dt, time, env = {}) {
    const u = this.uniforms;
    u.uWaterTime.value = time;
    if (env.sunPos) u.uSunDir.value.copy(env.sunPos).normalize();
    if (env.sunColor) u.uSunColor.value.copy(env.sunColor);
    if (env.skyMid) u.uSkyMid.value.copy(env.skyMid);
    if (env.skyBot) u.uSkyBot.value.copy(env.skyBot);
    if (Number.isFinite(env.nightAmt)) u.uNightAmt.value = env.nightAmt;

    const lerpRate = Math.min(1, Math.max(0.01, dt * 3.5));
    const targetSunset = env.isSunset ? 1.0 : 0.0;
    const targetRain = env.isRain ? 1.0 : 0.0;
    this._sunsetAmt += (targetSunset - this._sunsetAmt) * lerpRate;
    this._rainAmt += (targetRain - this._rainAmt) * lerpRate;
    u.uSunsetAmt.value = this._sunsetAmt;
    u.uWeatherRain.value = this._rainAmt;

    if (!this.supported || !this._rtA || env.lowPower) return;

    this._simAccum = Math.min(this._simAccum + dt, this._stepInterval * _WS_MAX_SUBSTEPS);
    const subSteps = Math.floor(this._simAccum / this._stepInterval);
    if (subSteps <= 0 && this._pendingDrops.length === 0) return;

    this._runOffscreen(() => {
      const dropCount = Math.min(_WS_MAX_DROPS_PER_PASS, this._pendingDrops.length);
      if (dropCount > 0) {
        for (let i = 0; i < dropCount; i++) {
          const drop = this._pendingDrops.shift();
          this._dropUniforms[i].set(drop.u, drop.v, drop.radius, drop.strength);
        }
        this._dropMat.uniforms.tHeight.value = this._readRT.texture;
        this._dropMat.uniforms.uDropCount.value = dropCount;
        this._renderPass(this._dropMat, this._writeRT);
        this._swapBuffers();
      }

      const stepsToRun = Math.min(_WS_MAX_SUBSTEPS, subSteps);
      if (stepsToRun > 0) {
        this._simAccum -= stepsToRun * this._stepInterval;
        for (let i = 0; i < stepsToRun; i++) {
          this._updateMat.uniforms.tHeight.value = this._readRT.texture;
          this._renderPass(this._updateMat, this._writeRT);
          this._swapBuffers();
        }
        this._normalMat.uniforms.tHeight.value = this._readRT.texture;
        this._renderPass(this._normalMat, this._writeRT);
        this._swapBuffers();
      } else if (dropCount > 0) {
        this._normalMat.uniforms.tHeight.value = this._readRT.texture;
        this._renderPass(this._normalMat, this._writeRT);
        this._swapBuffers();
      }
    });

    u.tWaterHeight.value = this._readRT.texture;
  }

  dispose() {
    this._rtA?.dispose?.();
    this._rtB?.dispose?.();
    this._shoreTex?.dispose?.();
    this._fallbackTex?.dispose?.();
    this._quadGeo?.dispose?.();
    this._clearMat?.dispose?.();
    this._dropMat?.dispose?.();
    this._updateMat?.dispose?.();
    this._normalMat?.dispose?.();
    this._attachedMats.clear();
    this._rtA = null;
    this._rtB = null;
  }
}
