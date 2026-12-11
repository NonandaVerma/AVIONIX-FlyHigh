# Radio & Transponder Implementation — Phase E

Date: 2026-12-09 *(Reconciled `2026-12-11` — Phase G audio now implemented, though COM/NAV routing remains unconsumed; see [`PROJECT_STATUS.md`](../../PROJECT_STATUS.md)).*
Source: [`src/navigation/radioState.js`](../../src/navigation/radioState.js)

---

## 1. What this is, and what it is not

**It is:** real state with real limits. Correct frequency bands, correct tuning
steps, correct octal validation on the transponder, correct active/standby
behaviour, and a genuine dependency on the avionics bus.

**It is not a radio.** There is no ATC, no traffic, no VOR or ILS reception and
no transmission. Tuning 121.500 does not raise anybody. Squawking 7700 is not
seen by anyone.

That distinction is deliberate and is stated in the module header. The project
rule is that a control must change a simulation variable — these change
avionics state and the displays read it back — but claiming reception or
communication would be a lie about what exists.

No Garmin software, logic, font or artwork is reproduced. This is an original
implementation of the behaviour the standard bands and steps require.

---

## 2. COM radio — 🟢 functional

| Property | Value | Why |
| --- | --- | --- |
| Band | 118.000 – 136.975 MHz | VHF air band |
| Step | 25 kHz | US channel spacing. 8.33 kHz is European and not modelled |
| Tuning | **standby only** | The active frequency is changed by transferring, never by tuning under it — as on the real radio |
| Transfer | swap active ⇄ standby | |
| Band edges | **wrap**, never stick | What the knob does |

Default active 122.800 — the US common CTAF.

```
COM standby tunes in 25 kHz steps — 118.600 -> 118.700 MHz
COM active is NOT changed by tuning — 122.800 MHz
COM transfer swaps active and standby — active 118.700, standby 122.800
COM stays inside 118.000–136.975 when wound past the ends — 122.800 / 126.300
```

The band-limit check winds 900 clicks past each end; the frequency stays inside
the band throughout.

---

## 3. NAV radio — 🟢 state functional, ⚪ no reception

| Property | Value |
| --- | --- |
| Band | 108.00 – 117.95 MHz |
| Step | 50 kHz |
| Tuning / transfer | identical behaviour to COM |

```
NAV standby tunes in 50 kHz steps — 110.00 -> 110.10 MHz
NAV transfer swaps active and standby — active 110.10 MHz
NAV stays inside 108.00–117.95 MHz — 108.00
```

**Limitation:** tuning a NAV frequency does not receive a station. There is no
VOR or ILS model, so there is no signal, no radial, no flag and no DME. The
frequency is real state; the reception is not implemented. Navigation guidance
on the PFD comes from the GPS-style database and the aircraft's own position,
and is labelled with its source.

---

## 4. Transponder — 🟢 functional

| Property | Value |
| --- | --- |
| Code | four **octal** digits, 0–7 only |
| Modes | OFF → SBY → ON → ALT |
| Replying | only in **ON** and **ALT**, and only with the avionics bus live |
| Default | 1200 SBY — the US VFR code |

Digits 8 and 9 are rejected, as the real unit rejects them.

```
Transponder rejects non-octal digits 8 and 9
Transponder accepts a four-digit octal code — 2345
Transponder mode knob steps through its positions — ON -> ALT
Transponder replies only in ON and ALT — {"OFF":false,"SBY":false,"ON":true,"ALT":true}
```

The mode knob is mechanical and turns without the bus; whether the unit
actually *replies* is what `xpdrActive` reports, and that needs power.

**Limitation:** nothing interrogates it. "Replying" means the state says so,
not that a radar saw it.

---

## 5. Audio panel — 🟡 partial

COM and NAV source selection and a volume value, all gated on the avionics bus.

**Limitation:** Although Phase G later added procedural engine/wind/stall audio ([`audio-architecture.md`](./audio-architecture.md)), `audioManager.js` does not yet play or route COM/NAV radio audio streams or Morse idents, so toggling COM/NAV source selection changes state only. Marked YELLOW rather than GREEN for that reason.

---

## 6. Electrical dependency — 🟢 verified

Everything is gated on `T.AVIONICS_ON`, which comes from the electrical model
built in Phase 2 — the same bus the master switch feeds.

```
Avionics bus off reports the radios unpowered
Tuning is refused with the avionics bus off — 122.800 unchanged
Transponder does not reply with the bus off
```

The PFD's radio bar renders dark when the bus is off, so the state is visible
as well as enforced.

---

## 7. Controls

Keyboard, through the existing `InputManager` — no new input architecture:

| Key | Function |
| --- | --- |
| `1` / `2` | COM standby down / up |
| `3` | COM transfer |
| `4` / `5` | NAV standby down / up |
| `6` | NAV transfer |
| `7` | Transponder mode |
| `8` | Direct-To nearest airport |
| `9` | Cancel Direct-To |

**Not built:** 3D bezel knobs on the PFD and MFD for tuning. The radios are
operable and testable through the real input path, but a pilot cannot yet reach
up and turn a knob for them. Recorded as outstanding rather than claimed.

---

## 8. Status summary

| Item | Status |
| --- | --- |
| COM active/standby, tuning, transfer, limits | 🟢 |
| NAV active/standby, tuning, transfer, limits | 🟢 |
| NAV **reception** (VOR/ILS/DME) | ⚪ not implemented |
| Transponder code, octal validation, modes | 🟢 |
| Transponder **interrogation** | ⚪ no radar exists |
| Audio source selection, volume | 🟡 state only — Phase G audio does not consume COM/NAV routing yet |
| Avionics power dependency | 🟢 |
| 3D bezel knobs | ⚪ keyboard only |
| ATC | ⚪ out of scope for this phase |
