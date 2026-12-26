// Lantern's decoder (SPEC.md 2.5). The gate builder can use the same opcode rows.
// These are hardware classes, including reserved encodings within a recognized class.
import {
  OP_LUI, OP_AUIPC, OP_JAL, OP_JALR, OP_BRANCH, OP_LOAD, OP_STORE, OP_IMM, OP_OP,
  immI, immS, immB, immU, immJ, opcode, funct3, rd, rs1, rs2,
} from './isa.js';

const NOP = Object.freeze({ kind: 'NOP', immediate: null, a: 'rs1', b: 'imm', write: null, cycles: 2 });
const TABLE = Array(128).fill(NOP);

function row(op, kind, immediate, a, b, write, cycles = 2) {
  TABLE[op] = Object.freeze({ op, kind, immediate, a, b, write, cycles });
}

row(OP_LUI,    'LUI',    immU, 'zero', 'imm', 'alu');
row(OP_AUIPC,  'AUIPC',  immU, 'pc',   'imm', 'alu');
row(OP_JAL,    'JAL',    immJ, 'pc',   'imm', 'npc');
row(OP_JALR,   'JALR',   immI, 'rs1',  'imm', 'npc');
row(OP_BRANCH, 'BRANCH', immB, 'rs1',  'rs2', null, 3);
row(OP_LOAD,   'LOAD',   immI, 'rs1',  'imm', 'load', 3);
row(OP_STORE,  'STORE',  immS, 'rs1',  'imm', null, 3);
row(OP_IMM,    'OPIMM',  immI, 'rs1',  'imm', 'alu');
row(OP_OP,     'OP',     null, 'rs1',  'rs2', 'alu');

export const DECODE_TABLE = Object.freeze(TABLE);

const CONTROLS = [];
for (const def of DECODE_TABLE) {
  const { kind } = def;
  const isOp = kind === 'OP' || kind === 'OPIMM';
  const isBranch = kind === 'BRANCH';
  const isMemory = kind === 'LOAD' || kind === 'STORE';
  for (let bits = 0; bits < 16; bits++) {
    const f3 = bits & 7;
    const b30 = Boolean(bits & 8);
    CONTROLS.push(Object.freeze({
      ...def, f3, b30,
      aluF3: isOp ? f3 : 0,
      sub: isBranch || (kind === 'OP' && b30) || (isOp && (f3 === 2 || f3 === 3)),
      arith: isOp && b30,
      branchTest: isBranch ? ['eq', 'lt', 'ltu'][(f3 & 4) ? 1 + ((f3 >> 1) & 1) : 0] : null,
      branchInvert: isBranch && Boolean(f3 & 1),
      width: isMemory ? [1, 2, 4, 4][f3 & 3] : 0,
      unsignedLoad: kind === 'LOAD' && Boolean(f3 & 4),
    }));
  }
}

// Includes the instruction class and the controls that depend on funct3 and bit 30.
export function decodeControls(word) {
  return CONTROLS[(opcode(word) << 4) | (((word >>> 30) & 1) << 3) | funct3(word)];
}

export function decode(word) {
  const controls = decodeControls(word);
  return {
    ...controls, rd: rd(word), rs1: rs1(word), rs2: rs2(word),
    imm: controls.immediate ? controls.immediate(word) : 0,
  };
}
