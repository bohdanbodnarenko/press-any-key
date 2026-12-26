import assert from 'node:assert/strict';
import { GateMachine } from '../../src/gatemachine.js';
import { Emu } from '../../src/emu.js';
import { encode, INSTRUCTIONS } from '../../src/isa.js';
import { OracleAdapter } from './oracle-adapter.mjs';

export function randomSource(seed) {
  return () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return seed >>> 0;
  };
}

function sameState(machine, reference) {
  if (machine.pc !== reference.pc || machine.cyc !== reference.cyc || machine.kbd !== reference.kbd) return false;
  for (let reg = 0; reg < 32; reg++) if (machine.x[reg] !== reference.x[reg]) return false;
  return Buffer.compare(machine.mem, reference.mem) === 0
    && Buffer.compare(machine.vram, reference.vram) === 0;
}

function describe(m) {
  return { pc: m.pc, cyc: m.cyc, kbd: m.kbd, x: m.x };
}

class Lockstep {
  constructor() {
    this.gate = new GateMachine(undefined, { geometry: false, history: 0, rewind: false });
    this.emu = new Emu(new Uint8Array(0x20000));
    this.oracle = new OracleAdapter(new Uint8Array(0x20000));
    this.machines = [this.gate, this.emu, this.oracle];
    this.views = this.machines.map(m => new DataView(m.mem.buffer));
    this.steps = 0;
  }

  setState(state) {
    for (const m of this.machines) m.setArch(state);
  }

  setWord(addr, word) {
    for (const view of this.views) view.setUint32(addr & 0x1fffc, word, true);
  }

  step(word) {
    const { gate, emu, oracle } = this;
    const pc = gate.pc;
    if (word !== undefined) this.setWord(pc, word);
    const g = gate.stepInstr();
    const e = emu.step();
    const o = oracle.step();
    if (g !== e || g !== o || !sameState(gate, emu) || !sameState(gate, oracle)) {
      const context = `step=${this.steps} at ${pc.toString(16)} IR=${gate.ir.toString(16)}`;
      assert.equal(g, e, `Emu cycles ${context}`);
      assert.equal(g, o, `Oracle cycles ${context}`);
      for (const ref of [emu, oracle]) {
        const label = `${ref.constructor.name} ${context}`;
        assert.deepEqual(describe(gate), describe(ref), label);
        assert.deepEqual(gate.vram, ref.vram, label);
        assert.deepEqual(gate.mem, ref.mem, label);
      }
      assert.fail(context);
    }
    this.steps++;
    return g;
  }
}

export function directedCosim() {
  const lock = new Lockstep();
  const x = new Int32Array(32);
  const vram = new Uint8Array(1024);
  vram[1023] = 0xa5;
  let count = 0;
  const test = (w, { pc = 0x40, a = -0x80000000, b = 0x87654321, cyc = 0xfffffffd, kbd = 0x8f } = {}) => {
    x[1] = a;
    x[2] = b;
    lock.setState({ x, vram, pc, cyc, kbd });
    lock.setWord(0x10000, 0x80ff7f01);
    lock.setWord(0x200, 0x01ff807f);
    lock.step(pc & 0x20000 ? undefined : w);
    count++;
  };

  for (const [mnemonic, instruction] of Object.entries(INSTRUCTIONS)) {
    const branch = instruction.fmt === 'B';
    const load = instruction.fmt === 'L';
    const store = instruction.fmt === 'S';
    const shift = instruction.fmt === 'H';
    const options = { rd: 3, rs1: 1, rs2: 2, imm: shift ? 31 : 0 };
    if (branch || mnemonic === 'jal') options.imm = -6;
    if (load || store) options.imm = 3;
    const w = encode(mnemonic, options);
    test(w, { a: load || store ? 0xfffd0000 : -0x80000000 });
    if (branch) {
      for (const [a, b] of [[0, 0], [1, 0], [-1, 0], [0, -1]]) test(w, { a, b });
    }
    if (load || store) {
      for (const a of [0x200, 0xffff0000, 0x30004, 0x20000, 0x203fc]) test(w, { a });
      for (let lane = 0; lane < 4; lane++) test(w, { a: 0x10000 + lane - 3 });
    }
  }
  for (let opcode = 0; opcode < 128; opcode++) test((0xffffff80 | opcode) >>> 0);
  test(encode('addi', { rd: 7, rs1: 0, imm: 9 }), { pc: 0x10000 });
  test(0, { pc: 0x20000 });
  test(0, { pc: 0x30000, kbd: 0x6f });
  test(0, { pc: 0x30004, cyc: encode('addi', { rd: 7, rs1: 0, imm: 9 }) - 1 });
  test(0, { pc: 0xfffffffc });
  for (const mn of ['add', 'jalr', 'lb']) test(encode(mn, { rd: 1, rs1: 1, rs2: 2, imm: 0 }), { a: 0x10001 });
  test(encode('addi', { rd: 0, rs1: 1, imm: 0 }));
  return { count, mnemonics: Object.keys(INSTRUCTIONS).length };
}

export function randomCosim(limit = 1_000_000) {
  const lock = new Lockstep();
  const next = randomSource(0x1af3a72d);
  const opcodes = [0x03, 0x13, 0x17, 0x23, 0x33, 0x37, 0x63, 0x67, 0x6f];
  let raw = 0;
  let biased = 0;
  let memory = 0;
  let ram = 0;
  let video = 0;
  let rebases = 0;
  let cycles = 0;
  let evaluations = 0;
  const start = performance.now();
  for (let index = 0; index < limit; index++) {
    const { gate, emu, oracle } = lock;
    if ((gate.pc & 0x20000) || (index & 1023) === 0) {
      const state = gate.getArch();
      delete state.mem;
      state.pc = next() & ~0x20003;
      if ((index & 1023) === 0) {
        for (let reg = 1; reg < 32; reg++) state.x[reg] = next();
        for (let reg = 24; reg < 32; reg++) state.x[reg] = (next() & ~0x3ffff) | ((reg & 3) << 16) | 0x110;
      }
      lock.setState(state);
      rebases++;
    }
    if ((index & 31) === 0) {
      const key = next() & 255;
      gate.kbd = key;
      emu.kbd = key;
      oracle.kbd = key;
    }
    let word = next();
    const mix = index % 10;
    if (mix < 4) raw++;
    else if (mix < 8) {
      word = (word & ~127) | opcodes[next() % opcodes.length];
      biased++;
    } else {
      const rs1 = 24 + (next() & 7);
      const base = gate.x[rs1];
      const offset = (next() & 0x3ff) - (base & 0x3ff);
      // Stay in the selected base's device region while covering every lane.
      if (mix === 8) word = (offset << 20) | (rs1 << 15) | (word & 0x7f80) | 0x03;
      else word = ((offset & 0xfe0) << 20) | (word & 0x01f07000)
        | (rs1 << 15) | ((offset & 31) << 7) | 0x23;
      memory++;
    }
    const ramVersion = gate.ramVersion;
    const vramGen = gate.vramGen;
    const before = gate.sim.evaluations;
    cycles += lock.step(word);
    evaluations += gate.sim.evaluations - before;
    if (gate.ramVersion !== ramVersion) ram++;
    if (gate.vramGen !== vramGen) video++;
  }
  const ms = performance.now() - start;
  return { count: lock.steps, raw, biased, memory, ram, video, rebases, cycles,
    evalsPerCycle: cycles ? Math.round(evaluations / cycles) : 0,
    cyclesPerSecond: Math.round(cycles * 1000 / ms), ms };
}
