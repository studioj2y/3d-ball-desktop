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

    // 轻微稳定的手绘笔尖微晃，避免纯直机械感
    vec2 px = vUv / max(uTexel, vec2(1e-5));
    float wobX = (inkNoise(px * 0.11) - 0.5) * 0.45;
    float wobY = (inkNoise(px * 0.11 + vec2(19.3, 7.1)) - 0.5) * 0.45;
    vec2 baseUv = vUv + vec2(wobX, wobY) * uTexel;

    vec2 stepUv = uTexel * clamp(uLineScale, 0.72, 1.38);
    float dL = readLinearDepth(baseUv - vec2(stepUv.x, 0.0));
    float dR = readLinearDepth(baseUv + vec2(stepUv.x, 0.0));
    float dU = readLinearDepth(baseUv - vec2(0.0, stepUv.y));
    float dD = readLinearDepth(baseUv + vec2(0.0, stepUv.y));

    float minD = min(dC, min(min(dL, dR), min(dU, dD)));
    float fgMask = 1.0 - smoothstep(42.0, 74.0, minD);

    // 二阶深度差：平面（海面/草皮斜看）二阶差恒近 0，几何边缘跳变清晰
    float d2 = (abs(dL + dR - 2.0 * dC) + abs(dU + dD - 2.0 * dC)) / max(0.7, dC * 0.055);
    float depthEdge = smoothstep(0.32, 1.05, d2) * fgMask;

    // 前景实体内部颜色接缝线条（屋檐/窗框/红白灯塔纹），近中景适度出现
    vec2 seamStep = uTexel * 0.9;
    vec3 cL = texture2D(tColor, vUv - vec2(seamStep.x, 0.0)).rgb;
    vec3 cR = texture2D(tColor, vUv + vec2(seamStep.x, 0.0)).rgb;
    vec3 cU = texture2D(tColor, vUv - vec2(0.0, seamStep.y)).rgb;
    vec3 cD = texture2D(tColor, vUv + vec2(0.0, seamStep.y)).rgb;
    float cGrad = length(cR - cL) + length(cD - cU);
    float closeMask = 1.0 - smoothstep(22.0, 42.0, dC);
    float seamEdge = smoothstep(0.34, 0.92, cGrad) * closeMask * 0.42;

    float inkMask = clamp(max(depthEdge, seamEdge) * uInkStrength, 0.0, 0.76);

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

    col = mix(col, inkCol, inkMask);

    // 柔和和纸纹理微粒（高频率细微纤维，不破坏画面明快通透感）
    float tooth = (inkNoise(px * 0.45) - 0.5) * 0.65 + (inkHash(floor(px * 0.85)) - 0.5) * 0.35;
    col = max(vec3(0.0), col + tooth * uPaperAmt);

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

    const rt = new THREE.WebGLRenderTarget(this.rw, this.rh, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: true,
      stencilBuffer: false,
    });
    const depthTex = new THREE.DepthTexture(this.rw, this.rh);
    depthTex.format = THREE.DepthFormat;
    depthTex.type = THREE.UnsignedIntType;
    depthTex.minFilter = THREE.NearestFilter;
    depthTex.magFilter = THREE.NearestFilter;
    rt.depthTexture = depthTex;
    this.rt = rt;

    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quadScene = new THREE.Scene();
    this.quadGeo = new THREE.PlaneGeometry(2, 2);
    this.quadMat = new THREE.ShaderMaterial({
      uniforms: {
        tColor: { value: rt.texture },
        tDepth: { value: depthTex },
        uTexel: { value: new THREE.Vector2(1 / this.rw, 1 / this.rh) },
        uNear: { value: 0.1 },
        uFar: { value: 120.0 },
        uNightAmt: { value: 0.0 },
        uSunsetAmt: { value: 0.0 },
        uLineScale: { value: 1.0 },
        uPaperAmt: { value: 0.024 },
        uInkStrength: { value: 0.72 },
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

  setEnabled(flag) {
    this.enabled = Boolean(flag);
  }

  setSize(width, height, dpr = 1, halfResInk = false) {
    if (!this.supported || !this.rt) return;
    const scale = halfResInk ? Math.max(0.6, dpr * 0.65) : dpr;
    const nextW = Math.max(2, Math.round(width * scale));
    const nextH = Math.max(2, Math.round(height * scale));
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
    const camDist = Number(opts.cameraDist) || 22;

    const u = this.quadMat.uniforms;
    u.uNear.value = camera.near || 0.1;
    u.uFar.value = camera.far || 120;
    u.uNightAmt.value = nightAmt;
    u.uSunsetAmt.value = sunsetAmt;
    u.uLineScale.value = THREE.MathUtils.clamp(1.25 - (camDist - 10) * 0.018, 0.78, 1.28);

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
