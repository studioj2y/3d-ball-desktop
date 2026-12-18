# Engineering Improvements & Architecture Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Refactor the three monolithic modules (`meshBuilder.js`, `trainSystem.js`, `main.js`) into focused, maintainable modules, optimize tile-edit static batching via 3×3 spatial chunks, strengthen save versioning with a formal migration pipeline + 3-slot save manager (browser + desktop), and add a zero-dependency headless WebGL smoke test suite.

**Architecture:** All behavior, visuals, and standalone/desktop packaging remain 100% preserved. `build_standalone.py` gains re-export stripping so facade barrels work identically in browser ESM, Node unit tests, and single-file HTML bundles. Static world batching shifts from full-island teardown/rebuild to a 3×3 chunked `StaticWorldBatchManager` (`CHUNK_SIZE = 6`). Monolithic class methods in `trainSystem.js` and `main.js` are split into focused domain modules via clean `installXxxMethods(Proto)` prototype installers. Save versioning is centralized in `js/saveMigration.js` (`CURRENT_SAVE_SCHEMA_VERSION = 4`) powering both `WorldState.deserialize` and a 3-slot manager backed by `localStorage` and `%APPDATA%\ShiootoDiorama\slots\`.

**Tech Stack:** Vanilla ES Modules, Three.js r160 (`vendor/three.module.min.js`), Node.js 22 (`node:test`, native `WebSocket` + `http` for CDP smoke tests), Python 3 (`build_standalone.py`, `desktop_app.py`, `build_windows_exe.py`).

**Spec:** User-approved Part 2 engineering improvement scope (from conversation on 2026-12-18) + roadmap [docs/roadmap/2026-12-18-future-directions.md](../../roadmap/2026-12-18-future-directions.md).

## Global Constraints

- **Behavior preservation:** Pure refactors (Tasks 1–3) MUST NOT alter gameplay, rendering visuals, lighting, camera angles, UI layout, or audio behavior.
- **Bundler compatibility (`build_standalone.py`):**
  - Every new `.js` file MUST be registered in dependency order in `JS_ORDER_3D` (and ALSO in `JS_ORDER_SS` whenever it is imported directly or transitively by `meshBuilder.js`, `trainSystem.js`, or `worldState.js`).
  - `bundle_modules()` strips ESM `import`/`export` and concatenates all files into one IIFE, throwing `RuntimeError` on any duplicate top-level `const`/`let`/`var`/`function`/`class` symbol. Every private top-level helper/constant MUST use a module-unique prefix (e.g. `_mm`, `_swb`, `_mdb`, `_mbld`, `_mn`, `_tm`, `_ti`, `_pc`, `_ai`, `_abt`, `_ac`, `_atu`, `_asl`, `_sm`).
  - Never use standalone `export { a, b };` (without `from`); use `export function/class/const` for definitions, and `export { ... } from './sub.js';` only for pure barrel re-exports after Task 1 upgrades `strip_esm`.
  - After every task, BOTH `bundle_modules(JS_ORDER_3D)` AND `bundle_modules(JS_ORDER_SS)` must succeed and parse cleanly with `new vm.Script(...)` under Node.
- **Backward-compatible exports:** Existing imports in `tests/*.test.mjs` and `js/spriteStack/pixel3dCam.js` from `meshBuilder.js`, `trainSystem.js`, `worldState.js`, and `desktopBridge.js` MUST continue working without breaking.
- **Render invariants:** Keep `castShadow = false`, `receiveShadow = false`, `depthWrite = false` on beams, fireworks, lantern glow halos, petals, gulls, steam, fireflies, starlight; keep `TrainCabinRig` isolated in the foreground pass.
- **Testing & Git:** Run `node --test tests\*.test.mjs` after every task (0 failures). Work directly on `main` (per user global rule); commit each task cleanly.
- **Windows PowerShell 5.1:** Use `;` instead of `&&` in shell commands.

## Review Focus

1. **Chunked static batch raycast & pop-animation integrity:** Editing a tile in chunk `(cx, cz)` while it pop-animates must exclude that tile from its chunk batch, keep the other 8 chunks batched and raycastable (`userData.isStaticWorldBatch = true`), and restore every `hiddenSources` mesh's `visible = true` when a chunk is rebuilt or disposed (zero invisible/stuck meshes after rapid edits or undo/redo).
2. **Bundler top-level symbol collision & order in BOTH `JS_ORDER_3D` and `JS_ORDER_SS`:** A module split from `meshBuilder.js`, `trainSystem.js`, or `worldState.js` that is added to `JS_ORDER_3D` but forgotten in `JS_ORDER_SS` (or placed after its consumer) will silently break `build_ss()` / `sprite_stack_standalone.html`.
3. **Prototype installer binding & `this` semantics:** Every method moved into `installXxxMethods(Proto)` must remain a regular function method (not an arrow function) so `this` binds to the `DioramaApp` / `TrainAndLifeSystem` instance, and all closure helpers / module imports must resolve cleanly in both ESM and IIFE bundle modes.
4. **Save migration safety for corrupt, legacy (v1/v2/v3), and future (`schemaVersion > 4`) payloads:** Corrupt/non-array `tiles` returns `{ ok: false }` cleanly without mutating live state; legacy 14×14 saves still migrate centered (+2,+2) with portal extensions; future schema versions return `{ ok: true, warnings: [...] }` without crashing or dropping valid tiles; multi-slot saves never corrupt or overwrite the active auto-save unless the user explicitly loads a slot.
5. **Headless smoke test process & temp cleanup:** `scripts/smoke_test.mjs` MUST kill the spawned Chrome/Edge process, close the HTTP server, and delete its temp user-data-dir inside a `finally` block even when assertions fail or time out.

---

### Task 1: Bundler Re-export Support, Chunked Static World Batch & `meshBuilder.js` Modular Split

**Files:**
- Modify: `build_standalone.py` (`strip_esm`, `JS_ORDER_3D`, `JS_ORDER_SS`)
- Create: `js/meshMaterials.js`
- Create: `js/staticWorldBatch.js`
- Create: `js/meshDioramaBase.js`
- Create: `js/meshBuildings.js`
- Create: `js/meshNature.js`
- Modify: `js/meshBuilder.js` (keep terrain/coast/track/road/buildTileGroup + re-export facade)
- Modify: `js/main.js` (use `StaticWorldBatchManager` for incremental chunked static batch refresh)
- Create: `tests/static-world-batch.test.mjs`

**Interfaces:**
- Consumes: `THREE`, `constants.js`, `railGraph.js`, `proceduralTextures.js`.
- Produces:
  - `js/meshMaterials.js`: exports `WC_TONE_PROFILES`, `resolveMaterialToneProfile`, `computeBakedFoliageVertexColor`, `applyWatercolorToon`, `createVolumetricBeamMaterial`, `SceneAssets`, `_getStaticFlatMat`, `addCastShadow`, `addContactShadow`, `mergeStaticGroupByMaterial`, `_mbMergeToVertexColoredMesh`, `disposeTileGroup`.
  - `js/staticWorldBatch.js`: exports `STATIC_BATCH_CHUNK_SIZE = 6`, `getChunkKeyForTile(gx, gz)`, `StaticWorldBatchManager` (with `.rootGroup`, `.chunkGroups`, `.rebuildAll(tileGroups, excludedIndices)`, `.markDirtyCoords(coords, gridSize)`, `.rebuildDirty(tileGroups, excludedIndices)`, `.getStats()`, `.dispose()`), plus backward-compatible `buildStaticWorldBatch(tileGroups, excludedIndices)` and `disposeStaticWorldBatch(batchGroup)`.
  - `js/meshDioramaBase.js`: exports `createPlaqueTexture`, `createDioramaBase`.
  - `js/meshBuildings.js`: exports `buildBuildingPart`, `buildGabledJapaneseRoof`, `buildFramedWindow`, `buildSlidingWoodDoor`, `buildStationMesh`, `buildHouseMesh`, `buildOnsenMesh`, `buildShrineMesh`, `buildLighthouseMesh`.
  - `js/meshNature.js`: exports `buildNaturePart`.
  - `js/meshBuilder.js`: keeps `buildTileGroup` and terrain/coast/track/road builders, and re-exports all public symbols above via `export { ... } from './...'`.

- [ ] **Step 1: Write failing unit tests for chunked static world batching (`tests/static-world-batch.test.mjs`)**

Create `tests/static-world-batch.test.mjs` testing:
1. `STATIC_BATCH_CHUNK_SIZE === 6` and `getChunkKeyForTile(gx, gz)` maps 18×18 grid into 3×3 chunks (`"0,0"` through `"2,2"`).
2. `StaticWorldBatchManager.rebuildAll(tileGroups)` creates chunks under `rootGroup`, hides merged source meshes (`visible === false`), and marks raycastable merged meshes with `userData.isStaticWorldBatch = true`.
3. `markDirtyCoords([[8, 8]], 18)` + `rebuildDirty(tileGroups)` ONLY rebuilds the affected chunk(s) (other chunks' `Group` instances remain strictly identical by reference `===`, proving incremental rebuild without touching untouched chunks).
4. Cross-chunk boundary edit `markDirtyCoords([[5, 5]], 18)` (with neighbor expansion) marks chunks `"0,0"`, `"1,0"`, `"0,1"` dirty while leaving `"2,2"` untouched.
5. Passing `excludedIndices` (e.g. a pop-animating tile) keeps that tile's source mesh `visible === true` while batching its chunk's other tiles, and subsequent `rebuildDirty` with empty `excludedIndices` re-batches it.
6. `dispose()` restores `visible = true` on all hidden source meshes and clears `rootGroup.children`.
7. Backward-compatible `buildStaticWorldBatch` / `disposeStaticWorldBatch` still work identically via both `js/staticWorldBatch.js` and re-export from `js/meshBuilder.js`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests\static-world-batch.test.mjs`
Expected: FAIL (module `js/staticWorldBatch.js` not found).

- [ ] **Step 3: Upgrade `strip_esm` in `build_standalone.py`**

In `build_standalone.py`, update `strip_esm` to also strip pure ESM re-export lines BEFORE stripping leading `export`:
- `re.sub(r"^\s*export\s+\{[\s\S]*?\}\s*from\s+['\"][^'\"]+['\"];?\s*$", "", code, flags=re.MULTILINE)`
- `re.sub(r"^\s*export\s+\*\s+from\s+['\"][^'\"]+['\"];?\s*$", "", code, flags=re.MULTILINE)`

- [ ] **Step 4: Extract `js/meshMaterials.js`, `js/staticWorldBatch.js`, `js/meshDioramaBase.js`, `js/meshBuildings.js`, `js/meshNature.js` and slim `js/meshBuilder.js`**

- Move exact implementations without altering any geometry, UV, shading, or material constants.
- Implement `StaticWorldBatchManager` in `js/staticWorldBatch.js` reusing the exact same bucket-merging algorithm as `buildStaticWorldBatch` (factor a shared internal `_swbBuildBatchForIndices(tileGroups, indices, excludedIndices)` so `buildStaticWorldBatch` and chunk rebuilds share one single implementation — zero duplicated merging logic!).
- In `js/meshBuilder.js`, import internal helpers needed by terrain/track/road/tile assembly (`addCastShadow`, `addContactShadow`, `mergeStaticGroupByMaterial`, `buildBuildingPart`, `buildNaturePart`, etc.) and re-export all previously exported public symbols (`mergeStaticGroupByMaterial`, `buildStaticWorldBatch`, `disposeStaticWorldBatch`, `disposeTileGroup`, `createVolumetricBeamMaterial`, `WC_TONE_PROFILES`, `resolveMaterialToneProfile`, `computeBakedFoliageVertexColor`, `applyWatercolorToon`, `SceneAssets`, `createPlaqueTexture`, `createDioramaBase`, `StaticWorldBatchManager`, `STATIC_BATCH_CHUNK_SIZE`).
- Register in BOTH `JS_ORDER_3D` and `JS_ORDER_SS` right before `"js/meshBuilder.js"`:
  `"js/meshMaterials.js"`, `"js/staticWorldBatch.js"`, `"js/meshDioramaBase.js"`, `"js/meshBuildings.js"`, `"js/meshNature.js"`.

- [ ] **Step 5: Wire `StaticWorldBatchManager` into `js/main.js`**

- Import `StaticWorldBatchManager` from `./meshBuilder.js` (or `./staticWorldBatch.js`).
- Initialize `this.staticBatchMgr = new StaticWorldBatchManager()` in `DioramaApp` constructor and add `this.staticBatchMgr.rootGroup` to `this.scene` in `initScene()`; keep `this.staticBatchGroup = this.staticBatchMgr.rootGroup` so every raycast target (`[this.worldRoot, this.staticBatchGroup, ...]`) continues working unchanged!
- In `rebuildAllTiles()`: call `this.staticBatchMgr.dispose()` before rebuilding tiles, then `this.staticBatchMgr.rebuildAll(this.tileGroups, new Set(this.animatingTiles.keys()))`.
- In `rebuildAffectedRegion(coords, animateCoords, deferBatch)`: instead of disposing the entire island batch, call `this.staticBatchMgr.markDirtyCoords(dirtyCoords)` and immediately release ONLY the dirty chunks (`this.staticBatchMgr.disposeDirtyChunks()`), so untouched chunks stay batched during pop animations, and `refreshStaticWorldBatch()` calls `this.staticBatchMgr.rebuildDirty(this.tileGroups, excluded)`!
- Ensure `updatePopAnimations` when a tile finishes animating marks that tile's chunk dirty (`this.staticBatchMgr.markDirtyCoords([[gx, gz]])`) before calling `scheduleBatchRefresh()`.
- In `dispose()`: call `this.staticBatchMgr?.dispose()`.

- [ ] **Step 6: Verify tests and both standalone bundles**

Run:
- `node --test tests\*.test.mjs` → Expected: ALL pass (0 failures).
- `python -c "import build_standalone as b; b.build(); print('OK')"` + Node `vm.Script` syntax check on bundled JS for both `JS_ORDER_3D` and `JS_ORDER_SS`.

- [ ] **Step 7: Commit**

```powershell
git -C d:\Pt\Antigravity\Test1\shiooto_diorama add build_standalone.py js\meshMaterials.js js\staticWorldBatch.js js\meshDioramaBase.js js\meshBuildings.js js\meshNature.js js\meshBuilder.js js\main.js tests\static-world-batch.test.mjs
git -C d:\Pt\Antigravity\Test1\shiooto_diorama commit -m "refactor: split meshBuilder into focused modules and add 3x3 chunked static batching"
```

---

### Task 2: `trainSystem.js` Modular Split

**Files:**
- Create: `js/trainModels.js`
- Create: `js/trainInstance.js`
- Create: `js/possessionController.js`
- Modify: `js/trainSystem.js`
- Modify: `build_standalone.py` (`JS_ORDER_3D`, `JS_ORDER_SS`)

**Interfaces:**
- Consumes: `THREE`, `constants.js`, `railGraph.js`, `meshMaterials.js`/`meshBuilder.js`, `motionAndQuality.js`, `sceneRules.js`, `uxHelpers.js`, `trainCabinRig.js`.
- Produces:
  - `js/trainModels.js`: exports `_trMergeMeshes`, `_trAttachEndLights`, `_trSetEndLightState`, `createCarMesh`, `setCarAlpha`, `_trGetPhonePropGeo`, `_trGetDrinkPropGeo`, `_trGetFlashTexture`, `_trGetVillagerShadowGeo`, `_trGetVillagerGeo`, `_trBuildRowboatMesh`, `_trBuildSeagullGeometries`.
  - `js/trainInstance.js`: exports `_trWrapAngle`, `_trCountRailStations`, `_TS_GATE_X`, `_TS_SKY_START_X`, `_TS_SKY_END_X`, `_TS_STEAM_CUTOFF_X`, `_TS_PORTAL_Z`, `TrainInstance`.
  - `js/possessionController.js`: exports `installPossessionMethods(proto)` installing all possession & train-riding methods onto `TrainAndLifeSystem.prototype`.
  - `js/trainSystem.js`: exports `_TS_VILLAGER_THEMES`, `TrainAndLifeSystem` (and re-exports `TrainInstance` if needed).

- [ ] **Step 1: Extract `js/trainModels.js`, `js/trainInstance.js`, and `js/possessionController.js`**

- Move car/villager/boat/seagull procedural geometry code verbatim to `js/trainModels.js`.
- Move `TrainInstance` + portal constants + `_trWrapAngle` + `_trCountRailStations` verbatim to `js/trainInstance.js`.
- Move the possession & train-riding methods (`_setHiddenRideCar`, `_restoreHiddenRideCar`, `getVillagerHitMeshes`, `resolveVillagerFromHit`, `_findWalkableCellNear`, `_planNextPossessRoute`, `_pushRecentPoi`, `_computeTrainCarPose`, `_syncRideState`, `_samplePossessRoadY`, `_syncPossessedPose`, `setPossessedVillager`, `clearPossessedVillager`, `getPossessedPose`, `consumePossessInvalidReason`, `getPossessedCabinScene`, `togglePossessedRideViewMode`, `cyclePossessedAlightIntent`, `summonNearestVillagerToCell`, `summonNearestFestivalVillagerToStall`) into `installPossessionMethods(proto)` in `js/possessionController.js` using standard object method syntax (regular functions, NOT arrow functions, so `this` binds to `TrainAndLifeSystem`).
- Slim `js/trainSystem.js` to `TrainAndLifeSystem` core fleet + critters + update loop, calling `installPossessionMethods(TrainAndLifeSystem.prototype)` at module load.
- Verify no duplicate top-level symbols across all 4 files.

- [ ] **Step 2: Register in `build_standalone.py` (`JS_ORDER_3D` and `JS_ORDER_SS`)**

Add `"js/trainModels.js"`, `"js/trainInstance.js"`, `"js/possessionController.js"` right before `"js/trainSystem.js"` in BOTH `JS_ORDER_3D` and `JS_ORDER_SS`.

- [ ] **Step 3: Verify unit tests and standalone bundles**

Run:
- `node --test tests\*.test.mjs` → Expected: ALL pass (0 failures), especially `tests/possession-riding.test.mjs` and `tests/scene-effects.test.mjs`.
- `python build_standalone.py` + Node `vm.Script` syntax check on both bundles.

- [ ] **Step 4: Commit**

```powershell
git -C d:\Pt\Antigravity\Test1\shiooto_diorama add build_standalone.py js\trainModels.js js\trainInstance.js js\possessionController.js js\trainSystem.js
git -C d:\Pt\Antigravity\Test1\shiooto_diorama commit -m "refactor: split trainSystem into models, trainInstance, and possessionController"
```

---

### Task 3: `main.js` Modular Split

**Files:**
- Create: `js/appInput.js`
- Create: `js/appBuildTools.js`
- Create: `js/appCamera.js`
- Create: `js/appTravelerUi.js`
- Modify: `js/main.js`
- Modify: `build_standalone.py` (`JS_ORDER_3D`)

**Interfaces:**
- Consumes: existing modules imported by `js/main.js`.
- Produces:
  - `js/appInput.js`: exports `installAppInputMethods(proto)` — `bindEvents`, `updatePointerNDC`, `raycastGrid`, `raycastInteractable`, `raycastTrainOnly`, `_onCanvasPointerDownCapture`, `_onCanvasDoubleClick`, `_updateHoverPreview`, `_startHoldDemolish`, `_cancelHoldDemolish`, `_updateHoldDemolish`, `onPointerDown`, `_tryEmitWaterTrail`, `onPointerMove`, `onPointerCancel`, `onPointerUp`, `isInteractEffective`, `_hideHoverUi`, `refreshInteractControls`, `enterSpaceInteract`, `releaseSpaceInteract`, `_hasOpenModal`, `_handleSpacePanMove`.
  - `js/appBuildTools.js`: exports `installAppBuildToolsMethods(proto)` — `refreshToolLockUi`, `renderColorPaletteBar`, `renderNatureVariantBar`, `selectColor`, `showGuideHints`, `_getDefaultToolTip`, `clearGuideHints`, `dropTool`, `selectTool`, `closeAllPopovers`, `openTrainPanel`, `handleToyInteraction`, `_launchManualFireworkAtPointer`, `applyToolStrokeTo`, `ensureStrokeHistory`, `applyToolAtCell`, `performUndo`, `performRedo`, `_rebuildCrittersSafely`, `triggerHorn`, `startGrowThemedTown`, `_applyGrowPatch`, `updateGrowPlayback`, `finishGrowThemedTown`.
  - `js/appCamera.js`: exports `installAppCameraMethods(proto)` — `startCameraTween`, `resetDefaultCamera`, `toggleFollowCam`, `collectRoamSpots`, `toggleRoamMode`, `jumpToNextRoamSpot`, `updateRoamCamera`, `hideVillagerPossessBubble`, `showVillagerPossessBubble`, `_updateVillagerPossessBubblePosition`, `enterPossessionMode`, `exitPossessionMode`, `switchPossessedVillager`, `_syncPossessBannerUi`, `_syncPossessTunnelFx`, `updatePossessedCamera`, `_sampleTunnelFactor`, `_computeFollowPose`, `_snapFollowCamera`, `updateFollowCamera`.
  - `js/appTravelerUi.js`: exports `installAppTravelerUiMethods(proto)` — `syncDiscoveryAndWishes`, `showWorldBubble`, `showVillagerEmote`, `recordCurrentPostcardMood`, `focusWishGuide`, `focusAndOpenTraveler`, `_renderClueTravelerModalContent`, `_renderTravelerModalContent`, `openTravelerModal`, `_setOnboardingToast`, `_tweenCameraToTraveler`, `startOnboarding`, `updateOnboarding`, `closeTravelerModal`, `advanceOnboardingOnBuild`, `finishOnboarding`, `renderTravelerPill`, `_maybeShowFinaleAfterCard`, `_openClaimedTravelerCard`, `claimWishById`, `switchAlbumTab`, `_openScenePostcardModal`, `openAlbumModal`, `showQuickControlsCard`, `dismissQuickControlsCard`, `openPostcardPreview`, `renderStampPicker`, `renderPostcardIntoPreview`, `showToast`.
  - `js/main.js`: retains `DioramaApp` core (`constructor`, `initScene`, `renderSceneFrame`, `applyQualityProfile`, `bootWorld`, `_buildIntroOpts`, `hydrateDesktopAsync`, prefs/time/weather/compact/alwaysOnTop/resize, tile rebuild & chunked batching, `refreshActiveScenes`, `initUI`, `switchToRenderStyle`, `toggleAutoCycle`, `refreshSkinSelect`, `scheduleAutoSave`, `updatePopAnimations`, `animate`, `_emitAmbientWaterRipples`, `dispose`), calls the 4 `installApp*Methods(DioramaApp.prototype)`, and preserves `window.__dioramaApp = new DioramaApp()`.

- [ ] **Step 1: Create `js/appInput.js`, `js/appBuildTools.js`, `js/appCamera.js`, and `js/appTravelerUi.js`**

- Move each method group verbatim into its `installApp*Methods(proto)` using `Object.assign(proto, { ... })` with regular method syntax.
- Include only the exact ES imports each module uses.
- Ensure every top-level private helper/constant in these 4 modules has a unique prefix (`_ai`, `_abt`, `_ac`, `_atu`) and zero symbol collisions with any other file in `JS_ORDER_3D`.

- [ ] **Step 2: Update `js/main.js` and register in `build_standalone.py`**

- Import and invoke `installAppInputMethods`, `installAppBuildToolsMethods`, `installAppCameraMethods`, `installAppTravelerUiMethods` on `DioramaApp.prototype`.
- Remove unused imports from `js/main.js`.
- Add `"js/appInput.js"`, `"js/appBuildTools.js"`, `"js/appCamera.js"`, `"js/appTravelerUi.js"` to `JS_ORDER_3D` right before `"js/main.js"`.

- [ ] **Step 3: Verify module imports, standalone bundle syntax, and all unit tests**

Run:
- `node --test tests\*.test.mjs` → Expected: ALL pass (0 failures).
- `python build_standalone.py` + Node `vm.Script` parse of both `diorama_3d_standalone.html` and `sprite_stack_standalone.html` bundled JS.
- Verify line counts: `js/main.js` < 1,350 lines.

- [ ] **Step 4: Commit**

```powershell
git -C d:\Pt\Antigravity\Test1\shiooto_diorama add build_standalone.py js\appInput.js js\appBuildTools.js js\appCamera.js js\appTravelerUi.js js\main.js
git -C d:\Pt\Antigravity\Test1\shiooto_diorama commit -m "refactor: split main.js DioramaApp into input, buildTools, camera, and travelerUi modules"
```

---

### Task 4: Save Schema Migration Pipeline & Multi-Slot Save Manager

**Files:**
- Create: `js/saveMigration.js`
- Create: `js/appSaveSlots.js`
- Modify: `js/worldState.js`
- Modify: `js/desktopBridge.js`
- Modify: `desktop_app.py` (`CURRENT_SCHEMA_VERSION`, `SaveStore` multi-slot methods, `DesktopApi` multi-slot methods)
- Modify: `js/main.js` & `js/appInput.js` (install & wire `appSaveSlots`, open modal refreshes slot list)
- Modify: `index.html` & `style.css` (compact 3-slot save UI inside `#modal-world`)
- Modify: `build_standalone.py` (`JS_ORDER_3D`, `JS_ORDER_SS`)
- Create: `tests/save-migration-and-slots.test.mjs`
- Modify: `tests/data-and-save.test.mjs` (update `schemaVersion` assertion `3` → `4` while keeping full backward-compat tests)

**Interfaces:**
- Produces:
  - `js/saveMigration.js`:
    - `CURRENT_SAVE_SCHEMA_VERSION = 4`
    - `MAX_SAVE_SLOTS = 3`
    - `VALID_SLOT_IDS = ['slot_1', 'slot_2', 'slot_3']`
    - `migrateSavePayload(raw)` → `{ ok: boolean, error?: string, payload?: object, fromVersion?: number, toVersion?: number, migrated?: boolean, futureVersionWarning?: boolean, warnings: string[] }`
    - `summarizeSavePayload(payload)` → `{ presetName, landTiles, railTiles, buildingCount, completedWishes, discoveredScenes, totalTrips, updatedAt }`
    - `sanitizeSlotName(name, fallback)` → trimmed string (max 24 chars)
  - `js/desktopBridge.js`: adds `listSaveSlots()`, `saveToSlot(slotId, name, payloadObj, postcardsArr)`, `loadFromSlot(slotId)`, `renameSaveSlot(slotId, newName)`, `deleteSaveSlot(slotId)` — supporting both PyWebView `api.*_slot*` AND `localStorage` fallback (`shiooto_save_slots_index_v1`, `shiooto_save_slot_<id>_v4`, `shiooto_save_slot_<id>_postcards_v4`).
  - `desktop_app.py`: `SaveStore` methods `list_slots()`, `save_slot(slot_id, name, save_json, postcards_json)`, `load_slot(slot_id)`, `rename_slot(slot_id, name)`, `delete_slot(slot_id)` persisted atomically in `<save_dir>/slots/`; exposed on `DesktopApi`.
  - `js/appSaveSlots.js`: exports `installAppSaveSlotsMethods(proto)` — `renderSaveSlotsPanel()`, `saveCurrentToSlot(slotId)`, `loadWorldFromSlot(slotId)`, `renameSavedSlot(slotId)`, `deleteSavedSlot(slotId)`, `bindSaveSlotsEvents()`.

- [ ] **Step 1: Write failing tests in `tests/save-migration-and-slots.test.mjs`**

Test:
1. `migrateSavePayload` rejects null, non-object, missing `tiles`, or wrong `tiles.length` (`ok: false`, descriptive `error`).
2. `migrateSavePayload` migrates v1 14×14 payload (`schemaVersion` omitted) → v4 18×18 centered (+2,+2) with extended portals, `migrated: true`, `fromVersion: 1`, `toVersion: 4`.
3. `migrateSavePayload` migrates v2/v3 payload → v4, clamping out-of-range `level`/`trackMask`, stripping non-string set entries, preserving `scenesUnlocked`/`discoveredScenes`/`heardSceneHints`.
4. `migrateSavePayload` handles future schema (`schemaVersion: 99`) gracefully: returns `ok: true`, `futureVersionWarning: true`, `warnings.length > 0`, and preserves valid tiles without throwing.
5. `WorldState.deserialize` uses `migrateSavePayload`, stores `this.lastMigrationResult`, and `WorldState.serialize()` emits `schemaVersion: 4, version: 4`.
6. `DesktopBridge` multi-slot lifecycle under mocked `localStorage`: `listSaveSlots` initially returns 3 empty slots → `saveToSlot('slot_1', '春日海湾', payload, postcards)` → `listSaveSlots` reflects metadata & summary → `renameSaveSlot('slot_1', '夏祭海港')` → `loadFromSlot('slot_1')` returns exact payload & postcards → `deleteSaveSlot('slot_1')` removes it cleanly without touching `UNIFIED_SAVE_KEY`!
7. Invalid slot IDs (`'../evil'`, `'slot_99'`) are rejected safely.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests\save-migration-and-slots.test.mjs`
Expected: FAIL (module `js/saveMigration.js` not found).

- [ ] **Step 3: Implement `js/saveMigration.js`, update `js/worldState.js`, `js/desktopBridge.js`, and `desktop_app.py`**

- Implement `js/saveMigration.js` (zero external DOM deps; only imports `GRID_SIZE`, `DIR_E`, `DIR_W`, `TOOLS`, `WISHES`, `TRAIN_SKINS` from `./constants.js` and `PORTAL_WEST`, `PORTAL_EAST` from `./railGraph.js`).
- Update `js/worldState.js` to call `migrateSavePayload(data)` in `deserialize(data)` and emit `schemaVersion: CURRENT_SAVE_SCHEMA_VERSION, version: CURRENT_SAVE_SCHEMA_VERSION` in `serialize()`.
- Add multi-slot API to `js/desktopBridge.js` (also clear slot keys inside `clearAllSaves`? NO — keep explicit `clearAllSaves` clearing slots too when user intentionally clicks "清除缓存从头开始", OR keep `DesktopBridge.clearAllSaves()` clearing both active save and slots in `desktop_app.py` so "从头开始" really starts clean; document clearly!).
- Update `desktop_app.py`: `CURRENT_SCHEMA_VERSION = 4`, add `SaveStore` slot methods (strictly validating `slot_id in ("slot_1", "slot_2", "slot_3")` to prevent path traversal!) and expose on `DesktopApi`.

- [ ] **Step 4: Implement `js/appSaveSlots.js`, add 3-slot UI in `index.html` & `style.css`, wire in `js/main.js` & `build_standalone.py`**

- Add a clean `#save-slots-grid` container in `index.html` inside `#modal-world` (titled `🏝️ 多存档位（独立保存 3 座箱庭岛）`).
- Style `.save-slots-grid` and `.save-slot-card` in `style.css` matching the existing washi-card aesthetic (responsive on narrow/mobile screens).
- Implement `js/appSaveSlots.js` with `renderSaveSlotsPanel()`, `saveCurrentToSlot(slotId)`, `loadWorldFromSlot(slotId)`, `renameSavedSlot(slotId)` (using an inline input or clean prompt — avoid blocking `window.prompt` in WebView2 if possible; use an inline editable input inside the slot card!), and `deleteSavedSlot(slotId)` (two-click confirm button `确认删除?` to avoid blocking native `confirm` dialogs!).
- Call `this.renderSaveSlotsPanel()` whenever `#modal-world` is opened.
- Register `js/saveMigration.js` in BOTH `JS_ORDER_3D` and `JS_ORDER_SS` (right before `js/worldState.js`), and `js/appSaveSlots.js` in `JS_ORDER_3D` (right before `js/main.js`).

- [ ] **Step 5: Run all unit tests, Python syntax check, and standalone bundle check**

Run:
- `node --test tests\*.test.mjs` → Expected: ALL pass (0 failures).
- `python -m py_compile desktop_app.py build_standalone.py` → Expected: exit 0.
- `python build_standalone.py` + `vm.Script` check.

- [ ] **Step 6: Commit**

```powershell
git -C d:\Pt\Antigravity\Test1\shiooto_diorama add build_standalone.py desktop_app.py index.html style.css js\saveMigration.js js\worldState.js js\desktopBridge.js js\appSaveSlots.js js\appInput.js js\main.js tests\save-migration-and-slots.test.mjs tests\data-and-save.test.mjs
git -C d:\Pt\Antigravity\Test1\shiooto_diorama commit -m "feat: add versioned save migration pipeline and 3-slot diorama save manager"
```

---

### Task 5: Zero-Dependency Headless WebGL Smoke Test & Rebuild Benchmark

**Files:**
- Create: `scripts/smoke_test.mjs`
- Create: `tests/fixtures/smoke_island.json`
- Modify: `.gitignore` (add `tmp/`)

**Interfaces:**
- CLI:
  - `node scripts/smoke_test.mjs` (serves `shiooto_diorama/` via local HTTP server, runs full WebGL smoke test against `index.html#skipIntro=1`, saves screenshots to `tmp/smoke/`).
  - `node scripts/smoke_test.mjs --standalone` (also smoke-tests `diorama_3d_standalone.html`).
  - `node scripts/smoke_test.mjs --out <dir>` (custom screenshot output dir).
  - Exits `0` on full pass, non-zero with clear summary on any assertion failure, console error, uncaught exception, or failed HTTP asset request.

- [ ] **Step 1: Create deterministic test island fixture (`tests/fixtures/smoke_island.json`)**

Copy or generate a clean, valid v4 `18×18` island JSON (`tests/fixtures/smoke_island.json`) containing:
- Connected central loop with 2 stations and coastal tracks
- Active `summer_festival`, `sakura_shrine_steps`, `harbor_market`, `snow_onsen`, and `starlight_cape` scenes (`scenesUnlocked: true`, `onboardingDone: true`)

- [ ] **Step 2: Implement `scripts/smoke_test.mjs`**

Pure Node 22 (`node:http`, `node:fs`, `node:path`, `node:os`, `node:child_process`, native `WebSocket`):
- Auto-detects Chrome/Edge executable (`process.env.CHROME_PATH`, standard Windows/macOS/Linux install paths).
- Starts static HTTP server serving `shiooto_diorama/` on `127.0.0.1:0` with proper MIME types (`.html`, `.js`, `.mjs`, `.css`, `.json`, `.png`, `.jpg`, `.ico`, `.m4a`, `.webp`).
- Launches browser headless with WebGL SwiftShader flags, ephemeral `--remote-debugging-port=0`, and fresh temp `--user-data-dir`, parsing `DevTools listening on ws://...` from stderr (with timeout guard).
- Connects CDP WebSocket, enables `Page`, `Runtime`, `Log`, `Network`, records all `Runtime.exceptionThrown`, console `error`s, and failed local HTTP requests.
- Navigates to `index.html#skipIntro=1`, waits for `window.__dioramaApp` + canvas ready + 10 rendered frames.
- Asserts:
  1. Canvas dimensions > 0 and rendered PNG screenshot has non-uniform pixels (not blank black/white).
  2. Loads `tests/fixtures/smoke_island.json` into `app.state.deserialize(...)` + `app.applyLoadedStateAndPrefs(true, { includeTiles: true, instantTravelers: true })`, verifies all 5 scenes active (`app.activeScenes.size === 5`).
  3. **Rebuild benchmark**: compares full `app.rebuildAllTiles()` timing vs single-tile `app.rebuildAffectedRegion([[8, 8]])` + `app.refreshStaticWorldBatch()` timing, asserting chunked batch reports `rebuiltChunks <= 2` out of `totalChunks <= 9` and printing timing metrics.
  4. **Multi-slot save/load check**: calls `app.saveCurrentToSlot('slot_1')`, loads `'blank'` preset, calls `app.loadWorldFromSlot('slot_1')`, asserts `app.activeScenes.size === 5` restored cleanly.
  5. **Atmosphere & visual captures**: captures screenshots for:
     - `01_day_overview.png` (Day + Clear)
     - `02_sunset_rain.png` (Sunset + Rain)
     - `03_night_snow.png` (Night + Snow — snow_onsen steam + starlight_cape fireflies)
  6. **Possession & 3D Cabin View check**: enters possession on a villager, verifies `walk` pose, switches to riding/cabin view if a train is boarded (or exercises `trainSys` boarding + `cabinRig.visible` check), captures `04_possession.png`, exits cleanly.
  7. **Modals check**: opens Clue Library modal & World/Save-Slots modal, verifies 5 clue cards + 3 save slot cards rendered, closes cleanly.
  8. Asserts `exceptions.length === 0`, `consoleErrors.length === 0`, `failedRequests.length === 0`.
- When `--standalone` is passed, runs a second check against `/diorama_3d_standalone.html#skipIntro=1` verifying boot, canvas pixels, and 0 errors.
- Always cleans up browser child process (`kill()`), HTTP server (`close()`), and temp profile dir in `finally`.

- [ ] **Step 3: Add `tmp/` to `.gitignore` and run smoke test**

Run:
- `python build_standalone.py`
- `node scripts\smoke_test.mjs --standalone`
Expected: Exit `0`, all assertions PASS, screenshots written to `tmp/smoke/`, zero orphan processes.

- [ ] **Step 4: Commit**

```powershell
git -C d:\Pt\Antigravity\Test1\shiooto_diorama add .gitignore scripts\smoke_test.mjs tests\fixtures\smoke_island.json
git -C d:\Pt\Antigravity\Test1\shiooto_diorama commit -m "test: add zero-dependency headless WebGL smoke test and chunked rebuild check"
```
