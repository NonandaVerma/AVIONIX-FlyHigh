/**
 * Airport definitions and coordinate/initialisation helpers.
 *
 * Refactored in Phase B to source records from `airportCatalogue.js` while
 * preserving the exact `KHAF`, `DEFAULT_AIRPORT`, `originFor()`, and
 * `startPositionFor()` API expected by existing modules and verification tests.
 *
 * Still boots straight to `KHAF` (`DEFAULT_AIRPORT`) until multi-airport UI
 * selection & relocation are wired in subsequent phases.
 */
import { AIRPORT_CATALOGUE, getAirport, listAirports } from './airportCatalogue.js';
import { computeAirportSpawn } from './spawnPosition.js';
import { DEG_TO_RAD, FT_TO_M } from '../utils/units.js';

function resolveAirport(airportOrIcao = DEFAULT_AIRPORT) {
  if (typeof airportOrIcao === 'string') {
    const found = getAirport(airportOrIcao);
    if (!found) throw new Error(`Unknown airport ICAO "${airportOrIcao}"`);
    return found;
  }
  if (!airportOrIcao || !Number.isFinite(airportOrIcao.latDeg) || !Number.isFinite(airportOrIcao.lonDeg)) {
    throw new Error('Invalid airport object passed to helper');
  }
  return airportOrIcao;
}

const catKhaf = getAirport('KHAF');

/**
 * Default KHAF export preserving exact legacy scalar values (`name: 'Half Moon Bay'`,
 * `widthM: 46`) alongside the full normalised catalogue metadata.
 */
export const KHAF = {
  ...catKhaf,
  name: catKhaf.displayName ?? catKhaf.name,
  runway: {
    ...catKhaf.runway,
    lengthM: 1524,
    widthM: 46,
  },
};

/**
 * The world origin for the local ENU frame. Everything rendered is positioned
 * in metres relative to this point. See src/utils/units.js#geodeticToEnu.
 * Accepts either an airport object or an ICAO code from `airportCatalogue.js`.
 */
export function originFor(airportOrIcao = DEFAULT_AIRPORT) {
  const airport = resolveAirport(airportOrIcao);
  return {
    latRad: airport.latDeg * DEG_TO_RAD,
    lonRad: airport.lonDeg * DEG_TO_RAD,
    altM: airport.fieldElevationFt * FT_TO_M,
  };
}

/**
 * The payload the FDM worker needs to place the aircraft at the start.
 * Phase D: Computes a runway-aligned lineup position near the departure
 * threshold endpoint (`spawnConfig.js` + `spawnPosition.js`) rather than the ARP.
 */
export function startPositionFor(airportOrIcao = DEFAULT_AIRPORT) {
  const airport = resolveAirport(airportOrIcao);
  return computeAirportSpawn(airport);
}

export const DEFAULT_AIRPORT = KHAF;

export { AIRPORT_CATALOGUE, getAirport, listAirports };
