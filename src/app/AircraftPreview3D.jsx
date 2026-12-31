/**
 * Interactive 3D aircraft showcase for Screen 2 (`Select Aircraft` + fullscreen showcase overlay).
 *
 * Loads the real Cessna 172 Skyhawk exterior GLB (`KR_EXTERIOR_URL`) inside a
 * lightweight R3F OrbitControls stage so the user can inspect and rotate the
 * airframe before launching. Falls back cleanly if WebGL or asset load fails.
 */
import { Component, Suspense, useEffect, useMemo, useRef } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { OrbitControls, useGLTF } from '@react-three/drei';
import { KR_EXTERIOR_URL, KR_SCALE } from '../aircraft/krExteriorConfig.js';

const CAMERA_PRESETS = {
  iso: { pos: [4.8, 1.55, 5.0], target: [0, -0.1, 0] },
  front: { pos: [0.05, 0.85, 6.2], target: [0, -0.1, 0] },
  side: { pos: [6.4, 0.95, 0.1], target: [0, -0.1, 0] },
  top: { pos: [0.05, 6.6, 0.75], target: [0, -0.1, 0] },
};

class PreviewErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed) return this.props.fallback;
    return this.props.children;
  }
}

function CameraPresetRig({ preset = 'iso', controlsRef }) {
  const { camera } = useThree();

  useEffect(() => {
    const p = CAMERA_PRESETS[preset] ?? CAMERA_PRESETS.iso;
    camera.position.set(p.pos[0], p.pos[1], p.pos[2]);
    if (controlsRef.current) {
      controlsRef.current.target.set(p.target[0], p.target[1], p.target[2]);
      controlsRef.current.update();
    } else {
      camera.lookAt(p.target[0], p.target[1], p.target[2]);
    }
  }, [preset, camera, controlsRef]);

  return null;
}

function CessnaModelMesh({ scaleMul = 1 }) {
  const { scene } = useGLTF(KR_EXTERIOR_URL);
  const cloned = useMemo(() => scene.clone(), [scene]);

  return (
    <group position={[0, -0.48, 0]} rotation={[0, -Math.PI * 0.22, 0]} scale={KR_SCALE * 0.42 * scaleMul}>
      <primitive object={cloned} />
    </group>
  );
}

function PreviewFallback({ aircraft }) {
  return (
    <div className="aircraft-3d-fallback">
      <img
        src="/ui/avionix-landingBg.png"
        alt={`${aircraft?.name ?? 'Aircraft'} preview`}
        className="aircraft-3d-fallback-img"
      />
      <span className="aircraft-3d-fallback-tag">{aircraft?.name ?? 'Cessna 172S Skyhawk'} · Interactive 3D Airframe</span>
    </div>
  );
}

export function AircraftPreview3D({
  aircraft,
  variant = 'inline',
  preset = 'iso',
  suspended = false,
}) {
  const controlsRef = useRef(null);

  if (!aircraft?.flyable) {
    return (
      <div className={`aircraft-3d-stage aircraft-3d-coming-soon${variant === 'showcase' ? ' is-showcase' : ''}`}>
        <div className="aircraft-soon-badge">FUTURE EXPANSION SLOT</div>
        <div className="aircraft-soon-name">{aircraft?.name}</div>
        <div className="aircraft-soon-note">{aircraft?.subtitle}</div>
      </div>
    );
  }

  if (suspended) {
    return (
      <div className={`aircraft-3d-stage${variant === 'showcase' ? ' is-showcase' : ''}`}>
        <div className="aircraft-3d-hint">Inspecting in expanded 3D hangar…</div>
      </div>
    );
  }

  const isShowcase = variant === 'showcase';

  return (
    <div
      className={`aircraft-3d-stage${isShowcase ? ' is-showcase' : ''}`}
      data-testid={isShowcase ? 'aircraft-showcase-viewer' : 'aircraft-3d-viewer'}
    >
      <PreviewErrorBoundary fallback={<PreviewFallback aircraft={aircraft} />}>
        <Canvas
          camera={{ position: [4.0, 1.35, 4.2], fov: isShowcase ? 31 : 35, near: 0.1, far: 100 }}
          dpr={[1, 1.75]}
          gl={{ antialias: true, alpha: true }}
        >
          <ambientLight intensity={1.2} color="#d6e7ff" />
          <directionalLight position={[5, 6, 4]} intensity={2.25} color="#fff3e0" />
          <directionalLight position={[-5, 2, -4]} intensity={1.0} color="#38bdf8" />
          <CameraPresetRig preset={preset} controlsRef={controlsRef} />
          <Suspense fallback={null}>
            <CessnaModelMesh scaleMul={1} />
          </Suspense>
          <OrbitControls
            ref={controlsRef}
            enablePan={false}
            enableZoom
            minDistance={2.2}
            maxDistance={7.8}
            minPolarAngle={0.2}
            maxPolarAngle={Math.PI * 0.49}
            autoRotate
            autoRotateSpeed={isShowcase ? 0.55 : 0.85}
          />
        </Canvas>
      </PreviewErrorBoundary>
      <div className="aircraft-3d-hint">Drag to rotate 360° · Scroll to zoom</div>
    </div>
  );
}
