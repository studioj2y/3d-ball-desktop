import test from 'node:test';
import assert from 'node:assert/strict';
import { HALF_GRID, TILE_SIZE } from '../js/constants.js';
import { gridToWorld } from '../js/railGraph.js';
import { WorldState } from '../js/worldState.js';
import {
  SHORE_SDF_SIZE,
  worldToWaterUV,
  buildShoreDistanceField,
} from '../js/waterMath.js';

function sampleSdfAtWorld(rgba, size, radiusWater, wx, wz) {
  const { u, v } = worldToWaterUV(wx, wz, radiusWater);
  const ix = Math.max(0, Math.min(size - 1, Math.floor(u * size)));
  const iy = Math.max(0, Math.min(size - 1, Math.floor(v * size)));
  const p4 = (iy * size + ix) * 4;
  return {
    shore: rgba[p4],
    rim: rgba[p4 + 1],
    obs: rgba[p4 + 2],
    depth: rgba[p4 + 3],
  };
}

test('worldToWaterUV maps center, corners, and clamps out-of-range coords', () => {
  const r = 8.96;
  const c = worldToWaterUV(0, 0, r);
  assert.equal(c.u, 0.5);
  assert.equal(c.v, 0.5);

  const pos = worldToWaterUV(r, -r, r);
  assert.equal(pos.u, 1);
  assert.equal(pos.v, 0);

  const clamped = worldToWaterUV(100, -100, r);
  assert.equal(clamped.u, 1);
  assert.equal(clamped.v, 0);
});

test('buildShoreDistanceField classifies land, coastal water, deep open sea, and outer rim', () => {
  const st = new WorldState('test_water');
  st.loadPreset('bottle');
  const radiusWater = (HALF_GRID + 0.35) * TILE_SIZE + 0.11;
  const rgba = buildShoreDistanceField(st, SHORE_SDF_SIZE, radiusWater);
  assert.equal(rgba.length, SHORE_SDF_SIZE * SHORE_SDF_SIZE * 4);

  // Find a land tile center, coastal water tile, and deep water tile inside bottle
  let landPt = null;
  let coastPt = null;
  let deepPt = null;
  for (let gz = 1; gz < st.size - 1; gz++) {
    for (let gx = 1; gx < st.size - 1; gx++) {
      const t = st.getTile(gx, gz);
      const { wx, wz } = gridToWorld(gx, gz);
      const rad = Math.hypot(wx, wz);
      if (t.level > 0 && !landPt && rad < radiusWater - 1.5) {
        landPt = { wx, wz };
      } else if (t.level === 0 && rad < radiusWater - 1.5) {
        const adjLand = [
          st.getTile(gx + 1, gz),
          st.getTile(gx - 1, gz),
          st.getTile(gx, gz + 1),
          st.getTile(gx, gz - 1),
        ].some(n => n && n.level > 0);
        if (adjLand && !coastPt) coastPt = { wx, wz };
        if (!adjLand && rad < radiusWater - 2.2 && !deepPt) {
          // Ensure outer 2-ring neighborhood is also water
          let farFromLand = true;
          for (let dz = -2; dz <= 2 && farFromLand; dz++) {
            for (let dx = -2; dx <= 2; dx++) {
              const nb = st.getTile(gx + dx, gz + dz);
              if (nb && nb.level > 0) {
                farFromLand = false;
                break;
              }
            }
          }
          if (farFromLand) deepPt = { wx, wz };
        }
      }
    }
  }

  assert.ok(landPt, 'expected at least one interior land tile in bottle preset');
  assert.ok(coastPt, 'expected at least one coastal water tile in bottle preset');
  assert.ok(deepPt, 'expected at least one deep open water tile in bottle preset');

  const landSample = sampleSdfAtWorld(rgba, SHORE_SDF_SIZE, radiusWater, landPt.wx, landPt.wz);
  assert.equal(landSample.shore, 0);
  assert.equal(landSample.obs, 255);

  const coastSample = sampleSdfAtWorld(rgba, SHORE_SDF_SIZE, radiusWater, coastPt.wx, coastPt.wz);
  assert.equal(coastSample.obs, 0);
  assert.ok(coastSample.shore > 0, `coastal shore distance should be > 0, got ${coastSample.shore}`);

  const deepSample = sampleSdfAtWorld(rgba, SHORE_SDF_SIZE, radiusWater, deepPt.wx, deepPt.wz);
  assert.equal(deepSample.obs, 0);
  assert.ok(deepSample.shore > coastSample.shore, 'deep open water must be farther from land than coast');

  const rimSample = sampleSdfAtWorld(rgba, SHORE_SDF_SIZE, radiusWater, radiusWater - 0.02, 0);
  assert.equal(rimSample.obs, 255);
  assert.ok(rimSample.rim <= 20, `rim edge should have near-zero rim distance, got ${rimSample.rim}`);
});
