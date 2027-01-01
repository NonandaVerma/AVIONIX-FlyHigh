/**
 * Weather telemetry card for the existing left rail.
 *
 * Follows TelemetryPanel.jsx exactly: an rAF loop writing into refs, no React
 * state for live values, the same `.panel` markup. This is a compact
 * diagnostic readout, NOT a weather dashboard — the brief is explicit that one
 * should not be built yet.
 *
 * ── THE ONE THING THIS PANEL MUST GET RIGHT ──
 * The pilot has to be able to tell, at a glance, WHAT KIND of number each
 * value is. A live observation, a model forecast, an interpolated value, a
 * simulator approximation and a fallback default look identical as numbers and
 * mean completely different things. Every row therefore carries a quality dot,
 * and the footer names the actual source and its age. Showing an ISA default
 * as though it were the weather at the field would be the worst failure this
 * panel could have.
 */
import { useEffect, useRef, useState } from 'react';
import { weather } from './weatherRuntime.js';
import { QUALITY, QUALITY_LABELS } from './constants.js';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { T } from '../simulation/telemetry.js';
import { IconWeather, IconWind } from '../app/hudIcons.jsx';

const MS_TO_KT = 1.943844492;
const M_TO_FT = 3.280839895;
const SM = 1609.344;

const DASH = '—';

/** Short code shown next to each value. */
const QUALITY_CODE = {
  [QUALITY.OBSERVED]: 'OBS',
  [QUALITY.FORECAST]: 'FCST',
  [QUALITY.INTERPOLATED]: 'INTP',
  [QUALITY.STALE]: 'STALE',
  [QUALITY.SIMULATED]: 'SIM',
  [QUALITY.FALLBACK]: 'ISA',
};

const fmt = (v, digits = 0, suffix = '') =>
  (v == null || !Number.isFinite(v) ? DASH : `${v.toFixed(digits)}${suffix}`);

/** Wind as a pilot reads it: "270/12" or "270/12G21". */
function windText(dirDeg, speedMs, gustMs) {
  if (dirDeg == null || speedMs == null) return DASH;
  const kt = speedMs * MS_TO_KT;
  if (kt < 1) return 'CALM';
  const base = `${String(Math.round(dirDeg) % 360).padStart(3, '0')}/${kt.toFixed(0)}`;
  const g = gustMs != null && gustMs - speedMs > 2.5 ? `G${(gustMs * MS_TO_KT).toFixed(0)}` : '';
  return `${base}${g}`;
}

function ageText(ms) {
  if (ms == null || !Number.isFinite(ms)) return DASH;
  const min = ms / 60000;
  if (min < 1) return 'just now';
  if (min < 90) return `${min.toFixed(0)} min ago`;
  return `${(min / 60).toFixed(1)} h ago`;
}

/**
 * Rows are [label, selector, quality selector]. The quality selector decides
 * the dot — it is per-ROW because a single snapshot genuinely mixes kinds:
 * the surface wind can be an observation while the wind at altitude beside it
 * is an interpolated forecast.
 */
const ROWS = [
  ['Surface wind', (s) => windText(s.c.surfaceWindDirFromDeg, s.c.surfaceWindSpeedMs, s.c.surfaceGustMs),
    (s) => (s.metar?.wind ? QUALITY.OBSERVED : s.q)],
  ['Wind at aircraft', (s) => windText(s.c.windDirFromDeg, s.c.windSpeedMs, null), (s) => s.q],
  ['Wind shear', (s) => fmt(s.c.shearKtPer1000ft, 0, ' kt/1000ft'), () => QUALITY.INTERPOLATED],
  ['OAT', (s) => fmt(s.c.tempK != null ? s.c.tempK - 273.15 : null, 1, ' °C'), (s) => s.q],
  ['ISA deviation', (s) => fmt(s.c.isaDeviationK, 1, ' °C'), (s) => s.q],
  ['Dew point', (s) => fmt(s.c.dewPointK != null ? s.c.dewPointK - 273.15 : null, 1, ' °C'), (s) => s.q],
  ['QNH', (s) => (s.c.pressureMslPa == null ? DASH
    : `${(s.c.pressureMslPa / 100).toFixed(0)} hPa / ${(s.c.pressureMslPa / 3386.389).toFixed(2)}"`),
  (s) => (s.c.qnhSource ?? s.q)],
  ['Density altitude', (s) => fmt(s.c.densityAltitudeM != null ? s.c.densityAltitudeM * M_TO_FT : null, 0, ' ft'),
    () => QUALITY.INTERPOLATED],
  ['Visibility', (s) => (s.c.visibilityM == null ? DASH
    : s.c.visibilityM >= 16000 ? '10+ SM' : `${(s.c.visibilityM / SM).toFixed(1)} SM`),
  (s) => (s.c.visibilitySource ?? s.q)],
  ['Cloud cover', (s) => (s.c.cloud?.total == null ? DASH : `${(s.c.cloud.total * 100).toFixed(0)} %`), (s) => s.q],
  ['Cloud base', (s) => fmt(s.c.cloud?.baseMslM != null ? s.c.cloud.baseMslM * M_TO_FT : null, 0, ' ft MSL'),
    (s) => s.c.cloud?.baseSource ?? s.q],
];

export function WeatherPanel() {
  const valueRefs = useRef([]);
  const dotRefs = useRef([]);
  const headRef = useRef();
  const obsRef = useRef();
  const sourceRef = useRef();
  const posRef = useRef();
  const [open, setOpen] = useState(true);

  useEffect(() => {
    let raf;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const snap = weather.snapshot;

      if (!snap) {
        if (headRef.current) {
          headRef.current.textContent = 'waiting';
          headRef.current.className = 'wx-cat';
        }
        if (obsRef.current) {
          obsRef.current.textContent = '';
          obsRef.current.className = 'wx-obs wx-obs-ok';
        }
        if (sourceRef.current) sourceRef.current.textContent = '';
        if (posRef.current) posRef.current.textContent = '';
        for (let i = 0; i < ROWS.length; i++) {
          if (valueRefs.current[i]) valueRefs.current[i].textContent = DASH;
          if (dotRefs.current[i]) {
            dotRefs.current[i].textContent = '';
            dotRefs.current[i].className = 'wx-q';
          }
        }
        return;
      }

      const s = { c: snap.conditions, q: snap.quality, metar: snap.metar };

      for (let i = 0; i < ROWS.length; i++) {
        const el = valueRefs.current[i];
        const dot = dotRefs.current[i];
        if (el) {
          let text = DASH;
          try { text = ROWS[i][1](s); } catch { text = DASH; }
          if (el.textContent !== text) el.textContent = text;
        }
        if (dot) {
          const q = ROWS[i][2](s) ?? snap.quality;
          const code = QUALITY_CODE[q] ?? '';
          if (dot.textContent !== code) {
            dot.textContent = code;
            dot.className = `wx-q wx-q-${(q ?? 'FALLBACK').toLowerCase()}`;
            dot.title = QUALITY_LABELS[q] ?? '';
          }
        }
      }

      if (headRef.current) {
        const cat = snap.flightCategory ?? '—';
        headRef.current.textContent = snap.fallback ? 'NO DATA' : cat;
        headRef.current.className = `wx-cat wx-cat-${String(cat).toLowerCase()}${snap.fallback ? ' wx-cat-none' : ''}`;
      }

      /*
        The observation banner.

        This is the single most important line in the panel when it is NOT
        green: without a METAR the cloud ceiling falls back to a modelled
        estimate that can be wrong by a factor of three, and every value
        below loses its observational anchor. A user once compared this panel
        against the real KHAF METAR and could not tell why they disagreed —
        the numbers were honestly tagged SIM, but nothing said the
        observation pipeline was dead. Now it says so, and why.
      */
      if (obsRef.current) {
        const o = snap.observation;
        if (!o || o.applied) {
          obsRef.current.textContent = '';
          obsRef.current.className = 'wx-obs wx-obs-ok';
        } else {
          const why = o.detail ? ` — ${o.detail}` : '';
          obsRef.current.textContent = `MODEL ONLY · NO OBSERVATION · ${o.label}${why}`;
          obsRef.current.className = `wx-obs wx-obs-${String(o.code).toLowerCase()}`;
        }
      }

      if (sourceRef.current) {
        const parts = [];
        if (snap.fallback) {
          parts.push('FALLBACK: 1976 standard atmosphere, calm — not a forecast');
        } else {
          const m = snap.metar;
          if (m) parts.push(`${m.icao} METAR ${ageText(m.ageMs)} (${(m.distanceM / 1000).toFixed(0)} km)`);
          parts.push(`model ${ageText(snap.dataAgeMs)}`);
          if (snap.stale) parts.push('STALE');
          if (snap.substituted) parts.push(`nearest grid point ${(snap.substituteDistanceM / 1000).toFixed(0)} km away`);
          if (snap.time?.mode && snap.time.mode !== 'live') parts.push(`${snap.time.mode} mode`);
        }
        const text = parts.join(' · ');
        if (sourceRef.current.textContent !== text) sourceRef.current.textContent = text;
      }

      if (posRef.current && simulation.ready) {
        const t = simulation.current;
        const text = `${(t[T.LAT] * 57.2958).toFixed(3)}, ${(t[T.LON] * 57.2958).toFixed(3)} @ `
          + `${(t[T.ALT_MSL] * M_TO_FT).toFixed(0)} ft MSL`;
        if (posRef.current.textContent !== text) posRef.current.textContent = text;
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <div className="panel weather-panel">
      <div className="panel-head">
        <span className="panel-title-icon"><IconWeather className="hud-inline-icon" />WEATHER</span>
        <span className="wx-head-right">
          <span ref={headRef} className="wx-cat">—</span>
          <button className="tiny-btn" onClick={() => setOpen((o) => !o)}>
            {open ? 'hide' : 'show'}
          </button>
        </span>
      </div>

      {open && (
        <>
          <table className="wx-table">
            <tbody>
              {ROWS.map(([label], i) => (
                <tr key={label}>
                  <td className="dim">
                    {label.startsWith('Wind') || label.startsWith('Surface wind')
                      ? <span className="panel-row-label"><IconWind className="hud-inline-icon" />{label}</span>
                      : label}
                  </td>
                  <td className="val" ref={(el) => (valueRefs.current[i] = el)}>{DASH}</td>
                  <td><span className="wx-q" ref={(el) => (dotRefs.current[i] = el)} /></td>
                </tr>
              ))}
            </tbody>
          </table>

          {/* Where the numbers came from, and how old they are. Without this
              the panel would be indistinguishable from invented weather. */}
          <div className="wx-obs" ref={obsRef} />
          <div className="tiny dim wx-source" ref={sourceRef} />
          <div className="tiny dim wx-pos" ref={posRef} />
          <div className="tiny dim wx-legend">
            OBS observed · FCST forecast · INTP interpolated · SIM simulated · ISA fallback
          </div>
        </>
      )}
    </div>
  );
}
