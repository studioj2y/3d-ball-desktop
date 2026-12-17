import test from 'node:test';
import assert from 'node:assert/strict';
import { HALF_GRID, WISHES } from '../js/constants.js';
import { WorldState } from '../js/worldState.js';
import { inspectWorldMetrics, getWishChecklist } from '../js/discoveryAndWishes.js';
import { PORTAL_WEST, PORTAL_EAST, gridToWorld } from '../js/railGraph.js';
import {
  TRAVELER_VISUALS,
  TRAVELER_BUBBLE_ICONS,
  CLUE_TRAVELER_VISUAL,
  computeNextTravelerPhase,
  TravelerStateMachine,
} from '../js/travelerLogic.js';
import { TRAVELER_CARD_META, getScenePostcardUrl } from '../js/travelerArt.js';

function _buildWishStatuses(state, activeTrainCount = 1) {
  const metrics = inspectWorldMetrics(state, activeTrainCount);
  const discCount = state.discovered.size;
  return WISHES.map(w => {
    const checklist = getWishChecklist(w.id, metrics, discCount);
    return {
      ...w,
      completed: state.completedWishes.includes(w.id),
      ready: checklist.length > 0 && checklist.every(i => i.ok),
      checklist,
    };
  });
}

test('TRAVELER_VISUALS covers all 10 travelers with exact hexes, props, hats, and scene postcard URLs', () => {
  const expected = {
    wish_loop_bridge: { coat: '#9AB281', accent: '#D15B41', hair: '#262F38', skin: '#FDE6CF', prop: 'scarf', hat: '#F1D075' },
    wish_crossing_sakura: { coat: '#ECA5AE', accent: '#F7F0DF', hair: '#5D3D30', skin: '#FBE1D0', prop: 'camera', hat: '#F5E8CE' },
    wish_first_switch: { coat: '#2E486B', accent: '#F0E4CC', hair: '#2B2724', skin: '#FCDCC2', prop: 'whistle', hat: '#283E5C' },
    wish_tunnel_sea: { coat: '#A69977', accent: '#AFCAD8', hair: '#9A958E', skin: '#F3C29B', prop: 'glasses', hat: '#647786' },
    wish_ramen_station: { coat: '#C56333', accent: '#F0EFEA', hair: '#2E2B29', skin: '#FCE1CC', prop: 'ramen', hat: null },
    wish_onsen_lighthouse: { coat: '#43658B', accent: '#EBE1CC', hair: '#3B2E26', skin: '#F9D5B5', prop: 'brush', hat: '#763945' },
    wish_dual_loop: { coat: '#33466B', accent: '#F4ECE0', hair: '#252932', skin: '#FCE2CE', prop: 'hairpin', hat: null },
    wish_four_flora: { coat: '#9DC0A0', accent: '#FAF2DF', hair: '#9E7043', skin: '#FCE1CC', prop: 'flowers', hat: null },
    wish_summer_festival: { coat: '#324B74', accent: '#E86A54', hair: '#25262B', skin: '#FCE0C9', prop: 'fan', hat: '#F4ECE0' },
    wish_grand_town: { coat: '#F6EAC8', accent: '#C13646', hair: null, skin: '#D88A48', skinSecondary: '#FAF3E8', prop: 'bowtie', hat: '#293D5C' },
  };

  assert.equal(WISHES.length, 10);
  assert.equal(Object.keys(TRAVELER_VISUALS).length, 10);
  for (const w of WISHES) {
    const actual = TRAVELER_VISUALS[w.id];
    const exp = expected[w.id];
    assert.ok(actual, `Missing TRAVELER_VISUALS entry for ${w.id}`);
    assert.equal(actual.coat.toUpperCase(), exp.coat.toUpperCase());
    assert.equal(actual.accent.toUpperCase(), exp.accent.toUpperCase());
    assert.equal(actual.hair ? actual.hair.toUpperCase() : null, exp.hair);
    assert.equal(actual.skin.toUpperCase(), exp.skin.toUpperCase());
    assert.equal(actual.prop, exp.prop);
    assert.equal(actual.hat ? actual.hat.toUpperCase() : null, exp.hat);
    if (exp.skinSecondary) {
      assert.equal(actual.skinSecondary.toUpperCase(), exp.skinSecondary.toUpperCase());
    }
    assert.ok(TRAVELER_BUBBLE_ICONS[w.id], `Missing bubble icon for ${w.id}`);
    assert.ok(TRAVELER_CARD_META[w.id], `Missing TRAVELER_CARD_META for ${w.id}`);
  }
  assert.equal(TRAVELER_BUBBLE_ICONS.wish_summer_festival, '🎆');
  assert.ok(CLUE_TRAVELER_VISUAL && CLUE_TRAVELER_VISUAL.coat && CLUE_TRAVELER_VISUAL.skin);
  assert.ok(getScenePostcardUrl('summer_festival').startsWith('data:image/webp;base64,'));
  assert.ok(getScenePostcardUrl('sakura_approach').startsWith('data:image/webp;base64,'));
  assert.equal(getScenePostcardUrl('nonexistent_scene'), '');
});

test('computeNextTravelerPhase handles arrival-already-ready and ready->heard/waiting regression', () => {
  // Arriving when already ready jumps straight to 'ready'
  assert.equal(
    computeNextTravelerPhase('arriving', { ready: true, heard: false, arrivingDone: true }),
    'ready'
  );
  // Arriving when unheard & unready goes to 'waiting'
  assert.equal(
    computeNextTravelerPhase('arriving', { ready: false, heard: false, arrivingDone: true }),
    'waiting'
  );
  // Arriving when heard & unready goes to 'heard'
  assert.equal(
    computeNextTravelerPhase('arriving', { ready: false, heard: true, arrivingDone: true }),
    'heard'
  );
  // Demolishing condition while heard regresses 'ready' -> 'heard'
  assert.equal(
    computeNextTravelerPhase('ready', { ready: false, heard: true }),
    'heard'
  );
  // Demolishing condition before being heard regresses 'ready' -> 'waiting'
  assert.equal(
    computeNextTravelerPhase('ready', { ready: false, heard: false }),
    'waiting'
  );
  // Leaving stays leaving until leavingDone
  assert.equal(
    computeNextTravelerPhase('leaving', { ready: false, heard: true, leavingDone: false }),
    'leaving'
  );
  assert.equal(
    computeNextTravelerPhase('leaving', { ready: false, heard: true, leavingDone: true }),
    'removed'
  );
});

test('state machine transitions: arrive ready -> demolish -> heard regression -> re-ready', () => {
  const st = new WorldState('test_trv_ready');
  st.loadPreset('bottle');
  // Pre-satisfy wish_loop_bridge before traveler arrives (connect portals + sea bridge along z=8)
  st.connectTrack(0, 8, 1, 8);
  st.connectTrack(1, 8, 2, 8);
  st.connectTrack(2, 8, 3, 8);
  st.connectTrack(14, 8, 15, 8);
  st.connectTrack(15, 8, 16, 8);
  st.connectTrack(16, 8, 17, 8);

  const sm = new TravelerStateMachine();
  sm.syncFromState(st, _buildWishStatuses(st));
  assert.deepEqual(
    sm.getActiveEntries().map(e => ({ wishId: e.wishId, state: e.state })),
    [{ wishId: 'wish_loop_bridge', state: 'due' }]
  );

  // Train stops at station -> arriving -> 2s walk -> directly 'ready'
  assert.equal(sm.notifyStationStop({ x: -2.5, y: 0.6, z: -0.5 }, st), true);
  assert.equal(sm.getActiveEntries()[0].state, 'arriving');
  sm.step(2.1, st);
  assert.equal(sm.getActiveEntries()[0].state, 'ready');

  // Player opens modal -> markHeard persists to state.heardWishes
  sm.markHeard('wish_loop_bridge', st);
  assert.equal(st.heardWishes.has('wish_loop_bridge'), true);
  assert.equal(sm.getActiveEntries()[0].state, 'ready');

  // Player demolishes bridge track (1,8) -> ready becomes false -> must regress to 'heard'
  st.removeTrackAt(1, 8);
  sm.syncFromState(st, _buildWishStatuses(st));
  assert.equal(sm.getActiveEntries()[0].state, 'heard');

  // Re-connect bridge -> transitions back to 'ready'
  st.connectTrack(0, 8, 1, 8);
  st.connectTrack(1, 8, 2, 8);
  sm.syncFromState(st, _buildWishStatuses(st));
  assert.equal(sm.getActiveEntries()[0].state, 'ready');
});

test('ch1 leaving spawns next due wish; station stop and 20s / 10s portal fallbacks work', () => {
  const st = new WorldState('test_trv_flow');
  st.loadPreset('bottle');

  // 10s onboarding fallback on bottle (which has a station at 4,5)
  const smOnboard = new TravelerStateMachine();
  smOnboard.syncFromState(st, _buildWishStatuses(st), { onboarding: true });
  assert.equal(smOnboard.getActiveEntries()[0].state, 'due');
  smOnboard.step(9.5, st);
  assert.equal(smOnboard.getActiveEntries()[0].state, 'due');
  smOnboard.step(0.6, st);
  assert.equal(smOnboard.getActiveEntries()[0].state, 'arriving');

  // Normal flow: claim wish_loop_bridge -> leaving (~3s) -> removed -> wish_crossing_sakura enters due
  const sm = new TravelerStateMachine();
  sm.syncFromState(st, _buildWishStatuses(st), { instant: true });
  assert.equal(sm.getActiveEntries()[0].wishId, 'wish_loop_bridge');

  st.completedWishes.push('wish_loop_bridge');
  sm.startLeaving('wish_loop_bridge', st);
  sm.syncFromState(st, _buildWishStatuses(st));
  assert.equal(sm.getActiveEntries()[0].wishId, 'wish_loop_bridge');
  assert.equal(sm.getActiveEntries()[0].state, 'leaving');
  // Next wish must wait until leaving completes
  assert.equal(sm.getActiveEntries().length, 1);

  sm.step(1.5, st);
  assert.equal(sm.getActiveEntries()[0].state, 'leaving');

  sm.step(1.6, st);
  const afterLeave = sm.getActiveEntries();
  assert.equal(afterLeave.length, 1);
  assert.equal(afterLeave[0].wishId, 'wish_crossing_sakura');
  assert.equal(afterLeave[0].state, 'due');

  // 20s portal fallback when no station stop arrives
  sm.step(19.5, st);
  assert.equal(sm.getActiveEntries()[0].state, 'due');
  sm.step(0.6, st);
  assert.equal(sm.getActiveEntries()[0].state, 'arriving');

  // Verify arrival spawn is near nearest portal (west or east), not at the station
  const entry = sm.getEntry('wish_crossing_sakura');
  const dWest = Math.hypot(entry.fromX - (PORTAL_WEST.gx - HALF_GRID), entry.fromZ - (PORTAL_WEST.gz - HALF_GRID));
  const dEast = Math.hypot(entry.fromX - (PORTAL_EAST.gx - HALF_GRID), entry.fromZ - (PORTAL_EAST.gz - HALF_GRID));
  assert.ok(Math.min(dWest, dEast) <= 4.5, `expected portal spawn near portal edge, got dWest=${dWest}, dEast=${dEast}`);

  // Also check notifyStationStop triggers 'due' -> 'arriving' immediately
  const sm2 = new TravelerStateMachine();
  sm2.syncFromState(st, _buildWishStatuses(st));
  assert.equal(sm2.getActiveEntries()[0].state, 'due');
  assert.equal(sm2.notifyStationStop({ x: -2.5, y: 0.6, z: -0.5 }, st), true);
  assert.equal(sm2.getActiveEntries()[0].state, 'arriving');
});

test('relocateIfBlocked moves travelers onto nearest safe land without overlapping peers', () => {
  const st = new WorldState('test_trv_relocate');
  st.loadPreset('bottle');
  st.completedWishes = ['wish_loop_bridge', 'wish_crossing_sakura', 'wish_first_switch'];

  const sm = new TravelerStateMachine();
  sm.syncFromState(st, _buildWishStatuses(st), { instant: true });
  const initial = sm.getActiveEntries();
  assert.equal(initial.length, 3);
  const initialKeys = new Set(initial.map(e => `${e.gx},${e.gz}`));
  assert.equal(initialKeys.size, 3, 'all 3 travelers must occupy distinct tiles');

  // Block first traveler with a house, dig second traveler into roadless sea
  const [e0, e1, e2] = initial;
  st.getTile(e0.gx, e0.gz).building = { type: 'house', color: 'wood', floors: 1, variant: 0 };
  st.getTile(e1.gx, e1.gz).level = 0;
  st.getTile(e1.gx, e1.gz).road = false;

  sm.relocateIfBlocked(st);
  const after = sm.getActiveEntries();
  assert.equal(after.length, 3);

  const afterKeys = new Set(after.map(e => `${e.gx},${e.gz}`));
  assert.equal(afterKeys.size, 3, 'relocated travelers must not overlap any peer');

  const moved0 = after.find(e => e.wishId === e0.wishId);
  const moved1 = after.find(e => e.wishId === e1.wishId);
  const stayed2 = after.find(e => e.wishId === e2.wishId);

  assert.notEqual(`${moved0.gx},${moved0.gz}`, `${e0.gx},${e0.gz}`);
  assert.ok(st.getTile(moved0.gx, moved0.gz).level >= 1);
  assert.equal(st.getTile(moved0.gx, moved0.gz).building, null);

  assert.notEqual(`${moved1.gx},${moved1.gz}`, `${e1.gx},${e1.gz}`);
  assert.ok(st.getTile(moved1.gx, moved1.gz).level >= 1);
  assert.equal(st.getTile(moved1.gx, moved1.gz).building, null);

  assert.equal(`${stayed2.gx},${stayed2.gz}`, `${e2.gx},${e2.gz}`);

  // Standing on a Taiko bridge (level = 0, road = true) is allowed and does not trigger relocation
  st.getTile(e2.gx, e2.gz).level = 0;
  st.getTile(e2.gx, e2.gz).road = true;
  sm.relocateIfBlocked(st);
  const afterBridge = sm.getActiveEntries().find(e => e.wishId === e2.wishId);
  assert.equal(`${afterBridge.gx},${afterBridge.gz}`, `${e2.gx},${e2.gz}`);
});

test('all wishes completed leaves 0 travelers and all-sea island never throws', () => {
  const doneState = new WorldState('test_trv_done');
  doneState.loadPreset('bottle');
  doneState.completedWishes = WISHES.map(w => w.id);
  const smDone = new TravelerStateMachine();
  smDone.syncFromState(doneState, _buildWishStatuses(doneState), { instant: true });
  assert.deepEqual(smDone.getActiveEntries(), []);

  const seaState = new WorldState('test_trv_sea');
  seaState.initBlank();
  const smSea = new TravelerStateMachine();
  smSea.syncFromState(seaState, _buildWishStatuses(seaState));
  assert.equal(smSea.getActiveEntries().length, 1);
  assert.equal(smSea.getActiveEntries()[0].state, 'due');
  // No station on island: walks in from portal on first step
  smSea.step(0.1, seaState);
  assert.equal(smSea.getActiveEntries()[0].state, 'arriving');
  smSea.step(2.1, seaState);
  assert.equal(smSea.getActiveEntries()[0].state, 'waiting');
  assert.doesNotThrow(() => smSea.relocateIfBlocked(seaState));
});

test('relocateIfBlocked recomputes yaw when arriving traveler is redirected', () => {
  const st = new WorldState('test_trv_arriving_yaw');
  st.loadPreset('bottle');
  const sm = new TravelerStateMachine();
  sm.syncFromState(st, _buildWishStatuses(st));
  sm.notifyStationStop({ x: -2.5, y: 0.6, z: -0.5 }, st);
  const entry = sm.getEntry('wish_loop_bridge');
  assert.equal(entry.phase, 'arriving');
  sm.step(0.5, st);

  // Block current target cell so arriving traveler redirects
  st.getTile(entry.gx, entry.gz).building = { type: 'house', color: 'wood', floors: 1, variant: 0 };
  const oldTarget = `${entry.gx},${entry.gz}`;
  assert.equal(sm.relocateIfBlocked(st), true);
  assert.notEqual(`${entry.gx},${entry.gz}`, oldTarget);
  const { wx: nextWx, wz: nextWz } = gridToWorld(entry.gx, entry.gz);
  const expectedYaw = Math.atan2(nextWx - entry.wx, nextWz - entry.wz);
  assert.ok(Math.abs(entry.yaw - expectedYaw) < 1e-6);
});

test('clue traveler spawns after finaleShown for unheard & unrealized scenes, survives syncFromState, skips realized scenes, and leaves on dismiss', () => {
  const st = new WorldState('test_clue_trv');
  st.loadPreset('bottle');
  st.completedWishes = WISHES.map(w => w.id);

  // Before finaleShown -> never spawns
  const sm = new TravelerStateMachine();
  sm.syncFromState(st, _buildWishStatuses(st), { instant: true });
  sm.syncClueTravelers(st, 200, { delaySec: 120 });
  assert.equal(sm.getActiveClueEntry(), null);

  // Once finaleShown is true (and summer_festival already realized) -> spawns sakura_approach after delay
  st.finaleShown = true;
  st.discoveredScenes.add('summer_festival');
  sm.syncClueTravelers(st, 50, { delaySec: 120 });
  assert.equal(sm.getActiveClueEntry(), null);

  sm.syncClueTravelers(st, 80, { delaySec: 120 });
  const clue = sm.getActiveClueEntry();
  assert.ok(clue, 'expected clue traveler after delaySec');
  assert.equal(clue.kind, 'clue');
  assert.equal(clue.sceneId, 'sakura_approach');
  assert.equal(clue.wishId, 'clue_sakura_approach');
  assert.equal(clue.title, '落樱石阶参道');
  assert.ok(typeof clue.hintLine === 'string' && clue.hintLine.length > 10);
  assert.deepEqual(clue.visual, CLUE_TRAVELER_VISUAL);

  // syncFromState must preserve active clue traveler until heard or discovered
  sm.syncFromState(st, _buildWishStatuses(st));
  assert.equal(sm.getActiveClueEntry()?.sceneId, 'sakura_approach');

  // Dismiss marks heardSceneHints and transitions entry to leaving
  assert.equal(sm.dismissClueTraveler('sakura_approach', st), true);
  assert.equal(st.heardSceneHints.has('sakura_approach'), true);
  assert.equal(sm.getActiveClueEntry(), null);
  assert.equal(sm.getEntry('clue_sakura_approach')?.phase, 'leaving');
  sm.step(3.1, st);
  assert.equal(sm.getEntry('clue_sakura_approach'), null);

  // If all remaining clue scenes are already discovered, stays null
  st.discoveredScenes.add('harbor_market');
  st.discoveredScenes.add('snow_onsen');
  st.discoveredScenes.add('starlight_cape');
  sm.syncClueTravelers(st, 200, { delaySec: 10 });
  assert.equal(sm.getActiveClueEntry(), null);

  // If player already self-discovered all post-finale scenes without hearing hints, clue traveler must NOT spawn
  const stRealized = new WorldState('test_clue_realized');
  stRealized.loadPreset('bottle');
  stRealized.completedWishes = WISHES.map(w => w.id);
  stRealized.finaleShown = true;
  for (const id of ['sakura_approach', 'harbor_market', 'snow_onsen', 'starlight_cape']) {
    stRealized.discoveredScenes.add(id);
  }
  const smRealized = new TravelerStateMachine();
  smRealized.syncClueTravelers(stRealized, 200, { delaySec: 10 });
  assert.equal(smRealized.getActiveClueEntry(), null);

  // Does not spawn while a story traveler is still leaving
  const stLeaving = new WorldState('test_clue_leaving');
  stLeaving.loadPreset('bottle');
  stLeaving.completedWishes = WISHES.slice(0, -1).map(w => w.id);
  const smLeaving = new TravelerStateMachine();
  smLeaving.syncFromState(stLeaving, _buildWishStatuses(stLeaving), { instant: true });
  stLeaving.completedWishes.push('wish_grand_town');
  stLeaving.finaleShown = true;
  smLeaving.startLeaving('wish_grand_town', stLeaving);
  smLeaving.syncClueTravelers(stLeaving, 200, { delaySec: 10 });
  assert.equal(smLeaving.getActiveClueEntry(), null);
});

test('TravelerStateMachine.maybeSpawnClueTraveler rotates through sakura_approach -> harbor_market -> snow_onsen -> starlight_cape, attaches clueSpeaker/clueDialog, and skips discoveredScenes', () => {
  const st = new WorldState('test_clue_rotation');
  st.loadPreset('bottle');
  st.completedWishes = WISHES.map(w => w.id);
  st.finaleShown = true;

  const sm = new TravelerStateMachine();
  const expectedSequence = [
    {
      sceneId: 'sakura_approach',
      clueSpeaker: '赏樱旅人',
      clueDialog: '听说高处的神社门前，只要沿着石阶小路种满樱花，起风时整条台阶都会淌起淡粉色的花河……',
    },
    {
      sceneId: 'harbor_market',
      clueSpeaker: '海港老渔夫',
      clueDialog: '清晨路过海边时听见海鸥叫个不停——要是在临海的小路旁多聚起几间町屋，早市的蓝白布棚和鲜鱼摊准会热闹起来。',
    },
    {
      sceneId: 'snow_onsen',
      clueSpeaker: '踏雪旅人',
      clueDialog: '这岛上的温泉若是被海松或红枫环抱、门前再通一条小路，围篱暖灯就会悄悄亮起——赶上下雪天，整座汤池都像画里一样。',
    },
    {
      sceneId: 'starlight_cape',
      clueSpeaker: '观星青年',
      clueDialog: '听说只要海边灯塔旁有条能散步的小路，再添几丛野花或海松守着海岸，天黑后萤火就会绕着海角飞起来，连海面也会跟着闪星光呢。',
    },
  ];

  for (const exp of expectedSequence) {
    const spawned = sm.maybeSpawnClueTraveler(st, 200, { delaySec: 10 });
    assert.ok(spawned, `expected clue traveler for ${exp.sceneId}`);
    assert.equal(spawned.sceneId, exp.sceneId);
    assert.equal(spawned.clueSpeaker, exp.clueSpeaker);
    assert.equal(spawned.clueDialog, exp.clueDialog);
    assert.equal(sm.dismissClueTraveler(exp.sceneId, st), true);
    sm.step(3.1, st);
  }

  assert.equal(sm.maybeSpawnClueTraveler(st, 200, { delaySec: 10 }), null);

  // Skipping scenes already in discoveredScenes
  const stSkip = new WorldState('test_clue_skip_discovered');
  stSkip.loadPreset('bottle');
  stSkip.completedWishes = WISHES.map(w => w.id);
  stSkip.finaleShown = true;
  stSkip.discoveredScenes.add('sakura_approach');
  stSkip.discoveredScenes.add('snow_onsen');

  const smSkip = new TravelerStateMachine();
  const first = smSkip.maybeSpawnClueTraveler(stSkip, 200, { delaySec: 10 });
  assert.equal(first?.sceneId, 'harbor_market');
  assert.equal(first?.clueSpeaker, '海港老渔夫');
  smSkip.dismissClueTraveler('harbor_market', stSkip);
  smSkip.step(3.1, stSkip);

  const second = smSkip.maybeSpawnClueTraveler(stSkip, 200, { delaySec: 10 });
  assert.equal(second?.sceneId, 'starlight_cape');
  assert.equal(second?.clueSpeaker, '观星青年');
  smSkip.dismissClueTraveler('starlight_cape', stSkip);
  smSkip.step(3.1, stSkip);

  assert.equal(smSkip.maybeSpawnClueTraveler(stSkip, 200, { delaySec: 10 }), null);
});
