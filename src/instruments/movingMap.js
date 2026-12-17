/**
 * G1000-style moving map for the MFD.
 *
 * ── What makes this a map and not a picture ──
 * Every position on it is computed from the aircraft's ACTUAL geodetic
 * coordinates in telemetry against published airport data from the active
 * catalogue record (`src/environment/airportCatalogue.js`, OurAirports CC0).
 * The runway is drawn from its published end coordinates, so its length, width
 * and true heading on the map match the active airfield.
 *
 * Nothing here is animated independently of the simulation. Fly a circuit and
 * the aeroplane moves round the map because the aeroplane moved.
 *
 * ── Original work, not Garmin artwork ──
 * The layout follows the conventions of a track-up moving map — own-ship at
 * the lower centre, range rings, a north arrow, a data bar — because those are
 * how such displays are read. No Garmin graphic, font or software is used.
 *
 * ── Projection ──
 * A local flat-earth projection about the aircraft. Over the tens of
 * kilometres a light aircraft's map covers, the error from ignoring Earth
 * curvature is far below one pixel, and it keeps the maths legible.
 */
import { T } from '../simulation/telemetry.js';
import { DEFAULT_AIRPORT } from '../environment/airports.js';
import { getAirport } from '../environment/airportCatalogue.js';
import { getSpawnConfig } from '../environment/spawnConfig.js';
import { msToKt, radToDeg, wrap360 } from '../utils/units.js';
import { navigation, activeGuidance, NAV_DB } from '../navigation/navigationState.js';

const DEG = Math.PI / 180;
/** Metres per degree of latitude. Constant enough at this scale. */
const M_PER_DEG_LAT = 111_320;

const INK = '#e8edf2';
const DIM = '#8d9aa6';
const GRID = 'rgba(255,255,255,0.14)';
const LAND = '#12201a';
const RUNWAY = '#d8dde2';
const OWNSHIP = '#ffd24a';
const TRACK_LINE = '#d46ad4';
const MAGENTA = '#d46ad4';

/** Selectable map ranges in nautical miles, as a G1000 offers. */
export const MAP_RANGES_NM = [1, 2.5, 5, 10, 25, 50];

/**
 * Project a lat/lon to metres east/north of a reference point.
 * Longitude degrees shrink with latitude, hence the cosine.
 */
function toLocalMetres(lat, lon, refLat, refLon) {
  const east = (lon - refLon) * M_PER_DEG_LAT * Math.cos(refLat * DEG);
  const north = (lat - refLat) * M_PER_DEG_LAT;
  return { east, north };
}

function resolveActiveAirport(airportOrIcao) {
  if (typeof airportOrIcao === 'string') {
    return getAirport(airportOrIcao) ?? DEFAULT_AIRPORT;
  }
  if (airportOrIcao && typeof airportOrIcao.latDeg === 'number' && typeof airportOrIcao.lonDeg === 'number') {
    return airportOrIcao;
  }
  return DEFAULT_AIRPORT;
}

/**
 * Draw the moving map.
 *
 * @param ctx      2D context
 * @param x,y,w,h  the region of the MFD to fill
 * @param t        telemetry
 * @param rangeNm  selected range, the radius from own-ship to the outer ring
 * @param airport  active departure airport catalogue record (defaults to DEFAULT_AIRPORT)
 */
export function drawMovingMap(ctx, x, y, w, h, t, rangeNm = 5, airport = DEFAULT_AIRPORT) {
  const activeAirport = resolveActiveAirport(airport);
  const runways = Array.isArray(activeAirport.runways) && activeAirport.runways.length
    ? activeAirport.runways
    : (activeAirport.runway ? [activeAirport.runway] : []);
  const primaryDesignator = getSpawnConfig(activeAirport)?.runwayDesignator;
  const primaryRunway = (primaryDesignator && runways.find((r) => r.designator === primaryDesignator))
    ?? runways[0]
    ?? null;
  const lat = radToDeg(t[T.LAT]);
  const lon = radToDeg(t[T.LON]);
  const headingDeg = wrap360(radToDeg(t[T.HEADING]));
  const groundSpeedKt = msToKt(t[T.GROUND_SPEED]);

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();

  ctx.fillStyle = LAND;
  ctx.fillRect(x, y, w, h);

  // Own-ship sits low on the map so most of the picture is ahead of you,
  // which is how a track-up map is meant to be read.
  const cx = x + w / 2;
  const cy = y + h * 0.70;
  const rangeM = rangeNm * 1852;
  // Pixels per metre, scaled so the outer ring reaches the top of the box.
  const scale = (h * 0.70) / rangeM;

  /* ── range rings, drawn before anything else ── */
  ctx.strokeStyle = GRID;
  ctx.lineWidth = 1;
  for (const frac of [0.5, 1]) {
    ctx.beginPath();
    ctx.arc(cx, cy, rangeM * scale * frac, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.fillStyle = DIM;
  ctx.font = '500 9px "Roboto Mono", ui-monospace, monospace';
  ctx.textAlign = 'left';
  ctx.fillText(`${(rangeNm / 2).toFixed(rangeNm < 5 ? 1 : 0)}`, cx + 3, cy - rangeM * scale * 0.5 - 3);
  ctx.fillText(`${rangeNm} NM`, cx + 3, cy - rangeM * scale - 3);

  /* ── everything geographic rotates so the TRACK is up ── */
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-headingDeg * DEG);

  /** lat/lon -> screen, inside the rotated frame. */
  const place = (plat, plon) => {
    const { east, north } = toLocalMetres(plat, plon, lat, lon);
    return [east * scale, -north * scale];
  };

  /* ── all runways, from published end coordinates (+ displaced extensions when applicable) ── */
  for (const rw of runways) {
    if (rw?.ends?.le?.latDeg == null || rw?.ends?.he?.latDeg == null) continue;
    const { le, he } = rw.ends;
    const [tx1, ty1] = place(le.latDeg, le.lonDeg);
    const [tx2, ty2] = place(he.latDeg, he.lonDeg);
    const dxSpan = tx2 - tx1;
    const dySpan = ty2 - ty1;
    const spanPx = Math.hypot(dxSpan, dySpan) || 1;
    const ux = dxSpan / spanPx;
    const uy = dySpan / spanPx;
    const leExtPx = (rw.leExtensionM ?? 0) * scale;
    const heExtPx = (rw.heExtensionM ?? 0) * scale;
    const px1 = tx1 - ux * leExtPx;
    const py1 = ty1 - uy * leExtPx;
    const px2 = tx2 + ux * heExtPx;
    const py2 = ty2 + uy * heExtPx;

    // Real width, so the runway is to scale rather than a fixed-width line.
    const rwWidthM = Number.isFinite(rw.widthM) ? rw.widthM : ((rw.widthFt ?? 75) * 0.3048);
    const widthPx = Math.max(1.5, rwWidthM * scale);
    ctx.strokeStyle = RUNWAY;
    ctx.lineWidth = widthPx;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(px1, py1);
    ctx.lineTo(px2, py2);
    ctx.stroke();

    // Extended centreline from the active departure threshold.
    if (rw === primaryRunway) {
      ctx.setLineDash([6, 6]);
      ctx.strokeStyle = 'rgba(216,221,226,0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px1, py1);
      ctx.lineTo(px1 - ux * 5 * 1852 * scale, py1 - uy * 5 * 1852 * scale);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  /* ── nearby airports from the navigation database ──
     Drawn before the route so route lines sit on top. Only those inside the
     selected range are considered, so a 1 NM range does not iterate 488
     airports to draw none of them. */
  for (const ap of NAV_DB.airports) {
    if (ap.ident === activeAirport.icao) continue;
    const { east, north } = toLocalMetres(ap.latDeg, ap.lonDeg, lat, lon);
    if (Math.hypot(east, north) > rangeM * 1.3) continue;
    const [px, py] = place(ap.latDeg, ap.lonDeg);
    ctx.strokeStyle = 'rgba(111,211,255,0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(px, py, 3, 0, Math.PI * 2);
    ctx.stroke();
    if (rangeM <= 20 * 1852) {
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(headingDeg * DEG);
      ctx.fillStyle = 'rgba(111,211,255,0.75)';
      ctx.font = '500 8px "Roboto Mono", ui-monospace, monospace';
      ctx.textAlign = 'left';
      ctx.fillText(ap.ident, 5, 3);
      ctx.restore();
    }
  }

  /* ── flight-plan route and Direct-To leg ──
     Magenta is the active leg, white the rest of the plan, matching the
     convention every moving map uses. */
  {
    const plan = navigation.plan;
    const active = navigation.activeLeg;
    const points = plan.map((wp) => place(wp.latDeg, wp.lonDeg));
    if (points.length > 1) {
      for (let i = 1; i < points.length; i++) {
        ctx.strokeStyle = i === active ? MAGENTA : 'rgba(232,237,242,0.55)';
        ctx.lineWidth = i === active ? 2 : 1.2;
        ctx.beginPath();
        ctx.moveTo(points[i - 1][0], points[i - 1][1]);
        ctx.lineTo(points[i][0], points[i][1]);
        ctx.stroke();
      }
    }
    for (let i = 0; i < points.length; i++) {
      ctx.strokeStyle = i === active ? MAGENTA : '#e8edf2';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(points[i][0], points[i][1], 4, 0, Math.PI * 2);
      ctx.stroke();
    }

    const direct = navigation.directTo;
    if (direct) {
      const [dx, dy] = place(direct.latDeg, direct.lonDeg);
      ctx.strokeStyle = MAGENTA;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(dx, dy);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(dx, dy, 5, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  /* ── airport reference point and label ── */
  {
    const [ax, ay] = place(activeAirport.latDeg, activeAirport.lonDeg);
    ctx.strokeStyle = '#6fd3ff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(ax, ay, 5, 0, Math.PI * 2);
    ctx.stroke();
    // The label must stay upright, so undo the map rotation just for the text.
    ctx.save();
    ctx.translate(ax, ay);
    ctx.rotate(headingDeg * DEG);
    ctx.fillStyle = '#6fd3ff';
    ctx.font = '600 9px "Roboto Mono", ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(activeAirport.icao, 8, 3);
    ctx.restore();
  }

  ctx.restore(); // end rotated frame

  /* ── own-ship, always pointing up because the map is track-up ── */
  ctx.fillStyle = OWNSHIP;
  ctx.beginPath();
  ctx.moveTo(cx, cy - 9);
  ctx.lineTo(cx - 6, cy + 6);
  ctx.lineTo(cx, cy + 2);
  ctx.lineTo(cx + 6, cy + 6);
  ctx.closePath();
  ctx.fill();

  /* ── track vector: where the aircraft will be in one minute ── */
  if (groundSpeedKt > 5) {
    const oneMinuteM = (groundSpeedKt / 60) * 1852;
    ctx.strokeStyle = TRACK_LINE;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx, cy - oneMinuteM * scale);
    ctx.stroke();
  }

  /* ── north arrow, which rotates because the map does not ── */
  {
    const nx = x + w - 20;
    const ny = y + 22;
    ctx.save();
    ctx.translate(nx, ny);
    ctx.rotate(-headingDeg * DEG);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, 9);
    ctx.lineTo(0, -9);
    ctx.moveTo(-3.5, -5);
    ctx.lineTo(0, -9);
    ctx.lineTo(3.5, -5);
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = INK;
    ctx.font = '600 8px "Roboto Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('N', nx, ny + 19);
  }

  /* ── data bar ──
     Shows the ACTIVE navigation target when one is selected, falling back to
     the home field when nothing is. The numbers come from the navigation
     module's geodesic maths, not from this projection, so the bar and the
     PFD can never disagree. */
  {
    const guidance = activeGuidance({ latDeg: lat, lonDeg: lon }, headingDeg);
    const { east, north } = toLocalMetres(activeAirport.latDeg, activeAirport.lonDeg, lat, lon);
    const distNm = guidance ? guidance.distanceNm : Math.hypot(east, north) / 1852;
    const brg = guidance ? guidance.bearingDeg : wrap360((Math.atan2(east, north) / DEG));
    const label = guidance ? guidance.waypoint.ident : activeAirport.icao;
    ctx.fillStyle = 'rgba(8,12,16,0.75)';
    ctx.fillRect(x, y, w, 15);
    ctx.fillStyle = INK;
    ctx.font = '500 9px "Roboto Mono", ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`${label}  ${distNm.toFixed(1)} NM  ${brg.toFixed(0).padStart(3, '0')}°`, x + 5, y + 8);
    ctx.textAlign = 'right';
    ctx.fillText(`TRK ${headingDeg.toFixed(0).padStart(3, '0')}°  GS ${groundSpeedKt.toFixed(0)} KT`, x + w - 5, y + 8);
  }

  ctx.restore();
}
