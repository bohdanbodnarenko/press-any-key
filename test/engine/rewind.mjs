import assert from 'node:assert/strict';
import { assemble } from '../../src/asm.js';
import { CLOCK_PERIOD, GateMachine } from '../../src/gatemachine.js';

export function rewindTest() {
  const rom = assemble(`
    lui x10, 0x30
    lui x11, 0x10
    lui x12, 0x20
  again:
    lbu x1, 0(x10)
    addi x2, x2, 1
    sw x2, 0(x11)
    sb x1, 0(x12)
    jal x0, again
  `).bytes;
  const mem = new Uint8Array(0x20000);
  mem.set(rom);
  const m = new GateMachine(mem, { geometry: false, history: 0 });
  const landmarks = new Map();
  const remember = () => landmarks.set(m.time, {
    val: m.sim.val.slice(), mem: m.mem.slice(), phase: m.phase, kbd: m.kbd,
  });
  for (let cycle = 0; cycle < 2150; cycle++) {
    if (cycle % 91 === 0) m.setKey((cycle % 26) + 65);
    if (cycle === 150 || cycle === 151 || cycle === 940 || cycle === 1850 || cycle === 2149) {
      remember();
      for (let delay = 0; delay < 15; delay++) {
        m.stepDelay();
        remember();
      }
      m.stepPhase();
    }
    if (cycle === 1860) {
      m.stepDelay();
      m.setKey(0);
    }
    m.stepCycle();
  }
  remember();
  const tip = m.time;
  assert.equal(tip, 2150 * CLOCK_PERIOD);
  assert.equal(m.rewindStart, tip - 2000 * CLOCK_PERIOD);
  assert.throws(() => m.seekDelay(m.rewindStart - 1), RangeError);
  function check(t, expected) {
    assert.equal(m.time, t);
    assert.deepEqual(m.sim.val, expected.val, `all nets at delay ${t}`);
    assert.deepEqual(m.mem, expected.mem, `RAM at delay ${t}`);
    assert.equal(m.phase, expected.phase);
    assert.equal(m.kbd, expected.kbd);
  }
  // Replay in each direction, including times between clock boundaries.
  for (const [t, expected] of [...landmarks].reverse()) {
    m.seekDelay(t);
    check(t, expected);
  }
  for (const [t, expected] of landmarks) {
    while (m.time + m.phaseRemaining <= t) m.stepPhase();
    while (m.time < t) m.stepDelay();
    check(t, expected);
  }
  const branch = 2000 * CLOCK_PERIOD;
  m.seekDelay(branch);
  m.setKey(123);
  assert.equal(m.rewindEnd, branch);
  m.stepCycle();
  assert.equal(m.kbd, 123);
  m.seekDelay(branch);
  m.stepCycle();
  assert.equal(m.kbd, 123);
  m.stepBackDelay();
  assert.equal(m.time, branch + CLOCK_PERIOD - 1);
  m.reset();
  assert.equal(m.time, 0);
  assert.equal(m.cycle, 0);
  assert.equal(m.pc, 0);
  assert.equal(m.kbd, 0);
  assert.ok(m.vram.every(bit => bit === 0));
  assert.ok(mem.subarray(0x10000).every(byte => byte === 0));
  assert.deepEqual(mem.subarray(0, rom.length), rom);
  return { cycles: 2000, landmarks: landmarks.size };
}
