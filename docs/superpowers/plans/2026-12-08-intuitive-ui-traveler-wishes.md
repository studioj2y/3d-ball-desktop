# 潮音电车箱 · 直觉交互改造与旅人心愿 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将 3D 主版的首屏常驻控件从约 45 个收简到约 15 个，落地“拿起/放下”无模式交互、随进度解锁工具，并将旅人心愿迁移为岛上 3D 低多边形旅人与头顶气泡引导体验。

**Architecture:** 新增两个职责单一的纯模块：`js/guidance.js`（零 Three.js 依赖，承载工具解锁判定、11 种推荐格子搜索、C 方案章节出场判定与旅人站位/避让计算）和 `js/travelerSystem.js`（管理 9 位低多边形旅人网格、状态机、DOM 头顶气泡与屏幕边缘箭头）。`index.html`/`style.css`/`js/main.js` 消费上述两个模块完成 UI 收纳、交互重构与新手引导；纯逻辑全部用 Node 22 原生 `node --test` 验证，最终再走单文件构建、浏览器 E2E 与 Windows `.exe` 实机冒烟测试。

**Tech Stack:** Vanilla ES Modules, Three.js r160 (`vendor/three.module.min.js`), Node.js v22 (`node:test`), Python 3 (`build_standalone.py`, `build_windows_exe.py`, `desktop_app.py` + `pywebview`).

**Spec:** `docs/superpowers/specs/2026-12-08-intuitive-ui-traveler-wishes-design.md`

## Global Constraints

- 必须兼容 `build_standalone.py` 的单文件扁平拼接（`JS_ORDER_3D` 与 `JS_ORDER_SS`），**不得出现顶层符号重名**；新增 `js/guidance.js` 与 `js/travelerSystem.js` 必须按依赖顺序加入 `JS_ORDER_3D`（`js/discoveryAndWishes.js` 之后、`js/main.js` 之前）。
- 存档 `schemaVersion` 保持为 `3`；所有新增字段（`unlockedTools`、`heardWishes`、`prefs.freeBuild`、`prefs.onboardingDone`）均为可选，缺省时有安全默认值。
- `js/constants.js` 的 `TOOLS`、`js/discoveryAndWishes.js`、`js/sharedUi.js` 同时被隐藏的 Sprite Stack 版引用：只能追加可选字段，不可删改现有项或破坏原字段语义；`js/sharedUi.js` 中所有 DOM 访问需做空值保护。
- 桌面冒烟测试依赖的按钮 ID 必须保留且可被 `.click()` 触发：`btn-intro-enter`、`btn-compact-mode`、`btn-compact-expand`、`btn-always-on-top`、`btn-horn`、`btn-follow`、`btn-exit-follow`、`btn-switch-style`。
- 性能上限：同时在岛旅人 ≤ 3 位；气泡用 DOM 投影（每帧 ≤ 3 次投影）；推荐格子光圈 ≤ 10 个且使用共享几何体。

## Review Focus

1. **开局 `'bottle'` 预设 `(8,5)` 装饰町屋误解锁**：新存档载入 `'bottle'` 时不得因 `(8,5)` 的町屋永久解锁 `house`；只有老存档（缺失 `unlockedTools`）和导入分享码 / JSON 才扫描岛上建筑补齐解锁。（Task 1、Task 2 测试覆盖）
2. **拿工具时点击旅人 vs 点击电车**：`tool-held` 状态下旅人 3D 碰撞球不得拦截点击，允许在旅人脚下建造并触发旅人避让；同时点中电车仍须触发电车互动且不改动地块。（Task 4、Task 5 测试覆盖）
3. **心愿条件提前满足或后续被拆毁**：旅人到达时条件已满应直接显示「！」；若已 `ready` 的条件随后被拆除，气泡须回退为 `heard` 进度点而非卡死在「！」。（Task 4 测试覆盖）
4. **推荐格子零候选与全海空岛兜底**：如平坦海岛查找 `hill` 或无一层町屋查找 `house_1f` 时，`computeHintCells` 返回空数组且给出明确中文兜底提示；`pickTravelerWaitCell` 即使在无车站空岛也不得抛错或重叠站位。（Task 2 测试覆盖）
5. **未解锁工具被快捷键或 Alt 吸管误选**：对未解锁的 `house`/`onsen`/`shrine`/`lighthouse` 按数字键 `6–9` 或 Alt+左键吸取时，`selectTool` 必须拦截并提示解锁条件，不得切换当前工具。（Task 5 测试覆盖）

---

### Task 1: 数据契约与存档迁移（`constants.js`, `worldState.js`, `discoveryAndWishes.js`）

**Files:**
- Modify: `js/constants.js:29-41`
- Modify: `js/worldState.js:19-91,441-543`
- Modify: `js/discoveryAndWishes.js:25-215`
- Test: `tests/data-and-save.test.mjs`

**Interfaces:**
- Consumes: `TOOLS`, `WISHES`, `WorldState`, `inspectWorldMetrics`, `getWishChecklist`
- Produces:
  - `TOOLS[]` 新增可选字段 `unlock?: { wishes: number }`（`house`: `1`；`onsen`/`shrine`/`lighthouse`: `3`）
  - `WorldState` 新增字段 `unlockedTools: Set<string>`、`heardWishes: Set<string>`；`prefs` 新增 `freeBuild: boolean`、`onboardingDone: boolean`
  - `WorldState.deserialize(data)` 兼容老存档：缺失 `unlockedTools` 时扫描 `this.tiles` 已有建筑补齐解锁；缺失 `heardWishes` 且有进度时按 C 方案把当前在岛心愿标记为 `heard`；有进度（`completedWishes.length > 0 || totalTrips > 0`）时将 `prefs.onboardingDone` 设为 `true`
  - `inspectWorldMetrics(state, activeTrainCount)` 返回对象新增 `missingFloraType: 'sakura'|'maple'|'pine'|'flowers'|null`
  - `getWishChecklist(wishId, metrics, discoveredCount)` 每项新增可选 `guide: { tool?: string, hint?: string, tip: string, variant?: string, action?: 'trainPanel'|'album' }`

- [ ] **Step 1: Write the failing test in `tests/data-and-save.test.mjs`**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS, WISHES } from '../js/constants.js';
import { WorldState } from '../js/worldState.js';
import { inspectWorldMetrics, getWishChecklist } from '../js/discoveryAndWishes.js';

test('TOOLS preserves interact and adds unlock cadence', () => {
  assert.equal(TOOLS.length, 11);
  assert.equal(TOOLS[0].id, 'interact');
  const byId = Object.fromEntries(TOOLS.map(t => [t.id, t]));
  assert.deepEqual(byId.house.unlock, { wishes: 1 });
  assert.deepEqual(byId.onsen.unlock, { wishes: 3 });
  assert.deepEqual(byId.shrine.unlock, { wishes: 3 });
  assert.deepEqual(byId.lighthouse.unlock, { wishes: 3 });
  for (const id of ['terrain', 'track', 'road', 'station', 'nature', 'erase']) {
    assert.equal(byId[id].unlock, undefined);
  }
});

test('WorldState serializes new fields and migrates legacy saves safely', () => {
  const fresh = new WorldState('test_key');
  fresh.loadPreset('bottle');
  assert.equal(fresh.unlockedTools.size, 0);
  assert.equal(fresh.heardWishes.size, 0);
  assert.equal(fresh.prefs.freeBuild, false);
  assert.equal(fresh.prefs.onboardingDone, false);

  // Legacy save (no unlockedTools/heardWishes fields, 1 completed wish, 1 onsen on island)
  const legacyPayload = fresh.serialize();
  delete legacyPayload.unlockedTools;
  delete legacyPayload.heardWishes;
  delete legacyPayload.prefs.freeBuild;
  delete legacyPayload.prefs.onboardingDone;
  legacyPayload.completedWishes = ['wish_loop_bridge'];
  legacyPayload.tiles[fresh.idx(6, 5)].building = { type: 'onsen', color: 'wood', floors: 1, variant: 0 };

  const restored = new WorldState('test_key');
  assert.equal(restored.deserialize(legacyPayload), true);
  assert.equal(restored.unlockedTools.has('onsen'), true);
  assert.equal(restored.unlockedTools.has('house'), true);
  assert.equal(restored.prefs.onboardingDone, true);
  assert.equal(restored.heardWishes.has('wish_crossing_sakura'), true);
});

test('Every checklist item in WISHES carries guide metadata', () => {
  const st = new WorldState('test_key');
  st.loadPreset('bottle');
  const metrics = inspectWorldMetrics(st, 1);
  assert.equal(metrics.missingFloraType, 'maple');
  for (const w of WISHES) {
    const items = getWishChecklist(w.id, metrics, 0);
    assert.ok(items.length > 0, `empty checklist for ${w.id}`);
    for (const item of items) {
      assert.ok(item.guide && typeof item.guide.tip === 'string', `missing guide on ${w.id}:${item.label}`);
    }
  }
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/data-and-save.test.mjs`
Expected: FAIL (`unlock` undefined, `unlockedTools` undefined, `guide` undefined).

- [ ] **Step 3: Implement changes in `js/constants.js`, `js/worldState.js`, and `js/discoveryAndWishes.js`**

- `js/constants.js`: 为 `house` 加 `unlock: { wishes: 1 }`，为 `onsen`、`shrine`、`lighthouse` 加 `unlock: { wishes: 3 }`。不改动 `id`/`key`/`icon`/`name`/`hasColor`。
- `js/worldState.js`:
  - `createDefaultPrefs()` 增加 `freeBuild: false`、`onboardingDone: false`；`mergePrefs()` 透传这两个布尔字段。
  - `WorldState` 构造函数初始化 `this.unlockedTools = new Set()`、`this.heardWishes = new Set()`。
  - `serialize()` 写入 `unlockedTools: [...this.unlockedTools]`、`heardWishes: [...this.heardWishes]`（保持 `schemaVersion: 3`）。
  - `deserialize(data)`：若 `Array.isArray(data.unlockedTools)` 则直接还原，否则为老存档，扫描 `this.tiles` 将所有非空 `tile.building.type` 加入 `this.unlockedTools`；若 `completedWishes.length > 0 || totalTrips > 0`，自动设 `this.prefs.onboardingDone = true`；若 `!Array.isArray(data.heardWishes)` 且有进度，按 C 方案推算当前在岛心愿（第一章取第一个未完成，第二/三章取该章全部未完成）并加入 `this.heardWishes`。
- `js/discoveryAndWishes.js`:
  - `inspectWorldMetrics` 新增 `missingFloraType`（按 `['sakura', 'maple', 'pine', 'flowers']` 找第一个不在 `floraTypes` 中的类型，全集齐为 `null`）。
  - `getWishChecklist` 按设计文档 §5.5.7 映射表为全部 24 个清单项补齐 `guide: { tool, hint, tip, variant?, action? }`（`wish_four_flora` 第一项 `variant: metrics.missingFloraType || 'maple'`）。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/data-and-save.test.mjs`
Expected: PASS (all 3 tests).

- [ ] **Step 5: Commit**

```bash
git add js/constants.js js/worldState.js js/discoveryAndWishes.js tests/data-and-save.test.mjs
git commit -m "feat(data): add tool unlock metadata, wish guides, and legacy save migration"
```

---

### Task 2: 引导与解锁纯逻辑模块（`js/guidance.js`）

**Files:**
- Create: `js/guidance.js`
- Modify: `build_standalone.py:35-58`
- Test: `tests/guidance.test.mjs`

**Interfaces:**
- Consumes: `TOOLS`, `WISHES`, `DIRS`, `DIR_INFO`, `GRID_SIZE` (`constants.js`); `isInsideBottle`, `maskToDirs`, `PORTAL_WEST`, `PORTAL_EAST` (`railGraph.js`)
- Produces (`js/guidance.js`):
  - `NATURE_VARIANTS`: `[{ id, icon, label }, ...]`（`sakura`/`maple`/`pine`/`flowers`）
  - `isToolUnlocked(toolId, state): boolean`
  - `syncUnlockedTools(state, opts?: { includeTiles?: boolean }): string[]`（返回本次新解锁的 `toolId` 列表，并写入 `state.unlockedTools`）
  - `getUnlockHintText(toolId): string`
  - `getActiveChapterAndDueWishes(state): { chapter: number|null, dueWishIds: string[] }`
  - `computeHintCells(state, hintKind, max = 8): Array<{ gx: number, gz: number }>`
  - `getHintFallbackTip(hintKind): string`
  - `pickTravelerWaitCell(state, wishId, checklist, occupiedKeys?: Set<string>): { gx: number, gz: number }`
  - `findNearestSafeLandCell(state, gx, gz, occupiedKeys?: Set<string>): { gx: number, gz: number }`

- [ ] **Step 1: Write the failing test in `tests/guidance.test.mjs`**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldState } from '../js/worldState.js';
import { inspectWorldMetrics, getWishChecklist } from '../js/discoveryAndWishes.js';
import {
  NATURE_VARIANTS,
  isToolUnlocked,
  syncUnlockedTools,
  getUnlockHintText,
  getActiveChapterAndDueWishes,
  computeHintCells,
  getHintFallbackTip,
  pickTravelerWaitCell,
  findNearestSafeLandCell,
} from '../js/guidance.js';

test('bottle starter keeps house locked unless includeTiles or wish progress', () => {
  const st = new WorldState('test_g');
  st.loadPreset('bottle');
  assert.deepEqual(syncUnlockedTools(st, { includeTiles: false }), []);
  assert.equal(isToolUnlocked('house', st), false);
  assert.equal(isToolUnlocked('road', st), true);
  assert.match(getUnlockHintText('house'), /心愿|明信片/);

  st.prefs.freeBuild = true;
  assert.equal(isToolUnlocked('onsen', st), true);
  st.prefs.freeBuild = false;
  assert.equal(isToolUnlocked('onsen', st), false);

  st.completedWishes.push('wish_loop_bridge');
  assert.deepEqual(syncUnlockedTools(st), ['house']);
  assert.equal(isToolUnlocked('house', st), true);

  st.completedWishes.push('wish_crossing_sakura', 'wish_first_switch');
  const ch2Unlocks = syncUnlockedTools(st);
  assert.deepEqual(ch2Unlocks.sort(), ['lighthouse', 'onsen', 'shrine']);
});

test('Scheme C chapter pacing returns 1 wish in ch1 and up to 3 in ch2/ch3', () => {
  const st = new WorldState('test_g');
  assert.deepEqual(getActiveChapterAndDueWishes(st), { chapter: 1, dueWishIds: ['wish_loop_bridge'] });
  st.completedWishes = ['wish_loop_bridge'];
  assert.deepEqual(getActiveChapterAndDueWishes(st), { chapter: 1, dueWishIds: ['wish_crossing_sakura'] });
  st.completedWishes = ['wish_loop_bridge', 'wish_crossing_sakura', 'wish_first_switch'];
  assert.deepEqual(getActiveChapterAndDueWishes(st), {
    chapter: 2,
    dueWishIds: ['wish_tunnel_sea', 'wish_ramen_station', 'wish_onsen_lighthouse'],
  });
});

test('computeHintCells covers all 11 hint kinds and zero-candidate fallbacks', () => {
  const bottle = new WorldState('test_g');
  bottle.loadPreset('bottle');
  for (const kind of ['coast', 'coast_land', 'track_end', 'track_mid', 'track_straight', 'near_track', 'near_station', 'house_1f', 'hill', 'slope', 'land_free']) {
    const cells = computeHintCells(bottle, kind, 8);
    assert.ok(cells.length > 0 && cells.length <= 8, `expected cells for ${kind} on bottle`);
  }

  const blank = new WorldState('test_g');
  blank.loadPreset('blank');
  assert.deepEqual(computeHintCells(blank, 'hill', 8), []);
  assert.ok(getHintFallbackTip('hill').length > 4);
  assert.deepEqual(computeHintCells(blank, 'house_1f', 8), []);
  assert.ok(getHintFallbackTip('house_1f').length > 4);
});

test('pickTravelerWaitCell avoids occupied cells and never throws on empty sea', () => {
  const bottle = new WorldState('test_g');
  bottle.loadPreset('bottle');
  const m = inspectWorldMetrics(bottle, 1);
  const c1 = pickTravelerWaitCell(bottle, 'wish_loop_bridge', getWishChecklist('wish_loop_bridge', m, 0), new Set());
  const occ = new Set([`${c1.gx},${c1.gz}`]);
  const c2 = pickTravelerWaitCell(bottle, 'wish_crossing_sakura', getWishChecklist('wish_crossing_sakura', m, 0), occ);
  assert.notEqual(`${c1.gx},${c1.gz}`, `${c2.gx},${c2.gz}`);
  assert.equal(bottle.getTile(c1.gx, c1.gz).building, null);

  const empty = new WorldState('test_g');
  empty.initBlank();
  const safe = findNearestSafeLandCell(empty, 6, 6, new Set());
  assert.ok(Number.isInteger(safe.gx) && Number.isInteger(safe.gz));
  assert.equal(NATURE_VARIANTS.length, 4);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/guidance.test.mjs`
Expected: FAIL (`Cannot find module '../js/guidance.js'`).

- [ ] **Step 3: Implement `js/guidance.js` and register in `build_standalone.py`**

- 按 Interfaces 实现 `js/guidance.js`（全部内部辅助函数加 `_gd` 前缀，避免 `build_standalone.py` 单文件拼接符号冲突）。
- `computeHintCells` 按离最近车站（无车站则离岛中心 `(6.5, 6.5)`）由近到远排序并截取 `max` 个。
- `pickTravelerWaitCell`：优先用第一条未完成项的 `guide.hint` 候选格（若候选为海面格则取其相邻无建筑陆地格），再回退到车站相邻无建筑陆地格，最后回退到 `findNearestSafeLandCell(state, 6, 6, occupiedKeys)`；始终避开 `occupiedKeys`。
- 在 `build_standalone.py` 的 `JS_ORDER_3D` 中于 `"js/discoveryAndWishes.js"` 之后加入 `"js/guidance.js"`。

- [ ] **Step 4: Run tests to verify pass**

Run: `node --test tests/guidance.test.mjs tests/data-and-save.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add js/guidance.js build_standalone.py tests/guidance.test.mjs
git commit -m "feat(guidance): add tool unlock rules, hint cell finder, and traveler placement helpers"
```

---

### Task 3: UI 收纳、电车面板折叠与“拿起/放下”无模式交互（P1 + P3）

**Files:**
- Modify: `index.html:24-232,360-367`
- Modify: `style.css`（右上角弹层、右下角 `#train-panel`/`#btn-train-chip`、底部 `#btn-drop-tool`、`body.tool-held`、左上角 `#traveler-pill` 容器与对话框骨架样式）
- Modify: `js/uxHelpers.js:160-225`
- Modify: `js/sharedUi.js:71-109,283-307`
- Modify: `js/main.js:588-1430`

**Interfaces:**
- Consumes: `TOOLS`, `syncCycleControlsUi`, `updateSpacePillUi`, `computeHoverPreview`, `pickSampleFromTile`
- Produces:
  - HTML 节点：`#traveler-pill`、`#btn-atmo`、`#atmo-popover`、`#btn-settings`、`#settings-popover`、`#chk-free-build`、`#btn-replay-onboarding`、`#btn-train-chip`、`#train-panel`、`#btn-drop-tool`、`#traveler-bubbles`、`#traveler-arrows`、`#world-bubbles`、`#onboarding-toast`（含 `#btn-onboarding-skip`）、`#modal-traveler`
  - `DioramaApp.dropTool()`：切回 `'interact'`、移除 `body.tool-held`、隐藏 `#btn-drop-tool`、清空推荐光圈
  - `DioramaApp.openTrainPanel(show?: boolean)`：展开/收起 `#train-panel`
  - `DioramaApp.closeAllPopovers(exceptId?: string)`：互斥管理 `#atmo-popover`、`#settings-popover`、`#train-panel`
  - `computeHoverPreview(state, gx, gz, currentTool, currentColor, natureVariant)` 与 `pickSampleFromTile(tile)`（自然格追加 `variant`）

- [ ] **Step 1: Update `index.html` DOM layout (P1 + P3 + traveler/onboarding mounts)**

- 左上角：保留 `#btn-rank-pill`、`#btn-open-album`、`#btn-switch-style`；用 `<div id="traveler-pill" class="traveler-pill hidden"></div>` 取代 `#btn-toggle-wish` 与 `#wish-card`。
- 右上角：只保留 4 个常驻按钮 `#btn-postcard`、`#btn-compact-mode`、`#btn-atmo`、`#btn-settings`；将昼夜 `#time-seg`、天气 `#weather-seg` 与自动轮转控件移入 `#atmo-popover`；将音频三行、墨线 `#btn-ink-toggle`、置顶 `#btn-always-on-top`、隐藏界面 `#btn-hide-ui`、自由建造 `#chk-free-build`、地图存档 `#btn-world-menu`、重看引导 `#btn-replay-onboarding` 放入 `#settings-popover`；删除 `#cycle-popover`、`#btn-cycle-cfg`、`#audio-popover`、`#btn-audio-pop`。
- 右下角：将 `.wood-controller` 包裹进 `<div id="train-panel" class="train-panel hidden">`（内部保留全部原有按钮与读数 ID），新增常驻按钮 `<button id="btn-train-chip" class="pill-btn train-chip">🚃 <span id="train-chip-trips">👤 0</span></button>`。
- 底部中央：将 `#tool-tip` 放进 `.tool-tip-row`，并排加入 `<button id="btn-drop-tool" class="mini-pill drop-tool-btn hidden">✕ 放下 (Esc)</button>`。
- 新增 3D 覆盖层容器：`#traveler-bubbles`、`#traveler-arrows`、`#world-bubbles`、`#onboarding-toast`（内含文案区与 `#btn-onboarding-skip`）以及 `#modal-traveler` 弹窗结构。
- 同步更新 `#modal-world` 里的 `.help-notes` 快捷键说明。

- [ ] **Step 2: Update `style.css` for collapsed HUD, popovers, tool-held cursor, locked tools, traveler bubbles, arrows, and onboarding focus mode**

- `body.tool-held #canvas-wrap canvas { cursor: crosshair; }`；默认 `cursor: grab`（拖拽时 `grabbing`）。
- 为 `#atmo-popover`、`#settings-popover`、`#train-panel`、`#btn-train-chip`、`#traveler-pill`、`.tool-btn.locked`、`.tool-btn.just-unlocked`、`#traveler-bubbles`（`.waiting`/`.heard`/`.ready` 与悬停/近景头像）、`#traveler-arrows`、`#world-bubbles`、`#modal-traveler`、`body.onboarding`（隐藏右上角、右下角、等级/图鉴按钮并高亮铁轨工具）编写和纸质感样式；保留 `body.compact-mode` 与 `body.ui-hidden` 规则覆盖新容器。

- [ ] **Step 3: Update `js/uxHelpers.js` & `js/sharedUi.js`**

- `js/uxHelpers.js`: `house` 一层悬停文案改为 `'🏮 再点一次可叠高'`；`nature` 接收可选第 6 参数 `natureVariant = 'sakura'` 并按品种展示（🌸 樱花树 / 🍁 红枫 / 🌲 海松 / 🌼 野花）；`pickSampleFromTile` 对 `tile.nature` 额外返回 `variant: tile.nature.type`。
- `js/sharedUi.js`: `renderWishListContent` 接受可选 `activeChapter` 和 `onIslandIds`，若 `activeChapter && w.chapter > activeChapter && !w.completed` 则显示 `<span class="chap-tag">第 ${w.chapter} 章开启后到来</span>` 并隐藏「定位」按钮（不传 `activeChapter` 时 SS 版行为完全不变）；`syncCycleControlsUi` 与 `updateSpacePillUi` 确保全部元素查询空值安全。

- [ ] **Step 4: Wire P1 + P3 interaction model in `js/main.js`**

- `initUI()`: 渲染 `#tool-list` 时跳过 `t.id === 'interact'`。
- `selectTool(toolId)`: 若传入当前已选工具（且非 `'interact'`），调用 `dropTool()`；切换 `body.tool-held` 与 `#btn-drop-tool`；默认提示改为 `'拖拽旋转 · 点岛上的东西互动 · 选工具开始建造'`。
- 键盘监听：非跟车/漫游状态下按 `Escape` 或 `1` 调用 `dropTool()`。
- 弹层互斥：绑定 `#btn-atmo`、`#btn-settings`、`#btn-train-chip`，点击外部关闭所有弹层；移除已删除的 `btn-cycle-cfg`、`btn-audio-pop`、`btn-toggle-wish`、`wish-card` 引用。
- `onPointerDown`：当手持建造工具且左键点中电车（`raycastTrainOnly(e)`）时，触发 `handleToyInteraction`（鸣笛 + `openTrainPanel(true)`）且**不建造**。
- `handleToyInteraction` 点中电车时额外调用 `this.openTrainPanel(true)`。
- 同步 `#train-chip-trips` 与 `#trip-readout`。

- [ ] **Step 5: Verify standalone build & JS syntax**

Run: `python build_standalone.py` + `node` `vm.Script` syntax check on BOTH `diorama_3d_standalone.html` and `sprite_stack_standalone.html`.
Expected: `STANDALONE_SYNTAX_OK` on both files, 0 duplicate symbols, 0 missing-DOM exceptions.

- [ ] **Step 6: Commit**

```bash
git add index.html style.css js/uxHelpers.js js/sharedUi.js js/main.js
git commit -m "feat(ui): simplify HUD popovers, fold train panel, and implement pick-up/drop tool model"
```

---

### Task 4: 岛上旅人系统（`js/travelerSystem.js`）

**Files:**
- Create: `js/travelerSystem.js`
- Modify: `build_standalone.py:35-58`
- Test: `tests/traveler-system.test.mjs`

**Interfaces:**
- Consumes: `THREE`, `LEVEL_H`, `WATER_Y`, `gridToWorld`, `worldToGrid`, `WISHES`, `PORTAL_WEST`, `PORTAL_EAST`, `getTravelerAvatarUrl`, `getActiveChapterAndDueWishes`, `pickTravelerWaitCell`, `findNearestSafeLandCell`
- Produces (`js/travelerSystem.js`):
  - `TRAVELER_VISUALS`: 9 位旅人配色与道具配置（严格按 spec §5.5.4 表格的 hex 与道具/帽子）
  - `TravelerSystem` class：
    - `constructor(scene, { bubblesEl, arrowsEl, onSelectTraveler })`
    - `syncFromState(state, wishStatuses, opts?: { instant?: boolean, onboarding?: boolean })`
    - `notifyStationStop(headPos, state)`
    - `markHeard(wishId, state)`
    - `startLeaving(wishId, state)`
    - `relocateIfBlocked(state)`
    - `getActiveEntries(): Array<{ wishId, state, gx, gz }>`
    - `getTravelerWorldPos(wishId): THREE.Vector3 | null`
    - `getHitMeshes(): THREE.Object3D[]`（仅在未手持建造工具时由 `main.js` 纳入射线检测）
    - `update(dt, time, camera, state, opts?: { hideBubbles?: boolean, showAvatarDist?: number })`
    - `dispose()`

- [ ] **Step 1: Write the failing test in `tests/traveler-system.test.mjs`**

用轻量逻辑函数（从 `js/travelerSystem.js` 导出纯状态转移辅助 `computeNextTravelerPhase` 或使用极简 Three mock）测试：
1. 到达时若 `wishStatus.ready === true`，直接进入 `'ready'` 状态；若后续条件被拆毁（`ready` 变 `false`），回退到 `'heard'`（或 `'waiting'`）。
2. 第一章 `wish_loop_bridge` 交付后进入 `'leaving'`，离开完成后 `wish_crossing_sakura` 进入 `'due'`；`notifyStationStop` 将 `'due'` 推进到 `'arriving'`，超过 `20s` 无停站自动从穿球门旁进入 `'arriving'`。
3. 旅人站立格被盖上建筑或挖成无路海面后，`relocateIfBlocked` 将目标格迁移到最近安全陆地且不与其他旅人重叠。
4. `TRAVELER_VISUALS` 包含全部 9 位旅人，且每位 `coat`/`accent`/`hair`/`skin`/`prop`/`hat` 与 spec §5.5.4 一致。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/traveler-system.test.mjs`
Expected: FAIL (`Cannot find module '../js/travelerSystem.js'`).

- [ ] **Step 3: Implement `js/travelerSystem.js` and add to `build_standalone.py`**

- 按 spec §5.5.4 配色表用低多边形几何体拼装 9 位旅人（整体身高约 `0.22`，猫为坐姿橘白小猫戴站长帽+红领结），每人挂半径 `0.35` 不可见碰撞球（`userData = { interactType: 'traveler', wishId }`）。
- 状态机严格按 spec §5.5.2：`due` → `arriving`（约 `2s` 直线走到等待格）→ `waiting`（「…」）→ `heard`（进度小图标如 `🌉 ○●`）→ `ready`（跳动「！」）→ `leaving`（`0.6s` 摇摆挥手 + 走回最近车站淡出约 `3s` 后移除）。
- `update()` 负责待机踱步（半径 `0.25`、高度 `level * LEVEL_H`）、20 秒未停站自动走入（新手引导态为 10 秒）、每帧至多 3 次 `Vector3.project(camera)` 更新 `#traveler-bubbles` 与离屏 `#traveler-arrows`（仅 `waiting`/`ready` 旅人显示边缘箭头），镜头距离 `< 12` 或悬停时气泡左侧显示 22px 圆形头像；跟车车头视角传入 `hideBubbles: true` 时全部隐藏。
- 在 `build_standalone.py` 的 `JS_ORDER_3D` 中于 `"js/guidance.js"` 之后加入 `"js/travelerSystem.js"`。

- [ ] **Step 4: Run tests to verify pass**

Run: `node --test tests/traveler-system.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add js/travelerSystem.js build_standalone.py tests/traveler-system.test.mjs
git commit -m "feat(travelers): add in-world low-poly travelers, state machine, bubbles, and edge arrows"
```

---

### Task 5: 将解锁机制、款式条、推荐光圈、世界气泡与旅人系统接入 `js/main.js`（P0 + P2 + 旅人闭环）

**Files:**
- Modify: `js/main.js`（`constructor`, `initScene`, `applyLoadedStateAndPrefs`, `initUI`, `selectTool`, `bindEvents`, `raycastInteractable`, `_onCanvasPointerDownCapture`, `applyToolAtCell`, `rebuildAffectedRegion`, `syncDiscoveryAndWishes`, `claimWishById`, `openAlbumModal`, `animate`）

**Interfaces:**
- Consumes: Task 1–4 全部产出接口
- Produces:
  - `DioramaApp.refreshToolLockUi(newlyUnlocked?: string[])`
  - `DioramaApp.renderNatureVariantBar()` + `this.currentNatureVariant`
  - `DioramaApp.showGuideHints(cells, tipText, targetWishId, targetItemIdx)` / `clearGuideHints()`
  - `DioramaApp.showWorldBubble(gx, gz, text)`
  - `DioramaApp.focusWishGuide(guide, wishId, itemIdx)`
  - `DioramaApp.openTravelerModal(wishId)` / `claimWishById(wishId)`
  - `DioramaApp.renderTravelerPill()`

- [ ] **Step 1: Wire tool unlock enforcement, nature variant bar, and free-build toggle**

- `selectTool(toolId)` 检查 `isToolUnlocked(toolId, this.state)`：未解锁时播放提示 Toast（`getUnlockHintText(toolId)`）并直接返回（快捷键与 Alt+左键吸管均经由 `selectTool`，自然受保护）。
- 选中 `nature` 时在 `#palette-bar` 渲染 4 个款式按钮（樱花/红枫/海松/野花）；`applyToolAtCell` 直接种植 `this.currentNatureVariant`（保留单格重复点击不再循环切种）。
- 绑定 `#chk-free-build`：更新 `state.prefs.freeBuild` 并刷新工具栏锁状态（关闭时已写入 `unlockedTools` 的工具保持解锁）。
- 老存档加载、导入分享码（`#btn-import-share`）、导入 JSON（`#input-import-json`）后调用 `syncUnlockedTools(this.state, { includeTiles: true })`；预设地图切换（`.preset-card`）与一键生长（`finishGrowThemedTown`）后调用 `syncUnlockedTools(this.state, { includeTiles: false })` 并重新同步旅人位置。

- [ ] **Step 2: Wire guide hint glow rings (max 10 shared-geometry rings) and world progress bubbles**

- `initScene()` 预创建 10 个 `RingGeometry(0.32, 0.44, 24)` 发光圆环挂到 `this.guideHintsGroup`（不加入 `raycastGrid` 目标）；在 `animate()` 中做呼吸缩放/透明度动画并在 12 秒到期后自动隐藏；切换工具、放下工具或对应心愿项完成时立即调用 `clearGuideHints()`。
- `applyToolAtCell` 成功改动后记录 `this._lastBuildCell = { gx, gz }`。
- `syncDiscoveryAndWishes` 对比在岛 `heard` 旅人的清单项上次完成快照：每有项从 `false -> true`，在 `_lastBuildCell` 上方弹出 `showWorldBubble(gx, gz, '✓ 小凪 1/2')`（向上飘 1.6s 淡出）。

- [ ] **Step 3: Wire `TravelerSystem`, `#traveler-pill`, `#modal-traveler`, and album locate**

- `initScene()` 实例化 `this.travelerSys = new TravelerSystem(this.scene, { bubblesEl, arrowsEl, onSelectTraveler: id => this.focusAndOpenTraveler(id) })`。
- `raycastInteractable(e)`：**仅当 `this.isInteractEffective()` 为真时**把 `this.travelerSys.getHitMeshes()` 纳入检测；点中旅人调用 `openTravelerModal(wishId)`。
- `openTravelerModal(wishId)` 渲染圆形头像、姓名、标题、`desc`、可点击「→ 去做」的清单、`rewardText` 与底部按钮（未满「好的，我去准备」，已满「📮 寄出明信片」），并调用 `travelerSys.markHeard(wishId, this.state)` 持久化 `heardWishes`。
- `claimWishById(wishId)`：复用原奖励逻辑（涂装/列车位/明信片弹窗）、调用 `travelerSys.startLeaving(wishId, this.state)`、执行 `syncUnlockedTools(this.state)` 对新解锁工具加 `.just-unlocked` 闪光并 Toast。
- `onStationStop: headPos => { ...; this.travelerSys.notifyStationStop(headPos, this.state); }`。
- `rebuildAffectedRegion` / `rebuildAllTiles` 末尾调用 `this.travelerSys?.relocateIfBlocked(this.state)`。
- `openAlbumModal` 的 `renderWishListContent` 传入 `activeChapter` 与 `onIslandIds`，点击「定位」关闭图鉴并飞往该旅人打开 `#modal-traveler`。
- `animate()` 每帧调用 `this.travelerSys.update(dt, this.elapsedTime, this.camera, this.state, { hideBubbles: this.followCam && this.followCabView })`。

- [ ] **Step 4: Build standalone & syntax check + Node tests**

Run: `node --test tests/*.test.mjs` and `python build_standalone.py` + `node` `vm.Script` check.
Expected: All unit tests PASS, `STANDALONE_SYNTAX_OK` on both standalone HTMLs.

- [ ] **Step 5: Commit**

```bash
git add js/main.js
git commit -m "feat(main): wire traveler wishes, unlock cadence, nature variants, and guide rings"
```

---

### Task 6: 开局小凪引导与重看入口（P4）

**Files:**
- Modify: `js/main.js`（`_buildIntroOpts`, `startOnboarding`, `advanceOnboardingOnBuild`, `finishOnboarding`, `dropTool`, `openTravelerModal`, `bindEvents`）

**Interfaces:**
- Consumes: `this.travelerSys`, `this.focusWishGuide`, `this.startCameraTween`, `#onboarding-toast`, `#btn-onboarding-skip`, `#btn-replay-onboarding`
- Produces: `this.onboarding = { active, step, buildCount, droppedOnce }`，通过 `body.onboarding` 控制界面渐显。

- [ ] **Step 1: Implement `startOnboarding(replayMode)` and step progression in `js/main.js`**

- 在 `_buildIntroOpts().onEnter` 中：若 `!this.state.prefs.onboardingDone && this.state.completedWishes.length === 0 && this.state.totalTrips === 0`，调用 `this.startOnboarding(false)`。
- 启动时：添加 `body.onboarding`，让小凪在首次停站（或 10 秒兜底）到达并镜头平滑推近，显示 `#onboarding-toast`（「小凪坐电车来了，点一下她吧」+ `#btn-onboarding-skip`）。
- 关闭小凪对话框（且引导进行中）时：自动对第一条未完成项调用 `focusWishGuide(...)`。
- 每次 `applyToolAtCell` 成功建造后，按次数在建造格旁依次显示 3 句引导气泡：①「拖动就能铺铁轨」②「试着把铁轨拖进海里，会变成栈桥」③「按 Esc 或再点一次工具就能放下，放下后可以点电车」。
- 满足以下任一即调用 `finishOnboarding()`：小凪变为 `ready`；`buildCount >= 3 && droppedOnce`；点击 `#btn-onboarding-skip`。结束时移除 `body.onboarding`（0.4s 淡入其余 UI），隐藏 `#onboarding-toast`，写入 `this.state.prefs.onboardingDone = true` 并自动保存。
- 绑定 `#btn-replay-onboarding`：关闭设置弹层，重置 `onboardingDone = false` 并调用 `startOnboarding(true)`（若小凪已寄出则直接进入工具操作提示阶段）。

- [ ] **Step 2: Verify build & syntax check**

Run: `python build_standalone.py` + `node` `vm.Script` check.
Expected: `STANDALONE_SYNTAX_OK`.

- [ ] **Step 3: Commit**

```bash
git add js/main.js
git commit -m "feat(onboarding): add in-world Nagi arrival tutorial with skip and replay"
```

---

### Task 7: 桌面冒烟测试同步、全量浏览器 E2E、Windows EXE 构建与最终验证

**Files:**
- Modify: `desktop_app.py:478-538`

- [ ] **Step 1: Update `desktop_app.py` `run_ui_smoke_test`**

- 在点击 `#btn-intro-enter` 后，若 `#btn-onboarding-skip` 可见则点击跳过，确保引导态不遮挡后续测试。
- 保留原有的 `btn-compact-mode`、`btn-compact-expand`、`btn-always-on-top`、`btn-horn`、`btn-follow`、`btn-exit-follow` 断言。
- 在 3D 主版检查中追加断言：
  - 工具栏不存在 `[data-tool="interact"]`
  - `#btn-atmo`、`#btn-settings`、`#traveler-pill` 均存在
  - 点击 `#btn-train-chip` 后 `#train-panel` 不再含 `hidden` 类（再点一次收起）

- [ ] **Step 2: Run unit tests + build standalone HTML + syntax check**

Run: `node --test tests/*.test.mjs` & `python build_standalone.py` & `node` `vm.Script` check.
Expected: All unit tests PASS, `STANDALONE_SYNTAX_OK`.

- [ ] **Step 3: Run Browser E2E via `browser` subagent covering Spec §7 Acceptance Criteria 1–7**

启动临时本地静态服务（结束后务必 `manage_task(kill)`），派发 `browser` 子代理在全新无存档来源上实测并截图验收：
1. 开场 → 小凪到达出现「…」→ 点击弹出 `#modal-traveler` → 关闭后自动拿起铁轨且推荐光圈出现 → 拖一段铁轨 → 跳过引导，其余 UI 淡入。
2. 核对首屏常驻控件：右上角 4 按钮、右下角 1 电车按钮、底部 6 可用 + 4 带 🔒 工具、左上角等级/图鉴/旅人 3 按钮。
3. 验证再点工具、Esc、「✕ 放下」、数字键 1 均能放下工具；放下后点电车或 `#btn-train-chip` 打开 `#train-panel`。
4. 设置中开启「自由建造」→ 10 工具全可用 → 关闭后仍保留已解锁工具；氛围弹层切换黄昏成功。
5. 一键生长「✨ 云端繁华电车镇」→ 在岛旅人冒「！」→ 点击寄出明信片 → 旅人离开、下一位到达；第一章 3 位寄出后灯塔/温泉/神社解锁、第二章 3 位同时在岛。
6. 模拟写入老存档（1 个已完成心愿、无 `unlockedTools`）并刷新：不触发引导、老建筑工具保留、已寄出旅人不再出现。
7. 全程 console / page / WebGL 错误为 `0`。

- [ ] **Step 4: Build Windows EXE and run `--self-test` + `--ui-smoke-test`**

Run: `python build_windows_exe.py`；再用 `Start-Process -Wait -PassThru` 运行 `--self-test` 和 `--ui-smoke-test`。
Expected: `EXIT_SELF=0` (`[SELF-TEST PASS]`), `EXIT_UI=0` (`[UI-SMOKE PASS]`), `LEFTOVER_PROCS=0`, 且 `manage_task(list)` 为空。

- [ ] **Step 5: Commit smoke test update & push (when user approves)**

```bash
git add desktop_app.py
git commit -m "test(desktop): update UI smoke test for simplified HUD and traveler pill"
```
