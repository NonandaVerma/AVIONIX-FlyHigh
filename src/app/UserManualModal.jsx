/**
 * Pilot User Manual Modal (opened from bottom-right Book button on Screen 2).
 *
 * Documents every implemented feature, weather/METAR quality code, telemetry
 * readout, keyboard binding, lighting rule, camera view, and hardware option
 * strictly matching the live codebase.
 */
import { useEffect, useState } from 'react';
import { AXIS_KEYS, HOLD_KEYS, ACTION_KEYS } from '../controls/keyBindings.js';

const mIcon = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.9,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
};

const MANUAL_ICONS = {
  weather: (p) => <svg {...mIcon} {...p}><path d="M7 17h9.5a3.5 3.5 0 0 0 .3-7A5 5 0 0 0 7 11a3 3 0 0 0 0 6Z" /><path d="M3 20h9" /></svg>,
  telemetry: (p) => <svg {...mIcon} {...p}><circle cx="12" cy="12" r="9" /><path d="m12 12 4-4M12 3v2M21 12h-2M12 21v-2M3 12h2" /></svg>,
  physics: (p) => <svg {...mIcon} {...p}><path d="m21 6-6.5 4.2-6-1.8-1.4 1.4 4.8 2.8-2.8 2.2-2.2-.5-1 1 2.2 1.6 1.6 2.2 1-1-.5-2.2 2.2-2.8 2.8 4.8 1.4-1.4-1.8-6L21 6Z" /></svg>,
  controls: (p) => <svg {...mIcon} {...p}><rect x="2.5" y="6.5" width="19" height="11" rx="2" /><path d="M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M8.5 14h7" /></svg>,
  daynight: (p) => <svg {...mIcon} {...p}><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M18.7 5.3l-1.8 1.8M7.1 16.9l-1.8 1.8" /></svg>,
  lighting: (p) => <svg {...mIcon} {...p}><path d="M12 3v3M5.6 5.6l2.1 2.1M18.4 5.6l-2.1 2.1" /><path d="M8 21l2.5-10h3L16 21M6 21h12" /></svg>,
  cameras: (p) => <svg {...mIcon} {...p}><path d="M4 8.5A1.5 1.5 0 0 1 5.5 7H8l1.5-2h5L16 7h2.5A1.5 1.5 0 0 1 20 8.5v9A1.5 1.5 0 0 1 18.5 19h-13A1.5 1.5 0 0 1 4 17.5v-9Z" /><circle cx="12" cy="13" r="3.2" /></svg>,
  hardware: (p) => <svg {...mIcon} {...p}><rect x="7" y="7" width="10" height="10" rx="1.5" /><path d="M10 3.5V7M14 3.5V7M10 17v3.5M14 17v3.5M3.5 10H7M3.5 14H7M17 10h3.5M17 14h3.5" /></svg>,
  book: (p) => <svg {...mIcon} {...p}><path d="M2 4h6a4 4 0 0 1 4 4v12a3 3 0 0 0-3-3H2z" /><path d="M22 4h-6a4 4 0 0 0-4 4v12a3 3 0 0 1 3-3h7z" /></svg>,
};

const MANUAL_SECTIONS = [
  {
    id: 'weather',
    title: 'Live Weather & METAR Codes',
    kicker: 'Open-Meteo + NOAA METAR / Upper Winds',
    intro: 'Every weather readout carries a provenance badge telling you where that exact number came from—never silently mixing real observations with fallback defaults.',
    blocks: [
      {
        heading: 'Data Quality Badges',
        items: [
          ['OBS (Observed)', 'Live real-world METAR observation from the nearest reporting station.'],
          ['FCST (Forecast)', 'Position-aware atmospheric model data from Open-Meteo.'],
          ['INTP (Interpolated)', 'Vertical/altitude interpolation (such as density altitude, wind shear, or aloft wind at aircraft level).'],
          ['STALE', 'Older cached observation retained cleanly when a refresh is delayed.'],
          ['SIM (Simulated)', 'Synthesised or test-injected atmosphere state.'],
          ['ISA (Fallback)', 'International Standard Atmosphere (15 °C, 1013 hPa) fallback when no feed is available.'],
        ],
      },
      {
        heading: 'Panel Fields & Flight Category',
        items: [
          ['VFR / MVFR / IFR / LIFR', 'Flight category badge derived from surface visibility (SM) and cloud ceiling (ft AGL).'],
          ['OAT / ISA Deviation', 'Outside Air Temperature (°C) and difference from standard ISA lapse rate.'],
          ['QNH (hPa / inHg)', 'Sea-level altimeter pressure setting—match your PFD/altimeter baro knob (; / \').'],
          ['Density Altitude', 'Pressure altitude corrected for non-standard temperature—higher density altitude reduces climb performance.'],
          ['Wind (ddd/kkGgg)', 'Direction wind blows FROM (true degrees) and speed in knots, with G for gusts.'],
        ],
      },
    ],
  },
  {
    id: 'telemetry',
    title: 'Live Telemetry & Instruments',
    kicker: 'JSBSim 120 Hz + G1000 & Six-Pack',
    intro: 'Flight data runs at 120 Hz inside the Web Worker and drives the Six-Pack gauges, G1000-style PFD/MFD moving map, and HUD Telemetry card.',
    blocks: [
      {
        heading: 'Primary Telemetry Abbreviations',
        items: [
          ['IAS / TAS / GS', 'Indicated Airspeed, True Airspeed, and Ground Speed (knots).'],
          ['ALT MSL / AGL', 'Altitude above Mean Sea Level and Above Ground Level (feet).'],
          ['VS (fpm)', 'Vertical Speed in feet per minute (climb + / descent −).'],
          ['HDG / Pitch / Bank', 'True magnetic/track heading (°), pitch attitude (°), and roll bank angle (°).'],
          ['Alpha & Load Factor', 'Wing angle of attack (°) and vertical G-load factor (g).'],
          ['RPM / Bus Volts', 'Propeller engine speed and electrical bus voltage (Battery Master M + Alternator).'],
        ],
      },
    ],
  },
  {
    id: 'physics',
    title: 'Flight Physics, Instructor & Autopilot',
    kicker: 'Cessna 172S Nav III · KAP 140 2-Axis',
    intro: 'Built on compiled JSBSim aerodynamics with realistic stall warnings, engine/mixture physics, flaps, trim, live pattern coaching, and a 2-axis autopilot.',
    blocks: [
      {
        heading: 'Autopilot & Flight Coach',
        items: [
          ['Z — Engage / Disengage', 'Master toggle for the KAP 140 2-axis autopilot (roll + pitch servos; rudder stays manual).'],
          ['X — Lateral Mode', 'Cycles ROL / HDG (tracks heading bug , / .) / NAV (tracks MFD GPS Direct-To).'],
          ['U — Vertical Mode', 'Cycles PIT / ALT hold / VS mode.'],
          ['Pilot Override', 'Moving pitch or roll via keyboard, Velxio, or USB yoke automatically disconnects the autopilot cleanly.'],
          ['Live CFI Instructor', 'Read-only HUD coach tracking startup, taxi hold-shorts, pattern waypoints, PAPI glidepath, dark-field PCL reminders, flare, and rollout.'],
        ],
      },
    ],
  },
  {
    id: 'controls',
    title: 'Keyboard & Mouse Controls',
    kicker: 'Physical Key Mapping (Works Always)',
    intro: 'Keyboard and mouse always remain active—even alongside external Velxio or USB hardware.',
    blocks: [
      {
        heading: 'Primary Flight Axes & Hold Keys',
        items: [
          ...Object.values(AXIS_KEYS).map((k) => [k.label, k.name]),
          ...Object.values(HOLD_KEYS).map((k) => [k.label, k.name]),
        ],
      },
      {
        heading: 'Switches, Lights, Radio & Views',
        items: [
          ['Enter', ACTION_KEYS.keyMic.name],
          ['G / P / Space', 'Cycle Flaps · Parking Brake · Pause'],
          ['M / V / N / O', 'Master · Avionics · Fuel Selector · Magnetos'],
          ['L / Y / 0 / \\ / ` / /', 'Panel · Beacon · Nav · Strobe · Taxi · Landing lights'],
          ['C / J / H / T', 'Camera · Instrument Strip · Hide HUD · Terrain'],
          ['[ / ] · ; / \' · , / .', 'MFD Map Range · Altimeter Baro · Heading Bug'],
        ],
      },
    ],
  },
  {
    id: 'daynight',
    title: 'Live Day/Night & Solar Cycle',
    kicker: 'Astronomical Sun Elevation + LMT Clock',
    intro: 'Sky colours, cockpit glow, airfield lights, and city windows follow the actual solar elevation at each airport’s latitude, longitude, and weather timestamp.',
    blocks: [
      {
        heading: 'Time Bar Phases (Bottom-Right HUD)',
        items: [
          ['LMT (Local Mean Time)', 'Derived directly from airport longitude (honestly labelled LMT rather than political timezones).'],
          ['DAY', 'Sun above the horizon; runway lights stay off during daylight.'],
          ['CIVIL / NAUTICAL / ASTRO TWILIGHT', 'Progressive dusk/dawn transition ramps as the sun dips below 0° / −6° / −12°.'],
          ['NIGHT', 'Full darkness with stars, lit city streetlights, illuminated signs, and airfield lighting.'],
        ],
      },
    ],
  },
  {
    id: 'lighting',
    title: 'Airport Lighting, PCL & Radio',
    kicker: 'FAA AC 150/5340-30 & ICAO Annex 14',
    intro: 'Runway lighting acts as a pilot communication protocol: every airport installs only the equipment it truly carries, plus live Pilot-Controlled Lighting (PCL), ATIS/AWOS, and RWSL.',
    blocks: [
      {
        heading: 'Visual Signals & Meanings',
        items: [
          ['Edge & Caution Lights', 'White along runway sides; amber caution in final 2,000 ft; red pre-threshold toward arriving aircraft.'],
          ['Threshold & Runway End', 'Green threshold bar marks usable landing start (relocated inward on displaced thresholds); red marks pavement end.'],
          ['PAPI (P2 / P4 at 3.0°)', '2-light or 4-light boxes coloured live from the aircraft: equal white/red split = On Slope, all white = High, all red = Low.'],
          ['REIL & ALS ("Rabbit")', 'Synchronized white threshold strobes (REIL) and sequenced inward-running MALSR / ALSF-2 approach flashers.'],
          ['Wig-Wags & Airfield Signs', 'Alternating yellow hold-short guard lights beside Red Mandatory, Yellow Direction, Black/Yellow Location, and Distance-Remaining signs.'],
          ['PCL (Enter 3× / 5× / 7×)', 'At unattended fields (KHAF/KSQL/KPAO), tune COM1 to 122.800 and key mic 3× Low, 5× Med, or 7× High (15-min timer).'],
          ['ATIS / AWOS & RWSL', 'Tune COM1 to hear/read automated weather & active runway, while red RWSL (REL/THL) warn of runway traffic occupancy.'],
        ],
      },
    ],
  },
  {
    id: 'cameras',
    title: 'Camera Views & Scenery',
    kicker: '4 Views · Terrarium DEM + OSM 3D World',
    intro: 'Six real airfields (KHAF, KSQL, KPAO, EGHI, LOWI, OMDB) rendered with AWS Terrarium elevation, satellite imagery, and OpenStreetMap buildings, taxiways, and trees.',
    blocks: [
      {
        heading: 'Available Cameras (Press C or Click HUD)',
        items: [
          ['Cockpit', 'Inside the 3D Cessna 172S deck with working yoke, switches, Six-Pack, and G1000 displays.'],
          ['Chase', 'External behind-aircraft view with the HUD Six-Pack strip across the bottom.'],
          ['Orbit', 'Drag-rotatable external camera around your Cessna in flight or on the ramp.'],
          ['Free', 'Unconstrained explorer view for inspecting runways, approach lights, and scenery.'],
        ],
      },
    ],
  },
  {
    id: 'hardware',
    title: 'Hardware Support (Virtual, USB & Keyboard)',
    kicker: 'Hybrid Axis Ownership',
    intro: 'Connect hardware optionally through the top-right Tools icon before entering the cockpit. If none is configured, Keyboard & Mouse fly cleanly with zero clutter.',
    blocks: [
      {
        heading: 'Supported Control Paths',
        items: [
          ['Keyboard & Mouse', 'Default zero-setup flight controls; HUD hardware panel stays hidden unless hardware is configured.'],
          ['Physical USB Hardware', 'Browser Gamepad API for USB yokes, throttles, and rudder pedals with deadzone & center-arming safety.'],
          ['Velxio Virtual ESP32 (MQTT)', 'Virtual potentiometers, switches, pushbuttons, and heading rotary encoder over local Mosquitto WebSocket (ws://127.0.0.1:9001).'],
        ],
      },
    ],
  },
];

export function UserManualModal({ onClose }) {
  const [sectionId, setSectionId] = useState(MANUAL_SECTIONS[0].id);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const active = MANUAL_SECTIONS.find((s) => s.id === sectionId) ?? MANUAL_SECTIONS[0];

  return (
    <div
      className="s2-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="s2-modal manual-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="manual-modal-title"
        data-testid="user-manual-dialog"
      >
        <div className="s2-modal-head">
          <div>
            <div className="s2-modal-kicker">PILOT FLIGHT MANUAL &amp; REFERENCE</div>
            <h2 id="manual-modal-title" className="s2-modal-title">AVIONIX User Manual</h2>
          </div>
          <button type="button" className="s2-close-btn" onClick={onClose} aria-label="Close User Manual" title="Close" data-testid="manual-modal-close">
            <svg className="s2-close-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        <div className="manual-layout">
          <nav className="manual-sidebar" aria-label="Manual topics">
            {MANUAL_SECTIONS.map((sec) => {
              const Icon = MANUAL_ICONS[sec.id] ?? MANUAL_ICONS.book;
              return (
                <button
                  key={sec.id}
                  type="button"
                  className={`manual-nav-btn${sec.id === active.id ? ' active' : ''}`}
                  onClick={() => setSectionId(sec.id)}
                  data-testid={`manual-tab-${sec.id}`}
                >
                  <span className="manual-nav-icon"><Icon /></span>
                  <span>{sec.title}</span>
                </button>
              );
            })}
          </nav>

          <section className="manual-content" aria-live="polite">
            {(() => {
              const ActiveIcon = MANUAL_ICONS[active.id] ?? MANUAL_ICONS.book;
              return (
                <div className="manual-sec-head">
                  <span className="manual-sec-icon"><ActiveIcon /></span>
                  <div>
                    <div className="manual-kicker">{active.kicker}</div>
                    <h3 className="manual-sec-title" style={{ margin: '2px 0 0' }}>{active.title}</h3>
                  </div>
                </div>
              );
            })()}
            <p className="manual-intro">{active.intro}</p>

            {active.blocks.map((blk) => {
              const BlockIcon = MANUAL_ICONS[active.id] ?? MANUAL_ICONS.book;
              return (
                <div key={blk.heading} className="manual-block">
                  <h4 className="manual-block-head">
                    <BlockIcon className="manual-block-icon" />
                    <span>{blk.heading}</span>
                  </h4>
                  <dl className="manual-dl">
                    {blk.items.map(([term, desc]) => (
                      <div key={term} className="manual-dl-row">
                        <dt>{term}</dt>
                        <dd>{desc}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              );
            })}
          </section>
        </div>
      </div>
    </div>
  );
}
