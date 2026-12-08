import * as THREE from 'three';
import { mergeStaticGroupByMaterial } from './meshBuilder.js';

const TIME_PRESETS = {
  day: {
    skyTop: new THREE.Color('#53b2f6'),
    skyMid: new THREE.Color('#a8e0ff'),
    skyBot: new THREE.Color('#fff6f0'),
    fog: new THREE.Color('#e4f5ff'),
    sunColor: new THREE.Color('#fff5dc'),
    sunIntensity: 2.45,
    sunPos: new THREE.Vector3(-9.5, 14, 7.5),
    hemiSky: new THREE.Color('#e8f4fa'),
    hemiGround: new THREE.Color('#c48a58'),
    hemiIntensity: 0.94,
    waterColor: new THREE.Color('#ffffff'),
    cloudColor: new THREE.Color('#ffffff'),
    beamColor: new THREE.Color('#fff8d4'),
    beamAlpha: 0.13,
    nightAmt: 0.0,
  },
  sunset: {
    skyTop: new THREE.Color('#7f5163'),
    skyMid: new THREE.Color('#cc7f68'),
    skyBot: new THREE.Color('#eed1aa'),
    fog: new THREE.Color('#deb398'),
    sunColor: new THREE.Color('#ffa260'),
    sunIntensity: 1.85,
    sunPos: new THREE.Vector3(-12, 6.5, 8.5),
    hemiSky: new THREE.Color('#f4c5a3'),
    hemiGround: new THREE.Color('#8c4c4e'),
    hemiIntensity: 0.76,
    waterColor: new THREE.Color('#dec2ab'),
    cloudColor: new THREE.Color('#f2cfb8'),
    beamColor: new THREE.Color('#ffc184'),
    beamAlpha: 0.11,
    nightAmt: 0.58,
  },
  night: {
    skyTop: new THREE.Color('#10172b'),
    skyMid: new THREE.Color('#1c2948'),
    skyBot: new THREE.Color('#2e3e63'),
    fog: new THREE.Color('#1b2642'),
    sunColor: new THREE.Color('#9ab6eb'),
    sunIntensity: 0.82,
    sunPos: new THREE.Vector3(-8, 12, -9),
    hemiSky: new THREE.Color('#466199'),
    hemiGround: new THREE.Color('#1b264a'),
    hemiIntensity: 0.56,
    waterColor: new THREE.Color('#5a7ba3'),
    cloudColor: new THREE.Color('#344269'),
    beamColor: new THREE.Color('#9eb8f2'),
    beamAlpha: 0.045,
    nightAmt: 1.0,
  },
};

function createCrescentMoonTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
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

export class AtmosphereSystem {
  constructor(scene, assets, waterMat) {
    this.scene = scene;
    this.assets = assets;
    this.waterMat = waterMat;

    this.timeMode = 'day';
    this.weatherMode = 'sakura';
    this.currentNightAmt = 0;
    this._timeConverged = false;
    this._envMaterials = [];
    this._cloudAccum = 0;
    this._weatherAccum = 0;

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
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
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
    });
    const skyDome = new THREE.Mesh(new THREE.SphereGeometry(78, 24, 16), this.skyMat);
    skyDome.raycast = () => {};
    scene.add(skyDome);

    this.envMaps = {};

    this.hemiLight = new THREE.HemisphereLight('#e8f4fa', '#c48a58', 0.94);
    scene.add(this.hemiLight);

    this.dirLight = new THREE.DirectionalLight('#fff5dc', 2.45);
    this.dirLight.position.copy(TIME_PRESETS.day.sunPos);
    this.dirLight.castShadow = true;
    this.dirLight.shadow.mapSize.width = 1024;
    this.dirLight.shadow.mapSize.height = 1024;
    this.dirLight.shadow.camera.near = 2;
    this.dirLight.shadow.camera.far = 52;
    const d = 10.2;
    this.dirLight.shadow.camera.left = -d;
    this.dirLight.shadow.camera.right = d;
    this.dirLight.shadow.camera.top = d;
    this.dirLight.shadow.camera.bottom = -d;
    this.dirLight.shadow.bias = -0.00055;
    this.dirLight.shadow.normalBias = 0.022;
    this._shadowTarget = new THREE.Object3D();
    scene.add(this._shadowTarget);
    this.dirLight.target = this._shadowTarget;
    this._shadowCenter = new THREE.Vector3(0, 0, 0);
    this._shadowHalf = d;
    this._sunOffset = TIME_PRESETS.day.sunPos.clone();
    scene.add(this.dirLight);

    // 2 盏轻量化非阴影暖光灯，白天主动隐藏避免多余像素光照计算
    this.townLights = [];
    for (const [lx, ly, lz] of [[-1.2, 2.2, 0.2], [1.8, 2.2, -0.8]]) {
      const pl = new THREE.PointLight('#ffbe6b', 0, 10, 1.6);
      pl.castShadow = false;
      pl.visible = false;
      pl.position.set(lx, ly, lz);
      scene.add(pl);
      this.townLights.push(pl);
    }

    scene.background = TIME_PRESETS.day.skyMid.clone();
    scene.fog = new THREE.FogExp2('#e4f5ff', 0.0022);

    // 1b. 夜晚繁星点阵 + 天空弯月
    const starCount = 220;
    const starPositions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const th = Math.random() * Math.PI * 2;
      const phi = Math.acos(Math.random() * 0.85 + 0.08);
      const r = 60 + Math.random() * 8;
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
    this.moonSprite.position.set(36, 17, -28);
    this.moonSprite.scale.set(4.5, 4.5, 1);
    this.moonSprite.raycast = () => {};
    scene.add(this.moonSprite);

    // 1c. 14 朵绕球悬浮飘动的 3D 云海团（InstancedMesh 单 Draw Call）
    this.cloudMat = new THREE.MeshLambertMaterial({
      color: '#ffffff',
      emissive: '#e8f4ff',
      emissiveIntensity: 0.22,
      transparent: true,
      opacity: 0.9,
    });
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
    scene.add(beamGroup);

    // 2. 漂浮天气粒子池（花瓣 / 雨滴 / 雪花 —— InstancedMesh 单 Draw Call）
    this.weatherParticles = [];
    this._dummy = new THREE.Object3D();
    this._weatherScale = new THREE.Vector3(1, 1, 1);

    const petalGeo = new THREE.BoxGeometry(0.09, 0.015, 0.06);
    this.petalMat = new THREE.MeshBasicMaterial({ color: '#f9bfd0', transparent: true, opacity: 0.9 });
    this.snowMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.88 });
    this.rainMat = new THREE.MeshBasicMaterial({ color: '#c4e4ff', transparent: true, opacity: 0.52 });

    this.weatherMesh = new THREE.InstancedMesh(petalGeo, this.petalMat, 110);
    this.weatherMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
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
      });
    }

    // 3. 夜晚萤火虫粒子（InstancedMesh 单 Draw Call）
    this.fireflies = [];
    const ffGeo = new THREE.SphereGeometry(0.036, 6, 6);
    this.ffMat = new THREE.MeshBasicMaterial({
      color: '#ffe985',
      transparent: true,
      opacity: 0,
    });
    this.fireflyMesh = new THREE.InstancedMesh(ffGeo, this.ffMat, 28);
    this.fireflyMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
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
  }

  initEnvironment(renderer) {
    if (!renderer || typeof THREE.PMREMGenerator !== 'function') return;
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
        this._envMaterials = [
          this.waterMat,
          this.assets?.mats?.steel,
          this.assets?.mats?.copper,
          this.assets?.mats?.onsenWater,
          this.assets?.mats?.windowWarm,
        ].filter(Boolean);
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
        m.envMap = tex;
        m.envMapIntensity = 0.65;
        m.needsUpdate = true;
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

  setWeatherMode(mode) {
    this.weatherMode = mode;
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

  _updateFxBucket(list, inst, dt, kind) {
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
      if (kind === 'steam') {
        fp.x += fp.vx * dt;
        fp.y += fp.vy * dt;
        fp.z += fp.vz * dt;
        const fade = prog < 0.62 ? 1.0 : Math.max(0.02, (1.0 - prog) / 0.38);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar((0.55 + prog * 1.25) * fade * fp.baseScale);
      } else if (kind === 'dust') {
        fp.x += fp.vx * dt;
        fp.y += fp.vy * dt;
        fp.z += fp.vz * dt;
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(Math.max(0.02, 1.0 - prog * prog));
      } else {
        fp.vy -= 1.05 * dt;
        fp.x += fp.vx * dt;
        fp.y += Math.max(-0.55, fp.vy) * dt;
        fp.z += fp.vz * dt;
        fp.rx += 3.5 * dt;
        fp.rz += 2.6 * dt;
        const fade = prog < 0.7 ? 1.0 : Math.max(0.02, (1.0 - prog) / 0.3);
        dummy.rotation.set(fp.rx, 0, fp.rz);
        dummy.scale.setScalar(fade);
      }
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

  update(dt, time) {
    const target = TIME_PRESETS[this.timeMode] || TIME_PRESETS.day;
    if (!this._timeConverged) {
      const lerpSpeed = Math.min(1, dt * 3.2);
      this.skyMat.uniforms.uTopColor.value.lerp(target.skyTop, lerpSpeed);
      this.skyMat.uniforms.uMidColor.value.lerp(target.skyMid, lerpSpeed);
      this.skyMat.uniforms.uBotColor.value.lerp(target.skyBot, lerpSpeed);
      this.scene.background.lerp(target.skyMid, lerpSpeed);
      this.scene.fog.color.lerp(target.fog, lerpSpeed);
      this.dirLight.color.lerp(target.sunColor, lerpSpeed);
      this.dirLight.intensity += (target.sunIntensity - this.dirLight.intensity) * lerpSpeed;
      this._sunOffset.lerp(target.sunPos, lerpSpeed);
      this._shadowTarget.position.copy(this._shadowCenter);
      this.dirLight.position.copy(this._shadowCenter).add(this._sunOffset);
      this.hemiLight.color.lerp(target.hemiSky, lerpSpeed);
      this.hemiLight.groundColor.lerp(target.hemiGround, lerpSpeed);
      this.hemiLight.intensity += (target.hemiIntensity - this.hemiLight.intensity) * lerpSpeed;
      this.waterMat.color.lerp(target.waterColor, lerpSpeed);
      this.cloudMat.color.lerp(target.cloudColor, lerpSpeed);
      this.sunBeamMat.uniforms.uColor.value.lerp(target.beamColor, lerpSpeed);
      this.sunBeamMat.uniforms.uOpacity.value += (target.beamAlpha - this.sunBeamMat.uniforms.uOpacity.value) * lerpSpeed;

      this.currentNightAmt += (target.nightAmt - this.currentNightAmt) * lerpSpeed;
      this.assets.setNightGlow(this.currentNightAmt);
      this.cloudMat.emissiveIntensity = Math.max(0, 1 - this.currentNightAmt) * 0.22;

      const plInt = this.currentNightAmt * 2.4;
      const plVis = plInt > 0.03;
      for (const pl of this.townLights) {
        pl.intensity = plInt;
        pl.visible = plVis;
      }

      if (
        Math.abs(target.nightAmt - this.currentNightAmt) < 0.0008 &&
        this._sunOffset.distanceToSquared(target.sunPos) < 1e-4
      ) {
        this.currentNightAmt = target.nightAmt;
        this._sunOffset.copy(target.sunPos);
        this.skyMat.uniforms.uTopColor.value.copy(target.skyTop);
        this.skyMat.uniforms.uMidColor.value.copy(target.skyMid);
        this.skyMat.uniforms.uBotColor.value.copy(target.skyBot);
        this.scene.background.copy(target.skyMid);
        this.scene.fog.color.copy(target.fog);
        this.dirLight.color.copy(target.sunColor);
        this.dirLight.intensity = target.sunIntensity;
        this.dirLight.position.copy(this._shadowCenter).add(this._sunOffset);
        this.hemiLight.color.copy(target.hemiSky);
        this.hemiLight.groundColor.copy(target.hemiGround);
        this.hemiLight.intensity = target.hemiIntensity;
        this.waterMat.color.copy(target.waterColor);
        this.cloudMat.color.copy(target.cloudColor);
        this.sunBeamMat.uniforms.uColor.value.copy(target.beamColor);
        this.sunBeamMat.uniforms.uOpacity.value = target.beamAlpha;
        this.assets.setNightGlow(this.currentNightAmt);
        this.cloudMat.emissiveIntensity = Math.max(0, 1 - this.currentNightAmt) * 0.22;
        const finalPlInt = this.currentNightAmt * 2.4;
        for (const pl of this.townLights) {
          pl.intensity = finalPlInt;
          pl.visible = finalPlInt > 0.03;
        }
        this._timeConverged = true;
      }
    }

    const nightSkyVis = this.currentNightAmt > 0.28;
    this.starField.visible = nightSkyVis;
    this.moonSprite.visible = nightSkyVis;
    if (nightSkyVis) {
      const nFade = Math.max(0, (this.currentNightAmt - 0.28) / 0.72);
      this.starMat.opacity = nFade * (0.68 + 0.25 * Math.sin(time * 1.9));
      this.moonMat.opacity = nFade * 0.92;
    }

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

    // 夜晚萤火虫漂浮与呼吸闪烁
    const showFirefly = this.currentNightAmt > 0.35;
    this.fireflyMesh.visible = showFirefly;
    if (showFirefly) {
      this.ffMat.opacity = Math.max(0, (this.currentNightAmt - 0.35) / 0.65) * (0.55 + 0.4 * Math.sin(time * 3.5));
      this._dummy.rotation.set(0, 0, 0);
      this._dummy.scale.set(1, 1, 1);
      for (let i = 0; i < this.fireflies.length; i++) {
        const f = this.fireflies[i];
        this._dummy.position.set(
          f.bx + Math.sin(time * 0.8 + f.phase) * 0.45,
          f.by + Math.sin(time * 1.3 + f.phase) * 0.25,
          f.bz + Math.cos(time * 0.7 + f.phase) * 0.45
        );
        this._dummy.updateMatrix();
        this.fireflyMesh.setMatrixAt(i, this._dummy.matrix);
      }
      this.fireflyMesh.instanceMatrix.needsUpdate = true;
    }

    // 天气粒子更新（樱花/雪花按 30Hz 节流上传矩阵，暴雨保持满帧丝滑）
    const activeWeather = this.weatherMode !== 'clear';
    this.weatherMesh.visible = activeWeather;
    if (activeWeather) {
      const weatherStep = this.weatherMode === 'rain' ? 0 : 0.032;
      this._weatherAccum += dt;
      if (this._weatherAccum >= weatherStep) {
        const wDt = this._weatherAccum;
        this._weatherAccum = 0;
        this._dummy.scale.copy(this._weatherScale);
        for (let i = 0; i < this.weatherParticles.length; i++) {
          const p = this.weatherParticles[i];
          if (this.weatherMode === 'rain') {
            p.y -= 7.8 * wDt;
            p.x -= 1.0 * wDt;
            this._dummy.rotation.set(0, 0, 0.14);
          } else if (this.weatherMode === 'snow') {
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
          if (p.y < 0.2) {
            p.y = 6.6 + Math.random() * 1.8;
            p.x = (Math.random() - 0.5) * 16;
            p.z = (Math.random() - 0.5) * 16;
          }
          this._dummy.position.set(p.x, p.y, p.z);
          this._dummy.updateMatrix();
          this.weatherMesh.setMatrixAt(i, this._dummy.matrix);
        }
        this.weatherMesh.instanceMatrix.needsUpdate = true;
      }
    }

    // 特效粒子池更新
    this._updateFxBucket(this.steamList, this.steamInst, dt, 'steam');
    this._updateFxBucket(this.petalFxList, this.petalFxInst, dt, 'petal');
    this._updateFxBucket(this.dustList, this.dustInst, dt, 'dust');
  }
}
