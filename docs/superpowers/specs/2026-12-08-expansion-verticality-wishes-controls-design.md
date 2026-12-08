# 潮音电车箱 18×18 扩建、山体立体叠建、心愿梯度、旅人首尾台词与视角平移设计说明

## 1. 背景与目标
根据试玩反馈，本轮迭代围绕 **空间余量、玩法纵深、维度叠建、渐进式旅人心愿梯度、角色叙事温度、键鼠视角手感** 与 **开场重开入口** 一次落地七项改进：
1. **18×18 玻璃瓶扩建**（`GRID_SIZE = 18`、`BOTTLE_RADIUS = 8.85`、约 246 格可用水域/陆地，空间提升约 66%）。
2. **Lv.2+ 山体隧道与山顶立体叠建**（下方穿山铁路、上方山顶神社/温泉/町屋/灯塔/花木/石阶步道互不冲突）。
3. **中后期心愿梯度与实拍明信片条件**（黄昏留影、夜间特色涂装留影、樱/雪天气留影、立体叠建），**站长喵丸严格作为第 9 个压轴最终任务登场**。
4. **引导完结里程碑弹窗 `#modal-finale`**（完成喵丸后提示引导告一段落、整座 18×18 箱庭自由创作，按存档 `finaleShown` 仅触发一次）。
5. **全员旅人自我介绍+引导提示（`introGreeting`）与完工感想（`outroReflection`）**，交付心愿时先阅读感想再点击收下明信片。
6. **键鼠平移与旋转手感升级**：按住 `Space` + 移动鼠标平滑平移视野；按住鼠标右键拖动旋转视角（建造模式下短按右键仍可快拆）。
7. **开场界面「清除缓存从头开始」**（两步内联确认，清扫 Web 存储与桌面 `%APPDATA%\ShiootoDiorama\` 后重置到初始 `18×18` 瓶中浮空站台与小凪开局引导）。

---

## 2. 核心设计细节

### 2.1 `18×18` 地图扩建与平滑迁移
- **常量与拓扑**：`GRID_SIZE = 18`、`HALF_GRID = 8.5`、`BOTTLE_RADIUS = 8.85`；西穿球门 `(0, 8)`、东穿球门 `(17, 8)`，保持 `portalZ = (8 - 8.5) * 1.0 = -0.5` 与玻璃球门环对齐。
- **3D 底座与天际线缩放**：`createDioramaBase`、`TrainInstance` 出入球门坐标（`±9.0` 门环、`±12.2`~`±13.4` 天际轨道）、`AtmosphereSystem` 阴影视锥（`d = 10.2`）、云海半径（内环 `>= 15.5`）及天气粒子范围均由 `BOTTLE_RADIUS`/`HALF_GRID` 推导，避免穿帮与裁剪。
- **老存档迁移 (`14×14 → 18×18`)**：`WorldState.deserialize` 检测到 196 格存档时居中偏移 `+2, +2` 迁入 `324` 格，若旧西/东门 `(2,8)`/`(15,8)` 已连向界外，则自动补齐至 `(0,8)`/`(17,8)` 的门环连接；新旧短码同时支持 `SH2-`（`18×18`）与 `SH1-`（`14×14` 自动居中迁入）。

### 2.2 Lv.2+ 山体隧道立体叠建
- `connectTrack` 与 `placeTrackAuto` 在 `tile.level >= 2` 时仅清理 `station`（车站需位于轨面），**完整保留山顶的 `nature`、`road` 与非车站建筑（`shrine` / `onsen` / `house` / `lighthouse`）**。
- 在已有山体隧道上方放置 `shrine` / `onsen` / `house` / `lighthouse` / `nature` / `road` 时，**保留 `tile.trackMask` 不拆除下方隧道**；在有山顶建筑的山坡铺轨时同样保留山顶景观。
- **逐层拆除**（橡皮擦 / 右键短按）：严格自上而下剥离 `building → nature → road → trackMask → level`；若地形由 `Lv.2` 降至 `Lv.1` 且仍存在铁轨，则清理不可共存的山顶植物/非站建筑，确保不出现穿模。
- 3D 渲染层中 `RAIL_Y = 0.595`、隧道净空顶 `1.055`，`Lv.2` 顶面标高 `1.10`，天然保证山体拱顶与地表建筑齐平衔接。

### 2.3 中后期心愿梯度、拍照印记与压轴喵丸
- `inspectWorldMetrics` 新增统计：`tunnelTopCount`（山体隧道上方叠建任意景观格数）与 `tunnelTopBuildingCount`（隧道上方建有建筑格数）。
- 保存相册 (`#btn-save-album`) 或下载高清图 (`#btn-download-card`) 时调用 `recordCurrentPostcardMood()`，写入 `time_${timeMode}`、`weather_${weatherMode}`、`skin_${currentSkin}`、`photo_combo_${timeMode}_${weatherMode}`、`photo_skin_${timeMode}_${currentSkin}` 到 `state.capturedMoods` 并立即刷新心愿。
- 梯度条件调整：
  - 第 5 棒阿福：`time_sunset`（黄昏拍摄明信片）+ 车站邻近町屋 + ≥4 町屋（≥2 栋 2 层）。
  - 第 6 棒悠太：温泉 + 灯塔 + 高坡神社 + 石阶路 + `tunnelTopCount >= 1`。
  - 第 7 棒阿梅：≥2 车站 + ≥34 格铁轨 + ≥2 列车 + `photo_skin_night_starry || photo_skin_night_steam`。
  - 第 8 棒小晴：4 种自然植物 + ≥12 格植被 + 太鼓桥 + `weather_sakura || weather_snow`。
  - 第 9 棒**站长喵丸**：`getActiveChapterAndDueWishes` 限定前 8 位旅人心愿全部完成后才可登场；要求 `图鉴 >= 10/12` + 道岔/温泉/神社/灯塔齐聚 + `tunnelTopBuildingCount >= 1` + `capturedMoodCount >= 3`（至少 3 种不同时段×天气组合明信片）。

### 2.4 旅人首尾台词仪式感与阶段完结提示
- 9 位旅人在 `WISHES` 中全部补齐 `introGreeting`（自我介绍 + 对应心愿的玩法引导提示）与 `outroReflection`（心愿达成后的暖心感想）。
- 交付心愿分为清晰两步：点击「📮 交付心愿」→ 保留旅人弹窗展示 `outroReflection` 与奖励礼徽章 → 点击「🖼️ 收下纪念明信片」才关闭对话并打开绘本明信片预览；若是压轴的 `wish_grand_town`，关闭明信片预览后弹出 `#modal-finale`（且仅展示一次）。

### 2.5 键鼠视角平移与开场清缓存重开
- `Space` 按住期间切换为屏幕空间相机平移（光标切换为 `grab` / `grabbing`，直接移动鼠标即可拖移 `controls.target` 与 `camera.position`，目标水平半径钳制在 `BOTTLE_RADIUS + 0.6`、高度 `[-2.2, 3.8]`，同时屏蔽绘制并保持左键按下不误建）。
- 鼠标右键在观赏模式与建造模式下均绑定为 `THREE.MOUSE.ROTATE`（建造模式下移动距离 `< 5px` 的右键短按仍执行快速拆除）。
- 开场界面新增 `#btn-intro-reset-fresh`（「🧹 清除缓存从头开始」），点击一次进入确认态，再次点击清理本地 `shiooto_*` 缓存与桌面 `%APPDATA%\ShiootoDiorama\` 存档，重置至初始 `18×18` 瓶中浮空站台并启动小凪开局引导。
