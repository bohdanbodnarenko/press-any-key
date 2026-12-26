import assert from 'node:assert/strict';
import { Emu } from '../../src/emu.js';
import { decode, DECODE_TABLE } from '../../src/decode.js';
import { encode, INSTRUCTIONS } from '../../src/isa.js';

export function directed() {
  const mem = new Uint8Array(0x20000);
  const view = new DataView(mem.buffer);
  const emu = new Emu(mem);
  const covered = new Set();
  let cases = 0;

  function step(word, { pc = 0x100, a = 0, b = 0, cyc = 0, kbd = 0, cycles = 2 } = {}, verify) {
    emu.pc = pc;
    emu.x.fill(0);
    emu.x[1] = a;
    emu.x[2] = b;
    emu.cyc = cyc;
    emu.kbd = kbd;
    if (!(pc & 0x20000)) view.setUint32(pc & 0x1fffc, word, true);
    assert.equal(emu.step(), cycles, 'returned cycles');
    assert.equal(emu.cyc, (cyc + cycles) >>> 0, 'counter');
    assert.equal(emu.x[0], 0, 'x0');
    verify?.(emu);
    cases++;
  }

  function ins(name, { a, b, imm, result, next, rd = 3, rs1 = 1, pc = 0x100, cycles, data } = {}) {
    const word = encode(name, { rd, rs1, rs2: 2, imm });
    covered.add(name);
    step(word, { a, b, pc, cycles }, (m) => {
      assert.equal(m.pc, next ?? ((pc + 4) >>> 0), name + ' PC');
      assert.equal(m.x[rd], result ?? 0, name + ' result');
      if (data) assert.deepEqual([...mem.slice(0x10100, 0x10104)], data, name + ' RAM');
    });
  }

  // The shift operands 33 and 63 exercise truncation of a register shift amount.
  for (const [name, a, b, result] of [
    ['add', 0x7fffffff, 2, -2147483647], ['sub', -2147483648, 1, 2147483647],
    ['sll', 3, 33, 6], ['slt', -2147483648, 1, 1], ['sltu', -1, 1, 0],
    ['xor', 0x33, 0x55, 0x66], ['srl', -1, 63, 1], ['sra', -4, 33, -2],
    ['or', 0x33, 0x55, 0x77], ['and', 0x33, 0x55, 0x11],
  ]) ins(name, { a, b, result });
  for (const [name, a, imm, result] of [
    ['addi', -2147483648, -1, 2147483647], ['slti', 0x7fffffff, -1, 0], ['sltiu', -2, -1, 1],
    ['xori', 0x11223344, -1, -0x11223345], ['ori', 0x30, 7, 0x37], ['andi', 0x3f, 0x15, 0x15],
    ['slli', 1, 31, -2147483648], ['srli', -16, 2, 0x3ffffffc], ['srai', -16, 2, -4],
  ]) ins(name, { a, imm, result });
  ins('addi', { a: 1, imm: 1024, result: 1025 });
  ins('addi', { rd: 0, a: 100, imm: 2 });
  ins('lui', { imm: 0xabcde, result: 0xabcde000 | 0 });
  ins('auipc', { pc: 0xfffcff00, imm: 1, result: 0xfffd0f00 | 0 });
  ins('jal', { imm: -6, next: 0xf8, result: 0x104 });
  ins('jal', { pc: 0, imm: -4, next: 0xfffffffc, result: 4 });
  ins('jalr', { rd: 1, a: 0x10c, imm: -1, next: 0x108, result: 0x104 });
  ins('jalr', { a: -1, imm: 5, next: 4, result: 0x104 });

  for (const [name, a, b, untaken] of [
    ['beq', -1, -1, 0], ['bne', 1, -1, 1], ['blt', -2147483648, 7, -2147483648],
    ['bge', -1, -1, 0], ['bltu', 1, -1, 1], ['bgeu', 2, 1, 3],
  ]) {
    ins(name, { a, b, imm: 6, next: 0x104, cycles: 3 });
    ins(name, { a, b, imm: -8, next: 0xf8, cycles: 3 });
    ins(name, { a, b: untaken, imm: -8, cycles: 3 });
  }
  for (const name of ['fence', 'ecall', 'ebreak']) ins(name);

  view.setUint32(0x10100, 0x80ff7f01, true);
  for (const [name, imm, result] of [
    ['lb', 0, 1], ['lb', 1, 127], ['lb', 2, -1], ['lb', 3, -128],
    ['lbu', 3, 128], ['lh', 1, 0x7f01], ['lh', 3, -32513], ['lhu', 3, 0x80ff],
    ['lw', 1, 0x80ff7f01 | 0], ['lw', 2, 0x80ff7f01 | 0], ['lw', 3, 0x80ff7f01 | 0],
  ]) ins(name, { a: 0xfffd0100, imm, result, cycles: 3 });
  for (const [name, imm, data] of [
    ['sb', 0, [0x11, 0x7f, 0xff, 0x80]], ['sb', 1, [1, 0x11, 0xff, 0x80]],
    ['sb', 2, [1, 0x7f, 0x11, 0x80]], ['sb', 3, [1, 0x7f, 0xff, 0x11]],
    ['sh', 1, [0x11, 0x22, 0xff, 0x80]], ['sh', 3, [1, 0x7f, 0x11, 0x22]],
    ['sw', 3, [0x11, 0x22, 0x33, 0x44]],
  ]) {
    view.setUint32(0x10100, 0x80ff7f01, true);
    ins(name, { a: 0xfffd0100, b: 0x44332211, imm, cycles: 3, data });
  }
  assert.deepEqual([...covered].sort(), Object.keys(INSTRUCTIONS).sort());

  // Device decode uses bits 17:16 only. Device byte selection still uses the low address bits.
  view.setUint32(0x200, 0xfedcba98, true);
  ins('lw', { a: 0x87640200, imm: 0, result: 0xfedcba98 | 0, cycles: 3 });
  ins('sw', { a: 0x87640200, b: -1, imm: 2, cycles: 3 });
  assert.equal(view.getUint32(0x200, true), 0xfedcba98);
  ins('sb', { a: 0xface3fff, b: 0x80, imm: 0, cycles: 3 });
  assert.equal(emu.vram[1023], 0x80);
  ins('sh', { a: 0xface3fff, b: 0x8142, imm: 0, cycles: 3 });
  assert.deepEqual([...emu.vram.slice(-4)], [0, 0, 0x42, 0x81]);
  ins('sw', { a: 0xface3fff, b: 0xba019987, imm: 0, cycles: 3 });
  assert.deepEqual([...emu.vram.slice(-4)], [0x87, 0x99, 1, 0xba]);
  for (const name of ['lb', 'lbu', 'lh', 'lhu', 'lw']) {
    ins(name, { a: 0xface3fff, imm: 0, result: 0, cycles: 3 });
  }

  for (const [name, addr, kbd, cyc, result] of [
    ['lb', 0x30000, 0xe5, 0, -27], ['lbu', 0x30000, 0xe5, 0, 229],
    ['lh', 0x30001, 0xe5, 0, 229], ['lhu', 0x30003, 0xe5, 0, 0],
    ['lw', 0xdead0010 | 0x30000, 0, 0, 0],
    ['lw', 0x30000, 0x1e5, 0, 229], ['lw', 0x30003, 0xe5, 0, 229],
    ['lw', 0x30007, 0xe5, 0x12345675, 0x12345678],
    ['lw', 0x30004, 0, 0xfffffffd, 0],
    ['lb', 0x30007, 0, 0x816574ed, -127], ['lhu', 0x30007, 0, 0x816574ed, 0x8165],
  ]) step(encode(name, { rd: 3, rs1: 1, imm: 0 }), { a: addr, kbd, cyc, cycles: 3 }, (m) => {
    assert.equal(m.x[3], result, name + ' IO');
  });

  for (const address of [0x87670000, 0x87670004]) {
    step(encode('sw', { rs1: 1, rs2: 2, imm: 0 }),
      { a: address, b: -1, kbd: 97, cyc: 19, cycles: 3 }, (m) => assert.equal(m.kbd, 97));
  }

  // Fetch shares the same map as loads. The CYC value used as the word is start + 1.
  const crafted = encode('addi', { rd: 7, rs1: 0, imm: 9 });
  step(crafted, { pc: 0x30004, cyc: crafted - 1 }, (m) => assert.equal(m.x[7], 9));
  step(0, { pc: 0x30000, kbd: 0x6f }, (m) => assert.equal(m.pc, 0x30000));
  step(0, { pc: 0x203fc }, (m) => assert.equal(m.pc, 0x20400));
  step(0, { pc: 0x7ffffffc }, (m) => assert.equal(m.pc, 0x80000000));
  step(0, { pc: 0xfffffffc }, (m) => assert.equal(m.pc, 0));
  step(crafted, { pc: 0x10000 }, (m) => assert.equal(m.x[7], 9));

  // Representative reserved encodings, with results specified by Lantern's don't-cares.
  const setF3 = (word, f3) => (word & ~(7 << 12)) | (f3 << 12);
  step(setF3(encode('jalr', { rd: 4, rs1: 1, imm: 3 }), 7), { a: 0xff }, (m) => {
    assert.equal(m.pc, 0x100);
    assert.equal(m.x[4], 0x104);
  });
  for (const [name, f3] of [['beq', 2], ['bne', 3]]) {
    const word = setF3(encode(name, { rs1: 1, rs2: 2, imm: 8 }), f3);
    step(word, { a: 1, b: f3 === 2 ? 1 : 0, cycles: 3 }, (m) => assert.equal(m.pc, 0x108));
  }
  for (const f3 of [3, 6, 7]) {
    step(setF3(encode('sw', { rs1: 1, rs2: 2, imm: 1 }), f3),
      { a: 0x10100, b: 0xa0804020, cycles: 3 }, () => assert.equal(view.getUint32(0x10100, true), 0xa0804020));
    step(setF3(encode('lw', { rd: 4, rs1: 1, imm: 2 }), f3),
      { a: 0x10100, cycles: 3 }, (m) => assert.equal(m.x[4], 0xa0804020 | 0));
  }
  step(setF3(encode('sb', { rs1: 1, rs2: 2, imm: 3 }), 4),
    { a: 0x10100, b: 1, cycles: 3 }, () => assert.equal(mem[0x10103], 1));
  step(setF3(encode('sh', { rs1: 1, rs2: 2, imm: 3 }), 5),
    { a: 0x10100, b: 0xbeef, cycles: 3 }, () => assert.equal(view.getUint16(0x10102, true), 0xbeef));

  step(0x02000000 | encode('sub', { rd: 3, rs1: 1, rs2: 2 }), { a: 3, b: 2 },
    (m) => assert.equal(m.x[3], 1));
  step(0x40000000 | encode('xor', { rd: 3, rs1: 1, rs2: 2 }), { a: 3, b: 2 },
    (m) => assert.equal(m.x[3], 1));
  step(0x40000000 | encode('slli', { rd: 3, rs1: 1, imm: 1 }), { a: 3 },
    (m) => assert.equal(m.x[3], 6));
  step(0x80000000 | encode('srai', { rd: 3, rs1: 1, imm: 1 }), { a: -4 },
    (m) => assert.equal(m.x[3], -2));

  // The low two opcode bits are matched too, and 40 base mnemonics map to nine active classes.
  const opcodes = new Map([
      [0x37, 'LUI'], [0x17, 'AUIPC'], [0x6f, 'JAL'], [0x67, 'JALR'], [0x63, 'BRANCH'],
      [0x03, 'LOAD'], [0x23, 'STORE'], [0x13, 'OPIMM'], [0x33, 'OP'],
  ]);
  for (let op = 0; op < 128; op++) {
    const expected = opcodes.get(op) ?? 'NOP';
    assert.equal(DECODE_TABLE[op].kind, expected);
    if (expected === 'NOP') step(0xffffffff & (0xffffff80 | op), { a: 3, b: 4 }, (m) => {
      assert.equal(m.pc, 0x104);
      assert.equal(m.x[31], 0);
    });
  }
  const sltiu = decode(encode('sltiu', { rd: 3, rs1: 1, imm: -1 }));
  assert.equal(sltiu.sub, true);
  assert.equal(sltiu.imm, -1);
  assert.equal(sltiu.rd, 3);
  assert.equal(sltiu.rs1, 1);
  cases++;

  // Interleaved three-cycle instructions, PC wrapping, and an IO load within a run batch.
  const sequence = [
    encode('addi', { rd: 1, rs1: 0, imm: 1 }),
    encode('beq', { rs1: 0, rs2: 1, imm: 8 }),
    encode('lui', { rd: 2, imm: 0x30 }),
    encode('lw', { rd: 3, rs1: 2, imm: 4 }),
  ];
  sequence.forEach((word, i) => view.setUint32(i * 4, word, true));
  emu.pc = 0;
  emu.cyc = 0xfffffff8;
  assert.equal(emu.run(sequence.length), 10);
  assert.equal(emu.cyc, 2);
  assert.equal(emu.x[3], 2);
  assert.equal(emu.pc, 16);
  assert.equal(emu.run(0), 0);
  cases++;

  const state = emu.getArch();
  assert.equal(state.mem, mem);
  assert.notEqual(state.x, emu.x);
  assert.notEqual(state.vram, emu.vram);
  const newMem = new Uint8Array(0x20010).subarray(16);
  newMem.set(mem);
  const target = new Emu(mem);
  target.setArch({ ...state, mem: newMem, pc: 3, kbd: 0x1e5 });
  assert.equal(target.getArch().mem, newMem);
  assert.equal(target.pc, 0);
  assert.equal(target.kbd, 0xe5);
  target.step();
  assert.equal(target.x[1], 1);
  target.reset();
  assert.equal(target.pc | target.cyc | target.kbd, 0);
  assert.ok(target.x.every((value) => !value));
  assert.ok(target.vram.every((value) => !value));
  assert.ok(newMem.subarray(0x10000).every((value) => !value));
  assert.deepEqual(newMem.subarray(0, 16), mem.subarray(0, 16));
  cases++;

  return { instructions: covered.size, cases };
}
