import {
  gridToWorld,
  isCrossingTile,
  PORTAL_WEST,
  PORTAL_EAST,
} from '../railGraph.js';
import {
  VOX,
  FRAME_PX,
  BOARD_PX,
  MAX_LAYERS,
  WATER_LAYER,
  RAIL_LAYER,
  levelTopLayer,
  createCanvas,
  computeCoastDistances,
  createBowlBaseLayers,
  createBowlRimCanvas,
  bakeTileSlices,
  bakeSingleTileToBoard,
  bakeSingleTileStandalone,
  DynamicSpriteCache,
} from './sliceAtlas.js';
import { onTwos } from '../motionAndQuality.js';

const SKY_THEMES = {
  day: {
    bgTop: '#5cb8f5',
    bgMid: '#ace2ff',
    bgBot: '#fff3f0',
    cloudTop: 'rgba(255, 255, 255, 0.94)',
    cloudBot: 'rgba(218, 232, 252, 0.84)',
    tintAlpha: 0,
    tintColor: '#6b5c4c',
    sparkle: 'rgba(255, 255, 240, 0.94)',
    sunBeam: 'rgba(255, 249, 212, 0.24)',
  },
  sunset: {
    bgTop: '#43466c',
    bgMid: '#9a686e',
    bgBot: '#e4bc96',
    cloudTop: 'rgba(238, 198, 170, 0.78)',
    cloudBot: 'rgba(128, 92, 114, 0.68)',
    tintAlpha: 0.24,
    tintColor: '#5c3348',
    sparkle: 'rgba(255,216,152,0.72)',
    sunBeam: 'rgba(255, 196, 132, 0.18)',
  },
  night: {
    bgTop: '#0b1126',
    bgMid: '#182548',
    bgBot: '#2c385e',
    cloudTop: 'rgba(66, 82, 128, 0.56)',
    cloudBot: 'rgba(30, 40, 74, 0.68)',
    tintAlpha: 0.44,
    tintColor: '#121b38',
    sparkle: 'rgba(188,218,255,0.52)',
    sunBeam: 'rgba(145, 178, 248, 0.08)',
  },
};

const SPHERE_RADIUS_VX = 186;

function buildTriangleFacet(a, b, c, baseBand, spireTag = 0) {
  const cx = (a.vx + b.vx + c.vx) / 3;
  const cz = (a.vz + b.vz + c.vz) / 3;
  const zAvg = (a.z + b.z + c.z) / 3;

  const ux = b.vx - a.vx;
  const uz = b.vz - a.vz;
  const uh = b.z - a.z;
  const vx1 = c.vx - a.vx;
  const vz1 = c.vz - a.vz;
  const vh = c.z - a.z;

  // 外法线 (vx, vz, upZ)
  let nx = uz * vh - uh * vz1;
  let nz = uh * vx1 - ux * vh;
  let nh = ux * vz1 - uz * vx1;
  if (nx * cx + nz * cz + nh * (zAvg - 10) < 0) {
    nx = -nx;
    nz = -nz;
    nh = -nh;
  }
  const len = Math.hypot(nx, nz, nh) || 1;
  nx /= len;
  nz /= len;
  nh /= len;

  // 世界空间西北高光方向 (-0.64, -0.64, 0.42)
  const lightDot = nx * -0.64 + nz * -0.64 + nh * 0.42;
  return { verts: [a, b, c], cx, cz, zAvg, lightDot, baseBand, spireTag };
}

export class SpriteStackRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.retroCanvas = createCanvas(420, 260);
    this.retroCtx = this.retroCanvas.getContext('2d');
    this.bloomCanvas = createCanvas(260, 180);
    this.bloomCtx = this.bloomCanvas.getContext('2d');

    this.staticLayers = Array.from({ length: MAX_LAYERS }, () => createCanvas(BOARD_PX, BOARD_PX));
    this.emissiveLayers = Array.from({ length: MAX_LAYERS }, () => createCanvas(BOARD_PX, BOARD_PX));
    this.layerNonEmpty = new Uint8Array(MAX_LAYERS);
    this.emissiveNonEmpty = new Uint8Array(MAX_LAYERS);
    this.activeStaticZs = [];
    this.activeEmissiveZs = [];
    this._backdropCanvas = createCanvas(4, 4);
    this._backdropKey = '';

    this.bowlBaseLayers = createBowlBaseLayers();
    this.bowlRimCanvas = createBowlRimCanvas();
    this.coastDists = null;

    this.sprites = new DynamicSpriteCache();

    this.crossings = [];
    this.onsens = [];
    this.lighthouses = [];
    this.trees = [];
    this.cats = [];
    this.boats = [];
    this.villagers = [];
    this.seagulls = [];
    this.waterSparkles = [];
    this.lightSpots = []; // 地面暖光池位置
    this.stars = [];
    this.clouds = [];
    this.satellites = [];
    this.waterfallDrops = [];
    this.rockConeFacets = [];
    this.mossStrands = [];
    this.fxParticles = [];
    this.floatingBubbles = [];
    this.weatherParticles = [];
    this.fireflies = [];
    this.bouncingTiles = []; // Townscaper 弹性建造动画队列
    this.filmGrainCanvas = this.createFilmGrainCanvas();
    this.filmGrainPattern = null;

    this.initAmbientScene();
  }

  createFilmGrainCanvas() {
    const size = 160;
    const c = createCanvas(size, size);
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(size, size);
    const data = img.data;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let h = (x * 374761393 + y * 668265263) ^ 0x5bf03635;
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        const r = ((h ^ (h >>> 16)) >>> 0) / 4294967296;
        const idx = (y * size + x) * 4;
        if (r > 0.68) {
          data[idx] = 248;
          data[idx + 1] = 240;
          data[idx + 2] = 224;
          data[idx + 3] = Math.round((r - 0.68) * 32);
        } else if (r < 0.24) {
          data[idx] = 62;
          data[idx + 1] = 48;
          data[idx + 2] = 38;
          data[idx + 3] = Math.round((0.24 - r) * 36);
        } else {
          data[idx + 3] = 0;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
    return c;
  }

  drawMilkyWayBand(ctx, renderW, renderH, nightAmt) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, (nightAmt - 0.28) / 0.72) * 0.72;
    ctx.translate(renderW * 0.5, renderH * 0.42);
    ctx.rotate(-0.46);
    const bandGrad = ctx.createRadialGradient(0, 0, 12, 0, 0, Math.max(renderW, renderH) * 0.65);
    bandGrad.addColorStop(0, 'rgba(138, 165, 232, 0.20)');
    bandGrad.addColorStop(0.45, 'rgba(116, 132, 206, 0.11)');
    bandGrad.addColorStop(1, 'rgba(20, 30, 66, 0)');
    ctx.scale(1.8, 0.44);
    ctx.fillStyle = bandGrad;
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(renderW, renderH) * 0.65, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  drawFilmOverlay(ctx, renderW, renderH, zoomMul, nightAmt) {
    ctx.save();
    const cx = renderW * 0.5;
    const cy = renderH * 0.5;
    const maxR = Math.hypot(cx, cy);
    const vig = ctx.createRadialGradient(cx, cy, maxR * 0.50, cx, cy, maxR);
    vig.addColorStop(0, 'rgba(42, 32, 24, 0)');
    vig.addColorStop(1, nightAmt > 0.5 ? 'rgba(6, 9, 20, 0.34)' : 'rgba(105, 150, 210, 0.08)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, renderW, renderH);

    if (!this.filmGrainPattern) {
      this.filmGrainPattern = ctx.createPattern(this.filmGrainCanvas, 'repeat');
    }
    if (this.filmGrainPattern) {
      ctx.globalAlpha = nightAmt > 0.5 ? 0.34 : 0.14;
      ctx.fillStyle = this.filmGrainPattern;
      ctx.fillRect(0, 0, renderW, renderH);
    }
    ctx.restore();
  }

  initAmbientScene() {
    for (let i = 0; i < 85; i++) {
      this.weatherParticles.push({
        vx: (Math.random() - 0.5) * 320,
        vy: (Math.random() - 0.5) * 320,
        z: 14 + Math.random() * 52,
        phase: Math.random() * 6.28,
      });
    }
    for (let i = 0; i < 42; i++) {
      const isEdgeDust = i >= 26;
      const ang = ((i - 26) / 16) * Math.PI * 2 + Math.random() * 0.4;
      const rad = 148 + Math.random() * 44;
      this.fireflies.push({
        vx: isEdgeDust ? Math.cos(ang) * rad : (Math.random() - 0.5) * 250,
        vy: isEdgeDust ? Math.sin(ang) * rad : (Math.random() - 0.5) * 250,
        z: isEdgeDust ? (-20 + Math.random() * 68) : (22 + Math.random() * 24),
        phase: Math.random() * 6.28,
        isEdgeDust,
      });
    }
    const starColors = ['#ffe9b8', '#f4f6ff', '#b8d4ff'];
    for (let i = 0; i < 96; i++) {
      this.stars.push({
        xFrac: Math.random(),
        yFrac: Math.random() * 0.78,
        phase: Math.random() * 6.28,
        size: i % 5 === 0 ? 2 : 1,
        color: starColors[i % starColors.length],
        isCross: i < 12,
      });
    }
    // 天空云海（分远景与低空近景云团）
    for (let i = 0; i < 11; i++) {
      this.clouds.push({
        xFrac: (i / 11) + Math.random() * 0.08,
        yFrac: 0.14 + (i % 5) * 0.15 + Math.random() * 0.05,
        w: 110 + (i % 4) * 45,
        h: 32 + (i % 3) * 12,
        speed: 0.008 + (i % 3) * 0.004,
        layer: i % 2, // 0=背景云, 1=更低远方云海
      });
    }
    // 浮空岛下方 5 块轻缓漂浮碎岩（含小小草帽）
    this.satellites = [
      { vx: -124, vz: 96, z: -88, size: 11, grass: true, phase: 0.3 },
      { vx: 132, vz: 78, z: -112, size: 12, grass: true, phase: 1.9 },
      { vx: -92, vz: -118, z: -96, size: 9, grass: false, phase: 3.4 },
      { vx: 108, vz: -112, z: -148, size: 10, grass: true, phase: 4.9 },
      { vx: -28, vz: 136, z: -162, size: 8, grass: false, phase: 5.7 },
    ];
    // 南缘云瀑雾化下落粒子（直坠深锥底部雾池）
    for (let i = 0; i < 24; i++) {
      this.waterfallDrops.push({
        age: (i / 24) * 1.6,
        life: 1.6,
        ox: (Math.random() - 0.5) * 9,
      });
    }

    this.initRockConeGeometry();
  }

  initRockConeGeometry() {
    const N = 20;
    const ringDefs = [
      { z: WATER_LAYER - 1, baseR: 165.5, wobble: 0.25 },
      { z: -34, baseR: 148, wobble: 9.0 },
      { z: -102, baseR: 102, wobble: 11.0 },
      { z: -174, baseR: 46, wobble: 8.0 },
    ];

    const rings = ringDefs.map((def, ri) => {
      const pts = [];
      for (let i = 0; i < N; i++) {
        const a = (i / N) * Math.PI * 2;
        const n = Math.sin(a * 5 + ri * 1.1) * 0.6 + Math.cos(a * 9 - ri * 0.8) * 0.4;
        const r = def.baseR + n * def.wobble;
        pts.push({
          vx: Math.cos(a) * r,
          vz: Math.sin(a) * r,
          z: def.z,
        });
      }
      return pts;
    });

    const facets = [];
    for (let ri = 0; ri < rings.length - 1; ri++) {
      const topR = rings[ri];
      const botR = rings[ri + 1];
      for (let i = 0; i < N; i++) {
        const ni = (i + 1) % N;
        facets.push(buildTriangleFacet(topR[i], topR[ni], botR[i], ri));
        facets.push(buildTriangleFacet(topR[ni], botR[ni], botR[i], ri));
      }
    }

    const tip = { vx: 0, vz: 0, z: -232 };
    const lastRing = rings[rings.length - 1];
    for (let i = 0; i < N; i++) {
      const ni = (i + 1) % N;
      facets.push(buildTriangleFacet(lastRing[i], lastRing[ni], tip, 3));
    }

    // 3 处不对称侧垂浮石副锥，增强雕塑感
    const spurs = [
      { angle: 2.15, radial: 102, topZ: -38, tipZ: -158, rad: 34, dx: 8, dz: 6 },
      { angle: 4.15, radial: 96, topZ: -46, tipZ: -166, rad: 32, dx: -10, dz: -5 },
      { angle: 5.75, radial: 106, topZ: -34, tipZ: -144, rad: 30, dx: 7, dz: -8 },
    ];
    spurs.forEach((sp, sIdx) => {
      const cx0 = Math.cos(sp.angle) * sp.radial;
      const cz0 = Math.sin(sp.angle) * sp.radial;
      const basePts = [];
      const sides = 6;
      for (let k = 0; k < sides; k++) {
        const ka = (k / sides) * Math.PI * 2;
        const kr = sp.rad * (0.85 + Math.sin(ka * 3 + sIdx) * 0.15);
        basePts.push({
          vx: cx0 + Math.cos(ka) * kr,
          vz: cz0 + Math.sin(ka) * kr,
          z: sp.topZ,
        });
      }
      const spTip = { vx: cx0 + sp.dx, vz: cz0 + sp.dz, z: sp.tipZ };
      for (let k = 0; k < sides; k++) {
        const nk = (k + 1) % sides;
        facets.push(buildTriangleFacet(basePts[k], basePts[nk], spTip, 2, sIdx + 1));
      }
    });

    this.rockConeFacets = facets;

    // 上缘垂挂苍翠青苔帘
    this.mossStrands = [];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2 + 0.18;
      // 跳过南侧正中瀑布口 (a ≈ PI/2) 与西/东穿球通道 (a ≈ 0, PI)
      if (Math.abs(Math.sin(a) - 1) < 0.04) continue;
      if (Math.abs(Math.sin(a)) < 0.12) continue;
      const r = 162;
      const wAng = 0.08 + (i % 3) * 0.02;
      this.mossStrands.push({
        ax: Math.cos(a - wAng) * r,
        az: Math.sin(a - wAng) * r,
        bx: Math.cos(a + wAng) * r,
        bz: Math.sin(a + wAng) * r,
        cx: Math.cos(a) * (r - 8),
        cz: Math.sin(a) * (r - 8),
        topZ: WATER_LAYER - 1,
        botZ: -16 - (i % 4) * 7,
        phase: i * 1.1,
      });
    }
  }

  clearLayers(startZ = 0) {
    for (let z = startZ; z < MAX_LAYERS; z++) {
      this.layerNonEmpty[z] = 0;
      this.emissiveNonEmpty[z] = 0;
      this.staticLayers[z].getContext('2d').clearRect(0, 0, BOARD_PX, BOARD_PX);
      this.emissiveLayers[z].getContext('2d').clearRect(0, 0, BOARD_PX, BOARD_PX);
    }
  }

  bakeWorld(state) {
    this.clearLayers(0);
    // 拷贝预先生成好的水碗领环，避免耗时逐像素重建
    this.staticLayers[WATER_LAYER - 2].getContext('2d').drawImage(this.bowlBaseLayers[0], 0, 0);
    this.staticLayers[WATER_LAYER - 1].getContext('2d').drawImage(this.bowlBaseLayers[1], 0, 0);
    this.layerNonEmpty[WATER_LAYER - 2] = 1;
    this.layerNonEmpty[WATER_LAYER - 1] = 1;

    this.coastDists = computeCoastDistances(state);
    const skipCoords = new Set(this.bouncingTiles.map(bt => `${bt.gx},${bt.gz}`));

    for (let gz = 0; gz < state.size; gz++) {
      for (let gx = 0; gx < state.size; gx++) {
        bakeTileSlices(
          state,
          gx,
          gz,
          this.coastDists,
          this.staticLayers,
          this.emissiveLayers,
          this.layerNonEmpty,
          this.emissiveNonEmpty,
          skipCoords
        );
      }
    }
    this.staticLayers[WATER_LAYER].getContext('2d').drawImage(this.bowlRimCanvas, 0, 0);
    this.layerNonEmpty[WATER_LAYER] = 1;
    this.rebuildActiveLayerLists();
    this.rebuildDynamicMetadata(state);
  }

  rebuildActiveLayerLists() {
    this.activeStaticZs = [];
    this.activeEmissiveZs = [];
    for (let z = 0; z < MAX_LAYERS; z++) {
      if (this.layerNonEmpty[z]) this.activeStaticZs.push(z);
      if (this.emissiveNonEmpty[z]) this.activeEmissiveZs.push(z);
    }
  }

  /**
   * 极速脏块局部增量更新（单次点击仅重绘中心与四邻格，毫秒级完成）
   */
  updateDirtyTiles(state, centerGx, centerGz, landToggled = false, skipCoastRecompute = false) {
    if (!this.coastDists) {
      this.bakeWorld(state);
      return;
    }
    if (landToggled && !skipCoastRecompute) {
      this.coastDists = computeCoastDistances(state);
    }

    const skipCoords = new Set(this.bouncingTiles.map(bt => `${bt.gx},${bt.gz}`));
    const dirtyFull = [];
    const seen = new Set();
    const pushDirty = (tx, tz) => {
      if (!state.inBounds(tx, tz)) return;
      const k = `${tx},${tz}`;
      if (!seen.has(k)) {
        seen.add(k);
        dirtyFull.push([tx, tz]);
      }
    };

    pushDirty(centerGx, centerGz);
    pushDirty(centerGx + 1, centerGz);
    pushDirty(centerGx - 1, centerGz);
    pushDirty(centerGx, centerGz + 1);
    pushDirty(centerGx, centerGz - 1);

    let touchesRim = false;

    if (landToggled) {
      for (let tz = 0; tz < state.size; tz++) {
        for (let tx = 0; tx < state.size; tx++) {
          const k = `${tx},${tz}`;
          if (seen.has(k)) continue;
          if (Math.hypot(tx - centerGx, tz - centerGz) <= 4.2 && state.getTile(tx, tz).level === 0) {
            bakeSingleTileToBoard(
              state,
              tx,
              tz,
              this.coastDists,
              this.staticLayers,
              this.emissiveLayers,
              this.layerNonEmpty,
              this.emissiveNonEmpty,
              skipCoords.has(k)
            );
            if (Math.hypot(tx - 6.5, tz - 6.5) >= 4.8) touchesRim = true;
          }
        }
      }
    }

    for (const [tx, tz] of dirtyFull) {
      const k = `${tx},${tz}`;
      bakeSingleTileToBoard(
        state,
        tx,
        tz,
        this.coastDists,
        this.staticLayers,
        this.emissiveLayers,
        this.layerNonEmpty,
        this.emissiveNonEmpty,
        skipCoords.has(k)
      );
      if (Math.hypot(tx - 6.5, tz - 6.5) >= 4.8) touchesRim = true;
    }

    if (touchesRim) {
      this.staticLayers[WATER_LAYER].getContext('2d').drawImage(this.bowlRimCanvas, 0, 0);
      this.layerNonEmpty[WATER_LAYER] = 1;
    }

    this.rebuildActiveLayerLists();
    this.rebuildDynamicMetadata(state);
  }

  rebuildDynamicMetadata(state) {
    this.crossings = [];
    this.onsens = [];
    this.lighthouses = [];
    this.trees = [];
    this.cats = [];
    this.boats = [];
    this.villagers = [];
    this.waterSparkles = [];
    this.lightSpots = [];

    // 西/东穿球门环暖光池
    const westW = gridToWorld(PORTAL_WEST.gx, PORTAL_WEST.gz);
    const eastW = gridToWorld(PORTAL_EAST.gx, PORTAL_EAST.gz);
    this.lightSpots.push(
      { vx: (westW.wx - 0.5) * VOX, vz: westW.wz * VOX, z: RAIL_LAYER, r: 22 },
      { vx: (eastW.wx + 0.5) * VOX, vz: eastW.wz * VOX, z: RAIL_LAYER, r: 22 }
    );

    const seaCells = [];
    const roadCells = [];

    for (let gz = 0; gz < state.size; gz++) {
      for (let gx = 0; gx < state.size; gx++) {
        const tile = state.getTile(gx, gz);
        const { wx, wz } = gridToWorld(gx, gz);
        const vx = wx * VOX;
        const vz = wz * VOX;

        if (isCrossingTile(tile)) {
          const nsTrack = (tile.trackMask & 5) !== 0 && (tile.trackMask & 10) === 0;
          this.crossings.push({
            gx,
            gz,
            wx,
            wz,
            vx,
            vz,
            rot: nsTrack ? 0 : Math.PI / 2,
            closedAmt: 0,
            lastBellTime: -10,
          });
        }
        if (tile.building?.type === 'onsen' && tile.level >= 1) {
          const bz = levelTopLayer(tile.level) + 1;
          this.onsens.push({ gx, gz, vx, vz, baseZ: bz + 4, timer: Math.random() });
          this.lightSpots.push({ vx, vz, z: bz, r: 20 });
        }
        if (tile.building?.type === 'station' && tile.level >= 1) {
          this.lightSpots.push({ vx, vz, z: levelTopLayer(tile.level) + 1, r: 22 });
        }
        if (tile.building?.type === 'house' && tile.level >= 1) {
          this.lightSpots.push({ vx, vz, z: levelTopLayer(tile.level) + 1, r: 17 });
          if ((gx * 7 + gz * 13) % 3 === 0) {
            this.cats.push({ gx, gz, vx, vz, baseZ: levelTopLayer(tile.level) + 10 });
          }
        }
        if (tile.building?.type === 'shrine' && tile.level >= 1) {
          this.lightSpots.push({ vx, vz, z: levelTopLayer(tile.level) + 1, r: 16 });
        }
        if (tile.building?.type === 'lighthouse' && tile.level >= 1) {
          this.lighthouses.push({
            gx,
            gz,
            vx,
            vz,
            topZ: levelTopLayer(tile.level) + 22,
            phase: (gx + gz) * 0.7,
          });
        }
        if (tile.nature?.type === 'sakura' && tile.level >= 1) {
          this.trees.push({ gx, gz, vx, vz, baseZ: levelTopLayer(tile.level) + 10 });
        }
        if (tile.level === 0 && !tile.trackMask && !tile.road) {
          const distCenter = Math.hypot(vx, vz);
          if (distCenter < 142) {
            seaCells.push({ vx, vz });
            if ((gx * 5 + gz * 9) % 3 === 0) {
              this.waterSparkles.push({
                vx: vx + ((gx * 7) % 11) - 5,
                vz: vz + ((gz * 13) % 11) - 5,
                phase: gx * 0.8 + gz * 1.1,
              });
            }
          }
        }
        if (tile.road && tile.level >= 1 && !tile.trackMask) {
          roadCells.push({ vx, vz, z: levelTopLayer(tile.level) + 1 });
        }
      }
    }

    if (seaCells.length > 0) {
      const picks = [seaCells[1] || seaCells[0], seaCells[Math.floor(seaCells.length * 0.65)]].filter(Boolean);
      picks.slice(0, 2).forEach((sc, idx) => {
        this.boats.push({ vx: sc.vx, vz: sc.vz, phase: idx * 2.1, rot: idx * 1.3 + 0.4 });
      });
    }

    const maxV = Math.min(10, roadCells.length);
    for (let i = 0; i < maxV; i++) {
      const rc = roadCells[Math.floor((i * roadCells.length) / maxV)];
      this.villagers.push({
        cx: rc.vx,
        cz: rc.vz,
        z: rc.z,
        phase: i * 1.7,
        variant: i % this.sprites.villagers.length,
      });
    }

    this.seagulls = [0, 1, 2].map(i => ({
      cx: (i - 1) * 38,
      cz: i % 2 === 0 ? -42 : 44,
      radius: 44 + i * 10,
      z: 56 + i * 3,
      speed: 0.42 + i * 0.08,
      phase: i * 2.0,
    }));
  }

  /**
   * 触发 Townscaper 风格弹性膨胀/回弹动效
   */
  triggerTileBounce(state, gx, gz, kind = 'pop', customSnapshot = null, landToggled = false) {
    if (!this.coastDists || landToggled) {
      this.coastDists = computeCoastDistances(state);
    }
    let stand;
    if (kind === 'erase' && customSnapshot) {
      stand = customSnapshot;
    } else {
      stand = bakeSingleTileStandalone(state, gx, gz, this.coastDists);
    }

    // 替换同格旧动画
    this.bouncingTiles = this.bouncingTiles.filter(b => !(b.gx === gx && b.gz === gz));

    const { wx, wz } = gridToWorld(gx, gz);
    const vx = wx * VOX;
    const vz = wz * VOX;

    if (stand.maxZ >= stand.minZ) {
      const tile = state.getTile(gx, gz);
      const baseAnchorZ = tile && tile.level >= 1 ? WATER_LAYER + 1 : WATER_LAYER;
      this.bouncingTiles.push({
        gx,
        gz,
        vx,
        vz,
        kind,
        stand,
        baseAnchorZ,
        age: 0,
        duration: kind === 'erase' ? 0.24 : 0.42,
      });
    }

    // 伴随一圈柔和像素尘埃星点爆散
    const burstZ = Math.max(WATER_LAYER + 2, stand.maxZ > 0 ? stand.maxZ - 2 : RAIL_LAYER);
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      this.fxParticles.push({
        kind: 'dust',
        vx: vx + Math.cos(ang) * 6,
        vz: vz + Math.sin(ang) * 6,
        z: burstZ,
        dvx: Math.cos(ang) * 20,
        dvz: Math.sin(ang) * 20,
        dz: 6 + Math.random() * 6,
        age: 0,
        life: 0.48,
      });
    }

    this.updateDirtyTiles(state, gx, gz, landToggled, true);
  }

  captureTileSnapshot(state, gx, gz) {
    const dists = this.coastDists || computeCoastDistances(state);
    return bakeSingleTileStandalone(state, gx, gz, dists);
  }

  spawnSteam(vx, vz, z) {
    if (this.fxParticles.length > 95) return;
    this.fxParticles.push({
      kind: 'steam',
      vx: vx + (Math.random() - 0.5) * 4,
      vz: vz + (Math.random() - 0.5) * 4,
      z,
      dvx: (Math.random() - 0.5) * 3,
      dvz: (Math.random() - 0.5) * 3,
      dz: 6.5 + Math.random() * 2.5,
      age: 0,
      life: 1.5,
    });
  }

  burstPetals(vx, vz, z, count = 16) {
    for (let i = 0; i < count; i++) {
      if (this.fxParticles.length > 130) break;
      this.fxParticles.push({
        kind: 'petal',
        vx: vx + (Math.random() - 0.5) * 8,
        vz: vz + (Math.random() - 0.5) * 8,
        z,
        dvx: (Math.random() - 0.5) * 18,
        dvz: (Math.random() - 0.5) * 18,
        dz: -4.5 - Math.random() * 3,
        age: 0,
        life: 1.8,
      });
    }
  }

  spawnBubble(vx, vz, z, icon) {
    if (this.floatingBubbles.length > 20) this.floatingBubbles.shift();
    this.floatingBubbles.push({
      vx: vx + (Math.random() - 0.5) * 8,
      vz: vz + (Math.random() - 0.5) * 8,
      z,
      icon,
      age: 0,
      life: 1.9,
    });
  }

  updateEffects(dt, time, weatherMode, state) {
    // 更新 Townscaper 弹性动效队列；动画完成仅增量回写该单格，零重烘焙卡顿
    const finished = [];
    for (let i = this.bouncingTiles.length - 1; i >= 0; i--) {
      const b = this.bouncingTiles[i];
      b.age += dt;
      if (b.age >= b.duration) {
        finished.push(b);
        this.bouncingTiles.splice(i, 1);
      }
    }
    if (finished.length > 0 && state && this.coastDists) {
      let touchesRim = false;
      for (const bt of finished) {
        bakeSingleTileToBoard(
          state,
          bt.gx,
          bt.gz,
          this.coastDists,
          this.staticLayers,
          this.emissiveLayers,
          this.layerNonEmpty,
          this.emissiveNonEmpty,
          false
        );
        if (Math.hypot(bt.gx - 6.5, bt.gz - 6.5) >= 4.8) touchesRim = true;
      }
      if (touchesRim) {
        this.staticLayers[WATER_LAYER].getContext('2d').drawImage(this.bowlRimCanvas, 0, 0);
        this.layerNonEmpty[WATER_LAYER] = 1;
      }
      this.rebuildActiveLayerLists();
    }

    for (let i = this.floatingBubbles.length - 1; i >= 0; i--) {
      const b = this.floatingBubbles[i];
      b.age += dt;
      b.z += 12 * dt;
      if (b.age >= b.life) this.floatingBubbles.splice(i, 1);
    }

    for (const on of this.onsens) {
      on.timer += dt;
      if (on.timer >= 0.42) {
        on.timer = 0;
        this.spawnSteam(on.vx, on.vz + 6, on.baseZ);
      }
    }

    for (const c of this.clouds) {
      c.xFrac += c.speed * dt;
      if (c.xFrac > 1.25) c.xFrac = -0.25;
    }

    for (const wd of this.waterfallDrops) {
      wd.age += dt;
      if (wd.age >= wd.life) {
        wd.age = 0;
        wd.ox = (Math.random() - 0.5) * 9;
      }
    }

    for (let i = this.fxParticles.length - 1; i >= 0; i--) {
      const p = this.fxParticles[i];
      p.age += dt;
      if (p.age >= p.life) {
        this.fxParticles.splice(i, 1);
        continue;
      }
      p.vx += p.dvx * dt;
      p.vz += p.dvz * dt;
      p.z += p.dz * dt;
    }

    if (weatherMode !== 'clear') {
      for (const p of this.weatherParticles) {
        if (weatherMode === 'rain') {
          p.z -= 42 * dt;
          p.vx -= 6 * dt;
        } else if (weatherMode === 'snow') {
          p.z -= 6.2 * dt;
          p.vx += Math.sin(time * 1.4 + p.phase) * 3.5 * dt;
          p.vz += Math.cos(time * 1.1 + p.phase) * 3.0 * dt;
        } else {
          p.z -= 4.8 * dt;
          p.vx += (5.2 + Math.sin(time * 1.8 + p.phase) * 4.2) * dt;
          p.vz += Math.cos(time * 1.2 + p.phase) * 3.0 * dt;
        }
        if (p.z < 12) {
          p.z = 58 + Math.random() * 8;
          p.vx = (Math.random() - 0.5) * 290;
          p.vz = (Math.random() - 0.5) * 290;
        }
      }
    }
  }

  computeView(renderW, renderH, options, zoomMul = 1, bobOffsetPx = 0) {
    const cssMin = Math.min(renderW / Math.max(0.01, zoomMul), renderH / Math.max(0.01, zoomMul));
    const viewportFit = cssMin < 640 ? Math.max(0.52, cssMin / 620) : 1.0;
    return {
      cx: renderW * 0.5 + options.panX * zoomMul,
      cy: renderH * 0.475 + options.panY * zoomMul + bobOffsetPx,
      zoom: options.zoom * zoomMul * viewportFit,
      tiltSquash: options.tiltSquash,
      sliceStep: options.sliceStep,
      yaw: options.cameraYaw,
    };
  }

  projectLocal(vx, vz, z, view) {
    const c = Math.cos(view.yaw);
    const s = Math.sin(view.yaw);
    const rx = vx * c - vz * s;
    const ry = vx * s + vz * c;
    return {
      x: view.cx + rx * view.zoom,
      y: view.cy - z * view.sliceStep * view.zoom + ry * view.zoom * view.tiltSquash,
    };
  }

  projectUnderside(vx, vz, z, view) {
    const c = Math.cos(view.yaw);
    const s = Math.sin(view.yaw);
    const rx = vx * c - vz * s;
    const ry = vx * s + vz * c;
    const seamZ = WATER_LAYER - 1;
    const effZ = z >= seamZ ? z * view.sliceStep : seamZ * view.sliceStep + (z - seamZ) * 0.58;
    return {
      x: view.cx + rx * view.zoom,
      y: view.cy - effZ * view.zoom + ry * view.zoom * view.tiltSquash,
    };
  }

  drawLocalSlice(ctx, spriteCanvas, vx, vz, localRot, z, view, alpha = 1) {
    if (alpha <= 0.01) return;
    ctx.save();
    if (alpha < 0.999) ctx.globalAlpha *= alpha;
    ctx.translate(view.cx, view.cy - z * view.sliceStep * view.zoom);
    ctx.scale(view.zoom, view.zoom * view.tiltSquash);
    ctx.rotate(view.yaw);
    ctx.translate(vx, vz);
    ctx.rotate(localRot);
    ctx.drawImage(spriteCanvas, -spriteCanvas.width * 0.5, -spriteCanvas.height * 0.5);
    ctx.restore();
  }

  drawBoardLayer(ctx, layerCanvas, z, view) {
    ctx.save();
    ctx.translate(view.cx, view.cy - z * view.sliceStep * view.zoom);
    ctx.scale(view.zoom, view.zoom * view.tiltSquash);
    ctx.rotate(view.yaw);
    ctx.drawImage(layerCanvas, -BOARD_PX * 0.5, -BOARD_PX * 0.5);
    ctx.restore();
  }

  pickGridAtScreen(clientX, clientY, state, options) {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const view = this.computeView(rect.width, rect.height, options, 1, 0);

    const invCos = Math.cos(-view.yaw);
    const invSin = Math.sin(-view.yaw);

    const levelsToTest = [
      { minLv: 3, z: levelTopLayer(3) },
      { minLv: 2, z: levelTopLayer(2) },
      { minLv: 1, z: levelTopLayer(1) },
      { minLv: 0, z: WATER_LAYER },
    ];

    for (const test of levelsToTest) {
      const dx = sx - view.cx;
      const dy = sy - (view.cy - test.z * view.sliceStep * view.zoom);
      const ux = dx / view.zoom;
      const uy = dy / (view.zoom * view.tiltSquash);
      const vx = ux * invCos - uy * invSin;
      const vz = ux * invSin + uy * invCos;

      const mapX = vx + BOARD_PX * 0.5 - FRAME_PX;
      const mapY = vz + BOARD_PX * 0.5 - FRAME_PX;
      const gx = Math.floor(mapX / VOX);
      const gz = Math.floor(mapY / VOX);
      if (state.inBounds(gx, gz)) {
        const tile = state.getTile(gx, gz);
        if (tile.level >= test.minLv || test.minLv === 0) {
          return { gx, gz, vx, vz };
        }
      }
    }
    return null;
  }

  /**
   * 绘制云海团块（柔和分层圆角云）
   */
  drawCloud(ctx, cx, cy, w, h, topCol, botCol) {
    ctx.save();
    ctx.fillStyle = botCol;
    ctx.beginPath();
    ctx.roundRect(cx - w * 0.5, cy, w, h * 0.55, h * 0.28);
    ctx.fill();

    ctx.fillStyle = topCol;
    ctx.beginPath();
    ctx.arc(cx - w * 0.22, cy, h * 0.42, 0, Math.PI * 2);
    ctx.arc(cx + w * 0.04, cy - h * 0.12, h * 0.54, 0, Math.PI * 2);
    ctx.arc(cx + w * 0.26, cy + h * 0.04, h * 0.38, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  drawSatelliteRock(ctx, sat, view, nightAmt, time) {
    const sz = sat.z + Math.sin(time * 1.4 + sat.phase) * 2.4;
    const p = this.projectUnderside(sat.vx, sat.vz, sz, view);
    const s = sat.size * view.zoom;
    ctx.save();
    ctx.fillStyle = nightAmt > 0.5 ? '#3e4663' : '#7b6b5d';
    ctx.beginPath();
    ctx.moveTo(p.x - s * 0.58, p.y - s * 0.12);
    ctx.lineTo(p.x + s * 0.58, p.y - s * 0.12);
    ctx.lineTo(p.x + s * 0.28, p.y + s * 0.65);
    ctx.lineTo(p.x - s * 0.18, p.y + s * 0.78);
    ctx.closePath();
    ctx.fill();

    if (sat.grass) {
      ctx.fillStyle = nightAmt > 0.5 ? '#4c665d' : '#78a85c';
      ctx.fillRect(p.x - s * 0.54, p.y - s * 0.34, s * 1.08, s * 0.24);
    }
    ctx.restore();
  }

  drawWaterfallStream(ctx, view, nightAmt, time) {
    const topL = this.projectUnderside(-5.5, 162.5, WATER_LAYER, view);
    const topR = this.projectUnderside(5.5, 162.5, WATER_LAYER, view);
    const botL = this.projectUnderside(-3.6, 162.5, -146, view);
    const botR = this.projectUnderside(3.6, 162.5, -146, view);

    ctx.save();
    const fallGrad = ctx.createLinearGradient(topL.x, topL.y, botL.x, botL.y);
    if (nightAmt > 0.5) {
      fallGrad.addColorStop(0, 'rgba(135, 205, 240, 0.72)');
      fallGrad.addColorStop(0.7, 'rgba(105, 175, 225, 0.46)');
      fallGrad.addColorStop(1, 'rgba(180, 225, 255, 0.08)');
    } else {
      fallGrad.addColorStop(0, 'rgba(222, 249, 255, 0.85)');
      fallGrad.addColorStop(0.65, 'rgba(148, 224, 244, 0.65)');
      fallGrad.addColorStop(1, 'rgba(235, 252, 255, 0.14)');
    }
    ctx.fillStyle = fallGrad;
    ctx.beginPath();
    ctx.moveTo(topL.x, topL.y);
    ctx.lineTo(topR.x, topR.y);
    ctx.lineTo(botR.x, botR.y);
    ctx.lineTo(botL.x, botL.y);
    ctx.closePath();
    ctx.fill();

    // 瀑布流动水花条纹与底部云雾圈
    for (const wd of this.waterfallDrops) {
      const prog = wd.age / wd.life;
      const wz = WATER_LAYER - prog * 158;
      const p = this.projectUnderside(wd.ox, 163.2, wz, view);
      ctx.fillStyle = `rgba(240, 252, 255, ${0.78 * (1 - prog * 0.85)})`;
      const s = (1.8 + prog * 1.4) * view.zoom;
      ctx.fillRect(p.x - s * 0.5, p.y, s, s * 3.0);
    }

    const pPool = this.projectUnderside(0, 162.5, -148, view);
    for (let i = -2; i <= 2; i++) {
      const pr = (7 + Math.sin(time * 2.2 + i) * 1.8) * view.zoom;
      ctx.fillStyle = nightAmt > 0.5 ? 'rgba(180, 215, 250, 0.20)' : 'rgba(248, 253, 255, 0.45)';
      ctx.beginPath();
      ctx.arc(pPool.x + i * 5.2 * view.zoom, pPool.y + Math.abs(i) * 1.5 * view.zoom, pr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /**
   * 绘制深邃 3D 雕塑感浮空岛倒锥岩底（含三组侧垂石笋、垂挂青苔与瀑流）
   */
  drawFloatingRockCone(ctx, view, nightAmt, timeMode, time) {
    const sinY = Math.sin(view.yaw);
    const cosY = Math.cos(view.yaw);

    const farSats = [];
    const nearSats = [];
    for (const sat of this.satellites) {
      const ry = sat.vx * sinY + sat.vz * cosY;
      if (ry < 0) farSats.push({ sat, ry });
      else nearSats.push({ sat, ry });
    }
    farSats.sort((a, b) => a.ry - b.ry);
    nearSats.sort((a, b) => a.ry - b.ry);

    const fallRy = 162.5 * cosY;
    if (fallRy < -15) {
      this.drawWaterfallStream(ctx, view, nightAmt, time);
    }
    for (const item of farSats) {
      this.drawSatelliteRock(ctx, item.sat, view, nightAmt, time);
    }

    // Painter's Sort：按旋转深度 ry 从远到近绘制切面
    const sorted = this.rockConeFacets
      .map(f => ({
        f,
        depth: f.cx * sinY + f.cz * cosY + f.zAvg * 0.025,
      }))
      .sort((a, b) => a.depth - b.depth);

    const isSunset = timeMode === 'sunset';
    const isNight = nightAmt > 0.55;

    ctx.save();
    for (const { f } of sorted) {
      const t = Math.max(0, Math.min(1, f.lightDot * 0.5 + 0.5));
      const bandDark = 1 - f.baseBand * 0.105;

      let r, g, b;
      if (isNight) {
        r = (32 + t * 44) * bandDark;
        g = (38 + t * 50) * bandDark;
        b = (60 + t * 62) * bandDark;
      } else if (isSunset) {
        r = (76 + t * 114) * bandDark;
        g = (58 + t * 68) * bandDark;
        b = (78 + t * 24) * bandDark;
      } else {
        r = (108 + t * 92) * bandDark;
        g = (96 + t * 86) * bandDark;
        b = (118 + t * 58) * bandDark;
      }

      const col = `rgb(${Math.round(r)},${Math.round(g)},${Math.round(b)})`;
      const p0 = this.projectUnderside(f.verts[0].vx, f.verts[0].vz, f.verts[0].z, view);
      const p1 = this.projectUnderside(f.verts[1].vx, f.verts[1].vz, f.verts[1].z, view);
      const p2 = this.projectUnderside(f.verts[2].vx, f.verts[2].vz, f.verts[2].z, view);

      ctx.fillStyle = col;
      ctx.strokeStyle = col;
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // 垂挂上缘青苔帘（只画正面半圈）
    for (const m of this.mossStrands) {
      const mx = (m.ax + m.bx) * 0.5;
      const mz = (m.az + m.bz) * 0.5;
      const ry = mx * sinY + mz * cosY;
      if (ry < -12) continue;
      const sway = Math.sin(time * 1.8 + m.phase) * 2.2;
      const pA = this.projectUnderside(m.ax, m.az, m.topZ, view);
      const pB = this.projectUnderside(m.bx, m.bz, m.topZ, view);
      const pC = this.projectUnderside(m.cx + sway, m.cz, m.botZ, view);
      const light = mx + mz < 0;
      ctx.fillStyle = isNight ? (light ? '#3d5e48' : '#2d4638') : (light ? '#78bd66' : '#589652');
      ctx.beginPath();
      ctx.moveTo(pA.x, pA.y);
      ctx.lineTo(pB.x, pB.y);
      ctx.lineTo(pC.x, pC.y);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    if (fallRy >= -15) {
      this.drawWaterfallStream(ctx, view, nightAmt, time);
    }
    for (const item of nearSats) {
      this.drawSatelliteRock(ctx, item.sat, view, nightAmt, time);
    }
  }

  /**
   * 绘制球外渐隐天际轨道（从西出口 wx=-7.0 向 -10.4、东出口 wx=+7.0 向 +10.4 延伸并渐隐入云海）
   */
  drawPortalSkyTracks(ctx, view, alphaScale = 1) {
    const wz = -0.5 * VOX;
    for (const side of [-1, 1]) {
      const steps = 16;
      for (let i = 0; i < steps; i++) {
        const frac = i / steps;
        const nextFrac = (i + 1) / steps;
        const alpha = (1 - Math.pow(frac, 1.35)) * alphaScale;
        if (alpha <= 0.02) continue;

        const wx0 = side * (6.95 + frac * 3.35) * VOX;
        const wx1 = side * (6.95 + nextFrac * 3.35) * VOX;

        const pA = this.projectLocal(wx0, wz - 3.5, RAIL_LAYER, view);
        const pB = this.projectLocal(wx1, wz - 3.5, RAIL_LAYER, view);
        const pC = this.projectLocal(wx0, wz + 3.5, RAIL_LAYER, view);
        const pD = this.projectLocal(wx1, wz + 3.5, RAIL_LAYER, view);

        ctx.save();
        ctx.globalAlpha = alpha;
        // 桥木枕木与铁轨
        if (i % 2 === 0) {
          ctx.strokeStyle = '#6c4932';
          ctx.lineWidth = Math.max(1.5, 2.4 * view.zoom);
          ctx.beginPath();
          ctx.moveTo(pA.x, pA.y);
          ctx.lineTo(pC.x, pC.y);
          ctx.stroke();
        }
        ctx.strokeStyle = '#dce4ec';
        ctx.lineWidth = Math.max(1, 1.3 * view.zoom);
        ctx.beginPath();
        ctx.moveTo(pA.x, pA.y);
        ctx.lineTo(pB.x, pB.y);
        ctx.moveTo(pC.x, pC.y);
        ctx.lineTo(pD.x, pD.y);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  /**
   * 绘制透明玻璃球门环（isFront=false 为后半弧，true 为前半弧 + 温暖小门灯）
   */
  drawPortalRings(ctx, view, nightAmt, isFront) {
    const wz = -0.5 * VOX;
    for (const side of [-1, 1]) {
      const p = this.projectLocal(side * 167, wz, RAIL_LAYER + 4, view);
      const rx = 12 * view.zoom * (0.45 + 0.55 * Math.abs(Math.sin(view.yaw)));
      const ry = 14 * view.zoom;

      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.strokeStyle = isFront ? '#e3bd64' : '#9c7830';
      ctx.lineWidth = Math.max(2, 3.2 * view.zoom);
      ctx.beginPath();
      if (isFront) {
        ctx.ellipse(0, 0, Math.max(3, rx), ry, 0, -Math.PI * 0.5, Math.PI * 0.5);
      } else {
        ctx.ellipse(0, 0, Math.max(3, rx), ry, 0, Math.PI * 0.5, Math.PI * 1.5);
      }
      ctx.stroke();

      if (isFront) {
        // 门环顶部小信号灯
        ctx.fillStyle = nightAmt > 0.3 ? '#ffe073' : '#f4d36c';
        ctx.beginPath();
        ctx.arc(0, -ry, Math.max(2, 2.6 * view.zoom), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  renderFrame(time, dt, state, trains, options) {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (w <= 0 || h <= 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, Number(options.dprCap) || 1.5);

    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }

    const isRetro = options.pixelMode === 'retro';
    let targetCtx = this.ctx;
    let renderW = w;
    let renderH = h;
    let zoomMul = 1;

    if (isRetro) {
      const targetRW = Math.max(380, Math.round(w * 0.42));
      const targetRH = Math.max(240, Math.round(h * 0.42));
      if (this.retroCanvas.width !== targetRW || this.retroCanvas.height !== targetRH) {
        this.retroCanvas.width = targetRW;
        this.retroCanvas.height = targetRH;
      }
      targetCtx = this.retroCtx;
      renderW = targetRW;
      renderH = targetRH;
      zoomMul = targetRW / w;
    } else {
      targetCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    targetCtx.imageSmoothingEnabled = false;

    const nightAmt = options.timeMode === 'night' ? 1 : (options.timeMode === 'sunset' ? 0.55 : 0);
    const theme = SKY_THEMES[options.timeMode] || SKY_THEMES.day;

    // 1. 空中天空渐变与斜射暖光柱（离屏缓存，仅在画布尺寸或时段变化时重绘）
    const bdKey = `${renderW}x${renderH}:${options.timeMode || 'day'}`;
    if (this._backdropKey !== bdKey) {
      this._backdropKey = bdKey;
      this._backdropCanvas.width = renderW;
      this._backdropCanvas.height = renderH;
      const bctx = this._backdropCanvas.getContext('2d');
      const skyGrad = bctx.createLinearGradient(0, 0, 0, renderH);
      skyGrad.addColorStop(0, theme.bgTop);
      skyGrad.addColorStop(0.55, theme.bgMid || theme.bgTop);
      skyGrad.addColorStop(1, theme.bgBot);
      bctx.fillStyle = skyGrad;
      bctx.fillRect(0, 0, renderW, renderH);

      const beamGrad = bctx.createLinearGradient(0, 0, renderW * 0.75, renderH * 0.85);
      beamGrad.addColorStop(0, theme.sunBeam);
      beamGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      bctx.fillStyle = beamGrad;
      bctx.beginPath();
      bctx.moveTo(0, 0);
      bctx.lineTo(renderW * 0.42, 0);
      bctx.lineTo(renderW * 0.9, renderH);
      bctx.lineTo(renderW * 0.25, renderH);
      bctx.closePath();
      bctx.fill();
    }
    targetCtx.drawImage(this._backdropCanvas, 0, 0, renderW, renderH);

    if (nightAmt > 0.3) {
      this.drawMilkyWayBand(targetCtx, renderW, renderH, nightAmt);
      for (const st of this.stars) {
        const blink = 0.28 + 0.72 * Math.abs(Math.sin(time * 1.45 + st.phase));
        const sx = Math.round(st.xFrac * renderW);
        const sy = Math.round(st.yFrac * renderH);
        targetCtx.save();
        targetCtx.globalAlpha = blink * nightAmt * 0.9;
        targetCtx.fillStyle = st.color || '#fff6de';
        if (st.isCross) {
          const arm = Math.max(2, Math.round(3 * zoomMul));
          targetCtx.fillRect(sx - arm, sy, arm * 2 + 1, 1);
          targetCtx.fillRect(sx, sy - arm, 1, arm * 2 + 1);
        } else {
          targetCtx.fillRect(sx, sy, st.size, st.size);
        }
        targetCtx.restore();
      }
      // 右上角温柔弯月
      const mx = renderW * 0.82;
      const my = renderH * 0.16;
      targetCtx.save();
      targetCtx.globalAlpha = nightAmt * 0.92;
      targetCtx.fillStyle = '#fff0b8';
      targetCtx.beginPath();
      targetCtx.arc(mx, my, 22, 0, Math.PI * 2);
      targetCtx.fill();
      targetCtx.fillStyle = theme.bgTop;
      targetCtx.beginPath();
      targetCtx.arc(mx + 8, my - 5, 19, 0, Math.PI * 2);
      targetCtx.fill();
      targetCtx.restore();
    }

    // 云海（远处高云 + 低处云海）
    for (const c of this.clouds) {
      this.drawCloud(targetCtx, c.xFrac * renderW, c.yFrac * renderH, c.w * zoomMul, c.h * zoomMul, theme.cloudTop, theme.cloudBot);
    }

    // 让浮空岛轻轻随云海温柔上下呼吸浮动
    const bobOffsetPx = Math.sin(time * 1.15) * 3.5 * zoomMul;
    const view = this.computeView(renderW, renderH, options, zoomMul, bobOffsetPx);

    const sphereCenterY = view.cy - 4 * view.zoom;
    const sphereR = SPHERE_RADIUS_VX * view.zoom;

    // 2. 玻璃球后半球光学底影 & 后半赤道铜环
    targetCtx.save();
    const backGlow = targetCtx.createRadialGradient(
      view.cx - sphereR * 0.28,
      sphereCenterY - sphereR * 0.28,
      sphereR * 0.1,
      view.cx,
      sphereCenterY,
      sphereR
    );
    backGlow.addColorStop(0, nightAmt > 0.5 ? 'rgba(65, 92, 165, 0.16)' : 'rgba(255, 255, 255, 0.22)');
    backGlow.addColorStop(0.82, nightAmt > 0.5 ? 'rgba(35, 55, 115, 0.18)' : 'rgba(180, 224, 248, 0.14)');
    backGlow.addColorStop(1, nightAmt > 0.5 ? 'rgba(110, 155, 240, 0.34)' : 'rgba(255, 255, 255, 0.38)');
    targetCtx.fillStyle = backGlow;
    targetCtx.beginPath();
    targetCtx.arc(view.cx, sphereCenterY, sphereR, 0, Math.PI * 2);
    targetCtx.fill();

    // 赤道细铜框后半圈
    targetCtx.strokeStyle = 'rgba(196, 154, 72, 0.35)';
    targetCtx.lineWidth = Math.max(1.2, 1.8 * view.zoom);
    targetCtx.beginPath();
    targetCtx.ellipse(view.cx, sphereCenterY, sphereR, sphereR * view.tiltSquash * 0.72, 0, Math.PI, Math.PI * 2);
    targetCtx.stroke();
    targetCtx.restore();

    // 深邃 3D 浮空岛岩锥底部 + 副石笋 + 青苔 + 瀑布 + 悬浮碎岩
    this.drawFloatingRockCone(targetCtx, view, nightAmt, options.timeMode, time);

    // 3. 球外渐隐天际轨道 & 门环后半弧
    this.drawPortalSkyTracks(targetCtx, view, 0.9);
    this.drawPortalRings(targetCtx, view, nightAmt, false);

    // 4. 整理全部列车车厢（含各自基于超出玻璃球边缘的独立淡入淡出 alpha！）
    const activeCars = [];
    for (const tr of trains) {
      if (!tr.active) continue;
      const skinSprites = this.sprites.trains[tr.skinId] || this.sprites.trains.enoden;
      const carPositions = tr.getCarPositions(state);
      carPositions.forEach((cp, idx) => {
        const outsideDist = Math.max(0, Math.abs(cp.wx) - 6.95);
        const alpha = outsideDist > 0 ? Math.max(0, 1 - outsideDist / 3.0) : 1;
        if (alpha > 0.01) {
          activeCars.push({
            wx: cp.wx,
            wz: cp.wz,
            vx: cp.wx * VOX,
            vz: cp.wz * VOX,
            rot: Math.atan2(cp.tz, cp.tx),
            bounceZ: cp.bounceZ || 0,
            alpha,
            isLead: idx === 0,
            sprite: idx === 0 ? skinSprites.lead : skinSprites.rear,
          });
        }
      });
    }

    const rawSubSteps = Math.max(1, Math.min(3, Math.ceil(view.sliceStep / Math.max(0.35, view.tiltSquash))));
    const subSteps = (options.compactMode || (options.qualityTier && options.qualityTier <= 2)) ? 1 : rawSubSteps;

    // 5. 逐层 z = 0..MAX_LAYERS-1 堆叠渲染（静态岛屿 + 弹跳方块 + 电车 + 道口 + 生灵）
    for (let z = 0; z < MAX_LAYERS; z++) {
      if (this.layerNonEmpty[z]) {
        if (z > WATER_LAYER && subSteps > 1) {
          for (let s = subSteps - 1; s >= 1; s--) {
            this.drawBoardLayer(targetCtx, this.staticLayers[z], z - s / subSteps, view);
          }
        }
        this.drawBoardLayer(targetCtx, this.staticLayers[z], z, view);
      }

      // Townscaper 弹性膨胀回弹动画瓦片插层
      for (const bt of this.bouncingTiles) {
        if (z < bt.stand.minZ || z > bt.stand.maxZ || !bt.stand.flags[z] || !bt.stand.layers[z]) continue;
        const p = Math.min(1, bt.age / bt.duration);
        let sXY = 1;
        let sZ = 1;
        let alpha = 1;
        if (bt.kind === 'erase') {
          sXY = Math.max(0.05, 1 - p * 0.9);
          sZ = Math.max(0.05, 1 - p * 0.8);
          alpha = Math.max(0, 1 - p);
        } else {
          const intro = Math.min(1, p / 0.14);
          const env = Math.exp(-4.5 * p);
          sXY = intro * (1 + 0.24 * Math.sin(p * Math.PI * 2.5) * env);
          sZ = intro * (1 + 0.28 * Math.sin(p * Math.PI * 2.5 - 0.8) * env);
        }
        const zAnim = bt.baseAnchorZ + (z - bt.baseAnchorZ) * sZ;
        for (let s = subSteps - 1; s >= 0; s--) {
          if (s > 0 && z <= WATER_LAYER) continue;
          const zDraw = zAnim - s / subSteps;
          targetCtx.save();
          targetCtx.globalAlpha *= alpha;
          targetCtx.translate(view.cx, view.cy - zDraw * view.sliceStep * view.zoom);
          targetCtx.scale(view.zoom, view.zoom * view.tiltSquash);
          targetCtx.rotate(view.yaw);
          targetCtx.translate(bt.vx, bt.vz);
          targetCtx.scale(sXY, sXY);
          targetCtx.drawImage(bt.stand.layers[z], -VOX * 0.5, -VOX * 0.5);
          targetCtx.restore();
        }
      }

      // 动态海面闪光与小船
      if (z === WATER_LAYER) {
        targetCtx.fillStyle = theme.sparkle;
        for (const sp of this.waterSparkles) {
          if (Math.sin(time * 2.2 + sp.phase) > 0.38) {
            const p = this.projectLocal(sp.vx + Math.sin(time + sp.phase) * 2, sp.vz, z, view);
            targetCtx.fillRect(p.x, p.y, 1.5 * view.zoom, 0.9 * view.zoom);
          }
        }
        for (const b of this.boats) {
          const rock = Math.sin(time * 2 + b.phase) * 0.08;
          this.drawLocalSlice(targetCtx, this.sprites.boat[0], b.vx, b.vz, b.rot + rock, z, view);
        }
      }
      if (z >= WATER_LAYER + 1 && z <= WATER_LAYER + 4) {
        const dz = z - WATER_LAYER;
        for (const b of this.boats) {
          if (this.sprites.boat[dz]) {
            this.drawLocalSlice(targetCtx, this.sprites.boat[dz], b.vx, b.vz, b.rot, z, view);
          }
        }
      }

      // 电车接地柔影
      if (z === RAIL_LAYER && activeCars.length > 0) {
        for (const car of activeCars) {
          targetCtx.save();
          targetCtx.globalAlpha *= car.alpha;
          targetCtx.translate(view.cx, view.cy - z * view.sliceStep * view.zoom);
          targetCtx.scale(view.zoom, view.zoom * view.tiltSquash);
          targetCtx.rotate(view.yaw);
          targetCtx.translate(car.vx, car.vz);
          targetCtx.rotate(car.rot);
          targetCtx.fillStyle = 'rgba(20, 18, 16, 0.28)';
          targetCtx.fillRect(-9, -4, 18, 8);
          targetCtx.restore();
        }
      }

      // 电车本体切片（含独立进出球淡入淡出 alpha + 高层距插层防缝）
      for (const car of activeCars) {
        const dz = z - (RAIL_LAYER + Math.round(car.bounceZ));
        if (dz >= 0 && dz < 8) {
          for (let s = subSteps - 1; s >= 0; s--) {
            this.drawLocalSlice(targetCtx, car.sprite.base[dz], car.vx, car.vz, car.rot, z - s / subSteps, view, car.alpha);
          }
        }
      }

      // 7帧道口栏杆与双红灯
      const crDz = z - RAIL_LAYER;
      if (crDz >= 0 && crDz < 7) {
        for (const cr of this.crossings) {
          const frameIdx = Math.min(6, Math.max(0, Math.round(cr.closedAmt * 6)));
          for (let s = subSteps - 1; s >= 0; s--) {
            this.drawLocalSlice(targetCtx, this.sprites.crossingFrames[frameIdx][crDz], cr.vx, cr.vz, cr.rot, z - s / subSteps, view);
          }
          if (crDz === 5 && cr.closedAmt > 0.2) {
            const blink = Math.sin(time * 12) > 0;
            const pA = this.projectLocal(cr.vx - 8, cr.vz - 8, z, view);
            const pB = this.projectLocal(cr.vx + 8, cr.vz + 8, z, view);
            targetCtx.fillStyle = blink ? '#ff3a3a' : '#7a1919';
            targetCtx.fillRect(pA.x - view.zoom, pA.y - view.zoom, 2.2 * view.zoom, 2.2 * view.zoom);
            targetCtx.fillStyle = blink ? '#7a1919' : '#ff3a3a';
            targetCtx.fillRect(pB.x - view.zoom, pB.y - view.zoom, 2.2 * view.zoom, 2.2 * view.zoom);
          }
        }
      }

      // 小居民
      for (const v of this.villagers) {
        const dz = z - v.z;
        if (dz >= 0 && dz < 4) {
          const a = time * 0.9 + v.phase;
          const vx = v.cx + Math.cos(a) * 3.8;
          const vz = v.cz + Math.sin(a * 0.8) * 3.8;
          this.drawLocalSlice(targetCtx, this.sprites.villagers[v.variant][dz], vx, vz, 0, z, view);
        }
      }

      // 盘旋海鸥
      for (const g of this.seagulls) {
        const dz = z - g.z;
        if (dz >= 0 && dz < 2) {
          const a = time * g.speed + g.phase;
          const gx0 = g.cx + Math.cos(a) * g.radius;
          const gz0 = g.cz + Math.sin(a) * g.radius;
          const flapWave = Math.sin(onTwos(time, g.phase * 0.19) * 8 + g.phase);
          const frame = flapWave > 0.33 ? 0 : (flapWave < -0.33 ? 2 : 1);
          const yaw = a + Math.PI / 2;
          this.drawLocalSlice(targetCtx, this.sprites.gulls[frame][dz], gx0, gz0, yaw, z, view);
        }
      }
    }

    // 6. 夜间压暗 + 强化暖光地面光池 + 移动电车头灯光锥 + 1/4 Bloom + 锐利夜灯
    if (theme.tintAlpha > 0) {
      targetCtx.save();
      targetCtx.globalAlpha = theme.tintAlpha;
      targetCtx.fillStyle = theme.tintColor;
      targetCtx.fillRect(0, 0, renderW, renderH);
      targetCtx.restore();
    }

    if (nightAmt > 0.05) {
      // 6a. 建筑/门环地面暖光池
      targetCtx.save();
      targetCtx.globalCompositeOperation = 'lighter';
      for (const ls of this.lightSpots) {
        const p = this.projectLocal(ls.vx, ls.vz, ls.z, view);
        const rad = ls.r * view.zoom;
        const g = targetCtx.createRadialGradient(p.x, p.y, 1, p.x, p.y, rad);
        g.addColorStop(0, `rgba(255, 202, 108, ${0.28 * nightAmt})`);
        g.addColorStop(1, 'rgba(255, 202, 108, 0)');
        targetCtx.fillStyle = g;
        targetCtx.beginPath();
        targetCtx.arc(p.x, p.y, rad, 0, Math.PI * 2);
        targetCtx.fill();
      }
      // 6b. 移动电车前方头灯光锥（在等距倾斜平面对齐旋转）
      for (const car of activeCars) {
        if (!car.isLead) continue;
        const p = this.projectLocal(car.vx + Math.cos(car.rot) * 10, car.vz + Math.sin(car.rot) * 10, RAIL_LAYER + 2, view);
        const headAng = car.rot + view.yaw;
        const beamL = 32 * view.zoom;
        targetCtx.save();
        targetCtx.translate(p.x, p.y);
        targetCtx.scale(1, view.tiltSquash);
        targetCtx.rotate(headAng);
        const hg = targetCtx.createLinearGradient(0, 0, beamL, 0);
        hg.addColorStop(0, `rgba(255, 232, 145, ${0.34 * nightAmt * car.alpha})`);
        hg.addColorStop(1, 'rgba(255, 232, 145, 0)');
        targetCtx.fillStyle = hg;
        targetCtx.beginPath();
        targetCtx.moveTo(0, 0);
        targetCtx.lineTo(beamL, -10 * view.zoom);
        targetCtx.lineTo(beamL, 10 * view.zoom);
        targetCtx.closePath();
        targetCtx.fill();
        targetCtx.restore();
      }
      targetCtx.restore();

      // 6c. 1/4 分辨率降采样 Bloom 暖晕 + 原像素自发光叠加
      const bw = Math.max(120, Math.round(renderW * 0.25));
      const bh = Math.max(80, Math.round(renderH * 0.25));
      if (this.bloomCanvas.width !== bw || this.bloomCanvas.height !== bh) {
        this.bloomCanvas.width = bw;
        this.bloomCanvas.height = bh;
      }
      const bRatio = bw / renderW;
      const bView = {
        cx: view.cx * bRatio,
        cy: view.cy * bRatio,
        zoom: view.zoom * bRatio,
        tiltSquash: view.tiltSquash,
        sliceStep: view.sliceStep,
        yaw: view.yaw,
      };
      this.bloomCtx.clearRect(0, 0, bw, bh);
      this.bloomCtx.imageSmoothingEnabled = true;

      for (const z of this.activeEmissiveZs) {
        this.drawBoardLayer(this.bloomCtx, this.emissiveLayers[z], z, bView);
      }
      if (activeCars.length > 0) {
        for (let carOff = 0; carOff < 8; carOff++) {
          for (const car of activeCars) {
            const z = RAIL_LAYER + Math.round(car.bounceZ) + carOff;
            if (z >= 0 && z < MAX_LAYERS) {
              this.drawLocalSlice(this.bloomCtx, car.sprite.glow[carOff], car.vx, car.vz, car.rot, z, bView, car.alpha);
            }
          }
        }
      }

      targetCtx.save();
      targetCtx.imageSmoothingEnabled = true;
      targetCtx.globalCompositeOperation = 'lighter';
      targetCtx.globalAlpha = Math.min(0.80, nightAmt * 0.74);
      targetCtx.drawImage(this.bloomCanvas, 0, 0, renderW, renderH);
      targetCtx.restore();

      targetCtx.save();
      targetCtx.imageSmoothingEnabled = false;
      targetCtx.globalAlpha = Math.min(1, nightAmt * 1.05);
      for (const z of this.activeEmissiveZs) {
        this.drawBoardLayer(targetCtx, this.emissiveLayers[z], z, view);
      }
      if (activeCars.length > 0) {
        for (let carOff = 0; carOff < 8; carOff++) {
          for (const car of activeCars) {
            const z = RAIL_LAYER + Math.round(car.bounceZ) + carOff;
            if (z >= 0 && z < MAX_LAYERS) {
              this.drawLocalSlice(targetCtx, car.sprite.glow[carOff], car.vx, car.vz, car.rot, z, view, car.alpha);
            }
          }
        }
      }
      targetCtx.restore();
    }

    // 7. 灯塔旋转探照光束（先缩放后旋转，对齐等距倾斜水平面）
    for (const lh of this.lighthouses) {
      const p = this.projectLocal(lh.vx, lh.vz, lh.topZ, view);
      const beamAngle = time * 0.75 + lh.phase + view.yaw;
      const beamLen = 54 * view.zoom;
      targetCtx.save();
      targetCtx.translate(p.x, p.y);
      targetCtx.scale(1, view.tiltSquash);
      targetCtx.rotate(beamAngle);
      const g = targetCtx.createLinearGradient(0, 0, beamLen, 0);
      const alpha = 0.05 + nightAmt * 0.30;
      g.addColorStop(0, `rgba(255, 234, 150, ${alpha})`);
      g.addColorStop(0.55, `rgba(255, 224, 120, ${alpha * 0.35})`);
      g.addColorStop(1, 'rgba(255, 224, 120, 0)');
      targetCtx.fillStyle = g;
      targetCtx.beginPath();
      targetCtx.moveTo(0, 0);
      targetCtx.lineTo(beamLen, -16 * view.zoom);
      targetCtx.lineTo(beamLen, 16 * view.zoom);
      targetCtx.closePath();
      targetCtx.fill();
      targetCtx.restore();
    }

    // 8. 门环前半弧 + 粒子（蒸汽/花瓣/尘埃/天气/萤火虫）
    this.drawPortalRings(targetCtx, view, nightAmt, true);

    for (const fp of this.fxParticles) {
      const p = this.projectLocal(fp.vx, fp.vz, fp.z, view);
      const prog = fp.age / fp.life;
      if (fp.kind === 'steam') {
        targetCtx.fillStyle = `rgba(255, 255, 255, ${0.52 * (1 - prog)})`;
        const s = (2.1 + prog * 2.8) * view.zoom;
        targetCtx.fillRect(p.x - s * 0.5, p.y - s * 0.5, s, s);
      } else if (fp.kind === 'dust') {
        targetCtx.fillStyle = `rgba(255, 248, 224, ${0.85 * (1 - prog)})`;
        const s = 1.6 * view.zoom * (1 - prog * 0.4);
        targetCtx.fillRect(p.x - s * 0.5, p.y - s * 0.5, s, s);
      } else {
        targetCtx.fillStyle = `rgba(249, 183, 201, ${0.95 * (1 - prog)})`;
        const s = 1.8 * view.zoom;
        targetCtx.fillRect(p.x, p.y, s * 1.4, s);
      }
    }

    if (options.weatherMode !== 'clear') {
      for (const wp of this.weatherParticles) {
        const p = this.projectLocal(wp.vx, wp.vz, wp.z, view);
        if (options.weatherMode === 'rain') {
          targetCtx.fillStyle = 'rgba(195, 228, 255, 0.52)';
          targetCtx.fillRect(p.x, p.y, 1.1 * view.zoom, 7.5 * view.zoom);
        } else if (options.weatherMode === 'snow') {
          targetCtx.fillStyle = 'rgba(255, 255, 255, 0.88)';
          const s = 1.8 * view.zoom;
          targetCtx.fillRect(p.x, p.y, s, s);
        } else {
          targetCtx.fillStyle = 'rgba(249, 188, 208, 0.88)';
          const s = 1.8 * view.zoom;
          targetCtx.fillRect(p.x, p.y, s * 1.4, s);
        }
      }
    }

    if (nightAmt > 0.30) {
      for (const f of this.fireflies) {
        const fx = f.vx + Math.sin(time * (f.isEdgeDust ? 0.55 : 0.9) + f.phase) * (f.isEdgeDust ? 12 : 8);
        const fz = f.vz + Math.cos(time * (f.isEdgeDust ? 0.45 : 0.7) + f.phase) * (f.isEdgeDust ? 12 : 8);
        const p = this.projectLocal(fx, fz, f.z, view);
        const poseT = onTwos(time, f.phase * 0.17);
        const blink = 0.35 + 0.65 * Math.abs(Math.sin(poseT * 2.4 + f.phase));
        targetCtx.fillStyle = f.isEdgeDust
          ? `rgba(255, 234, 166, ${blink * nightAmt * 0.85})`
          : `rgba(255, 217, 120, ${blink * nightAmt})`;
        const s = (f.isEdgeDust ? 1.8 : 2.1) * view.zoom;
        targetCtx.fillRect(p.x, p.y, s, s);
      }
    }

    // 9. 透明玻璃球前半球光学质感（外圈 Fresnel 亮边、左上高光月牙、星夜星光紫蓝反光弧、右下回光）
    targetCtx.save();
    // 球体极细外圈反光亮边
    targetCtx.strokeStyle = nightAmt > 0.5 ? 'rgba(176, 206, 255, 0.50)' : 'rgba(255, 255, 255, 0.60)';
    targetCtx.lineWidth = Math.max(1.5, 2.2 * view.zoom);
    targetCtx.beginPath();
    targetCtx.arc(view.cx, sphereCenterY, sphereR, 0, Math.PI * 2);
    targetCtx.stroke();

    // 赤道细铜框前半圈（微透明，不影响中心岛景观）
    targetCtx.strokeStyle = 'rgba(214, 174, 96, 0.26)';
    targetCtx.lineWidth = Math.max(1.0, 1.4 * view.zoom);
    targetCtx.beginPath();
    targetCtx.ellipse(view.cx, sphereCenterY, sphereR, sphereR * view.tiltSquash * 0.72, 0, 0, Math.PI);
    targetCtx.stroke();

    // 左上角玻璃高光月牙 + 星夜淡淡银紫星光副弧
    targetCtx.strokeStyle = nightAmt > 0.5 ? 'rgba(206, 224, 255, 0.42)' : 'rgba(255, 255, 255, 0.46)';
    targetCtx.lineWidth = Math.max(3, 7 * view.zoom);
    targetCtx.lineCap = 'round';
    targetCtx.beginPath();
    targetCtx.arc(view.cx, sphereCenterY, sphereR * 0.89, Math.PI * 1.12, Math.PI * 1.42);
    targetCtx.stroke();

    if (nightAmt > 0.35) {
      targetCtx.strokeStyle = `rgba(182, 168, 255, ${0.24 * nightAmt})`;
      targetCtx.lineWidth = Math.max(2, 3.8 * view.zoom);
      targetCtx.beginPath();
      targetCtx.arc(view.cx, sphereCenterY, sphereR * 0.93, Math.PI * 1.54, Math.PI * 1.76);
      targetCtx.stroke();
    } else {
      targetCtx.strokeStyle = `rgba(255, 216, 236, ${0.30 * (1 - nightAmt / 0.35)})`;
      targetCtx.lineWidth = Math.max(2, 3.6 * view.zoom);
      targetCtx.beginPath();
      targetCtx.arc(view.cx, sphereCenterY, sphereR * 0.93, Math.PI * 1.54, Math.PI * 1.76);
      targetCtx.stroke();
    }

    // 左上高光旁晶莹星点反光
    targetCtx.fillStyle = nightAmt > 0.5 ? 'rgba(232, 240, 255, 0.65)' : 'rgba(255, 255, 255, 0.65)';
    targetCtx.beginPath();
    targetCtx.arc(
      view.cx + Math.cos(Math.PI * 1.48) * sphereR * 0.89,
      sphereCenterY + Math.sin(Math.PI * 1.48) * sphereR * 0.89,
      Math.max(2, 3.8 * view.zoom),
      0,
      Math.PI * 2
    );
    targetCtx.fill();

    // 右下角柔和天空折射回光
    targetCtx.strokeStyle = nightAmt > 0.5 ? 'rgba(138, 174, 242, 0.24)' : 'rgba(220, 244, 252, 0.24)';
    targetCtx.lineWidth = Math.max(2, 4 * view.zoom);
    targetCtx.beginPath();
    targetCtx.arc(view.cx, sphereCenterY, sphereR * 0.92, Math.PI * 0.12, Math.PI * 0.36);
    targetCtx.stroke();
    targetCtx.restore();

    // 10. 站台旅人与互动气泡
    for (const b of this.floatingBubbles) {
      const p = this.projectLocal(b.vx, b.vz, b.z, view);
      const prog = b.age / b.life;
      const alpha = prog < 0.2 ? prog / 0.2 : Math.max(0, 1 - (prog - 0.55) / 0.45);
      targetCtx.save();
      targetCtx.globalAlpha = alpha;
      const r = Math.max(9, 8 * view.zoom);
      targetCtx.fillStyle = 'rgba(252, 248, 240, 0.94)';
      targetCtx.strokeStyle = 'rgba(143, 114, 84, 0.45)';
      targetCtx.lineWidth = 1.2;
      targetCtx.beginPath();
      targetCtx.roundRect(p.x - r, p.y - r, r * 2, r * 1.85, r * 0.65);
      targetCtx.fill();
      targetCtx.stroke();
      targetCtx.font = `${Math.round(r * 1.15)}px sans-serif`;
      targetCtx.textAlign = 'center';
      targetCtx.textBaseline = 'middle';
      targetCtx.fillText(b.icon, p.x, p.y - r * 0.05);
      targetCtx.restore();
    }

    // 10.5 复古胶片纸纹微粒与柔暗角
    this.drawFilmOverlay(targetCtx, renderW, renderH, zoomMul, nightAmt);

    // 11. 建造语义化悬停选框（填色 + 描边）
    if (options.hoverCell && !options.hideHover) {
      const { gx, gz } = options.hoverCell;
      const tile = state.getTile(gx, gz);
      if (tile) {
        const { wx, wz } = gridToWorld(gx, gz);
        const hz = levelTopLayer(tile.level) + 0.5;
        const prev = options.hoverPreview;
        targetCtx.save();
        targetCtx.translate(view.cx, view.cy - hz * view.sliceStep * view.zoom);
        targetCtx.scale(view.zoom, view.zoom * view.tiltSquash);
        targetCtx.rotate(view.yaw);
        if (prev?.fillRgba) {
          targetCtx.fillStyle = prev.fillRgba;
          targetCtx.fillRect(wx * VOX - VOX * 0.5, wz * VOX - VOX * 0.5, VOX, VOX);
        }
        targetCtx.strokeStyle = prev?.colorHex || 'rgba(255, 255, 255, 0.95)';
        targetCtx.lineWidth = 1.6 / view.zoom;
        targetCtx.strokeRect(wx * VOX - VOX * 0.5, wz * VOX - VOX * 0.5, VOX, VOX);
        targetCtx.restore();
      }
    }

    if (isRetro) {
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.ctx.imageSmoothingEnabled = false;
      this.ctx.drawImage(this.retroCanvas, 0, 0, w, h);
    }
  }
}
