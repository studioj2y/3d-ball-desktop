# Papercraft Tier-1 Polish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Absorb the three highest-ROI, non-conflicting craft upgrades from `xikhar-papercraft` into Shio-oto Diorama: (1) restrained SFX mixing discipline + surface-aware first-person possession footsteps, (2) micro-world atmospheric polish (near-camera particle culling, daytime drifting sea cloud shadows, resting petals/snowflakes, daytime chimney smoke), and (3) deterministic visual QA image metrics wired into the headless WebGL smoke test.

**Architecture:** All three upgrades integrate cleanly into the newly modularized architecture with zero external npm/Python dependencies and full backward compatibility across browser ESM, standalone bundles (`JS_ORDER_3D` and `JS_ORDER_SS`), desktop PyWebView, and existing unit tests. Pure math/policy functions are exported for deterministic TDD testing before runtime wiring.

**Tech Stack:** Vanilla ES Modules, Three.js r160, Web Audio API, Node.js 22 (`node:test`), Python 3 (`numpy` 2.2 + `Pillow` 12.3).

**Spec:** User-approved Tier-1 selection (2026-12-21) referencing `xikhar-papercraft` (`sound.md` §1/§4/§6, `motion.md` §9/§12, `measure.py`).

## Global Constraints

- **No numeric game mechanics:** Zero currencies, scores, ratings, or progress bars.
- **Render & aesthetic invariants:** Preserve high-key pale-watercolor + colored-pencil coastal aesthetic (bright daytime, coherent Day/Sunset/Night relighting); every new particle/cloud-shadow/smoke mesh MUST set `castShadow = false`, `receiveShadow = false`, `depthWrite = false`, and `raycast = () => {}`; zero per-frame object allocations in hot update loops.
- **Bundler compatibility (`build_standalone.py`):**
  - Keep module-unique private prefixes (`_ae`/`_AE_` in `audioEngine.js`, `_atm`/`_ATM_` in `atmosphere.js`, `_se`/`_SE_` in `sceneEffects.js`) — zero top-level symbol collisions across `JS_ORDER_3D` and `JS_ORDER_SS`.
  - Never use standalone `export { a, b };` (without `from`); use `export function/const/class`.
  - Optional new parameters on `AtmosphereSystem.update` and `SceneEffectsSystem.update` MUST default safely (`= null`) so `js/spriteStack/pixel3dCam.js` and existing unit tests remain 100% compatible.
  - After every task, BOTH `JS_ORDER_3D` and `JS_ORDER_SS` standalone bundles must build and parse cleanly via Node `vm.Script`.
- **Testing & Git:** Follow TDD for all new logic; run `node --test tests\*.test.mjs` after every task (0 failures). Work directly on `main` (per user global rule); commit each task cleanly.
- **Windows PowerShell 5.1:** Use `;` instead of `&&`.

## Review Focus

1. **SFX soft-knee limiter isolation & BGM clarity (`js/audioEngine.js`):** `sfxBus → sfxLimiter (WaveShaperNode) → sfxGain → masterGain` must keep `musicGain` and `ambientGain` completely off the SFX limiter (no ducking/pumping of BGM), handle environments without `StereoPannerNode`, and release `_activeSfxVoices` cleanly without leaking voice slots even when `dispose()` is called mid-playback.
2. **Footstep firing discipline (`js/trainSystem.js`, `js/main.js`):** Possession footsteps must fire ONLY during active first-person walking (`ps.phase === 'walk' && !ps.yieldAtCrossing && v.action === 'walk'`), never while waiting at stations, riding trains, stopped for photos/emotes, yielding at crossings, or in overview mode.
3. **Near-camera particle culling & resting-particle height safety (`js/atmosphere.js`, `js/sceneEffects.js`):** Particles inside `innerDist` of `cameraPos` must scale cleanly to `0` without NaN matrices; resting petals/snowflakes must sit strictly on valid tile/water surfaces (`>= WATER_Y + 0.03`), reset cleanly on `setWeatherMode` switches (e.g. `sakura → rain` clears resting state immediately so rain streaks never rest flat on ground!), and never leak `restTimer` into rain mode.
4. **Daytime-only cloud shadows & chimney smoke (`js/atmosphere.js`):** Cloud shadows must stay inside `BOTTLE_RADIUS`, never Z-fight or clip tiered cliffs (`y = WATER_Y + 0.025`), fade cleanly to invisible (`visible = false`) at sunset/night; chimney smoke must rest at night (`visible = false`), sync whenever tiles change (`syncTownLights`), and stay strictly `castShadow = false, receiveShadow = false, depthWrite = false`.
5. **Visual QA metrics calibration & smoke-test resilience (`scripts/measure_frame.py`, `scripts/smoke_test.mjs`):** Calibrated profiles (`day`, `sunset`, `night`) must PASS on healthy current renders while deterministically catching synthetic regressions (clipped whites, neon plastic green, flat/unblurred DoF); `smoke_test.mjs` must still clean up browser/server/temp dirs even if `measure_frame.py` fails under `--strict-metrics`.

---

### Task 1: Restrained Audio Mixing Discipline & Possession Surface Footsteps

**Files:**
- Modify: `js/audioEngine.js`
- Modify: `js/trainSystem.js`
- Modify: `js/possessionController.js` (initialize `stepAccum = 0, stepIndex = 0` on possession start)
- Modify: `js/main.js` (wire `onPossessFootstep` callback)
- Create: `tests/audio-discipline.test.mjs`

**Interfaces:**
- Produces in `js/audioEngine.js`:
  - `export const AUDIO_FOOTSTEP_SURFACES` (`grass`, `path`, `wood`, `water` — with `{ bedHz, bedQ, modes, lpHz, knock, gain }`)
  - `export function computeSpatialAttenuation(distance, falloff = 9)` → `{ gain, air, audible }`
  - `export function pickFootstepSurface(tile)` → `'wood' | 'path' | 'grass' | 'water'`
  - `export function computeSoftKneeSample(x, knee = 0.6)` → number in `[-1, 1]`
  - `export function computeFootstepPitchFactor(foot, seed = 0)` → finite positive pitch multiplier
  - `AudioEngine` additions:
    - `this.sfxBus`, `this.sfxLimiter`, `this._activeSfxVoices = 0`, `this.maxSfxVoices = 10`
    - `AudioEngine.prototype.playFootstep(surface = 'path', foot = 0, seed = 0)` → boolean (whether a footstep voice fired)
    - `AudioEngine.prototype.dispose()` resets `_lastSeagullAt = -Infinity`, `_lastFireflyAt = -Infinity`, `_activeSfxVoices = 0`

- [ ] **Step 1: Write failing tests in `tests/audio-discipline.test.mjs`**

Test:
1. `computeSpatialAttenuation(0, 9)` → `gain === 1, air === 0, audible === true`; at `distance === 9` → `gain === 0.5, audible === true`; at `distance === 24` (> `2.4 * 9`) → `audible === false, gain === 0` (silence cutoff!).
2. `pickFootstepSurface`: `null` or water `{ level: 0, road: false }` → `'water'`; Taiko bridge `{ level: 0, road: true }` → `'wood'`; stone road `{ level: 1, road: true }` → `'path'`; land without road `{ level: 2, road: false }` → `'grass'`.
3. `computeSoftKneeSample`: linear inside `[-0.6, 0.6]`, smoothly compressed above `0.6`, odd-symmetric (`f(-x) === -f(x)`), bounded strictly `< 1.0` even for large inputs (`x = 5`).
4. `computeFootstepPitchFactor`: deterministic for same `(foot, seed)`, alternates lower/higher bias between `foot = 0` and `foot = 1`, stays within `[0.85, 1.15]`.
5. Mocked Web Audio `AudioEngine`: `unlock()` builds `sfxBus → sfxLimiter (WaveShaperNode) → sfxGain → masterGain` while `musicGain` connects directly to `masterGain` (NOT through `sfxLimiter`); `playFootstep('wood', 0, 1)` & `playFootstep('path', 1, 2)` return `true` and schedule nodes without throwing; returns `false` when `!sfxEnabled` or voice cap reached; `dispose()` resets `_activeSfxVoices = 0`, `_lastSeagullAt = -Infinity`, `_lastFireflyAt = -Infinity`.
6. Possession walking in `TrainAndLifeSystem`: stepping a possessed villager along a multi-tile road invokes `callbacks.onPossessFootstep(surface, foot, seed)` with alternating `foot` and `'path'`/`'wood'` surface; does NOT fire while waiting at a station (`waitStation`) or riding a train (`ride`).

- [ ] **Step 2: Run test to verify RED**: `node --test tests\audio-discipline.test.mjs`
- [ ] **Step 3: Implement in `js/audioEngine.js`, `js/possessionController.js`, `js/trainSystem.js`, `js/main.js`**
- [ ] **Step 4: Run `node --test tests\*.test.mjs`, `python build_standalone.py`, and Node `vm.Script` check on both 3D & SS bundles**
- [ ] **Step 5: Commit**: `feat(audio): add soft-knee SFX limiter, spatial attenuation helpers, and possession footsteps`

---

### Task 2: Micro-World Atmospheric Polish (Near-Camera Cull, Cloud Shadows, Resting Petals/Snow, Daytime Chimney Smoke)

**Files:**
- Modify: `js/atmosphere.js`
- Modify: `js/sceneEffects.js`
- Modify: `js/main.js`
- Create: `tests/atmosphere-polish.test.mjs`

**Interfaces:**
- Produces in `js/atmosphere.js`:
  - `export function computeNearCameraScale(px, py, pz, camPos, innerDist = 0.75, outerDist = 1.65)` → number in `[0, 1]`
  - `export function computeCloudShadowOpacity(nightAmt, sunsetAmt)` → number in `[0, 0.12]` (0 at sunset/night)
  - `export function computeChimneySmokeOpacity(nightAmt, sunsetAmt)` → number in `[0, 0.45]` (0 at night)
  - `export function pickChimneyPositions(state, maxChimneys = 6)` → array of `{ gx, gz, wx, wy, wz }` on `house` / `onsen` tiles inside bottle
  - `AtmosphereSystem` additions:
    - `this.cloudShadowInst` (5 soft radial-gradient sea-level cloud shadow blotches, `y = WATER_Y + 0.025`, `castShadow = false`, `receiveShadow = false`, `depthWrite = false`, `raycast = () => {}`)
    - `this.chimneyAnchors` + `this.syncChimneys(state)` (called from `syncTownLights(state)`)
    - `this.chimneySmokeInst` (pre-allocated 24-slot `InstancedMesh`, warm-cream puffs, `castShadow = false`, `receiveShadow = false`, `depthWrite = false`, `raycast = () => {}`)
    - Resting petal/snowflake state (`restTimer`, `restDuration`) on `this.weatherParticles`, reset immediately in `setWeatherMode(mode)`
    - Updated `update(dt, time, cameraPos = null, state = null)` (fully backward compatible with 2-arg calls!)
- Updates in `js/sceneEffects.js`:
  - `update(dt, timeMode, activeScenes, state, audio, weatherMode = 'clear', cameraPos = null)` applies `computeNearCameraScale` to `sakuraStreamInst` and `onsenSteamInst` and briefly rests landed sakura stream petals (`restTimer` ~1.5s) before shrinking out.
- Updates in `js/main.js`:
  - Pass `this.camera?.position` and `this.state` into `this.atmosphere.update(dt, this.elapsedTime, this.camera?.position, this.state)` and `this.camera?.position` into `this.sceneEffects?.update(..., this.camera?.position)`.

- [ ] **Step 1: Write failing tests in `tests/atmosphere-polish.test.mjs`**

Test:
1. `computeNearCameraScale`: returns `1` when `camPos` is null; returns `0` when distance `<= innerDist`; returns `1` when distance `>= outerDist`; smoothly monotonic in `(0, 1)` between `innerDist` and `outerDist`.
2. `computeCloudShadowOpacity`: positive (`~0.10–0.12`) at day (`nightAmt=0, sunsetAmt=0`), `0` at sunset (`sunsetAmt=1`) and night (`nightAmt=1`).
3. `computeChimneySmokeOpacity`: positive at day and gentle at sunset, `0` at full night (`nightAmt=1`).
4. `pickChimneyPositions`: picks rooftops on `house` and `onsen` tiles inside bottle, respects `maxChimneys` cap and minimum spacing, ignores water/non-house/non-onsen tiles, deterministic for identical `state`.
5. `AtmosphereSystem` runtime verification (with `registerHooks` Three.js mapping):
   - `cloudShadowInst` and `chimneySmokeInst` strictly have `castShadow === false`, `receiveShadow === false`, `material.depthWrite === false`.
   - At night (`timeMode = 'night'`, converged), both `cloudShadowInst.visible === false` and `chimneySmokeInst.visible === false`; at day with houses synced via `syncTownLights(state)`, `cloudShadowInst.visible === true` and chimney smoke puffs spawn and stay inside `maxCount = 24`.
   - Weather petal reaching surface height enters resting state (`restTimer > 0`) instead of teleporting immediately, shrinks toward end of rest, and switching `setWeatherMode('rain')` clears all resting timers immediately.
   - Passing a close `cameraPos` right on top of a weather particle scales that instance's matrix to `0` (determinant / column norm `=== 0`)!
6. `SceneEffectsSystem` near-camera cull: passing `cameraPos` directly on an active sakura stream petal or onsen steam puff scales it down to `0` without throwing.

- [ ] **Step 2: Run test to verify RED**: `node --test tests\atmosphere-polish.test.mjs`
- [ ] **Step 3: Implement in `js/atmosphere.js`, `js/sceneEffects.js`, `js/main.js`**
- [ ] **Step 4: Run `node --test tests\*.test.mjs`, `python build_standalone.py`, and Node `vm.Script` check on both 3D & SS bundles**
- [ ] **Step 5: Commit**: `feat(atmosphere): add near-camera particle cull, daytime sea cloud shadows, resting petals/snow, and chimney smoke`

---

### Task 3: Objective Visual QA Metrics Gate (`scripts/measure_frame.py` + `scripts/smoke_test.mjs`)

**Files:**
- Create: `scripts/measure_frame.py`
- Modify: `scripts/smoke_test.mjs` (invoke `scripts/measure_frame.py` on captured screenshots, print metric summary, save `metrics.json`, support `--no-metrics` and `--strict-metrics`)
- Create: `tests/measure-frame.test.mjs`

**Interfaces:**
- `scripts/measure_frame.py` CLI:
  - `python scripts/measure_frame.py <image.png> [--profile day|sunset|night] [--json <out.json>|-] [--strict]`
  - JSON output schema: `{ file, profile, width, height, metrics: { lumaP5, lumaP50, lumaP95, lumaMean, clipPct, satMean, greenPct, shadowWarmth, highlightWarmth, cornerCentre, focusCentre, focusHeight, peakBlur, dofSpread }, gates: { [key]: { status: "PASS"|"WARN", value, min, max, hint } }, warnCount, ok }`
  - Exit code: `0` normally (or when `warnCount === 0` under `--strict`), `1` when `--strict` and `warnCount > 0` (or invalid input file).
- `scripts/smoke_test.mjs` additions:
  - Runs `scripts/measure_frame.py` on `01_day_clear.png` (`day`), `02_sunset_rain.png` (`sunset`), `03_night_snow.png` (`night`) unless `--no-metrics` is passed.
  - Writes combined results to `<outDir>/metrics.json` and logs a concise table row per shot in the smoke summary.
  - Under `--strict-metrics`, fails the smoke test if any shot has `warnCount > 0`.

- [ ] **Step 1: Write failing tests in `tests/measure-frame.test.mjs`**

Test (using temp PNGs generated deterministically via Python Pillow in `os.tmpdir()` and cleaned in `finally`):
1. Determinism: running `scripts/measure_frame.py --json -` twice on the same synthetic diorama image returns bitwise-identical metric values.
2. Neon plastic green image (`rgb(20, 240, 20)`) triggers `gates.greenPct.status === 'WARN'` under `day` profile and exits `1` under `--strict`.
3. Blown-out pure white image (`rgb(255, 255, 255)`) triggers `gates.clipPct.status === 'WARN'` and `lumaP95 >= 0.99`.
4. Synthetic tilt-shift image (crisp high-frequency pattern in middle 40% band, heavily Gaussian-blurred top & bottom 30%) produces strictly higher `dofSpread` and `focusCentre` near `0.5` compared to a uniformly sharp image.

- [ ] **Step 2: Run test to verify RED**: `node --test tests\measure-frame.test.mjs`
- [ ] **Step 3: Implement `scripts/measure_frame.py` and calibrate profile thresholds (`day`, `sunset`, `night`) against the real screenshots in `tmp/smoke/`**
- [ ] **Step 4: Wire metrics step into `scripts/smoke_test.mjs` (`--no-metrics`, `--strict-metrics`, `metrics.json`, summary table)**
- [ ] **Step 5: Run `node --test tests\*.test.mjs`, `python build_standalone.py`, and `node scripts\smoke_test.mjs --standalone --strict-metrics` — confirm ALL checks + ALL 3 visual metric gates PASS!**
- [ ] **Step 6: Commit**: `test(visual-qa): add deterministic frame metrics gate and integrate into WebGL smoke test`
