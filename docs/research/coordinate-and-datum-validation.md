# Coordinate System & Vertical Datum Validation

> **Status: Current Mathematical Alignment Reference (`2026-12-08`, reconciled `2026-12-11`).**  
> EGM96 grid (`geoid.js`), KHAF coordinates (`airports.js`), and orthometric alignment remain the active production foundation (`RealTerrain.jsx`). See [`docs/audit/real-world-data-audit.md`](../audit/real-world-data-audit.md) & [`KNOWN_ISSUES_AND_TECHNICAL_DEBT.md`](../../KNOWN_ISSUES_AND_TECHNICAL_DEBT.md).

**Milestone 3.** Establishes that JSBSim, the aircraft, the runway, the terrain
tiles and real geographic coordinates can occupy the same physical location.

Date: 2026-12-08. Every figure below was computed by a script in this
repository, not quoted from memory.

**Reproduce:**
```bash
node scripts/validate-coordinates.mjs        # 14 checks — coordinates, geometry, datum
node scripts/validate-terrain-elevation.mjs  # terrain elevation vs published
```

---

## 1. Vertical datum — RESOLVED

### 1.1 What JSBSim actually uses

Determined by reading the JSBSim source in `research/JSBSim`, not by inference:

```
FGPropagate.cpp:578   GetAltitudeASL() = vLocation.GetRadius()
                                       - vLocation.GetSeaLevelRadius()
FGLocation.cpp:273    GetSeaLevelRadius() = a*ec / sqrt(1 - e2*cos²(lat))
FGInertial.cpp:62     a = 20925646.32546 ft      ← WGS84 semimajor axis
```

`GetSeaLevelRadius()` is the geocentric radius of the **WGS84 ellipsoid**.
There is no geoid anywhere in it.

> **`position/h-sl-ft` is height above the WGS84 ELLIPSOID, not above mean sea
> level — despite being named "ASL" and written to output files as
> `<altitudeMSL>`.** The naming is misleading and was worth confirming in the
> source.

Corroborating evidence: JSBSim's bundled GeographicLib subset
(`src/GeographicLib/`) contains only `Geodesic`, `GeodesicLine`, `Math` and
`Constants` — **no `Geoid` class and no geoid grid**. JSBSim is structurally
incapable of a geoid conversion.

### 1.2 What the terrain tiles use

Tilezen's own documentation for the AWS terrain tiles states elevations are
"in meters referenced to the WGS84/EGM96 geoid". That is **orthometric**
height — what aviation calls MSL.

Source data behind it: SRTM at mid/high zoom, GMTED2010 at low zoom, ETOPO1
bathymetry, with regional inserts including **US 3DEP/NED** — which is what
covers our airport.

### 1.3 The relationship

```
h_ellipsoidal  =  H_orthometric  +  N          (N = geoid undulation)

JSBSim altitude  ←────────────────→  terrain tile elevation
```

**N varies geographically** and cannot be a constant. Measured from the grid:

| Location | N |
| --- | --- |
| KHAF (Half Moon Bay) | **−32.64 m** |
| Equator / prime meridian | +17.16 m |
| London | +45.95 m |
| Sydney | +22.41 m |
| Indian Ocean minimum | −106.88 m |

A single hard-coded offset would be wrong by up to **150 m**.

### 1.4 The free, local, offline solution

`src/utils/geoid.js` + `public/geoid/egm96-15.pgm`.

| | |
| --- | --- |
| Data | EGM96 15-arc-minute grid, 1440×721, 16-bit |
| Obtained from | GeographicLib geoid distribution (SourceForge), HTTP 200, **no account, no key, no card** |
| Underlying model | NGA EGM96 — **US Government, public domain** |
| GeographicLib licence | MIT |
| Size | 2.08 MB uncompressed (1.49 MB download) |
| Runtime cost | **none** — a local file, works fully offline |
| Accuracy | RMS bilinear error 0.040 m, max 1.152 m (from the file's own header) |

**Independent cross-check:** NOAA/NGS's public geoid API (no key) reports
GEOID18 = **−33.062 m ±0.039** at the KHAF ARP. Our EGM96 grid gives
**−32.640 m**. The 0.42 m difference is expected — GEOID18 is NAVD88-referenced
and EGM96 is a global model; they are different surfaces. Agreement at this
level confirms the grid is being read and indexed correctly.

The NGS API is **not** a runtime dependency. It was used once, to check our
offline grid.

---

## 2. Horizontal coordinate transformation

### 2.1 The chain

```
JSBSim                  geodetic lat/lon (rad), altitude above WGS84 ellipsoid
   │
   │  src/utils/units.js  geodeticToEnu()
   ▼
Local ENU (metres)      x = east, y = up, z = SOUTH  (so −z is north)
   │
   │  direct — 1 world unit = 1 metre
   ▼
Three.js scene          same axes; body frame x right, y up, −z forward
```

### 2.2 Conventions, pinned down

| Quantity | Convention | Checked |
| --- | --- | --- |
| Horizontal datum | WGS84 (EPSG:4326) | — |
| Tile projection | Web Mercator (EPSG:3857), slippy XYZ | ✅ tile ladder z10–z15 |
| Ordering | latitude first in our code; **lon,lat** in GeoJSON/tiles | ✅ by test |
| Linear units | metres everywhere past the FDM bridge | ✅ |
| JSBSim native units | feet, knots — converted once, in the worker | ✅ existing |
| Heading | **true**, clockwise from north | ✅ runway bearing matches published °T |
| Magnetic variation | **not modelled** — all headings are true | documented |
| Three.js handedness | right-handed, y up | ✅ sign test |
| Origin | airport reference point | ✅ |
| Altitude | ellipsoidal in JSBSim, orthometric in tiles | ✅ §1 |

### 2.3 Numerical results

| Test | Result | Threshold | Why that threshold |
| --- | --- | --- | --- |
| ENU → geodetic → ENU round trip | **1×10⁻⁶ mm** worst, over points to 30 km | 0.001 m | pure float round trip; larger means lossy maths |
| North-axis scale | 0.01° lat → **1113.19 m** (expected 1113.19) | 0.5 m | confirms metres-per-degree, not the Earth model |
| Axis signs | north → **z negative**, x = 0.000000 | exact | a flipped axis puts the runway on the wrong side |
| Runway length through ENU | **1526.9 m** vs 1525.2 great-circle (Δ1.71 m) | 2.0 m | <5% of the 45.7 m runway width — centreline stays on pavement |
| Runway bearing through ENU | **137.304°** vs 137.300° | 0.05° | projection distortion only |

The ENU transform is an **equirectangular approximation** — accurate to well
under a metre within tens of km of the origin, which is the operating area.
It is not valid for long-range flight; floating-origin work is deferred and
documented as such.

---

## 3. KHAF — independently verified

**Source:** OurAirports `airports.csv` / `runways.csv`, **CC0 / public domain**,
downloaded 2026-12-08 (HTTP 200, no key). OurAirports republishes national
aviation authority data.

> **Caveat, stated honestly.** The FAA's own NASR subscription file
> (`nfdc.faa.gov`) returned **HTTP 503** when attempted, so the primary-source
> cross-check could not be completed today. OurAirports is a widely used
> republication, not the authority itself. This should be re-checked against
> NASR before the geography is called final.

### Airport
| Field | Value |
| --- | --- |
| ARP | **37.513401031499995, −122.500999451** (WGS84) |
| Field elevation | **66 ft** (20.12 m) orthometric |

### Runway 12/30
| | RWY 12 | RWY 30 |
| --- | --- | --- |
| End coordinates | 37.518501, −122.507004 | 37.50842, −122.495278 |
| End elevation | **59 ft** | **36 ft** |
| True heading | **137°** | **317°** |
| Displaced threshold | **763 ft** | **763 ft** |
| Length / width | 5000 ft × 150 ft, asphalt, lighted | |

**These are runway END coordinates, not thresholds.** Both ends carry a 763 ft
displaced threshold; they are stored separately in `src/environment/airports.js`
so the two can never be silently conflated.

### Validation of that data against itself

| Check | Result |
| --- | --- |
| Length from endpoint coordinates | **1525.2 m** vs published 1524.0 m — **+1.2 m** |
| Bearing from endpoint coordinates | **137.30°T** vs published 137°T — **+0.30°** |
| Reciprocal headings | 137° / 317° differ by exactly 180.0° |
| ARP vs runway midpoint | **14.1 m** — correct; the ARP is the surveyed airport centre, not a runway point |
| Runway slope | 59 ft → 36 ft = **7.0 m drop, 0.46%** (FAA limit 2%) |

### Corrections to what we had been using

| Field | Was (estimated) | Now (verified) | Error |
| --- | --- | --- | --- |
| Runway true heading | 135° | **137°** | 2° — would displace the far threshold by **53 m** |
| Longitude | −122.5011 | **−122.500999451** | ~9 m east |
| Latitude | 37.5134 | 37.513401031 | negligible |
| Field elevation | 66 ft | 66 ft | correct |
| Dimensions | 5000 × 150 ft | 5000 × 150 ft | correct |

**New finding: the runway is not level.** It drops 7.0 m from the 12 end to the
30 end. JSBSim currently models a flat field, so this is now a *known
simplification* rather than an undiscovered error.

---

## 4. Terrain elevation vs published airport data

Terrarium tiles for KHAF, sampled bilinearly at the ARP and both runway ends
across six zoom levels (`scripts/validate-terrain-elevation.mjs`):

| zoom | m/px | ARP | RWY 12 end | RWY 30 end |
| --- | --- | --- | --- | --- |
| 10 | 121.3 | 8.7 (−11.4) | 14.2 (−3.7) | 5.3 (−5.6) |
| 11 | 60.6 | 12.9 (−7.2) | 19.7 (+1.7) | 9.7 (−1.3) |
| 12 | 30.3 | 13.1 (−7.0) | 20.2 (+2.2) | — |
| 13 | 15.2 | 13.2 (−6.9) | 20.3 (+2.3) | — |
| 14 | 7.6 | 13.2 (−6.9) | 20.3 (+2.3) | — |
| 15 | 3.8 | **13.2 (−6.9)** | — | — |

*(metres orthometric; bracketed figure is the difference from published)*

### Diagnosis

| Question | Answer |
| --- | --- |
| **Is there a datum error?** | **No.** A geoid/ellipsoid mix-up here would be **32.6 m**. The worst converged error is **6.97 m** — 4.7× smaller. |
| **Has sampling converged?** | **Yes.** 7.6 → 3.8 m/px changes the reading by **0.012 m**. |
| **Is the residual constant across points?** | **No** — −6.9 m at the ARP, **+2.3 m** at the RWY 12 end. |

That last point is the decisive one. **A datum offset is constant by
definition.** A residual that changes sign between points 500 m apart cannot be
one. It is the expected difference between a ~10 m bare-earth DEM and surveyed
pavement elevations: KHAF sits on a coastal terrace, and a published airport
elevation is the highest point of the usable landing surface, not the natural
ground beneath it.

**No unexplained fixed altitude offset has been introduced anywhere.**

---

## 5. Recommendation for terrain integration

1. **Flatten, do not drape.** Use `TileFlatteningPlugin` to force the runway
   region to its published elevation. The DEM is a few metres out over the
   pavement and that is inherent to the data, not fixable by resolution.
2. **Keep JSBSim on a flat field.** It already matches a flattened runway. Do
   not feed a heightfield to the FDM to chase visual agreement — the brief
   forbids modifying a working ground-contact model for cosmetic reasons.
3. **Convert altitude at exactly one place.** JSBSim gives ellipsoidal height;
   tiles are orthometric. Apply `geoid.js` once, in the terrain layer, and
   never in two places.
4. **Sample terrain at z13 or finer near the airport.** Values have converged
   by then; coarser zooms are 4–11 m out.
5. **Model the 0.46% runway slope later, or document it as flat.** Do not
   silently split the difference.

---

## 6. What is verified, and what is not

### Verified numerically
- JSBSim's altitude reference (source-read)
- Terrarium's vertical datum (vendor documentation)
- Geoid conversion, cross-checked against NOAA/NGS
- Geoid varies geographically — a constant would be wrong
- ENU round-trip, scale and axis signs
- Runway length, bearing, reciprocal, slope
- ARP-to-runway relationship
- Tile indices at six zoom levels
- Terrain elevation convergence, and absence of a datum error
- **Existing regression suites still pass** with the corrected 137° heading:
  flight cycle 17/17 (touchdown −169 fpm), app loads with no console errors

### NOT verified / still open
| Item | Status |
| --- | --- |
| FAA NASR primary-source cross-check | **HTTP 503** — could not complete |
| Aircraft wheel contact against *real terrain* | not testable until terrain is integrated; against the current flat runway it is ±2.4 cm |
| `TerrariumMeshPlugin` rendering in our app | plugin verified to exist; integration not attempted |
| `TileFlatteningPlugin` on a runway polygon | not tested |
| Magnetic variation | not modelled; all headings true |
| Floating origin / long-range precision | not implemented |
| Imagery alignment against terrain | not attempted |
| OSM runway/building extract | Overpass unusable (503/406); Geofabrik extract not yet tested |

---

## 7. Verdict

**The architecture is ready for Milestone 4.**

The two blockers raised in the audit are both cleared:

1. ~~Vertical datum unresolved~~ → **resolved**, with a free offline geoid grid
   and a cross-checked value. No unexplained offset exists.
2. ~~KHAF coordinates unverified~~ → **verified**, and two real errors found and
   corrected (2° heading, 9 m longitude).

The one caveat worth carrying forward is that the runway data comes from a
public-domain republication rather than the FAA directly, because the FAA
endpoint was down. That affects confidence in provenance, not in the numbers —
which are internally consistent to 1.2 m and 0.30°.
