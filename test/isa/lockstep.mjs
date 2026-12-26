import assert from 'node:assert/strict';
import { assemble } from '../../src/asm.js';
import { decode } from '../../src/decode.js';
import { Emu } from '../../src/emu.js';
import { assemble as assembleReference } from '../../oracle/asm.mjs';
import { sameTrace } from '../../oracle/compare.mjs';
import { generate, makeRandom } from '../../oracle/gen-random.mjs';
import { create } from '../../oracle/rv32i-ref.mjs';

const RAM = 0x10000;
const SENTINELS = new Map([[0x73, 'ecall'], [0x100073, 'breakpoint']]);

const widthMask = (width) => 0xffffffff >>> (32 - width * 8);
const read = (memory, at, width) => {
  let value = 0;
  for (let i = 0; i < width; i++) value |= memory[at + i] << (8 * i);
  return value >>> 0;
};
function write(memory, at, width, value) {
  for (let i = 0; i < width; i++) memory[at + i] = value >>> (8 * i);
}

function checkRegisters(actual, expected, context) {
  for (let i = 0; i < 32; i++) {
    if ((actual[i] >>> 0) !== expected[i]) {
      assert.equal(actual[i] >>> 0, expected[i], context() + ' x' + i);
    }
  }
}

function generatedPrograms() {
  const memory = new Uint8Array(0x20000);
  const view = new DataView(memory.buffer);
  const emu = new Emu(memory);
  const referenceRam = Buffer.alloc(192);
  const lanternRam = Buffer.from(memory.buffer, RAM, referenceRam.length);
  const reference = create({
    memorySize: 1216,
    onLoad(address, width) {
      const at = address - RAM;
      assert.ok(at >= 0 && at + width <= referenceRam.length);
      return read(referenceRam, at, width);
    },
    onStore(address, width, value) {
      const at = address - RAM;
      assert.ok(at >= 0 && at + width <= referenceRam.length);
      write(referenceRam, at, width, value);
      return true;
    },
  });
  // The generator targets flat RAM at 1024. Give both machines the same replacement
  // prologue, pointing at Lantern RAM. All code addresses and displacements stay fixed.
  const prologue = assemble('lui x1, 0x10').bytes;
  assert.deepEqual(prologue, assembleReference('lui x1, 0x10').image);

  const seeds = 9000;
  let steps = 0;
  let firstPassMatches = 0;
  let liLayoutDifferences = 0;
  let systemDifferences = 0;
  let bytes = 0;

  for (let seed = 0; seed < seeds; seed++) {
    const program = generate(seed);
    let actual = assemble(program.source);
    let expected = { image: program.image, labels: null };
    if (Buffer.from(actual.bytes.buffer).equals(Buffer.from(expected.image.buffer))) {
      firstPassMatches++;
    } else {
      // In the generator, only a constant with 12 zero low bits can use a shorter
      // expansion here. Express that single LUI directly and compare the whole program again.
      let found = 0;
      const source = program.source.replace(/^li (x\d+), (\d+)$/gm, (line, reg, literal) => {
        const value = Number(literal);
        if ((value & 0xfff) !== 0 || (value | 0) === 0) return line;
        found++;
        return 'lui ' + reg + ', ' + (value >>> 12);
      });
      assert.ok(found > 0, 'unexplained assembler mismatch, seed ' + seed);
      liLayoutDifferences += found;
      actual = assemble(source);
      expected = assembleReference(source);
      assert.deepEqual(actual.bytes, expected.image, 'assembler bytes, seed ' + seed);
      assert.deepEqual(actual.labels, expected.labels, 'assembler labels, seed ' + seed);
    }
    bytes += actual.bytes.length;

    const image = expected.image.slice();
    image.set(prologue);
    memory.set(actual.bytes);
    memory.set(prologue);
    emu.reset();
    const data = image.subarray(1024);
    lanternRam.set(data);
    referenceRam.set(data);
    reference.reset(image);

    let terminated = false;
    let cyc = 0;
    for (let i = 0; i < program.maxSteps; i++) {
      const pc = emu.pc;
      const instruction = view.getUint32(pc, true);
      const ctx = () => 'seed ' + seed + ', step ' + i + ', PC ' + pc + ', word 0x' + instruction.toString(16);
      const d = decode(instruction);
      const isStore = d.kind === 'STORE';
      const memAddress = isStore ? (emu.x[d.rs1] + d.imm) >>> 0 : null;
      const memValue = isStore ? (emu.x[d.rs2] & widthMask(d.width)) >>> 0 : null;
      const elapsed = emu.step();
      const trace = reference.step();
      const state = reference.getState();
      const op = instruction & 127;
      const cycles = [3, 0x23, 0x63].includes(op) ? 3 : 2;
      cyc += cycles;
      if (elapsed !== cycles || emu.cyc !== cyc) assert.fail('cycle mismatch, ' + ctx());
      steps++;

      const dest = d.write && d.rd ? d.rd : null;
      const candidate = {
        pc, instruction, rd: dest, value: dest === null ? null : emu.x[dest] >>> 0,
        memAddress, memSize: isStore ? d.width : null, memValue, nextPc: emu.pc, trap: null,
      };
      if (SENTINELS.has(instruction)) {
        const cause = seed % 2 ? 'breakpoint' : 'ecall';
        assert.equal(SENTINELS.get(instruction), cause, ctx());
        assert.deepEqual(trace.trap, { cause, tval: cause === 'ecall' ? 0 : pc }, ctx());
        assert.equal(state.pc, pc, ctx());
        assert.equal(emu.pc, pc + 4, ctx());
        // The trace diverges only at this terminal step. Check the other fields unchanged.
        candidate.trap = trace.trap;
        candidate.nextPc = pc;
        systemDifferences++;
        terminated = true;
      } else if (trace.trap || emu.pc !== state.pc) {
        assert.fail(JSON.stringify({ failure: ctx(), candidate, trace }));
      }

      if (!sameTrace(candidate, trace)) assert.deepEqual(candidate, trace, ctx());
      checkRegisters(emu.x, state.registers, ctx);
      if (!lanternRam.equals(referenceRam)) assert.deepEqual(lanternRam, referenceRam, ctx());
      if (terminated) break;
    }
    assert.ok(terminated, 'generated program exceeded its step bound, seed ' + seed);
  }
  assert.ok(steps >= 1_000_000);
  return { seeds, steps, firstPassMatches, liLayoutDifferences, systemDifferences, bytes };
}

// Encode a reserved word as the corresponding base instruction under Lantern's
// don't-cares. The oracle executes the resulting instruction with its own RV32I decoder.
function baseWord(word) {
  const op = word & 127;
  const f3 = (word >>> 12) & 7;
  switch (op) {
    case 0x37:
    case 0x17:
      return word >>> 0;
    case 0x6f:
      return (word & ~(1 << 21)) >>> 0; // target bit 1 is dropped
    case 0x67:
      return (word & ~(7 << 12)) >>> 0;
    case 0x63:
      return (word & ~((1 << 8) | (f3 < 4 ? 2 << 12 : 0))) >>> 0;
    case 0x33:
      return (word & (f3 === 0 || f3 === 5 ? 0x41ffffff : 0x01ffffff)) >>> 0;
    case 0x13:
      if (f3 === 1) return word & 0x01ffffff;
      if (f3 === 5) return word & 0x41ffffff;
      return word >>> 0;
    case 0x03: {
      // Present an aligned address of 0 to the reference; its hook services the real word/lane.
      const canonical = (f3 & 2) ? 2 : f3;
      return (word & 0xfff) | (canonical << 12);
    }
    case 0x23:
      return (word & 0x01f0007f) | (Math.min(2, f3 & 3) << 12);
    default:
      return 0x00000013;
  }
}

function rawWords() {
  const memory = new Uint8Array(0x20000);
  const view = new DataView(memory.buffer);
  const emu = new Emu(memory);
  const reference = create({
    memorySize: 8,
    onLoad(_address, width) {
      assert.equal(width, access.width);
      return access.dataValue;
    },
    onStore(_address, width, value) {
      assert.equal(width, access.width);
      store = value;
      return true;
    },
  });
  const regs = new Uint32Array(32);
  const refState = { pc: 4, registers: regs, memory: new Uint8Array(8) };
  const random = makeRandom(0x4c414e54);
  const opcodes = [0x03, 0x13, 0x17, 0x23, 0x33, 0x37, 0x63, 0x67, 0x6f];
  const coverage = new Set();
  const trials = 100_000;
  let translated = 0;
  let jalrRounding = 0;
  let droppedTargetBit = 0;
  const loadsByRegion = [0, 0, 0, 0];
  const storesByRegion = [0, 0, 0, 0];
  let access;
  let store;

  for (let i = 0; i < trials; i++) {
    let word = random();
    if (i & 1) word = ((word & ~127) | opcodes[random() % opcodes.length]) >>> 0;
    const op = word & 127;
    const f3 = (word >>> 12) & 7;
    const dest = (word >>> 7) & 31;
    const r1 = (word >>> 15) & 31;
    const r2 = (word >>> 20) & 31;
    const isLoad = op === 3;
    const isStore = op === 0x23;
    const cycles = isLoad || isStore || op === 0x63 ? 3 : 2;
    for (let r = 1; r < 32; r++) regs[r] = random();

    const cyc = random();
    const kbd = random() & 255;
    emu.pc = refState.pc;
    emu.cyc = cyc;
    emu.kbd = kbd;
    access = null;
    store = null;

    if (isLoad || isStore) {
      const imm = isLoad ? word >> 20 : ((word >> 25) << 5) | dest;
      const address = (regs[r1] + imm) >>> 0;
      const region = (address >>> 16) & 3;
      const width = Math.min(4, 1 << (f3 & 3));
      const offset = (address & 3) & -width;
      const at = region === 2 ? address & 0x3fc : address & 0x1fffc;
      const data = region === 2 ? emu.vram : memory;
      const fill = random();
      if (region !== 3) write(data, at, 4, fill);
      const readWord = region < 2 ? (at === emu.pc ? word : fill)
        : region === 2 ? 0 : (address & 4) ? (cyc + 3) >>> 0 : kbd;
      access = { width, offset, at, region, data, old: region < 2 && at === emu.pc ? word : fill,
        load: isLoad, dataValue: readWord >>> (8 * offset) };
      if (isLoad) loadsByRegion[region]++;
      else storesByRegion[region]++;
    }
    // Keep word and data roles explicit even if an effective address hits the fetch word.
    view.setUint32(emu.pc, word, true);
    const normalized = baseWord(word);
    write(refState.memory, refState.pc, 4, normalized);
    reference.setState(refState);
    emu.x.set(regs);

    if (normalized !== word) translated++;
    if ((op === 0x6f || op === 0x63) && ((word ^ normalized) & (op === 0x6f ? 1 << 21 : 1 << 8))) {
      droppedTargetBit++;
    }
    coverage.add((op << 4) | ((word >>> 27) & 8) | f3);

    const trace = reference.step();
    const expected = reference.getState();
    let expectedPc = expected.pc;
    const ctx = () => 'raw trial ' + i + ', word 0x' + word.toString(16);
    if (trace.trap) {
      assert.equal(op, 0x67, ctx());
      assert.equal(trace.trap.cause, 'instruction-address-misaligned', ctx());
      expectedPc = (trace.trap.tval & ~3) >>> 0;
      if (dest) expected.registers[dest] = refState.pc + 4;
      jalrRounding++;
    }
    if (emu.step() !== cycles || emu.cyc !== ((cyc + cycles) >>> 0)) {
      assert.fail('cycle mismatch, ' + ctx());
    }
    if (emu.pc !== expectedPc) assert.equal(emu.pc, expectedPc, ctx());
    checkRegisters(emu.x, expected.registers, ctx);

    if (access && access.region !== 3) {
      let expectedWord = access.old;
      if (!access.load && (access.region === 1 || access.region === 2)) {
        assert.notEqual(store, null);
        const mask = widthMask(access.width) << (8 * access.offset);
        expectedWord = (expectedWord & ~mask) | (store << (8 * access.offset));
      }
      const actual = read(access.data, access.at, 4);
      if (actual !== (expectedWord >>> 0)) assert.equal(actual, expectedWord >>> 0, ctx() + ' memory');
    }
  }
  assert.equal(coverage.size, 128 * 8 * 2);
  return { trials, patterns: coverage.size, translated, jalrRounding, droppedTargetBit, loadsByRegion, storesByRegion };
}

export function lockstep() {
  return { generated: generatedPrograms(), raw: rawWords() };
}
