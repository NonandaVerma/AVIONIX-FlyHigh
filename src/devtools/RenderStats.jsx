/**
 * Dev-only handle on the renderer, for measuring instead of guessing.
 *
 * `window.__renderStats()` reports what the GPU was actually asked to do on
 * the last frame — draw calls, triangles, programs, plus a rolling frame time
 * sampled here rather than inferred from the FPS counter.
 *
 * This exists because the cockpit's frame rate problem was described in terms
 * of "241 draw calls", a number that came from counting meshes in the asset
 * rather than from the renderer. Those are not the same thing: three.js merges
 * nothing by itself, but it does frustum-cull, so the real figure can be lower
 * — or higher, once instruments and shadows are counted.
 *
 * Never imported by anything that renders in production.
 */
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef } from 'react';

export function RenderStats() {
  const { gl, scene, camera } = useThree();
  const frames = useRef([]);

  useFrame((_, dt) => {
    const f = frames.current;
    f.push(dt);
    if (f.length > 180) f.shift();
  });

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    window.__renderStats = () => {
      const f = [...frames.current].sort((a, b) => a - b);
      const pct = (q) => (f.length ? f[Math.min(f.length - 1, Math.floor(f.length * q))] : 0);
      let meshes = 0;
      let visibleMeshes = 0;
      const materials = new Set();
      scene.traverse((o) => {
        if (!o.isMesh) return;
        meshes++;
        if (o.visible) visibleMeshes++;
        const m = Array.isArray(o.material) ? o.material : [o.material];
        for (const mat of m) if (mat) materials.add(mat.uuid);
      });
      return {
        drawCalls: gl.info.render.calls,
        triangles: gl.info.render.triangles,
        programs: gl.info.programs?.length ?? 0,
        geometries: gl.info.memory.geometries,
        textures: gl.info.memory.textures,
        meshesInScene: meshes,
        meshesVisible: visibleMeshes,
        distinctMaterials: materials.size,
        fpsMedian: pct(0.5) ? 1 / pct(0.5) : 0,
        fps1pcLow: pct(0.99) ? 1 / pct(0.99) : 0,
        samples: f.length,
      };
    };
    window.__resetFrameSamples = () => { frames.current = []; };
    // Handle for attribution experiments (shadow map on/off, etc).
    window.__rendererHandle = gl;

    /*
      The scene itself, so a profiler can ask what the materials ACTUALLY are
      rather than only how many there are. A count of 358 distinct materials
      across 566 meshes says almost nothing on its own — the question is
      whether they are genuinely different or the same few repeated, and only
      walking them answers it.
    */
    window.__sceneHandle = scene;
    return () => {
      delete window.__renderStats;
      delete window.__sceneHandle;
      delete window.__resetFrameSamples;
      delete window.__rendererHandle;
    };
  }, [gl, scene, camera]);

  return null;
}
