/**
 * User-facing content definitions for the four Avionix Landing navigation pages:
 * Features, Aircraft, World, and Hardware.
 *
 * Written strictly for pilots and end users — zero internal filenames,
 * developer diagnostics, or test metrics.
 */

export const SUBPAGE_NAV_ITEMS = [
  { id: 'features', label: 'Features', href: '#/features' },
  { id: 'aircraft', label: 'Aircraft', href: '#/aircraft' },
  { id: 'world', label: 'World', href: '#/world' },
  { id: 'hardware', label: 'Hardware', href: '#/hardware' },
];

export const FEATURE_CARDS = [
  {
    id: 'terrain',
    badge: 'Scenery',
    title: 'Real-World Terrain & Cities',
    image: '/ui/real-world-location.png',
    alt: 'Aerial view of real-world terrain, coastline, and 3D buildings around an airfield',
    description:
      'Fly over global elevation terrain, crisp satellite imagery, and 3D buildings and trees placed around every airfield—from coastal flats to steep mountain valleys.',
    highlights: ['Global elevation meshes', 'Satellite ground imagery', '3D airfield buildings & trees'],
  },
  {
    id: 'cockpit',
    badge: 'Physics & Deck',
    title: 'Authentic Flight Physics & 3D Cockpit',
    image: '/ui/cockpit.png',
    alt: 'Interactive 3D Cessna 172S cockpit with dual glass displays, yoke, and switches',
    description:
      'Experience responsive aerodynamic flight dynamics with stalls, ground effect, mixture leaning, and flaps—paired with a clickable 3D cockpit, trim wheel, magnetos, and dual G1000 / Six-Pack instrumentation.',
    highlights: ['Interactive yoke, levers & switches', 'Stall, flap & mixture response', 'Dual G1000-style & standby dials'],
  },
  {
    id: 'weather',
    badge: 'Atmosphere',
    title: 'Live Weather & Dynamic Sky',
    image: '/ui/live%20weather.png',
    alt: 'Dynamic clouds and real-time weather atmosphere over the runway',
    description:
      'Encounter real-time METAR wind, visibility, layered clouds, and turbulence—plus seamless day, golden twilight, and night cycles synchronized to each airport’s local sun position.',
    highlights: ['Real-time wind, gusts & visibility', 'Layered clouds & precipitation', 'True solar day / dusk / night'],
  },
  {
    id: 'lighting',
    badge: 'Airfield Ops',
    title: 'Real-World Runway Lighting & PCL',
    image: '/ui/runway-lighting.png',
    alt: 'Illuminated runway edge lights, approach lighting, and PAPI glidepath at dusk',
    description:
      'Fly approaches using FAA/ICAO runway edge, threshold, displaced-threshold red/white lights, PAPI glidepath indicators, sequenced approach flashers, and Pilot-Controlled Lighting via radio mic clicks on 122.800.',
    highlights: ['PAPI 3° glidepath cues', 'Displaced-threshold color zones', '3 / 5 / 7 mic-click PCL'],
  },
  {
    id: 'atc',
    badge: 'Traffic & Radio',
    title: 'Live ATC, CTAF & AI Traffic',
    image: '/ui/atc.jpeg',
    alt: 'Control tower view with runway status lights and active circuit traffic',
    description:
      'Work with tower clearances, Runway Status Lights, red stop bars, and backup light-gun signals at major airports—or self-announce on CTAF alongside live AI circuit traffic at regional fields.',
    highlights: ['Occupancy-gated tower clearances', 'Backup tower light-gun signals', 'Self-separating circuit traffic'],
  },
  {
    id: 'telemetry',
    badge: 'Avionics',
    title: 'Live Telemetry & Instruments',
    image: '/ui/telemetry.png',
    alt: 'Precision telemetry readout and six-pack instrument gauges',
    description:
      'Monitor precision airspeed, altitude, vertical speed, heading, angle of attack, load factor, and engine RPM—with a 2-axis autopilot supporting HDG, NAV, ALT, and VS modes.',
    highlights: ['Zero-jitter numeric readouts', 'One-click QNH altimeter sync', '2-axis HDG / NAV / ALT / VS autopilot'],
  },
  {
    id: 'instructor',
    badge: 'Coaching',
    title: 'Live Flight Instructor & Checklists',
    image: '/ui/live-instructions.png',
    alt: 'On-screen flight instructor guidance banner over the cockpit approach view',
    description:
      'Build real piloting habits with a phase-aware flight coach guiding startup, taxi, takeoff, pattern waypoints, and landing flare—backed by interactive, live-verified cockpit checklists.',
    highlights: ['Startup-to-shutdown coaching', 'Visual pattern route on MFD', 'Live state-verified checklists'],
  },
  {
    id: 'failures',
    badge: 'Training',
    title: 'System Failures & Emergency Training',
    image: '/ui/failure.png',
    alt: 'Warning annunciators and emergency failure practice panel',
    description:
      'Sharpen your scan and decision-making by injecting mid-flight engine, electrical, pitot-static, and instrument failures—with instant annunciator cues and realistic system consequences.',
    highlights: ['Engine & alternator faults', 'Blocked pitot / static freezes', 'Hysteresis warning annunciators'],
  },
];

export const C172_SPECS = [
  { label: 'Powerplant', value: '180 HP Lycoming IO-360-L2A' },
  { label: 'Fuel Capacity', value: '56 US gal (53 gal usable)' },
  { label: 'Cruise Speed', value: '122–124 KTAS (typical)' },
  { label: 'Service Ceiling', value: '14,000 ft MSL' },
  { label: 'Avionics Suite', value: 'Dual G1000-style + Six-Pack' },
  { label: 'Autopilot', value: '2-Axis (ROL / HDG / NAV / ALT / VS)' },
  { label: 'Best Glide (VG)', value: '68 KIAS' },
  { label: 'Max Flap Speed (VFE)', value: '85–110 KIAS' },
];

export const C172_HIGHLIGHTS = [
  'Fully interactive 3D yoke, rudder pedals, throttle, mixture, flap lever, trim wheel, magnetos, fuel selector, and avionics switches.',
  'Realistic exterior night lighting with red/green wingtip nav lights, strobes, rotating beacon, taxi beam, and landing light.',
  'Live PFD attitude, airspeed, barometric altimeter, heading bug, and MFD moving map paired with crisp standby analog dials.',
  'Procedural engine, wind, flap motor, switch click, and stall horn audio responding dynamically to flight state.',
];

export const UPCOMING_AIRCRAFT = [
  {
    id: 'b737-800',
    name: 'Boeing 737-800',
    category: 'Narrow-Body Airliner',
    summary: 'Twin-engine short-to-medium-haul commercial workhorse built for high-altitude jet procedures, FMC workflows, and busy towered hubs.',
    specs: [
      ['Engines', '2× CFM56-7B26'],
      ['Cruise Speed', 'Mach 0.785 (~450 KTAS)'],
      ['Range', '2,935 NM'],
      ['Ceiling', '41,000 ft MSL'],
    ],
  },
  {
    id: 'a320neo',
    name: 'Airbus A320neo',
    category: 'Next-Gen Jetliner',
    summary: 'Modern fly-by-wire single-aisle jetliner featuring high-efficiency geared turbofans, sidestick control feel, and sleek glass flight decks.',
    specs: [
      ['Engines', '2× LEAP-1A / PW1100G'],
      ['Cruise Speed', 'Mach 0.78 (~447 KTAS)'],
      ['Range', '3,400 NM'],
      ['Ceiling', '39,800 ft MSL'],
    ],
  },
  {
    id: 'f16',
    name: 'F-16 Fighting Falcon',
    category: 'Supersonic Multirole Fighter',
    summary: 'High-thrust bubble-canopy tactical jet designed for rapid climbs, aggressive aerobatics, canyon runs, and precision carrier-free landings.',
    specs: [
      ['Engine', '1× F110-GE-129 Afterburning'],
      ['Max Speed', 'Mach 2.0+ at altitude'],
      ['Ceiling', '50,000+ ft MSL'],
      ['Role', 'High-G Agility & Intercept'],
    ],
  },
];

export const WORLD_PILLARS = [
  {
    id: 'airports-hero',
    title: 'Real Global Terrain & Airfields',
    image: '/ui/airports.png',
    alt: 'Real-world runway and coastal landscape in Avionix',
    text: 'Every airfield sits on real-world elevation terrain with accurate runway headings, widths, displaced thresholds, taxiway layouts, and surrounding 3D buildings.',
  },
  {
    id: 'solar-cycle',
    title: 'True Solar Day / Twilight / Night',
    image: '/ui/day-night-cycle.png',
    alt: 'Day to night transition lighting across the runway horizon',
    text: 'Sun elevation and twilight colors compute live from each airport’s latitude, longitude, and local clock—triggering streetlights, cockpit glow, and runway lighting at dusk.',
  },
  {
    id: 'weather-atis',
    title: 'Live ATIS, AWOS & Local Weather',
    image: '/ui/live%20weather.png',
    alt: 'Live weather cloud deck above an active airfield',
    text: 'Towered fields broadcast recorded-style ATIS with an hourly information letter and runway in use, while general aviation fields transmit continuous automated AWOS weather.',
  },
  {
    id: 'ops-contrast',
    title: 'Towered ATC vs. Uncontrolled CTAF',
    image: '/ui/atc.jpeg',
    alt: 'Active airport tower and illuminated runway operations',
    text: 'Experience real airspace differences: request taxi, crossing, takeoff, and landing clearances at towered hubs, or self-announce and activate runway lights at non-towered fields.',
  },
];

export const WORLD_AIRPORTS = [
  {
    icao: 'KHAF',
    name: 'Half Moon Bay Airport',
    location: 'Half Moon Bay, California, USA',
    image: '/images/airports/khaf.jpg',
    elevation: '66 ft MSL',
    runways: '12/30 · 5,000 × 150 ft (1,524 × 46 m)',
    service: 'CTAF + PCL',
    serviceTone: 'ctaf',
    serviceDetail: 'Uncontrolled · AWOS & 122.800 Pilot-Controlled Lighting (3 / 5 / 7 clicks)',
    scenic: 'Rugged Pacific coastline, coastal fog banks, and sweeping ocean-side approaches just south of San Francisco.',
  },
  {
    icao: 'KSQL',
    name: 'San Carlos Airport',
    location: 'San Carlos, California, USA',
    image: '/images/airports/ksql.jpg',
    elevation: '5 ft MSL',
    runways: '12/30 · 2,621 × 75 ft (799 × 23 m)',
    service: 'CTAF + PCL',
    serviceTone: 'ctaf',
    serviceDetail: 'Uncontrolled · Automated weather & radio-activated runway lighting',
    scenic: 'Tight Bayfront runway bordered by marshes, coastal hills, and dense Silicon Valley shoreline scenery.',
  },
  {
    icao: 'KPAO',
    name: 'Palo Alto Airport',
    location: 'Palo Alto, California, USA',
    image: '/images/airports/kpao.jpg',
    elevation: '4 ft MSL',
    runways: '13/31 · 2,441 × 70 ft (744 × 21 m)',
    service: 'CTAF + PCL',
    serviceTone: 'ctaf',
    serviceDetail: 'Uncontrolled · Automated weather & Pilot-Controlled Lighting',
    scenic: 'Short, precision-rewarding GA strip hugging San Francisco Bay tidal flats—ideal for soft- and short-field practice.',
  },
  {
    icao: 'EGHI',
    name: 'Southampton Airport',
    location: 'Southampton, United Kingdom',
    image: '/images/airports/eghi.jpg',
    elevation: '44 ft MSL',
    runways: '02/20 · 5,645 × 119 ft (1,721 × 36 m)',
    service: 'Towered ATC',
    serviceTone: 'tower',
    serviceDetail: 'Towered · ATIS, occupancy-gated clearances, red stop bars & light-gun backup',
    scenic: 'Lush green Hampshire countryside, coastal river corridors, and classic UK regional airline operations.',
  },
  {
    icao: 'LOWI',
    name: 'Innsbruck Airport',
    location: 'Innsbruck, Tyrol, Austria',
    image: '/images/airports/lowi.jpg',
    elevation: '1,907 ft MSL',
    runways: '08/26 · 6,562 × 148 ft (2,000 × 45 m) · 08G/26G grass',
    service: 'Towered ATC',
    serviceTone: 'tower',
    serviceDetail: 'Towered · ATIS, high-res Austrian terrain orthophotos & mountain approach lights',
    scenic: 'Dramatic narrow Alpine valley ringed by towering peaks—demanding sharp descent planning and disciplined turns.',
  },
  {
    icao: 'OMDB',
    name: 'Dubai International Airport',
    location: 'Dubai, United Arab Emirates',
    image: '/images/airports/omdb.jpg',
    elevation: '62 ft MSL',
    runways: '12L/30R · 14,275 ft (4,351 m) · 12R/30L · 14,590 ft (4,447 m)',
    service: 'Towered ATC',
    serviceTone: 'tower',
    serviceDetail: 'Towered · Dual parallel runways, ATIS, displaced thresholds, stop bars & RWSL',
    scenic: 'Massive twin parallel runways, sweeping desert horizon, and dazzling city-glow night operations across the Gulf.',
  },
];

export const INPUT_OPTIONS = [
  {
    id: 'keyboard',
    badge: 'Zero Setup',
    title: 'Keyboard & Mouse',
    summary: 'Jump into the cockpit instantly on any laptop or desktop—with smooth spring-return flight keys, mouse head-look, and clickable 3D panel switches.',
    bullets: [
      'Pitch, roll, and rudder on W/S, A/D, Q/E with smooth exponential feel',
      'Throttle, mixture, trim, flaps, parking brake, and all 6 lighting switches',
      'Click or drag the 3D yoke, throttle, magnetos, fuel valve, and flap lever',
      'Switch anytime between Cockpit, Chase, Orbit, and Free cameras',
    ],
  },
  {
    id: 'usb',
    badge: 'Plug & Play',
    title: 'Physical USB Controllers',
    summary: 'Connect your favorite USB yoke, joystick, throttle quadrant, or rudder pedals straight through the browser with built-in center-arming safety.',
    bullets: [
      'Automatic deadzone smoothing to eliminate twitchy sensor jitter',
      'Center-arming protection prevents sudden nose dives when plugging in',
      'Hot-unplug safety releases held axes and stops starter cranking instantly',
      'Live preview and connection status inside Flight Setup → Hardware Controls',
    ],
  },
  {
    id: 'velxio',
    badge: 'Virtual Cockpit',
    title: 'Virtual ESP32 Hardware (Velxio & MQTT)',
    summary: 'Prototype and fly a complete physical-style cockpit panel on screen using virtual potentiometers, toggle switches, pushbuttons, and a rotary heading knob streamed over WebSocket.',
    bullets: [
      'Fly a multi-axis ESP32 control deck before buying any physical gear',
      'Maps pitch, roll, yaw, throttle, mixture, trim, flaps, brakes, master & magnetos',
      'Includes rotary heading-bug encoder with instant sync push-button',
      'Safe watchdog releases surfaces automatically if the stream pauses',
    ],
  },
];

export const ESP32_QUICK_STEPS = [
  {
    step: '01',
    title: 'Open Hardware Controls',
    text: 'On the Flight Setup screen (Choose Aircraft & Location), click the circular wrench button in the top-right corner.',
  },
  {
    step: '02',
    title: 'Choose Virtual or Physical Tab',
    text: 'Connect your local Velxio WebSocket bridge in Virtual Hardware, or plug in a USB controller under Physical Hardware.',
  },
  {
    step: '03',
    title: 'Center Sticks to Arm',
    text: 'Move roll, pitch, and yaw briefly near center to arm the axes safely—preventing unintended control deflections on load.',
  },
  {
    step: '04',
    title: 'Fly Hybrid Anytime',
    text: 'Use hardware, keyboard, and mouse together seamlessly. Whichever control moves last takes smooth ownership of that axis.',
  },
];
