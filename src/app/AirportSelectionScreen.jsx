/**
 * Phase C.1 — Light-Theme Airport Selection Interface.
 *
 * Clean, bright aviation landing screen presenting the four verified
 * OurAirports fields with genuine terrain/aerial overview imagery generated from
 * `3d-tiles-renderer`, concise card identity + essential metrics, unobtrusive
 * `EGHI` disputed-length disclosure, and an optional Field Details dialog.
 */
import { useEffect, useMemo, useState } from 'react';
import { QUALITY } from '../environment/airportCatalogue.js';
import { HardwareSetupCard } from './HardwareSetupCard.jsx';
import { DEFAULT_AIRPORT } from '../environment/airports.js';
import { buildAirportCards } from './airportSelectionModel.js';
import './airportSelection.css';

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
        loading="lazy"
        onError={() => setFailed(true)}
      />
    </div>
  );
}

function AirportDetailsModal({ card, onClose }) {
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

  return (
    <div
      className="details-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="details-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="details-title"
        data-testid="airport-details-dialog"
      >
        <div className="details-head">
          <div>
            <div className="details-eyebrow">{card.icao}{card.iata ? ` / ${card.iata}` : ''} · Field Specifications</div>
            <h2 id="details-title" className="details-title">{card.name}</h2>
            <p className="details-sub">{card.locationText}</p>
          </div>
          <button type="button" className="details-close" onClick={onClose} aria-label="Close field details">
            Close
          </button>
        </div>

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
      </div>
    </div>
  );
}

export function AirportSelectionScreen({ selectedIcao, onSelectAirport, onConfirm, overlayMode = false }) {
  const cards = useMemo(() => buildAirportCards(), []);
  const [detailIcao, setDetailIcao] = useState(null);

  const selectedCard = cards.find((c) => c.icao === selectedIcao) ?? null;
  const detailCard = detailIcao ? cards.find((c) => c.icao === detailIcao) ?? null : null;
  const isNonDefaultEnv = Boolean(selectedCard && selectedCard.icao !== DEFAULT_AIRPORT.icao);
  const hasDisputedLength = selectedCard?.dimensions.quality === QUALITY.DISPUTED;

  return (
    <main className={`airport-screen${overlayMode ? ' overlay-mode' : ''}`} data-testid="airport-selection-screen">
      <div className="airport-shell">
        <header className="airport-header">
          <div className="airport-brand">Cessna 172S Skyhawk · Browser Flight Simulator</div>
          <h1 className="airport-title">Choose Your Departure Airport</h1>
          <p className="airport-subtitle">Select an airport to begin your flight experience.</p>
        </header>

        {/* Optional external hardware. Placed before the field list because
            this is where you set up your gear — but it gates nothing: see the
            comment in HardwareSetupCard.jsx for why it must stay optional. */}
        <HardwareSetupCard />

        <section className="airport-grid" aria-label="Available departure airports">
          {cards.map((card) => {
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
                      <h2 className="airport-name">{card.name}</h2>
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
        </section>

        <footer className="airport-footer" data-testid="airport-selection-footer">
          <div className="selection-summary">
            {selectedCard ? (
              <>
                <div className="summary-primary">
                  <span className="summary-label">Selected airport:</span>{' '}
                  <strong>{selectedCard.name}</strong> ({selectedCard.icao})
                </div>
                {(isNonDefaultEnv || hasDisputedLength) && (
                  <p className="summary-note">
                    {isNonDefaultEnv && (
                      <span>
                        Initialises {selectedCard.icao} ({selectedCard.runwayDesignator}) terrain frame, runway geometry, runway-aligned spawn, MFD map &amp; traffic pattern (USGS NAIP ~1 m inside CONUS; EOX Sentinel-2 ~10 m elsewhere).
                      </span>
                    )}
                    {hasDisputedLength && (
                      <span className="summary-disputed">
                        {' '}EGHI OurAirports length (1,887 m) differs from endpoint span (1,721 m) and is unconfirmed against the UK AIP; runway geometry uses endpoints.
                      </span>
                    )}
                  </p>
                )}
              </>
            ) : (
              <div className="summary-empty">
                Select an airport above to continue to the flight deck.
              </div>
            )}
          </div>

          <button
            type="button"
            className="continue-btn"
            data-testid="continue-to-simulator"
            disabled={!selectedCard}
            onClick={() => {
              if (selectedCard) onConfirm(selectedCard.record);
            }}
          >
            Continue to Simulator
          </button>
        </footer>

        <div className="airport-attribution">
          Airport data: OurAirports (CC0) · Overview terrain: AWS Terrarium, USGS NAIP (US), EOX Sentinel-2 cloudless 2024 CC BY-NC-SA 4.0 (UK)
        </div>
      </div>

      {detailCard && (
        <AirportDetailsModal card={detailCard} onClose={() => setDetailIcao(null)} />
      )}
    </main>
  );
}
