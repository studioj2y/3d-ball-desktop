import * as THREE from 'three';

function hashTex(x, y, seed = 11) {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) ^ 0x5bf03635;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function parseHexRgb(hex) {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  if (Number.isNaN(n)) return [180, 180, 180];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function clampByte(v) {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function createSeamlessCanvasTex(w, h, drawFn, opts = {}) {
  const {
    srgb = true,
    wrap = true,
    repeatX = 1,
    repeatY = 1,
    anisotropy = 4,
  } = opts;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  drawFn(ctx, w, h);

  const tex = new THREE.CanvasTexture(canvas);
  if (srgb) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.wrapS = wrap ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = wrap ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  if (repeatX !== 1 || repeatY !== 1) {
    tex.repeat.set(repeatX, repeatY);
  }
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 1. 和风和瓦楞纹（纵 8 列凹瓦槽 + 横 8 层搭接瓦缘 + 手涂釉色差）
 */
export function createRoofTileTextures(baseHex) {
  const [br, bg, bb] = parseHexRgb(baseHex);
  const size = 128;
  const cols = 8;
  const rows = 8;
  const colW = size / cols;
  const rowH = size / rows;

  const map = createSeamlessCanvasTex(size, size, ctx => {
    const img = ctx.createImageData(size, size);
    const data = img.data;
    for (let y = 0; y < size; y++) {
      const row = Math.floor(y / rowH);
      const rowFrac = (y % rowH) / rowH;
      for (let x = 0; x < size; x++) {
        const col = Math.floor(x / colW);
        const colFrac = (x % colW) / colW;
        const wave = Math.sin(colFrac * Math.PI);
        const rib = 0.86 + wave * 0.20;
        const overlap = rowFrac > 0.86 ? 0.66 : (rowFrac < 0.08 ? 1.07 : 1.0 - rowFrac * 0.08);
        const glaze = 1 + (hashTex(col, row, 19) - 0.5) * 0.14;
        const grain = 1 + (hashTex(x, y, 31) - 0.5) * 0.05;
        const k = rib * overlap * glaze * grain;
        const idx = (y * size + x) * 4;
        data[idx] = clampByte(br * k);
        data[idx + 1] = clampByte(bg * k);
        data[idx + 2] = clampByte(bb * k);
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, { srgb: true });

  const bumpMap = createSeamlessCanvasTex(size, size, ctx => {
    const img = ctx.createImageData(size, size);
    const data = img.data;
    for (let y = 0; y < size; y++) {
      const rowFrac = (y % rowH) / rowH;
      for (let x = 0; x < size; x++) {
        const colFrac = (x % colW) / colW;
        const wave = Math.sin(colFrac * Math.PI);
        const step = rowFrac > 0.88 ? 0.25 : 1.0 - rowFrac * 0.42;
        const v = clampByte(65 + wave * 125 * step);
        const idx = (y * size + x) * 4;
        data[idx] = v;
        data[idx + 1] = v;
        data[idx + 2] = v;
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, { srgb: false });

  return { map, bumpMap };
}

/**
 * 2. 手抹灰泥墙面肌理（细腻砂粒 + 墙脚岁月泛旧）
 */
export function createPlasterTextures(baseHex) {
  const [br, bg, bb] = parseHexRgb(baseHex);
  const size = 128;

  const map = createSeamlessCanvasTex(size, size, ctx => {
    const img = ctx.createImageData(size, size);
    const data = img.data;
    for (let y = 0; y < size; y++) {
      const patchY = Math.sin((y / size) * Math.PI * 4);
      const damp = y > size * 0.78 ? 1 - ((y - size * 0.78) / (size * 0.22)) * 0.08 : 1;
      for (let x = 0; x < size; x++) {
        const trowel = Math.sin((x / size) * Math.PI * 6 + patchY) * 0.035;
        const grit = (hashTex(x, y, 47) - 0.5) * 0.06;
        const k = (1 + trowel + grit) * damp;
        const idx = (y * size + x) * 4;
        data[idx] = clampByte(br * k);
        data[idx + 1] = clampByte(bg * k);
        data[idx + 2] = clampByte(bb * (k - (1 - damp) * 0.04));
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, { srgb: true });

  const bumpMap = createSeamlessCanvasTex(size, size, ctx => {
    const img = ctx.createImageData(size, size);
    const data = img.data;
    for (let y = 0; y < size; y++) {
      const patchY = Math.sin((y / size) * Math.PI * 4);
      for (let x = 0; x < size; x++) {
        const trowel = Math.sin((x / size) * Math.PI * 6 + patchY) * 28;
        const grit = (hashTex(x, y, 47) - 0.5) * 40;
        const v = clampByte(130 + trowel + grit);
        const idx = (y * size + x) * 4;
        data[idx] = v;
        data[idx + 1] = v;
        data[idx + 2] = v;
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, { srgb: false });

  return { map, bumpMap };
}

/**
 * 3. 原木拼接板材（板间深缝 + 柔顺年轮波纹）
 */
export function createWoodPlankTextures(baseHex, plankCount = 6, vertical = false) {
  const [br, bg, bb] = parseHexRgb(baseHex);
  const size = 128;
  const plankSpan = size / plankCount;

  const map = createSeamlessCanvasTex(size, size, ctx => {
    const img = ctx.createImageData(size, size);
    const data = img.data;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const across = vertical ? x : y;
        const along = vertical ? y : x;
        const pIdx = Math.floor(across / plankSpan);
        const seam = (across % plankSpan) < 2;
        const plankTone = 1 + (hashTex(pIdx, 5, 73) - 0.5) * 0.14;
        const grain = Math.sin(across * 0.65 + Math.sin(along * 0.08 + pIdx * 1.9) * 3.2) * 0.06;
        const fine = (hashTex(Math.floor(along * 0.5), across, 91) - 0.5) * 0.04;
        const k = seam ? 0.62 : (plankTone + grain + fine);
        const idx = (y * size + x) * 4;
        data[idx] = clampByte(br * k);
        data[idx + 1] = clampByte(bg * k);
        data[idx + 2] = clampByte(bb * k);
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, { srgb: true });

  const bumpMap = createSeamlessCanvasTex(size, size, ctx => {
    const img = ctx.createImageData(size, size);
    const data = img.data;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const across = vertical ? x : y;
        const along = vertical ? y : x;
        const seam = (across % plankSpan) < 2;
        const grain = Math.sin(across * 0.65 + Math.sin(along * 0.08) * 2.5) * 24;
        const v = seam ? 40 : clampByte(150 + grain);
        const idx = (y * size + x) * 4;
        data[idx] = v;
        data[idx + 1] = v;
        data[idx + 2] = v;
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, { srgb: false });

  return { map, bumpMap };
}

/**
 * 4. 砌石 / 路面砖 / 明治红砖（cliffStone | cobble | brick）
 */
export function createStoneMasonryTextures(baseHex, style = 'cliffStone') {
  const [br, bg, bb] = parseHexRgb(baseHex);
  const size = 128;
  const rows = style === 'brick' ? 8 : 5;
  const cols = style === 'brick' ? 4 : 4;
  const rowH = size / rows;
  const colW = size / cols;

  const evalCell = (x, y) => {
    const row = Math.floor(y / rowH);
    const rowLocal = y - row * rowH;
    const xShift = (row % 2 === 1) ? colW * 0.5 : 0;
    const xs = (x + xShift) % size;
    const col = Math.floor(xs / colW);
    const colLocal = xs - col * colW;
    const margin = style === 'cobble' ? 2.2 : 1.8;
    const isMortar = rowLocal < margin || colLocal < margin;
    return { row, col, isMortar };
  };

  const map = createSeamlessCanvasTex(size, size, ctx => {
    const img = ctx.createImageData(size, size);
    const data = img.data;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const { row, col, isMortar } = evalCell(x, y);
        const hBlock = hashTex(col, row, 107);
        const fine = (hashTex(x, y, 131) - 0.5) * 0.07;
        let mr, mg, mb;
        if (isMortar) {
          if (style === 'brick') {
            mr = 186; mg = 178; mb = 165;
          } else if (style === 'cliffStone' && hBlock < 0.28) {
            mr = br * 0.62; mg = bg * 0.72; mb = bb * 0.58;
          } else {
            mr = br * 0.68; mg = bg * 0.68; mb = bb * 0.67;
          }
        } else {
          const tint = 0.88 + hBlock * 0.24 + fine;
          mr = br * tint;
          mg = bg * tint;
          mb = bb * tint;
        }
        const idx = (y * size + x) * 4;
        data[idx] = clampByte(mr);
        data[idx + 1] = clampByte(mg);
        data[idx + 2] = clampByte(mb);
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, { srgb: true });

  const bumpMap = createSeamlessCanvasTex(size, size, ctx => {
    const img = ctx.createImageData(size, size);
    const data = img.data;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const { isMortar } = evalCell(x, y);
        const grit = (hashTex(x, y, 139) - 0.5) * 28;
        const v = isMortar ? 45 : clampByte(178 + grit);
        const idx = (y * size + x) * 4;
        data[idx] = v;
        data[idx + 1] = v;
        data[idx + 2] = v;
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, { srgb: false });

  return { map, bumpMap };
}

/**
 * 5. 自然地面（grass | sand | ballast）
 */
export function createGroundTextures(baseHex, style = 'grass') {
  const [br, bg, bb] = parseHexRgb(baseHex);
  const size = 128;

  const map = createSeamlessCanvasTex(size, size, ctx => {
    const img = ctx.createImageData(size, size);
    const data = img.data;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const n = hashTex(x, y, 211);
        const idx = (y * size + x) * 4;
        if (style === 'grass') {
          const clump = Math.sin(x * 0.14) * Math.cos(y * 0.14) * 0.05;
          const k = (n > 0.84 ? 1.11 : (n < 0.14 ? 0.89 : 1.0)) + clump;
          data[idx] = clampByte(br * k);
          data[idx + 1] = clampByte(bg * (k + 0.02));
          data[idx + 2] = clampByte(bb * (k - 0.02));
        } else if (style === 'sand') {
          const ripple = Math.sin(y * 0.35 + Math.sin(x * 0.12) * 1.4) * 0.04;
          const speck = n > 0.96 ? 1.1 : (n < 0.05 ? 0.9 : 1.0);
          const k = speck + ripple;
          data[idx] = clampByte(br * k);
          data[idx + 1] = clampByte(bg * k);
          data[idx + 2] = clampByte(bb * k);
        } else {
          const gx = Math.floor(x / 3);
          const gy = Math.floor(y / 3);
          const stone = hashTex(gx, gy, 241);
          const k = 0.78 + stone * 0.44;
          data[idx] = clampByte(br * k);
          data[idx + 1] = clampByte(bg * k);
          data[idx + 2] = clampByte(bb * k);
        }
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, { srgb: true });

  const bumpMap = createSeamlessCanvasTex(size, size, ctx => {
    const img = ctx.createImageData(size, size);
    const data = img.data;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let v = 128;
        if (style === 'grass') {
          v = clampByte(112 + hashTex(x, y, 223) * 70);
        } else if (style === 'sand') {
          v = clampByte(128 + Math.sin(y * 0.35 + Math.sin(x * 0.12) * 1.4) * 35);
        } else {
          v = clampByte(75 + hashTex(Math.floor(x / 3), Math.floor(y / 3), 241) * 150);
        }
        const idx = (y * size + x) * 4;
        data[idx] = v;
        data[idx + 1] = v;
        data[idx + 2] = v;
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, { srgb: false });

  return { map, bumpMap };
}

/**
 * 6. 和风木格栅窗（白天木格子玻璃质感 + 夜晚格栅透暖光 emissiveMap）
 */
export function createWindowGridTextures() {
  const size = 128;
  const drawGrid = (ctx, isEmissive) => {
    if (isEmissive) {
      const grad = ctx.createLinearGradient(0, 0, 0, size);
      grad.addColorStop(0, '#c89b44');
      grad.addColorStop(0.55, '#ffd478');
      grad.addColorStop(1, '#ffe49e');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = '#000000';
    } else {
      const glass = ctx.createLinearGradient(0, 0, size, size);
      glass.addColorStop(0, '#5d7488');
      glass.addColorStop(1, '#3d4c5c');
      ctx.fillStyle = glass;
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = '#4e3424';
    }

    // 外框
    ctx.fillRect(0, 0, size, 10);
    ctx.fillRect(0, size - 10, size, 10);
    ctx.fillRect(0, 0, 10, size);
    ctx.fillRect(size - 10, 0, 10, size);

    // 3x2 精致木窗棂
    for (const vx of [Math.round(size / 3), Math.round((size * 2) / 3)]) {
      ctx.fillRect(vx - 4, 0, 8, size);
    }
    ctx.fillRect(0, Math.round(size * 0.5) - 4, size, 8);
  };

  const map = createSeamlessCanvasTex(size, size, ctx => drawGrid(ctx, false), { srgb: true, wrap: false });
  const emissiveMap = createSeamlessCanvasTex(size, size, ctx => drawGrid(ctx, true), { srgb: true, wrap: false });
  return { map, emissiveMap };
}

/**
 * 7. 复古搪瓷站名牌「潮音町 · SHIO-OTO」
 */
export function createStationSignTexture() {
  return createSeamlessCanvasTex(256, 128, (ctx, w, h) => {
    ctx.fillStyle = '#f4eee0';
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = '#365164';
    ctx.fillRect(0, 0, w, 34);

    ctx.strokeStyle = '#47433c';
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, w - 6, h - 6);

    ctx.fillStyle = '#f2ede0';
    ctx.font = 'bold 14px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('SHIO-OTO STATION', w * 0.5, 18);

    ctx.fillStyle = '#2d2823';
    ctx.font = 'bold 40px "Microsoft YaHei", "PingFang SC", serif';
    ctx.fillText('潮 音 町', w * 0.5, 70);

    ctx.fillStyle = '#6c6256';
    ctx.font = '14px "Microsoft YaHei", sans-serif';
    ctx.fillText('← 汐见湾          灯塔前 →', w * 0.5, 106);
  }, { srgb: true, wrap: false });
}

/**
 * 8. 温泉旅馆门前「ゆ」字三幅暖帘
 */
export function createOnsenNorenTexture(baseHex = '#bd4f43') {
  const [br, bg, bb] = parseHexRgb(baseHex);
  return createSeamlessCanvasTex(128, 96, (ctx, w, h) => {
    ctx.fillStyle = `rgb(${br},${bg},${bb})`;
    ctx.fillRect(0, 0, w, h);

    // 轻微斜纹织物纹理
    ctx.fillStyle = 'rgba(255,245,230,0.06)';
    for (let y = 0; y < h; y += 4) {
      ctx.fillRect(0, y, w, 1);
    }

    // 顶部竹穿孔布边
    ctx.fillStyle = `rgb(${clampByte(br * 0.72)},${clampByte(bg * 0.72)},${clampByte(bb * 0.72)})`;
    ctx.fillRect(0, 0, w, 14);

    // 三幅暖帘缝隙
    ctx.fillStyle = '#2e1d19';
    ctx.fillRect(Math.round(w / 3) - 2, 14, 4, h - 14);
    ctx.fillRect(Math.round((w * 2) / 3) - 2, 14, 4, h - 14);

    // 中心米白圆章与「ゆ」
    ctx.fillStyle = '#f3ebd8';
    ctx.beginPath();
    ctx.arc(w * 0.5, 56, 17, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = `rgb(${br},${bg},${bb})`;
    ctx.font = 'bold 22px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('ゆ', w * 0.5, 57);
  }, { srgb: true, wrap: false });
}

/**
 * 9. 站台复古饮品自动贩卖机（陈列罐 + 微发光橱窗）
 */
export function createVendingTexture() {
  const drawMachine = (ctx, w, h, isEmissive) => {
    if (isEmissive) {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#bce6ff';
      ctx.fillRect(10, 14, w - 20, 62);
      ctx.fillStyle = '#ffcf70';
      ctx.fillRect(14, 86, 44, 14);
      return;
    }

    ctx.fillStyle = '#e8eef0';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#558aa8';
    ctx.fillRect(0, h - 38, w, 38);

    // 上部发光展示窗
    ctx.fillStyle = '#d9f0fc';
    ctx.fillRect(10, 14, w - 20, 62);
    const canCols = ['#d45c4c', '#e6b84c', '#589c72', '#4c82b8', '#e68c52'];
    for (let row = 0; row < 3; row++) {
      const sy = 20 + row * 19;
      for (let col = 0; col < 5; col++) {
        ctx.fillStyle = canCols[(row * 2 + col) % canCols.length];
        ctx.fillRect(15 + col * 14, sy, 9, 13);
      }
      ctx.fillStyle = '#566470';
      ctx.fillRect(10, sy + 14, w - 20, 2);
    }

    // 投币/按键区与取货槽
    ctx.fillStyle = '#f2ce6b';
    ctx.fillRect(14, 86, 44, 14);
    ctx.fillStyle = '#333b42';
    ctx.fillRect(68, 84, 14, 22);
    ctx.fillRect(14, h - 26, w - 28, 16);
  };

  const map = createSeamlessCanvasTex(96, 144, (ctx, w, h) => drawMachine(ctx, w, h, false), { srgb: true, wrap: false });
  const emissiveMap = createSeamlessCanvasTex(96, 144, (ctx, w, h) => drawMachine(ctx, w, h, true), { srgb: true, wrap: false });
  return { map, emissiveMap };
}
