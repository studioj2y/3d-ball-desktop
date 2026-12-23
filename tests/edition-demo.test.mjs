import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { WorldState } from '../js/worldState.js';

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
import {
  getEditionConfig,
  isDemoEdition,
  isToolAllowedInEdition,
  setEditionOverrideForTest,
  DEMO_CHAPTER1_WISH_IDS,
  DEMO_LOCKED_TOOLS,
} from '../js/editionConfig.js';
import {
  isToolUnlocked,
  syncUnlockedTools,
  getUnlockHintText,
  getActiveChapterAndDueWishes,
} from '../js/guidance.js';
import { TravelerStateMachine } from '../js/travelerLogic.js';
import { DesktopBridge } from '../js/desktopBridge.js';

test('default edition is full with empty savePrefix and all tools allowed', () => {
  setEditionOverrideForTest(null);
  const cfg = getEditionConfig();
  assert.equal(cfg.mode, 'full');
  assert.equal(cfg.maxChapter, null);
  assert.equal(cfg.savePrefix, '');
  assert.equal(cfg.allowExport, true);
  assert.equal(cfg.allowMultiSlots, true);
  assert.equal(isDemoEdition(), false);
  for (const id of DEMO_LOCKED_TOOLS) {
    assert.equal(isToolAllowedInEdition(id), true);
  }
});

test('demo edition caps chapter at 1, blocks ch2 tools even under freeBuild/import, isolates savePrefix, and suppresses clue travelers', () => {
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
    assert.equal(isDemoEdition(), true);
    assert.equal(DesktopBridge._resolveSavePrefix(), 'shiooto_demo_');

    const st = new WorldState('demo_test');
    st.loadPreset('bottle');
    st.prefs.freeBuild = true;
    // Place an onsen tile directly as if imported from a full save
    st.getTile(9, 9).level = 1;
    st.getTile(9, 9).building = { type: 'onsen', color: 'wood', variant: 0 };

    assert.equal(isToolUnlocked('house', st), true);
    assert.equal(isToolUnlocked('onsen', st), false);
    assert.equal(isToolUnlocked('shrine', st), false);
    assert.equal(isToolUnlocked('lighthouse', st), false);
    assert.match(getUnlockHintText('onsen'), /完整版/);
    assert.match(getUnlockHintText('shrine'), /完整版/);
    assert.match(getUnlockHintText('lighthouse'), /完整版/);

    st.completedWishes = [...DEMO_CHAPTER1_WISH_IDS];
    const newly = syncUnlockedTools(st, { includeTiles: true });
    assert.equal(newly.includes('onsen'), false);
    assert.equal(isToolUnlocked('onsen', st), false);

    const pacing = getActiveChapterAndDueWishes(st);
    assert.deepEqual(pacing, { chapter: null, dueWishIds: [], demoComplete: true });

    // Clue travelers from ch2/ch3 scenes must never spawn in demo
    st.finaleShown = true;
    const sm = new TravelerStateMachine();
    assert.equal(sm.maybeSpawnClueTraveler(st, 300, { delaySec: 1 }), null);
  } finally {
    setEditionOverrideForTest(null);
  }
});

import { isSceneMechanicUnlocked } from '../js/sceneRules.js';
import { getEligibleWishes, formatWishlistUrl } from '../js/editionConfig.js';
import { getIntroFanItems } from '../js/introScreen.js';
import { getTravelerAvatarUrl } from '../js/travelerArt.js';
const { installAppBuildToolsMethods } = await import('../js/appBuildTools.js');

test('Demo mode locks Ch3 scenes under freeBuild, uses Ch1 intro fan items, filters presets/grow patches, and validates wishlistUrl', () => {
  setEditionOverrideForTest({
    mode: 'demo',
    version: 'demo-v0.1.0',
    maxChapter: 1,
    savePrefix: 'shiooto_demo_',
    wishlistUrl: 'https://store.steampowered.com/app/123456',
  });
  try {
    // Finding #2: Demo intro fan items must stay within Ch1 (never wish_onsen_lighthouse)
    const fan = getIntroFanItems(true);
    assert.equal(fan.length, 3);
    assert.deepEqual(
      fan.map(x => x.id),
      DEMO_CHAPTER1_WISH_IDS
    );

    // Finding #3: freeBuild must NOT unlock Ch3 scene mechanics in Demo
    const st = new WorldState('demo_scene');
    st.loadPreset('bottle');
    st.prefs.freeBuild = true;
    st.scenesUnlocked = true;
    assert.equal(isSceneMechanicUnlocked(st, 'summer_festival'), false);
    assert.equal(isSceneMechanicUnlocked(st, 'starlight_cape'), false);

    // Finding #4: eligible wishes = 3 in Demo; unknown/pruned wishId returns '' (not fallback avatar)
    assert.equal(getEligibleWishes().length, 3);
    assert.equal(getTravelerAvatarUrl('wish_nonexistent_pruned', '3d'), '');

    // Finding #6: valley preset & _applyGrowPatch must not place Demo-locked buildings
    st.loadPreset('valley');
    let lockedCount = 0;
    for (let z = 0; z < st.size; z++) {
      for (let x = 0; x < st.size; x++) {
        const bt = st.getTile(x, z)?.building?.type;
        if (bt && DEMO_LOCKED_TOOLS.includes(bt)) lockedCount++;
      }
    }
    assert.equal(lockedCount, 0, 'valley preset must not place Demo-locked buildings in Demo mode');

    const host = {};
    installAppBuildToolsMethods(host);
    const tile = { level: 1, trackMask: 0, road: false, building: null, nature: null };
    host._applyGrowPatch(tile, { building: { type: 'onsen', color: 'wood', floors: 1, variant: 0 } });
    assert.equal(tile.building, null, '_applyGrowPatch must skip Demo-locked buildings');
    host._applyGrowPatch(tile, { building: { type: 'house', color: 'wood', floors: 1, variant: 0 } });
    assert.equal(tile.building?.type, 'house');

    // Finding #7: wishlistUrl validator allows https:// and rejects javascript:/http:
    assert.equal(formatWishlistUrl('https://store.steampowered.com/app/123456'), 'https://store.steampowered.com/app/123456');
    assert.equal(formatWishlistUrl('javascript:alert(1)'), '');
    assert.equal(formatWishlistUrl(''), '');
  } finally {
    setEditionOverrideForTest(null);
  }
});
