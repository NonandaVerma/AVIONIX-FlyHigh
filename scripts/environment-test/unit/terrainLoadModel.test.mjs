import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INITIAL_ERROR_TARGET,
  REFINING_ERROR_TARGET,
  FINAL_ERROR_TARGET,
  computeAdaptiveErrorTarget,
  summarizeTerrainProgress,
} from '../../../src/environment/terrainLoadModel.js';

test('computeAdaptiveErrorTarget starts coarse and tightens monotonically', () => {
  assert.equal(
    computeAdaptiveErrorTarget({ visibleTilesSize: 0, terrainMeshes: 0, modelsLoaded: 0, loadProgress: 0, isLoading: true }),
    INITIAL_ERROR_TARGET,
  );

  // Coarse tiles visible + initial models loaded -> step to refining
  const step2 = computeAdaptiveErrorTarget(
    { visibleTilesSize: 2, terrainMeshes: 2, modelsLoaded: 8, loadProgress: 0.3, isLoading: true },
    INITIAL_ERROR_TARGET,
  );
  assert.equal(step2, REFINING_ERROR_TARGET);

  // Mid-detail meshes settled -> step to final detail
  const step3 = computeAdaptiveErrorTarget(
    { visibleTilesSize: 10, terrainMeshes: 10, modelsLoaded: 40, loadProgress: 0.7, isLoading: true },
    step2,
  );
  assert.equal(step3, FINAL_ERROR_TARGET);

  // Never relaxes back upward even if new tiles enter frustum
  assert.equal(
    computeAdaptiveErrorTarget(
      { visibleTilesSize: 0, terrainMeshes: 0, modelsLoaded: 0, loadProgress: 0, isLoading: true },
      FINAL_ERROR_TARGET,
    ),
    FINAL_ERROR_TARGET,
  );
});

test('summarizeTerrainProgress distinguishes init, streaming percentage, offline, and ready', () => {
  const init = summarizeTerrainProgress({ terrainMeshes: 0, loadProgress: 0, isLoading: true });
  assert.equal(init.stage, 'loading-terrain');
  assert.equal(init.isReady, false);
  assert.equal(init.badgeText, 'terrain init');
  assert.ok(!init.badgeText.includes('…'));

  const streaming = summarizeTerrainProgress({ terrainMeshes: 5, loadProgress: 0.424, isLoading: true });
  assert.equal(streaming.stage, 'streaming');
  assert.equal(streaming.progressPct, 42);
  assert.equal(streaming.isReady, false);
  assert.equal(streaming.badgeText, 'terrain 42%');

  // When LOD refines and newly queued tiles lower raw loadProgress, badge never counts backward
  const refining = summarizeTerrainProgress(
    { terrainMeshes: 19, loadProgress: 0.33, isLoading: true },
    streaming.progressPct,
  );
  assert.equal(refining.progressPct, 42);
  assert.equal(refining.badgeText, 'terrain 42%');

  const ready = summarizeTerrainProgress({ terrainMeshes: 14, loadProgress: 1, isLoading: false });
  assert.equal(ready.stage, 'ready');
  assert.equal(ready.progressPct, 100);
  assert.equal(ready.isReady, true);
  assert.equal(ready.badgeText, null);

  // Coarse/mid completion must not claim ready before final LOD is reached or on the exact tick LOD tightens
  const coarseDone = summarizeTerrainProgress({
    terrainMeshes: 8, loadProgress: 1, isLoading: false, errorTarget: REFINING_ERROR_TARGET,
  });
  assert.equal(coarseDone.isReady, false);
  assert.equal(coarseDone.stage, 'streaming');

  const justTightened = summarizeTerrainProgress({
    terrainMeshes: 8, loadProgress: 1, isLoading: false, errorTarget: FINAL_ERROR_TARGET, lodTightened: true,
  });
  assert.equal(justTightened.isReady, false);

  const offline = summarizeTerrainProgress({
    terrainMeshes: 0, loaded: 0, failed: 3, loadErrors: 3, isLoading: false,
  });
  assert.equal(offline.stage, 'offline');
  assert.equal(offline.isReady, false);
  assert.equal(offline.badgeText, 'terrain offline');
});
