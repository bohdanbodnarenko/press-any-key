// The repeated cells get explicit local channels. The general router
// connects the exits and the remaining irregular logic.
export function routingPatterns(hdl, port) {
  const paths = new Map();
  const wire = (net, ...points) => {
    if (net < 2) return;
    if (!paths.has(net)) paths.set(net, []);
    paths.get(net).push(points);
  };
  const gate = net => hdl.gates[hdl.drivers[net]];
  const output = net => {
    const { x, y, rot, inputs } = gate(net);
    return port(x, y, rot, inputs.length, inputs.length, true);
  };
  const input = (net, index) => {
    const { x, y, rot, inputs } = gate(net);
    return port(x, y, rot, index, inputs.length, true);
  };
  const dataSelect = hdl.pins['vram.selected'][0];
  const dataTaps = [];
  for (const data of hdl.pins['vram.activeData']) {
    const inv = gate(data);
    const nand = inv.inputs[0];
    const source = gate(nand).inputs[1];
    // The first port is the common select. The second receives the bit lane.
    const [enX, enY] = input(nand, 0);
    const [dX, dY] = input(nand, 1);
    const rail = enY + 18;
    wire(dataSelect, [enX, enY], [enX - 2, enY], [enX - 2, rail]);
    dataTaps.push([enX - 2, rail]);
    wire(source, [dX, dY], [dX - 4, dY], [dX - 4, rail - 2]);
    wire(nand, output(nand), input(data, 0));
  }
  wire(dataSelect, ...dataTaps.sort(([a], [b]) => a - b));

  const decoderRow = new Map();
  const columnSelect = new Set();
  for (const column of hdl.pins['vram.column']) {
    const nand = gate(column).inputs[0];
    const [select, lane] = gate(nand).inputs;
    columnSelect.add(select);
    for (const [net, pin] of [[select, 0], [lane, 1]]) {
      if (!decoderRow.has(net)) decoderRow.set(net, []);
      const [px, py] = input(nand, pin);
      const x = pin ? px - 8 : px;
      const laneIndex = hdl.pins['vram.writeLane'].indexOf(lane);
      const y = py - (pin ? 28 + 2 * laneIndex : 12);
      wire(net, [x, y], [x, py], [px, py]);
      decoderRow.get(net).push([x, y]);
    }
  }
  for (const [net, points] of decoderRow) wire(net, ...points.sort(([a], [b]) => a - b));
  for (const [index, net] of [...columnSelect].entries()) {
    const [ox, oy] = output(net);
    const [rx, ry] = decoderRow.get(net)[0];
    const joinY = ry - 2 - 2 * index;
    wire(net, [ox, oy], [ox, joinY], [rx, joinY], [rx, ry]);
  }

  const decoderColumn = new Map();
  for (const row of hdl.pins['vram.row']) {
    const nand = gate(row).inputs[0];
    for (const [pin, net] of gate(nand).inputs.entries()) {
      if (!decoderColumn.has(net)) decoderColumn.set(net, { index: decoderColumn.size, points: [] });
      const { index, points } = decoderColumn.get(net);
      const [px, py] = input(nand, pin);
      const x = px - 66 + index * 2;
      wire(net, [x, py], [px, py]);
      points.push([x, py]);
    }
  }
  for (const [net, { points }] of decoderColumn) wire(net, ...points);

  const latches = new Map(hdl.latches.map(latch => [latch.q, latch]));
  for (const [bank, name] of ['cyca', 'cycb'].entries()) {
    const row = hdl.pins[name];
    const storage = latches.get(row[31]);
    const clock = storage.enable;
    const railY = gate(storage.set).y + 22;
    const joinY = railY + 4 * bank;
    const controlX = 978 + 2 * bank;
    const left = gate(storage.set).x - 4;
    wire(clock, [controlX, 1280], [controlX, joinY], [left, joinY], [left, railY]);
    const rail = [];
    for (const q of [...row].reverse()) {
      const { set, reset } = latches.get(q);
      const [sx, sy] = input(set, 1);
      const [rx, ry] = input(reset, 1);
      const x = sx - 4;
      wire(clock, [sx, sy], [x, sy], [x, ry], [rx, ry]);
      wire(clock, [x, ry], [x, railY]);
      rail.push([x, railY]);
    }
    wire(clock, ...rail);
  }
  const byName = new Map(hdl.names.map((name, net) => [name, net]));
  const register = (row, bit) => hdl.pins[`reg[${row}]`][bit];
  const pads = new Map(hdl.pinPorts.map(([net, x, y]) => [net, [x, y]]));
  for (const [bit, net] of hdl.pins.mrd.entries()) {
    const [padX, padY] = pads.get(net);
    const right = 3460 + 2 * bit;
    const left = 1008 + 2 * bit;
    const channel = 2298 + 2 * bit;
    wire(net, [left, channel], [right, channel], [right, padY], [padX, padY]);
  }

  // Each operand and result selector receives the same control taps in
  // every bit column. Put the shared selects in the channel above the row.
  const processor = hdl.blocks.children.find(block => block.id === 'processor');
  const findBlock = id => {
    for (const block of processor.children) {
      if (block.id === id) return block;
      for (const row of block.children) if (row.id === id) return row;
    }
  };
  for (const [blockId, railOffset, names] of [
    ['a', -20, ['control.usePc', 'control.useRs1']],
    ['b', -20, ['control.useRs2', 'control.i', 'control.u', 'control.targetOperands']],
    ['logic', -10, ['alu.select[0]', 'alu.select[4]', 'alu.select[6]', 'alu.select[7]']],
    ['writeback', -18, ['control.fromAlu', 'control.fromLoad', 'control.fromLink']],
  ]) {
    const block = findBlock(blockId);
    const rows = hdl.gates.slice(block.gateStart, block.gateStart + block.gateCount);
    const selects = new Set(names.map(name => byName.get(name)));
    const top = Math.min(...rows.filter(gate => gate.inputs.some(net => selects.has(net))).map(gate => gate.y));
    for (const [index, name] of names.entries()) {
      const net = byName.get(name);
      const taps = [];
      const railY = block.y + railOffset + 2 * index;
      for (const { x, y, out, inputs } of rows) {
        const pin = inputs.indexOf(net);
        if (pin < 0) continue;
        const [px, py] = input(out, pin);
        const offset = 2 + pin + (y === top ? 0 : 4);
        const tap = [x - offset, railY];
        wire(net, [px, py], [tap[0], py], tap);
        taps.push(tap);
      }
      taps.sort(([a], [b]) => a - b);
      if (taps.length) wire(net, [taps[0][0] - 12 - 2 * index, railY], ...taps);
    }
  }

  for (let reg = 1; reg <= 31; reg++) {
    const row = hdl.pins[`reg[${reg}]`];
    const [enable, selectA, selectB] = [
      latches.get(row[0]).enable, byName.get(`regs.select1[${reg}]`), byName.get(`regs.select2[${reg}]`),
    ];
    const horizontal = [[], [], []];
    for (let bit = 31; bit >= 0; bit--) {
      const q = register(reg, bit);
      const { d, nd, nq, set, reset } = latches.get(q);
      const { x, y } = gate(set);
      const r1 = byName.get(`regs.x${reg}.b${bit}.r1`);
      const r2 = byName.get(`regs.x${reg}.b${bit}.r2`);
      const lead = (net, ...points) => wire(net, ...points.map(([dx, dy]) => [x + dx, y + dy]));

      lead(enable, [-4, 4], [0, 4]);
      lead(enable, [-4, 4], [-4, 16], [0, 16]);
      lead(enable, [-4, 16], [-4, 22]);
      horizontal[0].push([x - 4, y + 22]);
      lead(selectA, [50, -4], [50, 0]);
      horizontal[1].push([x + 50, y - 4]);
      lead(selectB, [50, 8], [50, 12]);
      horizontal[2].push([x + 50, y + 8]);

      lead(d, [-10, 0], [0, 0]);
      lead(nd, [-12, 12], [0, 12]);
      if (reg === 1) {
        lead(d, [-10, -6], [-10, 0]);
        lead(nd, [-12, 6], [-12, 12]);
      }
      if (reg < 31) {
        lead(d, [-10, 0], [-10, 28]);
        lead(nd, [-12, 12], [-12, 40]);
      }

      lead(set, [4, 2], [6, 2], [6, 0], [24, 0]);
      lead(reset, [4, 14], [6, 14], [6, 12], [24, 12]);
      lead(q, [28, 2], [30, 2], [30, 10], [30, 18], [18, 18], [18, 16], [24, 16]);
      lead(nq, [28, 14], [34, 14], [34, 10], [34, 6], [22, 6], [22, 4], [24, 4]);

      const stored = reg & 1 ? q : nq;
      const source = reg & 1 ? 30 : 34;
      lead(stored, [source, reg & 1 ? 2 : 6], [source, -8], [52, -8], [52, 0]);
      lead(stored, [source, 10], [52, 10], [52, 12]);

      if (reg < 31) {
        lead(r1, [50, 4], [54, 4], [54, 26], [48, 26], [48, 28]);
        lead(r2, [50, 16], [50, 18], [58, 18], [58, 34], [48, 34], [48, 40]);
      } else {
        lead(r1, [50, 4], [54, 4], [54, 24], [48, 24], [48, 26]);
        lead(r2, [50, 16], [58, 16], [58, 26]);
      }
    }
    for (const [index, net] of [enable, selectA, selectB].entries()) {
      const points = horizontal[index];
      const [px, py] = output(net);
      const rail = points[0][1];
      const join = px + 4;
      wire(net, [px, py], [join, py], [join, rail], ...points);
    }
  }

  for (let bit = 0; bit < 32; bit++) {
    for (const [raw, buffered] of [['rs1', 'r1'], ['rs2', 'r2']]) {
      const first = hdl.pins[raw][bit];
      const finish = hdl.pins[buffered][bit];
      const middle = gate(finish).inputs[0];
      wire(first, output(first), input(middle, 0));
      wire(middle, output(middle), input(finish, 0));
    }
  }

  const sub = hdl.pins.carry[0];
  const subTaps = [];
  for (let bit = 31; bit >= 0; bit--) {
    const index = hdl.drivers[hdl.pins.carry[bit + 1]] - 6;
    const { x, y } = hdl.gates[index];
    const ox = x - 8;
    const oy = y - 8;
    const lead = (net, ...points) => wire(net, ...points.map(([dx, dy]) => [ox + dx, oy + dy]));
    lead(sub, [8, 12], [4, 12], [4, 20]);
    lead(sub, [24, 10], [20, 10], [20, 20]);
    subTaps.push([ox + 4, oy + 20], [ox + 20, oy + 20]);
    const a = hdl.pins.a[bit];
    const b = hdl.pins.b[bit];
    lead(b, [8, 8], [8, 4], [16, 4], [24, 4], [24, 8]);
    lead(b, [16, 4], [16, 0]);
    lead(a, [42, 8], [42, 2], [48, 2], [54, 2], [54, 8]);
    lead(a, [48, 2], [48, 0]);
    lead(a, [42, 2], [36, 2], [36, 34], [18, 34]);
    const [bNor, rhs, propNor, prop, gen, pass, , sumNor] =
      hdl.gates.slice(index, index + 9).map(gate => gate.out);
    lead(bNor, [12, 10], [14, 10], [14, 14], [22, 14], [22, 12], [24, 12]);
    lead(rhs, [28, 10], [32, 10], [32, 16], [38, 16], [52, 16], [52, 10], [54, 10]);
    lead(rhs, [38, 16], [38, 12], [42, 12]);
    lead(rhs, [32, 16], [32, 28], [16, 28], [16, 38], [18, 38]);
    lead(propNor, [46, 10], [48, 10], [48, 12], [54, 12]);
    lead(prop, [58, 10], [68, 10], [68, 40], [68, 50], [68, 56], [58, 56]);
    lead(prop, [68, 40], [62, 40]);
    lead(prop, [68, 50], [58, 50]);
    lead(gen, [22, 36], [24, 36], [24, 40], [14, 40], [14, 38]);
    lead(pass, [58, 38], [56, 38], [56, 30], [14, 30], [14, 34]);
    lead(sumNor, [54, 48], [50, 48], [50, 62], [60, 62], [60, 52], [58, 52]);
    lead(hdl.pins.sum[bit], [54, 54], [44, 54]);

  }
  wire(sub, ...subTaps);

  for (let bit = 0; bit < 31; bit++) {
    const wireId = hdl.pins.carry[bit + 1];
    const next = bit + 1;
    const root = hdl.pins.carry[next + 1];
    const id = hdl.drivers[root];
    const carryNand = hdl.gates[id - 1].out;
    const sumNor = hdl.gates[id + 1].out;
    const sumAoi = hdl.gates[id + 2].out;
    const from = output(wireId);
    const to = input(carryNand, 1);
    const sum0 = input(sumNor, 1);
    const sum1 = input(sumAoi, 1);
    const trackX = to[0] + 2;
    wire(wireId, to, [trackX, to[1]], from);
    wire(wireId, [trackX, to[1]], [trackX, sum0[1]], [trackX, sum1[1]], sum1);
    wire(wireId, [trackX, sum0[1]], sum0);
  }
  const firstBit = hdl.drivers[hdl.pins.carry[1]];
  const cin = input(hdl.gates[firstBit - 1].out, 1);
  const sum0 = input(hdl.gates[firstBit + 1].out, 1);
  const sum1 = input(hdl.gates[firstBit + 2].out, 1);
  const right = cin[0] + 2;
  const topTap = [right - 44, cin[1] - 16];
  wire(sub, topTap, [right, topTap[1]], [right, cin[1]], [right, sum0[1]], [right, sum1[1]], sum1);
  wire(sub, [right, cin[1]], cin);
  wire(sub, [right, sum0[1]], sum0);
  return paths;
}
