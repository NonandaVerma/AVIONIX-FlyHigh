/**
 * Annunciator panel and audio controls.
 *
 * ── Why the annunciators are here and not only in 3D ──
 * The existing 3D stall light on the glareshield is kept exactly as it was —
 * Phase G does not touch it. This panel is the rest of the annunciators, in
 * the HUD, where they are legible at any camera angle and cannot be hidden
 * behind the yoke. It sits in the right-hand rail, clear of the PFD and MFD.
 *
 * Nothing here decides anything. The conditions are evaluated in
 * `simulation/systems/warnings.js` from live telemetry; this renders the
 * result. With no condition active it renders nothing at all rather than a
 * row of dark placeholder lamps — an empty annunciator panel is the normal
 * state of an aeroplane, and a grid of unlit boxes implies otherwise.
 */
import { useEffect, useState } from 'react';
import { CATEGORIES } from '../audio/audioManager.js';
import { radios } from '../navigation/radioState.js';
import { IconAudio, IconFailures, IconRadio } from './hudIcons.jsx';

const COLOUR = {
  WARNING: { bg: '#5c1d1d', border: '#ff6b6b', text: '#ffd9d9' },
  CAUTION: { bg: '#4a3a12', border: '#ffb74d', text: '#ffeccb' },
  ADVISORY: { bg: '#243445', border: '#4db8ff', text: '#dbeaf8' },
};

export function AnnunciatorPanel() {
  const [active, setActive] = useState([]);
  const [audioOn, setAudioOn] = useState(false);
  const [muted, setMuted] = useState(false);
  const [vols, setVols] = useState({
    master: 0.7, engine: 0.8, environment: 0.5, warning: 0.9, interaction: 0.6, radio: 0.7,
  });
  const [radioInfo, setRadioInfo] = useState(() => ({
    powered: radios.powered,
    ...radios.audio,
  }));
  const [open, setOpen] = useState(true);

  // Poll rather than subscribe: the warnings are recomputed on the audio
  // timer, and telemetry must never enter React state.
  useEffect(() => {
    const id = setInterval(() => {
      setActive(window.__activeWarnings ?? []);
      setAudioOn(Boolean(window.__audio?.running));
      setMuted(Boolean(window.__audio?.muted));
      setRadioInfo({ powered: radios.powered, ...radios.audio });
    }, 200);
    return () => clearInterval(id);
  }, []);

  const setVolume = (cat, v) => {
    window.__audio?.setVolume(cat, v);
    setVols((s) => ({ ...s, [cat]: v }));
  };

  return (
    <>
      {active.length > 0 && (
        <div className="panel annunciators">
          <div className="panel-head">
            <span className="panel-title-icon"><IconFailures className="hud-inline-icon" />ANNUNCIATORS</span>
          </div>
          {active.map((c) => {
            const col = COLOUR[c.severity];
            return (
              <div
                key={c.id}
                className={`annunciator ${c.severity.toLowerCase()}`}
                style={{ background: col.bg, borderColor: col.border, color: col.text }}
                title={`${c.severity} — source: ${c.source}`}
              >
                {c.label}
              </div>
            );
          })}
        </div>
      )}

      <div className="panel audio-panel">
        <div className="panel-head">
          <span className="panel-title-icon"><IconAudio className="hud-inline-icon" />AUDIO MIXER</span>
          <button className="tiny-btn" onClick={() => setOpen((o) => !o)}>
            {open ? 'hide' : 'mix'}
          </button>
        </div>
        <div className="row">
          <button
            className={muted || !audioOn ? '' : 'on run'}
            onClick={() => {
              // The first click doubles as the gesture the browser demands.
              window.__audio?.resume();
              setMuted(window.__audio?.toggleMute() ?? false);
            }}
          >
            {!audioOn ? 'ENABLE' : muted ? 'MUTED' : 'SOUND ON'}
          </button>
          <span className="dim tiny">
            {audioOn ? 'procedural' : 'click to start'}
          </span>
        </div>
        {open && (
          <>
            {['master', ...CATEGORIES].map((cat) => (
              <div className="row" key={cat}>
                <span className="dim tiny">{cat}</span>
                <input
                  type="range" min="0" max="1" step="0.05"
                  value={vols[cat]}
                  onChange={(e) => setVolume(cat, Number(e.target.value))}
                />
                <span className="val tiny">{Math.round(vols[cat] * 100)}</span>
              </div>
            ))}
            <div className="radio-bus-status" data-testid="radio-audio-status">
              <span className="panel-title-icon dim tiny">
                <IconRadio className="hud-inline-icon" />
                AVIONICS BUS
              </span>
              <span className="hw-head-right">
                <span className={`ap-status${radioInfo.powered && radioInfo.comSelected ? ' on' : ''}`}>COM</span>
                <span className={`ap-status${radioInfo.powered && radioInfo.navSelected ? ' on' : ''}`}>NAV</span>
                <span className="val tiny">{Math.round(radioInfo.volume * 100)}%</span>
              </span>
            </div>
          </>
        )}
      </div>
    </>
  );
}
