/**
 * Autopilot mode annunciator.
 *
 * ── WHY THIS ONE EARNS ITS SCREEN SPACE ──
 * Most of what a HUD panel shows is a convenience. Mode annunciation is not:
 * an autopilot whose active modes are invisible is genuinely unsafe to use,
 * because every real autopilot accident report turns on the same sentence —
 * the pilot believed it was doing something other than what it was doing.
 * Real units devote their entire display to exactly this.
 *
 * It is also the only place that can answer "why did it stop?". The servos
 * drop out for four quite different reasons — you pushed through them, you
 * switched them off, you touched down, or the attitude left their envelope —
 * and the correct reaction to each is different. A panel that showed only
 * ON/OFF would be worse than useless at the moment it mattered.
 */
import { useEffect, useRef, useState } from 'react';
import { autopilot, LATERAL, VERTICAL, DISENGAGE } from '../controls/autopilot.js';
import { avionics } from '../instruments/avionicsState.js';
import { usePanelCollapse } from './usePanelCollapse.js';
import { IconAutopilot } from './hudIcons.jsx';

const WHY = {
  [DISENGAGE.PILOT]: 'disengaged — you moved a control',
  [DISENGAGE.BUTTON]: 'off',
  [DISENGAGE.GROUND]: 'disengaged — on the ground',
  [DISENGAGE.ENVELOPE]: 'disengaged — attitude outside servo limits',
};

const LATERAL_HINT = {
  [LATERAL.ROL]: 'wings level',
  [LATERAL.HDG]: 'tracking the heading bug',
  [LATERAL.NAV]: 'tracking the GPS course',
};

const VERTICAL_HINT = {
  [VERTICAL.ALT]: 'holding altitude',
  [VERTICAL.VS]: 'holding vertical speed',
  [VERTICAL.PIT]: 'holding pitch attitude',
};

const VERTICAL_TARGET_LABEL = {
  [VERTICAL.ALT]: 'Alt hold',
  [VERTICAL.VS]: 'VS sel',
  [VERTICAL.PIT]: 'Pitch hold',
};

/** The target the ACTIVE vertical mode is actually flying to. */
function verticalTarget(ap) {
  if (ap.vertical === VERTICAL.VS) {
    return `${ap.targetVsFpm > 0 ? '+' : ''}${ap.targetVsFpm} fpm`;
  }
  if (ap.vertical === VERTICAL.PIT) {
    return `${ap.targetPitchDeg.toFixed(1)}°`;
  }
  return ap.targetAltFt === null ? '—' : `${Math.round(ap.targetAltFt)} ft`;
}

export function AutopilotPanel() {
  const [ap, setAp] = useState(() => autopilot.snapshot());
  const [open, toggle] = usePanelCollapse('autopilot', true);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    const off = autopilot.subscribe((s) => { if (mounted.current) setAp(s); });
    return () => { mounted.current = false; off(); };
  }, []);

  const on = ap.engaged;

  return (
    <div className={`panel autopilot-panel${open ? '' : ' collapsed'}`}>
      <div className="panel-head">
        <span className="panel-title-icon"><IconAutopilot className="hud-inline-icon" />AUTOPILOT</span>
        <span className="hw-head-right">
          <span className={`ap-status${on ? ' on' : ''}`} data-testid="ap-status">
            {on ? 'ENGAGED' : 'OFF'}
          </span>
          <button className="tiny-btn" onClick={toggle} data-testid="toggle-autopilot">
            {open ? 'hide' : 'show'}
          </button>
        </span>
      </div>

      <div className="hw-actions">
        <button
          className={`tiny-btn${on ? ' on' : ''}`}
          onClick={() => autopilot.toggle()}
          data-testid="ap-master"
        >
          {on ? 'disengage' : 'engage'}
        </button>
        <span className="tiny dim">Z · X lateral · U vertical</span>
      </div>

      {/* The two channels, always both shown. A missing channel reads as
          "that axis is not being flown", which is exactly the misreading
          that gets people into trouble. */}
      <div className="ap-modes" data-testid="ap-modes">
        <span className={`ap-mode${on ? ' on' : ''}`} data-testid="ap-lateral">
          {ap.lateral}
        </span>
        <span className="tiny dim">{on ? LATERAL_HINT[ap.lateral] : '—'}</span>
        <span
          className={`ap-mode${on ? ' on' : ''}${ap.speedProtected ? ' warn' : ''}`}
          data-testid="ap-vertical"
        >
          {ap.vertical}
        </span>
        {/* While underspeed protection is active the vertical mode is NOT
            doing what its name says — it is flying airspeed, not altitude.
            Saying "holding altitude" there would be a lie at the one moment
            the pilot most needs the truth. */}
        <span className={`tiny${ap.speedProtected ? ' bad' : ' dim'}`} data-testid="ap-vertical-hint">
          {!on ? '—' : (ap.speedProtected ? 'UNDERSPEED — flying airspeed' : VERTICAL_HINT[ap.vertical])}
        </span>
      </div>

      {on && (
        <table className="hw-table">
          <tbody>
            <tr>
              <td className="dim">Hdg bug</td>
              <td className="val" data-testid="ap-bug">
                {avionics.headingBug === null ? '—' : `${avionics.headingBug}°`}
              </td>
              <td className="dim">Bank cmd</td>
              <td className="val" data-testid="ap-bank-cmd">
                {ap.command.bankDeg.toFixed(0)}°
              </td>
            </tr>
            {/* The vertical channel's target must name the mode's OWN target.
                Observed in flight: `PIT` annunciated "Alt hold 330 ft" — a
                stale altitude the servos were not holding and had no intention
                of holding. An annunciator that names the wrong target is worse
                than one that names none, because it reads as confirmation. */}
            <tr>
              <td className="dim">{VERTICAL_TARGET_LABEL[ap.vertical]}</td>
              <td className="val" data-testid="ap-vertical-target">
                {verticalTarget(ap)}
              </td>
              <td className="dim">Pitch cmd</td>
              <td className="val" data-testid="ap-pitch-cmd">
                {ap.command.pitchDeg.toFixed(1)}°
              </td>
            </tr>
          </tbody>
        </table>
      )}

      {/* Why it stopped. Only shown for a reason the pilot did not choose —
          "you switched it off" needs no explaining. */}
      {!on && ap.lastDisengage && ap.lastDisengage !== DISENGAGE.BUTTON && (
        <div className="hw-notice" data-testid="ap-why">{WHY[ap.lastDisengage]}</div>
      )}

      {/* LIVE protection message — present only while the protection is
          actually running, so it can never go stale the way a sticky
          notice did (it once read "underspeed - 65 kt" at 90 kt). */}
      {ap.protectionNotice && (
        <div className="hw-notice" data-testid="ap-protection">{ap.protectionNotice}</div>
      )}

      {/* STICKY notices — a refused mode selection must stay readable. */}
      {ap.notices?.map((n) => <div key={n} className="hw-notice">{n}</div>)}
    </div>
  );
}
