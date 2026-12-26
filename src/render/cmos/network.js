import { layoutGate } from './layout.js';

// Which transistors conduct for the given inputs, and which of them connect the output to a rail.
//
// `drive` holds every conducting transistor that is part of a complete connection between the rail
// and the output. Two transistors in parallel that both conduct both belong to it: in the machine
// there is no "first" one.

function reach(layout, conducting, root) {
  const seen = new Set([root]);
  for (const node of seen) {
    for (const device of layout.transistors) {
      if (!conducting[device.id]) continue;
      if (device.from === node) seen.add(device.to);
      else if (device.to === node) seen.add(device.from);
    }
  }
  return seen;
}

// The conducting part of a series/parallel network, or null when it does not conduct.
function through(expr, on) {
  if (typeof expr === 'number') return on(expr) ? [expr] : null;
  const parts = expr.slice(1).map((part) => through(part, on));
  if (expr[0] === 's') return parts.includes(null) ? null : parts.flat();
  const open = parts.filter(Boolean);
  return open.length ? open.flat() : null;
}

export function evaluateTransistors(gate, inputs) {
  const layout = layoutGate(gate);
  if (inputs?.length !== layout.nIn || Array.from(inputs).some((bit) => bit !== 0 && bit !== 1 && typeof bit !== 'boolean')) {
    throw new TypeError(`${layout.name} requires ${layout.nIn} Boolean or 0/1 inputs`);
  }
  const bits = Array.from(inputs, Number);
  const conducting = layout.transistors.map((device) => bits[device.input] === (device.type === 'n' ? 1 : 0));
  const high = reach(layout, conducting, layout.vdd);
  const low = reach(layout, conducting, layout.ground);
  const nodeValues = layout.nodes.map(({ id }) => {
    const hi = high.has(id);
    const lo = low.has(id);
    const level = hi === lo ? (hi ? 'conflict' : 'floating') : hi ? 'high' : 'low';
    return { value: hi === lo ? null : Number(hi), level };
  });
  const up = through(layout.pullUp, (i) => bits[i] === 0);
  const down = through(layout.pullDown, (i) => bits[i] === 1);
  const pullUp = up !== null;
  const pullDown = down !== null;
  let drive = null;
  if (pullUp !== pullDown) {
    const type = pullUp ? 'p' : 'n';
    const inputsOnPath = new Set(up ?? down);
    const transistors = layout.transistors.filter((d) => d.type === type && inputsOnPath.has(d.input)).map((d) => d.id);
    drive = { rail: pullUp ? 'VDD' : 'GND', railNode: pullUp ? layout.vdd : layout.ground, transistors };
  }
  return { inputs: bits, conducting, nodeValues, pullUp, pullDown, output: drive ? Number(pullUp) : null, drive };
}

// The pieces of wire the drive runs through: a node's wires, cut back until every remaining end is
// a transistor of the drive or the output pin. The driving rail counts in full.
export function driveWires(layout, network) {
  const lit = new Uint8Array(layout.wires.length);
  if (!network.drive) return lit;
  const devices = new Set(network.drive.transistors);
  const key = ({ x, y }) => `${x.toFixed(4)}:${y.toFixed(4)}`;
  for (const { id: node } of layout.nodes) {
    const onPath = layout.transistors.some((d) => devices.has(d.id) && (d.from === node || d.to === node));
    if (!onPath) continue;
    const rail = node === network.drive.railNode;
    let ids = [];
    layout.wires.forEach((wire, i) => {
      if (wire.node === node && (wire.device === undefined || devices.has(wire.device))) ids.push(i);
    });
    for (let changed = true; changed && !rail;) {
      const degree = new Map();
      for (const i of ids) for (const p of [layout.wires[i].a, layout.wires[i].b]) degree.set(key(p), (degree.get(key(p)) ?? 0) + 1);
      const keep = ids.filter((i) => {
        const wire = layout.wires[i];
        if (wire.device !== undefined) return true;
        return [wire.a, wire.b].every((p) => degree.get(key(p)) > 1 || (node === layout.output && p.x === layout.out.x));
      });
      changed = keep.length !== ids.length;
      ids = keep;
    }
    for (const i of ids) lit[i] = 1;
  }
  return lit;
}
