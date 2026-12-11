/**
 * Captures the aircraft from the angles the brief lists, using the free
 * camera so the airframe can be inspected from any side at a fixed distance.
 */
import { chromium } from 'playwright-core';

// Which aircraft configuration to test. Defaults to PRODUCTION (c172s); set
// AIRCRAFT=c172p to run this same suite against the legacy regression baseline.
const SIM_URL = 'http://localhost:5173/'
  + (process.env.AIRCRAFT ? `?aircraft=${process.env.AIRCRAFT}` : '');

const b = await chromium.launch({channel:'chrome',headless:true});
const p = await b.newPage({viewport:{width:1400,height:800}});
const errs=[]; p.on('pageerror',e=>errs.push(e.message));
await p.goto(SIM_URL,{waitUntil:'domcontentloaded'});
await p.waitForFunction(()=>window.__sim?.ready===true,null,{timeout:120000});
await p.waitForFunction(()=>{let f=false;window.__r3fScene?.traverse(o=>{if(o.name==='propelting')f=true;});return f;},null,{timeout:180000});
await p.waitForTimeout(3500);           // let textures finish uploading

// Switch to the free camera FIRST (the panel must still be visible to click
// it), then hide the overlays for clean shots.
await p.getByText('free',{exact:true}).click();
await p.waitForTimeout(500);
await p.keyboard.press('KeyH');
await p.waitForTimeout(400);

const shoot = async (name, az, el, dist) => {
  await p.evaluate(([az,el,dist]) => {
    const THREE = window.__THREE, cam = window.__r3fCamera;
    // Aircraft world position from telemetry-driven pose.
    let plane=null; window.__r3fScene.traverse(o=>{ if(o.name==='Sketchfab_model') plane=o; });
    const c = new THREE.Vector3(); plane.getWorldPosition(c);
    const a=az*Math.PI/180, e=el*Math.PI/180;
    cam.position.set(c.x+dist*Math.cos(e)*Math.sin(a), c.y+dist*Math.sin(e)+1.0, c.z+dist*Math.cos(e)*Math.cos(a));
    cam.lookAt(c.x, c.y+0.6, c.z);
    cam.fov=40; cam.updateProjectionMatrix();
  }, [az,el,dist]);
  await p.waitForTimeout(260);
  await p.screenshot({path:`docs/implementation/ac-${name}.png`});
};

// Runway heading is 135 deg, so offset azimuths to get true aircraft-relative views.
const H = 135;
await shoot('front',        H+180, 6, 16);
await shoot('rear',         H,     6, 16);
await shoot('left',         H+90,  4, 18);
await shoot('right',        H-90,  4, 18);
await shoot('above',        H+180, 62, 18);
await shoot('below',        H+180,-18, 16);
await shoot('front-left',   H+140, 12, 16);
await shoot('front-right',  H-140, 12, 16);
await shoot('rear-left',    H+40,  12, 16);
await shoot('rear-right',   H-40,  12, 16);
console.log('errors:', errs.length?errs.slice(0,3).join(' | '):'none');
await b.close();
