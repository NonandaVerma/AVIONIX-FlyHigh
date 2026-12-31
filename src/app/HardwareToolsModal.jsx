/**
 * Hardware & Virtual Controller Setup Modal (opened from top-right Hardware button on Screen 2).
 *
 * Two external hardware modes (Keyboard & Mouse always works automatically as fallback):
 *   1. Virtual Hardware (Velxio + MQTT) — Velxio ESP32 circuit link + direct Mosquitto WS inputs & Connect button.
 *   2. Physical Hardware (USB) — Gamepad API yoke / joystick / rudder pedals scanner.
 *
 * The in-flight HUD Hardware card toggle is only enabled when physical USB or MQTT hardware is connected.
 */
import { useEffect, useRef, useState } from 'react';
import { hardwareLink, LINK_STATUS } from '../controls/mqttAdapter.js';
import { gamepadLink, GAMEPAD_STATUS } from '../controls/gamepadAdapter.js';
import { loadHardwareConfig, saveHardwareConfig } from '../controls/hardwareConfig.js';
import { visibleDiscretes } from './hardwareDiscretes.js';

const STATUS_LABEL = {
  [LINK_STATUS.DISCONNECTED]: 'Not connected',
  [LINK_STATUS.CONNECTING]: 'Connecting…',
  [LINK_STATUS.CONNECTED]: 'Connected',
  [LINK_STATUS.STALE]: 'No data',
  [LINK_STATUS.ERROR]: 'Error',
};

function scanBrowserGamepads() {
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return [];
  const pads = navigator.getGamepads();
  const out = [];
  for (let i = 0; i < pads.length; i++) {
    const p = pads[i];
    if (p && p.connected) {
      out.push({ index: p.index, id: p.id, axes: p.axes?.length ?? 0, buttons: p.buttons?.length ?? 0 });
    }
  }
  return out;
}

function SolidCloseIcon() {
  return (
    <svg className="s2-close-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

function SolidGamepadIcon({ className = 'tools-svg' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M6.5 6h11A4.5 4.5 0 0 1 22 10.5l-.6 5.2A3 3 0 0 1 18.4 18a2.8 2.8 0 0 1-2.2-1.1L14.5 15h-5l-1.7 1.9A2.8 2.8 0 0 1 5.6 18a3 3 0 0 1-3-2.3L2 10.5A4.5 4.5 0 0 1 6.5 6zm1.75 3a1 1 0 0 0-1 1v1h-1a1 1 0 1 0 0 2h1v1a1 1 0 1 0 2 0v-1h1a1 1 0 1 0 0-2h-1v-1a1 1 0 0 0-1-1zm8.5 1a1.25 1.25 0 1 0 0 2.5 1.25 1.25 0 0 0 0-2.5zm-2.25 2.25a1.25 1.25 0 1 0 0 2.5 1.25 1.25 0 0 0 0-2.5z" />
    </svg>
  );
}

function SolidChipIcon({ className = 'tools-svg' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M9 2a1 1 0 0 1 1 1v1h4V3a1 1 0 1 1 2 0v1.1A2.5 2.5 0 0 1 18 6.5V8h2a1 1 0 1 1 0 2h-2v4h2a1 1 0 1 1 0 2h-2v1.5a2.5 2.5 0 0 1-2 2.45V21a1 1 0 1 1-2 0v-1h-4v1a1 1 0 1 1-2 0v-1.05A2.5 2.5 0 0 1 6 17.5V16H4a1 1 0 1 1 0-2h2v-4H4a1 1 0 1 1 0-2h2V6.5A2.5 2.5 0 0 1 8 4.1V3a1 1 0 0 1 1-1zm0 6v8h6V8H9z" />
    </svg>
  );
}

function SolidPlugIcon({ className = 'tools-svg-sm' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M9 2a1 1 0 0 1 1 1v4h4V3a1 1 0 1 1 2 0v4h1.5A1.5 1.5 0 0 1 19 8.5V12a7 7 0 0 1-6 6.93V22a1 1 0 1 1-2 0v-3.07A7 7 0 0 1 5 12V8.5A1.5 1.5 0 0 1 6.5 7H8V3a1 1 0 0 1 1-1z" />
    </svg>
  );
}

function SolidExternalIcon({ className = 'tools-svg-sm' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 4h6v6M10 14L20 4M19 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h6" />
    </svg>
  );
}

export function HardwareToolsModal({ onClose, hardwareCardVisible, onToggleHardwareCard }) {
  const [tab, setTab] = useState('virtual');
  const [link, setLink] = useState(() => hardwareLink.snapshot());
  const [padState, setPadState] = useState(() => gamepadLink.snapshot());
  const [detectedPads, setDetectedPads] = useState(() => scanBrowserGamepads());
  const [cfg, setCfg] = useState(() => loadHardwareConfig());
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    const offMqtt = hardwareLink.subscribe((s) => {
      if (mounted.current) setLink(s);
    });
    const offPad = gamepadLink.subscribe((s) => {
      if (mounted.current) setPadState(s);
    });
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    const id = setInterval(() => {
      if (mounted.current) setDetectedPads(scanBrowserGamepads());
    }, 600);
    window.addEventListener('keydown', onKey);
    return () => {
      mounted.current = false;
      offMqtt();
      offPad();
      clearInterval(id);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const connected = link.state === LINK_STATUS.CONNECTED || link.state === LINK_STATUS.STALE;
  const connecting = link.state === LINK_STATUS.CONNECTING;
  const padActive = padState.status === GAMEPAD_STATUS.ACTIVE || detectedPads.length > 0;
  const hasExternalHardware = connected || padActive;
  const discretes = visibleDiscretes(link.lastSample);

  const onToggleMqtt = async () => {
    if (connected || connecting) {
      hardwareLink.disconnect();
      return;
    }
    setBusy(true);
    onToggleHardwareCard(true);
    await hardwareLink.connect(cfg);
    if (mounted.current) setBusy(false);
  };

  const onRefreshGamepads = () => {
    const found = scanBrowserGamepads();
    setDetectedPads(found);
    if (found.length > 0) onToggleHardwareCard(true);
  };

  const field = (key, label, type = 'text') => (
    <label className="tools-field">
      <span>{label}</span>
      <input
        type={type}
        value={cfg[key] ?? ''}
        spellCheck={false}
        autoComplete={type === 'password' ? 'new-password' : 'off'}
        disabled={connected}
        data-testid={`hardware-field-${key}`}
        onChange={(e) => setCfg(saveHardwareConfig({ [key]: e.target.value }))}
      />
    </label>
  );

  return (
    <div
      className="s2-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="s2-modal tools-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tools-modal-title"
        data-testid="hardware-tools-dialog"
      >
        <div className="s2-modal-head">
          <div className="tools-head-title-wrap">
            <span className="tools-head-badge" aria-hidden="true">
              <SolidChipIcon className="tools-head-badge-svg" />
            </span>
            <div>
              <div className="s2-modal-kicker">External Flight Inputs</div>
              <h2 id="tools-modal-title" className="s2-modal-title">Hardware Controls</h2>
            </div>
          </div>
          <button
            type="button"
            className="s2-close-btn"
            onClick={onClose}
            aria-label="Close Hardware Controls"
            title="Close"
            data-testid="tools-modal-close"
          >
            <SolidCloseIcon />
          </button>
        </div>

        {/* 2 Clean Input Modes: Physical Hardware (USB) OR Virtual Hardware (Velxio + MQTT) */}
        <div className="tools-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'virtual'}
            className={`tools-tab${tab === 'virtual' ? ' active' : ''}`}
            onClick={() => setTab('virtual')}
            data-testid="tools-tab-virtual"
          >
            <SolidChipIcon />
            <span>Virtual Hardware (Velxio &amp; MQTT)</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'physical'}
            className={`tools-tab${tab === 'physical' ? ' active' : ''}`}
            onClick={() => setTab('physical')}
            data-testid="tools-tab-physical"
          >
            <SolidGamepadIcon />
            <span>Physical Hardware (USB)</span>
          </button>
        </div>

        <div className="tools-body">
          {tab === 'virtual' && (
            <div className="tools-pane" data-testid="hardware-setup-card">
              <div className="tools-status-row">
                <div className="tools-pane-head-with-icon">
                  <SolidChipIcon className="tools-pane-icon" />
                  <div>
                    <div className="tools-pane-title">Velxio ESP32 Circuit &amp; Mosquitto MQTT Bridge</div>
                    <div className="tools-pane-sub">
                      Run your Velxio ESP32 circuit and connect below over WebSocket to stream live cockpit inputs.
                    </div>
                  </div>
                </div>
                <span
                  className={`tools-pill status-${link.state.toLowerCase()}`}
                  data-testid="hardware-status"
                >
                  {STATUS_LABEL[link.state] ?? link.state}
                </span>
              </div>

              <div className="tools-settings-grid">
                {field('url', 'WebSocket URL')}
                {field('topic', 'MQTT Topic')}
                {field('username', 'Username')}
                {field('password', 'Password', 'password')}
              </div>

              {link.error && (
                <p className="tools-error" role="alert" data-testid="hardware-error">{link.error}</p>
              )}

              <div className="tools-actions-row">
                <button
                  type="button"
                  className="tools-btn-primary"
                  onClick={onToggleMqtt}
                  disabled={busy}
                  data-testid="hardware-connect-btn"
                >
                  <SolidPlugIcon />
                  <span>{connected || connecting ? 'Disconnect MQTT' : 'Connect MQTT'}</span>
                </button>
                <a
                  href="http://192.168.2.48/editor"
                  target="_blank"
                  rel="noreferrer"
                  className="tools-btn-ghost"
                  data-testid="open-velxio-btn"
                >
                  <SolidExternalIcon />
                  <span>Open Velxio Circuit Editor</span>
                </a>
              </div>

              {connected && (
                <div className="tools-live-box" data-testid="hardware-live">
                  <div>
                    Roll <b>{link.lastSample?.roll?.toFixed(2) ?? '—'}</b> ·
                    {' '}Pitch <b>{link.lastSample?.pitch?.toFixed(2) ?? '—'}</b> ·
                    {' '}Throttle <b>{link.lastSample?.throttle?.toFixed(2) ?? '—'}</b> ·
                    {' '}Brake <b>{link.lastSample?.brake ?? '—'}</b>
                    {link.lastSample?.rudder !== undefined && <> · Rudder <b>{link.lastSample.rudder.toFixed(2)}</b></>}
                    {link.lastSample?.mixture !== undefined && <> · Mixture <b>{link.lastSample.mixture.toFixed(2)}</b></>}
                    {link.lastSample?.elevatorTrim !== undefined && <> · Trim <b>{link.lastSample.elevatorTrim.toFixed(2)}</b></>}
                    {link.lastSample?.encoderPosition !== undefined && <> · Hdg <b>{link.lastSample.encoderPosition}</b></>}
                  </div>
                  <div className="tools-live-meta">
                    Axes: <b>{link.armed ? 'ARMED' : 'SAFE'}</b> · Messages: <b>{link.messageCount}</b>
                    {discretes.length > 0 && ` · ${discretes.map((d) => `${d.label}: ${d.value}`).join(' · ')}`}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'physical' && (
            <div className="tools-pane">
              <div className="tools-status-row">
                <div className="tools-pane-head-with-icon">
                  <SolidGamepadIcon className="tools-pane-icon" />
                  <div>
                    <div className="tools-pane-title">USB Yokes, Joysticks &amp; Rudder Pedals</div>
                    <div className="tools-pane-sub">
                      Plug in a USB flight controller and move any axis or button to wake it via the browser Gamepad API.
                    </div>
                  </div>
                </div>
                <span className={`tools-pill${padActive ? ' ok' : ''}`}>
                  {padActive ? `${detectedPads.length} Device(s)` : 'No USB Device'}
                </span>
              </div>

              {detectedPads.length > 0 ? (
                <ul className="tools-pad-list">
                  {detectedPads.map((p) => (
                    <li key={p.index}>
                      <strong>#{p.index + 1}:</strong> {p.id} ({p.axes} axes · {p.buttons} buttons)
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="tools-empty-box">
                  No USB flight controllers detected yet. Move a stick or click Scan USB Devices below.
                </div>
              )}

              <div className="tools-actions-row">
                <button type="button" className="tools-btn-primary" onClick={onRefreshGamepads}>
                  <SolidGamepadIcon className="tools-svg-sm" />
                  <span>Scan USB Devices</span>
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="tools-footer">
          <label className={`tools-toggle${hasExternalHardware ? '' : ' is-disabled'}`}>
            <input
              type="checkbox"
              checked={hasExternalHardware && hardwareCardVisible}
              disabled={!hasExternalHardware}
              onChange={(e) => onToggleHardwareCard(e.target.checked)}
              data-testid="toggle-hardware-hud-card"
            />
            <span>Show in-flight Hardware card in simulator HUD</span>
          </label>
          <span className="tools-footer-hint">
            {!hasExternalHardware
              ? 'Connect USB or Velxio/MQTT hardware first to enable this toggle.'
              : hardwareCardVisible
                ? 'Hardware card will appear in flight deck.'
                : 'Hardware card hidden in flight deck.'}
          </span>
        </div>
      </div>
    </div>
  );
}
