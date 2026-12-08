/**
 * P1：3D 绘本手绘墨线与和纸质感后处理管线
 * 借鉴 littlecity.io 的 composite.ts：
 *  1. 深度二阶差分（倾斜草地/海面零误触发黑线） + 建筑细部色彩接缝描边
 *  2. 绑定世界坐标的微弱笔迹抖动（旋转视角线条不滑移）
 *  3. 随昼夜过渡的墨色（暖棕 -> 暮紫 -> 深夜靛青）、夜窗微光晕与淡雅水彩纸纹
 */

import * as THREE from 'three';

const _INK_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const _INK_FRAG = /* glsl */ `
  precision highp float;

  uniform sampler2D tColor;
  uniform sampler2D tDepth;
  uniform vec2 uTexel;
  uniform float uNear;
  uniform float uFar;
  uniform float uNightAmt;
  uniform float uSunsetAmt;
  uniform float uLineScale;
  uniform float uPaperAmt;
  uniform float uInkStrength;
  uniform float uCamDist;

  varying vec2 vUv;

  float inkHash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float inkNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(inkHash(i), inkHash(i + vec2(1.0, 0.0)), f.x),
      mix(inkHash(i + vec2(0.0, 1.0)), inkHash(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }

  float readLinearDepth(vec2 uv) {
    float z = texture2D(tDepth, clamp(uv, vec2(0.0), vec2(1.0))).x;
    float ndc = z * 2.0 - 1.0;
    return (2.0 * uNear * uFar) / max(0.0001, (uFar + uNear - ndc * (uFar - uNear)));
  }

  float luma(vec3 c) {
    return dot(c, vec3(0.299, 0.587, 0.114));
  }

  void main() {
    vec3 col = texture2D(tColor, vUv).rgb;
    float dC = readLinearDepth(vUv);

    if (dC > 68.0) {
      gl_FragColor = vec4(col, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      return;
    }

    float farFactor = smoothstep(16.0, 40.0, uCamDist);

    // 仅近中景保留轻微手绘笔尖抖动，拉远后平滑归零防止锯齿与闪烁
    vec2 px = vUv / max(uTexel, vec2(1e-5));
    float wobAmp = mix(0.36, 0.0, farFactor);
    vec2 baseUv = vUv;
    if (wobAmp > 0.02) {
      float wobX = (inkNoise(px * 0.11) - 0.5) * wobAmp;
      float wobY = (inkNoise(px * 0.11 + vec2(19.3, 7.1)) - 0.5) * wobAmp;
      baseUv += vec2(wobX, wobY) * uTexel;
    }

    vec2 stepUv = uTexel * clamp(uLineScale, 0.72, 1.24);
    float dL = readLinearDepth(baseUv - vec2(stepUv.x, 0.0));
    float dR = readLinearDepth(baseUv + vec2(stepUv.x, 0.0));
    float dU = readLinearDepth(baseUv - vec2(0.0, stepUv.y));
    float dD = readLinearDepth(baseUv + vec2(0.0, stepUv.y));

    float minD = min(dC, min(min(dL, dR), min(dU, dD)));
    float fgMask = 1.0 - smoothstep(52.0, 68.0, minD);

    // 二阶深度差：远景适当抬高触发阈值，保证远观铁轨与屋檐干爽利落
    float d2 = (abs(dL + dR - 2.0 * dC) + abs(dU + dD - 2.0 * dC)) / max(0.7, dC * 0.055);
    float depthEdge = smoothstep(mix(0.34, 0.56, farFactor), mix(1.05, 1.38, farFactor), d2) * fgMask;

    // 色彩接缝细线严格限定在近景区域（远景跳过 4 次额外色彩采样）
    float seamEdge = 0.0;
    if (dC < 26.0) {
      vec2 seamStep = uTexel * 0.9;
      vec3 cL = texture2D(tColor, vUv - vec2(seamStep.x, 0.0)).rgb;
      vec3 cR = texture2D(tColor, vUv + vec2(seamStep.x, 0.0)).rgb;
      vec3 cU = texture2D(tColor, vUv - vec2(0.0, seamStep.y)).rgb;
      vec3 cD = texture2D(tColor, vUv + vec2(0.0, seamStep.y)).rgb;
      float cGrad = length(cR - cL) + length(cD - cU);
      float closeMask = 1.0 - smoothstep(14.0, 26.0, dC);
      seamEdge = smoothstep(0.38, 0.94, cGrad) * closeMask * 0.28;
    }

    float distInk = uInkStrength * mix(1.0, 0.44, farFactor);
    float inkMask = clamp(max(depthEdge, seamEdge) * distInk, 0.0, 0.72);

    // 随昼夜自动变化的画笔墨色：白天暖 sepia 棕、黄昏暮紫棕、夜晚靛蓝墨
    vec3 dayInk = vec3(0.11, 0.08, 0.06);
    vec3 sunsetInk = vec3(0.13, 0.06, 0.09);
    vec3 nightInk = vec3(0.025, 0.035, 0.085);
    vec3 inkCol = mix(dayInk, sunsetInk, clamp(uSunsetAmt, 0.0, 1.0));
    inkCol = mix(inkCol, nightInk, clamp(uNightAmt, 0.0, 1.0));

    // 夜色/黄昏暖窗与灯笼柔和晕光
    if (uNightAmt > 0.12) {
      vec2 gStep = uTexel * 2.6;
      vec3 glowAvg = (
        texture2D(tColor, vUv + vec2(gStep.x, gStep.y)).rgb +
        texture2D(tColor, vUv + vec2(-gStep.x, gStep.y)).rgb +
        texture2D(tColor, vUv + vec2(gStep.x, -gStep.y)).rgb +
        texture2D(tColor, vUv + vec2(-gStep.x, -gStep.y)).rgb
      ) * 0.25;
      float warmMask = smoothstep(0.45, 0.95, luma(glowAvg)) * smoothstep(0.02, 0.25, glowAvg.r - glowAvg.b);
      col += glowAvg * warmMask * (0.34 * uNightAmt);
    }

    // 纸艺借鉴：为阴影暗部叠加世界色彩倾向（昼暖琥珀、暮红紫、夜深蓝），告别中性灰影
    float darkMask = (1.0 - smoothstep(0.06, 0.42, luma(col))) * fgMask;
    vec3 shadowTint = mix(vec3(0.20, 0.115, 0.055), vec3(0.18, 0.075, 0.095), clamp(uSunsetAmt, 0.0, 1.0));
    shadowTint = mix(shadowTint, vec3(0.035, 0.06, 0.15), clamp(uNightAmt, 0.0, 1.0));
    col = mix(col, max(col, shadowTint), darkMask * 0.18);

    col = mix(col, inkCol, inkMask);

    // 轻量和纸纸纹
    float tooth = inkHash(floor(px * 0.75)) - 0.5;
    float paperAmt = uPaperAmt * mix(0.75, 0.26, farFactor);
    col = max(vec3(0.0), col + tooth * paperAmt);

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class InkPostPipeline {
  constructor(renderer, width, height) {
    this.renderer = renderer;
    this.enabled = true;
    const isWebGL2 = Boolean(renderer.capabilities?.isWebGL2);
    const hasDepthTex = isWebGL2 || Boolean(renderer.extensions?.get?.('WEBGL_depth_texture'));
    this.supported = hasDepthTex;

    this.rt = null;
    this.quadScene = null;
    this.quadCam = null;
    this.quadGeo = null;
    this.quadMat = null;
    this.rw = Math.max(1, width);
    this.rh = Math.max(1, height);

    if (!this.supported) return;

    this._maxSamples = isWebGL2 ? Math.min(4, renderer.capabilities?.maxSamples || 0) : 0;
    this.samples = this._maxSamples > 0 ? Math.min(2, this._maxSamples) : 0;
    this.rt = this._buildRT(this.rw, this.rh, this.samples);

    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quadScene = new THREE.Scene();
    this.quadGeo = new THREE.PlaneGeometry(2, 2);
    this.quadMat = new THREE.ShaderMaterial({
      uniforms: {
        tColor: { value: this.rt.texture },
        tDepth: { value: this.rt.depthTexture },
        uTexel: { value: new THREE.Vector2(1 / this.rw, 1 / this.rh) },
        uNear: { value: 0.1 },
        uFar: { value: 160.0 },
        uNightAmt: { value: 0.0 },
        uSunsetAmt: { value: 0.0 },
        uLineScale: { value: 1.0 },
        uPaperAmt: { value: 0.014 },
        uInkStrength: { value: 0.62 },
        uCamDist: { value: 34.0 },
      },
      vertexShader: _INK_VERT,
      fragmentShader: _INK_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: true,
    });

    const mesh = new THREE.Mesh(this.quadGeo, this.quadMat);
    mesh.frustumCulled = false;
    this.quadScene.add(mesh);
  }

  _buildRT(width, height, samples) {
    const rt = new THREE.WebGLRenderTarget(width, height, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: true,
      stencilBuffer: false,
      samples,
    });
    const depthTex = new THREE.DepthTexture(width, height);
    depthTex.format = THREE.DepthFormat;
    depthTex.type = THREE.UnsignedIntType;
    depthTex.minFilter = THREE.NearestFilter;
    depthTex.magFilter = THREE.NearestFilter;
    rt.depthTexture = depthTex;
    return rt;
  }

  setEnabled(flag) {
    this.enabled = Boolean(flag);
  }

  setSize(width, height, dpr = 1, halfResInk = false, samples = 2) {
    if (!this.supported || !this.rt) return;
    const scale = halfResInk ? Math.max(0.6, dpr * 0.65) : dpr;
    const nextW = Math.max(2, Math.round(width * scale));
    const nextH = Math.max(2, Math.round(height * scale));
    const nextSamples = this._maxSamples > 0 ? Math.max(0, Math.min(this._maxSamples, samples | 0)) : 0;

    if (nextSamples !== this.samples) {
      const oldRT = this.rt;
      this.rw = nextW;
      this.rh = nextH;
      this.samples = nextSamples;
      this.rt = this._buildRT(nextW, nextH, nextSamples);
      this.quadMat.uniforms.tColor.value = this.rt.texture;
      this.quadMat.uniforms.tDepth.value = this.rt.depthTexture;
      this.quadMat.uniforms.uTexel.value.set(1 / nextW, 1 / nextH);
      oldRT.depthTexture?.dispose?.();
      oldRT.dispose();
      return;
    }

    if (nextW === this.rw && nextH === this.rh) return;
    this.rw = nextW;
    this.rh = nextH;
    this.rt.setSize(nextW, nextH);
    this.quadMat.uniforms.uTexel.value.set(1 / nextW, 1 / nextH);
  }

  render(scene, camera, opts = {}) {
    if (!this.enabled || !this.supported || !this.rt) {
      this.renderer.setRenderTarget(null);
      this.renderer.render(scene, camera);
      return;
    }

    const nightAmt = Number(opts.nightAmt) || 0;
    const sunsetAmt = Number(opts.sunsetAmt) || 0;
    const camDist = Number(opts.cameraDist) || 34;

    const u = this.quadMat.uniforms;
    u.uNear.value = camera.near || 0.1;
    u.uFar.value = camera.far || 160;
    u.uNightAmt.value = nightAmt;
    u.uSunsetAmt.value = sunsetAmt;
    u.uCamDist.value = camDist;
    u.uLineScale.value = THREE.MathUtils.clamp(1.22 - (camDist - 12) * 0.015, 0.72, 1.24);

    this.renderer.setRenderTarget(this.rt);
    this.renderer.clear();
    this.renderer.render(scene, camera);

    this.renderer.setRenderTarget(null);
    this.renderer.render(this.quadScene, this.quadCam);
  }

  dispose() {
    if (this.rt) {
      this.rt.depthTexture?.dispose?.();
      this.rt.dispose();
    }
    this.quadGeo?.dispose?.();
    this.quadMat?.dispose?.();
  }
}
