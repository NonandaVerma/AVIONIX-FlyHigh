/**
 * Clickable cockpit switches.
 *
 * ── Scope, deliberately narrow ──
 * Only switches whose system actually exists are here. A master switch that
 * gates the starter is a system; a landing-light switch with no electrical
 * load behind it is a prop, and the brief forbids props. Lighting, pitot heat,
 * the transponder and circuit breakers are therefore NOT in this file — see
 * docs/implementation/aircraft-systems-implementation.md for the list and the
 * reason.
 *
 * ── Interaction ──
 * Single click, no dragging. Continuous controls (yoke, throttle, mixture,
 * trim) are keyboard-driven; a mouse can only do one thing at a time and
 * flying needs several at once.
 *
 *   - hover highlights the switch and shows a label
 *   - the click changes AIRCRAFT STATE first, through `aircraftControls`
 *   - the switch's drawn position comes back from TELEMETRY, so what you see
 *     is what the simulation did, not what the click intended
 *   - `stopPropagation` plus the shared `dragState` keeps a click off the
 *     camera head-look
 *
 * ── Placement ──
 * Model-unit coordinates, measured from the KR cockpit with
 * scripts/map-cockpit-parts.mjs, in the same frame as krParts.js. These sit on
 * the lower left sub-panel where a 172's electrical switches and fuel selector
 * actually are.
 */
import { useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { T, FUEL_SELECTOR_LABELS } from '../simulation/telemetry.js';
import { setControls, getControl, MAGNETO_LABELS, cycleMagnetos } from '../controls/aircraftControls.js';
import { dragState } from './dragState.js';

const ON_COLOUR = '#2fd06a';
const OFF_COLOUR = '#3a4047';
const HOVER_EMISSIVE = '#6f7d8c';

/**
 * One rocker switch. `read` pulls the ACTUAL state out of telemetry rather
 * than the command, so a switch cannot show "on" for a system that refused.
 */
function Rocker({ position, label, slot, onClick, size = [0.028, 0.05, 0.016] }) {
  const lever = useRef();
  const [hover, setHover] = useState(false);
  const { gl } = useThree();
  const lastClick = useRef(0);

  useFrame(() => {
    if (!lever.current || !simulation.ready) return;
    const on = simulation.current[slot] > 0.5;
    // Up is ON, as a 172's rocker switches are.
    lever.current.rotation.x = on ? -0.42 : 0.42;
    lever.current.material.color.set(on ? ON_COLOUR : OFF_COLOUR);
    lever.current.material.emissive.set(hover ? HOVER_EMISSIVE : '#000000');
  });

  return (
    <group position={position}>
      <mesh
        ref={lever}
        onPointerDown={(e) => {
          e.stopPropagation();
          // Guard against a double activation from a stray second event.
          const now = performance.now();
          if (now - lastClick.current < 200) return;
          lastClick.current = now;
          onClick();
        }}
        onPointerOver={(e) => { e.stopPropagation(); setHover(true); gl.domElement.style.cursor = 'pointer'; }}
        onPointerOut={() => { setHover(false); if (!dragState.active) gl.domElement.style.cursor = 'auto'; }}
      >
        <boxGeometry args={size} />
        <meshStandardMaterial color={OFF_COLOUR} roughness={0.5} />
      </mesh>
      {hover && (
        <Html center distanceFactor={0.9} position={[0, 0.05, 0]} style={{ pointerEvents: 'none' }}>
          <div style={{
            background: 'rgba(8,12,16,0.9)', color: '#dbe6f0', padding: '2px 6px',
            borderRadius: 3, fontSize: 11, fontFamily: 'monospace', whiteSpace: 'nowrap',
          }}>{label}</div>
        </Html>
      )}
    </group>
  );
}

/**
 * A rotary selector that steps through positions on each click. Used for the
 * fuel valve and the magnetos, both of which are detented rotaries in a 172.
 */
function Selector({ position, label, slot, labels, onClick, radius = 0.022 }) {
  const knob = useRef();
  const [hover, setHover] = useState(false);
  const { gl } = useThree();
  const lastClick = useRef(0);
  const [shown, setShown] = useState(0);

  useFrame(() => {
    if (!knob.current || !simulation.ready) return;
    const index = Math.round(simulation.current[slot]);
    if (index !== shown) setShown(index);
    // 90° per detent, so the pointer visibly indexes round.
    knob.current.rotation.z = -index * (Math.PI / 2);
    knob.current.material.emissive.set(hover ? HOVER_EMISSIVE : '#000000');
  });

  return (
    <group position={position}>
      <mesh
        ref={knob}
        rotation={[Math.PI / 2, 0, 0]}
        onPointerDown={(e) => {
          e.stopPropagation();
          const now = performance.now();
          if (now - lastClick.current < 200) return;
          lastClick.current = now;
          onClick();
        }}
        onPointerOver={(e) => { e.stopPropagation(); setHover(true); gl.domElement.style.cursor = 'pointer'; }}
        onPointerOut={() => { setHover(false); if (!dragState.active) gl.domElement.style.cursor = 'auto'; }}
      >
        <cylinderGeometry args={[radius, radius, 0.014, 16]} />
        <meshStandardMaterial color="#1b1f24" roughness={0.45} metalness={0.3} />
      </mesh>
      {/* Pointer flag, so the selected detent is readable without the label. */}
      <mesh position={[0, radius * 0.6, 0.009]} rotation={[0, 0, 0]}>
        <boxGeometry args={[0.005, radius * 0.9, 0.003]} />
        <meshStandardMaterial color="#e8e2d0" />
      </mesh>
      {hover && (
        <Html center distanceFactor={0.9} position={[0, 0.05, 0]} style={{ pointerEvents: 'none' }}>
          <div style={{
            background: 'rgba(8,12,16,0.9)', color: '#dbe6f0', padding: '2px 6px',
            borderRadius: 3, fontSize: 11, fontFamily: 'monospace', whiteSpace: 'nowrap',
          }}>{label}: {labels[shown] ?? '?'}</div>
        </Html>
      )}
    </group>
  );
}

export function KrSwitches() {
  return (
    <>
      {/* Battery master. Gates the starter and the avionics bus. */}
      <Rocker
        position={[0.455, 1.503, 1.085]}
        label="BATTERY MASTER  [M]"
        slot={T.MASTER_ON}
        onClick={() => setControls({ master: getControl('master') ? 0 : 1 })}
      />
      {/* Alternator. Charges the battery once the engine is turning. */}
      <Rocker
        position={[0.415, 1.503, 1.085]}
        label="ALTERNATOR"
        slot={T.ALTERNATOR_ON}
        onClick={() => setControls({ alternator: getControl('alternator') ? 0 : 1 })}
      />
      {/* Avionics master. Powers the G1000 displays. */}
      <Rocker
        position={[0.375, 1.503, 1.085]}
        label="AVIONICS  [V]"
        slot={T.AVIONICS_ON}
        onClick={() => setControls({ avionics: getControl('avionics') ? 0 : 1 })}
      />
      {/* Fuel valve. OFF starves the engine. See electricalFuel.js for what
          LEFT/RIGHT do and do not model. */}
      <Selector
        position={[0.30, 1.455, 1.085]}
        label="FUEL SELECTOR  [N]"
        slot={T.FUEL_SELECTOR}
        labels={FUEL_SELECTOR_LABELS}
        onClick={() => {
          const order = [3, 1, 2, 0];
          const i = order.indexOf(Math.round(getControl('fuelSelector')));
          setControls({ fuelSelector: order[(i + 1) % order.length] });
        }}
      />
      {/* Magneto selector: OFF / R / L / BOTH. Drives propulsion/magneto_cmd. */}
      <Selector
        position={[0.489, 1.428, 1.085]}
        label="MAGNETOS  [O]"
        slot={T.MAGNETOS_POS}
        labels={MAGNETO_LABELS}
        onClick={() => cycleMagnetos()}
        radius={0.026}
      />
    </>
  );
}
