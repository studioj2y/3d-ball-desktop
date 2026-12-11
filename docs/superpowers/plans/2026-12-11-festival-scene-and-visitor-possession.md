# 场景涌现（夏日祭 & 樱花参道）× 线索库 × 附身游客 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement Phase 1 of the non-numeric interactive depth loop: unlockable layout-driven scene emergence (`summer_festival` reveal wish + `sakura_approach` hidden scene), 3-tier Clue Library with post-finale clue travelers, 4 new watercolor+colored-pencil illustrations, and first-person visitor possession over the full walkable road network.

**Architecture:** Separate pure rule/graph logic (`js/sceneRules.js`, `js/uxHelpers.js`, `js/travelerLogic.js`) from Three.js rendering (`js/meshBuilder.js`, `js/sceneEffects.js`, `js/trainSystem.js`) and UI/camera orchestration (`js/main.js`, `js/sharedUi.js`, `index.html`). All new static meshes fold into `buildStaticWorldBatch`; fireworks and sakura petal streams use pooled `depthWrite: false` / `castShadow: false` particles excluded from the depth/ink pass.

**Tech Stack:** Vanilla ES Modules, Three.js r160, Web Audio API (`js/audioEngine.js`), Node.js built-in test runner (`node --test`), Python 3 (`pack_traveler_art.py`, `build_standalone.py`, `build_windows_exe.py`).

**Spec:** `docs/superpowers/specs/2026-12-11-festival-scene-and-visitor-possession-design.md`

## Global Constraints
- No numeric currencies, scores, ratings, or progress-bar economy mechanics.
- Desktop must hold 60fps; static geometry merges into `buildStaticWorldBatch` (`_MB_STATIC_FLAT_MAT`) without draw-call spikes; villagers stay instanced (cap 24) with `resolveVillagerCollisions`.
- Fireworks, lantern glow halos, and sakura petal streams must have `castShadow = false`, `receiveShadow = false`, `depthWrite = false` so `inkRenderer` depth/AO/outline passes never touch them (same invariant as lighthouse beams).
- Possession disables all build/erase gestures (tap & 1.5s hold) while keeping world interactions active and hiding `#traveler-bubbles` until exit.
- Every new JS module must be registered in topological order inside `build_standalone.py` (`JS_ORDER_3D`).
- All unit tests (`node --test tests\*.test.mjs`) and Windows packaging (`python build_windows_exe.py`) must pass; old saves must migrate cleanly.
- Shell commands on Windows PowerShell 5.1 must use `;` and `$LASTEXITCODE` (never `&&` or `||`), and git commands run in `d:\Pt\Antigravity\Test1\shiooto_diorama`.

## Review Focus
1. **Chapter 2 premature festival trigger:** Building 4 road-adjacent houses before `wish_summer_festival` is heard must NOT activate `summer_festival`; once `heardWishes.has('wish_summer_festival')` is true, that same layout activates immediately (pinned in Task 1).
2. **Legacy save migration:** Deserializing a pre-update save with `finaleShown: true` and no `scenesUnlocked` field must migrate `scenesUnlocked = true`; incomplete legacy saves default to `scenesUnlocked = false`, `discoveredScenes = []`, `heardSceneHints = []` (pinned in Task 1).
3. **Self-discovered hidden scene precedence:** If `discoveredScenes` contains `sakura_approach` while `heardSceneHints` does not, `getClueStage` must return `'realized'` and `TravelerStateMachine` must skip dispatching a clue traveler for `sakura_approach` (pinned in Task 1 & Task 3).
4. **Elevation & Taiko bridge boundary rules:** A level-2 house next to a level-1 road does NOT count toward `summer_festival`; a `|Δlevel| >= 2` cliff does NOT connect road tiles; a level-0 Taiko bridge (`road && level === 0 && !trackMask`) connects level-1 roads and samples arched surface `y > LEVEL_H` (pinned in Task 1 & Task 2).
5. **Crossing gate yield during possession:** When a possessed visitor's next cell is a crossing (`isCrossing: true`) and its gate has `closedAmt > 0.15`, `shouldYieldAtCrossing` must return `true` so the visitor waits until the gate lifts (pinned in Task 2).

---

### Task 1: WorldState Persistence & Scene Rules Engine

**Files:**
- Create: `js/sceneRules.js`
- Modify: `js/worldState.js:80-125`, `js/worldState.js:522-635`
- Modify: `build_standalone.py:37-65`
- Test: `tests/scene-rules.test.mjs` (Create), `tests/data-and-save.test.mjs` (Modify)

**Interfaces:**
- Consumes: `WorldState` (`js/worldState.js`), `DIRS`, `DIR_INFO`, `LEVEL_H` (`js/constants.js`), `isTaikoBridge` (`js/railGraph.js`).
- Produces (`js/sceneRules.js`):
  - `FESTIVAL_MIN_SHOPS = 4`, `SAKURA_APPROACH_MIN_TREES = 4`, `SAKURA_APPROACH_MAX_DEPTH = 4`
  - `isWalkableRoadTile(tile) -> boolean`
  - `getRoadWalkLevel(tile) -> number`
  - `canStepBetweenRoadTiles(tileA, tileB) -> boolean`
  - `sampleRoadSurfaceY(tile, frac = 0.5) -> number`
  - `SCENE_RULES: Array<{ id, title, icon, vagueHint, clearHint, desc, postcardId, detect(state) }>`
  - `isSceneMechanicUnlocked(state, sceneId) -> boolean`
  - `evaluateScenes(state, opts = {}) -> Map<string, Array<SceneInstance>>`
  - `diffActiveScenes(prevMap, nextMap) -> { started: string[], ended: string[], dirtyCells: Array<[number, number]> }`
  - `getClueStage(state, sceneId) -> 'realized' | 'heard' | 'vague'`
  - `buildSceneContext(activeScenes) -> { festivalStalls: Set<string>, festivalRoads: Set<string>, sakuraApproachRoads: Set<string>, sakuraApproachTrees: Set<string> }`
- Produces (`js/worldState.js`): `state.scenesUnlocked: boolean`, `state.discoveredScenes: Set<string>`, `state.heardSceneHints: Set<string>`.

- [ ] **Step 1: Write failing tests for scene rules, lock gating, elevation alignment, and save migration**

Create `tests/scene-rules.test.mjs` covering:
- `test('evaluateScenes locks all scenes before unlock and unlocks summer_festival once wish_summer_festival is heard')`: build 4 level-1 houses next to a 4-tile level-1 road -> `evaluateScenes(st).size === 0`; add `'wish_summer_festival'` to `st.heardWishes` -> `evaluateScenes(st).get('summer_festival').length === 1`; `st.prefs.freeBuild = true` unlocks all rules.
- `test('summer_festival requires 4 same-level houses on connected road, supports crossings/stairs, splits separate streets, and clears on demolish')`:
  - 3 same-level houses -> 0 instances.
  - 3 level-1 houses + 1 level-2 house adjacent to level-1 road -> 0 instances (elevation mismatch).
  - 4 same-level houses bridged across a crossing (`road = true, trackMask = DIR_E | DIR_W`) and a stair (`level 1 -> level 2` with a level-2 house next to the level-2 road) -> 1 instance.
  - Road jump `level 1 -> level 3` (`|Δlevel| = 2`) splits the component -> 0 instances if 2 houses on each side.
  - Two disconnected qualifying streets -> 2 instances; removing 1 house drops back to 1 instance; `diffActiveScenes` reports `ended` and `dirtyCells`.
- `test('sakura_approach requires unlocked state, same-level shrine entry, >=1 stair edge within depth 4, and >=4 adjacent sakura')`:
  - Flat road with shrine + 4 sakura (no stair) -> 0 instances.
  - Shrine on level 2 with level-2 road stepping down to level-1 road + 3 sakura -> 0 instances; adding 4th sakura -> 1 instance (`shrineCell`, `roadCells`, `stairEdges`, `sakuraCells`).
- `test('getClueStage prioritizes realized > heard > vague')`:
  - Neither set -> `'vague'`; only `heardSceneHints` -> `'heard'`; only `discoveredScenes` -> `'realized'`; both -> `'realized'`.
- `test('sampleRoadSurfaceY returns arched deck height > LEVEL_H for Taiko bridges')`:
  - `{ road: true, level: 0, trackMask: 0 }` at `frac = 0.5` returns `> LEVEL_H + 0.05`.

Append a save migration test in `tests/data-and-save.test.mjs`:
- `test('WorldState migrates legacy saves for scenesUnlocked, discoveredScenes, and heardSceneHints')`:
  - Legacy JSON with `finaleShown: true` and no `scenesUnlocked` -> `st.scenesUnlocked === true`, `st.discoveredScenes.size === 0`, `st.heardSceneHints.size === 0`.
  - Legacy JSON with `finaleShown: false` and no `scenesUnlocked` -> `st.scenesUnlocked === false`.
  - Round-trip `serialize()` -> `deserialize()` preserves `scenesUnlocked`, `discoveredScenes`, `heardSceneHints`.

- [ ] **Step 2: Run new tests to verify they fail**

Run: `node --test tests\scene-rules.test.mjs tests\data-and-save.test.mjs`
Expected: FAIL (`Cannot find module '../js/sceneRules.js'` and missing `scenesUnlocked`).

- [ ] **Step 3: Implement `WorldState` fields & migration in `js/worldState.js`**

- In `WorldState` constructor and `resetAllToFresh()`: initialize `this.scenesUnlocked = false`, `this.discoveredScenes = new Set()`, `this.heardSceneHints = new Set()`.
- In `serialize()`: include `scenesUnlocked: Boolean(this.scenesUnlocked)`, `discoveredScenes: [...this.discoveredScenes]`, `heardSceneHints: [...this.heardSceneHints]`.
- In `deserialize(data)`:
  - `this.finaleShown = Boolean(data.finaleShown);`
  - `this.scenesUnlocked = typeof data.scenesUnlocked === 'boolean' ? data.scenesUnlocked : Boolean(this.finaleShown || data.completedWishes?.includes?.('wish_summer_festival'));`
  - `this.discoveredScenes = new Set(Array.isArray(data.discoveredScenes) ? data.discoveredScenes : []);`
  - `this.heardSceneHints = new Set(Array.isArray(data.heardSceneHints) ? data.heardSceneHints : []);`

- [ ] **Step 4: Implement `js/sceneRules.js` and register it in `build_standalone.py`**

- Implement the exported constants and functions matching the Interfaces block above.
- Copy the exact spec copy for `vagueHint`, `clearHint`, `title`, `icon`, `desc`:
  - `summer_festival`: icon `'🏮'`, title `'潮音夏日祭'`, `vagueHint: '某个夏夜，海风里飘来苹果糖与蝉鸣的味道……'`, `clearHint: '沿着石板路把几间町屋小店连成一排，夏日祭的摊位与烟火或许就会苏醒。'`, `postcardId: 'summer_festival'`.
  - `sakura_approach`: icon `'🌸'`, title `'落樱石阶参道'`, `vagueHint: '高处钟声起时，仿佛有一条淡粉色的溪流沿着山坡缓缓淌下……'`, `clearHint: '听说在神社前的石阶小路旁种满樱花，起风时花瓣会顺着台阶一路流淌下来。'`, `postcardId: 'sakura_approach'`.
- In `build_standalone.py`, insert `"js/sceneRules.js",` into `JS_ORDER_3D` right after `"js/railGraph.js",`.

- [ ] **Step 5: Run tests to verify pass**

Run: `node --test tests\scene-rules.test.mjs tests\data-and-save.test.mjs`
Expected: PASS (0 failures).

- [ ] **Step 6: Commit**

Run: `git -C d:\Pt\Antigravity\Test1\shiooto_diorama add js/sceneRules.js js/worldState.js build_standalone.py tests/scene-rules.test.mjs tests/data-and-save.test.mjs; git -C d:\Pt\Antigravity\Test1\shiooto_diorama commit -m "feat(scenes): add scene rules engine and worldState persistence"`

---

### Task 2: Long-Distance Wander Route & Crossing Gate Yield

**Files:**
- Modify: `js/uxHelpers.js:450-560` (and imports at top)
- Test: `tests/wander-route.test.mjs` (Create)

**Interfaces:**
- Consumes (`js/sceneRules.js`): `isWalkableRoadTile`, `canStepBetweenRoadTiles`, `sampleRoadSurfaceY`.
- Produces (`js/uxHelpers.js`):
  - `POSSESSION_PHASES = Object.freeze(['walk', 'waitStation', 'ride', 'alight'])`
  - `createPossessionState(villagerId) -> { villagerId, phase: 'walk', recentPois: string[], route: Array, routeIdx: number, segFrac: number, waitTimer: number, yieldAtCrossing: boolean }`
  - `collectWanderPois(state, activeScenes) -> Array<{ key: string, x: number, z: number, kind: 'stall'|'sakura_approach'|'shrine'|'lighthouse'|'onsen'|'coast'|'station', lookX: number, lookZ: number }>`
  - `buildWanderRoute(state, startX, startZ, opts = {}) -> { path: Array<{ x, z, wx, wz, y, isTaiko, isCrossing }>, poi: object | null, key: string | null }` (`opts`: `{ activeScenes, recentPois = [], rng = Math.random }`)
  - `shouldYieldAtCrossing(nextCell, crossings, threshold = 0.15) -> boolean`

- [ ] **Step 1: Write failing tests in `tests/wander-route.test.mjs`**

Tests to include:
- `test('buildWanderRoute traverses crossings, stairs, and level-0 Taiko bridges with valid deck Y')`: road network bridging two level-1 islands via a level-0 Taiko bridge (`road = true, level = 0, trackMask = 0`), crossing (`road = true, trackMask = 10`), and stairs (`level 1 -> 2`) to a shrine -> route reaches shrine POI, contains the Taiko cell with `isTaiko === true && y > LEVEL_H`, and contains the crossing cell with `isCrossing === true`.
- `test('buildWanderRoute refuses |Δlevel| >= 2 sheer cliffs')`: level-1 road adjacent to level-3 road with shrine -> route stays on level-1 component and does not step onto level 3.
- `test('buildWanderRoute excludes recentPois (last 3) before repeating')`: 4 reachable POIs along a road, passing 3 in `recentPois` picks the 4th.
- `test('buildWanderRoute includes station and festival stall POIs and degrades safely when isolated')`: stall + station detected in `collectWanderPois`; isolated non-road start tile returns `{ path: [], poi: null, key: null }`.
- `test('shouldYieldAtCrossing returns true when crossing gate closedAmt > 0.15 and false once lifted')`:
  - `{ x: 5, z: 6, isCrossing: true }` with `[{ gx: 5, gz: 6, closedAmt: 0.4 }]` -> `true`.
  - `{ x: 5, z: 6, isCrossing: true }` with `[{ gx: 5, gz: 6, closedAmt: 0.1 }]` -> `false`.
  - `{ x: 5, z: 6, isCrossing: false }` -> `false`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests\wander-route.test.mjs`
Expected: FAIL (`buildWanderRoute` / `shouldYieldAtCrossing` not exported).

- [ ] **Step 3: Implement `POSSESSION_PHASES`, `createPossessionState`, `collectWanderPois`, `buildWanderRoute`, `shouldYieldAtCrossing` in `js/uxHelpers.js`**

- Import `isWalkableRoadTile`, `canStepBetweenRoadTiles`, `sampleRoadSurfaceY` from `./sceneRules.js`.
- `buildWanderRoute` runs BFS from `(startX, startZ)` over `canStepBetweenRoadTiles` (recording parent map & distance), gathers reachable POIs from `collectWanderPois(state, opts.activeScenes)`, filters out `opts.recentPois` (falling back to all reachable POIs if all were recently visited, or farthest reachable road cell if zero POIs exist), and reconstructs the cell array with `{ x, z, wx, wz, y: sampleRoadSurfaceY(tile, 0.5), isTaiko: tile.level === 0, isCrossing: tile.trackMask > 0 }`.
- Note: keep existing `buildVillagerWalkPath` untouched so ordinary villagers and existing tests stay unaffected.

- [ ] **Step 4: Run tests to verify pass**

Run: `node --test tests\wander-route.test.mjs tests\phase1-visuals.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

Run: `git -C d:\Pt\Antigravity\Test1\shiooto_diorama add js/uxHelpers.js tests/wander-route.test.mjs; git -C d:\Pt\Antigravity\Test1\shiooto_diorama commit -m "feat(possession): add long-distance wander route BFS and crossing yield"`

---

### Task 3: Reveal Wish (`wish_summer_festival`), Clue Traveler Logic & 4 New Watercolor Illustrations

**Files:**
- Create: `assets/traveler_art/wish_summer_festival_3d_avatar.jpg`, `assets/traveler_art/wish_summer_festival_3d_scene.jpg`, `assets/traveler_art/scene_summer_festival_3d.jpg`, `assets/traveler_art/scene_sakura_approach_3d.jpg`
- Modify: `pack_traveler_art.py`, `js/travelerArtData.js` (generated)
- Modify: `js/constants.js:305-326`
- Modify: `js/guidance.js:275-330`
- Modify: `js/discoveryAndWishes.js:25-165`, `js/discoveryAndWishes.js:330-385`
- Modify: `js/travelerLogic.js:100-130`, `js/travelerLogic.js:425-590`
- Modify: `js/travelerArt.js:65-95`
- Test: `tests/traveler-system.test.mjs`, `tests/guidance.test.mjs`, `tests/phase1-visuals.test.mjs`, `tests/data-and-save.test.mjs`

**Interfaces:**
- Consumes (`js/sceneRules.js`): `SCENE_RULES`, `evaluateScenes`.
- Produces:
  - `WISHES` (length 10, `wish_summer_festival` at index 8 right before `wish_grand_town`).
  - `TRAVELER_VISUALS.wish_summer_festival`, `TRAVELER_BUBBLE_ICONS.wish_summer_festival = '🎆'`, `TRAVELER_CARD_META.wish_summer_festival`.
  - `SCENE_ART_DATA` (`js/travelerArtData.js`) & `getScenePostcardUrl(sceneId) -> string` (`js/travelerArt.js`).
  - `TravelerStateMachine`:
    - `syncClueTravelers(state, dt, opts = {})` (`opts.delaySec` defaults to `150`, skips scenes already in `heardSceneHints` or `discoveredScenes`, only spawns when `state.finaleShown === true` and no active clue traveler is already on island).
    - `getActiveClueEntry() -> entry | null` (`entry.kind === 'clue'`, `entry.sceneId`, `entry.hintLine`, `entry.title`).
    - `dismissClueTraveler(sceneId, state)` (adds `sceneId` to `state.heardSceneHints` and transitions entry to `'leaving'`).

- [ ] **Step 1: Generate the 4 pale-watercolor + colored-pencil illustrations and pack them**

- Invoke `image-generator` to create 4 illustrations matching the existing high-value, low-saturation pale watercolor + loose colored-pencil + wet-brush wash aesthetic (refer to existing `assets/traveler_art/wish_dual_loop_3d_avatar.jpg` and `wish_loop_bridge_3d_scene.jpg` for style consistency):
  1. `wish_summer_festival_3d_avatar.jpg` — portrait of 烟火师阿夏 (young cheerful Japanese festival pyrotechnician in indigo yukata/happi with warm lantern glow & subtle firework spark motif, pale watercolor + loose colored pencil, airy white margins).
  2. `wish_summer_festival_3d_scene.jpg` — wish postcard of a coastal miniature shopping street transforming at dusk into a warm lantern-lit summer festival as a vintage green tram passes by.
  3. `scene_summer_festival_3d.jpg` — Clue Library scene postcard of 潮音夏日祭 at night: glowing red-and-white festival stalls, yukata visitors, reflections on sea water, soft watercolor fireworks blooming over the bay.
  4. `scene_sakura_approach_3d.jpg` — Clue Library scene postcard of 落樱石阶参道: stone steps climbing up to a hillside vermilion shrine torii framed by blooming cherry trees, paper lanterns, and a river of pale pink petals drifting down the stairs.
- Copy outputs into `d:\Pt\Antigravity\Test1\shiooto_diorama\assets\traveler_art\`.
- Update `pack_traveler_art.py`:
  - Add `"wish_summer_festival"` to `WISH_IDS` (fallback `ss` encoding to the `3d` source when `*_ss_*.jpg` is absent).
  - Add `SCENE_IDS = ["summer_festival", "sakura_approach"]` packed as `SCENE_ART_DATA` (`3d_scene` 688×388 WebP data URLs) exported in `js/travelerArtData.js`.
- Run: `python d:\Pt\Antigravity\Test1\shiooto_diorama\pack_traveler_art.py`
  Expected: prints updated `js/travelerArtData.js` path & size, exit code 0.

- [ ] **Step 2: Write failing tests for 10th wish ordering, reveal checklist, and clue-traveler lifecycle**

Update/add tests in:
- `tests/guidance.test.mjs`:
  - `test('Chapter 3 gates wish_summer_festival after dual_loop & four_flora, and gates wish_grand_town strictly last')`:
    - Completing Ch1 & Ch2 -> `dueWishIds` has `['wish_dual_loop', 'wish_four_flora']`.
    - Completing `wish_dual_loop` & `wish_four_flora` -> `dueWishIds` is `['wish_summer_festival']`.
    - Completing `wish_summer_festival` -> `dueWishIds` is `['wish_grand_town']` with `isFinaleDue: true`.
- `tests/traveler-system.test.mjs`:
  - Update `TRAVELER_VISUALS` count assertion from `9` to `10` and verify `wish_summer_festival` exists.
  - `test('clue traveler spawns after finaleShown for unheard & unrealized scenes, skips already realized scenes, and leaves on dismiss')`:
    - Before `finaleShown`: `syncClueTravelers(st, 200, { delaySec: 120 })` spawns nothing.
    - Set `st.finaleShown = true`, `st.discoveredScenes.add('summer_festival')`: after `dt = 130`, `getActiveClueEntry()` returns `{ kind: 'clue', sceneId: 'sakura_approach', ... }`.
    - Calling `dismissClueTraveler('sakura_approach', st)` adds `'sakura_approach'` to `st.heardSceneHints` and moves entry phase to `'leaving'`.
    - New machine where `st.discoveredScenes.add('sakura_approach')` (self-discovered before hearing clue) -> `syncClueTravelers(st, 200, { delaySec: 10 })` spawns nothing!
- `tests/phase1-visuals.test.mjs`: update adult traveler count assertion `9 -> 10` if applicable (verify whether `wish_grand_town` is the cat; `wish_summer_festival` adds 1 human adult -> check line 119 carefully and update to exact expected count).
- `tests/data-and-save.test.mjs`: add `test('wish_summer_festival checks festival layout + dusk/night photo')` asserting `checkWishCondition('wish_summer_festival', metrics)` false without night/sunset photo and true with festival layout + `hasFestivalNightPhoto`.

- [ ] **Step 3: Run tests to verify they fail**

Run: `node --test tests\guidance.test.mjs tests\traveler-system.test.mjs tests\data-and-save.test.mjs tests\phase1-visuals.test.mjs`
Expected: FAIL on the new 10th-wish and clue-traveler assertions.

- [ ] **Step 4: Implement `wish_summer_festival`, Chapter 3 order, checklist, `getScenePostcardUrl`, and clue-traveler state machine**

- `js/constants.js`: insert `wish_summer_festival` (烟火师阿夏, 🎆, Chapter 3, 3-page greeting/guideTip/outroReflection, `rewardText: '解锁「场景涌现」与「线索库」'`) right before `wish_grand_town`. Update `wish_grand_town` copy from "前八位/九位" to "前九位/十位".
- `js/guidance.js`: in `getActiveChapterAndDueWishes`, inside `minChapter === 3`:
  1. `early = inChapter.filter(w => w.id !== 'wish_summer_festival' && w.id !== 'wish_grand_town')` -> if `early.length > 0`, return `{ chapter: 3, dueWishIds: early.map(w => w.id) }`.
  2. If `inChapter.some(w => w.id === 'wish_summer_festival')`, return `{ chapter: 3, dueWishIds: ['wish_summer_festival'] }`.
  3. Otherwise return `{ chapter: 3, dueWishIds: ['wish_grand_town'], isFinaleDue: true }`.
  Add hint-cell logic for `wish_summer_festival` (highlights road-adjacent empty land near existing houses/roads).
- `js/discoveryAndWishes.js`: import `evaluateScenes` from `./sceneRules.js`; compute `hasSummerFestival = (evaluateScenes(state, { ignoreLock: true }).get('summer_festival')?.length || 0) > 0` and `hasFestivalNightPhoto = moods.has('festival_night_photo') || moods.has('time_night') || moods.has('time_sunset')` (specifically: require `moods.has('festival_night_photo')` set when taking a photo while a summer festival is active in sunset/night, plus keep unit test clean). Add `wish_summer_festival` case to `getWishChecklist`.
- `js/travelerLogic.js`: add `wish_summer_festival` to `TRAVELER_VISUALS` & `TRAVELER_BUBBLE_ICONS`; add `CLUE_TRAVELER_VISUAL` (wandering storyteller appearance); add `syncClueTravelers`, `getActiveClueEntry`, `dismissClueTraveler` to `TravelerStateMachine` reusing `_spawnEntry` / `_beginLeavingEntry` / `step`.
- `js/travelerArt.js`: add `TRAVELER_CARD_META.wish_summer_festival` and export `getScenePostcardUrl(sceneId)` reading `SCENE_ART_DATA[sceneId]?.['3d'] || ''`.

- [ ] **Step 5: Run tests to verify pass**

Run: `node --test tests\*.test.mjs`
Expected: ALL tests PASS.

- [ ] **Step 6: Commit**

Run: `git -C d:\Pt\Antigravity\Test1\shiooto_diorama add assets/traveler_art pack_traveler_art.py js/travelerArtData.js js/travelerArt.js js/constants.js js/guidance.js js/discoveryAndWishes.js js/travelerLogic.js tests; git -C d:\Pt\Antigravity\Test1\shiooto_diorama commit -m "feat(travelers,art): add summer festival reveal wish, clue traveler logic, and watercolor artwork"`

---

### Task 4: Scene 3D Visuals, Yukata Villagers, Pooled Fireworks & Petal Streams

**Files:**
- Create: `js/sceneEffects.js`
- Modify: `js/meshBuilder.js:1532-1600`, `js/meshBuilder.js:2460-2565`, `js/meshBuilder.js:2911-3040`
- Modify: `js/audioEngine.js:670-715`
- Modify: `js/trainSystem.js:478-515`, `js/trainSystem.js:1441-1620`, `js/trainSystem.js:1790-1965`
- Modify: `build_standalone.py:55-75`
- Test: `tests/scene-effects.test.mjs` (Create)

**Interfaces:**
- Consumes (`js/sceneRules.js`): `buildSceneContext`, `sampleRoadSurfaceY`.
- Produces (`js/meshBuilder.js`):
  - `buildTileGroup(state, gx, gz, assets, dynamicRefs, opts)` accepts `opts.sceneContext`.
  - Adds `userData = { interactType: 'festival_stall', gx, gz }` on stall facades and `userData = { interactType: 'sakura_approach', gx, gz }` on approach lanterns.
- Produces (`js/sceneEffects.js`):
  - `computeFireworkInterval(timeMode, rng) -> number | null` (pure: `day -> null`, `sunset -> 8..12`, `night -> 2..4`)
  - `findNearestSeaWorldPos(state, roadCells) -> { wx, wz }` (pure)
  - `class SceneEffectsSystem`: `constructor(scene)`, `update(dt, timeMode, activeScenes, state, audio)`, `launchManualFirework(wx, wz, timeMode, audio, nowSec) -> boolean` (1.5s cooldown; allowed in `'sunset'` & `'night'`), `burstApproachPetals(wx, wy, wz)`, `dispose()`.
- Produces (`js/audioEngine.js`): `playFirework(scale = 1.0)`.
- Produces (`js/trainSystem.js`):
  - `rebuildCritters(state, sceneContext = null)`
  - `summonNearestFestivalVillagerToStall(gx, gz, state) -> boolean`
  - `getVillagerHitMeshes() -> THREE.InstancedMesh[]`
  - `resolveVillagerFromHit(hit) -> VillagerDesc | null`

- [ ] **Step 1: Write failing tests in `tests/scene-effects.test.mjs`**

Tests to include:
- `test('computeFireworkInterval returns null in day, 8..12s in sunset, 2..4s in night')`
- `test('findNearestSeaWorldPos picks closest level-0 water tile to festival road cells')`
- `test('manual firework launch respects 1.5s cooldown and blocks daytime launches')` (test a pure `canLaunchManualFirework(timeMode, lastLaunchSec, nowSec, cooldownSec = 1.5)` helper exported from `js/sceneEffects.js`).

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests\scene-effects.test.mjs`
Expected: FAIL (`Cannot find module '../js/sceneEffects.js'`).

- [ ] **Step 3: Implement `js/sceneEffects.js`, `audioEngine.playFirework`, and register in `build_standalone.py`**

- In `js/sceneEffects.js`:
  - Export `computeFireworkInterval`, `findNearestSeaWorldPos`, `canLaunchManualFirework`, and `SceneEffectsSystem`.
  - Firework pool: pre-allocated `BufferGeometry` (`Points`, max 260 particles) with soft radial glow `CanvasTexture`, `AdditiveBlending`, `depthWrite: false`, `transparent: true`, `castShadow = false`, `receiveShadow = false`. Palette: warm gold `#ffe082`, sakura pink `#ff9eb8`, mint `#8ce8d0`, sky `#8ec5ff`. Zero per-frame heap allocations.
  - Sakura petal stream pool: pre-allocated `InstancedMesh` or `Points` (max 120 petals, `depthWrite: false`, `castShadow = false`, `receiveShadow = false`) drifting downhill along `sakura_approach` `stairEdges` with gentle sinusoidal sway.
- In `js/audioEngine.js`: add `playFirework(scale = 1.0)` synthesizing a muted low sine thump (`110Hz -> 48Hz`) followed ~220ms later by filtered noise crackle at low gain (`<= 0.18 * sfxVol`).
- Add `"js/sceneEffects.js",` to `JS_ORDER_3D` in `build_standalone.py` right after `"js/atmosphere.js",`.

- [ ] **Step 4: Implement festival stalls, lanterns, approach lanterns (`js/meshBuilder.js`) & yukata villagers / stall summoning (`js/trainSystem.js`)**

- `js/meshBuilder.js`:
  - In `buildHouseMesh`: if `opts.sceneContext?.festivalStalls?.has(`${gx},${gz}`)`, find the adjacent same-level road direction and build a compact wooden stall counter + red-and-white striped canopy/noren + hashed stall item (0: goldfish tray, 1: candy apples, 2: fox masks, 3: shaved ice banner) facing that road, tagging meshes with `userData = { interactType: 'festival_stall', gx, gz }`. Keep the original house body intact.
  - In `buildRoadPart`:
    - If `opts.sceneContext?.festivalRoads?.has(`${gx},${gz}`)`, add road-edge slim wooden poles (on alternating parity `(gx + gz) % 2 === 0`) + overhead dark cord + 2 warm red paper lanterns using `assets.mats.lanternWarm` (already wired to `setNightGlow`).
    - If `opts.sceneContext?.sakuraApproachRoads?.has(`${gx},${gz}`)`, add paired Japanese stone/paper approach lanterns (`assets.mats.lampWarm`) along road edges with `userData = { interactType: 'sakura_approach', gx, gz }`.
- `js/trainSystem.js`:
  - Append 3 yukata themes (2 adult yukatas + 1 child yukata with distinct obi belt colors) to `_TS_VILLAGER_THEMES` and expand `_TR_VILLAGER_GEO_CACHE`.
  - In `rebuildCritters(state, sceneContext)`: assign yukata `archIdx` when a villager's spawn cell is in `sceneContext?.festivalRoads`; flag `v.inFestival` / `v.inSakuraApproach` so festival villagers bias stops toward stalls and sakura-approach villagers pause more often to photo/admire.
  - Store `inst.userData._villagerBucket = bucket` on each `InstancedMesh` in `this.villagerArchInsts`, and implement `getVillagerHitMeshes()` & `resolveVillagerFromHit(hit)`.
  - Implement `summonNearestFestivalVillagerToStall(gx, gz, state)` to redirect the closest festival villager's short-term target to the road cell facing `(gx, gz)` and trigger a brief happy emote + buy animation (`action = 'emote'`, festive emoji `'🍡'|'🏮'|'🍧'`).

- [ ] **Step 5: Run tests to verify pass**

Run: `node --test tests\*.test.mjs`
Expected: ALL tests PASS.

- [ ] **Step 6: Commit**

Run: `git -C d:\Pt\Antigravity\Test1\shiooto_diorama add js/sceneEffects.js js/meshBuilder.js js/audioEngine.js js/trainSystem.js build_standalone.py tests/scene-effects.test.mjs; git -C d:\Pt\Antigravity\Test1\shiooto_diorama commit -m "feat(scenes): add festival stalls, lanterns, yukata villagers, fireworks, and sakura petal stream"`

---

### Task 5: First-Person Visitor Possession Mode

**Files:**
- Modify: `js/trainSystem.js:1760-1970`
- Modify: `js/main.js` (possession controller, input routing, camera update, DoF, postcard capture)
- Modify: `index.html:60-90` (possession top banner + floating confirm bubble)
- Modify: `style.css` (styles for `#possess-banner`, `#villager-possess-bubble`, dimmed build toolbar)
- Test: `tests/possession-controls.test.mjs` (Create)

**Interfaces:**
- Consumes (`js/uxHelpers.js`): `POSSESSION_PHASES`, `createPossessionState`, `buildWanderRoute`, `shouldYieldAtCrossing`.
- Consumes (`js/sceneRules.js`): `sampleRoadSurfaceY`.
- Produces (`js/trainSystem.js`):
  - `setPossessedVillager(villager, state, activeScenes) -> boolean`
  - `clearPossessedVillager()`
  - `getPossessedPose() -> { eyeX, eyeY, eyeZ, yaw, action, isChild, phase } | null`
- Produces (`js/main.js`):
  - `enterPossessionMode(villager)`, `exitPossessionMode(reasonToast = null)`, `switchPossessedVillager()`, `showVillagerPossessBubble(villager)`.

- [ ] **Step 1: Write failing tests in `tests/possession-controls.test.mjs`**

Create pure helper functions in `js/uxHelpers.js` (or exported from a tiny helper) and test them:
- `clampPossessLookOffsets(yaw, pitch)` -> clamps yaw to `[-2.0, 2.0]` rad (~±115°) and pitch to `[-0.44, 0.78]` rad (~-25°..+45°).
- `stepPossessLookReturn(yaw, pitch, idleSec, dt)` -> holds offsets while `idleSec < 2.0`, exponentially eases toward `0` when `idleSec >= 2.0`.
- `clampPossessFov(fov)` -> clamps to `[35, 70]`.
- `pickNextPossessionVillager(villagers, current)` -> picks nearest other villager by 2D distance; returns `null` if `< 2` villagers.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests\possession-controls.test.mjs`
Expected: FAIL (helpers not exported).

- [ ] **Step 3: Implement possession helpers in `js/uxHelpers.js` and possessed stepping in `js/trainSystem.js`**

- Add `clampPossessLookOffsets`, `stepPossessLookReturn`, `clampPossessFov`, `pickNextPossessionVillager` to `js/uxHelpers.js`.
- In `js/trainSystem.js`:
  - Track `this.possessedVillager = null` and `this.possessState = null` (with `phase: 'walk'`; leave explicit switch-case stubs for `'waitStation' | 'ride' | 'alight'`).
  - In `update()`: when `v === this.possessedVillager`:
    - If `possessState.route` is empty or finished, build next route with `buildWanderRoute(state, curX, curZ, { activeScenes, recentPois })`, push chosen POI key (cap 3).
    - Before advancing onto `nextCell`, check `shouldYieldAtCrossing(nextCell, dynamicRefs.crossings, 0.15)` -> if `true`, pause forward motion (`yieldAtCrossing = true`) and face the crossing until cleared.
    - Interpolate `py` using `sampleRoadSurfaceY` when stepping across a Taiko bridge cell so eye height rises smoothly over the arch.
    - At route destination, linger briefly (`action = 'photo' | 'drink' | 'emote'`), then request next route.
    - Keep `v` in `resolveVillagerCollisions`, then hide `v`'s body & shadow & prop instances (scale `0,0,0`) so the camera never clips inside the villager's head.
    - Cache `this._possessedPose = { eyeX: v.px, eyeY: v.py + 0.195 * v.scaleY + hop * 0.35, eyeZ: v.pz, yaw: v.curYaw, action: v.action, isChild: v.isChild, phase: this.possessState.phase }`.

- [ ] **Step 4: Wire possession UI, camera, look-around, photo prompt, and input locks in `index.html`, `style.css`, and `js/main.js`**

- `index.html` & `style.css`:
  - Add `#possess-banner` (matching `#roam-banner` visual language): `<span id="possess-banner-text">🚶 正在跟随 · 一位游客</span>`, `<button id="btn-possess-photo">📷 拍照</button>`, `<button id="btn-possess-switch">🔁 换一个人</button>`, `<button id="btn-possess-exit">✕ 退出</button>`.
  - Add `#villager-possess-bubble` floating pill (`<button id="btn-possess-confirm">👀 跟着 TA 逛逛</button>`) positioned via 3D->2D projection.
  - Add `.possessing-mode` body class that dims/disables build & erase tool buttons in the bottom dock and highlights `#btn-possess-photo` when `.photo-prompt` is active.
- `js/main.js`:
  - `isInteractEffective()` returns `true` when `Boolean(this.possessedVillager)` (keeps stalls, fireworks, sakura, cats, trains clickable while disabling build/erase and 1.5s hold-demolish).
  - In `raycastInteractable(e)`: include `this.trainSys.getVillagerHitMeshes()` (when not already possessing); hitting a villager calls `showVillagerPossessBubble(villager)` instead of immediately jumping.
  - `enterPossessionMode(villager)`: exits `followCam` / `roamMode`, saves camera pos/target/near/fov, sets `camera.near = 0.04`, `camera.fov = 50`, disables `OrbitControls`, hides `#traveler-bubbles`, shows `#possess-banner`, adds `body.possessing-mode`.
  - `exitPossessionMode(toastMsg)`: clears possessed villager, restores `camera.near`, `camera.fov`, `OrbitControls`, `#traveler-bubbles`, hides `#possess-banner`, removes `body.possessing-mode`, tweens camera back to saved overview pose.
  - If `rebuildCritters` is called while possessing, call `exitPossessionMode('布局变化，已回到俯瞰视角')` before rebuilding.
  - Look-around input during possession: single-finger drag or right-mouse drag updates `lookYaw`/`lookPitch` via `clampPossessLookOffsets`; wheel & two-finger pinch adjust `camera.fov` via `clampPossessFov`; Space pan ignored; Esc calls `exitPossessionMode()`.
  - Camera update in `animate()`: place camera at `pose.eyeX/Y/Z`, look along `pose.yaw + lookYaw` and `lookPitch` (calling `stepPossessLookReturn` after 2s idle); pass `isMacro: this.followCam || this.roamMode || Boolean(this.possessedVillager)` into `computeMiniatureDofParams`.
  - Banner photo prompt: when `pose.action === 'photo'`, update `#possess-banner-text` to `'📷 TA 在拍照，你也来一张？'` and toggle `.photo-prompt` on `#btn-possess-photo` (never auto-open `#modal-postcard`). Clicking `#btn-possess-photo` hides `#possess-banner` during snapshot capture and calls `openPostcardPreview()`.

- [ ] **Step 5: Run tests to verify pass**

Run: `node --test tests\*.test.mjs`
Expected: ALL tests PASS.

- [ ] **Step 6: Commit**

Run: `git -C d:\Pt\Antigravity\Test1\shiooto_diorama add js/uxHelpers.js js/trainSystem.js js/main.js index.html style.css tests/possession-controls.test.mjs; git -C d:\Pt\Antigravity\Test1\shiooto_diorama commit -m "feat(possession): add first-person visitor possession mode with look-around and photo prompt"`

---

### Task 6: Clue Library UI, Scene Lifecycle Integration, Clue Traveler Modal & Finale Copy

**Files:**
- Modify: `js/main.js` (scene evaluation lifecycle, `wish_summer_festival` unlock, clue traveler modal & rendering, stall/firework/approach clicks, `#tab-card-count`)
- Modify: `js/sharedUi.js` (Clue Library renderer + scene postcard preview modal)
- Modify: `js/travelerSystem.js` (render clue-traveler entry & bubble)
- Modify: `index.html` (`#tab-clues` tab button & pane, `#modal-finale` copy, scene postcard viewer reuse)
- Modify: `style.css` (Clue Library 3-stage card styles: vague / heard / realized)

**Interfaces:**
- Consumes: `evaluateScenes`, `diffActiveScenes`, `buildSceneContext`, `getClueStage`, `SCENE_RULES` (`js/sceneRules.js`), `SceneEffectsSystem` (`js/sceneEffects.js`), `getScenePostcardUrl` (`js/travelerArt.js`), `syncClueTravelers` / `dismissClueTraveler` (`js/travelerLogic.js`).
- Produces: Complete playable loop from Chapter 3 reveal wish -> Summer Festival -> Post-finale clue traveler -> Clue Library -> Sakura Approach -> Scene Postcard viewing.

- [ ] **Step 1: Wire scene evaluation lifecycle and local rebuilds in `js/main.js`**

- Initialize `this.activeScenes = new Map()`, `this.sceneContext = buildSceneContext(this.activeScenes)`, and `this.sceneEffects = new SceneEffectsSystem(this.scene)`.
- Add `refreshActiveScenes(silent = false)`:
  - Computes `nextMap = evaluateScenes(this.state)` and `diff = diffActiveScenes(this.activeScenes, nextMap)`.
  - Updates `this.activeScenes = nextMap` and `this.sceneContext = buildSceneContext(nextMap)`.
  - For each newly `started` id: if `!silent`, show toast (`summer_festival` -> `'🏮 夏日祭开始了'`, `sakura_approach` -> `'🌸 落樱参道悄然盛开'`); if not yet in `this.state.discoveredScenes`, add it, play `this.audio.playDiscoveryChime()`, and `scheduleAutoSave()`.
  - For each `ended` id: if `!silent`, show toast (`summer_festival` -> `'🏮 祭典散场了'`, `sakura_approach` -> `'🌸 樱花参道归于宁静'`).
  - If `diff.dirtyCells.length > 0`, rebuild those cells via `rebuildAffectedRegion(diff.dirtyCells)` passing `this.sceneContext` into `buildTileGroup`, and call `this.trainSys.rebuildCritters(this.state, this.sceneContext)`.
- Call `refreshActiveScenes` after world edits, preset loads, undo/redo, hearing `wish_summer_festival`, completing `wish_summer_festival` (which sets `this.state.scenesUnlocked = true` and adds `'summer_festival'` to `discoveredScenes`), and toggling `freeBuild`.
- When capturing a postcard snapshot while `this.activeScenes.get('summer_festival')?.length > 0` and `(tMode === 'sunset' || tMode === 'night')`, add `'festival_night_photo'` to `this.state.capturedMoods`.
- Update `animate()` to call `this.sceneEffects.update(dt, this.atmosphere.timeMode, this.activeScenes, this.state, this.audio)` and `this.travelerSys?.updateClueTravelers?.(this.state, dt)`.

- [ ] **Step 2: Wire world interactions for stalls, approach petals, and manual fireworks in `js/main.js`**

- In `handleToyInteraction(ud, point)`:
  - `'festival_stall'`: call `this.trainSys.summonNearestFestivalVillagerToStall(ud.gx, ud.gz, this.state)` + `this.audio.playBuildPop('build')` + toast `'🏮 摊位飘香，游客凑过来逛啦！'`.
  - `'sakura_approach'`: call `this.sceneEffects.burstApproachPetals(point.x, point.y + 0.3, point.z)` + `this.audio.playBuildPop('build')`.
- In `onPointerUp(e)` interact branch: when no interactable mesh is hit (or sea tile is clicked) and `this.activeScenes.get('summer_festival')?.length > 0` and `timeMode` is `'sunset'` or `'night'`, compute ray intersection with sea/sky plane and call `this.sceneEffects.launchManualFirework(wx, wz, timeMode, this.audio, performance.now() / 1000)`.

- [ ] **Step 3: Wire clue-traveler rendering (`js/travelerSystem.js`) and single-page dialogue (`js/main.js`)**

- In `js/travelerSystem.js`: render active clue traveler entry from `this.logic.getActiveClueEntry()` using the existing human mesh + bubble DOM pipeline (badge icon `'💬'`, click opens clue modal).
- In `js/main.js`: clicking a clue traveler opens `#modal-traveler` in single-page clue mode (shows traveler avatar/title + `clearHint` dialogue, hides pagination & checklist, button「记下了」closes modal, calls `this.travelerSys.dismissClueTraveler(sceneId, this.state)`, saves state, and toasts `'🔮 新线索已记入「线索库」'`).

- [ ] **Step 4: Add Clue Library tab (`#tab-clues`), scene postcard modal, dynamic card count & finale copy**

- `index.html`:
  - Add `<button class="tab-btn" data-tab="clues">🔮 线索库 <span id="tab-clue-count"></span></button>` and `<div id="tab-clues" class="modal-body grid-cards hidden"></div>` inside `#modal-album`.
  - Update `#modal-finale` paragraph to include: 「听说这座小镇里还藏着别样的光景，今后不妨多留意路过旅人的闲谈，或翻翻图鉴里的「线索库」吧。」
- `js/main.js`:
  - Add `'clues'` to `switchAlbumTab` tab ID list; update `#tab-card-count` to use `${unlockedCardCount}/${WISHES.length}+${this.state.postcards.length}`.
  - In `openAlbumModal`: render `#tab-clues` via `renderClueLibrary(el, { state, rules: SCENE_RULES, onOpenScenePostcard })`. If `!state.scenesUnlocked && !state.prefs?.freeBuild`, show locked state message「完成第三章特别心愿解锁线索库」.
- `js/sharedUi.js` & `style.css`:
  - Export `renderClueLibrary` rendering 3 distinct visual cards per `getClueStage`:
    - `'vague'`: dark silhouette badge + `rule.vagueHint` + label `传闻`
    - `'heard'`: warm dusk-tinted card + `rule.clearHint` + label `已听闻线索`
    - `'realized'`: full lit card with `rule.icon`, `rule.title`, `rule.desc`, thumbnail of `getScenePostcardUrl(rule.postcardId)`, and click handler to view/download the high-res scene postcard (reusing `#modal-traveler-card` or a clean scene-card viewer mode).

- [ ] **Step 5: Run all unit tests**

Run: `node --test tests\*.test.mjs`
Expected: ALL tests PASS.

- [ ] **Step 6: Commit**

Run: `git -C d:\Pt\Antigravity\Test1\shiooto_diorama add js/main.js js/sharedUi.js js/travelerSystem.js index.html style.css; git -C d:\Pt\Antigravity\Test1\shiooto_diorama commit -m "feat(ui,scenes): integrate scene lifecycle, clue library, clue travelers, and scene interactions"`

---

### Task 7: Full Verification, Live Browser E2E & Windows Packaging

**Files:**
- Verify only (fix any defects found before finishing): all modified files, `diorama_3d_standalone.html`, `dist\潮音电车箱.exe`.

- [ ] **Step 1: Run full unit test suite**

Run: `node --test tests\*.test.mjs`
Expected: 100% PASS, 0 failures.

- [ ] **Step 2: Build standalone HTML & Windows executable and syntax-check bundle**

Run: `python d:\Pt\Antigravity\Test1\shiooto_diorama\build_windows_exe.py`
Expected: exits 0, produces `diorama_3d_standalone.html` (passes inline JS parse check) and `dist\潮音电车箱.exe`.

- [ ] **Step 3: Live browser E2E verification**

- Start a temporary local HTTP server (`python -m http.server 8765 -d d:\Pt\Antigravity\Test1\shiooto_diorama` as background task).
- Invoke `browser` subagent (`Model: "flash"`) against `http://127.0.0.1:8765/index.html` at `1280x720` to verify:
  1. Zero console errors, page errors, WebGL errors, or failed network requests.
  2. Pre-unlock lock: building 4 road-adjacent houses before unlock does NOT trigger festival; activating `wish_summer_festival` (or `freeBuild`) immediately transforms stalls, lanterns, and yukata villagers.
  3. Switching to sunset/night shows glowing lanterns and fireworks; clicking a stall summons a villager; clicking night sea launches a manual firework.
  4. Clicking a villager opens «跟着 TA 逛逛» bubble -> entering possession mode hides `#traveler-bubbles`, dims build toolbar, disables tap/hold build, walks long route across crossings/bridges, updates banner prompt on photo action without auto-opening modal, 【拍照】 opens `#modal-postcard` cleanly, and 【退出】/Esc restores overview camera and bubbles.
  5. Building `sakura_approach` (shrine + stair road + 4 sakura) triggers approach lanterns & cascading petals; Album 「🔮 线索库」 displays all 3 stages and opens the newly drawn watercolor postcards cleanly.
- Kill the temporary HTTP server via `manage_task`.

- [ ] **Step 4: Check git status & commit any verification fixes**

Run: `git -C d:\Pt\Antigravity\Test1\shiooto_diorama status --short`
Expected: clean working tree (only gitignored `dist/` / `diorama_3d_standalone.html` generated). Do not push unless the user asks.
