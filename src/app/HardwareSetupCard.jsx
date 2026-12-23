/**
 * Hardware setup, on the airport selection screen.
 *
 * Same link, same singleton, same safety rules as the in-flight
 * `HardwarePanel` — this is purely a second place to reach it, styled for the
 * light selection screen rather than the dark HUD. Connect here before
 * choosing a field, and the link carries straight through to the flight deck.
 *
 * ── DELIBERATELY OPTIONAL ──
 * Connecting is NOT a precondition for flying. Making it one was considered
 * and rejected for three reasons:
 *
 *   1. Keyboard and mouse flying is the primary interaction and must keep
 *      working unchanged — that is a standing invariant of this workstream.
 *   2. Every automated browser suite boots through this screen and none of
 *      them has an MQTT broker. Gating entry would block roughly 150 checks.
 *   3. A stopped Mosquitto service currently costs nothing. Gating entry would
 *      make an unrelated Windows service a hard dependency for starting the
 *      simulator.
 *
 * So the card is prominent, and `Continue to Simulator` stays enabled whether
 * or not anything is connected.
 */
import { useEffect, useRef, useState } from 'react';
import { hardwareLink, LINK_STATUS } from '../controls/mqttAdapter.js';
import { loadHardwareConfig, saveHardwareConfig } from '../controls/hardwareConfig.js';
import { KIND_HINT, visibleDiscretes } from './hardwareDiscretes.js';

const STATUS_LABEL = {
  [LINK_STATUS.DISCONNECTED]: 'Not connected',
  [LINK_STATUS.CONNECTING]: 'Connecting…',
  [LINK_STATUS.CONNECTED]: 'Connected',
  [LINK_STATUS.STALE]: 'No data',
  [LINK_STATUS.ERROR]: 'Error',
};

export function HardwareSetupCard() {
  const [link, setLink] = useState(() => hardwareLink.snapshot());
  const [cfg, setCfg] = useState(() => loadHardwareConfig());
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    const off = hardwareLink.subscribe((s) => { if (mounted.current) setLink(s); });
    return () => { mounted.current = false; off(); };
  }, []);

  const connected = link.state === LINK_STATUS.CONNECTED || link.state === LINK_STATUS.STALE;
  const connecting = link.state === LINK_STATUS.CONNECTING;
  const discretes = visibleDiscretes(link.lastSample);

  const onToggle = async () => {
    if (connected || connecting) { hardwareLink.disconnect(); return; }
    setBusy(true);
    await hardwareLink.connect(cfg);
    if (mounted.current) setBusy(false);
  };

  const field = (key, label, type = 'text') => (
    <label className="hwc-field">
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
    <section className="hardware-setup" data-testid="hardware-setup-card">
      <div className="hwc-main">
        <div className="hwc-identity">
          <div className="hwc-title">
            External hardware
            <span className="hwc-optional">optional</span>
          </div>
          <div className="hwc-sub">
            Velxio ESP32 flight controls over MQTT · {cfg.url}
          </div>
        </div>

        <div className="hwc-right">
          <span
            className={`hwc-status hwc-status-${link.state.toLowerCase()}`}
            data-testid="hardware-status"
          >
            {STATUS_LABEL[link.state] ?? link.state}
          </span>
          <button
            type="button"
            className="hwc-btn"
            onClick={onToggle}
            disabled={busy}
            data-testid="hardware-connect-btn"
          >
            {connected || connecting ? 'Disconnect' : 'Connect'}
          </button>
          <button
            type="button"
            className="hwc-btn hwc-btn-quiet"
            onClick={() => setOpen((v) => !v)}
            data-testid="hardware-settings-btn"
          >
            {open ? 'Hide settings' : 'Settings'}
          </button>
        </div>
      </div>

      {link.error && (
        <p className="hwc-error" role="alert" data-testid="hardware-error">{link.error}</p>
      )}

      {connected && (
        <p className="hwc-live" data-testid="hardware-live">
          Roll <b>{link.lastSample?.roll?.toFixed(2) ?? '—'}</b> ·
          {' '}Pitch <b>{link.lastSample?.pitch?.toFixed(2) ?? '—'}</b> ·
          {' '}Throttle <b>{link.lastSample?.throttle?.toFixed(2) ?? '—'}</b> ·
          {' '}Brake <b>{link.lastSample?.brake ?? '—'}</b>
          {link.lastSample?.rudder !== undefined && (
            <> · Rudder <b>{link.lastSample.rudder.toFixed(2)}</b></>
          )}
          {link.lastSample?.mixture !== undefined && (
            <> · Mixture <b>{link.lastSample.mixture.toFixed(2)}</b></>
          )}
          {link.lastSample?.elevatorTrim !== undefined && (
            <> · Trim <b>{link.lastSample.elevatorTrim.toFixed(2)}</b></>
          )}
          {link.lastSample?.encoderPosition !== undefined && (
            <> · Hdg knob <b>{link.lastSample.encoderPosition}</b></>
          )}
          {' '}· Axes <b>{link.armed ? 'armed' : 'safe'}</b> ·
          {' '}{link.messageCount} msgs
        </p>
      )}

      {/* The same Tier-3 discretes as the in-flight HUD panel, so a pre-flight
          can be run here — before choosing a field — rather than discovering a
          dead switch after the aircraft has spawned. */}
      {connected && discretes.length > 0 && (
        <div className="hwc-discretes" data-testid="hardware-discretes">
          {discretes.map((d) => (
            <span
              key={d.key}
              className={`hwc-chip hwc-chip-${d.kind}${link.lastSample[d.key] ? ' on' : ''}`}
              data-testid={`hwc-chip-${d.key}`}
              data-on={link.lastSample[d.key] ? '1' : '0'}
              title={`${d.key} — ${KIND_HINT[d.kind]}`}
            >
              {d.label}
            </span>
          ))}
        </div>
      )}

      {open && (
        <div className="hwc-settings">
          {field('url', 'Broker URL')}
          {field('topic', 'Topic')}
          {field('username', 'Username')}
          {field('password', 'Password', 'password')}
          <p className="hwc-note">
            Stored in this browser only, never in the repository. The subscriber account is
            read-only on the controls topic, and the broker&apos;s WebSocket listener is bound
            to localhost.
          </p>
        </div>
      )}

      {!connected && !link.error && (
        <p className="hwc-note hwc-hint">
          Not required — you can fly with the keyboard and on-screen controls. Connect only
          if your Velxio panel and Mosquitto broker are running.
        </p>
      )}
    </section>
  );
}
