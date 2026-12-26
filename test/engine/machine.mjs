import assert from 'node:assert/strict';
import { assemble } from '../../src/asm.js';
import { Emu } from '../../src/emu.js';
import { GateMachine } from '../../src/gatemachine.js';
import { loadPrograms } from '../../programs/load.mjs';
import { randomSource } from './cosim.mjs';

function sameArch(a, b) {
  assert.equal(a.pc, b.pc);
  assert.equal(a.cyc, b.cyc);
  assert.equal(a.kbd, b.kbd);
  assert.deepEqual(a.x, b.x);
  assert.deepEqual(a.vram, b.vram);
  assert.deepEqual(a.mem, b.mem);
}

export async function romTest() {
  const cases = {
    boot: ['key_wait', [65, 65, 0, 9, 0, 27, 0, 32]],
    monitor: ['key_wait', [72, 105, 0, 13, 0, 33, 0, 8]],
    game: ['game_wait', [68, 0, 65, 0, 68, 0, 27, 0]],
    automaton: ['ca_wait', [32, 0, 78, 0, 82, 0, 78, 0, 83, 0]],
  };
  const roms = await loadPrograms();
  const results = {};
  for (const [program, [wait, keys]] of Object.entries(cases)) {
    const rom = roms[program];
    const mem = new Uint8Array(0x20000);
    mem.set(rom.bytes);
    const gate = new GateMachine(mem, { geometry: false, history: 0, rewind: false, measure: true });
    const emu = new Emu(mem.slice());
    const initial = gate.getArch();
    if (program === 'automaton') {
      initial.cyc = 0xfffff800;
      gate.setArch(initial);
      emu.setArch({ ...initial, mem: emu.mem });
    }
    const before = gate.sim.evaluations;
    const byGate = gate.sim.gateEvaluations.slice();
    const start = performance.now();
    let instructions = 0;
    let cycles = 0;
    function step() {
      const num = gate.stepInstr();
      assert.equal(num, emu.step(), program);
      sameArch(gate, emu);
      instructions++;
      cycles += num;
    }
    function until(label) {
      const pc = rom.labels[label];
      assert.notEqual(pc, undefined, label);
      for (let i = 0; gate.pc !== pc; i++) {
        if (i === 6000) throw new Error(`${program} did not reach ${label}`);
        step();
      }
    }
    until(wait);
    assert.ok(gate.vram.some(pixel => pixel !== 0) || program === 'monitor');
    for (const key of keys) {
      const at = gate.pc;
      gate.setKey(key);
      emu.kbd = key;
      step();
      if (program === 'boot' && key === 9) until('game_wait');
      else if (program === 'boot' && key === 27) until('key_wait');
      else if (at === rom.labels[wait]) until(wait);
      else until('game_wait');
    }
    const ms = performance.now() - start;
    assert.ok((gate.sim.evaluations - before) / cycles < 3000, `${program} gate budget`);
    const counts = {};
    function record(block) {
      let count = 0;
      for (let gateId = block.gateStart; gateId < block.gateStart + block.gateCount; gateId++) {
        count += gate.sim.gateEvaluations[gateId] - byGate[gateId];
      }
      counts[block.id] = Math.round(count / cycles);
      for (const child of block.children) record(child);
    }
    record(gate.netlist.blocks);
    results[program] = { instructions, cycles, evals: (gate.sim.evaluations - before) / cycles,
      cyclesPerSecond: Math.round(cycles * 1000 / ms), byBlock: counts };
  }
  return results;
}

export function handoverTest() {
  const mem = new Uint8Array(0x20018).subarray(24);
  mem.set(assemble(`
      lui x20, 0x1
      slli x20, x20, 4
      lui x21, 0x2
      slli x21, x21, 4
      lui x22, 0x3
      slli x22, x22, 4
  loop:
      lw x1, 4(x22)
      lbu x2, 0(x22)
      add x3, x1, x2
      sw x3, 1(x20)
      sh x3, 3(x21)
      lw x5, 0(x20)
      bne x5, x3, 4
      jal x6, loop
  `).bytes);
  const gate = new GateMachine(mem, { geometry: false, history: 0 });
  const emu = new Emu(mem);
  const reference = new Emu(mem.slice());
  const start = gate.getArch();
  start.pc = 3;
  start.cyc = 0xffffff9a;
  for (let byte = 0; byte < start.vram.length; byte++) start.vram[byte] = byte ^ (byte >> 5);
  const next = randomSource(0x82319);
  for (let reg = 0; reg < start.x.length; reg++) start.x[reg] = next();
  gate.setArch(start);
  reference.setArch({ ...gate.getArch(), mem: reference.mem });
  assert.equal(gate.x[0], 0);
  assert.equal(gate.getArch().mem, mem);
  let switched = 0;
  let machine = gate;
  for (let i = 0; i < 500; i++) {
    if ((next() & 7) === 0) {
      const other = machine === gate ? emu : gate;
      other.setArch(machine.getArch());
      sameArch(other, reference);
      machine = other;
      switched++;
    }
    const key = next() & 255;
    machine.kbd = key;
    reference.kbd = key;
    assert.equal(machine === gate ? gate.stepInstr() : emu.step(), reference.step());
    sameArch(machine, reference);
  }
  if (machine === emu) gate.setArch(emu.getArch());
  gate.getArch().vram[0] ^= 0xff;
  sameArch(gate, reference);
  gate.stepDelay();
  assert.throws(() => gate.getArch(), /state F before φ1/);
  assert.throws(() => gate.setArch(start), /state F before φ1/);
  const replacement = gate.mem.slice();
  gate.stepInstr();
  gate.setArch({ ...gate.getArch(), mem: replacement });
  assert.equal(gate.mem, replacement);
  gate.setKey(0x95);
  emu.setArch(gate.getArch());
  assert.equal(emu.kbd, 0x95);
  assert.equal(gate.kbd, reference.kbd);
  gate.stepInstr();
  assert.equal(gate.kbd, emu.kbd);
  return { instructions: 500, switches: switched };
}
