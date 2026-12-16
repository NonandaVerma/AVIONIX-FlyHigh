/**
 * Isolating why the engine cranks but never catches.
 * Crank for N seconds, RELEASE the starter, then run on and see whether the
 * engine sustains itself. "Still turning while the starter is engaged" is not
 * the same thing as "running".
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSBSimSdk } from '@0x62/jsbsim-wasm';

const O = {
  moduleUrl: import.meta.resolve('@0x62/jsbsim-wasm/wasm/module'),
  wasmUrl: import.meta.resolve('@0x62/jsbsim-wasm/wasm/binary'),
};
const SRC = 'd:/Aircraft-simulator-3d/research/JSBSim';

async function build() {
  const sdk = await JSBSimSdk.create(O);
  sdk.mkdir('aircraft/c172p'); sdk.mkdir('engine'); sdk.mkdir('systems');
  for (const f of ['aircraft/c172p/c172p.xml', 'aircraft/c172p/reset00.xml',
                   'engine/eng_io320.xml', 'engine/prop_75in2f.xml']) {
    sdk.writeDataFile(f, readFileSync(join(SRC, f)));
  }
  sdk.configurePaths({ aircraftPath: 'aircraft', enginePath: 'engine', systemsPath: 'systems' });
  sdk.loadModelWithOptions('c172p');
  sdk.setPropertyValue('ic/h-agl-ft', 4.43);
  sdk.setDt(1 / 120);
  sdk.runIc();
  for (const b of ['left', 'right', 'center']) sdk.setPropertyValue(`fcs/${b}-brake-cmd-norm`, 1);
  for (let i = 0; i < 240; i++) sdk.run();
  return sdk;
}

async function trial(label, mags, crankSec) {
  const sdk = await build();
  const P = (k) => sdk.getPropertyValue(k);
  const S = (k, v) => sdk.setPropertyValue(k, v);

  S('fcs/mixture-cmd-norm', 1);
  S('fcs/throttle-cmd-norm', 0.2);

  const trace = [];
  for (let i = 0; i < 120 * crankSec; i++) {
    S('propulsion/magneto_cmd', mags);
    S('propulsion/starter_cmd', 1);
    sdk.run();
    if (i % 120 === 0) trace.push(P('propulsion/engine[0]/engine-rpm').toFixed(0));
  }
  // Release the starter and see whether it keeps itself alive.
  for (let i = 0; i < 120 * 4; i++) {
    S('propulsion/magneto_cmd', mags);
    S('propulsion/starter_cmd', 0);
    sdk.run();
  }
  console.log(
    `${label.padEnd(24)} crank=${String(crankSec).padStart(2)}s | AFTER RELEASE ` +
    `rpm=${P('propulsion/engine[0]/engine-rpm').toFixed(0).padStart(5)} ` +
    `hp=${P('propulsion/engine[0]/power-hp').toFixed(1).padStart(6)} ` +
    `fuelflow=${P('propulsion/engine[0]/fuel-flow-rate-pps').toFixed(5)} ` +
    `| crank trace: ${trace.join(' ')}`,
  );
  sdk.destroy();
}

await trial('magnetos BOTH', 3, 2);
await trial('magnetos BOTH', 3, 4);
await trial('magnetos BOTH', 3, 8);
await trial('magnetos OFF (control)', 0, 8);
