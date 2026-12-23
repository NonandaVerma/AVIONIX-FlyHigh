# Virtual Hardware Emulation & MQTT Integration (`Velxio` → `Mosquitto` → `src/controls/`)

> **Created:** `2026-12-21` · **Updated:** `2026-12-23`  
> **Scope:** Parallel **Stream 3** R&D track — virtual microcontroller flight controller in **Velxio** connected over **MQTT** to the Cessna 172S Flight Simulator PoC.  
> **Commands & Sketches Sheet:** [`mqtt-velxio-commands-runbook.md`](mqtt-velxio-commands-runbook.md) · **Velxio Project Backups:** [`Velxio/`](../../Velxio/)  
> **Status:** **Phases 0–7 IMPLEMENTED** (`43/43` hardware unit tests passing on `2026-12-23`, Tier-3 16-control ESP32 `v2` circuit + mapper + heading-bug rotary encoder + starter watchdog verified) · **Pending Pilot Verification:** Live Mosquitto-to-browser Tier-3 flight test (`HardwarePanel.jsx` currently displays Tier-1/2 rows only; credential rotation open).

---

## 1. Purpose & Parallel Workstream Context

To evaluate external flight-control hardware behaviour without purchasing physical USB yokes or throttles first, this workstream builds a **virtual hardware controller** in **Velxio** (mentor-hosted on the local network at `http://192.168.2.48/editor`) and connects its live control readings into the Flight Simulator PoC.

| Workstream | Focus | Current State |
|---|---|---|
| **Stream 1 — Core Flight Simulator** | JSBSim `c172s` WASM worker, 3D cockpit, instruments, `5` airports (`KHAF`, `KSQL`, `KPAO`, `EGHI`, `OMDB`), global weather | Active production PoC (collapsible HUD panels added) |
| **Stream 2 — Physical Hardware R&D** | Browser Gamepad API (`navigator.getGamepads()`) for future USB yokes/throttles/pedals | Researched only (`NOT IMPLEMENTED` in `src/controls/`) |
| **Stream 3 — Virtual Hardware (This Doc)** | Velxio ESP32 `v2` circuit (`16` controls) + Mosquitto MQTT broker + `mqtt.js` WebSocket adapter into `src/controls/` | **Phases 0–7 implemented (`2026-12-23`)**; live Tier-3 broker-to-browser flight & `HardwarePanel.jsx` Tier-3 rows next |

**Non-negotiable architectural rule:** Existing keyboard (`W/S/A/D/Q/E/↑/↓/B`), mouse HUD, and 3D cockpit interactions must keep working unchanged. JSBSim remains the single authoritative flight dynamics model, and the cockpit animates from JSBSim **telemetry**, not raw hardware inputs.

---

## 2. End-to-End Architecture, Ports & Protocols

```text
┌─────────────────────────────────────────────────────────────┐
│ Velxio Server (192.168.2.48/editor)                         │
│  ESP32 DevKit V1 (IP: 192.168.4.15) — v2 Full C172 Panel    │
│   - ADC1 Pots (6): 32 Roll, 33 Pitch, 34 Throt, 35 Rudder,  │
│                    36/VP Mixture, 39/VN Elevator Trim       │
│   - Pushbuttons (5): D4 Brake, D18 Flaps, D19 Magnetos,     │
│                      D21 Starter, D22 Fuel Selector         │
│   - Slide Switches (3): D23 Park Brake, D27 Master, D13 Avx │
│   - KY-040 Encoder: D14 CLK (IRQ), D25 DT, D26 SW           │
│   - Status LED: D16 + 220 Ω resistor → GND                  │
└────────────────────────┬────────────────────────────────────┘
                         │  WiFi.h ("Velxio-GUEST") + PubSubClient (v2.8)
                         │  512B buffer · delay(35) (~28 Hz) · LAN TCP :1883
                         ▼
┌─────────────────────────────────────────────────────────────┐
│ Eclipse Mosquitto Broker (v2.1.4 — Running)                 │
│  Windows Service (LocalSystem) on PC (192.168.2.214)        │
│  - listener 1883 192.168.2.214  (ESP32 TCP)                 │
│  - listener 9001 127.0.0.1      (Local WebSocket)           │
│  - listener_allow_anonymous false                           │
│  - global_plugin auth + topic ACL (.dll)                    │
└────────────────────────┬────────────────────────────────────┘
                         │  MQTT over WebSocket : ws://127.0.0.1:9001
                         ▼
┌─────────────────────────────────────────────────────────────┐
│ Browser Flight Simulator PoC (Implemented)                  │
│  HardwareSetupCard (Selection) / HardwarePanel (HUD)        │
│    └─> src/controls/mqttAdapter.js (mqtt@^5.18.0)           │
│    └─> src/controls/hardwareMapper.js (safety/arming/ticks) │
│    └─> axisOwnership.js + aircraftControls.js + avionics    │
│         ├─> simulation.setControls (JSBSim 120 Hz)          │
│         ├─> avionics.adjustHeadingBug / syncHeadingBug      │
│         └─> useSimStore (mirrored HUD & gauges)             │
└─────────────────────────────────────────────────────────────┘
```

### Why Two Listeners (`1883` and `9001`) Are Required

1. **Port `1883` bound to the workstation LAN IP (`192.168.2.214`) — MQTT over TCP:** Used by embedded MQTT libraries (`PubSubClient`) on the ESP32 inside Velxio (`192.168.2.48`) over the office LAN. Binding to the specific Ethernet IP avoids exposing the broker on unrelated virtual adapters (e.g. Hyper-V).
2. **Port `9001` bound to `127.0.0.1` — MQTT over WebSockets:** Web browsers (`Chrome` / `Edge`) cannot open raw TCP sockets from JavaScript, so the browser simulator subscribes over WebSockets (`ws://127.0.0.1:9001`). Binding `9001` to `127.0.0.1` keeps WebSocket access local to the workstation.

---

## 3. Why We Migrated From Arduino Uno to ESP32

| Aspect | Stage 1: Arduino Uno (Archived) | Stage 2: ESP32 DevKit V1 (Active) |
|---|---|---|
| **Velxio Runtime** | `avr8js` inside browser JS | Backend **QEMU** with SLIRP NAT virtual Wi-Fi |
| **Analog Resolution** | 10-bit (`0–1023`), midpoint `~512` | 12-bit (`0–4095`), midpoint `~2048` |
| **Logic Voltage** | `5 V` | `3.3 V` (`3V3`) |
| **Serial Baud Rate** | `9600` | `115200` |
| **Network Capability** | None natively; `Serial.print()` stays trapped inside Velxio's UI tab unless Velxio server code is modified | Built-in virtual Wi-Fi (`WiFi.h`) + outbound TCP (`PubSubClient`) reaches Mosquitto on the LAN with **zero** changes to `192.168.2.48` |

---

## 4. Hardware Circuit, Pin Mapping & Engineering Rationale

### Stage 1 Archive — Arduino Uno Prototype (`VERIFIED 2026-12-18`)
- Power: `5V` / `GND` breadboard rails.
- Pins: Roll → `A0`, Pitch → `A1`, Throttle → `A2` (`0–1023`), Brake button → Digital Pin `2` (`INPUT_PULLUP`).
- Key finding: Velxio potentiometers initialize at `0`, so Roll and Pitch must be centered (`~512`) before flight testing.

### Stage 2 Active — ESP32 DevKit V1 (Full 16-Control Tier-3 C172S Panel, `VERIFIED ON SERIAL 2026-12-23`)

Saved Velxio project snapshots in [`Velxio/`](../../Velxio/):
- `Velxio/asp32-mqttConnect.vlx` — 4-control baseline (`roll`, `pitch`, `throttle`, `brake`)
- `Velxio/esp32-roll-pitch-throttle-brake-rudder-trim-flap-v1.vlx` — 8-control Tier-2 expansion (`+ rudder`, `mixture`, `elevatorTrim`, `flapsButton`)
- `Velxio/esp32-full-cessna-controls-v2.vlx` — **Current 16-control Tier-3 full cockpit panel** (`+ parkingBrake`, `masterSwitch`, `avionicsSwitch`, `magnetosButton`, `starterButton`, `fuelSelectorButton`, `encoderPosition`, `encoderButton` + status LED)

> *(Repository hygiene note: `.vlx` files saved directly from Velxio contain local test broker credentials in plaintext inside `sketch.ino`; rotate Mosquitto passwords and scrub/placeholder credentials before pushing to any shared/public remote.)*

| Flight Control | Tier | Component | Pin / Wire Mapping | Signal, Range & Simulator Behaviour |
|---|---|---|---|---|
| **Power Rails** | Base | Breadboard | `ESP32 3V3` → `+` rail · `ESP32 GND` → `-` rail | `3.3 V` reference |
| **Roll** | 1 | Potentiometer 1 | `VCC` → `3V3` · `GND` → `GND` · `SIG` → **`GPIO 32` (`D32`)** | `ADC1_CH4`, `0..4095` → `-1.0..+1.0` (`aileron`, armed near `0`) |
| **Pitch** | 1 | Potentiometer 2 | `VCC` → `3V3` · `GND` → `GND` · `SIG` → **`GPIO 33` (`D33`)** | `ADC1_CH5`, `0..4095` → `-1.0..+1.0` (`elevator`, armed near `0`) |
| **Throttle** | 1 | Potentiometer 3 | `VCC` → `3V3` · `GND` → `GND` · `SIG` → **`GPIO 34` (`D34`)** | `ADC1_CH6` (input-only), `0..4095` → `0.0..1.0` (baseline + `>0.015` move) |
| **Brake** | 1 | Pushbutton 1 | Diagonal pins (`1.r`/`2.l`) → **`GPIO 4` (`D4`)** & **`GND`** | `INPUT_PULLUP` (`LOW` → `1`, `HIGH` → `0`), armed on `0` |
| **Rudder** | 2 | Potentiometer 4 | `VCC` → `3V3` · `GND` → `GND` · `SIG` → **`GPIO 35` (`D35`)** | `ADC1_CH7` (input-only), `0..4095` → `-1.0..+1.0` (`rudder` axis ownership) |
| **Mixture** | 2 | Potentiometer 5 | `VCC` → `3V3` · `GND` → `GND` · `SIG` → **`GPIO 36` (`VP`)** | `ADC1_CH0` (input-only), `0..4095` → `0.0..1.0` (baseline + move) |
| **Elevator Trim** | 2 | Potentiometer 6 | `VCC` → `3V3` · `GND` → `GND` · `SIG` → **`GPIO 39` (`VN`)** | `ADC1_CH3` (input-only), `0..4095` → `-1.0..+1.0` (baseline + move) |
| **Flaps** | 2 | Pushbutton 2 | Diagonal pins (`1.r`/`2.l`) → **`GPIO 18` (`D18`)** & **`GND`** | `INPUT_PULLUP`, rising edge (`0→1`) cycles `0°→10°→20°→30°→0°` |
| **Magnetos** | 3 | Pushbutton 3 | Diagonal pins → **`GPIO 19` (`D19`)** & **`GND`** | `INPUT_PULLUP`, rising edge cycles `OFF → R → L → BOTH` (`cycleMagnetos()`) |
| **Starter** | 3 | Pushbutton 4 | Diagonal pins → **`GPIO 21` (`D21`)** & **`GND`** | `INPUT_PULLUP`, **level** (`1` cranks while held, `0` stops + watchdog clear) |
| **Fuel Selector** | 3 | Pushbutton 5 | Diagonal pins → **`GPIO 22` (`D22`)** & **`GND`** | `INPUT_PULLUP`, rising edge cycles `fuelSelector` (`4` states) |
| **Parking Brake** | 3 | Slide Switch 1 | `pin 2` (center) → **`GPIO 23` (`D23`)** · `pin 1` → **`GND`** | `INPUT_PULLUP`, **level** mirrored to `parkingBrake` (`0`/`1`) |
| **Battery Master** | 3 | Slide Switch 2 | `pin 2` (center) → **`GPIO 27` (`D27`)** · `pin 1` → **`GND`** | `INPUT_PULLUP`, **level** mirrored to `master` (`0`/`1`) *(keep `rotation: 0`)* |
| **Avionics Master** | 3 | Slide Switch 3 | `pin 2` (center) → **`GPIO 13` (`D13`)** · `pin 1` → **`GND`** | `INPUT_PULLUP`, **level** mirrored to `avionics` (`0`/`1`) *(keep `rotation: 0`)* |
| **Heading Bug Knob** | 3 | `KY-040` Rotary | `CLK` → **`GPIO 14`** · `DT` → **`GPIO 25`** · `SW` → **`GPIO 26`** · `VCC` → `3V3` · `GND` → `GND` | `attachInterrupt` on `CLK` (`±5°`/detent `adjustHeadingBug`), `SW` push (`syncHeadingBug`) |
| **Status LED** | 3 | Red LED + `220 Ω` | **`GPIO 16` (`D16`)** → `220 Ω` resistor → LED → `GND` | Digital `OUTPUT` MQTT connection/publish indicator |

### Key Pin, Wiring & Signal Decisions (Why It Is Built This Way)

1. **Use `3V3` instead of `5V` (`VIN`):** ESP32 GPIO/ADC inputs are `3.3 V` logic (not `5 V` tolerant); feeding potentiometers from `3V3` maps the full knob sweep (`0–3.3 V`) cleanly across `0–4095`.
2. **All 6 analog axes use `ADC1` (`GPIO 32, 33, 34, 35, 36/VP, 39/VN`) — Critical for Wi-Fi:**
   - ESP32's Wi-Fi driver (`WiFi.h`) uses **ADC2** (`GPIO 0, 2, 4, 12–15, 25–27`) internally. Whenever Wi-Fi is active, `analogRead()` on ADC2 pins conflicts/fails.
   - All 6 potentiometers sit exclusively on **ADC1 (`GPIO 32–39`)**, guaranteeing `WiFi.h` + MQTT + `analogRead()` coexist with zero conflicts. `GPIO 34, 35, 36, 39` are input-only on ESP32 (no internal pull-ups), making them ideal for potentiometer wipers. Digital inputs (`13, 14, 25, 26, 27`) are safe with `WiFi.h` because only *analog* reads conflict with ADC2.
3. **4-Pin Pushbutton Diagonal Wiring Rule (`D4, D18, D19, D21, D22`) + `INPUT_PULLUP`:**
   - Digital reads avoid boot-strapping traps (`GPIO 0`/`2`/`12` left unconnected).
   - On a 4-pin tactile pushbutton, the two top pins (`1.l`/`1.r`) are internally shorted together and the two bottom pins (`2.l`/`2.r`) are internally shorted together; pressing connects top ↔ bottom. Always wire **diagonally** (e.g., GPIO on bottom-left, `GND` on top-right). Wiring two pins on the same row permanently shorts the pin to `GND` (keeping a button stuck at `1`).
4. **Slide Switch Orientation in Velxio (`rotation: 0`):**
   - Keep slide switches unrotated (`0°` horizontal); rotating a Velxio `slide-switch` to `270°` was observed to block its slider click hitbox so the switch stays stuck in one state even when wired properly (`pin 2` → GPIO, `pin 1` → `GND`).
5. **`KY-040` Rotary Encoder Interrupts & Velxio Interaction:**
   - `CLK` (`GPIO 14`) uses hardware `attachInterrupt()` (`CHANGE`) with `DT` (`GPIO 25`) rather than polling in `loop()`, so fast knob turns are never dropped (`0 → 11 → 3` verified).
   - In Velxio's UI, the **curved left/right arrows** rotate the shaft (`CLK`/`DT` → `encoderPosition`), whereas the **center D-shaped shaft** is only the `SW` push-switch (`GPIO 26` → `encoderButton`).
6. **12-Bit Normalization Formulas (`analogReadResolution(12)`):**
   - **Bipolar axes (`roll`, `pitch`, `rudder`, `elevatorTrim`):** $\text{constrain}\left(\frac{\text{raw} - 2048}{2048.0},\ -1.0,\ +1.0\right)$ (`2048` = neutral `0.0`)
   - **Unipolar levers (`throttle`, `mixture`):** $\text{constrain}\left(\frac{\text{raw}}{4095.0},\ 0.0,\ 1.0\right)$
7. **MQTT Buffer Size (`512` B) & Publish Cadence (`35 ms` / `~28 Hz`):**
   - The `v2` sketch enables **`mqttClient.setBufferSize(512);`** in `setup()` (because the 16-field JSON payload + topic + headers exceeds `PubSubClient`'s 256-byte default and would otherwise fail silently) and uses **`delay(35)` (`~28 Hz`)** for smooth 120 Hz JSBSim control response while throttling Serial debug prints to `~4 Hz` (`millis() - lastSerialMs >= 250`).

---

## 5. MQTT Broker (`Eclipse Mosquitto 2.1.4`), Security & Troubleshooting

### Architecture Roles & Tooling

- **MQTT** is the publish/subscribe messaging **protocol**; **Eclipse Mosquitto** is the **broker software** implementing it on Windows (`C:\Program Files\Mosquitto\`, running as the `LocalSystem` service configured via `MOSQUITTO_DIR`).
- **Publisher (`PubSubClient v2.8` on ESP32):** Sends JSON payloads over TCP (`1883`) to `flight-simulator/controls/state`.
- **Subscriber (`mqtt@^5.18.0` in Browser, implemented):** Connects opt-in over WebSockets (`ws://127.0.0.1:9001`) to receive control updates.
- **Networking Discovery (`velxiogw` Not Needed on LAN):** Public cloud `velxio.dev` requires the `velxiogw` local gateway (`ws://127.0.0.1:9013`) to reach a local PC, and our mentor-hosted `192.168.2.48/editor` lacks that pairing UI anyway. However, because `192.168.2.48` sits on the **same `192.168.2.x/24` office LAN** as the Mosquitto workstation (`192.168.2.214`), QEMU's SLIRP NAT routes ESP32 outbound TCP (`192.168.4.15` → `192.168.2.214:1883`) **directly over the LAN**.

### Mosquitto `2.1.4` `.dll` Plugins & Least-Privilege Security Model

| Component | Purpose | Layer |
|---|---|---|
| `mosquitto_passwd.exe` | Generates cryptographic password hashes in `C:\ProgramData\Mosquitto\passwords.txt` | Credential Management |
| `mosquitto_password_file.dll` | **Authentication ("Who are you?")** — replaces deprecated `password_file` directive in 2.1.x | Auth Plugin |
| `mosquitto_acl_file.dll` | **Authorization / ACL ("What topics can you access?")** — replaces deprecated `acl_file` directive | ACL Plugin |

| Client Account | Role | Topic Permission (`C:\ProgramData\Mosquitto\aclfile.txt`) |
|---|---|---|
| `flight_simulator_esp32` | ESP32 Publisher | `topic write flight-simulator/controls/#` (publish only) |
| `flight_simulator_browser` | Browser Simulator Subscriber | `topic read flight-simulator/controls/#` (subscribe only; read-only mitigates browser DevTools credential exposure) |

**Active `mosquitto.conf` block (`C:\Program Files\Mosquitto\mosquitto.conf`, original backed up to `.backup`):**
```conf
global_plugin C:\Program Files\Mosquitto\mosquitto_password_file.dll
plugin_opt_password_file C:\ProgramData\Mosquitto\passwords.txt

global_plugin C:\Program Files\Mosquitto\mosquitto_acl_file.dll
plugin_opt_acl_file C:\ProgramData\Mosquitto\aclfile.txt

listener 1883 192.168.2.214
listener_allow_anonymous false

listener 9001 127.0.0.1
protocol websockets
listener_allow_anonymous false
```

**Expected JSON Payload (`flight-simulator/controls/state`):**
```json
{
  "roll": 0.0,
  "pitch": 0.0,
  "throttle": 0.0,
  "brake": 0,
  "rudder": 0.0,
  "mixture": 1.0,
  "elevatorTrim": 0.0,
  "flapsButton": 0,
  "parkingBrake": 1,
  "masterSwitch": 1,
  "avionicsSwitch": 1,
  "magnetosButton": 0,
  "starterButton": 0,
  "fuelSelectorButton": 0,
  "encoderPosition": 0,
  "encoderButton": 0
}
```
*(Required fields: `roll`, `pitch`, `throttle`, `brake`. All Tier-2 fields [`rudder`, `mixture`, `elevatorTrim`, `flapsButton`] and Tier-3 fields [`parkingBrake`, `masterSwitch`, `avionicsSwitch`, `magnetosButton`, `starterButton`, `fuelSelectorButton`, `encoderPosition`, `encoderButton`] are strictly optional — `parseControlSample()` leaves them `undefined` when omitted so older 4-control and 8-control sketches continue working unchanged.)*

**Remaining Security Hygiene:**
1. Rotate local test credentials using `mosquitto_passwd.exe` (`passwords.txt`) and scrub/placeholder plaintext passwords in all `Velxio/*.vlx` files before pushing to git — `FLIGHT_SIMULATOR_MASTER_AUDIT.md` (`R1`) flagged that the test password is present in tracked `.vlx` files.
2. Ensure Windows Defender Firewall limits inbound TCP `1883` strictly to the `Private` LAN profile (`RemoteAddress 192.168.2.48`), removing any broad `Public` network rule.
3. Add TLS before ever moving beyond a trusted development LAN.

---

### Generic Troubleshooting Reference ("If Stuck Like X → Run Y")

*(Full step-by-step setup & daily commands are in [`mqtt-velxio-commands-runbook.md`](mqtt-velxio-commands-runbook.md).)*

| Symptom / Failure | Cause | Command / Fix | Expected Result |
|---|---|---|---|
| `Restart-Service mosquitto` stays **`Stopped`** with `ExitCode: 0`, while manual `mosquitto.exe -c ... -v` works | `mosquitto_passwd.exe` creates `passwords.txt` readable only by the creator account; the `LocalSystem` Windows service cannot read it | `icacls "C:\ProgramData\Mosquitto\passwords.txt" /grant "SYSTEM:(R)"` then `Start-Service mosquitto` | `Get-Service mosquitto` reports **`Running`** |
| `.\mosquitto_sub.exe` fails from `C:\WINDOWS\system32` with **`not recognized`** | You are in the wrong working directory | Run `cd "C:\Program Files\Mosquitto"` first, then `.\mosquitto_sub.exe ...` | Connects and prints live messages |
| `mosquitto_sub -h 127.0.0.1 -p 1883` says **`target machine actively refused it`** | Port `1883` is bound strictly to the LAN IP (`192.168.2.214`), not `127.0.0.1` (`127.0.0.1` only listens on `9001`) | Pass `-h 192.168.2.214 -p 1883` and confirm listening sockets via `Get-NetTCPConnection -State Listen \| Where-Object { $_.LocalPort -in 1883, 9001 }` | Both `192.168.2.214:1883` and `127.0.0.1:9001` show `Listen` |
| `mosquitto_sub` fails with **`Connection Refused: not authorised`** | `listener_allow_anonymous false` is active and `mosquitto_sub` does not prompt for a password interactively | Pass `-u <username> -P "<MQTT_PASSWORD>"` | Connects silently and prints incoming messages (`-v`) |
| Multi-line PowerShell `mosquitto_passwd` throws **`Unexpected token`** | Missing trailing backtick `` ` `` at the end of a line | Keep trailing `` ` `` on every continued line or run on a single line | Prompts `Password:` / `Reenter password:` cleanly |
| Mosquitto fails to parse `aclfile.txt` | PowerShell wrote UTF-16 or UTF-8 BOM | Re-write with `Set-Content -Encoding ascii` and validate via `.\mosquitto.exe -c "C:\Program Files\Mosquitto\mosquitto.conf" --test-config` | `Configuration file is OK.` |
| `Brake` or another pushbutton reads **`1` / PRESSED continuously** | On a 4-pin pushbutton, both wires are placed on the same row (`1.l`+`1.r` or `2.l`+`2.r`), which are shorted internally | Move one wire so the two leads cross **diagonally** (`1.r` ↔ `2.l`); hardware mapper safely ignores stuck buttons until released | Reads `0` (`idle`) at rest and `1` (`PRESS`) only while held |
| Slide switch in Velxio cannot be clicked / stays stuck at `1` | Rotating a `slide-switch` (e.g. `rotation: 270`) blocks/offsets its click hitbox in Velxio's UI | Reset the switch rotation to `0°` (horizontal) while keeping `pin 2` → GPIO and `pin 1` → `GND` | Slider toggles cleanly between `0` and `1` in Serial |
| `KY-040` center shaft does not rotate the encoder | Center D-shaft is the `SW` push-button (`GPIO 26`), not the rotary dial | Click the **curved left/right arrows** at the top of the `KY-040` component to rotate `CLK`/`DT` (`encoderPosition`) | `encoderPosition` increments/decrements cleanly |
| Hardware panel says **`Axes SAFE — centre pitch <val> in Velxio`** | Both `roll` and `pitch` must be within `±0.25` of `0` **simultaneously** once before axes arm | Centre whichever axis is named (`roll` and `pitch` both near midpoint `~512`/`~2048`) | Status changes to **`Axes ARMED`** |
| Clicking Velxio's Wi-Fi icon opens **`No web server on this board`** | That button proxies HTTP port `80` to the ESP32; our MQTT sketch runs no web server (nor needs one) | Ignore port `80`; check Serial Monitor for `WiFi connected!` and `MQTT connected!` | `[PUB OK] {...}` prints in Serial Monitor |
| Refreshing `192.168.2.48/editor` loses sketch/circuit changes | Self-hosted Docker instance does not persist unsaved tab state across reloads | Export / save `.vlx` (`Ctrl+S`) before refreshing | Circuit and `sketch.ino` preserved |
| Simulator shows stale Vite HMR error (e.g. `toggle is not defined`) after UI edits | Stale Vite optimized dependency/HMR cache in `node_modules/.vite` | Stop dev server, delete `node_modules/.vite`, restart `npm run dev` | Clean load with updated HUD panels |

---

## 6. Implemented Flight Simulator Integration & UI Architecture

The browser transport, safety mapping, HUD panels, and Airport Selection integration are implemented (`mqtt@^5.18.0` in [`package.json`](../../package.json)), leaving Stream 1 (JSBSim physics, aircraft XML, core flight instruments) untouched.

### Modules Implemented (`src/controls/`, `src/app/`, `src/instruments/`)

| File | Responsibility & Key Symbols |
|---|---|
| [`src/controls/hardwareConfig.js`](../../src/controls/hardwareConfig.js) | Stores `url`, `topic`, `username`, `password`, `autoConnect: false` in `localStorage` (`'flightsim.hardware.mqtt'`) with `VITE_MQTT_*` (`.env.local`) fallback. Exports `loadHardwareConfig`, `saveHardwareConfig`, `clearHardwareConfig`, `redactConfig`. *(Zero credentials hardcoded in source; read-only browser ACL + `127.0.0.1` WS listener limit DevTools credential exposure.)* |
| [`src/controls/hardwareMapper.js`](../../src/controls/hardwareMapper.js) | Pure, broker-free safety mapper (`HARDWARE_OWNER = 'velxio-mqtt'`, `AXIS_DEADZONE = 0.04`, `THROTTLE_CHANGE_THRESHOLD = 0.015`, `LEVER_CHANGE_THRESHOLD = 0.015`, `ARMING_CENTRE_TOLERANCE = 0.25`, `HEADING_BUG_DEG_PER_DETENT = 5`, `WATCHDOG_MS = 1500`). `parseControlSample()` clamps ranges and leaves omitted Tier-2/Tier-3 fields `undefined`. `createHardwareMapper()` enforces simultaneous `roll`/`pitch` centering (naming whichever axis is off-centre in `state.notices`), release-before-arming for `brake`/`flapsButton`/`encoderButton`, rising-edge `cycleFlaps()`/`cycleMagnetos()`/`cycleFuelSelector()`/`syncHeadingBug()`, level mirroring for `parkingBrake`/`master`/`avionics`/`starter`, baseline-then-movement for `throttle`/`mixture`/`elevatorTrim`/`encoderPosition` (`adjustHeadingBug`), `axisOwnership` (`claimAxis`/`releaseAxis`) for `aileron`/`elevator`/`rudder`, and `releaseMomentary()` clearing both `brake: 0` and `starter: 0` on `tick()`/`stop()`. |
| [`src/controls/mqttAdapter.js`](../../src/controls/mqttAdapter.js) | Opt-in `mqtt` WebSocket client (`connect()`, `disconnect()`, `reconnectPeriod: 0`, `TICK_MS = 250` watchdog, `LINK_STATUS`: `DISCONNECTED`, `CONNECTING`, `CONNECTED`, `STALE`, `ERROR`). Exposes singleton `hardwareLink` and wires `cycleMagnetos`, `cycleFuelSelector`, `avionics.adjustHeadingBug`, and `avionics.syncHeadingBug` using live `T.HEADING` telemetry. |
| [`src/app/HardwareSetupCard.jsx`](../../src/app/HardwareSetupCard.jsx) | **Optional** blue-gradient pre-flight connection card above the airport grid in [`AirportSelectionScreen.jsx`](../../src/app/AirportSelectionScreen.jsx) (`rgb(220,38,38)` disconnected pill, 2-column settings grid, `Continue to Simulator` stays enabled offline). Carries active MQTT sessions straight into the cockpit. |
| [`src/app/HardwarePanel.jsx`](../../src/app/HardwarePanel.jsx) | Right-rail HUD card in [`App.jsx`](../../src/app/App.jsx) (between `CONTROLS` and `KEYBOARD`). Displays `OFFLINE`/`CONNECTING`/`LIVE`/`STALE`/`ERROR`, Tier-1 and dynamic Tier-2 rows (`Rudder`, `Trim`, `Mixture`, `Flaps`), mapper notices, `setup`, `connect`/`disconnect`, and `hide`/`show`. Deliberately does **not** disconnect on unmount so screen transitions preserve the session. *(Tier-3 switch/encoder rows are not yet rendered in this HUD table.)* |
| [`src/app/usePanelCollapse.js`](../../src/app/usePanelCollapse.js) | Persistent collapse state (`localStorage` key `'flightsim.panels.collapsed'`) wired into [`TelemetryPanel.jsx`](../../src/instruments/TelemetryPanel.jsx), [`ControlStrip.jsx`](../../src/app/ControlStrip.jsx), and [`HardwarePanel.jsx`](../../src/app/HardwarePanel.jsx) (`WeatherPanel.jsx` retains its own `hide`/`show` toggle). |

### Verification Status (`2026-12-23`)

- **Automated Hardware Unit Suite:** [`scripts/hardware-test/unit/hardwareMapper.test.mjs`](../../scripts/hardware-test/unit/hardwareMapper.test.mjs) — **43/43 tests passing** (`node --test "scripts/hardware-test/unit/*.test.mjs"`, verified `2026-12-23`: covers all 16 fields, optional Tier-2/3 absence vs. zero, deadzones, stick/brake/flaps/encoderButton arming, throttle/mixture/trim/encoder baseline-then-movement, slide-switch levels, `starter` hold level + watchdog/disconnect release, rising-edge flaps/magnetos/fuel/encoderButton, `±5°` heading bug detents, `axisOwnership` coexistence, and `reset()`).
- **Automated Chromium + JSBSim Control-Path Suite:** [`scripts/hardware-test/verify-hardware-control-path.mjs`](../../scripts/hardware-test/verify-hardware-control-path.mjs) — tests `roll`, `pitch`, `rudder`, `throttle`, `mixture`, `flapsButton`, `encoderPosition` (`±5°/detent`), `encoderButton` (heading sync), `starterButton` watchdog release, and keyboard coexistence against real JSBSim WASM telemetry (`window.__hardwareLink.mapper.apply(...)` bypasses the MQTT broker transport).
- **Live Broker + ESP32 Serial Verification:** `Velxio/esp32-full-cessna-controls-v2.vlx` (`16` fields at `delay(35)`, `setBufferSize(512)`) verified on Serial Monitor (`[PUB OK]` across all 6 pots, 5 pushbuttons, 3 slide switches, and interrupt-driven `encoderPosition` `0 → 11 → 3`; `encoderButton` click not verified in Velxio UI).
- **Remaining Open Items for Stream 3:**
  1. Surface Tier-3 switch/button/encoder values inside `HardwarePanel.jsx` (and optionally `HardwareSetupCard.jsx`).
  2. Add a stub-client unit test for `mqttAdapter.js` transport (`connectImpl` mock).
  3. Fly a complete live circuit over real Mosquitto (`192.168.2.214:1883` → `ws://127.0.0.1:9001`) using `esp32-full-cessna-controls-v2.vlx` with `Axes ARMED`.
  4. Rotate Mosquitto passwords and scrub plaintext test credentials from `Velxio/*.vlx` files.

---

## 7. Hardware Communication Roadmap & Current Standing (`2026-12-23`)

| Phase | Scope | Status | Notes |
|---|---|---|---|
| **Phase 0 (Archive)** | Arduino Uno prototype (`A0/A1/A2`, `D2`, `9600` baud) | **Completed (`2026-12-18`)** | Superseded by ESP32 due to network requirement |
| **Phase 1** | ESP32 DevKit V1 circuit (`6` `ADC1` pots + `5` diagonal buttons + `3` slide switches + `KY-040` + LED) | **Completed (`2026-12-23`)** | Evolved `4 → 8 → 16` controls (`Velxio/esp32-full-cessna-controls-v2.vlx`); `delay(35)` + `setBufferSize(512)` active |
| **Phase 2** | Eclipse Mosquitto `2.1.4` Windows service, plugins, ACLs & dual listeners (`1883` + `9001`) | **Completed (`2026-12-21`)** | Service `Running`, ports `Listen`ing *(tighten Firewall & rotate test password)* |
| **Phase 3** | Independent authenticated CLI pub/sub test (`mosquitto_pub`/`mosquitto_sub`) | **Verified (`2026-12-21`)** | Confirmed auth rejection + `flight_simulator_esp32` → `flight_simulator_browser` routing |
| **Phase 4** | Direct Velxio ESP32 (`192.168.4.15`) → Mosquitto (`192.168.2.214:1883`) live JSON delivery | **Completed (`2026-12-22`)** | `velxiogw` bypassed via direct LAN; live JSON verified |
| **Phase 5** | Browser `mqtt@^5.18.0` WebSocket transport (`ws://127.0.0.1:9001`, opt-in config) | **Completed (`2026-12-22`)** | `mqttAdapter.js` + `hardwareConfig.js` + redesigned `HardwareSetupCard.jsx` + `HardwarePanel.jsx` |
| **Phase 6** | Tier-1/2/3 safety mapping (`hardwareMapper.js`), collapsible HUD & rotary heading bug | **Code & Unit Tests Done (`43/43` on `2026-12-23`)** | All 16 fields mapped (`adjustHeadingBug`/`syncHeadingBug`, `starter` watchdog); `HardwarePanel.jsx` Tier-3 UI & stub transport test open |
| **Phase 7** | Live Tier-3 flight test + physical USB Gamepad API (`navigator.getGamepads()`) | **Pending** | Fly `v2` live end-to-end first; then build `gamepadAdapter.js` + calibration UI (`Track 1 Phase 2`) |
