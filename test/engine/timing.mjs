import assert from 'node:assert/strict';
import { assemble } from '../../src/asm.js';
import { GateMachine, CLOCK_LENGTHS } from '../../src/gatemachine.js';
import { analyzeTiming, phaseLengths } from '../../src/machine/timing.js';

export function timingTest() {
  const mem = new Uint8Array(0x20000);
  mem.set(assemble(`
    lui x1, 0x30
    lw x2, 4(x1)
    lbu x3, 0(x1)
    addi x4, x3, -32
    sra x5, x4, x3
    xor x6, x5, x2
    lui x7, 0x20
    sw x6, 0(x7)
    lui x7, 0x10
    sh x6, 3(x7)
    lhu x8, 3(x7)
    bne x8, x3, loop
    addi x8, x8, 1
  loop:
    addi x29, x29, 1
  done: jal x0, done
  `).bytes);
  const fast = new GateMachine(mem.slice(), { geometry: false, history: 0, rewind: false });
  const slow = new GateMachine(mem.slice(), { geometry: false, history: 0, rewind: false, pruneClosed: false });
  const bounds = analyzeTiming(fast.machine);
  assert.deepEqual(CLOCK_LENGTHS, phaseLengths(bounds));
  const seed = fast.getArch();
  seed.x[29] = -1;
  seed.cyc = 0xffffffe0;
  seed.kbd = 65;
  delete seed.mem;
  fast.setArch(seed);
  slow.setArch(seed);
  const maxLive = [0, 0, 0, 0];
  const phaseCount = 160;
  for (let p = 0; p < phaseCount; p++) {
    const phase = p & 3;
    const length = CLOCK_LENGTHS[phase];
    assert.equal(fast.stepPhase(), length);
    for (let t = 1; t <= length; t++) {
      const changed = slow.stepDelay();
      if (changed) maxLive[phase] = Math.max(maxLive[phase], t);
      assert.ok(!(slow.sim.val[slow.machine.clocks[0]] && slow.sim.val[slow.machine.clocks[1]]));
    }
    assert.equal(fast.time, slow.time);
    assert.deepEqual(fast.sim.val, slow.sim.val, `phase ${p}`);
    assert.equal(slow.sim.pending, 0, `steady at phase ${p}`);
    assert.ok(maxLive[phase] < length);
  }
  assert.deepEqual(fast.mem, slow.mem);
  assert.equal(slow.x[2], 0xffffffe5 | 0);
  return { bounds, lengths: CLOCK_LENGTHS, maxLive, phaseCount };
}
