# 二期设计：附身乘车与车内窗景 × 三大新隐藏场景与线索库扩充

日期：2026-12-17 · 项目：潮音电车箱（shiooto_diorama）· 基线提交：feadf8d

## 1. 意图（Why）
第一期已经跑通「场景涌现（夏日祭、樱花参道）× 线索库 × 第一人称附身步行」的最小闭环。玩家希望在此基础上继续把微缩世界做“厚”，依然**不引入任何数值、货币或经营模拟机制**，而是把深度做在两件最能体现《潮音电车箱》独特气质的体验上：
1. **打通“小镇漫步”与“海滨电车”**：附身游客不再只能步行，而是会像真正的旅人一样在车站候车、电车进站后坐进微缩木窗框车厢里看海岸与小镇掠过、坐一两站后再下车继续闲逛——把“电车箱”和“第一人称游览”真正连成一体。
2. **让终章后的线索探索真正丰满起来**：目前线索库只有 2 条场景，温泉、灯塔和临海港湾还未担任主角。二期新增 **3 个风格互补的隐藏场景**（渔港早市、雪见汤烟、萤火海岬），将线索库扩充至 5 条，覆盖白天活气、雪天治愈与静谧星夜，各配独立布局反馈、互动演出、线索旅者闲谈与淡水彩手绘明信片。

## 2. 目标 / 非目标 / 反目标
**目标**
- **附身乘车完整闭环**：沿用一期预留的 `POSSESSION_PHASES`（`walk` → `waitStation` → `ride` → `alight`），实现游客到站候车、电车进站停靠自动上车、乘车巡游、自动或手动触发下一站下车继续步行。
- **独立轻量 3D 随车微缩车厢内饰（方案 A）**：乘车时默认进入「车内靠窗/车厢视角」，呈现木质窗框、车顶梁、随转弯轻晃的吊环、随当前电车涂装适配的壁板与夜间车内暖光；支持自由拖动环视（扫过左窗、前窗、右窗）、滚轮/双指调焦、进隧道光影与闷音衔接、拍带车窗构图的明信片，并支持横幅一键切换【车外跟车】视角。
- **可控而不打断松弛感的上下车节奏**：默认乘 1–2 站后自动下车；横幅提供【下一站下车】/【多坐一会】切换，让玩家按心情决定坐久一点或立刻下车。
- **新增 3 个隐藏场景（线索库 2 → 5）**：
  1. **渔港早市（`harbor_market`）**：临海道路/太鼓桥旁聚集町屋 → 蓝白鱼市篷、木渔箱与港湾海鸥盘旋（白天活气高潮）。
  2. **雪见汤烟（`snow_onsen`）**：温泉旅馆旁伴生海松/红枫并通小路 → 竹篱暖纸灯、浓郁汤雾与浴衣暖手游客（雪天触发雪见高潮）。
  3. **萤火海岬（`starlight_cape`）**：海边灯塔周围有临海步道与草木 → 海岬观景木栏、黄昏/夜晚萤火起舞与海面星芒闪烁（静谧夜景高潮）。
- **数据驱动的线索旅者与 3 张新淡水彩手绘明信片**：`SCENE_RULES` 全面数据驱动（含线索闲谈台词与起止 toast），线索旅者按序轮换到访每个未听说且未实现的隐藏场景；补画 3 张与现有画风一致的淡水彩 + 彩铅场景明信片并内嵌打包。

**非目标（二期不做）**
- 玩家自由控制游客移动（WASD / 摇杆）或手动驾驶电车加减速。
- 把平时外部俯瞰用的 4 款电车低模全部改造成永久镂空内部建模。
- 随附身位置变化的全岛分区环境音场（留待后续迭代，本期只加乘车/新场景轻量化触发音效）。
- 多槽位存档或存档导入导出。

**反目标（即使能跑也算失败）**
- 引入任何数值、票价、评分、客流量或经营进度条。
- 附身游客在无车经过的车站永远干等卡死，或在列车穿出玻璃球门/轨道被拆除时相机失控或报错。
- 车厢内饰出现近景裁剪穿模、窗框被墨线涂成粗黑块、或在外部电车视角下意外露出内饰/导致外部车厢消失。
- 3 个新场景与夏日祭/樱花参道叠加在同一街区时产生建筑装饰 Z-fighting 闪烁。
- 新粒子（海鸥、汤雾、萤火、星芒）投射阴影、写入深度或被 `inkRenderer` 描边，或明显拉低桌面 60fps 帧率。

## 3. 约束
- **技术栈**：Three.js r160，ESM 模块；若新增任何 JS 模块文件，**必须**同步登记到 `build_standalone.py` 的 `JS_ORDER_3D`（并在共享时登记 `JS_ORDER_SS`）。
- **静态合批与渲染规范**：新增静态场景装饰（鱼市篷、木渔箱、竹篱、观景木栏等）须复用 `meshBuilder.js` 的 `buildStaticWorldBatch` 与 `WC_TONE_PROFILES`（`wood` / `stone` / `foliage`），不显著增加 draw call；所有体积发光/粒子/光晕须满足 `castShadow = false`、`receiveShadow = false`、`depthWrite = false` 且排除在墨线/AO 深度通道之外。
- **游客体系**：保留 `InstancedMesh`（上限 24）与 `resolveVillagerCollisions`；乘车期间被附身游客自身实例缩放到 0 隐藏且不参与路面碰撞推挤，下车后恢复。
- **手势与交互**：附身全阶段（含 `waitStation` / `ride` / `alight`）均禁止建造与拆除，隐藏 `#traveler-bubbles`，并保留点击场景元素互动（点海鸥/鱼摊/温泉/萤火/烟花）。
- **存档兼容**：沿用既有 `scenesUnlocked`、`discoveredScenes`、`heardSceneHints` 集合结构，无需修改存档版本号，完全向后兼容一期及更早存档。
- **验证与打包**：全量 `node --test tests\*.test.mjs` 通过（原 67 项零回归 + 新增纯函数单测）；真实 WebGL 浏览器端到端实测通过；`python build_windows_exe.py` 生成 standalone HTML 与 `dist\潮音电车箱.exe` 成功。

## 4. 方案取舍（Approaches）
针对“车内靠窗视口”这一核心架构分叉，我们评估了三个方案：
- **已排除 — 永久改造 4 款外部电车模型为镂空内饰**：会大幅抬高所有俯瞰视角与双节掉头时的面数和绘制开销，且需逐一重做 4 套皮肤（含蒸汽机车）。
- **方案 B — 2D 手绘车窗 HUD 遮罩 + 贴窗外挂相机**：实现最快、无近景穿模风险；但拖动环视时 2D 窗框钉死在屏幕上不会随 3D 镜头转动，也不响应黄昏/夜晚/隧道真实光影，代入感明显偏弱。
- **方案 A — 独立轻量 3D 随车微缩车厢内饰（用户选定）**：平时电车保持低模外观；仅当附身进入 `ride` 且处于「车内视角」时，隐藏所乘车厢外壳，在同一位姿挂载轻量 3D 车厢内饰（木窗框、车顶梁、动态吊环、适配涂装的内壁与夜间暖灯）。拖动环视可自然扫过窗柱看左右海景与前窗铁轨，无缝融合日夜/隧道光影与明信片拍照，一键可切回【车外跟车】。

3 个新场景均直接复用一期已验证的 `sceneRules.js` → `meshBuilder.js` → `sceneEffects.js` → `travelerLogic.js` / `travelerArtData.js` 管线。

## 5. 设计

### 5.1 附身乘车状态机（`js/uxHelpers.js` + `js/trainSystem.js` + `js/main.js`）
在 `createPossessionState` 上补全二期运行时字段（不入存档）：
```js
{
  villagerId,
  phase: 'walk',          // 'walk' | 'waitStation' | 'ride' | 'alight'
  recentPois: [],
  route: [],
  routeIdx: 0,
  segFrac: 0,
  waitTimer: 0,
  yieldAtCrossing: false,
  // 二期乘车扩展字段
  stationCell: null,       // 候车/上车关联的车站建筑格 { x, z }
  stationRoadCell: null,   // 游客站立候车的邻接道路格 { x, z }
  stationWaitElapsed: 0,   // 当前已候车秒数（超时防卡死）
  rideTrainId: null,       // 所乘电车实例 ID（train.id）
  rideCarIdx: 0,           // 所乘车厢索引（蒸汽双节优先客厢 cars[1]，其余优先 leadIdx）
  rideViewMode: 'cabin',   // 'cabin' | 'exterior'
  alightIntent: 'auto',    // 'auto' | 'next' | 'stay'
  stopsRemaining: 0,       // auto 模式下剩余停站次数（1 或 2）
  boardedStopSeq: -1,      // 防止上车同一停站周期立即下车的停站序号
  lastStopSeqSeen: -1,     // 记录已计数的停站序号
  alightElapsed: 0,        // 下车过渡计时（0..0.6s）
  alightFrom: null,        // { x, y, z, yaw }
  alightTo: null,          // { x, y, z, yaw }
}
```

#### 状态转移规则（纯函数化，放 `js/uxHelpers.js` 配单测）
1. **`walk` → `waitStation`**：
   - `buildWanderRoute` 已有 `station` POI（位于车站四邻接且 `|Δlevel| <= 1` 的可步行道路格）。当地图上存在至少一辆运行中的电车且有可停靠车站时，`collectWanderPois` / `buildWanderRoute` 保持车站为正常兴趣点，并在存在有效运行电车时适度提高未近期访问过的 `station` POI 抽中权重（规划者决定：约 2x 权重，确保玩家附身后通常逛 1–2 个点就能自然走到车站体验乘车，而不会反复兜圈不进站）。
   - 当附身游客走到 `poi.kind === 'station'` 终点格，且地图上存在至少一辆活跃电车（`activeTrains.length > 0`）时，进入 `waitStation`：面向车站/轨道方向站立，记录 `stationCell = { x: poi.lookX, z: poi.lookZ }`、`stationRoadCell = { x: poi.x, z: poi.z }`、`stationWaitElapsed = 0`。
   - **防卡死超时**：若 `stationWaitElapsed >= 18` 秒仍无电车停靠该站（例如该车站所在轨道为未通车断轨，或电车速度调为 0 暂停），平滑退回 `walk`（把该车站记入 `recentPois`）并轻声 toast 提示「这班车还没来，先去别处逛逛吧」。
2. **列车停站元数据（`Train` in `js/trainSystem.js`）**：
   - 每次 `checkStationArrival` 检测到邻接 `station` 时记录 `this.pendingStationCell = { x: sx, z: sz }`；当 `t >= 0.42` 触发停站（`stopTimer = 2.0`）时，递增 `this.stationStopSeq++` 并保存 `this.stoppedStationCell = this.pendingStationCell`；离站（`stopTimer <= 0` 且离开该格）时清空 `stoppedStationCell`。
   - 上述记录同时兼容单节（`sakura`）、双节对称掉头（`enoden`/`starry`）与蒸汽双节（`steam`）。
3. **`waitStation` → `ride`（自动上车）**：
   - 候车期间每帧检测所有活跃电车：若某电车满足 `train.active && train.phase === 'inside' && train.stopTimer > 0` 且其 `stoppedStationCell` 与 `ps.stationCell` 相同（或当前车轨格与 `ps.stationCell` 四邻接），立即触发上车：
     - 选定车厢 `rideCarIdx`：`train.skin?.isSteam && train.cars.length > 1 ? 1 : train.leadIdx`（蒸汽机车坐栗木客厢，能透过前窗看到前方冒白烟的蒸汽机车头；其余电车坐当前先头车厢，视野开阔）。
     - 计算 `stopsRemaining`：统计地图上邻接有效铁轨的车站数，若 `>= 2` 则按随机取 `1` 或 `2`；若仅 `1` 座车站则取 `1`（绕环线一圈回来再下车）。
     - 记录 `boardedStopSeq = train.stationStopSeq`、`lastStopSeqSeen = train.stationStopSeq`、`alightIntent = 'auto'`、`rideViewMode = 'cabin'`。
     - 播放轻柔发车/上车铃声（`audio.playStationChime?.()`），顶部横幅切换为乘车态控制条。
4. **`ride` 期间的停站计数与下车判定**：
   - 列车继续行驶；每当所乘电车触发**新一次停站**（`train.stopTimer > 0 && train.stationStopSeq !== ps.lastStopSeqSeen && train.stoppedStationCell`）：
     - 更新 `ps.lastStopSeqSeen = train.stationStopSeq`。
     - 若 `ps.alightIntent === 'auto'`，将 `ps.stopsRemaining = Math.max(0, ps.stopsRemaining - 1)`。
     - 判断是否应在本站下车：`(ps.alightIntent === 'next') || (ps.alightIntent === 'auto' && ps.stopsRemaining <= 0)`。
     - 若满足下车条件，寻找 `train.stoppedStationCell` 四邻接且 `|Δlevel| <= 1` 的可步行道路格作为落脚点 `alightRoad`：
       - 找到 → 进入 `alight` 阶段；
       - 该车站周围没有铺路 → 跳过本站继续随车行驶（若玩家主动点了【下一站下车】则 toast 提示「本站周围还没有铺石板路，继续坐到下一站吧」）。
   - **横幅交互按钮**：
     - 【车外视角 / 车内视角】：在 `cabin` 与 `exterior` 间即时切换，重置微幅环视偏角。
     - 【下一站下车 / 多坐一会】：
       - 当 `alightIntent !== 'next'` 时显示「下一站下车」；点击后切为 `'next'`，横幅文案提示「将在下一站下车」；
       - 同时提供次按钮或在两态/三态间清晰切换：点「多坐一会」置为 `'stay'`（横幅提示「继续乘车 · 不自动下车」），再次点击「下一站下车」即会在下一个有路车站下车。为保持横幅紧凑简洁（适配竖屏手机），规划者决定用**两个直观状态按钮的组合**或**双按钮**：【车外/车内】+【下一站下车 / 继续坐车】（在 `auto` 或 `stay` 时点它变 `next`「将在下一站下车」，若在 `auto` 想长坐可长按或再提供轻量切换——更简单直白的方式是横幅按钮区保留固定 4 钮：【车外/车内】【下车策略：下一站下车 ↔ 多坐一会】【拍照】【退出】；细节：默认 `auto` 显示「下一站下车」，点一下切 `next`（高亮“已预约下车”，再点切 `stay`“一直坐着”，再点回 `auto`），或者直接拆为「下一站下车」与「多坐一会」两个小胶囊，具体排布兼顾移动端不换行）。
5. **`ride` → `alight` → `walk`（平滑下车）**：
   - `alight` 持续 `0.6s`：隐藏 3D 车厢内饰、恢复所乘外部车厢可见，相机与游客位置从车厢门侧平滑插值到 `alightRoad` 路面眼高；结束后把该车站记入 `recentPois`（避免立刻原地下车又候车），切回 `walk` 并调用 `_planNextPossessRoute`。
6. **特殊边界兜底**：
   - **双节推挽掉头（`reversePushPull`）**：`train.leadIdx` 切换时，保持 `rideCarIdx` 指向同一节车厢，车厢内饰的前进参考朝向始终对齐当前车厢实际行驶切线方向（避免掉头瞬间画面倒着走或 180° 剧烈跳变，用平滑角速度过渡）。
   - **穿过玻璃球门天际线（`depart` → `wait` → `approach`）**：不强制踢出附身；车厢随列车轻柔滑入淡蓝云雾并从另一端重返岛屿；仅当 `phase === 'wait'` 期间将相机保持在入口云雾淡入处平稳等待 `0.45s`，无缝接回 `approach`。
   - **乘车时玩家切去改轨/删车/触发 `rebuildCritters`**：
     - 附身期间本就禁止建造拆除；若由系统事件（如切换电车涂装、重建世界）导致所乘电车失效，则先尝试把游客安全落到最近可步行路格退回 `walk`，若无路格则平滑 `exitPossessionMode('列车变动，已回到俯瞰视角')`；切换电车涂装（`setTrainSkin`）时若正在乘车，自动刷新车厢内饰涂装配色并重绑新电车，不中断乘车体验！
   - **切换游客（【换一个人】）**：若在乘车时点【换一个人】，自动清理车厢内饰并恢复外部车厢，直接附身到另一位路面游客进入 `walk`。

### 5.2 独立轻量 3D 随车微缩车厢内饰（方案 A，新模块 `js/trainCabinRig.js`）
- **模块登记**：新建 `js/trainCabinRig.js`（导出 `TrainCabinRig` 类及纯函数 `computeCabinSway`、`computeCabinCameraPose`），并在 `build_standalone.py` 的 `JS_ORDER_3D` 中注册（位于 `trainSystem.js` 之前）。
- **几何与美术设计**（严格贴合现有微缩比例与淡水彩高明度配色）：
  - 外廓尺寸与 `createCarMesh` 一致：`宽 0.36 × 高 0.36 × 长 0.78`（相对车厢中心，底板 `y = 0.08`，车顶 `y = 0.42`）。
  - **四面通透大窗**：左右两侧各留 3 扇宽大观景窗，前后两端各留宽大驾驶室观景窗，确保拖动环视 360°（限幅 `±150°`）几乎无遮挡，又能清晰看到温暖木质窗框立柱（`#9c7150`）、窗台木檐、车厢下壁板（颜色动态同步当前 `skin.secondary` / `skin.primary` 低饱和内衬色）、浅奶油弧顶天花板（`#f4eee1`）和木质长椅边沿。
  - **动态晃动吊环**：车顶纵杆下挂 4 个浅米色圆环吊带（`TorusGeometry` + 细带），由纯函数 `computeCabinSway(yawRate, speed, dt, state)` 驱动轻柔弹簧摆动，电车过弯、起停时吊环会轻轻跟着晃动，极富生活气息。
  - **光影与隧道联动**：
    - 车顶内嵌 2 盏极简暖色吸顶灯片（白天素白，黄昏/夜晚/隧道内发光 `emissiveIntensity` 渐增），配合车厢内部柔和 `PointLight`（仅在黄昏/夜晚/隧道内开启，范围 `1.2`、低强度，不投射阴影）。
    - **渲染管线隔离与两遍前景叠加（规划者决定，已排除单遍深度截断与关闭景深方案）**：`InkPostPipeline` 当前为全场景单 RT 屏幕空间墨线 + 深度 AO + 移轴景深模糊；若把 `TrainCabinRig` 放进主 `scene`，近景木窗框（`d ≈ 0.13..0.42`）既会被描上粗黑边/接触阴影光晕，又会被屏幕四周移轴景深模糊并向窗外天空海面渗色。因此 `TrainCabinRig` 挂载于独立的**前景 `THREE.Scene`**（内含与主场景实时同步的半球光、主日光方向/颜色/强度，及车内暖顶灯 `PointLight`，并禁用阴影投射 `castShadow = false` / `receiveShadow = false`）：
      1. `InkPostPipeline.render(scene, camera, opts)` 照常把外部微缩世界走完整套手绘墨线 + 移轴景深 + 夜景辉光输出到画布；
      2. 若传入 `opts.foregroundScene`（且在不支持 RT 的回退路径同样生效），临时关闭 `renderer.autoClear`，调用 `renderer.clearDepth()` 后把前景车厢场景叠加渲染到同一画布（共享同一 `camera` 与色调映射）。
      3. 这样窗外保留 100% 微缩移轴与手绘质感，窗框与吊环干净锐利零黑边零渗色，且 `captureCanvasPostcardDataUrl` 截明信片天然包含完整车窗构图。
    - **防近景裁剪**：处于 `ride` + `cabin` 时将 `camera.near` 临时设为 `0.025`（退出乘车或切到 `exterior` 时恢复为 `0.04` / 原始值）。
- **视角与镜头参数**：
  - 相机位于车厢中段略靠窗偏置位（或中心靠后偏一侧座位，如 `localX = -0.05, localY = 0.275, localZ = -0.04`），默认视线朝**斜前方偏窗外约 18°**（既能看见前方铁道与窗框纵深，又能第一时间看到车窗外的海面与小镇建筑）。
  - 环视操作复用附身手势（鼠标左/右键或单指拖动），水平偏航限幅放宽至 `±2.6 rad`（约 `±150°`，可从左窗一路看到前窗再到右窗），俯仰 `-0.38..+0.60 rad`；松手 2.0s 后平滑回正至默认斜前窗视角；滚轮/双指捏合调 FOV（`38°..72°`）。
  - 进隧道时直接复用 `main.js` 现有的 `_sampleTunnelFactor(tr)`、`this.tunnelLight` 与 `this.audio.setTunnelMuffle(...)`，在车厢内穿越红砖山洞时同步变暗、车灯照亮红砖壁、铁轨声变闷！
- **【车外跟车】切换**：
  - `rideViewMode === 'exterior'` 时隐藏 `TrainCabinRig`、恢复 `train.cars[rideCarIdx].group` 可见，相机使用平滑跟车位姿（复用 `_computeFollowPose` 逻辑，同时允许微调角度或保持经典跟车，且保留顶部附身乘车横幅与下车控制）。

### 5.3 三个新增隐藏场景（`js/sceneRules.js` + `js/meshBuilder.js` + `js/sceneEffects.js`）
三个场景均沿用一期规则：**场景机制解锁后（`scenesUnlocked || freeBuild || finaleShown`），布局满足条件即刻点亮并记入线索库；时段/天气负责把演出推向高潮，不卡死发现门槛。**

#### 场景三：渔港早市（`harbor_market` · 图标 `🐟`）
- **触发条件**（纯函数 `_srDetectHarborMarket(state)`，常量 `HARBOR_MIN_HOUSES = 3`、`HARBOR_MIN_COAST_ROADS = 2`）：
  - 在陆地可步行道路（`road && level >= 1`，含道口与石阶）+ 太鼓水桥（`isTaikoBridge`）构成的可步行连通分量中：
    1. 统计分量中**临海道路格**数量：本身为太鼓水桥，或四邻接至少 1 格无路水面（`level === 0 && !road && !building`）；要求数量 `>= 2`。
    2. 统计与该分量陆地道路格四邻接且**同层高**的 `building.type === 'house'` 格数（去重）；要求数量 `>= 3`（且其中至少 1 间紧邻临海道路格，避免纯内陆街区通过很长的路误判为渔港）。
  - 成立时返回实例：`{ sceneId: 'harbor_market', roadCells, coastRoadCells, marketHouseCells, waterCells, affectedCells }`。
- **与夏日祭重叠时的渲染优先级（规划者决定，杜绝 Z-fighting）**：
  - 若某间町屋同时处于 `summer_festival` 与 `harbor_market` 范围内：**祭典红白摊位门面优先保留**（两者绝不在同一格叠加两套布棚），但临海道路边缘的**木渔箱/竹篓**与港湾上空的**盘旋海鸥**依然正常呈现；非祭典町屋则完整展示渔港蓝白布棚。
- **视觉装饰（`meshBuilder.js` 静态合批）**：
  - `marketHouseCells`（未与祭典摊位重叠者）：临路侧长出**蓝白条纹渔市遮阳棚**（`#4d7ea8` / `#f5f1e6`）、木质鱼台与小银鱼/海螺色点缀，走 `toneProfile: 'wood'` 静态合批。
  - `coastRoadCells` 临水侧边缘：摆放小木渔箱、编织鱼篓与蓝布防水苫布（贴边不挡游客步行中心线）。
- **动态演出（`sceneEffects.js` 对象池，零分配）**：
  - **盘旋海鸥池**（最多 12 只轻量双翼海鸥 `InstancedMesh`，`castShadow = false`、`receiveShadow = false`、`depthWrite = false` 或干净不描边，翅膀周期扇动）：
    - 白天（`day`）：在 `waterCells` / `coastRoadCells` 上空 `y = 1.6..2.8` 优雅盘旋（每处渔港 4–6 只）；
    - 黄昏（`sunset`）：数量减半、缓慢低掠；
    - 夜晚（`night`）：海鸥归巢隐藏。
- **互动（互动观赏 & 附身步行/乘车皆可用）**：
  - 点击渔市布棚/渔箱：唤最近一位路面游客走到摊位前挑海货并弹出开心表情；
  - 点击港湾水面或海鸥附近：惊起一阵海鸥向上翻飞盘旋 + 轻柔海鸥鸣叫（`audio.playSeagull?.()`）。

#### 场景四：雪见汤烟（`snow_onsen` · 图标 `♨️`）
- **触发条件**（纯函数 `_srDetectSnowOnsen(state)`，常量 `SNOW_ONSEN_MIN_TREES = 3`）：
  - 对地图上每个 `building.type === 'onsen'`：
    1. 周围四邻接至少存在 1 格可步行道路（`|getRoadWalkLevel(nb) - onsen.level| <= 1`）；
    2. 在以该温泉为中心的 5×5（切比雪夫距离 `<= 2`）范围内，统计 `nature.type === 'pine' || nature.type === 'maple'` 格数 `>= 3`（不限层高，允许依山松枫环抱高台温泉）。
  - 成立时返回实例：`{ sceneId: 'snow_onsen', onsenCell, roadCells, treeCells, affectedCells }`。
- **视觉装饰（`meshBuilder.js` 静态合批）**：
  - 温泉四周非道路侧增设低矮**和风竹围篱**（`toneProfile: 'wood'`），入口侧增设**暖纸石灯**（黄昏/夜晚及雪天亮起温润琥珀暖光）与小木桶/毛巾矮凳。
  - 出生或漫步在 `snow_onsen` 周边路段的游客可穿浴衣主题，在温泉前停留时做暖手/观赏动作。
- **动态演出（`sceneEffects.js` 对象池，零分配）**：
  - **浓郁汤雾池**（柔和半透明暖白蒸汽球 `InstancedMesh`，上限 48，`castShadow = false`、`receiveShadow = false`、`depthWrite = false`）：
    - 常态下在 `onsenCell` 汤池上方缓缓袅袅升起比普通温泉更饱满的暖雾；
    - **雪天（`weatherMode === 'snow'`）高潮**：汤雾生成速率与上升飘散范围加倍，叠加一层低矮淡暖色水汽光晕，呈现冷雪遇热汤的治愈对比。
- **互动**：
  - 点击温泉或竹篱灯：额外腾起一阵丰盈暖雾 + 轻柔汤泉水汽声 + 附近游客弹出惬意表情。

#### 场景五：萤火海岬（`starlight_cape` · 图标 `✨`）
- **触发条件**（纯函数 `_srDetectStarlightCape(state)`，常量 `CAPE_MIN_FLORA = 2`、`CAPE_MIN_WATER = 2`）：
  - 对地图上每个 `building.type === 'lighthouse'`：
    1. 切比雪夫距离 `<= 2` 内至少存在 1 格可步行道路；
    2. 切比雪夫距离 `<= 2` 内至少存在 **2** 格 `nature.type === 'flowers' || nature.type === 'pine'`（沿用既有 `flowers` 🌼 野花灌木与 `pine` 海松，不新增第 5 种植物类型，保持存档与分享码完全兼容）；
    3. 切比雪夫距离 `<= 2` 内至少存在 **2** 格无建筑水面（`level === 0 && !building && !road`）。
  - 成立时返回实例：`{ sceneId: 'starlight_cape', lighthouseCell, roadCells, floraCells, waterCells, affectedCells }`。
- **视觉装饰（`meshBuilder.js` 静态合批）**：
  - 邻近海岬道路临海边缘增设**原木观景栏杆桩**与**海岬木长椅**（`toneProfile: 'wood'`），白天即为雅致的海角观景点。
- **动态演出（`sceneEffects.js` 对象池，零分配）**：
  - **海岬萤火池**（`THREE.Points`，上限 80，`AdditiveBlending`、`depthWrite = false`、`castShadow = false`、`receiveShadow = false`）：仅在**黄昏/夜晚**显现，沿 `floraCells` 与 `lighthouseCell` 周边缓慢脉动漂浮（柔和暖金 `#ffe98a` 与淡青绿 `#b8f5b0`）。
  - **海面星芒池**（`THREE.Points`，上限 60，`AdditiveBlending`、`depthWrite = false`）：仅在**黄昏/夜晚**于 `waterCells` 贴水面微上方轻轻呼吸闪烁，与灯塔旋转光束相映成趣（注意绝不干扰灯塔光束本身的无阴影/无深度写入属性）。
- **互动**：
  - 黄昏/夜晚点击灯塔、海岬草木或观景栏杆：惊起一小群萤火绕着灯塔螺旋上升起舞 + 轻柔风铃/星光音效（`audio.playFireflyChime?.()`）；白天点击则触发温和的游客驻足眺望。

#### `buildSceneContext` 与 POI 同步扩展
- `buildSceneContext(activeScenes)` 扩展返回：`harborStalls`、`harborCoastRoads`、`snowOnsenCells`、`snowOnsenRoads`、`starlightCapeRoads`、`starlightCapeFlora`。
- `collectWanderPois` 新增对应兴趣点类型（`harbor_market`、`snow_onsen`、`starlight_cape`），附身游客步行时也会主动去逛早市、在雪见温泉前驻足、去海岬观景台看灯塔。

### 5.4 数据驱动的线索旅者、线索库与 3 张新明信片
- **`SCENE_RULES` 扩展字段**：每条规则统一携带 `startToast`、`endToast`、`clueSpeaker`（如「海港老渔夫」「踏雪旅人」「观星青年」）、`clueDialog`（线索旅者单页闲谈对白），移除 `main.js` 中对 `summer_festival` / `sakura_approach` 的硬编码分支。
- **三条新场景线索文案规划**：
  - `harbor_market`：
    - `vagueHint`：「清晨海风里，好像夹杂着海鸥鸣叫和木箱碰撞的清脆声响……」
    - `clearHint`：「听说在靠海的石板路或水桥旁连起几间町屋，白天就会热闹地支起渔港早市。」
    - `clueDialog`：「清晨路过海边时听见海鸥叫个不停——要是在临海的小路旁多聚起几间町屋，早市的蓝白布棚和鲜鱼摊准会热闹起来。」
  - `snow_onsen`：
    - `vagueHint`：「山间松风深处，隐约飘来带着木香与竹叶气味的温热白雾……」
    - `clearHint`：「在温泉旅馆周围种上几棵海松或红枫、再通上小路，下雪时能看见最治愈的雪见汤烟。」
    - `clueDialog`：「这岛上的温泉若是被海松或红枫环抱、门前再通一条小路，围篱暖灯就会悄悄亮起——赶上下雪天，整座汤池都像画里一样。」
  - `starlight_cape`：
    - `vagueHint`：「夜里灯塔照过的海角草丛间，偶尔会浮起像星屑一样的微光……」
    - `clearHint`：「给海边灯塔旁铺上观景小路，再种些野花灌木或海松，入夜后海岬就会迎回萤火与星芒。」
    - `clueDialog`：「听说只要海边灯塔旁有条能散步的小路，再添几丛野花或海松守着海岸，天黑后萤火就会绕着海角飞起来，连海面也会跟着闪星光呢。」
- **新美术资产（3 张淡水彩 + 彩铅明信片）**：
  - 使用 `image-generator` 按既有高明度淡水彩 + 写意彩铅手绘风格生成 3 张场景明信片，压缩为 WebP data URL 写入 `SCENE_ART_DATA`（`js/travelerArtData.js`）：
    1. `harbor_market`（潮音渔港早市：海湾清晨、蓝白条纹布棚、木渔箱与海鸥）
    2. `snow_onsen`（雪见汤烟：飘雪松枫环抱的露天温泉、竹篱暖纸灯与缭绕热雾）
    3. `starlight_cape`（萤火海岬：夜色灯塔、暖金光束、海角草木萤火与海面星光）
- **线索库 UI**：自动遍历全部 5 条 `SCENE_RULES`，沿用三阶段卡片（未听说剪影 → 已听说半明暗清晰提示 → 已实现点亮并可放大保存手绘明信片）。

### 5.5 轻量音频扩展（`js/audioEngine.js`）
新增 3–4 个零外部资源的 Web Audio 合成轻音效（音量克制、不喧宾夺主）：
- `playStationChime()`：两音清脆日系小站发车/到站叮咚声（附身上车与下车时触发）。
- `playSeagull()`：柔和远景海鸥轻鸣（点击渔港海鸥/海面惊起时触发，带冷却防刷屏）。
- `playFireflyChime()`：清灵高音微鸣（点击海岬萤火起舞时触发）。
- 现有 `playSteamPuff` / `playOnsenSplash` 复用于雪见汤烟互动。

## 6. 验证
- **单元测试（`node --test tests\*.test.mjs`）**：
  - 新增乘车状态机纯函数单测（`walk`→`waitStation`→`ride`→`alight`→`walk` 完整流转、18s 无车候车超时兜底、蒸汽机车选客厢 `cars[1]`、双节推挽掉头保持车厢、无路车站跳过下车、`auto` / `next` / `stay` 三种下车意图、`computeCabinSway` 与 `computeCabinCameraPose` 边界）。
  - 新增 3 个场景规则单测（`harbor_market` 临海路/町屋门槛与与夏日祭重叠判定、`snow_onsen` 温泉+松枫+通路判定、`starlight_cape` 灯塔+草木+水面+通路判定、`diffActiveScenes` 与 `buildSceneContext`、多场景线索旅者按序轮换）。
  - 既有 67 项单测全部保持通过。
- **真实 WebGL 浏览器实测**：
  - 附身游客自然走到车站候车 → 电车进站停靠自动上车 → 验证 3D 车厢木窗框、吊环晃动、拖动左右环视、进隧道光影与闷音、一键切【车外跟车】、点【下一站下车】平滑下车继续步行、拍明信片保留车窗构图。
  - 分别搭建并触发 `harbor_market`、`snow_onsen`（切雪天验证高潮汤雾）、`starlight_cape`（切夜晚验证萤火与星芒及点击互动），核验与夏日祭同街不闪烁、无阴影/无描边污染、线索库 5 张卡片与 3 张新手绘明信片展示与下载正常、控制台 0 报错。
- **打包**：`python build_windows_exe.py` 成功生成 `diorama_3d_standalone.html` 与 `dist\潮音电车箱.exe`。

## 7. 留给实现者的决定
- 车厢内饰具体坐标微调（窗柱厚度、座椅与吊环尺寸、弹簧刚度与阻尼系数）。
- 海鸥翅膀扇动频率、汤雾上升速度与粒子缩放曲线、萤火脉动相位参数。
- 顶部乘车横幅在窄屏（移动端）下的按钮折行与文案精简。
- Web Audio 合成音效的具体频率与包络时长。
