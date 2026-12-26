// What the machine's wires say at a stop, as plain numbers: for tests and for tools/verify
// (PAGE-HOOKS.md, "Tour verification"). Nothing here comes from the plan or from the words.
import { GATE_DEFS, conducts, dual } from '../gates.js';

/** The number on a bundle of wires, bit 0 first. */
export function busWord(values, nets) {
  let word = 0;
  for (let i = 0; i < nets.length; i++) word |= (values[nets[i]] & 1) << i;
  return word >>> 0;
}

/** The first gate of the carry that starts in adder bit `bit`: NAND(key bit, other operand's bit). */
export function carryGate(netlist, bit) {
  const { driver, gIn, gInStart, pins } = netlist;
  return driver[gIn[gInStart[driver[pins['alu.carry'][bit + 1]]]]];
}

export function gateState(netlist, values, gate) {
  const { gType, gIn, gInStart, gOut } = netlist, def = GATE_DEFS[gType[gate]];
  const inputs = Array.from(gIn.slice(gInStart[gate], gInStart[gate + 1]), (net) => values[net] & 1);
  return {
    gateId: 'gate ' + gate, type: def.name, inputs, out: values[gOut[gate]] & 1,
    nmosPath: conducts(def.pd, (i) => inputs[i] === 1),
    pmosPath: conducts(dual(def.pd), (i) => inputs[i] === 0),
  };
}

export function proofAt(id, runtime, plan, earlier) {
  const { gm, netlist } = runtime, { probes: p } = gm, v = runtime.getVal();
  const word = (nets) => busWord(v, nets), pin = (name) => netlist.pins[name];
  const ir = word(p.ir);
  switch (id) {
    case 'switch': return { code: word(p.kbd) };
    case 'load': return { index: 10, value: word(p.reg[10]) };
    case 'fetch': return { pc: gm.pc, address: word(p.addr), word: word(p.rdata), romWord: runtime.mem32(gm.pc) >>> 0 };
    case 'decode': return {
      word: ir, rs1: (ir >>> 15) & 31, rd: (ir >>> 7) & 31, immediate: word(pin('operand.bData')) | 0,
      alu: word(pin('alu.select')) === 1 && !v[p.carry[0]] ? 'add' : 'other',
    };
    case 'add': return { a: word(p.a), b: word(p.b) | 0, result: word(p.res) };
    case 'carry': return { a: word(p.a), b: word(p.b) | 0, sum: word(p.sum), carries: Array.from(p.carry, (net) => v[net] & 1) };
    case 'gate': {
      const { gateId, type, inputs, out } = gateState(netlist, v, carryGate(netlist, plan.from));
      return { gateId, type, inputs, out };
    }
    case 'transistor': return gateState(netlist, v, carryGate(netlist, plan.from));
    case 'store': {
      const address = word(p.addr), lane = address & 3;
      return {
        base: word(p.a), offset: word(p.b) | 0, address, data: (word(p.wl) >>> (8 * lane)) & 255,
        wrote: ((word(p.wstb) >>> lane) & 1) === 1, before: v[p.vram[(address - 0x20000) * 8 + plan.bit]] & 1,
      };
    }
    case 'latch': {
      const { address, before } = earlier.store || { address: plan.address }; // none when resumed right here
      return { address, bit: plan.bit, before, value: v[p.vram[(address - 0x20000) * 8 + plan.bit]] & 1 };
    }
    case 'pixel': return { x: plan.x, y: plan.y, value: v[p.vram[((plan.y << 4) | (plan.x >> 3)) * 8 + 7 - (plan.x & 7)]] & 1 };
    default: return {};
  }
}
