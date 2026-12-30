/**
 * Cessna 172S electrical and fuel-valve systems.
 *
 * ── Why this module exists ──
 * JSBSim's c172 configuration declares exactly four flight-control channels —
 * Pitch, Roll, Yaw, Flaps. It models no electrical system, no bus, no
 * alternator and no fuel valve. So a master switch, an alternator switch, an
 * avionics switch or a fuel selector has nothing in the FDM to act on.
 *
 * The project rule is that a cockpit control must change a simulation
 * variable, not merely animate. That leaves two honest options: leave the
 * switches out, or model the systems. This models them.
 *
 * It runs INSIDE the FDM worker, at the simulation step rate, so it can gate
 * what JSBSim receives. That is what makes it a system rather than a UI state:
 * turning the master off does not grey out a button, it makes the starter
 * inoperative.
 *
 * ── What is genuinely simulated ──
 *   battery charge, bus voltage and bus current
 *   master switch gating the starter and the avionics bus
 *   alternator charging the battery when the engine is turning
 *   avionics bus powering the G1000 displays
 *   fuel valve: OFF starves the engine
 *
 * ── What is NOT simulated, and must not be claimed ──
 *   LEFT/RIGHT tank SELECTION. JSBSim's tank-to-engine feed is fixed in the
 *   aircraft XML and is not writable at runtime, so selecting LEFT does not
 *   actually drain the left tank. The selector is therefore modelled as a
 *   fuel VALVE (OFF vs flowing) and the position is reported honestly, but
 *   per-tank feed is not implemented. Documented, not faked.
 *
 *   Lighting, pitot heat, transponder and circuit breakers. No loads for them
 *   are modelled here, so no switches were created for them.
 */

/** Nominal 24 V lead-acid battery, as fitted to the 172S. */
const BATTERY_NOMINAL_V = 24.0;
/** Alternator regulated bus voltage with the engine turning. */
const ALTERNATOR_V = 28.0;
/** RPM at which the alternator starts producing useful output. */
const ALTERNATOR_CUT_IN_RPM = 1000;
/** Amp-hours. A 172S battery is a small one; this is deliberately modest so
 *  that leaving the master on has a consequence within a session. */
const BATTERY_CAPACITY_AH = 24;

/** Steady loads in amps when energised. */
const LOAD_AMPS = {
  base: 4, // instruments, fuel pumps, annunciators
  avionics: 10, // G1000 PFD + MFD
  starter: 90, // cranking draws heavily

  /*
    Exterior lighting. Real draws for a C172S, and they are not trivial: the
    landing light alone is comparable to the whole avionics stack, which is
    why leaving it on with the alternator failed is a genuine way to flatten
    a battery before you reach the ground.
  */
  beacon: 1.5,
  navLights: 3,
  strobe: 2.5,
  taxiLight: 6,
  landingLight: 9,
  panelLights: 2,
};

export function createElectricalFuelSystem() {
  /** State of charge, 0..1. Starts full. */
  let batteryCharge = 1.0;

  return {
    /**
     * Advance the systems one step and decide what JSBSim is allowed to see.
     *
     * @param controls commanded values (master, alternator, avionics, fuelSelector, starter, mixture)
     * @param rpm      current engine RPM, for alternator cut-in
     * @param dt       seconds
     * @returns {{ starterAllowed:boolean, mixture:number, busVolts:number,
     *             busAmps:number, batteryCharge:number, avionicsPowered:boolean }}
     */
    step(controls, rpm, dt) {
      const master = controls.master ? 1 : 0;
      const alternatorSwitch = controls.alternator ? 1 : 0;
      const avionicsSwitch = controls.avionics ? 1 : 0;

      // Nothing downstream of the master is energised without it. This is the
      // single most important dependency in the whole model: it is what makes
      // the master switch a system rather than a label.
      const avionicsPowered = Boolean(master && avionicsSwitch);

      const cranking = Boolean(master && controls.starter);
      const alternatorOnline = Boolean(master && alternatorSwitch && rpm > ALTERNATOR_CUT_IN_RPM);

      let loadAmps = 0;
      if (master) loadAmps += LOAD_AMPS.base;
      if (avionicsPowered) loadAmps += LOAD_AMPS.avionics;
      if (cranking) loadAmps += LOAD_AMPS.starter;

      /*
        Lighting loads, each only while actually switched on and powered.
        Summed here rather than estimated, so the ammeter tells the truth
        about what the pilot has turned on — and so a night flight with the
        landing light left on really does run the battery down faster.
      */
      if (master) {
        for (const key of ['beacon', 'navLights', 'strobe', 'taxiLight', 'landingLight']) {
          if (controls[key]) loadAmps += LOAD_AMPS[key];
        }
        loadAmps += LOAD_AMPS.panelLights * Math.min(1, Math.max(0, controls.panelLights ?? 0));
      }

      // Net current: the alternator carries the load and charges the battery;
      // otherwise the battery carries it alone.
      let busAmps;
      if (alternatorOnline) {
        // Charge at up to 20 A, tapering as the battery fills.
        const chargeAmps = Math.min(20, (1 - batteryCharge) * 60);
        busAmps = -chargeAmps;
        batteryCharge = Math.min(1, batteryCharge + (chargeAmps * dt) / 3600 / BATTERY_CAPACITY_AH);
      } else {
        busAmps = loadAmps;
        batteryCharge = Math.max(0, batteryCharge - (loadAmps * dt) / 3600 / BATTERY_CAPACITY_AH);
      }

      // Voltage: regulated when the alternator is online, otherwise it sags
      // with state of charge and sags hard while cranking.
      let busVolts = 0;
      if (master) {
        busVolts = alternatorOnline
          ? ALTERNATOR_V
          : BATTERY_NOMINAL_V * (0.80 + 0.20 * batteryCharge) - (cranking ? 4 : 0);
      }

      // A flat battery cannot turn the starter. The threshold is deliberately
      // generous: this exists so that leaving the master on has a consequence,
      // not to make starting fiddly.
      const starterAllowed = Boolean(master) && busVolts > 18;

      // Fuel valve. OFF closes it, which starves the engine — modelled as idle
      // cutoff, because that is what a closed fuel valve does to a running
      // engine. See the header for what this does NOT model.
      const valveOpen = controls.fuelSelector !== 0;
      const mixture = valveOpen ? controls.mixture : 0;

      return {
        starterAllowed,
        mixture,
        busVolts,
        busAmps,
        batteryCharge,
        avionicsPowered,
      };
    },

    /** For a reset: put the battery back to full. */
    reset() { batteryCharge = 1.0; },
  };
}
