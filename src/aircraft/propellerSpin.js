/**
 * How a propeller is drawn at speed.
 *
 * ── The problem with just spinning it ──
 * A 172's propeller turns 2,300–2,700 rpm, which is 38–45 revolutions per
 * second. At 60 fps a two-blade prop advances most of a full turn between
 * frames, so it does not read as "spinning" at all: it strobes, appears to
 * crawl backwards, or — if you slow it down to stop that — looks like a desk
 * fan idling. Neither is what a propeller looks like.
 *
 * The earlier implementation took the second route, scaling the rate to 5% of
 * true. It avoided the strobing and produced exactly the lazy-fan look.
 *
 * ── What a real propeller looks like ──
 * Below a few hundred rpm you see individual blades. As it winds up the blades
 * smear and a translucent disc appears, and above roughly idle you see mostly
 * disc with a faint blur where the blades are. That is what the eye does, and
 * it is what this models:
 *
 *   - the BLADES turn at the true rate and fade out as rpm rises
 *   - a translucent DISC fades in over the same range
 *
 * Both are driven by actual engine RPM from telemetry, so the propeller is
 * still a readout of the simulation: stopped means stopped, idling looks like
 * idling, and full power looks like full power.
 */

/** Below this the blades are fully solid and there is no disc. */
const BLADE_SOLID_RPM = 350;
/** Above this the blades are at their minimum visibility. */
const BLADE_GONE_RPM = 1100;

/**
 * Blades never fade to NOTHING.
 *
 * Fading them out completely was wrong, and it looked wrong: all that was left
 * was the spinner and a flat grey circle, which reads as a cone rotating with
 * a dome over it rather than as a propeller. A real propeller at speed still
 * shows faint streaks where the blades are — that smear is most of what tells
 * you it is turning.
 */
const BLADE_MIN_OPACITY = 0.22;

/**
 * Disc opacity at full chat. Very faint: at 0.30 the disc read as a solid grey
 * bubble in front of the aeroplane. The blur should suggest a propeller, not
 * replace it.
 */
const DISC_MAX_OPACITY = 0.10;

const clamp01 = (v) => Math.max(0, Math.min(1, v));

/**
 * The apparent rate, once the blades are smeared, in radians per second.
 *
 * ── Why this is not the true rate ──
 * At 2,125 rpm the propeller turns 35 times a second. A 60 Hz display samples
 * it 60 times a second, so each frame the blades advance about 210 degrees.
 * That is the classic wagon-wheel case: the blades appear to crawl, jitter, or
 * rotate slowly BACKWARDS, and the aeroplane looks like it has a cone turning
 * lazily on the nose rather than a propeller spinning.
 *
 * Turning at the true rate is physically honest and visually wrong, and no
 * amount of blur fixes it, because the aliasing is in the sampling.
 *
 * So above the smear threshold the blades turn at a fixed apparent rate chosen
 * to be far from any common refresh rate — about 4 revolutions per second,
 * which reads as "fast" to the eye and never aliases at 30, 60, 120 or 144 Hz.
 * The IMPRESSION of speed comes from the blur disc and the faded blades, which
 * are both still driven by real RPM.
 *
 * Below the threshold the true rate is used, because there the eye can follow
 * individual blades and anything else would be visibly wrong: a propeller
 * ticking over at 200 rpm really does turn slowly.
 */
const APPARENT_RAD_PER_SEC = 4.3 * 2 * Math.PI;

/**
 * Radians to advance this frame.
 *
 * Returned as a delta rather than an absolute angle so the caller accumulates
 * it; that keeps the blades continuous across frame-rate changes instead of
 * jumping when dt varies.
 */
export function spinDelta(rpm, dt) {
  const trueRate = (rpm / 60) * 2 * Math.PI;
  // Blend from the true rate to the apparent rate over the same range across
  // which the blades smear, so there is no visible jump as it winds up.
  const blend = clamp01((rpm - BLADE_SOLID_RPM) / (BLADE_GONE_RPM - BLADE_SOLID_RPM));
  const rate = trueRate * (1 - blend) + Math.min(trueRate, APPARENT_RAD_PER_SEC) * blend;
  // Negative: a Lycoming turns clockwise seen from behind, which is negative
  // about the model's forward axis.
  return -rate * dt;
}

/** 1 = solid blades, BLADE_MIN_OPACITY = smeared but still visible. */
export function bladeOpacity(rpm) {
  if (rpm <= BLADE_SOLID_RPM) return 1;
  const f = clamp01(1 - (rpm - BLADE_SOLID_RPM) / (BLADE_GONE_RPM - BLADE_SOLID_RPM));
  return BLADE_MIN_OPACITY + f * (1 - BLADE_MIN_OPACITY);
}

/** 0 = no disc, DISC_MAX_OPACITY = fully wound up. */
export function discOpacity(rpm) {
  if (rpm <= BLADE_SOLID_RPM * 0.6) return 0;
  const f = clamp01((rpm - BLADE_SOLID_RPM * 0.6) / (BLADE_GONE_RPM - BLADE_SOLID_RPM * 0.6));
  return f * DISC_MAX_OPACITY;
}

/**
 * Prepare a material so it can fade.
 *
 * The material is CLONED first: propeller blades share their material with
 * other parts of the airframe, and making it transparent in place would fade
 * the fuselage too.
 */
export function makeFadeable(mesh) {
  const clone = (m) => {
    const c = m.clone();
    c.transparent = true;
    c.depthWrite = true;
    return c;
  };
  mesh.material = Array.isArray(mesh.material)
    ? mesh.material.map(clone)
    : clone(mesh.material);
  return mesh.material;
}

/** Apply an opacity to whatever material arrangement a mesh has. */
export function setOpacity(mesh, opacity) {
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  for (const m of mats) {
    if (!m) continue;
    m.opacity = opacity;
    m.visible = opacity > 0.01;
  }
}
