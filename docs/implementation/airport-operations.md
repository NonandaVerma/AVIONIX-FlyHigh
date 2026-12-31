# Airport Operations — Lighting, Ground, Traffic & ATC

**Created:** 2026-12-31
**Status:** Authoritative reference for the airport-operations subsystem in [`src/environment/`](../../src/environment/).
**Verification:** `npm run test:environment` — **296/296 passing**, plus three headless browser suites.

---

## 0. What this subsystem is, and the rule that governs it

Everything in this document exists to answer one question a pilot asks
continuously: **what is the airport telling me, and what am I allowed to do?**

A single rule runs through all of it, and it is the reason several
obvious-looking features were deliberately *not* built until late:

> **Never render or report something the real field does not have.**

Lighting a GA strip like a CAT IIIB runway, giving an uncontrolled field an
information letter, or drawing runway status lights that can never illuminate
are all the same error: a plausible fabrication, indistinguishable from the
real thing to anyone learning from it. Where a value could not be confirmed,
it is marked `ASSUMED` or `DISPUTED` in the data rather than guessed.

A second rule follows from the first and changed exactly once:

> **Guidance is never clearance** — until there is somebody with the
> authority to clear you.

The instructor coaches, the lights warn, the ATIS informs. None of them grant
permission. [`atcEngine.js`](../../src/environment/atcEngine.js) is the first
and only module permitted to, because a controller genuinely has that
authority — and that makes the opposite error newly possible, which is why
every clearance it issues is gated on live runway occupancy.

---

## 1. Module map

| Module | Lines | Responsibility |
|---|---:|---|
| **Sun & daylight** | | |
| [`solarPosition.js`](../../src/environment/solarPosition.js) | 368 | NOAA solar position; refraction; twilight bands; sunrise/sunset/solar noon; local mean time from longitude |
| [`daylightModel.js`](../../src/environment/daylightModel.js) | 223 | Sun elevation → `nightness`, sky/cloud/ambient multipliers |
| **Airfield lighting** | | |
| [`runwayLighting.js`](../../src/environment/runwayLighting.js) | 969 | All light geometry: edge, threshold, runway-end, centreline, TDZ, approach (MALSR/ALSF-2), REIL, PAPI, taxiway, REL, THL, stop bars. Intensity classes and PCL vocabulary |
| [`airportLighting.js`](../../src/environment/airportLighting.js) | 316 | Per-runway installed equipment with `CONFIDENCE` provenance |
| [`lightSprites.js`](../../src/environment/lightSprites.js) | 113 | Per-pixel glow textures (canvas gradients band visibly) |
| [`airfieldSigns.js`](../../src/environment/airfieldSigns.js) | 178 | Sign colour code, layout, runway guard-light phase |
| [`cockpitLighting.js`](../../src/environment/cockpitLighting.js) | 164 | Panel/flood/phosphor levels, bus gating |
| **Pilot-controlled lighting** | | |
| [`pclController.js`](../../src/environment/pclController.js) | 248 | 3/5/7 mic clicks, 5 s window, 15 min timeout, wrong-frequency detection |
| [`fieldLighting.js`](../../src/environment/fieldLighting.js) | 246 | Live runtime; lamp filament inertia; announcement de-duplication |
| **Ground awareness** | | |
| [`groundAwareness.js`](../../src/environment/groundAwareness.js) | 315 | Surface identification, taxiway naming, holding positions, runway remaining |
| **Weather broadcast** | | |
| [`atisBroadcast.js`](../../src/environment/atisBroadcast.js) | 304 | ATIS/AWOS text generation and aviation phraseology |
| [`atisRuntime.js`](../../src/environment/atisRuntime.js) | 195 | Reception gating, speech, no-loop policy |
| **Traffic & occupancy** | | |
| [`trafficEngine.js`](../../src/environment/trafficEngine.js) | 548 | Kinematic circuit traffic; self-separation; spacing |
| [`runwayOccupancy.js`](../../src/environment/runwayOccupancy.js) | 223 | `CLEAR`/`OCCUPIED`/`ARRIVING`/`DEPARTING`; REL & THL activation |
| [`trafficRuntime.js`](../../src/environment/trafficRuntime.js) | 105 | Single occupancy source shared by lights, renderer and instructor |
| **Air traffic control** | | |
| [`atcEngine.js`](../../src/environment/atcEngine.js) | 537 | Clearance state machine, phraseology, CTAF self-announcement, light-gun signals |
| [`atcRuntime.js`](../../src/environment/atcRuntime.js) | 304 | Radio reachability, stop-bar state, transcript, speech |

**Renderers** (three.js only, no domain logic):
[`RunwayLightsNight.jsx`](../../src/environment/RunwayLightsNight.jsx) (597),
[`TrafficAircraft.jsx`](../../src/environment/TrafficAircraft.jsx) (312),
[`ExteriorLights.jsx`](../../src/aircraft/ExteriorLights.jsx) (253),
[`AirfieldSigns.jsx`](../../src/environment/AirfieldSigns.jsx) (190),
[`LightGun.jsx`](../../src/environment/LightGun.jsx) (142).

---

## 2. Day/night cycle

Driven entirely from **real location and real time**. No API — the NOAA solar
position algorithm runs locally.

`weather.snapshot.time.validTimeMs` + `position` → `solarPosition()` →
elevation/azimuth → `daylight()` → `nightness` (0 day, 1 full dark) → every
light, the sky, the clouds and the ambient term.

Facts worth not re-deriving:

- **Azimuth has two branches** either side of solar noon. Both give 180° at
  noon, so only a sunrise/sunset test catches a swap. There is one.
- **Solar noon is not the midpoint of sunrise and sunset.** Assuming it is
  puts KHAF's solar noon at local midnight.
- Lighting fades with `nightness` through civil twilight — the same minutes
  in which a real field's lighting is switched on.

---

## 3. Runway lighting

### 3.1 Displaced thresholds — the governing geometry

> Everything that says **"aim here"** hangs off the landing threshold.
> Everything that says **"the concrete stops here"** hangs off the pavement end.

A displaced threshold is pavement you may roll on but may not land before.
The approach slope is built to the **displaced** point, so siting the aiming
lights at the concrete aims the aeroplane at the obstacle the displacement
exists to avoid.

`thresholdPoints(geometry)` derives per-end landing thresholds from
`geometry.ends[end].displacedFt`. Four of six airports carry one:

| Airport / runway | Displaced LE | Displaced HE | Aiming point corrected by |
|---|---|---|---|
| KHAF 12/30 | 763 ft | 763 ft | **232.6 m** |
| EGHI 02/20 | 240 ft | 685 ft | 208.8 m |
| LOWI 08/26 | 197 ft | 0 | 60.0 m |
| OMDB 12L/30R | 1,476 ft | 984 ft | 449.9 m |
| **OMDB 12R/30L** | **2,345 ft** | 433 ft | **714.8 m** |
| KSQL, KPAO, LOWI grass | 0 | 0 | *unaffected* |

Consequences:

- **Pre-threshold edge lights show RED** to the arriving pilot and stay white
  to anyone rolling out. Red outranks the amber caution colour.
- **A displaced threshold bar gives up its red face** (`colourFromRunway: null`);
  the red moves to new runway **end lights** at the pavement.
- Clamped to 90% of runway length, so a bad data row cannot put the aiming
  point behind the aeroplane.

### 3.2 PAPI

P2 (two boxes) and P4 (four) are configured per end, not assumed. **A P2 is
not a cheaper P4** — it carries strictly less information: above, on, or
below, with no "slightly". Unit angles are derived from the count so both
sizes straddle the same 3.0° glidepath.

`papiIndication()` keys on `total / 2`. A previous version tested
`whites === 2`, which is on-slope for a P4 but **all lights white** for a P2 —
so the P2 on-slope split fell through to `SLIGHTLY LOW` and would have told a
correctly-positioned pilot to climb.

The **threshold crossing height falls out at 52 ft** on the 3.0° path, which
is the real-world figure and a check that siting distance and slope agree.

### 3.3 Intensity and pilot-controlled lighting

| Class | Steps | Fractions |
|---|---|---|
| LIRL | 1 | `[1]` |
| MIRL | 3 | `[0.1, 0.3, 1]` |
| HIRL | 5 | `[0.02, 0.06, 0.15, 0.4, 1]` |

Logarithmic, because the eye is: a linear 33/66/100 split reads as "dim,
bright, barely different".

**PCL** — at KHAF, KSQL and KPAO the runway lights **do not exist** until a
pilot keys the mic. 3/5/7 clicks within 5 s select low/medium/high; 15 minutes
from the **last** keying, then dark.

- `Enter` keys the mic; the panel has a **KEY MIC** button with a live click
  counter. One click per press — the seven-click convention is the thing being
  learned, and a one-click shortcut would teach that lights come on by magic.
- Lamps have **filament inertia**: τ=1.1 s rising, 2.4 s falling. 60% at one
  second, 94% at three.
- Keying the **wrong frequency** is a distinct reported outcome, not a silent
  no-op — it is the commonest reason a pilot reports "the lights are out" at a
  field whose lights are serviceable.
- **No pilot control means FULLY LIT**, not dark. Conflating them would black
  out every towered airport.

### 3.4 Runway status lights (RWSL)

Automatic, surveillance-driven, and **never a clearance**. A dark REL means
the system sees no conflict — not that anyone cleared you.

- **REL** — red row across the taxiway at the holding position.
- **THL** — two rows flanking the runway centreline at the departure
  position, which **ignore the aeroplane they are protecting** (a THL lit by
  its own aircraft would be permanently red and instantly ignored).

Rendered in a **separate pass that does not fade with the sky**: a status
light is a warning driven by traffic, not airfield lighting driven by the sun,
and is as necessary at noon as at midnight.

The arrival gate is **time to threshold (22 s)**, not a flat distance. A fixed
2 nm is twenty seconds for an airliner and nearly two minutes for a light
single; using it lit REL **70% of the time** at a three-aeroplane circuit.
Time-based brings it to 47% (20% with one aircraft).

### 3.5 Scintillation

Distance-scaled twinkle — the "flicker" a pilot actually reports at night.
**Real runway lights do not flicker**; steady burning is a requirement and a
flickering fixture is a maintenance write-up. What moves is the atmosphere.

```
  100 m   steady          taxiing past — rock solid
 2000 m   ±12%
 6000 m   ±42%            fully developed
```

Per-light phase from the index, so they twinkle **independently** — lights
shimmering in step read as the whole field pulsing, which is a power fault.

---

## 4. Ground awareness

[`groundAwareness.js`](../../src/environment/groundAwareness.js) answers: what
surface am I on, which taxiway, where is the nearest holding position, how much
runway is left.

- **`HOLD_SHORT_SETBACK_M = 40`** is tied by test to where `airfieldSigns.js`
  draws the wig-wags. A warning that fires 30 m from lights drawn at 40 m is
  worse than none — it teaches they mean different things.
- **Runway remaining is directional**, computed from heading. Aborted take-off
  and landing rollout both matter and point opposite ways; the two directions
  always sum to runway length.
- `INSIDE` (past the line, not yet on pavement) is reported separately from
  `APPROACHING`: "be ready to stop" versus "you are in the wrong place".

**Taxiway geometry comes from OSM**, pre-baked in
[`osmAirportScenery.json`](../../src/environment/osmAirportScenery.json):

| | taxiways | named |
|---|---:|---:|
| OMDB | 375 | 201 |
| KSQL | 57 | 17 |
| KHAF | 29 | **0** |
| LOWI | 18 | 10 |
| EGHI | 8 | 4 |
| KPAO | 8 | 8 |

> ⚠️ **KHAF has no named taxiways in OSM.** Ground awareness degrades to
> *"On a taxiway"* rather than inventing a letter. There is a test.

Scene ENU puts **north on negative Z**. Reading `z` as north mirrors every
taxiway about the airport reference point — producing confidently wrong
answers at fields with parallel taxiways, rather than obviously broken ones.

---

## 5. ATIS and AWOS

**Two different services, and the difference is modelled, not decorated.**

| | ATIS (OMDB, EGHI, LOWI) | AWOS (KHAF, KSQL, KPAO) |
|---|---|---|
| Source | Recorded by a controller | Automated sensor |
| Information letter | **Yes**, advances hourly | **No** — nobody re-records it |
| Runway in use | Yes | **No** — nobody is assigning one |
| Readback expected | Yes | No |

Giving Half Moon Bay an information letter would be small, plausible, and
entirely invented.

Phraseology is tested as payload, not presentation: digit-by-digit
(`one two zero`, never *one hundred twenty*), **niner** for nine, `360` never
`000`, *calm* below 3 kt, visibility caps at *one zero*, cloud heights above
**field** elevation, altimeter as four digits with no decimal spoken, sub-zero
as *minus*. Fixed order — it is heard once, through noise.

**Missing data is omitted, never guessed.**

At KHAF the broadcast carries the PCL remark with the frequency — which is the
same frequency you are already tuned to. One radio call both reports the
weather and lets you switch the lights on.

**Speech is optional; text is not.** `speechSynthesis` is absent headless,
varies by browser, and is sometimes disabled. The broadcast is always on
screen. It also **does not loop** — a faithful endless ATIS would be
unbearable inside ninety seconds.

---

## 6. AI traffic

Kinematic, not simulated. Running JSBSim per AI aircraft would multiply the
most expensive thing in the simulator by four to animate traffic nobody is
flying. **A kinematic aeroplane occupies a runway exactly as well as a
simulated one**, and occupancy is what traffic is *for*.

Full circuit: hold short → line up → take-off roll → upwind → crosswind →
downwind → base → final → rollout → exit. Seeded, so a scenario replays
identically.

**The traffic separates itself** — not because anything controls it, but
because at a non-towered field that is what pilots do. Two behaviours were
added after measurement:

1. **Hold short for aircraft on final.** Checking only the pavement produced
   26 go-arounds per 64 landings, all caused by the simulator's own bad
   airmanship.
2. **Extend downwind for spacing**, capped at 2,800 m. Unbounded extension
   produced a **23 nm downwind leg** and landings fell from 64 to 28.

Measured over 4 seeds × 30 minutes: **68 landings, 71 departures, 18%
go-arounds, zero line-ups into traffic.**

`ROLLOUT + ROLLOUT` overlaps occur (~24 s per two hours) and are **realistic
and necessary** — if traffic never conflicted, RWSL would never illuminate.

> **The player spawns on the runway** (`alongTrackOffsetM: 50`). REL is
> therefore correctly red from load, and AI traffic **holds on downwind
> indefinitely** until you taxi clear. Both are correct; neither is a bug.

---

## 7. Virtual ATC

### 7.1 Towered versus non-towered

| | Towered | CTAF |
|---|---|---|
| Fields | OMDB, EGHI, LOWI | KHAF, KSQL, KPAO |
| Clearances | Issued and required | **None exist** |
| `granted` | `true` / `false` | **`null`** |
| Stop bars | Yes | No |
| Light gun | Yes | No — no tower holds one |

`granted: null` is deliberate: not permission, not refusal, but **the absence
of an authority to give either**. Modelling CTAF as "ATC that always says yes"
would be the most comfortable possible lie.

CTAF calls open with `<field> traffic` and close with the **bare field name** —
on a shared frequency the closing repeat tells a half-attending listener which
airport the transmission concerned.

### 7.2 The clearance gate

Every clearance is gated on live occupancy. A take-off clearance onto an
occupied runway is not a cosmetic bug — it is the controller causing the
accident.

- **An aircraft on final blocks a departure** even with empty pavement.
- **Your own aeroplane never blocks you.** You spawn on the runway; the
  controller refusing to let you cross a runway you are standing on was a
  real bug. Same principle as THL ignoring the aircraft it protects.
- **A clearance is not a promise.** `review()` re-examines every tick and
  cancels — *"go around, go around, traffic on the runway"*.

### 7.3 Stop bars

**Lit by default**, extinguished only by a clearance. That inversion —
default-deny — is why they could not exist before a controller did. They look
identical to REL and answer to a different master: REL says *"something is
there"*; a stop bar says *"wait for me"*.

### 7.4 Light gun

When the radio dies at a towered field, **the controller does not go away**.
The lamp is aimed at *your* aircraft, and every signal is text-logged with its
meaning so a muted or headless user sees every instruction.

| Signal | On the ground | In the air |
|---|---|---|
| Steady green | Cleared for take-off | Cleared to land |
| Flashing green | Cleared to taxi | Return for landing |
| Steady red | Stop | Give way, continue circling |
| Flashing red | Taxi clear of the runway in use | Airport unsafe — do not land |
| Flashing white | Return to starting point | **None — and none is invented** |
| Alternating red/green | Exercise extreme caution | Exercise extreme caution |

### 7.5 Calling ATC

**`Shift + Enter`** — one key, not five. A pilot asks for the one thing that
comes next, and where the aircraft stands says which:

| Position | Request |
|---|---|
| Apron | Taxi |
| Hold line, holding a taxi clearance | **Cross** |
| Hold line, otherwise | Line up |
| On the runway | Take-off |
| Airborne | Landing |

---

## 8. Instructor integration

The instructor **observes** these systems; it still never grants anything.

- **Glidepath** reads `papiIndication()`. The hardcoded 3.2° is gone — it
  disagreed with the 3.0° PAPI, reading `SLIGHTLY HIGH` on a P4 and fully
  `HIGH` on KHAF's P2. **The lights win.**
  [`glidepathAgreement.test.mjs`](../../scripts/environment-test/unit/glidepathAgreement.test.mjs)
  greps the engine source for any second glidepath constant.
- **Dark runway** — fires in the pattern *and* on final, urgent inside 2 nm.
- **PCL timeout** — under 2½ minutes remaining.
- **Hold short** — at a towered field names the missing clearance
  (`SHIFT+ENTER`); at KHAF it stays geometric, because inventing an authority
  there is the error this project exists to avoid.
- **Runway remaining** on rollout, urgent under 200 m.

---

## 9. Verification

| Suite | Tests |
|---|---:|
| `atcEngine` | 30 |
| `trafficEngine` | 29 |
| `atisBroadcast` | 27 |
| `runwayLighting` | 24 |
| `displacedThresholds` | 24 |
| `pclController` | 23 |
| `solarPosition` | 21 |
| `groundAwareness` | 21 |
| `daylightModel` | 16 |
| `atisRuntime` | 15 |
| `instructorGround` | 14 |
| `cockpitLighting` | 14 |
| `airfieldSigns` | 14 |
| `instructorApproach` | 8 |
| `glidepathAgreement` | 8 |
| `osmSceneryGeometry` | 6 |
| `terrainLoadModel` | 2 |
| **`npm run test:environment`** | **296** |

**Headless browser suites** (`node scripts/perf-test/<name>.mjs`):

- `verify-atc.mjs` — **19/19**: stop bar lit by default and extinguished by a
  clearance, light gun on radio failure, CTAF grants nothing.
- `verify-traffic-rwsl.mjs` — **9/9**: traffic in the scene and moving,
  occupancy drives RWSL, AI never enters the runway the player occupies.
- `profile-render.mjs` — render baseline. ⚠️ **SwiftShader (software)**;
  absolute FPS is not what a user sees. Draw calls, triangles and material
  counts are the hardware-independent figures.

Two tests exist specifically because unit tests missed a crash:
`instructorApproach` and `instructorGround` step the engine into a stage and
call `evaluate()`. 438 green tests once failed to notice a `ReferenceError`
that silenced the instructor for the entire approach.

---

## 10. Open items — need a human, not code

Every one is marked in-code with provenance.

| Item | Status | Needs |
|---|---|---|
| KHAF displaced threshold | **`DISPUTED`** — OurAirports 763/763 ft vs AirNav 752/762 ft; 763/763 in use | AirNav / FAA Chart Supplement |
| KHAF PAPI is P2 | `ASSUMED` | Chart Supplement |
| KHAF REIL on runway 30 only | `ASSUMED` | Chart Supplement |
| Taxiway lit at KHAF/KSQL/KPAO | `ASSUMED` | Chart Supplement |
| All ATIS/AWOS frequencies | `ASSUMED` | Chart Supplement / AIP |
| All tower & ground frequencies | `ASSUMED` | Chart Supplement / AIP |
| Displaced-threshold edge colour | Implemented as red-to-approach, white-to-runway | AC 150/5340-30 confirmation |

---

## 11. Not built, and why

> **Built since this document was written:** the ATC transcript UI
> ([`AtcPanel.jsx`](../../src/app/AtcPanel.jsx), inside the merged
> [`AirfieldPanel.jsx`](../../src/app/AirfieldPanel.jsx)), and
> `radios.setPowered` moved to app level in `App.jsx`. Nightness is now
> computed in one place ([`nightness.js`](../../src/environment/nightness.js))
> after six private copies let the airfield badge read a red `RWY DARK` at
> midday.

| Feature | Blocker |
|---|---|
| Traffic on secondary runways | Independent fleets on OMDB's parallels would cross with nothing arbitrating |
| VASI, ALSF-I, SSALR, ODALS, LDIN | Not present at the six modelled fields |
| Lead-on / lead-off / clearance bars | Not modelled |
| Stopway lighting | Not modelled |
| True photometric beam physics, fog scatter | Beyond a 60 FPS browser pipeline; additive sprites are an approximation |
| Multi-aircraft ATC sequencing | The controller handles the player; AI self-separates independently |
