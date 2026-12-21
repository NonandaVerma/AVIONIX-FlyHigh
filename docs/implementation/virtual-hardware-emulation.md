# Virtual Hardware Emulation & MQTT Integration (`Velxio` → `Mosquitto` → `src/controls/`)

> **Created:** `2026-12-21`  
> **Scope:** Parallel **Stream 3** R&D/implementation track — virtual microcontroller flight controller in Velxio connected over MQTT to the Cessna 172S Flight Simulator PoC.  
> **Status:** Phases 1–3 (ESP32 hardware input test, Mosquitto `2.1.4` service & authenticated CLI pub/sub) **VERIFIED** · Phase 4 (`WiFi.h` connected to `Velxio-GUEST` at `192.168.4.15`; blocked awaiting senior/admin confirmation on `192.168.2.48` gateway pairing UI vs. direct LAN TCP egress) · Phases 5–6 (`src/controls/` adapter) **NOT YET IMPLEMENTED**.

---

## 1. Purpose & Parallel Workstream Context

To test external flight-control hardware behaviour without purchasing physical USB yokes or throttles first, this workstream builds a **virtual hardware control panel** in **Velxio** (self-hosted on the local network at `http://192.168.2.48/editor`) and connects its live outputs into the browser-based Cessna 172S simulator.

| Workstream | Focus | Current State |
|---|---|---|
| **Stream 1 — Core Flight Simulator** | JSBSim `c172s` WASM worker, 3D cockpit, G1000/instruments, multi-airport, global weather | Active production PoC |
| **Stream 2 — Physical Hardware R&D** | Browser Gamepad API (`navigator.getGamepads()`) compatibility for future USB sticks/throttles | Researched only (`NOT IMPLEMENTED` in `src/controls/`) |
| **Stream 3 — Virtual Hardware (This Doc)** | Velxio ESP32 circuit + Eclipse Mosquitto MQTT broker + WebSocket adapter into `src/controls/` | ESP32 hardware verified; Mosquitto setup in progress |

**Non-negotiable invariant:** Existing keyboard (`W/S/A/D/Q/E/↑/↓/B`), mouse HUD, and 3D cockpit interactions must keep working unchanged. JSBSim remains the single authoritative flight dynamics engine, and the cockpit continues animating from JSBSim **telemetry** rather than raw hardware positions.

---

## 2. End-to-End System Architecture, Ports & Protocols

```text
┌─────────────────────────────────────┐
│ Velxio Server (192.168.2.48/editor) │
│  ESP32 DevKit V1                    │
│   - GPIO 32 (ADC1) : Roll pot       │
│   - GPIO 33 (ADC1) : Pitch pot      │
│   - GPIO 34 (ADC1) : Throttle pot   │
│   - GPIO 4  (D4)   : Brake button   │
└─────────────────┬───────────────────┘
                  │  Browser Wi-Fi Panel ↔ velxiogw.exe
                  │  Loopback WebSocket : ws://127.0.0.1:9013
                  ▼
┌─────────────────────────────────────────────┐
│ Velxio Local Network Gateway (velxiogw)     │
│  Runs on PC (192.168.2.214) — LAN bridge    │
└─────────────────┬───────────────────────────┘
                  │  WiFi.h + PubSubClient (v2.8)
                  │  MQTT over TCP : 192.168.2.214:1883
                  ▼
┌─────────────────────────────────────────────┐
│ Eclipse Mosquitto Broker (v2.1.4 — Running) │
│  Windows Service (LocalSystem) on PC        │
│  - listener 1883 192.168.2.214 (ESP32 TCP)  │
│  - listener 9001 127.0.0.1     (Local WS)   │
│  - listener_allow_anonymous false           │
│  - global_plugin auth + topic ACL (.dll)    │
└─────────────────┬───────────────────────────┘
                  │  MQTT over WebSocket : 127.0.0.1:9001
                  ▼
┌─────────────────────────────────────┐
│ Browser Flight Simulator PoC        │
│  Planned: src/controls/mqttAdapter  │
│    └─> axisOwnership.js             │
│    └─> aircraftControls.js          │
│         ├─> simulation.setControls  │ (JSBSim 120 Hz Web Worker)
│         └─> useSimStore (mirrored)  │ (HUD / 3D cockpit / gauges)
└─────────────────────────────────────┘
```

### Why Two Different Ports & Addresses (`192.168.2.214:1883` and `127.0.0.1:9001`) + Gateway (`127.0.0.1:9013`)

1. **Port `9013` on `127.0.0.1` (`velxiogw.exe`):** Bridges Velxio's browser ESP32 simulation (`192.168.2.48/editor`) onto your local workstation's network so the ESP32 can reach local LAN/PC services.
2. **Port `1883` bound to `192.168.2.214` (MQTT over TCP):** Used by `PubSubClient` on the ESP32 to publish into Mosquitto. Binding specifically to `192.168.2.214` avoids listening on unrelated virtual adapters (`172.20.48.1`).
3. **Port `9001` bound to `127.0.0.1` (MQTT over WebSockets):** Browsers (`Chrome` / `Edge`) **cannot** open raw TCP sockets from JavaScript for security reasons, so the Flight Simulator subscribes over WebSockets (`ws://127.0.0.1:9001`), keeping browser access restricted to the local workstation.

---

## 3. Why We Moved From Arduino Uno to ESP32

| Aspect | Stage 1: Arduino Uno | Stage 2: ESP32 DevKit V1 (Active) |
|---|---|---|
| **Velxio Execution Runtime** | `avr8js` inside browser JavaScript | Backend **QEMU** with SLIRP NAT virtual Wi-Fi |
| **Analog Resolution** | 10-bit (`0–1023`), midpoint `~512` | 12-bit (`0–4095`), midpoint `~2048` |
| **Operating Voltage** | `5 V` logic / reference | `3.3 V` (`3V3`) logic / reference |
| **Serial Baud Rate Used** | `9600` | `115200` |
| **Network / Wi-Fi Support** | None natively | Built-in virtual Wi-Fi (`#include <WiFi.h>`) + outbound TCP sockets (`PubSubClient`) |
| **Can It Reach External Apps Without Editing Velxio?** | **No.** `Serial.print()` only stays inside Velxio's browser Serial Monitor unless Velxio's source code is modified. | **Yes.** Outbound MQTT over TCP leaves QEMU via SLIRP NAT straight to Mosquitto on the LAN, requiring **zero** changes to `192.168.2.48`. |

Because `http://192.168.2.48/editor` is mentor-hosted and treated as read-only for our workstream, upgrading the virtual board from **Arduino Uno** to **ESP32 DevKit V1** solved the bridge problem cleanly.

---

## 4. Stage 1 Archive — Arduino Uno Prototype (`VERIFIED 2026-12-18`)

- **Snapshot artifact:** `Flight_Simulator_Hardware_Emulator_v1.vlx` (with `program.cpp` / `sketch.ino`)
- **Power rails:** `Arduino 5V` → breadboard red `+` rail (`bp.1`); `Arduino GND.2` → breadboard blue `-` rail (`bn.1`).

### Wiring Table (Arduino Uno)

| Flight Control | Component | Pin / Terminal Wiring |
|---|---|---|
| **Roll** | Potentiometer (`0–1023`) | `VCC` → `+` rail (`bp.15`, red) · `GND` → `-` rail (`bn.11`, black) · `SIG` → **`A0`** (green) |
| **Pitch** | Potentiometer (`0–1023`) | `VCC` → `+` rail (`bp.5`, red) · `GND` → `-` rail (`bn.4`, black) · `SIG` → **`A1`** (green) |
| **Throttle** | Potentiometer (`0–1023`) | `VCC` → `+` rail (`bp.25`, red) · `GND` → `-` rail (`bn.22`, black) · `SIG` → **`A2`** (green) |
| **Brake** | Pushbutton (red) | Terminal `1.l` → **Digital Pin `2`** (green) · Terminal `2.r` → **`GND.3`** (black) |

### Key Takeaways From Stage 1

- `pinMode(2, INPUT_PULLUP)` eliminated the need for an external pull-down resistor (`LOW` = pressed → `1`, `HIGH` = released → `0`).
- Velxio potentiometers initialize at `0` by default; Pitch (`A1`) and Roll (`A0`) must be centered (`~512` on 10-bit Uno) before driving a simulator, otherwise `0` commands full nose-down + full left bank.

---

## 5. Stage 2 — ESP32 DevKit V1 Circuit & Sketch (`VERIFIED 2026-12-21`)

### Power & Ground Distribution

- **`ESP32 3V3` → Breadboard red `+` rail** (red wire) and bottom-rail jumpers feeding all three potentiometers' `VCC` pins.
- **`ESP32 GND` (right-side top GND) → Breadboard blue `-` rail** (black wire) feeding all three potentiometers' `GND` pins.
- **`ESP32 GND` (left-side pin directly below `3V3`) → Brake pushbutton return leg** (black wire).

> **Why `3V3` instead of `5V` (`VIN`):** ESP32 GPIO and ADC pins are **3.3 V logic** (not 5 V tolerant). Supplying potentiometers from `3V3` matches the full mechanical rotation (`0 V` to `3.3 V`) directly to the `0–4095` ADC span.

### Pin & Wire Mapping (ESP32 DevKit V1)

| Flight Control | Component | Pin / Wire Mapping | Mode / Signal Range |
|---|---|---|---|
| **Roll** | Potentiometer 1 | `VCC` → `3V3` rail · `GND` → `GND` rail · `SIG` → **`GPIO 32` (`D32`)** | Analog (`ADC1_CH4`), `0..4095` → `-1.0..+1.0` |
| **Pitch** | Potentiometer 2 | `VCC` → `3V3` rail · `GND` → `GND` rail · `SIG` → **`GPIO 33` (`D33`)** | Analog (`ADC1_CH5`), `0..4095` → `-1.0..+1.0` |
| **Throttle** | Potentiometer 3 | `VCC` → `3V3` rail · `GND` → `GND` rail · `SIG` → **`GPIO 34` (`D34`)** | Analog (`ADC1_CH6`), `0..4095` → `0.0..1.0` |
| **Brake** | Pushbutton | Side 1 → **`GPIO 4` (`D4`)** · Side 2 → **`GND`** | `INPUT_PULLUP` (`LOW` → `1`, `HIGH` → `0`) |

### Engineering Rationale — Why These Exact Pins Were Chosen

1. **All 3 Analog Axes Use `ADC1` (`GPIO 32 / 33 / 34`) — Critical for Wi-Fi:**
   - The ESP32 has two ADC blocks: **ADC1** (`GPIO 32–39`) and **ADC2** (`GPIO 0, 2, 4, 12–15, 25–27`).
   - ESP32's Wi-Fi driver (`WiFi.h`) uses **ADC2** internally. Once Wi-Fi connects, `analogRead()` on any ADC2 pin fails or conflicts.
   - Placing Roll, Pitch, and Throttle on **`GPIO 32, 33, 34` (all ADC1)** guarantees analog sticks/throttle keep working cleanly while Wi-Fi + MQTT run simultaneously.
   - *Bonus note on `GPIO 34`:* `GPIO 34–39` on ESP32 are **input-only** pins with no internal pull-up/pull-down resistors, making `GPIO 34` ideal for an analog potentiometer wiper and unsuitable for an `INPUT_PULLUP` button.
2. **Brake Uses `GPIO 4` (`D4`) With `INPUT_PULLUP`:**
   - Only *analog* reads on ADC2 conflict with Wi-Fi; using `GPIO 4` as a **digital** `INPUT_PULLUP` input works fine alongside `WiFi.h` and avoids sensitive boot-strapping issues (`GPIO 0` / `GPIO 2` / `GPIO 12`).
   - With `INPUT_PULLUP`, the internal resistor holds `D4` `HIGH` when open (`brake = 0`) and pressing the button shorts `D4` to `GND` (`LOW` → `brake = 1`).
3. **12-Bit ADC & Normalization Math:**
   - `analogReadResolution(12)` sets raw readings from `0` to `4095` (midpoint `2048`).
   - **Bipolar axes (Roll & Pitch):**
     $$\text{value} = \text{constrain}\left(\frac{\text{raw} - 2048}{2048.0},\ -1.0,\ +1.0\right)$$
     Raw `0` → `-1.0`, `2048` → `0.0` (neutral), `4095` → `+1.0`.
   - **Unipolar axis (Throttle):**
     $$\text{throttle} = \text{constrain}\left(\frac{\text{raw}}{4095.0},\ 0.0,\ 1.0\right)$$
     Raw `0` → `0.0` (idle), `4095` → `1.0` (full throttle).

### Verified ESP32 Hardware Test Sketch (`2026-12-21`)

```cpp
/*
  AVIONOX FlyHigh — ESP32 Virtual Hardware Test (Serial Verification)
  Roll -> GPIO 32 | Pitch -> GPIO 33 | Throttle -> GPIO 34 | Brake -> GPIO 4
*/
const int rollPin = 32;
const int pitchPin = 33;
const int throttlePin = 34;
const int brakePin = 4;

void setup() {
  Serial.begin(115200);
  analogReadResolution(12);
  pinMode(brakePin, INPUT_PULLUP);
}

void loop() {
  int rollRaw = analogRead(rollPin);
  int pitchRaw = analogRead(pitchPin);
  int throttleRaw = analogRead(throttlePin);
  int brake = digitalRead(brakePin) == LOW ? 1 : 0;

  float roll = constrain((rollRaw - 2048) / 2048.0, -1.0, 1.0);
  float pitch = constrain((pitchRaw - 2048) / 2048.0, -1.0, 1.0);
  float throttle = constrain(throttleRaw / 4095.0, 0.0, 1.0);
  // Prints Raw + Normalized values to Serial at 5 Hz (delay(200))
  delay(200);
}
```

> **Note for Live Flight MQTT Firmware (Upcoming Milestone 4):**  
> `delay(200)` (`5 Hz`) is intentionally slow for reading the Serial Monitor. For responsive flight control over MQTT, shorten the loop period to `25–40 ms` (`25–40 Hz`), apply a small center deadzone (`±0.03`–`0.05`) on Roll/Pitch, and publish JSON only on value change (`> ~0.01`) plus a periodic heartbeat (e.g., every `500 ms`) so Mosquitto isn't flooded when controls sit idle.

---

## 6. MQTT Concepts, Broker (`Eclipse Mosquitto 2.1.4`), Network & Security

### How MQTT Works (Publisher → Broker → Subscriber)

**MQTT (Message Queuing Telemetry Transport)** is a lightweight publish/subscribe messaging protocol designed for exchanging telemetry and control values between devices and applications.

| Role | Responsibility | In This Project |
|---|---|---|
| **Publisher** | Device or app that sends data to a topic | **ESP32 inside Velxio** publishing roll, pitch, throttle, and brake values |
| **Broker** | Central messaging server that receives published messages and distributes them to matching subscribers | **Eclipse Mosquitto** running on the Windows PC (`192.168.2.214`) |
| **Subscriber** | Application or device that receives messages from subscribed topics | **Browser Flight Simulator** (and test tools like **MQTTX** / **MQTT Explorer**) |

### MQTT vs. Eclipse Mosquitto (and Why `PubSubClient` Is Used)

- **MQTT** is the **protocol** (the communication rules).
- **Eclipse Mosquitto** is the **actual broker software** installed on the Windows PC (`C:\Program Files\Mosquitto\`) that implements those rules and acts as the central MQTT server.
- **Why `PubSubClient` is used:** Arduino/ESP32 sketches cannot speak MQTT natively over `WiFi.h` alone. `PubSubClient` is the lightweight Arduino MQTT client library that lets the ESP32 open a TCP connection to Mosquitto on port `1883`, manage keepalive heartbeats, and publish control updates (`client.publish(...)`).

### Required Software Toolchain (No Paid Services)

| Software / Library | Role in Architecture |
|---|---|
| **Eclipse Mosquitto (`2.1.4`)** | Open-source MQTT broker installed as a Windows Service on `192.168.2.214` (`1883` TCP + `9001` WebSocket) |
| **Velxio Local Network Gateway (`velxiogw` `0.1.2`)** | Local Windows bridge (`ws://127.0.0.1:9013`) letting Velxio's simulated ESP32 reach localhost/LAN services (`192.168.2.214`) |
| **MQTTX / MQTT Explorer / Mosquitto CLI** | CLI (`mosquitto_pub`/`mosquitto_sub`) & GUI tools for independent broker testing |
| **ESP32 `WiFi.h` & `PubSubClient` (`v2.8`)** | ESP32 libraries connecting Velxio's virtual Wi-Fi and publishing hardware readings to Mosquitto over TCP `1883` |
| **MQTT.js** *(Planned)* | Browser-compatible JavaScript MQTT client planned to connect the Flight Simulator over WebSockets (`9001`) |

---

### Verified LAN Network Topology (`2026-12-21`)

| Network Parameter | Verified Value | Why It Matters |
|---|---|---|
| **Windows PC Ethernet IPv4** | **`192.168.2.214`** | Actual MQTT broker address (`mqtt_server`) — **never** use `localhost` |
| **Subnet Mask** | `255.255.255.0` (`/24`) | Confirms `192.168.2.x` hosts share the same Layer-2 LAN subnet |
| **Default Gateway** | `192.168.2.1` | Office LAN gateway |
| **Velxio Server IPv4** | **`192.168.2.48`** | Same `192.168.2.x/24` subnet (`ping` verified `<1 ms`, `0%` loss) |
| **Other Adapters (Ignored)** | AWS VPN (disconnected), Hyper-V (`172.20.48.1`) | Internal/virtual adapters — not used for Velxio ↔ PC communication |

- **Cross-host caveat:** Even though Mosquitto runs on your Windows PC (`192.168.2.214`), **Velxio runs on `192.168.2.48`**. Inside Velxio's ESP32 emulator (QEMU SLIRP NAT), `127.0.0.1` stays inside the ESP32 and `10.0.2.2` targets `192.168.2.48`—so the ESP32 must target `192.168.2.214`, and we still must verify that `192.168.2.48`'s SLIRP NAT + office routing + Windows Firewall allow outbound TCP `1883` to `192.168.2.214`.

---

### PowerShell Inspection & Setup Commands Log (`2026-12-21` — Reference Guide)

Every command run during Windows broker verification, what it returned, and **why** we ran it:

#### 1. Verify LAN Reachability to Velxio Server
```powershell
ping 192.168.2.48
```
- **Observed:** 4/4 packets replied in `<1 ms` (`TTL=64`, `0%` loss).
- **Why used:** Proves basic IP connectivity exists between your Windows PC (`192.168.2.214`) and the Velxio server (`192.168.2.48`).

#### 2. Check Installed Mosquitto Version & CLI Flags
```powershell
cd "C:\Program Files\mosquitto"
.\mosquitto.exe -h
```
- **Observed:** `mosquitto version 2.1.4` (`-c` config file, `-d` background, `-p` port, `-v` verbose, `--test-config` validate config and exit).
- **Why used:** Confirms the exact installed version (`2.1.4` matters because auth/ACL plugin directives changed in 2.1.x) and shows `--test-config` for validating `mosquitto.conf` before restarting the service.

#### 3. Check Running Windows Service & Startup Command
```powershell
Get-Service mosquitto
sc.exe qc mosquitto
```
- **Observed:**
  - `Get-Service`: Status **`Running`**, Name `mosquitto` (`Mosquitto Broker`).
  - `sc.exe qc mosquitto`: `START_TYPE: 2 AUTO_START`, `SERVICE_START_NAME: LocalSystem`, `BINARY_PATH_NAME: "C:\Program Files\Mosquitto\mosquitto.exe" run`.
- **Why used:**
  - `Get-Service` checks if the broker is currently alive.
  - `sc.exe qc` ("query config") shows **how** Windows launches it automatically on boot under the `LocalSystem` account (`run` mode with **no** `-c <path>` argument, meaning Mosquitto looks up its config directory from `MOSQUITTO_DIR`).

#### 4. Confirm Which `mosquitto.conf` File the Service Actually Reads
```powershell
[Environment]::GetEnvironmentVariable("MOSQUITTO_DIR", "Machine")
Test-Path "C:\Program Files\Mosquitto\mosquitto.conf"
Get-ChildItem "C:\Program Files\Mosquitto" -Filter "*.conf"
```
- **Observed:** `MOSQUITTO_DIR` = `C:\Program Files\Mosquitto`; `Test-Path` = `True`; `mosquitto.conf` = `51,643` bytes.
- **Why used:** Prevents editing the wrong file — confirms the running `LocalSystem` service reads `C:\Program Files\Mosquitto\mosquitto.conf`.

#### 5. Back Up `mosquitto.conf` Before Editing (Admin PowerShell)
```powershell
Copy-Item `
"C:\Program Files\Mosquitto\mosquitto.conf" `
"C:\Program Files\Mosquitto\mosquitto.conf.backup"

Test-Path "C:\Program Files\Mosquitto\mosquitto.conf.backup"
```
- **Observed:** Backup verified (`True`).
- **Why used:** Ensures instant rollback if a syntax or listener edit prevents the Mosquitto service from restarting.

#### 6. Check for Existing Active Network or Auth Directives
```powershell
Select-String `
-Path "C:\Program Files\Mosquitto\mosquitto.conf" `
-Pattern '^\s*(listener|port|bind_address|allow_anonymous|password_file|acl_file|protocol|include_dir)\b'
```
- **Observed:** **No matches** (everything in the default `51,643`-byte file is commented out).
- **Why used:** Guarantees our custom `1883` / `9001` listeners and authentication rules won't collide with hidden default directives.

#### 7. Inspect Installed Authentication & ACL Tools / Plugins (Mosquitto `2.1.4`)
```powershell
Test-Path "C:\Program Files\Mosquitto\mosquitto_passwd.exe"
Get-ChildItem "C:\Program Files\Mosquitto" -Filter "*password*.dll"
Get-ChildItem "C:\Program Files\Mosquitto" -Filter "*acl*.dll"
Get-ChildItem "C:\Program Files\Mosquitto" -Directory
```
- **Observed:**
  - `mosquitto_passwd.exe` → `True`
  - `*password*.dll` → `mosquitto_password_file.dll` (`16,896` bytes)
  - `*acl*.dll` → `mosquitto_acl_file.dll` (`18,944` bytes)
  - Subdirectories → `dashboard`, `devel`

#### 8. Create Secure Credential Storage (`C:\ProgramData\Mosquitto\`)
```powershell
New-Item -ItemType Directory -Force -Path "C:\ProgramData\Mosquitto"
icacls "C:\ProgramData\Mosquitto" /inheritance:r
icacls "C:\ProgramData\Mosquitto" /grant:r "SYSTEM:(OI)(CI)F" "Administrators:(OI)(CI)F"
```
- **Observed:** `Successfully processed 1 files; Failed processing 0 files` on both `icacls` commands.
- **Why used:**
  - Keeps credentials separated from application binaries (`C:\Program Files\Mosquitto\`).
  - `/inheritance:r` removes inherited NTFS permissions so standard non-admin users cannot inspect password or ACL files.
  - `/grant:r "SYSTEM:(OI)(CI)F" "Administrators:(OI)(CI)F"` grants Full Control (`F`) with Object/Container Inheritance (`OI`/`CI`) exclusively to `SYSTEM` (required so the Windows Mosquitto service running as `LocalSystem` can read `passwords.txt`) and `Administrators`.

#### 9. Create Separate MQTT Accounts (`mosquitto_passwd.exe`)
```powershell
# Account 1: Virtual ESP32 publisher (-c creates the new passwords.txt file)
& "C:\Program Files\Mosquitto\mosquitto_passwd.exe" `
-c "C:\ProgramData\Mosquitto\passwords.txt" `
flight_simulator_esp32

# Account 2: Browser Flight Simulator subscriber (NO -c, so it appends instead of overwriting)
& "C:\Program Files\Mosquitto\mosquitto_passwd.exe" `
"C:\ProgramData\Mosquitto\passwords.txt" `
flight_simulator_browser
```
- **Observed:**
  - `Adding password for user flight_simulator_esp32`
  - `Adding password for user flight_simulator_browser`
  - *(PowerShell tip recorded during run: forgetting the trailing backtick `` ` `` on a multi-line command triggers `Unexpected token 'flight_simulator_browser'` because PowerShell treats the next line as a separate command. Adding the trailing `` ` `` or putting the command on one line avoids this.)*
- **Important `-c` rule:** Always use `-c` **only** for the first account; passing `-c` a second time would overwrite `passwords.txt` and delete `flight_simulator_esp32`.
- **Developer local PoC credential note (recorded by explicit developer request):** For initial local LAN PoC testing, both `flight_simulator_esp32` and `flight_simulator_browser` were set to `admin@123`. *(Change these to distinct strong passwords before sharing or moving beyond the trusted local development LAN.)*

#### 10. Create Topic Permissions / ACL File (`C:\ProgramData\Mosquitto\aclfile.txt`)
```powershell
@"
user flight_simulator_esp32
topic write flight-simulator/controls/#

user flight_simulator_browser
topic read flight-simulator/controls/#
"@ | Set-Content -Encoding ascii "C:\ProgramData\Mosquitto\aclfile.txt"

# Verify contents:
Get-Content "C:\ProgramData\Mosquitto\aclfile.txt"
```
- **Observed:** `Set-Content` completed cleanly with zero errors.
- **Why `-Encoding ascii` is used:** PowerShell 5.1's default encoding or UTF-8 BOM can trip C-based config parsers like Mosquitto; `-Encoding ascii` writes clean plain-text bytes with no BOM.
- **What `#` means in MQTT:** `#` is the **multi-level MQTT wildcard**, matching every subtopic under `flight-simulator/controls/` — for example:
  - `flight-simulator/controls/pitch`
  - `flight-simulator/controls/roll`
  - `flight-simulator/controls/throttle`
  - `flight-simulator/controls/brake`
  - `flight-simulator/controls/state`
- **Why `topic write` vs. `topic read`:** Enforces **least privilege** — `flight_simulator_esp32` can only publish (`write`) controls, while `flight_simulator_browser` can only subscribe (`read`) to them.

#### 11. Verify Both Security Files & Inspect `mosquitto.conf` Before Editing
```powershell
Get-ChildItem "C:\ProgramData\Mosquitto"
icacls "C:\ProgramData\Mosquitto"

Get-Content "C:\Program Files\Mosquitto\mosquitto.conf" -TotalCount 35
Select-String `
-Path "C:\Program Files\Mosquitto\mosquitto.conf" `
-Pattern '^\s*(per_listener_settings|listener|port|bind_address|allow_anonymous|listener_allow_anonymous|password_file|acl_file|include_dir|plugin_load|plugin_use|log_dest)\b'
```
- **Observed:** Both `passwords.txt` and `aclfile.txt` confirmed present; folder permissions confirmed `SYSTEM` + `Administrators` only; `Select-String` returned **no active directives** (no listener or auth conflicts).
- **Important header findings (`-TotalCount 35`):** Noted `per_listener_settings` (not enabled, so `global_plugin` shares auth/ACL across both listeners) and `psk_file` *(Pre-Shared Key hex file used only if TLS-PSK encryption is enabled without X.509 certificates)*.

#### 12. Append Plugins & Listeners to `mosquitto.conf` and Validate Syntax
```powershell
@"

# ==========================================
# Flight Simulator - MQTT Security
# ==========================================

global_plugin C:\Program Files\Mosquitto\mosquitto_password_file.dll
plugin_opt_password_file C:\ProgramData\Mosquitto\passwords.txt

global_plugin C:\Program Files\Mosquitto\mosquitto_acl_file.dll
plugin_opt_acl_file C:\ProgramData\Mosquitto\aclfile.txt

# ==========================================
# ESP32 - MQTT over TCP
# ==========================================

listener 1883 192.168.2.214
listener_allow_anonymous false

# ==========================================
# Flight Simulator - MQTT over WebSockets
# ==========================================

listener 9001 127.0.0.1
protocol websockets
listener_allow_anonymous false

"@ | Add-Content -Encoding ascii "C:\Program Files\Mosquitto\mosquitto.conf"

Get-Content "C:\Program Files\Mosquitto\mosquitto.conf" -Tail 30

& "C:\Program Files\Mosquitto\mosquitto.exe" `
-c "C:\Program Files\Mosquitto\mosquitto.conf" `
--test-config
```
- **Observed:** `Get-Content -Tail 30` confirmed all directives appended cleanly (`Add-Content -Encoding ascii` appends without overwriting), and `--test-config` returned:
  - `1797845212: Configuration file is OK.`
  - `1797845212: mosquitto version 2.1.4 terminating` *(normal exit after config check)*.
- **Why `global_plugin` + `listener_allow_anonymous false` (Mosquitto `2.1.4`):** Applies `mosquitto_password_file.dll` and `mosquitto_acl_file.dll` globally across both listeners while enforcing authenticated-only access per listener.

#### 13. Troubleshoot & Fix Windows Service Startup Failure (`Stopped` With ExitCode `0`)
When `Restart-Service mosquitto` left the service **`Stopped`**, we diagnosed it systematically instead of guessing:

1. **Manual verbose broker run (`mosquitto.exe -c ... -v`):**
   ```powershell
   & "C:\Program Files\Mosquitto\mosquitto.exe" -c "C:\Program Files\Mosquitto\mosquitto.conf" -v
   ```
   - **Observed:** Loaded `mosquitto_password_file.dll` (`basic-auth`), loaded `mosquitto_acl_file.dll` (`acl-check`), opened IPv4 sockets on `1883` and `9001` with WebSocket support, and reached `mosquitto version 2.1.4 running`. *(Also triggered Windows Firewall popup — temporarily clicked Allow; rule scoping to LAN-only follows.)*
   - **Meaning:** Config, `.dll` plugins, and sockets were valid; the bug was specific to running under the **Windows Service (`LocalSystem`)**.
2. **Service status, exit code, and Windows Event Logs:**
   ```powershell
   sc.exe queryex mosquitto
   Get-CimInstance Win32_Service -Filter "Name='mosquitto'" | Format-List Name, State, StartName, PathName, ExitCode, ServiceSpecificExitCode
   Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Service Control Manager'; StartTime = (Get-Date).AddMinutes(-10) } -ErrorAction SilentlyContinue | Select-Object -First 10 TimeCreated, Id, Message | Format-List
   Get-WinEvent -FilterHashtable @{ LogName = 'Application'; StartTime = (Get-Date).AddMinutes(-30) } -ErrorAction SilentlyContinue | Where-Object { $_.ProviderName -match 'Mosquitto|Application Error|Windows Error Reporting' } | Select-Object -First 10 TimeCreated, ProviderName, Id, Message | Format-List
   ```
   - **Observed:** `ExitCode: 0`, `ServiceSpecificExitCode: 0`, and zero Mosquitto errors in Event Logs — proving a silent early exit, not a crash.
3. **Inspect individual file ACLs (`icacls` per file) — Root Cause Found:**
   ```powershell
   icacls "C:\ProgramData\Mosquitto\passwords.txt"
   icacls "C:\ProgramData\Mosquitto\aclfile.txt"
   ```
   - **Observed Root Cause:**
     - `aclfile.txt` inherited `NT AUTHORITY\SYSTEM:(I)(F)` and `BUILTIN\Administrators:(I)(F)`.
     - **`passwords.txt` had only `NONANDAV\india:(F)`** — `mosquitto_passwd.exe` created the file with an explicit ACL that omitted `SYSTEM`! Therefore, running manually as `NONANDAV\india` succeeded, while the `LocalSystem` Windows Service could not read `passwords.txt`.
4. **Fix file permission & start service:**
   ```powershell
   icacls "C:\ProgramData\Mosquitto\passwords.txt" /grant "SYSTEM:(R)"
   icacls "C:\ProgramData\Mosquitto\passwords.txt"
   Start-Service mosquitto
   Get-Service mosquitto
   ```
   - **Observed:** `passwords.txt` now includes `NT AUTHORITY\SYSTEM:(R)` alongside `NONANDAV\india:(F)`, and `Get-Service mosquitto` reports **`Running`** (`Mosquitto Broker`).

#### 14. Verify Both MQTT Sockets Are Actively Listening
```powershell
Get-NetTCPConnection -State Listen |
Where-Object { $_.LocalPort -in 1883, 9001 } |
Select-Object LocalAddress, LocalPort, State
```
- **Observed:**
  - `127.0.0.1` · `9001` · `Listen` *(Browser WebSocket listener)*
  - `192.168.2.214` · `1883` · `Listen` *(ESP32 LAN TCP listener)*
- **Why used:** Proves the running background service bound the exact intended IP/port pairs (and did not expose `9001` externally or bind `1883` to `127.0.0.1`).

#### 15. Verify CLI Tools & Authenticated Pub/Sub Message Delivery (`mosquitto_sub.exe` / `mosquitto_pub.exe`)
```powershell
Test-Path "C:\Program Files\Mosquitto\mosquitto_pub.exe"
Test-Path "C:\Program Files\Mosquitto\mosquitto_sub.exe"
```
- **Observed:** `True` and `True`. *(Mosquitto ships its own CLI publisher/subscriber tools, so we tested broker auth + ACL routing directly before touching ESP32 or Simulator code.)*

1. **Bind-address & anonymous-rejection checks (important lessons):**
   - Running `mosquitto_sub.exe -h 127.0.0.1 -p 1883 ...` returned:
     `Error: No connection could be made because the target machine actively refused it.`
     *Why:* Port `1883` listens on **`192.168.2.214`**, **not** `127.0.0.1` (`127.0.0.1` only listens on `9001`).
   - Running `mosquitto_sub.exe -h 192.168.2.214 -p 1883 -u flight_simulator_browser -t "flight-simulator/controls/#" -v` without `-P` returned:
     `Connection error: Connection Refused: not authorised`
     *Why:* Unlike `mosquitto_passwd.exe`, `mosquitto_sub.exe` does **not** prompt interactively for a password; this failure proved `listener_allow_anonymous false` + `mosquitto_password_file.dll` actively block unauthenticated clients.

2. **Authenticated Subscriber (PowerShell Window 2):**
   ```powershell
   & "C:\Program Files\Mosquitto\mosquitto_sub.exe" `
   -h 192.168.2.214 `
   -p 1883 `
   -u flight_simulator_browser `
   -P "<BROWSER_PASSWORD>" `
   -t "flight-simulator/controls/#" `
   -v
   ```
   - **Observed:** Connected cleanly and waited with blinking cursor (listening on `flight-simulator/controls/#`).

3. **Authenticated Publisher (PowerShell Window 3):**
   ```powershell
   & "C:\Program Files\Mosquitto\mosquitto_pub.exe" `
   -h 192.168.2.214 `
   -p 1883 `
   -u flight_simulator_esp32 `
   -P "<ESP32_PASSWORD>" `
   -t "flight-simulator/controls/pitch" `
   -m "0.75"
   ```
   - **Observed:** Publisher returned cleanly with zero errors, and **Subscriber Window 2 immediately printed:**
     ```text
     flight-simulator/controls/pitch 0.75
     ```
   - **What this proved end-to-end:** Both accounts authenticated against `passwords.txt`, `flight_simulator_esp32` was allowed to `write` via `aclfile.txt`, Mosquitto routed the topic, and `flight_simulator_browser` received the payload via `read` ACL.
   - **Next hygiene items noted:** Test remaining axes (`roll`, `throttle`, `brake`), verify Windows Firewall scoping (restrict `1883` to `Private`/trusted LAN instead of `Public`), and rotate the test password (`admin@123`) before real deployment.

---

### Deep Dive: `.dll` Files, Authentication Plugins & ACL Plugins (Why They Matter)

If asked how Mosquitto `2.1.4` secures connections on Windows, here is how every piece works:

1. **What is a `.dll` file?**
   - **DLL** stands for **Dynamic Link Library** — a compiled Windows program module containing reusable code loaded into memory when needed.
   - Instead of baking every security backend directly into `mosquitto.exe`, Mosquitto loads modular `.dll` plugins specified in `mosquitto.conf`.
2. **What is `mosquitto_passwd.exe`?**
   - The command-line utility used to create and update Mosquitto's **hashed password file** (`C:\ProgramData\Mosquitto\passwords.txt`). Passwords are stored as cryptographic hashes rather than plain text so no one reading the file can see raw passwords. *(Important Windows quirk: it sets an explicit file ACL for the creator account only, so `SYSTEM:(R)` must be granted afterward for the Windows service.)*
3. **Authentication vs. Authorization (Two Separate Security Layers):**
   - **Authentication ("Who are you?") — `mosquitto_password_file.dll`:**
     - Checks the client's username and password when connecting (`listener_allow_anonymous false`).
     - In Mosquitto `2.1.4`, using the **`mosquitto_password_file.dll`** plugin via `global_plugin` replaces the older `password_file` config directive (deprecated in 2.1.x).
   - **Authorization / ACL ("What are you allowed to do?") — `mosquitto_acl_file.dll`:**
     - **ACL** stands for **Access Control List**. Even after a client logs in with a valid password, the ACL decides **which MQTT topics** that client may **publish (`write`)** or **subscribe (`read`)** to.
     - In Mosquitto `2.1.4`, **`mosquitto_acl_file.dll`** via `global_plugin` replaces the legacy deprecated `acl_file` directive.

### Hardened LAN Security Model (Least Privilege)

| Client Account | Username | Role & Permission | Allowed Topic Scope | Why |
|---|---|---|---|---|
| **Virtual ESP32** *(Velxio)* | `flight_simulator_esp32` | **Publisher** — **Publish only** (`write`) | `flight-simulator/controls/#` | Sends Pitch, Roll, Throttle, Brake — cannot read or interfere with other topics |
| **Flight Simulator** *(Browser)* | `flight_simulator_browser` | **Subscriber** — **Subscribe only** (`read`) | `flight-simulator/controls/#` | Receives hardware inputs — a browser session cannot spoof fake hardware publishes |

**Security rules enforced for this setup:**
1. **`listener_allow_anonymous false`** on both `1883` and `9001` — reject unauthenticated connections.
2. **Separate accounts** (`flight_simulator_esp32` vs. `flight_simulator_browser`). *(Currently sharing local test password `admin@123`; separate strong passwords recommended later.)*
3. **Topic-level ACL permissions** (`flight-simulator/controls/#` only).
4. **Interface binding:** WebSocket `9001` is bound strictly to `127.0.0.1` (local PC only); TCP `1883` is bound to `192.168.2.214`.
5. **Windows Firewall restriction (next hardening check):** Windows Defender Firewall popup was temporarily allowed for Private/Public networks during Step 13 debugging; tighten inbound rules so port `1883` only allows trusted LAN (`192.168.2.48` / `Private` profile) and remove Public-network exposure.
6. **No router port forwarding or public internet exposure.**
7. **TLS encryption** planned later before expanding outside the trusted development LAN.

### Applied `mosquitto.conf` Security & Listener Block (`C:\Program Files\Mosquitto\mosquitto.conf` — Active)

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
*(Validated via `mosquitto.exe -c ... --test-config` and active in the running `mosquitto` Windows service.)*

### Proposed Topic & Payload Contract

- **Topic:** `flight-simulator/controls/state` *(covered by ACL `flight-simulator/controls/#`)*
- **Payload (JSON):**
  ```json
  {
    "roll": 0.0,
    "pitch": 0.0,
    "throttle": 0.0,
    "brake": 0
  }
  ```

---

## 7. Velxio Local Network Gateway (`velxiogw`) & ESP32 Library Selection

### Why the Gateway Is Required (`Discovery — 2026-12-21`)

- Velxio's normal simulated Wi-Fi can access **public internet** brokers (such as `broker.hivemq.com` in Velxio's docs), **not** private services on your Windows PC or LAN (`192.168.2.214`).
- Before running the gateway, clicking **Run** in `http://192.168.2.48/editor` showed the Wi-Fi icon as **disconnected and unclickable**.
- **Velxio's Local Network Gateway (`velxiogw` `v0.1.2`)** solves this: it runs locally on your PC, binds to loopback only (`ws://127.0.0.1:9013`), requires a session pairing code so unauthorized pages/network hosts cannot connect, and bridges ESP32 network traffic directly through your workstation (`your LAN + localhost + internet`).
- **Hostname vs. Mosquitto IP detail:** Inside a sketch, `host.velxio.internal` resolves to the PC running `velxiogw`; however, because our Mosquitto TCP listener (`1883`) is bound strictly to **`192.168.2.214`** (not `127.0.0.1`), `mqtt_server` should target `192.168.2.214` (covered by `reach scope: your LAN`).
- **Pairing caveat still to verify:** Velxio's official documentation notes that gateway pairing in the hosted editor is a Maker-plan feature, so we still need to verify whether the mentor-hosted `192.168.2.48/editor` permits pairing once the code is entered.

### Setup, `--allow-origin` Fix & Troubleshooting (`C:\VelxioGateway\`)

1. **Download & extract:** Downloaded the Windows 64-bit `velxiogw` (`v0.1.2`) release ZIP and extracted **`C:\VelxioGateway\velxiogw.exe`** (`9.74 MB`).
2. **Initial launch (`.\velxiogw.exe`):**
   - Opened PowerShell in `C:\VelxioGateway` and ran `.\velxiogw.exe` (`ws://127.0.0.1:9013`, initial pairing code `568484`).
   - Verified the gateway HTTP status endpoint in Chrome at `http://127.0.0.1:9013/status`:
     ```json
     {"app": "velxiogw", "version": "0.1.2", "protocol": "picow-ws/1", "sessions": 0}
     ```
     (`sessions: 0` confirmed the gateway was alive and reachable locally, with no paired editor session yet.)
3. **Restart with `--allow-origin http://192.168.2.48` (Required for LAN-Hosted Editor):**
   - By default, `velxiogw` only trusts official Velxio origins (`velxio.dev`). Because our editor runs on the senior's Docker server at `http://192.168.2.48`, the gateway must explicitly allow that origin:
     ```powershell
     cd C:\VelxioGateway
     .\velxiogw.exe --allow-origin http://192.168.2.48
     ```
   - **Verified Output (`2026-12-21 16:29:52`):**
     ```text
     velxiogw 0.1.2 — Velxio IoT Network Gateway
       listening on   ws://127.0.0.1:9013
       pairing code   942619
       reach scope    your LAN + localhost + internet
       host alias     host.velxio.internal -> this machine
     Paste the pairing code into the Velxio WiFi panel. Ctrl+C to quit.
     16:29:52 INFO    websockets.server: server listening on 127.0.0.1:9013
     ```
4. **ESP32 `WiFi.h` Connection Test (`VERIFIED 2026-12-21`):**
   - Compiled cleanly for **ESP32 DevKit V1** (`esp32:esp32:esp32`, ESP-IDF v5, `velxio-sketch.bin` `0xc7800` bytes, `74%` free).
   - Serial Monitor confirmed virtual Wi-Fi association:
     ```text
     WiFi Connected Successfully!
     IP Address: 192.168.4.15
     Gateway: 192.168.4.2
     Signal Strength: -20 dBm
     ```
   - **Toolbar behavior once Wi-Fi connected:**
     - The toolbar Wi-Fi badge turned active/green and hovering displayed **`192.168.4.15`** (`"Click to open IoT gateway"`).
     - Clicking the Wi-Fi icon opened `http://192.168.2.48/api/gateway/a13be187-4ec9-41c2-ae05-a21f39287446::esp32/`, displaying **`No web server on this board`** *(expected — that URL reverse-proxies HTTP port 80 to the board, and our sketch does not run an HTTP web server; MQTT does not need port 80)*.
     - Refreshing the Docker-hosted `192.168.2.48/editor` tab discards unsaved workspace state unless saved/exported as `.vlx` (`Ctrl+S`) first.
5. **Exact Current Major Blocker — Cross-Subnet Routing & Missing Pairing UI (`2026-12-21`):**
   - **IP/Subnet mismatch observed:** Even though your Windows PC and the Velxio server share the `192.168.2.x` office LAN, the simulated ESP32 joins Velxio's isolated `192.168.4.x` virtual Wi-Fi network:

     | Device | IP Address | Network / Role |
     |---|---|---|
     | **Windows PC (Mosquitto Broker)** | `192.168.2.214` | Office LAN (`192.168.2.x/24`), listens on `1883` TCP & `127.0.0.1:9001` WS |
     | **Velxio Server** | `192.168.2.48` | Office LAN (`192.168.2.x/24`), hosts Docker Velxio editor |
     | **Simulated ESP32** | `192.168.4.15` | Velxio virtual Wi-Fi (`192.168.4.x`) |
     | **ESP32-Reported Gateway** | `192.168.4.2` | Virtual Wi-Fi gateway inside Velxio |

   - **Pairing UI missing on `192.168.2.48/editor`:** Official Velxio docs describe a split-button caret beside the Wi-Fi icon opening the Wi-Fi panel with a **`velxiogw` pairing code** field (`Maker-plan` feature). On `192.168.2.48/editor`, there is **no dropdown caret**, clicking the icon opens `.../api/gateway/...::esp32/` (`No web server on this board`), **Account** only shows language settings, and `127.0.0.1:9013/status` still reports **`sessions: 0`** *(the earlier `16:26:19` `401 Unauthorized` / `bad pairing code` log came from probing `127.0.0.1:9013` directly without pairing)*.
   - **6 Questions Pending Clarification With Velxio Server Administrator (`192.168.2.48`):**
     1. **Wi-Fi pairing:** Where is the `velxiogw` pairing code entered in our LAN-hosted Velxio editor, or what is the exact pairing procedure on `192.168.2.48`?
     2. **Gateway functionality:** Does the ESP32 simulation communicate through the local `velxiogw` gateway, or solely through Velxio's internal `192.168.4.x` virtual network?
     3. **External LAN access:** Can the simulated ESP32 (`192.168.4.15`) reach devices outside its virtual Wi-Fi network — specifically our Windows PC at **`192.168.2.214:1883`**?
     4. **MQTT support:** Can we use `WiFi.h` + `PubSubClient` from inside Velxio to connect directly to an external Mosquitto broker on the LAN?
     5. **Target address / routing:** If LAN access is supported, should the sketch connect to **`192.168.2.214`**, **`host.velxio.internal`**, or another gateway-provided address?
     6. **Internal docs/examples:** Is there any internal example or documentation for ESP32-to-local-PC communication on this `192.168.2.48` deployment?

### Velxio Library Manager Selection & Execution Status

| Library | Version / Author | Current Status / Decision |
|---|---|---|
| **`PubSubClient`** | `v2.8` (Nick O'Leary) | **Added (`In project`)** — primary MQTT client matching Velxio docs |
| `MQTT` | `v2.6.0` (Joel Gähwiler) | Also shown `In project` in Library Manager *(left untouched; code will `#include <PubSubClient.h>` only)* |
| `WiFi` | Built-in | Verified working (`192.168.4.15` on `Velxio-GUEST`) |

**Updated Phase 4 execution sequence:**
1. Run `.\velxiogw.exe --allow-origin http://192.168.2.48` (`pairing code 942619`, `/status` `sessions: 0`) — **Done (`2026-12-21`)**
2. Add **`PubSubClient` (`2.8`)** in Library Manager — **Done (`2026-12-21`)**
3. Connect ESP32 `WiFi.h` (`192.168.4.15`, `Gateway: 192.168.4.2`) and verify toolbar behavior — **Done (`2026-12-21`)**
4. **Confirm with senior/admin** whether `192.168.2.48/editor` supports `velxiogw` pairing (or permits direct LAN TCP egress from `192.168.2.48` container to `192.168.2.214:1883`) — **Blocked / Next**
5. Add `PubSubClient` publish code targeting `192.168.2.214:1883` *(and rotate previously exposed `admin@123` MQTT credential)* and verify live sensor delivery into Mosquitto — **Pending**

---

## 8. Flight Simulator Integration Contract (`d:\Aircraft-simulator-3d\src\controls\`)

The existing control pipeline in [`src/controls/`](../../src/controls/) is already structured to accept an additional input source cleanly without breaking keyboard/mouse operation. *(No MQTT client library or adapter file exists in the repository yet.)*

### Existing Hooks Verified in Code

1. **Axis Arbitration — [`src/controls/axisOwnership.js`](../../src/controls/axisOwnership.js):**
   - Tracks `owners = { elevator: null, aileron: null, rudder: null }`.
   - Exports `claimAxis(axis, who)`, `releaseAxis(axis, who)`, `ownsAxis(axis, who)`, `holdsAxis(axis, who)`, `axisOwners()`.
   - [`src/controls/InputManager.js`](../../src/controls/InputManager.js) already checks ownership under `OWNER = 'keyboard'`.
   - **Adapter rule:** Claim `elevator` and `aileron` under an owner ID such as `'velxio-mqtt'` only while non-zero (outside deadzone) or actively moved, and call `releaseAxis(...)` when centered/idle or disconnected so keyboard `W/S/A/D` can take back control immediately.
2. **Single Authoritative Write Path — [`src/controls/aircraftControls.js`](../../src/controls/aircraftControls.js):**
   - Exports `setControls(patch)` and `setControl(key, value)`.
   - `setControls(patch)` forwards `patch` to `simulation.setControls(patch)` (JSBSim Web Worker) and mirrors `MIRRORED` keys (`'throttle'`, `'mixture'`, `'flap'`, `'parkingBrake'`, `'brake'`, `'elevatorTrim'`, `'magnetos'`, `'starter'`, `'gear'`) into `useSimStore` for HUD sliders and cockpit UI sync.

### Important Integration Edge Cases to Guard in the Future Adapter

- **Throttle fighting prevention:** `axisOwnership.js` only arbitrates `elevator`, `aileron`, and `rudder`—not `throttle`. The future MQTT adapter must cache `lastHardwareThrottle` and only call `setControls({ throttle })` when `Math.abs(newThrottle - lastHardwareThrottle) > 0.015`, so keyboard `↑`/`↓` and the HUD throttle slider are not overwritten 30 times a second when the Velxio throttle knob is untouched.
- **Disconnect / stale timeout safety:** If no MQTT message arrives within a watchdog window (e.g. `1500 ms`) or the WebSocket closes, release claimed axes and reset momentary `brake` to `0`.
- **Startup center check:** Warn or ignore initial `roll`/`pitch` at `-1.0` if knobs in Velxio have not yet been centered from their `0` default.

---

## 9. Hardware Communication Roadmap & Verification Ledger

| Phase / Milestone | Description | Status | Evidence / Notes |
|---|---|---|---|
| **Phase 0 (Archive) — Arduino Uno Prototype** | 3 potentiometers (`A0/A1/A2`) + brake button (`D2` `INPUT_PULLUP`) + `Serial` (`9600`) | **Completed & Verified (`2026-12-18`)** | Verified in Velxio Serial Monitor (`Flight_Simulator_Hardware_Emulator_v1.vlx`) |
| **Phase 1 — Virtual Hardware Creation (ESP32)** | ESP32 DevKit V1 in Velxio: `GPIO 32/33/34` (`ADC1`) + `GPIO 4` (`INPUT_PULLUP`) + `3V3` + 12-bit normalized `Serial` (`115200`) | **Completed & Verified (`2026-12-21`)** | Hardware breadboard + Serial output tested by developer |
| **Phase 2 — Install & Configure Eclipse Mosquitto** | Install Mosquitto `2.1.4` on `192.168.2.214`, configure `1883` (TCP LAN) + `9001` (Local WebSocket), `listener_allow_anonymous false`, auth (`mosquitto_password_file.dll`) + ACL (`mosquitto_acl_file.dll`), and Firewall | **Completed (`2026-12-21`)** *(Firewall tightening queued)* | Service **`Running`**, `Get-NetTCPConnection` verified `192.168.2.214:1883` + `127.0.0.1:9001` `Listen`; remaining hygiene: restrict Firewall popup from Public network to `192.168.2.48` LAN & rotate exposed `admin@123` test password |
| **Phase 3 — Test MQTT Independently** | Verify authenticated publish/subscribe routing (`mosquitto_pub`/`mosquitto_sub`, or MQTTX/Explorer) | **Verified via CLI (`2026-12-21`)** | `flight_simulator_esp32` → `flight-simulator/controls/pitch 0.75` → `flight_simulator_browser` succeeded end-to-end; remaining axes (`roll`, `throttle`, `brake`) & WS `9001` check optional before Phase 5 |
| **Phase 4 — Velxio Gateway (`velxiogw`) & ESP32 MQTT Integration** | Bridge Velxio (`192.168.2.48`) to Mosquitto (`192.168.2.214:1883`), connect ESP32 `WiFi.h` + `PubSubClient` `2.8`, and publish live hardware readings | **Blocked / Awaiting Admin (`2026-12-21`)** | ESP32 `WiFi.h` compiled (`0xc7800` bytes) & connected (`192.168.4.15`); `velxiogw` running (`sessions: 0`), but `192.168.2.48/editor` lacks Wi-Fi pairing caret (`No web server on this board` on port 80 is expected); awaiting admin confirmation on gateway pairing / LAN TCP egress |
| **Phase 5 — Browser Integration** | Connect the Flight Simulator browser app to Mosquitto over WebSockets (`ws://127.0.0.1:9001` via **MQTT.js**) | **Not Started** | Zero MQTT packages/code in `package.json` or `src/` as of `2026-12-21` |
| **Phase 6 — Aircraft Control Integration** | Map received values through a new `src/controls/` adapter into `axisOwnership.js` + `aircraftControls.js` → JSBSim + cockpit sync | **Not Started** | Integration contract documented in §8; keyboard/mouse behaviour preserved |

---

## 10. Component Status Snapshot (`2026-12-21` End-of-Day R&D Handoff)

| Component | Status |
|---|---|
| Virtual hardware circuit (ESP32 + 3 pots + brake button) | **Created & Verified** |
| ESP32 control-reading & normalization code | **Compiled & Running** |
| Analog (`GPIO 32/33/34`) & button (`GPIO 4`) readings | **Verified** |
| ESP32 virtual Wi-Fi connection (`192.168.4.15`, `Velxio-GUEST`) | **Connected** |
| Local Velxio Gateway (`velxiogw` `0.1.2` on `127.0.0.1:9013`) | **Running** |
| Velxio Gateway pairing with `192.168.2.48/editor` | **Unresolved** *(awaiting admin)* |
| Mosquitto broker (`2.1.4`, auth + ACL, `1883` + `9001`, CLI pub/sub) | **Running & Verified** |
| ESP32-to-Mosquitto (`192.168.2.214:1883`) communication | **Not Verified** *(blocked on network routing)* |
| Browser-to-Mosquitto (`ws://127.0.0.1:9001`) communication | **Pending** |
| Flight Simulator hardware integration (`src/controls/`) | **Not Started** |

**Executive summary for senior/mentor:** The hardware prototype (`GPIO 32/33/34/4`), ESP32 virtual Wi-Fi connection (`192.168.4.15`), and authenticated Windows Mosquitto broker (`192.168.2.214:1883` + `127.0.0.1:9001`) all work **individually**. What remains unproven is bridging the simulated ESP32 (`192.168.4.x`) across to the Windows Mosquitto broker (`192.168.2.214`)—either via `velxiogw` pairing or direct container-to-LAN routing—before implementing the Flight Simulator browser WebSocket adapter.
