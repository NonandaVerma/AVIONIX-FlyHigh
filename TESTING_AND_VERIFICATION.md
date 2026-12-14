# Testing & Verification Ledger

**Last Reconciled:** 2026-12-14  
**Policy:** Automated tests and developer manual confirmations are tracked strictly separately. Never cite an outdated test run as current if newer code edits occurred, and never present manual confirmation as an automated regression pass.

---

## 0. Weather & Atmospheric Engine Suites (Verified `2026-12-14`)

**144 automated checks, 0 failures.** Three suites, split by what they need:

| Script | Checks | Network | What It Actually Proves | Limitations |
|---|---|---|---|---|
| [`scripts/weather-test/unit/*.test.mjs`](scripts/weather-test/unit/) | **93 PASSED** | No | Wind convention & u/v interpolation across the 360/0 seam; ISA against published 1976 table values; density/pressure altitude; antimeridian & pole handling; bilinear weights summing to 1 and reproducing node values exactly; temporal/vertical/horizontal interpolation against hand-computed arithmetic; cache TTL/dedupe/backoff/LRU/expiry; **malformed, null-filled and truncated provider responses**; METAR string forms (`10+`, `1 1/2`), AGL->MSL cloud bases, ceiling rules; advisory hysteresis sequences; fog/overcast/precipitation visual mapping | Pure logic only — proves nothing about the browser, the network or JSBSim |
| [`scripts/weather-test/jsbsim-environment.test.mjs`](scripts/weather-test/jsbsim-environment.test.mjs) | **9 PASSED** | No | Runs the **real JSBSim WASM with the production `c172s`**. Every `atmosphere/*` property is accepted and reads back (not silently ignored); 270/20 yields the predicted NED components; a 20 kt headwind adds ~20 kt **airspeed** while groundspeed is untouched at that instant; crosswind drifts ground track **without yawing**; **50 identical writes do not compound** (no feedback loop); **an environment write never moves the aircraft** (lat/lon/alt/u/v/w bit-identical); temperature bias produces the requested OAT; a 24 hPa lower QNH raises pressure altitude ~660 ft; milspec severity 4 perturbs the wind, severity 0 is perfectly steady | Headless Node — no rendering, no UI, no provider |
| [`scripts/weather-test/verify-weather-live.mjs`](scripts/weather-test/verify-weather-live.mjs) | **27 PASSED** | **Yes** | End-to-end against the real providers: snapshot produced from live data (not fallback), evaluated at the aircraft's own coordinates, 4-corner interpolation, plausible temperature/QNH/density altitude, **a real KHAF METAR matched and applied** (`0.1 km`, `15 min` old), only 2 HTTP fetches (not per-frame), **the steady wind in JSBSim equals what was sent to `1e-6` fps**, and a **forced low-IFR override** drives fog `26 km -> 6 km`, sun `2.9 -> 0.64`, greyed fog colour and spawned rain particles | A provider outage is reported as SKIP, not failure — this tests our integration, not NOAA's uptime |
| [`scripts/weather-test/verify-weather-ui.mjs`](scripts/weather-test/verify-weather-ui.mjs) | **15 PASSED** | **Yes** | Weather card renders in the existing left rail; **every row carries a derivation tag**; source and age are stated; a fallback renders as `NO DATA` + "not a forecast"; a 25 kt crosswind raises a `WARNING` tagged `DERIVED`; **exactly one crosswind advisory** (regression for the duplicate-guidance defect); hysteresis holds the advisory at 13 kt; **instructor flight guidance is not displaced** | Does not OCR the canvas; advisory thresholds are exercised via forced snapshots, not a flown approach |

| [`scripts/weather-test/verify-global-coverage.mjs`](scripts/weather-test/verify-global-coverage.mjs) | **22 PASSED** | **Yes** | **Global provider sanity check.** Drives the real grid + interpolator at 8 deliberately distant coordinates — KHAF, Calgary, London, Delhi, Queenstown (southern hemisphere), 82S (extreme latitude), mid-Pacific (no land, no station) and 179.9E (antimeridian). Proves all 8 return real provider data with **no silent ISA fallback**; all 28 pairs are meteorologically distinguishable (max spread `36.1 C`, `56 kt`, `22.8 hPa`); the tropics are warmer than the polar site; every dataset is 54 hourly UTC steps bracketing the valid time with no clamping; labels are `FORECAST`/`INTERPOLATED` and **never `OBSERVED`**; wind varies with altitude at all 8; the forecast advances over 12 h at all 8; the antimeridian resolves across the seam (`179.5` and `-180`); and 32 evaluations cost **8 HTTP batches and 132 cache hits** | **Coverage is verified at these 8 coordinates only.** This is NOT Stage 6 (route-based verification across a flown track), which remains deferred |

**Commands:** `npm run test:weather` (offline: 102 checks) · `npm run test:weather:live` · `npm run test:weather:ui` · `npm run test:weather:global`

### Defects found and fixed during this work

| # | Defect | How it was found |
|---|---|---|
| **W1** | **Duplicate instructor guidance** — a superseded "Crosswind 18 kt" was displayed beside the current "Crosswind 25 kt" because the panel merged new advisories on top of old ones. Violates "avoid duplicate guidance". | **Reading test output — no assertion caught it.** A regression assertion now exists. |
| **W2** | **Geopotential/geometric mixing in `isaPressure()`** — the tropopause reference pressure recursed with `11000` as a *geometric* altitude when it is defined at 11 km *geopotential*, skewing all stratospheric pressure by `0.3%`. Harmless for a C172 but exactly the error the module exists to prevent. | Unit test against published 1976 table values |
| **W3** | **`lastShownAtMs` defaulted to `0`** in advisory repeat-suppression, so a never-shown advisory compared `now - 0 >= 120000` and was treated as already-alerted. `Date.now()` masks this completely. | Unit test with an injected fake clock |
| **W5** | **Cache statistics did not count grid traffic** — `GlobalWeatherGrid` reaches the cache through `isFresh()`/`set()` rather than `cache.get()`, so its HTTP batches and hits were invisible to `cache.stats`. The live suite's "requests are cached, not per-frame" assertion was therefore **passing on an empty number**. The grid now records its own batches, nodes and hits, and both suites assert on real figures. | The global-coverage script reported `0 HTTP batches` for data that had demonstrably been fetched |
| **W4** | **`verify-instruments.mjs` asserted `IAS != TAS`** — true only because the simulator always flew a standard atmosphere. With real weather (`1026 hPa`, near sea level) they legitimately coincide. **A genuine behaviour change caused by the weather engine**, not a bug papered over. Replaced with the atmosphere-independent `TAS = IAS / sqrt(sigma)`, which is a stronger check. | Running the existing suite after integration |

*Test-authoring errors corrected along the way (recorded so they are not repeated): asserting that a headwind reduces **groundspeed** (JSBSim propagates inertial velocity, so wind changes **airspeed** instantly); reading telemetry before the worker's next 120 Hz batch; comparing `total-wind` (which includes turbulence) against the steady wind sent; a forced-snapshot override being overwritten by the engine's own 1 Hz tick.*

---

## 1. Live Automated Regression Suites (Verified on `2026-12-11` Against Current Source)

*Executed directly against the Vite dev server (`http://localhost:5173/`) after the `2026-12-11` KeyO magneto & banner-only Instructor edits:*

| Script | Scope | Latest Result (2026-12-11) | What It Proves | Limitations |
|---|---|---|---|---|
| [`scripts/verify-instructor.mjs`](scripts/verify-instructor.mjs) | Layout + real keyboard cold-dark flow (`M → ↑ → O×3 → I → V → G → P`) + banner cues + chime toggle + airborne/urgent states | **PASSED (14/14)** | Instant HUD banners, MFD 5-WP load/clear, pure-keyboard engine start with `KeyO` magnetos, zero `speechSynthesis`/ducking, zero clipping at 3 resolutions | Airborne emergency & climb/pattern cues verified via synthetic `evaluate(frame, ctrl)` frames rather than full flight |
| [`scripts/verify-phase-e.mjs`](scripts/verify-phase-e.mjs) | Nav DB, COM/NAV bands & wrapping, octal XPDR, bus power gating, Direct-To geodesic math, FPL sequencing, in-flight movement XTE | **PASSED (38/38)** *(ran **twice back-to-back**, both `exit=0`)* | Geodesic distance/bearing/XTK match independent calculations (`11.914 NM`, `0.091 NM`), abeam sequencing works, no intermittent failure reproduced | Relies on wall-clock sleeps (`10 s`/`18 s`) rather than telemetry predicates for the takeoff roll segment; COM/NAV have no RF backend |
| [`scripts/verify-phase-h-checklists.mjs`](scripts/verify-phase-h-checklists.mjs) | All 9 checklists / 53 items against live JSBSim telemetry & controls | **PASSED (14/14)** | Automatic `verify` strictly beats manual `acknowledge()`, failed items never latch green, 4 unsimulated items excluded from denominator, 40 `ACTUAL_STATE` formatters match | Proves engine enforcement, not FAA certification of POH steps |
| [`scripts/verify-ui-layout.mjs`](scripts/verify-ui-layout.mjs) | Four-zone HUD geometry & live interactions across `1920x1080`, `1600x900`, `1366x768` | **PASSED (114/114)** *(38 checks × 3 viewports)* | Symmetry of `252px` rails, bottom-center gauge alignment, bottom-left titlebar/FPS clearance, scrollable overflow, working flap/brake/mixer/checklist controls | Does not OCR rendered canvas typography; covers default HUD closed/expanded states |

**Production Bundle Verification (`2026-12-11`):** `node node_modules/vite/bin/vite.js build` succeeded (`650 modules transformed`, `✓ built in 525ms`, refreshing `dist/`).

---

## 2. Prior-Run Automated Suites (`2026-12-10`, Pre-`KeyO`/Instructor Edits)

*These suites passed unmodified on `2026-12-10` (recorded in [`docs/audit/flight-simulator-current-state-audit.md`](docs/audit/flight-simulator-current-state-audit.md) and [`test-results/cockpit-flight/`](test-results/cockpit-flight/)); they were NOT re-run after `2026-12-11` documentation/instructor edits because physics/XML/FDM/terrain code was untouched:*

| Script / Artifact | Recorded Result (2026-12-10) | Scope Covered |
|---|---|---|
| [`experiments/jsbsim-poc/smoke-test.mjs`](experiments/jsbsim-poc/smoke-test.mjs) | **PASSED (26/26)** | Node WASM boot `49 ms`, `0.0121 ms/step` on `c172p` |
| [`scripts/validate-coordinates.mjs`](scripts/validate-coordinates.mjs) | **PASSED (14/14)** | KHAF RWY `12/30` coords (`+1.2 m`), ENU round-trip `1e-6 mm`, EGM96 `N = -32.640 m` |
| [`scripts/validate-terrain-elevation.mjs`](scripts/validate-terrain-elevation.mjs) | **PASSED (2/2)** | Terrarium orthometric datum alignment (`0.012 m` drift z14→z15) |
| [`scripts/probe-tile-404.mjs`](scripts/probe-tile-404.mjs) | **PASSED** (`58` Terrarium + `139` NAIP, `0` failed) | Live HTTP 200 tile streaming over KHAF |
| [`scripts/verify-instruments.mjs`](scripts/verify-instruments.mjs) | **PASSED (15/15)** | Live telemetry feed (`IAS 93.6 vs TAS 94.1 kt`, `2452 RPM`, `67.4 psi`, `771 °C` EGT) |
| [`scripts/verify-propeller.mjs`](scripts/verify-propeller.mjs) | **PASSED (9/9)** | Prop spin anti-aliasing (`4.3 rev/s`, blade `0.22`, disc `0.10`), fuel cutoff (`0` -> `0 RPM`) |
| [`scripts/flight-test/diagnose-climb-power.mjs`](scripts/flight-test/diagnose-climb-power.mjs) | **PASSED** | `c172s` @ 2,000 ft: `121.6 / 180 hp`, `L/D = 10.5`, `422 fpm` energy balance verified |
| [`scripts/flight-test/measure-performance.mjs`](scripts/flight-test/measure-performance.mjs) | **PASSED** | `c172s` steady sweeps: best climb `498.0 fpm @ 80.1 kt`, `Vs1 = 55.9`, `Vs0 = 49.9 kt` |
| [`scripts/flight-test/verify-controller-physics.mjs`](scripts/flight-test/verify-controller-physics.mjs) | **PASSED (`c172s` & `c172p`)** | Headless PID loop route at KHAF (`5/5 WPs`, TD `-107.8 fpm`, 0 stalls on `c172s`) |
| [`scripts/perf-cockpit.mjs`](scripts/perf-cockpit.mjs) | **MEASURED** | Headless GPU frame timings (`236` draws cockpit, `21.0 FPS` med; chase `33.4 FPS`) |
| [`scripts/flight-test/c172s-full-cockpit-flight-test.mjs`](scripts/flight-test/c172s-full-cockpit-flight-test.mjs) | **PASSED** *(493.6 s WebM + 16/16 ground checks)* | Locked cockpit-only `c172s` flight around KHAF (`14.89 km`, landing, shutdown) + WebM Opus audio (`RMS 0.10022`). *Baseline evidence only — no further full-flight recordings needed for manual-flying workflow.* |
| [`scripts/verify-phase-d.mjs`](scripts/verify-phase-d.mjs) *(23 checks)* & [`scripts/verify-phase-g.mjs`](scripts/verify-phase-g.mjs) *(31 checks)* | **PASSED** (prior runs; older docs noted 22/22 & 39/39 prior to/with different assertions) | Flap lever animation, PFD/MFD additions, trim wheel/indicator; Web Audio nodes & warning hysteresis |

---

## 3. Developer Manual Verification (`MANUALLY VERIFIED`)

The following runtime behaviors were manually exercised and confirmed by the developer in a real browser session:
1. **Procedural Audio Output (`2026-12-10`–`2026-12-11`):** Confirmed audible engine sound, stall-warning horn, switch ON/OFF clicks, and other cockpit audio cues in real playback *(not automated acoustic fidelity vs a real C172S recording)*.
2. **Instructor Panel Live Banners (`2026-12-11`):** Developer manually flew the aircraft in the browser following the Instructor Panel's live cues and confirmed real-time banner updates (subsequently simplified to banner + chimes only by user request).
3. **Pure-Keyboard Magneto Startup (`KeyO`, `2026-12-11`):** Confirmed resolved both by developer manual check and automated check (`verify-instructor.mjs`).
4. **LAN Hosting (`2026-12-11`):** Verified accessible across local network via `vite preview --host 0.0.0.0 --port 4173`.

---

## 4. Historical Intermittent Failure Investigation (`verify-phase-e.mjs`)

- **Reported Issue:** Older technical notes flagged that one Phase E navigation check intermittently failed when run back-to-back while passing standalone.
- **Root-Cause Code Inspection ([`scripts/verify-phase-e.mjs`](scripts/verify-phase-e.mjs#L243-L253), [`L310-L335`](scripts/verify-phase-e.mjs#L310-L335)):** The script uses fixed wall-clock delays (`await sleep(10000)` for engine start and `await sleep(18000)` for takeoff roll, plus `sleep(900)` before display canvas luminance diff). Under simultaneous CPU/headless WebGL load or without an existing dev server on port 5173, fixed sleeps can finish slightly early relative to JSBSim frame stepping (`MAX_CATCHUP_MS = 250`).
- **Verification on `2026-12-11`:** Executed `node scripts/verify-phase-e.mjs` **twice back-to-back** against `localhost:5173`: **Run 1: 38/38 passed (`exit=0`); Run 2: 38/38 passed (`exit=0`)** (`234 m` ground roll, `11.914 NM` exact geodesic match, `0.091 NM` cross-track error matching independent math).
- **Conclusion:** Closed as a timing sensitivity in the test script rather than an aircraft navigation defect. Converting `sleep(10000)`/`sleep(18000)` to telemetry-predicate waits remains a low-priority test-hygiene improvement.

---

## 5. Known Broken / Stale / Legacy Test Scripts (Do Not Use as Gatekeepers)

| Script | Reason It Is Stale / Failing |
|---|---|
| [`scripts/flight-test/control-tests.mjs`](scripts/flight-test/control-tests.mjs) | Expects pre-Phase-2 `Space` key for parking brake (now `P`; `Space` toggles Pause). |
| [`scripts/verify-controls.mjs`](scripts/verify-controls.mjs) | Expects retired `!KR_COCKPIT` `window.__cockpitControls` and `ShiftLeft` throttle (`ArrowUp`/`ArrowDown` since Phase 2). |
| [`scripts/flight-test.mjs`](scripts/flight-test.mjs) | Fails heading capture (`38°` error) on legacy `?aircraft=c172p`; superseded by `c172s` + `scripts/flight-test/c172s-full-cockpit-flight-test.mjs`. |

*Note on screenshot side-effects:* `verify-phase-d.mjs`, `verify-phase-e.mjs`, `verify-phase-g.mjs`, and `verify-ui-layout.mjs` still call `page.screenshot({ path: 'docs/implementation/*.png' })` and expect an active dev server on `http://localhost:5173/`. Clean up or avoid committing emitted `.png`s if running them manually.

---

## 6. Recommended Regression Commands (After Code Changes)

1. **Startup Dev Server (Terminal 1):** `node node_modules/vite/bin/vite.js --port 5173 --strictPort`
2. **Core Fast Checks (Terminal 2):**
   - `node scripts/verify-ui-layout.mjs` (114 layout + interactive UI checks across 3 viewports)
   - `node scripts/verify-instructor.mjs` (14 checks: self-starts Vite via `ensureDevServer`, `KeyO` startup, banner cues)
   - `node scripts/verify-phase-e.mjs` (38 radio/geodesic nav checks)
   - `node scripts/verify-phase-g.mjs` (31 audio-node/warning checks)
   - `node scripts/verify-phase-h-checklists.mjs` (14 checklist-integrity checks)
3. **Weather Engine:** `npm run test:weather` (offline, 102 checks — run after ANY change to `src/weather/`, `telemetry.js` or `fdm.worker.js`), then `npm run test:weather:live` and `npm run test:weather:ui` when a network is available.
4. **Production Build Check:** `node node_modules/vite/bin/vite.js build`
5. **Full Cockpit Flight:** Preserve existing recording [`test-results/cockpit-flight/full-c172s-cockpit-flight.webm`](test-results/cockpit-flight/full-c172s-cockpit-flight.webm) as archival baseline; do not re-run routinely unless autopilot/flight-model physics change.
