# Cockpit Control Coverage Audit Report

> **Reconciled (`2026-12-11`):** Baseline from `2026-12-10` flight test. Magnetos keyboard binding (`KeyO`) was subsequently implemented and verified (`14/14` in `scripts/verify-instructor.mjs`, `2026-12-11`); `BracketLeft`/`BracketRight` collision noted here remains active as Known Issue `D1` in [`KNOWN_ISSUES_AND_TECHNICAL_DEBT.md`](../../KNOWN_ISSUES_AND_TECHNICAL_DEBT.md).

| Control | Interaction | Expected Response | Actual Measured Response | Result |
|---|---|---|---|---|
| Elevator | Keyboard (KeyW / KeyS) | Pitch & elevatorPos respond | Verified pre-taxi & full closed-loop takeoff/climb/flare (touchdown -164 fpm) | **PASS** |
| Aileron | Keyboard (KeyA / KeyD) | Roll & aileronPos respond | Verified pre-taxi & closed-loop turns up to 15.1 deg bank | **PASS** |
| Rudder | Keyboard (KeyQ / KeyE) | Yaw & rudderPos respond | Verified pre-taxi & runway centerline tracking (-5.6 m XTE) | **PASS** |
| Throttle | Keyboard (ArrowUp / ArrowDown) | Throttle & engine RPM track | Cracked start, ~1800 RPM run-up, full takeoff power, cruise & idle cutoff | **PASS** |
| Mixture | Keyboard (Shift+ArrowUp / ArrowDown) | Mixture adjusts & cuts off fuel | Set 1.0 rich for start/takeoff, pulled <= 0.02 at shutdown -> RPM < 50 | **PASS** |
| Elevator trim | Keyboard (KeyR / KeyF) | Trim shifts & stabilizes pitch | Tested R/F ground check + closed-loop cruise/approach trim | **PASS** |
| Flaps | Keyboard (KeyG) + ControlStrip | Steps 0/10/20/30 deg + flap motor audio | Full cycle verified (flapGain=0.218), 10 deg takeoff, 30 deg approach, 0 deg after landing | **PASS** |
| Toe brakes | Keyboard (KeyB) | Decelerates roll on runway | Taxi brake check verified=true; landing stop in 170 m | **PASS** |
| Parking brake | 3D cockpit handle click + KeyP | Holds aircraft & toggles checklist state | Released & re-set via 3D click (1169,928); KeyP verified live checklist revert | **PASS** |
| Battery master | 3D cockpit rocker click + KeyM | Energizes 24V bus & gates warnings | 3D click powered 24V bus; KeyM darkens powered annunciators | **PASS** |
| Starter / Ignition | 3D key click + ControlStrip START | Cranks & starts IO-360 engine | Started to 1042 RPM, oil 39.9 psi | **PASS** |
| Fuel selector | Keyboard (KeyN) | Cycles BOTH->L->R->OFF->BOTH; OFF triggers FUEL_OFF | Verified 4-step cycle & FUEL_OFF warning latch/clear | **PASS** |
| Avionics master | Keyboard (KeyV) | Powers/blanks G1000 radios & nav | Verified PFD/MFD activation on start and power-down at shutdown | **PASS** |
| COM1 / NAV1 radios | Keyboard (Digit1-6) | Tunes standby & swaps active/stby when powered | Verified live frequency change & swap in cruise | **PASS** |
| PFD bugs (HDG/ALT) | Keyboard (Comma/Period, Minus/Equal) | Updates heading & altitude bugs on PFD | Verified live bug increments in cruise | **PASS** |
| Barometric setting | Keyboard (Semicolon/Quote) | Alters baroInHg & indicated altitude | Verified indicated altitude responded > 5 ft on 2x Quote | **PASS** |
| Flight director | Keyboard (KeyK) | Toggles FD command bars | Toggled ON/OFF cleanly in Stage E cruise | **PASS** |
| Direct-To Nearest | Keyboard (Digit8 / Digit9) | Engages & cancels Direct-To KHAF | Engaged Direct-To KHAF in cruise and canceled cleanly | **PASS** |
| Checklist panel | UI click open/select/ack/why/restart | Live state verification without fake ack | All UI interactions & automatic refusal verified | **PASS** |
| Engine START button (HUD) | Mouse click on ControlStrip START | Cranks and starts engine | Engine running at 844 RPM | **PASS** |
| Magnetos | Selector / set magnetos 3->2->3 (at run-up) | Ignition drop on single mag | 1372 -> 1331 RPM (drop 42 RPM) | **PASS** |
| Alternator | Switch OFF -> ON at >1100 RPM | Bus drops / restores 28V & toggles ALTERNATOR_FAIL | withAltOff=VOLTS_LOW,ALTERNATOR_FAIL, restored=28.0V (-0.15A) | **PASS** |
| Audio Panel (UI) | Sound toggle + mix sliders | Unlocks AudioContext, sets category gains & master mute | 5 sliders; mutedGain=0.000, unmutedGain=0.70 | **PASS** |
| Flaps (ControlStrip) | Click 20° / 0° buttons | Flap commands 0.67 then 0 | flap=0.67 -> 0 | **PASS** |
| Throttle & Mixture Sliders (HUD) | Adjust range inputs in ControlStrip | Updates commanded throttle & mixture | thr=0.55, mix=0.75 | **PASS** |
| Axis Track Drag (HUD) | Pointer drag on ControlStrip elevator track | Commands live surface deflection while held | dragElevator=0.70 | **PASS** |
| Transponder | XPDR mode (Digit7) & octal code validation | Modes cycle & octal 0-7 validated, power-gated | Digit7 live + invalid '8'/'9'/'8999' rejected; valid '4321' accepted | **PASS** |
| MFD Range ([ / ]) | Keypress BracketRight / BracketLeft | Cycles mapRangeNm steps | 2.5 -> 5 -> 2.5 nm (NOTE: collides with CameraRig.jsx cockpit look left/right!) | **PASS** |
| Engine SHUT DOWN button (HUD) | Mouse click on ControlStrip SHUT DOWN | Cuts mixture & stops engine | Spun down to 0 RPM | **PASS** |
| Exterior & Cabin Lights | Beacon / Nav / Landing / Strobe | Toggle aircraft lighting | Marked NOT SIMULATED in definitions.js & electricalFuel.js | **NOT IMPLEMENTED** |
| COM/NAV Audio Panel | Audio mixer knobs / speaker switch | Select/mute radio audio channels | No COM/NAV audio knobs or audio stream exist | **NOT IMPLEMENTED** |
| Pitot Heat / Circuit Breakers | Panel switches / breakers | Anti-ice & electrical trip control | Explicitly unimplemented per electricalFuel.js & warnings.js | **NOT IMPLEMENTED** |
