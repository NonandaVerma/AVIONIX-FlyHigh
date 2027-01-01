/**
 * One card for everything the airport is telling the pilot.
 *
 * ── WHY ONE CARD AND NOT THREE ──
 * The weather broadcast, the lighting state and the controller are three
 * systems, but to a pilot they are one question: what is this field saying,
 * and what am I allowed to do about it? Three separate cards fragmented that
 * into three places to look.
 *
 * It is also what the layout can afford. Measured at 1366x768, the left rail
 * has roughly THIRTY PIXELS of headroom once the telemetry and weather cards
 * are in it — so three more headers overflowed it by 283 px, and even one
 * extra card does not fit. One card with three sections costs a single
 * header.
 *
 * Each section keeps its own collapse state, so a pilot copying an ATIS can
 * leave it open without the ATC transcript shoving it off the rail.
 */
import { AtisPanel } from './AtisPanel.jsx';
import { FieldLightingPanel } from './FieldLightingPanel.jsx';
import { AtcPanel } from './AtcPanel.jsx';
import { usePanelCollapse } from './usePanelCollapse.js';
import { atcRuntime } from '../environment/atcRuntime.js';
import { fieldLighting } from '../environment/fieldLighting.js';
import {
  liveTrafficRuntime,
  TRAFFIC_MODES,
  LIVE_STATUS,
} from '../environment/liveTrafficRuntime.js';
import { PCL_STATE } from '../environment/pclController.js';
import { isDarkEnoughToMatter } from '../environment/nightness.js';
import { useEffect, useState } from 'react';
import { IconAirfield } from './hudIcons.jsx';

/**
 * The one thing worth saying when the card is shut.
 *
 * A collapsed card must still answer the question a pilot would open it for.
 * Most urgent first: a runway you cannot see outranks a radio you cannot
 * reach, which outranks everything being fine.
 */
function summary() {
  /*
    The nightness check is the whole point of this line.

    Without it the badge read a red `RWY DARK` at MIDDAY at every
    pilot-controlled field — an unlit runway in daylight is entirely normal,
    and a safety badge that cries wolf every afternoon trains a pilot to
    ignore the one occasion it matters.

    It is shared with the instructor and the lighting panel rather than
    recomputed here, because a sixth private copy of "is it night" is
    exactly how this was got wrong in the first place.
  */
  if (isDarkEnoughToMatter()
    && fieldLighting.isPilotControlled
    && fieldLighting.status.state !== PCL_STATE.ON) return { text: 'RWY DARK', bad: true };
  if (atcRuntime.towered && !atcRuntime.radioUp) return { text: 'NO RADIO', bad: true };
  if (atcRuntime.service && !atcRuntime.towered) return { text: 'CTAF', bad: false };
  return { text: 'OK', bad: false };
}

export function AirfieldPanel({ airport }) {
  /*
    Closed by default, and that is a measurement rather than a preference:
    at 1366x768 neither rail has room for an open card of this height. The
    badge below carries what a shut card owes the pilot.
  */
  const [open, toggle] = usePanelCollapse('airfield', true);
  const [state, setState] = useState(summary);
  const [traffic, setTraffic] = useState(() => ({
    mode: liveTrafficRuntime.mode,
    labelsEnabled: liveTrafficRuntime.labelsEnabled,
    watchedId: liveTrafficRuntime.watchedId,
    status: liveTrafficRuntime.status,
    provider: liveTrafficRuntime.provider,
    error: liveTrafficRuntime.error,
    aircraft: liveTrafficRuntime.aircraft,
  }));

  useEffect(() => {
    const sync = () => setTraffic({
      mode: liveTrafficRuntime.mode,
      labelsEnabled: liveTrafficRuntime.labelsEnabled,
      watchedId: liveTrafficRuntime.watchedId,
      status: liveTrafficRuntime.status,
      provider: liveTrafficRuntime.provider,
      error: liveTrafficRuntime.error,
      aircraft: liveTrafficRuntime.aircraft,
    });
    const unsub = liveTrafficRuntime.subscribe(sync);
    const id = setInterval(() => setState(summary()), 700);
    return () => {
      unsub();
      clearInterval(id);
    };
  }, []);

  const setMode = (mode) => liveTrafficRuntime.setMode(mode);

  return (
    <div className={`panel${open ? '' : ' collapsed'}`}>
      <div className="panel-head">
        <span className="panel-title-icon"><IconAirfield className="hud-inline-icon" />AIRFIELD</span>
        <span className="hw-head-right">
          <span
            className={`ap-status${state.bad ? ' fail' : ''}`}
            data-testid="airfield-state"
          >
            {state.text}
          </span>
          <button className="tiny-btn" onClick={toggle} data-testid="toggle-airfield">
            {open ? 'hide' : 'show'}
          </button>
        </span>
      </div>

      <div
        style={{
          padding: '7px 10px',
          borderBottom: '1px solid rgba(125, 211, 252, 0.14)',
          display: 'flex',
          flexDirection: 'column',
          gap: '6px',
        }}
      >
        <div className="row" style={{ margin: 0 }}>
          <span className="lbl" title="Switch between simulated circuit traffic (for RWSL/ATC) and free real-world ADS-B flights">
            Traffic
          </span>
          <span style={{ display: 'inline-flex', gap: '4px' }}>
            {[
              [TRAFFIC_MODES.OFF, 'Off'],
              [TRAFFIC_MODES.AI, 'AI'],
              [TRAFFIC_MODES.LIVE, 'Live'],
            ].map(([id, label]) => (
              <button
                key={id}
                className={`tiny-btn${traffic.mode === id ? ' on' : ''}`}
                onClick={() => setMode(id)}
                data-testid={`traffic-mode-${id}`}
              >
                {label}
              </button>
            ))}
          </span>
        </div>
        {traffic.mode === TRAFFIC_MODES.LIVE && (
          <div style={{ fontSize: '10px', color: 'rgba(203, 226, 255, 0.85)' }}>
            {traffic.status === LIVE_STATUS.LOADING && 'Fetching real ADS-B traffic (25 nm)...'}
            {traffic.status === LIVE_STATUS.UNAVAILABLE && `Live feed unavailable (${traffic.error ?? 'offline'})`}
            {traffic.status === LIVE_STATUS.EMPTY && `0 live flights in 25 nm (${traffic.provider ?? 'ADS-B'})`}
            {traffic.status === LIVE_STATUS.LIVE && (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px', color: '#7dd3fc' }}>
                  <span>LIVE · {traffic.aircraft.length} flights via {traffic.provider}</span>
                  <button
                    className={`tiny-btn${traffic.labelsEnabled ? ' on' : ''}`}
                    onClick={() => liveTrafficRuntime.setLabelsEnabled(!traffic.labelsEnabled)}
                    data-testid="toggle-live-labels"
                  >
                    {traffic.labelsEnabled ? 'Tags ON' : 'Tags OFF'}
                  </button>
                </div>
                <div style={{ maxHeight: '150px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  {traffic.aircraft.slice(0, 12).map((ac) => {
                    const watching = traffic.watchedId === ac.id;
                    return (
                      <div
                        key={ac.id}
                        title={`Bearing ${ac.deg ?? '—'}° (${ac.cardinal ?? ''}) · GS ${Math.round(ac.gsKt)} kt`}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: '5px',
                          fontFamily: 'ui-monospace, monospace',
                          fontVariantNumeric: 'tabular-nums',
                          padding: '3px 5px',
                          borderRadius: '5px',
                          background: watching ? 'rgba(14, 165, 233, 0.25)' : 'rgba(15, 36, 72, 0.45)',
                          border: watching ? '1px solid rgba(56, 189, 248, 0.65)' : '1px solid transparent',
                        }}
                      >
                        <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                          <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {ac.callsign}{ac.typeCode ? ` · ${ac.typeCode}` : ''}
                          </span>
                          <span style={{ fontSize: '9px', color: ac.phase === 'APPROACHING' ? '#fbbf24' : ac.phase === 'DEPARTING' ? '#38bdf8' : '#cbd5e1' }}>
                            {ac.phase === 'APPROACHING' ? 'APP' : ac.phase === 'DEPARTING' ? 'DEP' : ac.phase === 'GROUND' ? 'GND' : 'OVR'}
                            {' '}{Math.round(ac.altMslFt)}ft · {ac.distanceNm.toFixed(1)}nm {ac.cardinal ?? ''}
                          </span>
                        </div>
                        <button
                          type="button"
                          className={`tiny-btn${watching ? ' on' : ''}`}
                          onClick={() => liveTrafficRuntime.setWatchedId(watching ? null : ac.id)}
                          data-testid={`watch-live-${ac.id}`}
                          style={{ flexShrink: 0 }}
                        >
                          {watching ? 'Stop' : 'Watch'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      <AtisPanel airport={airport} embedded />
      <FieldLightingPanel embedded />
      <AtcPanel embedded />
    </div>
  );
}
