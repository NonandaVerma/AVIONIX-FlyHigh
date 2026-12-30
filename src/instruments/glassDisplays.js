/**
 * The two glass-cockpit screens: a primary flight display and an engine page.
 *
 * The KR cockpit is a G1000 aircraft, so its panel has two large displays
 * where a 172P has round dials. These are drawn from exactly the same
 * telemetry array the six-pack uses — a tape is just a different way to show
 * the number a needle would point at.
 *
 * RULE, same as sixPack.js: every value comes from telemetry. Nothing is
 * invented, extrapolated or smoothed into fiction. Where JSBSim does not model
 * something (oil temperature in the c172p, for one) the display says so
 * instead of showing a plausible number.
 *
 * Both renderers take a context sized in PIXELS and draw to fill it, so the
 * same code works at whatever resolution the texture is allocated at.
 */
import { T } from '../simulation/telemetry.js';
import { msToKt, mToFt, msToFpm, radToDeg, wrap360, clamp } from '../utils/units.js';
import { drawMovingMap } from './movingMap.js';
import { avionics, indicatedAltitudeFt, flightDirectorCommand } from './avionicsState.js';
import { activeGuidance } from '../navigation/navigationState.js';
import { radios } from '../navigation/radioState.js';

const DEG = Math.PI / 180;

const SKY = '#2f7fd4';
const GROUND = '#7a4a24';
const INK = '#e8edf2';
const DIM = '#8d9aa6';
const TAPE_BG = 'rgba(16,20,26,0.74)';
const GREEN = '#36d07a';
const AMBER = '#e8b24a';
const RED = '#e05746';
const MAGENTA = '#d46ad4';

/* ────────────────────────── shared helpers ────────────────────────── */

function text(ctx, s, x, y, { size = 12, align = 'left', baseline = 'middle', colour = INK, weight = '500' } = {}) {
  ctx.fillStyle = colour;
  ctx.font = `${weight} ${size}px "Roboto Mono", ui-monospace, monospace`;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.fillText(s, x, y);
}

/**
 * A moving tape: a vertical strip of numbers that slides past a fixed pointer.
 * `pxPerUnit` sets how far the tape travels per unit of value, which is what
 * makes a tape readable — too little and it looks frozen, too much and it
 * blurs.
 */
function drawTape(ctx, { x, y, w, h, value, pxPerUnit, major, minor, decimals = 0, align = 'left' }) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();

  ctx.fillStyle = TAPE_BG;
  ctx.fillRect(x, y, w, h);

  const mid = y + h / 2;
  const span = h / 2 / pxPerUnit;
  const from = Math.floor((value - span) / minor) * minor;
  const to = Math.ceil((value + span) / minor) * minor;
  const tickEdge = align === 'left' ? x + w : x;
  const dir = align === 'left' ? -1 : 1;

  for (let v = from; v <= to; v += minor) {
    const ty = mid - (v - value) * pxPerUnit;
    const isMajor = Math.abs(v / major - Math.round(v / major)) < 1e-6;
    ctx.strokeStyle = isMajor ? INK : DIM;
    ctx.lineWidth = isMajor ? 1.5 : 1;
    ctx.beginPath();
    ctx.moveTo(tickEdge, ty);
    ctx.lineTo(tickEdge + dir * (isMajor ? 9 : 5), ty);
    ctx.stroke();
    if (isMajor) {
      text(ctx, v.toFixed(decimals), tickEdge + dir * 13, ty, {
        size: 12, align: align === 'left' ? 'right' : 'left', colour: INK,
      });
    }
  }
  ctx.restore();

  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
}

/** The boxed current value that sits over a tape at the pointer line. */
function drawReadout(ctx, { x, y, w, h, value, decimals = 0, align = 'left', colour = INK }) {
  ctx.fillStyle = '#0b0f14';
  ctx.strokeStyle = colour;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.rect(x, y - h / 2, w, h);
  ctx.fill();
  ctx.stroke();
  text(ctx, value.toFixed(decimals), align === 'left' ? x + w - 5 : x + 5, y, {
    size: 17, align: align === 'left' ? 'right' : 'left', colour, weight: '700',
  });
}

/* ──────────────────────────── the PFD ──────────────────────────────── */

/**
 * Primary flight display: attitude, airspeed, altitude, vertical speed and
 * heading, laid out the way a G1000 lays them out.
 */
export function drawPfd(ctx, w, h, t) {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#0b0f14';
  ctx.fillRect(0, 0, w, h);

  const pitch = t[T.PITCH];
  const bank = t[T.BANK];
  const ias = msToKt(t[T.IAS]);
  // INDICATED altitude, not true: the altimeter reads static pressure through
  // whatever the pilot set in the Kollsman window. See avionicsState.js.
  const trueAltFt = mToFt(t[T.ALT_MSL]);
  const altFt = indicatedAltitudeFt(trueAltFt);
  const vsFpm = msToFpm(t[T.VERTICAL_SPEED]);
  const hdg = wrap360(radToDeg(t[T.HEADING]));

  /* ── attitude, filling the centre ── */
  const ax = w * 0.5;
  const ay = h * 0.46;
  const aw = w * 0.52;
  const ah = h * 0.66;
  const pxPerDeg = ah / 46; // ±23° visible, the usual PFD scaling

  ctx.save();
  ctx.beginPath();
  ctx.rect(ax - aw / 2, ay - ah / 2, aw, ah);
  ctx.clip();
  ctx.translate(ax, ay);
  // Bank rotates the whole world the opposite way to the aircraft.
  ctx.rotate(-bank);
  const horizon = radToDeg(pitch) * pxPerDeg;
  const big = Math.max(aw, ah) * 1.6;

  ctx.fillStyle = SKY;
  ctx.fillRect(-big, horizon - big, big * 2, big);
  ctx.fillStyle = GROUND;
  ctx.fillRect(-big, horizon, big * 2, big);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-big, horizon);
  ctx.lineTo(big, horizon);
  ctx.stroke();

  // Pitch ladder, 10° labelled and 5° plain.
  ctx.lineWidth = 1.5;
  for (let d = -30; d <= 30; d += 5) {
    if (d === 0) continue;
    const ly = horizon - d * pxPerDeg;
    const half = (d % 10 === 0 ? aw * 0.17 : aw * 0.09);
    ctx.strokeStyle = INK;
    ctx.beginPath();
    ctx.moveTo(-half, ly);
    ctx.lineTo(half, ly);
    ctx.stroke();
    if (d % 10 === 0) {
      text(ctx, String(Math.abs(d)), -half - 6, ly, { size: 11, align: 'right' });
      text(ctx, String(Math.abs(d)), half + 6, ly, { size: 11, align: 'left' });
    }
  }
  ctx.restore();

  /* ── bank scale and pointer ── */
  ctx.save();
  ctx.translate(ax, ay);
  const r = ah / 2 - 6;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.5;
  for (const a of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
    const rad = a * DEG - Math.PI / 2;
    const inner = r - (a % 30 === 0 ? 10 : 6);
    ctx.beginPath();
    ctx.moveTo(Math.cos(rad) * r, Math.sin(rad) * r);
    ctx.lineTo(Math.cos(rad) * inner, Math.sin(rad) * inner);
    ctx.stroke();
  }
  // The pointer hangs from the scale and rolls with the aircraft.
  ctx.rotate(-bank);
  ctx.fillStyle = Math.abs(radToDeg(bank)) > 45 ? AMBER : INK;
  ctx.beginPath();
  ctx.moveTo(0, -r + 1);
  ctx.lineTo(-7, -r + 13);
  ctx.lineTo(7, -r + 13);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  /* ── fixed aircraft symbol ── */
  ctx.strokeStyle = '#ffd24a';
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.moveTo(ax - aw * 0.22, ay);
  ctx.lineTo(ax - aw * 0.07, ay);
  ctx.moveTo(ax + aw * 0.07, ay);
  ctx.lineTo(ax + aw * 0.22, ay);
  ctx.stroke();
  ctx.fillStyle = '#ffd24a';
  ctx.fillRect(ax - 2.5, ay - 2.5, 5, 5);

  /* ── airspeed tape, left ── */
  const tapeW = w * 0.15;
  const tapeY = h * 0.13;
  const tapeH = h * 0.66;
  drawTape(ctx, { x: 4, y: tapeY, w: tapeW, h: tapeH, value: ias, pxPerUnit: tapeH / 60, major: 10, minor: 5, align: 'left' });
  drawReadout(ctx, { x: 4, y: tapeY + tapeH / 2, w: tapeW + 8, h: 26, value: ias, align: 'left' });
  text(ctx, 'KIAS', 4 + tapeW / 2, tapeY - 9, { size: 10, align: 'center', colour: DIM });

  /* ── altitude tape, right ── */
  const altX = w - tapeW - 4;
  drawTape(ctx, { x: altX, y: tapeY, w: tapeW, h: tapeH, value: altFt, pxPerUnit: tapeH / 600, major: 100, minor: 50, align: 'right' });
  drawReadout(ctx, { x: altX - 8, y: tapeY + tapeH / 2, w: tapeW + 8, h: 26, value: altFt, align: 'right' });
  text(ctx, 'FT MSL', altX + tapeW / 2, tapeY - 9, { size: 10, align: 'center', colour: DIM });

  /* ── vertical speed, a short bar beside the altitude tape ── */
  const vx = altX - 16;
  const vsSpan = 2000;
  const vsY = tapeY + tapeH / 2 - clamp(vsFpm, -vsSpan, vsSpan) / vsSpan * (tapeH / 2 - 8);
  ctx.fillStyle = TAPE_BG;
  ctx.fillRect(vx - 4, tapeY, 14, tapeH);
  ctx.strokeStyle = DIM;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(vx - 4, tapeY + tapeH / 2);
  ctx.lineTo(vx + 10, tapeY + tapeH / 2);
  ctx.stroke();
  ctx.fillStyle = Math.abs(vsFpm) > 1500 ? AMBER : GREEN;
  ctx.fillRect(vx - 2, Math.min(vsY, tapeY + tapeH / 2), 10, Math.abs(vsY - (tapeY + tapeH / 2)));
  text(ctx, `${vsFpm >= 0 ? '+' : ''}${vsFpm.toFixed(0)}`, vx + 3, tapeY - 9, { size: 10, align: 'center', colour: DIM });

  /* ── heading strip along the bottom ── */
  const hy = h - h * 0.13;
  const hh = h * 0.12;
  ctx.fillStyle = TAPE_BG;
  ctx.fillRect(w * 0.14, hy, w * 0.72, hh);
  ctx.save();
  ctx.beginPath();
  ctx.rect(w * 0.14, hy, w * 0.72, hh);
  ctx.clip();
  const pxPerDegH = (w * 0.72) / 70;
  for (let d = -40; d <= 40; d += 5) {
    const value = wrap360(hdg + d);
    const x = w * 0.5 + d * pxPerDegH;
    const isMajor = Math.abs(value / 10 - Math.round(value / 10)) < 0.05;
    ctx.strokeStyle = isMajor ? INK : DIM;
    ctx.lineWidth = isMajor ? 1.5 : 1;
    ctx.beginPath();
    ctx.moveTo(x, hy);
    ctx.lineTo(x, hy + (isMajor ? 9 : 5));
    ctx.stroke();
    if (isMajor) {
      const label = Math.round(value / 10) % 36;
      text(ctx, String(label === 0 ? 36 : label), x, hy + hh * 0.62, { size: 12, align: 'center' });
    }
  }
  ctx.restore();
  // Fixed lubber line and the digital heading above it.
  ctx.fillStyle = MAGENTA;
  ctx.beginPath();
  ctx.moveTo(w * 0.5, hy - 2);
  ctx.lineTo(w * 0.5 - 6, hy - 11);
  ctx.lineTo(w * 0.5 + 6, hy - 11);
  ctx.closePath();
  ctx.fill();
  drawReadout(ctx, { x: w * 0.5 - 26, y: hy - 22, w: 52, h: 22, value: hdg, align: 'left' });

  /* ── turn-rate indicator, under the heading strip ──
     A standard-rate turn is 3 deg/s, which is what the outer marks represent.
     Driven by the aircraft's actual yaw rate. */
  {
    const rateDegPerSec = radToDeg(t[T.YAW_RATE]);
    const ty = hy + hh + 7;
    const halfW = w * 0.16;
    ctx.strokeStyle = DIM;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(w * 0.5 - halfW, ty);
    ctx.lineTo(w * 0.5 + halfW, ty);
    ctx.stroke();
    // Standard-rate marks at +/-3 deg/s.
    for (const side of [-1, 1]) {
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(w * 0.5 + side * halfW, ty - 4);
      ctx.lineTo(w * 0.5 + side * halfW, ty + 4);
      ctx.stroke();
    }
    const x = w * 0.5 + Math.max(-1.3, Math.min(1.3, rateDegPerSec / 3)) * halfW;
    ctx.fillStyle = MAGENTA;
    ctx.fillRect(Math.min(w * 0.5, x), ty - 3, Math.abs(x - w * 0.5), 6);
    text(ctx, 'TURN', w * 0.5 - halfW - 6, ty, { size: 8, align: 'right', colour: DIM });
  }

  /* ── barometric setting, in the Kollsman position under the altitude tape ── */
  {
    const bx = altX - 8;
    const by = tapeY + tapeH + 14;
    ctx.fillStyle = '#0b0f14';
    ctx.strokeStyle = '#6fd3ff';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.rect(bx, by - 9, tapeW + 16, 18);
    ctx.fill();
    ctx.stroke();
    text(ctx, `${avionics.baroInHg.toFixed(2)}"`, bx + (tapeW + 16) / 2, by,
      { size: 12, align: 'center', colour: '#6fd3ff', weight: '700' });
  }

  /* ── altitude bug on the altitude tape ── */
  if (avionics.altitudeBug !== null) {
    const pxPerFt = tapeH / 600;
    const by = tapeY + tapeH / 2 - (avionics.altitudeBug - altFt) * pxPerFt;
    if (by > tapeY && by < tapeY + tapeH) {
      ctx.fillStyle = '#6fd3ff';
      ctx.beginPath();
      ctx.moveTo(altX - 2, by);
      ctx.lineTo(altX - 11, by - 6);
      ctx.lineTo(altX - 11, by + 6);
      ctx.closePath();
      ctx.fill();
    }
    text(ctx, `ALT ${avionics.altitudeBug}`, altX + tapeW / 2, tapeY - 20,
      { size: 9, align: 'center', colour: '#6fd3ff' });
  }

  /* ── heading bug on the heading strip ── */
  if (avionics.headingBug !== null) {
    let d = avionics.headingBug - hdg;
    while (d > 180) d -= 360;
    while (d < -180) d += 360;
    const bx = w * 0.5 + d * pxPerDegH;
    if (bx > w * 0.14 && bx < w * 0.86) {
      ctx.fillStyle = '#6fd3ff';
      ctx.beginPath();
      ctx.moveTo(bx, hy + 1);
      ctx.lineTo(bx - 5, hy + 9);
      ctx.lineTo(bx + 5, hy + 9);
      ctx.closePath();
      ctx.fill();
    }
    text(ctx, `HDG ${String(avionics.headingBug).padStart(3, '0')}`, w * 0.16, hy - 8,
      { size: 9, colour: '#6fd3ff' });
  }

  /* ── flight-director command bars ──
     Our own director law (see avionicsState.js), not Garmin logic. The bars
     show what the aircraft SHOULD do; the pilot flies the symbol onto them. */
  {
    const fd = flightDirectorCommand({ headingDeg: hdg, altFt });
    if (fd) {
      ctx.save();
      ctx.translate(ax, ay);
      ctx.rotate(-radToDeg(bank) * DEG + fd.rollDeg * DEG);
      const pitchOffset = (radToDeg(pitch) - fd.pitchDeg) * pxPerDeg;
      ctx.strokeStyle = MAGENTA;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-aw * 0.20, pitchOffset);
      ctx.lineTo(-aw * 0.04, pitchOffset);
      ctx.moveTo(aw * 0.04, pitchOffset);
      ctx.lineTo(aw * 0.20, pitchOffset);
      ctx.stroke();
      ctx.restore();
      text(ctx, 'FD', w * 0.5, h * 0.045, { size: 9, align: 'center', colour: MAGENTA });
    }
  }

  /* ── navigation guidance ──
     Drawn only when a navigation source is actually active. With nothing
     selected there is no course, so nothing is drawn — a centred needle with
     no source would say "on course" when there is no course to be on. */
  {
    const nav = activeGuidance(
      { latDeg: radToDeg(t[T.LAT]), lonDeg: radToDeg(t[T.LON]) },
      hdg,
    );
    if (nav) {
      // Course deviation indicator, below the attitude box. Full scale is
      // 2 NM, which is the enroute sensitivity a GPS uses.
      const cdiY = ay + ah / 2 + 16;
      const halfW = w * 0.17;
      const FULL_SCALE_NM = 2;
      ctx.strokeStyle = DIM;
      ctx.lineWidth = 1;
      for (let i = -2; i <= 2; i++) {
        if (i === 0) continue;
        ctx.beginPath();
        ctx.arc(ax + (i / 2) * halfW, cdiY, 2.5, 0, Math.PI * 2);
        ctx.stroke();
      }
      // Positive cross-track means the aircraft is RIGHT of course, so the
      // needle sits LEFT — fly toward the needle.
      const dev = Math.max(-1.2, Math.min(1.2, -nav.crossTrackNm / FULL_SCALE_NM));
      ctx.strokeStyle = MAGENTA;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(ax + dev * halfW, cdiY - 9);
      ctx.lineTo(ax + dev * halfW, cdiY + 9);
      ctx.stroke();

      // Source, destination, desired track and distance.
      text(ctx, nav.source === 'DIRECT' ? 'DIRECT→' : `FPL ${nav.legIndex + 1}/${nav.legCount}`,
        ax - halfW, cdiY + 22, { size: 9, colour: MAGENTA });
      text(ctx, nav.waypoint.ident, ax, cdiY + 22, { size: 10, align: 'center', colour: MAGENTA, weight: '700' });
      text(ctx, `${nav.distanceNm.toFixed(1)} NM`, ax + halfW, cdiY + 22,
        { size: 9, align: 'right', colour: MAGENTA });
      text(ctx, `DTK ${nav.desiredTrackDeg.toFixed(0).padStart(3, '0')}°`,
        ax - halfW, cdiY + 33, { size: 9, colour: DIM });
      text(ctx, `TRK ${hdg.toFixed(0).padStart(3, '0')}°`,
        ax + halfW, cdiY + 33, { size: 9, align: 'right', colour: DIM });
    }
  }

  /* ── radio frequencies, top of the display ──
     Dark when the avionics bus is off, because the radios are. */
  {
    const on = radios.powered;
    const com = radios.com;
    const nav = radios.nav;
    const xp = radios.xpdr;
    ctx.fillStyle = 'rgba(8,12,16,0.8)';
    ctx.fillRect(0, 0, w, 16);
    const c = on ? INK : '#39424c';
    text(ctx, `COM ${com.active.toFixed(3)}`, 5, 8, { size: 9, colour: c });
    text(ctx, com.standby.toFixed(3), 92, 8, { size: 9, colour: on ? DIM : '#39424c' });
    text(ctx, `NAV ${nav.active.toFixed(2)}`, 150, 8, { size: 9, colour: c });
    text(ctx, nav.standby.toFixed(2), 228, 8, { size: 9, colour: on ? DIM : '#39424c' });
    text(ctx, `XPDR ${xp.code} ${xp.mode}`, w - 5, 8,
      { size: 9, align: 'right', colour: radios.xpdrActive ? GREEN : (on ? DIM : '#39424c') });
  }

  /* ── slip/skid ball, under the bank pointer ── */
  const beta = clamp(radToDeg(t[T.BETA]) / 12, -1, 1);
  ctx.fillStyle = 'rgba(255,255,255,0.3)';
  ctx.fillRect(ax - 22, ay - ah / 2 + 16, 44, 7);
  ctx.fillStyle = INK;
  ctx.fillRect(ax - 4 + beta * 18, ay - ah / 2 + 16, 8, 7);
}

/* ──────────────────────────── the MFD ──────────────────────────────── */

/** A horizontal bar gauge with a green band and a live pointer. */
function drawBar(ctx, { x, y, w, h, value, min, max, green, label, readout, warn = false }) {
  text(ctx, label, x, y - 7, { size: 10, colour: DIM });
  ctx.fillStyle = '#131922';
  ctx.fillRect(x, y, w, h);
  if (green) {
    const g0 = clamp((green[0] - min) / (max - min), 0, 1);
    const g1 = clamp((green[1] - min) / (max - min), 0, 1);
    ctx.fillStyle = 'rgba(54,208,122,0.33)';
    ctx.fillRect(x + g0 * w, y, (g1 - g0) * w, h);
  }
  const f = clamp((value - min) / (max - min), 0, 1);
  ctx.fillStyle = warn ? RED : GREEN;
  ctx.fillRect(x, y, f * w, h);
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  text(ctx, readout, x + w + 6, y + h / 2, { size: 12, colour: warn ? RED : INK });
}

/**
 * Engine page. A G1000's MFD normally carries a moving map; we do not have
 * navigation data, and drawing an empty map would be exactly the decorative
 * fakery this project is built to avoid. The engine strip is real data.
 */
export function drawMfd(ctx, w, h, t, options = {}) {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#0b0f14';
  ctx.fillRect(0, 0, w, h);

  // A G1000 MFD carries the engine strip down the LEFT and the moving map in
  // the remaining area. Splitting it the same way keeps both the engine data
  // we already had and the map, rather than trading one for the other.
  const stripW = Math.round(w * 0.30);
  drawEngineStrip(ctx, 0, 0, stripW, h, t);
  drawMovingMap(ctx, stripW + 1, 0, w - stripW - 1, h, t, options.rangeNm ?? 5, options.airport);

  // Divider.
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(stripW + 0.5, 0);
  ctx.lineTo(stripW + 0.5, h);
  ctx.stroke();
}

/**
 * Engine indications, compressed into the MFD's left strip.
 *
 * A G1000's engine page is a column of bar gauges, so the narrow strip is the
 * natural shape for it rather than a compromise.
 */
function drawEngineStrip(ctx, x, y, w, h, t) {
  ctx.save();
  ctx.translate(x, y);

  text(ctx, 'ENGINE', 6, 11, { size: 9, colour: DIM });
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.beginPath();
  ctx.moveTo(4, 17);
  ctx.lineTo(w - 4, 17);
  ctx.stroke();

  const rpm = t[T.RPM];
  const oilPsi = t[T.OIL_PRESSURE] / 6894.757;
  const fuelL = t[T.FUEL_L];
  const fuelR = t[T.FUEL_R];
  const flowPph = (t[T.FUEL_FLOW] * 3600) / 0.45359237;
  const mapInHg = t[T.MANIFOLD_PRESSURE] / 3386.389;
  const volts = t[T.BUS_VOLTS];
  const amps = t[T.BUS_AMPS];
  // EGT and CHT arrive in kelvin; a 172S engine page shows them in degrees C.
  const egtC = t[T.EGT] - 273.15;
  const chtC = t[T.CHT] - 273.15;
  const batteryPct = t[T.BATTERY_PCT] * 100;

  const bx = 4;
  const bw = w - 8;
  let yy = 28;
  const row = (label, value, min, max, green, readout, warn = false) => {
    text(ctx, label, bx, yy - 3, { size: 8, colour: DIM });
    text(ctx, readout, bx + bw, yy - 3, { size: 8, align: 'right', colour: warn ? RED : INK });
    ctx.fillStyle = '#131922';
    ctx.fillRect(bx, yy, bw, 7);
    if (green) {
      const g0 = clamp((green[0] - min) / (max - min), 0, 1);
      const g1 = clamp((green[1] - min) / (max - min), 0, 1);
      ctx.fillStyle = 'rgba(54,208,122,0.33)';
      ctx.fillRect(bx + g0 * bw, yy, (g1 - g0) * bw, 7);
    }
    const f = clamp((value - min) / (max - min), 0, 1);
    ctx.fillStyle = warn ? RED : GREEN;
    ctx.fillRect(bx, yy, f * bw, 7);
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.lineWidth = 1;
    ctx.strokeRect(bx + 0.5, yy + 0.5, bw - 1, 6);
    yy += 21;
  };

  row('RPM', rpm, 0, 2800, [1900, 2700], rpm.toFixed(0), rpm > 2700);
  row('MAP', mapInHg, 10, 30, [15, 29], mapInHg.toFixed(1) + '"');
  row('OIL PSI', oilPsi, 0, 115, [50, 90], oilPsi.toFixed(0), oilPsi < 25 && rpm > 100);
  row('FFLOW', flowPph, 0, 20, [0, 18], (flowPph / 6).toFixed(1) + ' gph');
  row('FUEL L', fuelL, 0, 79, [8, 79], (fuelL / 2.72).toFixed(0) + 'g', fuelL < 8);
  row('FUEL R', fuelR, 0, 79, [8, 79], (fuelR / 2.72).toFixed(0) + 'g', fuelR < 8);
  // Lycoming IO-360 limits: CHT 500 degF (260 C) maximum, EGT has no published
  // red line on this engine — it is used for leaning, so only a green band.
  row('EGT', egtC, 0, 900, [600, 850], egtC.toFixed(0) + 'C');
  row('CHT', chtC, 0, 300, [60, 230], chtC.toFixed(0) + 'C', chtC > 260);

  // Electrical. These come from our own systems model, not JSBSim — see
  // docs/implementation/aircraft-systems-implementation.md.
  row('VOLTS', volts, 0, 32, [24, 30], volts.toFixed(1) + 'V', volts > 0 && volts < 20);
  // Amps are signed: negative is charging, so the bar is drawn about zero.
  text(ctx, 'AMPS', bx, yy - 3, { size: 8, colour: DIM });
  /*
    Test the sign of what is PRINTED, not of the raw value.

    `T.BUS_AMPS` is internally negative-for-charging, but the display negates
    it so the readout matches a real C172 centre-zero ammeter: + is charge,
    - is discharge. Testing `amps` while printing `-amps` got both cases
    wrong — a discharge of 18 A rendered as `+-18`, and a 12 A charge lost
    its plus sign entirely.
  */
  const shownAmps = -amps;
  text(ctx, (shownAmps < 0 ? '' : '+') + shownAmps.toFixed(0), bx + bw, yy - 3,
    { size: 8, align: 'right', colour: amps > 30 ? AMBER : INK });
  ctx.fillStyle = '#131922';
  ctx.fillRect(bx, yy, bw, 7);
  const mid = bx + bw / 2;
  const span = clamp(-amps / 60, -1, 1) * (bw / 2);
  ctx.fillStyle = amps <= 0 ? GREEN : AMBER;
  ctx.fillRect(Math.min(mid, mid + span), yy, Math.abs(span), 7);
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.strokeRect(bx + 0.5, yy + 0.5, bw - 1, 6);
  yy += 21;

  // Battery state of charge, from our own electrical model.
  row('BATT', batteryPct, 0, 100, [40, 100], batteryPct.toFixed(0) + '%', batteryPct < 20);

  // c172 does not model oil temperature — it reports a constant zero. Saying
  // so is honest; drawing a plausible needle would not be.
  text(ctx, 'OIL TEMP  not modelled', bx, h - 16, { size: 7, colour: DIM });
  const flapDeg = Math.round(t[T.FLAP_POS] * 30);
  text(ctx, `FLAPS ${flapDeg}°`, bx, h - 5, { size: 8, colour: flapDeg ? AMBER : INK });

  ctx.restore();
}

/** What the cockpit asks for, keyed the same way the round instruments are. */
export const GLASS_DISPLAYS = {
  pfd: { draw: drawPfd, aspect: 0.1999 / 0.1421 },
  mfd: { draw: drawMfd, aspect: 0.1999 / 0.1421 },
};
