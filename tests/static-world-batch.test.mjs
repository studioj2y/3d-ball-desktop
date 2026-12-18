import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import * as THREE from '../vendor/three.module.min.js';
import { GRID_SIZE } from '../js/constants.js';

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

const {
  STATIC_BATCH_CHUNK_SIZE,
  getChunkKeyForTile,
  StaticWorldBatchManager,
  buildStaticWorldBatch,
  disposeStaticWorldBatch,
} = await import('../js/staticWorldBatch.js');

const meshBuilderMod = await import('../js/meshBuilder.js');

function makeTestTileGrid(gridSize = GRID_SIZE) {
  const tileGroups = new Array(gridSize * gridSize).fill(null);
  const sharedMat = new THREE.MeshLambertMaterial({ color: '#92c46e' });
  const nonRayMat = new THREE.MeshLambertMaterial({ color: '#c4b9a8' });

  for (let gz = 0; gz < gridSize; gz++) {
    for (let gx = 0; gx < gridSize; gx++) {
      const grp = new THREE.Group();
      grp.position.set(gx, 0, gz);
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.2, 0.8), sharedMat);
      m.position.set(0, 0.1, 0);
      m.castShadow = true;
      m.receiveShadow = true;
      grp.add(m);

      const decor = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.1, 0.2), nonRayMat);
      decor.position.set(0.2, 0.25, 0);
      decor.raycast = () => {};
      grp.add(decor);

      tileGroups[gz * gridSize + gx] = grp;
    }
  }
  return { tileGroups, sharedMat, nonRayMat };
}

test('STATIC_BATCH_CHUNK_SIZE is 6 and getChunkKeyForTile maps 0..17 to 3x3 chunks', () => {
  assert.equal(STATIC_BATCH_CHUNK_SIZE, 6);

  const keys = new Set();
  for (let gz = 0; gz < 18; gz++) {
    for (let gx = 0; gx < 18; gx++) {
      keys.add(getChunkKeyForTile(gx, gz));
    }
  }
  assert.equal(keys.size, 9);
  assert.equal(getChunkKeyForTile(0, 0), '0,0');
  assert.equal(getChunkKeyForTile(5, 5), '0,0');
  assert.equal(getChunkKeyForTile(6, 5), '1,0');
  assert.equal(getChunkKeyForTile(5, 6), '0,1');
  assert.equal(getChunkKeyForTile(8, 8), '1,1');
  assert.equal(getChunkKeyForTile(17, 17), '2,2');
});

test('StaticWorldBatchManager.rebuildAll creates 3x3 chunks, hides sources, and tags raycastable meshes', () => {
  const { tileGroups } = makeTestTileGrid(GRID_SIZE);
  const mgr = new StaticWorldBatchManager(GRID_SIZE);

  mgr.rebuildAll(tileGroups);

  const stats = mgr.getStats();
  assert.equal(stats.totalChunks, 9);
  assert.equal(stats.activeChunks, 9);
  assert.equal(stats.lastRebuiltChunks, 9);
  assert.ok(stats.lastRebuildMs >= 0);
  assert.equal(mgr.chunkGroups.size, 9);
  assert.equal(mgr.rootGroup.children.length, 9);

  // Every tile's source meshes should be hidden after batching
  for (const grp of tileGroups) {
    for (const ch of grp.children) {
      assert.equal(ch.visible, false);
    }
  }

  // Merged raycastable meshes must carry userData.isStaticWorldBatch = true
  let raycastableCount = 0;
  let nonRaycastableCount = 0;
  for (const chunkGrp of mgr.chunkGroups.values()) {
    for (const ch of chunkGrp.children) {
      if (ch.raycast === THREE.Mesh.prototype.raycast) {
        assert.equal(ch.userData.isStaticWorldBatch, true);
        raycastableCount++;
      } else {
        assert.notEqual(ch.userData.isStaticWorldBatch, true);
        nonRaycastableCount++;
      }
    }
  }
  assert.ok(raycastableCount >= 9);
  assert.ok(nonRaycastableCount >= 9);

  mgr.dispose();
});

test('markDirtyCoords([[8, 8]]) + rebuildDirty rebuilds ONLY chunk 1,1 leaving other chunk references identical', () => {
  const { tileGroups } = makeTestTileGrid(GRID_SIZE);
  const mgr = new StaticWorldBatchManager(GRID_SIZE);
  mgr.rebuildAll(tileGroups);

  const before = new Map(mgr.chunkGroups);
  mgr.markDirtyCoords([[8, 8]]);
  mgr.rebuildDirty(tileGroups);

  const stats = mgr.getStats();
  assert.equal(stats.lastRebuiltChunks, 1);
  assert.equal(stats.activeChunks, 9);
  assert.notStrictEqual(mgr.chunkGroups.get('1,1'), before.get('1,1'));

  for (const [key, prevGroup] of before.entries()) {
    if (key === '1,1') continue;
    assert.strictEqual(mgr.chunkGroups.get(key), prevGroup, `chunk ${key} should remain untouched`);
  }

  mgr.dispose();
});

test('boundary edit with 4-way neighbors marks chunks 0,0 / 1,0 / 0,1 dirty while leaving 2,2 strictly identical', () => {
  const { tileGroups } = makeTestTileGrid(GRID_SIZE);
  const mgr = new StaticWorldBatchManager(GRID_SIZE);
  mgr.rebuildAll(tileGroups);

  const before = new Map(mgr.chunkGroups);
  mgr.markDirtyCoords([[5, 5], [6, 5], [4, 5], [5, 6], [5, 4]]);
  mgr.rebuildDirty(tileGroups);

  const stats = mgr.getStats();
  assert.equal(stats.lastRebuiltChunks, 3);

  for (const dirtyKey of ['0,0', '1,0', '0,1']) {
    assert.notStrictEqual(mgr.chunkGroups.get(dirtyKey), before.get(dirtyKey), `chunk ${dirtyKey} should be rebuilt`);
  }
  assert.strictEqual(mgr.chunkGroups.get('2,2'), before.get('2,2'), 'chunk 2,2 should remain strictly identical');
  for (const cleanKey of ['2,0', '1,1', '2,1', '0,2', '1,2', '2,2']) {
    assert.strictEqual(mgr.chunkGroups.get(cleanKey), before.get(cleanKey), `clean chunk ${cleanKey} should remain strictly identical`);
  }

  mgr.dispose();
});

test('excludedIndices keeps animating tile visible while sibling tiles stay batched, then re-batches after animation ends', () => {
  const { tileGroups } = makeTestTileGrid(GRID_SIZE);
  const mgr = new StaticWorldBatchManager(GRID_SIZE);
  const animIdx = 8 * GRID_SIZE + 8; // chunk 1,1
  const siblingIdx = 8 * GRID_SIZE + 9; // also chunk 1,1

  mgr.rebuildAll(tileGroups, new Set([animIdx]));

  assert.equal(tileGroups[animIdx].children[0].visible, true);
  assert.equal(tileGroups[siblingIdx].children[0].visible, false);

  // Animation ends: mark dirty and rebuild with empty excludedIndices
  mgr.markDirtyCoords([[8, 8]]);
  mgr.rebuildDirty(tileGroups, new Set());

  assert.equal(mgr.getStats().lastRebuiltChunks, 1);
  assert.equal(tileGroups[animIdx].children[0].visible, false);
  assert.equal(tileGroups[siblingIdx].children[0].visible, false);

  mgr.dispose();
});

test('disposeDirtyChunks restores visible=true only for dirty chunks, and dispose restores all and clears rootGroup', () => {
  const { tileGroups } = makeTestTileGrid(GRID_SIZE);
  const mgr = new StaticWorldBatchManager(GRID_SIZE);
  mgr.rebuildAll(tileGroups);

  const dirtyTileIdx = 8 * GRID_SIZE + 8; // chunk 1,1
  const cleanTileIdx = 0 * GRID_SIZE + 0; // chunk 0,0
  const cleanChunkBefore = mgr.chunkGroups.get('0,0');

  mgr.markDirtyCoords([[8, 8]]);
  mgr.disposeDirtyChunks();

  assert.equal(tileGroups[dirtyTileIdx].children[0].visible, true);
  assert.equal(tileGroups[cleanTileIdx].children[0].visible, false);
  assert.equal(mgr.chunkGroups.has('1,1'), false);
  assert.strictEqual(mgr.chunkGroups.get('0,0'), cleanChunkBefore);
  assert.equal(mgr.rootGroup.children.length, 8);

  // Full dispose restores everything and empties rootGroup
  mgr.dispose();
  assert.equal(mgr.rootGroup.children.length, 0);
  assert.equal(mgr.chunkGroups.size, 0);
  for (const grp of tileGroups) {
    for (const ch of grp.children) {
      assert.equal(ch.visible, true);
    }
  }
});

test('backward-compatible buildStaticWorldBatch and disposeStaticWorldBatch work via staticWorldBatch.js and meshBuilder.js', () => {
  assert.strictEqual(meshBuilderMod.buildStaticWorldBatch, buildStaticWorldBatch);
  assert.strictEqual(meshBuilderMod.disposeStaticWorldBatch, disposeStaticWorldBatch);
  assert.strictEqual(meshBuilderMod.StaticWorldBatchManager, StaticWorldBatchManager);
  assert.strictEqual(meshBuilderMod.STATIC_BATCH_CHUNK_SIZE, STATIC_BATCH_CHUNK_SIZE);
  assert.strictEqual(meshBuilderMod.getChunkKeyForTile, getChunkKeyForTile);

  const g = new THREE.Group();
  const mat = new THREE.MeshLambertMaterial({ color: '#80b563' });
  const m = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), mat);
  g.add(m);

  const batch1 = buildStaticWorldBatch([g]);
  assert.equal(m.visible, false);
  assert.ok(batch1.children.length > 0);
  assert.equal(batch1.children[0].userData.isStaticWorldBatch, true);
  disposeStaticWorldBatch(batch1);
  assert.equal(m.visible, true);

  const batch2 = meshBuilderMod.buildStaticWorldBatch([g]);
  assert.equal(m.visible, false);
  assert.ok(batch2.children.length > 0);
  meshBuilderMod.disposeStaticWorldBatch(batch2);
  assert.equal(m.visible, true);
});
