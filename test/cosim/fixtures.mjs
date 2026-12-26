import assert from 'node:assert/strict';
import { assemble } from '../../src/asm.js';
import { encode, INSTRUCTIONS } from '../../src/isa.js';
import { makeRandom } from '../../oracle/gen-random.mjs';
import { image, Pair } from './pair.mjs';

const controls = ['beq', 'bne', 'blt', 'bge', 'bltu', 'bgeu'];
const initial = {
  1: -2147483648, 2: 33, 4: -1, 5: 0x955abcde,
  24: 0xe250ff00, 25: 0xdeadff00, 26: 0xbaae3c00, 27: 0x98730000, 28: 0x3b,
};

function resetWith(pair, fixture) {
  const state = {
    pc: fixture.pc ?? 0, x: new Int32Array(32), cyc: fixture.cyc ?? 0,
    kbd: fixture.kbd ?? 0, mem: fixture.mem, vram: new Uint8Array(1024),
  };
  for (const [i, v] of Object.entries(fixture.x ?? initial)) state.x[i] = v;
  pair.setArch(state);
}

function sourceFixture(source, options = {}) {
  const { bytes } = assemble(source);
  return { ...options, mem: image(bytes) };
}

export function directed(target) {
  const cases = [];
  const covered = new Set();
  const add = (label, source, options) => cases.push({ label, ...sourceFixture(source, options) });
  for (const [name, ins] of Object.entries(INSTRUCTIONS)) {
    const { fmt } = ins;
    let operand;
    switch (fmt) {
      case 'R': operand = 'x3, x1, x2'; break;
      case 'I': operand = 'x3, x1, -2048'; break;
      case 'H': operand = 'x3, x1, 31'; break;
      case 'L': operand = 'x3, 1(x25)'; break;
      case 'S': operand = 'x5, 3(x25)'; break;
      case 'B': operand = 'x1, x2, 0x3e'; break;
      case 'U': operand = 'x3, 0xfffff'; break;
      case 'J': operand = 'x3, 0x3e'; break;
      case 'K': operand = 'x28, 3(x28)'; break;
      case 'F': operand = 'rw, iorw'; break;
      default: operand = '';
    }
    add(name, name + ' ' + operand);
    covered.add(name);
  }
  for (const [i, name] of controls.entries()) {
    add(name + ' equal', name + ' x1, x1, 0x3e');
    add(name + ' operands exchanged', name + ' x2, x1, 0x3e');
    add(name + ' backward', '.org 0x20\n' + name + ' x1, x' + (i % 2 ? 2 : 1) + ', 2', { pc: 0x20 });
  }
  for (const [region, reg] of [['ROM', 24], ['RAM', 25], ['VRAM', 26], ['IO', 27]]) {
    for (const offset of [0, 1, 2, 3, 4, 7, 1023]) {
      add(region + ' lanes ' + offset, [
        ...['sb', 'sh', 'sw'].map((name) => name + ' x5, ' + offset + '(x' + reg + ')'),
        ...['lb', 'lh', 'lw', 'lbu', 'lhu'].map((name) => name + ' x3, ' + offset + '(x' + reg + ')'),
      ].join('\n'), { count: 8, cyc: 0xfffffff4, kbd: 0xc1 });
    }
  }
  add('x0 discards', 'addi x0, x5, 1\njal x0, 8\nlw x0, 1(x25)\nadd x3, x0, x0', { count: 4 });
  add('RAM fetch', 'addi x3, x0, -1', { pc: 0x76510000 });
  cases.at(-1).mem.copyWithin(0x10000, 0, 4);
  add('aliased ROM fetch', 'addi x3, x0, -1', { pc: 0x76540000 });
  add('VRAM fetch', 'nop', { pc: 0x20000 });
  add('KBD fetch as JAL', 'nop', { pc: 0x30000, kbd: 0x6f });
  const ioWord = encode('addi', { rd: 3, rs1: 0, imm: -1 });
  add('CYC fetch wrapping PC', 'nop', { pc: 0xfffffffc, cyc: (ioWord - 1) >>> 0 });
  const oddWords = [0x027302b3, 0x407342b3, 0x40731293, 0x0000a067, 0x0020a463, 0x0020b463,
    0x0000b003, 0x0000e003, 0x0000f003, 0x0000b023, 0x0000c023, 0x0000100f, 0x8330000f, 0xffffffff, 0];
  for (const word of oddWords) add('reserved ' + word.toString(16), '.word ' + word);
  assert.equal(covered.size, 40);
  const pair = new Pair(target);
  for (const fixture of cases) {
    for (const base of [0xff00, 0x1ff00]) {
      new DataView(fixture.mem.buffer).setUint32(base, 0x80ff7f01, true);
    }
    resetWith(pair, fixture);
    for (let step = 0; step < (fixture.count ?? 1); step++) pair.step(fixture.label);
  }
  return { cases: cases.length, instructions: pair.steps, mnemonics: covered.size };
}

const regOps = ['add', 'sub', 'sll', 'slt', 'sltu', 'xor', 'srl', 'sra', 'or', 'and'];
const immOps = ['addi', 'slli', 'slti', 'sltiu', 'xori', 'srli', 'srai', 'ori', 'andi'];
const memoryOps = ['lb', 'lh', 'lw', 'lbu', 'lhu', 'sb', 'sh', 'sw'];

export function randomFixture(seed, words = 320) {
  const rng = makeRandom(seed);
  const pick = (n) => rng() % n;
  const mem = new Uint8Array(0x20000);
  const view = new DataView(mem.buffer);
  let pc = 0;
  while (pc < words * 4) {
    const rd = pick(24);
    const reg = { rd, rs1: pick(32), rs2: pick(32) };
    const choice = pick(32);
    let word;
    if (choice < 8) {
      word = encode(regOps[pick(regOps.length)], reg);
      if (choice & 1) word = (word & 0x41ffffff) | (rng() & 0xbe000000);
    } else if (choice < 15) {
      const op = immOps[pick(immOps.length)];
      word = encode(op, { ...reg, imm: INSTRUCTIONS[op].fmt === 'H' ? pick(32) : pick(4096) - 2048 });
      if (choice & 1 && INSTRUCTIONS[op].fmt === 'H') word = (word & 0x41ffffff) | (rng() & 0xbe000000);
    } else if (choice < 24) {
      const op = memoryOps[pick(memoryOps.length)];
      word = encode(op, { ...reg, rs1: 24 + pick(4), imm: pick(1024) - 8 });
      if (choice & 1) word = (word & ~(7 << 12)) | (pick(8) << 12);
    } else if (choice < 28 && pc < (words - 2) * 4) {
      word = encode(controls[pick(controls.length)], { ...reg, imm: 8 + pick(2) * 2 });
      if (choice === 27) word ^= 2 << 12;
    } else if (choice === 28 && pc < (words - 2) * 4) {
      word = encode('jal', { rd, imm: 8 + pick(2) * 2 });
    } else if (choice === 29) {
      word = encode(pick(2) ? 'lui' : 'auipc', { rd, imm: pick(0x100000) });
    } else {
      // Uniform bits in all fields. With 32-bit encodings disabled this can
      // never leave the generated stream or clobber its dedicated base registers.
      word = rng() & ~3;
    }
    view.setUint32(pc, word, true);
    pc += 4;
  }
  const x = new Int32Array(32);
  for (let r = 1; r < 32; r++) x[r] = rng();
  for (let r = 24; r < 28; r++) x[r] = ((r - 24) << 16) | (r === 27 ? 0 : 0xff00) | (rng() & 0xfffc0000);
  for (let offset = 0xfc00; offset < 0x10800; offset += 4) view.setUint32(offset, rng(), true);
  const cyc = seed & 1 ? rng() : (0xffffffff - pick(512)) >>> 0;
  const vram = new Uint8Array(1024);
  if ((seed & 7) === 0) for (let i = 0; i < 1024; i++) vram[i] = pick(256);
  return { mem, pc: 0, x, cyc, kbd: pick(256), vram, end: pc };
}

export function handover(target) {
  const pair = new Pair(target);
  const rng = makeRandom(0x46484544);
  let transfers = 0;
  for (let sample = 0; sample < 24; sample++) {
    const seed = rng();
    const fixture = randomFixture(seed);
    pair.setArch(fixture);
    const prefix = 1 + rng() % 40;
    const suffix = 1 + rng() % 24;
    for (let i = 0; i < prefix; i++) pair.step('hand-over prefix, seed ' + seed);
    for (const direction of ['emu to gates', 'gates to emu']) {
      pair.transfer(direction);
      transfers++;
      for (let i = 0; i < suffix; i++) pair.step(direction + ', seed ' + seed);
    }
  }
  return { instructions: pair.steps, transfers, samples: 24 };
}

export function budgeted(target, seconds) {
  const pair = new Pair(target);
  const start = performance.now();
  const elapsed = () => (performance.now() - start) / 1000;
  let programs = 0;
  let completed = 0;
  let nextReport = 30;
  let generated = 0;
  let raw = 0;
  const rng = makeRandom(0x554e4954);
  while (elapsed() < seconds) {
    const seed = rng();
    const fixture = randomFixture(seed);
    const unbounded = (programs % 8) === 7;
    if (unbounded) {
      const words = new DataView(fixture.mem.buffer);
      for (let offset = 0; offset < fixture.mem.length; offset += 4) words.setUint32(offset, rng(), true);
      fixture.pc = rng() & ~3;
    }
    pair.setArch(fixture);
    programs++;
    const description = (unbounded ? 'random filled memory' : 'random generated program') + ', seed ' + seed;
    for (let i = 0; i < 320 && (unbounded || pair.emu.pc < fixture.end); i++) {
      if ((i & 63) === 63) pair.setKey(rng() & 255);
      pair.step(description);
      if (unbounded) raw++;
      else generated++;
      if ((i & 15) === 15 && elapsed() >= seconds) break;
    }
    if (unbounded || pair.emu.pc >= fixture.end) completed++;
    if (elapsed() >= nextReport) {
      console.log('Random progress:', JSON.stringify({ seconds: Math.floor(elapsed()), steps: pair.steps, programs }));
      nextReport += 30;
    }
  }
  return { steps: pair.steps, generated, raw, programs, completed, seconds: Math.round(elapsed() * 1000) / 1000 };
}
