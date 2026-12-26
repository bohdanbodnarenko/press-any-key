// The camera: one continuous world, one point of view. Pure maths, no DOM, plus `attachInput`, which
// turns wheel, pointer and Safari gesture events into camera calls.
//
// Every motion is stepped with its exact solution, so it follows the same curve at 30, 60 or 120
// frames a second and a slow frame can never make it overshoot.
import { T } from './tokens.js';

const M = T.motion;
const ZOOM_W = 2000 / M.zoom; // 1/s, critically damped
const RELAX_W = 2000 / M.base;
const TAU = M.inertia / 1000;
const DRIVE_TAU = M.fast / 1000 / 1.5;
const RHO = Math.SQRT2; // zoom/pan trade-off of the smooth path (van Wijk and Nuij, 2003)
const EDGE = 0.2; // the view centre may leave the scene by this share of the view
const GIVE = 60; // px of over-pull at which the edge resists by half
const SIGHT = 8; // what is to be seen stands this share of the free view inside its edge
const LOST = 0.45; // s of rest over bare board before the view opens by itself
const OPEN_W = 2000 / 420; // and how fast it does: calmer than a zoom by hand

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** One exact step of a critically damped spring: distance d from rest, velocity v, frequency w. */
function spring(d, v, w, dt) {
  const a = v + w * d;
  const e = Math.exp(-w * dt);
  return [(d + a * dt) * e, (v - w * a * dt) * e];
}

/** y for x on a CSS cubic-bezier curve. */
export function bezier([x1, y1, x2, y2], x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const at = (a, b, u) => ((1 - 3 * b + 3 * a) * u + (3 * b - 6 * a)) * u * u + 3 * a * u;
  let lo = 0, hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (at(x1, x2, mid) < x) lo = mid; else hi = mid;
  }
  return at(y1, y2, (lo + hi) / 2);
}

/** 0 below a level-of-detail threshold, 1 above it, eased across the ±fade band (SPEC section 6). */
export function levelIn(s, threshold) {
  const lo = Math.log(threshold * (1 - T.lod.fade)), hi = Math.log(threshold * (1 + T.lod.fade));
  const k = clamp((Math.log(s) - lo) / (hi - lo), 0, 1);
  return k * k * (3 - 2 * k);
}

/**
 * Visibility of a family of labels between two scales: switches with hysteresis, fades over time.
 * step() returns the opacity; `busy` is true while a fade is still running.
 */
export class LabelFade {
  constructor(from, to = Infinity) {
    this.from = from;
    this.to = to;
    this.on = null;
    this.alpha = 0;
    this.busy = false;
  }
  step(s, dt) {
    const h = this.on ? 1 - T.lod.hysteresis : 1 + T.lod.hysteresis;
    const next = s > this.from * h && s < this.to / h;
    if (this.on === null) this.alpha = next ? 1 : 0;
    this.on = next;
    const move = (dt * 1000) / M.base;
    this.alpha = clamp(this.alpha + (next ? move : -move), 0, 1);
    this.busy = this.alpha !== (next ? 1 : 0);
    return this.alpha;
  }
}

/** The smooth path between two views {x, y, w}; returns { length, at(k) } with k in 0..1. */
function smoothPath(a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, dist = Math.hypot(dx, dy);
  const ratio = Math.log(b.w / a.w);
  if (dist < 1e-3 * Math.min(a.w, b.w)) {
    // Zoom in place: keep the shared fixed point still instead of drifting towards it.
    const flat = Math.abs(ratio) < 1e-6;
    return {
      length: Math.abs(ratio) / RHO,
      at(k) {
        const w = a.w * Math.exp(ratio * k);
        const m = flat ? k : (w - a.w) / (b.w - a.w);
        return { x: a.x + dx * m, y: a.y + dy * m, w };
      },
    };
  }
  const r2 = RHO * RHO, r4 = r2 * r2;
  const b0 = (b.w * b.w - a.w * a.w + r4 * dist * dist) / (2 * a.w * r2 * dist);
  const b1 = (b.w * b.w - a.w * a.w - r4 * dist * dist) / (2 * b.w * r2 * dist);
  const r0 = -Math.asinh(b0), r1 = -Math.asinh(b1);
  const length = (r1 - r0) / RHO;
  return {
    length,
    at(k) {
      const r = r0 + RHO * length * k;
      const u = (a.w / r2 / dist) * (Math.cosh(r0) * Math.tanh(r) - Math.sinh(r0));
      return { x: a.x + dx * u, y: a.y + dy * u, w: (a.w * Math.cosh(r0)) / Math.cosh(r) };
    },
  };
}

export class Camera {
  /** bounds: the scene's bbox. min/max: optional scale limits; min defaults to "the scene looks small". */
  constructor({ bounds, min = 0, max = 140 }) {
    this.x = bounds.x + bounds.w / 2; // world point at the centre of the canvas
    this.y = bounds.y + bounds.h / 2;
    this.s = 1; // CSS px per world unit
    this.bounds = bounds;
    this.w = 1;
    this.h = 1;
    this.inset = { l: 0, t: 0, r: 0, b: 0 }; // px of the canvas covered by panels
    this.ownMin = min;
    this.min = min || 1e-6;
    this.max = max;
    this.reduced = false; // prefers-reduced-motion
    this.onCut = null; // called just before a reduced-motion move replaces the picture
    this.onInput = null; // called when the reader takes the camera
    this.sees = null; // (x1, y1, x2, y2) => a point of something to see in that box of the world, or null (src/render/sight.js)
    this._bare = null; // the view that was last looked at for something to see: each is asked about once
    this.held = false; // a pointer is down: no drifting back to the bounds
    this._fly = null;
    this._zoom = null; // { target (log scale), v, px, py }
    this._spin = null; // inertia { vx, vy }
    this._drive = { x: 0, y: 0, vx: 0, vy: 0 };
    this._relax = null;
    this._rest = 0; // seconds since the last direct pan
    this._loose = false; // moved by the reader since the last programmed view: the soft bounds apply
  }

  setViewport(w, h) {
    this.w = w;
    this.h = h;
    this.min = this.ownMin || 1e-6;
  }

  /** The farthest view there is: this box in the free part of the canvas. To be told again when that part changes. */
  setWhole(box, pad) {
    this.min = 1e-6;
    this.min = this.fitScale(box, pad);
  }
  /** Has the reader zoomed out as far as it goes? */
  get outmost() { return (this._zoom ? Math.exp(this._zoom.target) : this.s) <= this.min * 1.001; }

  /** The part of the canvas no panel covers, in px. */
  get free() {
    const { l, t, r, b } = this.inset;
    return { x: l, y: t, w: Math.max(1, this.w - l - r), h: Math.max(1, this.h - t - b) };
  }

  /** Where the present flight ends; without one, where the drawing is. */
  get goal() { return this._fly ? this._fly.to : this; }
  get moving() {
    const d = this._drive;
    return !!(this._fly || this._zoom || this._spin || this._relax || d.x || d.y || d.vx || d.vy);
  }

  screenToWorld(px, py) {
    return { x: this.x + (px - this.w / 2) / this.s, y: this.y + (py - this.h / 2) / this.s };
  }

  worldToScreen(wx, wy) {
    return { x: (wx - this.x) * this.s + this.w / 2, y: (wy - this.y) * this.s + this.h / 2 };
  }

  /** Scale at which a bbox fills the free part of the view, within the limits. */
  fitScale(box, pad = T.space[6]) {
    const f = this.free;
    const room = Math.min(pad, f.w / 8, f.h / 8);
    return clamp(Math.min((f.w - 2 * room) / Math.max(box.w, 1e-9), (f.h - 2 * room) / Math.max(box.h, 1e-9)), this.min, this.max);
  }

  /** The view {x, y, s} that shows a bbox centred in the free part of the canvas. */
  viewOf(target, pad) {
    if ('s' in target) return { x: target.x, y: target.y, s: clamp(target.s, this.min, this.max) };
    const s = this.fitScale(target, pad), f = this.free;
    return {
      x: target.x + target.w / 2 - (f.x + f.w / 2 - this.w / 2) / s,
      y: target.y + target.h / 2 - (f.y + f.h / 2 - this.h / 2) / s,
      s,
    };
  }

  /** Go there now, without motion. */
  set(target, pad) {
    this.stop();
    this._loose = false;
    Object.assign(this, this.viewOf(target, pad));
  }

  /** Stop every motion where it is. The picture never moves because of this call. */
  stop() {
    const fly = this._fly;
    this._fly = this._zoom = this._spin = this._relax = null;
    this._drive.x = this._drive.y = this._drive.vx = this._drive.vy = 0;
    if (fly) fly.done(false);
  }

  /** Something to see when the world point `at` stands at (px, py) at scale s: a point of it, or null. `inset`: the share of the free
      view along its edges that does not count. */
  _seen(at, px, py, s, inset = 1 / SIGHT) {
    const f = this.free, m = Math.min(f.w, f.h) * inset, r = Math.min(f.w, f.h) / SIGHT;
    // What the pointer points at counts too, however near the edge it is: a wheel turned over a gate there must not stop.
    return this.sees(at.x - Math.min(r, px) / s, at.y - Math.min(r, py) / s, at.x + Math.min(r, this.w - px) / s, at.y + Math.min(r, this.h - py) / s) || this.sees(at.x + (f.x + m - px) / s, at.y + (f.y + m - py) / s, at.x + (f.x + f.w - m - px) / s, at.y + (f.y + f.h - m - py) / s);
  }
  /** The largest scale from `from` (which shows something) towards `to` (which does not) with something left to see around (px, py). */
  _least(at, px, py, from, to) {
    let a = Math.log(from), b = Math.log(to);
    for (let i = 0; i < 18; i++) {
      const mid = (a + b) / 2;
      if (this._seen(at, px, py, Math.exp(mid))) a = mid; else b = mid;
    }
    return Math.exp(a);
  }
  /** How far the reader may zoom in around a point of the window: no deeper than there is something to see. Never less than now, so nothing jumps. */
  _depth(px, py, s) {
    if (!this.sees || s <= this.s) return s;
    const at = this.screenToWorld(px, py);
    if (this._seen(at, px, py, s)) return s;
    return this._seen(at, px, py, this.s) ? this._least(at, px, py, this.s, s) : this.s;
  }
  /** A view with this one's middle, opened as far as it takes to have something in it. */
  opened(view) {
    if (!this.sees) return view;
    const f = this.free, px = f.x + f.w / 2, py = f.y + f.h / 2, dx = px - this.w / 2, dy = py - this.h / 2, at = { x: view.x + dx / view.s, y: view.y + dy / view.s };
    if (this._seen(at, px, py, view.s, 0) || this.min >= view.s || !this._seen(at, px, py, this.min)) return view; // anything in the free view at all: a thing the reader left at the edge stays where it was put
    const s = Math.max(this.min, this._least(at, px, py, this.min, view.s) * 0.97);
    return { x: at.x - dx / s, y: at.y - dy / s, s };
  }
  /** Zoom around the middle of the free view (or another point) for a button or a key. Where that would soon end over bare board, it
      goes towards what is still to be seen: a button that does nothing looks broken. */
  zoomToSight(px, py, factor) {
    const s = Math.min(this.max, (this._zoom ? Math.exp(this._zoom.target) : this.s) * factor), deep = this._depth(px, py, s);
    if (deep < s * 0.999) {
      const thing = this._seen(this.screenToWorld(px, py), px, py, deep);
      if (thing) { const p = this.worldToScreen(thing.x, thing.y); px = p.x; py = p.y; }
    }
    this.zoomAt(px, py, factor);
  }

  /** Smoothly multiply the scale, keeping the world point under (px, py) where it is. */
  zoomAt(px, py, factor) {
    if (this._fly) this.stop();
    this._relax = null;
    const from = this._zoom ? this._zoom.target : Math.log(this.s);
    const target = clamp(from + Math.log(factor), Math.log(Math.min(this.min, this.s)), Math.log(this._depth(px, py, Math.min(this.max, Math.exp(from) * Math.max(1, factor)))));
    if (this.reduced) this.zoomTo(px, py, Math.exp(target));
    else this._zoom = { target, v: this._zoom ? this._zoom.v : 0, px, py };
  }

  /** Set the scale at once around a screen point (pinch: the fingers are the smoothing). */
  zoomTo(px, py, s) {
    if (this._fly) this.stop();
    this._zoom = this._relax = null;
    this._scaleAbout(px, py, clamp(s, Math.min(this.min, this.s), this._depth(px, py, Math.min(this.max, Math.max(this.s, s))))); // more room may have come since: no jump
    this._rest = 0;
  }

  _scaleAbout(px, py, s) {
    this._loose = true;
    const at = this.screenToWorld(px, py);
    this.s = s;
    this.x = at.x - (px - this.w / 2) / s;
    this.y = at.y - (py - this.h / 2) / s;
  }

  /** Move the drawing by (dx, dy) px, as if dragged; past the soft bounds it resists. */
  panBy(dx, dy) {
    if (this._fly) this.stop();
    this._relax = null;
    this._rest = 0;
    this._shift(dx, dy);
  }

  _shift(dx, dy) {
    this._loose = true;
    const over = this._over();
    const resist = (d, o) => (o * d < 0 ? d / (1 + Math.abs(o) / GIVE) : d);
    this.x -= resist(dx, over.x) / this.s;
    this.y -= resist(dy, over.y) / this.s;
  }

  /** How far the centre of the free view is outside the soft bounds, in px, signed. */
  _over() {
    const f = this.free, b = this.bounds, s = this.s;
    const c = this.screenToWorld(f.x + f.w / 2, f.y + f.h / 2);
    const mx = (f.w * EDGE) / s, my = (f.h * EDGE) / s;
    return {
      x: (c.x - clamp(c.x, b.x - mx, b.x + b.w + mx)) * s,
      y: (c.y - clamp(c.y, b.y - my, b.y + b.h + my)) * s,
    };
  }

  /** Let go with a velocity in px/s. */
  fling(vx, vy) {
    if (this.reduced || Math.hypot(vx, vy) < 40) return;
    this._spin = { vx, vy };
  }

  /** Hold-to-pan velocity in px/s (arrow keys); eases in and out. (0, 0) lets go. */
  drive(vx, vy) {
    if (vx || vy) {
      if (this._fly) this.stop();
      this._spin = this._relax = null;
      this._rest = 0;
    }
    this._drive.x = vx;
    this._drive.y = vy;
  }

  /**
   * Fly to a bbox (fitted into the free view) or to an exact view {x, y, s}.
   * Resolves true on arrival, false when interrupted. Starts from wherever the camera is now.
   */
  flyTo(target, { duration, pad } = {}) {
    const to = this.viewOf(target, pad);
    this.stop();
    this._loose = false;
    const size = Math.max(this.w, this.h);
    const path = smoothPath({ x: this.x, y: this.y, w: size / this.s }, { x: to.x, y: to.y, w: size / to.s });
    const px = Math.hypot(to.x - this.x, to.y - this.y) * Math.min(this.s, to.s);
    if (path.length < 1e-4 && px < 0.25) return Promise.resolve(true);
    if (this.reduced || duration === 0) {
      if (this.onCut && duration !== 0) this.onCut();
      Object.assign(this, to);
      return Promise.resolve(true);
    }
    // Distance along the path, in zoom steps of e/√2, sets the time.
    const ms = duration || clamp(M.camMin + 110 * path.length, M.camMin, M.camMax);
    return new Promise((done) => {
      this._fly = { path, to, size, ms, t: 0, done };
    });
  }

  /** Advance by dt seconds. Returns true when the view changed. */
  update(dt) {
    const { x, y, s } = this;
    if (this._fly) this._stepFly(dt);
    else {
      this._stepPan(dt);
      this._stepZoom(dt);
      this._stepRelax(dt);
    }
    return x !== this.x || y !== this.y || s !== this.s;
  }

  _stepFly(dt) {
    const f = this._fly;
    f.t += dt * 1000;
    if (f.t >= f.ms) {
      this._fly = null;
      Object.assign(this, f.to);
      f.done(true);
      return;
    }
    const at = f.path.at(bezier(M.camCurve, f.t / f.ms));
    this.x = at.x;
    this.y = at.y;
    this.s = f.size / at.w;
  }

  _stepPan(dt) {
    const d = this._drive;
    if (d.x || d.y || d.vx || d.vy) {
      const k = DRIVE_TAU * (1 - Math.exp(-dt / DRIVE_TAU));
      this._shift(d.x * dt + (d.vx - d.x) * k, d.y * dt + (d.vy - d.y) * k);
      const e = Math.exp(-dt / DRIVE_TAU);
      d.vx = d.x + (d.vx - d.x) * e;
      d.vy = d.y + (d.vy - d.y) * e;
      if (!d.x && !d.y && Math.hypot(d.vx, d.vy) < 4) d.vx = d.vy = 0;
      this._rest = 0;
    }
    const v = this._spin;
    if (v) {
      const e = Math.exp(-dt / TAU);
      this._shift(v.vx * TAU * (1 - e), v.vy * TAU * (1 - e));
      v.vx *= e;
      v.vy *= e;
      const over = this._over();
      if (Math.hypot(v.vx, v.vy) < 4 || Math.hypot(over.x, over.y) > GIVE) this._spin = null;
    }
  }

  _stepZoom(dt) {
    const z = this._zoom;
    if (!z) return;
    const d0 = Math.log(this.s) - z.target;
    const [d, v] = spring(d0, z.v, z.w || ZOOM_W, dt);
    z.v = v;
    // The anchor is taken from the current picture each step, so panning while zooming is fine.
    // Crossing the target (possible only after a reversal) ends the motion there: no overshoot.
    const settled = Math.abs(d) < 2e-4 || d * d0 < 0;
    this._scaleAbout(z.px, z.py, Math.exp(settled ? z.target : z.target + d));
    if (settled) this._zoom = null;
  }

  _stepRelax(dt) {
    this._rest += dt;
    if (!this._loose || this.held || this._zoom || this._spin || this._rest < M.reduced / 1000) return;
    const o = this._over();
    if (Math.hypot(o.x, o.y) < 1e-6) {
      this._relax = null;
      if (this._rest > LOST) this._open();
      return;
    }
    const r = (this._relax = this._relax || { vx: 0, vy: 0 });
    const [ox, vx] = spring(o.x, r.vx, RELAX_W, dt), [oy, vy] = spring(o.y, r.vy, RELAX_W, dt);
    r.vx = vx;
    r.vy = vy;
    const end = Math.hypot(ox, oy) < 0.3;
    this.x -= (o.x - (end ? 0 : ox)) / this.s;
    this.y -= (o.y - (end ? 0 : oy)) / this.s;
    if (end) this._relax = null;
  }

  /** The reader has left the drawing over bare board: the view opens around its middle until something is in it. The finger is never
      resisted, so every gap can be crossed; one that goes on moving is not interrupted. */
  _open() {
    const { x, y, s } = this, was = this._bare;
    if (!this.sees || (was && was.x === x && was.y === y && was.s === s)) return;
    this._bare = { x, y, s };
    const to = this.opened(this._bare);
    if (to.s >= s) return;
    if (this.reduced) {
      if (this.onCut) this.onCut();
      Object.assign(this, to);
      return;
    }
    const f = this.free;
    this._zoom = { target: Math.log(to.s), v: 0, px: f.x + f.w / 2, py: f.y + f.h / 2, w: OPEN_W };
  }
}

const GAP = 180; // ms without wheel events that ends one wheel gesture
const DOUBT = 30; // ms at the start of a scroll in which a sideways step may still show that it is two fingers

const ZOOMS = [0.25, 0.3, 1 / 3, 0.5, 2 / 3, 0.75, 0.8, 0.85, 0.9, 1, 1.1, 1.15, 1.2, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5]; // page zooms of the browsers
/** A plain mouse on macOS: its steps are tenths of a line in 16-bit fractions, 4.000244 px for 4, and Chrome and Safari say -3 times
    the whole number in wheelDeltaY. A trackpad's steps are whole pixels, exactly. A page zoom divides deltaY only. */
const macNotch = (dy, turn) => dy > 0 && turn > 0 && turn % 12 === 0 && ZOOMS.some((z) => { const off = Math.abs(turn / 3 / z / dy - 1); return off > 1e-6 && off < 1.5e-4; });

/** Tells a mouse wheel from two fingers on a trackpad. Zooming is the page's first gesture and a drag always moves the drawing, so
    whatever is in doubt is a wheel. Two fingers must show themselves: by a sideways step, which a wheel does not make, or because
    they have done so before on this page (a pinch counts too), and from then on for the whole visit: the page does not change its
    mind under the fingers. The size of a step says nothing. */
export class WheelSense {
  constructor() {
    this.zoomed = false; // a scroll that may have been two fingers has zoomed
    this.last = -1e9;
    this.device = null; // of the gesture in progress
    this.fingers = false; // a trackpad has been in use on this page
    this.from = 0; // when the gesture began
    this.sure = false; // its device is known, not supposed
  }
  /** A pinch was made: this computer has a trackpad. */
  pinched() { this.fingers = true; }
  /** e: { deltaX, deltaY, deltaMode, wheelDeltaY, ctrlKey, shiftKey, timeStamp } -> { device, fresh, notch, doubt }: in doubt the next steps may still
      show that it is two fingers. */
  read(e) {
    const lines = e.deltaMode !== 0; // asked first: Firefox gives pixels to a page that reads the size before the unit
    const fresh = e.timeStamp - this.last > GAP, dx = e.deltaX, dy = Math.abs(e.deltaY), turn = Math.abs(e.wheelDeltaY || 0);
    this.last = e.timeStamp;
    if (fresh) {
      this.device = null;
      this.sure = this.fingers;
      this.from = e.timeStamp;
    }
    if (e.ctrlKey) {
      // Chrome says a full turn (120) for every tiny step of a pinch. No wheel does that.
      if (!lines && dy % 1 !== 0 && dy < 20 && turn === 120) this.pinched();
      return { device: 'mouse', fresh, notch: false, doubt: false };
    }
    const notch = lines || (turn > 0 && turn % 120 === 0) || macNotch(dy, turn);
    if (dx !== 0 && dy !== 0 && !e.shiftKey && !lines) {
      this.device = 'pad'; // whatever it was taken for so far
      this.fingers = this.sure = true;
    } else if (!this.device) this.device = this.fingers && !notch ? 'pad' : 'mouse';
    if (notch) this.sure = true;
    return { device: this.device, fresh, notch: notch && this.device === 'mouse', doubt: !this.sure && dx === 0 && e.timeStamp - this.from < DOUBT };
  }
}

/**
 * Connects pointer, wheel and Safari gesture events on `el` to the camera.
 * on.tap(px, py, finger), on.doubleTap(px, py), on.use('zoom' | 'pan').
 * on.press(px, py) may return a function: the press then belongs to something in the drawing (a key cap),
 * and never becomes a tap. The function gets the point where the press was let go. It is not called when the
 * pointer started to drag or a second finger landed: the drawing is moved from there as from anywhere else.
 */
export function attachInput(cam, el, on) {
  const sense = new WheelSense();
  const downs = new Map(); // pointerId -> { x, y }
  let drag = null; // { x, y, x0, y0, live, slop, trail }
  let pinch = null; // { d, mx, my }
  let gesture = null; // Safari trackpad pinch
  let lastTap = null;
  let endPress = null; // the drawing has claimed this press
  let stale = null; // size of the trackpad momentum still arriving when a flight began

  const at = (e) => {
    const r = el.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const took = () => cam.onInput && cam.onInput();

  // Momentum left over from a scroll made before a flight must not cancel the flight.
  const isStale = (e, fresh) => {
    const size = Math.hypot(e.deltaX, e.deltaY);
    if (!cam._fly) {
      stale = null;
      sizeSeen = size;
      return false;
    }
    if (fresh && stale === null) return false;
    if (stale === null) stale = sizeSeen;
    const old = !fresh && size <= stale * 1.2 + 1;
    stale = old ? size : null;
    return old;
  };
  let sizeSeen = 0;

  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (gesture) return;
    const { device, fresh, notch, doubt } = sense.read(e), pinched = e.ctrlKey || e.metaKey;
    if (!notch && !pinched && isStale(e, fresh)) return;
    const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? cam.h : 1;
    const step = { p: at(e), dx: e.deltaX * unit, dy: e.deltaY * unit, pinched, shift: e.shiftKey, notch };
    if (doubt && !pinched && !e.shiftKey) {
      waiting.push(step);
      if (!waitingTimer) waitingTimer = setTimeout(() => settleSteps('mouse'), DOUBT);
      return;
    }
    settleSteps(device);
    takeStep(step, device);
    changed();
  }, { passive: false });
  // The first steps of a scroll that may be a wheel or two fingers. A certain notch never waits.
  let waiting = [], waitingTimer = 0;
  function settleSteps(device) {
    clearTimeout(waitingTimer);
    waitingTimer = 0;
    const steps = waiting;
    waiting = [];
    for (const s of steps) takeStep(s, device);
  }
  /** Two fingers have shown themselves after they had zoomed: from here on they move the drawing. Said once. */
  function changed() {
    if (!sense.zoomed || !sense.fingers) return;
    sense.zoomed = false;
    if (on.fingers) on.fingers();
  }
  function takeStep({ p, dx, dy, pinched, shift, notch }, device) {
    took();
    if (pinched) {
      // A trackpad pinch arrives as small ctrl+wheel steps; a real wheel with ctrl as large ones, which count as 25.
      cam.zoomAt(p.x, p.y, Math.exp(-clamp(dy, -25, 25) * 0.01));
      on.use('zoom');
    } else if (device === 'mouse' && !shift && dy) {
      // Slow notches on macOS are tiny: give every notch a visible step. The many small steps of a smooth wheel add up by themselves.
      cam.zoomAt(p.x, p.y, Math.exp(-Math.sign(dy) * clamp(Math.abs(dy), notch ? 40 : 0, 240) * 0.002));
      if (!notch && !sense.fingers) sense.zoomed = true;
      on.use('zoom');
    } else {
      const swap = shift && !dx;
      cam.panBy(swap ? -dy : -dx, swap ? 0 : -dy);
      on.use('pan');
    }
  }

  // Safari sends trackpad pinches as gesture events. On iOS they also fire for touches, which the
  // pointer code below already handles.
  el.addEventListener('gesturestart', (e) => {
    e.preventDefault();
    if (downs.size) return;
    took();
    cam.stop();
    sense.pinched();
    changed();
    gesture = { s: cam.s, ...at(e) };
  });
  el.addEventListener('gesturechange', (e) => {
    e.preventDefault();
    if (!gesture || downs.size) return;
    cam.zoomTo(gesture.x, gesture.y, gesture.s * e.scale);
    on.use('zoom');
  });
  el.addEventListener('gestureend', (e) => {
    e.preventDefault();
    gesture = null;
  });

  const startDrag = (p, touch) => {
    drag = { x: p.x, y: p.y, x0: p.x, y0: p.y, live: false, slop: touch ? 8 : 3, touch, trail: [] };
  };
  const readPinch = () => {
    const [a, b] = [...downs.values()];
    return { d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  };

  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1) return;
    if (e.button === 1) e.preventDefault();
    if (downs.size >= 2) return;
    try { el.setPointerCapture(e.pointerId); } catch { /* the pointer is already gone */ }
    const p = at(e);
    downs.set(e.pointerId, p);
    if (cam.moving) took(); // a press only takes the camera when it stops it
    cam.stop();
    cam.held = true;
    if (downs.size === 1) {
      startDrag(p, e.pointerType === 'touch');
      endPress = (e.button === 0 && on.press && on.press(p.x, p.y, e)) || null;
    } else {
      took();
      endPress = null;
      drag = null;
      lastTap = null;
      pinch = readPinch();
    }
  });

  el.addEventListener('pointermove', (e) => {
    const p = downs.get(e.pointerId);
    if (!p) return;
    Object.assign(p, at(e));
    if (pinch && downs.size === 2) {
      const now = readPinch();
      cam.panBy(now.mx - pinch.mx, now.my - pinch.my);
      cam.zoomTo(now.mx, now.my, cam.s * (now.d / pinch.d));
      pinch = now;
      on.use('zoom');
      return;
    }
    if (!drag) return;
    if (!drag.live && Math.hypot(p.x - drag.x0, p.y - drag.y0) >= drag.slop) {
      drag.live = true;
      took();
      endPress = null;
      drag.x = p.x; // start from here: crossing the slop is not a jump
      drag.y = p.y;
      el.dataset.dragging = '';
      return;
    }
    if (!drag.live) return;
    cam.panBy(p.x - drag.x, p.y - drag.y);
    drag.x = p.x;
    drag.y = p.y;
    drag.trail.push({ t: e.timeStamp, x: p.x, y: p.y });
    while (drag.trail.length > 2 && e.timeStamp - drag.trail[0].t > 100) drag.trail.shift();
    on.use('pan');
  });

  const release = (e, cancelled) => {
    if (!downs.delete(e.pointerId)) return;
    if (pinch) {
      pinch = null;
      if (downs.size) {
        // One finger stays: carry on as a drag from where it is.
        startDrag([...downs.values()][0], true);
        drag.live = true;
      }
      cam.held = downs.size > 0;
      return;
    }
    cam.held = false;
    const d = drag;
    drag = null;
    delete el.dataset.dragging;
    const claimed = endPress;
    endPress = null;
    if (!d || cancelled) return;
    if (d.live) {
      const a = d.trail[0], b = d.trail[d.trail.length - 1];
      if (a && b && b.t > a.t && e.timeStamp - b.t < 50) {
        const k = 1000 / (b.t - a.t);
        const vx = (b.x - a.x) * k, vy = (b.y - a.y) * k, cap = Math.min(1, 6000 / Math.hypot(vx, vy));
        cam.fling(vx * cap, vy * cap);
      }
      return;
    }
    if (claimed) {
      claimed(at(e).x, at(e).y);
      lastTap = null;
      return;
    }
    const near = lastTap && e.timeStamp - lastTap.t < 320 && Math.hypot(d.x0 - lastTap.x, d.y0 - lastTap.y) < 24;
    if (near) {
      lastTap = null;
      on.doubleTap(d.x0, d.y0);
    } else {
      lastTap = { t: e.timeStamp, x: d.x0, y: d.y0 };
      on.tap(d.x0, d.y0, d.touch);
    }
  };
  el.addEventListener('pointerup', (e) => release(e, false));
  el.addEventListener('pointercancel', (e) => release(e, true));
}
