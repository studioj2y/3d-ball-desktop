# 平台适配层、Demo 锁定发布、自测 Web 预览与多电脑交接方案

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 建立一套单源码多端架构：将平台相关能力抽离为可插拔适配层（Web / PyWebView / 预留 Electron），在同一代码库内支持构建时裁剪锁定公开试玩版（Demo）与同步更新自测完整 Web 版，并落地随 Git 仓库同步的跨电脑交接文档与自动化刷新机制。

**Architecture:**
- 在 `js/desktopBridge.js` 下方拆出纯驱动层 `js/platformAdapter.js`（Web `localStorage` 驱动、PyWebView 驱动、预留 Electron IPC 驱动），上层游戏逻辑继续通过 `DesktopBridge` 统一调用，零破坏兼容现有 137 项单测与 3D/SS 双入口。
- 新增 `js/editionConfig.js` 与 `build_standalone.py --edition demo` 构建时裁剪：Demo 版在打包阶段物理剔除第 2/3 章旅人立绘与明信片数据、锁定仅开放第 1 章（3 位旅人 + 对应工具）并使用独立 `shiooto_demo_` 存档命名空间；完整自测 Web 版继续从 `main` 直出（`index.html` 与 `dist/web-preview/`）。
- 仓库根目录新增 `HANDOFF.md`（唯一交接真源）、`AGENTS.md`（跨电脑新会话自动加载规则，要求每次变更前同步更新交接文档）与 `scripts/update_handoff.mjs`（自动刷新 Git 提交/Tag/构建状态区块并保留人工笔记），所有交接信息随 `git push` 实时同步到 GitHub。

**Tech Stack:** Vanilla ES Modules (`Three.js r160`), Node.js `node:test`, Python 3 (`build_standalone.py`, `build_windows_exe.py`), Git annotated tags (`demo-v0.1.0`), Vercel / itch.io static deployment.

**Spec:** 用户本轮需求直接约定（平台适配层 + 1. 锁定 Demo 试玩专用版 + 2. 更新完整 Web 版自测 + 3. 跨电脑切换同步交接文档及获取路径）。

## Global Constraints

- 所有代码直接在当前 `main` 分支推进，不新建临时开发分支或 git worktree；Demo 版本锁定采用带注释的 Git Tag（如 `demo-v0.1.0`）+ 独立产物目录 `dist/web-demo/`。
- 严格遵循 `build_standalone.py` 打包规范：所有导出必须使用行内 `export function / const / class`（禁止独立 `export { a, b };` 块）；新增共享模块必须**同时**按依赖顺序加入 `JS_ORDER_3D` 与 `JS_ORDER_SS`，且不得与其他模块产生顶层同名符号。
- 保持 100% 零数值治愈定位与现有渲染/美术不变量；所有现有 137 项单元测试（`node --test tests\*.test.mjs`）与 `scripts/smoke_test.mjs --standalone --strict-metrics` 必须持续通过。
- Windows PowerShell 5.1 环境命令串联使用 `;` 与 `$LASTEXITCODE` 检查（禁止 `&&` / `||`）。
- Demo 版必须做到**构建时内容裁剪**（第 2/3 章旅人艺术资源不进入 Demo HTML 产物），不能只做 CSS 隐藏；且默认使用 `shiooto_demo_` 独立存档前缀，绝不污染完整自测版存档。
- 所有交接文档与脚本必须纳入 Git 追踪（不放在 gitignored 目录），确保新电脑 `git clone` / `git pull` 后开箱即用。

## Review Focus

1. **Demo 存档/分享码绕过与缺图崩溃**：在 Demo 版中即使强行传入含第 2/3 章建筑的存档数据或尝试开启 `freeBuild`，也不得解锁 `onsen`/`shrine`/`lighthouse`，且访问被裁剪的第 2/3 章 `TRAVELER_ART_DATA` 时必须安全降级为空字符串而不抛异常。
2. **同源本地测试存档串味**：在同一浏览器 `localhost` 或同域名下先后打开完整自测 Web 版与 Demo 版，双方读写 `localStorage` 时必须通过 `savePrefix` 完全隔离，清空 Demo 存档不得误删完整版存档。
3. **单文件打包器双入口与符号冲突**：`js/editionConfig.js` 和 `js/platformAdapter.js` 在 `build_standalone.py` 同时打入 3D 与 SS 单文件版后，不得残留 `import`/`export` 或触发顶层符号重复报错。
4. **隐私模式 / 驱动初始化异常回退**：在浏览器禁用 `localStorage`（抛 `SecurityError`）或未来 Electron/PyWebView 桥接调用抛错时，`DesktopBridge` 必须优雅降级而不产生未捕获 Promise 异常。
5. **交接脚本幂等性与人工笔记保护**：重复运行 `node scripts/update_handoff.mjs` 只能更新 `<!-- AUTO:START -->` 与 `<!-- AUTO:END -->` 之间的机读元数据块，严禁覆盖人工维护的「当前进度 / 下一步 / 待确认」正文，且在尚无 `demo-*` tag 时正常输出占位说明而不报错。

---

## File Structure

| 文件 | 操作 | 职责 |
|---|---|---|
| `js/editionConfig.js` | Create | 统一读取发行模式（`full` / `demo`）、章节上限、允许工具、存档前缀与导出/槽位能力开关 |
| `js/platformAdapter.js` | Create | 平台驱动抽象：`createWebPlatformDriver`、`createPyWebViewPlatformDriver`、`createElectronPlatformDriver`（预留 `window.shiootoElectron`）、`detectPlatformDriver` |
| `js/desktopBridge.js` | Modify | 下沉传输细节至 `platformAdapter.js`；支持 `savePrefix` 命名空间、`getPref`/`setPref`、`unlockAchievement` 钩子与 `setDriver` 测试注入 |
| `js/introScreen.js` | Modify | `localStorage` 偏好改走 `DesktopBridge.getPref/setPref`；Demo 模式下展示「试玩版 · 第 1 章」邮戳 |
| `js/appTravelerUi.js` | Modify | `localStorage` 提示开关改走 `DesktopBridge`；新增第 1 章试玩通关后的「Demo 完结感谢卡」提示 |
| `js/guidance.js` | Modify | 接入 `editionConfig`：Demo 模式锁定 `maxChapter = 1`、封禁完整版工具（含 `freeBuild` 保护），第 1 章完成后返回 `{ chapter: null, dueWishIds: [], demoComplete: true }` |
| `js/travelerLogic.js` | Modify | Demo 模式下跳过终章后的第 2/3 章线索旅人生成 |
| `js/appSaveSlots.js` & `js/appInput.js` & `js/main.js` | Modify | 根据 `editionConfig` 控制多槽位/JSON 导入导出入口显隐，在 Demo 通关时弹出试玩感谢卡，确保缺图时安全降级 |
| `build_standalone.py` | Modify | 注册新模块到 `JS_ORDER_3D` 与 `JS_ORDER_SS`；新增 `--edition full|demo`、`--version`、`--out-dir` 参数与构建时资源/章节裁剪 |
| `scripts/build_web_releases.py` | Create | 一键产出两套 Web 产物：`dist/web-demo/`（锁定公开试玩版 + itch.io 可直接上传的 zip）与 `dist/web-preview/`（完整自测 Web 版）+ 刷新 `diorama_3d_standalone.html` |
| `build_windows_exe.py` | Modify | 新增 `--edition full|demo` 支持按需打独立 `dist/潮音电车箱_Demo.exe` |
| `scripts/update_handoff.mjs` | Create | 零依赖 Node 脚本，刷新 `HANDOFF.md` 中的自动元数据区块（分支、提交、Demo Tag、最近变更、测试数量与常用命令） |
| `HANDOFF.md` | Create | 跨电脑切换开发唯一交接文档（存仓库根目录，随 Git 同步） |
| `AGENTS.md` | Create | 仓库级 AI 协作规则（换电脑新开会话自动加载，强制先读 `HANDOFF.md` 并在每次提交前刷新交接文档） |
| `README.md` | Modify | 补充「试玩版发布 / 自测 Web / 多电脑交接入口」指引 |
| `tests/platform-adapter.test.mjs` | Create | 平台驱动检测、Web/PyWebView/Electron 委托、命名空间隔离与 `SecurityError` 降级单测 |
| `tests/edition-demo.test.mjs` | Create | Demo 章节锁、工具锁（含 `freeBuild` 拦截）、第 1 章完结信号与线索旅人屏蔽单测 |
| `tests/demo-build.test.mjs` | Create | 验证 `build_standalone.py --edition demo` 物理剔除 Ch2/Ch3 立绘并输出合法单文件 HTML |
| `tests/handoff-script.test.mjs` | Create | 验证 `scripts/update_handoff.mjs` 幂等更新自动块并完整保留人工正文 |

---

### Task 1: 平台适配层（`platformAdapter.js` + `desktopBridge.js` 解耦）

**Files:**
- Create: `js/platformAdapter.js`
- Modify: `js/desktopBridge.js`
- Modify: `js/introScreen.js:40-78`
- Modify: `js/appTravelerUi.js:1070-1105`
- Modify: `build_standalone.py:8-93`
- Test: `tests/platform-adapter.test.mjs`

**Interfaces:**
- Produces (`js/platformAdapter.js`):
  - `export function createWebPlatformDriver(opts = {})` → `{ kind: 'web', isDesktop: false, capabilities, getAppInfo, loadSave, saveData, listSlots, saveSlot, loadSlot, renameSlot, deleteSlot, clearAllSaves, setViewMode, setAlwaysOnTop, switchStyle, markIntroDismissed, downloadDataUrl, exportJsonText, openSaveFolder, getPref, setPref, unlockAchievement }`
  - `export function createPyWebViewPlatformDriver(api)` → 同上接口，`kind: 'pywebview'`, `isDesktop: true`
  - `export function createElectronPlatformDriver(bridge)` → 同上接口，`kind: 'electron'`, `isDesktop: true`，对接预留 `window.shiootoElectron` IPC 契约（含 `unlockAchievement`）
  - `export function detectPlatformDriver(win = typeof window !== 'undefined' ? window : null, opts = {})` → 自动按 `shiootoElectron` > `pywebview.api` > `web` 优先级返回驱动实例
- Produces (`js/desktopBridge.js`):
  - 保留全部现有 `DesktopBridge` 导出符号与方法签名（`UNIFIED_SAVE_KEY`, `UNIFIED_POSTCARD_KEY`, `SAVE_SLOTS_INDEX_KEY`, `SAVE_SLOT_PREFIX`, `LEGACY_SAVE_PAIRS`, `scoreSaveCandidate`, `DesktopBridge`）
  - 新增 `DesktopBridge.setDriver(driver)`、`DesktopBridge.getPlatformKind()`、`DesktopBridge.getCapabilities()`、`DesktopBridge.setSavePrefix(prefix)`、`DesktopBridge.getPref(key, fallback = null)`、`DesktopBridge.setPref(key, value)`、`DesktopBridge.unlockAchievement(id)`

- [ ] **Step 1: 编写平台适配层失败单测 (`tests/platform-adapter.test.mjs`)**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createWebPlatformDriver,
  createPyWebViewPlatformDriver,
  createElectronPlatformDriver,
  detectPlatformDriver,
} from '../js/platformAdapter.js';
import { DesktopBridge } from '../js/desktopBridge.js';

test('detectPlatformDriver prioritizes Electron > PyWebView > Web', () => {
  assert.equal(detectPlatformDriver({}).kind, 'web');
  assert.equal(detectPlatformDriver({ pywebview: { api: { get_app_info: async () => ({ isDesktop: true }) } } }).kind, 'pywebview');
  assert.equal(
    detectPlatformDriver({
      pywebview: { api: { get_app_info: async () => ({ isDesktop: true }) } },
      shiootoElectron: { getAppInfo: async () => ({ isDesktop: true }) },
    }).kind,
    'electron'
  );
});

test('Web driver isolates storage keys by savePrefix and survives SecurityError', async () => {
  const store = new Map();
  const mockStorage = {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: k => store.delete(k),
  };
  const fullDrv = createWebPlatformDriver({ storage: mockStorage, savePrefix: '' });
  const demoDrv = createWebPlatformDriver({ storage: mockStorage, savePrefix: 'shiooto_demo_' });

  await fullDrv.saveData({ tiles: [{ level: 1 }] }, []);
  await demoDrv.saveData({ tiles: [{ level: 2 }] }, []);
  await demoDrv.clearAllSaves();

  assert.equal((await fullDrv.loadSave())?.save?.tiles?.[0]?.level, 1);
  assert.equal(await demoDrv.loadSave(), null);

  const throwingStorage = {
    getItem() { throw new Error('SecurityError'); },
    setItem() { throw new Error('SecurityError'); },
    removeItem() { throw new Error('SecurityError'); },
  };
  const safeDrv = createWebPlatformDriver({ storage: throwingStorage });
  assert.equal(safeDrv.getPref('k', 'fb'), 'fb');
  assert.equal(safeDrv.setPref('k', 'v'), false);
  assert.equal(await safeDrv.loadSave(), null);
});

test('Electron driver forwards unlockAchievement and save calls via IPC contract', async () => {
  const calls = [];
  const drv = createElectronPlatformDriver({
    getAppInfo: async () => ({ isDesktop: true, platform: 'electron' }),
    unlockAchievement: async id => { calls.push(id); return { ok: true }; },
  });
  DesktopBridge.setDriver(drv);
  try {
    assert.equal(DesktopBridge.getPlatformKind(), 'electron');
    const res = await DesktopBridge.unlockAchievement('ach_first_loop');
    assert.equal(res.ok, true);
    assert.deepEqual(calls, ['ach_first_loop']);
  } finally {
    DesktopBridge.setDriver(null);
  }
});
```

- [ ] **Step 2: 运行单测确认按预期失败**

Run: `node --test tests/platform-adapter.test.mjs`
Expected: FAIL (`Cannot find module '../js/platformAdapter.js'`)

- [ ] **Step 3: 实现 `js/platformAdapter.js`**

实现 `createWebPlatformDriver`、`createPyWebViewPlatformDriver`、`createElectronPlatformDriver`、`detectPlatformDriver`：
- `createWebPlatformDriver({ storage, savePrefix })`：将 `UNIFIED_SAVE_KEY`、`UNIFIED_POSTCARD_KEY`、`SAVE_SLOTS_INDEX_KEY`、`SAVE_SLOT_PREFIX` 与 `pref` 键统一加 `savePrefix`（空字符串时与现有键名完全一致；非空时跳过 `LEGACY_SAVE_PAIRS` 避免把完整版旧存档误迁入 Demo）；所有 `storage` 访问包裹 `try/catch` 安全降级。
- `createPyWebViewPlatformDriver(api)`：封装现有 `window.pywebview.api` 全部 snake_case 方法（`get_app_info`, `load_save`, `save_data`, `list_slots`, `save_slot`, `load_slot`, `rename_slot`, `delete_slot`, `clear_save`, `set_view_mode`, `set_always_on_top`, `switch_style`, `mark_intro_dismissed`, `save_png`, `export_json`, `open_save_folder`）。
- `createElectronPlatformDriver(bridge)`：按 camelCase IPC 契约（`getAppInfo`, `loadSave`, `saveData`, `listSlots`, `saveSlot`, `loadSlot`, `renameSlot`, `deleteSlot`, `clearAllSaves`, `setViewMode`, `setAlwaysOnTop`, `switchStyle`, `markIntroDismissed`, `savePng`, `exportJson`, `openSaveFolder`, `unlockAchievement`）转发至预留的 `window.shiootoElectron` preload API。

- [ ] **Step 4: 重构 `js/desktopBridge.js`，并迁移 `js/introScreen.js` 与 `js/appTravelerUi.js` 的直连 `localStorage`**

- `DesktopBridge` 内部持有 `_customDriver` 与 `_savePrefix`（默认空，可由 `editionConfig` 在启动时设为 `'shiooto_demo_'`）；优先使用 `_customDriver`，否则调用 `detectPlatformDriver()`；所有读写统一通过驱动方法并维持原有返回值结构与 `pywebviewready` 监听。
- 将 `js/introScreen.js` 的 `_INTRO_SKIP_PREF_KEY` 读写与 `js/appTravelerUi.js` 的 `shiooto_controls_tip_seen_v1` 读写改为调用 `DesktopBridge.getPref` / `DesktopBridge.setPref`。
- 在 `build_standalone.py` 的 `JS_ORDER_3D` 与 `JS_ORDER_SS` 中，将 `"js/platformAdapter.js"` 插入 `"js/desktopBridge.js"` 之前（确保在 `"js/saveMigration.js"` 之后或按依赖顺序排列，避免 `bundle_modules` 顺序问题）。

- [ ] **Step 5: 运行全量单元测试验证通过**

Run: `node --test tests/platform-adapter.test.mjs tests/save-migration-and-slots.test.mjs`
Expected: PASS（全部通过，零回归）

- [ ] **Step 6: 提交 Task 1**

```powershell
git -C d:\Pt\Antigravity\Test1\shiooto_diorama add js/platformAdapter.js js/desktopBridge.js js/introScreen.js js/appTravelerUi.js build_standalone.py tests/platform-adapter.test.mjs; git -C d:\Pt\Antigravity\Test1\shiooto_diorama commit -m "refactor: extract pluggable platform adapter layer for web, pywebview, and future electron"
```

---

### Task 2: 发行模式配置与 Demo 内容边界（`editionConfig.js` + 第 1 章锁定）

**Files:**
- Create: `js/editionConfig.js`
- Modify: `js/guidance.js:210-310`
- Modify: `js/travelerLogic.js:690-720`
- Modify: `js/desktopBridge.js` (初始化默认 `savePrefix` 联动 `getEditionConfig().savePrefix`)
- Modify: `js/introScreen.js:115-130`
- Modify: `js/appTravelerUi.js` (Demo 第 1 章通关感谢卡 + 缺图兜底)
- Modify: `js/appSaveSlots.js` & `js/appInput.js` & `js/main.js` (Demo 模式下隐藏/拦截多槽位与 JSON 导入导出)
- Modify: `build_standalone.py:8-93`
- Test: `tests/edition-demo.test.mjs`

**Interfaces:**
- Produces (`js/editionConfig.js`):
  - `export const DEMO_CHAPTER1_WISH_IDS = ['wish_loop_bridge', 'wish_crossing_sakura', 'wish_first_switch']`
  - `export const DEMO_LOCKED_TOOLS = ['onsen', 'shrine', 'lighthouse']`
  - `export function getEditionConfig()` → `{ mode: 'full' | 'demo', version: string, maxChapter: number | null, allowExport: boolean, allowMultiSlots: boolean, allowFreeBuildAllTools: boolean, savePrefix: string, wishlistUrl: string }`
  - `export function isDemoEdition()` → `boolean`
  - `export function isToolAllowedInEdition(toolId, edition = getEditionConfig())` → `boolean`
  - `export function setEditionOverrideForTest(cfgOrNull)` → 供单测无污染切换 `demo` / `full`
- Consumes: `js/guidance.js`、`js/travelerLogic.js`、`js/desktopBridge.js`、`js/introScreen.js`、`js/appTravelerUi.js`、`js/main.js`

- [ ] **Step 1: 编写 Demo 边界失败单测 (`tests/edition-demo.test.mjs`)**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldState } from '../js/worldState.js';
import {
  getEditionConfig,
  isDemoEdition,
  isToolAllowedInEdition,
  setEditionOverrideForTest,
  DEMO_CHAPTER1_WISH_IDS,
} from '../js/editionConfig.js';
import {
  isToolUnlocked,
  syncUnlockedTools,
  getUnlockHintText,
  getActiveChapterAndDueWishes,
} from '../js/guidance.js';

test('default edition is full with empty savePrefix', () => {
  setEditionOverrideForTest(null);
  const cfg = getEditionConfig();
  assert.equal(cfg.mode, 'full');
  assert.equal(cfg.savePrefix, '');
  assert.equal(isDemoEdition(), false);
  assert.equal(isToolAllowedInEdition('onsen'), true);
});

test('demo edition caps progression at chapter 1, blocks ch2 tools even under freeBuild, and signals demoComplete', () => {
  setEditionOverrideForTest({
    mode: 'demo',
    version: 'demo-v0.1.0',
    maxChapter: 1,
    allowExport: false,
    allowMultiSlots: false,
    allowFreeBuildAllTools: false,
    savePrefix: 'shiooto_demo_',
  });
  try {
    const st = new WorldState('demo_test');
    st.loadPreset('bottle');
    st.prefs.freeBuild = true;

    assert.equal(isToolUnlocked('house', st), true);
    assert.equal(isToolUnlocked('onsen', st), false);
    assert.equal(isToolUnlocked('shrine', st), false);
    assert.equal(isToolUnlocked('lighthouse', st), false);
    assert.match(getUnlockHintText('onsen'), /完整版/);

    st.completedWishes = [...DEMO_CHAPTER1_WISH_IDS];
    assert.deepEqual(syncUnlockedTools(st, { includeTiles: true }), ['house']);
    assert.equal(isToolUnlocked('onsen', st), false);

    const pacing = getActiveChapterAndDueWishes(st);
    assert.deepEqual(pacing, { chapter: null, dueWishIds: [], demoComplete: true });
  } finally {
    setEditionOverrideForTest(null);
  }
});
```

- [ ] **Step 2: 运行单测确认按预期失败**

Run: `node --test tests/edition-demo.test.mjs`
Expected: FAIL (`Cannot find module '../js/editionConfig.js'`)

- [ ] **Step 3: 实现 `js/editionConfig.js` 并接入 `guidance.js` / `travelerLogic.js` / `desktopBridge.js`**

- `js/editionConfig.js`：读取 `globalThis.__SHIOOTO_EDITION__`（或测试 override），默认返回完整版配置；当 `mode === 'demo'` 时强制 `maxChapter = 1`、`savePrefix = 'shiooto_demo_'`、`allowExport = false`、`allowMultiSlots = false`、`allowFreeBuildAllTools = false`。
- `js/guidance.js`：
  - `isToolUnlocked` 与 `syncUnlockedTools` 先检查 `isToolAllowedInEdition(toolId)`，Demo 禁用的 `onsen`/`shrine`/`lighthouse` 永不解锁（即使用户打开 `freeBuild` 或导入带对应地块的存档）。
  - `getUnlockHintText(toolId)` 在 Demo 禁用工具上返回 `'该建筑将在完整版中解锁'`。
  - `getActiveChapterAndDueWishes(state)` 在 `maxChapter` 生效时仅过滤 `w.chapter <= maxChapter` 的心愿；当限定章节全部完成后返回 `{ chapter: null, dueWishIds: [], demoComplete: true }`。
- `js/travelerLogic.js`：`maybeSpawnClueTraveler` 在 `isDemoEdition()` 时直接返回 `null`。
- `js/desktopBridge.js`：当未显式指定 `_savePrefix` 时读取 `getEditionConfig().savePrefix`。

- [ ] **Step 4: 接入 UI 表现与 Demo 通关感谢卡**

- `js/introScreen.js`：Demo 模式下把邮戳文案改为 `试玩版 · 第 1 章`，隐藏双画风对比开关。
- `js/appTravelerUi.js` & `js/main.js`：
  - 首次检测到 `pacing.demoComplete === true` 且未展示过 `demoFinaleShown`（存 `DesktopBridge.getPref('demo_finale_shown_v1')`）时，在交付第 3 张明信片后弹出温和的「第一章试玩体验已完结」卡片（展示完整版预告内容 + 「继续自由建造第 1 章海岛」按钮，若配置了 `wishlistUrl` 则附「加入心愿单」链接）。
  - 读取 `TRAVELER_ART_DATA[wishId]` 均做空值兜底，确保裁剪后绝不抛错。
- `js/appSaveSlots.js` & `js/appInput.js`：当 `allowMultiSlots === false` 隐藏 `#save-slots-section`；当 `allowExport === false` 隐藏导入/导出 JSON 与分享码导入按钮，防止绕过 Demo 限制。
- 在 `build_standalone.py` 的 `JS_ORDER_3D` 与 `JS_ORDER_SS` 中将 `"js/editionConfig.js"` 插入 `"js/platformAdapter.js"` 之前。

- [ ] **Step 5: 运行单元测试验证通过**

Run: `node --test tests/edition-demo.test.mjs tests/guidance.test.mjs tests/traveler-logic.test.mjs tests/platform-adapter.test.mjs`
Expected: PASS

- [ ] **Step 6: 提交 Task 2**

```powershell
git -C d:\Pt\Antigravity\Test1\shiooto_diorama add js/editionConfig.js js/guidance.js js/travelerLogic.js js/desktopBridge.js js/introScreen.js js/appTravelerUi.js js/appSaveSlots.js js/appInput.js js/main.js build_standalone.py tests/edition-demo.test.mjs; git -C d:\Pt\Antigravity\Test1\shiooto_diorama commit -m "feat: add edition config and chapter-1 locked demo boundary"
```

---

### Task 3: 双通道构建管线（锁定公开 Demo 产物 + 自测完整 Web 版）

**Files:**
- Modify: `build_standalone.py`
- Modify: `build_windows_exe.py`
- Create: `scripts/build_web_releases.py`
- Test: `tests/demo-build.test.mjs`

**Interfaces:**
- Produces (`build_standalone.py` CLI & Python API):
  - `build_3d(edition='full', version='', out_path=None) -> Path`
  - CLI: `python build_standalone.py [--edition full|demo] [--version demo-v0.1.0] [--out path/to/index.html]`
  - 当 `edition == 'demo'`：
    1. 注入 `window.__SHIOOTO_EDITION__ = {"mode":"demo","version":...,"maxChapter":1,"allowExport":false,"allowMultiSlots":false,"allowFreeBuildAllTools":false,"savePrefix":"shiooto_demo_","wishlistUrl":""};`
    2. **构建时裁剪 `js/travelerArtData.js`**：解析其中的 `TRAVELER_ART_DATA` 键，仅保留 `wish_loop_bridge`、`wish_crossing_sakura`、`wish_first_switch` 3 组资产，物理移除其余 7 组第 2/3 章与隐藏场景明信片/立绘 Base64 数据。
    3. **构建时裁剪 `js/introArtData.js`**：仅保留 `'3d'` 封面图，移除 `'ss'` 图以减小试玩版首屏体积。
    4. 页面 `<title>` 设为 `潮音电车箱 · 试玩版 Demo`。
- Produces (`scripts/build_web_releases.py`):
  - `python scripts/build_web_releases.py [--demo-version demo-v0.1.0]`
  - 输出：
    - `dist/web-demo/index.html`（公开试玩单文件版）
    - `dist/web-demo/demo_manifest.json`（含 `edition`, `version`, `gitSha`, `builtAt`, `sizeBytes`, `includedWishes`）
    - `dist/web-demo/shiooto-demo-web.zip`（可直接上传 itch.io HTML5 或静态空间）
    - `dist/web-preview/index.html`（供你本人随时打开/部署测试的完整自测 Web 单文件版）
    - 同时刷新根目录 `diorama_3d_standalone.html`（保持现有桌面打包与冒烟测试习惯不变）
- Produces (`build_windows_exe.py`):
  - 新增 `--edition full|demo`；`--edition demo` 时用 Demo 单文件构建 `dist/潮音电车箱_Demo.exe`。

- [ ] **Step 1: 编写 Demo 构建裁剪失败单测 (`tests/demo-build.test.mjs`)**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');

test('build_standalone.py --edition demo strips chapter 2/3 art and injects demo config', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiooto-demo-build-'));
  const outHtml = path.join(tmpDir, 'index.html');
  try {
    const r = spawnSync('python', ['build_standalone.py', '--edition', 'demo', '--version', 'demo-v0.1.0', '--out', outHtml], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    const html = fs.readFileSync(outHtml, 'utf8');
    assert.match(html, /"mode":"demo"/);
    assert.match(html, /"savePrefix":"shiooto_demo_"/);
    assert.match(html, /wish_loop_bridge/);
    assert.match(html, /wish_crossing_sakura/);
    assert.match(html, /wish_first_switch/);
    // Ch2/Ch3 portrait/postcard data keys must be pruned from TRAVELER_ART_DATA
    assert.doesNotMatch(html, /"wish_onsen_lighthouse"\s*:\s*\{\s*"portrait"\s*:\s*"data:image/);
    assert.doesNotMatch(html, /"wish_grand_town"\s*:\s*\{\s*"portrait"\s*:\s*"data:image/);
    assert.doesNotMatch(html, /"scene_starlight_cape"\s*:\s*"data:image/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: 运行单测确认按预期失败**

Run: `node --test tests/demo-build.test.mjs`
Expected: FAIL（`build_standalone.py` 尚不接受 `--edition` 参数）

- [ ] **Step 3: 升级 `build_standalone.py`、新增 `scripts/build_web_releases.py` 并扩展 `build_windows_exe.py`**

- 在 `build_standalone.py` 中新增 `prune_traveler_art_for_demo(raw_js: str) -> str` 与 `prune_intro_art_for_demo(raw_js: str) -> str`（解析 JS 中的 JSON 对象后按白名单重建，验证只保留 Ch1 3 组资产；禁止用脆弱正则吞大括号），并在 `argparse` CLI 中支持 `--edition`、`--version`、`--out`。无参运行 `python build_standalone.py` 维持原行为（生成 `sprite_stack_standalone.html` 与 `diorama_3d_standalone.html`）。
- 新建 `scripts/build_web_releases.py`，调用 `build_standalone.build_3d` 生成 `dist/web-demo/`（含 `demo_manifest.json` 与 `shiooto-demo-web.zip`）与 `dist/web-preview/index.html`，并打印完整版 vs Demo 版体积对比。
- 扩展 `build_windows_exe.py` 支持 `--edition full|demo`（默认 `full`，向后兼容零改动）。

- [ ] **Step 4: 运行单测与构建脚本验证**

Run: `node --test tests/demo-build.test.mjs; if ($LASTEXITCODE -eq 0) { python scripts/build_web_releases.py --demo-version demo-v0.1.0 }`
Expected: PASS，且 `dist/web-demo/index.html` 体积显著小于 `dist/web-preview/index.html`（剔除了第 2/3 章与隐藏场景插画）。

- [ ] **Step 5: 提交 Task 3**

```powershell
git -C d:\Pt\Antigravity\Test1\shiooto_diorama add build_standalone.py build_windows_exe.py scripts/build_web_releases.py tests/demo-build.test.mjs; git -C d:\Pt\Antigravity\Test1\shiooto_diorama commit -m "build: add locked chapter-1 demo pruning pipeline and dual web release script"
```

---

### Task 4: 多电脑无缝交接系统（`HANDOFF.md` + `AGENTS.md` + `scripts/update_handoff.mjs`）

**Files:**
- Create: `scripts/update_handoff.mjs`
- Create: `HANDOFF.md`
- Create: `AGENTS.md`
- Modify: `README.md`
- Test: `tests/handoff-script.test.mjs`

**Interfaces:**
- Produces (`scripts/update_handoff.mjs`):
  - CLI: `node scripts/update_handoff.mjs [--file path/to/HANDOFF.md] [--test-summary "145/145 pass"]`
  - 导出纯函数 `renderAutoBlock(meta)` 与 `spliceAutoBlock(markdown, autoBlock)`（方便单测直测）：仅替换 `<!-- AUTO:START -->` 到 `<!-- AUTO:END -->` 之间的内容；若标记不存在则报错退出非 0，防止静默损坏文档。
- Produces (`HANDOFF.md`):
  - 固定路径：仓库根目录 `HANDOFF.md`（GitHub 网页直达：`https://github.com/studioj2y/3d-ball-desktop/blob/main/HANDOFF.md`）
  - 固定结构：
    1. `<!-- AUTO:START --> ... <!-- AUTO:END -->`（自动生成：分支、最新 Commit SHA & 时间、Demo 锁定 Tag、最近 8 条提交、单测通过状态、常用构建/验证命令）
    2. `## 当前进度与本轮完成项`（人工/Agent 维护）
    3. `## 下一步优先事项`（人工/Agent 维护）
    4. `## 试玩版（Demo）与自测 Web 版地址与更新方式`
    5. `## 换电脑快速上手清单`（含克隆/拉取命令、依赖版本、gitignored 源文件与已追踪压缩产物说明，明确新电脑 `git clone` 后可直接跑测试和打包）
    6. `## 关键架构与视觉红线`（链接核心模块与不变量）
- Produces (`AGENTS.md`):
  - 仓库根目录 `AGENTS.md`，Antigravity 在任意新电脑打开本仓库时**自动加载**：
    1. 新会话开始时优先阅读根目录 `HANDOFF.md` 获取最新上下文与待办；
    2. 遵循零数值定位、渲染/美术不变量与 `build_standalone.py` 双列表同步规范；
    3. 每次完成代码变更并验证通过后、执行 `git push` 前，必须更新 `HANDOFF.md` 的「当前进度 / 下一步」并运行 `node scripts/update_handoff.mjs` 一同提交推送。

- [ ] **Step 1: 编写交接脚本失败单测 (`tests/handoff-script.test.mjs`)**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderAutoBlock, spliceAutoBlock } from '../scripts/update_handoff.mjs';

test('spliceAutoBlock replaces only AUTO region and preserves manual notes', () => {
  const initial = [
    '# HANDOFF',
    '<!-- AUTO:START -->',
    'old content',
    '<!-- AUTO:END -->',
    '## 手动笔记',
    '- 保留这一行',
  ].join('\n');

  const auto = renderAutoBlock({
    branch: 'main',
    headShort: 'abc1234',
    headDate: '2026-12-23',
    demoTag: 'demo-v0.1.0',
    recentCommits: ['abc1234 feat: test'],
    testSummary: '140/140 pass',
  });

  const updated = spliceAutoBlock(initial, auto);
  assert.match(updated, /abc1234/);
  assert.match(updated, /demo-v0\.1\.0/);
  assert.match(updated, /- 保留这一行/);
  assert.doesNotMatch(updated, /old content/);

  // Idempotent on second run
  assert.equal(spliceAutoBlock(updated, auto), updated);
});

test('spliceAutoBlock throws when AUTO markers are missing', () => {
  assert.throws(() => spliceAutoBlock('# no markers', 'x'), /AUTO:START/);
});
```

- [ ] **Step 2: 运行单测确认按预期失败**

Run: `node --test tests/handoff-script.test.mjs`
Expected: FAIL (`Cannot find module '../scripts/update_handoff.mjs'`)

- [ ] **Step 3: 实现 `scripts/update_handoff.mjs`、创建 `HANDOFF.md`、`AGENTS.md` 并更新 `README.md`**

- `scripts/update_handoff.mjs`：通过 `git rev-parse` / `git log -n 8 --oneline` / `git tag -l "demo-*" --sort=-creatordate` 自动采集状态；在 `import.meta.url === pathToFileURL(process.argv[1]).href` 时才执行 CLI 主逻辑以便单测导入。
- 编写完整清晰的根目录 `HANDOFF.md` 与 `AGENTS.md`，并在 `README.md` 顶部补充「多电脑交接文档见 [HANDOFF.md](HANDOFF.md)」与 Demo/Web 构建命令。

- [ ] **Step 4: 运行单测与脚本实际刷新验证**

Run: `node --test tests/handoff-script.test.mjs; if ($LASTEXITCODE -eq 0) { node scripts/update_handoff.mjs }`
Expected: PASS，`HANDOFF.md` 自动区块已填充真实 Git 元数据且人工区块完好。

- [ ] **Step 5: 提交 Task 4**

```powershell
git -C d:\Pt\Antigravity\Test1\shiooto_diorama add scripts/update_handoff.mjs HANDOFF.md AGENTS.md README.md tests/handoff-script.test.mjs; git -C d:\Pt\Antigravity\Test1\shiooto_diorama commit -m "docs: add cross-PC HANDOFF.md, workspace AGENTS.md rule, and auto-refresh script"
```

---

### Task 5: 端到端验证、锁定 `demo-v0.1.0`、更新自测 Web 与同步推送

**Files:**
- Verify: `tests/*.test.mjs`, `scripts/smoke_test.mjs`, `dist/web-demo/index.html`, `dist/web-preview/index.html`, `dist/潮音电车箱.exe`
- Update: `HANDOFF.md` (填入最新测试与构建数据)

- [ ] **Step 1: 运行全量单元测试**

Run: `cd d:\Pt\Antigravity\Test1\shiooto_diorama; node --test tests\*.test.mjs`
Expected: 全部 PASS（0 failures）

- [ ] **Step 2: 生成双版本 Web 产物 + 重打完整版桌面 `.exe`**

Run: `cd d:\Pt\Antigravity\Test1\shiooto_diorama; python scripts/build_web_releases.py --demo-version demo-v0.1.0; if ($LASTEXITCODE -eq 0) { python build_windows_exe.py }`
Expected: `dist/web-demo/index.html`、`dist/web-demo/shiooto-demo-web.zip`、`dist/web-preview/index.html`、`diorama_3d_standalone.html`、`dist/潮音电车箱.exe` 全部生成成功。

- [ ] **Step 3: 跑全流程 WebGL 冒烟测试 + Demo 版无头浏览器实测**

Run: `cd d:\Pt\Antigravity\Test1\shiooto_diorama; node scripts/smoke_test.mjs --standalone --strict-metrics`
Expected: 11/11 PASS，0 console errors，0 Visual QA warnings；并用无头 Chrome 打开 `dist/web-demo/index.html#skipIntro=1` 验证 `window.__SHIOOTO_EDITION__.mode === 'demo'`、0 报错、`onsen` 不可解锁。

- [ ] **Step 4: 刷新 `HANDOFF.md`、提交、打锁定 Tag `demo-v0.1.0` 并推送到 GitHub**

```powershell
cd d:\Pt\Antigravity\Test1\shiooto_diorama; node scripts/update_handoff.mjs --test-summary "all unit + smoke tests PASS"; git add HANDOFF.md; git commit -m "chore: finalize handoff snapshot for demo-v0.1.0"; git tag -a demo-v0.1.0 -m "Locked Chapter-1 playable Demo release v0.1.0"; git push; git push origin demo-v0.1.0
```
Expected: `main` 分支与 `demo-v0.1.0` Tag 同步至 `origin`（同时触发已关联 `main` 的 Vercel 自测 Web 版自动更新）。

---

## Self-Review Check

- **Spec coverage**：平台适配层（Task 1）✓；锁定试玩专用 Demo 版（Task 2 + Task 3 + Task 5 `demo-v0.1.0` tag 与 `dist/web-demo/shiooto-demo-web.zip`）✓；更新自测 Web 版（Task 3 `dist/web-preview/` + Task 5 `main` 推送自动更新 Vercel / 本地预览）✓；跨电脑交接文档与明确获取位置（Task 4 `HANDOFF.md` + `AGENTS.md` + `scripts/update_handoff.mjs`）✓。
- **Type & name consistency**：`createWebPlatformDriver` / `createPyWebViewPlatformDriver` / `createElectronPlatformDriver` / `detectPlatformDriver` / `getEditionConfig` / `isDemoEdition` / `isToolAllowedInEdition` / `setEditionOverrideForTest` / `renderAutoBlock` / `spliceAutoBlock` 在全部任务与单测中保持一致。
- **Review Focus coverage**：5 条高风险边界全部在对应 Task（1~4）中有明确单测与实现约束。
