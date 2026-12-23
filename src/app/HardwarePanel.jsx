/**
 * External hardware link — compact HUD card.
 *
 * Follows the existing left-rail convention (`.panel`, `.panel-head`,
 * `.tiny-btn`) rather than introducing a new UI language.
 *
 * ── THREE THINGS THIS PANEL MUST GET RIGHT ──
 *
 *  1. CONNECTING IS A DELIBERATE ACT. Nothing opens a socket until the pilot
 *     presses connect. If Mosquitto is not running — which is most of the time,
 *     including during every automated test — the simulator must not be
 *     retrying a dead WebSocket in the background.
 *
 *  2. THE STATUS MUST BE HONEST. A link that is connected but receiving
 *     nothing is NOT working, and must not show green. The adapter reports
 *     STALE separately from CONNECTED for exactly that reason, and the
 *     mapper's notices (sticks uncentred, brake stuck pressed) surface here
 *     rather than being swallowed.
 *
 *  3. EVERY PUBLISHED FIELD IS VISIBLE. This panel is the only way to see what
 *     the hardware is actually sending without attaching a serial monitor, so
 *     a pilot debugging a dead switch can tell "the panel never sent it" from
 *     "it was sent and the simulator ignored it". Fields the panel does not
 *     publish stay hidden rather than showing a misleading zero.
 */
import { useEffect, useRef, useState } from 'react';
import { hardwareLink, LINK_STATUS } from '../controls/mqttAdapter.js';
import { loadHardwareConfig, saveHardwareConfig } from '../controls/hardwareConfig.js';
import { usePanelCollapse } from './usePanelCollapse.js';
import { KIND_HINT, visibleDiscretes } from './hardwareDiscretes.js';

const STATUS_LABEL = {
  [LINK_STATUS.DISCONNECTED]: 'OFFLINE',
  [LINK_STATUS.CONNECTING]: 'CONNECTING',
  [LINK_STATUS.CONNECTED]: 'LIVE',
  [LINK_STATUS.STALE]: 'STALE',
  [LINK_STATUS.ERROR]: 'ERROR',
};

const fmt = (v, d = 2) => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(d) : '—');

export function HardwarePanel() {
  const [link, setLink] = useState(() => hardwareLink.snapshot());
  const [cfg, setCfg] = useState(() => loadHardwareConfig());
  const [showSettings, setShowSettings] = useState(false);
  const [busy, setBusy] = useState(false);
  const [open, toggle] = usePanelCollapse('hardware', true);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    const off = hardwareLink.subscribe((s) => { if (mounted.current) setLink(s); });
    return () => { mounted.current = false; off(); };
  }, []);

  /*
    NOTE: this panel deliberately does NOT disconnect on unmount.

    The link is a module-level singleton shared with the hardware card on the
    airport selection screen, and it must survive the transition between the
    two — connecting your gear before choosing a field, then losing it the
    instant the flight deck mounts, would be absurd.

    Safety does not depend on unmount: the mapper's watchdog releases every
    axis if samples stop arriving, and `disconnect()` releases them explicitly
    when the pilot asks for it.
  */

  const connected = link.state === LINK_STATUS.CONNECTED || link.state === LINK_STATUS.STALE;

  const onToggle = async () => {
    if (connected || link.state === LINK_STATUS.CONNECTING) {
      hardwareLink.disconnect();
      return;
    }
    setBusy(true);
    await hardwareLink.connect(cfg);
    if (mounted.current) setBusy(false);
  };

  const field = (key, type = 'text') => (
    <label className="hw-field">
      <span>{key}</span>
      <input
        type={type}
        value={cfg[key] ?? ''}
        spellCheck={false}
        autoComplete={type === 'password' ? 'new-password' : 'off'}
        onChange={(e) => setCfg(saveHardwareConfig({ [key]: e.target.value }))}
        disabled={connected}
      />
    </label>
  );

  const s = link.lastSample;
  const discretes = visibleDiscretes(s);

  return (
    <div className={`panel hardware-panel${open ? '' : ' collapsed'}`}>
      <div className="panel-head">
        <span>HARDWARE</span>
        <span className="hw-head-right">
          <span className={`hw-status hw-status-${link.state.toLowerCase()}`}>
            {STATUS_LABEL[link.state] ?? link.state}
          </span>
          <button className="tiny-btn" onClick={() => setShowSettings((v) => !v)}>
            {showSettings ? 'close' : 'setup'}
          </button>
          <button className="tiny-btn" onClick={toggle} data-testid="toggle-hardware">
            {open ? 'hide' : 'show'}
          </button>
        </span>
      </div>

      <div className="hw-actions">
        <button className={`tiny-btn${connected ? ' on' : ''}`} onClick={onToggle} disabled={busy}>
          {connected || link.state === LINK_STATUS.CONNECTING ? 'disconnect' : 'connect'}
        </button>
        <span className="tiny dim">{link.url ?? cfg.url}</span>
      </div>

      {link.error && <div className="hw-error">{link.error}</div>}

      {/* Mapper notices: uncentred sticks, a brake stuck pressed. These are the
          difference between "it is not working" and "here is why". */}
      {link.notices?.map((n) => <div key={n} className="hw-notice">{n}</div>)}

      {connected && (
        <table className="hw-table" data-testid="hardware-analog">
          <tbody>
            <tr>
              <td className="dim">Roll</td>
              <td className="val" data-testid="hw-roll">{fmt(s?.roll)}</td>
              <td className="dim">Pitch</td>
              <td className="val" data-testid="hw-pitch">{fmt(s?.pitch)}</td>
            </tr>
            <tr>
              <td className="dim">Throttle</td>
              <td className="val" data-testid="hw-throttle">{fmt(s?.throttle)}</td>
              <td className="dim">Brake</td>
              <td className="val" data-testid="hw-brake">{s ? s.brake : '—'}</td>
            </tr>
            {/* Tier-2 rows appear only when the panel actually publishes
                them, so the original four-control sketch shows four rows and
                nothing misleading. */}
            {s?.rudder !== undefined && (
              <tr>
                <td className="dim">Rudder</td>
                <td className="val" data-testid="hw-rudder">{fmt(s.rudder)}</td>
                <td className="dim">Trim</td>
                <td className="val" data-testid="hw-elevatorTrim">{fmt(s.elevatorTrim)}</td>
              </tr>
            )}
            {s?.mixture !== undefined && (
              <tr>
                <td className="dim">Mixture</td>
                <td className="val" data-testid="hw-mixture">{fmt(s.mixture)}</td>
                <td className="dim">Hdg knob</td>
                <td className="val" data-testid="hw-encoderPosition">
                  {s.encoderPosition === undefined ? '—' : s.encoderPosition}
                </td>
              </tr>
            )}
            <tr>
              <td className="dim">Axes</td>
              <td className="val" data-testid="hw-armed">{link.armed ? 'ARMED' : 'SAFE'}</td>
              <td className="dim">Msgs</td>
              <td className="val" data-testid="hw-msgs">{link.messageCount}</td>
            </tr>
          </tbody>
        </table>
      )}

      {/* ── Tier-3 discretes ──
          Switches show their position; buttons light only while pressed. This
          is what lets a pre-flight be run against the real panel without
          attaching a serial monitor. */}
      {connected && discretes.length > 0 && (
        <div className="hw-discretes" data-testid="hardware-discretes">
          {discretes.map((d) => (
            <span
              key={d.key}
              className={`hw-chip hw-chip-${d.kind}${s[d.key] ? ' on' : ''}`}
              data-testid={`hw-chip-${d.key}`}
              data-on={s[d.key] ? '1' : '0'}
              title={`${d.key} — ${KIND_HINT[d.kind]}`}
            >
              {d.label}
            </span>
          ))}
        </div>
      )}

      {showSettings && (
        <div className="hw-settings">
          {field('url')}
          {field('topic')}
          {field('username')}
          {field('password', 'password')}
          <div className="tiny dim hw-note">
            Stored in this browser only. The subscriber account is read-only, and the
            broker&apos;s WebSocket listener is bound to localhost.
          </div>
        </div>
      )}
    </div>
  );
}
