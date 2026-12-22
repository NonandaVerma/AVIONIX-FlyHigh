# Virtual Hardware Emulation & MQTT Integration (`Velxio` → `Mosquitto` → `src/controls/`)

> **Created:** `2026-12-21` · **Updated:** `2026-12-22`  
> **Scope:** Parallel **Stream 3** R&D track — virtual microcontroller flight controller in **Velxio** connected over **MQTT** to the Cessna 172S Flight Simulator PoC.  
> **Commands & Sketches Sheet:** [`mqtt-velxio-commands-runbook.md`](mqtt-velxio-commands-runbook.md) · **Velxio Project Backups:** [`Velxio/`](../../Velxio/)  
> **Status:** **Phases 0–6 IMPLEMENTED** (`26/26` hardware unit tests passing on `2026-12-22`, live 4-control HUD telemetry & `STALE` watchdog verified) · **Pending Pilot Verification:** Live flight test of expanded 8-control Tier-2 board driving JSBSim aircraft motion (`delay(35)` tuning).

---

## 1. Purpose & Parallel Workstream Context

To evaluate external flight-control hardware behaviour without purchasing physical USB yokes or throttles first, this workstream builds a **virtual hardware controller** in **Velxio** (mentor-hosted on the local network at `http://192.168.2.48/editor`) and connects its live control readings into the Flight Simulator PoC.

| Workstream | Focus | Current State |
|---|---|---|
| **Stream 1 — Core Flight Simulator** | JSBSim `c172s` WASM worker, 3D cockpit, instruments, multi-airport, global weather | Active production PoC (collapsible HUD panels added) |
| **Stream 2 — Physical Hardware R&D** | Browser Gamepad API (`navigator.getGamepads()`) for future USB yokes/throttles | Researched only (`NOT IMPLEMENTED` in `src/controls/`) |
| **Stream 3 — Virtual Hardware (This Doc)** | Velxio ESP32 circuit (`8` controls) + Mosquitto MQTT broker + `mqtt.js` WebSocket adapter into `src/controls/` | **Phases 0–6 implemented (`2026-12-22`)**; live Tier-2 JSBSim flight test next |

**Non-negotiable architectural rule:** Existing keyboard (`W/S/A/D/Q/E/↑/↓/B`), mouse HUD, and 3D cockpit interactions must keep working unchanged. JSBSim remains the single authoritative flight dynamics model, and the cockpit animates from JSBSim **telemetry**, not raw hardware inputs.

---

## 2. End-to-End Architecture, Ports & Protocols

```text
┌────────────────────────────────────────────────────┐
│ Velxio Server (192.168.2.48/editor)                │
│  ESP32 DevKit V1 (IP: 192.168.4.15)                │
│   - ADC1: GPIO 32 (Roll), 33 (Pitch), 34 (Throt),  │
│           35 (Rudder), 36/VP (Mixture), 39/VN (Trim│
│   - Digital INPUT_PULLUP: D4 (Brake), D18 (Flaps)  │
└────────────────────────┬───────────────────────────┘
                         │  WiFi.h ("Velxio-GUEST") + PubSubClient (v2.8)
                         │  Direct LAN MQTT over TCP : <BROKER_LAN_IP>:1883
                         ▼
┌────────────────────────────────────────────────────┐
│ Eclipse Mosquitto Broker (v2.1.4 — Running)        │
│  Windows Service (LocalSystem) on PC               │
│  - listener 1883 <BROKER_LAN_IP> (ESP32 TCP)       │
│  - listener 9001 127.0.0.1       (Local WS)        │
│  - listener_allow_anonymous false                  │
│  - global_plugin auth + topic ACL (.dll)           │
└────────────────────────┬───────────────────────────┘
                         │  MQTT over WebSocket : ws://127.0.0.1:9001
                         ▼
┌────────────────────────────────────────────────────┐
│ Browser Flight Simulator PoC (Implemented)         │
│  HardwareSetupCard (Selection) / HardwarePanel (HUD│
│    └─> src/controls/mqttAdapter.js (mqtt@^5.18.0)  │
│    └─> src/controls/hardwareMapper.js (safety/arm) │
│    └─> axisOwnership.js + aircraftControls.js      │
│         ├─> simulation.setControls (JSBSim 120 Hz) │
│         └─> useSimStore (mirrored HUD & gauges)    │
└────────────────────────────────────────────────────┘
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

### Stage 2 Active — ESP32 DevKit V1 (Expanded 8-Control Cockpit, `VERIFIED 2026-12-22`)

Saved Velxio project snapshots in [`Velxio/`](../../Velxio/):
- `Velxio/asp32-mqttConnect.vlx` — 4-control baseline (`roll`, `pitch`, `throttle`, `brake`)
- `Velxio/esp32-roll-pitch-throttle-brake-rudder-trim-flap-v1.vlx` — 8-control Tier-2 expansion (`roll`, `pitch`, `throttle`, `brake`, `rudder`, `mixture`, `elevatorTrim`, `flapsButton`)

> *(Repository hygiene note: `.vlx` files saved directly from Velxio include your local test `MQTT_PASSWORD` inside `sketch.ino`; replace with a placeholder or rotate credentials before pushing to any shared/public remote.)*

| Flight Control | Tier | Component | Pin / Wire Mapping | Signal & Range |
|---|---|---|---|---|
| **Power Rails** | Base | Breadboard | `ESP32 3V3` → `+` rail · `ESP32 GND` → `-` rail | `3.3 V` reference |
| **Roll** | 1 | Potentiometer 1 | `VCC` → `3V3` · `GND` → `GND` · `SIG` → **`GPIO 32` (`D32`)** | `ADC1_CH4`, `0..4095` → `-1.0..+1.0` |
| **Pitch** | 1 | Potentiometer 2 | `VCC` → `3V3` · `GND` → `GND` · `SIG` → **`GPIO 33` (`D33`)** | `ADC1_CH5`, `0..4095` → `-1.0..+1.0` |
| **Throttle** | 1 | Potentiometer 3 | `VCC` → `3V3` · `GND` → `GND` · `SIG` → **`GPIO 34` (`D34`)** | `ADC1_CH6` (input-only), `0..4095` → `0.0..1.0` |
| **Brake** | 1 | Pushbutton 1 | Diagonal pins (`1.r`/`2.l`) → **`GPIO 4` (`D4`)** & **`GND`** | `INPUT_PULLUP` (`LOW` → `1`, `HIGH` → `0`) |
| **Rudder** | 2 | Potentiometer 4 | `VCC` → `3V3` · `GND` → `GND` · `SIG` → **`GPIO 35` (`D35`)** | `ADC1_CH7` (input-only), `0..4095` → `-1.0..+1.0` |
| **Mixture** | 2 | Potentiometer 5 | `VCC` → `3V3` · `GND` → `GND` · `SIG` → **`GPIO 36` (`VP`)** | `ADC1_CH0` (input-only), `0..4095` → `0.0..1.0` |
| **Elevator Trim** | 2 | Potentiometer 6 | `VCC` → `3V3` · `GND` → `GND` · `SIG` → **`GPIO 39` (`VN`)** | `ADC1_CH3` (input-only), `0..4095` → `-1.0..+1.0` |
| **Flaps** | 2 | Pushbutton 2 | Diagonal pins (`1.r`/`2.l`) → **`GPIO 18` (`D18`)** & **`GND`** | `INPUT_PULLUP`, rising edge cycles `0°→10°→20°→30°→0°` |

### Key Pin, Wiring & Signal Decisions (Why It Is Built This Way)

1. **Use `3V3` instead of `5V` (`VIN`):** ESP32 GPIO/ADC inputs are `3.3 V` logic (not `5 V` tolerant); feeding potentiometers from `3V3` maps the full knob sweep (`0–3.3 V`) cleanly across `0–4095`.
2. **All 6 analog axes use `ADC1` (`GPIO 32, 33, 34, 35, 36/VP, 39/VN`) — Critical for Wi-Fi:**
   - ESP32's Wi-Fi driver (`WiFi.h`) uses **ADC2** (`GPIO 0, 2, 4, 12–15, 25–27`) internally. Whenever Wi-Fi is active, `analogRead()` on ADC2 pins conflicts/fails.
   - All 6 potentiometers sit exclusively on **ADC1 (`GPIO 32–39`)**, guaranteeing `WiFi.h` + MQTT + `analogRead()` coexist with zero conflicts. `GPIO 34, 35, 36, 39` are input-only on ESP32 (no internal pull-ups), making them ideal for potentiometer wipers.
3. **4-Pin Pushbutton Diagonal Wiring Rule (`D4` & `D18`) + `INPUT_PULLUP`:**
   - Digital reads on `GPIO 4` and `GPIO 18` do not conflict with Wi-Fi and avoid boot-strapping pins (`GPIO 0`/`2`/`12`).
   - On a 4-pin tactile pushbutton, the two top pins (`1.l`/`1.r`) are internally shorted together and the two bottom pins (`2.l`/`2.r`) are internally shorted together; pressing connects top ↔ bottom. Always wire **diagonally** (e.g., GPIO on bottom-left, `GND` on top-right). Wiring two pins on the same row permanently shorts the pin to `GND` (keeping `brake` or `flapsButton` stuck at `1`).
4. **12-Bit Normalization Formulas (`analogReadResolution(12)`):**
   - **Bipolar axes (`roll`, `pitch`, `rudder`, `elevatorTrim`):** $\text{constrain}\left(\frac{\text{raw} - 2048}{2048.0},\ -1.0,\ +1.0\right)$ (`2048` = neutral `0.0`)
   - **Unipolar levers (`throttle`, `mixture`):** $\text{constrain}\left(\frac{\text{raw}}{4095.0},\ 0.0,\ 1.0\right)$
5. **MQTT Buffer Size & Publish Cadence Recommendations for Flight:**
   - **Buffer size:** Add `mqttClient.setBufferSize(512);` in `setup()`. The 8-field JSON payload + headers is ~170 bytes against `PubSubClient`'s 256-byte default; increasing to `512` prevents silent `publish()` failures if more Tier-3 switches are added later.
   - **Loop cadence:** Current `.vlx` uses `delay(200)` (`5 Hz`) for readable logs; drop to **`delay(35)` (`~28 Hz`)** for smooth control feel against the 120 Hz JSBSim worker.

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
  "flapsButton": 0
}
```
*(Required fields: `roll`, `pitch`, `throttle`, `brake`. Optional Tier-2 fields `rudder`, `mixture`, `elevatorTrim`, `flapsButton` are ignored cleanly if omitted by an older 4-control sketch.)*

**Remaining Security Hygiene:**
1. Rotate local test credentials using `mosquitto_passwd.exe` (`passwords.txt`) — never hardcode passwords in `src/` or commit them to git.
2. Ensure Windows Defender Firewall limits inbound TCP `1883` strictly to the `Private` LAN profile (`RemoteAddress 192.168.2.48`), removing any broad `Public` network rule.
3. Add TLS before ever moving beyond a trusted development LAN.

---

### Generic Troubleshooting Reference ("If Stuck Like X → Run Y")

*(Full step-by-step setup & daily commands are in [`mqtt-velxio-commands-runbook.md`](mqtt-velxio-commands-runbook.md).)*

| Symptom / Failure | Cause | Command / Fix | Expected Result |
|---|---|---|---|
| `Restart-Service mosquitto` stays **`Stopped`** with `ExitCode: 0`, while manual `mosquitto.exe -c ... -v` works | `mosquitto_passwd.exe` creates `passwords.txt` readable only by the creator account; the `LocalSystem` Windows service cannot read it | `icacls "C:\ProgramData\Mosquitto\passwords.txt" /grant "SYSTEM:(R)"` then `Start-Service mosquitto` | `Get-Service mosquitto` reports **`Running`** |
| `mosquitto_sub -h 127.0.0.1 -p 1883` says **`target machine actively refused it`** | Port `1883` is bound strictly to the LAN IP (`192.168.2.214`), not `127.0.0.1` (`127.0.0.1` only listens on `9001`) | Pass `-h 192.168.2.214 -p 1883` and confirm listening sockets via `Get-NetTCPConnection -State Listen \| Where-Object { $_.LocalPort -in 1883, 9001 }` | Both `192.168.2.214:1883` and `127.0.0.1:9001` show `Listen` |
| `mosquitto_sub` fails with **`Connection Refused: not authorised`** | `listener_allow_anonymous false` is active and `mosquitto_sub` does not prompt for a password interactively | Pass `-u <username> -P "<MQTT_PASSWORD>"` | Connects silently and prints incoming messages (`-v`) |
| Multi-line PowerShell `mosquitto_passwd` throws **`Unexpected token`** | Missing trailing backtick `` ` `` at the end of a line | Keep trailing `` ` `` on every continued line or run on a single line | Prompts `Password:` / `Reenter password:` cleanly |
| Mosquitto fails to parse `aclfile.txt` | PowerShell wrote UTF-16 or UTF-8 BOM | Re-write with `Set-Content -Encoding ascii` and validate via `.\mosquitto.exe -c "C:\Program Files\Mosquitto\mosquitto.conf" --test-config` | `Configuration file is OK.` |
| `Brake` or `Flaps` button reads **`1` / PRESSED continuously** | On a 4-pin pushbutton, both wires are placed on the same row (`1.l`+`1.r` or `2.l`+`2.r`), which are shorted internally | Move one wire so the two leads cross **diagonally** (`1.r` ↔ `2.l`); hardware mapper safely ignores stuck buttons until released | Reads `0` (`idle`) at rest and `1` (`PRESS`) only while held |
| Clicking Velxio's Wi-Fi icon opens **`No web server on this board`** | That button proxies HTTP port `80` to the ESP32; our MQTT sketch runs no web server (nor needs one) | Ignore port `80`; check Serial Monitor for `WiFi Connected!` and `MQTT Connected Successfully!` | `MQTT Published: {...}` prints in Serial Monitor |
| Refreshing `192.168.2.48/editor` loses sketch/circuit changes | Self-hosted Docker instance does not persist unsaved tab state across reloads | Export / save `.vlx` (`Ctrl+S`) before refreshing | Circuit and `sketch.ino` preserved |
| Simulator shows stale Vite HMR error (e.g. `toggle is not defined`) after UI edits | Stale Vite optimized dependency/HMR cache in `node_modules/.vite` | Stop dev server, delete `node_modules/.vite`, restart `npm run dev` | Clean load with updated HUD panels |

---

## 6. Implemented Flight Simulator Integration & UI Architecture

The browser transport, safety mapping, HUD panels, and Airport Selection integration are now implemented (`mqtt@^5.18.0` in [`package.json`](../../package.json)), leaving Stream 1 (JSBSim physics, aircraft XML, core flight instruments) untouched.

### Modules Implemented (`src/controls/`, `src/app/`, `src/instruments/`)

| File | Responsibility & Key Symbols |
|---|---|
| [`src/controls/hardwareConfig.js`](../../src/controls/hardwareConfig.js) | Stores `url`, `topic`, `username`, `password`, `autoConnect: false` in `localStorage` (`'flightsim.hardware.mqtt'`) with `VITE_MQTT_*` (`.env.local`) fallback. Exports `loadHardwareConfig`, `saveHardwareConfig`, `clearHardwareConfig`, `redactConfig`. *(Zero credentials hardcoded in source; read-only browser ACL + `127.0.0.1` WS listener limit DevTools credential exposure.)* |
| [`src/controls/hardwareMapper.js`](../../src/controls/hardwareMapper.js) | Pure, broker-free safety mapper (`HARDWARE_OWNER = 'velxio-mqtt'`, `AXIS_DEADZONE = 0.04`, `THROTTLE_CHANGE_THRESHOLD = 0.015`, `LEVER_CHANGE_THRESHOLD = 0.015`, `ARMING_CENTRE_TOLERANCE = 0.25`, `WATCHDOG_MS = 1500`). `parseControlSample()` clamps ranges and preserves `undefined` for omitted Tier-2 fields. `createHardwareMapper()` enforces stick centering before arming, release-before-arming for `brake` & `flapsButton`, rising-edge `cycleFlaps()`, baseline-then-movement for `throttle`/`mixture`/`elevatorTrim`, `axisOwnership` (`claimAxis`/`releaseAxis`) for `aileron`/`elevator`/`rudder`, and `tick()`/`stop()`/`reset()` watchdog cleanup. |
| [`src/controls/mqttAdapter.js`](../../src/controls/mqttAdapter.js) | Opt-in `mqtt` WebSocket client (`connect()`, `disconnect()`, `reconnectPeriod: 0`, `TICK_MS = 250` watchdog, `LINK_STATUS`: `DISCONNECTED`, `CONNECTING`, `CONNECTED`, `STALE`, `ERROR`). Exposes singleton `hardwareLink`. |
| [`src/app/HardwareSetupCard.jsx`](../../src/app/HardwareSetupCard.jsx) | **Optional** pre-flight connection card above the airport grid in [`AirportSelectionScreen.jsx`](../../src/app/AirportSelectionScreen.jsx). Keeps `Continue to Simulator` enabled while offline (preserving keyboard flying and ~150 browser test checks) and carries active MQTT sessions straight into the cockpit. |
| [`src/app/HardwarePanel.jsx`](../../src/app/HardwarePanel.jsx) | Right-rail HUD card in [`App.jsx`](../../src/app/App.jsx) (sits between `CONTROLS` and `KEYBOARD`). Displays `OFFLINE`/`CONNECTING`/`LIVE`/`STALE`/`ERROR`, dynamic Tier-2 rows (`Rudder`, `Trim`, `Mixture`, `Flaps`) when published, mapper notices, `setup`, `connect`/`disconnect`, and `hide`/`show`. Deliberately does **not** disconnect on unmount so transitions across screens stay connected (the `1500 ms` watchdog handles dead links). |
| [`src/app/usePanelCollapse.js`](../../src/app/usePanelCollapse.js) | Persistent collapse state (`localStorage` key `'flightsim.panels.collapsed'`) wired into [`TelemetryPanel.jsx`](../../src/instruments/TelemetryPanel.jsx), [`ControlStrip.jsx`](../../src/app/ControlStrip.jsx), and [`HardwarePanel.jsx`](../../src/app/HardwarePanel.jsx) (`WeatherPanel.jsx` retains its own `hide`/`show` toggle). Mouse flying sliders remain inside `CONTROLS` when expanded and fold down to a 48 px header when collapsed. |

### Verification Status (`2026-12-22`)

- **Automated Hardware Unit Suite:** [`scripts/hardware-test/unit/hardwareMapper.test.mjs`](../../scripts/hardware-test/unit/hardwareMapper.test.mjs) — **26/26 tests passing** (`node --test "scripts/hardware-test/unit/*.test.mjs"`, verified `2026-12-22`: parsing/clamping, optional Tier-2 absence vs. zero, deadzones, stick/brake/flaps arming, throttle/mixture/trim baseline-then-movement, rising-edge flaps, `axisOwnership` keyboard coexistence, watchdog release, `stop()`, and `reset()`).
- **Live Broker + HUD Telemetry (4-control link):** Verified real Velxio ESP32 → Mosquitto → Browser Simulator connection (`Not authorized` error path, `LIVE` / `Axes ARMED` / `Brake 0`, live pot movement, and `STALE — no data for over 2 s` watchdog release).
- **Remaining Unverified Live Step:** Flying the aircraft in the 3D cockpit with the expanded **8-control Tier-2 `.vlx`** (`esp32-roll-pitch-throttle-brake-rudder-trim-flap-v1.vlx`) to verify live JSBSim control-surface/engine/flap response (`delay(35)` + `setBufferSize(512)` recommended in sketch). *(Full browser regression suites — weather, airport, selection, switching, spawn, UI layout — were also reported passing during implementation.)*

---

## 7. Hardware Communication Roadmap & Current Standing (`2026-12-22`)

| Phase | Scope | Status | Notes |
|---|---|---|---|
| **Phase 0 (Archive)** | Arduino Uno prototype (`A0/A1/A2`, `D2`, `9600` baud) | **Completed (`2026-12-18`)** | Superseded by ESP32 due to network requirement |
| **Phase 1** | ESP32 DevKit V1 circuit (`ADC1 GPIO 32–36, 39` + `D4`, `D18`, `3V3`, `12-bit`) | **Completed & Verified (`2026-12-22`)** | Expanded from 4 to 8 controls; diagonal `D4`/`D18` wiring fixed; saved in `Velxio/` |
| **Phase 2** | Eclipse Mosquitto `2.1.4` Windows service, plugins, ACLs & dual listeners (`1883` + `9001`) | **Completed (`2026-12-21`)** | Service `Running`, ports `Listen`ing *(tighten Firewall to Private LAN & rotate test password)* |
| **Phase 3** | Independent authenticated CLI pub/sub test (`mosquitto_pub`/`mosquitto_sub`) | **Verified (`2026-12-21`)** | Confirmed auth rejection + `flight_simulator_esp32` → `flight_simulator_browser` routing |
| **Phase 4** | Direct Velxio ESP32 (`192.168.4.15`) → Mosquitto (`192.168.2.214:1883`) live JSON delivery | **Completed & Verified (`2026-12-22`)** | `velxiogw` bypassed via direct LAN; live JSON verified in `mosquitto_sub` |
| **Phase 5** | Browser `mqtt@^5.18.0` WebSocket transport (`ws://127.0.0.1:9001`, opt-in config) | **Completed & Verified (`2026-12-22`)** | `mqttAdapter.js` + `hardwareConfig.js` + `HardwareSetupCard` + `HardwarePanel` |
| **Phase 6** | 8-control safety mapping (`hardwareMapper.js`), collapsible HUD (`usePanelCollapse.js`) & unit tests | **Code & Unit Tests Done (`26/26`); Live Flight Test Next** | Verify Tier-2 flight response in JSBSim cockpit + tune `delay(200)` → `delay(35)` & `setBufferSize(512)` |
