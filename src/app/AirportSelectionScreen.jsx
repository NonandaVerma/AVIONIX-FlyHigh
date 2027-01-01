/**
 * Screen 2 — Choose Aircraft & Location (AVIONIX Glass UI aligned with Screen 1).
 *
 * Mandatory pre-flight gate: both an Aircraft (currently Cessna 172S Skyhawk,
 * with interactive 3D showcase overlay) and a Departure Airport (6 verified
 * OurAirports fields with search + terrain imagery + rich terrain/runway
 * briefing overlay) must be selected before `Continue to Simulator` enables.
 *
 * Top-right circular button opens Hardware Controls (`Virtual Hardware` &
 * `Physical Hardware`); bottom-right opens the AVIONIX Pilot User Manual.
 */
import { useEffect, useMemo, useState } from 'react';
import { QUALITY } from '../environment/airportCatalogue.js';
import { DEFAULT_AIRPORT } from '../environment/airports.js';
import { buildAirportCards } from './airportSelectionModel.js';
import { AircraftPreview3D } from './AircraftPreview3D.jsx';
import { HardwareToolsModal } from './HardwareToolsModal.jsx';
import { UserManualModal } from './UserManualModal.jsx';
import { hardwareLink, LINK_STATUS } from '../controls/mqttAdapter.js';
import { gamepadLink, GAMEPAD_STATUS } from '../controls/gamepadAdapter.js';
import './airportSelection.css';

const AIRCRAFT_CATALOGUE = [
  {
    id: 'c172s',
    code: 'C172S',
    name: 'Cessna 172S Skyhawk',
    category: 'Single-Engine Piston',
    subtitle: 'Nav III · Lycoming IO-360 · 180 HP · JSBSim 120 Hz',
    thumb: '/ui/aircraft.png',
    specsSummary: '56 gal Fuel · 124 kt Cruise · G1000 + Six-Pack',
    flyable: true,
    details: {
      powerplant: 'Lycoming IO-360-L2A (180 HP @ 2,700 RPM)',
      propeller: 'Fixed-Pitch 2-Blade Metal (McCauley)',
      fuelCapacity: '56 gal Total / 53 gal Usable (336 lb)',
      cruiseSpeed: '124 kt TAS (75% Power)',
      stallSpeeds: '48 kt KIAS (Clean) · 40 kt KIAS (Full Flaps)',
      ceiling: '14,000 ft Service Ceiling · 2,550 lb MTOW',
      avionics: 'Garmin G1000 PFD/MFD + Six-Pack Standby + KAP 140 2-Axis AP',
      flightModel: 'Compiled JSBSim Aerodynamics @ 120 Hz (Web Worker)',
      controls: 'Keyboard & Mouse · USB Gamepad API · Velxio ESP32 MQTT',
    },
  },
  {
    id: 'b738',
    code: 'B738',
    name: 'Boeing 737-800',
    category: 'Commercial Jet',
    subtitle: 'Twin-Engine Narrowbody · Future Release',
    flyable: false,
    details: {
      powerplant: '2× CFM56-7B26 High-Bypass Turbofan (26,300 lbf)',
      propeller: 'Twin-Engine Jet',
      fuelCapacity: '6,875 US gal (46,063 lb)',
      cruiseSpeed: '453 kt TAS (Mach 0.785)',
      stallSpeeds: '122 kt Vref (Flaps 40°)',
      ceiling: '41,000 ft Service Ceiling · 174,200 lb MTOW',
      avionics: 'Dual FMC + Glass PFD/ND + Autothrottle',
      flightModel: 'Planned Future Release Expansion',
      controls: 'Not yet flyable in current release',
    },
  },
  {
    id: 'a320',
    code: 'A320',
    name: 'Airbus A320neo',
    category: 'Commercial Jet',
    subtitle: 'Fly-by-Wire Twinjet · Future Release',
    flyable: false,
    details: {
      powerplant: '2× CFM LEAP-1A / PW1100G Geared Turbofan',
      propeller: 'Twin-Engine Jet',
      fuelCapacity: '6,300 US gal (42,200 lb)',
      cruiseSpeed: '447 kt TAS (Mach 0.78)',
      stallSpeeds: '118 kt Vapp (Config Full)',
      ceiling: '39,800 ft Service Ceiling · 174,165 lb MTOW',
      avionics: 'EFIS / ECAM + Normal-Law Fly-by-Wire',
      flightModel: 'Planned Future Release Expansion',
      controls: 'Not yet flyable in current release',
    },
  },
  {
    id: 'f16',
    code: 'F16C',
    name: 'F-16 Fighting Falcon',
    category: 'Tactical Fighter',
    subtitle: 'Supersonic Multirole · Future Release',
    flyable: false,
    details: {
      powerplant: 'Pratt & Whitney F100-PW-229 Afterburning Turbofan',
      propeller: 'Single-Engine Afterburning Jet',
      fuelCapacity: '7,000 lb Internal + External Tanks',
      cruiseSpeed: 'Mach 2.02 Max · 576 kt Cruise',
      stallSpeeds: '9g Fly-by-Wire Envelope Limiter',
      ceiling: '50,000+ ft Service Ceiling · 42,300 lb MTOW',
      avionics: 'HUD + Multi-Function Displays + HOTAS',
      flightModel: 'Planned Future Release Expansion',
      controls: 'Not yet flyable in current release',
    },
  },
];

function CloseCrossIcon() {
  return (
    <svg className="s2-close-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

function AircraftCardThumb({ aircraft }) {
  if (aircraft.thumb) {
    return (
      <div className="s2-aircraft-thumb">
        <img src={aircraft.thumb} alt={aircraft.name} />
      </div>
    );
  }
  const isFighter = aircraft.id === 'f16';
  return (
    <div className="s2-aircraft-thumb is-silhouette" aria-hidden="true">
      {isFighter ? (
        <svg viewBox="0 0 64 36" className="s2-silhouette-svg" fill="currentColor">
          <path d="M58 18l-13-2.5L26 5l-5 1 7 10.5-15 1.5-5-4.5H5l2.5 4.5L5 22.5h3l5-4.5 15 1.5L21 30l5 1 19-10.5L58 18z" />
        </svg>
      ) : (
        <svg viewBox="0 0 64 36" className="s2-silhouette-svg" fill="currentColor">
          <path d="M57 18c0-1.4-2.5-2.6-6-2.8l-14-.7L22 4h-4l6.5 10.5-12 .5-5-4H4.5l2.5 7-2.5 7h3l5-4 12 .5L18 32h4l15-10.5 14-.7c3.5-.2 6-1.4 6-2.8z" />
        </svg>
      )}
      <span className="s2-silhouette-code">{aircraft.code}</span>
    </div>
  );
}

function AirportImage({ card }) {
  const [failed, setFailed] = useState(false);
  const src = card.imagery?.src;

  if (!src || failed) {
    return (
      <div className="airport-thumb is-fallback" role="img" aria-label={`No preview image available for ${card.name} (${card.icao})`}>
        <span className="fallback-icao">{card.icao}</span>
        <span className="fallback-caption">Terrain overview unavailable</span>
      </div>
    );
  }

  return (
    <div className="airport-thumb">
      <img
        src={src}
        alt={`Aerial terrain overview of ${card.name} (${card.icao})`}
        onError={() => setFailed(true)}
      />
    </div>
  );
}

function AircraftDetailsModal({ aircraft, isSelected, onSelect, onClose }) {
  const [preset, setPreset] = useState('iso');

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (!aircraft) return null;

  return (
    <div
      className="s2-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="s2-modal showcase-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="aircraft-showcase-title"
        data-testid="aircraft-details-dialog"
      >
        <div className="s2-modal-head">
          <div className="tools-head-title-wrap">
            <span className="tools-head-badge" aria-hidden="true">
              <svg className="tools-head-badge-svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M21 5.5c-.5-.5-1.5-.3-2.7.5l-4.5 3-7.6-2.3-1.4 1.4 5.9 3.2-3.4 2.4-2.4-.6-1.1 1.1 2.7 1.7 1.7 2.7 1.1-1.1-.6-2.4 2.4-3.4 3.2 5.9 1.4-1.4L14.5 9.7l3-4.5c.8-1.2 1-2.2.5-2.7z" />
              </svg>
            </span>
            <div>
              <div className="s2-modal-kicker">{aircraft.code} · {aircraft.category}</div>
              <h2 id="aircraft-showcase-title" className="s2-modal-title">{aircraft.name}</h2>
              <p className="details-sub">{aircraft.subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            className="s2-close-btn"
            onClick={onClose}
            aria-label="Close aircraft details"
            title="Close"
            data-testid="aircraft-modal-close"
          >
            <CloseCrossIcon />
          </button>
        </div>

        <div className="showcase-grid">
          <div className="showcase-visual-col">
            <div className="showcase-toolbar">
              <span className="showcase-toolbar-label">Interactive 3D Hangar</span>
              {aircraft.flyable && (
                <div className="showcase-presets" role="group" aria-label="Camera angle presets">
                  {[
                    ['iso', '3/4 View'],
                    ['front', 'Front'],
                    ['side', 'Side'],
                    ['top', 'Top'],
                  ].map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      className={`showcase-preset-btn${preset === id ? ' active' : ''}`}
                      onClick={() => setPreset(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <AircraftPreview3D aircraft={aircraft} variant="showcase" preset={preset} />
          </div>

          <div className="showcase-specs-col">
            <dl className="details-grid">
              <div className="details-row">
                <dt>Powerplant</dt>
                <dd>{aircraft.details.powerplant}</dd>
              </div>
              <div className="details-row">
                <dt>Fuel Capacity</dt>
                <dd>{aircraft.details.fuelCapacity}</dd>
              </div>
              <div className="details-row">
                <dt>Cruise Performance</dt>
                <dd>{aircraft.details.cruiseSpeed}</dd>
              </div>
              <div className="details-row">
                <dt>Stall / Approach</dt>
                <dd>{aircraft.details.stallSpeeds}</dd>
              </div>
              <div className="details-row">
                <dt>Envelope</dt>
                <dd>{aircraft.details.ceiling}</dd>
              </div>
              <div className="details-row">
                <dt>Avionics Suite</dt>
                <dd>{aircraft.details.avionics}</dd>
              </div>
              <div className="details-row">
                <dt>Flight Dynamics</dt>
                <dd>{aircraft.details.flightModel}</dd>
              </div>
              <div className="details-row">
                <dt>Supported Hardware</dt>
                <dd>{aircraft.details.controls}</dd>
              </div>
            </dl>

            <div className="showcase-actions">
              {aircraft.flyable ? (
                <button
                  type="button"
                  className="tools-btn-primary"
                  onClick={() => {
                    onSelect(aircraft.id);
                    onClose();
                  }}
                >
                  {isSelected ? 'Selected for Flight ✓' : 'Select This Aircraft'}
                </button>
              ) : (
                <span className="showcase-soon-note">Coming in a future expansion release</span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function AirportDetailsModal({ card, isSelected, onSelect, onClose }) {
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (!card) return null;
  const dispText =
    Number.isFinite(card.displacedLeFt) || Number.isFinite(card.displacedHeFt)
      ? `${card.displacedLeFt ?? 0} ft / ${card.displacedHeFt ?? 0} ft`
      : 'None / unrecorded (MISSING)';

  const headingMatch = card.headingsText?.match(/(\d+(?:\.\d+)?)°/);
  const rwyDeg = headingMatch ? Number(headingMatch[1]) : 0;

  return (
    <div
      className="s2-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="s2-modal showcase-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="details-title"
        data-testid="airport-details-dialog"
      >
        <div className="s2-modal-head">
          <div className="tools-head-title-wrap">
            <span className="tools-head-badge" aria-hidden="true">
              <svg className="tools-head-badge-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 21s-6-5.3-6-10a6 6 0 1 1 12 0c0 4.7-6 10-6 10z" />
                <circle cx="12" cy="11" r="2.2" />
              </svg>
            </span>
            <div>
              <div className="s2-modal-kicker">{card.icao}{card.iata ? ` / ${card.iata}` : ''} · Field Briefing &amp; Terrain Overview</div>
              <h2 id="details-title" className="s2-modal-title">{card.name}</h2>
              <p className="details-sub">{card.locationText}</p>
            </div>
          </div>
          <button
            type="button"
            className="s2-close-btn"
            onClick={onClose}
            aria-label="Close field details"
            title="Close"
          >
            <CloseCrossIcon />
          </button>
        </div>

        <div className="showcase-grid">
          <div className="showcase-visual-col">
            <div className="showcase-toolbar">
              <span className="showcase-toolbar-label">3D Aerial Terrain &amp; Runway Briefing</span>
              <button
                type="button"
                className={`showcase-preset-btn${zoomed ? ' active' : ''}`}
                onClick={() => setZoomed((z) => !z)}
              >
                {zoomed ? '1× Fit Terrain' : '1.4× Inspect Runway'}
              </button>
            </div>

            <div className={`airport-briefing-stage${zoomed ? ' is-zoomed' : ''}`}>
              {card.imagery?.src ? (
                <img
                  src={card.imagery.src}
                  alt={`3D aerial terrain view of ${card.name} (${card.icao})`}
                  className="airport-briefing-img"
                />
              ) : (
                <div className="airport-briefing-fallback">{card.icao} Terrain Overview</div>
              )}

              <div className="airport-briefing-hud">
                <div className="airport-compass-chip" title={`True heading ${card.headingsText}`}>
                  <svg viewBox="0 0 64 64" className="airport-compass-svg" aria-hidden="true">
                    <circle cx="32" cy="32" r="27" fill="rgba(5,16,40,0.75)" stroke="rgba(125,211,252,0.55)" strokeWidth="1.5" />
                    <text x="32" y="13" textAnchor="middle" fill="#7dd3fc" fontSize="8" fontWeight="700">N</text>
                    <g transform={`rotate(${rwyDeg} 32 32)`}>
                      <rect x="29" y="14" width="6" height="36" rx="2" fill="#ffffff" />
                      <line x1="32" y1="17" x2="32" y2="47" stroke="#0284c7" strokeWidth="1.4" strokeDasharray="3 3" />
                    </g>
                  </svg>
                  <div>
                    <div className="briefing-hud-kicker">{/^RWY\b/i.test(card.runwayDesignator) ? card.runwayDesignator : `RWY ${card.runwayDesignator}`}</div>
                    <div className="briefing-hud-val">{card.dimensions.cardLength}</div>
                    <div className="briefing-hud-sub">{card.elevation.text} · {card.surfaceText}</div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="showcase-specs-col">
            <dl className="details-grid">
              <div className="details-row">
                <dt>Airport Coordinates</dt>
                <dd>{card.coordsText}</dd>
              </div>
              <div className="details-row">
                <dt>Elevation &amp; Datum</dt>
                <dd>{card.elevation.detailText}</dd>
              </div>
              <div className="details-row">
                <dt>{card.runwayCount > 1 ? 'Published Runways' : 'Primary Runway'}</dt>
                <dd>
                  {card.runwayCount > 1
                    ? `${card.allRunwaysSummary} (${card.runwayCount} published records)`
                    : `${card.runwayDesignator} (${card.runwayCount} published record)`}
                </dd>
              </div>
              <div className="details-row">
                <dt>Dimensions</dt>
                <dd>
                  <span>{card.dimensions.primary}</span>
                  {card.dimensions.secondary && <span className="details-muted">{card.dimensions.secondary}</span>}
                </dd>
              </div>
              <div className="details-row">
                <dt>Surface &amp; Lighting</dt>
                <dd>{card.surfaceText} · {card.lighting.text}</dd>
              </div>
              <div className="details-row">
                <dt>True Headings &amp; Slope</dt>
                <dd>{card.headingsText} · Slope {card.slopeText}</dd>
              </div>
              <div className="details-row">
                <dt>Displaced Thresholds</dt>
                <dd>
                  {dispText}
                  {card.endpointConvention ? ` (${card.endpointConvention})` : ''}
                </dd>
              </div>
              <div className="details-row">
                <dt>Data Quality Status</dt>
                <dd>{card.qualitySummary.status} — {card.qualitySummary.badgeText}</dd>
              </div>
            </dl>

            {card.dimensions.disputedNote && (
              <div className="details-notice" role="note">
                {card.dimensions.disputedNote}
              </div>
            )}

            <div className="details-attrib">
              <div><strong>Catalogue Source:</strong> {card.attribution}</div>
              {card.imagery && (
                <div>
                  <strong>Overview Imagery:</strong> {card.imagery.source} · {card.imagery.license}
                </div>
              )}
            </div>

            <div className="showcase-actions">
              <button
                type="button"
                className="tools-btn-primary"
                onClick={() => {
                  onSelect(card.icao);
                  onClose();
                }}
              >
                {isSelected ? 'Selected Departure Field ✓' : `Select ${card.icao} for Departure`}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function AirportSelectionScreen({
  selectedIcao,
  selectedAircraftId = 'c172s',
  hardwareCardVisible = false,
  onSelectAirport,
  onSelectAircraft,
  onToggleHardwareCard,
  onBackHome,
  onConfirm,
  overlayMode = false,
}) {
  const cards = useMemo(() => buildAirportCards(), []);
  const [query, setQuery] = useState('');
  const [detailIcao, setDetailIcao] = useState(null);
  const [aircraftDetailId, setAircraftDetailId] = useState(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [mqttState, setMqttState] = useState(() => hardwareLink.snapshot().state);
  const [padStatus, setPadStatus] = useState(() => gamepadLink.snapshot().status);

  useEffect(() => {
    const offMqtt = hardwareLink.subscribe((s) => setMqttState(s.state));
    const offPad = gamepadLink.subscribe((s) => setPadStatus(s.status));
    return () => { offMqtt(); offPad(); };
  }, []);

  const filteredCards = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return cards;
    return cards.filter((c) => (
      c.icao.toLowerCase().includes(q)
      || c.name.toLowerCase().includes(q)
      || c.locationText.toLowerCase().includes(q)
    ));
  }, [cards, query]);

  const selectedAircraft = AIRCRAFT_CATALOGUE.find((a) => a.id === selectedAircraftId && a.flyable) ?? null;
  const detailAircraft = aircraftDetailId ? AIRCRAFT_CATALOGUE.find((a) => a.id === aircraftDetailId) ?? null : null;
  const selectedCard = cards.find((c) => c.icao === selectedIcao) ?? null;
  const detailCard = detailIcao ? cards.find((c) => c.icao === detailIcao) ?? null : null;
  const isNonDefaultEnv = Boolean(selectedCard && selectedCard.icao !== DEFAULT_AIRPORT.icao);
  const hasDisputedLength = selectedCard?.dimensions.quality === QUALITY.DISPUTED;

  const mqttConnected = mqttState === LINK_STATUS.CONNECTED || mqttState === LINK_STATUS.STALE;
  const padConnected = padStatus === GAMEPAD_STATUS.ACTIVE;
  const hasActiveHardware = mqttConnected || padConnected;

  const canContinue = Boolean(selectedAircraft && selectedCard);

  return (
    <main className={`airport-screen${overlayMode ? ' overlay-mode' : ''}`} data-testid="airport-selection-screen">
      <div className="s2-scrim" aria-hidden="true" />

      <div className="airport-shell">
        {/* Top Bar: Logo (Left) · Title (Center) · Circular Hardware Tools Button (Right) */}
        <header className="airport-header">
          <div className="s2-header-left">
            <button
              type="button"
              className="s2-logo-btn"
              onClick={onBackHome}
              title={overlayMode ? 'Return to Simulator' : 'Back to Home'}
              data-testid="s2-logo-home"
            >
              <img src="/ui/logo.png" alt="AVIONIX Flight Emulator" className="s2-logo-img" />
            </button>
          </div>

          <div className="s2-header-center">
            <div className="s2-eyebrow-row">
              <span className="s2-eyebrow-line" aria-hidden="true" />
              <span className="airport-brand">SETUP YOUR FLIGHT</span>
              <span className="s2-eyebrow-line" aria-hidden="true" />
            </div>
            <div className="s2-title-row">
              <span className="s2-slant-bars" aria-hidden="true">
                <span />
                <span />
              </span>
              <h1 className="airport-title">Choose Aircraft &amp; Location</h1>
            </div>
          </div>

          <div className="s2-header-right">
            <button
              type="button"
              className={`s2-circle-tool-btn${hasActiveHardware ? ' active' : ''}`}
              onClick={() => setToolsOpen(true)}
              data-testid="hardware-tools-btn"
              data-tooltip="Hardware Controls"
              title="Hardware Controls"
              aria-label="Hardware Controls"
            >
              <svg className="s2-circle-tool-svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M22.7 19l-9.1-9.1c.9-2.3.4-5-1.5-6.9-2-2-5-2.4-7.4-1.3L9 6 6 9 1.6 4.7C.4 7.1.9 10.1 2.9 12.1c1.9 1.9 4.6 2.4 6.9 1.5l9.1 9.1c.4.4 1 .4 1.4 0l2.3-2.3c.5-.4.5-1.1.1-1.4z" />
              </svg>
              {hasActiveHardware && <span className="s2-circle-tool-dot" aria-hidden="true" />}
            </button>
          </div>
        </header>

        {/* Center Split Workspace: Select Aircraft (Left) + Select Location (Right) */}
        <div className="s2-workspace">
          {/* LEFT: Aircraft Showcase & Fleet Selector */}
          <section className="s2-panel s2-aircraft-panel" aria-label="Select Aircraft">
            <div className="s2-panel-head">
              <div className="s2-panel-title-wrap">
                <span className="s2-panel-icon-ring" aria-hidden="true">
                  <svg className="s2-panel-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M21 5.5c-.5-.5-1.5-.3-2.7.5l-4.5 3-7.6-2.3-1.4 1.4 5.9 3.2-3.4 2.4-2.4-.6-1.1 1.1 2.7 1.7 1.7 2.7 1.1-1.1-.6-2.4 2.4-3.4 3.2 5.9 1.4-1.4L14.5 9.7l3-4.5c.8-1.2 1-2.2.5-2.7z" />
                  </svg>
                </span>
                <h2 className="s2-panel-title">Select Aircraft</h2>
              </div>
              <span className="s2-panel-badge">1 Flyable · {AIRCRAFT_CATALOGUE.length} Slots</span>
            </div>

            <div className="s2-panel-body">
              <div className="s2-fleet-list s2-fleet-list-vertical">
                {AIRCRAFT_CATALOGUE.map((ac) => {
                  const isSelected = ac.flyable && selectedAircraftId === ac.id;
                  return (
                    <button
                      key={ac.id}
                      type="button"
                      aria-pressed={isSelected}
                      data-testid={`aircraft-card-${ac.id}`}
                      className={`s2-fleet-item${isSelected ? ' selected' : ''}${!ac.flyable ? ' is-soon' : ''}`}
                      onClick={() => {
                        if (ac.flyable) onSelectAircraft?.(ac.id);
                        setAircraftDetailId(ac.id);
                      }}
                    >
                      <AircraftCardThumb aircraft={ac} />
                      <div className="s2-fleet-info">
                        <div className="s2-fleet-top">
                          <span className="s2-fleet-name">{ac.name}</span>
                          <span className="s2-fleet-code">{ac.code}</span>
                        </div>
                        <span className="s2-fleet-meta">{ac.category} · {ac.subtitle}</span>
                        <span className="s2-fleet-cta-hint">
                          {ac.flyable ? 'Click to view 3D model & specifications' : 'Preview upcoming specifications'}
                        </span>
                      </div>
                      {ac.flyable ? (
                        <span className={`s2-check-circle${isSelected ? ' checked' : ''}`} aria-hidden="true">
                          {isSelected ? '✓' : ''}
                        </span>
                      ) : (
                        <span className="s2-soon-pill">Soon</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          {/* RIGHT: Search & Departure Airport List */}
          <section className="s2-panel s2-location-panel" aria-label="Select Location">
            <div className="s2-panel-head">
              <div className="s2-panel-title-wrap">
                <span className="s2-panel-icon-ring" aria-hidden="true">
                  <svg className="s2-panel-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 21s-6-5.3-6-10a6 6 0 1 1 12 0c0 4.7-6 10-6 10z" />
                    <circle cx="12" cy="11" r="2.2" />
                  </svg>
                </span>
                <h2 className="s2-panel-title">Select Location</h2>
              </div>
              <span className="s2-panel-badge">{filteredCards.length} / {cards.length} Fields</span>
            </div>

            <div className="s2-panel-body">
              <div className="s2-search-wrap">
                <svg className="s2-search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <circle cx="11" cy="11" r="7" />
                  <path d="M20 20l-3.5-3.5" strokeLinecap="round" />
                </svg>
                <input
                  type="search"
                  className="s2-search-input"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search airport (e.g. KHAF, Dubai, Innsbruck)..."
                  aria-label="Search departure airports"
                  data-testid="airport-search-input"
                />
              </div>

              <div className="airport-grid" aria-label="Available departure airports">
                {filteredCards.map((card) => {
                  const isSelected = card.icao === selectedIcao;
                  const isDisputed = card.dimensions.quality === QUALITY.DISPUTED;

                  return (
                    <article
                      key={card.icao}
                      className={`airport-card${isSelected ? ' selected' : ''}`}
                    >
                      <button
                        type="button"
                        className="airport-card-main"
                        aria-pressed={isSelected}
                        data-testid={`airport-card-${card.icao}`}
                        onClick={() => onSelectAirport(card.icao)}
                      >
                        <AirportImage card={card} />

                        <div className="airport-card-body">
                          <div className="airport-identity">
                            <h3 className="airport-name">{card.name}</h3>
                            <p className="airport-meta">{card.icao} · {card.locationText}</p>
                          </div>

                          <dl className="airport-essentials">
                            <div className="essential-item">
                              <dt>Elevation</dt>
                              <dd>{card.elevation.text}</dd>
                            </div>
                            <div className="essential-item">
                              <dt>Runway</dt>
                              <dd>{card.runwayIdent}</dd>
                            </div>
                            <div className="essential-item essential-length">
                              <dt>
                                Length
                                {isDisputed && (
                                  <span
                                    className="disputed-pill"
                                    title={card.dimensions.disputedNote || 'Runway length unconfirmed against national AIP'}
                                  >
                                    Unconfirmed
                                  </span>
                                )}
                              </dt>
                              <dd>
                                <span>{card.dimensions.cardLength}</span>
                                {isDisputed && card.dimensions.secondary && (
                                  <span className="length-note">{card.dimensions.secondary}</span>
                                )}
                              </dd>
                            </div>
                          </dl>
                        </div>

                        <span className={`s2-check-circle s2-card-check${isSelected ? ' checked' : ''}`} aria-hidden="true">
                          {isSelected ? '✓' : ''}
                        </span>
                      </button>

                      <div className="airport-card-actions">
                        <button
                          type="button"
                          className="details-link"
                          data-testid={`airport-details-${card.icao}`}
                          onClick={() => setDetailIcao(card.icao)}
                        >
                          Field details
                        </button>
                      </div>
                    </article>
                  );
                })}

                {filteredCards.length === 0 && (
                  <div className="s2-empty-search">
                    No airports match "{query}". Clear search to view all {cards.length} airfields.
                  </div>
                )}
              </div>
            </div>
          </section>
        </div>

        {/* Bottom CTA & Summary Bar + Bottom-Right User Manual Book Button */}
        <footer className="airport-footer" data-testid="airport-selection-footer">
          <div className="selection-summary">
            {selectedCard && selectedAircraft ? (
              <>
                <div className="summary-primary">
                  <span className="summary-label">Ready:</span>{' '}
                  <strong>{selectedAircraft.name}</strong> at <strong>{selectedCard.name}</strong> ({selectedCard.icao})
                </div>
                {(isNonDefaultEnv || hasDisputedLength) && (
                  <p className="summary-note">
                    {isNonDefaultEnv && (
                      <span>
                        Initialises {selectedCard.icao} ({selectedCard.runwayDesignator}) terrain, runway, MFD map &amp; traffic.
                      </span>
                    )}
                    {hasDisputedLength && (
                      <span className="summary-disputed">
                        {' '}EGHI OurAirports length (1,887 m) differs from endpoint span (1,721 m) and is unconfirmed.
                      </span>
                    )}
                  </p>
                )}
              </>
            ) : (
              <div className="summary-empty">
                Select both an aircraft and a departure airport above to continue to the flight deck.
              </div>
            )}
          </div>

          <button
            type="button"
            className="continue-btn"
            data-testid="continue-to-simulator"
            disabled={!canContinue}
            onClick={() => {
              if (canContinue) onConfirm(selectedCard.record);
            }}
          >
            <span className="continue-btn-inner">
              <span>Continue to Simulator</span>
              <svg className="continue-play-icon" viewBox="0 0 14 16" fill="currentColor" aria-hidden="true">
                <path d="M1 1.5v13L13 8 1 1.5z" />
              </svg>
            </span>
          </button>

          <button
            type="button"
            className="s2-circle-tool-btn s2-manual-circle-btn"
            onClick={() => setManualOpen(true)}
            data-testid="user-manual-btn"
            data-tooltip="User Manual"
            title="User Manual"
            aria-label="Open User Manual"
          >
            <svg className="s2-circle-tool-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M2 4h6a4 4 0 0 1 4 4v12a3 3 0 0 0-3-3H2z" />
              <path d="M22 4h-6a4 4 0 0 0-4 4v12a3 3 0 0 1 3-3h7z" />
            </svg>
          </button>
        </footer>

        <div className="airport-attribution">
          Airport data: OurAirports (CC0) · Overview terrain: AWS Terrarium, USGS NAIP (US), EOX Sentinel-2 cloudless 2024 CC BY-NC-SA 4.0 (UK)
        </div>
      </div>

      {detailAircraft && (
        <AircraftDetailsModal
          aircraft={detailAircraft}
          isSelected={detailAircraft.flyable && selectedAircraftId === detailAircraft.id}
          onSelect={(id) => onSelectAircraft?.(id)}
          onClose={() => setAircraftDetailId(null)}
        />
      )}

      {detailCard && (
        <AirportDetailsModal
          card={detailCard}
          isSelected={detailCard.icao === selectedIcao}
          onSelect={(icao) => onSelectAirport?.(icao)}
          onClose={() => setDetailIcao(null)}
        />
      )}

      {toolsOpen && (
        <HardwareToolsModal
          onClose={() => setToolsOpen(false)}
          hardwareCardVisible={hardwareCardVisible}
          onToggleHardwareCard={(v) => onToggleHardwareCard?.(v)}
        />
      )}

      {manualOpen && (
        <UserManualModal onClose={() => setManualOpen(false)} />
      )}
    </main>
  );
}
