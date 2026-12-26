// Live cells for the parts of the processor that store nothing: the adder's carries and sums, every
// stage of the shifter, the result, the addresses. One cell per bit, lit by that wire, standing over the
// very gates that compute it, so that it opens into them when the reader comes closer.
//
// Positions are read from the netlist: a cell spans its bit's column, from the driving gate up through
// the gates stacked directly above it. Buses named together share their columns, one above the other.
const SIZE = 4;
const BUSES = [
  ['alu.carry', 'alu.sum'],
  ['alu.shiftReverse'], ['alu.shiftStage0'], ['alu.shiftStage1'], ['alu.shiftStage2'],
  ['alu.shiftStage3'], ['alu.shiftStage4'], ['alu.shiftFinal'],
  ['alu.result'], ['register.result'], ['register.writeData'],
  ['pc.increment'], ['pc.data'], ['operand.aData'], ['operand.bData'], ['cycle.increment'],
  ['address'], ['memory.read'], ['memory.load'], ['memory.write'],
  ['vram.address'], ['vram.data'], ['vram.writeLane'],
];
const STACK = 8; // gates of one column closer than this belong together
const GAP = 0.5; // the scene leaves this much free around a cell: start earlier, so the gates stay covered
const REACH = 6; // how far a cell may run on below its gates while there is room

export function buildSlices(netlist, arrays) {
  const { pins, driver, gX, gY, gateBlock, blockList, nGates } = netlist;
  const out = { x: [], y: [], w: [], h: [], net: [] };
  if (!pins || !driver || !gateBlock) return out;
  const gatesOf = new Map();
  for (let id = 0; id < nGates; id++) {
    const b = gateBlock[id];
    if (!gatesOf.has(b)) gatesOf.set(b, []);
    gatesOf.get(b).push(id);
  }
  for (const names of BUSES) {
    const buses = names.map((name) => Array.from(pins[name] ?? []));
    const nets = buses[buses.length - 1].filter((net) => driver[net] >= 0);
    if (nets.length < 2) continue;
    const home = gateBlock[driver[nets[0]]];
    const block = blockList[home];
    const members = gatesOf.get(home);
    const columns = nets.map((net) => gX[driver[net]]).sort((a, b) => a - b);
    let pitch = Infinity;
    for (let i = 1; i < columns.length; i++) if (columns[i] > columns[i - 1]) pitch = Math.min(pitch, columns[i] - columns[i - 1]);
    const base = members.reduce((low, id) => Math.min(low, gX[id]), Infinity);
    const slot = (id) => Math.floor((gX[id] - base) / pitch);
    // Columns that do not stand at equal distances begin at the gates that drive the wires.
    const loose = !!netlist.gateTerminals && columns.some((x) => x + SIZE > base + (Math.floor((x - base) / pitch) + 1) * pitch);
    const column = loose ? (id) => columns.findLastIndex((x) => x <= gX[id]) : slot;
    const start = (k) => (loose ? columns[k] : base + k * pitch) - GAP;
    const inside = arrays.filter((a) => a.x < block.x + block.w && a.x + a.w > block.x && a.y < block.y + block.h && a.y + a.h > block.y);
    const claimed = new Map(); // column + row -> nets that share the cell, in bus order
    buses.forEach((bus, k) => {
      for (const net of bus) {
        const gate = driver[net];
        if (gate < 0 || gateBlock[gate] !== home) continue;
        const key = column(gate) * 4096 + gY[gate];
        if (!claimed.has(key)) claimed.set(key, { gate, nets: [] });
        claimed.get(key).nets[k] = net;
      }
    });
    for (const { gate, nets: group } of claimed.values()) {
      const mine = column(gate);
      const stack = members.filter((id) => column(id) === mine).sort((a, b) => gY[b] - gY[a]);
      let top = gY[gate];
      let limit = block.y + block.h;
      for (const id of stack) {
        if (gY[id] > gY[gate]) limit = Math.min(limit, gY[id] - 1);
        else if (top - gY[id] <= STACK && !(names.length === 1 && isNamed(id, gate))) top = gY[id];
      }
      for (const a of inside) if (a.y >= gY[gate] + SIZE) limit = Math.min(limit, a.y - 1);
      const y = top - GAP;
      const bottom = Math.max(gY[gate] + SIZE, Math.min(limit, gY[gate] + SIZE + REACH));
      const list = group.filter((net) => net !== undefined);
      const h = (bottom - y) / list.length;
      list.forEach((net, i) => {
        out.x.push(start(mine));
        out.y.push(y + i * h);
        out.w.push(pitch);
        out.h.push(h);
        out.net.push(net);
      });
    }
  }
  return out;

  /** Does another gate of this column drive a listed bus itself? Then its cell starts there. */
  function isNamed(id, gate) {
    if (id === gate) return false;
    const net = netlist.gOut[id];
    return BUSES.some((names) => names.some((name) => pins[name]?.includes(net)));
  }
}
