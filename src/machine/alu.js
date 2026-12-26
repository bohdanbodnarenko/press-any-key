import { and, comparators, invert, mux, or, placer, reduce, xor } from './cells.js';

export function increment(hdl, name, input, x, y) {
  let carry = input[0];
  const output = input.map((bit, index) => {
    const gate = placer(hdl, x + (input.length - 1 - index) * 12, y, 2);
    if (index === 0) return invert(gate, bit);
    const sum = xor(gate, bit, carry);
    if (index + 1 < input.length) carry = and(gate, bit, carry);
    return sum;
  });
  return hdl.pin(name, output);
}

export function alu(hdl, x, y, a, b, fn, sub, arith) {
  const slice = bit => x + (31 - bit) * 18;
  const adder = hdl.block('adder', x, y, 576, 38, () => {
    const carry = [sub];
    const sum = a.map((bit, index) => {
      const gate = placer(hdl, slice(index), y + 3, 3);
      const rhs = xor(gate, b[index], sub);
      const propagate = xor(gate, bit, rhs);
      const incoming = carry[index];
      const nGenerate = gate('NAND2', [bit, rhs]);
      const nCarry = gate('NAND2', [propagate, incoming]);
      carry.push(gate('NAND2', [nGenerate, nCarry], hdl.net(`alu.b${index}.cout`)));
      return xor(gate, propagate, incoming);
    });
    hdl.pin('alu.carry', carry);
    return { sum: hdl.pin('alu.sum', sum), cout: carry[32] };
  });

  const { select, left, nLeft, sign, nSign, eq, signed, unsigned, shift, less, lt } =
    hdl.block('alu.flags', x, y + 40, 576, 28, () => {
      const ctl = placer(hdl, x, y + 42, 48);
      const decode = comparators(ctl, fn);
      const select = Array.from({ length: 8 }, (_, op) => decode(op));
      hdl.pin('alu.select', select);
      const left = select[1];
      const nLeft = invert(ctl, left);
      const sign = and(ctl, nLeft, arith, a[31]);
      const nSign = invert(ctl, sign);
      const eq = invert(ctl, reduce(ctl, or, adder.sum));
      const signed = mux(ctl, xor(ctl, a[31], b[31]), adder.sum[31], a[31]);
      const unsigned = invert(ctl, adder.cout);
      const shift = or(ctl, select[1], select[5]);
      const less = or(ctl, select[2], select[3]);
      const lt = mux(ctl, fn[0], signed, unsigned);
      return { select, left, nLeft, sign, nSign, eq, signed, unsigned, shift, less, lt };
    });

  // From the lead's draft: each stage absorbs the output inverter of a mux.
  // The bit lines alternate polarity, including the sign extension tracks.
  const shifted = hdl.block('shifter', x, y + 70, 576, 90, () => {
    // An inactive shift function holds the barrel stages at their idle
    // polarity. Only the selected operand can switch the stage controls.
    const steps = b.slice(0, 5).map((wire, bit) => {
      const gate = placer(hdl, x + 18 * bit + 6, y + 72);
      const negative = gate('NAND2', [shift, wire]);
      return [invert(gate, negative), negative];
    });
    let stage = a.map((wire, bit) => placer(hdl, slice(bit), y + 72)(
      'AOI22', [left, a[31 - bit], select[5], wire],
    ));
    hdl.pin('alu.shiftReverse', stage);
    hdl.pin('alu.shiftFill', sign);
    hdl.pin('alu.shiftLeft', left);
    for (let index = 0; index < 5; index++) {
      const distance = 1 << index;
      const fill = index & 1 ? sign : nSign;
      const previous = stage;
      stage = previous.map((wire, bit) => placer(hdl, slice(bit), y + 84 + 12 * index)(
        'AOI22', [steps[index][0], previous[bit + distance] ?? fill, steps[index][1], wire],
      ));
      hdl.pin(`alu.shiftStage${index}`, stage);
    }
    const final = stage;
    return final.map((wire, bit) => {
      const gate = placer(hdl, slice(bit), y + 144);
      return invert(gate, gate('AOI22', [left, final[31 - bit], nLeft, wire]));
    });
  });

  hdl.pin('alu.shiftFinal', shifted);
  hdl.pin('alu.flagsActual', [eq, signed, unsigned]);
  const value = hdl.block('logic', x, y + 168, 576, 24, () => a.map((wire, bit) => {
    const gate = placer(hdl, slice(bit), y + 170, 3);
    const neither = gate('NOR2', [wire, b[bit]]);
    const different = gate('AOI21', [wire, b[bit], neither]);
    const either = invert(gate, neither);
    const arithmetic = gate('AOI22', [select[0], adder.sum[bit], shift, shifted[bit]]);
    const logic = gate('AOI22', [select[4], different, select[6], either]);
    const conjunction = gate('NAND3', [select[7], wire, b[bit]]);
    const inputs = [arithmetic, logic, conjunction];
    if (bit === 0) inputs.push(gate('NAND2', [less, lt]));
    return gate(`NAND${inputs.length}`, inputs, hdl.net(`alu.result[${bit}]`));
  }));
  return { value: hdl.pin('alu.result', value), eq, signed, unsigned };
}
