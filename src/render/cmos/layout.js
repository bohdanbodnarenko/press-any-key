import { dual, GATE_DEFS } from '../../gates.js';

// Where every transistor of a gate stands, in the gate's own 4x4 world units.
//
// Each input owns one column: a vertical trunk with its P-type transistor above and its N-type
// transistor below. Transistors in parallel stand side by side; transistors in series step down
// a staircase. Pins sit exactly where the router brings the wires (hdl.js gatePort): close together, or
// wide apart on the grid of the routed board, where the fourth input comes from above.
export const BODY = 4;
export const RAIL = { left: 0.62, right: 3.62, vdd: 0.38, gnd: 3.62 };
const PIN_ROWS = [[], [2], [1, 3], [1, 2, 3], [0, 1, 2, 3]];
const WIDE_ROWS = [[], [2], [0, 4], [0, 2, 4], [0, 2, 4, 0]];
const UNDER = 0.16; // height at which the wire from above turns, between the edge and VDD

// cols: input of each column, left to right.  out: height of the output wire inside the gate.
// p, n: height of each input's transistor.  lane: height at which the input reaches its trunk.
// jog: x at which the input leaves its pin's height.  half: half a channel's length.  g: glyph size.
const PLANS = {
  INV: { cols: [0], x: [1.15], g: 1.6, half: 0.34, out: 2, p: [1.12], n: [2.88], lane: [2] },
  NAND2: { cols: [0, 1], x: [0.68, 2.05], g: 1.4, half: 0.27, out: 1.58,
    p: [1, 1], n: [2.08, 3], lane: [1, 3] },
  NAND3: { cols: [0, 1, 2], x: [0.68, 1.63, 2.58], g: 1.15, half: 0.2, out: 1.46,
    p: [1, 1, 1], n: [1.8, 2.4, 3], lane: [1, 2.4, 3], jog: [0, 0.46, 0] },
  NAND4: { cols: [0, 1, 2, 3], x: [0.68, 1.4, 2.12, 2.84], g: 1, half: 0.18, out: 1.3,
    p: [0.84, 0.84, 0.84, 0.84], n: [1.62, 2.16, 2.7, 3.24], lane: [0.84, 2.16, 2.7, 3.24], jog: [0.46, 0.54, 0.42, 0.42] },
  NOR2: { cols: [1, 0], x: [0.68, 2.05], g: 1.4, half: 0.27, out: 2.42,
    p: [1, 1.92], n: [3, 3], lane: [1, 3] },
  NOR3: { cols: [2, 1, 0], x: [0.68, 1.63, 2.58], g: 1.15, half: 0.2, out: 2.54,
    p: [1, 1.6, 2.2], n: [3, 3, 3], lane: [1, 1.6, 3], jog: [0, 0.46, 0] },
  NOR4: { cols: [3, 2, 1, 0], x: [0.68, 1.4, 2.12, 2.84], g: 1, half: 0.18, out: 2.66,
    p: [0.76, 1.3, 1.84, 2.38], n: [3.14, 3.14, 3.14, 3.14], lane: [0.76, 1.3, 1.84, 3.14], jog: [0.46, 0.46, 0.46, 0.46] },
  AOI21: { cols: [0, 1, 2], x: [0.68, 1.63, 2.58], g: 1.15, half: 0.19, out: 2,
    p: [1, 1, 1.67], n: [2.36, 3.08, 2.72], lane: [1, 3.08, 3.44], jog: [0, 0.5, 0.32] },
  AOI22: { cols: [0, 1, 2, 3], x: [0.68, 1.4, 2.12, 2.84], g: 1, half: 0.17, out: 2,
    p: [0.8, 0.8, 1.66, 1.66], n: [2.34, 3.06, 2.34, 3.06], lane: [0.8, 1.42, 1.66, 3.44], jog: [0.46, 0.54, 0.46, 0.46] },
  OAI21: { cols: [0, 1, 2], x: [0.68, 1.63, 2.58], g: 1.15, half: 0.19, out: 2,
    p: [1, 1.67, 1.33], n: [2.36, 2.36, 3], lane: [1, 1.67, 3], jog: [0, 0.46, 0] },
  OAI22: { cols: [0, 1, 2, 3], x: [0.68, 1.4, 2.12, 2.84], g: 1, half: 0.17, out: 2,
    p: [0.86, 1.62, 0.86, 1.62], n: [2.34, 2.34, 3.06, 3.06], lane: [0.86, 1.62, 3.06, 3.44], jog: [0.46, 0.54, 0.5, 0.34] },
};

// What differs for wide pins: the first and the last input step in from the corners.
const WIDE = {
  NOR4: { lane: [0.76, 1.3, 3.4] },
  AOI22: { lane: [0.8, 1.42, 3.44] },
};
const EDGE = 0.46; // jog of the inputs that start in a corner

const layouts = new WeakMap(); // definition -> [close, wide]
const same = (a, b) => Math.abs(a - b) < 1e-9;

function createLayout(definition, wide) {
  const plan = wide ? { ...PLANS[definition.name], ...WIDE[definition.name] } : PLANS[definition.name];
  const { nIn } = definition;
  const { g, half } = plan;
  const nodes = [];
  const transistors = [];
  const wires = []; // { node | input, a, b, device? }: right-angled pieces, split at every junction
  const addNode = (name, rail = null) => nodes.push({ id: nodes.length, name, rail }) - 1;
  const vdd = addNode('VDD', 1);
  const output = addNode('Y');
  const ground = addNode('GND', 0);
  const column = (input) => plan.x[plan.cols.indexOf(input)];

  const wire = (owner, ax, ay, bx, by) => {
    if (!same(ax, bx) || !same(ay, by)) wires.push({ ...owner, a: { x: ax, y: ay }, b: { x: bx, y: by } });
  };

  // Heights of a (sub)network's transistors: its extent decides where the nodes between lie.
  const rows = (expr, at) => (typeof expr === 'number' ? [at[expr]] : expr.slice(1).flatMap((e) => rows(e, at)));
  // Points at which each node is met by a transistor, on the node's one horizontal wire.
  const buses = new Map();
  const meet = (node, y, x) => {
    if (!buses.has(node)) buses.set(node, { y, xs: new Set() });
    buses.get(node).xs.add(x);
  };

  function place(expr, type, at, from, to, yFrom, yTo) {
    if (typeof expr === 'number') {
      const x = column(expr);
      const y = at[expr];
      const plate = x + 0.3 * g;
      const channel = plate + 0.13 * g;
      const lead = channel + 0.18 * g;
      const id = transistors.length;
      const reach = half * 0.78; // the leads leave the channel just inside its ends
      transistors.push({
        id, type, input: expr, from, to, x, y, g, half, plate, channel, lead, reach,
        bounds: { x: plate - (type === 'p' ? 0.13 * g : 0.02), y: y - half, w: channel + 0.05 * g - plate + (type === 'p' ? 0.13 * g : 0.02), h: 2 * half },
      });
      wire({ node: from, device: id }, channel, y - reach, lead, y - reach);
      wire({ node: from, device: id }, lead, y - reach, lead, yFrom);
      wire({ node: to, device: id }, channel, y + reach, lead, y + reach);
      wire({ node: to, device: id }, lead, y + reach, lead, yTo);
      meet(from, yFrom, lead);
      meet(to, yTo, lead);
      return;
    }
    const [kind, ...parts] = expr;
    if (kind === 'p') {
      for (const part of parts) place(part, type, at, from, to, yFrom, yTo);
      return;
    }
    let parent = from;
    let y = yFrom;
    parts.forEach((part, i) => {
      const last = i === parts.length - 1;
      const next = last ? to : addNode(`n${nodes.length - 2}`);
      const nextY = last ? yTo : (Math.max(...rows(part, at)) + Math.min(...rows(parts[i + 1], at))) / 2;
      place(part, type, at, parent, next, y, nextY);
      parent = next;
      y = nextY;
    });
  }
  place(dual(definition.pd), 'p', plan.p, vdd, output, RAIL.vdd, plan.out);
  place(definition.pd, 'n', plan.n, output, ground, plan.out, RAIL.gnd);

  // One horizontal wire per node, in pieces between the transistors that meet it.
  const bend = RAIL.right;
  for (const [node, bus] of buses) {
    if (node === vdd || node === ground) { bus.xs.add(RAIL.left); bus.xs.add(RAIL.right); }
    if (node === output) bus.xs.add(bend);
    const xs = [...bus.xs].sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i++) wire({ node }, xs[i - 1], bus.y, xs[i], bus.y);
  }
  wire({ node: output }, bend, plan.out, bend, 2);
  wire({ node: output }, bend, 2, BODY, 2);

  // Inputs: from the pin to the trunk, and along the trunk to both transistors.
  const above = (input) => wide && input === 3;
  const pins = (wide ? WIDE_ROWS : PIN_ROWS)[nIn].map((y, input) => ({ x: above(input) ? 2 : 0, y, input }));
  for (let input = 0; input < nIn; input++) {
    const x = column(input);
    const from = pins[input].y;
    const lane = above(input) ? UNDER : plan.lane[input];
    const jog = wide && from % BODY === 0 ? EDGE : plan.jog?.[input] || 0;
    const owner = { input };
    if (above(input)) {
      wire(owner, 2, 0, 2, UNDER);
      wire(owner, 2, UNDER, x, UNDER);
    } else if (!same(from, lane)) {
      wire(owner, 0, from, jog, from);
      wire(owner, jog, from, jog, lane);
      wire(owner, jog, lane, x, lane);
    } else wire(owner, 0, lane, x, lane);
    const ys = [...new Set([plan.p[input], lane, plan.n[input]])].sort((a, b) => a - b);
    for (let i = 1; i < ys.length; i++) wire(owner, x, ys[i - 1], x, ys[i]);
    for (const device of transistors) {
      if (device.input !== input) continue;
      const end = device.type === 'p' ? device.plate - 0.12 * g : device.plate;
      wire({ input, device: device.id }, x, device.y, end, device.y);
    }
  }

  // A dot only where three or more pieces of the same wire meet.
  const junctions = [];
  const degree = new Map();
  for (const { node, input, a, b } of wires) {
    for (const { x, y } of [a, b]) {
      const key = `${node ?? 'i' + input}:${x.toFixed(4)}:${y.toFixed(4)}`;
      const seen = degree.get(key);
      if (seen) seen.count++;
      else degree.set(key, { count: 1, node, input, x, y });
    }
  }
  for (const { count, node, input, x, y } of degree.values()) if (count > 2) junctions.push({ node, input, x, y });

  return {
    name: definition.name, nIn, g, half, vdd, output, ground, nodes, transistors, wires, junctions, pins,
    out: { x: BODY, y: 2, inside: plan.out, label: plan.out < 2 || (nIn === 4 && plan.out === 2) ? 1 : -1 },
    pullUp: dual(definition.pd), pullDown: definition.pd,
  };
}

/** wide: its pins are where the routed board has them (isWide in symbols.js). The transistors are the same. */
export function layoutGate(gate, wide = false) {
  const definition = typeof gate === 'number' ? GATE_DEFS[gate]
    : typeof gate === 'string' ? GATE_DEFS.find((d) => d.name === gate.toUpperCase())
      : GATE_DEFS.find((d) => d.name === gate?.name);
  if (!definition) throw new TypeError('Expected a gate name, type ID, or gate library definition');
  if (!layouts.has(definition)) layouts.set(definition, []);
  return layouts.get(definition)[+wide] ??= createLayout(definition, wide);
}
