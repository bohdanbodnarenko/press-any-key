// Encoders, field and immediate decoders, disassembler. Run: node test/isa.test.mjs
import assert from 'node:assert/strict';
import {
  REG_NAMES, regNumber, opcode, rd, rs1, rs2, funct3, funct7,
  immI, immS, immB, immU, immJ, INSTRUCTIONS, encode, disasm,
} from '../src/isa.js';
import { assemble } from '../src/asm.js';

let checks = 0;
function eq(actual, expected, what) {
  checks++;
  if (actual !== expected) assert.equal(actual, expected, what);
}
function throws(f, pattern, what) {
  checks++;
  assert.throws(f, pattern, what);
}
const hex = (w) => '0x' + (w >>> 0).toString(16).padStart(8, '0');

// Seeded generator (xorshift32), so a failure can be repeated.
let seed = 0x2545f491;
function rnd() {
  seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
  return seed >>> 0;
}
const below = (n) => rnd() % n;

// ---- golden words, worked out by hand from the RV32I encoding tables ----
//
// R  funct7<<25 | rs2<<20 | rs1<<15 | funct3<<12 | rd<<7 | opcode
//    sub a0, a0, a1:  0x20<<25 = 40000000, 11<<20 = 00b00000, 10<<15 = 00050000, 10<<7 = 500, 33
//                     sum = 40b50533
// I  imm[11:0]<<20 | rs1<<15 | funct3<<12 | rd<<7 | opcode
//    addi t0, a0, -32: imm = fe0 -> fe000000, 10<<15 = 00050000, 5<<7 = 280, 13 -> fe050293
// S  imm[11:5]<<25 | rs2<<20 | rs1<<15 | funct3<<12 | imm[4:0]<<7 | opcode
//    sw a0, 36(a1):   36 = 0000001 00100 -> 1<<25 = 02000000, 10<<20 = 00a00000, 11<<15 = 00058000,
//                     2<<12 = 2000, 4<<7 = 200, 23 -> 02a5a223
// B  imm[12]<<31 | imm[10:5]<<25 | rs2<<20 | rs1<<15 | funct3<<12 | imm[4:1]<<8 | imm[11]<<7 | 63
//    beq zero, zero, -4: ...1111 1111 1100 -> bit12 = 80000000, 10:5 all ones = 7e000000,
//                     4:1 = 1110 = e00, bit11 = 80, 63 -> fe000ee3
// J  imm[20]<<31 | imm[10:1]<<21 | imm[11]<<20 | imm[19:12]<<12 | rd<<7 | 6f
//    jal ra, +8:      imm[10:1] = 4, 4<<21 = 00800000, 1<<7 = 80, 6f -> 008000ef
// The last column is the text at address 0x1000, so branch and jump targets are 0x1000 + offset.
const PC = 0x1000;
const GOLDEN = [
  ['add', { rd: 5, rs1: 6, rs2: 7 }, 0x007302b3, 'add t0, t1, t2'],
  ['add', { rd: 10, rs1: 10, rs2: 11 }, 0x00b50533, 'add a0, a0, a1'],
  ['sub', { rd: 5, rs1: 6, rs2: 7 }, 0x407302b3, 'sub t0, t1, t2'],
  ['sub', { rd: 10, rs1: 10, rs2: 11 }, 0x40b50533, 'sub a0, a0, a1'],
  ['sll', { rd: 5, rs1: 6, rs2: 7 }, 0x007312b3, 'sll t0, t1, t2'],
  ['sll', { rd: 31, rs1: 31, rs2: 31 }, 0x01ff9fb3, 'sll t6, t6, t6'],
  ['slt', { rd: 5, rs1: 6, rs2: 7 }, 0x007322b3, 'slt t0, t1, t2'],
  ['slt', { rd: 31, rs1: 31, rs2: 31 }, 0x01ffafb3, 'slt t6, t6, t6'],
  ['sltu', { rd: 5, rs1: 6, rs2: 7 }, 0x007332b3, 'sltu t0, t1, t2'],
  ['sltu', { rd: 31, rs1: 31, rs2: 31 }, 0x01ffbfb3, 'sltu t6, t6, t6'],
  ['xor', { rd: 5, rs1: 6, rs2: 7 }, 0x007342b3, 'xor t0, t1, t2'],
  ['xor', { rd: 31, rs1: 31, rs2: 31 }, 0x01ffcfb3, 'xor t6, t6, t6'],
  ['srl', { rd: 5, rs1: 6, rs2: 7 }, 0x007352b3, 'srl t0, t1, t2'],
  ['srl', { rd: 31, rs1: 31, rs2: 31 }, 0x01ffdfb3, 'srl t6, t6, t6'],
  ['sra', { rd: 5, rs1: 6, rs2: 7 }, 0x407352b3, 'sra t0, t1, t2'],
  ['sra', { rd: 31, rs1: 31, rs2: 31 }, 0x41ffdfb3, 'sra t6, t6, t6'],
  ['or', { rd: 5, rs1: 6, rs2: 7 }, 0x007362b3, 'or t0, t1, t2'],
  ['or', { rd: 31, rs1: 31, rs2: 31 }, 0x01ffefb3, 'or t6, t6, t6'],
  ['and', { rd: 5, rs1: 6, rs2: 7 }, 0x007372b3, 'and t0, t1, t2'],
  ['and', { rd: 31, rs1: 31, rs2: 31 }, 0x01ffffb3, 'and t6, t6, t6'],

  ['addi', { rd: 5, rs1: 10, imm: -32 }, 0xfe050293, 'addi t0, a0, -32'],
  ['addi', { rd: 0, rs1: 0, imm: 0 }, 0x00000013, 'addi zero, zero, 0'],
  ['slti', { rd: 1, rs1: 2, imm: -1 }, 0xfff12093, 'slti ra, sp, -1'],
  ['slti', { rd: 10, rs1: 11, imm: 2047 }, 0x7ff5a513, 'slti a0, a1, 2047'],
  ['sltiu', { rd: 1, rs1: 2, imm: -1 }, 0xfff13093, 'sltiu ra, sp, -1'],
  ['sltiu', { rd: 10, rs1: 11, imm: 2047 }, 0x7ff5b513, 'sltiu a0, a1, 2047'],
  ['xori', { rd: 1, rs1: 2, imm: -1 }, 0xfff14093, 'xori ra, sp, -1'],
  ['xori', { rd: 10, rs1: 11, imm: 2047 }, 0x7ff5c513, 'xori a0, a1, 2047'],
  ['ori', { rd: 1, rs1: 2, imm: -1 }, 0xfff16093, 'ori ra, sp, -1'],
  ['ori', { rd: 10, rs1: 11, imm: 2047 }, 0x7ff5e513, 'ori a0, a1, 2047'],
  ['andi', { rd: 1, rs1: 2, imm: -1 }, 0xfff17093, 'andi ra, sp, -1'],
  ['andi', { rd: 10, rs1: 11, imm: 2047 }, 0x7ff5f513, 'andi a0, a1, 2047'],
  ['slli', { rd: 1, rs1: 2, imm: 31 }, 0x01f11093, 'slli ra, sp, 31'],
  ['slli', { rd: 10, rs1: 11, imm: 1 }, 0x00159513, 'slli a0, a1, 1'],
  ['srli', { rd: 1, rs1: 2, imm: 31 }, 0x01f15093, 'srli ra, sp, 31'],
  ['srli', { rd: 10, rs1: 11, imm: 1 }, 0x0015d513, 'srli a0, a1, 1'],
  ['srai', { rd: 1, rs1: 2, imm: 31 }, 0x41f15093, 'srai ra, sp, 31'],
  ['srai', { rd: 10, rs1: 11, imm: 1 }, 0x4015d513, 'srai a0, a1, 1'],

  ['lb', { rd: 1, rs1: 2, imm: -1 }, 0xfff10083, 'lb ra, -1(sp)'],
  ['lb', { rd: 10, rs1: 11, imm: 4 }, 0x00458503, 'lb a0, 4(a1)'],
  ['lh', { rd: 1, rs1: 2, imm: -1 }, 0xfff11083, 'lh ra, -1(sp)'],
  ['lh', { rd: 10, rs1: 11, imm: 4 }, 0x00459503, 'lh a0, 4(a1)'],
  ['lw', { rd: 1, rs1: 2, imm: -1 }, 0xfff12083, 'lw ra, -1(sp)'],
  ['lw', { rd: 10, rs1: 11, imm: 4 }, 0x0045a503, 'lw a0, 4(a1)'],
  ['lbu', { rd: 1, rs1: 2, imm: -1 }, 0xfff14083, 'lbu ra, -1(sp)'],
  ['lbu', { rd: 10, rs1: 11, imm: 4 }, 0x0045c503, 'lbu a0, 4(a1)'],
  ['lhu', { rd: 1, rs1: 2, imm: -1 }, 0xfff15083, 'lhu ra, -1(sp)'],
  ['lhu', { rd: 10, rs1: 11, imm: 4 }, 0x0045d503, 'lhu a0, 4(a1)'],
  ['sb', { rs2: 1, rs1: 2, imm: -1 }, 0xfe110fa3, 'sb ra, -1(sp)'],
  ['sb', { rs2: 10, rs1: 11, imm: 36 }, 0x02a58223, 'sb a0, 36(a1)'],
  ['sh', { rs2: 1, rs1: 2, imm: -1 }, 0xfe111fa3, 'sh ra, -1(sp)'],
  ['sh', { rs2: 10, rs1: 11, imm: 36 }, 0x02a59223, 'sh a0, 36(a1)'],
  ['sw', { rs2: 1, rs1: 2, imm: -1 }, 0xfe112fa3, 'sw ra, -1(sp)'],
  ['sw', { rs2: 10, rs1: 11, imm: 36 }, 0x02a5a223, 'sw a0, 36(a1)'],

  ['beq', { rs1: 1, rs2: 2, imm: 8 }, 0x00208463, 'beq ra, sp, 0x1008'],
  ['beq', { rs1: 10, rs2: 11, imm: -4 }, 0xfeb50ee3, 'beq a0, a1, 0xffc'],
  ['bne', { rs1: 1, rs2: 2, imm: 8 }, 0x00209463, 'bne ra, sp, 0x1008'],
  ['bne', { rs1: 10, rs2: 11, imm: -4 }, 0xfeb51ee3, 'bne a0, a1, 0xffc'],
  ['blt', { rs1: 1, rs2: 2, imm: 8 }, 0x0020c463, 'blt ra, sp, 0x1008'],
  ['blt', { rs1: 10, rs2: 11, imm: -4 }, 0xfeb54ee3, 'blt a0, a1, 0xffc'],
  ['bge', { rs1: 1, rs2: 2, imm: 8 }, 0x0020d463, 'bge ra, sp, 0x1008'],
  ['bge', { rs1: 10, rs2: 11, imm: -4 }, 0xfeb55ee3, 'bge a0, a1, 0xffc'],
  ['bltu', { rs1: 1, rs2: 2, imm: 8 }, 0x0020e463, 'bltu ra, sp, 0x1008'],
  ['bltu', { rs1: 10, rs2: 11, imm: -4 }, 0xfeb56ee3, 'bltu a0, a1, 0xffc'],
  ['bgeu', { rs1: 1, rs2: 2, imm: 8 }, 0x0020f463, 'bgeu ra, sp, 0x1008'],
  ['bgeu', { rs1: 10, rs2: 11, imm: -4 }, 0xfeb57ee3, 'bgeu a0, a1, 0xffc'],
  // the scattered bits of the B layout one at a time: bit 11, bit 12, and the largest offset
  ['beq', { rs1: 0, rs2: 0, imm: 2048 }, 0x000000e3, 'beq zero, zero, 0x1800'],
  ['beq', { rs1: 0, rs2: 0, imm: -4096 }, 0x80000063, 'beq zero, zero, 0x0'],
  ['beq', { rs1: 0, rs2: 0, imm: 4094 }, 0x7e000fe3, 'beq zero, zero, 0x1ffe'],

  ['lui', { rd: 5, imm: 0x12345 }, 0x123452b7, 'lui t0, 0x12345'],
  ['lui', { rd: 10, imm: 0xfffff }, 0xfffff537, 'lui a0, 0xfffff'],
  ['auipc', { rd: 5, imm: 0x12345 }, 0x12345297, 'auipc t0, 0x12345'],
  ['auipc', { rd: 10, imm: 0 }, 0x00000517, 'auipc a0, 0x0'],
  ['jal', { rd: 1, imm: 8 }, 0x008000ef, 'jal ra, 0x1008'],
  ['jal', { rd: 0, imm: -4 }, 0xffdff06f, 'jal zero, 0xffc'],
  // bit 11, bit 12 and bit 20 of the J layout
  ['jal', { rd: 0, imm: 2048 }, 0x0010006f, 'jal zero, 0x1800'],
  ['jal', { rd: 0, imm: 4096 }, 0x0000106f, 'jal zero, 0x2000'],
  ['jal', { rd: 0, imm: -1048576 }, 0x8000006f, 'jal zero, 0xfff01000'],
  ['jalr', { rd: 0, rs1: 1, imm: 0 }, 0x00008067, 'jalr zero, 0(ra)'],
  ['jalr', { rd: 1, rs1: 5, imm: -4 }, 0xffc280e7, 'jalr ra, -4(t0)'],

  ['fence', { pred: 15, succ: 15 }, 0x0ff0000f, 'fence iorw, iorw'],
  ['fence', { pred: 3, succ: 1 }, 0x0310000f, 'fence rw, w'],
  // ecall and ebreak have exactly one encoding each
  ['ecall', {}, 0x00000073, 'ecall'],
  ['ebreak', {}, 0x00100073, 'ebreak'],
];

function assembleOne(text, base) {
  const { bytes } = assemble(text, { base });
  assert.equal(bytes.length, 4, `'${text}' is ${bytes.length} bytes`);
  return new DataView(bytes.buffer).getUint32(0, true);
}

const seen = new Map();
for (const [name, args, word, text] of GOLDEN) {
  eq(hex(encode(name, args)), hex(word), `encode ${text}`);
  eq(disasm(word, PC), text, `disasm ${hex(word)}`);
  eq(hex(assembleOne(text, PC)), hex(word), `assemble ${text}`);
  seen.set(name, (seen.get(name) || 0) + 1);
}
eq(Object.keys(INSTRUCTIONS).length, 40, 'RV32I has 40 instructions');
for (const name of Object.keys(INSTRUCTIONS)) {
  const wanted = name === 'ecall' || name === 'ebreak' ? 1 : 2;
  checks++;
  assert.ok(seen.get(name) >= wanted, `${name} has ${seen.get(name)} golden words`);
}
const goldenCount = GOLDEN.length;

// ---- fields and immediates ----

// 0xfeb57ee3 = 1111111 01011 01010 111 11101 1100011
eq(opcode(0xfeb57ee3), 0x63); eq(rd(0xfeb57ee3), 29); eq(funct3(0xfeb57ee3), 7);
eq(rs1(0xfeb57ee3), 10); eq(rs2(0xfeb57ee3), 11); eq(funct7(0xfeb57ee3), 127);
eq(immI(0xfe050293), -32); eq(immS(0x02a5a223), 36); eq(immS(0xfe110fa3), -1);
eq(immB(0xfe000ee3), -4); eq(immU(0xfffff537), -4096); eq(immJ(0xffdff06f), -4);

for (let v = -2048; v <= 2047; v++) {
  eq(immI(encode('addi', { rd: 31, rs1: 31, imm: v })), v, `I ${v}`);
  eq(immS(encode('sw', { rs1: 31, rs2: 31, imm: v })), v, `S ${v}`);
  eq(immB(encode('bgeu', { rs1: 31, rs2: 31, imm: 2 * v })), 2 * v, `B ${2 * v}`);
}
for (let v = -1048576; v <= 1048574; v += 2) eq(immJ(encode('jal', { rd: 31, imm: v })), v, `J ${v}`);
for (let v = 0; v <= 0xfffff; v += 7) eq(immU(encode('lui', { rd: 31, imm: v })), (v << 12) | 0, `U ${v}`);

// ---- register names ----

REG_NAMES.forEach((name, i) => { eq(regNumber(name), i); eq(regNumber('x' + i), i); });
eq(regNumber('fp'), 8);
for (const bad of ['x32', 'x01', 'a8', 's12', 't7', '', 'toString']) eq(regNumber(bad), -1, bad);

// ---- range errors ----

throws(() => encode('addi', { rd: 1, rs1: 1, imm: 2048 }), /out of range/);
throws(() => encode('addi', { rd: 1, rs1: 1, imm: -2049 }), /out of range/);
throws(() => encode('addi', { rd: 1, rs1: 1, imm: 0.5 }), /out of range/);
throws(() => encode('addi', { rd: 1, rs1: 1 }), /out of range/);
throws(() => encode('addi', { rd: 32, rs1: 1, imm: 0 }), /register/);
throws(() => encode('add', { rd: 1, rs1: 1 }), /register/);
throws(() => encode('sw', { rs1: 1, rs2: 1, imm: 2048 }), /out of range/);
throws(() => encode('slli', { rd: 1, rs1: 1, imm: 32 }), /out of range/);
throws(() => encode('srai', { rd: 1, rs1: 1, imm: -1 }), /out of range/);
throws(() => encode('beq', { rs1: 1, rs2: 1, imm: 4096 }), /out of range/);
throws(() => encode('beq', { rs1: 1, rs2: 1, imm: -4098 }), /out of range/);
throws(() => encode('beq', { rs1: 1, rs2: 1, imm: 3 }), /odd/);
throws(() => encode('jal', { rd: 1, imm: 1048576 }), /out of range/);
throws(() => encode('jal', { rd: 1, imm: -1048578 }), /out of range/);
throws(() => encode('lui', { rd: 1, imm: 0x100000 }), /out of range/);
throws(() => encode('lui', { rd: 1, imm: -0x80001 }), /out of range/);
throws(() => encode('fence', { pred: 16 }), /out of range/);
throws(() => encode('mul', {}), /unknown instruction/);
throws(() => encode('constructor', {}), /unknown instruction/);

// ---- words that are not RV32I must not get a mnemonic ----

for (const w of [
  0x00000000, 0xffffffff,
  0x027302b3, // mul: OP with funct7 = 1
  0x407342b3, // OP, funct7 = 0x20, funct3 = 4
  0x40731293, // slli with bit 30 set
  0x02031293, // slli with shift amount bit 5 set
  0x0000a067, // jalr with funct3 = 2
  0x0020a463, 0x0020b463, // branches with funct3 = 2, 3
  0x0000b003, 0x0000e003, 0x0000f003, // loads with funct3 = 3, 6, 7
  0x0000b023, 0x0000c023, // stores with funct3 = 3, 4
  0x0000100f, // fence.i
  0x8330000f, // fence.tso
  0x0ff0008f, 0x0ff0800f, // fence with rd, rs1 set
  0x00200073, 0x00000873, 0x30200073, 0xc0002573, // other SYSTEM words
]) eq(disasm(w, PC), `.word ${hex(w)}`, `disasm ${hex(w)}`);
eq(disasm(0x407302b3 | 0), 'sub t0, t1, t2');
eq(disasm(0xfe050293 | 0), 'addi t0, a0, -32', 'words may be passed as signed numbers');
eq(disasm(0xffdff06f), 'jal zero, 0xfffffffc', 'targets wrap below zero');

// ---- round trips ----

function randomArgs(fmt) {
  const args = { rd: below(32), rs1: below(32), rs2: below(32) };
  if (fmt === 'I' || fmt === 'L' || fmt === 'S' || fmt === 'K') args.imm = below(4096) - 2048;
  else if (fmt === 'H') args.imm = below(32);
  else if (fmt === 'B') args.imm = 2 * (below(4096) - 2048);
  else if (fmt === 'J') args.imm = 2 * (below(0x100000) - 0x80000);
  else if (fmt === 'U') args.imm = below(0x100000);
  else if (fmt === 'F') { args.pred = below(16); args.succ = below(16); }
  return args;
}

// Valid instructions: encode -> disasm -> assemble -> disasm -> assemble, in one long program,
// so every instruction sits at its own address.
const names = Object.keys(INSTRUCTIONS);
const VALID = 8000;
const words = [];
const texts = [];
for (let i = 0; i < VALID; i++) {
  const name = names[i % names.length];
  const w = encode(name, randomArgs(INSTRUCTIONS[name].fmt));
  words.push(w);
  texts.push(disasm(w, 4 * i));
  eq(texts[i].split(' ')[0], name, hex(w));
}
const first = assemble(texts.join('\n'));
const second = assemble(first.lines.map((l) => disasm(l.word, l.addr)).join('\n'));
for (let i = 0; i < VALID; i++) {
  eq(hex(first.lines[i].word), hex(words[i]), texts[i]);
  eq(hex(second.lines[i].word), hex(words[i]), texts[i]);
}

// Any word at all, half of them pushed towards the valid opcodes, at any address.
const OPCODES = [0x37, 0x17, 0x6f, 0x67, 0x63, 0x03, 0x23, 0x13, 0x33, 0x0f, 0x73];
const ANY = 60000;
let named = 0;
for (let i = 0; i < ANY; i++) {
  let w = rnd();
  if (i & 1) w = ((w & ~0x7f) | OPCODES[below(OPCODES.length)]) >>> 0;
  if ((i & 7) === 1) w = (w & 0x41ffffff) >>> 0;
  const pc = (rnd() & ~3) >>> 0;
  const text = disasm(w, pc);
  if (text[0] !== '.') named++;
  eq(hex(assembleOne(text, pc)), hex(w), `${text} at ${hex(pc)}`);
}

console.log(`isa: ok, ${checks} checks (${goldenCount} golden words, ${VALID} valid and ${ANY} arbitrary words round-tripped, ${named} of those named)`);
