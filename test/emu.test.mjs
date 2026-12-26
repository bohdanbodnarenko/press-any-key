// The instruction-level emulator against (1) directed cases with expected values computed apart from
// it, and (2) a literal, slow model of the micro-sequence. Run: node test/emu.test.mjs [trials]
import assert from 'node:assert/strict';
import { Emu } from '../src/emu.js';
import { encode } from '../src/isa.js';
import { assemble } from '../src/asm.js';

const TRIALS = Number(process.argv[2] || 2000000);
let checks = 0;
function eq(actual, expected, what) {
  checks++;
  if (actual !== expected) assert.equal(actual, expected, what);
}
const hex = (w) => '0x' + (w >>> 0).toString(16).padStart(8, '0');

let seed = 0x1badf00d;
function rnd() {
  seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
  return seed >>> 0;
}
const below = (n) => rnd() % n;

const MIN = -0x80000000;
const MAX = 0x7fffffff;
const RAM = 0x10000;
const VRAM = 0x20000;
const IO = 0x30000;

// ================================================================================================
// 1. Directed tests
// ================================================================================================

const mem = new Uint8Array(0x20000);
const view = new DataView(mem.buffer);
const emu = new Emu(mem);

// Clears the processor and the screen, not the memory, without relying on reset().
function clean({ pc = 0, cyc = 0, kbd = 0 } = {}) {
  emu.pc = pc;
  emu.cyc = cyc;
  emu.kbd = kbd;
  emu.x.fill(0);
  emu.vram.fill(0);
}

// Runs one word from a clean machine. `regs` maps register number to value.
function exec(word, regs = {}, { pc = 0x100, cyc = 0, kbd = 0 } = {}) {
  clean({ pc, cyc, kbd });
  for (const r of Object.keys(regs)) emu.x[r] = regs[r];
  view.setUint32(pc & 0x1fffc, word, true);
  return emu.step();
}

// ---- register-register and register-immediate, over edge values; expectations use BigInt ----

const S = (v) => BigInt.asIntN(32, BigInt(v));
const U = (v) => BigInt.asUintN(32, BigInt(v));
const wrap = (v) => Number(BigInt.asIntN(32, v));
const MEANING = {
  add: (a, b) => wrap(S(a) + S(b)),
  sub: (a, b) => wrap(S(a) - S(b)),
  sll: (a, b) => wrap(U(a) << (U(b) % 32n)),
  slt: (a, b) => (S(a) < S(b) ? 1 : 0),
  sltu: (a, b) => (U(a) < U(b) ? 1 : 0),
  xor: (a, b) => wrap(U(a) ^ U(b)),
  srl: (a, b) => wrap(U(a) >> (U(b) % 32n)),
  sra: (a, b) => wrap(S(a) >> (U(b) % 32n)),
  or: (a, b) => wrap(U(a) | U(b)),
  and: (a, b) => wrap(U(a) & U(b)),
};
const EDGES = [0, 1, -1, MIN, MAX, 2, 31, 32, 33, 0x12345678, -0x12345678, MIN + 1, 0x55555555, 2047, -2048];

for (const name of Object.keys(MEANING)) {
  for (const a of EDGES) {
    for (const b of EDGES) {
      eq(exec(encode(name, { rd: 7, rs1: 5, rs2: 6 }), { 5: a, 6: b }), 2, `${name} cycles`);
      eq(emu.x[7], MEANING[name](a, b), `${name} ${a}, ${b}`);
      eq(emu.pc, 0x104);
      eq(emu.cyc, 2);
    }
  }
}
for (const name of ['add', 'slt', 'sltu', 'xor', 'or', 'and']) {
  const immName = name === 'sltu' ? 'sltiu' : name + 'i';
  for (const a of EDGES) {
    for (const imm of [0, 1, -1, 2047, -2048, -32]) {
      eq(exec(encode(immName, { rd: 7, rs1: 5, imm }), { 5: a }), 2);
      eq(emu.x[7], MEANING[name](a, imm), `${immName} ${a}, ${imm}`);
    }
  }
}
for (const name of ['sll', 'srl', 'sra']) {
  const immName = name.slice(0, 2) + (name === 'sll' ? 'li' : name === 'srl' ? 'li' : 'ai');
  for (const a of EDGES) {
    for (const imm of [0, 1, 15, 31]) {
      eq(exec(encode(immName, { rd: 7, rs1: 5, imm }), { 5: a }), 2);
      eq(emu.x[7], MEANING[name](a, imm), `${immName} ${a}, ${imm}`);
    }
  }
}
// The same, with expectations written out by hand.
const BY_HAND = [
  ['add', MAX, 1, MIN], ['sub', MIN, 1, MAX], ['sub', 0, 1, -1], ['sll', 1, 31, MIN], ['sll', 3, 32, 3],
  ['slt', MIN, MAX, 1], ['slt', MAX, MIN, 0], ['sltu', MIN, MAX, 0], ['sltu', 0, -1, 1], ['sltu', -1, 0, 0],
  ['xor', -1, 0x0f0f0f0f, 0xf0f0f0f0 | 0], ['srl', MIN, 31, 1], ['srl', -1, 1, MAX], ['srl', -1, 0, -1],
  ['sra', MIN, 31, -1], ['sra', MIN, 1, -0x40000000], ['sra', MAX, 31, 0], ['or', MIN, MAX, -1], ['and', -1, MIN, MIN],
];
for (const [name, a, b, r] of BY_HAND) {
  exec(encode(name, { rd: 7, rs1: 5, rs2: 6 }), { 5: a, 6: b });
  eq(emu.x[7], r, `${name} ${a}, ${b}`);
}

// ---- lui, auipc, jumps, x0 ----

exec(encode('lui', { rd: 3, imm: 0xfffff })); eq(emu.x[3], -4096); eq(emu.pc, 0x104);
exec(encode('lui', { rd: 3, imm: 0x80000 })); eq(emu.x[3], MIN);
exec(encode('auipc', { rd: 3, imm: 1 })); eq(emu.x[3], 0x1100);
exec(encode('auipc', { rd: 3, imm: 0xfffff })); eq(emu.x[3], 0x100 - 0x1000);
eq(exec(encode('jal', { rd: 1, imm: 0x200 })), 2); eq(emu.x[1], 0x104); eq(emu.pc, 0x300);
exec(encode('jal', { rd: 1, imm: -0x104 })); eq(emu.pc, 0xfffffffc, 'pc wraps below zero, unsigned');
exec(encode('jal', { rd: 0, imm: 1048572 })); eq(emu.pc, 0x100 + 1048572); eq(emu.x[0], 0);
exec(encode('jal', { rd: 1, imm: -1048576 })); eq(emu.pc, (0x100 - 1048576) >>> 0);
exec(encode('jal', { rd: 1, imm: 0x202 })); eq(emu.pc, 0x300, 'jal target loses bit 1');
eq(exec(encode('jalr', { rd: 1, rs1: 5, imm: 8 }), { 5: 0x200 }), 2); eq(emu.pc, 0x208); eq(emu.x[1], 0x104);
exec(encode('jalr', { rd: 5, rs1: 5, imm: -4 }), { 5: 0x200 }); eq(emu.pc, 0x1fc, 'rd = rs1'); eq(emu.x[5], 0x104);
exec(encode('jalr', { rd: 1, rs1: 5, imm: 0 }), { 5: 0x203 }); eq(emu.pc, 0x200, 'jalr target loses bits 1:0');
exec(encode('jalr', { rd: 1, rs1: 5, imm: 1 }), { 5: 0x203 }); eq(emu.pc, 0x204, 'rounding comes after the sum');
exec(encode('jalr', { rd: 0, rs1: 0, imm: -1 })); eq(emu.pc, 0xfffffffc);
for (const w of [
  encode('addi', { rd: 0, rs1: 5, imm: 1 }), encode('lui', { rd: 0, imm: 5 }), encode('add', { rd: 0, rs1: 5, rs2: 5 }),
  encode('lw', { rd: 0, rs1: 5, imm: 0 }), encode('jalr', { rd: 0, rs1: 5, imm: 0 }), encode('auipc', { rd: 0, imm: 9 }),
]) {
  exec(w, { 5: 0x100 });
  eq(emu.x[0], 0, 'x0 stays 0');
}

// ---- branches: real ones, and funct3 = 2, 3 which act as beq, bne ----

const TAKEN = [
  (a, b) => a === b, (a, b) => a !== b, (a, b) => a === b, (a, b) => a !== b,
  (a, b) => S(a) < S(b), (a, b) => S(a) >= S(b), (a, b) => U(a) < U(b), (a, b) => U(a) >= U(b),
];
for (let f3 = 0; f3 < 8; f3++) {
  for (const a of EDGES) {
    for (const b of EDGES) {
      for (const imm of [0x40, -0x40]) {
        const w = encode('beq', { rs1: 5, rs2: 6, imm }) | (f3 << 12);
        eq(exec(w, { 5: a, 6: b }), 3, 'branch cycles');
        eq(emu.pc, TAKEN[f3](a, b) ? 0x100 + imm : 0x104, `branch f3=${f3} ${a}, ${b}`);
      }
    }
  }
}
exec(encode('beq', { rs1: 0, rs2: 0, imm: 0x42 })); eq(emu.pc, 0x140, 'branch target loses bit 1');
exec(encode('beq', { rs1: 0, rs2: 0, imm: -4096 }), {}, { pc: 0 }); eq(emu.pc, 0xfffff000);
exec(encode('beq', { rs1: 0, rs2: 0, imm: 4094 })); eq(emu.pc, 0x100 + 4092);

// ---- loads: every size, every lane, sign and zero extension, ignored low address bits ----

const DATA = [0x81, 0x7f, 0xfe, 0x92]; // bytes at RAM + 0x20 .. + 0x23
function setData() { DATA.forEach((b, i) => { mem[RAM + 0x20 + i] = b; }); }
setData();
const load = (f3, addr, opts) => {
  eq(exec(encode('lb', { rd: 7, rs1: 5, imm: 0 }) | (f3 << 12), { 5: addr }, opts), 3, 'load cycles');
  eq(emu.pc, 0x104);
  return emu.x[7];
};
for (let lane = 0; lane < 4; lane++) {
  const at = RAM + 0x20 + lane;
  const byte = DATA[lane];
  const half = DATA[lane & 2] | (DATA[(lane & 2) + 1] << 8);
  eq(load(0, at), (byte << 24) >> 24, `lb lane ${lane}`);
  eq(load(4, at), byte, `lbu lane ${lane}`);
  eq(load(1, at), (half << 16) >> 16, `lh lane ${lane}`);
  eq(load(5, at), half, `lhu lane ${lane}`);
  for (const f3 of [2, 3, 6, 7]) eq(load(f3, at), 0x92fe7f81 | 0, `word load f3=${f3} lane ${lane}`);
}
exec(encode('lw', { rd: 5, rs1: 5, imm: -4 }), { 5: RAM + 0x24 }); eq(emu.x[5], 0x92fe7f81 | 0, 'rd = rs1');
exec(encode('lw', { rd: 7, rs1: 0, imm: 0x100 })); eq(hex(emu.x[7]), '0x10002383', 'ROM is readable (the load itself)');
eq(load(2, 0xfff10020), 0x92fe7f81 | 0, 'RAM mirror above bit 17');
eq(load(2, (0x80000000 | RAM | 0x20) >>> 0), 0x92fe7f81 | 0, 'RAM mirror at bit 31');

// ---- stores: every size, every lane; f3[2] ignored ----

const VALUE = 0xa1b2c3d4 | 0;
for (let f3 = 0; f3 < 8; f3++) {
  for (let lane = 0; lane < 4; lane++) {
    for (const [region, high] of [[RAM, 0], [RAM, 0x7ffc0000], [VRAM, 0], [VRAM, 0x80000000]]) {
      const before = [0x11, 0x22, 0x33, 0x44];
      const word = encode('sb', { rs1: 5, rs2: 6, imm: 0 }) | (f3 << 12);
      emu.vram.fill(0);
      view.setUint32(0x100, word, true);
      emu.pc = 0x100;
      emu.x[5] = (region + high + 0x40 + lane) | 0;
      emu.x[6] = VALUE;
      const cells = region === RAM ? mem : emu.vram;
      const base = region === RAM ? RAM + 0x40 : 0x40;
      before.forEach((b, i) => { cells[base + i] = b; });
      const gen = emu.vramGen;
      eq(emu.step(), 3, 'store cycles');
      const want = [...before];
      if (f3 & 2) [0xd4, 0xc3, 0xb2, 0xa1].forEach((b, i) => { want[i] = b; });
      else if (f3 & 1) { want[lane & 2] = 0xd4; want[(lane & 2) + 1] = 0xc3; } else want[lane] = 0xd4;
      for (let i = 0; i < 4; i++) eq(cells[base + i], want[i], `store f3=${f3} lane ${lane} byte ${i}`);
      eq(emu.vramGen, gen + (region === VRAM ? 1 : 0), 'vramGen');
      eq(emu.pc, 0x104);
    }
  }
}

// ---- the memory map ----

for (const f3 of [0, 1, 2]) {
  for (const target of [0x200, 0x0ff00200, IO, IO + 4]) {
    view.setUint32(0x200, 0x01020304, true);
    const copy = Uint8Array.from(mem);
    exec(encode('sb', { rs1: 5, rs2: 6, imm: 0 }) | (f3 << 12), { 5: target, 6: -1 }, { kbd: 65 });
    view.setUint32(0x100, copy[0x100] | (copy[0x101] << 8) | (copy[0x102] << 16) | (copy[0x103] << 24), true);
    eq(Buffer.compare(mem, copy), 0, `store to ${hex(target)} writes nothing`);
    eq(emu.vram.every((b) => b === 0), true);
    eq(emu.kbd, 65); eq(emu.cyc, 3);
  }
}
// VRAM: write-only, 1024 bytes, repeating through its whole region
exec(encode('sw', { rs1: 5, rs2: 6, imm: 0 }), { 5: VRAM + 0x3fc, 6: VALUE });
eq(emu.vram[0x3fc], 0xd4); eq(emu.vram[0x3ff], 0xa1);
emu.x[5] = VRAM + 0x3fc; view.setUint32(0x104, encode('lw', { rd: 7, rs1: 5, imm: 0 }), true); emu.x[7] = 9;
emu.step(); eq(emu.x[7], 0, 'VRAM reads 0'); eq(emu.vram[0x3fc], 0xd4);
exec(encode('sb', { rs1: 5, rs2: 6, imm: 0 }), { 5: VRAM + 0x400 + 5, 6: 0x77 }); eq(emu.vram[5], 0x77, 'VRAM mirror');
exec(encode('sb', { rs1: 5, rs2: 6, imm: 0 }), { 5: VRAM + 0xffff, 6: 0x77 }); eq(emu.vram[0x3ff], 0x77, 'VRAM mirror');
// KBD
for (const at of [IO, IO + 8, IO + 0xfff8, 0xffff0000]) eq(load(2, at, { kbd: 0xe1 }), 0xe1, `KBD at ${hex(at)}`);
eq(load(0, IO, { kbd: 0xe1 }), 0xe1 - 256, 'KBD lb'); eq(load(4, IO, { kbd: 0xe1 }), 0xe1, 'KBD lbu');
eq(load(4, IO + 1, { kbd: 0xe1 }), 0, 'KBD upper bytes are 0');
// CYC: a load sees the count at its start + 3
for (const cyc of [0, 1000, 0x7ffffffe, 0xfffffffc, 0xfffffffd, 0xffffffff]) {
  const want = (cyc + 3) % 0x100000000;
  eq(load(2, IO + 4, { cyc }) >>> 0, want, `CYC at ${cyc}`);
  eq(emu.cyc, want, 'cyc is unsigned and wraps');
  for (let lane = 0; lane < 4; lane++) eq(load(4, IO + 4 + lane, { cyc }), Math.floor(want / 256 ** lane) % 256, 'CYC lbu');
  eq(load(5, IO + 6, { cyc }), Math.floor(want / 65536), 'CYC lhu');
}
eq(load(2, IO + 0xfffc, { cyc: 7 }), 10, 'CYC mirror');

// ---- no-ops ----

for (const w of [0x73, 0x00100073, 0x0ff0000f, 0, 0xffffffff, 0x30200073, 0x0000007b, 0x00000012, 0x00000032, 0x00000001,
  0x12345036, 0x00000062, 0x0000002f, 0xc0002573]) {
  const regs = {};
  for (let r = 1; r < 32; r++) regs[r] = r * 0x01010101;
  eq(exec(w, regs), 2, `no-op ${hex(w)}`);
  eq(emu.pc, 0x104);
  for (let r = 0; r < 32; r++) eq(emu.x[r], r * 0x01010101, `no-op ${hex(w)} leaves x${r}`);
}

// ---- undefined funct3/funct7 patterns do what the decoder's don't-cares make them do ----

const rr = (f7, f3) => ((f7 << 25) | (6 << 20) | (5 << 15) | (f3 << 12) | (7 << 7) | 0x33) >>> 0;
const ri = (imm12, f3) => ((imm12 << 20) | (5 << 15) | (f3 << 12) | (7 << 7) | 0x13) >>> 0;
const BASE = ['add', 'sll', 'slt', 'sltu', 'xor', 'srl', 'or', 'and'];
const WITH_30 = ['sub', 'sll', 'slt', 'sltu', 'xor', 'sra', 'or', 'and'];
for (const [a, b] of [[-100, 7], [MIN, 33], [0x12345678, -1], [5, 5], [7, -100]]) {
  for (let f3 = 0; f3 < 8; f3++) {
    for (let f7 = 0; f7 < 128; f7++) {
      exec(rr(f7, f3), { 5: a, 6: b });
      eq(emu.x[7], MEANING[(f7 & 0x20 ? WITH_30 : BASE)[f3]](a, b), `OP f7=${f7} f3=${f3} ${a}, ${b}`);
    }
  }
  for (let imm12 = 0; imm12 < 4096; imm12 += 32) { // shifts by constant: only bits 4:0 and, for f3=5, bit 30
    for (const sh of [0, 1, 31]) {
      exec(ri(imm12 | sh, 1), { 5: a }); eq(emu.x[7], MEANING.sll(a, sh), 'slli ignores bits 31:25');
      exec(ri(imm12 | sh, 5), { 5: a }); eq(emu.x[7], MEANING[imm12 & 0x400 ? 'sra' : 'srl'](a, sh), 'srli/srai use bit 30');
    }
  }
  exec(ri(0x400, 0), { 5: a }); eq(emu.x[7], wrap(S(a) + 1024n), 'addi with bit 30 set still adds');
}
for (let f3 = 0; f3 < 8; f3++) {
  exec((8 << 20) | (5 << 15) | (f3 << 12) | (1 << 7) | 0x67, { 5: 0x200 });
  eq(emu.pc, 0x208, 'jalr ignores f3'); eq(emu.x[1], 0x104);
}

// ---- fetch goes through the same memory map ----

const stepAt = (pc, opts) => { clean({ ...opts, pc }); return emu.step(); };
mem.fill(0);
view.setUint32(RAM + 0x10, encode('addi', { rd: 1, rs1: 0, imm: 5 }), true);
eq(stepAt(RAM + 0x10), 2); eq(emu.x[1], 5, 'code runs from RAM'); eq(emu.pc, RAM + 0x14);
eq(stepAt(0xabc00000 + RAM + 0x10), 2); eq(emu.x[1], 5, 'and from its mirrors'); eq(emu.pc, 0xabc00000 + RAM + 0x14);
clean({ pc: VRAM }); emu.vram.fill(0x13); eq(emu.step(), 2, 'VRAM fetches 0: a no-op'); eq(emu.pc, VRAM + 4);
eq(stepAt(0xfffffffc, { cyc: 0x00000fff }), 2); eq(emu.pc, 0, 'pc wraps past the top');
eq(stepAt(IO, { kbd: 0x93 }), 2); eq(emu.pc, IO + 4, 'KBD 0x93 is addi x1, x0, 0');
eq(stepAt(IO, { kbd: 0x63 }), 3); eq(emu.pc, IO, 'KBD 0x63 is beq x0, x0, 0');
eq(stepAt(IO, { kbd: 0x6f }), 2); eq(emu.pc, IO, 'KBD 0x6f is jal x0, 0');
eq(stepAt(IO, { kbd: 0x03 }), 3, 'KBD 0x03 is lb x0, 0(x0)');
// The fetch is in the first cycle, so it sees the count at the start + 1 (a load sees + 3).
const addi = encode('addi', { rd: 1, rs1: 0, imm: 5 });
eq(stepAt(IO + 4, { cyc: addi - 1 }), 2); eq(emu.x[1], 5, 'fetch from CYC sees start + 1');
eq(stepAt(IO + 4, { cyc: addi - 3 }), 2); eq(emu.x[1], 0, 'and not start + 3');

// ---- the interface ----

clean({ pc: 0x44, cyc: 99, kbd: 7 });
emu.x[3] = 5; emu.vram[9] = 1;
const saved = emu.getArch();
for (const key of ['cyc', 'kbd', 'mem', 'pc', 'vram', 'x']) eq(Object.hasOwn(saved, key), true, `getArch has ${key}`);
eq(saved.mem, mem, 'getArch shares memory');
emu.x[3] = 6; emu.vram[9] = 2;
eq(saved.x[3], 5, 'getArch copies'); eq(saved.vram[9], 1);
const { x: xBefore, vram: vramBefore, vramGen: genBefore } = emu;
clean();
emu.setArch(saved);
assert.deepEqual(emu.getArch(), saved);
eq(emu.x, xBefore, 'the arrays keep their identity'); eq(emu.vram, vramBefore);
eq(emu.vramGen > genBefore, true, 'setArch counts as a screen change');
saved.x[3] = 77; eq(emu.x[3], 5, 'setArch copies');
eq(emu.run(0), 0); eq(emu.run(-1), 0); eq(emu.pc, 0x44);
eq(new Emu(new Uint8Array(new ArrayBuffer(0x20001), 1)).step(), 2, 'memory may sit at an odd offset');
checks++; assert.throws(() => new Emu(new Uint8Array(16)), /0x20000/);

// ---- small programs ----

function runProgram(source, maxSteps = 200000) {
  mem.fill(0);
  const { bytes, labels } = assemble(source);
  mem.set(bytes);
  clean();
  let steps = 0;
  let cycles = 0;
  while (emu.pc !== labels.done) {
    cycles += emu.step();
    assert.ok(++steps < maxSteps, 'program does not finish');
  }
  eq(emu.cyc, cycles, 'cyc is the sum of what step() returned');
  return { labels, steps, cycles };
}

const sum = runProgram(`
        li   a0, 0
        li   t0, 100
loop:   add  a0, a0, t0
        addi t0, t0, -1
        bnez t0, loop
done:   j    done
`);
eq(emu.x[10], 5050, 'sum of 1..100');
eq(sum.cycles, 2 * 2 + 100 * (2 + 2 + 3), 'and its cycle count');

const copy = runProgram(`
        .equ  RAM, 0x10000
        la    a1, text
        li    a0, RAM + 1        # an odd destination, byte by byte
        li    a2, end - text
        add   a2, a2, a1
1:      lbu   t0, 0(a1)
        sb    t0, 0(a0)
        addi  a1, a1, 1
        addi  a0, a0, 1
        bltu  a1, a2, 1b
done:   j     done
text:   .asciz "Press any key"
end:
`);
eq(Buffer.from(mem.subarray(RAM + 1, RAM + 14)).toString(), 'Press any key', 'memcpy');
eq(mem[RAM], 0); eq(mem[RAM + 14], 0); eq(copy.steps > 14 * 5, true);

runProgram(`
        lui   sp, 0x20           # top of RAM
        li    a0, 15
        call  fib
done:   j     done
fib:    li    t0, 2
        blt   a0, t0, 2f
        addi  sp, sp, -12
        sw    ra, 8(sp)
        sw    s0, 4(sp)
        sw    s1, 0(sp)
        mv    s0, a0
        addi  a0, s0, -1
        jal   fib
        mv    s1, a0
        addi  a0, s0, -2
        jal   fib
        add   a0, a0, s1
        lw    s1, 0(sp)
        lw    s0, 4(sp)
        lw    ra, 8(sp)
        addi  sp, sp, 12
2:      ret
`);
eq(emu.x[10], 610, 'fib(15), recursive'); eq(emu.x[2], 0x20000, 'stack balanced');

runProgram(`
        .equ  IO, 0x30000
        li    s0, IO             # 2 cycles
        lw    a0, 4(s0)          # reads 2 + 3
        lw    a1, 4(s0)          # three cycles later
        beqz  x0, 1f
1:      lw    a2, 4(s0)          # a branch and a load later
done:   j     done
`);
eq(emu.x[10], 5); eq(emu.x[11], 8); eq(emu.x[12], 14);

runProgram(`
        .equ  VRAM, 0x20000
        la    a0, glyph
        li    a1, VRAM + 16*3 + 7
        li    a2, 8
1:      lbu   t0, (a0)
        sb    t0, (a1)
        addi  a0, a0, 1
        addi  a1, a1, 16
        addi  a2, a2, -1
        bnez  a2, 1b
done:   j     done
glyph:  .byte 0b00111100, 0x42, 0x81, 0x81, 0xff, 0x81, 0x81, 0
`);
[0x3c, 0x42, 0x81, 0x81, 0xff, 0x81, 0x81, 0].forEach((b, i) => eq(emu.vram[16 * (3 + i) + 7], b, 'glyph row'));

// Code that rewrites itself in RAM: nothing may be cached.
runProgram(`
        li    s0, 0x10000
        la    t0, proto
        lw    t1, 0(t0)
        sw    t1, 0(s0)
        lw    t1, 4(t0)
        sw    t1, 4(s0)
        jalr  s0
        li    t2, 0x00100000     # adds 1 to the immediate of the addi
        lw    t1, 0(s0)
        add   t1, t1, t2
        sw    t1, 0(s0)
        jalr  s0
done:   j     done
proto:  addi  a0, a0, 5
        ret
`);
eq(emu.x[10], 11, 'self-modifying code');
const directed = checks;

// ================================================================================================
// 2. A literal model of SPEC 2.3 .. 2.5: latches, phases, one bus, one ALU
// ================================================================================================

const bit = (w, i) => (w >>> i) & 1;
// Collects bits of w, listed from the most significant, into a number; '-' repeats nothing.
function pick(w, positions) {
  let v = 0;
  for (const p of positions) v = v * 2 + (p < 0 ? 0 : bit(w, p));
  return v >>> 0;
}
const times = (n, v) => new Array(n).fill(v);
const down = (a, b) => Array.from({ length: a - b + 1 }, (_, i) => a - i);
const IMM_I = [...times(20, 31), ...down(31, 20)];
const IMM_S = [...times(20, 31), ...down(31, 25), ...down(11, 7)];
const IMM_B = [...times(19, 31), 31, 7, ...down(30, 25), ...down(11, 8), -1];
const IMM_U = [...down(31, 12), ...times(12, -1)];
const IMM_J = [...times(11, 31), 31, ...down(19, 12), 20, ...down(30, 21), -1];
const CLASSES = new Map([
  ['0110111', 'LUI'], ['0010111', 'AUIPC'], ['1101111', 'JAL'], ['1100111', 'JALR'], ['1100011', 'BRANCH'],
  ['0000011', 'LOAD'], ['0100011', 'STORE'], ['0010011', 'OPIMM'], ['0110011', 'OP'],
].map(([k, v]) => [parseInt(k, 2), v]));

function reverse(v) {
  let r = 0;
  for (let i = 0; i < 32; i++) r = r * 2 + bit(v, i);
  return r >>> 0;
}

// Everything here is unsigned.
class Literal {
  constructor(bytes) {
    this.mem = bytes;
    this.PC = 0; this.IR = 0; this.TK = false; this.CYCb = 0;
    this.A = 0; this.B = 0; this.NPC = 0; this.CYCa = 0;
    this.x = new Uint32Array(32);
    this.vram = new Uint8Array(1024);
    this.kbd = 0;
    this.wrote = false;
  }

  readWord(addr) {
    const region = Math.floor(addr / 65536) % 4;
    if (region < 2) {
      const at = (addr % 0x20000) - (addr % 4);
      return this.mem[at] + this.mem[at + 1] * 256 + this.mem[at + 2] * 65536 + this.mem[at + 3] * 16777216;
    }
    if (region === 2) return 0;
    return bit(addr, 2) ? this.CYCa : this.kbd;
  }

  alu(aluF3, sub, arith) {
    const { A, B } = this;
    const notB = sub ? 4294967295 - B : B;
    const total = A + notB + (sub ? 1 : 0);
    const carry = total >= 4294967296;
    const d = carry ? total - 4294967296 : total;
    const eqFlag = d === 0;
    const lt = bit(A, 31) !== bit(B, 31) ? bit(A, 31) === 1 : bit(d, 31) === 1;
    const ltu = !carry;
    let out;
    switch (aluF3) {
      case 0: out = d; break;
      case 2: out = lt ? 1 : 0; break;
      case 3: out = ltu ? 1 : 0; break;
      case 4: out = (A ^ B) >>> 0; break;
      case 6: out = (A | B) >>> 0; break;
      case 7: out = (A & B) >>> 0; break;
      default: { // five-stage right shifter; left shifts go through it reversed
        const left = aluF3 === 1;
        const fill = !left && arith && bit(A, 31) === 1;
        out = left ? reverse(A) : A;
        for (let s = 0; s < 5; s++) {
          if (bit(B, s)) {
            const places = 2 ** s;
            out = Math.floor(out / 2 ** places) + (fill ? 4294967296 - 2 ** (32 - places) : 0);
          }
        }
        if (left) out = reverse(out);
      }
    }
    return { out, eqFlag, lt, ltu };
  }

  tickHigh1() { this.CYCa = (this.CYCb + 1) % 4294967296; }
  tickHigh2() { this.CYCb = this.CYCa; }
  setRd(v) { const r = pick(this.IR, down(11, 7)); if (r) this.x[r] = v; }

  instruction() {
    this.wrote = false;
    // F
    this.tickHigh1();
    this.NPC = (this.PC + 4) % 4294967296;
    this.IR = this.readWord(this.PC);
    this.tickHigh2();
    const { IR } = this;
    const cls = CLASSES.get(IR % 128) || 'NOP';
    const f3 = pick(IR, [14, 13, 12]);
    const b30 = bit(IR, 30) === 1;
    const a = this.x[pick(IR, down(19, 15))];
    const b = this.x[pick(IR, down(24, 20))];
    const layout = { STORE: IMM_S, BRANCH: IMM_B, LUI: IMM_U, AUIPC: IMM_U, JAL: IMM_J }[cls] || IMM_I;
    const imm = pick(IR, layout);
    // X
    this.tickHigh1();
    this.A = cls === 'AUIPC' || cls === 'JAL' ? this.PC : cls === 'LUI' ? 0 : a;
    this.B = cls === 'OP' || cls === 'BRANCH' ? b : imm;
    const isOp = cls === 'OP' || cls === 'OPIMM';
    const aluF3 = isOp ? f3 : 0;
    const sub = (cls === 'OP' && b30) || (isOp && (f3 === 2 || f3 === 3)) || cls === 'BRANCH';
    const alu = this.alu(aluF3, sub, b30 && isOp);
    this.tickHigh2();
    switch (cls) {
      case 'OP': case 'OPIMM': case 'LUI': case 'AUIPC':
        this.setRd(alu.out);
        this.PC = this.NPC;
        return 2;
      case 'JAL': case 'JALR':
        this.setRd(this.NPC);
        this.PC = alu.out - (alu.out % 4);
        return 2;
      case 'BRANCH': {
        const c = bit(f3, 2) ? (bit(f3, 1) ? alu.ltu : alu.lt) : alu.eqFlag;
        this.TK = c !== (bit(f3, 0) === 1);
        // T: the adder must add here, so `sub` cannot stay on for the whole BRANCH class
        this.tickHigh1();
        this.A = this.PC;
        this.B = imm;
        const target = this.alu(0, false, false).out;
        this.tickHigh2();
        this.PC = this.TK ? target - (target % 4) : this.NPC;
        return 3;
      }
      case 'LOAD': {
        this.tickHigh1();
        const word = this.readWord(alu.out);
        const lane = alu.out % 4;
        const bytes = [0, 1, 2, 3].map((i) => Math.floor(word / 256 ** i) % 256);
        let v = word;
        if (!bit(f3, 1)) {
          const size = bit(f3, 0) ? 16 : 8;
          v = bit(f3, 0) ? bytes[lane - (lane % 2)] + 256 * bytes[lane - (lane % 2) + 1] : bytes[lane];
          if (!bit(f3, 2) && bit(v, size - 1)) v += 4294967296 - 2 ** size;
        }
        this.setRd(v);
        this.tickHigh2();
        this.PC = this.NPC;
        return 3;
      }
      case 'STORE': {
        this.tickHigh1();
        const addr = alu.out;
        const lane = addr % 4;
        const lanes = bit(f3, 1) ? [0, 1, 2, 3] : bit(f3, 0) ? [lane - (lane % 2), lane - (lane % 2) + 1] : [lane];
        const region = Math.floor(addr / 65536) % 4;
        lanes.forEach((to, i) => {
          const byte = Math.floor(b / 256 ** i) % 256;
          if (region === 1) this.mem[(addr % 0x20000) - lane + to] = byte;
          if (region === 2) this.vram[(addr % 1024) - lane + to] = byte;
        });
        this.wrote = region === 1 || region === 2;
        this.tickHigh2();
        this.PC = this.NPC;
        return 3;
      }
      default:
        this.PC = this.NPC;
        return 2;
    }
  }
}

// ---- lockstep ----

const memA = new Uint8Array(0x20000);
const memB = new Uint8Array(0x20000);
const viewA = new DataView(memA.buffer);
const viewB = new DataView(memB.buffer);
for (let i = 0; i < 0x20000; i += 4) {
  const w = rnd();
  viewA.setUint32(i, w, true);
  viewB.setUint32(i, w, true);
}
const fast = new Emu(memA);
const slow = new Literal(memB);

function report(what, before, word) {
  const regs = [...before.x].map((v, i) => `x${i}=${hex(v)}`).join(' ');
  assert.fail(`${what}: word ${hex(word)} at pc ${hex(before.pc)}, cyc ${before.cyc}, kbd ${before.kbd}\n${regs}`);
}
function sameMemory() {
  return Buffer.compare(memA, memB) === 0 && Buffer.compare(fast.vram, slow.vram) === 0;
}
let compared = 0;
function lockstep() {
  const before = { pc: fast.pc, x: Int32Array.from(fast.x), cyc: fast.cyc, kbd: fast.kbd };
  const gen = fast.vramGen;
  const cycles = fast.step();
  const want = slow.instruction();
  compared++;
  if (cycles !== want) report(`cycles ${cycles} != ${want}`, before, slow.IR);
  if (fast.pc !== slow.PC) report(`pc ${hex(fast.pc)} != ${hex(slow.PC)}`, before, slow.IR);
  if (fast.cyc !== slow.CYCb) report(`cyc ${fast.cyc} != ${slow.CYCb}`, before, slow.IR);
  for (let r = 0; r < 32; r++) {
    if (fast.x[r] !== (slow.x[r] | 0)) report(`x${r} ${hex(fast.x[r])} != ${hex(slow.x[r])}`, before, slow.IR);
  }
  if ((slow.wrote || fast.vramGen !== gen) && !sameMemory()) report('memory differs', before, slow.IR);
}

const OPCODES = [0x37, 0x17, 0x6f, 0x67, 0x63, 0x03, 0x23, 0x13, 0x33];
const covered = new Map();
function randomWord() {
  const w = rnd();
  if (below(8) === 0) return w; // anything at all
  return ((w & ~0x7f) | OPCODES[below(OPCODES.length)]) >>> 0;
}
function randomValue() {
  switch (below(4)) {
    case 0: return rnd() | 0;
    case 1: return EDGES[below(EDGES.length)];
    case 2: return ((rnd() & 0x3ffff) | (below(4) ? 0 : rnd() & 0xfffc0000)) | 0; // an address in the map
    default: return below(64) - 32;
  }
}

for (let t = 0; t < TRIALS; t++) {
  // New registers now and then, a new word and place every time.
  if (t % 16 === 0) {
    for (let r = 1; r < 32; r++) slow.x[r] = fast.x[r] = randomValue();
  }
  if (t % 64 === 0) {
    fast.kbd = slow.kbd = below(256);
    fast.cyc = slow.CYCb = below(4) ? rnd() : (0x100000000 - 1 - below(8));
  }
  const pc = (rnd() & ~3) >>> 0;
  fast.pc = slow.PC = pc;
  const word = randomWord();
  if ((pc & 0x20000) === 0) {
    viewA.setUint32(pc & 0x1fffc, word, true);
    viewB.setUint32(pc & 0x1fffc, word, true);
  } else if ((pc & 0x30000) === 0x30000 && (pc & 4)) {
    fast.cyc = slow.CYCb = (word - 1) >>> 0; // so that the counter itself is this word when fetched
  }
  lockstep();
  const key = `${CLASSES.get(slow.IR % 128) || 'NOP'}/${pick(slow.IR, [14, 13, 12])}/${bit(slow.IR, 30)}`;
  covered.set(key, (covered.get(key) || 0) + 1);
}
eq(sameMemory(), true, 'all of memory agrees after the random trials');
eq(covered.size, 10 * 8 * 2, 'every class, funct3 and bit 30 was seen');
checks++;
assert.ok(Math.min(...covered.values()) > TRIALS / 5000, 'and none of them rarely');

// Free-running: both execute whatever random memory holds, without help. When the walk settles
// into a loop, a new starting point is drawn.
const FREE = Math.floor(TRIALS / 4);
for (let t = 0; t < FREE; t++) {
  if (t % 500 === 0) {
    fast.pc = slow.PC = (rnd() & ~3) >>> 0;
    fast.kbd = slow.kbd = below(256);
    for (let r = 1; r < 32; r++) slow.x[r] = fast.x[r] = randomValue();
    for (let i = 0; i < 64; i++) {
      const at = rnd() & 0x1fffc;
      const w = randomWord();
      viewA.setUint32(at, w, true);
      viewB.setUint32(at, w, true);
    }
  }
  lockstep();
}
eq(sameMemory(), true, 'all of memory agrees after the free runs');

// run(n) is the same as n times step().
memB.set(memA);
const twin = new Emu(memB);
const state = ({ pc, x, cyc, vram, kbd }) => ({ pc, x, cyc, vram, kbd });
for (let i = 0; i < 300; i++) {
  fast.setArch({ ...state(fast.getArch()), pc: rnd(), cyc: rnd(), kbd: below(256) });
  twin.setArch(state(fast.getArch()));
  const n = below(2000);
  let cycles = 0;
  for (let k = 0; k < n; k++) cycles += twin.step();
  eq(fast.run(n), cycles, 'run() returns the total');
  checks++;
  assert.deepEqual(state(fast.getArch()), state(twin.getArch()));
  eq(Buffer.compare(memA, memB), 0);
}

// ---- speed: a loop of loads, stores, arithmetic and branches ----

const bench = new Emu(new Uint8Array(0x20000));
bench.mem.set(assemble(`
        li   s0, 0x10000
outer:  li   t0, 256
        mv   a1, s0
1:      lw   t1, 0(a1)
        add  t1, t1, t0
        srli t2, t1, 7
        xor  t1, t1, t2
        sw   t1, 0(a1)
        addi a1, a1, 4
        addi t0, t0, -1
        bnez t0, 1b
        j    outer
`).bytes);
bench.run(5e6);
const from = performance.now();
bench.run(1e8);
const speed = 1e8 / ((performance.now() - from) / 1000);

// ---- reset(), last because it is a question of contract, not of the instruction set ----

const fresh = new Emu(new Uint8Array(0x20000).fill(0x5a));
fresh.x.fill(3); fresh.vram.fill(4); fresh.pc = 0x44; fresh.cyc = 9; fresh.kbd = 65;
const genFresh = fresh.vramGen;
fresh.reset();
eq(fresh.pc, 0); eq(fresh.cyc, 0); eq(fresh.x.every((v) => v === 0), true); eq(fresh.vram.every((v) => v === 0), true);
eq(fresh.vramGen > genFresh, true, 'reset counts as a screen change');
eq(fresh.mem.subarray(0, RAM).every((b) => b === 0x5a), true, 'reset keeps ROM');
eq(fresh.mem.subarray(RAM).every((b) => b === 0), true, 'reset clears RAM');
eq(fresh.kbd, 0, 'reset clears the keyboard input');

console.log(`emu: ok, ${directed} directed checks, ${compared} random instructions in lockstep with the literal model, run() ${Math.round(speed / 1e6)} M instructions/s`);
