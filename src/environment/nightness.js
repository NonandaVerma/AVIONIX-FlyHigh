/**
 * How dark it is, in one place.
 *
 * ── WHY THIS MODULE EXISTS ──
 * Six different files worked out whether it was night, each with its own
 * copy of the same eight lines, and the sixth one forgot. The result was a
 * red `RWY DARK` warning on the airfield card **at midday** — a safety
 * badge crying wolf every afternoon, which trains a pilot to ignore the one
 * occasion it matters.
 *
 * It is the same failure that put two different glidepath constants in the
 * same aeroplane: not a wrong calculation, but a SECOND copy of a fact,
 * drifting quietly away from the first. A test greps for stray glidepaths;
 * this module removes the opportunity entirely.
 *
 * Everything that asks "is it dark?" must ask here.
 */
import { weather } from '../weather/weatherRuntime.js';
import { solarPosition } from './solarPosition.js';
import { daylight } from './daylightModel.js';
import { getAirport } from './airportCatalogue.js';

/**
 * Dark enough that airfield lighting is a problem rather than a non-event.
 *
 * An unlit runway in daylight is entirely normal; flagging it would cry wolf
 * every afternoon. Roughly the middle of civil twilight.
 */
export const LIGHTING_MATTERS_NIGHTNESS = 0.35;

/**
 * 0 by day, 1 at full night.
 *
 * Derived from the live weather snapshot's position and valid time through
 * the same NOAA solar model the sky itself uses, so nothing can disagree
 * with the view out of the window about whether it is night.
 *
 * Returns 0 — daylight — when position or time are unavailable. That is the
 * safe direction: an undiscovered daylight reading hides a warning that was
 * not needed, where an undiscovered night reading would raise one that is.
 */
export function nightnessNow(fallbackIcao = null) {
  const snap = weather.snapshot;

  /*
    The optional fallback exists because the airfield lights are drawn
    BEFORE the weather fetch returns. Without it the field came up lit in
    broad daylight for the first few seconds and then snapped to night — the
    same load-order fault that once gave the whole scene an eight-second
    bright-day window before flipping.

    Wall-clock time and the selected airport are good enough to decide
    whether it is dark; the weather snapshot replaces them as soon as it
    lands.
  */
  const ap = fallbackIcao ? getAirport(fallbackIcao) : null;
  const lat = snap?.position?.latDeg ?? ap?.latDeg;
  const lon = snap?.position?.lonDeg ?? ap?.lonDeg;
  const ms = snap?.time?.validTimeMs ?? (ap ? Date.now() : undefined);

  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(ms)) return 0;
  return daylight(solarPosition(lat, lon, ms).elevationDeg).nightness;
}

/** `true` when airfield lighting genuinely matters. */
export function isDarkEnoughToMatter(fallbackIcao = null) {
  return nightnessNow(fallbackIcao) >= LIGHTING_MATTERS_NIGHTNESS;
}
