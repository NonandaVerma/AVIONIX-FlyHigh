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
        <span>AUTOPILOT</span>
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
        <span className={`ap-mode${on ? ' on' : ''}`} data-testid="ap-vertical">
          {ap.vertical}
        </span>
        <span className="tiny dim">{on ? VERTICAL_HINT[ap.vertical] : '—'}</span>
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
            <tr>
              <td className="dim">
                {ap.vertical === VERTICAL.VS ? 'VS sel' : 'Alt hold'}
              </td>
              <td className="val" data-testid="ap-vertical-target">
                {ap.vertical === VERTICAL.VS
                  ? `${ap.targetVsFpm > 0 ? '+' : ''}${ap.targetVsFpm} fpm`
                  : (ap.targetAltFt === null ? '—' : `${Math.round(ap.targetAltFt)} ft`)}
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

      {ap.notices?.map((n) => <div key={n} className="hw-notice">{n}</div>)}
    </div>
  );
}
