import { POSTCARD_STAMP_MAP } from './constants.js';
import { DesktopBridge } from './desktopBridge.js';

/**
 * 复古和纸明信片生成器
 * 通用支持 Three.js WebGL 画布与 Sprite Stack Canvas 2D 画布，带 5 种可解锁纪念邮戳
 */

export function captureCanvasPostcardDataUrl(srcCanvas, options = {}) {
  const {
    title = '潮音町 · 海风电车记',
    caption = '听着海浪与哐当声，把一整座慢时光微缩进桌面里。',
    stampStyle = 'classic',
  } = options;

  const outW = 1200;
  const outH = 820;
  const card = document.createElement('canvas');
  card.width = outW;
  card.height = outH;
  const ctx = card.getContext('2d');

  // 1. 温暖米白和纸底纸
  const paperGrad = ctx.createLinearGradient(0, 0, outW, outH);
  paperGrad.addColorStop(0, '#fcf7ec');
  paperGrad.addColorStop(1, '#f4ebd7');
  ctx.fillStyle = paperGrad;
  ctx.fillRect(0, 0, outW, outH);

  // 轻微和纸纤维细线纹理
  ctx.strokeStyle = 'rgba(166, 145, 112, 0.08)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 65; i++) {
    const x1 = (i * 193) % outW;
    const y1 = (i * 97) % outH;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x1 + 36, y1 + ((i % 3) - 1) * 14);
    ctx.stroke();
  }

  // 外框细金棕线
  ctx.strokeStyle = '#d3c2a1';
  ctx.lineWidth = 3;
  ctx.strokeRect(20, 20, outW - 40, outH - 40);

  // 2. 裁切居中铺入渲染快照（Cover 算法，绝不变形拉伸）
  const photoX = 48;
  const photoY = 48;
  const photoW = outW - 96;
  const photoH = 608;

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(photoX, photoY, photoW, photoH, 12);
  ctx.clip();

  const srcAspect = srcCanvas.width / Math.max(1, srcCanvas.height);
  const dstAspect = photoW / photoH;
  let drawW, drawH, drawX, drawY;
  if (srcAspect > dstAspect) {
    drawH = photoH;
    drawW = photoH * srcAspect;
    drawX = photoX - (drawW - photoW) * 0.5;
    drawY = photoY;
  } else {
    drawW = photoW;
    drawH = photoW / srcAspect;
    drawX = photoX;
    drawY = photoY - (drawH - photoH) * 0.5;
  }
  ctx.drawImage(srcCanvas, drawX, drawY, drawW, drawH);

  // 胶片柔光晕影
  const vignette = ctx.createRadialGradient(
    photoX + photoW * 0.5,
    photoY + photoH * 0.5,
    photoW * 0.25,
    photoX + photoW * 0.5,
    photoY + photoH * 0.5,
    photoW * 0.72
  );
  vignette.addColorStop(0, 'rgba(255, 240, 215, 0)');
  vignette.addColorStop(1, 'rgba(38, 28, 20, 0.22)');
  ctx.fillStyle = vignette;
  ctx.fillRect(photoX, photoY, photoW, photoH);
  ctx.restore();

  // 相片内细描边
  ctx.strokeStyle = 'rgba(110, 86, 56, 0.25)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(photoX, photoY, photoW, photoH, 12);
  ctx.stroke();

  // 3. 底部左侧：标题与明信片寄语
  ctx.fillStyle = '#433326';
  ctx.font = 'bold 30px "Microsoft YaHei", "PingFang SC", serif';
  ctx.fillText(title, 54, 712);

  ctx.fillStyle = '#756250';
  ctx.font = '20px "Microsoft YaHei", "PingFang SC", sans-serif';
  ctx.fillText(caption, 54, 756);

  // 4. 底部右侧：特色纪念圆形邮戳
  drawPostmark(ctx, outW - 145, 725, stampStyle);

  return card.toDataURL('image/png');
}

export function capturePostcardDataUrl(renderer, scene, camera, options = {}) {
  renderer.render(scene, camera);
  return captureCanvasPostcardDataUrl(renderer.domElement, options);
}

function drawPostmark(ctx, cx, cy, stampStyle) {
  const stamp = POSTCARD_STAMP_MAP[stampStyle] || POSTCARD_STAMP_MAP.classic;
  const now = new Date();
  const dateStr = `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, '0')}.${String(now.getDate()).padStart(2, '0')}`;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.18);

  ctx.strokeStyle = stamp.color;
  ctx.fillStyle = stamp.color;
  ctx.lineWidth = 3;

  // 外双圆
  ctx.beginPath();
  ctx.arc(0, 0, 56, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(0, 0, 44, 0, Math.PI * 2);
  ctx.stroke();

  for (const ly of [-8, 8]) {
    ctx.beginPath();
    ctx.moveTo(-40, ly);
    ctx.lineTo(40, ly);
    ctx.stroke();
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 14px "Microsoft YaHei", sans-serif';
  ctx.fillText(stamp.topText, 0, -24);
  ctx.font = 'bold 12px monospace';
  ctx.fillText(dateStr, 0, 0);
  ctx.font = 'bold 11px sans-serif';
  ctx.fillText(stamp.subText, 0, 25);

  ctx.restore();
}

export function downloadDataUrl(dataUrl, filename = 'shiooto-postcard.png') {
  DesktopBridge.downloadDataUrl(dataUrl, filename);
}
