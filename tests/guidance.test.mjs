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
  assert.match(getUnlockHintText('onsen'), /心愿|明信片/);
  assert.equal(getUnlockHintText('road'), '');

  st.prefs.freeBuild = true;
  assert.equal(isToolUnlocked('onsen', st), true);
  st.prefs.freeBuild = false;
  assert.equal(isToolUnlocked('onsen', st), false);

  st.completedWishes.push('wish_loop_bridge');
  assert.deepEqual(syncUnlockedTools(st), ['house']);
  assert.deepEqual(syncUnlockedTools(st), []);
  assert.equal(isToolUnlocked('house', st), true);

  st.completedWishes.push('wish_crossing_sakura', 'wish_first_switch');
  const ch2Unlocks = syncUnlockedTools(st);
  assert.deepEqual(ch2Unlocks.sort(), ['lighthouse', 'onsen', 'shrine']);

  // includeTiles: true scans existing buildings on island (e.g. legacy / imported save)
  const imported = new WorldState('test_imp');
  imported.loadPreset('bottle');
  assert.deepEqual(syncUnlockedTools(imported, { includeTiles: true }), ['house']);
  assert.equal(isToolUnlocked('house', imported), true);
});

test('Chapter pacing returns 1 wish in ch1, 3 in ch2, Ch3 prelude before Cat, and Cat strictly last', () => {
  const st = new WorldState('test_g');
  assert.deepEqual(getActiveChapterAndDueWishes(st), { chapter: 1, dueWishIds: ['wish_loop_bridge'] });
  st.completedWishes = ['wish_loop_bridge'];
  assert.deepEqual(getActiveChapterAndDueWishes(st), { chapter: 1, dueWishIds: ['wish_crossing_sakura'] });
  st.completedWishes = ['wish_loop_bridge', 'wish_crossing_sakura', 'wish_first_switch'];
  assert.deepEqual(getActiveChapterAndDueWishes(st), {
    chapter: 2,
    dueWishIds: ['wish_tunnel_sea', 'wish_ramen_station', 'wish_onsen_lighthouse'],
  });
  st.completedWishes = [
    'wish_loop_bridge',
    'wish_crossing_sakura',
    'wish_first_switch',
    'wish_tunnel_sea',
    'wish_ramen_station',
    'wish_onsen_lighthouse',
  ];
  assert.deepEqual(getActiveChapterAndDueWishes(st), {
    chapter: 3,
    dueWishIds: ['wish_dual_loop', 'wish_four_flora'],
  });
  st.completedWishes.push('wish_dual_loop');
  assert.deepEqual(getActiveChapterAndDueWishes(st), {
    chapter: 3,
    dueWishIds: ['wish_four_flora'],
  });
  st.completedWishes.push('wish_four_flora');
  assert.deepEqual(getActiveChapterAndDueWishes(st), {
    chapter: 3,
    dueWishIds: ['wish_summer_festival'],
  });
  st.completedWishes.push('wish_summer_festival');
  assert.deepEqual(getActiveChapterAndDueWishes(st), {
    chapter: 3,
    dueWishIds: ['wish_grand_town'],
    isFinaleDue: true,
  });
  st.completedWishes.push('wish_grand_town');
  assert.deepEqual(getActiveChapterAndDueWishes(st), { chapter: null, dueWishIds: [] });
});

test('computeHintCells covers all hint kinds including tunnel_roof and zero-candidate fallbacks', () => {
  const bottle = new WorldState('test_g');
  bottle.loadPreset('bottle');
  bottle.connectTrack(9, 4, 10, 4);
  for (const kind of ['coast', 'coast_land', 'track_end', 'track_mid', 'track_straight', 'near_track', 'near_station', 'house_1f', 'hill', 'tunnel_roof', 'slope', 'land_free', 'festival_street']) {
    const cells = computeHintCells(bottle, kind, 8);
    assert.ok(cells.length > 0 && cells.length <= 8, `expected cells for ${kind} on bottle`);
  }
  const festCells = computeHintCells(bottle, 'festival_street', 8);
  assert.equal(festCells.every(c => !bottle.getTile(c.gx, c.gz).road && !bottle.getTile(c.gx, c.gz).building), true);

  // Verify track_end does not include portal cells unless they have an open inner edge,
  // and track_mid does not include portal cells
  const trackMid = computeHintCells(bottle, 'track_mid', 16);
  assert.equal(trackMid.some(c => (c.gx === 0 && c.gz === 8) || (c.gx === 17 && c.gz === 8)), false);

  // Demolishing adjacent track (1,8) leaves portal stub (0,8) highlighted as an open track_end
  const valley = new WorldState('test_g');
  valley.loadPreset('valley');
  valley.removeTrackAt(1, 8);
  const valleyTrackEnds = computeHintCells(valley, 'track_end', 16);
  assert.equal(valleyTrackEnds.some(c => c.gx === 0 && c.gz === 8), true);

  const blank = new WorldState('test_g');
  blank.loadPreset('blank');
  assert.deepEqual(computeHintCells(blank, 'hill', 8), []);
  assert.ok(getHintFallbackTip('hill').length > 4);
  assert.deepEqual(computeHintCells(blank, 'house_1f', 8), []);
  assert.ok(getHintFallbackTip('house_1f').length > 4);
  assert.deepEqual(computeHintCells(blank, 'slope', 8), []);
  assert.ok(getHintFallbackTip('slope').length > 4);
  assert.deepEqual(computeHintCells(blank, 'near_station', 8), []);
  assert.ok(getHintFallbackTip('near_station').length > 4);
  assert.deepEqual(computeHintCells(blank, 'festival_street', 8), []);
  assert.ok(getHintFallbackTip('festival_street').length > 4);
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
  assert.ok(bottle.getTile(c1.gx, c1.gz).level >= 1);
  assert.equal(bottle.getTile(c2.gx, c2.gz).building, null);
  assert.ok(bottle.getTile(c2.gx, c2.gz).level >= 1);

  // Coast-first wish (when loop is already satisfied) picks safe land adjacent to coast, not water
  const coastWait = pickTravelerWaitCell(bottle, 'wish_loop_bridge', [
    { label: '闭合铁道环线', ok: true, guide: { tool: 'track', hint: 'track_end', tip: 't' } },
    { label: '海上栈桥', ok: false, guide: { tool: 'track', hint: 'coast', tip: 't' } },
  ], new Set());
  assert.ok(bottle.getTile(coastWait.gx, coastWait.gz).level >= 1);
  assert.equal(bottle.getTile(coastWait.gx, coastWait.gz).building, null);

  // house_1f-first wish picks safe land without building
  const houseWait = pickTravelerWaitCell(bottle, 'wish_ramen_station', [
    { label: '2层叠建町屋', ok: false, guide: { tool: 'house', hint: 'house_1f', tip: 't' } },
  ], new Set());
  assert.equal(bottle.getTile(houseWait.gx, houseWait.gz).building, null);
  assert.ok(bottle.getTile(houseWait.gx, houseWait.gz).level >= 1);

  const empty = new WorldState('test_g');
  empty.initBlank();
  const safe = findNearestSafeLandCell(empty, 6, 6, new Set());
  assert.ok(Number.isInteger(safe.gx) && Number.isInteger(safe.gz));
  const emptyWait = pickTravelerWaitCell(empty, 'wish_grand_town', [], new Set());
  assert.ok(Number.isInteger(emptyWait.gx) && Number.isInteger(emptyWait.gz));
  assert.equal(NATURE_VARIANTS.length, 4);
});
