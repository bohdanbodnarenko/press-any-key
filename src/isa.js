// RV32I words: field extractors, immediate decoders, encoders and a disassembler.
// The tables here describe the standard instruction set. What Lantern does with a word that is not
// in them is defined by SPEC.md 2.5 and lives in decode.js.

// ---- registers ----

export const REG_NAMES = [
  'zero', 'ra', 'sp', 'gp', 'tp', 't0', 't1', 't2',
  's0', 's1', 'a0', 'a1', 'a2', 'a3', 'a4', 'a5',
  'a6', 'a7', 's2', 's3', 's4', 's5', 's6', 's7',
  's8', 's9', 's10', 's11', 't3', 't4', 't5', 't6',
];

const REG_NUMBERS = new Map([['fp', 8]]);
REG_NAMES.forEach((name, i) => {
  REG_NUMBERS.set(name, i);
  REG_NUMBERS.set('x' + i, i);
});

// 'a0' or 'x10' -> 10; -1 when the name is not a register.
export function regNumber(name) {
  const n = typeof name === 'string' ? REG_NUMBERS.get(name.toLowerCase()) : undefined;
  return n === undefined ? -1 : n;
}

// ---- fields ----

export function opcode(w) { return w & 0x7f; }
export function rd(w) { return (w >>> 7) & 31; }
export function funct3(w) { return (w >>> 12) & 7; }
export function rs1(w) { return (w >>> 15) & 31; }
export function rs2(w) { return (w >>> 20) & 31; }
export function funct7(w) { return w >>> 25; }

// ---- immediates (all return signed 32-bit values) ----

export function immI(w) { return w >> 20; }
export function immS(w) { return ((w >> 25) << 5) | ((w >>> 7) & 31); }
export function immB(w) {
  return ((w >> 31) << 12) | (((w >>> 7) & 1) << 11) | (((w >>> 25) & 63) << 5) | (((w >>> 8) & 15) << 1);
}
export function immU(w) { return w & 0xfffff000; }
export function immJ(w) {
  return ((w >> 31) << 20) | (((w >>> 12) & 255) << 12) | (((w >>> 20) & 1) << 11) | (((w >>> 21) & 1023) << 1);
}

// ---- the instruction table ----

export const OP_LUI = 0x37;
export const OP_AUIPC = 0x17;
export const OP_JAL = 0x6f;
export const OP_JALR = 0x67;
export const OP_BRANCH = 0x63;
export const OP_LOAD = 0x03;
export const OP_STORE = 0x23;
export const OP_IMM = 0x13;
export const OP_OP = 0x33;
export const OP_FENCE = 0x0f;
export const OP_SYSTEM = 0x73;

// Formats: R, I (register, immediate), H (shift by constant), L (load), S (store), B (branch),
// U (upper immediate), J (jal), K (jalr), F (fence), N (no operands).
function ins(fmt, op, f3, f7) { return { fmt, op, f3, f7 }; }

export const INSTRUCTIONS = {
  lui: ins('U', OP_LUI, 0, 0),
  auipc: ins('U', OP_AUIPC, 0, 0),
  jal: ins('J', OP_JAL, 0, 0),
  jalr: ins('K', OP_JALR, 0, 0),
  beq: ins('B', OP_BRANCH, 0, 0),
  bne: ins('B', OP_BRANCH, 1, 0),
  blt: ins('B', OP_BRANCH, 4, 0),
  bge: ins('B', OP_BRANCH, 5, 0),
  bltu: ins('B', OP_BRANCH, 6, 0),
  bgeu: ins('B', OP_BRANCH, 7, 0),
  lb: ins('L', OP_LOAD, 0, 0),
  lh: ins('L', OP_LOAD, 1, 0),
  lw: ins('L', OP_LOAD, 2, 0),
  lbu: ins('L', OP_LOAD, 4, 0),
  lhu: ins('L', OP_LOAD, 5, 0),
  sb: ins('S', OP_STORE, 0, 0),
  sh: ins('S', OP_STORE, 1, 0),
  sw: ins('S', OP_STORE, 2, 0),
  addi: ins('I', OP_IMM, 0, 0),
  slti: ins('I', OP_IMM, 2, 0),
  sltiu: ins('I', OP_IMM, 3, 0),
  xori: ins('I', OP_IMM, 4, 0),
  ori: ins('I', OP_IMM, 6, 0),
  andi: ins('I', OP_IMM, 7, 0),
  slli: ins('H', OP_IMM, 1, 0),
  srli: ins('H', OP_IMM, 5, 0),
  srai: ins('H', OP_IMM, 5, 0x20),
  add: ins('R', OP_OP, 0, 0),
  sub: ins('R', OP_OP, 0, 0x20),
  sll: ins('R', OP_OP, 1, 0),
  slt: ins('R', OP_OP, 2, 0),
  sltu: ins('R', OP_OP, 3, 0),
  xor: ins('R', OP_OP, 4, 0),
  srl: ins('R', OP_OP, 5, 0),
  sra: ins('R', OP_OP, 5, 0x20),
  or: ins('R', OP_OP, 6, 0),
  and: ins('R', OP_OP, 7, 0),
  fence: ins('F', OP_FENCE, 0, 0),
  ecall: ins('N', OP_SYSTEM, 0, 0),
  ebreak: ins('N', OP_SYSTEM, 0, 0),
};

const ECALL_WORD = 0x00000073;
const EBREAK_WORD = 0x00100073;

// ---- encoders ----

function checkReg(r) {
  if (!Number.isInteger(r) || r < 0 || r > 31) throw new Error('bad register number ' + r);
  return r;
}

function checkRange(v, min, max, what) {
  if (!Number.isInteger(v) || v < min || v > max) {
    throw new Error(what + ' ' + v + ' is out of range (' + min + '..' + max + ')');
  }
  return v;
}

function checkOffset(v, limit, what) {
  checkRange(v, -limit, limit - 2, what);
  if (v & 1) throw new Error(what + ' ' + v + ' is odd');
  return v;
}

export function encodeR(op, f3, f7, d, s1, s2) {
  return ((f7 << 25) | (checkReg(s2) << 20) | (checkReg(s1) << 15) | (f3 << 12) | (checkReg(d) << 7) | op) >>> 0;
}

export function encodeI(op, f3, d, s1, imm) {
  checkRange(imm, -2048, 2047, 'immediate');
  return ((imm << 20) | (checkReg(s1) << 15) | (f3 << 12) | (checkReg(d) << 7) | op) >>> 0;
}

export function encodeS(op, f3, s1, s2, imm) {
  checkRange(imm, -2048, 2047, 'immediate');
  return ((((imm >> 5) & 0x7f) << 25) | (checkReg(s2) << 20) | (checkReg(s1) << 15) | (f3 << 12)
    | ((imm & 31) << 7) | op) >>> 0;
}

// `offset` is in bytes, relative to the branch.
export function encodeB(op, f3, s1, s2, offset) {
  checkOffset(offset, 4096, 'branch offset');
  return ((((offset >> 12) & 1) << 31) | (((offset >> 5) & 63) << 25) | (checkReg(s2) << 20)
    | (checkReg(s1) << 15) | (f3 << 12) | (((offset >> 1) & 15) << 8) | (((offset >> 11) & 1) << 7) | op) >>> 0;
}

// `imm20` is the 20-bit field itself (bits 31:12), in signed or unsigned notation.
export function encodeU(op, d, imm20) {
  checkRange(imm20, -0x80000, 0xfffff, 'upper immediate');
  return ((imm20 << 12) | (checkReg(d) << 7) | op) >>> 0;
}

export function encodeJ(op, d, offset) {
  checkOffset(offset, 1048576, 'jump offset');
  return ((((offset >> 20) & 1) << 31) | (((offset >> 1) & 1023) << 21) | (((offset >> 11) & 1) << 20)
    | (((offset >> 12) & 255) << 12) | (checkReg(d) << 7) | op) >>> 0;
}

// One instruction by name, e.g. encode('addi', { rd: 5, rs1: 10, imm: -32 }) -> 0xfe050293.
// imm is the immediate, the shift amount, the 20-bit field of lui/auipc, or the byte offset of a
// branch or jal. fence takes pred and succ (4-bit masks, i=8 o=4 r=2 w=1). Out of range throws.
export function encode(name, args = {}) {
  const def = Object.hasOwn(INSTRUCTIONS, name) ? INSTRUCTIONS[name] : null;
  if (!def) throw new Error("unknown instruction '" + name + "'");
  const { op, f3, f7 } = def;
  switch (def.fmt) {
    case 'R': return encodeR(op, f3, f7, args.rd, args.rs1, args.rs2);
    case 'H': return encodeR(op, f3, f7, args.rd, args.rs1, checkRange(args.imm, 0, 31, 'shift amount'));
    case 'I':
    case 'L':
    case 'K': return encodeI(op, f3, args.rd, args.rs1, args.imm);
    case 'S': return encodeS(op, f3, args.rs1, args.rs2, args.imm);
    case 'B': return encodeB(op, f3, args.rs1, args.rs2, args.imm);
    case 'U': return encodeU(op, args.rd, args.imm);
    case 'J': return encodeJ(op, args.rd, args.imm);
    case 'F': {
      const pred = args.pred === undefined ? 15 : checkRange(args.pred, 0, 15, 'fence set');
      const succ = args.succ === undefined ? 15 : checkRange(args.succ, 0, 15, 'fence set');
      return (pred << 24) | (succ << 20) | op;
    }
    default: return name === 'ecall' ? ECALL_WORD : EBREAK_WORD;
  }
}

// ---- disassembler ----

const LOOKUP = new Map(); // op | f3 << 7 | f7 << 10 -> [name, format]; f7 only where the format fixes it
for (const name of Object.keys(INSTRUCTIONS)) {
  const { fmt, op, f3, f7 } = INSTRUCTIONS[name];
  if (fmt !== 'N') LOOKUP.set(op | (f3 << 7) | (f7 << 10), [name, fmt]);
}

function hex(v) { return '0x' + (v >>> 0).toString(16); }

function fenceSet(bits) {
  if (bits === 0) return '0';
  return (bits & 8 ? 'i' : '') + (bits & 4 ? 'o' : '') + (bits & 2 ? 'r' : '') + (bits & 1 ? 'w' : '');
}

// Text of one word. `pc` is its address: branch and jump targets are printed as absolute addresses,
// which is also how the assembler reads them. Only exact RV32I encodings get a mnemonic; every other
// word prints as `.word 0x........`, so assembling the text always gives the same word back.
export function disasm(word, pc = 0) {
  const w = word | 0;
  const op = opcode(w);
  const unknown = '.word 0x' + (w >>> 0).toString(16).padStart(8, '0');
  if (w === ECALL_WORD) return 'ecall';
  if (w === EBREAK_WORD) return 'ebreak';

  const hasF3 = op !== OP_LUI && op !== OP_AUIPC && op !== OP_JAL;
  const f3 = hasF3 ? funct3(w) : 0;
  const hasF7 = op === OP_OP || (op === OP_IMM && (f3 === 1 || f3 === 5));
  const found = LOOKUP.get(op | (f3 << 7) | ((hasF7 ? funct7(w) : 0) << 10));
  if (!found) return unknown;

  const [name, fmt] = found;
  const d = REG_NAMES[rd(w)];
  const a = REG_NAMES[rs1(w)];
  const b = REG_NAMES[rs2(w)];
  switch (fmt) {
    case 'R': return `${name} ${d}, ${a}, ${b}`;
    case 'H': return `${name} ${d}, ${a}, ${rs2(w)}`;
    case 'I': return `${name} ${d}, ${a}, ${immI(w)}`;
    case 'L':
    case 'K': return `${name} ${d}, ${immI(w)}(${a})`;
    case 'S': return `${name} ${b}, ${immS(w)}(${a})`;
    case 'B': return `${name} ${a}, ${b}, ${hex(pc + immB(w))}`;
    case 'U': return `${name} ${d}, ${hex(w >>> 12)}`;
    case 'J': return `${name} ${d}, ${hex(pc + immJ(w))}`;
    default: // fence: only the plain form, with rd, rs1 and the mode field all zero
      if (w >>> 28 !== 0 || rd(w) !== 0 || rs1(w) !== 0) return unknown;
      return `fence ${fenceSet((w >>> 24) & 15)}, ${fenceSet((w >>> 20) & 15)}`;
  }
}
