/**
 * Weather-engine constants, units and the data-quality vocabulary.
 *
 * ── ALTITUDE CONVENTION — read this before touching anything here ──
 * The weather engine has exactly ONE internal altitude: **metres above mean
 * sea level (MSL), geometric**. Every value that enters or leaves is converted
 * at its boundary and nowhere else:
 *
 *   - JSBSim        `position/h-sl-meters` -> T.ALT_MSL. Geometric MSL. Direct.
 *   - Open-Meteo    pressure-level data carries `geopotential_height_<p>hPa`
 *                   in metres. Geopotential height is converted to geometric
 *                   MSL by `geopotentialToGeometric()`. Below 20 km the
 *                   correction is under 0.4%, but it is applied rather than
 *                   ignored so the convention is never silently mixed.
 *   - METAR         cloud bases are AGL above the *station*; converted to MSL
 *                   using the station elevation, and flagged if that elevation
 *                   is unknown.
 *   - Pressure alt  derived for DISPLAY only (`pressureAltitude()`). It is a
 *                   diagnostic, never an interpolation axis.
 *
 * Never put an AGL value into a function on this side of the boundary.
 */
import { FT_TO_M, M_TO_FT } from '../utils/units.js';

export { FT_TO_M, M_TO_FT };

// ── ISA / 1976 US Standard Atmosphere ───────────────────────────────────────
export const ISA_T0_K = 288.15;       // sea-level temperature
export const ISA_P0_PA = 101325;      // sea-level pressure
export const ISA_RHO0 = 1.225;        // sea-level density, kg/m^3
export const ISA_LAPSE_K_PER_M = 0.0065; // troposphere lapse rate
export const ISA_TROPOPAUSE_M = 11000;
export const ISA_TROPOPAUSE_T_K = ISA_T0_K - ISA_LAPSE_K_PER_M * ISA_TROPOPAUSE_M; // 216.65
export const G0 = 9.80665;            // standard gravity, m/s^2
export const R_DRY = 287.05287;       // specific gas constant, dry air, J/(kg K)
export const R_VAPOUR = 461.495;      // specific gas constant, water vapour
export const EARTH_RADIUS_M = 6356766; // the radius used by the 1976 standard

// ── Unit conversions the weather engine needs and units.js does not have ────
export const PA_TO_PSF = 0.020885434233; // 1 Pa -> lbf/ft^2
export const PSF_TO_PA = 1 / PA_TO_PSF;
export const PA_TO_INHG = 1 / 3386.389;
export const INHG_TO_PA = 3386.389;
export const PA_TO_HPA = 0.01;
export const HPA_TO_PA = 100;
export const MS_TO_FPS = M_TO_FT;
export const FPS_TO_MS = FT_TO_M;
export const KMH_TO_MS = 1 / 3.6;
export const K_TO_RANKINE = 1.8;
/** A temperature DIFFERENCE in kelvin -> the same difference in Rankine. */
export const DELTA_K_TO_DELTA_R = 1.8;
export const C_TO_K = (c) => c + 273.15;
export const K_TO_C = (k) => k - 273.15;
export const SM_TO_M = 1609.344;      // statute miles (METAR visibility)
export const NM_TO_M = 1852;

/**
 * Where a weather value came from. The whole point of this enum is that the UI
 * can never present a model estimate as an observation. Ordered weakest-first
 * so `worstQuality()` is a simple index comparison.
 */
/**
 * Why a real observation is or is not being used.
 *
 * This exists because "no METAR" was previously indistinguishable from "METAR
 * applied" anywhere in the UI: the engine returned `null` for six different
 * reasons and the panel simply omitted a line. A user comparing the simulator
 * against the real KHAF METAR saw a cloud ceiling of 428 ft against an
 * observed 1,300 ft and had no way to tell that the observation pipeline was
 * dead — the number was tagged `SIM`, which was true but far too quiet.
 *
 * A missing observation is the single most important thing this panel can
 * say, because it is exactly when the remaining values are least trustworthy.
 */
export const OBSERVATION = {
  /** A real METAR was fetched and blended in. */
  APPLIED: 'APPLIED',
  /** The provider could not be reached at all (commonly: no proxy). */
  UNREACHABLE: 'UNREACHABLE',
  /** Provider answered, but reported no stations in this region. */
  NO_STATION: 'NO_STATION',
  /** Stations exist but all lie beyond the documented radius. */
  TOO_FAR: 'TOO_FAR',
  /** The nearest station's newest report is too old to apply. */
  TOO_OLD: 'TOO_OLD',
  /** Simulation time is not "now", so a current observation does not apply. */
  NOT_NOW: 'NOT_NOW',
  /** Aviation weather is switched off for this session. */
  DISABLED: 'DISABLED',
  /** The grid itself fell back, so nothing was attempted. */
  NO_MODEL: 'NO_MODEL',
};

/** Short human text for each status. Kept beside the codes so they cannot drift. */
export const OBSERVATION_LABELS = {
  [OBSERVATION.APPLIED]: 'Observation applied',
  [OBSERVATION.UNREACHABLE]: 'Aviation weather unreachable',
  [OBSERVATION.NO_STATION]: 'No reporting station in this region',
  [OBSERVATION.TOO_FAR]: 'Nearest station too far away',
  [OBSERVATION.TOO_OLD]: 'Nearest report too old',
  [OBSERVATION.NOT_NOW]: 'Observations do not apply to this simulation time',
  [OBSERVATION.DISABLED]: 'Aviation weather disabled',
  [OBSERVATION.NO_MODEL]: 'No model data to correct',
};

export const QUALITY = {
  /** No data at all; a documented default was substituted. */
  FALLBACK: 'FALLBACK',
  /** Produced by a simulator model, not by any meteorological source. */
  SIMULATED: 'SIMULATED',
  /** Real data, but older than its freshness budget. */
  STALE: 'STALE',
  /** Spatially/temporally interpolated between numerical-model grid values. */
  INTERPOLATED: 'INTERPOLATED',
  /** A numerical weather prediction value at (or adjacent to) a model node. */
  FORECAST: 'FORECAST',
  /** A real reported observation (METAR / station report). */
  OBSERVED: 'OBSERVED',
};

const QUALITY_ORDER = [
  QUALITY.FALLBACK,
  QUALITY.SIMULATED,
  QUALITY.STALE,
  QUALITY.INTERPOLATED,
  QUALITY.FORECAST,
  QUALITY.OBSERVED,
];

export const qualityRank = (q) => {
  const i = QUALITY_ORDER.indexOf(q);
  return i < 0 ? 0 : i;
};

/** The weakest of the supplied qualities — the honest label for a blend. */
export function worstQuality(...qs) {
  let worst = QUALITY.OBSERVED;
  for (const q of qs) {
    if (q == null) continue;
    if (qualityRank(q) < qualityRank(worst)) worst = q;
  }
  return worst;
}

/** Human-facing one-liners, used by the weather panel legend. */
export const QUALITY_LABELS = {
  [QUALITY.OBSERVED]: 'Live observation',
  [QUALITY.FORECAST]: 'Model forecast',
  [QUALITY.INTERPOLATED]: 'Interpolated model value',
  [QUALITY.STALE]: 'Stale data',
  [QUALITY.SIMULATED]: 'Simulated approximation',
  [QUALITY.FALLBACK]: 'Fallback / standard atmosphere',
};

// ── Engine tuning. Every one of these is a documented policy, not a guess. ──

/**
 * Grid cell size in degrees. 0.5 deg matches GFS's native 0.25-0.5 deg
 * resolution closely enough that bilinear interpolation between cells is not
 * inventing structure the source model does not have, while keeping the number
 * of distinct fetches along a long route small.
 */
export const GRID_STEP_DEG = 0.5;

/**
 * How far from the aircraft a cached grid cell may be and still be used as a
 * NEAREST-NEIGHBOUR substitute when a corner fetch failed. Beyond this the
 * engine falls back to ISA and says so. 150 km is roughly the scale over which
 * a synoptic wind field stays recognisably similar; it is not a claim of
 * accuracy, it is a bound on how far a lie can travel.
 */
export const MAX_NEAREST_SUBSTITUTE_M = 150000;

/** A grid cell's forecast data is refetched after this long. */
export const GRID_TTL_MS = 30 * 60 * 1000;      // 30 min
/** A METAR is refetched after this long (most stations report hourly). */
export const METAR_TTL_MS = 10 * 60 * 1000;     // 10 min
/** SIGMETs are refetched after this long. */
export const SIGMET_TTL_MS = 15 * 60 * 1000;    // 15 min

/** Past this age a cached entry is still served, but marked STALE. */
export const STALE_AFTER_MS = 3 * 60 * 60 * 1000;  // 3 h
/** Past this age a cached entry is discarded entirely. */
export const EXPIRE_AFTER_MS = 12 * 60 * 60 * 1000; // 12 h

/** A METAR older than this is no longer treated as representative. */
export const METAR_MAX_AGE_MS = 2 * 60 * 60 * 1000; // 2 h
/** Furthest a METAR station may be from the aircraft and still be used. */
export const METAR_MAX_DISTANCE_M = 50000;         // 50 km
/**
 * Within this distance of the active departure airport, fetch its station
 * METAR directly via `ids=<ICAO>` (~350–440 B) instead of an area bbox (~14 KB).
 * Beyond this distance (or if the station lacks a valid fresh report), fall
 * back to the area bbox query covering METAR_MAX_DISTANCE_M.
 */
export const DEPARTURE_METAR_RADIUS_M = 25000;     // 25 km (~13.5 NM)

/** Weather-engine evaluation period. NEVER tie this to a render frame. */
export const ENGINE_TICK_MS = 1000;
/** Minimum spacing between pushes of a new environment to the FDM worker. */
export const ENVIRONMENT_PUSH_MS = 500;

/**
 * How fast the injected wind is allowed to change, m/s per second. A grid-cell
 * crossing would otherwise step the wind instantly and the aircraft would be
 * hit by a discontinuity JSBSim reads as a gust. 0.75 m/s/s crosses a typical
 * 5 m/s cell-to-cell difference in about 7 s, which is a plausible
 * meteorological transition rather than a step.
 */
export const WIND_SLEW_MS2 = 0.75;
/** Likewise for temperature bias, kelvin per second. */
export const TEMP_SLEW_K_S = 0.5;
/** Likewise for sea-level pressure, Pa per second. */
export const PRESSURE_SLEW_PA_S = 25;
