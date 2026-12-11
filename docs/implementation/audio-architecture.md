# Audio Architecture — Phase G

**Date:** 2026-12-09 *(Reconciled `2026-12-11` — updated rail placement, Instructor arrival chimes, and manual confirmation)*  
Source: [`src/audio/audioManager.js`](../../src/audio/audioManager.js),
[`src/audio/useAircraftAudio.js`](../../src/audio/useAircraftAudio.js)
> For overall system status, see [`PROJECT_STATUS.md`](../../PROJECT_STATUS.md) & [`TESTING_AND_VERIFICATION.md`](../../TESTING_AND_VERIFICATION.md).

---

## 1. Assets and licensing

**There are none.** Every sound is synthesised procedurally with the Web Audio
API — oscillators and filtered noise. No audio files are loaded, so there is
nothing to licence and nothing to attribute.

The honest consequence: **this is an approximation, not an authentic recording
of a Cessna 172S.** A synthesised four-cylinder engine sounds like a plausible
piston engine, not like a specific aeroplane. The code says so in its header
and this document says so here.

What it *is* faithful about is **state**: the engine note is computed from
actual RPM, the wind from actual airspeed, the stall horn from the same
condition that lights the annunciator. Silence means the engine is stopped.

---

## 2. Graph

```
                     ┌── engine bus ──┐
telemetry ──> update ├── environment ─┤──> master gain ──> destination
                     ├── warning ─────┤
                     └── interaction ─┘
```

One `AudioContext`. One master gain. Four category buses, each with its own
gain node and its own slider.

### Lifecycle

The expensive nodes — oscillators, the looping noise source, filters — are
created **once** at start and thereafter only have their *parameters* changed.
Telemetry arrives 20 times a second; allocating a node per update would leak
relentlessly and eventually stall the audio thread.

Only the one-shot switch clicks allocate per event. Each is a single oscillator
with an envelope that stops itself and disconnects on `onended`.

Verified: 60 one-shots plus 60 continuous updates leave the graph intact and
responsive.

### Autoplay

Browsers refuse to start an `AudioContext` without a user gesture. The manager
is constructed eagerly but stays silent until `resume()` is called from a real
`pointerdown` or `keydown`. Verified: not running before interaction, running
after a real click.

### Thread safety

Nothing here touches the JSBSim worker. It reads the telemetry snapshot the
render thread already holds, so the flight model is unaffected.

---

## 3. Voices and their telemetry sources

| Voice | Source | Behaviour |
| --- | --- | --- |
| **Engine** | `T.RPM` | Two detuned sawtooths plus a square an octave up at the **four-cylinder firing frequency, rpm/60 × 2**, with a band-passed noise layer. Low-pass opens with power. Falls to silence over 0.6 s on shutdown |
| **Wind** | `T.IAS` | Band-passed noise; level and centre frequency rise with airspeed. Silent below 15 kt |
| **Stall horn** | `T.STALL_WARN`, via the warning system | 400 Hz reed tone, pulsed at 4 Hz. Silenced within 0.05 s of the condition clearing |
| **Flap motor** | `T.FLAP_POS` rate of change | Low whirr, audible **only while the surface is actually travelling** — not while the lever is clicked |
| **Switch clicks** | `T.MASTER_ON`, `T.ALTERNATOR_ON`, `T.AVIONICS_ON`, `T.MAGNETOS_POS`, `T.FUEL_SELECTOR` | One-shot on a genuine **state transition** |

### Transitions, not clicks

A switch click plays when the **system state** changes, not when the mouse goes
down. Clicking the master with a flat battery, or tuning a radio with the
avionics bus off, changes nothing — and so makes no sound. The audio reports
what happened, like everything else in this cockpit.

### Smoothing

Every parameter change is a **ramp**, not an assignment. Setting an `AudioParam`
directly produces a click; over a telemetry stream it produces continuous
crackle. The ramp is the difference between an engine and a buzzer.

---

## 4. Verified against real node parameters

The tests read `audio.probe()` — actual gain values and oscillator frequencies
from the live graph. A manager that merely logged "playing engine sound" fails
every one of them.

```
Engine voice audible at idle — gain 0.292 at 843 RPM
Engine voice gets louder with RPM — 0.292 -> 0.552
Engine FREQUENCY tracks RPM, not throttle — 28.1 Hz @843 RPM -> 70.7 Hz @2122 RPM
Engine frequency is the four-cylinder firing rate — 70.7 Hz vs expected 70.7 Hz
Stall horn sounds while active — gain 0.500 ; stops when clear — 0.000
Wind rises with airspeed — 0.000 at 0 kt -> 0.340 at 100 kt
Flap motor only while moving — moving 0.220, stopped 0.000
Engine audio stops after shutdown — 0.609 -> 0.000
Category volume affects only its own bus — engine 0.20, warning 0.90
Master mute silences the output — 0.000 ; unmute restores — 0.700
```

The engine-frequency check is the strongest of these: it confirms the note is
derived from **RPM**, not throttle position, by comparing against the computed
firing rate.

### A test fault found and fixed

The first run failed four audio checks. The cause was not the audio: the test
injected values while the live 20 Hz telemetry loop overwrote them 50 ms later,
so the checks measured the **contention**, not the sound.

Fixed with a documented test seam — `setExternalDrive(true)` suspends the
telemetry loop so a verification script can drive the voices directly and read
the real parameters back. It is never enabled by the application.

---

## 5. Controls

In the **left-hand rail** (`.left-rail`, inside `AnnunciatorPanel.jsx` per the four-zone HUD reorganisation), clear of the PFD and MFD:

- **ENABLE / SOUND ON / MUTED** — the first click doubles as the gesture the
  browser requires
- **mix** expands sliders for master, engine, environment, warning and
  interaction

Each slider drives its own bus gain, verified to affect only that category. On `2026-12-11`, `InstructorPanel.jsx` was wired to trigger `audio.chime()` for milestone cues (the earlier TTS voice/auto-ducking experiment was removed). The developer has **manually verified** engine, stall-warning, and switch ON/OFF audio in browser playback (`MANUALLY VERIFIED`).

---

## 6. Limitations

1. **Procedural, not recorded.** Not authentic 172S sound (§1).
2. **No propeller or airframe buffet**, no gear or door sounds, no radio audio.
3. **No stereo or spatialisation** — everything is mono to the destination.
4. **Wind is a crude approximation** of airflow noise, not an aerodynamic model.
5. **Audio panel selections do not route audio.** The Phase E audio panel sets
   `comSelected` / `navSelected` / volume state that this subsystem does not yet
   consume, which is why it stays 🟡.
6. **Headless verification has no audio device.** The tests read node
   parameters, which proves the graph is correct and driven by telemetry; they
   do not prove anything about what a loudspeaker emits.
