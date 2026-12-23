# MQTT & Velxio Command Runbook (Start-to-Finish Reference)

> **Created:** `2026-12-22` · **Updated:** `2026-12-23`  
> **Companion Doc:** [`virtual-hardware-emulation.md`](virtual-hardware-emulation.md) (architecture, wiring rationale, `.dll` internals, and integration contract)  
> **Environment:** Windows PC (`192.168.2.214`) running **Eclipse Mosquitto `2.1.4`** + LAN Velxio server (`http://192.168.2.48/editor`) running **ESP32 DevKit V1** (`192.168.4.15`).

---

## Part A — Daily Startup & Live Verification Sequence (Use Every Time You Test)

Run these commands in order whenever you sit down to run or test the virtual hardware → Mosquitto pipeline:

### 1. Check (or Start) the Mosquitto Windows Service
*(Open **PowerShell as Administrator** if you need to start/restart the service.)*
```powershell
Get-Service mosquitto
```
- **If `Status` is `Stopped`:**
  ```powershell
  Start-Service mosquitto
  Get-Service mosquitto
  ```
- **Verify both configured ports are actively listening (`192.168.2.214:1883` and `127.0.0.1:9001`):**
  ```powershell
  Get-NetTCPConnection -State Listen |
  Where-Object { $_.LocalPort -in 1883, 9001 } |
  Select-Object LocalAddress, LocalPort, State
  ```
  Expected output:
  ```text
  LocalAddress  LocalPort  State
  ------------  ---------  -----
  127.0.0.1          9001 Listen
  192.168.2.214      1883 Listen
  ```

### 2. Start a Live MQTT Subscriber in PowerShell
*(Any normal PowerShell window works.)*
```powershell
cd "C:\Program Files\Mosquitto"
.\mosquitto_sub.exe -h 192.168.2.214 -p 1883 -u flight_simulator_browser -P "<BROWSER_MQTT_PASSWORD>" -t "flight-simulator/controls/#" -v
```
- **Why `-h 192.168.2.214` (and NOT `127.0.0.1`):** Port `1883` is bound strictly to `192.168.2.214`; connecting to `127.0.0.1:1883` returns `actively refused`.
- **Why `-P` is required:** `mosquitto_sub.exe` does **not** prompt interactively for a password; omitting `-P` returns `Connection Refused: not authorised`.
- **Why `-v`:** Prints both the topic name and payload (e.g., `flight-simulator/controls/state {"roll":...}`).

### 3. Run the ESP32 Publisher in Velxio (`http://192.168.2.48/editor`)
1. Open `http://192.168.2.48/editor` and load your active `.vlx` project — **`Velxio/esp32-full-cessna-controls-v2.vlx`** (`16` controls, `PubSubClient` `v2.8`, `delay(35)`).
2. Press **Run** (Play) and watch Velxio's bottom-right **Serial Output** panel:
   - `WiFi connected!` · `IP: 192.168.4.15`
   - `Connecting to MQTT... MQTT connected!`
   - `[PUB OK] {"roll":...,"pitch":...,"throttle":...,"rudder":...,"mixture":...,"elevatorTrim":...,"brake":0,"flapsButton":0,"parkingBrake":1,"masterSwitch":1,"avionicsSwitch":1,"magnetosButton":0,"starterButton":0,"fuelSelectorButton":0,"encoderPosition":0,"encoderButton":0}`
3. Confirm the PowerShell `mosquitto_sub.exe` window (run from `C:\Program Files\Mosquitto`) receives live JSON messages as you move the pots, switches, buttons, and KY-040 curved rotation arrows.
4. *(Arming reminder in the simulator)*: Centre **both** Roll and Pitch pots within `±0.25` of `0` at the same time once so `Axes ARMED` activates.

### 4. Optional — Manual CLI Publisher Test (Without Velxio)
```powershell
cd "C:\Program Files\Mosquitto"
.\mosquitto_pub.exe -h 192.168.2.214 -p 1883 -u flight_simulator_esp32 -P "<ESP32_MQTT_PASSWORD>" -t "flight-simulator/controls/pitch" -m "0.75"
```
Your subscriber window should immediately print `flight-simulator/controls/pitch 0.75`.

---

## Part B — Complete First-Time Setup Sequence (Steps 1 to 18)

Follow this exact sequence if rebuilding the Mosquitto broker + Velxio ESP32 setup from scratch on Windows:

### Step 1 — Verify Network Reachability & LAN IP
```powershell
ipconfig
ping 192.168.2.48
```
- Confirm your active Ethernet IPv4 (`192.168.2.214`, subnet `255.255.255.0`, gateway `192.168.2.1`) shares `192.168.2.x` with the Velxio server (`192.168.2.48`).

### Step 2 — Inspect Installed Mosquitto Binary & Windows Service
```powershell
cd "C:\Program Files\mosquitto"
.\mosquitto.exe -h
Get-Service mosquitto
sc.exe qc mosquitto
```
- Confirms version (`2.1.4`), CLI options (`-c`, `-v`, `--test-config`), and Windows service mode (`"C:\Program Files\Mosquitto\mosquitto.exe" run` under `LocalSystem`).

### Step 3 — Confirm Active `mosquitto.conf` Location via `MOSQUITTO_DIR`
```powershell
[Environment]::GetEnvironmentVariable("MOSQUITTO_DIR", "Machine")
Test-Path "C:\Program Files\Mosquitto\mosquitto.conf"
Get-ChildItem "C:\Program Files\Mosquitto" -Filter "*.conf"
```
- Confirms the Windows service loads `C:\Program Files\Mosquitto\mosquitto.conf`.

### Step 4 — Back Up `mosquitto.conf` (Administrator PowerShell)
```powershell
Copy-Item `
"C:\Program Files\Mosquitto\mosquitto.conf" `
"C:\Program Files\Mosquitto\mosquitto.conf.backup"

Test-Path "C:\Program Files\Mosquitto\mosquitto.conf.backup"
```

### Step 5 — Check Config Header & Existing Active Directives
```powershell
Get-Content "C:\Program Files\Mosquitto\mosquitto.conf" -TotalCount 35

Select-String `
-Path "C:\Program Files\Mosquitto\mosquitto.conf" `
-Pattern '^\s*(per_listener_settings|listener|port|bind_address|allow_anonymous|listener_allow_anonymous|password_file|acl_file|include_dir|plugin_load|plugin_use|log_dest)\b'
```
- Expect **no matches** on a fresh install so new listeners/plugins won't collide with existing rules.

### Step 6 — Verify Auth Tools, CLI Clients & Mosquitto `2.1.4` `.dll` Plugins
```powershell
Test-Path "C:\Program Files\Mosquitto\mosquitto_passwd.exe"
Test-Path "C:\Program Files\Mosquitto\mosquitto_pub.exe"
Test-Path "C:\Program Files\Mosquitto\mosquitto_sub.exe"
Get-ChildItem "C:\Program Files\Mosquitto" -Filter "*password*.dll"
Get-ChildItem "C:\Program Files\Mosquitto" -Filter "*acl*.dll"
Get-ChildItem "C:\Program Files\Mosquitto" -Directory
```
- Expect `True` for all three `.exe` checks plus `mosquitto_password_file.dll` and `mosquitto_acl_file.dll`.

### Step 7 — Create & Restrict `C:\ProgramData\Mosquitto\` (Administrator PowerShell)
```powershell
New-Item -ItemType Directory -Force -Path "C:\ProgramData\Mosquitto"
icacls "C:\ProgramData\Mosquitto" /inheritance:r
icacls "C:\ProgramData\Mosquitto" /grant:r "SYSTEM:(OI)(CI)F" "Administrators:(OI)(CI)F"
```
- Removes inherited permissions (`/inheritance:r`) and grants Full Control exclusively to `SYSTEM` (so the `LocalSystem` Mosquitto service can read security files) and `Administrators`.

### Step 8 — Create Separate MQTT Accounts & Fix `passwords.txt` `SYSTEM` Read Access
```powershell
# 1. Create ESP32 publisher account (-c creates a NEW file)
& "C:\Program Files\Mosquitto\mosquitto_passwd.exe" `
-c "C:\ProgramData\Mosquitto\passwords.txt" `
flight_simulator_esp32

# 2. Append Browser subscriber account (DO NOT use -c or it overwrites account 1)
& "C:\Program Files\Mosquitto\mosquitto_passwd.exe" `
"C:\ProgramData\Mosquitto\passwords.txt" `
flight_simulator_browser

# 3. CRITICAL FIX: Grant SYSTEM read access on passwords.txt
# (mosquitto_passwd.exe sets an explicit user-only ACL; without this, the LocalSystem service stops silently!)
icacls "C:\ProgramData\Mosquitto\passwords.txt" /grant "SYSTEM:(R)"
icacls "C:\ProgramData\Mosquitto\passwords.txt"
```

### Step 9 — Create Least-Privilege ACL Rules (`aclfile.txt`)
```powershell
@"
user flight_simulator_esp32
topic write flight-simulator/controls/#

user flight_simulator_browser
topic read flight-simulator/controls/#
"@ | Set-Content -Encoding ascii "C:\ProgramData\Mosquitto\aclfile.txt"

Get-Content "C:\ProgramData\Mosquitto\aclfile.txt"
Get-ChildItem "C:\ProgramData\Mosquitto"
icacls "C:\ProgramData\Mosquitto"
icacls "C:\ProgramData\Mosquitto\aclfile.txt"
```
- `-Encoding ascii` prevents UTF-16 / BOM parser errors in Mosquitto.

### Step 10 — Append Auth Plugins & Dual Listeners to `mosquitto.conf`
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
```

### Step 11 — Validate Config Syntax & Start the Service
```powershell
& "C:\Program Files\Mosquitto\mosquitto.exe" `
-c "C:\Program Files\Mosquitto\mosquitto.conf" `
--test-config

Restart-Service mosquitto
Get-Service mosquitto

Get-NetTCPConnection -State Listen |
Where-Object { $_.LocalPort -in 1883, 9001 } |
Select-Object LocalAddress, LocalPort, State
```
- `--test-config` must print `Configuration file is OK.`
- `Get-Service mosquitto` must show `Running`.

### Step 12 — Verify Authentication Rejection & CLI Pub/Sub
```powershell
# 1. Confirm unauthenticated connection is rejected ("Connection Refused: not authorised"):
& "C:\Program Files\Mosquitto\mosquitto_sub.exe" `
-h 192.168.2.214 -p 1883 -u flight_simulator_browser -t "flight-simulator/controls/#" -v

# 2. Start authenticated subscriber (leave open):
& "C:\Program Files\Mosquitto\mosquitto_sub.exe" `
-h 192.168.2.214 -p 1883 -u flight_simulator_browser -P "yourPasswordHere" -t "flight-simulator/controls/#" -v

# 3. Publish test message from another PowerShell window:
& "C:\Program Files\Mosquitto\mosquitto_pub.exe" `
-h 192.168.2.214 -p 1883 -u flight_simulator_esp32 -P "yourPasswordHere" -t "flight-simulator/controls/pitch" -m "0.75"
```

### Step 13 — Velxio Direct TCP Connectivity Test Sketch (Diagnostic Check)
Run this minimal `WiFi.h` + `WiFiClient` check inside Velxio if you ever need to confirm `192.168.2.48` → `192.168.2.214:1883` network reachability without `PubSubClient`:
```cpp
#include <WiFi.h>

const char* ssid = "Velxio-GUEST";
const char* brokerIP = "192.168.2.214";
const int brokerPort = 1883;

void setup() {
  Serial.begin(115200);
  WiFi.begin(ssid);
  Serial.print("Connecting to Wi-Fi");
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }
  Serial.println("\nWi-Fi connected!");
  Serial.print("ESP32 IP: ");
  Serial.println(WiFi.localIP());

  WiFiClient client;
  Serial.println("Testing connection to Mosquitto...");
  if (client.connect(brokerIP, brokerPort)) {
    Serial.println("SUCCESS: ESP32 can reach Mosquitto!");
    client.stop();
  } else {
    Serial.println("FAILED: ESP32 cannot reach Mosquitto directly.");
  }
}

void loop() {}
```

### Step 14 — Active Velxio ESP32 Virtual Hardware + MQTT Publisher Sketch (4 Controls Baseline)
*(Saved in `Velxio/asp32-mqttConnect.vlx`; requires **`PubSubClient` `v2.8`** added in Velxio Library Manager.)*
```cpp
#include <WiFi.h>
#include <PubSubClient.h>

const char* WIFI_SSID     = "Velxio-GUEST";
const char* MQTT_BROKER   = "192.168.2.214";
const int   MQTT_PORT     = 1883;
const char* MQTT_USERNAME = "flight_simulator_esp32";
const char* MQTT_PASSWORD = "<ESP32_MQTT_PASSWORD>"; // Set locally in Velxio; rotate & never commit
const char* MQTT_TOPIC    = "flight-simulator/controls/state";

const int rollPin     = 32; // ADC1 (safe with WiFi.h)
const int pitchPin    = 33; // ADC1 (safe with WiFi.h)
const int throttlePin = 34; // ADC1 input-only (safe with WiFi.h)
const int brakePin    = 4;  // Digital INPUT_PULLUP (wire button diagonally)

WiFiClient wifiClient;
PubSubClient mqttClient(wifiClient);

void connectWiFi() {
  Serial.println("\nConnecting to Velxio WiFi...");
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID);
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }
  Serial.println("\nWiFi Connected!");
  Serial.print("ESP32 IP: ");
  Serial.println(WiFi.localIP());
}

void connectMQTT() {
  while (!mqttClient.connected()) {
    Serial.println("Connecting to Mosquitto...");
    if (mqttClient.connect("flight-simulator-esp32", MQTT_USERNAME, MQTT_PASSWORD)) {
      Serial.println("MQTT Connected Successfully!");
    } else {
      Serial.print("MQTT connection failed. State: ");
      Serial.println(mqttClient.state());
      Serial.println("Retrying in 3 seconds...");
      delay(3000);
    }
  }
}

void setup() {
  Serial.begin(115200);
  analogReadResolution(12);
  pinMode(brakePin, INPUT_PULLUP);
  connectWiFi();
  mqttClient.setServer(MQTT_BROKER, MQTT_PORT);
  connectMQTT();
}

void loop() {
  if (WiFi.status() != WL_CONNECTED) connectWiFi();
  if (!mqttClient.connected()) connectMQTT();
  mqttClient.loop();

  int rollRaw     = analogRead(rollPin);
  int pitchRaw    = analogRead(pitchPin);
  int throttleRaw = analogRead(throttlePin);
  int brake       = digitalRead(brakePin) == LOW ? 1 : 0;

  float roll     = constrain((rollRaw - 2048) / 2048.0, -1.0, 1.0);
  float pitch    = constrain((pitchRaw - 2048) / 2048.0, -1.0, 1.0);
  float throttle = constrain(throttleRaw / 4095.0, 0.0, 1.0);

  char payload[160];
  snprintf(payload, sizeof(payload),
    "{\"roll\":%.3f,\"pitch\":%.3f,\"throttle\":%.3f,\"brake\":%d}",
    roll, pitch, throttle, brake);

  bool published = mqttClient.publish(MQTT_TOPIC, payload);
  if (published) {
    Serial.print("MQTT Published: ");
    Serial.println(payload);
  } else {
    Serial.println("MQTT Publish Failed!");
  }
  delay(200);
}
```

### Step 15 — Expanded 8-Control Tier-2 ESP32 Sketch (Superseded by Step 16)
*(Saved in `Velxio/esp32-roll-pitch-throttle-brake-rudder-trim-flap-v1.vlx`. Uses `ADC1` pins `32/33/34/35/36/39` + `D4`/`D18` diagonal `INPUT_PULLUP`.)*
```cpp
// Additional Tier-2 pins beyond Step 14:
const int rudderPin  = 35; // ADC1_CH7 (-1..+1)
const int mixturePin = 36; // VP / ADC1_CH0 (0..1)
const int trimPin    = 39; // VN / ADC1_CH3 (-1..+1)
const int flapsPin   = 18; // Digital INPUT_PULLUP (diagonal wiring)
```

### Step 16 — Final 16-Control Tier-3 ESP32 Sketch (`Velxio/esp32-full-cessna-controls-v2.vlx`)
*(Active full Cessna 172S virtual hardware panel. Requires `PubSubClient` `v2.8`.)*
```cpp
// 6 ADC1 Pots (WiFi.h safe)
const int rollPin     = 32; // -1..+1
const int pitchPin    = 33; // -1..+1
const int throttlePin = 34; //  0..1 (input-only)
const int rudderPin   = 35; // -1..+1 (input-only)
const int mixturePin  = 36; // VP, 0..1 (input-only)
const int trimPin     = 39; // VN, -1..+1 (input-only)

// 5 Diagonal Pushbuttons (INPUT_PULLUP, LOW -> 1)
const int brakePin        = 4;
const int flapsPin        = 18;
const int magnetosPin     = 19;
const int starterPin      = 21;
const int fuelSelectorPin = 22;

// 3 Slide Switches (INPUT_PULLUP, pin 2 -> GPIO, pin 1 -> GND, keep rotation: 0 in Velxio)
const int parkingBrakePin   = 23;
const int masterSwitchPin   = 27;
const int avionicsSwitchPin = 13;

// KY-040 Rotary Encoder (CLK uses attachInterrupt CHANGE) + Status LED
const int encoderCLK = 14;
const int encoderDT  = 25;
const int encoderSW  = 26;
const int ledPin     = 16; // + 220 ohm resistor -> GND

// setup():
//   mqttClient.setBufferSize(512); // REQUIRED for 16-field payload (>256B default)
//   mqttClient.setServer(MQTT_BROKER, MQTT_PORT);
//   attachInterrupt(digitalPinToInterrupt(encoderCLK), readEncoderISR, CHANGE);

// loop():
//   delay(35); // ~28 Hz publish cadence (Serial status throttled to 250 ms / ~4 Hz)
//   Payload published to "flight-simulator/controls/state":
//   {"roll":%.3f,"pitch":%.3f,"throttle":%.3f,"rudder":%.3f,"mixture":%.3f,"elevatorTrim":%.3f,
//    "brake":%d,"flapsButton":%d,"parkingBrake":%d,"masterSwitch":%d,"avionicsSwitch":%d,
//    "magnetosButton":%d,"starterButton":%d,"fuelSelectorButton":%d,
//    "encoderPosition":%ld,"encoderButton":%d}
```

### Step 17 — Run Flight Simulator Hardware Tests & Dev Server (`d:\Aircraft-simulator-3d`)
```powershell
# Run hardware mapper unit tests (43/43 passing):
node --test "scripts/hardware-test/unit/*.test.mjs"

# Run browser + JSBSim hardware control-path check (outside sandbox / normal PowerShell):
node scripts/hardware-test/verify-hardware-control-path.mjs

# Start simulator dev server (http://localhost:5173):
npm run dev

# If Vite HMR ever throws a stale error (e.g. "toggle is not defined") after panel edits:
Remove-Item -Recurse -Force "node_modules\.vite"
npm run dev
```

---

## Part C — Troubleshooting, Firewall Hygiene & Optional Gateway Commands

### 1. Diagnose When `Restart-Service mosquitto` Stays `Stopped`
```powershell
# Run manually in foreground to print plugin/socket errors:
& "C:\Program Files\Mosquitto\mosquitto.exe" `
-c "C:\Program Files\Mosquitto\mosquitto.conf" `
-v

# Check Service Control Manager exit code & properties:
sc.exe queryex mosquitto
Get-CimInstance Win32_Service -Filter "Name='mosquitto'" |
Format-List Name, State, StartName, PathName, ExitCode, ServiceSpecificExitCode

# Check Windows Event Logs (last 10–30 minutes):
Get-WinEvent -FilterHashtable @{
    LogName = 'System'
    ProviderName = 'Service Control Manager'
    StartTime = (Get-Date).AddMinutes(-10)
} -ErrorAction SilentlyContinue |
Select-Object -First 10 TimeCreated, Id, Message | Format-List

Get-WinEvent -FilterHashtable @{
    LogName = 'Application'
    StartTime = (Get-Date).AddMinutes(-30)
} -ErrorAction SilentlyContinue |
Where-Object { $_.ProviderName -match 'Mosquitto|Application Error|Windows Error Reporting' } |
Select-Object -First 10 TimeCreated, ProviderName, Id, Message | Format-List
```

### 2. Rotate Exposed MQTT Passwords (Recommended Hygiene)
```powershell
& "C:\Program Files\Mosquitto\mosquitto_passwd.exe" "C:\ProgramData\Mosquitto\passwords.txt" flight_simulator_esp32
& "C:\Program Files\Mosquitto\mosquitto_passwd.exe" "C:\ProgramData\Mosquitto\passwords.txt" flight_simulator_browser
Restart-Service mosquitto
```
*(After rotating `flight_simulator_esp32`, update `MQTT_PASSWORD` locally inside Velxio's `sketch.ino`.)*

### 3. Tighten Windows Firewall to Trusted LAN Only (Administrator PowerShell)
```powershell
New-NetFirewallRule `
  -DisplayName "Mosquitto MQTT from Velxio LAN" `
  -Direction Inbound `
  -Protocol TCP `
  -LocalPort 1883 `
  -RemoteAddress 192.168.2.48 `
  -Action Allow `
  -Profile Private
```
*(Also remove any overly broad Public-network allow rule created during the initial firewall popup.)*

### 4. Optional — Velxio IoT Network Gateway (`velxiogw`, NOT Needed for `192.168.2.48` Direct LAN)
Kept for reference only (required if using public `velxio.dev` rather than LAN-hosted `192.168.2.48`):
```powershell
cd C:\VelxioGateway
.\velxiogw.exe --allow-origin http://192.168.2.48
```
Health check URL in browser: `http://127.0.0.1:9013/status`
