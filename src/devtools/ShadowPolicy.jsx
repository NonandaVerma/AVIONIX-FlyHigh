/**
 * Stop re-rendering the shadow map when nobody can see a shadow.
 *
 * Measured (scripts/perf-cockpit.mjs attribution): with the static cockpit
 * already merged, disabling shadows raised the cockpit from 38.0 to 42.6 FPS
 * median and 15.3 to 24.3 at the 1% low — the shadow pass is a real cost, and
 * it is pure waste from the left seat: the exterior airframe is hidden in
 * cockpit view and the interior is set not to cast.
 *
 * `autoUpdate = false` is used rather than `enabled = false` deliberately.
 * Turning the shadow map off changes material defines, which forces every
 * shader in the scene to recompile — a visible freeze every time the camera
 * mode changes. Freezing the update keeps the shaders intact and simply skips
 * the extra render pass; switching back is instant.
 *
 * This affects rendering only. The simulation never sees it.
 */
import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';

export function ShadowPolicy({ cameraMode }) {
  const { gl } = useThree();

  useEffect(() => {
    const inside = cameraMode === 'cockpit';
    gl.shadowMap.autoUpdate = !inside;
    if (!inside) gl.shadowMap.needsUpdate = true; // refresh once on the way out
  }, [gl, cameraMode]);

  return null;
}
