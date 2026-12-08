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
  { id: 'interact', name: '互动观赏', icon: '🖐️', key: '1', tip: '点击电车鸣笛、道岔换轨、摇樱花树、撸猫猫，或右键拖动旋转视角' },
  { id: 'terrain', name: '地形/海面', icon: '⛰️', key: '2', tip: '左键抬升海岛/山坡，短按右键拆除或挖海（按住右键旋转，按住 Space 移动鼠标平移）' },
  { id: 'track', name: '铁轨', icon: '🛤️', key: '3', tip: '拖拽铺出顺滑铁轨：入海变栈桥，Lv.2+ 山体可穿山建隧道并保留山顶建筑与树林' },
  { id: 'road', name: '石板小路', icon: '🧱', key: '4', tip: '铺设散步小路：跨海长出朱红太鼓桥，爬坡长出石阶，也可铺在隧道山顶' },
  { id: 'station', name: '小车站', icon: '🚉', key: '5', tip: '放在铁轨旁自动面向铁道，长出木造月台、站牌与自动贩卖机', hasColor: true },
  { id: 'house', name: '町屋/小店', icon: '🏮', key: '6', tip: '再点一次叠高二层！邻路长出暖帘/灯笼/小猫，也可叠建在 Lv.2+ 隧道山顶', hasColor: true, unlock: { wishes: 1 } },
  { id: 'onsen', name: '温泉旅馆', icon: '♨️', key: '7', tip: '和风露天汤泉，可叠建在山体隧道上方，点一下还能溅起暖雾', hasColor: true, unlock: { wishes: 3 } },
  { id: 'shrine', name: '神社鸟居', icon: '⛩️', key: '8', tip: '朱红鸟居配石灯笼与社殿，很适合建在高坡或直接叠建在山体隧道上方', hasColor: true, unlock: { wishes: 3 } },
  { id: 'lighthouse', name: '海边灯塔', icon: '🗼', key: '9', tip: '红白海滨灯塔，可建在海角或高崖隧道上方，夜晚旋转金色光束', unlock: { wishes: 3 } },
  { id: 'nature', name: '樱花自然', icon: '🌸', key: '0', tip: '种植樱花、红枫、海松或野花，也可长在隧道山顶；再点一次切换种类' },
  { id: 'erase', name: '拆除', icon: '🧹', key: 'X', tip: '自上而下逐层移除（先拆山顶建筑/树木，再拆隧道与地形；短按右键亦可快拆）' },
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
    name: '江之电复古绿',
    desc: '经典绿奶油双节电车，配受电弓与暖黄车窗',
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
    unlockHint: '完成心愿「穿过山洞去看海」即可解锁',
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
    unlockHint: '完成心愿「泡完汤泉赏灯塔」即可解锁',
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

// 三章连载「小旅人明信片心愿」（中期目标：9 项渐进引导 + 扩编 & 涂装解锁）
export const WISHES = [
  // 第一章 · 海风初遇
  {
    id: 'wish_loop_bridge',
    chapter: 1,
    chapterName: '第一章 · 海风初遇',
    traveler: '背包客小凪',
    avatar: '🎒',
    title: '坐着电车听海浪',
    introGreeting: '你好呀，我是背着旧帆布包四处听海的背包客小凪！听说这只玻璃瓶小岛有会穿过云海球门的电车，我特地下车来看看。',
    guideTip: '选用下方「🛤️ 铁轨」拖拽铺线，连进左右穿球门（或在岛内绕成闭合环线）；把铁轨拖过海面就会自动长出海上栈桥。按住 Space 移动鼠标可平移视野，右键拖动可旋转视角。',
    outroReflection: '呜哇——听着车轮咔哒咔哒滚过海面木栈桥的声音，连海风都变得温柔起来！我把这一刻夹进日记本里啦，收下这张潮音明信片吧！',
    desc: '我想坐一趟贯通天际（或绕岛一圈）的海滨电车，途中还要经过海上栈桥看碧海波光。',
    hint: '条件：贯通天际线/闭合环线 + ≥1 格海上栈桥',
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
    introGreeting: '嗨～我是带着老式胶片机旅行的小葵！海风一吹，真想把电车掠过樱花树下道口的那一幕洗成相片夹进手账里。',
    guideTip: '选择「🧱 石板小路」直接横穿平地上的直线铁轨，就会长出叮当道口；用「🌸 樱花自然」在铁轨旁种棵樱花，再放一座「🚉 小车站」在铁道旁边即可完成。',
    outroReflection: '“叮铃铃——”电车掠过樱花树下那一瞬间，我一口气按下了三张快门！谢谢你帮我守住这幅心心念念的风景～',
    desc: '好想拍一张樱花树旁的铁道道口！旁边如果还有小车站可以等电车经过就太浪漫了。',
    hint: '条件：道口 + 樱花树 + 小车站',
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
    introGreeting: '敬礼！我是负责潮音站调度的值班员阿健！看到岛上的铁道越来越顺畅，我在想要不要增开一列电车了。',
    guideTip: '选用「🛤️ 铁轨」，从已有铁轨的中段向旁边拖出一条新支线即可生成三岔或四岔道岔；放下工具后点击红色道岔扳手，可以亲自切换列车行驶方向。',
    outroReflection: '咔哒！道岔扳手清脆利落地转向新轨道那一刻，整座车站都有了繁忙小城镇的呼吸感！第 2 个列车编组位已经批准通车，随时在右下角电车面板加车吧！',
    desc: '在既有环线上再引出一条三岔或四岔支线吧！铁道四通八达后就能多开一列电车啦。',
    hint: '条件：铺出至少 1 处三岔/四岔铁道道岔',
    rewardText: '解锁第 2 列车编组位 (可开2列车)',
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
    introGreeting: '嘿，小年轻，我是跑了一辈子铁道的退休火车迷老周！越靠近海的山洞，出洞那一瞬的碧海阳光越叫人难忘。',
    guideTip: '先用「⛰️ 地形」把山坡堆到 Lv.2 以上，再让「🛤️ 铁轨」穿山而过就能挖出红砖隧道（现在隧道山顶还能同时建建筑或树木！）；在海边放下「🗼 海边灯塔」并铺出 ≥4 格海上栈桥即可。',
    outroReflection: '轰隆隆穿过红砖隧道，一出洞口就是漫长栈桥与海角灯塔的蓝，这一幕让我像回到了二十岁那年！这台「夕阳复古蒸汽」车头交给你开啦！',
    desc: '钻出红砖山洞的一瞬间豁然看见灯塔与漫长海上栈桥，那一定是最让人心颤的风景。',
    hint: '条件：山丘隧道 + 海边灯塔 + ≥4 格海上栈桥',
    rewardText: '解锁涂装「夕阳复古蒸汽」',
    rewardSkin: 'steam',
  },
  {
    id: 'wish_ramen_station',
    chapter: 2,
    chapterName: '第二章 · 町屋烟火',
    traveler: '贪吃旅人阿福',
    avatar: '🍜',
    title: '下车先吃一碗热面',
    introGreeting: '你好呀我是阿福，哪站飘着热腾腾拉面香气我就往哪站下车！最爱黄昏时分在亮起灯笼的小店前歇脚啦。',
    guideTip: '在「🚉 小车站」两格内盖至少 4 栋「🏮 町屋」，重复点击已建好的 1 层町屋可以叠高到 2 层；最后在右上角切到「🌇 黄昏」光线，点「📷 拍明信片」并点击存入相册或下载图片！',
    outroReflection: '吸溜——黄昏橘子海映在二层町屋的红灯笼上，边等电车边嗦完一碗豚骨拉面，幸福得快要飘起来啦！谢谢你给我留下的黄金时刻！',
    desc: '小车站旁边如果有热闹的两层町屋商店街，再趁黄昏夕阳把这烟火气拍成明信片，想想就太幸福了！',
    hint: '条件：车站邻近町屋 + ≥4 栋町屋（≥2 栋 2 层） + 黄昏时段保存/下载 1 张明信片',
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
    introGreeting: '你好，我是背着画板四处写生的温泉画家悠太。如果能同时画出山腹穿行的小火车与山顶鸟居，一定很有层次感。',
    guideTip: '建起「♨️ 温泉旅馆」「🗼 海边灯塔」「⛩️ 神社鸟居（Lv.2+ 高坡）」并用「🧱 石板小路」跨坡长出石阶；在 Lv.2+ 山体隧道正上方可以直接叠建神社、温泉、房屋、树木或步道！',
    outroReflection: '铁道在山腹低鸣，热汤白雾和灯塔光束就在脚边交织，我手里的画笔都快跟不上你的巧思啦！这列「银河夜行电车」是我调出的星夜礼物，试试夜晚开出站吧！',
    desc: '沿石阶登上高坡神社祈愿、在山体隧道上方立体叠建景观，再泡着露天温泉远望灯塔，我要把它画进星夜！',
    hint: '条件：温泉 + 灯塔 + 高坡神社 + 石阶路 + ≥1 处山体隧道上方叠建',
    rewardText: '解锁涂装「银河夜行电车」',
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
    introGreeting: '欢迎光临潮音夜市，我是掌柜阿梅！扩建后的大岛好热闹，正适合两列电车在夜晚交替接送逛夜市的客人！',
    guideTip: '建起至少 2 座小车站并铺满 ≥34 格铁轨，在右下角「电车面板」增开到 2 列以上；再切到「🌙 夜晚」配合「夕阳复古蒸汽」或「银河夜行电车」涂装，拍摄并保存/下载一张明信片。',
    outroReflection: '夜色里两列车交错驶过灯火夜市，车窗映着星星与水面的波光，连隔壁岛的朋友都被招来啦！第 3 个列车位就此开通，想怎么调度都行！',
    desc: '把铁道延长、建起两座以上小车站并同时开行两列电车，再在夜晚驾驶蒸汽或星夜电车留影一张明信片吧！',
    hint: '条件：≥2 座车站 + ≥34 格铁轨 + ≥2 列电车 + 夜间用蒸汽/星夜涂装留影',
    rewardText: '解锁第 3 列车编组位 (可开3列车)',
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
    introGreeting: '你好呀，我是采集岛屿四季花草的花艺师小晴～想在同一座玻璃瓶里收集春樱、秋枫、海松与野花的芬芳。',
    guideTip: '反复点击工具栏「🌸 樱花自然」可切换 4 种植被，种满 4 种且总数 ≥12（隧道山顶也能种）；用「🧱 石板小路」跨海建太鼓水桥，最后在「🌸 樱吹雪」或「❄️ 冬日轻雪」天气保存/下载一张明信片。',
    outroReflection: '春樱、秋枫、古松和野花齐聚在同一座玻璃瓶小岛上，雪瓣与花瓣一起飘落时简直像童话绘本～这张「四季庭园」请珍藏！',
    desc: '在一座小岛集齐四季花木与朱红太鼓水桥，再在「樱吹雪」或「冬日轻雪」天气下为它们拍一张明信片吧！',
    hint: '条件：4 种植物集齐且总数 ≥12 + 太鼓桥 + 樱吹雪或冬雪天气留影',
    rewardText: '纪念明信片「四季庭园」',
    rewardSkin: null,
  },
  {
    id: 'wish_grand_town',
    chapter: 3,
    chapterName: '终章 · 站长喵丸的邀请',
    traveler: '站长喵丸',
    avatar: '🐈',
    title: '完美潮音微缩盒',
    introGreeting: '喵～前八位旅人的明信片我都好好盖章收好啦，本喵是潮音站最后一位到访的站长喵丸！',
    guideTip: '点亮至少 10/12 项生态图鉴，让道岔、温泉、神社与灯塔齐聚；确保至少 1 处 Lv.2+ 山体隧道正上方建有建筑，并在不同昼夜与天气搭配下保存/下载至少 3 种光影组合明信片！',
    outroReflection: '喵呜——全岛九位旅人的约定圆满落幕啦！这座 18×18 的潮音电车箱，从今往后就完全交给自由建造的你继续雕刻奇迹吧喵！',
    desc: '作为最后一位旅人，我想看见至少 10 项图鉴、四大名胜与隧道顶立体建筑齐聚，还有至少 3 种不同光影天气明信片收藏！',
    hint: '条件：图鉴 ≥10/12 + 道岔/温泉/神社/灯塔齐聚 + ≥1 处隧道顶建筑 + ≥3 种光影天气留影',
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
    hint: '在「瓶中浮空站台」扩建出 ≥1 处道岔，并保持贯通/闭合线路同时开行 ≥2 列电车',
  },
  {
    id: 'valley',
    title: '樱花溪谷开拓章',
    icon: '🌸',
    hint: '切换至「樱花溪谷」底座，亲手搭出跨溪栈桥、穿山隧道、贯通/闭合线路与小车站',
  },
  {
    id: 'blank',
    title: '静谧碧海创世章',
    icon: '🌊',
    hint: '切换至「静谧碧海」底座，从零填海 ≥22 格陆地并建成贯通/闭合铁道 + 车站 + 灯塔或温泉',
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
