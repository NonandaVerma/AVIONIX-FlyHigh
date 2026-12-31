/**
 * ATIS and AWOS — the airport telling you what the weather is.
 *
 * Pure text generation. No speech synthesis, no React, no radio stack: it
 * turns a weather snapshot into the words a pilot would hear, so the words —
 * which are the part that has to be right — can be unit-tested.
 *
 * ── THESE ARE TWO DIFFERENT SERVICES, AND THE DIFFERENCE IS HONEST ──
 *
 *   ATIS is a RECORDED HUMAN BROADCAST at a towered airport. A controller
 *   records it, it carries an information LETTER that advances every time it
 *   is re-recorded, and the pilot is expected to say which letter they have
 *   so the controller knows what they have been told. It includes things only
 *   a human knows: the runway in use, the approach in use, NOTAMs.
 *
 *   AWOS/ASOS is an AUTOMATED SENSOR at a field with nobody in it. It has no
 *   letter, because nobody re-records it — it simply speaks the current
 *   observation, over and over, forever. It cannot tell you the runway in
 *   use because no one is assigning one.
 *
 * Giving Half Moon Bay an ATIS with an information letter would be a small,
 * plausible, entirely invented thing — the same class of error as rendering
 * approach lighting at a field that has none. So the distinction is modelled
 * rather than papered over, and `BROADCAST` below records which is which.
 *
 * ── PHRASEOLOGY ──
 * Spoken aviation weather has a fixed order and fixed phrasing, because it is
 * heard once, through noise, and acted on. Wind before visibility before sky
 * before temperature before altimeter. Numbers spoken digit by digit. "Niner"
 * for nine, because "nine" and "five" sound alike over a radio.
 */
import { PCL_TYPE } from './runwayLighting.js';

/** What kind of service a field broadcasts. */
export const BROADCAST = {
  /** Recorded, towered, carries an information letter. */
  ATIS: 'ATIS',
  /** Automated sensor, no letter, continuous. */
  AWOS: 'AWOS',
  /** Nothing to listen to. */
  NONE: 'NONE',
};

/** The ICAO phonetic alphabet, for the information letter. */
export const PHONETIC = [
  'Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel',
  'India', 'Juliett', 'Kilo', 'Lima', 'Mike', 'November', 'Oscar', 'Papa',
  'Quebec', 'Romeo', 'Sierra', 'Tango', 'Uniform', 'Victor', 'Whiskey',
  'Xray', 'Yankee', 'Zulu',
];

/** How digits are spoken on the radio. */
const DIGIT_WORDS = {
  0: 'zero', 1: 'one', 2: 'two', 3: 'three', 4: 'four',
  5: 'five', 6: 'six', 7: 'seven', 8: 'eight', 9: 'niner',
};

const MS_TO_KT = 1.943844;
const M_TO_SM = 1 / 1609.344;
const M_TO_FT = 3.280839895;
const PA_TO_INHG = 1 / 3386.389;

/**
 * Speak a number one digit at a time.
 *
 * "One two zero" rather than "one hundred and twenty". Aviation does this
 * because a heading, a frequency and an altimeter setting are all strings of
 * digits that must survive being heard once through static — and because
 * "fifty" and "fifteen" are famously easy to confuse while "five zero" and
 * "one five" are not.
 */
export function speakDigits(value, { pad = 0 } = {}) {
  const s = String(Math.round(Math.abs(value))).padStart(pad, '0');
  return [...s].map((d) => DIGIT_WORDS[d] ?? d).join(' ');
}

/** Zulu time as four spoken digits, e.g. "two one five three". */
export function speakZulu(ms) {
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms);
  return speakDigits(d.getUTCHours() * 100 + d.getUTCMinutes(), { pad: 4 });
}

/**
 * Which broadcast a field has, and on what frequency.
 *
 * ── PROVENANCE, AS EVERYWHERE ELSE HERE ──
 * The frequencies below are ASSUMED unless marked otherwise. A plausible
 * frequency and a published one look identical once they are both strings in
 * a config object, and a pilot tuning an invented frequency and hearing
 * nothing has learned something false about the airport.
 */
export const BROADCAST_SERVICE = {
  /* Towered fields: recorded ATIS with an information letter. */
  EGHI: { type: BROADCAST.ATIS, frequencyMHz: 128.850, confidence: 'ASSUMED' },
  LOWI: { type: BROADCAST.ATIS, frequencyMHz: 126.025, confidence: 'ASSUMED' },
  OMDB: { type: BROADCAST.ATIS, frequencyMHz: 132.150, confidence: 'ASSUMED' },

  /*
    Non-towered GA fields: automated observation, no letter. At KHAF the
    AWOS shares the CTAF, which is also the frequency the runway lighting
    listens on — so one radio call both tells you the weather and lets you
    switch the lights on.
  */
  KHAF: { type: BROADCAST.AWOS, frequencyMHz: 122.800, confidence: 'ASSUMED' },
  KSQL: { type: BROADCAST.AWOS, frequencyMHz: 119.000, confidence: 'ASSUMED' },
  KPAO: { type: BROADCAST.AWOS, frequencyMHz: 135.275, confidence: 'ASSUMED' },
};

/** What `icao` broadcasts, if anything. */
export function broadcastService(icao) {
  return BROADCAST_SERVICE[icao] ?? {
    type: BROADCAST.NONE, frequencyMHz: null, confidence: 'ASSUMED',
  };
}

/**
 * The information letter, derived from the hour.
 *
 * A real ATIS advances its letter each time a controller re-records it,
 * typically hourly with the new observation. Deriving it from the clock
 * rather than counting re-records keeps it stable across a reload — a letter
 * that reset to Alpha every time the page refreshed would be the one part of
 * the broadcast a pilot could prove was fake.
 */
export function informationLetter(ms) {
  if (!Number.isFinite(ms)) return PHONETIC[0];
  return PHONETIC[Math.floor(ms / 3_600_000) % PHONETIC.length];
}

/** Wind, spoken. Calm is a word, not a number. */
function windText(conditions) {
  const dirDeg = conditions?.surfaceWindDirFromDeg ?? conditions?.windDirFromDeg;
  const speedMs = conditions?.surfaceWindSpeedMs ?? conditions?.windSpeedMs;
  if (!Number.isFinite(speedMs)) return null;

  const kt = speedMs * MS_TO_KT;
  /*
    Below three knots a real report says "calm" rather than giving a
    direction, because the direction is meaningless at that speed and a
    spurious one would have a pilot picking a runway on noise.
  */
  if (kt < 3) return 'Wind calm.';

  const dir = Number.isFinite(dirDeg) ? ((Math.round(dirDeg / 10) * 10) % 360) : null;
  const gustMs = conditions?.surfaceGustMs;
  const gust = Number.isFinite(gustMs) && gustMs * MS_TO_KT > kt + 4
    ? `, gusting ${speakDigits(gustMs * MS_TO_KT)}`
    : '';

  const dirText = dir === null
    ? 'Wind variable'
    : `Wind ${speakDigits(dir === 0 ? 360 : dir, { pad: 3 })}`;
  return `${dirText} at ${speakDigits(kt)}${gust}.`;
}

/** Visibility, in statute miles, capped at the reporting maximum. */
function visibilityText(conditions) {
  const m = conditions?.visibilityM;
  if (!Number.isFinite(m)) return null;
  const sm = m * M_TO_SM;
  // Ten is the top of the scale: a real report says "one zero" and stops.
  if (sm >= 10) return 'Visibility one zero.';
  if (sm < 1) return 'Visibility less than one.';
  return `Visibility ${speakDigits(sm)}.`;
}

/** Sky condition. "Clear" is a real report, not a missing one. */
function skyText(conditions) {
  const total = conditions?.cloud?.total;
  if (!Number.isFinite(total)) return null;

  const baseMslM = conditions?.cloud?.baseMslM;
  const groundM = conditions?.groundElevationM ?? 0;

  /*
    Cover is reported in OKTAS converted to the familiar words. The
    thresholds are the published ones: a quarter or less is FEW, up to a
    half SCATTERED, up to seven eighths BROKEN, above that OVERCAST.
  */
  const word = total <= 0.06 ? null
    : total <= 0.3 ? 'Few'
      : total <= 0.55 ? 'Scattered'
        : total <= 0.9 ? 'Broken' : 'Overcast';

  if (!word) return 'Sky clear.';
  if (!Number.isFinite(baseMslM)) return `${word} clouds.`;

  // Spoken in hundreds of feet above the field, as a report does.
  const aglFt = Math.max(0, (baseMslM - groundM) * M_TO_FT);
  return `${word} at ${speakDigits(aglFt / 100)} hundred.`;
}

/** Temperature and dew point, in whole Celsius. */
function temperatureText(conditions) {
  const tK = conditions?.surfaceTempK ?? conditions?.tempK;
  const dK = conditions?.surfaceDewPointK ?? conditions?.dewPointK;
  if (!Number.isFinite(tK)) return null;

  const t = Math.round(tK - 273.15);
  const say = (v) => (v < 0 ? `minus ${speakDigits(v)}` : speakDigits(v));
  if (!Number.isFinite(dK)) return `Temperature ${say(t)}.`;
  return `Temperature ${say(t)}, dew point ${say(Math.round(dK - 273.15))}.`;
}

/** The altimeter setting, in inches of mercury, digit by digit. */
function altimeterText(conditions) {
  const pa = conditions?.pressureMslPa;
  if (!Number.isFinite(pa)) return null;
  const inHg = pa * PA_TO_INHG;
  // "Three zero zero one" for 30.01 — four digits, no decimal point spoken.
  return `Altimeter ${speakDigits(inHg * 100, { pad: 4 })}.`;
}

/**
 * Build the broadcast a field would be transmitting right now.
 *
 * @param {object} opts
 * @param {object} opts.airport    catalogue entry
 * @param {object} opts.snapshot   weather snapshot
 * @param {object} opts.lighting   `lightingFor()` result for the active runway
 * @param {string} opts.runwayInUse  designator, towered fields only
 * @returns {object|null} `{ type, frequencyMHz, letter, text, lines }`
 */
export function buildBroadcast({ airport, snapshot, lighting, runwayInUse = null } = {}) {
  if (!airport?.icao) return null;
  const service = broadcastService(airport.icao);
  if (service.type === BROADCAST.NONE) return null;

  const conditions = snapshot?.conditions ?? null;
  const atMs = snapshot?.time?.validTimeMs ?? snapshot?.atMs ?? null;
  const isAtis = service.type === BROADCAST.ATIS;
  const letter = isAtis ? informationLetter(atMs) : null;

  const name = airport.name ?? airport.icao;
  const lines = [];

  /*
    The opening identifies the station and the service. An ATIS names its
    letter twice — once here and once at the end — because that letter is
    what the pilot has to read back, and it is the single most commonly
    missed item in the whole broadcast.
  */
  lines.push(isAtis
    ? `${name} information ${letter}.`
    : `${name} automated weather observation.`);

  const zulu = speakZulu(atMs);
  if (zulu) lines.push(`${zulu} Zulu.`);

  for (const line of [
    windText(conditions),
    visibilityText(conditions),
    skyText(conditions),
    temperatureText(conditions),
    altimeterText(conditions),
  ]) {
    if (line) lines.push(line);
  }

  /*
    Only a towered field can tell you the runway in use, because only a
    towered field is assigning one. An AWOS reporting a runway would be
    inventing an authority that is not there.
  */
  if (isAtis && runwayInUse) {
    lines.push(`Landing and departing runway ${speakDigits(parseInt(runwayInUse, 10), { pad: 2 })}.`);
  }

  /*
    PILOT-CONTROLLED LIGHTING gets its own remark, and this is not decoration.
    It is the one piece of information that turns a black field into a usable
    one, and the broadcast is exactly where a real pilot would hear it.
  */
  if ((lighting?.pcl ?? PCL_TYPE.NONE) !== PCL_TYPE.NONE) {
    const f = lighting.pclFrequencyMHz;
    lines.push(Number.isFinite(f)
      ? `Runway lighting is pilot-controlled on ${speakDigits(f * 1000, { pad: 6 })}.`
      : 'Runway lighting is pilot-controlled.');
  }

  if (isAtis) lines.push(`Advise on initial contact you have information ${letter}.`);

  return {
    icao: airport.icao,
    type: service.type,
    frequencyMHz: service.frequencyMHz,
    confidence: service.confidence,
    letter,
    lines,
    text: lines.join(' '),
  };
}

/**
 * Is the COM radio tuned to this field's broadcast?
 *
 * A quarter of a channel either way, so a 25 kHz spacing error is a miss —
 * because on a real radio it is.
 */
export function tunedToBroadcast(comMHz, service) {
  if (!Number.isFinite(comMHz) || !Number.isFinite(service?.frequencyMHz)) return false;
  return Math.abs(comMHz - service.frequencyMHz) < 0.006;
}
