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
| 最新提交 | `a4cd8a4` (2026-12-23 16:30:58 +0800) |
| 锁定试玩版 Tag | `demo-v0.1.0` |
| 最近验证结果 | 150/150 unit + WebGL smoke + day/sunset/night strict Visual QA + Demo Chrome check PASS |
| 自动刷新时间 (UTC) | `2026-12-23T08:33:06Z` |

### 最近提交记录
- `a4cd8a4 fix: harden demo boundary, cross-edition save isolation, and desktop appdata separation`
- `b0fdb19 docs: add cross-PC HANDOFF.md, workspace AGENTS.md rule, and auto-refresh script`
- `71e6cc1 build: add locked chapter-1 demo pruning pipeline and dual web release script`
- `9b67870 feat: add edition config and chapter-1 locked demo boundary`
- `77d6263 refactor: extract pluggable platform adapter layer for web, pywebview, and future electron`
- `2db0be1 fix: restore sharp native-res visuals, directional FXAA, soft shadows, and zero-grain post-pass`
- `60779d5 art: replace title cover with 2K-supersampled 1080p 3D diorama key art`
- `b79215b perf: 9x-10x GPU speedup via unified post-pass, draw-call batching, and lightweight water/shadows`
<!-- AUTO:END -->

---

## 当前进度与本轮完成项

- **平台适配层（`js/platformAdapter.js` + `js/desktopBridge.js`）**：
  - 将原先耦合在 `desktopBridge.js` 中的底层驱动抽离为 `createWebPlatformDriver`、`createPyWebViewPlatformDriver`、`createElectronPlatformDriver`（预留 `window.shiootoElectron` + `unlockAchievement` 契约）三套可插拔驱动。
  - 统一 `savePrefix` 命名空间隔离（完整自测版与 Demo 版同源互不串档），并将 `introScreen.js` / `appTravelerUi.js` 的偏好读写收敛至 `DesktopBridge.getPref` / `setPref`。
- **Demo 锁定版边界与构建期裁剪（`js/editionConfig.js` + `build_standalone.py` + `scripts/build_web_releases.py`）**：
  - 锁定公开试玩版仅开放 **第 1 章（3 位旅人：`wish_loop_bridge` / `wish_crossing_sakura` / `wish_first_switch` + 基础工具与町屋）**，`onsen` / `shrine` / `lighthouse` 强制锁定（含 `freeBuild` 与外部存档绕过拦截），通关第 1 章后展示「第一章试玩完结纪念卡」。
  - `build_standalone.py --edition demo` 在构建阶段**物理剔除**第 2/3 章与隐藏场景的 `TRAVELER_ART_DATA` / `SCENE_ART_DATA` / `ss` 封面资源（单文件瘦身约 1.3 MB+），杜绝完整版美术随试玩 HTML 泄漏。
  - `scripts/build_web_releases.py` 一键同时产出公开试玩包（`dist/web-demo/index.html` + `shiooto-demo-web.zip`）与自测完整 Web 版（`dist/web-preview/index.html` + 根目录 `diorama_3d_standalone.html`）。
- **上轮画质与性能基准**：
  - 恢复原生 1080p 渲染预算、方向性 FXAA 3.11、8 邻域柔和接触 AO、`PCFSoftShadowMap` 软阴影与零颗粒纸纹；保留跨区块静态合批、水体轻量 Lambert、智能阴影分摊与开场暂停渲染。

---

## 下一步优先事项

1. **体验与测试刚锁定的 Demo 与自测 Web 版**：
   - 打开 `dist/web-demo/index.html` 走完第 1 章 3 位旅人心愿，确认试玩版邮戳、工具锁定文案、第 1 章完结感谢卡和独立存档空间（`shiooto_demo_`）体验自然。
   - 打开 Vercel 关联 `main` 的自测 Web 预览（或本地 `dist/web-preview/index.html` / `dist/潮音电车箱.exe`）检查最新画质与帧率。
2. **中长期产品化主线（按风险优先级）**：
   - **P1 内容深度与建造表达力**：扩展建筑变体/装饰小件/更多涌现场景（雪祭、花火、港市扩展）与季节轮换（保持零数值原则）。
   - **P2 美术原创化与合规**：电车外观原创化去江之电特征；逐步规划旅人立绘与明信片的原创手绘替代方案；补充设置面板手动画质档位切换（自动/高清/均衡/流畅）。
   - **P3 商业化发行前再迁 Electron**：利用本轮已建好的 `createElectronPlatformDriver` 对接 Electron preload IPC、`steamworks.js`（成就/云存档/覆盖层）、手柄与英日双语本地化。
3. **既有路线图与后期确认项**：详见 `docs/roadmap/2026-12-18-future-directions.md`。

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
- **已纳入 Git 追踪（`git clone` 即开箱可运行、可构建）**：全部 `js/`（含已压缩内嵌的 `js/introArtData.js`、`js/travelerArtData.js`）、`assets/bgm/*.m4a`、`assets/shiooto.ico`、`vendor/`、`tests/`、`scripts/`、`docs/`、`vercel.json`、`HANDOFF.md`、`AGENTS.md`。
- **已 `.gitignore` 忽略（无需同步，均可由脚本重建或仅为原始素材）**：`dist/`、`build_pyinstaller/`、`diorama_3d_standalone.html`、`sprite_stack_standalone.html`、`tmp/`、原始未压缩 `assets/bgm/*.mp3` / `assets/intro/` / `assets/traveler_art/`、`windkeeper/`。

---

## 关键架构与研发红线

- **零数值原则**：绝不引入金币、票价、评分、进度条等传统数值经营机制，所有深度通过空间交互、视角附身与涌现场景实现。
- **单文件打包约束（`build_standalone.py`）**：模块导出必须采用行内 `export function / const / class`（禁止文件末尾独立 `export { a, b };`）；任何被共享模块导入的新 JS 文件必须**同时**按依赖顺序加入 `JS_ORDER_3D` 与 `JS_ORDER_SS`，且顶层不可重名。
- **渲染与美术红线**：体积光束/云影/烟囱炊烟/烟花/花瓣/水汽/萤火虫等特效必须保持 `castShadow = false`、`receiveShadow = false`、`depthWrite = false`、`raycast = () => {}`；严禁将 PMREM `envMap` 赋给 `MeshLambertMaterial`（会触发默认乘法混合导致海水发褐）；附身车厢 `TrainCabinRig` 必须隔离在双 Pass 前景层。
