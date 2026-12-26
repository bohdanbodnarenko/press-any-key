// The runtime keeps one machine across two models. This checks that what the page does every frame
// (fast model, copy into the gates, one instruction through the gates, copy back; switching models
// when the reader pauses, steps, steps back or changes speed; keys; winding back to a key) never
// makes the machine differ from a plain emulator given the same keys at the same instructions.
//   node test/lead/runtime.test.mjs [frames]
import { strict as assert } from 'node:assert';
import { createRuntime, TICK_BUDGET_MS } from '../../src/runtime.js';
import { Emu } from '../../src/emu.js';
import { assemble } from '../../src/asm.js';
import { programSource } from '../../programs/load.mjs';

const FRAMES = Number(process.argv[2] || 3000);
const programs = {};
for (const name of ['boot', 'monitor', 'game', 'automaton']) programs[name] = { source: programSource(name) };

let seed = 12345;
const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };

function same(rt, ref, what) {
  const a = rt.mode === 'gate' ? rt.gm.getArch() : rt.emu.getArch();
  assert.equal(a.pc >>> 0, ref.pc >>> 0, what + ': pc');
  assert.equal(a.cyc >>> 0, ref.cyc >>> 0, what + ': cycle counter');
  for (let r = 0; r < 32; r++) assert.equal(a.x[r] | 0, ref.x[r] | 0, `${what}: x${r}`);
  for (let i = 0; i < 1024; i++) if (a.vram[i] !== ref.vram[i]) assert.fail(`${what}: video byte ${i}`);
}

// 1. Real time with keys, against a reference emulator that gets each key at the same cycle count.
{
  const rt = createRuntime({ programs, start: 'boot' });
  const tr = rt.transport;
  const { bytes } = assemble(programs.boot.source);
  const mem = new Uint8Array(0x20000);
  mem.set(bytes);
  const ref = new Emu(mem);
  const log = [];
  rt.onKeyApplied = (cyc, code) => log.push([cyc >>> 0, code]);
  const follow = (what) => {
    // Bring the reference to the runtime's cycle count, applying each key at the cycle it was applied.
    const cyc = rt.mode === 'gate' ? rt.gm.cyc : rt.emu.cyc;
    for (let guard = 0; ; guard++) {
      while (log.length && log[0][0] === ref.cyc) ref.kbd = log.shift()[1];
      if (ref.cyc === cyc) break;
      ref.step();
      if (guard > 1000000) assert.fail(what + ': reference ran away');
    }
    same(rt, ref, what);
  };
  let keys = 0, pauses = 0, replayed = 0, down = 0, worst = 0;
  for (let f = 0; f < FRAMES; f++) {
    if (f > 30 && rnd(25) === 0) {
      down = down ? 0 : 33 + rnd(90);
      rt.key(down);
      if (down) keys++;
    }
    tr.tick(1 / 60);
    follow('frame ' + f);
    if (f > 40 && f % 37 === 0) {
      // Pause from real time: the gates are wound back about a frame and replayed.
      const t0 = performance.now();
      tr.pause();
      worst = Math.max(worst, performance.now() - t0);
      assert.equal(rt.mode, 'gate');
      assert.equal(rt.gm.cyc, rt.emu.cyc, 'pause: the gates arrive at the fast model\'s cycle');
      follow('pause at frame ' + f);
      pauses++;
      if (tr.canBack) {
        replayed++;
        const x = rt.gm.x.slice(), pc = rt.gm.pc, cyc = rt.gm.cyc;
        tr.back('instr'); tr.back('instr'); tr.back('instr');
        assert.ok(rt.gm.cyc < cyc, 'stepping back right after a pause goes back');
        rt.runUntil((r) => r.gm.atInstructionBoundary && r.gm.cyc === cyc, 4000);
        assert.equal(rt.gm.pc, pc, 'back and forward after a pause: pc');
        assert.deepEqual(rt.gm.x, x, 'back and forward after a pause: registers');
      }
      tr.setSpeed(5); tr.play();
    }
  }
  assert.ok(replayed > pauses / 2, 'most pauses can be stepped back from');
  console.log(`real time: ${FRAMES} frames, ${keys} keys, ${rt.emu.cyc} cycles: equal to the reference after every frame; ${pauses} pauses (${replayed} with history, slowest ${worst.toFixed(1)} ms) equal to the reference`);
}

// 1b. Typing: presses and releases back to back, nothing lost, the same letter twice included.
{
  const rt = createRuntime({ programs, start: 'boot' });
  const tr = rt.transport;
  for (let f = 0; f < 40; f++) tr.tick(1 / 60);
  const text = 'hello book';
  for (const ch of text) { rt.key(ch.charCodeAt(0)); rt.key(0); }
  assert.equal(rt.pendingKeys > 0, true, 'keys wait in the queue');
  for (let f = 0; f < 30; f++) tr.tick(1 / 60);
  assert.equal(rt.typed, text, 'every key typed with no gap was read by the program');
  assert.equal(rt.pendingKeys, 0);
  // The same while stepping slowly in the gate model.
  tr.pause();
  for (const ch of 'aab') { rt.key(ch.charCodeAt(0)); rt.key(0); }
  tr.setSpeed(4); tr.play();
  for (let f = 0; f < 60; f++) tr.tick(1 / 60);
  assert.equal(rt.typed, text + 'aab', 'keys queued while paused are read in order when time runs');
  console.log(`typing: "${text}" then "aab" with zero gaps and across a pause: all ${rt.typed.length} characters read in order`);
}

// 2. Mode changes at arbitrary moments: pause, step, back, speeds; then compare with a replay.
{
  const rt = createRuntime({ programs, start: 'boot' });
  const { bytes } = assemble(programs.boot.source);
  const mem = new Uint8Array(0x20000);
  mem.set(bytes);
  const ref = new Emu(mem);
  const tr = rt.transport;
  let switches = 0, backs = 0;
  const catchUp = (what) => {
    // Only comparable at an instruction boundary: finish the instruction in the gate model first.
    if (rt.mode === 'gate') rt.runUntil((r) => r.gm.atInstructionBoundary, 64);
    const cyc = rt.mode === 'gate' ? rt.gm.cyc : rt.emu.cyc;
    let guard = 0;
    while (ref.cyc !== cyc) { ref.step(); if (++guard > 2000000) assert.fail(what + ': reference ran away'); }
    same(rt, ref, what);
  };
  for (let i = 0; i < 400; i++) {
    const action = rnd(9);
    if (action === 0) { tr.setSpeed(5); tr.play(); for (let k = 0; k < 3; k++) tr.tick(1 / 60); }
    else if (action === 1) { tr.pause(); }
    else if (action === 2) { tr.step('instr'); }
    else if (action === 3) { for (let k = rnd(9); k >= 0; k--) tr.step('phase'); }
    else if (action === 4) { for (let k = rnd(60); k >= 0; k--) tr.step('delay'); }
    else if (action === 5) { tr.setSpeed(rnd(5)); tr.play(); for (let k = 0; k < 4; k++) tr.tick(1 / 60); }
    else if (action === 6 && tr.canBack) {
      // Step back, then forward again: the machine must come to the same place as before.
      tr.step('instr'); tr.step('instr');
      rt.runUntil((r) => r.gm.atInstructionBoundary, 64);
      const pc = rt.gm.pc, cyc = rt.gm.cyc, x = rt.gm.x.slice();
      tr.back('instr'); tr.back('phase'); tr.back('delay');
      rt.runUntil((r) => r.gm.atInstructionBoundary && r.gm.cyc === cyc, 4000);
      assert.equal(rt.gm.pc, pc, 'back and forward: pc');
      assert.deepEqual(rt.gm.x, x, 'back and forward: registers');
      backs++;
    } else { tr.setSpeed(3); tr.play(); tr.tick(0.05); }
    switches++;
    catchUp('action ' + i + ' kind ' + action);
  }
  console.log(`mode changes: ${switches} random actions (${backs} back-and-forward), machine equal to the reference after each`);
}

// 2b. The stepping budget: at "a tenth" a frame that arrives late (dt 0.1 s asks for 100 clock ticks
// through the gates) must not be answered with one long frame. The steps not taken are dropped, and
// the machine is still exactly the reference at whatever tick it reached. The clock is a counter here
// (one millisecond per reading), so the result is the same on any computer and under any load.
{
  const rt = createRuntime({ programs, start: 'boot' });
  const tr = rt.transport;
  const { bytes } = assemble(programs.boot.source);
  const mem = new Uint8Array(0x20000);
  mem.set(bytes);
  const ref = new Emu(mem);
  assert.equal(rt.tickBudgetMs, 0, 'no budget unless the page asks for one');
  for (let f = 0; f < 20; f++) tr.tick(1 / 60);
  tr.setSpeed(4); tr.play();
  assert.equal(tr.speeds[tr.speedIndex].id, 'tenth');
  const start = rt.gm.cyc;
  tr.tick(0.1);
  const free = rt.gm.cyc - start;
  assert.equal(free, 100, 'without a budget a late frame runs all its 100 clock ticks');
  assert.equal(rt.shortFrames, 0, 'without a budget nothing is cut short');
  let ms = 0;
  rt.clock = () => ms++;
  rt.tickBudgetMs = TICK_BUDGET_MS;
  const before = rt.gm.cyc;
  for (let f = 0; f < 20; f++) tr.tick(0.1);
  const ran = rt.gm.cyc - before;
  // Read every fourth step, one millisecond a reading: the fifth reading is past 4 ms, so 20 steps.
  assert.equal(ran, 20 * 20, 'each late frame took exactly the steps its budget allows');
  assert.equal(rt.shortFrames, 20);
  // The budget may stop in the middle of an instruction: comparable only at its end.
  tr.pause();
  rt.runUntil((r) => r.gm.atInstructionBoundary, 64);
  let guard = 0;
  while (ref.cyc !== rt.gm.cyc) { ref.step(); if (++guard > 2000000) assert.fail('budget: reference ran away'); }
  same(rt, ref, 'after late frames at a tenth');
  console.log(`budget: a late frame at a tenth runs ${free} clock ticks without a budget and 20 with one (${TICK_BUDGET_MS} ms, counted clock); 20 frames cut short, machine equal to the reference`);
}
// 3. Wind back to a key and follow it: same pixels as the first time.
{
  const rt = createRuntime({ programs, start: 'boot' });
  const tr = rt.transport;
  for (let f = 0; f < 40; f++) tr.tick(1 / 60);
  for (const ch of ['a', 'K', '7', '~']) {
    const code = ch.charCodeAt(0);
    rt.key(code);
    tr.tick(1 / 60);
    rt.key(0);
    for (let f = 0; f < 12; f++) tr.tick(1 / 60);
    const first = rt.emu.vram.slice();
    assert.equal(rt.rewindToKey(), code, 'rewind returns the key');
    assert.equal(rt.mode, 'gate');
    rt.key(code);
    rt.key(0);
    const met = rt.runUntil((r) => r.thread.events.some((e) => e.type === 'pixel'), 20000);
    assert.ok(met, `key ${ch}: the gate-level thread reached a pixel`);
    assert.ok(rt.keyInfo.readCycle >= 0 && rt.keyInfo.pixelCycle > rt.keyInfo.readCycle, 'read then pixel');
    const pix = rt.thread.events.find((e) => e.type === 'pixel');
    assert.ok(rt.accent[rt.gm.machine.vram[pix.address & 1023][pix.bit]], 'the pixel latch is marked');
    // Let the glyph finish at real time and compare the screen with the first run.
    tr.setSpeed(5); tr.play();
    for (let f = 0; f < 12; f++) tr.tick(1 / 60);
    assert.deepEqual(rt.emu.vram, first, `key ${ch}: same screen after following it`);
    let amber = 0;
    for (let i = 0; i < 1024; i++) for (let b = 0; b < 8; b++) amber += rt.accent[rt.gm.machine.vram[i][b]];
    assert.ok(amber > 0, 'the glyph stays marked');
    console.log(`key ${ch}: applied at cycle ${rt.keySnapshot.arch.cyc}, read after ${rt.keyInfo.readCycle - rt.keyInfo.appliedCycle} cycles, first pixel after ${rt.keyInfo.pixelCycle - rt.keyInfo.appliedCycle}; ${amber} marked pixels; screen equal`);
  }
}
console.log('RUNTIME OK');
