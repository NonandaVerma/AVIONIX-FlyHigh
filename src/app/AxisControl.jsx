/**
 * Draggable flight-control axis (elevator / aileron / rudder).
 *
 * ── Why this exists ──
 * These three used to be read-only indicator bars: a `.track` with a `.knob`
 * whose transform was set from telemetry each frame. They LOOKED like sliders
 * and had no pointer handler at all, which is why they could not be dragged.
 *
 * They are now real controls, and they show BOTH values, because the two are
 * genuinely different things:
 *
 *   knob    = COMMANDED  — what the pilot is asking for (what you drag)
 *   tick    = ACTUAL     — the surface position JSBSim reports back
 *
 * Keeping both visible is the same commanded-vs-actual discipline used by the
 * throttle bar, and it is how you can see the flight model refusing or lagging
 * an input rather than assuming the command went straight through.
 *
 * ── Interaction notes ──
 * - Pointer capture is set on pointerdown, so a drag that leaves the element
 *   (or the window) still tracks and still releases. This is the same class of
 *   bug that previously left 3D cockpit levers permanently "grabbed".
 * - These live in the HUD overlay, not on the R3F canvas, so they cannot
 *   trigger cockpit head-look: that listener is bound to the canvas element.
 * - Pointer events cover mouse, touch and pen with no extra code.
 * - On release the axis springs back to neutral, matching the spring-loaded
 *   behaviour of the keyboard axes and of a real yoke and pedals.
 */
import { useEffect, useRef } from 'react';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { T } from '../simulation/telemetry.js';
import { clamp } from '../utils/units.js';
import { claimAxis, releaseAxis, holdsAxis } from '../controls/axisOwnership.js';

/** Which telemetry slot reports the ACTUAL surface position for each axis. */
const ACTUAL_SLOT = {
  elevator: T.ELEVATOR_POS,
  aileron: T.AILERON_POS,
  rudder: T.RUDDER_POS,
};

/**
 * Spring-back rate, units per second. Matches the keyboard axes so an input
 * feels the same whichever device produced it.
 */
const RETURN_RATE = 2.4;

/** Identifies this input device in the axis-ownership registry. */
const OWNER = 'hud-slider';

export function AxisControl({ axis, label, springBack = true }) {
  const trackRef = useRef(null);
  const knobRef = useRef(null);
  const actualRef = useRef(null);
  const dragging = useRef(false);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;

    /** Pointer x → axis value in [-1, 1], centre of the track being neutral. */
    const valueFromPointer = (clientX) => {
      const r = track.getBoundingClientRect();
      return clamp(((clientX - r.left) / r.width) * 2 - 1, -1, 1);
    };

    const write = (v) => simulation.setControls({ [axis]: v });

    const onDown = (e) => {
      dragging.current = true;
      // Take the axis for as long as this drag and its spring-back last, so
      // the keyboard and the 3D yoke stop writing to it.
      claimAxis(axis, OWNER);
      track.setPointerCapture?.(e.pointerId);
      track.classList.add('dragging');
      write(valueFromPointer(e.clientX));
      e.preventDefault();
    };
    const onMove = (e) => {
      if (!dragging.current) return;
      write(valueFromPointer(e.clientX));
    };
    const onUp = (e) => {
      if (!dragging.current) return;
      dragging.current = false;
      track.releasePointerCapture?.(e.pointerId);
      track.classList.remove('dragging');
      // Springing back is handled by the animation loop below, so the release
      // eases to neutral instead of snapping.
      if (!springBack) return;
    };

    track.addEventListener('pointerdown', onDown);
    track.addEventListener('pointermove', onMove);
    track.addEventListener('pointerup', onUp);
    track.addEventListener('pointercancel', onUp);
    // A safety net: if capture is somehow lost, a window-level release still
    // clears the drag so the control can never get stuck.
    window.addEventListener('pointerup', onUp);

    let raf;
    let last = performance.now();
    const tick = () => {
      const now = performance.now();
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;

      // Spring back toward neutral once released — but only while THIS
      // control owns the axis. Springing back unconditionally made every
      // slider fight the keyboard and the 3D yoke for the same value.
      if (springBack && !dragging.current && holdsAxis(axis, OWNER)) {
        const cur = simulation.controls[axis] ?? 0;
        if (cur !== 0) {
          const step = RETURN_RATE * dt;
          const next = Math.abs(cur) <= step ? 0 : cur - Math.sign(cur) * step;
          write(next);
          if (next === 0) releaseAxis(axis, OWNER);
        } else {
          releaseAxis(axis, OWNER);
        }
      }

      // Commanded position (what you dragged).
      if (knobRef.current) {
        const commanded = simulation.controls[axis] ?? 0;
        knobRef.current.style.transform = `translateX(${commanded * 50}%)`;
      }
      // Actual surface position reported by JSBSim.
      if (actualRef.current && simulation.ready) {
        const actual = simulation.current[ACTUAL_SLOT[axis]] ?? 0;
        actualRef.current.style.transform = `translateX(${actual * 50}%)`;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      track.removeEventListener('pointerdown', onDown);
      track.removeEventListener('pointermove', onMove);
      track.removeEventListener('pointerup', onUp);
      track.removeEventListener('pointercancel', onUp);
      window.removeEventListener('pointerup', onUp);
    };
  }, [axis, springBack]);

  return (
    <div className="surface">
      <span className="dim tiny">{label ?? axis}</span>
      <div className="track" ref={trackRef} title={`${axis} — drag to command, releases to neutral`}>
        {/* ACTUAL surface position, drawn behind the knob. */}
        <div className="actual" ref={actualRef} />
        {/* COMMANDED position — the thing you drag. */}
        <div className="knob" ref={knobRef} />
      </div>
    </div>
  );
}
