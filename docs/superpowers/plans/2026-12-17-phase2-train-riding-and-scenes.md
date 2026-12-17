# 二期：附身乘车与车内窗景 × 三大新隐藏场景与线索库扩充 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement Phase 2 of Shio-oto Diorama: full first-person visitor train riding (`waitStation` → `ride` → `alight`) with a dedicated 3D miniature cabin interior rendered as a two-pass foreground overlay, plus 3 new hidden emergent scenes (`harbor_market`, `snow_onsen`, `starlight_cape`) with static-batched decor, pooled particle FX, data-driven clue travelers, and 3 embedded pale-watercolor postcards.

**Architecture:** Extend the Phase 1 pure-logic/render split: `sceneRules.js` and `uxHelpers.js` stay DOM/Three.js-free for unit testing; a new `js/trainCabinRig.js` module provides a self-contained foreground `THREE.Scene` composited after `InkPostPipeline.render()` so the miniature world keeps full ink outlines + tilt-shift DoF while window mullions stay sharp and outline-free. All new world decor merges into `buildStaticWorldBatch` and all dynamic FX live in zero-allocation pools inside `js/sceneEffects.js`.

**Tech Stack:** Three.js r160 (ESM), Node built-in test runner (`node --test`), Python 3 (`pack_traveler_art.py`, `build_standalone.py`, `build_windows_exe.py`), Pillow.

**Spec:** `docs/superpowers/specs/2026-12-17-phase2-train-riding-and-scenes-design.md`

## Global Constraints

- Three.js r160 ESM; any new JS file MUST be registered in `build_standalone.py` (`JS_ORDER_3D` and, if imported by `trainSystem.js` or shared files, `JS_ORDER_SS`) with unique top-level symbol names (prefix private symbols: `_cr`/`_CR_` in `trainCabinRig.js`, `_sr` in `sceneRules.js`, `_se` in `sceneEffects.js`).
- Zero numeric economy, currency, ticket prices, scores, or progress bars.
- All dynamic particles/glows/cabin meshes MUST have `castShadow = false`, `receiveShadow = false`; additive/transparent particles MUST have `depthWrite = false`.
- Static scene decorations MUST batch into `buildStaticWorldBatch` using `WC_TONE_PROFILES` (`wood`/`stone`/`foliage`) with zero Z-fighting on overlapping scenes.
- Preserve existing 4 nature types (`'sakura' | 'maple' | 'pine' | 'flowers'`) and existing save schema (`scenesUnlocked`, `discoveredScenes`, `heardSceneHints`) with full backward compatibility.
- Existing 67 unit tests in `tests/*.test.mjs` MUST stay green alongside all new tests; final deliverable MUST pass real WebGL browser E2E and `python build_windows_exe.py`.
- Work directly on `main` (per user global git rule); commit cleanly after each task and push once full regression + build pass.

## Review Focus

1. **Same-stop immediate alight**: Boarding at `stationStopSeq = k` while `stopTimer > 0` must NEVER trigger alighting during that same stop (`boardedStopSeq === k` guard) — pinned in Task 2 tests.
2. **Push-pull 2-car reversal while riding**: When `reversePushPull` flips `leadIdx` at a dead end, `rideCarIdx` stays bound to the passenger's car and cabin travel yaw aligns smoothly without a broken 180° snap — pinned in Task 2 & Task 4 tests.
3. **Summer Festival × Harbor Market overlap**: A 4-house coastal street activates both `summer_festival` and `harbor_market`; festival awnings MUST take precedence on shared house cells (no duplicate awning Z-fighting) while coastal crates and seagulls still render — pinned in Task 3 tests.
4. **Ghost train car on interrupted ride**: Exiting possession (`Esc`), switching villagers (`换一个人`), or triggering `rebuildCritters` while in `ride + cabin` MUST restore `train.cars[rideCarIdx].group.visible = true` and hide `TrainCabinRig` — pinned in Task 4 tests.
5. **Standalone bundler symbol collision & load order**: `build_standalone.py` strips ESM and fails on duplicate top-level symbols or missing `JS_ORDER_3D` / `JS_ORDER_SS` entries — pinned by running `python build_standalone.py` verification in Task 2 and Task 6.

---

### Task 1: 三大新隐藏场景规则与数据驱动线索配置

**Files:**
- Modify: `js/sceneRules.js`
- Modify: `js/uxHelpers.js` (`collectWanderPois`)
- Modify: `js/travelerLogic.js` (`_spawnClueEntry`, `maybeSpawnClueTraveler`)
- Test: `tests/scene-rules.test.mjs`, `tests/traveler-system.test.mjs`, `tests/wander-route.test.mjs`

**Interfaces:**
- Consumes: `WorldState.getTile`, `isWalkableRoadTile`, `getRoadWalkLevel`, `isTaikoBridge` from `js/sceneRules.js` / `js/railGraph.js`.
- Produces:
  - Constants in `js/sceneRules.js`: `HARBOR_MIN_HOUSES = 3`, `HARBOR_MIN_COAST_ROADS = 2`, `SNOW_ONSEN_MIN_TREES = 3`, `CAPE_MIN_FLORA = 2`, `CAPE_MIN_WATER = 2`.
  - 5 `SCENE_RULES` entries (`summer_festival`, `sakura_approach`, `harbor_market`, `snow_onsen`, `starlight_cape`), each with `{ id, title, icon, vagueHint, clearHint, desc, postcardId, startToast, endToast, clueSpeaker, clueDialog, detect }`.
  - `buildSceneContext(activeScenes)` returning `{ festivalStalls, festivalRoads, sakuraApproachRoads, sakuraApproachTrees, harborStalls, harborCoastRoads, snowOnsenCells, snowOnsenRoads, starlightCapeRoads, starlightCapeFlora }`.
  - `collectWanderPois(state, activeScenes)` emitting additional POI kinds `'harbor_market'`, `'snow_onsen'`, `'starlight_cape'`.
  - Clue traveler entries in `TravelerStateMachine` carrying `rule.clueSpeaker` and `rule.clueDialog` directly from `SCENE_RULES`.

- [ ] **Step 1: Write failing tests for the 3 new scene detectors, `buildSceneContext`, `diffActiveScenes`, wander POIs, and multi-scene clue traveler rotation**

Add unit tests to `tests/scene-rules.test.mjs` verifying:
- `SCENE_RULES` has length `5` and every rule has non-empty `startToast`, `endToast`, `clueSpeaker`, `clueDialog`, `postcardId`.
- `harbor_market`: 2+ coastal roads (or Taiko bridge) + 3 same-level houses (at least 1 adjacent to a coastal road) activates; 2 houses or 1 coastal road does not; 4 coastal houses activates BOTH `summer_festival` and `harbor_market`; removing 1 house deactivates `harbor_market` and populates `diffActiveScenes().ended` & `dirtyCells`.
- `snow_onsen`: `onsen` + adjacent walkable road (`|Δlevel| <= 1`) + `>= 3` `pine`/`maple` within Chebyshev distance `<= 2` activates; `< 3` trees or no road does not.
- `starlight_cape`: `lighthouse` + within Chebyshev distance `<= 2` at least 1 walkable road + `>= 2` `flowers`/`pine` + `>= 2` open water (`level === 0 && !road && !building`) activates; missing flora or water or road does not.
- `buildSceneContext` populates `harborStalls`, `harborCoastRoads`, `snowOnsenCells`, `snowOnsenRoads`, `starlightCapeRoads`, `starlightCapeFlora`.

Add test to `tests/wander-route.test.mjs` verifying `collectWanderPois` includes `'harbor_market'`, `'snow_onsen'`, `'starlight_cape'` POIs when those scenes are active.

Add test to `tests/traveler-system.test.mjs` verifying `TravelerStateMachine.maybeSpawnClueTraveler` rotates through `sakura_approach` → `harbor_market` → `snow_onsen` → `starlight_cape` as each is heard/dismissed, attaches `clueSpeaker` and `clueDialog`, and skips any scene already in `discoveredScenes`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests\scene-rules.test.mjs tests\wander-route.test.mjs tests\traveler-system.test.mjs`
Expected: FAIL on missing new scene rules/constants/POIs.

- [ ] **Step 3: Implement the 3 scene rules, `buildSceneContext`/`diffActiveScenes` extensions, POI collection, and clue traveler metadata**

1. In `js/sceneRules.js`:
   - Export `HARBOR_MIN_HOUSES = 3`, `HARBOR_MIN_COAST_ROADS = 2`, `SNOW_ONSEN_MIN_TREES = 3`, `CAPE_MIN_FLORA = 2`, `CAPE_MIN_WATER = 2`.
   - Implement `_srDetectHarborMarket(state)`: BFS connected walkable road components (`isWalkableRoadTile` + `canStepBetweenRoadTiles`); track `coastRoadCells` (Taiko bridge or 4-adjacent to open water `level === 0 && !road && !building`), `waterCells` (those adjacent open-water tiles), `marketHouseCells` (same-level `house` 4-adjacent to a land road cell in component), and check `coastRoadCells.length >= HARBOR_MIN_COAST_ROADS && marketHouseCells.length >= HARBOR_MIN_HOUSES` with at least 1 house 4-adjacent to a `coastRoadCell`.
   - Implement `_srDetectSnowOnsen(state)`: for each `building?.type === 'onsen'`, collect 4-adjacent walkable road cells with `Math.abs(getRoadWalkLevel(nb) - tile.level) <= 1`, and scan 5×5 (`dx,dz ∈ [-2..2]`) for `nature?.type === 'pine' || nature?.type === 'maple'`; activate when `roadCells.length >= 1 && treeCells.length >= SNOW_ONSEN_MIN_TREES`.
   - Implement `_srDetectStarlightCape(state)`: for each `building?.type === 'lighthouse'`, scan 5×5 (`dx,dz ∈ [-2..2]`) for walkable `roadCells`, `floraCells` (`nature?.type === 'flowers' || nature?.type === 'pine'`), and `waterCells` (`level === 0 && !road && !building`); activate when `roadCells.length >= 1 && floraCells.length >= CAPE_MIN_FLORA && waterCells.length >= CAPE_MIN_WATER`.
   - Add `startToast`, `endToast`, `clueSpeaker`, `clueDialog` to all 5 `SCENE_RULES` entries using the exact Chinese copy from Spec §5.4 (and for `summer_festival` / `sakura_approach`, keep existing toast copy).
   - Update `_srCollectInstanceCells` and `buildSceneContext` to cover all new cell arrays and return sets.
2. In `js/uxHelpers.js`: extend `collectWanderPois` to emit `'harbor_market'` (road facing market house/water), `'snow_onsen'` (road facing `onsenCell`), and `'starlight_cape'` (road facing `lighthouseCell`).
3. In `js/travelerLogic.js`: ensure `_spawnClueEntry(rule, state, opts)` copies `clueSpeaker: rule.clueSpeaker || '过路旅人'` and `clueDialog: rule.clueDialog || rule.clearHint` onto the spawned entry.

- [ ] **Step 4: Run targeted and full unit tests**

Run: `node --test tests\*.test.mjs`
Expected: All existing + new tests PASS (0 fail).

- [ ] **Step 5: Commit**

```powershell
git -C d:\Pt\Antigravity\Test1\shiooto_diorama add js/sceneRules.js js/uxHelpers.js js/travelerLogic.js tests/scene-rules.test.mjs tests/wander-route.test.mjs tests/traveler-system.test.mjs
git -C d:\Pt\Antigravity\Test1\shiooto_diorama commit -m "feat(scenes): add harbor market, snow onsen, and starlight cape rules"
```

---

### Task 2: 附身乘车纯状态机、3D 随车微缩车厢内饰与前景叠加管线

**Files:**
- Modify: `js/uxHelpers.js` (riding state machine pure helpers + `preferStations` weighting in `buildWanderRoute`)
- Create: `js/trainCabinRig.js`
- Modify: `js/inkRenderer.js` (`InkPostPipeline.render` `opts.foregroundScene`)
- Modify: `build_standalone.py` (`JS_ORDER_3D` and `JS_ORDER_SS`)
- Create: `tests/possession-riding.test.mjs`

**Interfaces:**
- Consumes: `THREE` from `'three'`, `isWalkableRoadTile` / `getRoadWalkLevel` from `js/sceneRules.js`.
- Produces:
  - In `js/uxHelpers.js`:
    - `STATION_WAIT_TIMEOUT_SEC = 18`
    - `createPossessionState(villagerId)` extended with `stationCell`, `stationRoadCell`, `stationWaitElapsed`, `rideTrainId`, `rideCarIdx`, `rideViewMode`, `alightIntent`, `stopsRemaining`, `boardedStopSeq`, `lastStopSeqSeen`, `alightElapsed`, `alightFrom`, `alightTo`.
    - `pickRideCarIndex(train) -> number`
    - `computeStopsToRide(railStationCount, rng) -> number`
    - `findStationAlightRoadCell(state, stationCell) -> { x, z, wx, wz, y } | null`
    - `evaluateStationStopAction(ps, stopSeq, hasRoad) -> { shouldAlight: boolean, nextStopsRemaining: number, nextLastStopSeqSeen: number }`
    - `cycleRideAlightIntent(intent) -> 'auto' | 'next' | 'stay'`
    - `toggleRideViewMode(mode) -> 'cabin' | 'exterior'`
    - `clampCabinLookOffsets(yaw, pitch) -> { yaw, pitch }` (`yaw ∈ [-2.6, 2.6]`, `pitch ∈ [-0.38, 0.60]`)
    - `buildWanderRoute(state, startX, startZ, opts)` honoring `opts.preferStations === true` (~2x selection weight for fresh `station` POIs).
  - In `js/trainCabinRig.js`:
    - `computeCabinSway(yawRate, speed, dt, swayState) -> { roll, pitch, velRoll, velPitch }`
    - `computeCabinCameraPose(carPos, travelYaw, lookYaw, lookPitch) -> { eyeX, eyeY, eyeZ, lookX, lookY, lookZ }`
    - `class TrainCabinRig`: `.scene` (`THREE.Scene`), `.setSkin(skin)`, `.syncLighting(atmosphere, tunnelBlend)`, `.updatePose(carPos, travelYaw, yawRate, speed, dt)`, `.setVisible(vis)`, `.dispose()`.
  - In `js/inkRenderer.js`: `InkPostPipeline.render(scene, camera, opts)` renders `opts.foregroundScene` after clearing depth on both RT and fallback paths.

- [ ] **Step 1: Write failing tests in `tests/possession-riding.test.mjs`**

Test all pure logic & review-focus invariants:
- `createPossessionState(1)` initializes `phase: 'walk'`, `rideViewMode: 'cabin'`, `alightIntent: 'auto'`, `boardedStopSeq: -1`.
- `pickRideCarIndex`: returns `1` for `{ skin: { isSteam: true }, cars: [a, b], leadIdx: 0 }`; returns `leadIdx` (`0` or `1`) for `enoden`/`starry`; returns `0` for 1-car `sakura`.
- `computeStopsToRide`: returns `1` when `railStationCount <= 1`; returns `1` or `2` depending on `rng()` when `railStationCount >= 2`.
- `evaluateStationStopAction`:
  - **Review Focus #1**: same `stopSeq === ps.boardedStopSeq` returns `shouldAlight: false` even if `alightIntent === 'next'` or `stopsRemaining === 0`.
  - **Same `stopSeq === ps.lastStopSeqSeen`** is idempotent (does not double-decrement).
  - `alightIntent === 'auto'` with `stopsRemaining === 2` decrements to `1` (`shouldAlight: false`), then on next new stop decrements to `0` (`shouldAlight: true` if `hasRoad`, `false` if `!hasRoad`).
  - `alightIntent === 'stay'` never alights automatically; `alightIntent === 'next'` alights on next new stop when `hasRoad` is true.
- `findStationAlightRoadCell`: finds 4-adjacent walkable road with `|Δlevel| <= 1`, returns `null` when surrounded by tracks/water/cliffs.
- `cycleRideAlightIntent` cycles `'auto' → 'next' → 'stay' → 'auto'`; `toggleRideViewMode` toggles `'cabin' ↔ 'exterior'`; `clampCabinLookOffsets` clamps `yaw` to `±2.6` and `pitch` to `[-0.38, 0.60]`.
- `computeCabinSway`: finite, bounded roll/pitch that decays toward `0` when `yawRate === 0` and `speed === 0`.
- `computeCabinCameraPose`: returns eye inside cabin dimensions aligned with `travelYaw` (including after a `π` push-pull reversal) and finite look target offset by `lookYaw`/`lookPitch`.
- `TrainCabinRig` instantiation (with Three.js in Node) builds foreground `.scene`, sets `castShadow = false` & `receiveShadow = false` on every mesh, and responds to `setSkin` / `updatePose` without error.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests\possession-riding.test.mjs`
Expected: FAIL (missing exports / `js/trainCabinRig.js` not found).

- [ ] **Step 3: Implement pure helpers in `js/uxHelpers.js`, `js/trainCabinRig.js`, `InkPostPipeline.render` overlay, and `build_standalone.py` registration**

1. In `js/uxHelpers.js`: implement the exported pure helpers above and add `preferStations` 2x pool weight for fresh `kind === 'station'` POIs in `buildWanderRoute`.
2. Create `js/trainCabinRig.js` (all private helpers/constants prefixed `_cr` / `_CR_`):
   - `computeCabinSway` (damped harmonic oscillator on lateral centripetal accel `yawRate * speed`, clamped to `±0.38 rad`).
   - `computeCabinCameraPose` (seat at local `(-0.045, 0.275, -0.05)` transformed by `travelYaw`, default scenic gaze angled `+0.30 rad` toward right panoramic window + `lookYaw`/`lookPitch`).
   - `TrainCabinRig`: dedicated `THREE.Scene` containing synced `HemisphereLight`, `DirectionalLight`, subtle warm ceiling `PointLight` (no shadows), and `root` group holding miniature open-window cabin (`0.36 × 0.36 × 0.78`: floor, bench edges, lower wainscoting tinted by `skin.primary`/`skin.secondary`, wooden corner/window mullions `#9c7150`, top header & curved cream ceiling `#f4eee1`, 2 emissive ceiling light bars, overhead hand-rail bar, and 4 pivoted hanging straps driven by `computeCabinSway`). Every mesh sets `castShadow = false`, `receiveShadow = false`.
3. In `js/inkRenderer.js`: inside `InkPostPipeline.render(scene, camera, opts = {})`, render `opts.foregroundScene` after main pass (`autoClear = false` → `clearDepth()` → `render(opts.foregroundScene, camera)` → restore `autoClear`) in both the `!this.supported` fallback branch and after the final `quadScene` pass.
4. In `build_standalone.py`: add `"js/trainCabinRig.js"` immediately before `"js/trainSystem.js"` in both `JS_ORDER_3D` and `JS_ORDER_SS`.

- [ ] **Step 4: Run unit tests + bundler smoke check**

Run: `node --test tests\*.test.mjs` and `python build_standalone.py`
Expected: All unit tests PASS, `build_standalone.py` succeeds with 0 duplicate symbol errors.

- [ ] **Step 5: Commit**

```powershell
git -C d:\Pt\Antigravity\Test1\shiooto_diorama add js/uxHelpers.js js/trainCabinRig.js js/inkRenderer.js build_standalone.py tests/possession-riding.test.mjs
git -C d:\Pt\Antigravity\Test1\shiooto_diorama commit -m "feat(riding): add possession riding state machine, 3D cabin rig, and foreground pass"
```

---

### Task 3: 三大新场景静态装饰、动态粒子池与轻音效

**Files:**
- Modify: `js/meshBuilder.js`
- Modify: `js/sceneEffects.js`
- Modify: `js/audioEngine.js`
- Modify: `tests/scene-effects.test.mjs`
- Create: `tests/phase2-scene-visuals.test.mjs`

**Interfaces:**
- Consumes: `buildSceneContext` from `js/sceneRules.js`, `WC_TONE_PROFILES` / `_getStaticFlatMat` / `buildStaticWorldBatch` in `js/meshBuilder.js`.
- Produces:
  - `buildTileGroup(state, gx, gz, assets, sceneContext)` adds static-batched decorations for:
    - `harborStalls` (skipped if cell is also in `festivalStalls` — **Review Focus #3**), `harborCoastRoads` (dockside crates/baskets on water-facing road edge, `interactType: 'harbor_market'`).
    - `snowOnsenCells` (bamboo fence + courtyard paper lanterns glowing at sunset/night + bath bucket, `interactType: 'snow_onsen'`).
    - `starlightCapeRoads` (wooden viewing railing + bench on water-facing edge, `interactType: 'starlight_cape'`).
  - `SceneEffectsSystem`:
    - `update(dt, timeMode, activeScenes, state, audio, weatherMode = 'clear')` driving 3 new zero-allocation pools: `seagullInst` (max 12), `onsenSteamInst` (max 48), `capeFireflyPoints` (max 80) + `capeStarPoints` (max 60).
    - Interactive methods: `scatterHarborGulls(wx, wz, audio)`, `burstOnsenSteam(wx, wy, wz, count = 14)`, `burstCapeFireflies(wx, wy, wz, audio, timeMode)`.
    - Pure helper exports: `computeSeagullCountForTime(timeMode) -> number`, `computeOnsenSteamRate(weatherMode) -> number`, `shouldShowCapeFireflies(timeMode) -> boolean`.
  - `AudioEngine`: `playStationChime()`, `playSeagull()`, `playFireflyChime()`.

- [ ] **Step 1: Write failing tests in `tests/scene-effects.test.mjs` and `tests/phase2-scene-visuals.test.mjs`**

1. In `tests/scene-effects.test.mjs`:
   - Test `computeSeagullCountForTime('day') > computeSeagullCountForTime('sunset') > 0` and `computeSeagullCountForTime('night') === 0`.
   - Test `computeOnsenSteamRate('snow') > computeOnsenSteamRate('clear') > 0`.
   - Test `shouldShowCapeFireflies('day') === false`, `shouldShowCapeFireflies('sunset') === true`, `shouldShowCapeFireflies('night') === true`.
   - Test `SceneEffectsSystem` instantiates `seagullInst`, `onsenSteamInst`, `capeFireflyPoints`, `capeStarPoints` all with `castShadow === false`, `receiveShadow === false`, `depthWrite === false`; updating with each active scene activates particles under target time/weather and hides them when scene ends or time switches; `scatterHarborGulls`, `burstOnsenSteam`, `burstCapeFireflies` succeed without throwing.
2. In `tests/phase2-scene-visuals.test.mjs`:
   - Build tile groups with `sceneContext` for `harbor_market`, `snow_onsen`, `starlight_cape`: assert extra static meshes exist and carry expected `interactType` tags (`harbor_market`, `snow_onsen`, `starlight_cape`) and `buildStaticWorldBatch` batches them cleanly.
   - **Review Focus #3 (overlap precedence)**: Build a house tile with cell in BOTH `festivalStalls` and `harborStalls`; verify only the festival stall (`festivalStall` / single awning) is attached, NOT duplicate harbor awning meshes.

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests\scene-effects.test.mjs tests\phase2-scene-visuals.test.mjs`
Expected: FAIL on missing exports and decorations.

- [ ] **Step 3: Implement static decor in `js/meshBuilder.js`, FX pools in `js/sceneEffects.js`, and SFX in `js/audioEngine.js`**

1. In `js/meshBuilder.js`:
   - On `house` tiles: if `festivalStalls.has(key)` attach festival stall as before; `else if (harborStalls.has(key))` attach blue-white striped morning market awning + wooden fish counter + silver-fish/basket accents (using `wood` tone profile, `userData.interactType = 'harbor_market'`).
   - On road tiles: if `harborCoastRoads.has(key)`, attach wooden fish crates/woven baskets along water-adjacent edge (`userData.interactType = 'harbor_market'`); if `starlightCapeRoads.has(key)`, attach wooden viewing railing posts + small wooden bench along water-adjacent edge (`userData.interactType = 'starlight_cape'`).
   - On `onsen` tiles: if `snowOnsenCells.has(key)`, attach low bamboo fence segments on non-road sides + warm courtyard paper lanterns (registering lantern glow materials onto existing `nightGlowMats` path so they glow at sunset/night) + small wooden bucket/bench (`userData.interactType = 'snow_onsen'`).
2. In `js/sceneEffects.js`:
   - Export `computeSeagullCountForTime`, `computeOnsenSteamRate`, `shouldShowCapeFireflies`.
   - Add pooled `seagullInst` (max 12 two-wing V-gull `InstancedMesh`, animated bob/bank + wing flutter), `onsenSteamInst` (max 48 rising translucent steam puffs, 2x rate & larger gentle spread in `weatherMode === 'snow'`), `capeFireflyPoints` (max 80 additive warm-gold/mint drifting fireflies), `capeStarPoints` (max 60 additive twinkling water starlight glints). All with `castShadow = false`, `receiveShadow = false`, `depthWrite = false`, `raycast = () => {}`.
   - Implement `scatterHarborGulls`, `burstOnsenSteam`, `burstCapeFireflies`, and extend `update(dt, timeMode, activeScenes, state, audio, weatherMode = 'clear')`.
3. In `js/audioEngine.js`:
   - Add `playStationChime()` (gentle two-tone Japanese station chime `E5 -> C5`), `playSeagull()` (soft frequency-swept sine/triangle distant gull call with 1.2s cooldown), `playFireflyChime()` (delicate pentatonic sparkle arpeggio).

- [ ] **Step 4: Run all unit tests**

Run: `node --test tests\*.test.mjs`
Expected: All PASS.

- [ ] **Step 5: Commit**

```powershell
git -C d:\Pt\Antigravity\Test1\shiooto_diorama add js/meshBuilder.js js/sceneEffects.js js/audioEngine.js tests/scene-effects.test.mjs tests/phase2-scene-visuals.test.mjs
git -C d:\Pt\Antigravity\Test1\shiooto_diorama commit -m "feat(scenes): add harbor market, snow onsen, and starlight cape decor, FX, and SFX"
```

---

### Task 4: 附身乘车运行时与 UI/交互/前景渲染闭环

**Files:**
- Modify: `js/trainSystem.js`
- Modify: `index.html`
- Modify: `style.css`
- Modify: `js/main.js`
- Modify: `tests/possession-riding.test.mjs`, `tests/possession-controls.test.mjs`

**Interfaces:**
- Consumes: Task 1 `SCENE_RULES` metadata + `buildSceneContext`; Task 2 `TrainCabinRig`, riding pure helpers, `InkPostPipeline` `foregroundScene`; Task 3 `SceneEffectsSystem` interactive triggers + `AudioEngine` SFX.
- Produces:
  - `Train` tracks `pendingStationCell`, `stoppedStationCell`, `stationStopSeq`.
  - `TrainSystem`:
    - `getPossessedPose()` returns `{ ..., phase, rideViewMode, alightIntent, rideTrain, rideCarIdx, stationWaitElapsed, waitTimedOutToast }`
    - `getPossessedCabinScene() -> THREE.Scene | null`
    - `togglePossessedRideViewMode() -> 'cabin' | 'exterior' | null`
    - `cyclePossessedAlightIntent() -> 'auto' | 'next' | 'stay' | null`
    - `summonNearestVillagerToCell(gx, gz, state)` (generalized helper used by festival stalls, harbor market stalls, and snow onsen)
  - `#possess-banner` in `index.html` gains `#btn-possess-view` and `#btn-possess-alight` (hidden unless `phase === 'ride'`).
  - `main.js` wires foreground cabin pass, tunnel muffle/light during ride, wide cabin look yaw (`clampCabinLookOffsets`), `camera.near = 0.025` in cabin view, data-driven scene toasts & clue modal dialog, and world clicks for `harbor_market` / `snow_onsen` / `starlight_cape`.

- [ ] **Step 1: Write failing runtime tests in `tests/possession-riding.test.mjs`**

Test `TrainSystem` runtime invariants:
- `Train.checkStationArrival` records `pendingStationCell`, and stopping at `t >= 0.42` increments `stationStopSeq` and sets `stoppedStationCell`.
- **Review Focus #4 (ghost car restoration)**: When a possessed villager is in `ride + cabin`, `train.cars[rideCarIdx].group.visible` is `false` and `getPossessedCabinScene()` is non-null; switching to `exterior` OR calling `clearPossessedVillager()` immediately restores `train.cars[rideCarIdx].group.visible = true` and `getPossessedCabinScene() === null`.
- Full runtime transition: possessed villager in `waitStation` boards when `train.stopTimer > 0` at `stoppedStationCell`, stays aboard on same `boardedStopSeq`, and enters `alight` → `walk` when train reaches next station with adjacent road.
- Skin swap during ride (`setTrainSkin`) rebinds `rideTrainId` and updates cabin skin without dropping possession.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests\possession-riding.test.mjs`
Expected: FAIL on missing `TrainSystem` riding methods.

- [ ] **Step 3: Implement `TrainSystem` riding lifecycle, `index.html` / `style.css` banner buttons, and `js/main.js` integration**

1. In `js/trainSystem.js`:
   - In `Train`: store `pendingStationCell`, `stoppedStationCell`, `stationStopSeq` (incremented when `pendingStationStop` triggers `stopTimer = 2.0`, cleared on leave).
   - In `TrainSystem`:
     - Instantiate `this.cabinRig = new TrainCabinRig()`.
     - Track hidden car reference (`this._hiddenRideCar = null`) with helper `_restoreHiddenRideCar()` called in `clearPossessedVillager`, `rebuildCritters`, `togglePossessedRideViewMode`, and `alight`.
     - In possessed villager update loop:
       - Pass `preferStations: this.trains.some(t => t.active)` into `buildWanderRoute`.
       - On arriving at `poi.kind === 'station'` while an active train exists: enter `waitStation` (`stationCell`, `stationRoadCell`, `stationWaitElapsed = 0`). After `STATION_WAIT_TIMEOUT_SEC` (18s), return to `walk`, push station to `recentPois`, emit toast via callback.
       - While `waitStation`: scan active trains for `train.phase === 'inside' && train.stopTimer > 0` matching `stationCell` (or 4-adjacent track tile); on match transition to `ride`, pick `rideCarIdx = pickRideCarIndex(train)`, compute `stopsRemaining`, set `boardedStopSeq = lastStopSeqSeen = train.stationStopSeq`, play `audio?.playStationChime?.()`, set `cabinRig.setSkin(train.skin)`.
       - While `ride`: resolve ridden train by `rideTrainId` (if missing/inactive, safely drop onto nearest walkable road tile into `walk` or flag exit); compute current car world position + travel yaw (accounting for `cars[rideCarIdx]` orientation + `leadIdx` / `singleFrontEnd` so forward direction always points along actual train motion even after `reversePushPull`!); handle portal `wait` smoothly by holding last valid portal-entry pose; call `cabinRig.updatePose(...)` and hide only `train.cars[rideCarIdx].group` when `rideViewMode === 'cabin'`. On each new station stop, call `evaluateStationStopAction` and `findStationAlightRoadCell`; if alighting, restore car, hide cabin, play chime, start `0.6s` `alight` interpolation.
       - While `alight`: smoothstep position & yaw from train door to `alightRoad` eye pos over `0.6s`, push station key into `recentPois`, then enter `walk` and plan next route.
     - Add yukata theme selection for villagers spawning near `snowOnsenRoads`, and generalize stall-summon into `summonNearestVillagerToCell(gx, gz, state)`.
     - Update `setTrainSkin`: if currently in `ride`, rebind `rideTrainId` to new primary train, re-pick `rideCarIdx`, and call `cabinRig.setSkin(newSkin)`.
2. In `index.html` & `style.css`:
   - Add `<button id="btn-possess-view" type="button" class="mini-pill hidden">🚂 车外视角</button>` and `<button id="btn-possess-alight" type="button" class="mini-pill hidden">🚉 下一站下车</button>` inside `#possess-banner`; add compact responsive flex-wrap rules in `style.css`.
3. In `js/main.js`:
   - In `renderSceneFrame()`: sync `trainSys.cabinRig?.syncLighting(this.atmosphere, this.tunnelCamBlend)` when `foregroundScene` is active, and pass `foregroundScene: this.trainSys?.getPossessedCabinScene?.() || null` into `this.inkPipeline.render(...)`.
   - In `updatePossessedCamera(dt, snap)`:
     - In `ride` + `cabin`: set `camera.near = 0.025`, sample `this._sampleTunnelFactor(pose.rideTrain)` to drive `tunnelCamBlend`, `tunnelLight`, and `audio.setTunnelMuffle(...)`, compute camera pose via `computeCabinCameraPose(pose.carPos, pose.travelYaw, this._possessLookYaw, this._possessLookPitch)` (clamping drag look via `clampCabinLookOffsets`).
     - In `ride` + `exterior`: restore `camera.near = 0.04`, reuse `_computeFollowPose(pose.rideTrain, this.tunnelCamBlend)` (with `followCabView` temporarily false) so player watches their train from outside while keeping the possession ride banner & alight controls.
     - In `walk` / `waitStation` / `alight`: ensure `camera.near = 0.04`, `tunnelCamBlend` decays to `0` (`setTunnelMuffle(0)`).
   - Wire `#btn-possess-view` and `#btn-possess-alight` click listeners and update `_syncPossessBannerUi(pose)` for all 4 phases (`walk` / `waitStation` / `ride` / `alight`) + `alightIntent` labels (`下一站下车` / `已约下站下车` / `多坐一会`).
   - Replace hardcoded `summer_festival` / `sakura_approach` toast branches and clue modal text with `SCENE_RULES` lookup (`rule.startToast`, `rule.endToast`, `rule.clueSpeaker`, `rule.clueDialog`).
   - Wire `harbor_market`, `snow_onsen`, `starlight_cape` click interactions (in both normal interact and possession modes) and pass `this.state.weather` to `this.sceneFx.update(...)`.

- [ ] **Step 4: Run all unit tests + syntax check + bundler check**

Run: `node --check js/main.js; node --check js/trainSystem.js; node --test tests\*.test.mjs; python build_standalone.py`
Expected: All PASS, 0 syntax/bundler errors.

- [ ] **Step 5: Commit**

```powershell
git -C d:\Pt\Antigravity\Test1\shiooto_diorama add js/trainSystem.js js/main.js index.html style.css tests/possession-riding.test.mjs tests/possession-controls.test.mjs
git -C d:\Pt\Antigravity\Test1\shiooto_diorama commit -m "feat(riding): integrate train boarding, 3D cabin foreground view, and Phase 2 scene interactions"
```

---

### Task 5: 补画 3 张淡水彩新场景明信片并内嵌打包

**Files:**
- Create: `assets/traveler_art/scene_harbor_market_3d.jpg`
- Create: `assets/traveler_art/scene_snow_onsen_3d.jpg`
- Create: `assets/traveler_art/scene_starlight_cape_3d.jpg`
- Modify: `pack_traveler_art.py`
- Modify: `js/travelerArtData.js` (generated by `pack_traveler_art.py`)
- Test: `tests/scene-rules.test.mjs`

**Interfaces:**
- Consumes: `SCENE_RULES` `postcardId` values (`harbor_market`, `snow_onsen`, `starlight_cape`).
- Produces: Embedded WebP data URLs in `SCENE_ART_DATA` (`js/travelerArtData.js`) for all 5 scenes so `getScenePostcardUrl(rule.postcardId)` returns a valid image for every Clue Library entry.

- [ ] **Step 1: Generate the 3 pale-watercolor + colored-pencil scene postcards via `image-generator`**

Dispatch 3 parallel `image-generator` calls using the established high-key pale-watercolor + loose expressive colored-pencil coastal aesthetic (bright airy paper white space, wet watercolor washes, delicate hand-drawn pencil lines, 16:9 postcard composition, no text/letters):
1. `harbor_market`: Morning coastal harbor market on a miniature Japanese seaside island — blue-and-white striped market awnings along stone coastal road and red Taiko bridge, wooden fish crates, pale turquoise morning sea, white seagulls wheeling in bright breezy sky.
2. `snow_onsen`: Snowy hilltop open-air hot spring (`onsen`) surrounded by Japanese pines and autumn-red maples dusted with gentle falling snow, low bamboo privacy fence, warm amber glowing paper courtyard lanterns, rich rising warm steam mist meeting soft snowflakes.
3. `starlight_cape`: Quiet night seaside cape with white coastal lighthouse casting a soft golden light beam over calm dark-indigo sea sparkling with starlight reflections, wooden viewing railing along cape path, glowing warm-gold and pale-mint fireflies drifting among coastal wildflower bushes and pines.

- [ ] **Step 2: Register the 3 images in `pack_traveler_art.py` and run packing**

Add `scene_harbor_market_3d.jpg`, `scene_snow_onsen_3d.jpg`, `scene_starlight_cape_3d.jpg` to `SOURCE_MAPPING` and `"harbor_market"`, `"snow_onsen"`, `"starlight_cape"` to `SCENE_IDS` in `pack_traveler_art.py`, then run:
`python pack_traveler_art.py`
Expected: Regenerates `js/travelerArtData.js` with all 5 `SCENE_ART_DATA` entries cleanly encoded.

- [ ] **Step 3: Add unit test asserting every `SCENE_RULES` entry resolves a valid WebP data URL in `SCENE_ART_DATA`**

Update `tests/scene-rules.test.mjs` to import `SCENE_ART_DATA` from `js/travelerArtData.js` and assert every rule's `postcardId` has a `data:image/webp;base64,` string of length `> 500`.

- [ ] **Step 4: Run unit tests**

Run: `node --test tests\*.test.mjs`
Expected: All PASS.

- [ ] **Step 5: Commit**

```powershell
git -C d:\Pt\Antigravity\Test1\shiooto_diorama add assets/traveler_art/scene_harbor_market_3d.jpg assets/traveler_art/scene_snow_onsen_3d.jpg assets/traveler_art/scene_starlight_cape_3d.jpg pack_traveler_art.py js/travelerArtData.js tests/scene-rules.test.mjs
git -C d:\Pt\Antigravity\Test1\shiooto_diorama commit -m "art(scenes): add 3 pale-watercolor postcards for Phase 2 hidden scenes"
```

---

### Task 6: 全量回归、真实 WebGL 浏览器端到端实测与 Windows 打包推送

**Files:**
- Verify & build: `diorama_3d_standalone.html`, `dist/潮音电车箱.exe`

**Interfaces:**
- Consumes: All outputs from Tasks 1–5.
- Produces: Verified passing test suite, host-verified WebGL browser E2E evidence, fresh standalone HTML + Windows `.exe`, and fast-forward push to `origin/main`.

- [ ] **Step 1: Run full unit test suite**

Run: `node --test tests\*.test.mjs`
Expected: 100% PASS, 0 failures, 0 skipped.

- [ ] **Step 2: Live WebGL browser E2E verification**

Start a temporary local HTTP server for `d:\Pt\Antigravity\Test1\shiooto_diorama` and delegate a `browser` subagent (Model `"flash"`) to verify on real WebGL:
1. Console errors = `0`, page errors = `0`, WebGL shader warnings/errors = `0`.
2. **Possession riding flow**: enter free-build / unlock scenes, build loop with 2 stations + walkable road + town, possess a visitor → walk to station (`waitStation`) → board train automatically into 3D cabin interior (`ride + cabin`) → verify wooden window framing & clean exterior view (no thick black ink halos or blur-bleed on mullions) → drag look around → toggle 【车外视角】 and back to 【车内视角】 → click 【下一站下车】 and verify smooth alight back to `walk` → capture a postcard while inside cabin.
3. **Three new hidden scenes**: trigger `harbor_market` (daytime blue-white stalls, dockside crates, circling seagulls, + verify overlap with `summer_festival` produces no double-awning flicker), `snow_onsen` (bamboo fence, warm lanterns, switch weather to `snow` for heavy rising steam), `starlight_cape` (viewing railing, switch time to `night` for fireflies + water starlight + click interaction).
4. **Clue Library**: open collection → 「线索库」 tab, confirm all 5 scene cards render and the 3 new hand-painted watercolor postcards open cleanly in preview.
5. Kill temporary HTTP server cleanly after verification.

- [ ] **Step 3: Build standalone HTML & Windows executable**

Run: `python build_windows_exe.py`
Expected: Exit code `0`, fresh `diorama_3d_standalone.html` and `dist\潮音电车箱.exe`.

- [ ] **Step 4: Commit build outputs (if tracked) & fast-forward push to `origin/main`**

Check `git -C d:\Pt\Antigravity\Test1\shiooto_diorama status`, commit any tracked generated files if modified, and run `git -C d:\Pt\Antigravity\Test1\shiooto_diorama push`.
Expected: Clean fast-forward push to `origin/main`.
