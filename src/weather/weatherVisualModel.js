/**
 * WeatherVisualEngine — the pure part.
 *
 * Turns a weather snapshot into the numbers the 3D scene needs. No Three.js,
 * no React, no side effects: given the same conditions it returns the same
 * targets, which is what makes it testable and what stops the visuals drifting
 * away from the data that produced them.
 *
 * ── THE RULE ──
 * Every value returned here traces back to a weather-engine field. Nothing is
 * random, nothing is time-of-day decoration, nothing is "looks nice". If the
 * weather engine is on its FALLBACK, this returns the simulator's original
 * hardcoded clear-day appearance unchanged — so losing the network restores
 * the old look rather than producing a broken one.
 *
 * ── WHAT IS AND IS NOT CLAIMED ──
 * This is a SIMPLIFIED, data-driven representation: billboard cloud decks,
 * exponential-ish haze via linear fog, and a flat-shaded overcast dimming.
 * It is NOT volumetric cloud rendering, there are no cloud shadows, and the
 * cloud shapes are not derived from the model's actual cloud water content —
 * only their COVERAGE, BASE and LAYER are.
 */

/** The simulator's pre-weather appearance. Also the fallback. */
export const CLEAR_DAY = {
  fogColor: '#aac4d8',
  fogNear: 3000,
  fogFar: 26000,
  turbidity: 2.2,
  rayleigh: 0.30,
  mieCoefficient: 0.004,
  mieDirectionalG: 0.80,
  sunIntensity: 2.9,
  sunColor: '#fff6ea',
  hemiIntensity: 1.35,
  fillIntensity: 0.45,
  cloudCover: 0.25,
  cloudOpacity: 0.55,
  cloudBaseMslM: 915,
  cloudRenderBaseMslM: 915,
  cloudLayers: 1,
  rainRate: 0,
  snowRate: 0,
};

/**
 * Fallback AGL heights (metres) used ONLY for 3D billboard placement when total
 * cloud cover is visible (>= 8%) but neither METAR nor model pressure levels
 * resolve a base altitude. Explicitly a rendering approximation, NEVER a ceiling.
 */
export const VISUAL_CLOUD_FALLBACK_AGL_M = Object.freeze({
  LOW: 900,
  MID: 2800,
  HIGH: 5500,
});

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;

/** Mix two '#rrggbb' strings. */
export function mixHex(a, b, t) {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const ch = (shift) => Math.round(lerp((pa >> shift) & 255, (pb >> shift) & 255, clamp(t, 0, 1)));
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0')}`;
}

/**
 * Visibility -> linear fog distances.
 *
 * Three.js linear fog is fully opaque at `far`, so `far` IS the visibility by
 * definition. `near` is set to a fraction of it so haze builds gradually
 * rather than switching on at a wall.
 *
 * CLAMPED AT 400 m: below that the cockpit view becomes unusable and, more
 * importantly, the simulator has no instrument-approach capability to justify
 * it. Genuinely lower visibilities are reported in the weather panel as the
 * real value — only the RENDERING is clamped, and the panel is what the pilot
 * should believe.
 */
export const MIN_RENDER_VISIBILITY_M = 400;

export function fogForVisibility(visibilityM) {
  if (visibilityM == null) return { near: CLEAR_DAY.fogNear, far: CLEAR_DAY.fogFar, clamped: false };
  const clamped = visibilityM < MIN_RENDER_VISIBILITY_M;
  const far = clamp(clamped ? MIN_RENDER_VISIBILITY_M : visibilityM, MIN_RENDER_VISIBILITY_M, 60000);
  // In clear air keep the original 3 km near plane; in murk pull it in
  // proportionally so the gradient stays visible at every scale.
  const near = far >= 20000 ? CLEAR_DAY.fogNear : far * 0.12;
  return { near, far, clamped };
}

/**
 * How much of the sky is obscured from the AIRCRAFT's point of view.
 *
 * Below the cloud base you are under the deck and it darkens everything; above
 * it the deck is below you and the sky overhead is clear. This is the one
 * place altitude changes the appearance rather than just the data.
 */
export function overcastFactor({ cloudCover, cloudBaseMslM, cloudTopMslM, altMslM }) {
  const cover = clamp(cloudCover ?? 0, 0, 1);
  if (cover <= 0) return 0;
  if (cloudBaseMslM == null || altMslM == null) return cover;
  const top = cloudTopMslM ?? cloudBaseMslM + 900;
  if (altMslM <= cloudBaseMslM) return cover;              // beneath the deck
  if (altMslM >= top) return cover * 0.15;                 // on top, sky above
  // Inside the layer: maximum obscuration.
  return Math.min(1, cover * 1.2);
}

/**
 * Cloud base above ground, metres, from whatever the engine could determine.
 * Returns null when nothing is known — the caller then draws no deck rather
 * than inventing one.
 */
/**
 * Reported cloud base / ceiling above sea level, metres.
 * Returns null when nothing confident is known — never invented from LCL.
 */
export function cloudBaseMsl(conditions) {
  if (!conditions) return null;
  return conditions.cloud?.ceilingMslM ?? conditions.cloud?.baseMslM ?? null;
}

/**
 * Visual-only deck altitude (MSL, metres) for rendering cloud billboards.
 * Reporting a ceiling requires confidence (`cloudBaseMsl`); drawing a cloud
 * deck does not. Falls back through permissive model level cover and then a
 * documented band-based AGL approximation so high cloud cover never renders an
 * empty blue sky.
 */
export function visualCloudRenderBaseMsl(conditions, snapshot = null) {
  const strictBase = cloudBaseMsl(conditions);
  if (strictBase != null) return strictBase;
  const approxLevel = conditions?.cloud?.visualBaseMslM;
  if (Number.isFinite(approxLevel)) return approxLevel;

  const groundM = Number.isFinite(conditions?.groundElevationM)
    ? conditions.groundElevationM
    : (Number.isFinite(snapshot?.position?.altMslM) && Number.isFinite(snapshot?.position?.altAglM)
      ? snapshot.position.altMslM - snapshot.position.altAglM
      : 0);
  const low = conditions?.cloud?.low ?? 0;
  const mid = conditions?.cloud?.mid ?? 0;
  const high = conditions?.cloud?.high ?? 0;
  const bandAglM = low >= 0.08
    ? VISUAL_CLOUD_FALLBACK_AGL_M.LOW
    : mid >= 0.08
      ? VISUAL_CLOUD_FALLBACK_AGL_M.MID
      : high >= 0.08
        ? VISUAL_CLOUD_FALLBACK_AGL_M.HIGH
        : VISUAL_CLOUD_FALLBACK_AGL_M.LOW;
  return groundM + bandAglM;
}

/**
 * The full visual target set for a weather snapshot.
 *
 * @param {object|null} snapshot WeatherEngine snapshot, or null before the
 *   first tick — in which case the clear-day defaults are returned.
 */
export function visualTargets(snapshot) {
  if (!snapshot || snapshot.fallback || !snapshot.conditions) {
    return { ...CLEAR_DAY, source: 'fallback' };
  }

  const c = snapshot.conditions;
  const altMslM = snapshot.position?.altMslM ?? 0;
  const baseMslM = cloudBaseMsl(c);
  const cover = clamp(c.cloud?.total ?? 0, 0, 1);
  const lowCover = clamp(c.cloud?.low ?? cover, 0, 1);
  const renderBaseMslM = cover < 0.08 ? null : visualCloudRenderBaseMsl(c, snapshot);

  const oc = overcastFactor({
    cloudCover: cover,
    cloudBaseMslM: baseMslM,
    cloudTopMslM: baseMslM != null ? baseMslM + 900 : null,
    altMslM,
  });

  const { near, far, clamped } = fogForVisibility(c.visibilityM);

  // Humidity thickens haze even when the model reports no visibility figure.
  const rh = c.rh ?? 50;
  const humidityHaze = clamp((rh - 70) / 30, 0, 1);
  const hazeFar = c.visibilityM == null
    ? lerp(CLEAR_DAY.fogFar, 9000, humidityHaze)
    : far;
  const hazeNear = c.visibilityM == null
    ? lerp(CLEAR_DAY.fogNear, 900, humidityHaze)
    : near;

  // Overcast desaturates the sky toward grey; precipitation pushes it darker.
  const precip = c.precipMm ?? 0;
  const wet = clamp(precip / 2.5, 0, 1);
  const greyness = clamp(Math.max(oc, humidityHaze * 0.6, wet), 0, 1);

  const fogColor = mixHex(
    mixHex(CLEAR_DAY.fogColor, '#c3cad1', greyness),
    '#8d949b',
    wet * 0.7,
  );

  // Snow when the air at the surface is at or below freezing.
  const surfaceC = c.surfaceTempK != null ? c.surfaceTempK - 273.15 : null;
  const frozen = surfaceC != null && surfaceC <= 0.5;

  return {
    source: snapshot.quality,
    fogColor,
    fogNear: hazeNear,
    fogFar: hazeFar,
    fogClamped: clamped,

    // Keep rayleigh inside the band proven safe for the three.js Sky shader:
    // above ~1.0 the channels saturate and the sky renders pure white. See
    // the comment in Airport.jsx recording that investigation.
    turbidity: lerp(CLEAR_DAY.turbidity, 9, greyness),
    rayleigh: lerp(CLEAR_DAY.rayleigh, 0.16, greyness),
    mieCoefficient: lerp(CLEAR_DAY.mieCoefficient, 0.012, greyness),
    mieDirectionalG: CLEAR_DAY.mieDirectionalG,

    // An overcast kills the sun's directionality and raises ambient fill —
    // which is exactly why shadows vanish under a solid deck.
    sunIntensity: lerp(CLEAR_DAY.sunIntensity, 0.35, oc),
    sunColor: mixHex(CLEAR_DAY.sunColor, '#dfe4ea', oc),
    hemiIntensity: lerp(CLEAR_DAY.hemiIntensity, 0.95, oc * 0.6),
    fillIntensity: lerp(CLEAR_DAY.fillIntensity, 0.30, oc),

    cloudCover: cover,
    cloudOpacity: clamp(lerp(0.35, 0.92, Math.max(lowCover, cover * 0.65)), 0, 1),
    cloudBaseMslM: baseMslM,
    /** Rendering-only deck altitude (MSLm). Differs from `cloudBaseMslM` when ceiling/base is unknown. */
    cloudRenderBaseMslM: renderBaseMslM,
    /** 0 = draw nothing, 1-3 decks of billboards. */
    cloudLayers: cover < 0.08 ? 0 : cover < 0.4 ? 1 : cover < 0.75 ? 2 : 3,

    rainRate: frozen ? 0 : clamp(precip / 4, 0, 1),
    snowRate: frozen ? clamp(precip / 4, 0, 1) : 0,
  };
}
