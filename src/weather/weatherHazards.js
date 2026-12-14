/**
 * WeatherHazardEngine.
 *
 * ── THE RULE THIS MODULE EXISTS TO ENFORCE ──
 * Every hazard carries a `derivation` saying where it came from, and nothing
 * here invents a hazard from absent data. Three derivations, never blurred:
 *
 *   ISSUED     A real aviation advisory (SIGMET/AIRMET) issued by a
 *              meteorologist whose polygon and altitude band contain the
 *              aircraft. The only hazard class with human judgement behind it.
 *   MODELLED   Inferred from numerical-model fields by a documented rule
 *              stated in this file. A plausible inference, not a forecast
 *              product, and never described as one.
 *   DERIVED    Pure arithmetic on known values (a crosswind component from a
 *              wind and a runway heading). Exact, given its inputs.
 *
 * An empty hazard list means "nothing detected by these rules from the data
 * available here" — it is NOT a statement that the sky is safe, and the UI
 * says so. Outside US AIRMET/SIGMET coverage the ISSUED class is simply
 * unavailable, which `advisoryCoverage` reports explicitly.
 *
 * NOT MODELLED AT ALL, and therefore never reported: mountain wave, rotor,
 * microburst, volcanic ash, freezing rain aloft, and clear-air turbulence
 * above the model's vertical resolution.
 */
import { pointInPolygon } from './providers/aviationWeatherProvider.js';
import { windComponents } from './windField.js';
import { K_TO_C, NM_TO_M, SM_TO_M } from './constants.js';

export const DERIVATION = {
  ISSUED: 'ISSUED',
  MODELLED: 'MODELLED',
  DERIVED: 'DERIVED',
};

export const SEVERITY = { INFO: 'info', CAUTION: 'caution', WARNING: 'warning' };

/**
 * Standard US flight categories. Ceiling in feet AGL, visibility in statute
 * miles — the units the definition is written in, converted at the boundary.
 */
export function flightCategory(ceilingAglM, visibilityM) {
  const ceilFt = ceilingAglM == null ? Infinity : ceilingAglM * 3.280839895;
  const visSm = visibilityM == null ? Infinity : visibilityM / SM_TO_M;
  if (ceilFt < 500 || visSm < 1) return 'LIFR';
  if (ceilFt < 1000 || visSm < 3) return 'IFR';
  if (ceilFt <= 3000 || visSm <= 5) return 'MVFR';
  if (ceilingAglM == null && visibilityM == null) return null; // nothing known
  return 'VFR';
}

/**
 * Icing potential.
 *
 * RULE (stated so it can be judged): structural icing is reported when the
 * air is at or below freezing but warmer than -20 C — the band where
 * supercooled liquid water exists — AND there is visible moisture, taken as
 * relative humidity at or above 80%. Below -20 C cloud is largely glaciated
 * and icing risk falls away.
 *
 * This is the textbook rule of thumb, not an icing forecast product. It does
 * not distinguish rime from clear ice, cannot see freezing rain, and will
 * report icing in a humid sub-freezing layer that happens to be cloud-free.
 */
export function icingAssessment(tempK, rh) {
  if (tempK == null || rh == null) return null;
  const tC = K_TO_C(tempK);
  if (tC > 0 || tC < -20 || rh < 80) return null;
  const severe = tC <= -2 && tC >= -12 && rh >= 95;
  return {
    id: 'ICING',
    derivation: DERIVATION.MODELLED,
    severity: severe ? SEVERITY.WARNING : SEVERITY.CAUTION,
    label: severe ? 'Icing conditions likely' : 'Possible icing conditions',
    detail: `${tC.toFixed(0)} C with ${rh.toFixed(0)}% RH — supercooled liquid water band`,
    rule: 'T in [-20, 0] C and RH >= 80%',
  };
}

/**
 * Turbulence potential from wind shear.
 *
 * RULE: the vector wind difference over the 1000 ft centred on the aircraft.
 * The thresholds are the conventional briefing bands — moderate shear from
 * about 10 kt/1000 ft, strong from about 20.
 *
 * This is SHEAR-DERIVED turbulence only. It says nothing about convective
 * turbulence, terrain-induced turbulence or thermals, none of which the
 * engine models.
 */
export function shearAssessment(shearKtPer1000ft) {
  if (shearKtPer1000ft == null || shearKtPer1000ft < 10) return null;
  const strong = shearKtPer1000ft >= 20;
  return {
    id: 'SHEAR',
    derivation: DERIVATION.MODELLED,
    severity: strong ? SEVERITY.WARNING : SEVERITY.CAUTION,
    label: strong ? 'Significant wind shear' : 'Wind shear',
    detail: `${shearKtPer1000ft.toFixed(0)} kt per 1000 ft through this level`,
    rule: 'vector wind difference over +/-500 ft',
  };
}

/**
 * Convective potential from CAPE.
 *
 * RULE: CAPE above 1000 J/kg indicates an atmosphere that will support
 * thunderstorms given a trigger; above 2500 J/kg, strong ones. CAPE is
 * POTENTIAL, not an observation of a storm — there may be no convection at
 * all, which is why the wording stays conditional.
 */
export function convectiveAssessment(capeJkg) {
  if (capeJkg == null || capeJkg < 1000) return null;
  const strong = capeJkg >= 2500;
  return {
    id: 'CONVECTIVE',
    derivation: DERIVATION.MODELLED,
    severity: strong ? SEVERITY.WARNING : SEVERITY.CAUTION,
    label: strong ? 'Strong thunderstorm potential' : 'Thunderstorm potential',
    detail: `CAPE ${capeJkg.toFixed(0)} J/kg — instability present, convection not confirmed`,
    rule: 'CAPE >= 1000 J/kg',
  };
}

/** Gust spread large enough to matter on an approach. */
export function gustAssessment(windSpeedMs, gustMs) {
  if (gustMs == null || windSpeedMs == null) return null;
  const spread = gustMs - windSpeedMs;
  if (spread < 5) return null; // < ~10 kt spread
  const kt = (v) => v * 1.943844492;
  return {
    id: 'GUSTS',
    derivation: DERIVATION.MODELLED,
    severity: spread >= 7.7 ? SEVERITY.WARNING : SEVERITY.CAUTION,
    label: 'Gusty surface wind',
    detail: `${kt(windSpeedMs).toFixed(0)} kt gusting ${kt(gustMs).toFixed(0)} kt`,
    rule: 'gust minus steady wind >= 10 kt',
  };
}

/** Low ceiling / visibility, from whichever source supplied them. */
export function imcAssessment(category, ceilingAglM, visibilityM, source) {
  if (!category || category === 'VFR') return null;
  const parts = [];
  if (ceilingAglM != null) parts.push(`ceiling ${(ceilingAglM * 3.280839895).toFixed(0)} ft AGL`);
  if (visibilityM != null) parts.push(`visibility ${(visibilityM / SM_TO_M).toFixed(1)} SM`);
  return {
    id: 'IMC',
    derivation: source === 'METAR' ? DERIVATION.ISSUED : DERIVATION.MODELLED,
    severity: category === 'MVFR' ? SEVERITY.CAUTION : SEVERITY.WARNING,
    label: `${category} conditions`,
    detail: parts.join(', ') || category,
    rule: 'US flight-category thresholds',
    source,
  };
}

/** Crosswind and headwind on a given runway. Exact arithmetic — DERIVED. */
export function runwayWindAssessment(dirFromDeg, speedMs, gustMs, runwayHeadingDeg, {
  /** C172S POH maximum demonstrated crosswind: 15 kt. Not a limitation, but
   *  the number every C172 pilot judges a crosswind landing against. */
  demonstratedCrosswindMs = 15 * 0.514444,
} = {}) {
  if (dirFromDeg == null || speedMs == null || runwayHeadingDeg == null) return null;
  const steady = windComponents(dirFromDeg, speedMs, runwayHeadingDeg);
  const gust = gustMs != null ? windComponents(dirFromDeg, gustMs, runwayHeadingDeg) : null;
  const peakCross = Math.max(steady.crossAbs, gust?.crossAbs ?? 0);
  const kt = (v) => v * 1.943844492;

  let hazard = null;
  if (peakCross >= demonstratedCrosswindMs) {
    hazard = {
      id: 'CROSSWIND',
      derivation: DERIVATION.DERIVED,
      severity: SEVERITY.WARNING,
      label: 'Crosswind above demonstrated value',
      detail: `${kt(peakCross).toFixed(0)} kt from the ${steady.fromLeft ? 'left' : 'right'} (C172S demonstrated 15 kt)`,
      rule: 'peak crosswind component vs POH demonstrated crosswind',
    };
  } else if (peakCross >= demonstratedCrosswindMs * 0.66) {
    hazard = {
      id: 'CROSSWIND',
      derivation: DERIVATION.DERIVED,
      severity: SEVERITY.CAUTION,
      label: 'Significant crosswind',
      detail: `${kt(peakCross).toFixed(0)} kt from the ${steady.fromLeft ? 'left' : 'right'}`,
      rule: 'peak crosswind component >= 10 kt',
    };
  }

  return {
    runwayHeadingDeg,
    headwindMs: steady.headwind,
    crosswindMs: steady.crosswind,
    crossAbsMs: steady.crossAbs,
    fromLeft: steady.fromLeft,
    angleOffDeg: steady.angleOffDeg,
    gustCrossAbsMs: gust?.crossAbs ?? null,
    gustHeadwindMs: gust?.headwind ?? null,
    hazard,
  };
}

/** Advisories whose polygon and altitude band contain the aircraft. */
export function activeAdvisories(advisories, { latDeg, lonDeg, altM, validTimeMs }) {
  const out = [];
  for (const a of advisories ?? []) {
    if (a.validFromMs != null && validTimeMs < a.validFromMs) continue;
    if (a.validToMs != null && validTimeMs > a.validToMs) continue;
    if (a.baseMslM != null && altM < a.baseMslM - 150) continue;
    if (a.topMslM != null && altM > a.topMslM + 150) continue;
    if (!pointInPolygon(latDeg, lonDeg, a.area)) continue;
    out.push({
      id: `ADVISORY:${a.hazard}`,
      derivation: DERIVATION.ISSUED,
      severity: a.hazard === 'CONVECTIVE' || a.severity === 'SEV' ? SEVERITY.WARNING : SEVERITY.CAUTION,
      label: `${a.kind} — ${a.hazard}`,
      detail: a.raw ? String(a.raw).split('\n')[0].slice(0, 140) : `${a.kind} in force here`,
      rule: 'aircraft inside the issued polygon and altitude band',
      advisory: a,
    });
  }
  return out;
}

/**
 * Assemble every hazard applicable at the aircraft's current position.
 *
 * @returns {{hazards:Array, category:string|null, advisoryCoverage:string,
 *            runway:object|null}}
 */
export function assessHazards({
  conditions,
  metar = null,
  advisories = null,
  advisoriesAvailable = false,
  runwayHeadingDeg = null,
  altM,
}) {
  const hazards = [];

  // Ceiling and visibility: prefer the real observation when one applies.
  let ceilingAglM = null;
  let visibilityM = conditions.visibilityM;
  let imcSource = 'MODEL';
  if (metar) {
    ceilingAglM = metar.ceilingAglM;
    if (metar.visibilityM != null) { visibilityM = metar.visibilityM; imcSource = 'METAR'; }
    if (ceilingAglM != null) imcSource = 'METAR';
  } else if (conditions.cloud?.ceilingMslM != null && conditions.groundElevationM != null) {
    ceilingAglM = conditions.cloud.ceilingMslM - conditions.groundElevationM;
  } else if ((conditions.cloud?.low ?? 0) >= 0.625 && conditions.cloud?.baseMslM != null) {
    // A broken-or-worse LOW cloud fraction with a modelled base is the only
    // ceiling the numerical model can offer, and it is a MODELLED one.
    ceilingAglM = conditions.cloud.baseMslM - (conditions.groundElevationM ?? 0);
  }

  const category = flightCategory(ceilingAglM, visibilityM);

  const candidates = [
    imcAssessment(category, ceilingAglM, visibilityM, imcSource),
    icingAssessment(conditions.tempK, conditions.rh),
    shearAssessment(conditions.shearKtPer1000ft),
    convectiveAssessment(conditions.capeJkg),
    gustAssessment(conditions.surfaceWindSpeedMs, conditions.surfaceGustMs),
  ];

  const runway = runwayHeadingDeg != null
    ? runwayWindAssessment(
      conditions.surfaceWindDirFromDeg,
      conditions.surfaceWindSpeedMs,
      conditions.surfaceGustMs,
      runwayHeadingDeg,
    )
    : null;
  if (runway?.hazard) candidates.push(runway.hazard);

  for (const c of candidates) if (c) hazards.push(c);

  hazards.push(...activeAdvisories(advisories, {
    latDeg: conditions.position.latDeg,
    lonDeg: conditions.position.lonDeg,
    altM,
    validTimeMs: conditions.validTimeMs,
  }));

  const order = { [SEVERITY.WARNING]: 0, [SEVERITY.CAUTION]: 1, [SEVERITY.INFO]: 2 };
  hazards.sort((a, b) => order[a.severity] - order[b.severity]);

  return {
    hazards,
    category,
    ceilingAglM,
    ceilingSource: ceilingAglM != null ? imcSource : null,
    visibilityM,
    visibilitySource: imcSource,
    runway,
    /**
     * Whether the ISSUED class was even available here. "No SIGMETs" and
     * "no SIGMET service at this location" are completely different statements
     * and must never be collapsed into an empty list.
     */
    advisoryCoverage: advisoriesAvailable
      ? (advisories?.length ? 'available' : 'available-none-active')
      : 'unavailable',
  };
}

export { NM_TO_M };
