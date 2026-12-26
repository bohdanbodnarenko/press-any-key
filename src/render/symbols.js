// Gate symbols on a 4 x 4 body, inputs on the left, output on the right at (4, 2). The terminals are
// where the engine puts its wires (gatePort in hdl.js), in one of two ways. Close: one input at y 2, two
// at 1 and 3, three at 1 2 3, four at 0 1 2 3. Wide, on the grid of the routed board: two at 0 and 4,
// three at 0 2 4, and a fourth from above at (2, 0). Each symbol is recorded once per type and quarter turn, then replayed as
// plain numbers into one path per style, so a screen full of gates costs a few strokes.
import { GATE_DEFS } from '../gates.js';

const MOVE = 0, LINE = 1, CURVE = 2, RING = 3, CLOSE = 4;
const PINS = [[], [2], [1, 3], [1, 2, 3], [0, 1, 2, 3]];
const WIDE = [[], [2], [0, 4], [0, 2, 4], [0, 2, 4, 0]];
const KINDS = GATE_DEFS.length * 4; // symbols of one way of placing the terminals

class Pen {
  constructor(turn) { this.turn = turn; this.ops = []; }
  at(x, y) {
    x -= 2; y -= 2;
    for (let i = 0; i < this.turn; i++) [x, y] = [-y, x];
    return [x + 2, y + 2];
  }
  moveTo(x, y) { this.ops.push(MOVE, ...this.at(x, y)); }
  lineTo(x, y) { this.ops.push(LINE, ...this.at(x, y)); }
  curveTo(a, b, c, d, e, f) { this.ops.push(CURVE, ...this.at(a, b), ...this.at(c, d), ...this.at(e, f)); }
  ring(x, y, r) { this.ops.push(RING, ...this.at(x, y), r); }
  close() { this.ops.push(CLOSE); }
}

/** Replay a recorded path with its body's corner at (x, y). */
export function replay(ctx, ops, x, y) {
  for (let i = 0; i < ops.length;) {
    const op = ops[i++];
    if (op === LINE) { ctx.lineTo(x + ops[i], y + ops[i + 1]); i += 2; }
    else if (op === MOVE) { ctx.moveTo(x + ops[i], y + ops[i + 1]); i += 2; }
    else if (op === CURVE) {
      ctx.bezierCurveTo(x + ops[i], y + ops[i + 1], x + ops[i + 2], y + ops[i + 3], x + ops[i + 4], y + ops[i + 5]);
      i += 6;
    } else if (op === RING) {
      const r = ops[i + 2];
      ctx.moveTo(x + ops[i] + r, y + ops[i + 1]);
      ctx.arc(x + ops[i], y + ops[i + 1], r, 0, 2 * Math.PI);
      i += 3;
    } else ctx.closePath();
  }
}

// The two shapes everything is made of: AND is flat at the back and round at the front, OR is hollow
// at the back and pointed at the front.
function shape(pen, or, x, y, w, h) {
  pen.moveTo(x, y);
  if (or) {
    pen.curveTo(x + w * 0.55, y, x + w * 0.8, y + h * 0.2, x + w, y + h / 2);
    pen.curveTo(x + w * 0.8, y + h * 0.8, x + w * 0.55, y + h, x, y + h);
    pen.curveTo(x + w * 0.26, y + h * 0.7, x + w * 0.26, y + h * 0.3, x, y);
  } else {
    const flat = Math.max(0, w - h / 2);
    const k = (w - flat) * 0.552;
    pen.lineTo(x + flat, y);
    pen.curveTo(x + flat + k, y, x + w, y + h * 0.224, x + w, y + h / 2);
    pen.curveTo(x + w, y + h * 0.776, x + flat + k, y + h, x + flat, y + h);
    pen.lineTo(x, y + h);
  }
  pen.close();
}

/** Heights at which wide inputs meet the back of a single shape, in input order. */
const BACK = [[], [2], [1, 3], [1, 2, 3], [1.4, 2, 3, 0.8]];

/** How far in from its back corner the hollow back of an OR is at height v (0..1). */
const hollow = (or, w, v) => (or ? w * 0.26 * 3 * v * (1 - v) : 0);

function drawGate(type, wide, body, line, leads, out) {
  const arity = GATE_DEFS[type].nIn;
  const pins = (wide ? WIDE : PINS)[arity];
  const above = (pin) => wide && pin === 3;
  const lead = (pin, ...points) => {
    leads[pin].moveTo(above(pin) ? 2 : 0, pins[pin]);
    for (let i = 0; i < points.length; i += 2) leads[pin].lineTo(points[i], points[i + 1]);
  };
  if (type === 0) {
    body.moveTo(0.75, 0.85);
    body.lineTo(2.8, 2);
    body.lineTo(0.75, 3.15);
    body.close();
    body.ring(3.02, 2, 0.22);
    lead(0, 0.75, 2);
    out.moveTo(3.24, 2);
    out.lineTo(4, 2);
    return;
  }
  if (type < 7) {
    const or = type >= 4;
    const top = arity === 4 ? 0.4 : 0.55;
    const tall = 2 * (2 - top);
    shape(body, or, 0.65, top, 2.3, tall);
    body.ring(3.17, 2, 0.22);
    for (let pin = 0; pin < arity; pin++) {
      const y = wide ? BACK[arity][pin] : pin === 0 && arity === 4 ? 0.72 : pins[pin];
      const x = 0.65 + hollow(or, 2.3, (y - top) / tall);
      if (above(pin)) lead(pin, 2, 0.2, 0.45, 0.2, 0.45, y, x, y); // round to the back, over the others
      else if (wide && y !== pins[pin]) lead(pin, 0.25, pins[pin], 0.25, y, x, y);
      else if (y === pins[pin]) lead(pin, x, y);
      else lead(pin, 0.2, pins[pin], 0.45, y, x, y);
    }
    out.moveTo(3.39, 2);
    out.lineTo(4, 2);
    return;
  }

  // Compound gates: one CMOS stage, drawn the usual way as two. The line between the two shapes is
  // part of the body, not a wire of the machine.
  const orFirst = type >= 9;
  const twin = arity === 4;
  const front = 1.98;
  const frontW = 1.32;
  const enters = [twin ? 1.22 : 1.5, twin ? 2.78 : 2.55];
  shape(body, !orFirst, front, 0.95, frontW, 2.1);
  body.ring(3.5, 2, 0.2);
  const inside = (y) => front + hollow(!orFirst, frontW, (y - 0.95) / 2.1);
  for (let i = 0; i < (twin ? 2 : 1); i++) {
    const mid = twin ? (i ? 3 : 1) : 1.5;
    const tall = twin ? 1.3 : 1.7;
    shape(body, orFirst, 0.5, mid - tall / 2, 1.1, tall);
    line.moveTo(1.6, mid);
    if (mid !== enters[i]) { line.lineTo(1.78, mid); line.lineTo(1.78, enters[i]); }
    line.lineTo(inside(enters[i]), enters[i]);
    for (let j = 0; j < 2; j++) {
      const pin = i * 2 + j;
      const y = twin ? mid + (j ? 0.33 : -0.33) : wide ? 1 + j : pins[pin];
      const x = 0.5 + hollow(orFirst, 1.1, (y - mid) / tall + 0.5);
      if (above(pin)) lead(pin, 2, 0.15, 1.69, 0.15, 1.69, 2.05, 1.05, 2.05, 1.05, orFirst ? 2.44 : 2.35); // between the shapes, into the second from above
      else if (wide && y !== pins[pin]) {
        const inner = pin === 2 ? mid : y; // the second shape has this one alone at its back
        lead(pin, 0.2, pins[pin], 0.2, inner, 0.5 + hollow(orFirst, 1.1, (inner - mid) / tall + 0.5), inner);
      } else if (y === pins[pin]) lead(pin, x, y); else lead(pin, 0.12, pins[pin], 0.34, y, x, y);
    }
  }
  if (!twin) lead(2, ...(wide ? [0.2, 4, 0.2, 3] : []), 1.78, 3, 1.78, enters[1], inside(enters[1]), enters[1]);
  out.moveTo(3.7, 2);
  out.lineTo(4, 2);
}

/** The straight lines of a path, corner first, four numbers each; null for a path that is better traced:
 *  one with a slope, or a bent lead of the close kind. */
function barsOf(ops, wide) {
  if (ops[0] !== MOVE || (ops.length !== 6 && !wide)) return null;
  const bars = [];
  for (let i = 3; i < ops.length; i += 3) {
    if (ops[i] !== LINE || (ops[i + 1] !== ops[i - 2] && ops[i + 2] !== ops[i - 1])) return null;
    bars.push(Math.min(ops[i - 2], ops[i + 1]), Math.min(ops[i - 1], ops[i + 2]), Math.max(ops[i - 2], ops[i + 1]), Math.max(ops[i - 1], ops[i + 2]));
  }
  return bars;
}

/** SYMBOLS[symbolKeys(netlist)[gate]], which is type * 4 + turn, and that many further on for wide terminals:
 *   { body, line, leads: [per input], out }: recorded paths. `ends` are the
 *  leads and then the output, `bars` the same as straight lines where they are. */
export const SYMBOLS = [false, true].flatMap((wide) => GATE_DEFS.flatMap((definition, type) => [0, 1, 2, 3].map((turn) => {
  const body = new Pen(turn), line = new Pen(turn), out = new Pen(turn);
  const leads = Array.from({ length: definition.nIn }, () => new Pen(turn));
  drawGate(type, wide, body, line, leads, out);
  const ends = [...leads, out].map((pen) => Float32Array.from(pen.ops));
  return { body: Float32Array.from(body.ops), line: Float32Array.from(line.ops), out: ends[leads.length],
    leads: ends.slice(0, -1), ends, bars: [...leads, out].map((pen) => barsOf(pen.ops, wide)) };
})));

const known = new WeakMap();
/** Which symbol every gate has. A netlist that does not say where its terminals are has close ones. */
export function symbolKeys(netlist) {
  if (known.has(netlist)) return known.get(netlist);
  const { nGates, gType, gRot, gX, gY, gateTerminals } = netlist;
  const keys = new Uint8Array(nGates);
  for (let id = 0; id < nGates; id++) {
    const key = keys[id] = gType[id] * 4 + gRot[id];
    if (!gateTerminals) continue;
    const at = gateTerminals[id];
    const meets = (symbol) => symbol.leads.every((ops, k) => gX[id] + ops[1] === at[k * 2] && gY[id] + ops[2] === at[k * 2 + 1]);
    if (!meets(SYMBOLS[key])) keys[id] = key + KINDS;
  }
  known.set(netlist, keys);
  return keys;
}
/** 1 for a gate with wide terminals. */
export const isWide = (netlist, gate) => symbolKeys(netlist)[gate] >= KINDS;
