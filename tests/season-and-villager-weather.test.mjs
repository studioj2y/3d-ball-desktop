import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import * as THREE from '../vendor/three.module.min.js';
import {
  SEASON_CYCLE_SEQ,
  SEASON_LABELS,
  normalizeSeasonMode,
  computeNextCycleStep,
} from '../js/sharedUi.js';
import { WorldState } from '../js/worldState.js';
import {
  stepVillagerBehavior,
  shouldVillagerHoldUmbrella,
  shouldEmitSnowFootprint,
} from '../js/uxHelpers.js';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'three') {
      return {
        url: new URL('../vendor/three.module.min.js', import.meta.url).href,
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

const { SEASON_PRESETS, AtmosphereSystem } = await import('../js/atmosphere.js');
const { applyWatercolorToon, applySeasonMaterialTints, _getStaticTintTexMat, _getStaticFlatMat } = await import('../js/meshMaterials.js');

test('SEASON_CYCLE_SEQ, SEASON_LABELS, and normalizeSeasonMode cover all 4 seasons with spring default', () => {
  assert.deepEqual(SEASON_CYCLE_SEQ, ['spring', 'summer', 'autumn', 'winter']);
  for (const s of SEASON_CYCLE_SEQ) {
    assert.ok(typeof SEASON_LABELS[s] === 'string' && SEASON_LABELS[s].length > 0, `missing label for ${s}`);
    assert.ok(SEASON_PRESETS[s], `missing SEASON_PRESETS for ${s}`);
    assert.ok(SEASON_PRESETS[s].grassTint, `missing grassTint for ${s}`);
    assert.ok(SEASON_PRESETS[s].foliageTint, `missing foliageTint for ${s}`);
    assert.ok(SEASON_PRESETS[s].waterTint, `missing waterTint for ${s}`);
  }
  // Baseline spring must remain neutral white [1,1,1] so calibrated high-key watercolor baseline stays untouched
  assert.equal(SEASON_PRESETS.spring.grassTint.getHex(), 0xffffff);
  assert.equal(SEASON_PRESETS.spring.foliageTint.getHex(), 0xffffff);

  assert.equal(normalizeSeasonMode('autumn'), 'autumn');
  assert.equal(normalizeSeasonMode('winter'), 'winter');
  assert.equal(normalizeSeasonMode('monsoon'), 'spring');
  assert.equal(normalizeSeasonMode(undefined), 'spring');
});

test('computeNextCycleStep advances seasonMode along with weather on season and both cycle modes', () => {
  const s1 = computeNextCycleStep('day', 'sakura', 'season', 'spring');
  assert.equal(s1.seasonMode, 'summer');
  assert.equal(s1.seasonChanged, true);
  assert.equal(s1.weatherMode, 'clear');

  const s2 = computeNextCycleStep('night', 'clear', 'both', 'summer');
  assert.equal(s2.timeMode, 'day');
  assert.equal(s2.seasonMode, 'autumn');
  assert.equal(s2.seasonChanged, true);

  const s3 = computeNextCycleStep('day', 'sakura', 'time', 'autumn');
  assert.equal(s3.timeMode, 'sunset');
  assert.equal(s3.seasonMode, 'autumn');
  assert.equal(s3.seasonChanged, false);
});

test('WorldState.mergePrefs persists valid seasonMode and defaults missing v4 saves to spring', () => {
  const st = new WorldState('test_season_prefs');
  st.initBlank();
  assert.equal(st.prefs.seasonMode, 'spring');
  assert.equal(st.mergePrefs({}).seasonMode, 'spring');
  assert.equal(st.mergePrefs({ seasonMode: 'invalid' }).seasonMode, 'spring');
  assert.equal(st.mergePrefs({ seasonMode: 'autumn' }).seasonMode, 'autumn');
  assert.equal(st.mergePrefs({ seasonMode: 'winter' }).seasonMode, 'winter');
});

test('AtmosphereSystem.setSeasonMode and applySeasonMaterialTints smoothly tint grass/foliage without creating draw calls', () => {
  const scene = new THREE.Scene();
  const waterMat = new THREE.MeshLambertMaterial({ color: '#ffffff' });
  const grassSample = applyWatercolorToon(new THREE.MeshLambertMaterial({ color: '#92c46e' }), { grassMode: true, toneProfile: 'foliage' });
  grassSample.userData.tintMapKey = 'test_grass_map';
  const assets = { mats: { grass1: grassSample }, setNightGlow() {} };
  const grassBatchMat = _getStaticTintTexMat(grassSample);
  const foliageBatchMat = _getStaticFlatMat('foliage', false);
  const woodBatchMat = _getStaticFlatMat('wood', false);

  const atmo = new AtmosphereSystem(scene, assets, waterMat);
  assert.equal(atmo.seasonMode, 'spring');

  atmo.setSeasonMode('autumn', true);
  assert.equal(atmo.seasonMode, 'autumn');
  atmo.update(0.1, 1.0);

  // Autumn should warm grass/foliage away from pure white while keeping wood neutral
  assert.notEqual(grassBatchMat.color.getHex(), 0xffffff);
  assert.notEqual(foliageBatchMat.color.getHex(), 0xffffff);
  assert.equal(woodBatchMat.color.getHex(), 0xffffff);

  // Reset back to spring restores neutral white cleanly
  atmo.setSeasonMode('spring', true);
  atmo.update(0.1, 2.0);
  assert.equal(grassBatchMat.color.getHex(), 0xffffff);
  assert.equal(foliageBatchMat.color.getHex(), 0xffffff);

  // Direct helper smoke check
  applySeasonMaterialTints(assets, new THREE.Color('#eef4f8'), new THREE.Color('#e8f0f6'));
  assert.equal(grassBatchMat.color.getHex(), 0xeef4f8);
  applySeasonMaterialTints(assets, new THREE.Color('#ffffff'), new THREE.Color('#ffffff'));
});

test('shouldVillagerHoldUmbrella and rain behavior speed up walk, skip photo/drink, and hold umbrella', () => {
  const v = {
    action: 'walk',
    actionAge: 0,
    actionTimer: 0.05,
    speed: 0.4,
    walkDist: 0,
    isChild: false,
    hasSeaView: false,
  };
  assert.equal(shouldVillagerHoldUmbrella(v, 'rain'), true);
  assert.equal(shouldVillagerHoldUmbrella(v, 'clear'), false);
  assert.equal(shouldVillagerHoldUmbrella(v, 'snow'), false);

  // In rain, walking advances ~1.12x faster and never transitions into photo or drink
  const beforeDist = v.walkDist;
  const res = stepVillagerBehavior(v, 0.04, 1.0, { weatherMode: 'rain', timeMode: 'day' }, () => 0.1);
  assert.equal(res.holdingUmbrella, true);
  assert.ok(v.walkDist - beforeDist > 0.04 * 0.4 * 1.08, 'rain walk should be slightly brisker');

  // Trigger transition in rain -> should stay walk or emote, NEVER photo/drink
  for (let i = 0; i < 10; i++) {
    v.action = 'walk';
    v.actionTimer = 0.01;
    stepVillagerBehavior(v, 0.05, i, { weatherMode: 'rain', timeMode: 'day' }, () => (i % 5) * 0.19);
    assert.notEqual(v.action, 'photo', 'villager holding umbrella in rain should not take photos');
    assert.notEqual(v.action, 'drink', 'villager holding umbrella in rain should not drink');
  }
});

test('sunset coastal villagers can enter gaze action facing sea and emit warm sunset emotes', () => {
  const v = {
    action: 'walk',
    actionAge: 0,
    actionTimer: 0.01,
    speed: 0.36,
    walkDist: 0,
    isChild: false,
    hasSeaView: true,
    seaYaw: Math.PI * 0.5,
  };
  // High roll picks gaze during sunset with sea view
  stepVillagerBehavior(v, 0.05, 2.0, { weatherMode: 'clear', timeMode: 'sunset' }, () => 0.92);
  assert.equal(v.action, 'gaze');
  const res = stepVillagerBehavior(v, 1.0, 3.0, { weatherMode: 'clear', timeMode: 'sunset' }, () => 0.1);
  assert.ok(['🌇', '✨', '🌊'].includes(res.emoteEmoji), `expected sunset gaze emote, got ${res.emoteEmoji}`);
});

test('shouldEmitSnowFootprint triggers only during snow while walking beyond stride threshold', () => {
  assert.equal(shouldEmitSnowFootprint('clear', 'walk', 0.25), false);
  assert.equal(shouldEmitSnowFootprint('rain', 'walk', 0.25), false);
  assert.equal(shouldEmitSnowFootprint('snow', 'photo', 0.25), false);
  assert.equal(shouldEmitSnowFootprint('snow', 'walk', 0.05), false);
  assert.equal(shouldEmitSnowFootprint('snow', 'walk', 0.18), true);
});
