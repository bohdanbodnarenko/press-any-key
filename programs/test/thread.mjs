import assert from 'node:assert/strict';
import { KeystrokeThread } from '../thread/tracker.js';

const phases = { phi1: 0, phi2: 1 };

function step(thread) {
  const { cpu } = thread;
  const pc = cpu.pc;
  const cyc = cpu.cyc;
  const trace = thread.step();
  assert.equal(trace.pc, pc);
  assert.equal(trace.startCycle >>> 0, cyc);
  assert.equal(trace.endCycle >>> 0, cpu.cyc);
  assert.equal(trace.cycles, (cpu.cyc - cyc) >>> 0);
  let lastTick = -Infinity;
  for (const event of trace.events) {
    const expectedState = event.cycle === trace.startCycle + 1 ? 'F'
      : event.cycle === trace.startCycle + 2 ? 'X'
        : (trace.word & 127) === 0x63 ? 'T' : 'M';
    assert.ok(event.cycle > trace.startCycle && event.cycle <= trace.endCycle);
    assert.equal(event.state, expectedState);
    assert.equal(event.pc, pc);
    assert.equal(event.word, trace.word);
    const tick = 2 * event.cycle + phases[event.phase];
    assert.ok(Number.isFinite(tick) && tick >= lastTick);
    lastTick = tick;
  }
  return trace;
}

function tour(makeCpu, rom) {
  let pixelCount = 0;
  for (let key = 32; key < 127; key++) {
    const { labels, bytes } = rom;
    const cpu = makeCpu(bytes);
    for (let i = 0; cpu.pc !== labels.key_wait; i++) {
      assert.ok(i < 2000, 'Boot must reach the key poll');
      cpu.step();
    }
    if (key === 65) cpu.cyc = 0xfffffff0; // An X event crosses the wrap.
    const thread = new KeystrokeThread(cpu);
    cpu.kbd = key;
    const events = [];
    for (let i = 0; !i || cpu.pc !== labels.key_wait; i++) {
      assert.ok(i < 200, `Key ${key} must return to its poll`);
      events.push(...step(thread).events);
    }

    assert.equal(thread.key, key);
    assert.equal(events[0].type, 'keyboard');
    assert.equal(events[0].pc, labels.tour_read);
    assert.equal(events[0].address, 0x30000);
    assert.equal(events[0].value, key);
    assert.equal(events[0].mask, 255);
    assert.equal(events.filter((event) => event.type === 'keyboard').length, 1);
    assert.ok(events.some((e) => e.pc === labels.tour_index &&
      e.type === 'operand' && e.operand === 'A' && e.mask === 255 && e.value === key));
    assert.ok(events.some((e) => e.pc === labels.tour_index &&
      e.type === 'register' && e.register === 5 && e.value === (key - 32)));
    if (key === 65) {
      const carry = events.find((e) => e.type === 'carry' && e.pc === labels.tour_index);
      assert.deepEqual(carry.carries.filter((bit) => bit.value).map((bit) => bit.position),
        Array.from({ length: 26 }, (_, i) => i + 7));
      assert.ok(events.some((event) => event.cycle > 0xffffffff));
    }

    const pixels = [];
    const font = labels.font + (key === 32 ? 95 : key - 32) * 8;
    for (let y = 0; y < 64; y++) {
      for (let col = 0; col < 16; col++) {
        const offset = y * 16 + col;
        const glyph = y < 8 && col === 0;
        const value = glyph ? bytes[font + y] : 0;
        assert.equal(cpu.vram[offset], value, `key ${key}, byte ${offset}`);
        assert.equal(thread.vram[offset], glyph ? 255 : 0, `key ${key}, mask ${offset}`);
        for (let bit = 7; bit >= 0; bit--) {
          if (value & (1 << bit)) pixels.push({ x: 7 - bit, y, bit, address: 0x20000 + offset });
        }
      }
    }
    const memory = events.filter((e) => e.type === 'memory');
    assert.deepEqual(memory.map((e) => e.offset), [0, 16, 32, 48, 64, 80, 96, 112]);
    assert.ok(memory.every((e) => e.pc === labels.tour_store && e.region === 'vram' && e.mask === 255));
    assert.ok(events.filter((e) => e.type === 'bus' && e.bus === 'store-data')
      .every((e) => e.pc === labels.tour_store));
    const actual = events.filter((e) => e.type === 'pixel');
    assert.deepEqual(actual.map(({ x, y, bit, address }) => ({ x, y, bit, address })), pixels);
    pixelCount += actual.length;
  }
  return pixelCount;
}

function directed(makeCpu, assemble) {
  const { image, labels } = assemble(`
    lui s0, 0x30
    lui s1, 0x10
    lui s2, 0x20
signed_load: lb a0, 0(s0)
held_load:   lbu a1, 0(s0)
bit:         andi t0, a0, 1
and_zero:    andi t1, a0, 0
or_one:      ori t2, t0, 1
xor_imm:     xori t3, t0, 1
add_ripple:  addi t4, t0, 1
sub_ripple:  sub t5, zero, t0
sll:         slli t6, t0, 31
sra:         srai a2, t6, 31
srl:         srli a3, t6, 31
shift_reg:   sll a4, a1, t0
cmp_fixed:   slti a5, t0, 0
cmp_var:     sltiu a6, t0, 1
mark_store:  sb t0, 1(s1)
half_load:   lhu a6, 0(s1)
clear_store: sh zero, 0(s1)
clean_load:  lw a6, 0(s1)
             sb a1, 1(s1)
addr_calc:   add a7, s1, t0
addr_byte:   lbu a6, 0(a7)
addr_word:   lw a6, 0(a7)
addr_store:  sb a1, 0(a7)
unrelated:   sw a1, 0(s2)
discarded:   addi zero, t0, 0
branch:      beq t0, zero, taken
             sw t0, 0(s2)
taken:       bne t0, zero, finish
branch_fixed: blt t0, zero, finish
             la a4, jump_target
             slli a5, t0, 2
             or a4, a4, a5
indirect:    jalr a6, 0(a4)
             .align 3
jump_target: auipc a5, 0
direct:      jal a6, finish
finish:      nop
  `);
  const cpu = makeCpu(image);
  const thread = new KeystrokeThread(cpu);
  cpu.kbd = 128;
  const checks = {
    signed_load: [10, 0xffffffff], held_load: [11, 0], bit: [5, 1],
    and_zero: [6, 0], or_one: [7, 0], xor_imm: [28, 1], add_ripple: [29, 3],
    sub_ripple: [30, 0xffffffff], sll: [31, 0x80000000], sra: [12, 0xffffffff],
    srl: [13, 1], shift_reg: [14, 0x180], cmp_fixed: [15, 0], cmp_var: [16, 1],
    half_load: [16, 0x100], clean_load: [16, 0], addr_byte: [16, 128],
    addr_word: [16, 0], discarded: [0, 0], indirect: [16, 0], jump_target: [15, 4],
  };
  const traces = new Map();
  for (let i = 0; cpu.pc !== labels.finish; i++) {
    assert.ok(i < 80);
    const trace = step(thread);
    traces.set(trace.pc, trace);
    for (const [name, [reg, mask]] of Object.entries(checks)) {
      if (trace.pc === labels[name]) assert.equal(thread.registers[reg], mask, name);
    }
  }
  const events = (label, type) => traces.get(labels[label]).events.filter((e) => e.type === type);
  assert.deepEqual(events('add_ripple', 'carry')[0].carries, [{ position: 1, value: 0 }]);
  assert.equal(events('mark_store', 'memory')[0].mask, 1);
  assert.equal(events('clear_store', 'memory')[0].previousMask, 1);
  assert.equal(events('clear_store', 'memory')[0].mask, 0);
  assert.equal(events('addr_store', 'memory').length, 0);
  assert.equal(events('unrelated', 'pixel').length, 0);
  assert.equal(events('branch', 'branch')[0].taken, true);
  assert.equal(events('taken', 'branch')[0].taken, false);
  assert.equal(events('branch_fixed', 'branch').length, 0);
  assert.equal(events('indirect', 'pc-write')[0].mask, 4);
  assert.equal(events('jump_target', 'fetch')[0].mask, 0xffffffff);
  assert.ok(thread.vram.every((mask) => !mask));
  thread.arm();
  assert.equal(thread.key, null);
  assert.equal(thread.pcMask, 0);
  assert.ok(thread.registers.every((mask) => !mask));
  assert.ok(thread.ram.every((mask) => !mask));
}

export function testKeystrokeThread(makeCpu, rom, assemble) {
  const count = tour(makeCpu, rom);
  directed(makeCpu, assemble);
  return count;
}
