import {
  DISCOVERIES,
  WISHES,
  TOWN_RANKS,
  ISLAND_TOURS,
  POSTCARD_STAMPS,
  DIRS,
  DIR_INFO,
} from './constants.js';
import {
  isSeaBridge,
  isTunnelTile,
  isCrossingTile,
  isSwitchTile,
  isTaikoBridge,
  detectClosedLoop,
  detectPortalRoute,
  PORTAL_WEST,
  PORTAL_EAST,
} from './railGraph.js';
import { evaluateScenes } from './sceneRules.js';

/**
 * 扫描当前生态箱世界，提取全部拓扑、建筑、植被与列车统计特征
 */
export function inspectWorldMetrics(state, activeTrainCount = 1) {
  let landCount = 0;
  let trackCount = 0;
  let seaBridgeCount = 0;
  let tunnelCount = 0;
  let tunnelTopCount = 0;
  let tunnelTopBuildingCount = 0;
  let crossingCount = 0;
  let switchCount = 0;
  let taikoCount = 0;
  let stairRoadCount = 0;
  let stationCount = 0;
  let houseCount = 0;
  let twoFloorHouseCount = 0;
  let onsenCount = 0;
  let shrineCount = 0;
  let highShrineCount = 0;
  let lighthouseCount = 0;
  let sakuraCount = 0;
  let totalNatureCount = 0;
  let hasStationNearHouse = false;
  let hasShrineNearSakura = false;
  const distinctTypes = new Set();
  const floraTypes = new Set();

  for (let z = 0; z < state.size; z++) {
    for (let x = 0; x < state.size; x++) {
      const t = state.getTile(x, z);
      const isPortalStub = (x === PORTAL_WEST.gx && z === PORTAL_WEST.gz) || (x === PORTAL_EAST.gx && z === PORTAL_EAST.gz);
      if (t.level >= 1) landCount++;
      if (t.trackMask > 0) trackCount++;
      if (!isPortalStub && isSeaBridge(t)) seaBridgeCount++;
      if (isTunnelTile(t)) {
        tunnelCount++;
        if (t.building || t.nature || t.road) tunnelTopCount++;
        if (t.building) tunnelTopBuildingCount++;
      }
      if (isCrossingTile(t)) crossingCount++;
      if (isSwitchTile(t)) switchCount++;
      if (isTaikoBridge(t)) taikoCount++;

      // 检测坡道石阶（当前格有路且邻接高一级也有路）
      if (t.road && t.level >= 1) {
        for (const dir of DIRS) {
          const info = DIR_INFO[dir];
          const nb = state.getTile(x + info.dx, z + info.dz);
          if (nb && nb.road && nb.level === t.level + 1) {
            stairRoadCount++;
            break;
          }
        }
      }

      if (t.building) {
        const bt = t.building.type;
        distinctTypes.add(bt);
        if (bt === 'station') {
          stationCount++;
          for (let dz = -2; dz <= 2; dz++) {
            for (let dx = -2; dx <= 2; dx++) {
              const nb = state.getTile(x + dx, z + dz);
              if (nb?.building?.type === 'house') hasStationNearHouse = true;
            }
          }
        } else if (bt === 'house') {
          houseCount++;
          if ((t.building.floors || 1) >= 2) twoFloorHouseCount++;
        } else if (bt === 'onsen') {
          onsenCount++;
        } else if (bt === 'shrine') {
          shrineCount++;
          if (t.level >= 2) highShrineCount++;
          for (const dir of DIRS) {
            const info = DIR_INFO[dir];
            const nb = state.getTile(x + info.dx, z + info.dz);
            if (nb?.nature?.type === 'sakura') hasShrineNearSakura = true;
          }
        } else if (bt === 'lighthouse') {
          lighthouseCount++;
        }
      }

      if (t.nature) {
        totalNatureCount++;
        floraTypes.add(t.nature.type);
        distinctTypes.add(`nature_${t.nature.type}`);
        if (t.nature.type === 'sakura') sakuraCount++;
      }
    }
  }

  const hasPortalRoute = detectPortalRoute(state);
  const hasLoop = detectClosedLoop(state) || hasPortalRoute;
  const missingFloraType = ['sakura', 'maple', 'pine', 'flowers'].find(t => !floraTypes.has(t)) || null;
  const moods = state.capturedMoods instanceof Set
    ? state.capturedMoods
    : new Set(Array.isArray(state.capturedMoods) ? state.capturedMoods : []);
  const hasSunsetPhoto = moods.has('time_sunset');
  const hasNightSpecialPhoto = moods.has('photo_skin_night_starry') || moods.has('photo_skin_night_steam');
  const hasSeasonPhoto = moods.has('weather_sakura') || moods.has('weather_snow');
  const capturedMoodComboCount = [...moods].filter(k => k.startsWith('photo_combo_')).length;
  const hasSummerFestival = (evaluateScenes(state, { ignoreLock: true }).get('summer_festival')?.length || 0) > 0;
  const hasFestivalNightPhoto = moods.has('festival_night_photo');

  return {
    landCount,
    trackCount,
    seaBridgeCount,
    tunnelCount,
    tunnelTopCount,
    tunnelTopBuildingCount,
    crossingCount,
    switchCount,
    taikoCount,
    stairRoadCount,
    stationCount,
    houseCount,
    twoFloorHouseCount,
    onsenCount,
    shrineCount,
    highShrineCount,
    lighthouseCount,
    sakuraCount,
    totalNatureCount,
    floraKindsCount: floraTypes.size,
    missingFloraType,
    hasStationNearHouse,
    hasShrineNearSakura,
    hasLoop,
    hasPortalRoute,
    hasSunsetPhoto,
    hasNightSpecialPhoto,
    hasSeasonPhoto,
    hasSummerFestival,
    hasFestivalNightPhoto,
    capturedMoodComboCount,
    distinctVarietyCount: distinctTypes.size,
    activeTrainCount,
  };
}

export function evaluateDiscoveryIds(metrics) {
  const met = new Set();
  if (metrics.seaBridgeCount > 0) met.add('sea_bridge');
  if (metrics.tunnelCount > 0) met.add('mountain_tunnel');
  if (metrics.crossingCount > 0) met.add('crossing_bell');
  if (metrics.hasLoop) met.add('closed_loop');
  if (metrics.switchCount > 0) met.add('switch_junction');
  if (metrics.stationCount > 0 && metrics.hasStationNearHouse) met.add('station_town');
  if (metrics.onsenCount > 0) met.add('onsen_retreat');
  if (metrics.shrineCount > 0 && (metrics.hasShrineNearSakura || metrics.sakuraCount > 0)) met.add('shrine_sakura');
  if (metrics.taikoCount > 0) met.add('taiko_bridge');
  if (metrics.lighthouseCount > 0) met.add('coastal_beacon');
  if (metrics.houseCount >= 4 && metrics.twoFloorHouseCount >= 2) met.add('double_alley');
  if (metrics.activeTrainCount >= 2 && metrics.trackCount >= 6) met.add('multi_train_net');
  return met;
}

export function getWishChecklist(wishId, metrics, discoveredCount = 0) {
  switch (wishId) {
    case 'wish_loop_bridge':
      return [
        {
          label: '闭合铁道环线',
          ok: metrics.hasLoop,
          guide: { tool: 'track', hint: 'track_end', tip: '把铁轨两头连起来，或接到东西两侧的穿球门' },
        },
        {
          label: `海上栈桥 (${metrics.seaBridgeCount}/1)`,
          ok: metrics.seaBridgeCount >= 1,
          guide: { tool: 'track', hint: 'coast', tip: '从岸边把铁轨拖进海里，就会变成栈桥' },
        },
      ];
    case 'wish_crossing_sakura':
      return [
        {
          label: `樱花叮当道口 (${metrics.crossingCount}/1)`,
          ok: metrics.crossingCount >= 1,
          guide: { tool: 'road', hint: 'track_straight', tip: '用小路横穿平地上的铁轨' },
        },
        {
          label: `樱花树 (${metrics.sakuraCount}/1)`,
          ok: metrics.sakuraCount >= 1,
          guide: { tool: 'nature', variant: 'sakura', hint: 'near_track', tip: '在铁道旁种一棵樱花' },
        },
        {
          label: `小车站 (${metrics.stationCount}/1)`,
          ok: metrics.stationCount >= 1,
          guide: { tool: 'station', hint: 'near_track', tip: '车站要放在铁轨旁边' },
        },
      ];
    case 'wish_first_switch':
      return [
        {
          label: `铺出三岔/四岔铁道道岔 (${metrics.switchCount}/1)`,
          ok: metrics.switchCount >= 1,
          guide: { tool: 'track', hint: 'track_mid', tip: '从已有铁轨的中段向旁边拖出支线' },
        },
      ];
    case 'wish_tunnel_sea':
      return [
        {
          label: `穿山红砖隧道 (${metrics.tunnelCount}/1)`,
          ok: metrics.tunnelCount >= 1,
          guide: { tool: 'terrain', hint: 'hill', tip: '堆出 2 级以上山丘，再让铁轨穿过去' },
        },
        {
          label: `海边灯塔 (${metrics.lighthouseCount}/1)`,
          ok: metrics.lighthouseCount >= 1,
          guide: { tool: 'lighthouse', hint: 'coast_land', tip: '灯塔放在海边' },
        },
        {
          label: `海上栈桥长度 (${metrics.seaBridgeCount}/4)`,
          ok: metrics.seaBridgeCount >= 4,
          guide: { tool: 'track', hint: 'coast', tip: '让栈桥再长一些' },
        },
      ];
    case 'wish_ramen_station':
      return [
        {
          label: '小车站邻近町屋',
          ok: metrics.stationCount >= 1 && metrics.hasStationNearHouse,
          guide: { tool: 'house', hint: 'near_station', tip: '在车站两格内盖町屋' },
        },
        {
          label: `町屋总数 (${metrics.houseCount}/4)`,
          ok: metrics.houseCount >= 4,
          guide: { tool: 'house', hint: 'near_station', tip: '再多盖几栋' },
        },
        {
          label: `2层叠建町屋 (${metrics.twoFloorHouseCount}/2)`,
          ok: metrics.twoFloorHouseCount >= 2,
          guide: { tool: 'house', hint: 'house_1f', tip: '再点一次町屋就能叠高' },
        },
        {
          label: `黄昏明信片留影 (${metrics.hasSunsetPhoto ? 1 : 0}/1)`,
          ok: Boolean(metrics.hasSunsetPhoto),
          guide: {
            action: 'photoMood',
            targetTime: 'sunset',
            tip: '已切至黄昏，点击存入相册或下载留影',
          },
        },
      ];
    case 'wish_onsen_lighthouse':
      return [
        {
          label: `露天温泉 (${metrics.onsenCount}/1)`,
          ok: metrics.onsenCount >= 1,
          guide: { tool: 'onsen', hint: 'land_free', tip: '放一座露天温泉（可建在隧道山顶）' },
        },
        {
          label: `海边灯塔 (${metrics.lighthouseCount}/1)`,
          ok: metrics.lighthouseCount >= 1,
          guide: { tool: 'lighthouse', hint: 'coast_land', tip: '把灯塔放在海边' },
        },
        {
          label: `高坡神社鸟居 (${metrics.highShrineCount}/1)`,
          ok: metrics.highShrineCount >= 1,
          guide: { tool: 'shrine', hint: 'hill', tip: '在 Lv.2+ 山坡或隧道山顶建起神社' },
        },
        {
          label: `爬坡石阶路 (${metrics.stairRoadCount}/1)`,
          ok: metrics.stairRoadCount >= 1,
          guide: { tool: 'road', hint: 'slope', tip: '小路爬坡会长出石阶' },
        },
        {
          label: `山体隧道上方叠建 (${Math.min(metrics.tunnelTopCount || 0, 1)}/1)`,
          ok: (metrics.tunnelTopCount || 0) >= 1,
          guide: { tool: 'shrine', hint: 'tunnel_roof', tip: '在隧道正上方建建筑、种树或铺小路' },
        },
      ];
    case 'wish_dual_loop':
      return [
        {
          label: `小车站 (${metrics.stationCount}/2)`,
          ok: metrics.stationCount >= 2,
          guide: { tool: 'station', hint: 'near_track', tip: '在铁轨旁再建一座小车站' },
        },
        {
          label: `铁轨格数 (${metrics.trackCount}/34)`,
          ok: metrics.trackCount >= 34,
          guide: { tool: 'track', hint: 'track_end', tip: '继续延伸铁轨至 34 格' },
        },
        {
          label: `运行电车 (${metrics.activeTrainCount}/2列)`,
          ok: metrics.activeTrainCount >= 2,
          guide: { action: 'trainPanel', tip: '在电车面板点 ＋ 增加列车' },
        },
        {
          label: `夜间蒸汽/星夜留影 (${metrics.hasNightSpecialPhoto ? 1 : 0}/1)`,
          ok: Boolean(metrics.hasNightSpecialPhoto),
          guide: {
            action: 'photoMood',
            targetTime: 'night',
            targetSkin: 'steam',
            tip: '已切至夜晚，选蒸汽/星夜涂装后保存或下载明信片',
          },
        },
      ];
    case 'wish_four_flora':
      return [
        {
          label: `集齐 4 种植物 (${metrics.floraKindsCount}/4)`,
          ok: metrics.floraKindsCount >= 4,
          guide: { tool: 'nature', variant: metrics.missingFloraType || 'maple', hint: 'land_free', tip: '种下还缺的植物种类' },
        },
        {
          label: `植被总数 (${metrics.totalNatureCount}/12)`,
          ok: metrics.totalNatureCount >= 12,
          guide: { tool: 'nature', hint: 'land_free', tip: '在空地或隧道山顶多点缀些花木' },
        },
        {
          label: `朱红太鼓水桥 (${metrics.taikoCount}/1)`,
          ok: metrics.taikoCount >= 1,
          guide: { tool: 'road', hint: 'coast', tip: '把小路铺进海里会长成太鼓桥' },
        },
        {
          label: `樱吹雪/冬雪留影 (${metrics.hasSeasonPhoto ? 1 : 0}/1)`,
          ok: Boolean(metrics.hasSeasonPhoto),
          guide: {
            action: 'photoMood',
            targetWeather: 'sakura',
            tip: '已切至樱吹雪，存入相册或下载留影',
          },
        },
      ];
    case 'wish_summer_festival':
      return [
        {
          label: `夏日祭商店街 (${metrics.hasSummerFestival ? 1 : 0}/1)`,
          ok: Boolean(metrics.hasSummerFestival),
          guide: { tool: 'house', hint: 'festival_street', tip: '沿着同一条石板路在旁建起 4 间同层高的町屋小店' },
        },
        {
          label: `黄昏或夜晚祭典留影 (${metrics.hasFestivalNightPhoto ? 1 : 0}/1)`,
          ok: Boolean(metrics.hasFestivalNightPhoto),
          guide: {
            action: 'photoMood',
            targetTime: 'night',
            tip: '祭典开张后切换「🌆 黄昏」或「🌙 夜晚」拍并保存明信片',
          },
        },
      ];
    case 'wish_grand_town':
      return [
        {
          label: `生态图鉴 (${discoveredCount}/10)`,
          ok: discoveredCount >= 10,
          guide: { action: 'album', tip: '打开图鉴查看未解锁风景' },
        },
        {
          label: '道岔+温泉+神社+灯塔齐聚',
          ok: metrics.switchCount >= 1 && metrics.onsenCount >= 1 && metrics.shrineCount >= 1 && metrics.lighthouseCount >= 1,
          guide: { tip: '放齐三岔道岔、温泉、神社与灯塔' },
        },
        {
          label: `隧道顶建筑 (${Math.min(metrics.tunnelTopBuildingCount || 0, 1)}/1)`,
          ok: (metrics.tunnelTopBuildingCount || 0) >= 1,
          guide: { tool: 'shrine', hint: 'tunnel_roof', tip: '在隧道山顶建神社、温泉或町屋' },
        },
        {
          label: `不同光影天气留影 (${Math.min(metrics.capturedMoodComboCount || 0, 3)}/3)`,
          ok: (metrics.capturedMoodComboCount || 0) >= 3,
          guide: {
            action: 'photoMood',
            tip: '换不同昼夜或天气多拍几张明信片留影',
          },
        },
      ];
    default:
      return [];
  }
}

export function checkWishCondition(wishId, metrics, discoveredCount = 0) {
  const list = getWishChecklist(wishId, metrics, discoveredCount);
  return list.length > 0 && list.every(item => item.ok);
}

export function evaluateIslandTourConditions(state, metrics) {
  const met = new Set();
  if ((state.presetName === 'bottle' || state.presetName === 'starter') && metrics.switchCount >= 1 && metrics.activeTrainCount >= 2 && metrics.hasLoop) {
    met.add('bottle');
  }
  if (state.presetName === 'valley' && metrics.seaBridgeCount >= 1 && metrics.tunnelCount >= 1 && metrics.hasLoop && metrics.stationCount >= 1) {
    met.add('valley');
  }
  if (state.presetName === 'blank' && metrics.landCount >= 22 && metrics.hasLoop && metrics.stationCount >= 1 && (metrics.lighthouseCount >= 1 || metrics.onsenCount >= 1)) {
    met.add('blank');
  }
  return met;
}

export function computeTownProgression(state, metrics) {
  const discoveryScore = state.discovered.size * 25;
  const wishScore = state.completedWishes.length * 40;
  const buildRaw =
    metrics.trackCount * 3 +
    metrics.seaBridgeCount * 6 +
    metrics.tunnelCount * 8 +
    (metrics.stationCount + metrics.houseCount + metrics.onsenCount + metrics.shrineCount + metrics.lighthouseCount) * 10 +
    metrics.twoFloorHouseCount * 8 +
    metrics.totalNatureCount * 3;
  const buildScore = Math.min(220, buildRaw);
  const tripScore = Math.min(120, (state.totalTrips || 0) * 2);
  const tourScore = (state.islandStamps?.size || 0) * 60;
  const totalCharm = discoveryScore + wishScore + buildScore + tripScore + tourScore;

  let curRank = TOWN_RANKS[0];
  let nextRank = null;
  for (let i = 0; i < TOWN_RANKS.length; i++) {
    if (totalCharm >= TOWN_RANKS[i].minCharm) {
      curRank = TOWN_RANKS[i];
      nextRank = TOWN_RANKS[i + 1] || null;
    }
  }

  const unlockedStamps = POSTCARD_STAMPS.filter(s => curRank.rank >= s.unlockRank);
  const progressPct = nextRank
    ? Math.min(100, Math.round(((totalCharm - curRank.minCharm) / (nextRank.minCharm - curRank.minCharm)) * 100))
    : 100;

  return {
    totalCharm,
    curRank,
    nextRank,
    progressPct,
    unlockedStamps,
    breakdown: {
      discoveryScore,
      wishScore,
      buildScore,
      tripScore,
      tourScore,
    },
    tourStatuses: ISLAND_TOURS.map(t => ({
      ...t,
      unlocked: state.islandStamps?.has(t.id) || false,
    })),
  };
}

/**
 * 同步扫描短/中/远期全部目标，返回本次新触发的图鉴、三岛章与升星事件
 */
export function scanDiscoveriesAndWishes(state, silent = false, activeTrainCount = 1) {
  const metrics = inspectWorldMetrics(state, activeTrainCount);
  const metIds = evaluateDiscoveryIds(metrics);
  const newlyUnlocked = [];

  for (const d of DISCOVERIES) {
    if (metIds.has(d.id) && !state.discovered.has(d.id)) {
      state.discovered.add(d.id);
      if (!silent) newlyUnlocked.push(d);
    }
  }

  const newlyIslandStamps = [];
  const metTours = evaluateIslandTourConditions(state, metrics);
  for (const tour of ISLAND_TOURS) {
    if (metTours.has(tour.id) && !state.islandStamps.has(tour.id)) {
      state.islandStamps.add(tour.id);
      if (!silent) newlyIslandStamps.push(tour);
    }
  }

  const discCount = state.discovered.size;
  const wishStatuses = WISHES.map(w => {
    const checklist = getWishChecklist(w.id, metrics, discCount);
    const completed = state.completedWishes.includes(w.id);
    const ready = checklist.length > 0 && checklist.every(item => item.ok);
    return {
      ...w,
      completed,
      ready,
      checklist,
    };
  });

  const progression = computeTownProgression(state, metrics);
  let newlyRankUp = null;
  if (progression.curRank.rank > (state.highestRank || 1)) {
    state.highestRank = progression.curRank.rank;
    if (!silent) newlyRankUp = progression.curRank;
  }

  return {
    metrics,
    newlyUnlocked,
    newlyIslandStamps,
    newlyRankUp,
    wishStatuses,
    progression,
  };
}
