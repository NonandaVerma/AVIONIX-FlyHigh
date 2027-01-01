/**
 * HUD dock icons.
 *
 * Inline SVG rather than an icon font or a package: there are eleven of them,
 * they are each a dozen path commands, and a font would add a network
 * request and a flash of wrong glyphs to a screen that is already waiting on
 * terrain tiles.
 *
 * All drawn on a 24x24 grid with `currentColor` strokes so one CSS rule
 * controls every icon's colour, and all tuned to read at 18 px inside the
 * circular badge — the size they are actually used at, not the size they
 * look best at in isolation.
 */

const base = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.9,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
};

/** Airspeed/attitude dial — flight telemetry. */
export const IconTelemetry = (p) => (
  <svg {...base} {...p}><circle cx="12" cy="12" r="9" /><path d="M12 12 16 8" /><path d="M12 3v2M21 12h-2M12 21v-2M3 12h2" /></svg>
);

/** Cloud with wind streaks — live weather. */
export const IconWeather = (p) => (
  <svg {...base} {...p}><path d="M7 17h9a3.5 3.5 0 0 0 .4-7A5 5 0 0 0 7 11a3 3 0 0 0 0 6Z" /><path d="M3 20h8M5 13H3" /></svg>
);

/** Speaker — audio mixer. */
export const IconAudio = (p) => (
  <svg {...base} {...p}><path d="M4 9v6h3.5L13 19V5L7.5 9H4Z" /><path d="M16.5 9.5a3.5 3.5 0 0 1 0 5M19 7a7 7 0 0 1 0 10" /></svg>
);

/** Clipboard with a tick — checklists. */
export const IconChecklist = (p) => (
  <svg {...base} {...p}><path d="M9 4h6v3H9z" /><path d="M15 5.5h2.5A1.5 1.5 0 0 1 19 7v12a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19V7a1.5 1.5 0 0 1 1.5-1.5H9" /><path d="m8.5 13 2 2 4-4.5" /></svg>
);

/** Yoke — flight controls. */
export const IconControls = (p) => (
  <svg {...base} {...p}><circle cx="12" cy="12" r="7.5" /><path d="M4.8 9.5h14.4M12 12v7.5" /></svg>
);

/** Control tower over a runway — the airfield. */
export const IconAirfield = (p) => (
  <svg {...base} {...p}><path d="M9 21V9l3-5 3 5v12" /><path d="M9 11h6" /><path d="M3 21h18" /><path d="M6.5 21l1-4M17.5 21l-1-4" /></svg>
);

/** Heading compass — autopilot. */
export const IconAutopilot = (p) => (
  <svg {...base} {...p}><circle cx="12" cy="12" r="9" /><path d="m15 9-2.2 5.2L7.6 16.4 9.8 11.2 15 9Z" /></svg>
);

/** Warning triangle — failures. */
export const IconFailures = (p) => (
  <svg {...base} {...p}><path d="M12 4.2 21 19.5H3L12 4.2Z" /><path d="M12 10v4" /><circle cx="12" cy="16.8" r="0.6" fill="currentColor" /></svg>
);

/** Microchip — the hardware link. */
export const IconHardware = (p) => (
  <svg {...base} {...p}><rect x="7.5" y="7.5" width="9" height="9" rx="1.5" /><path d="M10 4v3.5M14 4v3.5M10 16.5V20M14 16.5V20M4 10h3.5M4 14h3.5M16.5 10H20M16.5 14H20" /></svg>
);

/** Keyboard — shortcut reference. */
export const IconKeyboard = (p) => (
  <svg {...base} {...p}><rect x="2.5" y="6.5" width="19" height="11" rx="2" /><path d="M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M6 13.6h.01M9.5 13.6h5M18 13.6h.01" /></svg>
);

/** Headset — the flight instructor. */
export const IconInstructor = (p) => (
  <svg {...base} {...p}><path d="M4.5 15v-3a7.5 7.5 0 0 1 15 0v3" /><path d="M4.5 14h2a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1h-1a1 1 0 0 1-1-1v-4ZM19.5 14h-2a1 1 0 0 0-1 1v3a1 1 0 0 0 1 1h1a1 1 0 0 0 1-1v-4Z" /><path d="M16.5 19v.5a2 2 0 0 1-2 2H12" /></svg>
);

/** Close — the drawer dismiss. */
export const IconClose = (p) => (
  <svg {...base} {...p}><path d="m6.5 6.5 11 11M17.5 6.5l-11 11" /></svg>
);

/** Wind streaks — wind & airspeed rows. */
export const IconWind = (p) => (
  <svg {...base} {...p}><path d="M3 8h11.5a2.5 2.5 0 1 0-2.5-2.5" /><path d="M3 12h15.5a2.5 2.5 0 1 1-2.5 2.5" /><path d="M3 16h8.5a2 2 0 1 1-2 2" /></svg>
);

/** Radio tower / wave — COM, NAV, ATIS & ATC rows. */
export const IconRadio = (p) => (
  <svg {...base} {...p}><circle cx="12" cy="12" r="2" fill="currentColor" /><path d="M7.8 16.2a6 6 0 0 1 0-8.4M16.2 7.8a6 6 0 0 1 0 8.4" /><path d="M4.9 19.1a10 10 0 0 1 0-14.2M19.1 4.9a10 10 0 0 1 0 14.2" /></svg>
);

/** Light bulb — exterior/panel & runway lighting. */
export const IconLight = (p) => (
  <svg {...base} {...p}><path d="M9 18h6M10 21h4" /><path d="M12 3a6 6 0 0 0-3.5 10.9c.7.5 1.1 1.2 1.2 2.1h4.6c.1-.9.5-1.6 1.2-2.1A6 6 0 0 0 12 3Z" /></svg>
);

/** Camera lens — view mode selector. */
export const IconCamera = (p) => (
  <svg {...base} {...p}><path d="M4 8.5A1.5 1.5 0 0 1 5.5 7H8l1.5-2h5L16 7h2.5A1.5 1.5 0 0 1 20 8.5v9A1.5 1.5 0 0 1 18.5 19h-13A1.5 1.5 0 0 1 4 17.5v-9Z" /><circle cx="12" cy="13" r="3.2" /></svg>
);

/** Sliders — throttle, mixture, and flight-control axes. */
export const IconSliders = (p) => (
  <svg {...base} {...p}><path d="M4 7h10M18 7h2M4 12h4M12 12h8M4 17h12M20 17h0" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="18" cy="17" r="2" /></svg>
);

/** Power ring — engine start/stop. */
export const IconPower = (p) => (
  <svg {...base} {...p}><path d="M12 3v8" /><path d="M7 6.3a7.5 7.5 0 1 0 10 0" /></svg>
);
