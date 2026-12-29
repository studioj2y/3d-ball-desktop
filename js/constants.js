/**
 * 核心常量、工具清单、色板、电车涂装、涌现图鉴与明信片心愿元数据
 */

export const ENABLE_SPRITE_STACK = false; // 主力开发 3D 绘本版，置为 true 可重新开启双画风切片切换
export const GRID_SIZE = 18;
export const TILE_SIZE = 1.0;
export const HALF_GRID = (GRID_SIZE - 1) / 2;
export const LEVEL_H = 0.55;
export const WATER_Y = 0.23;
export const RAIL_Y = LEVEL_H + 0.045; // 统一轨道标高：海面架栈桥、平地沿街、高坡穿隧道

// 四向位掩码（与 Three.js XZ 平面一致：N=-Z, E=+X, S=+Z, W=-X）
export const DIR_N = 1;
export const DIR_E = 2;
export const DIR_S = 4;
export const DIR_W = 8;

export const DIRS = [DIR_N, DIR_E, DIR_S, DIR_W];

export const DIR_INFO = {
  [DIR_N]: { dx: 0, dz: -1, opp: DIR_S, angle: 0, label: '北' },
  [DIR_E]: { dx: 1, dz: 0, opp: DIR_W, angle: Math.PI / 2, label: '东' },
  [DIR_S]: { dx: 0, dz: 1, opp: DIR_N, angle: Math.PI, label: '南' },
  [DIR_W]: { dx: -1, dz: 0, opp: DIR_E, angle: -Math.PI / 2, label: '西' },
};

// 建造与互动工具清单
export const TOOLS = [
  { id: 'interact', name: '互动观赏', icon: '🖐️', key: '1', tip: '点击电车、道岔、樱花树、小猫或温泉互动' },
  { id: 'terrain', name: '地形/海面', icon: '⛰️', key: '2', tip: '点击抬升海岛山坡，长按 1.5 秒挖低' },
  { id: 'track', name: '铁轨', icon: '🛤️', key: '3', tip: '点击铺轨并自动衔接：入海成栈桥，穿 Lv.2+ 山坡成隧道（山顶可叠建）' },
  { id: 'road', name: '石板小路', icon: '🧱', key: '4', tip: '铺出步道：跨海长太鼓桥，爬坡出石阶，交轨成道口' },
  { id: 'station', name: '小车站', icon: '🚉', key: '5', tip: '放在铁轨旁自动面向轨道，解锁列车停站与旅人下车', hasColor: true },
  { id: 'house', name: '町屋/小店', icon: '🏮', key: '6', tip: '再点一次叠建二层！邻路长出暖帘、灯笼或屋顶小猫', hasColor: true, unlock: { wishes: 1 } },
  { id: 'onsen', name: '温泉旅馆', icon: '♨️', key: '7', tip: '露天汤泉冒着暖雾，可建在空地或隧道山顶，点击溅水汽', hasColor: true, unlock: { wishes: 3 } },
  { id: 'shrine', name: '神社鸟居', icon: '⛩️', key: '8', tip: '朱红鸟居与石灯笼，放高坡或隧道山顶格外醒目', hasColor: true, unlock: { wishes: 3 } },
  { id: 'lighthouse', name: '海边灯塔', icon: '🗼', key: '9', tip: '海角灯塔，黄昏与夜晚自动旋转金色光束', unlock: { wishes: 3 } },
  { id: 'nature', name: '樱花自然', icon: '🌸', key: '0', tip: '种樱花、红枫、海松或野花；再点工具图标切换种类' },
  { id: 'erase', name: '拆除', icon: '🧹', key: 'X', tip: '长按地块 1.5 秒逐层拆除（建筑 → 植物 → 小路 → 铁轨 → 地形）' },
];

// 低饱和复古和风莫兰迪配色板（SS 与 3D 共用）
export const PALETTES = [
  { id: 'slate', name: '镰仓瓦青', hex: '#536778', light: '#6c8192' },
  { id: 'vermilion', name: '陶土旧朱', hex: '#bf5d50', light: '#d4786b' },
  { id: 'wood', name: '旧木栗棕', hex: '#a47452', light: '#bc8d6b' },
  { id: 'matcha', name: '鼠尾草瓦', hex: '#6b8869', light: '#84a182' },
  { id: 'sakura', name: '干枯樱粉', hex: '#c98b9b', light: '#dca4b2' },
];

export const PALETTE_MAP = Object.fromEntries(PALETTES.map(p => [p.id, p]));

// 电车涂装
export const TRAIN_SKINS = [
  {
    id: 'enoden',
    name: '潮音松绿号',
    desc: '原创流线天窗松绿双节海滨电车，配单臂受电弓与暖黄采光窗',
    cars: 2,
    primary: '#3f7652',
    secondary: '#f4ecd6',
    roof: '#6d777e',
    accent: '#d6a447',
    unlockedByDefault: true,
  },
  {
    id: 'sakura',
    name: '海风樱花号',
    desc: '单节轻快观光车厢，海滨赏花专用涂装',
    cars: 1,
    primary: '#e595ab',
    secondary: '#fff7f8',
    roof: '#856e78',
    accent: '#f0c56e',
    unlockedByDefault: true,
  },
  {
    id: 'steam',
    name: '夕阳复古蒸汽',
    desc: '噗噗冒着白烟的红铜蒸汽机车 + 栗木客厢',
    cars: 2,
    isSteam: true,
    primary: '#b9453a',
    secondary: '#2f3238',
    roof: '#4b4540',
    accent: '#d9a44a',
    unlockedByDefault: false,
    unlockHint: '完成「穿过山洞去看海」解锁',
  },
  {
    id: 'starry',
    name: '银河夜行电车',
    desc: '深蓝星空漆面配金色星轨灯带，夜间极美',
    cars: 2,
    primary: '#263a66',
    secondary: '#d9e3f5',
    roof: '#1b243b',
    accent: '#ffd86b',
    unlockedByDefault: false,
    unlockHint: '完成「山海温泉与神域」解锁',
  },
];

export const TRAIN_SKIN_MAP = Object.fromEntries(TRAIN_SKINS.map(s => [s.id, s]));

// 10 项隐藏「生态涌现图鉴」
export const DISCOVERIES = [
  {
    id: 'sea_bridge',
    title: '海上潮音栈桥',
    icon: '🌉',
    desc: '让铁轨跨过碧海，木质桥墩与暖灯自动从浪花间长了出来。',
  },
  {
    id: 'mountain_tunnel',
    title: '穿山红砖隧道',
    icon: '🚇',
    desc: '铁轨与高坡相遇，自动雕出复古砖石拱门，电车驶入时会亮起头灯。',
  },
  {
    id: 'crossing_bell',
    title: '樱前叮当道口',
    icon: '🚧',
    desc: '铁轨与石板小路十字相交，黄黑栏杆与红灯踏切自动就位。',
  },
  {
    id: 'closed_loop',
    title: '永不停歇天际线',
    icon: '♾️',
    desc: '贯通左右球门的天际旅途或岛内闭合环线，让小电车像八音盒一样持续穿梭。',
  },
  {
    id: 'switch_junction',
    title: '铁道分岔路口',
    icon: '🔀',
    desc: '铺出三岔或四岔道口，点击红色道岔扳手就能为电车切换路线。',
  },
  {
    id: 'station_town',
    title: '海滨烟火小站',
    icon: '🚉',
    desc: '在铁轨边建起小车站，旁边挨着町屋小店，居民们正准备搭车逛街。',
  },
  {
    id: 'onsen_retreat',
    title: '汤烟袅袅温泉乡',
    icon: '♨️',
    desc: '山海之间的露天温泉正冒着暖融融的白气，傍晚来泡汤最惬意了。',
  },
  {
    id: 'shrine_sakura',
    title: '绯樱守望神社',
    icon: '⛩️',
    desc: '神社鸟居旁开满粉嫩樱花树，春风吹过会下起温柔的花瓣雨。',
  },
  {
    id: 'taiko_bridge',
    title: '朱红太鼓水桥',
    icon: '🎋',
    desc: '石板散步小路跨过水面，自动弯成一座精巧的日式朱红木拱桥。',
  },
  {
    id: 'coastal_beacon',
    title: '海角守夜灯塔',
    icon: '🗼',
    desc: '海边高立起红白灯塔，不论晨昏或萤火夜都默默旋转着指路光束。',
  },
  {
    id: 'double_alley',
    title: '樱海二层商业街',
    icon: '🏮',
    desc: '至少 4 栋町屋沿街排开且其中 2 栋叠建至 2 层，夜晚整片屋檐都在发光。',
  },
  {
    id: 'multi_train_net',
    title: '双车交错电铁网',
    icon: '🚊',
    desc: '同时派出 2 列以上电车穿梭在海滨与山洞之间，整座生态箱热闹非凡！',
  },
];

// 三章连载「小旅人明信片心愿」（中期目标：10 项渐进引导 + 扩编 & 涂装解锁）
export const WISHES = [
  // 第一章 · 海风初遇
  {
    id: 'wish_loop_bridge',
    chapter: 1,
    chapterName: '第一章 · 海风初遇',
    traveler: '背包客小凪',
    avatar: '🎒',
    title: '坐着电车听海浪',
    introGreeting: '你好呀，我是背着旧帆布包四处听海的小凪！好想坐一趟贯通天际（或绕岛一圈）的海滨电车，一路跨过海上栈桥听浪声。',
    guideTip: '用下方「🛤️ 铁轨」逐格点击铺线，连进左右穿球门（或绕成闭合环线），点海面就能接出海上栈桥。单指/左键拖动旋转视角，双指或按住 Space 移动鼠标平移视野。',
    outroReflection: '听着车轮咔哒滚过海面木栈桥，连海风都温柔起来！我把这一刻夹进日记本啦，收下这张明信片吧！',
    desc: '我想坐一趟贯通天际（或绕岛一圈）的海滨电车，途中还要经过海上栈桥看碧海波光。',
    hint: '贯通天际/闭合环线 · 海上栈桥 ≥1',
    rewardText: '纪念明信片「潮音环海」',
    rewardSkin: null,
  },
  {
    id: 'wish_crossing_sakura',
    chapter: 1,
    chapterName: '第一章 · 海风初遇',
    traveler: '胶片少女小葵',
    avatar: '📷',
    title: '镰仓风樱花道口',
    introGreeting: '嗨～我是带着老式胶片机旅行的小葵！真想把电车掠过樱花树与铁路道口、旁有木造小站的画面洗进手账里。',
    guideTip: '用「🧱 石板小路」横穿平地直线铁轨即可生成叮当道口；再在轨旁种一棵「🌸 樱花」和一座「🚉 小车站」。',
    outroReflection: '“叮铃铃——”电车掠过樱花树下那一瞬，我一口气按下了三张快门！谢谢你帮我守住这幅风景～',
    desc: '好想拍一张樱花树旁的铁道道口！旁边如果还有小车站可以等电车经过就太浪漫了。',
    hint: '道口 · 樱花树 · 小车站',
    rewardText: '纪念明信片「樱色踏切」',
    rewardSkin: null,
  },
  {
    id: 'wish_first_switch',
    chapter: 1,
    chapterName: '第一章 · 海风初遇',
    traveler: '站务员阿健',
    avatar: '🚩',
    title: '第一条分岔支线',
    introGreeting: '敬礼！我是潮音站值班员阿健。小岛铁道越来越顺畅啦，只要再引出一条分岔支线，就能批准增开第 2 列电车！',
    guideTip: '选用「🛤️ 铁轨」从已有铁轨中段向旁拖出支线，就能长出三岔或四岔道岔；放下工具后点红色道岔扳手可切换方向。',
    outroReflection: '咔哒！扳手转向新轨道那一刻，整座车站都有了小镇的呼吸感！第 2 个编组位已开通，随时在电车面板加车！',
    desc: '在既有环线上再引出一条三岔或四岔支线吧！铁道四通八达后就能多开一列电车啦。',
    hint: '三岔/四岔铁道道岔 ≥1',
    rewardText: '解锁第 2 列车位 (可开2列)',
    rewardSkin: null,
    rewardSlot: 2,
  },
  // 第二章 · 町屋烟火
  {
    id: 'wish_tunnel_sea',
    chapter: 2,
    chapterName: '第二章 · 町屋烟火',
    traveler: '铁道迷老周',
    avatar: '🧢',
    title: '穿过山洞去看海',
    introGreeting: '嘿，我是跑了一辈子铁道的退休火车迷老周！钻出红砖山洞刹那看到海角灯塔与长长栈桥，是最叫人心颤的一幕。',
    guideTip: '用「⛰️ 地形」把地面抬到 Lv.2+ 再穿铺「🛤️ 铁轨」即可挖出隧道（山顶仍可叠建）；再建「🗼 灯塔」与 ≥4 格海上栈桥。',
    outroReflection: '轰隆隆冲出红砖隧道，眼前陡然铺开漫长栈桥与海角蓝，一下像回到二十岁！这台「夕阳复古蒸汽」送你啦！',
    desc: '钻出红砖山洞的一瞬间豁然看见灯塔与漫长海上栈桥，那一定是最让人心颤的风景。',
    hint: '穿山隧道 · 海边灯塔 · 海上栈桥 ≥4',
    rewardText: '涂装「夕阳复古蒸汽」',
    rewardSkin: 'steam',
  },
  {
    id: 'wish_ramen_station',
    chapter: 2,
    chapterName: '第二章 · 町屋烟火',
    traveler: '贪吃旅人阿福',
    avatar: '🍜',
    title: '下车先吃一碗热面',
    introGreeting: '你好呀我是阿福，哪站飘着拉面香我就下哪站！想在紧挨车站的两层町屋街吃碗热面，顺便留一张黄昏明信片。',
    guideTip: '在「🚉 小车站」两格内盖 4 栋「🏮 町屋」（再点已建町屋可叠高 2 层）；右上角切至「🌇 黄昏」，按「📷」存入相册或下载。',
    outroReflection: '黄昏橘海映在二层町屋红灯笼上，边等车边嗦完一碗豚骨拉面，幸福得要飘起来啦！谢谢这帧黄金时刻！',
    desc: '小车站旁边如果有热闹的两层町屋商店街，再趁黄昏夕阳把这烟火气拍成明信片，想想就太幸福了！',
    hint: '车站邻近町屋 · 4栋町屋(2栋2层) · 黄昏留影',
    rewardText: '纪念明信片「暖灯商店街」',
    rewardSkin: null,
  },
  {
    id: 'wish_onsen_lighthouse',
    chapter: 2,
    chapterName: '第二章 · 町屋烟火',
    traveler: '温泉画家悠太',
    avatar: '🎨',
    title: '山海温泉与神域',
    introGreeting: '你好，我是写生画家悠太。能画出“山腹电车穿行、山顶鸟居守望”的立体山水，旁边再飘着温泉雾与灯塔光，那一定绝美。',
    guideTip: '建「♨️ 温泉」「🗼 灯塔」「⛩️ 高坡神社」与石阶路，并在 Lv.2+ 隧道上方叠建至少 1 处建筑、林木或步道。',
    outroReflection: '山腹低鸣、山顶祈愿，热汤白雾与灯塔光交织在海风里！这列「银河夜行电车」送你，夜色下开出站试试吧！',
    desc: '沿石阶登上高坡神社祈愿、在山体隧道上方立体叠建景观，再泡着露天温泉远望灯塔，我要把它画进星夜！',
    hint: '温泉 · 灯塔 · 高坡神社 · 石阶路 · 隧道顶叠建',
    rewardText: '涂装「银河夜行电车」',
    rewardSkin: 'starry',
  },
  // 第三章 · 潮音全岛物语
  {
    id: 'wish_dual_loop',
    chapter: 3,
    chapterName: '第三章 · 潮音全岛物语',
    traveler: '夜市掌柜阿梅',
    avatar: '🏮',
    title: '双车灯火环城线',
    introGreeting: '欢迎光临潮音夜市，我是阿梅！夜里最美莫过于两列复古列车交替进出双站台，伴着灯笼与浪声迎送夜游人。',
    guideTip: '建 ≥2 座车站并铺够 34 格铁轨，在电车面板增开至 ≥2 列；切换「🌙 夜晚」与「蒸汽」或「星夜」涂装后留影一张明信片。',
    outroReflection: '两列车在夜灯里交错驶过，车窗倒映着星光与海浪，热闹得连隔壁岛客人都来逛街啦！第 3 个车位这就交给你！',
    desc: '把铁道延长、建起两座以上小车站并同时开行两列电车，再在夜晚驾驶蒸汽或星夜电车留影一张明信片吧！',
    hint: '≥2 车站 · ≥34 铁轨 · ≥2 列车 · 夜车留影',
    rewardText: '解锁第 3 列车位 (可开3列)',
    rewardSkin: null,
    rewardSlot: 3,
  },
  {
    id: 'wish_four_flora',
    chapter: 3,
    chapterName: '第三章 · 潮音全岛物语',
    traveler: '花艺师小晴',
    avatar: '🌿',
    title: '四季花木公园',
    introGreeting: '你好呀，我是花艺师小晴～想把春樱、秋枫、古松和野花统统请进玻璃瓶，看花瓣与初雪一起落在朱红太鼓桥上。',
    guideTip: '反复点「🌸 樱花自然」切换种满 4 类且总数 ≥12 格；用小路跨海建「太鼓水桥」，在「樱吹雪」或「冬雪」下拍并保存明信片。',
    outroReflection: '四季花木同框，花瓣与雪片一起扑簌落下时简直像会呼吸的绘本！这张「四季庭园」送你珍藏～',
    desc: '在一座小岛集齐四季花木与朱红太鼓水桥，再在「樱吹雪」或「冬日轻雪」天气下为它们拍一张明信片吧！',
    hint: '4 种植物 ≥12 格 · 太鼓桥 · 樱/雪天气留影',
    rewardText: '纪念明信片「四季庭园」',
    rewardSkin: null,
  },
  {
    id: 'wish_summer_festival',
    chapter: 3,
    chapterName: '第三章 · 潮音全岛物语',
    traveler: '烟火师阿夏',
    avatar: '🎆',
    title: '夏夜祭典的灯火',
    introGreeting: '你好呀，我是到处筹备海边烟火晚会的阿夏！听说只要沿着同一条石板路把町屋小店连起来，整条街就会自然苏醒成夏夜祭典——好想亲眼看看那一幕呀！',
    guideTip: '用「🧱 石板小路」连出一条街道，并在路旁同层高建起 4 间「🏮 町屋」（祭典当场就会开张！）；随后切到「🌇 黄昏」或「🌙 夜晚」点击「📷」拍并保存明信片。',
    outroReflection: '红白帷幕、纸灯笼和海面绽放的烟花一下子全都亮起来啦！这座岛原来真的会回应你的布局——「场景涌现」与图鉴里的「线索库」也正式为你敞开咯！',
    desc: '沿着同一条石板小路建起 4 间同层高町屋让夏日祭开张，再趁黄昏或夜晚的烟火气拍下一张明信片吧！',
    hint: '同路 4 间同层町屋 · 黄昏/夜晚祭典留影',
    rewardText: '解锁「场景涌现」与「线索库」',
    rewardSkin: null,
    unlocksScenes: true,
  },
  {
    id: 'wish_grand_town',
    chapter: 3,
    chapterName: '终章 · 站长喵丸的邀请',
    traveler: '站长喵丸',
    avatar: '🐈',
    title: '完美潮音微缩盒',
    introGreeting: '喵～前九位旅人的邮戳我都收好啦，本喵是最后一位到访的站长喵丸！让整座小镇的名胜、立体叠建与四季留影在这里大团圆吧！',
    guideTip: '点亮 ≥10/12 项图鉴，齐聚道岔/温泉/神社/灯塔，在 Lv.2+ 隧道上方建起建筑，并收藏 ≥3 种不同时段与天气搭配的明信片。',
    outroReflection: '喵呜——十位旅人的引路物语圆满收官啦！接下来这座 18×18 的潮音电车箱，完全交由你自由创造吧喵！',
    desc: '作为最后一位旅人，我想看见至少 10 项图鉴、四大名胜与隧道顶立体建筑齐聚，还有至少 3 种不同光影天气明信片收藏！',
    hint: '图鉴 ≥10/12 · 4 地标 · 隧道顶建筑 · 3 种留影',
    rewardText: '终极纪念「潮音全岛物语」',
    rewardSkin: null,
  },
];

// 远期目标 1：小镇繁荣等级 Lv.1 ~ Lv.5 与解锁明信片邮戳
export const TOWN_RANKS = [
  { rank: 1, minCharm: 0, title: '寂静海湾', icon: '🌊', stampId: 'classic', stampName: '朱红·潮音电铁印' },
  { rank: 2, minCharm: 220, title: '海风小站', icon: '🚉', stampId: 'sea', stampName: '海青·灯塔纪念印' },
  { rank: 3, minCharm: 420, title: '樱花温泉町', icon: '🌸', stampId: 'sakura', stampName: '绯樱·春风物语印' },
  { rank: 4, minCharm: 640, title: '复古电铁名胜', icon: '🚃', stampId: 'night', stampName: '星夜·银河铁道印' },
  { rank: 5, minCharm: 880, title: '传说微缩盒', icon: '👑', stampId: 'master', stampName: '金箔·站长喵丸印' },
];

export const POSTCARD_STAMPS = [
  { id: 'classic', name: '朱红·潮音电铁印', color: 'rgba(196, 67, 56, 0.80)', topText: '潮音電鐵', subText: 'SHIO-OTO', unlockRank: 1 },
  { id: 'sea', name: '海青·灯塔纪念印', color: 'rgba(44, 118, 158, 0.82)', topText: '海角燈塔', subText: 'BEACON BAY', unlockRank: 2 },
  { id: 'sakura', name: '绯樱·春风物语印', color: 'rgba(209, 98, 134, 0.82)', topText: '緋櫻小站', subText: 'SAKURA LINE', unlockRank: 3 },
  { id: 'night', name: '星夜·银河铁道印', color: 'rgba(66, 78, 152, 0.84)', topText: '銀河夜行', subText: 'STARRY TRAM', unlockRank: 4 },
  { id: 'master', name: '金箔·站长喵丸印', color: 'rgba(184, 132, 34, 0.86)', topText: '名譽站長', subText: 'GRAND BOX', unlockRank: 5 },
];

export const POSTCARD_STAMP_MAP = Object.fromEntries(POSTCARD_STAMPS.map(s => [s.id, s]));

// 远期目标 2：三岛巡游纪念章（跨预设地图探索）
export const ISLAND_TOURS = [
  {
    id: 'bottle',
    title: '瓶中站台开拓章',
    icon: '🫧',
    hint: '在「瓶中浮空站台」扩出 ≥1 处道岔，保持贯通/闭合环线并开行 ≥2 列电车',
  },
  {
    id: 'valley',
    title: '樱花溪谷开拓章',
    icon: '🌸',
    hint: '切到「樱花溪谷」，连通栈桥、山体隧道、环线与小车站',
  },
  {
    id: 'blank',
    title: '静谧碧海创世章',
    icon: '🌊',
    hint: '切到「静谧碧海」，填海 ≥22 格陆地并建成环线 + 车站 + 灯塔或温泉',
  },
];

// 远期目标 3：四季光影明信片收集印记
export const MOOD_BADGES = [
  { id: 'time_day', kind: 'time', value: 'day', label: '晴晨微光', icon: '🌤️' },
  { id: 'time_sunset', kind: 'time', value: 'sunset', label: '橘子海黄昏', icon: '🌇' },
  { id: 'time_night', kind: 'time', value: 'night', label: '暖灯萤火夜', icon: '🌙' },
  { id: 'weather_sakura', kind: 'weather', value: 'sakura', label: '樱吹雪', icon: '🌸' },
  { id: 'weather_rain', kind: 'weather', value: 'rain', label: '治愈微雨', icon: '🌧️' },
  { id: 'weather_snow', kind: 'weather', value: 'snow', label: '冬日轻雪', icon: '❄️' },
];

export const WEATHER_MODES = [
  { id: 'clear', name: '晴朗微风', icon: '☀️' },
  { id: 'sakura', name: '樱吹雪', icon: '🌸' },
  { id: 'rain', name: '治愈微雨', icon: '🌧️' },
  { id: 'snow', name: '冬日轻雪', icon: '❄️' },
];

export const TIME_MODES = [
  { id: 'day', name: '晴晨', icon: '🌤️' },
  { id: 'sunset', name: '橘子海黄昏', icon: '🌇' },
  { id: 'night', name: '暖灯萤火夜', icon: '🌙' },
];
