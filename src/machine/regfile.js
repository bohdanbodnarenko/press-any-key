import { invert, latch, placer } from './cells.js';

export function registerFile(hdl, x, y, rs1, rs2, rd, data, write) {
  // Split the address into two- and three-bit predecoders. The write
  // strobe enters the first NAND of the high decoder and masks glitches.
  function predecode(wires, x, strobe) {
    const gate = placer(hdl, x, y + 4, 32);
    const inverse = wires.map(wire => invert(gate, wire));
    const literal = (value, bit) => (value >> bit) & 1 ? wires[bit] : inverse[bit];
    const hi = Array.from({ length: 4 }, (_, value) => {
      const inputs = [literal(value << 3, 3), literal(value << 3, 4)];
      if (strobe !== undefined) inputs.push(strobe);
      return gate(`NAND${inputs.length}`, inputs);
    });
    const lo = Array.from({ length: 8 }, (_, value) =>
      gate('NAND3', [literal(value, 0), literal(value, 1), literal(value, 2)]));
    if (strobe !== undefined) return { hi, lo };
    return { hi, lo, hiP: hi.map(wire => invert(gate, wire)), loP: lo.map(wire => invert(gate, wire)) };
  }
  const p1 = predecode(rs1, x + 8);
  const p2 = predecode(rs2, x + 216);
  const pw = predecode(rd, x + 424, write);
  const negData = data.map((wire, bit) => invert(placer(hdl, x + 32 + 18 * (31 - bit), y + 38), wire));
  const a = Array(32).fill(0);
  const b = Array(32).fill(0);
  const registers = [Array(32).fill(0)];
  const gridX = x + 32;
  const gridY = y + 50;
  for (let reg = 1; reg < 32; reg++) {
    const rowY = gridY + 14 * (reg - 1);
    const gate = placer(hdl, x + 2, rowY, 5);
    const high = reg >> 3;
    const low = reg & 7;
    const enable = gate('NOR2', [pw.hi[high], pw.lo[low]], hdl.net(`regs.write[${reg}]`));
    const odd = reg & 1;
    const read = (p, port) => gate(odd ? 'NOR2' : 'NAND2',
      odd ? [p.hi[high], p.lo[low]] : [p.hiP[high], p.loP[low]], hdl.net(`regs.select${port}[${reg}]`));
    const lineA = read(p1, 1);
    const lineB = read(p2, 2);
    const row = hdl.bus(`x${reg}`, 32);
    hdl.pin(`x${reg}`, row);
    registers.push(row);
    hdl.array(`reg[${reg}]`, gridX, rowY, 18, 14, 1, 32, [...row].reverse());
    for (let bit = 0; bit < 32; bit++) {
      const bitX = gridX + 18 * (31 - bit);
      const q = latch(hdl, `x${reg}[${bit}]`, data[bit], negData[bit], enable, bitX, rowY, 2, row[bit]);
      const { nq } = hdl.latches[hdl.latches.length - 1];
      const type = odd ? 'AOI21' : 'OAI21';
      const cell = odd ? q : nq;
      a[bit] = hdl.gate(type, [cell, lineA, a[bit]], hdl.net(`regs.x${reg}.b${bit}.r1`), [bitX + 12, rowY, 1]);
      b[bit] = hdl.gate(type, [cell, lineB, b[bit]], hdl.net(`regs.x${reg}.b${bit}.r2`), [bitX + 12, rowY + 6, 1]);
    }
  }
  for (let bit = 0; bit < 32; bit++) {
    const bitX = gridX + 18 * (31 - bit);
    a[bit] = invert(placer(hdl, bitX, gridY + 434), a[bit]);
    b[bit] = invert(placer(hdl, bitX + 6, gridY + 434), b[bit]);
  }
  hdl.array('registers', gridX, gridY, 18, 14, 31, 32, registers.slice(1).flatMap(row => [...row].reverse()));
  return { a: hdl.pin('rs1', a), b: hdl.pin('rs2', b), registers };
}
