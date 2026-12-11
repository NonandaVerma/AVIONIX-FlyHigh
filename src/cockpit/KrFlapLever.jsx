/**
 * Flap selector for the KR cockpit.
 *
 * ── Why this is new geometry ──
 * The asset has a `flap_panel` material on `Cube.090`, but that node is the
 * centre console structure, not a lever — confirmed by tinting it and looking
 * at the cockpit. There is no separate flap control to register, so one is
 * added here rather than pretending a console side panel is a switch.
 *
 * It is modelled on the 172S arrangement: a detented selector on the lower
 * right of the panel with a position gate beside it reading UP / 10 / 20 / 30.
 *
 * ── How it behaves ──
 * Clicking steps to the next detent, which writes the COMMAND. The lever
 * itself is drawn from `T.FLAP_POS` — the ACTUAL flap position JSBSim reports
 * — so it travels at the electric motor's own rate over several seconds
 * instead of snapping. Watch it after a click and it creeps down the gate, the
 * same way the surfaces and the MFD indication do.
 *
 * That is the whole point of the distinction: command and position are
 * different things, and the lever shows the one the aeroplane actually has.
 */
import { useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { T } from '../simulation/telemetry.js';
import { cycleFlaps, getControl } from '../controls/aircraftControls.js';
import { FLAP_LABELS, FLAP_DETENTS } from '../controls/keyBindings.js';
import { dragState } from './dragState.js';

/**
 * Lower right of the panel, in model units (+x is LEFT in this model, so the
 * right-hand side of the panel is negative x). Chosen from the measured panel
 * map to sit clear of the avionics stack above and the knob row outboard.
 */
const POSITION = [-0.25, 1.44, 1.10];
/** Travel of the lever head along the gate, model units. */
const GATE_TRAVEL = 0.075;

export function KrFlapLever() {
  const lever = useRef();
  const [hover, setHover] = useState(false);
  const { gl } = useThree();
  const lastClick = useRef(0);
  const [commanded, setCommanded] = useState(0);

  useFrame(() => {
    if (!lever.current || !simulation.ready) return;
    // ACTUAL position, not the command: the flap motor takes its own time.
    const actual = simulation.current[T.FLAP_POS];
    lever.current.position.y = -actual * GATE_TRAVEL;
    const c = getControl('flap');
    if (c !== commanded) setCommanded(c);
  });

  const detentIndex = FLAP_DETENTS.reduce(
    (best, d, i) => (Math.abs(d - commanded) < Math.abs(FLAP_DETENTS[best] - commanded) ? i : best), 0);

  return (
    <group position={POSITION}>
      {/* Gate plate with the four detent notches. */}
      <mesh position={[0, -GATE_TRAVEL / 2, -0.004]}>
        <boxGeometry args={[0.022, GATE_TRAVEL + 0.03, 0.006]} />
        <meshStandardMaterial color="#15181c" roughness={0.85} />
      </mesh>
      {FLAP_DETENTS.map((d, i) => (
        <mesh key={i} position={[0.016, -d * GATE_TRAVEL, 0]}>
          <boxGeometry args={[0.008, 0.002, 0.004]} />
          <meshStandardMaterial color={i === detentIndex ? '#2fd06a' : '#8d9aa6'} />
        </mesh>
      ))}

      {/* The lever head. */}
      <mesh
        ref={lever}
        onPointerDown={(e) => {
          e.stopPropagation();
          const now = performance.now();
          if (now - lastClick.current < 200) return; // no double activation
          lastClick.current = now;
          cycleFlaps();
        }}
        onPointerOver={(e) => { e.stopPropagation(); setHover(true); gl.domElement.style.cursor = 'pointer'; }}
        onPointerOut={() => { setHover(false); if (!dragState.active) gl.domElement.style.cursor = 'auto'; }}
      >
        <boxGeometry args={[0.018, 0.016, 0.022]} />
        <meshStandardMaterial
          color="#e8e2d0"
          roughness={0.5}
          emissive={hover ? '#6f7d8c' : '#000000'}
        />
      </mesh>

      {hover && (
        <Html center distanceFactor={0.9} position={[0, 0.045, 0]} style={{ pointerEvents: 'none' }}>
          <div style={{
            background: 'rgba(8,12,16,0.9)', color: '#dbe6f0', padding: '2px 6px',
            borderRadius: 3, fontSize: 11, fontFamily: 'monospace', whiteSpace: 'nowrap',
          }}>FLAPS {FLAP_LABELS[detentIndex]} &nbsp;[G]</div>
        </Html>
      )}
    </group>
  );
}
