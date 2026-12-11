# Navigation System Architecture — Phase E

Date: 2026-12-09 *(Reconciled `2026-12-11` — `InstructorPanel` programmatically loads KHAF pattern legs via `patternRoute.js`; `verify-phase-e.mjs` passed 38/38 twice back-to-back on `2026-12-11`. Authoritative status: [`PROJECT_STATUS.md`](../../PROJECT_STATUS.md)).*
Source: [`src/navigation/navigationState.js`](../../src/navigation/navigationState.js), [`src/navigation/geo.js`](../../src/navigation/geo.js), [`src/instruments/movingMap.js`](../../src/instruments/movingMap.js)

---

## 1. Data flow

```
OurAirports CSV ──(build step)──> src/navigation/navDatabase.json  (42 kB)
                                            │
JSBSim ── T.LAT / T.LON / T.HEADING ───┐    │
                                       ▼    ▼
                              navigationState.js
                            (Direct-To, flight plan,
                             sequencing, guidance)
                                       │
                            src/navigation/geo.js
                         (geodesic distance, bearing,
                          leg deviation — ONE copy)
                                       │
                         ┌─────────────┴─────────────┐
                         ▼                           ▼
                 MFD moving map                   PFD CDI
            (route, waypoints, data bar)   (course deviation, DTK, source)
```

**Every number comes from the aircraft's real geodetic coordinates.** Nothing
is derived from screen positions.

---

## 2. The navigation database

`src/navigation/navDatabase.json`, built by
[`scripts/build-nav-database.mjs`](../../scripts/build-nav-database.mjs).

| | |
| --- | --- |
| Source | [OurAirports](https://davidmegginson.github.io/ourairports-data/) |
| Licence | **Public domain (CC0)** — recorded inside the generated file |
| Filter | ±1.5° box about KHAF, US, large/medium/small airports only |
| Contents | **128 airports, 98 runways** |
| Size | **42 kB** |

### Why a build step rather than a runtime fetch

The full dataset is ~12.8 MB of airports plus ~5 MB of runways. Shipping that
to a browser to fly circuits round one field would be absurd, and fetching it
at runtime would make the simulator depend on a third-party host staying up.
It is filtered **once** and committed.

### Why the data is not typed in by hand

Every coordinate comes from the published dataset. Transcribing airport
positions from memory would be **inventing navigation data**, which is the one
thing a navigation system must never do.

**Cross-check:** the generated KHAF entry
(37.513401031499995, −122.500999451) is byte-identical to the independently
verified figures already in `src/environment/airports.js`. Two paths to the
same coordinates agreeing is evidence the build is correct.

---

## 3. One copy of the geodesic maths

`src/navigation/geo.js` is now the single implementation of distance, bearing,
destination projection and leg deviation.

It began as `scripts/flight-test/controller/GeoNav.js`, written for the
autonomous flight controller. Phase E needs exactly the same equations, so
rather than write a second copy — two sets of navigation maths that could
silently diverge — it was moved and **GeoNav.js now re-exports it**. The flight
controller is unchanged in behaviour, confirmed by re-running
`verify-controller-physics.mjs` (`FINAL PHASE: COMPLETED`).

Spherical, not ellipsoidal: over the tens of nautical miles a 172 navigates,
the great-circle approximation differs from the WGS84 geodesic by well under
0.1%, far finer than any navigation display resolves. Documented, not hidden.

---

## 4. Guidance

`activeGuidance(position, groundTrack)` returns, or **null** when no source is
selected:

| Field | Meaning |
| --- | --- |
| `source` | `DIRECT` or `FPL` |
| `waypoint` | the active target |
| `bearingDeg` | bearing from the aircraft to it |
| `distanceNm` | geodesic distance |
| `desiredTrackDeg` | the course of the active leg |
| `crossTrackNm` | **positive = right of course** |
| `trackErrorDeg` | signed difference, desired minus actual track |

Returning `null` rather than zeros matters: a centred needle with no source
would say "on course" when there is no course to be on. The PFD draws nothing
in that case.

Direct-To takes priority over the flight plan, as on the real unit — activating
it suspends route guidance until cancelled. A Direct-To leg runs from where the
aircraft **is now**, which is what Direct-To means.

---

## 5. Waypoint sequencing

A waypoint is reached when **both** conditions hold:

1. inside the 900 m capture radius, **and**
2. passed abeam along the leg (`remainingM <= 0`), or well inside the radius

Distance alone is not enough. An aircraft that flies *near* a waypoint without
passing it has not reached it, and one that passes slightly wide has. Both
terms are geodesic.

Verified explicitly in both directions:

```
A waypoint is NOT sequenced merely by being close — 400 m short, on track: null
A waypoint IS sequenced once passed abeam        — 200 m beyond:        KSQL
```

---

## 6. Display integration

### MFD — everything from Phase D preserved

Added: nearby airports from the database (culled to the selected range, with
identifiers shown inside 20 NM), the flight-plan route with the active leg in
magenta, waypoint rings, the Direct-To leg, and a data bar that now shows the
**active navigation target** instead of always the home field.

The existing moving map, runway geometry, range rings, north arrow and engine
strip are untouched.

### PFD

Added: a course deviation indicator below the attitude box at 2 NM full scale
(enroute GPS sensitivity), navigation source, destination identifier, distance,
desired track versus actual track, and a radio bar across the top showing COM,
NAV and transponder — which renders **dark when the avionics bus is off**.

The CDI needle convention is the standard one: positive cross-track (right of
course) puts the needle left, so you fly toward the needle.

---

## 7. Verified against independent calculation

The navigation checks are built so a plausible-but-wrong implementation fails.
`scripts/verify-phase-e.mjs` recomputes bearing, distance and cross-track **in
the test file**, from telemetry and published coordinates, and compares:

```
Distance    — avionics 11.914 NM vs independent 11.914 NM
Bearing     — avionics  90.00°   vs independent  90.00°
Cross-track — avionics  0.090 NM vs independent  0.090 NM   (in flight)
```

The in-flight check flies the aeroplane for real — engine start, take-off roll,
232 m of genuine movement — rather than writing a position into telemetry.

---

## 8. Limitations

1. **No VOR, ILS, DME or GPS receiver is modelled.** Navigation is computed
   from the aircraft's own position against a database. Tuning a NAV frequency
   does not receive a station — the frequency is real state, the reception is
   not.
2. **No ATC, no traffic, no transmission.** The radios have correct bands,
   steps and limits, and the transponder validates octal codes and reports a
   mode, but nothing is listening.
3. **Spherical earth**, not WGS84 ellipsoid (§3).
4. **Database is a local box** around KHAF, not the world.
5. **No airways, intersections, VORs or NDBs** — the database holds airports
   and runways only. Waypoint entry is therefore airport identifiers.
6. **No approach procedures, no vertical navigation, no altitude constraints.**
7. **Direct-To entry is by nearest airport (`Digit8`) or programmatic API;** the MFD displays multi-leg routes cleanly (used by [`src/instructor/patternRoute.js`](../../src/instructor/patternRoute.js)), while an interactive on-screen bezel search/FPL editor dialogue is not yet built.
8. **`movingMap.js` hardcodes `KHAF`** as the drawn runway rather than rendering runways dynamically from `NAV_DB.runways`.
9. **`BracketLeft` / `BracketRight` (`[`/`]`) key collision** zooms the MFD range while also rotating pilot head yaw (`CameraRig.jsx` — see `D1` in [`KNOWN_ISSUES_AND_TECHNICAL_DEBT.md`](../../KNOWN_ISSUES_AND_TECHNICAL_DEBT.md)).
