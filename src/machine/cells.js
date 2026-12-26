// Place the gates of a compound cell on tracks spaced six units apart.
export function placer(hdl, x, y, columns = 8) {
  let index = 0;
  return (type, inputs, out) => {
    const slot = index++;
    return hdl.gate(type, inputs, out, [x + (slot % columns) * 6, y + Math.floor(slot / columns) * 6]);
  };
}

export function invert(gate, a) {
  return gate('INV', [a]);
}

export function and(gate, ...inputs) {
  if (inputs.length === 1) return inputs[0];
  return invert(gate, gate(`NAND${inputs.length}`, inputs));
}

export function or(gate, ...inputs) {
  if (inputs.length === 1) return inputs[0];
  return invert(gate, gate(`NOR${inputs.length}`, inputs));
}

export function xor(gate, a, b) {
  const neither = gate('NOR2', [a, b]);
  return gate('AOI21', [a, b, neither]);
}

export function mux(gate, select, no, yes, nSelect = invert(gate, select)) {
  return gate('NAND2', [gate('NAND2', [nSelect, no]), gate('NAND2', [select, yes])]);
}

export function reduce(gate, operation, inputs) {
  let row = inputs;
  while (row.length > 1) {
    const next = [];
    for (let index = 0; index < row.length; index += 4) {
      next.push(operation(gate, ...row.slice(index, index + 4)));
    }
    row = next;
  }
  return row[0];
}

// The data inverter can be shared by all cells on the same write bit line.
export function latch(hdl, name, d, nd, enable, x, y, phase, q = hdl.net(name)) {
  const nq = hdl.net(`${name}.inverted`);
  const set = hdl.gate('NAND2', [d, enable], hdl.net(`${name}.setN`), [x, y]);
  const reset = hdl.gate('NAND2', [nd, enable], hdl.net(`${name}.resetN`), [x, y + 6]);
  hdl.gate('NAND2', [set, nq], q, [x + 6, y]);
  hdl.gate('NAND2', [reset, q], nq, [x + 6, y + 6]);
  hdl.latches.push({ d, nd, enable, set, reset, q, nq, phase, enables: [enable] });
  return q;
}

export function coincidentLatch(hdl, name, d, row, column, x, y, q) {
  const nq = hdl.net(`${name}.inverted`);
  const set = hdl.gate('NAND3', [d, row, column], hdl.net(`${name}.setN`), [x, y]);
  const reset = hdl.gate('NAND3', [set, row, column], hdl.net(`${name}.resetN`), [x, y + 6]);
  hdl.gate('NAND2', [set, nq], q, [x + 6, y]);
  hdl.gate('NAND2', [reset, q], nq, [x + 6, y + 6]);
  hdl.latches.push({ d, nd: set, set, reset, q, nq, phase: 2, enables: [row, column] });
  return q;
}

export function latchBus(hdl, name, data, enable, x, y, phase, output = hdl.bus(name, data.length)) {
  for (let bit = 0; bit < data.length; bit++) {
    const sx = x + 12 * (data.length - 1 - bit);
    const nd = hdl.gate('INV', [data[bit]], undefined, [sx, y]);
    latch(hdl, `${name}[${bit}]`, data[bit], nd, enable, sx, y + 6, phase, output[bit]);
  }
  hdl.array(name, x, y, 12, 18, 1, data.length, [...output].reverse());
  return hdl.pin(name, output);
}

export function comparators(gate, bits) {
  const negative = bits.map(bit => invert(gate, bit));
  return value => reduce(gate, and, bits.map((bit, index) => (value >> index) & 1 ? bit : negative[index]));
}

// A set of mutually exclusive selects, with a zero default.
export function selectBus(hdl, name, x, y, choices, width, pitch = 12) {
  const output = Array.from({ length: width }, (_, bit) => {
    const gate = placer(hdl, x + pitch * (width - 1 - bit), y, pitch < 12 ? 1 : 2);
    const terms = [];
    for (let index = 0; index < choices.length; index += 2) {
      const [firstSelect, firstBus] = choices[index];
      if (index + 1 === choices.length) terms.push(gate('NAND2', [firstSelect, firstBus[bit]]));
      else {
        const [secondSelect, secondBus] = choices[index + 1];
        terms.push(gate('AOI22', [firstSelect, firstBus[bit], secondSelect, secondBus[bit]]));
      }
    }
    const result = hdl.net(`${name}[${bit}]`);
    return terms.length === 1 ? gate('INV', terms, result) : gate(`NAND${terms.length}`, terms, result);
  });
  return hdl.pin(name, output);
}
