/**
 * Pure terrain-streaming LOD ramp & progress summarization model.
 *
 * Keeps initial load coarse so overview valley geometry lands in seconds instead
 * of saturating the download queue with hundreds of horizon z14 tiles, then
 * progressively refines down to full resolution.
 */

export const INITIAL_ERROR_TARGET = 12;
export const REFINING_ERROR_TARGET = 3;
export const FINAL_ERROR_TARGET = 1;

/**
 * Monotonically tighten `TilesRenderer.errorTarget` as coarse and mid-level
 * terrain meshes land so the local valley renders fast before z14 fills in.
 */
export function computeAdaptiveErrorTarget(stats, currentTarget = INITIAL_ERROR_TARGET) {
  const current = Number.isFinite(currentTarget) ? currentTarget : INITIAL_ERROR_TARGET;
  const visibleTilesSize = stats?.visibleTilesSize ?? 0;
  const terrainMeshes = stats?.terrainMeshes ?? 0;
  const modelsLoaded = stats?.modelsLoaded ?? 0;
  const loadProgress = Number.isFinite(stats?.loadProgress) ? stats.loadProgress : 0;
  const isLoading = Boolean(stats?.isLoading);

  let desired = INITIAL_ERROR_TARGET;

  const coarseLanded =
    visibleTilesSize >= 1
    && terrainMeshes >= 1
    && (!isLoading || modelsLoaded >= 8 || loadProgress >= 0.45);

  if (coarseLanded) {
    desired = REFINING_ERROR_TARGET;
  }

  const midLanded =
    terrainMeshes >= 8
    && (!isLoading || loadProgress >= 0.65);

  if (midLanded) {
    desired = FINAL_ERROR_TARGET;
  }

  // Never relax back upward once refined — prevents LOD oscillation.
  return Math.min(current, desired);
}

/**
 * Summarize terrain load progress cleanly for the HUD without using ellipsis
 * characters or falsely marking `ready` on a single global z0 tile.
 */
export function summarizeTerrainProgress(stats, prevPct = 0) {
  const terrainMeshes = stats?.terrainMeshes ?? 0;
  const rawProgress = Number.isFinite(stats?.loadProgress) ? stats.loadProgress : 0;
  const rawPct = Math.round(Math.max(0, Math.min(1, rawProgress)) * 100);
  const isLoading = Boolean(stats?.isLoading);
  const failed = stats?.failed ?? 0;
  const loadErrors = stats?.loadErrors ?? 0;
  const loaded = stats?.loaded ?? 0;
  const errorTarget = Number.isFinite(stats?.errorTarget) ? stats.errorTarget : FINAL_ERROR_TARGET;
  const lodTightened = Boolean(stats?.lodTightened);
  const floorPct = Number.isFinite(prevPct) ? Math.max(0, Math.min(99, prevPct)) : 0;
  const progressPct = terrainMeshes >= 1 ? Math.max(floorPct, rawPct) : rawPct;

  if (!isLoading && (failed > 0 || loadErrors > 0) && terrainMeshes === 0 && loaded === 0) {
    return {
      stage: 'offline',
      progressPct: 0,
      isReady: false,
      badgeText: 'terrain offline',
    };
  }

  if (errorTarget <= FINAL_ERROR_TARGET && !lodTightened && terrainMeshes >= 6 && (!isLoading || progressPct >= 98)) {
    return {
      stage: 'ready',
      progressPct: 100,
      isReady: true,
      badgeText: null,
    };
  }

  if (terrainMeshes >= 4) {
    const pct = Math.max(1, progressPct);
    return {
      stage: 'streaming',
      progressPct: pct,
      isReady: false,
      badgeText: `terrain ${pct}%`,
    };
  }

  return {
    stage: 'loading-terrain',
    progressPct,
    isReady: false,
    badgeText: progressPct > 0 ? `terrain ${progressPct}%` : 'terrain init',
  };
}
