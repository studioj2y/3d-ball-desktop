# 潮音电车箱 · 跨电脑开发交接文档（HANDOFF）

> **换电脑后去哪里找这份文档？**
> 1. **在线直接看（任意设备浏览器）**：`https://github.com/studioj2y/3d-ball-desktop/blob/main/HANDOFF.md`
> 2. **换到另一台开发电脑**：在仓库目录执行 `git pull`（全新电脑先 `git clone https://github.com/studioj2y/3d-ball-desktop.git`），然后直接打开本文件 `HANDOFF.md`。
> 3. **Antigravity 自动接力**：根目录已配置 `AGENTS.md`，在任意电脑用 Antigravity 打开仓库后都会自动加载项目规则；新开会话时只需说「阅读 `HANDOFF.md` 继续开发」即可无缝承接。

---

## 仓库实时快照（自动维护，请勿手改标记内区域）

<!-- AUTO:START -->
| 项目状态字段 | 当前值 |
| :--- | :--- |
| 仓库远端 | `https://github.com/studioj2y/3d-ball-desktop.git` |
| 当前分支 | `main` |
| 最新提交 | `508bd04` (2026-12-31 19:16:03 +0800) |
| 锁定试玩版 Tag | `demo-v0.1.0` |
| 最近验证结果 | 200/200 unit PASS; real-GPU Systems-That-Collide verified (petals+14, fw+4, ff+60, onsen+24, cheer=4, gulls=3, progDelta=0) |
| 自动刷新时间 (UTC) | `2026-12-31T11:16:04Z` |

### 最近提交记录
- `508bd04 feat(ecology): add island-wide emergent interactions (#20 Systems That Collide)`
- `321eb66 chore: update HANDOFF.md snapshot for multi-second stall elimination`
- `0f18b61 perf(stalls): pool scene SpotLights, prewarm dual render targets, and decode BGM async`
- `1174c19 chore: update HANDOFF.md snapshot for crisp MSAA, glass water, and Studio backdrop`
- `ca3b6a9 feat(visuals): add 1-pass crisp MSAA fast-path, glassy translucent water with sunlit seabed, and Studio gallery backdrop`
- `72e03ef chore: update HANDOFF.md snapshot for drawn cel-shaded art upgrade`
- `e3bcd11 feat(art): upgrade to drawn cel-shaded style with closed inverted-hull ink, ribbon-swirl water, and smooth stratified base`
- `fea6ed0 chore: update HANDOFF.md snapshot for seamless Walk-In/Walk-Out camera transitions`
<!-- AUTO:END -->

---

## 当前进度与本轮完成项

- **全岛跨系统生态共振（吸收 `game-mechanics-skill` #20 *Systems That Collide* 涌现设计）**：
  - **纯标签化涌现规则层（`js/uxHelpers.js`）**：新增 `findNearbyTreesForWave`、`pickHornReactingVillagers`、`computeWeatherEcoMultipliers`、`evaluateSceneResonance`（完整兼容运行时 `Map<sceneId, Array<instance>>` 与数组两种输入形态），不绑定任何固定坐标，所有联动均由空间距离与标签自动涌现。
  - **五大跨系统生态联动落地（`js/trainSystem.js` + `js/trainInstance.js` + `js/appBuildTools.js` + `js/main.js`）**：
    1. **列车行驶气流 × 沿途树木/樱花与海鸥**：电车行经树旁自动拂动树冠并震落樱花花雨（每棵树独立 `2.6s` 冷却防刷屏）；驶过跨海栈桥时自动鼓舞海鸥低空加速盘旋。
    2. **主动鸣笛（`Space` / 汽笛键）声波脉冲（`triggerHornWave`）**：一键辐射周边——摇动树冠/落樱、惊跳屋顶橘猫、振翅海鸥、紧邻海面震出清透水波，并让附近最多 4 名非附身游客转身面向电车欢呼跳跃与弹出情境表情（`🎆/🏮/🌸/🌊/👋/🚂`）；进站停靠也会触发温和欢迎欢呼与周边温泉轻雾。
    3. **列车/鸣笛 × 夜间彩蛋场景共鸣**：黄昏/夜晚电车经过或鸣笛靠近「潮音夏日祭」自动触发夜空烟花（行车 `9s` 冷却）、靠近「星光海角」惊起螺旋萤火（行车 `6s` 冷却）、靠近「温泉汤屋」涌起热腾汤雾。
    4. **天气/季节 × 蒸汽与温泉物理耦合**：雪天/冬季时蒸汽机车烟雾更密更厚（`steamScale 1.38×`、频率 `0.68×`），雨天/雪天温泉白雾更加浓郁（`onsenInterval 0.26–0.30s`、`onsenSteamScale 1.24–1.36×`）。
    5. **零额外着色器编译与防呆守卫**：所有特效全部复用既有对象池（零运行时材质/光源新增），并在 `update()` 补齐轻量 mock 列车 `headPos` 空安全守卫。
  - **回归验证**：新增 `tests/systems-collide.test.mjs`（5 项全绿，覆盖全部 5 条规则与真实 `Map` 形态），全量 `200/200` 单元测试 PASS；Intel UHD 620 真机 GPU 实测 `triggerHorn()` 完整触发 `petalsDelta=+14`、`fwDelta=+4`、`ffDelta=+60`、`onsenDelta=+24`、`cheering=4`、`boostedGulls=3`、`shakenTrees=1`、`progDelta=0`、`errors=[]`，已刷新双 Web 版本与根目录单文件版。
- **消除试玩期长达 5–6 秒主线程卡顿（固定数量 SpotLight 场景池 + 双目标着色器后台静默预热 + 异步 BGM 解码）**：
  - **固定数量 `SpotLight` 场景池（`js/trainSystem.js` + `js/meshBuildings.js` + `js/trainModels.js`）**：定位到此前建造灯塔单帧卡死 **`5,738.5 ms`**（`+16` 着色器重编译）的根因是灯塔与列车车厢动态增删 `THREE.SpotLight`，改变全场景 `NUM_SPOT_LIGHTS` 宏定义导致全部受光材质同步重编译；现已移除单体/车厢内置 `SpotLight`，改为在 `TrainAndLifeSystem` 构造期一次性建立常驻 `visible = true` 的固定 **4 盏场景聚光灯池**（2 列车头灯 + 2 灯塔光束，运行期仅更新世界位姿与 `intensity`），彻底锁死 `NUM_SPOT_LIGHTS = 4`，建造灯塔由 **`5,738.5 ms → 146.9 ms`（提速 39×，`+0` 重编译）**，增车/切涂装全部 **`+0` 重编译（`11–51 ms`）**。
  - **双渲染目标（`screen` + `rt`）静默后台预热与签名碰撞修复（`js/main.js` + `js/inkRenderer.js` + `js/meshMaterials.js`）**：定位到首次切换昼→黄昏卡死 **`6,383 ms`**（`+27` 着色器重编译）的根因是晴日 1-Pass 直出（`srgb`）切换至离屏 `rt`（`srgb-linear`）时未预热离屏变体，且旧版预热队列遗漏了 `baseRig.baseGroup`、`trainSys.trains`、`skyDome` 及多个自定义 `ShaderMaterial`（`buildShaderPrewarmSignature` 空键碰撞）；现已修复签名去重与全分组采集，新增 `InkPostPipeline.getOffscreenRenderTarget()` 并在空闲帧静默预热另一渲染目标与常驻保活兜底变体，昼→黄昏冷缓存切换由 **`6,383 ms → 542 ms`（提速 11.8×）**、展台↔晴空由 **`468.7 ms → 64.5 ms`**、建造温泉由 **`856.3 ms → 105.8 ms`**。
  - **异步 BGM Base64 解码（`js/audioEngine.js`）**：`_loadBgmBuffer()` 改为先让出当前交互帧并优先走原生 `fetch('data:audio/mp4;base64,...')` 后台解码，避免 858 KB 音频 `atob` 循环阻塞点击帧。
  - **回归验证**：扩充 `tests/startup-and-prewarm.test.mjs` 与 `tests/glb-pipeline.test.mjs`，全量 `195/195` 单元测试 PASS，Intel UHD 620 实机 `11/11` Smoke & 严格 Visual QA 全绿（`0` 警告），已刷新双 Web 版本与根目录单文件版。
- **单 Pass 硬件 MSAA 清透直出 + 琉璃透明海面 + Studio 极简微缩展台背景落地**：
  - **单 Pass 硬件 MSAA 清透快路径与贴图净化（`js/main.js` + `js/inkRenderer.js` + `js/motionAndQuality.js` + `js/proceduralTextures.js` + `js/worldState.js`）**：
    - `WebGLRenderer` 开启原生硬件抗锯齿（`antialias: true`），默认关闭日常移轴模糊（`dofEnabled: false`，设置面板「📷 微缩景深」仍可一键开启）；`InkPostPipeline` 新增 `shouldBypassPost()`，晴日无模糊时直接单 Pass 原生 MSAA 直绘屏幕（零离屏 RT 拷贝、零高斯模糊、零 20-tap 后处理与噪点纸纹）；黄昏/夜晚或开启景深走离屏 Bloom 时，同步修复 `render()` 覆盖 `uInkStrength` 的旧 Bug（降至 `0.14` 轻描边避免与几何墨线重影、清零 `uPaperAmt` 纸纹噪点，并为 Tier 2/3 开启 `2×/4×` 离屏 MSAA）。
    - 大幅净化 `createGroundTextures / createStoneMasonryTextures / createPlasterTextures / createRoofTileTextures` 的高频颗粒噪点，回归绘本级干净通透色块。
  - **真透底阳光沙地 + 琉璃透明浅海（`js/waterSystem.js` + `js/meshDioramaBase.js` + `js/main.js`）**：
    - 为 `seabedMat` 新增 `InteractiveWaterSystem.attachToSeabedMaterial()`（`shiooto-sunlit-seabed-v1`）并开启 `seabed.receiveShadow = true`，按岸距渲染阳光浅滩暖沙 → 浅翠 → 深蓝海底与折射焦散，跨海栈桥桩脚与礁石在浅滩水底投下真实柔影；
    - 海面着色器升级至 `shiooto-interactive-water-v6`，构建近岸 `0.36` 透底见沙与桩脚、外海 `0.82` 晶莹湛蓝的真实玻璃透明梯度，移除白天灰白天空雾膜反射。
  - **Studio 极简展台背景模式（`js/atmosphere.js` + `index.html` + `js/appInput.js` + `js/worldState.js` + `js/main.js`）**：
    - 参考 `pixel-worlds/studio.js` 新增抗锯齿建筑细线网格深炭灰展台地板（`#25272d → #17191e`，含 `#include <colorspace_fragment>` 准确 sRGB 输出、浮空岛柔边接触阴影、阳光聚光池与防断层微抖动），并适配昼/黄昏/夜三态；默认启用 `backdropMode: 'studio'`（自动隐藏浮云/星空），顶部 `#atmo-popover` 新增「背景：🎞️ 展台 / ☁️ 晴空」一键切换并持久化。
  - **回归验证**：新增 `tests/crisp-studio-water.test.mjs`（5 项全绿），全量 `193/193` 单元测试 PASS，Intel UHD 620 实机 `11/11` Smoke & 严格 Visual QA 全绿（`0` 警告），5 场景满载 Studio 1-Pass MSAA 帧时 `P50 = 18.1 ms`，已刷新双 Web 版本与根目录单文件版。
- **手绘绘本赛璐璐（`drawn` 风格）全管线美术升级（几何闭合墨线 + 水粉笔触赛璐璐明暗 + 断续波弧双色海面 + 光滑分层岩锥底座）**：
  - **统一绘本赛璐璐着色器（`js/meshMaterials.js` + `js/atmosphere.js` + `js/inkRenderer.js`）**：保持单一程序缓存键 `wc_toon_unified_v9`（零着色器组合爆炸），将 `applyWatercolorToon` 升级为带世界空间水粉笔触噪点毛边的果断二阶赛璐璐明暗（`_wcCelT` + 上层高光阶 `_wcHighT`），拉开暖奶油受光面与清透冷靛紫暗部反差，补充暗部微弱视向结构补光与昼/黄昏暖色轮廓光（Rim Light）；同步重平衡 `TIME_PRESETS.day` 半球暗部色温（`#958eb8`、`hemiIntensity: 0.90`）与后处理色彩明晰度。
  - **单 Draw Call 几何反面挤出闭合墨线（`js/meshMaterials.js` + `js/staticWorldBatch.js` + `js/trainModels.js` + `js/trainInstance.js` + `js/meshDioramaBase.js` + `js/main.js`）**：
    - 新增 `computeClosedOutlineNormals()`（数值整数哈希键零字符串分配 + 共面法线去重，确保三角化盒体棱角三面等权平均、外扩无偏斜裂口）、全局共享单例 `getSharedInkOutlineMaterial()`（深靛紫 `#241a38` → 夕阳绛紫 → 深夜藏青，随距自适应针管笔线宽，与设置面板「手绘墨线」开关零重建联动）与 `createInvertedHullOutlineMesh()`；
    - `StaticWorldBatchManager` 按分块预缓存闭合墨线法线并在 `renderGroup` 以单一 Draw Call 拼接全岛建筑/树冠/岩壁轮廓（跳过平铺草地/发光窗/透明件），局地编辑 1/9 分块重建实测仅 `99 ms`（较全量快 `5.38×`）；列车车厢与浮岛底座同步挂载闭合墨线（列车穿门环/穿窗淡隐时自动隐藏不留重影，换肤释放安全跳过共享材质）。
  - **绘本双色波弧海面（`js/waterSystem.js`）**：升级 `shiooto-interactive-water-v5`，引入岸边青绿浅带 + 双色海面赛璐璐色块 + 域扭曲断续白色手绘波纹丝带（`_wsSwirlRibbon`），同时保留交互水波、焦散与昼/黄昏/夜自适应。
  - **光滑分层浮岛岩锥底座（`js/meshDioramaBase.js`）**：去除底座/副岩柱/浮空小岩岛的生硬低模 `flatShading`，重做波浪形地质色带（暖砂岩 `#f6dca8` → 桃赭土 `#e5ab80` → 柔暮紫 `#bc99ba` → 浅靛紫基岩 `#968cba`）并叠加闭合墨线，消除旧版“低模棕色陶盆”违和感。
  - **回归验证**：新增 `tests/drawn-art-style.test.mjs`（7 项全绿），全量 `188/188` 单元测试通过，Intel UHD 620 真机 `11/11` Smoke & 严格 Visual QA 全绿（昼/黄昏/夜 `0` 警告），已刷新双 Web 版本与根目录单文件版。
- **全视角无缝「Walk-In / Walk-Out」空间推拉过渡落地（乘车车内↔车外/上下车 + 俯瞰↔跟车↔驾驶室 + 俯瞰↔附身游客）**：
  - **纯数学编排与前景内饰淡入淡出（`js/trainCabinRig.js`）**：新增 `evaluateWalkInTransition()`（含前瞻视线 `lookT` 略领先位姿 `posT`、穿窗重叠交叉淡隐窗口 `carOpacity / cabinOpacity` 与车厢包裹声场系数 `cabinMuffle`）、`computeQuadBezierPoint()`、`computeTrainLocalPoint()`，以及 `TrainCabinRig.setOpacity(alpha)`（保留 `depthWrite = true` 防止内饰自遮挡错乱，并在 `setVisible(false)` 同步归零吊环角度与透明度）。
  - **列车外车壳无缝交叉淡隐（`js/trainInstance.js` + `js/possessionController.js`）**：扩展 `_suppressedCarAlpha` 与 `TrainAndLifeSystem.setCabinTransitionBlend(cabinAlpha, carAlpha)`，配合上一轮补齐的深度预通道在穿窗瞬间平滑溶解外车壳并浮现 `TrainCabinRig`，同时 100% 兼容所有稳态隐藏断言。
  - **三大视角切换统一接管（`js/appCamera.js` + `js/appInput.js` + `js/main.js`）**：
    - 附身乘车「车内 ↔ 车外」及站台自动上/下车：实时绑定移动车厢最近侧窗外缘作为贝塞尔弧线途径点，0.74–0.82s 平滑穿窗进出并同步插值 FOV（`32° ↔ 50°`）、`near`（`0.04 ↔ 0.025`）与车厢包裹低通音效；
    - 俯瞰 ↔ 跟车巡游 ↔ 驾驶室车头第一视角：移除旧版跟车退出瞬移 Bug，接入弧线进出与翻顶推镜（FOV `22° ↔ 28° ↔ 36°`）；
    - 俯瞰 ↔ 第一人称附身游客（含切换游客）：接入平滑俯冲滑入与抬升拉出过渡（FOV `22° ↔ 50°`）。
  - **回归验证**：新增 `tests/walk-in-transitions.test.mjs`（4 项全绿），真机实拍确认穿窗重叠交叉淡隐无黑帧、无车顶发白、无硬切跳变。
- **列车穿球门环淡隐车顶变白修复（深度预通道 + 18×18 门环边界校准）**：
  - **修复球内海上栈桥提前半透明**：`js/trainInstance.js` 新增 `computePortalCarAlpha()`，将遗留的 14×14 旧阈值 `6.95` 修正为 `_TS_GATE_X - 0.05`（`8.95`，对齐 18×18 金色门环 `rimR = 9.05` 与球外天际轨起点 `skyStartX = 9.00`），列车在球内栈桥全程保持 100% 实色不透明，驶出金色门环后才沿天际轨平滑淡隐。
  - **消除半透明淡隐时的车顶发白穿帮**：`js/trainModels.js` 为每节车厢增加透明态按需启用的纯深度预通道 `depthPrepassMesh`（共享 `bodyMesh.geometry`、`colorWrite: false`、`depthWrite: true`、`transparent: true`、`renderOrder = 10`），配合车身/车窗 `renderOrder = 11` 与 `LessEqualDepth`，先锁死最外层车顶与前壁深度，彻底阻止合批几何中后绘制的奶油色 `UpperBody` 与车窗覆盖深灰车顶；真机实拍已确认车顶与受电弓在球门外半透明淡隐时保持清晰深灰无穿帮。
- **启动响应提速 + 首次建造（海上栈桥等）着色器静默预热与卡顿消除**：
  - **水彩着色器程序统一（`js/meshMaterials.js` + `js/meshBuilder.js`）**：将 `applyWatercolorToon` 的冷暖偏移 `toneProfile`、草地斑驳 `grassMode`、鲜明度 `vibrant` 与高光 `sheen/gloss` 全部参数化为 3 组轻量 uniform（`uWcShadowTint / uWcLitTint / uWcMode`），统一 `customProgramCacheKey` 为 `wc_toon_unified_v8`，消除 16× 组合着色器爆炸；同步将道口闪烁红灯由 `MeshStandardMaterial` 改为轻量 `MeshLambertMaterial`，画质 100% 等价。
  - **消除每次建造触发的生灵着色器重编译（`js/trainSystem.js`）**：将游客/道具/接触阴影/和纸伞/雪地脚印/小船/海鸥 7 份共享材质缓存于 `this._critterMats`，仅在 `TrainAndLifeSystem.dispose()` 时释放，彻底消除 `rebuildCritters()` 导致的每步编辑 4 个 GPU 程序重编译（`160–210 ms → 0 ms`）。
  - **延迟 AudioContext 解锁与异步 BGM 解码（`js/audioEngine.js` + `js/main.js`）**：`setAudioUiFromPrefs()` 启动期以 `{ silent: true }` 同步设置与滑块，避免启动期无手势构造 `AudioContext` 与抢占 CPU 解码 M4A，待用户点击进入游戏后再解锁。
  - **即刻首屏绘制 + 淡入淡出分片静默预热（`index.html` + `style.css` + `js/introScreen.js` + `js/main.js` + `js/inkRenderer.js` + `js/modelRegistry.js`）**：
    - `DOMContentLoaded` 先极轻量读取元数据并立即渲染开场画面（含柔和淡入与按钮底部细进度条）或跳过开场时的轻盈电车淡入幕布（`#boot-curtain`），彻底消除打开前 2.25s 白屏与后续 9.8s 假死；若用户提前点击「启程进入箱庭」会自动平滑排队并在核心预热完成当帧自动入岛。
    - 按 `rAF` 帧分片解包内联 GLB（`preloadInlineModelsChunk`）、构建场景并绑定 `InkPostPipeline` 真实线性 `rt`（`getSceneRenderTarget()`）逐帧静默预热核心着色器（覆盖静态合批 + 未合批建造材质 + 扬尘/蒸汽/悬停/引导环），剩余天气/彩蛋特效在空闲帧后台静默补全。
    - **Intel UHD 620 实机冷缓存对比实测**：开场可交互时间由 `12.45 s` 假死优化至 `~1.0 s` 即时淡入响应；首次铺设海上栈桥单帧卡顿由 **`3,252.7 ms` 降至 `134.4 ms`（提速 24.2×）**；后续铺轨（`15.7 ms`）与首次造房（`19.6 ms`）均为 **0 着色器编译** 稳定 60fps；新增回归测试 `tests/startup-and-prewarm.test.mjs`。
- **设置面板手动画质锁档 + P1 内容深度扩展（3 套新 Blender 小件 / 四季氛围 / 天气游客反应）+ 2K 封面重拍全部落地**：
  - **手动画质档位切换**：`js/motionAndQuality.js` 扩展 `QUALITY_MODES` 与 `AdaptiveQualityGovernor.setQualityMode()`，设置弹层（`#settings-popover`）新增「自动适配 / 高清手绘 / 均衡流畅 / 轻享省电」下拉选择器与实时生效状态读数；手动锁档期间屏蔽自适应升降档，并写入 `WorldState.prefs.qualityMode` 持久化向后兼容旧存档。
  - **3 套新微缩 Blender 装饰小件（全 `_NoCast` 零阴影面 + 静态合批零增 Draw Call，原始合计仅 78 KB）**：
    - `assets/models/prop_corner_postbox.glb`（28 KB / 236 面 / 0 阴影面；街角昭和圆筒红邮筒 + 绣球木花槽，自动点缀在町屋/车站旁石板路角）
    - `assets/models/prop_fishing_pier.glb`（24 KB / 264 面 / 0 阴影面；临海木质小钓台 + 红白救生圈与鱼箱，自动点缀在浅滩岸角）
    - `assets/models/prop_hillside_jizo.glb`（26 KB / 220 面 / 0 阴影面；山道苔藓石地藏小龛 + 朱红围兜与供花，自动点缀在 Lv.2/Lv.3 高地石板路侧）
  - **独立四季调色板氛围（`spring / summer / autumn / winter`）**：`js/meshMaterials.js` + `js/atmosphere.js` 实现零网格重建、零增 Draw Call 的草地/树冠/海面/日光季节色温平滑插值，顶部 `#atmo-popover` 新增 `#season-seg` 四季按钮组并与「日夜 + 四季」自动轮换联动，持久化至 `WorldState.prefs.seasonMode`。
  - **天气 × 游客生态反应**：`js/uxHelpers.js` + `js/trainModels.js` + `js/trainSystem.js` 落地雨天淡彩和纸伞（单一 `InstancedMesh` 6 色分配、零阴影、略提速且暂停拍照喝水）、雪天石板路淡青灰小脚印（96 槽位环形缓冲 `InstancedMesh`、`depthWrite=false` 7 秒平滑消隐）与黄昏临海驻足看夕阳行为（`🌇`/`✨`/`🌊` 暖心气泡）；Intel UHD 620 雨天 24 位撑伞游客实测锁定 **60 fps（P50 = 16.7 ms、P90 = 17.2 ms）**，静态合批维持 `47` Draw Call。
  - **2K 开场 3D 主视觉封面重拍**：升级 `scripts/render_intro_hero.mjs` 完整加载全岛 **16 套 Blender 资产**（4 地标 + 3 列车 + 4 町屋 + 5 装饰小件）2K 超采样 + 4×MSAA 重拍，经 `pack_intro_art.py` 刷新 `js/introArtData.js`（318.7 KB）；原版 2D 淡水彩旅人立绘与明信片经 A/B 实样对比后确认保留不动。
- **P1 町屋四变体 + 海边装饰小件 Blender 升级与 5 条性能护栏全部落地**：
  - 编写可复用脚本 `scripts/blender/build_houses_and_props.py`（全哑光手造折面 + 自动 `_NoCast` 阴影分级拆分 + 100% 复用既有 `shiooto_*` 材质与动态 `shiooto_roof`），生成 6 套 Ch1 轻量 GLB（原始合计仅 315 KB）并全部纳入 Git 与单文件打包：
    - `assets/models/house_machiya_2f.glb`（66 KB / 788 面 / 仅 **116 阴影面**；木造二层町屋，出挑木格栏阳台 + 阶梯腰檐 + 朱红暖帘 + 暖光提灯 + `CatOrigin` 屋脊猫锚点）
    - `assets/models/house_cafe.glb`（69 KB / 748 面 / 仅 **104 阴影面**；海滨咖啡馆，动态色条纹遮阳棚 + 宽景橱窗 + 黑板 A 字牌 + 户外咖啡小圆桌与绣球花箱 + 红砖烟囱）
    - `assets/models/house_fishshop.glb`（64 KB / 708 面 / 仅 **92 阴影面**；渔港鲜鱼铺，深杉木下墙 + 蓝白渔港暖帘 + 冰鲜银鱼木柜台 + 编织鱼篓 + 暖红提灯）
    - `assets/models/house_bookstore.glb`（66 KB / 700 面 / 仅 **128 阴影面**；街角小书店，屋顶迷你老虎窗 + 悬挑木招牌 + 阶梯木书架与淡彩书脊 + 门口暖光壁灯）
    - `assets/models/prop_coastal_bench.glb`（20 KB / 192 面 / **0 阴影面**；海滨石板路海侧自动点缀的木质观景长椅 + 复古鹅颈路灯 + 花盆，零新增 `PointLight`）
    - `assets/models/prop_fishing_boat.glb`（23 KB / 244 面 / 仅 **66 阴影面**；平缓浅滩岸边自动点缀的凹舱和舟小渔船 + 蓝边船舷 + 木桨/鱼篓/浮漂/系泊木桩）
  - **底层管线同步加固与提速**：
    - `js/modelRegistry.js` 支持 `_NoCast` 网格名自动关闭阴影投射与 `disableRaycast` 非拾取透传；
    - `js/staticWorldBatch.js` 升级为零临时几何体分配的原地矩阵变换（消除索引 GLB 反复 `toNonIndexed()` + `clone()` GC 抖动，40 栋全量合批提速 **2.8 倍**）；
    - **Intel UHD 620 实机 40 栋密集城镇压测验证**：稳态仍锁定 **60 fps（P50 = 16.7 ms、P90 = 16.9 ms）**，静态合批仅 `+1` Draw Call（`47 → 48`），总阴影面反而低于基线（`28,062 < 34,664`）。
- **P2 原创海滨电车与复古小蒸机 Blender 资产全部落地（去江之电化 + 四大涂装全覆盖）**：
  - 编写可复用脚本 `scripts/blender/build_trains.py` 并扩展 `scripts/blender/shiooto_common.py` 动态车厢材质槽（`shiooto_train_primary/secondary/roof/accent/dark/wheel/insulator/window`），生成 3 套与全岛昭和手造木构统一风格的**折角哑光淡彩微缩车厢**并全部纳入 Git 与单文件打包：
    - `assets/models/train_tram_car.glb`（131 KB / 1,868 面，Ch1 完整版与 Demo 版均内联；大正/昭和 45° 折角三面观景鼻 + 外露暗木角柱 + 三段折角飞檐遮阳眉 + 折面出挑采光天窗顶 Clerestory + 八角黄铜头灯罩与竖栅排障器 + 单臂 Z 型受电弓 + 后端折棚贯通道，供「潮音松绿号」「银河夜行电车」及「夕阳复古蒸汽」后节客厢复用；蒸汽客厢自动剔除 `Pantograph_*` 受电弓）。
    - `assets/models/train_tram_single.glb`（159 KB / 2,284 面，Ch1 完整版与 Demo 版均内联；双端折角观景鼻 + 居中对称折檐采光天窗与菱形受电弓，供单节双头「海风樱花号」使用）。
    - `assets/models/train_steam_loco.glb`（118 KB / 1,860 面，Ch2 开放，Demo 构建期自动裁剪；郁金香折面大烟囱精确对齐白烟发射口 + 折面黄铜蒸汽包与三道锅炉箍环 + 红铜轮心大动轮连杆 + 外露角柱与折檐顶木造驾驶室）。
  - **哑光水彩质感统一与零增 Draw Call**：`js/trainModels.js` 关闭高光反光（`sheen: 0`, `toneProfile: 'wood'`）并统一暗部为暖炭墨色 `#3c3634`，按 `TRAIN_SKINS` 实时将 Blender 模板烘焙为单一顶点色水彩车身 + 独立发光车窗（每节车厢仅 2 Draw Call），完整兼容 `setCarAlpha` 球门淡入淡出、双端车灯/体积光束/常驻 `SpotLight` 零重编译、第一人称 `TrainCabinRig` 双 Pass 隔离及皮肤切换几何/材质释放；将默认涂装名由「江之电复古绿」原创化为「潮音松绿号」（保留内部 `id: 'enoden'` 存档与测试 100% 兼容）。
  - **顺手修复静态合批隐患**：为 `js/meshMaterials.js` 的 `mergeStaticGroupByMaterial` 补齐 `!m.geometry.userData?.shared` 防误释放守卫，为后续 P1 町屋量产扫清风险。
- **四大核心地标全部完成 Blender 低模淡彩升级（车站 / 温泉 / 神社 / 灯塔）**：
  - 建立共享工具库 `scripts/blender/shiooto_common.py`（38° 锐边平滑法线、封闭三棱柱山墙、反宇微翘日式瓦顶、精确 `[0..1]` 招牌/暖帘平面 UV 与独立场景防串场导出）。
  - **四大资产全部落地 Git 与单文件打包**：
    - `assets/models/station.glb`（87 KB / 1,140 面，第 1 章开放，完整版与 Demo 版均内联；支持调色板屋顶 `shiooto_roof`、「潮音町」站牌、复古邮筒、自动贩卖机与斜雨棚吊灯）
    - `assets/models/onsen.glb`（109 KB / 1,532 面，第 2 章开放，Demo 构建期自动裁剪；反宇双坡瓦顶 + 汤气楼 + 雕塑溪石苔藓露天汤池 + 竹挂樋桧木桶 + 「ゆ」字暖帘 + 五段石灯笼，保留 `SteamOrigin` 热气锚点与雪见装饰）
    - `assets/models/shrine.glb`（100 KB / 1,444 面，第 3 章开放，Demo 构建期自动裁剪；柔和日光朱红反翘明神鸟居 + 注连绳白纸垂 + 桧木高台社殿与黄铜千木/坚鱼木/神乐铃 + 双六角石灯笼）
    - `assets/models/lighthouse.glb`（139 KB / 2,604 面，第 3 章开放，Demo 构建期自动裁剪；奶油白灰泥塔身 + 珊瑚彩带与钟罩顶 + 海蓝瓦守塔人小屋 + `BeaconOrigin` 体积光束锚点）
  - **零依赖原生 GLB 2.0 加载器与资产注册表（`js/glbAssetLoader.js` + `js/modelRegistry.js`）**：自动映射 `shiooto_roof` / `shiooto_roof_*` / `shiooto_*` 至水彩材质与程序化贴图，共享几何防误释放，全量吃上 `staticWorldBatch.js` 跨格合批。
- **昼夜切换零卡顿与全时段 60fps 帧预算优化**：
  - **彻底消除昼夜切换 WebGL 着色器重编译卡顿**：保持 `townLights`（精简为 4 盏宽覆盖暖光点光源）、`tunnelLight`、`lh.spotLight`、`train.headSpot` 与 `cabinLight` 始终 `visible = true` 仅调节 `intensity`，并取消 `_applyEnvMap` 重复 `needsUpdate = true`；Intel UHD 620 实测昼/黄昏/夜切换着色器零重编译、稳态锁定 **60fps（P50 = 16.7 ms）**。
  - **全时段天空早退与画质档位均衡**：`inkRenderer.js` 扩展黄昏/夜晚天空像素早退（保留原汁淡彩提亮与暗角）、收窄近景 `seamEdge` 采样范围；`motionAndQuality.js` 微调像素预算与降档阈值（`31 ms` / `longCount >= 4`），过渡期阴影刷新节流。
- **前期已完成基线**：
  - 平台适配层（`js/platformAdapter.js` + `js/desktopBridge.js`）、第 1 章锁定试玩版 Demo（Tag `demo-v0.1.0`）与双 Web 构建脚本（`scripts/build_web_releases.py`）、跨电脑交接文档与自动化刷新。

---

## 下一步优先事项

1. **体验全岛 16 套 Blender 资产、手动画质锁档、四季氛围与雨雪游客互动**：
   - 打开 `dist/web-preview/index.html`（完整版 `8.64 MB`，含全部 16 套 Blender 模型与全新 2K 封面）与 `dist/web-demo/index.html`（Demo 版 `6.67 MB`，含第 1 章全部 12 套资产）验收实机体验。
   - **下一优先级推荐**（详见 `docs/roadmap/2026-12-18-future-directions.md`）：
     1. **桌面伴侣 / 观赏导演镜头模式（路线图 A）**：闲置自动在环绕、跟车、附身游客与场景高潮间温柔运镜，任意输入即刻交还控制权。
     2. **空间化声景（路线图 B）**：基于 Web Audio `PannerNode` 让祭典太鼓、樱花风铃、温泉水声、海浪与车站广播随镜头远近流动。
     3. **商业化发行前再迁 Electron（P3）**：基于已预留的 `createElectronPlatformDriver` 对接 `steamworks.js`、手柄与英日双语本地化；如届时需 2D 零 AI 合规，再按现有淡彩风格约稿人类画师替换 10 头像 + 15 明信片。
2. **既有路线图与后期确认项**：详见 `docs/roadmap/2026-12-18-future-directions.md`。

---

## 试玩版（Demo）与自测 Web 版发布/更新方式

| 产物 | 用途 | 如何生成 / 更新 | 发布或打开方式 |
| :--- | :--- | :--- | :--- |
| **自测完整 Web 版（线上）** | 你自己随时在电脑/手机浏览器测试最新进度 | 直接推送 `main`（仓库根目录 `index.html` 已内置 `vercel.json` / `.vercelignore`） | 关联 GitHub 仓库 `studioj2y/3d-ball-desktop` 到 Vercel 后，每次 `git push` 自动更新预览地址 |
| **自测完整 Web 版（离线单文件）** | 离线双击打开或发给朋友内测完整版 | `python scripts/build_web_releases.py` | 打开 `dist/web-preview/index.html` 或根目录 `diorama_3d_standalone.html` |
| **锁定公开试玩版（Demo Web）** | 对外发给玩家/发行商试玩（物理裁剪仅含第 1 章） | `python scripts/build_web_releases.py --demo-version demo-v0.1.0` | 将 `dist/web-demo/shiooto-demo-web.zip` 直接上传 itch.io HTML5，或部署 `dist/web-demo/` 到独立 Demo 站点 |
| **锁定 Demo 桌面试玩版（可选）** | 需要独立 Windows 试玩 `.exe` 时 | `python build_windows_exe.py --edition demo --version demo-v0.1.0` | 产出 `dist/潮音电车箱_Demo.exe` |
| **完整桌面版 `.exe`** | 本地 Windows 绿色免服务完整版 | `python build_windows_exe.py` | 产出 `dist/潮音电车箱.exe`（存档位于 `%APPDATA%\ShiootoDiorama\`） |

> **如何随时回溯已锁定的 Demo 源码？**
> Demo 快照通过带注释的 Git Tag（如 `demo-v0.1.0`）永久锁定。后续在 `main` 继续开发不会影响它；随时可用 `git show demo-v0.1.0` 查看或从该 Tag 重新构建同一版 Demo。

---

## 换电脑快速上手清单

### 1. 基础环境要求
- **Git**、**Node.js 22+**（用于 `node --test` 单测、冒烟测试与交接脚本）、**Python 3.10+**（用于单文件打包与 `.exe` 构建）。
- 打包 Windows `.exe` 时需安装 `pyinstaller`、`pywebview`、`pillow`（仅开发/Web 构建不需要 PyInstaller）。
- 运行无头 WebGL 冒烟测试需要本机安装 Google Chrome。

### 2. 新电脑首次拉取 / 日常切换同步
```powershell
# 全新电脑首次克隆
git clone https://github.com/studioj2y/3d-ball-desktop.git shiooto_diorama
cd shiooto_diorama

# 日常换电脑继续开发（周中/周末切换）
git pull --ff-only
```

### 3. 常用验证与启动命令（PowerShell 5.1）
```powershell
# 启动本地开发预览服务器（完整版）
python launch_server.py

# 跑全量单元测试
node --test tests\*.test.mjs

# 一键构建 锁定 Demo Web + 自测完整 Web + 单文件 HTML
python scripts/build_web_releases.py --demo-version demo-v0.1.0

# 跑全流程 WebGL 冒烟 + 严格画质指标巡检
node scripts/smoke_test.mjs --standalone --strict-metrics

# 刷新交接文档自动快照区块（每次变更提交前执行）
node scripts/update_handoff.mjs --test-summary "填写最新单测与冒烟结果"
```

### 4. Git 追踪 vs 本地忽略资源说明（换电脑不会缺文件）
- **已纳入 Git 追踪（`git clone` 即开箱可运行、可构建）**：全部 `js/`（含已压缩内嵌的 `js/introArtData.js`、`js/travelerArtData.js`）、`assets/models/*.glb`、`assets/bgm/*.m4a`、`assets/shiooto.ico`、`vendor/`、`tests/`、`scripts/`（含 `scripts/blender/*.py`）、`docs/`、`vercel.json`、`HANDOFF.md`、`AGENTS.md`。
- **已 `.gitignore` 忽略（无需同步，均可由脚本重建或仅为原始素材）**：`dist/`、`build_pyinstaller/`、`diorama_3d_standalone.html`、`sprite_stack_standalone.html`、`tmp/`、原始未压缩 `assets/bgm/*.mp3` / `assets/intro/` / `assets/traveler_art/`、`windkeeper/`。

---

## 关键架构与研发红线

- **零数值原则**：绝不引入金币、票价、评分、进度条等传统数值经营机制，所有深度通过空间交互、视角附身与涌现场景实现。
- **单文件打包约束（`build_standalone.py`）**：模块导出必须采用行内 `export function / const / class`（禁止文件末尾独立 `export { a, b };`）；任何被共享模块导入的新 JS 文件必须**同时**按依赖顺序加入 `JS_ORDER_3D` 与 `JS_ORDER_SS`，且顶层不可重名。
- **渲染与美术红线**：体积光束/云影/烟囱炊烟/烟花/花瓣/水汽/萤火虫等特效必须保持 `castShadow = false`、`receiveShadow = false`、`depthWrite = false`、`raycast = () => {}`；严禁将 PMREM `envMap` 赋给 `MeshLambertMaterial`（会触发默认乘法混合导致海水发褐）；附身车厢 `TrainCabinRig` 必须隔离在双 Pass 前景层。
