import { readFileSync } from 'node:fs'; import { join } from 'node:path';
import { JSBSimSdk } from '@0x62/jsbsim-wasm';
const sdk = await JSBSimSdk.create({
  moduleUrl: import.meta.resolve('@0x62/jsbsim-wasm/wasm/module'),
  wasmUrl: import.meta.resolve('@0x62/jsbsim-wasm/wasm/binary')});
const SRC='d:/Aircraft-simulator-3d/research/JSBSim';
sdk.mkdir('aircraft/c172p'); sdk.mkdir('engine'); sdk.mkdir('systems');
for (const f of ['aircraft/c172p/c172p.xml','aircraft/c172p/reset00.xml','engine/eng_io320.xml','engine/prop_75in2f.xml'])
  sdk.writeDataFile(f, readFileSync(join(SRC,f)));
sdk.configurePaths({aircraftPath:'aircraft',enginePath:'engine',systemsPath:'systems'});
sdk.loadModelWithOptions('c172p');
const P=k=>sdk.getPropertyValue(k), S=(k,v)=>sdk.setPropertyValue(k,v);
S('ic/terrain-elevation-ft',66); S('ic/h-agl-ft',4.43); S('ic/u-fps',0);
sdk.setDt(1/120); sdk.runIc();
S('fcs/left-brake-cmd-norm',1);S('fcs/right-brake-cmd-norm',1);S('fcs/center-brake-cmd-norm',1);
for(let i=0;i<240;i++) sdk.run();
S('fcs/mixture-cmd-norm',1); S('fcs/throttle-cmd-norm',0.2); S('propulsion/magneto_cmd',3); S('propulsion/starter_cmd',1);
console.log('  t   rpm   power-hp  set-running  starter  fuel-flow');
for(let i=0;i<=120*14;i++){
  if(i%120===0){
    console.log([ (i/120).toFixed(0).padStart(3),
      P('propulsion/engine[0]/engine-rpm').toFixed(0).padStart(6),
      P('propulsion/engine[0]/power-hp').toFixed(2).padStart(9),
      P('propulsion/engine[0]/set-running').toFixed(0).padStart(12),
      P('propulsion/starter_cmd').toFixed(0).padStart(8),
      P('propulsion/engine[0]/fuel-flow-rate-pps').toFixed(4).padStart(10)].join(''));
  }
  if(i===120*6) S('propulsion/starter_cmd',0);
  sdk.run();
}
sdk.destroy();
