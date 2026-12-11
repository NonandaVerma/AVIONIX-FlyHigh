/**
 * The instrument panel, drawn as ONE high-resolution canvas texture.
 *
 * WHY: the first cockpit was built from box geometry and looked like boxes.
 * Real browser sims (GeoFS and friends) use a textured panel model. We cannot
 * ship a licensed photo-textured GLB under the zero-cost constraint, but we
 * can draw the panel ourselves — cream face, recessed bezels, placards,
 * screws, switch rows, avionics stack — and composite the LIVE instrument
 * canvases into their cut-outs every frame.
 *
 * This keeps the Rule-3 guarantee intact: the gauge pixels are still produced
 * by instruments/sixPack.js from real telemetry. Only the surround is artwork.
 *
 * Texture space is 2048 x 840 for a 1.12 x 0.46 m panel (~44 x 18 in), so one
 * texture pixel is about 0.55 mm — fine enough to read placards.
 */

export const PANEL_TEX_W = 2048;
export const PANEL_TEX_H = 840;

/** Instrument cut-outs in texture pixels. A 3.125 in gauge is ~146 px here. */
const D = 146;
const COL = 158;
const PILOT_CX = 470;

export const INSTRUMENT_SLOTS = {
  asi: { x: PILOT_CX, y: 232, d: D },
  ai: { x: PILOT_CX + COL, y: 232, d: D },
  alt: { x: PILOT_CX + COL * 2, y: 232, d: D },
  tc: { x: PILOT_CX, y: 232 + COL, d: D },
  dg: { x: PILOT_CX + COL, y: 232 + COL, d: D },
  vsi: { x: PILOT_CX + COL * 2, y: 232 + COL, d: D },
  rpm: { x: PILOT_CX + COL * 0.5, y: 232 + COL * 2, d: D * 0.96 },
  fuel: { x: 1620, y: 240, d: 120 },
  oilt: { x: 1790, y: 240, d: 120 },
};

const CREAM = '#c9c4b6';
const CREAM_DARK = '#b3ae9f';

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** Deterministic speckle, so the face is not a flat fill. No Math.random. */
function grain(ctx, w, h) {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = ((i * 2654435761) % 23) - 11;
    d[i] += n;
    d[i + 1] += n;
    d[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
}

function screw(ctx, x, y, r = 6) {
  ctx.fillStyle = '#8e8a7e';
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#5d5a52';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x - r * 0.6, y);
  ctx.lineTo(x + r * 0.6, y);
  ctx.stroke();
}

function placard(ctx, x, y, text, size = 15, colour = '#3a362e') {
  ctx.fillStyle = colour;
  ctx.font = '600 ' + size + 'px ui-monospace, Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
}

/** A recessed hole with an inner shadow, ready to receive a gauge. */
function cutout(ctx, x, y, d) {
  const r = d / 2;
  ctx.save();
  ctx.fillStyle = '#0a0c0d';
  ctx.beginPath();
  ctx.arc(x, y, r + 7, 0, Math.PI * 2);
  ctx.fill();
  const g = ctx.createRadialGradient(x, y, r, x, y, r + 10);
  g.addColorStop(0, 'rgba(0,0,0,0.7)');
  g.addColorStop(1, 'rgba(255,255,255,0.07)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r + 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** Avionics / radio stack on the right of the panel. */
function radioStack(ctx, x, y, w, h) {
  ctx.fillStyle = '#2a2d30';
  roundRect(ctx, x, y, w, h, 8);
  ctx.fill();
  ctx.strokeStyle = '#17191b';
  ctx.lineWidth = 3;
  ctx.stroke();

  const rows = 6;
  const rh = (h - 18) / rows;
  for (let i = 0; i < rows; i++) {
    const ry = y + 9 + i * rh;
    ctx.fillStyle = i % 2 ? '#1f2225' : '#262a2d';
    roundRect(ctx, x + 8, ry + 3, w - 16, rh - 6, 4);
    ctx.fill();

    // Frequency window, deliberately BLANK. These radios are not modelled, and
    // painting fake frequencies would be the decorative fiction Rule 3 forbids.
    ctx.fillStyle = '#0d1a12';
    roundRect(ctx, x + 18, ry + 10, w * 0.42, rh - 22, 3);
    ctx.fill();
    ctx.strokeStyle = '#0a0c0d';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    for (const kx of [w * 0.66, w * 0.82]) {
      ctx.fillStyle = '#15171a';
      ctx.beginPath();
      ctx.arc(x + kx, ry + rh / 2, rh * 0.26, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#3e4246';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    for (let b = 0; b < 4; b++) {
      ctx.fillStyle = '#34383c';
      roundRect(ctx, x + 18 + b * 26, ry + rh - 16, 18, 8, 2);
      ctx.fill();
    }
  }
}

function switchRow(ctx, x, y, labels) {
  labels.forEach((label, i) => {
    const sx = x + i * 74;
    ctx.fillStyle = '#9a958a';
    roundRect(ctx, sx - 13, y - 20, 26, 40, 5);
    ctx.fill();
    ctx.strokeStyle = '#5f5c54';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#2c2f33';
    roundRect(ctx, sx - 5, y - 32, 10, 24, 4);
    ctx.fill();
    placard(ctx, sx, y + 33, label, 12);
  });
}

/** Static panel artwork. Drawn once; gauges composited over it each frame. */
export function drawPanelArtwork(ctx) {
  const W = PANEL_TEX_W;
  const H = PANEL_TEX_H;

  const base = ctx.createLinearGradient(0, 0, 0, H);
  base.addColorStop(0, CREAM_DARK);
  base.addColorStop(0.18, CREAM);
  base.addColorStop(1, '#a7a294');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, W, H);
  grain(ctx, W, H);

  // Shadow thrown by the coaming across the top of the panel.
  const hood = ctx.createLinearGradient(0, 0, 0, 150);
  hood.addColorStop(0, 'rgba(0,0,0,0.55)');
  hood.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = hood;
  ctx.fillRect(0, 0, W, 150);

  ctx.strokeStyle = 'rgba(0,0,0,0.25)';
  ctx.lineWidth = 2;
  for (const sx of [330, 1020, 1520]) {
    ctx.beginPath();
    ctx.moveTo(sx, 40);
    ctx.lineTo(sx, H - 40);
    ctx.stroke();
  }
  for (const pt of [[60, 60], [60, H - 60], [1980, 60], [1980, H - 60], [340, 60], [1010, 60], [1010, H - 60], [1530, 60]]) {
    screw(ctx, pt[0], pt[1]);
  }

  for (const id of Object.keys(INSTRUMENT_SLOTS)) {
    const s = INSTRUMENT_SLOTS[id];
    cutout(ctx, s.x, s.y, s.d);
  }

  placard(ctx, INSTRUMENT_SLOTS.asi.x, 132, 'AIRSPEED', 14);
  placard(ctx, INSTRUMENT_SLOTS.ai.x, 132, 'ATTITUDE', 14);
  placard(ctx, INSTRUMENT_SLOTS.alt.x, 132, 'ALTIMETER', 14);
  placard(ctx, INSTRUMENT_SLOTS.rpm.x, INSTRUMENT_SLOTS.rpm.y + 98, 'TACHOMETER', 13);

  radioStack(ctx, 1080, 90, 380, H - 190);
  placard(ctx, 1270, 60, 'AVIONICS', 15, '#44403a');

  // Blanked instrument positions — left honestly empty and labelled rather
  // than painted with gauges that do not work.
  for (const pt of [[1620, 420]]) {
    ctx.fillStyle = '#6f6b61';
    ctx.beginPath();
    ctx.arc(pt[0], pt[1], 62, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#55524a';
    ctx.lineWidth = 3;
    ctx.stroke();
    placard(ctx, pt[0], pt[1] - 8, 'NOT', 13, '#4a473f');
    placard(ctx, pt[0], pt[1] + 10, 'FITTED', 13, '#4a473f');
  }

  switchRow(ctx, 110, 220, ['MASTER', 'BEACON', 'NAV', 'STROBE']);
  placard(ctx, 170, 330, 'ELECTRICAL', 14, '#44403a');

  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  roundRect(ctx, 60, 400, 250, 150, 8);
  ctx.fill();
  placard(ctx, 185, 428, 'FUEL  QTY', 13, '#3a362e');
  placard(ctx, 185, 490, 'NOT FITTED', 14, '#5a564d');

  placard(ctx, 980, H - 44, 'THROTTLE', 15, '#2e2b25');
  placard(ctx, 1140, H - 44, 'MIXTURE', 15, '#6b2420');
  placard(ctx, 790, H - 44, 'CARB HEAT', 14, '#2e2b25');

  ctx.fillStyle = 'rgba(0,0,0,0.12)';
  roundRect(ctx, W - 320, H - 92, 250, 50, 5);
  ctx.fill();
  placard(ctx, W - 195, H - 67, 'CESSNA  172P', 16, '#3f3b34');
}

/** Draw the live gauge canvases into their cut-outs. */
export function compositeInstruments(ctx, artwork, gauges) {
  ctx.drawImage(artwork, 0, 0);
  for (const id of Object.keys(INSTRUMENT_SLOTS)) {
    const s = INSTRUMENT_SLOTS[id];
    const g = gauges.get(id);
    if (g) ctx.drawImage(g, s.x - s.d / 2, s.y - s.d / 2, s.d, s.d);
  }
}
