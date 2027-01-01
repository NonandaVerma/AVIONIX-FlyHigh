/**
 * The ATIS / AWOS panel — what the field is broadcasting, in writing.
 *
 * ── WHY THE TEXT IS THE PRIMARY OUTPUT, NOT THE AUDIO ──
 * A pilot listening to an ATIS is WRITING IT DOWN. That is the whole ritual:
 * you tune it, you copy the numbers, you read back the letter. Speech that
 * vanishes the instant it is spoken reproduces the hardest part of the task
 * without any of the tools a real cockpit gives you for it.
 *
 * So the broadcast stays on screen. Speech is an enhancement on top — and it
 * has to be, because `speechSynthesis` is absent in headless browsers, varies
 * wildly in voice quality, and is sometimes disabled outright. A muted user
 * must lose nothing but the audio.
 *
 * ── IT SHOWS WHY YOU CANNOT HEAR IT ──
 * Silence has several causes — wrong frequency, dead avionics, no service at
 * this field — and they need different actions. A panel that showed nothing
 * at all would make them indistinguishable, which is the same mistake the
 * dark runway made before it learned to explain itself.
 */
import { useEffect, useState } from 'react';
import { atisRuntime } from '../environment/atisRuntime.js';
import { broadcastService, BROADCAST } from '../environment/atisBroadcast.js';
import { radios } from '../navigation/radioState.js';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { T } from '../simulation/telemetry.js';
import { weather } from '../weather/weatherRuntime.js';
import { usePanelCollapse } from './usePanelCollapse.js';
import { IconRadio } from './hudIcons.jsx';

export function AtisPanel({ airport, embedded = false }) {
  /*
    Closed by default — the header badge carries the information letter or
    NOT TUNED, which is what a pilot checks at a glance. The full broadcast
    is for copying down, which is a deliberate act.
  */
  const [open, toggle] = usePanelCollapse('atis', embedded);
  const [broadcast, setBroadcast] = useState(() => atisRuntime.broadcast);
  const [receivable, setReceivable] = useState(() => atisRuntime.receivable);
  const [speaking, setSpeaking] = useState(false);
  const [audio, setAudio] = useState(() => atisRuntime.enabled);

  useEffect(() => {
    const off = atisRuntime.subscribe((b, r) => {
      setBroadcast(b);
      setReceivable(r);
      setSpeaking(atisRuntime.speaking);
    });

    /*
      Polled at 1 Hz rather than driven from the render loop. The broadcast
      changes on the hour and the tuning changes when a human turns a knob —
      neither needs sixty updates a second.
    */
    const id = setInterval(() => {
      const powered = simulation.ready && simulation.current?.[T.AVIONICS_ON] > 0.5;
      atisRuntime.update({
        airport,
        snapshot: weather.snapshot,
        comMHz: radios.com.active,
        powered,
        runwayInUse: airport?.runway?.designator ?? null,
      });
      setSpeaking(atisRuntime.speaking);
    }, 1000);

    return () => { off(); clearInterval(id); atisRuntime.stop(); };
  }, [airport]);

  const service = broadcastService(airport?.icao);
  const hasService = service.type !== BROADCAST.NONE;
  const powered = simulation.ready && simulation.current?.[T.AVIONICS_ON] > 0.5;

  return (
    <div className={`${embedded ? 'subpanel' : 'panel'}${open ? '' : ' collapsed'}`}>
      <div className={embedded ? 'subpanel-head' : 'panel-head'}>
        <span className="panel-title-icon"><IconRadio className="hud-inline-icon" />{hasService ? service.type : 'ATIS / AWOS'}</span>
        <span className="hw-head-right">
          <span
            className={`ap-status${hasService && !receivable ? ' fail' : ''}`}
            data-testid="atis-state"
          >
            {!hasService ? 'NONE' : receivable ? (broadcast?.letter ?? 'RECEIVING') : 'NOT TUNED'}
          </span>
          <button className="tiny-btn" onClick={toggle} data-testid="toggle-atis">
            {open ? 'hide' : 'show'}
          </button>
        </span>
      </div>

      {!hasService && (
        <div className="tiny dim" data-testid="atis-none">
          This field broadcasts no weather service.
        </div>
      )}

      {hasService && (
        <>
          <div className="row">
            <span className="dim">Frequency</span>
            <span className="val" data-testid="atis-freq">
              {service.frequencyMHz.toFixed(3)}
            </span>
          </div>

          {/*
            Why you are hearing nothing, and which of the several possible
            reasons it is. "Tune 122.800" and "turn the avionics on" are
            different actions.
          */}
          {!receivable && (
            <div className="tiny dim" data-testid="atis-hint">
              {!powered
                ? 'Avionics bus is off — the radio cannot receive.'
                : `Tune COM1 to ${service.frequencyMHz.toFixed(3)} to receive `
                  + `${service.type === BROADCAST.ATIS ? 'the ATIS' : 'the automated weather'}.`}
            </div>
          )}

          {broadcast && (
            <>
              <div className="hw-actions">
                <button
                  className="tiny-btn"
                  onClick={() => atisRuntime.replay()}
                  disabled={!atisRuntime.canSpeak || !audio}
                  data-testid="atis-replay"
                  title={atisRuntime.canSpeak
                    ? 'Play the broadcast again'
                    : 'This browser has no speech synthesis — the text below is the broadcast'}
                >
                  {speaking ? 'PLAYING…' : 'REPLAY'}
                </button>
                <button
                  className="tiny-btn"
                  onClick={() => { const v = !audio; setAudio(v); atisRuntime.setEnabled(v); }}
                  data-testid="atis-audio"
                >
                  {audio ? 'audio on' : 'audio off'}
                </button>
                {!atisRuntime.canSpeak && (
                  <span className="tiny dim">text only — no speech in this browser</span>
                )}
              </div>

              {/*
                The broadcast itself, one clause per line. A pilot copying an
                ATIS reads it in chunks, and a wall of running text is harder
                to take numbers off than the same words broken up.
              */}
              <div className="atis-text" data-testid="atis-text">
                {broadcast.lines.map((line, i) => (
                  <div key={`${broadcast.icao}-${i}`} className="atis-line">{line}</div>
                ))}
              </div>

              {broadcast.confidence === 'ASSUMED' && (
                <div className="tiny dim" data-testid="atis-provenance">
                  Frequency assumed, not read from a chart supplement.
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
