import { chromium } from 'playwright-core';

// Which aircraft configuration to test. Defaults to PRODUCTION (c172s); set
// AIRCRAFT=c172p to run this same suite against the legacy regression baseline.
const SIM_URL = 'http://localhost:5173/'
  + (process.env.AIRCRAFT ? `?aircraft=${process.env.AIRCRAFT}` : '');

const b = await chromium.launch({channel:'chrome',headless:true});
const p = await b.newPage();
await p.goto(SIM_URL,{waitUntil:'domcontentloaded'});
const out = await p.evaluate(async () => {
  const urls = [
    'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/14/2616/6347.png',
    'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/12/654/1586.png',
    'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/14/6336/2623',
  ];
  const res = [];
  for (const u of urls) {
    try {
      const r = await fetch(u);
      res.push({ u: u.slice(-44), status: r.status, type: r.headers.get('content-type'),
                 cors: r.headers.get('access-control-allow-origin') });
    } catch (e) { res.push({ u: u.slice(-44), error: String(e).slice(0,90) }); }
  }
  return res;
});
console.log(JSON.stringify(out,null,1));
await b.close();
