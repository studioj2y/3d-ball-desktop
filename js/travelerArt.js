/**
 * 旅人头像与双画风收藏明信片合成引擎
 * - 接入由 pack_traveler_art.py 打包内嵌的高质量手绘吉卜力水彩 & 16-bit 像素插画（TRAVELER_ART_DATA、SCENE_ART_DATA）
 * - 使用异步图像解码合成 720×490 高清明信片（带和纸纤维/星夜像素相框、头像印章、旅人语录与纪念邮戳）
 */

import { TRAVELER_ART_DATA, SCENE_ART_DATA } from './travelerArtData.js';

export const TRAVELER_CARD_META = {
  wish_loop_bridge: {
    id: 'wish_loop_bridge',
    traveler: '背包客小凪',
    cardTitle: '海风栈桥与第一班电车',
    quote: '「当车轮碾过海上长桥，咸咸的海风一下子吹进了车厢。」',
    badge: '海风初遇 · 01',
  },
  wish_crossing_sakura: {
    id: 'wish_crossing_sakura',
    traveler: '胶片少女小葵',
    cardTitle: '落樱道口的三十六张底片',
    quote: '「叮当叮当声响起，正好有一瓣粉色掉在快门落下的瞬间。」',
    badge: '海风初遇 · 02',
  },
  wish_first_switch: {
    id: 'wish_first_switch',
    traveler: '站务员阿健',
    cardTitle: '两轨相逢的分岔站台',
    quote: '「拉动道岔杆的那一秒，岛的另一端也有了会合的终点。」',
    badge: '海风初遇 · 03',
  },
  wish_tunnel_sea: {
    id: 'wish_tunnel_sea',
    traveler: '铁道迷老周',
    cardTitle: '穿过红砖山洞便是晴海',
    quote: '「黑暗轰鸣不过十秒，眼前骤然摊开整片碎金般的波光。」',
    badge: '町屋烟火 · 04',
  },
  wish_ramen_station: {
    id: 'wish_ramen_station',
    traveler: '贪吃旅人阿福',
    cardTitle: '下车三步就闻见的豚骨香',
    quote: '「提灯还没全亮，老街两层的拉面窗已经冒着白呼呼的热气啦！」',
    badge: '町屋烟火 · 05',
  },
  wish_onsen_lighthouse: {
    id: 'wish_onsen_lighthouse',
    traveler: '温泉画家悠太',
    cardTitle: '山巅鸟居、汤池与灯塔光',
    quote: '「把画架支在雾气边上，刚好接住山海角落投来的一束暖光。」',
    badge: '町屋烟火 · 06',
  },
  wish_dual_loop: {
    id: 'wish_dual_loop',
    traveler: '夜市掌柜阿梅',
    cardTitle: '灯火夜市的双车擦肩夜',
    quote: '「两盏鹅黄车灯交错而过时，整条商店街的风铃都会跟着响。」',
    badge: '全岛物语 · 07',
  },
  wish_four_flora: {
    id: 'wish_four_flora',
    traveler: '花艺师小晴',
    cardTitle: '在同一阵风里绽放的四季',
    quote: '「樱、松、红枫与野花挤在红桥边上，连日历都舍不得翻页。」',
    badge: '全岛物语 · 08',
  },
  wish_summer_festival: {
    id: 'wish_summer_festival',
    traveler: '烟火师阿夏',
    cardTitle: '红白灯火与海湾夏夜',
    quote: '「当整条町屋街一同点亮灯笼，海风里就开出了第一朵夏夜花火。」',
    badge: '全岛物语 · 09',
  },
  wish_grand_town: {
    id: 'wish_grand_town',
    traveler: '站长喵丸',
    cardTitle: '玻璃球里的云端潮音国',
    quote: '「喵～这颗被云朵托起的小小世界，永远为您留着靠窗座位。」',
    badge: '全岛物语 · 10',
  },
};

const _taCardCache = new Map();
const _taCardPromises = new Map();

export function getTravelerMeta(wishId) {
  return TRAVELER_CARD_META[wishId] || TRAVELER_CARD_META.wish_loop_bridge;
}

export function getTravelerAvatarUrl(wishId, style = '3d') {
  const normStyle = style === 'ss' ? 'ss' : '3d';
  const entry = TRAVELER_ART_DATA[wishId] || TRAVELER_ART_DATA.wish_loop_bridge;
  return entry?.[normStyle]?.avatar || '';
}

function _taLoadDecodedImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = async () => {
      if (typeof img.decode === 'function') {
        try {
          await img.decode();
        } catch {
          // 忽略 decode 抛错，onload 已完成即可绘制
        }
      }
      resolve(img);
    };
    img.onerror = () => reject(new Error('Failed to load traveler illustration'));
    img.src = src;
  });
}

function _taWrapLines(ctx, text, maxW) {
  const lines = [];
  let cur = '';
  for (const ch of text) {
    if (ctx.measureText(cur + ch).width > maxW && cur.length > 0) {
      lines.push(cur);
      cur = ch;
    } else {
      cur += ch;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

function _taDrawImageCover(ctx, img, dx, dy, dw, dh) {
  const srcRatio = img.width / Math.max(1, img.height);
  const dstRatio = dw / Math.max(1, dh);
  let sx = 0;
  let sy = 0;
  let sw = img.width;
  let sh = img.height;
  if (srcRatio > dstRatio) {
    sw = img.height * dstRatio;
    sx = (img.width - sw) * 0.5;
  } else {
    sh = img.width / dstRatio;
    sy = (img.height - sh) * 0.5;
  }
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
}

function _taDrawWatercolorPostcard(meta, sceneImg, avatarImg) {
  const outW = 720;
  const outH = 490;
  const card = document.createElement('canvas');
  card.width = outW;
  card.height = outH;
  const ctx = card.getContext('2d');

  // 1. 温润米白水彩棉纸底板
  const bg = ctx.createLinearGradient(0, 0, outW, outH);
  bg.addColorStop(0, '#fdf9ef');
  bg.addColorStop(0.55, '#faf3e2');
  bg.addColorStop(1, '#f3e7cf');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, outW, outH);

  // 手工和纸浅金丝绒纤维
  ctx.strokeStyle = 'rgba(170, 146, 110, 0.085)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 48; i++) {
    const lx = (i * 197 + 23) % outW;
    const ly = (i * 113 + 17) % outH;
    ctx.beginPath();
    ctx.moveTo(lx, ly);
    ctx.lineTo(lx + 30, ly + ((i % 3) - 1) * 9);
    ctx.stroke();
  }

  // 外双线框与角饰
  ctx.strokeStyle = '#d3bfa0';
  ctx.lineWidth = 2.5;
  ctx.strokeRect(14, 14, outW - 28, outH - 28);
  ctx.strokeStyle = 'rgba(182, 152, 114, 0.35)';
  ctx.lineWidth = 1;
  ctx.strokeRect(20, 20, outW - 40, outH - 40);

  // 2. 主插画画框（带柔影与水彩护眼内高光）
  const sx = 32;
  const sy = 28;
  const sw = outW - 64;
  const sh = 338;

  ctx.save();
  ctx.shadowColor = 'rgba(72, 54, 34, 0.14)';
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.roundRect(sx, sy, sw, sh, 14);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(sx, sy, sw, sh, 14);
  ctx.clip();
  _taDrawImageCover(ctx, sceneImg, sx, sy, sw, sh);

  // 极轻微温暖角落晕影，衬托画框感
  const vig = ctx.createRadialGradient(sx + sw * 0.5, sy + sh * 0.5, sw * 0.3, sx + sw * 0.5, sy + sh * 0.5, sw * 0.68);
  vig.addColorStop(0, 'rgba(255,250,238,0)');
  vig.addColorStop(1, 'rgba(54,40,26,0.12)');
  ctx.fillStyle = vig;
  ctx.fillRect(sx, sy, sw, sh);
  ctx.restore();

  ctx.strokeStyle = 'rgba(122, 95, 62, 0.28)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(sx, sy, sw, sh, 14);
  ctx.stroke();

  // 3. 左下圆形水彩旅人头像徽章
  const avCx = 78;
  const avCy = 424;
  const avR = 42;
  ctx.save();
  ctx.shadowColor = 'rgba(85, 62, 38, 0.16)';
  ctx.shadowBlur = 8;
  ctx.fillStyle = '#fffaf0';
  ctx.beginPath();
  ctx.arc(avCx, avCy, avR + 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.arc(avCx, avCy, avR, 0, Math.PI * 2);
  ctx.clip();
  _taDrawImageCover(ctx, avatarImg, avCx - avR, avCy - avR, avR * 2, avR * 2);
  ctx.restore();

  ctx.strokeStyle = '#d7b992';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(avCx, avCy, avR + 1, 0, Math.PI * 2);
  ctx.stroke();

  // 4. 中部标题、旅人名片与语录
  ctx.fillStyle = '#3f2f21';
  ctx.font = 'bold 21px "Microsoft YaHei", "PingFang SC", serif';
  ctx.fillText(meta.cardTitle, 138, 404);

  // 柔和旅人标签胶囊
  const tagText = meta.traveler;
  ctx.font = 'bold 11.5px "Microsoft YaHei", sans-serif';
  const tagW = Math.max(68, ctx.measureText(tagText).width + 18);
  const tagX = 138 + ctx.measureText(meta.cardTitle).width + 82;
  const tagDrawX = Math.min(tagX, 466);
  ctx.fillStyle = 'rgba(212, 92, 76, 0.13)';
  ctx.beginPath();
  ctx.roundRect(138, 412, tagW, 20, 10);
  ctx.fill();
  ctx.fillStyle = '#c44d3e';
  ctx.fillText(tagText, 147, 426);
  void tagDrawX;

  ctx.fillStyle = '#6f5b48';
  ctx.font = '13.5px "Microsoft YaHei", sans-serif';
  const lines = _taWrapLines(ctx, meta.quote, 405);
  lines.slice(0, 2).forEach((ln, i) => ctx.fillText(ln, 138, 449 + i * 19));

  // 5. 右下精美朱红纪念邮戳 + 波浪邮戳线
  ctx.save();
  ctx.translate(626, 424);
  ctx.strokeStyle = 'rgba(196, 67, 56, 0.28)';
  ctx.lineWidth = 1.4;
  for (const oy of [-10, -2, 6, 14]) {
    ctx.beginPath();
    ctx.moveTo(-70, oy);
    ctx.bezierCurveTo(-56, oy - 5, -42, oy + 5, -28, oy);
    ctx.stroke();
  }
  ctx.rotate(-0.15);
  ctx.strokeStyle = 'rgba(196, 67, 56, 0.82)';
  ctx.fillStyle = 'rgba(196, 67, 56, 0.82)';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.arc(0, 0, 44, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(0, 0, 36, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-34, -2); ctx.lineTo(34, -2);
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.font = 'bold 11.5px "Microsoft YaHei", sans-serif';
  ctx.fillText('潮音繪本館', 0, -14);
  ctx.font = 'bold 9.5px "Microsoft YaHei", monospace';
  ctx.fillText(meta.badge, 0, 16);
  ctx.restore();

  return card.toDataURL('image/png');
}

function _taDrawPixelPostcard(meta, sceneImg, avatarImg) {
  const outW = 720;
  const outH = 490;
  const card = document.createElement('canvas');
  card.width = outW;
  card.height = outH;
  const ctx = card.getContext('2d');

  // 1. 深海星夜像素明信片底板
  const bg = ctx.createLinearGradient(0, 0, outW, outH);
  bg.addColorStop(0, '#141e3b');
  bg.addColorStop(1, '#202d54');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, outW, outH);

  // 星夜微星尘
  ctx.fillStyle = 'rgba(255, 238, 178, 0.45)';
  for (let i = 0; i < 24; i++) {
    ctx.fillRect((i * 151 + 19) % outW, (i * 83 + 11) % outH, i % 3 === 0 ? 3 : 2, i % 3 === 0 ? 3 : 2);
  }

  // 双金像素外框 + 四角金铆钉
  ctx.strokeStyle = '#e2be6c';
  ctx.lineWidth = 4;
  ctx.strokeRect(12, 12, outW - 24, outH - 24);
  ctx.strokeStyle = 'rgba(155, 184, 240, 0.35)';
  ctx.lineWidth = 2;
  ctx.strokeRect(18, 18, outW - 36, outH - 36);
  ctx.fillStyle = '#ffe594';
  for (const [rx, ry] of [[16, 16], [outW - 22, 16], [16, outH - 22], [outW - 22, outH - 22]]) {
    ctx.fillRect(rx, ry, 6, 6);
  }

  // 2. 上方脆像素风景画框
  const sx = 32;
  const sy = 28;
  const sw = outW - 64;
  const sh = 338;
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  _taDrawImageCover(ctx, sceneImg, sx, sy, sw, sh);
  ctx.restore();

  ctx.strokeStyle = '#9bbaf0';
  ctx.lineWidth = 3;
  ctx.strokeRect(sx, sy, sw, sh);

  // 3. 左下像素方头像徽章
  const avX = 34;
  const avY = 382;
  const avS = 82;
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = '#0e162e';
  ctx.fillRect(avX - 3, avY - 3, avS + 6, avS + 6);
  _taDrawImageCover(ctx, avatarImg, avX, avY, avS, avS);
  ctx.restore();
  ctx.strokeStyle = '#f2c86b';
  ctx.lineWidth = 3;
  ctx.strokeRect(avX, avY, avS, avS);

  // 4. 中部标题、旅人名片与语录
  ctx.fillStyle = '#fff5dc';
  ctx.font = 'bold 20.5px "Microsoft YaHei", monospace';
  ctx.fillText(`★ ${meta.cardTitle}`, 134, 405);

  ctx.fillStyle = 'rgba(155, 186, 240, 0.22)';
  ctx.font = 'bold 11.5px "Microsoft YaHei", sans-serif';
  const tw = Math.max(70, ctx.measureText(meta.traveler).width + 16);
  ctx.fillRect(134, 414, tw, 20);
  ctx.strokeStyle = 'rgba(155, 186, 240, 0.55)';
  ctx.lineWidth = 1;
  ctx.strokeRect(134, 414, tw, 20);
  ctx.fillStyle = '#d5e4ff';
  ctx.fillText(meta.traveler, 142, 428);

  ctx.fillStyle = '#bfd1f2';
  ctx.font = '13px "Microsoft YaHei", sans-serif';
  const lines = _taWrapLines(ctx, meta.quote, 402);
  lines.slice(0, 2).forEach((ln, i) => ctx.fillText(ln, 134, 452 + i * 19));

  // 5. 右下金边双框像素邮戳
  ctx.save();
  ctx.translate(626, 425);
  ctx.strokeStyle = '#f2c86b';
  ctx.lineWidth = 2.5;
  ctx.strokeRect(-54, -29, 108, 58);
  ctx.lineWidth = 1.2;
  ctx.strokeRect(-49, -24, 98, 48);
  ctx.fillStyle = '#f2c86b';
  ctx.textAlign = 'center';
  ctx.font = 'bold 11px monospace';
  ctx.fillText('PIXEL STACK', 0, -6);
  ctx.font = 'bold 10px "Microsoft YaHei", monospace';
  ctx.fillText(meta.badge, 0, 14);
  ctx.restore();

  return card.toDataURL('image/png');
}

export async function renderTravelerPostcardAsync(wishId, style = '3d') {
  const normStyle = style === 'ss' ? 'ss' : '3d';
  const key = `${wishId}_${normStyle}`;
  if (_taCardCache.has(key)) return _taCardCache.get(key);
  if (_taCardPromises.has(key)) return _taCardPromises.get(key);

  const task = (async () => {
    const meta = getTravelerMeta(wishId);
    const entry = TRAVELER_ART_DATA[wishId] || TRAVELER_ART_DATA.wish_loop_bridge;
    const art = entry?.[normStyle] || entry?.['3d'];
    if (!art?.scene || !art?.avatar) return '';
    const [sceneImg, avatarImg] = await Promise.all([
      _taLoadDecodedImage(art.scene),
      _taLoadDecodedImage(art.avatar),
    ]);
    const url = normStyle === 'ss'
      ? _taDrawPixelPostcard(meta, sceneImg, avatarImg)
      : _taDrawWatercolorPostcard(meta, sceneImg, avatarImg);
    _taCardCache.set(key, url);
    _taCardPromises.delete(key);
    return url;
  })();

  _taCardPromises.set(key, task);
  return task;
}

export function getTravelerPostcardUrl(wishId, style = '3d') {
  const normStyle = style === 'ss' ? 'ss' : '3d';
  const key = `${wishId}_${normStyle}`;
  if (_taCardCache.has(key)) return _taCardCache.get(key);
  // 异步后台合成并缓存，当前先返回插画底图保障立即可见
  renderTravelerPostcardAsync(wishId, normStyle).catch(() => {});
  const entry = TRAVELER_ART_DATA[wishId] || TRAVELER_ART_DATA.wish_loop_bridge;
  return entry?.[normStyle]?.scene || entry?.['3d']?.scene || '';
}

export function getScenePostcardUrl(sceneId) {
  return SCENE_ART_DATA[sceneId]?.['3d'] || '';
}
