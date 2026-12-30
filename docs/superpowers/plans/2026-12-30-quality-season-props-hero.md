# Quality Lock, P1 Content Depth & 2K Hero Cover Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement manual quality tier locking in Settings, 3 new matte Blender coastal/hillside props, a zero-draw-call seasonal palette system, weather-reactive island villagers (umbrellas, snow footprints, sunset gazing), and a re-rendered 2K intro hero cover showcasing all 16 Blender assets.

**Architecture:** Pure domain logic lives in dependency-free ES modules (`motionAndQuality.js`, `sharedUi.js`, `uxHelpers.js`, `worldState.js`) verified by `node --test`, while 3D visuals reuse `StaticWorldBatchManager` (zero extra draw calls for the 3 `_NoCast` Blender props), shared material color lerping (zero rebuilds for 4 seasons), and two single-draw-call `InstancedMesh` pools (umbrellas + ring-buffered snow footprints).

**Tech Stack:** Three.js r160 pure ESM, Blender Lab MCP (`bpy` + `bmesh`), Node.js 22 `node --test`, Python 3 Pillow + `build_standalone.py`, headless Chrome CDP.

**Spec:** `docs/superpowers/specs/2026-12-30-quality-season-props-hero-design.md`

## Global Constraints

- Zero numeric/management mechanics (no coins, fares, scores, or progress bars).
- All new VFX/props strictly preserve render invariants: new props use `_NoCast` (0 shadow triangles) + static batching; umbrellas & snow footprints use `castShadow = false`, `receiveShadow = false`, `raycast = () => {}`; snow footprints also set `depthWrite = false`.
- Never assign PMREM `envMap` to `MeshLambertMaterial`; never toggle `.visible` on scene `PointLight`/`SpotLight` at runtime.
- Preserve existing original 2D watercolor portraits & postcards untouched; baseline `spring` + `day` + `clear` must pass `scripts/measure_frame.py --strict`.
- Inline `export` syntax only; keep `JS_ORDER_3D` and `JS_ORDER_SS` synchronized in `build_standalone.py`; backward-compatible with v4 saves.
- PowerShell 5.1 shell syntax (`;` + `$LASTEXITCODE`, never `&&`/`||`); update `HANDOFF.md` via `scripts/update_handoff.mjs` before pushing.

## Review Focus

1. **Manual quality lock vs compact mode & high frame spikes**: Locking `'high'` or `'lite'` must prevent `recordFrame(80)` from downgrading and `recordFrame(12)` from upgrading; switching back to `'auto'` must cleanly resume adaptive scaling and re-apply compact mode cap when active.
2. **Legacy v4 save compatibility**: Deserializing a save missing `prefs.qualityMode` and `prefs.seasonMode` (or containing invalid strings) must gracefully default to `'auto'` and `'spring'` without throwing or corrupting existing prefs.
3. **Zero-shadow / zero-raycast discipline on new props & villager weather VFX**: All 3 new Blender GLBs must have `0` shadow-casting triangles (`_NoCast`), valid GLB structure under 260 tris each, and umbrellas/footprints must never cast shadows or intercept pointer raycasts.
4. **Possessed villager hiding & rebuild cleanup**: When a villager is possessed (`v === this.possessedVillager`), their umbrella must be hidden (zero-scaled); calling `rebuildCritters()` must cleanly dispose umbrella and footprint geometries/materials without leaking or throwing.
5. **Season + Day/Clear visual baseline & Demo asset inclusion**: Default `'spring'` tint must be neutral `[1, 1, 1]` so existing watercolor calibration stays untouched, and all 3 new Ch1 props must be included in both `web-preview` and `web-demo` bundles.

---

### Task 1: Manual Quality Tier Selector (`AdaptiveQualityGovernor` + Prefs + Settings UI)

**Files:**
- Modify: `js/motionAndQuality.js`
- Modify: `js/worldState.js`
- Modify: `js/appInput.js`
- Modify: `js/main.js`
- Modify: `index.html`
- Modify: `style.css`
- Test: `tests/motion-and-quality.test.mjs`, `tests/save-migration-and-slots.test.mjs`

**Interfaces:**
- Produces:
  - `QUALITY_MODES = ['auto', 'high', 'balanced', 'lite']`
  - `normalizeQualityMode(raw) -> 'auto' | 'high' | 'balanced' | 'lite'`
  - `AdaptiveQualityGovernor.setQualityMode(mode, autoInitialTier?) -> { changed, tier, label, mode, isManual, ...profile }`
  - `WorldState.prefs.qualityMode` (`'auto'` default)
  - `DioramaApp.setQualityMode(mode, save?)`

- [ ] **Step 1: Write failing tests for manual quality lock, auto resume, compact interaction, and pref migration**
  - Add unit tests in `tests/motion-and-quality.test.mjs` (or create if absent) asserting `normalizeQualityMode`, manual lock `'high'` ignores 20 consecutive 80ms frames, manual lock `'lite'` ignores 200 consecutive 12ms frames, switching back to `'auto'` resumes adaptation and respects `compactMode`, and `WorldState.mergePrefs` defaults missing/invalid `qualityMode` to `'auto'`.
- [ ] **Step 2: Run test to verify RED**
  - Run: `node --test tests\motion-and-quality.test.mjs`
  - Expected: FAIL (`normalizeQualityMode` / `setQualityMode` not defined).
- [ ] **Step 3: Implement `normalizeQualityMode`, `AdaptiveQualityGovernor.setQualityMode`, `WorldState.prefs.qualityMode`, and `#sel-quality-mode` UI wiring**
  - Update `js/motionAndQuality.js`, `js/worldState.js`, `index.html`, `style.css`, `js/appInput.js`, and `js/main.js`.
- [ ] **Step 4: Run tests to verify GREEN**
  - Run: `node --test tests\motion-and-quality.test.mjs tests\save-migration-and-slots.test.mjs`
  - Expected: PASS.

---

### Task 2: 3 New Matte Faceted Blender Miniature Props

**Files:**
- Create: `scripts/blender/build_extra_props.py`
- Create: `assets/models/prop_corner_postbox.glb`
- Create: `assets/models/prop_fishing_pier.glb`
- Create: `assets/models/prop_hillside_jizo.glb`
- Modify: `js/modelRegistry.js`
- Modify: `js/meshBuilder.js`
- Modify: `js/main.js`
- Test: `tests/glb-pipeline.test.mjs`

**Interfaces:**
- Produces:
  - Registered Ch1 model IDs: `'prop_corner_postbox'`, `'prop_fishing_pier'`, `'prop_hillside_jizo'` (`demoLocked: false`).
  - `_NoCast` naming on every exported mesh so `castShadow` is automatically `false`.

- [ ] **Step 1: Add failing GLB pipeline & shadow-budget contract tests for the 3 new props**
  - In `tests/glb-pipeline.test.mjs`, assert all 3 GLBs are registered (`demoLocked: false`), exist on disk, parse cleanly, each has `<= 260` tris and `0` shadow-casting tris (all mesh names contain `_NoCast`).
- [ ] **Step 2: Run test to verify RED**
  - Run: `node --test tests\glb-pipeline.test.mjs`
  - Expected: FAIL (models not registered / files missing).
- [ ] **Step 3: Author `scripts/blender/build_extra_props.py`, execute in Blender Lab MCP, visually inspect studio renders**
  - Generate `prop_corner_postbox.glb`, `prop_fishing_pier.glb`, `prop_hillside_jizo.glb` using existing `shiooto_*` materials (`sheen: 0`, matte faceted planes) and render studio preview strip to `tmp/blender_extra_props.png`. Visually verify via `read_file`.
- [ ] **Step 4: Register in `js/modelRegistry.js`, integrate placement in `js/meshBuilder.js` & dev reload in `js/main.js`**
  - `prop_corner_postbox`: ~26% of quiet Lv.1 stone roads adjacent to a house/station;
  - `prop_fishing_pier`: ~10% of calm Lv.1 shore water tiles in `_mbAddCoastalShoreDecor` (disjoint `rType` band from `prop_fishing_boat`);
  - `prop_hillside_jizo`: ~28% of quiet Lv.2/Lv.3 highland stone roads away from crossings/festival/sakura approach.
- [ ] **Step 5: Run tests to verify GREEN**
  - Run: `node --test tests\glb-pipeline.test.mjs`
  - Expected: PASS.

---

### Task 3: Seasonal Palette & Atmosphere System (`spring / summer / autumn / winter`)

**Files:**
- Modify: `js/meshMaterials.js`
- Modify: `js/atmosphere.js`
- Modify: `js/sharedUi.js`
- Modify: `js/worldState.js`
- Modify: `js/appInput.js`
- Modify: `js/main.js`
- Modify: `index.html`
- Test: `tests/season-and-villager-weather.test.mjs`

**Interfaces:**
- Produces:
  - `SEASON_CYCLE_SEQ = ['spring', 'summer', 'autumn', 'winter']`
  - `SEASON_LABELS`
  - `SEASON_PRESETS` (`grassTint`, `foliageTint`, `waterTint`, `sunTint`, `skyTint`)
  - `normalizeSeasonMode(raw) -> 'spring' | 'summer' | 'autumn' | 'winter'`
  - `applySeasonMaterialTints(assets, grassHexOrCol, foliageHexOrCol)` in `js/meshMaterials.js`
  - `AtmosphereSystem.setSeasonMode(mode, instant?)`
  - `DioramaApp.setSeasonMode(mode, instant?)`
  - `computeNextCycleStep(curTime, curWeather, cycleMode, curSeason?)` returning `{ ..., seasonMode, seasonChanged }`

- [ ] **Step 1: Write failing tests for seasonal presets, normalization, cycle stepping, and save backward compatibility**
  - Create `tests/season-and-villager-weather.test.mjs` covering `SEASON_PRESETS` (verifying `'spring'` has neutral `#ffffff` tint), `normalizeSeasonMode`, `computeNextCycleStep` cycling `seasonMode` on `'season'` and `'both'`, and `WorldState` v4 fallback to `'spring'`.
- [ ] **Step 2: Run test to verify RED**
  - Run: `node --test tests\season-and-villager-weather.test.mjs`
  - Expected: FAIL (`SEASON_CYCLE_SEQ` / `normalizeSeasonMode` missing).
- [ ] **Step 3: Implement seasonal presets, zero-rebuild material tinting, atmosphere lerping, UI `#season-seg`, and prefs wiring**
  - Update `js/sharedUi.js`, `js/meshMaterials.js`, `js/atmosphere.js`, `js/worldState.js`, `index.html`, `js/appInput.js`, `js/main.js`.
- [ ] **Step 4: Run tests to verify GREEN**
  - Run: `node --test tests\season-and-villager-weather.test.mjs tests\save-migration-and-slots.test.mjs`
  - Expected: PASS.

---

### Task 4: Weather × Villager Ecological Reactions (Umbrellas, Snow Footprints, Sunset Sea-Gazing)

**Files:**
- Modify: `js/uxHelpers.js`
- Modify: `js/trainModels.js`
- Modify: `js/trainSystem.js`
- Test: `tests/season-and-villager-weather.test.mjs`

**Interfaces:**
- Produces:
  - `shouldVillagerHoldUmbrella(v, weatherMode) -> boolean`
  - `stepVillagerBehavior(v, dt, time, env, rng)` supporting `env.weatherMode`, `env.timeMode`, `v.hasSeaView`, `v.seaYaw`, returning `holdingUmbrella` and `'gaze'` action.
  - `createVillagerUmbrellaGeometry()` in `js/trainModels.js`.
  - `TrainAndLifeSystem.villagerUmbrellaInst` & `TrainAndLifeSystem.villagerFootprintInst` (both `castShadow = false`, `receiveShadow = false`, `raycast = () => {}`; footprints `depthWrite = false`).

- [ ] **Step 1: Add failing tests for rain umbrella behavior, sunset sea-gazing, and snow footprint emission**
  - Append deterministic tests to `tests/season-and-villager-weather.test.mjs`.
- [ ] **Step 2: Run test to verify RED**
  - Run: `node --test tests\season-and-villager-weather.test.mjs`
  - Expected: FAIL (`shouldVillagerHoldUmbrella` not defined / `'gaze'` not triggered).
- [ ] **Step 3: Implement behavior hooks in `js/uxHelpers.js`, umbrella geometry in `js/trainModels.js`, and instanced umbrella + ring-buffered snow footprints in `js/trainSystem.js`**
  - Ensure possessed villager hides its umbrella, and `rebuildCritters` resets/disposes both instanced pools cleanly.
- [ ] **Step 4: Run tests to verify GREEN**
  - Run: `node --test tests\season-and-villager-weather.test.mjs`
  - Expected: PASS.

---

### Task 5: Re-render 2K Intro Hero Cover Art (All 16 Blender Assets), Full Verification & Push

**Files:**
- Modify: `scripts/render_intro_hero.mjs`
- Regenerate: `assets/intro/intro_hero_3d.jpg`, `js/introArtData.js`
- Update: `HANDOFF.md`

- [ ] **Step 1: Upgrade `scripts/render_intro_hero.mjs` to ensure all 16 Blender GLBs are loaded & showcase rich coastal Machiya + props**
- [ ] **Step 2: Build standalone/web preview (`python scripts/build_web_releases.py --demo-version demo-v0.1.0`), run `node scripts/render_intro_hero.mjs`, run `python pack_intro_art.py`, visually inspect `assets/intro/intro_hero_3d.jpg`**
- [ ] **Step 3: Rebuild final dual Web releases (`python scripts/build_web_releases.py --demo-version demo-v0.1.0`) so updated `introArtData.js` is bundled into both `web-preview` and `web-demo`**
- [ ] **Step 4: Full verification suite**
  - Run full unit tests: `node --test tests\*.test.mjs` (100% PASS)
  - Run WebGL smoke test + strict metrics: `node scripts/smoke_test.mjs --standalone --strict-metrics` (100% PASS)
  - Visually inspect real-GPU captures of new props, autumn/winter seasons, rain umbrellas, snow footprints, and new 2K hero cover.
- [ ] **Step 5: Update `HANDOFF.md` via `node scripts/update_handoff.mjs`, commit cleanly, and push to `origin/main`**
