/**
 * The six-pack, plus the tachometer.
 *
 * Each instrument is a plain object with `drawFace(ctx,size)` (static, drawn
 * once) and `drawNeedles(ctx,size,t)` (every frame, reading telemetry `t`).
 * No React, no DOM per instrument — they render into a canvas that is used as
 * both a 2D panel tile and a 3D cockpit texture.
 *
 * RULE: every value here comes from the telemetry array. Nothing is simulated,
 * smoothed into fiction, or invented. If JSBSim does not report it, the
 * instrument does not show it — see the vacuum-gauge note on the DG below.
 */
import { T } from '../simulation/telemetry.js';
import { msToKt, mToFt, msToFpm, radToDeg, wrap360, clamp } from '../utils/units.js';
import { drawBezel, drawScale, drawArc, drawNeedle, drawHub, COLOURS } from './dialRenderer.js';
import { avionics, indicatedAltitudeFt } from './avionicsState.js';
import { PHOSPHOR_TINT } from '../environment/cockpitLighting.js';

/**
 * How strongly the self-luminous markings are glowing, 0..1.
 *
 * Module-level rather than threaded through every `drawNeedles` signature:
 * each instrument is a plain object with a fixed two-function shape that a
 * dozen call sites rely on, and widening that contract to carry one lighting
 * number would touch all of them for no gain. The panel sets it once per
 * redraw.
 */
let phosphorLevel = 0;

/** Called by the panel when the lighting changes. */
export function setPhosphor(level) {
  phosphorLevel = Math.min(1, Math.max(0, level || 0));
}

/**
 * How strongly the markings are glowing right now.
 *
 * Read by `useInstrumentCanvases`, which is shared by the 2D strip AND the 3D
 * cockpit panel texture — so both dim together from one value. An earlier
 * attempt held this in a React ref inside `InstrumentPanel`, which the shared
 * hook could not see at all (and threw), and which would have left the 3D
 * cockpit brightly lit at midnight even once it did.
 */
export const getPhosphor = () => phosphorLevel;

/**
 * Wrap a draw call so everything it paints also glows.
 *
 * Canvas shadows are the right tool here: `shadowColor` + `shadowBlur` with
 * zero offset puts a halo around every stroke and fill, which is exactly what
 * phosphorescent paint looks like at night — the MARKINGS emit while the face
 * behind them stays dark. Dimming the finished image instead would darken the
 * markings along with everything else, which is how the first version turned
 * the attitude indicator into a black circle.
 */
export function withGlow(ctx, size, draw) {
  if (phosphorLevel <= 0.01) { draw(); return; }
  ctx.save();
  ctx.shadowColor = PHOSPHOR_TINT;
  /*
    A TIGHT blur, and one pass.

    The first version used `size * 0.05` and drew twice. On a 160 px dial that
    is an 8 px halo around every tick and pointer, drawn twice — which does
    not read as luminous paint, it reads as an out-of-focus instrument. Real
    phosphorescence glows a fraction of a millimetre; the marking stays
    crisp and the light sits just outside its edge.
  */
  ctx.shadowBlur = size * 0.018 * phosphorLevel;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  draw();
  ctx.restore();
}

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

// ── Airspeed indicator ──────────────────────────────────────────────────────
/*
  C172S V-speeds, KIAS, from the Cessna 172S POH airspeed limitations.

  PROVENANCE: these are POH-published figures, NOT read from
  `c172s.xml` — a JSBSim config describes aerodynamics and carries no
  V-speeds, so there is nothing in the aircraft definition to derive them
  from. They are marked here so a future reader knows the arcs came from the
  handbook rather than from the model, and where to check them.

  They replace the C172P's (Vs0 33, Vs1 44, Vfe 85, Vno 128, Vne 158) — the
  legacy regression airframe, not the shipped one. A standby ASI painting
  the wrong arcs is not cosmetic: the green arc is where the aeroplane may
  be manoeuvred freely and the white arc is where flaps may be extended,
  and both sat several knots low.

  The PFD tape reads live telemetry and was never wrong; only the canvas
  dials carried the old numbers.
*/
/** Stall, full flaps, maximum weight. Bottom of the white arc. */
const VS0_KT = 40;
/** Stall, flaps up. Bottom of the green arc. */
const VS1_KT = 48;
/** Maximum flap-extended speed, 10-30 degrees. Top of the white arc. */
const VFE_KT = 85;
/** Maximum structural cruising speed. Top of the green arc. */
const VNO_KT = 129;
/** Never exceed. The red radial. */
const VNE_KT = 163;
const ASI_MIN = 40;
const ASI_MAX = 180;
const asiAngle = (kt) => ((clamp(kt, ASI_MIN, ASI_MAX) - ASI_MIN) / (ASI_MAX - ASI_MIN)) * (320 * DEG) + 20 * DEG;

export const airspeedIndicator = {
  id: 'asi',
  title: 'AIRSPEED',
  subtitle: 'KNOTS',
  drawFace(ctx, size) {
    drawBezel(ctx, size, 'AIRSPEED');
    drawArc(ctx, size, VS0_KT, VFE_KT, asiAngle, COLOURS.MARK, 0.035);   // white: flap range
    drawArc(ctx, size, VS1_KT, VNO_KT, asiAngle, COLOURS.GREEN, 0.03);   // green: normal
    drawArc(ctx, size, VNO_KT, VNE_KT, asiAngle, COLOURS.CAUTION, 0.03); // yellow: caution
    drawArc(ctx, size, VNE_KT, 190, asiAngle, COLOURS.WARN, 0.03);       // red: never exceed
    drawScale(ctx, size, { min: 40, max: 180, major: 20, minor: 10, mapValue: asiAngle });
  },
  drawNeedles(ctx, size, t) {
    drawNeedle(ctx, size, asiAngle(msToKt(t[T.IAS])));
    drawHub(ctx, size);
  },
};

// ── Attitude indicator ──────────────────────────────────────────────────────
export const attitudeIndicator = {
  id: 'ai',
  title: 'ATTITUDE',
  drawFace(ctx, size) {
    drawBezel(ctx, size, '');
  },
  drawNeedles(ctx, size, t) {
    const r = size / 2;
    const pitch = radToDeg(t[T.PITCH]);
    const bank = t[T.BANK];

    ctx.save();
    // Clip to the instrument face so the horizon never spills over the bezel.
    ctx.beginPath();
    ctx.arc(r, r, r * 0.82, 0, TAU);
    ctx.clip();
    ctx.translate(r, r);
    ctx.rotate(bank); // bank right rolls the horizon left
    const pxPerDeg = r * 0.035;
    ctx.translate(0, pitch * pxPerDeg);

    // Sky and ground
    ctx.fillStyle = '#2e6fa8';
    ctx.fillRect(-r * 2, -r * 3, r * 4, r * 3);
    ctx.fillStyle = '#6b4a2a';
    ctx.fillRect(-r * 2, 0, r * 4, r * 3);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = size * 0.012;
    ctx.beginPath();
    ctx.moveTo(-r * 2, 0);
    ctx.lineTo(r * 2, 0);
    ctx.stroke();

    // Pitch ladder
    ctx.font = `600 ${size * 0.055}px ui-monospace, monospace`;
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let p = -30; p <= 30; p += 10) {
      if (p === 0) continue;
      const y = -p * pxPerDeg;
      const w = r * 0.3;
      ctx.lineWidth = size * 0.008;
      ctx.beginPath();
      ctx.moveTo(-w, y);
      ctx.lineTo(w, y);
      ctx.stroke();
      ctx.fillText(String(Math.abs(p)), -w - size * 0.06, y);
      ctx.fillText(String(Math.abs(p)), w + size * 0.06, y);
    }
    for (let p = -25; p <= 25; p += 10) {
      const y = -p * pxPerDeg;
      ctx.lineWidth = size * 0.006;
      ctx.beginPath();
      ctx.moveTo(-r * 0.14, y);
      ctx.lineTo(r * 0.14, y);
      ctx.stroke();
    }
    ctx.restore();

    // Fixed aircraft symbol
    ctx.save();
    ctx.translate(r, r);
    ctx.strokeStyle = '#ffcc33';
    ctx.lineWidth = size * 0.018;
    ctx.beginPath();
    ctx.moveTo(-r * 0.42, 0);
    ctx.lineTo(-r * 0.14, 0);
    ctx.moveTo(r * 0.14, 0);
    ctx.lineTo(r * 0.42, 0);
    ctx.moveTo(0, -r * 0.04);
    ctx.lineTo(0, r * 0.04);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, size * 0.014, 0, TAU);
    ctx.stroke();

    // Bank scale and pointer
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = size * 0.01;
    for (const b of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
      const a = b * DEG;
      const len = b % 30 === 0 ? 0.1 : 0.06;
      ctx.beginPath();
      ctx.moveTo(Math.sin(a) * r * 0.82, -Math.cos(a) * r * 0.82);
      ctx.lineTo(Math.sin(a) * r * (0.82 - len), -Math.cos(a) * r * (0.82 - len));
      ctx.stroke();
    }
    ctx.rotate(-bank);
    ctx.fillStyle = '#ffcc33';
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.7);
    ctx.lineTo(-r * 0.05, -r * 0.61);
    ctx.lineTo(r * 0.05, -r * 0.61);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  },
};

// ── Altimeter ───────────────────────────────────────────────────────────────
const altAngle = (ft, per) => ((ft % per) / per) * TAU;

export const altimeter = {
  id: 'alt',
  title: 'ALTITUDE',
  drawFace(ctx, size) {
    drawBezel(ctx, size, 'ALT  FT');
    drawScale(ctx, size, {
      min: 0, max: 9, major: 1, minor: 0.2,
      mapValue: (v) => (v / 10) * TAU,
    });
  },
  drawNeedles(ctx, size, t) {
    /*
      INDICATED altitude, not true — the same conversion the PFD tape uses.

      This instrument read raw `T.ALT_MSL` until 2026-12-28, which meant it
      was permanently calibrated to 29.92 while the PFD honoured whatever was
      set in the Kollsman window. Setting a local QNH therefore made the two
      altimeters in the same cockpit DISAGREE, by 1,000 ft per inch of
      difference, with nothing on either to explain why.

      That is the one failure mode an altimeter must not have: an instrument
      that is wrong in a known way is a hazard, but two instruments that
      silently disagree leave the pilot with no way to tell which to believe.
    */
    const ft = indicatedAltitudeFt(mToFt(t[T.ALT_MSL]));
    // 10,000 ft pointer (thin), 1,000 ft (short fat), 100 ft (long)
    drawNeedle(ctx, size, altAngle(ft, 100000), { length: 0.32, width: 0.018, colour: COLOURS.DIM });
    drawNeedle(ctx, size, altAngle(ft, 10000), { length: 0.46, width: 0.045 });
    drawNeedle(ctx, size, altAngle(ft, 1000), { length: 0.74, width: 0.025 });
    drawHub(ctx, size);
    drawKollsmanWindow(ctx, size);
  },
};

/**
 * The Kollsman window — the small subscale showing the pressure setting.
 *
 * Drawn in `drawNeedles` rather than `drawFace` because the face is rendered
 * ONCE and cached; the setting changes whenever the pilot winds the knob.
 *
 * It is not decoration. Without it the needles move when `;` / `'` is pressed
 * and nothing says why, so the pilot cannot tell a correctly-set altimeter
 * from a mis-set one — which is precisely the confusion the fix above exists
 * to remove. A real altimeter has never been built without this window.
 */
function drawKollsmanWindow(ctx, size) {
  const r = size / 2;
  const w = size * 0.235;
  const h = size * 0.105;
  const x = r + size * 0.085;
  const y = r - h / 2;

  ctx.save();
  ctx.fillStyle = '#05080b';
  ctx.strokeStyle = COLOURS.RING;
  ctx.lineWidth = Math.max(1, size * 0.006);
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = COLOURS.MARK;
  ctx.font = `600 ${size * 0.072}px ui-monospace, Consolas, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(avionics.baroInHg.toFixed(2), x + w / 2, y + h / 2 + size * 0.004);
  ctx.restore();
}

// ── Vertical speed indicator ────────────────────────────────────────────────
const VSI_MAX = 2000;
const vsiAngle = (fpm) => (clamp(fpm, -VSI_MAX, VSI_MAX) / VSI_MAX) * (150 * DEG);

export const verticalSpeedIndicator = {
  id: 'vsi',
  title: 'VERT SPEED',
  drawFace(ctx, size) {
    drawBezel(ctx, size, 'VSI  100FPM');
    drawScale(ctx, size, {
      min: -2000, max: 2000, major: 500, minor: 100,
      mapValue: vsiAngle,
      label: (v) => String(Math.abs(v) / 100),
    });
  },
  drawNeedles(ctx, size, t) {
    drawNeedle(ctx, size, vsiAngle(msToFpm(t[T.VERTICAL_SPEED])));
    drawHub(ctx, size);
  },
};

// ── Heading indicator (directional gyro) ────────────────────────────────────
export const headingIndicator = {
  id: 'dg',
  title: 'HEADING',
  drawFace(ctx, size) {
    drawBezel(ctx, size, '');
  },
  drawNeedles(ctx, size, t) {
    const r = size / 2;
    const hdg = wrap360(radToDeg(t[T.HEADING]));
    ctx.save();
    ctx.translate(r, r);
    ctx.rotate(-hdg * DEG); // the card rotates, the aircraft symbol is fixed
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let d = 0; d < 360; d += 5) {
      const a = d * DEG;
      const major = d % 30 === 0;
      ctx.strokeStyle = major ? COLOURS.MARK : COLOURS.DIM;
      ctx.lineWidth = size * (major ? 0.014 : 0.007);
      ctx.beginPath();
      ctx.moveTo(Math.sin(a) * r * 0.82, -Math.cos(a) * r * 0.82);
      ctx.lineTo(Math.sin(a) * r * (major ? 0.7 : 0.76), -Math.cos(a) * r * (major ? 0.7 : 0.76));
      ctx.stroke();
      if (major) {
        const labels = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' };
        ctx.save();
        ctx.translate(Math.sin(a) * r * 0.58, -Math.cos(a) * r * 0.58);
        ctx.rotate(a);
        ctx.fillStyle = COLOURS.MARK;
        ctx.font = `700 ${size * (labels[d] ? 0.1 : 0.075)}px ui-monospace, monospace`;
        ctx.fillText(labels[d] ?? String(d / 10), 0, 0);
        ctx.restore();
      }
    }
    ctx.restore();

    // Fixed aircraft symbol + lubber line
    ctx.save();
    ctx.translate(r, r);
    ctx.strokeStyle = '#ffcc33';
    ctx.lineWidth = size * 0.016;
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.28);
    ctx.lineTo(0, r * 0.26);
    ctx.moveTo(-r * 0.2, 0);
    ctx.lineTo(r * 0.2, 0);
    ctx.moveTo(-r * 0.09, r * 0.2);
    ctx.lineTo(r * 0.09, r * 0.2);
    ctx.stroke();
    ctx.fillStyle = '#ffcc33';
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.82);
    ctx.lineTo(-r * 0.05, -r * 0.72);
    ctx.lineTo(r * 0.05, -r * 0.72);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  },
};

// ── Turn coordinator ────────────────────────────────────────────────────────
// Standard rate = 3°/s = 0.0524 rad/s.
const STANDARD_RATE = 3 * DEG;

export const turnCoordinator = {
  id: 'tc',
  title: 'TURN',
  drawFace(ctx, size) {
    drawBezel(ctx, size, 'TURN COORD');
    const r = size / 2;
    ctx.save();
    ctx.translate(r, r);
    ctx.fillStyle = COLOURS.DIM;
    ctx.font = `600 ${size * 0.06}px ui-monospace, monospace`;
    ctx.textAlign = 'center';
    ctx.fillText('L', -r * 0.5, -r * 0.3);
    ctx.fillText('R', r * 0.5, -r * 0.3);
    // Standard-rate index marks
    ctx.strokeStyle = COLOURS.MARK;
    ctx.lineWidth = size * 0.014;
    for (const s of [-1, 1]) {
      const a = s * 20 * DEG;
      ctx.beginPath();
      ctx.moveTo(Math.sin(a) * r * 0.78, -Math.cos(a) * r * 0.78);
      ctx.lineTo(Math.sin(a) * r * 0.62, -Math.cos(a) * r * 0.62);
      ctx.stroke();
    }
    ctx.restore();
  },
  drawNeedles(ctx, size, t) {
    const r = size / 2;
    // The miniature aircraft banks in proportion to TURN RATE, not bank angle.
    const rate = t[T.YAW_RATE];
    const tilt = clamp(rate / STANDARD_RATE, -2, 2) * 20 * DEG;
    ctx.save();
    ctx.translate(r, r);
    ctx.rotate(tilt);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = size * 0.022;
    ctx.beginPath();
    ctx.moveTo(-r * 0.5, 0);
    ctx.lineTo(r * 0.5, 0);
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -r * 0.16);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, size * 0.03, 0, TAU);
    ctx.stroke();
    ctx.restore();

    // Inclinometer ball: driven by sideslip (beta), as the real ball is by
    // lateral acceleration. Positive beta = slipping right = ball left.
    ctx.save();
    ctx.translate(r, r * 1.42);
    ctx.fillStyle = '#161b1f';
    ctx.beginPath();
    ctx.roundRect(-r * 0.3, -size * 0.045, r * 0.6, size * 0.09, size * 0.045);
    ctx.fill();
    ctx.strokeStyle = COLOURS.DIM;
    ctx.lineWidth = size * 0.007;
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(s * size * 0.035, -size * 0.045);
      ctx.lineTo(s * size * 0.035, size * 0.045);
      ctx.stroke();
    }
    const ball = clamp(-t[T.BETA] * 4, -1, 1) * r * 0.22;
    ctx.fillStyle = '#1e1e1e';
    ctx.beginPath();
    ctx.arc(ball, 0, size * 0.034, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#d8dde2';
    ctx.beginPath();
    ctx.arc(ball, 0, size * 0.03, 0, TAU);
    ctx.fill();
    ctx.restore();
  },
};

// ── Tachometer ──────────────────────────────────────────────────────────────
const RPM_MIN = 0;
const RPM_MAX = 3500;
const rpmAngle = (rpm) => ((clamp(rpm, RPM_MIN, RPM_MAX) - RPM_MIN) / (RPM_MAX - RPM_MIN)) * (300 * DEG) + 30 * DEG;

export const tachometer = {
  id: 'rpm',
  title: 'TACHOMETER',
  drawFace(ctx, size) {
    drawBezel(ctx, size, 'RPM  x100');
    drawArc(ctx, size, 2100, 2700, rpmAngle, COLOURS.GREEN, 0.03);
    drawArc(ctx, size, 2700, 3500, rpmAngle, COLOURS.WARN, 0.03);
    drawScale(ctx, size, {
      min: 0, max: 3500, major: 500, minor: 250,
      mapValue: rpmAngle,
      label: (v) => String(v / 100),
    });
  },
  drawNeedles(ctx, size, t) {
    drawNeedle(ctx, size, rpmAngle(t[T.RPM]));
    drawHub(ctx, size);
  },
};


// ── Fuel quantity (both tanks on one face, as in the real 172) ─────────────
/*
  Usable fuel, from the aeroplane's own configuration rather than a
  remembered figure: `c172s.xml` declares two tanks of 168 lb — 56 US gal
  total, which is the long-range C172S.

  This was 90.7 kg (200 lb), the C172P's load. Both needles therefore read
  roughly 20% high at every quantity, which on a fuel gauge is the error
  that matters most.
*/
const FUEL_PER_TANK_LB = 168;
const LB_TO_KG = 0.45359237;
const FUEL_PER_TANK_KG = FUEL_PER_TANK_LB * LB_TO_KG;
const fuelAngle = (frac, side) =>
  side * ((clamp(frac, 0, 1) - 0.5) * (110 * DEG)) + side * 0;

export const fuelGauge = {
  id: 'fuel',
  title: 'FUEL',
  drawFace(ctx, size) {
    drawBezel(ctx, size, 'FUEL  QTY');
    const r = size / 2;
    ctx.save();
    ctx.translate(r, r);
    ctx.fillStyle = COLOURS.DIM;
    ctx.font = `600 ${size * 0.075}px ui-monospace, monospace`;
    ctx.textAlign = 'center';
    ctx.fillText('L', -r * 0.45, r * 0.62);
    ctx.fillText('R', r * 0.45, r * 0.62);
    ctx.restore();
    for (const side of [-1, 1]) {
      drawScale(ctx, size, {
        min: 0, max: 1, major: 0.5, minor: 0.25,
        mapValue: (v) => fuelAngle(v, side),
        label: (v) => (v === 0 ? 'E' : v === 1 ? 'F' : '1/2'),
      });
    }
  },
  drawNeedles(ctx, size, t) {
    // Real per-tank quantities: JSBSim models tank[0] and tank[1] separately,
    // so the two needles can genuinely disagree as the tanks drain.
    const cap = FUEL_PER_TANK_KG;
    drawNeedle(ctx, size, fuelAngle(clamp(t[T.FUEL_L] / cap, 0, 1), -1), { length: 0.5, width: 0.028 });
    drawNeedle(ctx, size, fuelAngle(clamp(t[T.FUEL_R] / cap, 0, 1), 1), { length: 0.5, width: 0.028 });
    drawHub(ctx, size);
  },
};

// ── Oil pressure ────────────────────────────────────────────────────────────
// NOT oil temperature: c172p returns a constant 0 for oil-temperature-degf, so
// a temperature gauge here would be decoration. Oil PRESSURE is modelled and
// moves with engine state. Lycoming O-320: green 50-90 psi, red below 25.
const OIL_P_MIN = 0;
const OIL_P_MAX = 827371; // 120 psi in Pa
const PSI = 6894.757;
const oilPAngle = (pa) =>
  ((clamp(pa, OIL_P_MIN, OIL_P_MAX) - OIL_P_MIN) / (OIL_P_MAX - OIL_P_MIN)) * (150 * DEG) - 75 * DEG;

export const oilPressureGauge = {
  id: 'oilt',
  title: 'OIL PRESS',
  drawFace(ctx, size) {
    drawBezel(ctx, size, 'OIL  PSI');
    drawArc(ctx, size, 0, 25 * PSI, oilPAngle, COLOURS.WARN, 0.035);
    drawArc(ctx, size, 50 * PSI, 90 * PSI, oilPAngle, COLOURS.GREEN, 0.035);
    drawArc(ctx, size, 100 * PSI, OIL_P_MAX, oilPAngle, COLOURS.WARN, 0.035);
    drawScale(ctx, size, {
      min: 0, max: OIL_P_MAX, major: 30 * PSI, minor: 15 * PSI,
      mapValue: oilPAngle,
      label: (v) => String(Math.round(v / PSI)),
    });
  },
  drawNeedles(ctx, size, t) {
    drawNeedle(ctx, size, oilPAngle(t[T.OIL_PRESSURE]), { length: 0.58 });
    drawHub(ctx, size);
  },
};

/**
 * NOTE ON FIDELITY: these are "perfect" instruments. A real attitude indicator
 * and DG are vacuum-driven gyros that precess, take a minute to erect after
 * start, topple past their limits, and fail when the vacuum pump does. JSBSim
 * can model instrument systems, but c172p does not define them, so we read the
 * true state directly. Documented rather than faked — a gyro drift model is a
 * later refinement, not a pretend one.
 */
export const SIX_PACK = [
  airspeedIndicator,
  attitudeIndicator,
  altimeter,
  turnCoordinator,
  headingIndicator,
  verticalSpeedIndicator,
];

export const ENGINE_GAUGES = [tachometer, fuelGauge, oilPressureGauge];
export const ALL_INSTRUMENTS = [...SIX_PACK, ...ENGINE_GAUGES];
