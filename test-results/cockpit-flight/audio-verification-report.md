# Audio System Verification Report (Phase G)

> **Reconciled (`2026-12-11`):** Baseline waveform run from `2026-12-10`. Standalone `.wav` files listed below were removed after verification because Opus audio is muxed into `full-c172s-cockpit-flight.webm`. On `2026-12-11`, `audioManager.chime()` was retained while `setDuck()` was removed alongside voice TTS; developer also **manually verified** audible cockpit/engine/stall/switch sounds. See [`TESTING_AND_VERIFICATION.md`](../../TESTING_AND_VERIFICATION.md).

- **Recording & Muxing Architecture:** Playwright `recordVideo` outputs WebM VP9 video without an audio track. `scripts/flight-test/lib/wavRecorder.js` taps `AudioNode.prototype.connect(..., ctx.destination)` simultaneously into a 48 kHz 16-bit mono PCM `.wav` stream and a live `MediaRecorder` `audio/webm;codecs=opus` track, then muxes both streams (`-c copy`, `-itsoffset 42.595s`) directly into [full-c172s-cockpit-flight.webm](./full-c172s-cockpit-flight.webm) via Playwright's bundled `ffmpeg` binary (`hasAudio=true`).
- **Primary Flight WAV (deleted post-test; embedded in `.webm`):** `full-c172s-cockpit-flight.wav` (41.22 MB, 450.22 s, RMS=0.10022, peak=0.39694, nonZeroSamples=20864826/21610496)
- **Ground Verification WAV (deleted post-test):** `ground-systems-audio-check.wav` (3.81 MB, 41.64 s, RMS=0.04839)

## Per-Phase Captured Waveform RMS & Peak (Primary Flight)

| Phase | Duration (s) | Measured RMS | Peak | Non-Zero Samples | What This Proves |
|---|---:|---:|---:|---:|---|
| STAGE_A_COLD_DARK | 13.31 | 0.0082 | 0.20147 | 20133 | Silent prior to gesture & startup |
| STAGE_A_ENGINE_START | 5.8 | 0.0357 | 0.21435 | 167904 | Continuous procedural audio active |
| STAGE_B_PRE_TAXI | 22.19 | 0.07151 | 0.27669 | 1064945 | Continuous procedural audio active |
| STAGE_B_TAXI | 17.41 | 0.06801 | 0.2173 | 835578 | Continuous procedural audio active |
| STAGE_C_TAKEOFF_CLIMB | 96.94 | 0.12245 | 0.39694 | 4653026 | Continuous procedural audio active |
| STAGE_D_CRUISE | 161.45 | 0.10774 | 0.36786 | 7749591 | Continuous procedural audio active |
| STAGE_E_AVIONICS_NAV | 1.71 | 0.1089 | 0.33278 | 81920 | Continuous procedural audio active |
| STAGE_H_APPROACH_LANDING | 115.03 | 0.09052 | 0.29935 | 5521358 | Continuous procedural audio active |
| STAGE_I_SHUTDOWN | 14.34 | 0.0453 | 0.22861 | 687730 | Continuous procedural audio active |
| STAGE_I_SILENT_POST_SHUTDOWN | 2.05 | 0.00002 | 0.00008 | 82641 | Engine/wind audio decays to silence after cutoff |

## Functional Audio Checks

| Audio Feature | Verification Result | Evidence |
|---|---|---|
| Gesture-gated AudioContext unlock | PASS | `running=false` prior to first click -> unlocks on UI click |
| Engine startup, idle, takeoff & cruise RPM tracking | PASS | `engineFreq = (RPM/60)*2`; cruise WAV RMS=0.10774 vs cold RMS=0.0082 |
| Wind audio tracking airspeed | PASS | Peak `windGain=0.292` in cruise vs `0` on ground |
| Flap motor audio during surface travel | PASS | Peak `flapGain=0.218` while flaps extend/retract |
| Switch click one-shots on state transition | PASS | Real interaction bus clicks generated on master/avionics/fuel selector transitions |
| Stall warning horn | PASS | Verified on ground test: `stallGain=0.500` -> `0.000`; WAV RMS=0.04278 |
| Shutdown silence | PASS | `engineGain < 0.02` at RPM<50; post-shutdown WAV RMS=0.00002 |
| Audio Mixer UI (Mute + Category Sliders) | PASS | 5 sliders; reducing engine slider dropped WAV RMS 0.0487 -> 0.03022; Mute dropped WAV RMS to 0 |
| COM/NAV audio panel knobs & radio audio | NOT IMPLEMENTED | `radioState.js` defines `audio` state (`comSelected`, `navSelected`, `volume`) and methods, but zero UI buttons, keybindings, or Web Audio streams in `audioManager.js` connect to them |
