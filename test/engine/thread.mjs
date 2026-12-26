import assert from 'node:assert/strict';
import { GateMachine } from '../../src/gatemachine.js';
import { Emu } from '../../src/emu.js';
import { assemble } from '../../src/asm.js';
import { loadPrograms } from '../../programs/load.mjs';
import { KeystrokeThread } from '../../programs/thread/tracker.js';

function shadowPair(rom) {
  const memory = new Uint8Array(0x20000);
  memory.set(rom.bytes);
  const gm = new GateMachine(memory, { geometry: false, history: 0 });
  const emu = new Emu(memory.slice());
  return { gm, emu, expected: new KeystrokeThread(emu) };
}

function validation(gate, actual, emu, expected, pc) {
  const where = `shadow at PC=0x${pc.toString(16)}`;
  assert.equal(gate.pc, emu.pc, where);
  assert.equal(gate.cyc, emu.cyc, where);
  assert.deepEqual(gate.x, emu.x, where);
  assert.deepEqual(gate.vram, emu.vram, where);
  assert.deepEqual(gate.mem, emu.mem, where);
  assert.equal(actual.pcMask, expected.pcMask, where);
  assert.deepEqual(actual.registers, expected.registers, where);
  assert.deepEqual(actual.ram, expected.ram, where);
  assert.deepEqual(actual.vram, expected.vram, where);
  for (let offset = 0; offset < 1024; offset++) {
    const actualPixel = gate.machine.vram[offset].reduce((byte, wire, bit) => byte | actual.mask[wire] << bit, 0);
    assert.equal(actualPixel, expected.vram[offset], `${where} pixel byte ${offset}`);
  }
}

export async function threadTest() {
  const { boot } = await loadPrograms();
  const { gm, emu, expected } = shadowPair(boot);
  for (let steps = 0; gm.pc !== boot.labels.key_wait; steps++) {
    assert.ok(steps < 1500);
    assert.equal(gm.stepInstr(), emu.step());
  }
  const armTime = gm.time;
  const actual = gm.armThread();
  expected.arm();
  gm.setKey(65);
  emu.kbd = 65;
  let first = true;
  let instructions = 0;
  let carryTested = false;
  const anchor = gm.getArch();
  const checkpoints = [];
  do {
    const pc = gm.pc;
    const eventStart = actual.events.length;
    const estimate = expected.step();
    let cycles;
    if (pc === boot.labels.tour_index) {
      gm.stepCycle();
      const arrival = [];
      while (gm.phaseIndex === 0) {
        gm.stepDelay();
        for (let bit = 7; bit <= 32; bit++) {
          if (actual.mask[gm.probes.carry[bit]] && !arrival.some(([position]) => position === bit)) {
            arrival.push([bit, gm.time]);
          }
        }
      }
      assert.deepEqual(arrival.map(([bit]) => bit), Array.from({ length: 26 }, (_, i) => i + 7));
      assert.ok(arrival[1][1] >= arrival[0][1]);
      for (let index = 2; index < arrival.length; index++) {
        assert.equal(arrival[index][1] - arrival[index - 1][1], 2, 'mark follows the two gates of each carry stage');
      }
      gm.stepInstr();
      cycles = 2;
      carryTested = true;
    } else cycles = actual.step().cycles;
    assert.equal(cycles, estimate.cycles);
    validation(gm, actual, emu, expected, pc);
    const roles = ['keyboard', 'operand', 'bus', 'register', 'branch', 'branch-select', 'memory', 'pixel'];
    const compare = ({ time, pc, word, ...event }) => event;
    const filtered = estimate.events.filter(event => roles.includes(event.type)).map(compare);
    const captured = actual.events.slice(eventStart).filter(event => roles.includes(event.type)).map(compare);
    const key = event => `${event.cycle}/${event.phase}/${event.type}/${event.bus ?? event.operand ?? event.address ?? ''}`;
    const order = (a, b) => key(a).localeCompare(key(b));
    assert.deepEqual(captured.slice().sort(order), filtered.sort(order), `events at PC=0x${pc.toString(16)}`);
    if (pc === boot.labels.tour_store && first) {
      assert.deepEqual(captured.filter(event => event.type === 'pixel').map(event => [event.x, event.y]), [[1, 0], [2, 0], [3, 0]]);
      first = false;
    }
    instructions++;
    if (instructions % 22 === 0 || gm.pc === boot.labels.key_wait) {
      checkpoints.push([gm.time, gm.sim.val.slice(), actual.mask.slice()]);
    }
    assert.ok(instructions < 250);
  } while (gm.pc !== boot.labels.key_wait);
  assert.ok(carryTested && !first);
  for (const [time, values, shadow] of [...checkpoints].reverse()) {
    gm.seekDelay(time);
    assert.deepEqual(gm.sim.val, values);
    assert.deepEqual(actual.mask, shadow);
  }
  gm.seekDelay(armTime - 1);
  assert.equal(gm.thread, null);
  gm.seekDelay(armTime);
  assert.equal(gm.thread, actual);
  assert.equal(gm.thread.key, null);
  gm.seekDelay(checkpoints.at(-1)[0]);
  assert.deepEqual(actual.mask, checkpoints.at(-1)[2]);
  const speed = {};
  for (const active of [false, true]) {
    const performanceMachine = new GateMachine(anchor.mem.slice(), { geometry: false, history: 0, rewind: false });
    performanceMachine.setArch({ ...anchor, mem: performanceMachine.mem });
    if (active) performanceMachine.armThread();
    performanceMachine.setKey(65);
    const start = performance.now();
    let cycles = 0;
    for (let i = 0; i < instructions; i++) cycles += performanceMachine.stepInstr();
    const ms = performance.now() - start;
    speed[active ? 'shadow' : 'values'] = {
      ms, cycles, cyclesPerSecond: Math.round(cycles * 1000 / ms),
      shadowEvaluations: performanceMachine.thread?.evaluations ?? 0,
      shadowPerCycle: Math.round((performanceMachine.thread?.evaluations ?? 0) / cycles),
    };
  }

  const directed = shadowPair(assemble(`
    lui x1, 0x30
    lb x2, 0(x1)
    lui x3, 0x10
    lui x4, 0x20
    sw x2, 1(x3)
    lh x5, 3(x3)
    andi x6, x2, 3
    add x7, x3, x6
    lbu x8, 0(x7)
    sh x5, 3(x4)
    sb x8, 4(x4)
    bne x8, x0, branch
    addi x31, x0, 1
  branch:
    sw x0, 1(x3)
    sh x0, 3(x4)
    andi x10, x6, 0
    la x11, destination
    add x11, x11, x10
    jalr x12, x11
    addi x31, x0, 5
  destination:
    addi x2, x0, 0
    lbu x13, 0(x1)
  done:
    jal x0, done
  `));
  const g = directed.gm;
  const e = directed.emu;
  const a = g.armThread();
  const t = directed.expected;
  g.setKey(0x81);
  e.kbd = 0x81;
  for (let index = 0; index < 25; index++) {
    const pc = g.pc;
    assert.equal(a.step().cycles, t.step().cycles);
    validation(g, a, e, t, pc);
  }
  return { instructions, directed: 25, rewindChecks: checkpoints.length, speed };
}
