# Full End-to-End C172S Cockpit Flight Test Report

> **Baseline Note (`2026-12-11`):** Historical full-flight baseline captured `2026-12-10` prior to adding `KeyO` keyboard magnetos and the banner-only `InstructorPanel`. Standalone `.wav` files were later removed by user request (all flight audio remains embedded in `full-c172s-cockpit-flight.webm`). See [`TESTING_AND_VERIFICATION.md`](../../TESTING_AND_VERIFICATION.md) for current runs.

- **Generated:** 2026-12-10T09:44:04.041Z
- **Aircraft:** Cessna 172S Nav III (`c172s`)
- **Airport / Runway:** KHAF — RWY 12/30 (137°T)
- **Camera Mode:** Strictly locked `cockpit` view throughout entire recording (HUD side rails open so Audio, Annunciators, Checklists, and Controls remain observable; redundant 2D 6-pack hidden)
- **Continuous Video (with embedded Opus audio):** [full-c172s-cockpit-flight.webm](./full-c172s-cockpit-flight.webm) (276.79 MB, 493.6s, 1920x1080, hasVideo=true, hasAudio=true, audioOffset=42.595s, playable=true)
- **Lossless PCM Audio Capture (deleted post-test; audio preserved inside `.webm`):** `full-c172s-cockpit-flight.wav` (41.22 MB, 450.22s, 48000 Hz 16-bit PCM, RMS=0.10022)
- **Overall Flight Run Status:** PASS
- **Ground Companion Audit Status:** PASS (16/16 checks passed)

## Key Measured Flight Telemetry

| Metric | Observed Result |
|---|---|
| Battery Master / Bus | 24 V |
| Engine Idle / Start | 1042 RPM, 39.9 psi oil, -0.16 A bus |
| Taxi & Toe-Brake Test | 44 m along RWY 12, max 8.7 kt, toe brake verified=true |
| Takeoff Roll & Liftoff | 480 m ground roll, liftoff **66.9 kt** at 91.1 ft MSL |
| Climb & Cruise Peak | Max altitude **856 ft MSL**, max IAS **91.8 kt** |
| Local Track Around KHAF | **14.89 km** flown (planned 14.1 km), 4/4 waypoints |
| Manoeuvring Bounds | Max bank **15.1°**, max |VS| 866 fpm, stalls=0 |
| Approach & Touchdown | Touchdown **61.3 kt**, VS **-164 fpm**, centerline error **-5.6 m**, bank -1.06° |
| Landing Rollout | **170 m** braking stop |
| Shutdown Final State | RPM=0, mixture=0, parkingBrake=1, avionicsOn=false, master=0 |
| Performance | Avg median FPS=16.1, worst worker step=8.8 ms, pageErrors=0, consoleErrors=0, failedRequests=0 |

## Waypoint Progression

| Waypoint | Sim Time (s) | Altitude (ft MSL) | Airspeed (kt) |
|---|---:|---:|---:|
| WP1-UPWIND | 152.2 | 281 | 77.4 |
| WP2-CROSSWIND | 203.8 | 845 | 87.7 |
| WP3-OUTBOUND-NW | 326.5 | 772 | 90.3 |
| WP4-FINAL-FIX | 362.7 | 629 | 76.8 |

## Main Flight Verification Checks

| Check | Status | Evidence |
|---|---|---|
| Stage A: Cold-and-dark start in cockpit mode; audio suspended until user gesture | PASS | cam=cockpit, RPM=0, master=0, audioBefore=false |
| Stage F/A: AudioContext unlocks cleanly on real UI click | PASS | running=true, muted=false |
| Stage H/A: Automatic checklist items fail while cold & have no manual ack button | PASS | progress=3/7 3 not set2 not simulated |
| Stage A: 3D Master switch powers 24V bus | PASS | busVolts=24V |
| Stage A/G: Fuel selector cycles & FUEL_OFF warning latches/clears with real valve state | PASS | seq=[1->2->0->3], warnAtOff=true |
| Stage H/A: BEFORE_START checklist items pass strictly from real aircraft state | PASS | progress=6/7 1 not set2 not simulated, throttle=0.22, mixture=1.00, busVolts=24V |
| Stage A/F: Engine starts, oil pressure rises, alternator charges, audio engine voice active | PASS | RPM=1042, oil=39.9psi, amps=-0.16A, engGain=0.332, startChecklist=7/7 COMPLETE |
| Stage B: Primary flight controls move JSBSim surfaces free and correct | PASS |  |
| Stage B: Elevator trim R/F adjusts and returns to neutral | PASS |  |
| Stage B/F: Flaps cycle full 0->10->20->30->0 deg and drive flap motor audio | PASS | detents=[0.33, 0.67, 1, 0], peakFlapAudioGain=0.218 |
| Stage B/E: Baro adjustment modifies indicated altitude dynamically | PASS |  |
| Stage B/H: Run-up at ~1800 RPM verifies RUNUP_RPM & green engine indications | PASS | RPM=1845, cht=55.4C, warnings=none, checklist=8/9 1 not simulated |
| Stage B: Parking brake released via 3D cockpit handle | PASS |  |
| Stage E: COM1, NAV1, XPDR, PFD bugs/FD, and Direct-To KHAF respond live in flight | PASS | COM=118.65, NAV=110.05, XPDR=ON, HDG=323, ALT=900, DCT=KHAF |
| Stage H: Completed full circuit, touched down, rolled out and braked to stop | PASS | phase=STOPPED, tdVS=-164fpm, tdXte=-5.6m, rollout=170m |
| Stage H: AFTER_LANDING checklist verifies flaps UP and on-ground | PASS | AFTER_LANDING=2/2 COMPLETE |
| Stage I: Parking brake set via 3D handle | PASS |  |
| Stage I/F: Engine stopped (RPM<50), engine audio stopped, avionics & master OFF | PASS | RPM=0, engGain=0.000, master=0, SHUTDOWN=6/7 1 not set |
| Stage C/D: Flown track >= 9.5 km, 4/4 waypoints reached, bounded bank, zero stalls | PASS | wp=4/4, dist=14.89km, maxBank=15.1deg |
| Stage F: Wind audio tracked cruise airspeed smoothly | PASS | peakCruiseWindGain=0.292 |
| Recording & Stability: Cockpit camera locked 100%, active terrain tiles, zero JS/req errors | PASS | camLocked=true, terrainSamples=129, pageErr=0, consoleErr=0, netErr=0 |
| Stage F: Browser Web Audio captured to lossless WAV with genuine non-silent flight audio | PASS | WAV=41.22MB, dur=450.22s, rms=0.10022, cruiseRMS=0.10774, postStopRMS=0.00002 |
| Continuous cockpit-only WebM recording saved with embedded Opus audio and playable | PASS | size=276.79MB, dur=493.6s, 1920x1080, hasVideo=true, hasAudio=true, audioOffset=42.595s |

## Captured Screenshots *(deleted post-test; all stages remain visible inside `full-c172s-cockpit-flight.webm`)*

- **Stage A Cold & Dark Cockpit:** `screenshots/01-cold-dark.png` (removed on 2026-12-10 cleanup)
- **Stage A Engine Started & G1000 Live:** `screenshots/02-engine-start.png` (removed on 2026-12-10 cleanup)
- **Stage B Taxi & Brake Test:** `screenshots/03-taxi.png` (removed on 2026-12-10 cleanup)
- **Stage D/E Cruise & Direct-To KHAF:** `screenshots/05-cruise-avionics.png` (removed on 2026-12-10 cleanup)
- **Stage H Final Approach KHAF RWY 12:** `screenshots/06-approach.png` (removed on 2026-12-10 cleanup)
- **Stage H Landing & Rollout:** `screenshots/07-landing-rollout.png` (removed on 2026-12-10 cleanup)
- **Stage I Final Shutdown State:** `screenshots/08-shutdown.png` (removed on 2026-12-10 cleanup)

## Honest Limitations & Scope Notes

- **COM/NAV Radio & ATC:** COM1/NAV1 standby tuning, frequency transfer, power gating, and XPDR mode/octal validation operate locally in state (`radioState.js`), but no RF propagation, VOR/ILS signal reception, audio squelch/COM mixer knobs, or ATC service exists.
- **Direct-To Navigation (`navigationState.js`):** Direct-To KHAF computes genuine geodesic bearing/distance on the MFD/PFD, with no IFR airways/SID/STAR procedures.
- **MFD Range Key Collision:** `BracketLeft` / `BracketRight` zooms MFD map range in `InputManager.js`, while `CameraRig.jsx:100-101` binds the same keys to cockpit left/right head glance.
- **Shutdown Magneto Key Note:** At shutdown, Mixture `IDLE CUTOFF`, `Avionics OFF`, and `Master OFF` ran cleanly via real controls, while 3D `MAGS_OFF` remained unclicked because `GRABS.ignition` (`810, 1012`) triggers `runStartSequence()` rather than stepping magnetos to `OFF`.
