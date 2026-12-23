# 潮音电车箱 · Shio-oto Diorama

一款融合 **Townscaper** 与 **Tiny Glade** 治愈造景手感的日系 3D 水彩海滨微缩铁道生态箱。

## 核心特色

- **3D 水彩浮空箱庭**：互动式樱花光斑开场，柔和日系手绘质感叠加墨线描边与胶片晕影。（仓库内保留的 Sprite Stack 像素切片代码当前默认隐藏，可在 [js/constants.js](js/constants.js) 中通过 `ENABLE_SPRITE_STACK` 开关恢复。）
- **顺滑造景与自动涌现**：
  - 支持 **拖海转球、拖岛建造** 与 **Alt + 左键吸管取样**；按住 `Space` 临时切换纯观赏防误建。
  - 铁轨跨海自动架起 **海上栈桥**，穿山雕出 **红砖拱门隧道（含真实内膛视角）**，交叉小路长出 **樱花叮当道口**，三岔口生成 **可点击换向道岔**；石板小路跨海生出 **朱红太鼓水桥**、上坡生成 **石台阶**；町屋叠建 2 层并自动点亮灯笼与屋檐小橘猫。
- **活起来的微缩生态与一键主题生长**：
  - 复古电车闭环/折返/停靠自动运行，支持最多 3 列编组与多款解锁涂装；右下/右侧铁道控制器支持调速、鸣笛、换向、**跟车/车头第一视角**与 **近景自由漫游（`WASD` + `E/R` 升降）**。
  - 内置 9 位旅人的性格化主题小镇，一键延时生长整座岛屿；支持 `SH1-` 分享码与 JSON 存档导入导出。
- **海滨实录昼夜 BGM & 治愈音景**：
  - 晴晨 / 黄昏 / 夜晚 3 档光影配独立低码率 `.m4a` 海滨音乐平滑交叉淡入淡出，穿山隧道内自动触发低通闷响；叠加实时海浪/微雨、卡林巴五声音阶连音与铁轨哐当声。
  - 内含 10 项生态图鉴、9 封旅人手账明信片与高清邮戳 PNG 拍摄保存。

---

## Vercel 一键静态部署

本项目为零构建纯静态前端站点，将 `shiooto_diorama/` 作为仓库根目录推送到 GitHub 后导入 Vercel：

- **Framework Preset**：`Other`
- **Root Directory**：留空 `./`（若整层目录上传，请改为 `shiooto_diorama`）
- **Build Command**：留空
- **Output Directory**：留空

仓库内置 [vercel.json](vercel.json)（已配置静态资源长期缓存与安全响应头）及 `.vercelignore`（自动剔除原始 `.mp3`、原始插画源文件与 Windows `.exe` 构建产物）。

---

## 跨电脑交接文档

每次代码变更后都会同步更新仓库根目录的 [HANDOFF.md](HANDOFF.md)（配合 `AGENTS.md` 自动规则）：
- **换电脑在线直看**：`https://github.com/studioj2y/3d-ball-desktop/blob/main/HANDOFF.md`
- **另一台电脑同步**：执行 `git pull` 后直接阅读 `HANDOFF.md`，或让 AI 助手先读该文件继续推进。

---

## 本地运行、双版本 Web 与桌面端打包

- **本地浏览器自测（完整版）**：运行 `python launch_server.py` 或双击 `启动潮音电车箱.bat`。
- **一键构建「锁定公开 Demo Web + 自测完整 Web + 单文件 HTML」**：
  ```bash
  python scripts/build_web_releases.py --demo-version demo-v0.1.0
  ```
  - 公开试玩包：`dist/web-demo/index.html` 与 `dist/web-demo/shiooto-demo-web.zip`（构建期已物理裁剪第 2/3 章与隐藏场景美术，仅开放第 1 章）。
  - 自测完整版：`dist/web-preview/index.html` 与 `diorama_3d_standalone.html`。
- **重新生成免服务单文件 HTML**：
  ```bash
  python build_standalone.py
  ```
- **构建 Windows 独立 `.exe`（PyInstaller + WebView2）**：
  ```bash
  python build_windows_exe.py
  # 如需单独打第 1 章试玩版桌面程序：
  python build_windows_exe.py --edition demo --version demo-v0.1.0
  ```
- **刷新交接文档实时快照**：
  ```bash
  node scripts/update_handoff.mjs --test-summary "147/147 unit + 11/11 smoke PASS"
  ```

---

## 快捷操作与按键

| 操作 / 按键 | 说明 |
|---|---|
| 左键拖拽海域 / 岛屿 | 拖海旋转视角 / 拖岛连续建造 |
| 右键点击 | 快捷拆除当前格要素 |
| `Alt + 左键` | 吸管取样当前格工具与配色 |
| 按住 `Space` | 临时进入互动观赏模式（防误建） |
| `1` ~ `0` / `X` | 切换互动、地形、铁轨、小路、建筑、自然、拆除工具 |
| `Ctrl + Z` / `Ctrl + Shift + Z` | 撤销 / 重做 |
| `Home` / 双击空白海域 | 丝滑复位最佳观赏视角 |
| `F` / `V` | 进入或退出 跟车巡游 / 近景漫游 |
| `Q` / `C` / `P` / `H` | 鸣笛 / 沉浸模式（桌面版为陪伴小窗） / 拍摄明信片 / 隐藏或显示界面 |
