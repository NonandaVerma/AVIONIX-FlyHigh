/**
 * Canvas renderer for round instruments.
 *
 * Each instrument draws its static face ONCE into an offscreen canvas, then
 * every frame only redraws the needles on top. Redrawing engraved tick marks
 * and numerals 60 times a second is pure waste, and six gauges doing it would
 * cost real frame time.
 *
 * The resulting canvas becomes a CanvasTexture on a mesh in the cockpit, so the
 * same code serves both the 2D panel and the 3D instrument faces.
 */

// Faces lifted off pure black: against a translucent glass panel the old
// near-black dials merged into the surround and the markings were hard to
// read. Still dark enough to read over bright sky.
const FACE = '#1b2026';
const RING = '#39424c';
const MARK = '#ffffff';
const DIM = '#a4b2bf';
const NEEDLE = '#f2f6fa';
const WARN = '#d14b4b';
const CAUTION = '#d6a93c';
const GREEN = '#4f9d5d';

export function createDial(size = 256) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const face = document.createElement('canvas');
  face.width = face.height = size;
  return { canvas, ctx, face, faceCtx: face.getContext('2d'), size, drawn: false };
}

const TAU = Math.PI * 2;

/** Bezel, background and title — the parts that never change. */
export function drawBezel(ctx, size, title) {
  const r = size / 2;
  ctx.clearRect(0, 0, size, size);
  const g = ctx.createRadialGradient(r * 0.78, r * 0.62, r * 0.1, r, r, r);
  g.addColorStop(0, '#242b33');
  g.addColorStop(1, FACE);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(r, r, r - 2, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = RING;
  ctx.lineWidth = size * 0.035;
  ctx.stroke();
  if (title) {
    ctx.fillStyle = DIM;
    ctx.font = `600 ${size * 0.058}px ui-monospace, Consolas, monospace`;
    ctx.textAlign = 'center';
    ctx.fillText(title, r, r * 1.56);
  }
}

/**
 * Tick marks and numerals around a circular scale.
 * `mapValue` turns a value into an angle in radians (0 = straight up, clockwise).
 */
export function drawScale(ctx, size, { min, max, major, minor, mapValue, label, labelEvery = 1 }) {
  const r = size / 2;
  ctx.save();
  ctx.translate(r, r);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  if (minor) {
    for (let v = min; v <= max + 1e-9; v += minor) {
      const a = mapValue(v);
      ctx.strokeStyle = DIM;
      ctx.lineWidth = size * 0.008;
      ctx.beginPath();
      ctx.moveTo(Math.sin(a) * r * 0.86, -Math.cos(a) * r * 0.86);
      ctx.lineTo(Math.sin(a) * r * 0.8, -Math.cos(a) * r * 0.8);
      ctx.stroke();
    }
  }

  let i = 0;
  for (let v = min; v <= max + 1e-9; v += major, i++) {
    const a = mapValue(v);
    ctx.strokeStyle = MARK;
    ctx.lineWidth = size * 0.014;
    ctx.beginPath();
    ctx.moveTo(Math.sin(a) * r * 0.88, -Math.cos(a) * r * 0.88);
    ctx.lineTo(Math.sin(a) * r * 0.74, -Math.cos(a) * r * 0.74);
    ctx.stroke();

    if (i % labelEvery === 0) {
      ctx.fillStyle = MARK;
      ctx.font = `600 ${size * 0.085}px ui-monospace, Consolas, monospace`;
      ctx.fillText(label ? label(v) : String(v), Math.sin(a) * r * 0.62, -Math.cos(a) * r * 0.62);
    }
  }
  ctx.restore();
}

/** Coloured arc — airspeed white/green/yellow bands, tachometer green arc. */
export function drawArc(ctx, size, from, to, mapValue, colour, width = 0.05) {
  const r = size / 2;
  ctx.save();
  ctx.translate(r, r);
  ctx.rotate(-Math.PI / 2);
  ctx.strokeStyle = colour;
  ctx.lineWidth = size * width;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.82, mapValue(from), mapValue(to));
  ctx.stroke();
  ctx.restore();
}

/** A pointer from the centre. */
export function drawNeedle(ctx, size, angle, { length = 0.72, width = 0.03, colour = NEEDLE, tail = 0.12 } = {}) {
  const r = size / 2;
  ctx.save();
  ctx.translate(r, r);
  ctx.rotate(angle);
  ctx.fillStyle = colour;
  ctx.beginPath();
  ctx.moveTo(-r * width, r * tail);
  ctx.lineTo(-r * width * 0.45, -r * length);
  ctx.lineTo(0, -r * (length + 0.04));
  ctx.lineTo(r * width * 0.45, -r * length);
  ctx.lineTo(r * width, r * tail);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function drawHub(ctx, size) {
  const r = size / 2;
  ctx.fillStyle = '#20262c';
  ctx.beginPath();
  ctx.arc(r, r, size * 0.045, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = '#59646e';
  ctx.lineWidth = size * 0.008;
  ctx.stroke();
}

export const COLOURS = { FACE, RING, MARK, DIM, NEEDLE, WARN, CAUTION, GREEN };
