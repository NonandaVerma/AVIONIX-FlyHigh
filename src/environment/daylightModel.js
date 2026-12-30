/**
 * How the sun's height turns into light.
 *
 * Pure maths: solar elevation in, lighting multipliers and colours out. No
 * three.js, no React, no clock — so the whole day can be stepped through in a
 * unit test and asserted on, which is the only practical way to check that
 * dusk actually darkens and that nothing jumps.
 *
 * ── IT MULTIPLIES THE WEATHER, IT DOES NOT REPLACE IT ──
 * `weatherVisualModel.js` already decides how bright the scene is for the
 * CLOUD COVER: overcast dims the sun and lifts the fill. This module decides
 * how bright it is for the TIME OF DAY, and the two compose.
 *
 * Replacing rather than scaling would produce the absurdity that an overcast
 * midnight is brighter than a clear one, because the overcast path would be
 * writing daytime constants over the top of the night. Composition keeps the
 * one real invariant: whatever the weather, night is darker than day.
 *
 * ── WHY SMOOTH CURVES AND NOT BANDS ──
 * `sunPhase()` gives named bands because an annunciator and a lighting switch
 * need a decision. Rendering needs the opposite: any discontinuity shows up
 * as the sky visibly stepping, and the eye is extremely good at catching it.
 * So every value here is continuous in elevation, and the named phases are
 * used only where something genuinely switches on or off.
 */

/** Smooth 0..1 ramp between two elevations, with zero slope at both ends. */
function smoothRamp(value, from, to) {
  if (from === to) return value >= to ? 1 : 0;
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

const lerp = (a, b, t) => a + (b - a) * t;

const hexToRgb = (hex) => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
];

const rgbToHex = (r, g, b) => `#${[r, g, b]
  .map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0'))
  .join('')}`;

/** Blend two hex colours. `t` 0 gives `a`, 1 gives `b`. */
export function mixHex(a, b, t) {
  const [ar, ag, ab] = hexToRgb(a);
  const [br, bg, bb] = hexToRgb(b);
  return rgbToHex(lerp(ar, br, t), lerp(ag, bg, t), lerp(ab, bb, t));
}

/**
 * Light remaining at night, as a fraction of full daylight.
 *
 * Not zero. A moonless night still has starlight and airglow, and more to the
 * point a renderer that goes to absolute black stops being a simulator and
 * becomes a black screen — the pilot cannot see the panel, the runway, or the
 * aeroplane. Real night flying is dark, not blind.
 */
export const NIGHT_FLOOR = 0.035;

/** Sun elevation at which the warm low-sun tint is strongest. */
const GOLDEN_PEAK_DEG = 2;

/** Colours the sky and light pass through as the sun goes down. */
const COLOURS = {
  /** Midday sun. */
  sunDay: '#fff6ea',
  /** Low sun, reddened by the long path through the atmosphere. */
  sunGolden: '#ffb163',
  /** What little colour survives at night. Cool, because moonlight is. */
  sunNight: '#5b6b86',

  fogDay: '#aac4d8',
  fogGolden: '#d9a579',
  fogNight: '#0b1018',
};

/**
 * Lighting for a given solar elevation.
 *
 * Every intensity is a MULTIPLIER to apply to the weather model's value, not
 * an absolute. `fogColor` and `sunColor` are absolute, because a colour has
 * nothing sensible to multiply against.
 *
 * @param {number} elevationDeg solar elevation, degrees above the horizon
 */
export function daylight(elevationDeg) {
  /*
    The main daylight ramp runs from civil twilight to a few degrees up.
    Most of the visible change happens in that narrow band around the
    horizon — which is exactly why a fixed-sun renderer looks so flat, and
    why sunrise and sunset are the interesting part of the day to fly.
  */
  const day = smoothRamp(elevationDeg, -6, 6);

  /*
    Below civil twilight there is still a slow fade to full night, through
    the nautical and astronomical bands. Without it the sky would reach its
    darkest the moment the sun passed -6, and the hour after sunset would
    look identical to midnight.
  */
  const residual = smoothRamp(elevationDeg, -18, -6) * 0.12;

  const lightFactor = NIGHT_FLOOR + (1 - NIGHT_FLOOR) * Math.max(day, residual);

  /*
    Golden-hour weighting: strongest when the sun is just above the horizon,
    gone by the time it is well up or well down. The asymmetry is deliberate
    — the warm light lingers a little after the sun has set.
  */
  const golden = elevationDeg > GOLDEN_PEAK_DEG
    ? 1 - smoothRamp(elevationDeg, GOLDEN_PEAK_DEG, 14)
    : smoothRamp(elevationDeg, -8, GOLDEN_PEAK_DEG);

  const nightness = 1 - smoothRamp(elevationDeg, -8, 0);

  const sunDayGolden = mixHex(COLOURS.sunDay, COLOURS.sunGolden, golden);
  const fogDayGolden = mixHex(COLOURS.fogDay, COLOURS.fogGolden, golden);

  return {
    /** 0..1 ramp: fully day at 1, deep night at `NIGHT_FLOOR`. */
    lightFactor,
    /** Multiplier for the weather model's `sunIntensity`. */
    sunScale: lightFactor,
    /*
      Ambient and hemisphere light fall LESS far than the sun does. A night
      scene lit only by a scaled sun is unreadably contrasty: the ambient
      term is what keeps shapes visible, as skyglow does in reality.
    */
    hemiScale: NIGHT_FLOOR * 6 + (1 - NIGHT_FLOOR * 6) * Math.max(day, residual * 2),
    fillScale: NIGHT_FLOOR * 4 + (1 - NIGHT_FLOOR * 4) * Math.max(day, residual * 2),

    sunColor: mixHex(sunDayGolden, COLOURS.sunNight, nightness),
    fogColor: mixHex(fogDayGolden, COLOURS.fogNight, nightness),

    /** 0 in daylight, 1 in full dark — for anything that fades IN at night. */
    nightness,
    /** How golden the light is, 0..1. Useful for lens and panel tinting. */
    golden,
    /*
      What colour a cloud is. Lit by the same sun as everything else, so it
      reddens at sunset and goes nearly dark at night — a fixed near-white
      left them glowing against a night sky, the one object in the scene that
      had not noticed the time.
    */
    /*
      SKY SCATTERING, scaled for the time of day.

      `<Sky>` is the Preetham model, which describes DAYLIGHT scattering and
      has no concept of night: with the sun below the horizon it does not go
      dark, it goes GREY, which at midnight is the most visible failure a
      day/night cycle can have.

      Winding its own scattering terms down is what darkens it. A dark sphere
      inside the sky dome was tried first and renders nothing — it has to sit
      outside the scene to cover the sky, and that puts it past the camera's
      60 km far plane, where it is clipped.

      Scaled rather than replaced, so the weather model keeps owning how hazy
      or overcast the sky is; this only decides how much light there is to
      scatter. The existing upper bound still applies: above about 1.0 the
      shader's channels saturate and the sky renders pure white.
    */
    skyScale: 0.03 + 0.97 * Math.max(day, residual * 1.5),

    cloudColor: mixHex(
      mixHex('#f2f6fa', '#ffc08a', golden * 0.85),
      /*
        Night cloud is tinted toward the SKY, not toward black.

        A cloud is only visible because it scatters light, so at night it
        tends toward whatever the sky is doing rather than becoming a dark
        object in front of it. Mixing to near-black produced exactly what it
        sounds like: small grey blobs silhouetted against a dark sky, with a
        hard edge no real cloud has at night.
      */
      COLOURS.fogNight,
      nightness * 0.78,
    ),
    /*
      And they fade as well as darken. An overcast layer at midnight is barely
      perceptible — you fly into it rather than seeing it coming — so holding
      daytime opacity leaves distinct shapes hanging where there should be a
      vague absence of stars.
    */
    cloudOpacityScale: 1 - nightness * 0.45,
  };
}

/**
 * Compose the daylight model with the weather model.
 *
 * The one place the two are combined, so the rule "night is darker than day,
 * whatever the weather" is enforced once rather than at each call site.
 *
 * @param {object} weatherTargets output of `visualTargets()`
 * @param {number} elevationDeg solar elevation
 */
export function composeLighting(weatherTargets, elevationDeg) {
  const d = daylight(elevationDeg);
  return {
    ...weatherTargets,
    sunIntensity: weatherTargets.sunIntensity * d.sunScale,
    hemiIntensity: weatherTargets.hemiIntensity * d.hemiScale,
    fillIntensity: weatherTargets.fillIntensity * d.fillScale,
    /*
      Colour is BLENDED toward the daylight colour rather than replaced, so
      an overcast grey still reads as overcast at dusk instead of snapping to
      a clear-sky sunset palette. `nightness` drives the weight because the
      weather's own colouring matters least when there is least light.
    */
    cloudColor: d.cloudColor,
    cloudOpacity: (weatherTargets.cloudOpacity ?? 1) * d.cloudOpacityScale,
    turbidity: Math.max(0.05, weatherTargets.turbidity * d.skyScale),
    rayleigh: Math.max(0.005, weatherTargets.rayleigh * d.skyScale),
    mieCoefficient: Math.max(0.0005, weatherTargets.mieCoefficient * d.skyScale),
    sunColor: mixHex(weatherTargets.sunColor, d.sunColor, 0.55 + 0.45 * d.nightness),
    fogColor: mixHex(weatherTargets.fogColor, d.fogColor, 0.5 + 0.5 * d.nightness),
    daylight: d,
  };
}
