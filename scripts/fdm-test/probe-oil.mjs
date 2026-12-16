import { readFileSync } from 'node:fs'; import { join } from 'node:path';
import { JSBSimSdk } from '@0x62/jsbsim-wasm';
const sdk = await JSBSimSdk.create({moduleUrl:import.meta.resolve('@0x62/jsbsim-wasm/wasm/module'),wasmUrl:import.meta.resolve('@0x62/jsbsim-wasm/wasm/binary')});
const SRC='d:/Aircraft-simulator-3d/research/JSBSim';
sdk.mkdir('aircraft/c172p'); sdk.mkdir('engine'); sdk.mkdir('systems');
for (const f of ['aircraft/c172p/c172p.xml','aircraft/c172p/reset00.xml','engine/eng_io320.xml','engine/prop_75in2f.xml'])
  sdk.writeDataFile(f, readFileSync(join(SRC,f)));
sdk.configurePaths({aircraftPath:'aircraft',enginePath:'engine',systemsPath:'systems'});
sdk.loadModelWithOptions('c172p');
const P=k=>sdk.getPropertyValue(k), S=(k,v)=>sdk.setPropertyValue(k,v);
S('ic/terrain-elevation-ft',66); S('ic/h-agl-ft',4.43); sdk.setDt(1/120); sdk.runIc();
S('fcs/mixture-cmd-norm',1);S('fcs/throttle-cmd-norm',0.5);S('propulsion/magneto_cmd',3);S('propulsion/starter_cmd',1);
for(let i=0;i<120*20;i++){ if(i===120*5) S('propulsion/starter_cmd',0); sdk.run(); }
for (const k of ['propulsion/engine[0]/oil-temperature-degf','propulsion/engine[0]/oil-pressure-psi',
                 'propulsion/engine[0]/egt-degF','propulsion/engine[0]/cht-degF',
                 'propulsion/engine[0]/power-hp','propulsion/engine[0]/engine-rpm',
                 'propulsion/total-fuel-lbs','propulsion/tank[0]/contents-lbs','propulsion/tank[1]/contents-lbs'])
  console.log(k.padEnd(45), P(k).toFixed(3));
sdk.destroy();
