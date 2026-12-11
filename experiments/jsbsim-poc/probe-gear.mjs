import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSBSimSdk } from '@0x62/jsbsim-wasm';
const sdk = await JSBSimSdk.create({
  moduleUrl: import.meta.resolve('@0x62/jsbsim-wasm/wasm/module'),
  wasmUrl: import.meta.resolve('@0x62/jsbsim-wasm/wasm/binary'),
});
const SRC='d:/Aircraft-simulator-3d/research/JSBSim';
sdk.mkdir('aircraft/c172p'); sdk.mkdir('engine'); sdk.mkdir('systems');
for (const f of ['aircraft/c172p/c172p.xml','aircraft/c172p/reset00.xml','engine/eng_io320.xml','engine/prop_75in2f.xml'])
  sdk.writeDataFile(f, readFileSync(join(SRC,f)));
sdk.configurePaths({aircraftPath:'aircraft',enginePath:'engine',systemsPath:'systems'});
sdk.loadModelWithOptions('c172p');
const P=k=>sdk.getPropertyValue(k), S=(k,v)=>sdk.setPropertyValue(k,v);
S('ic/lat-gc-deg',37.5134); S('ic/long-gc-deg',-122.5011);
S('ic/terrain-elevation-ft',66); S('ic/h-agl-ft',4.43); S('ic/psi-true-deg',135); S('ic/u-fps',0);
sdk.setDt(1/120); sdk.runIc();
S('fcs/left-brake-cmd-norm',1);S('fcs/right-brake-cmd-norm',1);S('fcs/center-brake-cmd-norm',1);
for(let i=0;i<600;i++) sdk.run();
console.log('REST STATE');
console.log('  h-agl-ft (CG above ground):', P('position/h-agl-ft').toFixed(4), 'ft =', (P('position/h-agl-ft')*0.3048).toFixed(4),'m');
console.log('  pitch theta deg          :', P('attitude/theta-deg').toFixed(3));
console.log('  h-sl-ft                  :', P('position/h-sl-ft').toFixed(3), ' terrain:', P('position/terrain-elevation-asl-ft').toFixed(2));
for (let i=0;i<6;i++){
  const n=P(`gear/unit[${i}]/WOW`), c=P(`gear/unit[${i}]/compression-ft`);
  const x=P(`gear/unit[${i}]/x-position`), y=P(`gear/unit[${i}]/y-position`), z=P(`gear/unit[${i}]/z-position`);
  console.log(`  unit[${i}] WOW=${n} comp=${c.toFixed(4)}ft  struct(x,y,z)in = ${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)}`);
}
console.log('  CG x,y,z (in):', P('inertia/cg-x-in').toFixed(2), P('inertia/cg-y-in').toFixed(2), P('inertia/cg-z-in').toFixed(2));
console.log('  weight lbs   :', P('inertia/weight-lbs').toFixed(1), ' empty:', P('inertia/empty-weight-lbs').toFixed(1));
sdk.destroy();
