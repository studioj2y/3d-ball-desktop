import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldState } from '../js/worldState.js';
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
