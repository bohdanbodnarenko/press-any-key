// What the parts of the board share for one frame: where the world is on the screen, and crisp text.
//
// Shapes are drawn in world units (view.world), text in CSS pixels (view.screen), so that type keeps
// its size at every zoom. Text widths are measured once per string and style.
import { T } from '../ui/tokens.js';

const { type, color } = T;
export const STYLES = {
  title: { font: `${type.size[2]}px ${type.mono}`, size: type.size[2], track: type.track + 'em', upper: true },
  label: { font: `${type.size[0]}px ${type.mono}`, size: type.size[0], track: type.track + 'em', upper: true },
  tight: { font: `${type.size[0]}px ${type.mono}`, size: type.size[0], track: '0px', upper: true },
  snug: { font: `${type.size[0]}px ${type.mono}`, size: type.size[0], track: '-0.4px', upper: true },
  plain: { font: `${type.size[0]}px ${type.sans}`, size: type.size[0], track: '0px', upper: false },
  value: { font: `${type.size[0]}px ${type.mono}`, size: type.size[0], track: '0px', upper: false },
};

export function smooth(low, high, x) {
  const k = Math.max(0, Math.min(1, (x - low) / (high - low)));
  return k * k * (3 - 2 * k);
}

export const inside = (b, x, y) => x >= b.x && y >= b.y && x < b.x + b.w && y < b.y + b.h;

const CORNER = { w: 256, h: 64 }; // px at the top right that the page's own buttons cover at all times

export class View {
  constructor() {
    this.widths = new Map();
    this.dims = null;
    this.fade = 1;
    this.dt = 0;
  }

  begin(ctx, cam, viewport, frame) {
    const { w, h, dpr } = viewport;
    this.ctx = ctx;
    this.s = cam.s;
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    this.panels = viewport.panels; // { x, y, r, b } of each
    this.free = viewport.free || { x: 0, y: 0, w, h }; // what the page's panels leave open
    this.left = cam.x - w / (2 * cam.s);
    this.top = cam.y - h / (2 * cam.s);
    this.right = this.left + w / cam.s;
    this.bottom = this.top + h / cam.s;
    this.dt = Math.min(0.1, frame && frame.dt >= 0 ? frame.dt : 1 / 60);
    this.now = frame && frame.now >= 0 ? frame.now : performance.now();
    this.px = 1 / cam.s; // one CSS pixel in world units
    // With less motion a name changes at once, in the picture that needs the new one: every picture is like the first.
    this.still = !!frame?.reduced;
    this.step = this.still ? 1 : (this.dt * 1000) / T.motion.fast; // how far a name fades in this picture
    if (this.still) this.first = true;
    return this;
  }

  sees(b) { return b.x <= this.right && b.y <= this.bottom && b.x + b.w >= this.left && b.y + b.h >= this.top; }
  X(x) { return (x - this.left) * this.s; }
  Y(y) { return (y - this.top) * this.s; }

  world() {
    const k = this.s * this.dpr;
    this.ctx.setTransform(k, 0, 0, k, -this.left * k, -this.top * k);
  }

  screen() { this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); }

  style(style) {
    const { ctx } = this;
    ctx.font = style.font;
    ctx.letterSpacing = style.track;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
  }

  width(text, style) {
    const key = style.font + style.track + text;
    let w = this.widths.get(key);
    if (w === undefined) {
      this.style(style);
      w = this.ctx.measureText(text).width;
      if (this.widths.size > 600) this.widths.clear(); // values change all the time
      this.widths.set(key, w);
    }
    return w;
  }

  /** 1 where a line of text `w` px wide lies in the open, 0 before the page's panels or the window's edge cut it. */
  clear(x, y, w) {
    const f = this.free, up = y - 7, down = y + 7;
    // The page tells where its panels are: a name goes only where one of them, or the edge of the window, would cut it.
    if (this.panels) {
      let cut = Math.max(-x, x + w - this.w, -up, down - this.h);
      for (const p of this.panels) cut = Math.max(cut, Math.min(x + w - p.x, p.r - x, down - p.y, p.b - up));
      return 1 - smooth(-2, 0, cut);
    }
    const out = Math.max(f.x - x, x + w - f.x - f.w, f.y - up, down - f.y - f.h);
    const corner = Math.min(x + w - this.w + CORNER.w, CORNER.h - up);
    return 1 - smooth(-2, 0, Math.max(out, corner));
  }

  /**
   * A name, or a name with its value, is lit or dimmed as a whole. The page dims what lies outside the lit
   * boxes after the drawing is made; where that would dim half of a name, the lit half is dimmed here.
   * dims: [{ boxes, a }], a from 0 to 1. paint() draws the name with this.fade applied to its strength.
   */
  whole(x, y, w, paint) {
    const pad = T.space[1], l = x - 3, r = x + w + 3, up = y - 7, low = y + 7;
    const cut = (this.dims || []).filter(({ boxes, a }) => {
      if (a <= 0) return false;
      let touches = false;
      for (const b of boxes) {
        const x1 = this.X(b.x) - pad, y1 = this.Y(b.y) - pad, x2 = this.X(b.x + b.w) + pad, y2 = this.Y(b.y + b.h) + pad;
        if (l >= x1 && r <= x2 && up >= y1 && low <= y2) return false;
        if (l < x2 && r > x1 && up < y2 && low > y1) touches = true;
      }
      return touches;
    }).sort((p, q) => q.a - p.a)[0];
    if (!cut) return paint();
    const { ctx } = this;
    for (const lit of [true, false]) {
      ctx.save();
      ctx.beginPath();
      if (!lit) ctx.rect(0, 0, this.w, this.h);
      for (const b of cut.boxes) {
        const box = [this.X(b.x) - pad, this.Y(b.y) - pad, b.w * this.s + 2 * pad, b.h * this.s + 2 * pad, T.radius[1]];
        ctx.roundRect(...box);
        if (!lit) { ctx.clip('evenodd'); ctx.beginPath(); ctx.rect(0, 0, this.w, this.h); }
      }
      if (lit) ctx.clip();
      this.fade = lit ? 1 - T.dim * cut.a : 1;
      paint();
      this.fade = 1;
      ctx.restore();
    }
  }

  /** Text on a quiet ground of its own, for places where wires or cells pass behind it. */
  plated(text, x, y, style, fill, alpha) {
    const w = this.width(text, style);
    this.ctx.globalAlpha = 0.9 * alpha;
    this.ctx.fillStyle = color.ground;
    this.ctx.fillRect(x - 3, y - 7, w + 6, 14);
    this.text(text, x, y, style, fill, alpha);
  }

  /** Text at a screen position, y in the middle of the line. Call screen() first. */
  text(text, x, y, style, fill = color.text2, alpha = 1) {
    const { ctx } = this;
    this.style(style);
    ctx.globalAlpha = alpha * this.fade;
    ctx.fillStyle = fill;
    ctx.fillText(text, x, y);
  }
}

export function makeSurface(ctx, w, h) {
  const document = ctx.canvas.ownerDocument;
  const canvas = document ? document.createElement('canvas') : new OffscreenCanvas(w, h);
  canvas.width = w;
  canvas.height = h;
  const context = canvas.getContext('2d');
  const image = context.createImageData(w, h);
  return { canvas, context, image, pixels: new Uint32Array(image.data.buffer), w, h };
}

const channels = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));

/** The colour `amount` of the way from one token colour to another, packed for an ImageData. */
export function mixed(from, to, amount) {
  const a = channels(from), b = channels(to);
  const [r, g, bl] = a.map((v, i) => Math.round(v + (b[i] - v) * amount));
  return (0xff000000 | (bl << 16) | (g << 8) | r) >>> 0;
}
