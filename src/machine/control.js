import { and, comparators, invert, mux, or, placer, xor } from './cells.js';

export const STATES = { F: 0, X: 1, M: 2, T: 3 };
export const STATE_NAMES = ['F', 'X', 'M', 'T'];

export function control(hdl, x, y, ir, sa, sb, phi1, phi2, tk, comparison) {
  const gate = placer(hdl, x + 4, y + 4, 48);
  const op = comparators(gate, ir.slice(0, 7));
  const f3 = ir.slice(12, 15);
  const [f0, f1, f2] = f3;
  const lui = op(0x37);
  const auipc = op(0x17);
  const jal = op(0x6f);
  const jalr = op(0x67);
  const branch = op(0x63);
  const load = op(0x03);
  const store = op(0x23);
  const opimm = op(0x13);
  const regop = op(0x33);
  for (const [name, wire] of Object.entries({ lui, auipc, jal, jalr, branch, load, store, opimm, regop })) {
    hdl.pin(`decode.${name}`, wire);
  }
  const decodeA = comparators(gate, sa);
  const decodeB = comparators(gate, sb);
  const [f, exec, memory, target] = Array.from({ length: 4 }, (_, state) => decodeA(state));
  const fetchOperands = decodeB(STATES.X);
  const targetOperands = decodeB(STATES.T);
  const branchCompare = and(gate, branch, fetchOperands);
  const usePc = or(gate, auipc, jal, targetOperands);
  const useRs1 = invert(gate, or(gate, usePc, lui));
  const useRs2 = or(gate, regop, branchCompare);
  const i = or(gate, load, jalr, opimm);
  const u = or(gate, lui, auipc);
  const sbExec = and(gate, exec, branch);
  const memoryOp = or(gate, load, store);
  const jump = or(gate, jal, jalr);
  const xResult = or(gate, lui, auipc, regop, opimm);
  const xPc = and(gate, exec, invert(gate, or(gate, memoryOp, branch)));
  const fromLoad = and(gate, memory, load);
  const fromAlu = and(gate, exec, xResult);
  const fromLink = and(gate, exec, jump);
  const takeAlu = or(gate, fromLink, and(gate, target, tk));
  const compute = or(gate, regop, opimm);
  const cmpF3 = and(gate, invert(gate, f2), f1);
  const sub = or(gate, and(gate, regop, ir[30]), and(gate, compute, cmpF3), and(gate, branch, exec));
  const arith = and(gate, compute, ir[30]);
  const branchLess = mux(gate, f1, comparison[1], comparison[2]);
  const branchTaken = xor(gate, mux(gate, f2, comparison[0], branchLess), f0);
  const signals = {
    fetch: f, fetchOperands, targetOperands, inMemory: memory, branchTaken,
    usePc, useRs1, useRs2, store, i, u, j: jal, s: store, b: targetOperands, takeAlu,
    sub, arith, fromLoad, fromLink, fromAlu,
    aluFn: f3.map(bit => and(gate, compute, bit)),
    nextState: [or(gate, f, sbExec), and(gate, exec, or(gate, memoryOp, branch))],
    npcWrite: and(gate, phi1, decodeB(STATES.F)),
    operandsWrite: and(gate, phi1, or(gate, fetchOperands, targetOperands)),
    irWrite: and(gate, phi2, f),
    tkWrite: and(gate, phi2, sbExec),
    pcWrite: and(gate, phi2, or(gate, xPc, memory, target)),
    rdWrite: and(gate, phi2, or(gate, fromLoad, fromLink, fromAlu)),
    storeWrite: and(gate, phi2, memory, store),
  };
  for (const [name, wires] of Object.entries(signals)) hdl.pin(`control.${name}`, wires);
  return signals;
}

export function immediates(ir) {
  const sign = ir[31];
  return {
    i: [...ir.slice(20, 32), ...Array(20).fill(sign)],
    s: [...ir.slice(7, 12), ...ir.slice(25, 32), ...Array(20).fill(sign)],
    b: [0, ...ir.slice(8, 12), ...ir.slice(25, 31), ir[7], ...Array(20).fill(sign)],
    u: [...Array(12).fill(0), ...ir.slice(12)],
    j: [0, ...ir.slice(21, 31), ir[20], ...ir.slice(12, 20), ...Array(12).fill(sign)],
  };
}
