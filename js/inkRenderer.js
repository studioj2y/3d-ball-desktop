/**
 * P1 + P2：2-Pass 分离高斯「径向椭圆微缩模型（Radial Miniature）」镜头 + 暖光 Bloom + 手绘墨线后处理管线
 * - Pass 1：四分之一分辨率（0.25×）水平 + 垂直 7-tap 分离高斯模糊（高填充率效率 + 丝滑散景，零颗粒噪点）
 * - Pass 2：径向椭圆清晰焦点区（焦点微锐化 + 聚光模型色彩提振），向四周丝滑散景淡出（焦外墨线隐退）
 *           叠加黄昏/夜晚丝滑暖光 Bloom、柔和 Gobo 光影落差、情绪暗角与和纸齿纹
 */

import * as THREE from 'three';

const _INK_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const _INK_BLUR_FRAG = /* glsl */ `
  precision highp float;

  uniform sampler2D tInput;
  uniform vec2 uStep;
  uniform float uHiBoost;

  varying vec2 vUv;

  float _bLuma(vec3 c) {
    return dot(c, vec3(0.299, 0.587, 0.114));
  }

  vec3 _bSample(vec2 uv, float weight, inout float wSum) {
    vec3 c = texture2D(tInput, clamp(uv, vec2(0.001), vec2(0.999))).rgb;
    float hi = 1.0 + smoothstep(0.68, 1.25, _bLuma(c)) * uHiBoost;
    float w = weight * hi;
    wSum += w;
    return c * w;
  }

  void main() {
    float wSum = 0.0;
    vec3 acc = vec3(0.0);
    acc += _bSample(vUv, 0.242, wSum);
    acc += _bSample(vUv + uStep * 1.0, 0.198, wSum);
    acc += _bSample(vUv - uStep * 1.0, 0.198, wSum);
    acc += _bSample(vUv + uStep * 2.0, 0.122, wSum);
    acc += _bSample(vUv - uStep * 2.0, 0.122, wSum);
    acc += _bSample(vUv + uStep * 3.0, 0.059, wSum);
    acc += _bSample(vUv - uStep * 3.0, 0.059, wSum);
    gl_FragColor = vec4(acc / max(wSum, 0.0001), 1.0);
  }
`;

const _INK_FRAG = /* glsl */ `
  precision highp float;

  uniform sampler2D tColor;
  uniform sampler2D tBlur;
  uniform sampler2D tDepth;
  uniform vec2 uTexel;
  uniform float uAspect;
  uniform float uNear;
  uniform float uFar;
  uniform float uNightAmt;
  uniform float uSunsetAmt;
  uniform float uLineScale;
  uniform float uPaperAmt;
  uniform float uInkStrength;
  uniform float uCamDist;
  uniform float uDofEnabled;
  uniform float uFocalDist;
  uniform float uRadialInner;
  uniform float uRadialOuter;
  uniform float uEllipseAspect;
  uniform float uBandInnerY;
  uniform float uBandOuterY;
  uniform float uBandInnerX;
  uniform float uBandOuterX;
  uniform float uEdgeBlurX;
  uniform float uUseFxaa;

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

  vec3 sampleWarmGlow(vec2 uv) {
    vec3 c = texture2D(tColor, clamp(uv, vec2(0.001), vec2(0.999))).rgb;
    float lum = smoothstep(0.42, 0.96, luma(c));
    float warmBias = smoothstep(-0.02, 0.24, c.r - c.b * 0.82);
    return c * lum * mix(0.22, 1.0, warmBias);
  }

  vec3 sampleFxaa(vec2 uv) {
    vec3 cM = texture2D(tColor, uv).rgb;
    vec3 cNW = texture2D(tColor, clamp(uv + vec2(-uTexel.x, -uTexel.y), vec2(0.001), vec2(0.999))).rgb;
    vec3 cNE = texture2D(tColor, clamp(uv + vec2(uTexel.x, -uTexel.y), vec2(0.001), vec2(0.999))).rgb;
    vec3 cSW = texture2D(tColor, clamp(uv + vec2(-uTexel.x, uTexel.y), vec2(0.001), vec2(0.999))).rgb;
    vec3 cSE = texture2D(tColor, clamp(uv + vec2(uTexel.x, uTexel.y), vec2(0.001), vec2(0.999))).rgb;

    float lM = luma(cM);
    float lNW = luma(cNW);
    float lNE = luma(cNE);
    float lSW = luma(cSW);
    float lSE = luma(cSE);

    float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
    float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
    float lRange = lMax - lMin;
    if (lRange < max(0.055, lMax * 0.16)) return cM;

    vec2 dir;
    dir.x = -((lNW + lNE) - (lSW + lSE));
    dir.y = ((lNW + lSW) - (lNE + lSE));

    float dirReduce = max((lNW + lNE + lSW + lSE) * 0.03125, 0.0078125);
    float rcpDirMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
    dir = clamp(dir * rcpDirMin, vec2(-3.0), vec2(3.0)) * uTexel;

    vec3 rgbA = 0.5 * (
      texture2D(tColor, clamp(uv + dir * (1.0 / 3.0 - 0.5), vec2(0.001), vec2(0.999))).rgb +
      texture2D(tColor, clamp(uv + dir * (2.0 / 3.0 - 0.5), vec2(0.001), vec2(0.999))).rgb
    );
    vec3 rgbB = rgbA * 0.5 + 0.25 * (
      texture2D(tColor, clamp(uv + dir * -0.5, vec2(0.001), vec2(0.999))).rgb +
      texture2D(tColor, clamp(uv + dir * 0.5, vec2(0.001), vec2(0.999))).rgb
    );
    float lB = luma(rgbB);
    return (lB < lMin || lB > lMax) ? rgbA : rgbB;
  }

  vec3 applyCas(vec2 uv, vec3 cM, float strength) {
    vec3 cN = texture2D(tColor, clamp(uv + vec2(0.0, -uTexel.y), vec2(0.001), vec2(0.999))).rgb;
    vec3 cS = texture2D(tColor, clamp(uv + vec2(0.0,  uTexel.y), vec2(0.001), vec2(0.999))).rgb;
    vec3 cW = texture2D(tColor, clamp(uv + vec2(-uTexel.x, 0.0), vec2(0.001), vec2(0.999))).rgb;
    vec3 cE = texture2D(tColor, clamp(uv + vec2( uTexel.x, 0.0), vec2(0.001), vec2(0.999))).rgb;
    vec3 mn = min(cM, min(min(cN, cS), min(cW, cE)));
    vec3 mx = max(cM, max(max(cN, cS), max(cW, cE)));
    vec3 amp = clamp(min(mn, 1.0 - mx) / max(mx, vec3(0.001)), 0.0, 1.0);
    amp = sqrt(amp);
    vec3 w = amp * (-0.18 * strength);
    vec3 res = (cM + (cN + cS + cW + cE) * w) / (1.0 + 4.0 * w);
    return clamp(res, mn * 0.92, mx * 1.08);
  }

  void main() {
    vec3 rawCol = texture2D(tColor, vUv).rgb;
    vec3 sharpCol = uUseFxaa > 0.5 ? sampleFxaa(vUv) : rawCol;
    vec3 blurCol = texture2D(tBlur, vUv).rgb;
    float dC = readLinearDepth(vUv);

    // 1) 宽幅水平移轴浅景深（纵向四分：中央半屏长条保持清晰、上下两缘渐进虚化；横向除极端边缘外保持清晰）
    float dy = abs(vUv.y - 0.50);
    float dx = abs(vUv.x - 0.50);
    float blurY = smoothstep(uBandInnerY, max(uBandInnerY + 0.02, uBandOuterY), dy);
    float blurX = smoothstep(uBandInnerX, max(uBandInnerX + 0.02, uBandOuterX), dx) * uEdgeBlurX;
    float baseBlur = 1.0 - (1.0 - blurY) * (1.0 - blurX);
    float safeFocal = max(4.0, uFocalDist);
    float depthBoost = clamp(abs(dC - safeFocal) / max(10.0, safeFocal * 1.15), 0.0, 1.0) * 0.22;
    float blurW = uDofEnabled * clamp(baseBlur * (1.0 + depthBoost), 0.0, 1.0);
    float centerPop = (1.0 - blurW) * uDofEnabled;

    float casMask = (1.0 - blurW) * (1.0 - smoothstep(86.0, 108.0, dC));
    if (casMask > 0.05) {
      sharpCol = applyCas(vUv, sharpCol, 0.48 * casMask);
    }

    vec3 col = sharpCol;

    float farFactor = smoothstep(16.0, 52.0, uCamDist);
    vec2 px = vUv / max(uTexel, vec2(1e-5));

    // 3) 深度凹陷接触 AO + 棱边微亮 + 前景实景墨线勾边（天空跳过；焦外平滑隐退）
    if (dC <= 108.0) {
      float focusMask = 1.0 - blurW * 0.85;
      float fgDepthMask = 1.0 - smoothstep(86.0, 108.0, dC);

      if (focusMask > 0.04 && fgDepthMask > 0.02) {
        vec2 aoStep1 = uTexel * 1.25;
        vec2 aoStep2 = uTexel * 2.2;
        float aoD0 = readLinearDepth(vUv + vec2(aoStep1.x, 0.0));
        float aoD1 = readLinearDepth(vUv - vec2(aoStep1.x, 0.0));
        float aoD2 = readLinearDepth(vUv + vec2(0.0, aoStep1.y));
        float aoD3 = readLinearDepth(vUv - vec2(0.0, aoStep1.y));
        float aoD4 = readLinearDepth(vUv + vec2(aoStep2.x, aoStep2.y));
        float aoD5 = readLinearDepth(vUv + vec2(-aoStep2.x, aoStep2.y));
        float aoD6 = readLinearDepth(vUv + vec2(aoStep2.x, -aoStep2.y));
        float aoD7 = readLinearDepth(vUv + vec2(-aoStep2.x, -aoStep2.y));

        float aoSum = 0.0;
        float convexSum = 0.0;
        float dl0 = dC - aoD0; aoSum += smoothstep(0.018, 0.16, dl0) * (1.0 - smoothstep(0.32, 0.85, dl0)); convexSum += smoothstep(0.025, 0.15, -dl0) * (1.0 - smoothstep(0.28, 0.65, -dl0));
        float dl1 = dC - aoD1; aoSum += smoothstep(0.018, 0.16, dl1) * (1.0 - smoothstep(0.32, 0.85, dl1)); convexSum += smoothstep(0.025, 0.15, -dl1) * (1.0 - smoothstep(0.28, 0.65, -dl1));
        float dl2 = dC - aoD2; aoSum += smoothstep(0.018, 0.16, dl2) * (1.0 - smoothstep(0.32, 0.85, dl2)); convexSum += smoothstep(0.025, 0.15, -dl2) * (1.0 - smoothstep(0.28, 0.65, -dl2));
        float dl3 = dC - aoD3; aoSum += smoothstep(0.018, 0.16, dl3) * (1.0 - smoothstep(0.32, 0.85, dl3)); convexSum += smoothstep(0.025, 0.15, -dl3) * (1.0 - smoothstep(0.28, 0.65, -dl3));
        float dl4 = dC - aoD4; aoSum += smoothstep(0.018, 0.16, dl4) * (1.0 - smoothstep(0.32, 0.85, dl4)); convexSum += smoothstep(0.025, 0.15, -dl4) * (1.0 - smoothstep(0.28, 0.65, -dl4));
        float dl5 = dC - aoD5; aoSum += smoothstep(0.018, 0.16, dl5) * (1.0 - smoothstep(0.32, 0.85, dl5)); convexSum += smoothstep(0.025, 0.15, -dl5) * (1.0 - smoothstep(0.28, 0.65, -dl5));
        float dl6 = dC - aoD6; aoSum += smoothstep(0.018, 0.16, dl6) * (1.0 - smoothstep(0.32, 0.85, dl6)); convexSum += smoothstep(0.025, 0.15, -dl6) * (1.0 - smoothstep(0.28, 0.65, -dl6));
        float dl7 = dC - aoD7; aoSum += smoothstep(0.018, 0.16, dl7) * (1.0 - smoothstep(0.32, 0.85, dl7)); convexSum += smoothstep(0.025, 0.15, -dl7) * (1.0 - smoothstep(0.28, 0.65, -dl7));

        float occ = clamp(aoSum * 0.24, 0.0, 1.0) * focusMask * fgDepthMask;
        vec3 aoTint = mix(vec3(0.46, 0.40, 0.60), vec3(0.34, 0.22, 0.42), clamp(uSunsetAmt, 0.0, 1.0));
        aoTint = mix(aoTint, vec3(0.18, 0.22, 0.40), clamp(uNightAmt, 0.0, 1.0));
        col *= mix(vec3(1.0), aoTint, occ * 0.36);

        float ridge = clamp(convexSum * 0.16, 0.0, 1.0) * focusMask * fgDepthMask * (1.0 - clamp(uSunsetAmt + uNightAmt, 0.0, 1.0));
        col += vec3(0.045, 0.043, 0.038) * ridge;
      }

      if (uInkStrength > 0.01 && focusMask > 0.04) {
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
        float fgMask = 1.0 - smoothstep(86.0, 108.0, minD);

        float d2 = (abs(dL + dR - 2.0 * dC) + abs(dU + dD - 2.0 * dC)) / max(0.7, dC * 0.055);
        float depthEdge = smoothstep(mix(0.38, 0.58, farFactor), mix(1.22, 1.56, farFactor), d2) * fgMask;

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

        float distInk = uInkStrength * mix(1.0, 0.44, farFactor) * focusMask;
        float inkMask = clamp(max(depthEdge, seamEdge) * distInk, 0.0, 0.72);

        vec3 dayInk = vec3(0.11, 0.08, 0.06);
        vec3 sunsetInk = vec3(0.14, 0.065, 0.105);
        vec3 nightInk = vec3(0.025, 0.035, 0.085);
        vec3 inkCol = mix(dayInk, sunsetInk, clamp(uSunsetAmt, 0.0, 1.0));
        inkCol = mix(inkCol, nightInk, clamp(uNightAmt, 0.0, 1.0));
        col = mix(col, inkCol, inkMask);
      }

      float darkMask = (1.0 - smoothstep(0.06, 0.42, luma(col))) * (1.0 - smoothstep(86.0, 108.0, dC));
      vec3 shadowTint = mix(vec3(0.20, 0.115, 0.055), vec3(0.17, 0.08, 0.14), clamp(uSunsetAmt, 0.0, 1.0));
      shadowTint = mix(shadowTint, vec3(0.035, 0.065, 0.16), clamp(uNightAmt, 0.0, 1.0));
      col = mix(col, max(col, shadowTint), darkMask * 0.08);
    }

    // 4) 丝滑高斯径向虚化混合（零噪点颗粒）
    if (blurW > 0.01) {
      col = mix(col, blurCol, blurW * 0.94);
    }

    // 5) 黄昏/夜晚丝滑暖光 Bloom（半分辨率高斯大光晕 + 中环暖窗晕染）
    if (uSunsetAmt > 0.05 || uNightAmt > 0.08) {
      float blurLum = smoothstep(0.36, 0.94, luma(blurCol));
      float blurWarm = smoothstep(-0.02, 0.22, blurCol.r - blurCol.b * 0.80);
      vec3 wideGlow = blurCol * blurLum * mix(0.24, 1.0, blurWarm);

      vec2 r1 = uTexel * 3.5;
      vec3 midGlow = (
        sampleWarmGlow(vUv + vec2(r1.x, r1.y)) +
        sampleWarmGlow(vUv + vec2(-r1.x, r1.y)) +
        sampleWarmGlow(vUv + vec2(r1.x, -r1.y)) +
        sampleWarmGlow(vUv + vec2(-r1.x, -r1.y))
      ) * 0.25;

      vec3 bloom = wideGlow * 0.56 + midGlow * 0.44;
      float bloomGain = 0.24 * clamp(uSunsetAmt, 0.0, 1.0) + 0.46 * clamp(uNightAmt, 0.0, 1.0);
      col += bloom * bloomGain;
    }

    // 6) 径向玩具质感中心色彩提振 + Gobo 光影落差 + 情绪暗角 + 和纸齿纹
    vec2 goboDelta = (vUv - vec2(0.45, 0.52)) * vec2(1.0, 0.88);
    float goboEdge = smoothstep(0.18, 0.76, length(goboDelta));
    float goboDir = clamp((vUv.x - 0.45) * 1.25 - (vUv.y - 0.52) * 0.5, -1.0, 1.0);
    float goboStrength = mix(0.06, 0.09, clamp(uSunsetAmt + uNightAmt * 0.5, 0.0, 1.0));
    col *= (1.0 - goboStrength * goboEdge) * vec3(1.0 - 0.020 * goboDir, 1.0, 1.0 + 0.030 * goboDir);

    float lum = luma(col);
    float dayFactor = 1.0 - clamp(uSunsetAmt + uNightAmt, 0.0, 1.0);
    float toySat = mix(mix(0.89, 0.94, centerPop), mix(0.97, 1.02, centerPop), dayFactor);
    col = max(vec3(0.0), mix(vec3(lum), col, toySat));
    float toyContrast = mix(mix(0.95, 0.99, centerPop), mix(1.01, 1.05, centerPop), dayFactor);
    float gradePivot = mix(0.48, 0.34, clamp(uNightAmt, 0.0, 1.0));
    col = max(vec3(0.0), (col - gradePivot) * toyContrast + gradePivot);

    vec3 liftTint = mix(vec3(0.18, 0.11, 0.06), vec3(0.14, 0.07, 0.14), clamp(uSunsetAmt, 0.0, 1.0));
    liftTint = mix(liftTint, vec3(0.04, 0.07, 0.16), clamp(uNightAmt, 0.0, 1.0));
    col += liftTint * mix(0.028, 0.012, dayFactor) * (1.0 - smoothstep(0.0, 0.42, lum));

    vec2 centered = vUv - 0.5;
    float vigRad = clamp(dot(centered, centered) * 1.48, 0.0, 1.0);
    float vigAmt = mix(0.045, 0.11, clamp(uSunsetAmt, 0.0, 1.0));
    vigAmt = mix(vigAmt, 0.15, clamp(uNightAmt, 0.0, 1.0));
    vec3 vigTone = mix(vec3(0.34, 0.25, 0.18), vec3(0.28, 0.14, 0.24), clamp(uSunsetAmt, 0.0, 1.0));
    vigTone = mix(vigTone, vec3(0.08, 0.12, 0.26), clamp(uNightAmt, 0.0, 1.0));
    col *= mix(vec3(1.0), vigTone, vigRad * vigAmt);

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
    this.inkEnabled = true;
    this.dofEnabled = true;
    this.enabled = true;
    const isWebGL2 = Boolean(renderer.capabilities?.isWebGL2);
    const hasDepthTex = isWebGL2 || Boolean(renderer.extensions?.get?.('WEBGL_depth_texture'));
    this.supported = hasDepthTex;

    this.rt = null;
    this.blurRtA = null;
    this.blurRtB = null;
    this.quadScene = null;
    this.quadCam = null;
    this.quadGeo = null;
    this.quadMesh = null;
    this.quadMat = null;
    this.blurMat = null;
    this.rw = Math.max(2, width);
    this.rh = Math.max(2, height);
    this.bw = Math.max(2, Math.round(this.rw * 0.25));
    this.bh = Math.max(2, Math.round(this.rh * 0.25));

    if (!this.supported) return;

    this._maxSamples = isWebGL2 ? Math.min(4, renderer.capabilities?.maxSamples || 0) : 0;
    this.samples = this._maxSamples > 0 ? Math.min(4, this._maxSamples) : 0;
    this.rt = this._buildRT(this.rw, this.rh, this.samples);
    this.blurRtA = this._buildBlurRT(this.bw, this.bh);
    this.blurRtB = this._buildBlurRT(this.bw, this.bh);

    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quadScene = new THREE.Scene();
    this.quadGeo = new THREE.PlaneGeometry(2, 2);

    this.blurMat = new THREE.ShaderMaterial({
      uniforms: {
        tInput: { value: this.rt.texture },
        uStep: { value: new THREE.Vector2(1 / this.rw, 0) },
        uHiBoost: { value: 0.45 },
      },
      vertexShader: _INK_VERT,
      fragmentShader: _INK_BLUR_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });

    this.quadMat = new THREE.ShaderMaterial({
      uniforms: {
        tColor: { value: this.rt.texture },
        tBlur: { value: this.blurRtB.texture },
        tDepth: { value: this.rt.depthTexture },
        uTexel: { value: new THREE.Vector2(1 / this.rw, 1 / this.rh) },
        uAspect: { value: this.rw / this.rh },
        uNear: { value: 0.1 },
        uFar: { value: 160.0 },
        uNightAmt: { value: 0.0 },
        uSunsetAmt: { value: 0.0 },
        uLineScale: { value: 1.0 },
        uPaperAmt: { value: 0.014 },
        uInkStrength: { value: 0.62 },
        uCamDist: { value: 34.0 },
        uDofEnabled: { value: 1.0 },
        uFocalDist: { value: 34.0 },
        uRadialInner: { value: 0.21 },
        uRadialOuter: { value: 0.54 },
        uEllipseAspect: { value: 0.72 },
        uBandInnerY: { value: 0.24 },
        uBandOuterY: { value: 0.455 },
        uBandInnerX: { value: 0.41 },
        uBandOuterX: { value: 0.51 },
        uEdgeBlurX: { value: 0.74 },
        uUseFxaa: { value: 0.0 },
      },
      vertexShader: _INK_VERT,
      fragmentShader: _INK_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: true,
    });

    this.quadMesh = new THREE.Mesh(this.quadGeo, this.quadMat);
    this.quadMesh.frustumCulled = false;
    this.quadScene.add(this.quadMesh);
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

  _buildBlurRT(width, height) {
    return new THREE.WebGLRenderTarget(width, height, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: false,
      stencilBuffer: false,
      samples: 0,
    });
  }

  setEnabled(flag) {
    this.setInkEnabled(flag);
  }

  setInkEnabled(flag) {
    this.inkEnabled = Boolean(flag);
    this.enabled = this.inkEnabled;
    if (this.quadMat?.uniforms?.uInkStrength) {
      this.quadMat.uniforms.uInkStrength.value = this.inkEnabled ? 0.62 : 0.0;
    }
  }

  setDofEnabled(flag) {
    this.dofEnabled = Boolean(flag);
    if (this.quadMat?.uniforms?.uDofEnabled) {
      this.quadMat.uniforms.uDofEnabled.value = this.dofEnabled ? 1.0 : 0.0;
    }
  }

  setSize(width, height, dpr = 1, halfResInk = false, samples = 2) {
    if (!this.supported || !this.rt) return;
    const scale = halfResInk ? Math.max(0.6, dpr * 0.65) : dpr;
    const nextW = Math.max(2, Math.round(width * scale));
    const nextH = Math.max(2, Math.round(height * scale));
    const nextBw = Math.max(2, Math.round(nextW * 0.25));
    const nextBh = Math.max(2, Math.round(nextH * 0.25));
    const nextSamples = this._maxSamples > 0 ? Math.max(0, Math.min(this._maxSamples, samples | 0)) : 0;

    if (nextSamples !== this.samples) {
      const oldRT = this.rt;
      this.rw = nextW;
      this.rh = nextH;
      this.bw = nextBw;
      this.bh = nextBh;
      this.samples = nextSamples;
      this.rt = this._buildRT(nextW, nextH, nextSamples);
      this.blurRtA.setSize(nextBw, nextBh);
      this.blurRtB.setSize(nextBw, nextBh);
      this.quadMat.uniforms.tColor.value = this.rt.texture;
      this.quadMat.uniforms.tDepth.value = this.rt.depthTexture;
      this.quadMat.uniforms.uTexel.value.set(1 / nextW, 1 / nextH);
      this.quadMat.uniforms.uAspect.value = nextW / nextH;
      oldRT.depthTexture?.dispose?.();
      oldRT.dispose();
      return;
    }

    if (nextW === this.rw && nextH === this.rh) return;
    this.rw = nextW;
    this.rh = nextH;
    this.bw = nextBw;
    this.bh = nextBh;
    this.rt.setSize(nextW, nextH);
    this.blurRtA.setSize(nextBw, nextBh);
    this.blurRtB.setSize(nextBw, nextBh);
    this.quadMat.uniforms.uTexel.value.set(1 / nextW, 1 / nextH);
    this.quadMat.uniforms.uAspect.value = nextW / nextH;
  }

  _renderForeground(foregroundScene, camera) {
    if (!foregroundScene) return;
    const prevAutoClear = this.renderer.autoClear;
    try {
      this.renderer.autoClear = false;
      this.renderer.clearDepth();
      this.renderer.render(foregroundScene, camera);
    } finally {
      this.renderer.autoClear = prevAutoClear;
    }
  }

  render(scene, camera, opts = {}) {
    const safeOpts = opts || {};
    if (!this.supported || !this.rt) {
      this.renderer.setRenderTarget(null);
      this.renderer.render(scene, camera);
      this._renderForeground(safeOpts.foregroundScene, camera);
      return;
    }

    const nightAmt = Number(safeOpts.nightAmt) || 0;
    const sunsetAmt = Number(safeOpts.sunsetAmt) || 0;
    const camDist = Number(safeOpts.cameraDist) || 34;
    const spread = Number.isFinite(safeOpts.blurSpread) ? safeOpts.blurSpread : 2.45;

    const u = this.quadMat.uniforms;
    u.uNear.value = camera.near || 0.1;
    u.uFar.value = camera.far || 160;
    u.uNightAmt.value = nightAmt;
    u.uSunsetAmt.value = sunsetAmt;
    u.uCamDist.value = camDist;
    u.uAspect.value = this.rw / Math.max(1, this.rh);
    u.uLineScale.value = THREE.MathUtils.clamp(1.22 - (camDist - 12) * 0.015, 0.72, 1.24);
    u.uPaperAmt.value = this.inkEnabled ? 0.012 : 0.004;
    u.uUseFxaa.value = this.samples > 0 ? 0.0 : 1.0;
    u.uInkStrength.value = this.inkEnabled ? 0.62 : 0.0;
    u.uDofEnabled.value = this.dofEnabled ? 1.0 : 0.0;
    if (Number.isFinite(safeOpts.focalDist)) u.uFocalDist.value = safeOpts.focalDist;
    if (Number.isFinite(safeOpts.radialInner)) u.uRadialInner.value = safeOpts.radialInner;
    if (Number.isFinite(safeOpts.radialOuter)) u.uRadialOuter.value = safeOpts.radialOuter;
    if (Number.isFinite(safeOpts.ellipseAspect)) u.uEllipseAspect.value = safeOpts.ellipseAspect;
    if (Number.isFinite(safeOpts.bandInnerY)) u.uBandInnerY.value = safeOpts.bandInnerY;
    if (Number.isFinite(safeOpts.bandOuterY)) u.uBandOuterY.value = safeOpts.bandOuterY;
    if (Number.isFinite(safeOpts.bandInnerX)) u.uBandInnerX.value = safeOpts.bandInnerX;
    if (Number.isFinite(safeOpts.bandOuterX)) u.uBandOuterX.value = safeOpts.bandOuterX;
    if (Number.isFinite(safeOpts.edgeBlurX)) u.uEdgeBlurX.value = safeOpts.edgeBlurX;

    this.renderer.setRenderTarget(this.rt);
    this.renderer.clear();
    this.renderer.render(scene, camera);

    const prevShadowEnabled = this.renderer.shadowMap.enabled;
    const prevShadowAuto = this.renderer.shadowMap.autoUpdate;
    const prevShadowNeeds = this.renderer.shadowMap.needsUpdate;
    try {
      this.renderer.shadowMap.enabled = false;
      this.renderer.shadowMap.autoUpdate = false;

      if (this.dofEnabled || sunsetAmt > 0.05 || nightAmt > 0.08) {
        this.blurMat.uniforms.uHiBoost.value = 0.45 + sunsetAmt * 0.7 + nightAmt * 1.45;
        this.quadMesh.material = this.blurMat;

        this.blurMat.uniforms.tInput.value = this.rt.texture;
        this.blurMat.uniforms.uStep.value.set((spread * 1.25) / this.rw, 0);
        this.renderer.setRenderTarget(this.blurRtA);
        this.renderer.render(this.quadScene, this.quadCam);

        this.blurMat.uniforms.tInput.value = this.blurRtA.texture;
        this.blurMat.uniforms.uStep.value.set(0, (spread * 1.25) / this.rh);
        this.renderer.setRenderTarget(this.blurRtB);
        this.renderer.render(this.quadScene, this.quadCam);

        u.tBlur.value = this.blurRtB.texture;
      } else {
        u.tBlur.value = this.rt.texture;
      }

      this.quadMesh.material = this.quadMat;
      this.renderer.setRenderTarget(null);
      this.renderer.render(this.quadScene, this.quadCam);
      this._renderForeground(safeOpts.foregroundScene, camera);
    } finally {
      this.quadMesh.material = this.quadMat;
      this.renderer.shadowMap.enabled = prevShadowEnabled;
      this.renderer.shadowMap.autoUpdate = prevShadowAuto;
      this.renderer.shadowMap.needsUpdate = prevShadowNeeds;
    }
  }

  dispose() {
    if (this.rt) {
      this.rt.depthTexture?.dispose?.();
      this.rt.dispose();
    }
    this.blurRtA?.dispose?.();
    this.blurRtB?.dispose?.();
    this.quadGeo?.dispose?.();
    this.quadMat?.dispose?.();
    this.blurMat?.dispose?.();
  }
}
