/**
 * WeatherVisualEngine — the rendering half.
 *
 * Replaces the hardcoded sky, lighting and cloud block that used to live in
 * Airport.jsx. Same visual language, same values when there is no weather —
 * but now every number comes from weatherVisualModel.js, which gets them from
 * the weather engine.
 *
 * ── PERFORMANCE DISCIPLINE ──
 * Two update paths, deliberately separated:
 *
 *   CONTINUOUS (fog colour/distances, light intensities) — mutated in place
 *   inside useFrame, easing toward the target. No React involvement at all, so
 *   a changing sky costs zero re-renders.
 *
 *   DISCRETE (how many cloud decks, sky shader parameters) — React state, but
 *   updated only when a QUANTISED signature changes. Cloud cover drifting from
 *   0.52 to 0.54 changes nothing; crossing from scattered to broken rebuilds
 *   the decks once. In practice this is a handful of re-renders per flight.
 *
 * Nothing here is on a network path and nothing here fetches.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Sky, Cloud, Clouds } from '@react-three/drei';
import * as THREE from 'three';

import { weather } from './weatherRuntime.js';
import { visualTargets, CLEAR_DAY } from './weatherVisualModel.js';
import { solarPosition, sunVector } from '../environment/solarPosition.js';
import { composeLighting } from '../environment/daylightModel.js';
import { SkyEnvMap } from '../environment/SkyEnvMap.jsx';

/**
 * How far away the sun is placed in the scene.
 *
 * Only the DIRECTION matters — a directional light is parallel rays and the
 * sky shader normalises its vector — but the distance has to clear the scene
 * so the shadow camera and the sky dome both see it from outside.
 */
const SUN_DISTANCE = 500;

/**
 * Where the sun is, for this place at this moment.
 *
 * Replaces a hardcoded vector that put every airport at permanent local noon:
 * Dubai and Half Moon Bay were lit identically whatever the clock said.
 *
 * Falls back to the old fixed direction only when the weather engine has not
 * yet reported a position — a few hundred milliseconds at startup. Returning
 * a null sun instead would make the scene flash black on load.
 */
function sunFromSnapshot(snapshot, fallbackAirport) {
  /*
    The WEATHER snapshot is the preferred source, because it carries the
    simulation clock — which may be accelerated or set to a target time.

    But it arrives over the network, and until it does we already know
    everything the sun needs: the selected airport's latitude and longitude,
    and the wall clock. Waiting for a fetch to decide whether it is day was
    a self-inflicted problem, and a bad one — the scene opened on a confident
    bright noon for about eight seconds and then flipped to night, which
    reads as a broken renderer rather than as loading.

    So: use the snapshot when it exists, and fall back to the airport and the
    real clock rather than to a hardcoded midday.
  */
  const lat = snapshot?.position?.latDeg ?? fallbackAirport?.latDeg;
  const lon = snapshot?.position?.lonDeg ?? fallbackAirport?.lonDeg;
  const ms = snapshot?.time?.validTimeMs ?? Date.now();
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(ms)) {
    /*
      Only reached before an airport is selected at all. Kept dim rather than
      bright: opening dark and brightening is a far less jarring correction
      than opening bright and going dark, because the eye reads the first as
      loading and the second as a fault.
    */
    return { elevationDeg: -4, azimuthDeg: 225, position: [-260, -40, -220] };
  }
  const { elevationDeg, azimuthDeg } = solarPosition(lat, lon, ms);
  const v = sunVector(elevationDeg, azimuthDeg);
  return {
    elevationDeg,
    azimuthDeg,
    position: [v.x * SUN_DISTANCE, v.y * SUN_DISTANCE, v.z * SUN_DISTANCE],
  };
}

/** Scratch objects, so the frame loop allocates nothing. */
const tmpSun = new THREE.Vector3();
const tmpColor = new THREE.Color();
const tmpHorizonHaze = new THREE.Color('#dfe4ec');

/** Ease a value toward a target with a time constant, frame-rate independent. */
const ease = (current, target, dt, tau = 1.5) =>
  current + (target - current) * (1 - Math.exp(-dt / tau));

/**
 * Quantise the parts of the visual state that require a React re-render, so
 * small fluctuations do not churn the tree.
 */
function discreteSignature(t) {
  const renderBase = t.cloudRenderBaseMslM ?? t.cloudBaseMslM;
  return [
    /*
      The sun's elevation, quantised to a quarter of a degree.

      It has to be in the signature or the <Sky> shader never learns the sun
      has moved — but at full precision it would change every tick and re-render
      the tree continuously. A quarter degree is roughly one minute of real
      time near the horizon, which is finer than the eye tracks and coarse
      enough to be nearly free.
    */
    Math.round((t.sunElevationDeg ?? 0) * 4),
    Math.round((t.daylight?.nightness ?? 0) * 20),
    t.cloudLayers,
    Math.round((t.cloudOpacity ?? 0) * 10),
    renderBase == null ? 'x' : Math.round(renderBase / 150),
    Math.round((t.turbidity ?? 0) * 2),
    Math.round((t.rayleigh ?? 0) * 50),
    Math.round((t.mieCoefficient ?? 0) * 1000),
    Math.round((t.rainRate ?? 0) * 8),
    Math.round((t.snowRate ?? 0) * 8),
  ].join('|');
}

/**
 * Precipitation.
 *
 * A camera-locked box of points that fall and wrap. Cheap and honest: it is
 * rain you fly through, not simulated droplet physics, and the particle COUNT
 * is driven by the modelled precipitation rate so heavier rain looks heavier.
 *
 * Skipped entirely when the rate is zero — no geometry, no draw call, no
 * per-frame work. That is the difference between a weather effect and a
 * permanent performance cost.
 */
function Precipitation({ rate, snow }) {
  const { camera } = useThree();
  const ref = useRef();

  const count = Math.round(rate * (snow ? 1400 : 2600));
  const spread = snow ? 70 : 60;
  const fallSpeed = snow ? 1.6 : 18;

  const { positions, speeds } = useMemo(() => {
    const p = new Float32Array(Math.max(1, count) * 3);
    const s = new Float32Array(Math.max(1, count));
    for (let i = 0; i < count; i++) {
      p[i * 3] = (Math.random() - 0.5) * spread;
      p[i * 3 + 1] = Math.random() * spread;
      p[i * 3 + 2] = (Math.random() - 0.5) * spread;
      s[i] = fallSpeed * (0.75 + Math.random() * 0.5);
    }
    return { positions: p, speeds: s };
  }, [count, spread, fallSpeed]);

  useFrame((_, dt) => {
    if (!ref.current || count === 0) return;
    const d = Math.min(dt, 0.1);
    const arr = ref.current.geometry.attributes.position.array;
    for (let i = 0; i < count; i++) {
      arr[i * 3 + 1] -= speeds[i] * d;
      if (snow) arr[i * 3] += Math.sin(arr[i * 3 + 1] * 0.3 + i) * 0.015;
      if (arr[i * 3 + 1] < -spread * 0.5) {
        arr[i * 3] = (Math.random() - 0.5) * spread;
        arr[i * 3 + 1] = spread * 0.5;
        arr[i * 3 + 2] = (Math.random() - 0.5) * spread;
      }
    }
    ref.current.geometry.attributes.position.needsUpdate = true;
    // Follow the camera so the volume is always around the viewer.
    ref.current.position.copy(camera.position);
  });

  if (count === 0) return null;

  return (
    <points ref={ref} frustumCulled={false}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <pointsMaterial
        size={snow ? 0.22 : 0.09}
        color={snow ? '#ffffff' : '#9fb4c4'}
        transparent
        opacity={snow ? 0.85 : 0.55}
        sizeAttenuation
        depthWrite={false}
      />
    </points>
  );
}

/**
 * Cloud decks.
 *
 * Billboard clouds (drei's `Clouds`), positioned at the weather engine's cloud
 * base and scaled in opacity by coverage. `origin` converts the base from MSL
 * to the scene's local ENU metres.
 *
 * LIMITATION, stated plainly: these are billboards. They are not volumetric,
 * they cast no shadows, and their shapes carry no meteorological meaning. What
 * IS data-driven is how many there are, how opaque they are, and how high.
 */
let cachedCloudTextureUrl = null;

/**
 * Local procedural soft multi-lobe cloud puff texture (data URL).
 *
 * Replaces drei's default external `rawcdn.githack.com/.../cloud.png` fetch:
 * zero network dependency (works offline and in isolated environments), never
 * crashes the R3F tree on CDN errors, and produces smooth feathered cloud
 * silhouettes instead of harsh dark-grey cutouts.
 */
function getCloudTextureUrl() {
  if (cachedCloudTextureUrl) return cachedCloudTextureUrl;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const puffs = [
    { x: 128, y: 128, r: 98, a: 0.78 },
    { x: 74, y: 140, r: 76, a: 0.64 },
    { x: 182, y: 142, r: 74, a: 0.62 },
    { x: 102, y: 92, r: 68, a: 0.64 },
    { x: 158, y: 98, r: 62, a: 0.58 },
    { x: 128, y: 156, r: 80, a: 0.54 },
    { x: 48, y: 154, r: 52, a: 0.36 },
    { x: 208, y: 154, r: 50, a: 0.34 },
  ];

  for (const p of puffs) {
    const g = ctx.createRadialGradient(p.x, p.y - p.r * 0.14, p.r * 0.1, p.x, p.y, p.r);
    // Warm sunlit upper puff, soft cool-blue underside (realistic cumulus volume).
    const isTop = p.y < 120;
    const r = isTop ? 255 : 238;
    const gr = isTop ? 254 : 242;
    const b = 255;
    g.addColorStop(0, `rgba(${r}, ${gr}, ${b}, ${p.a})`);
    g.addColorStop(0.55, `rgba(${r - 12}, ${gr - 10}, ${b - 4}, ${p.a * 0.52})`);
    g.addColorStop(1, 'rgba(218, 228, 240, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }

  cachedCloudTextureUrl = canvas.toDataURL('image/png');
  return cachedCloudTextureUrl;
}

function CloudDecks({ layers, opacity, baseMslM, originAltM, color = '#f2f6fa' }) {
  const textureUrl = useMemo(() => getCloudTextureUrl(), []);
  const driftRef = useRef();

  // Gently drift the cloud deck across the sky without triggering React re-renders.
  useFrame((_, rawDt) => {
    if (!driftRef.current) return;
    const dt = Math.min(rawDt, 0.1);
    driftRef.current.position.x = (driftRef.current.position.x + dt * 5.5 + 9000) % 18000 - 9000;
  });

  if (!layers || baseMslM == null || !textureUrl) return null;
  const y = baseMslM - originAltM;

  const decks = [
    { seed: 1, pos: [1400, y, -3200], bounds: [5600, 220, 5600], volume: 880, segments: 34, fade: 340, growth: 8, opacityMul: 0.88 },
    { seed: 7, pos: [-3800, y + 260, 2400], bounds: [5200, 200, 5200], volume: 820, segments: 30, fade: 380, growth: 9, opacityMul: 0.78 },
    { seed: 13, pos: [4600, y + 180, 4200], bounds: [4800, 180, 4800], volume: 760, segments: 26, fade: 420, growth: 9, opacityMul: 0.7 },
  ].slice(0, layers);

  return (
    <group ref={driftRef}>
    <Clouds material={THREE.MeshBasicMaterial} texture={textureUrl} limit={260} range={9000}>
      {decks.map((d) => (
        <Cloud
          key={d.seed}
          seed={d.seed}
          segments={d.segments}
          bounds={d.bounds}
          volume={d.volume}
          fade={d.fade}
          growth={d.growth}
          /*
            Clouds are lit by the sun like everything else. Leaving them at a
            fixed near-white made them glow against a dark sky — the one
            object in the scene that had not noticed it was night.
          */
          color={color}
          opacity={Math.min(0.72, opacity * d.opacityMul)}
          position={d.pos}
        />
      ))}
    </Clouds>
    </group>
  );
}

/**
 * The whole weather-driven environment: sky, sun, fill light, cloud decks,
 * fog and precipitation.
 *
 * @param {number} originAltM scene origin altitude (MSL metres), so cloud
 *   bases given in MSL land at the right height in the local ENU frame.
 */
export function WeatherVisuals({ originAltM = 0, airport = null }) {
  const { scene } = useThree();

  const sunRef = useRef();
  const fillRef = useRef();
  const hemiRef = useRef();

  /** Continuously-eased values. Never React state. */
  const live = useRef({
    /*
      The sun's own position is eased too. The engine only produces a snapshot
      at 1 Hz, and at a high time-rate the sun can move visibly in that
      second — easing turns a once-a-second step into a glide.
    */
    sunPos: new THREE.Vector3(-260, 340, -220),
    fogColor: new THREE.Color(CLEAR_DAY.fogColor),
    fogNear: CLEAR_DAY.fogNear,
    fogFar: CLEAR_DAY.fogFar,
    sunIntensity: CLEAR_DAY.sunIntensity,
    fillIntensity: CLEAR_DAY.fillIntensity,
    hemiIntensity: CLEAR_DAY.hemiIntensity,
  });
  /** Latest targets, refreshed from the weather engine at 1 Hz. */
  const target = useRef({ ...CLEAR_DAY, fogColorObj: new THREE.Color(CLEAR_DAY.fogColor) });
  const [discrete, setDiscrete] = useState(() => ({ ...CLEAR_DAY }));
  const sigRef = useRef('');

  // Poll the engine's snapshot. 1 Hz: the engine itself only produces a new
  // snapshot that often, so anything faster is pure waste.
  useEffect(() => {
    const read = () => {
      const base = visualTargets(weather.snapshot);
      const sun = sunFromSnapshot(weather.snapshot, airport);
      /*
        Weather first, then time of day on top of it. The order is the whole
        point: daylight SCALES what the cloud cover decided, so an overcast
        midnight cannot end up brighter than a clear one.
      */
      const t = {
        ...composeLighting(base, sun.elevationDeg),
        sunElevationDeg: sun.elevationDeg,
        sunPosition: sun.position,
      };
      target.current = { ...t, fogColorObj: new THREE.Color(t.fogColor) };
      /*
        Dev handle for the verification scripts. Lighting is one of the few
        things with no number on screen to read back, so without this the only
        way to check a sun angle or a sky parameter is to look at a picture
        and guess.
      */
      if (import.meta.env.DEV) {
        window.__skyDebug = {
          sunElevationDeg: sun.elevationDeg,
          sunAzimuthDeg: sun.azimuthDeg,
          sunPosition: sun.position,
          nightness: t.daylight?.nightness,
          lightFactor: t.daylight?.lightFactor,
          sunIntensity: t.sunIntensity,
          hemiIntensity: t.hemiIntensity,
          turbidity: t.turbidity,
          rayleigh: t.rayleigh,
          mieCoefficient: t.mieCoefficient,
          fogColor: t.fogColor,
          cloudColor: t.cloudColor,
        };
      }
      const sig = discreteSignature(t);
      if (sig !== sigRef.current) {
        sigRef.current = sig;
        setDiscrete(t);
      }
    };
    read();
    const id = setInterval(read, 1000);
    return () => clearInterval(id);
    /*
      Re-seeded when the airport changes, so switching fields gets that
      field's daylight on the first frame rather than carrying the previous
      one's across the transition.
    */
  }, [airport?.latDeg, airport?.lonDeg]);

  // Make sure a fog object exists to mutate. App.jsx declares one as a direct
  // <Canvas> child; this is the safety net if that ever changes, and it keeps
  // the "fog must belong to the scene" lesson from being relearned.
  useEffect(() => {
    if (!scene.fog) scene.fog = new THREE.Fog(CLEAR_DAY.fogColor, CLEAR_DAY.fogNear, CLEAR_DAY.fogFar);
    /*
      Dev handle for the verification scripts. Several things in the scene —
      signs, lights, structures — have no DOM representation at all, so
      without a way in the only way to check they exist is to photograph them
      and hope the camera is pointing the right way.
    */
    if (import.meta.env.DEV) window.__scene = scene;
  }, [scene]);

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.25);
    const l = live.current;
    const t = target.current;

    // Weather changes over tens of seconds, not instantly. Easing here is what
    // stops a cell boundary or a new METAR snapping the whole scene.
    l.fogNear = ease(l.fogNear, t.fogNear, dt, 4);
    l.fogFar = ease(l.fogFar, t.fogFar, dt, 4);
    l.fogColor.lerp(t.fogColorObj, 1 - Math.exp(-dt / 4));
    l.sunIntensity = ease(l.sunIntensity, t.sunIntensity, dt, 3);
    l.fillIntensity = ease(l.fillIntensity, t.fillIntensity, dt, 3);
    l.hemiIntensity = ease(l.hemiIntensity, t.hemiIntensity, dt, 3);
    if (t.sunPosition) {
      l.sunPos.lerp(
        tmpSun.set(t.sunPosition[0], t.sunPosition[1], t.sunPosition[2]),
        1 - Math.exp(-dt / 1.5),
      );
    }

    /*
      The scene BACKGROUND carries the night sky.

      `<Sky>` is the Preetham daylight model. Measured with its own uniforms
      at rayleigh 0.005 and turbidity 0.27 — effectively no scattering left —
      it still renders a flat mid-grey, because the model has no night term at
      all. Winding its parameters down is not enough, and a dark sphere inside
      the dome cannot work either: it has to sit outside the scene to cover
      the sky, which puts it past the camera's 60 km far plane.

      So the background is painted the night colour and the dome is retired
      once it has nothing left to contribute. The cut happens at nightness
      0.92 — well after the sky has already faded to near its darkest — so
      what is removed is a dim grey wash rather than a visible sky.
    */
    if (scene.background?.isColor) scene.background.copy(l.fogColor);
    else scene.background = l.fogColor.clone();

    if (scene.fog) {
      // Gently lift low-sun fog colour toward crisp atmospheric horizon haze so
      // distant terrain melts seamlessly into the sky without a flat beige bar.
      scene.fog.color.copy(l.fogColor);
      if (t.sunElevationDeg > 0 && t.sunElevationDeg < 18) {
        scene.fog.color.lerp(tmpHorizonHaze, 0.28 * (1 - t.sunElevationDeg / 18));
      }
      scene.fog.near = l.fogNear;
      scene.fog.far = Math.max(l.fogFar, t.sunElevationDeg > 0 ? 28000 : l.fogFar);
    }
    if (sunRef.current) {
      sunRef.current.intensity = l.sunIntensity;
      sunRef.current.position.copy(l.sunPos);
      /*
        The sun colour is eased through the same path as everything else, but
        it lives on the light rather than in `live` because three.js owns the
        Color object. Dawn runs through it in a couple of minutes of sim time,
        so a snap here would be visible.
      */
      if (t.sunColor) sunRef.current.color.lerp(tmpColor.set(t.sunColor), 1 - Math.exp(-dt / 3));
    }
    if (fillRef.current) fillRef.current.intensity = l.fillIntensity;
    if (hemiRef.current) hemiRef.current.intensity = l.hemiIntensity;
  });

  return (
    <>
      <SkyEnvMap sunElevationDeg={discrete.sunElevationDeg ?? 25} />
      <Sky
        visible={(discrete.daylight?.nightness ?? 0) < 0.92}
        distance={450000}
        sunPosition={discrete.sunPosition ?? [-260, 340, -220]}
        turbidity={discrete.turbidity}
        rayleigh={discrete.rayleigh}
        mieCoefficient={discrete.mieCoefficient}
        mieDirectionalG={discrete.mieDirectionalG}
      />

      <hemisphereLight ref={hemiRef} args={['#cfe2ff', '#8a8468', CLEAR_DAY.hemiIntensity]} />
      <directionalLight
        ref={fillRef}
        position={[180, 120, 260]}
        intensity={CLEAR_DAY.fillIntensity}
        color="#cfe0f5"
      />
      <directionalLight
        ref={sunRef}
        position={discrete.sunPosition ?? [-260, 340, -220]}
        intensity={CLEAR_DAY.sunIntensity}
        color={discrete.sunColor ?? CLEAR_DAY.sunColor}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-120}
        shadow-camera-right={120}
        shadow-camera-top={120}
        shadow-camera-bottom={-120}
        shadow-camera-far={900}
        shadow-bias={-0.0004}
      />

      <CloudDecks
        color={discrete.cloudColor}
        layers={discrete.cloudLayers}
        opacity={discrete.cloudOpacity}
        baseMslM={discrete.cloudRenderBaseMslM ?? discrete.cloudBaseMslM}
        originAltM={originAltM}
      />

      <Precipitation rate={discrete.rainRate} snow={false} />
      <Precipitation rate={discrete.snowRate} snow />
    </>
  );
}
