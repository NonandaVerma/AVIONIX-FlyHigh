/**
 * Runway lighting, rendered.
 *
 * The layout comes entirely from `runwayLighting.js`, which knows the
 * published standards and nothing about three.js. This file knows three.js and
 * nothing about the standards.
 *
 * ── THEY ARE ON WHEN IT IS DARK, AND NOT BEFORE ──
 * At the fields in this simulator the runway lighting is pilot-controlled and
 * is simply not on in daylight. Rendering a visible light at midday would be
 * wrong twice over: it is not what is there, and it would teach a sight
 * picture that does not exist. Intensity follows `nightness`, the same ramp
 * the sky uses, so the lights come up as the sky goes down rather than
 * switching at a threshold.
 *
 * ── ONE DRAW CALL ──
 * A 1,500 m runway carries about 130 fixtures. As individual meshes that is
 * 130 draw calls every frame for objects a few pixels across. A single
 * `Points` with per-vertex colour draws them all at once, and point size
 * attenuates with distance for free — which is the behaviour real lights have
 * anyway.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';

import { runwayLights, taxiwayLights, papiColour, LIGHT } from './runwayLighting.js';
import { getOsmAirportScenery } from './osmScenery.js';
import { lightingFor } from './airportLighting.js';
import { haloTexture, coreTexture } from './lightSprites.js';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { geodeticToEnu } from '../utils/units.js';
import { T } from '../simulation/telemetry.js';
import { weather } from '../weather/weatherRuntime.js';
import { solarPosition } from './solarPosition.js';
import { daylight } from './daylightModel.js';

/**
 * How dark it is, read from the same source the sky uses.
 *
 * Computed here rather than threaded down as a prop so the lighting cannot
 * drift out of step with the sky: both read the weather engine's position and
 * valid time and run the same two functions. A prop would have added a second
 * path that could be stale, and lights that come on at a different moment
 * from the sunset would be worse than no lights.
 */
function useNightness() {
  const [n, setN] = useState(0);
  useEffect(() => {
    const read = () => {
      const snap = weather.snapshot;
      const lat = snap?.position?.latDeg;
      const lon = snap?.position?.lonDeg;
      const ms = snap?.time?.validTimeMs;
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(ms)) return;
      setN(daylight(solarPosition(lat, lon, ms).elevationDeg).nightness);
    };
    read();
    const id = setInterval(read, 1000);
    return () => clearInterval(id);
  }, []);
  return n;
}

const tmpColor = new THREE.Color();

/**
 * @param {object} geometry      `computeSingleRunwayGeometry` output
 * @param {number} nightness     0 day, 1 full dark
 * @param {object} origin        scene origin, for the aircraft ENU conversion
 * @param {string} activeEnd     which end is being landed towards: 'le' | 'he'
 */
export function RunwayLightsNight({ geometry, allRunways = null, origin, activeEnd = 'le' }) {
  const pointsRef = useRef();
  const matRef = useRef();
  const coreRef = useRef();
  const nightness = useNightness();

  const {
    positions, colors, papiUnits, papiIndex, flashSeq, flashIndex, reilIndex, reilCount,
  } = useMemo(() => {
    const spec = lightingFor(geometry.icao, geometry.designator);
    const {
      edges, thresholds, ends: runwayEnds, centreline, tdz, approach, reil, papi,
    } = runwayLights(geometry, spec);

    // The runway's own axis, for placing the parallel taxiway.
    const { paveLeEnu: le, paveHeEnu: he, widthM, lengthM, centerEnu: centre } = geometry;
    const axLen = Math.hypot(he.x - le.x, he.z - le.z) || 1;
    const ux = (he.x - le.x) / axLen;
    const uz = (he.z - le.z) / axLen;
    const px = -uz;
    const pz = ux;

    const pos = [];
    const col = [];
    const push = (l, hex) => {
      pos.push(l.x, l.y + 0.25, l.z);
      tmpColor.set(hex);
      col.push(tmpColor.r, tmpColor.g, tmpColor.b);
    };

    /*
      Edge colour depends on WHICH WAY the pilot is landing: the amber caution
      zone is at the far end of the runway in use, so the same fixture is
      amber to one approach and white to the other.
    */
    for (const e of edges) push(e, activeEnd === 'le' ? e.colourFromLe : e.colourFromHe);

    /*
      Threshold bars: green at the end being landed TOWARDS, red at the end
      behind. Where the threshold sits on the pavement end those are the two
      faces of one split-lens fixture.

      Where the threshold is DISPLACED they are not. The bar has moved
      hundreds of metres down the runway and has no red face at all — the red
      belongs to the runway end lights below, back at the concrete — so a
      displaced bar seen from behind contributes nothing rather than planting
      a stop signal in the middle of usable pavement.
    */
    for (const t of thresholds) {
      const colour = t.end === activeEnd ? t.colourApproach : t.colourFromRunway;
      if (colour) push(t, colour);
    }

    // Red, at the physical end of the pavement. Only exists where displaced.
    for (const e of runwayEnds) push(e, e.colour);

    /*
      Centreline carries the same directional coding as the edge caution: the
      last 3,000 ft alternates red and white and the last 1,000 ft is solid
      red, which is "runway remaining" told without a single number.
    */
    for (const c of centreline) {
      push(c, activeEnd === 'le' ? c.colourFromLe : c.colourFromHe);
    }

    for (const t of tdz) push(t, t.colour);

    // The approach system belongs to ONE end; the other end's is behind the
    // aircraft and would be visual noise on the wrong side of the field.
    const approachSeq = [];
    const approachStart = pos.length / 3;
    for (const a of approach) {
      push(a, a.colour);
      approachSeq.push(a.flashSeq ?? -1);
    }

    const reilStart = pos.length / 3;
    for (const r of reil) push(r, r.colour);

    /*
      TAXIWAY lighting, for the procedural parallel taxiway `AirportStructures`
      draws. Blue edges and a green centreline — the two colours that mean
      "not a runway", which at night is the distinction a pilot needs before
      any sign is readable.

      The path is derived here rather than exported from `AirportStructures`
      because that component works in the runway's LOCAL frame while these
      lights are in scene ENU; passing its numbers across would have meant
      two places agreeing about an offset, which is two places to get it
      wrong.
    */
    const osmTaxiways = getOsmAirportScenery(geometry.icao)?.taxiways;
    if (osmTaxiways?.length) {
      if (geometry.isPrimary) {
        const rwyList = Array.isArray(allRunways) && allRunways.length ? allRunways : [geometry];
        const insideRunway = (lx, lz) => rwyList.some((rw) => {
          const dx = lx - rw.centerEnu.x;
          const dz = lz - rw.centerEnu.z;
          const sinH = Math.sin(rw.headingRad);
          const cosH = Math.cos(rw.headingRad);
          const along = dx * sinH - dz * cosH;
          const across = dx * cosH + dz * sinH;
          return Math.abs(along) <= rw.lengthM / 2 + 2 && Math.abs(across) <= rw.widthM / 2 + 2;
        });

        for (const tw of osmTaxiways.slice(0, 120)) {
          const path = tw.points.map(([x, z]) => ({ x, z }));
          const taxi = taxiwayLights(path, tw.widthM ?? 15);
          for (const l of [...taxi.edges, ...taxi.centre]) {
            if (!insideRunway(l.x, l.z)) push(l, l.colour);
          }
        }
      }
    } else {
      const half = lengthM * 0.4;
      const taxiOffset = widthM / 2 + 70;
      const taxiPath = [
        {
          x: centre.x - ux * half + px * taxiOffset,
          z: centre.z - uz * half + pz * taxiOffset,
        },
        {
          x: centre.x + ux * half + px * taxiOffset,
          z: centre.z + uz * half + pz * taxiOffset,
        },
      ];
      const taxi = taxiwayLights(taxiPath, 18);
      for (const l of [...taxi.edges, ...taxi.centre]) push(l, l.colour);
    }

    // PAPI starts red and is recoloured every frame from the aircraft.
    const papiStart = pos.length / 3;
    for (const u of papi) push(u, LIGHT.RED);

    return {
      positions: new Float32Array(pos),
      colors: new Float32Array(col),
      papiUnits: papi,
      papiIndex: papiStart,
      flashSeq: approachSeq,
      flashIndex: approachStart,
      reilIndex: reilStart,
      reilCount: reil.length,
    };
  }, [geometry, activeEnd]);

  /*
    Two passes over the SAME points: a wide soft halo, then a tight bright
    core on top. Both are one draw call each, so the whole field costs two.
  */
  /*
    Shared with every other light in the simulator, so a runway lamp, a
    wingtip and an aerodrome beacon all have the same falloff. One module
    knows what a light looks like; nothing here decides for itself.
  */
  const halo = useMemo(() => haloTexture(), []);
  const core = useMemo(() => coreTexture(), []);

  useFrame(() => {
    const mat = matRef.current;
    const core = coreRef.current;
    if (core) {
      // The halo carries most of the apparent brightness; the core is a
      // smaller, harder highlight that keeps near lights from looking fuzzy.
      core.opacity = nightness * 0.95;
      core.visible = nightness > 0.02;
    }
    if (mat) {
      /*
        Fade with the sky rather than switching. `nightness` is already a
        smooth ramp through civil twilight, so the lights come up over the
        same minutes in which the sky goes down — which is when a real
        field's lighting is switched on.
      */
      mat.opacity = nightness * 0.6;
      mat.visible = nightness > 0.02;
    }

    const geo = pointsRef.current?.geometry;
    if (!geo || !simulation.ready || nightness <= 0.02) return;

    /*
      PAPI, recoloured from the AIRCRAFT, not the camera.

      It has to be the aeroplane: in a chase or orbit view the camera is
      nowhere near the cockpit, and a PAPI that answered the camera would
      tell the pilot they were on slope while the aeroplane was not.
    */
    const t = simulation.current;
    const eye = geodeticToEnu(t[T.LAT], t[T.LON], t[T.ALT_MSL], origin);
    const attr = geo.getAttribute('color');
    for (let i = 0; i < papiUnits.length; i++) {
      tmpColor.set(papiColour(papiUnits[i], eye));
      attr.setXYZ(papiIndex + i, tmpColor.r, tmpColor.g, tmpColor.b);
    }
    /*
      THE RABBIT.

      Sequenced flashers fire in turn from the far end inward, about twice a
      second, so the strobes appear to run towards the threshold. It is the
      single most recognisable thing about an instrument approach at night,
      and it is what turns "some lights out there" into "that is the runway,
      and it is over there".
    */
    const nowSec = performance.now() / 1000;
    const RABBIT_HZ = 2;
    const cycle = (nowSec * RABBIT_HZ) % 1;
    for (let i = 0; i < flashSeq.length; i++) {
      const seq = flashSeq[i];
      if (seq < 0) continue;
      // Each flasher is lit for a brief slice of the cycle, in order.
      const slot = (seq % 20) / 20;
      const on = Math.abs(cycle - slot) < 0.035;
      const v = on ? 1 : 0.12;
      attr.setXYZ(flashIndex + i, v, v, v * 0.92);
    }

    /*
      REIL: a synchronised pair, not a sequence. They blink together, which is
      what distinguishes them from the rabbit at a glance.
    */
    if (reilCount > 0) {
      const on = (nowSec * 2) % 1 < 0.08;
      const v = on ? 1 : 0.05;
      for (let i = 0; i < reilCount; i++) attr.setXYZ(reilIndex + i, v, v, v);
    }

    attr.needsUpdate = true;
  });

  /*
    The geometry is shared by both passes, so the halo and the core are always
    the same lights in the same places with the same colours — there is no way
    for them to drift apart.
  */
  const geometryNode = (
    <bufferGeometry>
      <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      <bufferAttribute attach="attributes-color" args={[colors, 3]} />
    </bufferGeometry>
  );

  /*
    A FIXED pixel size, not a world size.

    With size attenuation the near fixtures rendered as huge blobs while the
    far ones vanished — the opposite of how runway lighting reads. A light is
    a point SOURCE: its apparent size barely changes with distance, which is
    why a runway resolves as a steady pattern of dots from miles out and still
    looks like dots on the roll-out.
  */
  const common = {
    sizeAttenuation: false,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    // Additive, because light adds — and it is what makes several lights close
    // together read as a brighter smear at distance, as a real runway does.
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  };

  return (
    <group>
      {/* Pass 1: the wide, faint scatter halo. */}
      <points ref={pointsRef} frustumCulled={false}>
        {geometryNode}
        {/*
          Sized DOWN from a first attempt at 22 px. A halo that wide made the
          lights bleed into one another wherever they converge — the far end
          of a runway, where perspective packs them together, turned into a
          continuous smear rather than resolving into individual lights.
          Real lighting does the opposite: it resolves INTO points as you get
          closer, and a smear at distance is the one thing a pilot uses to
          judge how far away the field is.
        */}
        <pointsMaterial ref={matRef} size={11} map={halo} opacity={0} {...common} />
      </points>

      {/* Pass 2: the bright filament, drawn on top. */}
      <points frustumCulled={false}>
        {geometryNode}
        <pointsMaterial ref={coreRef} size={3.2} map={core} opacity={0} {...common} />
      </points>
    </group>
  );
}
