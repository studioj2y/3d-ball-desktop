# 潮音电车箱 · 直觉交互改造与旅人心愿 设计文档

- 日期：2026-12-08
- 范围：3D 主版（`index.html` + `js/*`）及 Windows 桌面壳的 UI 自动测试；Sprite Stack 版已隐藏，只保证不报错。
- 状态：待用户最终确认

## 1. 意图与原因

现在玩家进入游戏后，要面对约 45 个常驻控件。核心循环（看心愿 → 建造 → 达成 → 寄明信片）被氛围设置、列车参数稀释；心愿只写目标，不告诉玩家下一步做什么；左键拖拽的含义取决于当前工具，需要靠"按住空格防误建"补救；最治愈的互动（点电车、摇樱花、撸猫）藏在"互动观赏"工具的提示里。

本次改造的目的：**让玩家不看说明就能直觉地上手、推进游戏**。具体做法：
1. 把游戏目标变成岛上**看得见的旅人**，点他就知道要做什么；
2. 去掉"互动 / 建造"模式的切换负担：不拿工具时就是在看和点，拿起工具才是建造；
3. 工具随进度出现，设一次就不再动的设置统一收纳起来。

## 2. 目标 / 非目标 / 反目标

**目标**
- 首屏常驻控件从约 45 个降到约 15 个，开局工具从 11 个降到 6 个。
- 新玩家不读任何文字说明，也能在 3 分钟内完成第一位旅人的心愿。
- 心愿的发起、进度、交付都发生在 3D 岛上（旅人头顶气泡），而不是角落的卡片里。
- 老存档无损：已完成的心愿、已解锁的内容、岛上的建筑全部保留。

**非目标（本轮不做）**
- 旅人走到心愿地点拍照、寄出后留下纪念物、旅人之间的对话。
- 旅人真正登上电车（离开时用"走回车站后淡出"代替）。
- 旅人寻路（移动只做直线插值）。
- Sprite Stack 版的旅人与新 UI。
- 新增或重画任何插画素材。

**反目标（出现就算失败，即使功能能跑）**
- 新手找不到"怎么放下工具"，或在手机网页上无法放下。
- 旅人气泡遮挡建造视线，或在远景时点不中。
- 老玩家升级后少了工具或丢了心愿进度。
- 桌面版 `--self-test` / `--ui-smoke-test` 失败，或冷启动白屏时间变长。

## 3. 约束

- 纯原生 ES Module + Three.js r160（`vendor/three.module.min.js`），无构建工具；`build_standalone.py` 会把 `JS_ORDER_3D` 中的模块拼接成单文件，**顶层符号不能重名**，新模块要加入该列表。
- 存档 `schemaVersion` 保持 3；新字段都是可选的，读档时缺失要有默认值（`worldState.js` 的 `serialize` / `deserialize` / `createDefaultPrefs` / `mergePrefs`）。
- `js/constants.js` 的 `TOOLS`、`js/discoveryAndWishes.js`、`js/sharedUi.js` 同时被 `js/spriteStack/main.js` 引用：只能**加字段**，不能删项、不能改现有字段的含义；`sharedUi.js` 里的 DOM 查询必须对元素缺失做空值保护。
- 桌面自动测试（`desktop_app.py` `run_ui_smoke_test`）会点击这些 id：`btn-intro-enter`、`btn-compact-mode`、`btn-compact-expand`、`btn-always-on-top`、`btn-horn`、`btn-follow`、`btn-exit-follow`、`btn-switch-style`。这些 id 必须保留且可被 `.click()` 触发（元素隐藏时 `.click()` 仍然有效）。
- 渲染性能：旅人最多同时 3 位；气泡用 DOM 层，每帧只做 3 次坐标投影；推荐格子光圈最多 10 个，使用共享几何体。

## 4. 方案对比

### 4.1 心愿入口
| 方案 | 说明 | 结论 |
| :--- | :--- | :--- |
| 心愿卡 + 清单可点 | 保留左上角卡片，清单每项可点"去做" | 曾经的 P0 方案，被替代 |
| **岛上旅人** | 旅人站在岛上，头顶"…/！"，点他发起或交付心愿 | **用户选定** |

### 4.2 岛上旅人的外观
| 方案 | 取舍 | 结论 |
| :--- | :--- | :--- |
| **A. 代码搭低多边形小人 + 主色 + 1 件标志道具** | 与岛上建筑、电车风格统一，零素材体积，任意视角都自然；近看较朴素，身份主要靠气泡里的头像 | **用户选定** |
| B. 由插画生成的纸片立牌 | 最像插画；需要新生成并抠图 9 张，体积增加，俯视和侧视有薄片感，墨线描边易出问题 | 未选 |
| C. 真正的 3D 角色模型 | 项目没有模型导入流程，体积和风格难控制 | 排除 |

### 4.3 旅人出场节奏
| 方案 | 取舍 | 结论 |
| :--- | :--- | :--- |
| A. 一次只来一位 | 最干净；卡关时无事可做 | 未选 |
| B. 整章 3 位同时在岛 | 自由度高；同时出现 3 个气泡，新手会分心 | 未选 |
| **C. 第一章一位一位来，第二章起整章同时在岛** | 前期最直观（兼作新手引导），后期不卡关 | **用户选定** |

## 5. 设计

### 5.1 交互基本模型（拿起 / 放下工具）
- 工具栏不再显示"互动观赏"按钮。代码里仍保留 `currentTool = 'interact'`，作为"没拿工具"的默认状态（兼容 SS 版和现有判断 `isInteractEffective`）。
- **没拿工具**：左键拖拽旋转视角；短按点中岛上物体即互动（电车鸣笛并打开电车面板、道岔换向、摇樱花、撸猫、温泉冒汽、旅人）。光标为抓手。
- **拿起工具**：左键点击 / 拖拽是建造；页面加 `tool-held` 类，光标变十字，显示悬停预览框；工具栏下方的提示行里出现「✕ 放下 (Esc)」按钮。
- **放下工具的 4 种方式**：再点一次当前工具；按 Esc（不在跟车或漫游时）；点「✕ 放下」；按数字键 1。
- **右键短按继续保留快速拆除**，长按右键旋转视角（与现状一致）。
- 拿着工具时点中电车：触发电车互动，这一下不算建造。
- 拿着工具时，旅人小人身上的 3D 碰撞球**不参与点击检测**，照常建造（若建在旅人站的格子上，旅人按 5.5.3 自动走开）。拿着工具时想找旅人，就点他头顶的 DOM 气泡（气泡在画布上层，任何状态都能点）或左上角的旅人头像。没拿工具时，碰撞球和气泡都能打开对话框。
- 按住空格临时进入观赏的功能保留，但不再是必要知识；`updateSpacePillUi` 找不到"互动"按钮时静默跳过。
- 默认提示文字改为：「拖拽旋转 · 点岛上的东西互动 · 选工具开始建造」。

### 5.2 右上角收纳
- 常驻 4 个按钮：📷 拍照 `#btn-postcard`、🫧 沉浸 `#btn-compact-mode`（id 保持不变）、🌤️ 氛围 `#btn-atmo`、⚙️ 设置 `#btn-settings`。
- `#atmo-popover`：昼夜三段 `#time-seg`、天气四段 `#weather-seg`、自动轮转开关 `#btn-auto-cycle` / `#chk-auto-cycle`、范围 `#sel-cycle-mode`、节奏 `#sel-cycle-sec`。原来的 `#cycle-popover` 与 `#btn-cycle-cfg` 合并进来后删除。
- `#settings-popover`：
  - 音频三行（`#chk-sfx/#rng-sfx`、`#chk-amb/#rng-amb`、`#chk-mus/#rng-mus`，原 `#audio-popover` 内容搬入后删除原弹层和 `#btn-audio-pop`）
  - 🖋️ 墨线 `#btn-ink-toggle`
  - 📌 置顶 `#btn-always-on-top`（网页版隐藏）
  - 👁️ 隐藏界面 `#btn-hide-ui`
  - 🧩 自由建造 `#chk-free-build`
  - 🗺️ 地图与存档 `#btn-world-menu`（打开现有 `#modal-world`）
  - 🎬 重看新手引导 `#btn-replay-onboarding`
- 同一时间最多开一个弹层；点击弹层外部关闭。
- `#modal-world` 底部的快捷操作说明 `.help-notes` 同步更新为新的操作方式。
- 沉浸模式的 `#compact-bar` 不变。

### 5.3 电车面板
- 右下角原 `.wood-controller` 整块放进默认隐藏的 `#train-panel`，内部所有 id 不变（`#train-speed`、`#btn-horn`、`#btn-reverse`、`#btn-follow`、`#btn-roam`、`#train-skin-select`、`#btn-train-minus/plus`、`#train-count-label`、`#speed-readout`、`#trip-readout`）。
- 右下角只常驻一个小按钮 `#btn-train-chip`，显示「🚃 👤 N」（N = 累计载客数 `totalTrips`），点击展开 / 收起面板。
- 在岛上点中电车时，除原有的弹跳 + 鸣笛外，也会打开 `#train-panel`。面板固定从右下角弹出，不跟随电车移动。

### 5.4 工具随进度解锁
- 开局 6 个：⛰️ 地形、🛤️ 铁轨、🧱 小路、🚉 车站、🌸 自然、🧹 拆除。（第一章"樱花道口"需要铁轨与小路在平地上交叉，所以小路必须开局就有。）
- 完成任意 1 个心愿：解锁 🏮 町屋。
- 完成 3 个心愿（= 第一章全部完成、第二章旅人上岛）：解锁 🗼 灯塔、♨️ 温泉、⛩️ 神社。
- `TOOLS` 项新增可选字段 `unlock: { wishes: N }`（SS 版忽略该字段）。
- 新模块 `js/guidance.js` 导出 `isToolUnlocked(toolId, state)`，满足任一条件即解锁：
  1. `state.prefs.freeBuild === true`；
  2. `state.completedWishes.length >= unlock.wishes`；
  3. `state.unlockedTools` 中已有该工具；
  4. 岛上已存在该建筑类型——**只在以下时机检查**：读取老存档（存档里没有 `unlockedTools` 字段）时、导入分享码或 JSON 时。切换预设地图（包括默认开局的 `bottle`，它在 (8,5) 预置了一栋町屋，仅作装饰）和一键生长**不会**触发这条规则，以免开局就解锁町屋，或用一键生长跳过解锁节奏。
  一旦解锁就写入 `state.unlockedTools`，之后永久有效。
- 未解锁的工具显示为灰色带 🔒；点击或按快捷键时提示解锁条件（如「寄出第一张旅人明信片后解锁」），不会切换过去。
- 新解锁时工具按钮闪光，并弹出提示「🔓 新工具「温泉旅馆」：和风露天汤泉……」（文案取自 `TOOLS[].tip`）。
- **自然工具的款式条**：选中自然工具时，在色板位置 `#palette-bar` 显示 4 个款式（樱花 / 红枫 / 海松 / 野花）；种植使用当前选中的款式，不再靠连点切换。
- 町屋保留"再点一次叠成两层"，悬停预览时提示「再点一次可叠高」。

### 5.5 旅人心愿系统

#### 5.5.1 章节与出场节奏（方案 C）
- 当前章节 = 还有未寄出心愿的最小章节号（`WISHES[].chapter`）。9 个心愿全部寄出后，岛上不再有旅人。
- **第一章**：按 `WISHES` 顺序，只有第一个未寄出的心愿对应的旅人在岛上（小凪 → 小葵 → 阿健）。
- **第二、三章**：当前章节所有未寄出心愿的旅人同时在岛上（最多 3 位）。
- 只有旅人在岛上的心愿才能被寄出。后续章节的心愿在图鉴的"三章心愿"页里显示为「第 N 章开启后到来」。
- 旅人到达时如果条件已满足，直接显示「！」。

#### 5.5.2 状态机
```
due（应到达）→ arriving（下车 / 走入，约 2 秒）→ waiting「…」
waiting --点击--> 对话框 → heard（已听取，气泡显示进度图标）
heard --条件全部满足--> ready「！」（跳动）
ready --点击--> 交付对话框「寄出明信片」→ claim（沿用现有 claimActiveWish 的奖励逻辑与 showTravelerCardModal）
claim → leaving（走回最近的车站后淡出，约 3 秒）→ 移除；按节奏让下一位进入 due
```
- `heard` 状态要持久化（`state.heardWishes`，一个 Set），读档后已听取过的旅人直接显示进度图标，不再显示「…」。
- `ready` 不持久化，每次由 `scanDiscoveriesAndWishes` 的 `wishStatuses[].ready` 实时决定；若条件后来被拆掉，会从「！」退回进度图标。

#### 5.5.3 位置与移动
- **到达**：岛上有车站且有运行中的电车时，等下一次停站回调（`trainSys.update` 的 `onStationStop`），从那座车站旁边出现；没有车站，或 20 秒内没有停站，就从最近的穿球门格（`PORTAL_WEST` / `PORTAL_EAST`）附近的陆地走入。读档时已在岛上的旅人直接出现在等待位置，不播放到达动画（新存档的新手引导除外）。
- **等待位置**：用该旅人心愿第一条未完成项的 `guide.hint`，通过 `computeHintCells` 找候选格，取离车站最近的一个**无建筑陆地格**（海面候选格则取它相邻的陆地格）；找不到就站在车站旁边；连车站都没有，就站在离岛中心最近的空陆地。多位旅人不能站同一格。
- **待机**：在所站格子内以半径约 0.25 小幅踱步，高度 = 该格地面高度（`level * LEVEL_H`）。
- **避让**：每次 `rebuildAffectedRegion` 之后，若旅人所在格子出现了建筑，或变成海面且没有路，就直线走到最近的空陆地。
- 旅人是独立系统，不放在 `trainSys.crittersGroup` 里，不会被 `rebuildCritters` 清掉。

#### 5.5.4 外观（方案 A）
- 低多边形小人：身体（圆柱）+ 头（球）+ 头发或帽子 + 1 件标志道具，整体高度约 0.22（普通居民约 0.14）。喵丸是一只坐姿小猫。
- 在旅人身上放一个半径约 0.35 的隐形碰撞球，提高远景时的点中率。
- 每位旅人的配色与道具（由插画头像提取，**请用户过目确认**）：

| wishId | 上衣主色 hex | 下装或次色 hex | 发色 hex | 肤色 hex（猫则写毛色） | 最有辨识度道具/配饰 | 有没有帽子 |
| --- | --- | --- | --- | --- | --- | --- |
| wish_loop_bridge | #9AB281 | #D15B41 | #262F38 | #FDE6CF | 红色流苏围巾 | 有（#F1D075） |
| wish_crossing_sakura | #ECA5AE | #F7F0DF | #5D3D30 | #FBE1D0 | 复古胶片相机 | 有（#F5E8CE） |
| wish_first_switch | #2E486B | #F0E4CC | #2B2724 | #FCDCC2 | 颈挂金色哨子 | 有（#283E5C） |
| wish_tunnel_sea | #A69977 | #AFCAD8 | #9A958E | #F3C29B | 细框圆形眼镜 | 有（#647786） |
| wish_ramen_station | #C56333 | #F0EFEA | #2E2B29 | #FCE1CC | 拉面碗和木筷 | 无 |
| wish_onsen_lighthouse | #43658B | #EBE1CC | #3B2E26 | #F9D5B5 | 手持木柄画笔 | 有（#763945） |
| wish_dual_loop | #33466B | #F4ECE0 | #252932 | #FCE2CE | 樱花木制发簪 | 无 |
| wish_four_flora | #9DC0A0 | #FAF2DF | #9E7043 | #FCE1CC | 花环与手捧野花 | 无 |
| wish_grand_town | #F6EAC8 | #C13646 | 无（猫） | #D88A48 / #FAF3E8 | 红色领结 | 有（#293D5C） |

#### 5.5.5 头顶气泡（DOM 层 `#traveler-bubbles`）
- 每帧把旅人头顶坐标投影到屏幕上，放置 DOM 气泡；气泡最小点击尺寸 34px，在旅人背对镜头或被相机裁掉时隐藏；跟车的车头视角下隐藏。
- 三种外观：
  - `waiting`：白底和纸气泡里一个缓慢闪动的「…」；
  - `heard`：心愿项的小图标 + 进度点，如「🌉 ○●」（每个清单项一个点，完成为实心）；
  - `ready`：橘色气泡里一个跳动的「！」，并带轻微发光。
- 镜头拉近（相机到旅人距离 < 12）或鼠标悬停时，气泡左侧显示 22px 圆形头像（`getTravelerAvatarUrl(wishId, '3d')`）。
- 点击气泡（任何状态）或旅人小人（仅在没拿工具时）：打开旅人对话框。

#### 5.5.6 旅人对话框 `#modal-traveler`
- 头部：圆形头像、旅人名、心愿标题（复用 `WISHES` 的 `traveler`、`title`）。
- 正文：心愿描述 `desc`；清单（`getWishChecklist` 返回的项），未完成的项可点「→ 去做」；奖励文字 `rewardText`。
- 底部按钮：未达成时为「好的，我去准备」（关闭）；达成时为「📮 寄出明信片」（执行交付）。
- 首次打开即把该心愿写入 `state.heardWishes`。

#### 5.5.7 推荐格子（原 P0 的内容）
- `getWishChecklist` 的每一项新增可选字段 `guide: { tool, hint, tip, variant?, action? }`（SS 版忽略）。
- 点「→ 去做」：关闭对话框；若 `tool` 已解锁，就拿起该工具（自然工具同时选中 `variant`），在岛上亮出 `computeHintCells(state, hint)` 返回的推荐格子光圈，并把 `tip` 显示在工具栏提示行；若工具未解锁，提示解锁条件；有 `action` 的项执行对应动作（`trainPanel` 打开电车面板，`album` 打开图鉴）。
- 光圈：最多 10 个共享几何体的发光圆环，放在场景根节点（不参与 `raycastGrid` 检测），呼吸闪烁；以下情况消失：12 秒后、换了工具、该项完成、放下工具。
- `js/guidance.js` 导出 `computeHintCells(state, hintKind, max = 8)`，提示类型如下：

| hint | 含义 |
| :--- | :--- |
| `coast` | 与陆地相邻的海面格（瓶内） |
| `coast_land` | 与海面相邻的无建筑陆地格 |
| `track_end` | 只连通 1 个方向的铁轨格（不含穿球门外侧） |
| `track_mid` | 恰好连通 2 个方向的铁轨格 |
| `track_straight` | 平地（level 1）上直线铁轨且没有小路的格子 |
| `near_track` | 与铁轨相邻的无建筑陆地格 |
| `near_station` | 车站 2 格内的无建筑陆地格 |
| `house_1f` | 一层町屋 |
| `hill` | level ≥ 2 的无建筑陆地格 |
| `slope` | 与高一级陆地相邻、可以修石阶的陆地格 |
| `land_free` | 无建筑、无铁轨、无小路的陆地格 |

  如果一个候选格都找不到：只拿起工具，提示行改为对应的兜底提示（如 `hill` 找不到时提示「先用 ⛰️ 地形工具堆出 2 级以上的山坡」）。

- 各心愿清单项的 guide 映射：

| 心愿 | 清单项 | tool | hint | tip / 备注 |
| :--- | :--- | :--- | :--- | :--- |
| wish_loop_bridge | 闭合铁道环线 | track | track_end | 把铁轨两头连起来，或接到东西两侧的穿球门 |
| wish_loop_bridge | 海上栈桥 | track | coast | 从岸边把铁轨拖进海里，就会变成栈桥 |
| wish_crossing_sakura | 樱花叮当道口 | road | track_straight | 用小路横穿平地上的铁轨 |
| wish_crossing_sakura | 樱花树 | nature（variant: sakura） | near_track | 在铁道旁种一棵樱花 |
| wish_crossing_sakura | 小车站 | station | near_track | 车站要放在铁轨旁边 |
| wish_first_switch | 三岔/四岔道岔 | track | track_mid | 从已有铁轨的中段向旁边拖出支线 |
| wish_tunnel_sea | 穿山隧道 | terrain | hill | 堆出 2 级以上山丘，再让铁轨穿过去 |
| wish_tunnel_sea | 海边灯塔 | lighthouse | coast_land | 灯塔放在海边 |
| wish_tunnel_sea | 海上栈桥长度 4 | track | coast | 让栈桥再长一些 |
| wish_ramen_station | 车站邻近町屋 | house | near_station | 在车站两格内盖町屋 |
| wish_ramen_station | 町屋总数 4 | house | near_station | 再多盖几栋 |
| wish_ramen_station | 2 层町屋 2 栋 | house | house_1f | 再点一次町屋就能叠高 |
| wish_onsen_lighthouse | 露天温泉 | onsen | land_free | — |
| wish_onsen_lighthouse | 海边灯塔 | lighthouse | coast_land | — |
| wish_onsen_lighthouse | 高坡神社 | shrine | hill | 找不到时提示先堆山坡 |
| wish_onsen_lighthouse | 爬坡石阶路 | road | slope | 小路爬坡会长出石阶 |
| wish_dual_loop | 车站数量 2 | station | near_track | — |
| wish_dual_loop | 铁轨 30 格 | track | track_end | 把铁道再延长一些 |
| wish_dual_loop | 同屏 2 列电车 | — | — | action: trainPanel，提示「在电车面板里点 ＋」 |
| wish_four_flora | 4 种植物 | nature（variant: 第一个缺少的种类） | land_free | — |
| wish_four_flora | 植被总数 10 | nature | land_free | — |
| wish_four_flora | 朱红太鼓桥 | road | coast | 把小路铺进海里会变成太鼓桥 |
| wish_grand_town | 图鉴进度 10 | — | — | action: album |
| wish_grand_town | 道岔+温泉+神社+灯塔 | — | — | 仅提示，不拿工具 |

#### 5.5.8 进度反馈
- `applyToolAtCell` 记录最后一次成功建造的格子 `_lastBuildCell`。
- `syncDiscoveryAndWishes` 对比岛上每位 `heard` 旅人清单项的上一次完成情况；有项刚变成完成时，在 `_lastBuildCell` 上方冒出「✓ 小凪 2/3」的浮动气泡（DOM，向上飘 1.6 秒后消失），同时旅人气泡的进度点刷新。

#### 5.5.9 左上角「旅人」按钮与边缘箭头
- 左上角保留 `#btn-rank-pill`（等级）和 `#btn-open-album`（图鉴）。`#btn-toggle-wish` 和 `#wish-card` 改为 `#traveler-pill`：并排显示岛上旅人的圆形小头像（1–3 个），`ready` 的头像右上角带「！」，`waiting` 的带「…」。
- 点击某个头像：相机平滑移到该旅人附近（复用 `startCameraTween`，目标距离约 9），然后打开对话框。
- 旅人在画面外，且状态为 `waiting` 或 `ready` 时，屏幕边缘出现指向他的小箭头（头像 + 箭头），点击效果同上。
- 不再设置屏幕中央的"寄出明信片"提示。

#### 5.5.10 交付与离开
- 点「📮 寄出明信片」：执行现有的奖励逻辑（解锁涂装 / 列车位 / 明信片收录、提示文案、`showTravelerCardModal`）；旅人挥手（左右摇摆 0.6 秒），进入 `leaving`。
- 交付后：触发工具解锁检查（5.4），并按节奏（5.5.1）让下一位旅人进入 `due`。
- 原来"切换当前心愿"的 `state.activeWishIdx` 只在图鉴中使用，不再驱动主界面。

### 5.6 新手引导（取代原 P4）
- **触发**：开场画面点「进入」后（`_buildIntroOpts().onEnter`），且满足：`prefs.onboardingDone` 为 false、`completedWishes` 为空、`totalTrips === 0`。
- **流程**：
  1. 页面加 `onboarding` 类：隐藏右上角、`#btn-train-chip`、等级和图鉴按钮，只保留底部工具栏和旅人相关元素；工具栏中只有 🛤️ 铁轨高亮，其他工具半透明。
  2. 小凪随第一次停站下车（10 秒内没停站就直接在车站旁出现），「…」闪动，相机平滑推近，旁边提示气泡「点一下她」。
  3. 对话结束后，自动对第一条未完成项执行「→ 去做」（拿起铁轨、亮出推荐位置）。
  4. 每次成功建造后，在建造格旁依次显示提示：①「拖动就能铺铁轨」②「试着把铁轨拖进海里，会变成栈桥」③「按 Esc 或再点一次工具就能放下，放下后可以点电车」。
- **结束条件**（满足任一）：小凪的心愿变为 `ready`；完成 3 次成功建造并放下过一次工具；点击引导气泡上的「跳过」。结束时移除 `onboarding` 类，其余界面 0.4 秒淡入，`prefs.onboardingDone = true` 并保存。
- **重看**：设置里的「🎬 重看新手引导」会重置 `onboardingDone` 并立即重新开始（岛上的进度不变；若小凪已寄出，就只播放工具操作提示部分）。

### 5.7 存档与兼容
- `WorldState` 新增 `unlockedTools: Set<string>` 和 `heardWishes: Set<string>`，写入 `serialize`，`deserialize` 时缺失则为空集。
- prefs 新增 `freeBuild: false`、`onboardingDone: false`，`createDefaultPrefs` 与 `mergePrefs` 都要加。
- 老存档：读档后（`applyLoadedStateAndPrefs`），若 `completedWishes.length > 0` 或 `totalTrips > 0`，就设 `onboardingDone = true`；工具按 5.4 的规则立即补齐解锁；已寄出的旅人不再出现；当前章节和在岛旅人按 5.5.1 推算，在岛旅人视为 `heard`（不打扰老玩家）。
- 切换预设地图、一键生长、导入分享码或 JSON 后：重新计算旅人等待位置，并重新检查工具解锁。

### 5.8 Sprite Stack 版与桌面版
- SS 版：`TOOLS`、`getWishChecklist` 只是新增字段，原有渲染不变；`sharedUi.js` 改动都要空值保护。SS 版入口仍由 `ENABLE_SPRITE_STACK = false` 隐藏。
- 桌面 `desktop_app.py` 的 `run_ui_smoke_test`：保留现有步骤，在"3D 主版检查"中追加断言：工具栏中没有 `data-tool="interact"` 按钮；`#btn-atmo` 与 `#btn-settings` 存在；点 `#btn-train-chip` 后 `#train-panel` 可见；`#traveler-pill` 存在。由于自动测试使用全新临时存档，引导会被触发，测试需先点引导的「跳过」按钮（给它一个固定 id `#btn-onboarding-skip`）再继续。

## 6. 已定事项 vs 留给开发者

**已由用户确定**：岛上旅人入口；外观方案 A；节奏方案 C；拿起 / 放下工具的模型；右键短按保留快速拆除；工具解锁节奏（开局 6 个 / 1 个心愿解锁町屋 / 3 个心愿解锁灯塔、温泉、神社）；右上角收纳成 4 个按钮；电车面板收为小按钮；新手引导由小凪下车开始。

**规划者的决定（可在确认时修改）**：到达时条件已满足就直接「！」；不设屏幕中央的寄出提示；离开用"走回车站后淡出"代替真正上车；`heard` 持久化而 `ready` 实时计算；老存档的在岛旅人直接视为 `heard`；旅人身高约 0.22；拉近显示头像的距离阈值为 12；工具解锁的"建筑已存在"规则只对老存档迁移和分享码 / JSON 导入生效，预设地图与一键生长不触发；拿着工具时旅人的 3D 碰撞球不拦截点击，气泡始终可点。

**留给开发者**：各弹层和气泡的具体 CSS 与动画曲线；低多边形小人的具体网格尺寸与道具造型（配色以 5.5.4 的表格为准）；光圈的视觉样式；`computeHintCells` 的候选排序细节（建议按离车站或镜头焦点由近到远）；代码拆分方式（建议新增 `js/guidance.js` 与 `js/travelerSystem.js`，并加入 `build_standalone.py` 的 `JS_ORDER_3D`，位置在 `discoveryAndWishes.js` 之后、`main.js` 之前）。

## 7. 验收标准

1. 全新存档（清空本地存储）进入：开场 → 小凪下车并出现「…」→ 点她弹出对话框 → 自动拿起铁轨并亮出推荐位置 → 铺一段铁轨看到提示和进度气泡 → 可跳过或完成引导。
2. 首屏常驻：右上角 4 个按钮、右下角 1 个电车按钮、底部 6 个可用工具（另有 4 个带 🔒）、左上角等级 / 图鉴 / 旅人 3 个按钮。
3. 再点工具、按 Esc、点「✕ 放下」、按 1，都能放下工具；放下后点电车会打开电车面板。
4. 设置中开启「自由建造」后，10 个工具全部可用；关闭后仍保留已解锁的工具。
5. 使用一键生长「✨ 云端繁华电车镇」后，在岛旅人出现「！」→ 点击 → 寄出明信片 → 旅人离开 → 第一章下一位旅人到达；第一章 3 位全部寄出后，灯塔、温泉、神社解锁，第二章 3 位同时上岛。
6. 老存档（已完成 ≥ 1 个心愿）载入：不触发引导、工具不减少、已寄出的旅人不再出现。
7. 浏览器全程控制台、页面、WebGL 报错为 0；`build_standalone.py` 构建成功，单文件 JS 语法检查通过。
8. Windows 桌面版 `--self-test`、`--ui-smoke-test` 均以退出码 0 通过，且无残留进程。
