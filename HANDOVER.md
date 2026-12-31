# HANDOVER — resume point

**Written:** 2026-12-31
**State:** everything below is **uncommitted**. 41 new files, 63 modified.
**Gate at handover:** all green (figures in §1).

> **Nothing has been committed.** If any of this is unwanted, `git checkout --`
> on the file restores it. New files are untracked and can simply be deleted.

---

## 1. Verification state at handover

Run these to confirm nothing drifted before you start:

```bash
npm run build                                    # vite build — clean

npm run test:environment                         # 296 / 296
npm run test:weather                             # 113 / 113
npm run test:hardware                            #  84 /  84
npm run test:autopilot                           #  47 /  47
npm run test:failures                            #  23 /  23
npm run test:airport                             #  22 /  22
npm run test:instruments                         #  14 /  14
                                                 # ── 599 unit tests, 0 fail

node scripts/verify-ui-layout.mjs                # ALL PASSED, 5 viewports
node scripts/airport-test/verify-airport-selection.mjs   # 33 / 33
node scripts/verify-instructor.mjs               # 14 / 14
node scripts/perf-test/verify-atc.mjs            # 19 / 19
node scripts/perf-test/verify-traffic-rwsl.mjs   #  9 /  9
```

Browser suites take 2–5 minutes each. That is the dominant cost of any
change here — one careless edit costs a full re-verification cycle.

Screenshots: `test-results/deck/` (flight deck, tooltip, drawer, cockpit at
1920×1080 / 1366×768 / 390×844) and `test-results/polish-pass/`.

---

## 2. COMPLETED — do not redo

### 2.1 Airport operations (the large subsystem)

Full reference: [`docs/implementation/airport-operations.md`](docs/implementation/airport-operations.md).

| Area | State |
|---|---|
| Day/night cycle from real location + time (NOAA solar, local, no API) | done |
| Runway & approach lighting, per-runway equipment with provenance | done |
| **Displaced thresholds** — aiming lights at the landing threshold | done (4 of 6 fields; OMDB 12R was off by 715 m) |
| PAPI P2/P4 per end; `papiIndication` P2 bug fixed | done |
| Pilot-controlled lighting — 3/5/7 clicks, 15 min, filament inertia | done |
| Airfield signage + runway guard lights | done |
| Ground awareness — surface, taxiway, holding positions, runway remaining | done |
| ATIS (towered) vs AWOS (GA) — spoken **and** text | done |
| AI circuit traffic — kinematic, self-separating, seeded | done (primary runway only) |
| Runway occupancy + RWSL (REL/THL) | done |
| Virtual ATC — clearances gated on occupancy, cancelled on conflict | done (towered) |
| CTAF self-announcement — `granted: null`, no fake clearances | done (GA fields) |
| ATC stop bars — lit by default, extinguished by clearance | done |
| Tower light gun — 6 signals, air + ground meanings, always text-logged | done |
| Instructor reads the real PAPI; dark-runway and hold-short cues | done |

**Keys:** `Enter` = key the mic (3/5/7× for runway lights) ·
`Shift + Enter` = call ATC / self-announce on the CTAF.

### 2.2 Bug fixes

| ID | Fix |
|---|---|
| **D1** | `[` / `]` were bound to **both** MFD map range and head-look yaw. Camera keeps Numpad; brackets belong to the map |
| **D3** | `sixPack.js` painted C172**P** V-speeds and scaled fuel to 200 lb where the aircraft carries **336** (~20% high). Now C172S speeds (40/48/85/129/163, POH, marked as such) and `168 lb/tank` read from `c172s.xml` |
| **D4** | `ControlStrip` and `KrControls` hand-rolled copies of `aircraftControls.setControls`. Both now use the single writer |
| **D5** | 3D ignition fired the automated macro. New `HoldGrab`: press to crank, release to stop, released on the **window** so a pointer leaving the sphere cannot leave the starter turning |
| **E4** | `Cockpit.jsx` **645 → 197 lines**. `const KR_COCKPIT = true` made the whole branch unreachable |
| **E5** | **25 scripts** redirected from `docs/implementation/` to `test-results/` |
| — | `radios.setPowered` had one caller — a cockpit **view** component — so radio tuning silently did nothing in chase view. Now in `SimulationDriver` |
| — | **Six files each had a private copy of "is it night"** and the seventh forgot, so the airfield badge read red `RWY DARK` at midday. One shared [`nightness.js`](src/environment/nightness.js) now |

### 2.3 Flight deck HUD (Screen 3) — rebuilt

Two 252 px card rails replaced by **two ~54 px floating icon docks** with
**one drawer open at a time**, in the Screen 1/2 glass language.

New: [`HudDock.jsx`](src/app/HudDock.jsx), [`hudIcons.jsx`](src/app/hudIcons.jsx),
[`useHudBadges.js`](src/app/useHudBadges.js), [`flightDeck.css`](src/app/flightDeck.css).

- Nothing open by default — the screen is the aeroplane and the world
- Per-icon status dots so a closed drawer can still shout
- Tooltips above every layer; close on icon / `×` / `Escape` / outside click
- Titlebar, time bar and six-pack bezel reskinned as glass
- Dark-panel hint moved **above** the gauges, not across the attitude indicator
- **Mobile works** — `390×844` and `768×1024` now pass; the rails could not fit at all

### 2.4 Documentation

`ARCHITECTURE.md`, `PROJECT_STATUS.md`, `FEATURE_CAPABILITY_MATRIX.md`,
`TESTING_AND_VERIFICATION.md`, `KNOWN_ISSUES_AND_TECHNICAL_DEBT.md`,
`DOCUMENTATION_INDEX.md` all synced. New:
`docs/implementation/airport-operations.md`, `RESOURCES_AND_DATA_SOURCES.md`.
295 doc links checked, 0 broken.

---

## 3. NOT DONE — the resume list

Ordered by risk. **Do §3.1 first; it is contained and cannot regress the
flight model or the layout.**

### 3.1 Low risk — roughly one working round

**E2 — COM/NAV volume into the audio mixer**
- `src/navigation/radioState.js` already models COM/NAV active/standby,
  audio source selection (`toggleAudioSource`) and volume (`adjustVolume`).
- `src/audio/audioManager.js` owns the four buses.
- Wire the radio's selection + volume to a bus, so muting NAV actually
  silences the ident. Add a unit test.

**W6 — one-click `Sync QNH`**
- `weather.snapshot.conditions.pressureMslPa` has the live QNH.
- `src/instruments/avionicsState.js` has the Kollsman setter (`;` / `'`).
- Add a button in the Telemetry or Instruments drawer that applies it.
  **Do not remove manual control** — the point is a shortcut, not an autopilot.

**SVG icons inside the drawer cards**
- `src/app/hudIcons.jsx` already has 12 icons on a 24×24 grid with
  `currentColor`. Reuse them for row labels in Weather, Telemetry, Controls,
  Airfield, Autopilot, Checklist and Audio.

**Hover / active micro-animations**
- `flightDeck.css` has the dock pattern (`transition: … 140ms ease`,
  `translateY(-1px)` lift). Apply the same to switches, flap detents and the
  radio buttons (`CALL ATC`, `KEY MIC`, `REPLAY`).

**Inner panels need a second click inside a drawer**
- The drawer is already the disclosure, so the checklist and audio mixer
  needing their own `show` / `mix` click is redundant.
- ⚠️ **I tried hiding `.panel-head` and reverted it.** That header also holds
  the panel's status pill *and the only control that reopens it* — hiding it
  left both panels permanently collapsed with no way back. The fix is to make
  the panels default to open when embedded, not to hide the header.

### 3.2 Medium risk

**Cloud silhouettes** — `src/weather/WeatherVisuals.jsx` draws harsh dark-grey
puffs. Real fix, visible payoff, contained to one file.

**Camera transition smoothing** — `src/camera/CameraRig.jsx` between
`cockpit` / `chase` / `orbit` / `free`. Note the rig is load-bearing for
several suites; re-run `verify-ui-layout` and `verify-instructor` after.

### 3.3 High risk — give this its own session

**Tone mapping / exposure audit** (`ACESFilmicToneMapping`, sky gradients,
runway markings, cockpit textures, emissive night lighting).

This is global — it touches day, night, cockpit and all six airports at
once — and "HD game look" is subjective. **Do it with screenshots in front of
you**, iterating. An unsupervised pass is the most likely way to burn a round
and produce something you do not like.

---

## 4. Open data questions — need a human with a browser

None of these are code defects. Each is marked in-code with provenance
(`CONFIDENCE.ASSUMED` / `DISPUTED`).

| Item | Status | Needs |
|---|---|---|
| **KHAF displaced threshold** | `DISPUTED` — OurAirports `763/763 ft` vs AirNav `752/762 ft`; **763/763 in use** | AirNav / FAA Chart Supplement |
| KHAF PAPI is P2 | `ASSUMED` | Chart Supplement |
| KHAF REIL on runway 30 only | `ASSUMED` | Chart Supplement |
| Taxiway lit at KHAF / KSQL / KPAO | `ASSUMED` | Chart Supplement |
| All 6 ATIS / AWOS frequencies | `ASSUMED` | Chart Supplement / AIP |
| All tower & ground frequencies | `ASSUMED` | Chart Supplement / AIP |
| Displaced-threshold edge colour | red-to-approach / white-to-runway | AC 150/5340-30 |
| KHAF taxiway names | **0 of 29 named in OSM** | upstream OSM, or manual |

---

## 5. Still blocked, by design

| Feature | Blocker |
|---|---|
| Traffic on secondary runways | Independent fleets on OMDB's parallels would cross with nothing arbitrating |
| ATC sequencing the AI | The controller handles the player; AI self-separates independently |
| Signs / stop bars / REL at real OSM intersections | Geometry data exists, siting logic does not |
| RIL, FAROS, VASI, ALSF-I, SSALR, ODALS, stopway lighting | Not present at the six modelled fields |
| True photometric beams, volumetric fog | Beyond a 60 FPS browser pipeline |

---

## 6. Standing constraints — carry these forward

- **Never commit or push.** All git is done by hand.
- **Do not touch Screen 1 / Screen 2**: `LandingScreen.jsx`, `LandingSubpage.jsx`,
  `landingScreen.css`, `AirportSelectionScreen.jsx`, `AircraftPreview3D.jsx`,
  `HardwareToolsModal.jsx`, `UserManualModal.jsx`, `airportSelection.css`.
  Read them as the design reference only.
- **`Velxio/` MQTT credentials are intentional** (`H1`). Do not flag them.
- **Do not modify** `engIO360C.xml` or `prop_Clark_Y7570.xml` (`P1` — the
  −32% climb deficit is an accepted shipped baseline).
- **Never invent data.** Where a value is unknown it is marked `ASSUMED` or
  `DISPUTED`, never guessed. This is the rule the whole airport-operations
  layer is built on.
- **Guidance is never clearance** — except in `atcEngine.js`, which is the
  only module with the authority, and every clearance it issues is gated on
  live runway occupancy.

---

## 7. Traps worth knowing before you edit

Each of these cost a debugging cycle here:

1. **Scene ENU puts north on NEGATIVE Z.** Reading `z` as north mirrors
   taxiways about the field reference point — confidently wrong, not
   obviously broken.
2. **A missing CSS custom property fails silently.** `flightDeck.css` was
   scoped to `.hud-root`, a class that does not exist, so the dock had no
   background at all and the drawers only looked right because of their
   backdrop blur. It survived a screenshot review.
3. **`export { x } from 'y'` creates no local binding.** Four call sites in
   `AirportNightLights.jsx` threw `nightnessNow is not defined` at runtime
   while `vite build` passed clean.
4. **Equal-specificity CSS is decided by bundle order**, which depends on
   which module imported which stylesheet first. `div.hud` beats `.hud`
   deterministically.
5. **`tuneCom` begins `if (!powered) return`.** You cannot tune a dead radio
   — power the avionics bus first in any test.
6. **There is no `T.WOW`.** The fields are `T.ON_GROUND` and
   `T.ENGINE_RUNNING`; writing to `t[undefined]` silently does nothing.
7. **The player spawns ON the runway** (`alongTrackOffsetM: 50`). REL is
   correctly red from load and AI traffic holds on downwind until you taxi
   clear. Neither is a bug.
8. **Unit tests do not catch wiring bugs.** 438 green tests once missed a
   `ReferenceError` that silenced the instructor for an entire approach,
   because nothing stepped the engine into that stage and called
   `evaluate()`. `instructorApproach.test.mjs` and `instructorGround.test.mjs`
   exist for exactly this.
