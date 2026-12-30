# 潮音电车箱 · 画质锁档、P1 内容深度扩展（3 新小件 + 四季氛围 + 天气游客反应）与 2K 封面重拍 设计规范

- **日期**：2026-12-30
- **状态**：已获用户确认，直接推进实现
- **适用范围**：`shiooto_diorama` 主仓库（`main` 分支）

## 1. 目标与核心原则

本次迭代同步完成三项产品化体验升级：
1. **设置面板手动画质档位切换**：让核显、独显与高分屏玩家均可在「自动 / 高清手绘 / 均衡流畅 / 轻享省电」间自由锁定画质并持久保存。
2. **P1 内容深度扩展**：在不引入任何数值经营机制、不新增 AI 2D 美术的前提下，通过 3 套新微缩 Blender 装饰小件、独立四季调色板氛围、以及天气 × 游客生态反应，显著提升箱庭生命力与可观感。
3. **2K 开场 3D 主视觉封面重拍**：将全岛 16 套 Blender 原创微缩资产（4 地标 + 3 列车 + 4 町屋 + 5 装饰小件）以 2K 超采样 + 4×MSAA 实机直拍更新到开场封面。

### 全局红线与约束
- **零数值原则**：绝不加入金币、票价、评分、进度条等传统经营数值。
- **性能预算**：Intel UHD 620 实机稳态保持 60fps；新增 3 套小件全部采用 `_NoCast`（0 阴影面）并走静态合批（0 增 Draw Call）；四季切换仅动态插值共享材质色与大气参数（0 重建几何、0 增 Draw Call）；雨伞与雪地脚印各占 1 个 `InstancedMesh`（合计仅 +2 Draw Call），全部特效满足 `castShadow = false`、`receiveShadow = false`、`raycast = () => {}`，脚印另加 `depthWrite = false`。
- **美术统一性**：新增 3 套 Blender 资产延续哑光折面手造木构/石雕语言（`sheen: 0`，零塑料反光）；保留原版高明度淡水彩 2D 旅人立绘与明信片不动；默认季节（春 · 樱风）下晴日高明度指标必须通过 `scripts/measure_frame.py --strict`。
- **存档向后兼容**：旧版 v4 存档缺少 `qualityMode` / `seasonMode` 时自动平滑回落默认值（`auto` / `spring`），不破坏既有存档与分享码。
- **单文件打包规范**：行内 `export`，同步维护 `build_standalone.py` 的 `JS_ORDER_3D` 与 `JS_ORDER_SS`。

## 2. 方案细节

### 2.1 设置面板手动画质档位切换
- **枚举与档位映射**：`qualityMode ∈ { 'auto', 'high', 'balanced', 'lite' }`，分别对应自适应、Tier 3（高清手绘）、Tier 2（均衡流畅）、Tier 1（轻享省电）。
- **调速器行为**（`js/motionAndQuality.js`）：
  - `AdaptiveQualityGovernor.setQualityMode(mode, autoInitialTier)`：设为手动模式时锁定 `tier`，`recordFrame()` 立即短路返回 `{ changed: false, ...profile }`；切回 `'auto'` 时恢复平滑帧时监控并尊重 `compactMode` 上限。
  - `getProfile()` 附带 `mode` 与 `isManual` 字段，供 UI 准确展示 `自动 · 均衡流畅` 或 `已锁定 · 高清手绘`。
- **持久化与 UI**：`WorldState.prefs.qualityMode` 持久化；`#settings-popover` 新增画质下拉选择器 `#sel-quality-mode` 与状态读数 `#quality-status-readout`。

### 2.2 3 套新微缩 Blender 装饰小件（全 Ch1，Full & Demo 均含）
1. **`prop_corner_postbox.glb`**（≤ 240 面，0 阴影面 `_NoCast`）：昭和圆筒朱红邮筒（斜檐投递口 + 底座石墩）配木箱绣球花槽，自动点缀在町屋/车站旁约 26% 的安静 Lv.1 石板路角。
2. **`prop_fishing_pier.glb`**（≤ 240 面，0 阴影面 `_NoCast`）：临海木质小钓台（木栈板、系缆木桩、红白救生圈、木鱼箱），在 `_mbAddCoastalShoreDecor` 中点缀于约 10% 的平缓浅滩岸角（与渔船互斥）。
3. **`prop_hillside_jizo.glb`**（≤ 240 面，0 阴影面 `_NoCast`）：山道苔藓石地藏小龛（石台座 + 小石像 + 朱红围兜 + 淡彩供花），自动点缀在约 28% 的 Lv.2/Lv.3 高地安静石板路侧。

### 2.3 四季调色板氛围系统（`spring / summer / autumn / winter`）
- **四季预设**：
  - `spring`（🌸 春 · 樱风，默认）：保持当前清爽明丽春草绿与晴海淡青基准；
  - `summer`（☀️ 夏 · 潮音）：明亮饱满翠绿草坡、通透碧海与微暖盛夏阳光；
  - `autumn`（🍁 秋 · 红叶）：温润琥珀金秋草坡、暖赭树冠染色、深邃秋海与柔和金阳；
  - `winter`（❄️ 冬 · 雪见）：清雅霜白浅草、微冷静谧冬海与通透晴冬光影。
- **零开销着色彩管线**：在 `meshMaterials.js` 中为静态合批草地/植被共享材质暴露轻量季节乘色更新函数 `applySeasonMaterialTint(assets, grassTintHex, foliageTintHex)`，配合 `atmosphere.js` 逐帧平滑插值草地/植被/海面/天光，无需重建网格。
- **UI 与轮换**：`#atmo-popover` 新增「季节」四格按钮组 `#season-seg`；`computeNextCycleStep` 在 `autoCycleMode` 为 `'both'` 或 `'season'` 时同步轮转 `seasonMode`；`WorldState.prefs.seasonMode` 持久化。

### 2.4 天气 × 游客生态反应
- **雨天和纸伞**：`weatherMode === 'rain'` 时，路面游客自动撑起淡彩和纸伞（单一 `InstancedMesh`，按游客编号赋予朱红/青蓝/樱粉/米白/抹茶色，不投阴影），步速略加快至 `1.12×`，跳过拍照与喝水动作，偶发雨天温暖气泡（`☔` / `💧` / `🎵`）。
- **雪天小脚印**：`weatherMode === 'snow'` 时，游客行走每前进 `~0.16` 格交替在左右脚位置写入 1 枚柔和淡青灰椭圆脚印贴片（96 容量环形缓冲 `InstancedMesh`，`castShadow=false`、`depthWrite=false`），约 7 秒内平滑缩小消隐。
- **黄昏海景驻足**：`rebuildCritters` 标记临海石板路游客的 `hasSeaView` 与朝海方位 `seaYaw`；黄昏非雨天时偶发触发 `'gaze'` 行为，面向海面驻足片刻并冒出 `🌇` / `✨` / `🌊` 气泡。

### 2.5 2K 开场 3D 主视觉封面重拍
- 升级 `scripts/render_intro_hero.mjs`：直接加载最新构建（或等待全部 16 套 Blender GLB 完成加载并重建地形网格），在 2K 超采样 + 4×MSAA 下重拍展示全套新地标、新电车、四变体町屋与新海滨小件的封面图，运行 `pack_intro_art.py` 刷新 `js/introArtData.js` 并目测验收。
