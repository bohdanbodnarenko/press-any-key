// The Program panel's model against the machine: node test/panels/model.test.mjs
import assert from 'node:assert/strict';
import { createRuntime } from '../../src/runtime.js';
import { decode } from '../../src/decode.js';
import { disasm } from '../../src/isa.js';
import { present, registerNow, explain, listing, retold, touched, busValue } from '../../src/panels/model.js';
import { ROM_COMMENTS } from '../../src/panels/comments.js';
import { PANEL_TEXT } from '../../src/panels/text.js';
import { programSource } from '../../programs/load.mjs';

const NAMES = ['boot', 'monitor', 'game', 'automaton'];
const programs = Object.fromEntries(NAMES.map((name) => [name, { source: programSource(name) }]));
const rt = createRuntime({ programs, start: 'boot' });
const report = [];
const placeholders = (s) => (s.match(/\{\w+\}/g) || []).sort().join();

function wordsExist(key, vars) {
  for (const lang of ['en', 'uk']) {
    const text = PANEL_TEXT[lang][key];
    assert.ok(text, `${lang} has no text for ${key}`);
    for (const [, name] of text.matchAll(/\{(\w+)\}/g)) assert.ok(vars[name] != null, `${key}: nothing for {${name}}`);
  }
}

// ── 1. fields: every instruction of the four programs, and every kind of word ────────────────────
function checkFields(word, address) {
  const info = explain(word, address);
  const d = decode(word);
  let covered = 0;
  for (const f of info.fields) {
    const mask = Number((1n << BigInt(f.hi - f.lo + 1)) - 1n);
    assert.equal(f.value, (word >>> f.lo) & mask, `${disasm(word, address)}: ${f.id}`);
    for (let b = f.lo; b <= f.hi; b++) {
      assert.ok(!((covered >>> b) & 1), 'two fields share a bit');
      covered |= 1 << b;
    }
  }
  assert.equal(covered >>> 0, 0xffffffff, 'every bit is in a field');
  const by = (name) => info.fields.find((f) => f.name === name);
  if (by('rd')) assert.equal(by('rd').value, d.rd);
  if (by('rs1')) assert.equal(by('rs1').value, d.rs1);
  if (by('rs2')) assert.equal(by('rs2').value, d.rs2);
  if (by('funct3')) assert.equal(by('funct3').value, (word >>> 12) & 7);
  assert.equal(by('opcode').value, word & 127);
  // The immediate put together from the pieces that are shown, against the decoder.
  if (info.immediate && info.immediate.kind !== 'shift') {
    let value = 0, top = 0;
    for (const f of info.fields.filter((x) => x.name === 'immediate')) {
      value |= f.value << f.valueRange.lo;
      top = Math.max(top, f.valueRange.hi);
    }
    if (top < 31) value = (value << (31 - top)) >> (31 - top);
    assert.equal(value, d.imm | 0, disasm(word, address));
  }
  const ids = info.rows.flatMap((r) => r.ids);
  assert.deepEqual([...ids].sort(), info.fields.map((f) => f.id).sort(), 'every field has one row of words');
  for (const row of info.rows) { wordsExist(row.key, row.vars); wordsExist('prog.name.' + row.name, {}); }
  for (const step of info.steps) {
    wordsExist('prog.state.' + step.state, {});
    for (const item of step.items) {
      wordsExist(item.key, item.vars);
      assert.notEqual(item.on, null, `${item.key} rests on an unknown value`);
      if (item.ask) for (const k of ['taken', 'nottaken']) wordsExist('prog.do.' + k, item.vars);
    }
  }
}
let words = 0;
for (const name of NAMES) {
  rt.load(name);
  const { program } = rt;
  const { rows, rowAt } = listing(program);
  // ── 2. the listing: every instruction address has a row, with its own bytes and source line ────
  for (const rec of program.lines) {
    if (rec.word === undefined) continue;
    const row = rows[rowAt.get(rec.addr)];
    assert.ok(row, `${name}: no row for ${rec.addr.toString(16)}`);
    assert.equal(row.address, rec.addr);
    assert.equal(row.line, rec.lineNo);
    assert.deepEqual(row.bytes, Array.from(program.bytes.subarray(rec.addr, rec.addr + 4)));
    checkFields(rec.word, rec.addr);
    words++;
  }
  assert.equal(rowAt.size, program.lines.filter((l) => l.word !== undefined).length);
  const source = program.source.split('\n');
  for (const row of rows) {
    if (row.kind !== 'more') assert.equal(row.parts.map((p) => p[1]).join(''), source[row.line - 1].trim(), 'the text is the source');
    if (row.kind === 'label') assert.equal(row.address, program.labels[row.parts[0][1].replace(/\s*:$/, '')]);
  }
  // Nothing in the image is left without a line: code rows and data records fill it, but for padding.
  const data = program.lines.filter((l) => l.word === undefined).reduce((n, l) => n + l.size, 0);
  assert.ok(program.bytes.length - data - rowAt.size * 4 < 16, `${name}: bytes without a line`);
}
report.push(`${words} instructions of 4 programs: fields, rows and listing`);
// The comments in Ukrainian: every one of them, nothing else of the listing, and no words for a comment that is gone.
{
  const used = new Set(), read = (lang) => (key, vars) => { used.add(key); return PANEL_TEXT[lang][key].replace(/\{(\w+)\}/g, (_, n) => vars[n]); };
  for (const name of NAMES) {
    rt.load(name);
    const plain = listing(rt.program), uk = retold(plain, read('uk'));
    assert.deepEqual(retold(plain, read('en')), plain, name + ': in English the source itself');
    assert.equal(uk.rowAt, plain.rowAt);
    uk.rows.forEach((row, i) => row.parts.forEach(([kind, text], k) => {
      const was = plain.rows[i].parts[k][1];
      if (kind !== 'c') assert.equal(text, was);
      else assert.ok(/[а-яіїєґ]/i.test(text) || /^# \d+ \S$/.test(was), `${name}: still in English: ${was}`);
    }));
  }
  for (const text in ROM_COMMENTS) assert.ok(used.has('prog.rom.' + text), 'no program says this any more: ' + text);
  report.push(`${Object.keys(ROM_COMMENTS).length} comments in Ukrainian`);
}
let seed = 7;
const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
for (let i = 0; i < 3000; i++) checkFields(random(), (random() >>> 16) & ~3);
report.push('3000 arbitrary words: fields and words');

// ── 3. the gate model: the instruction, the cycle and every control line shown, phase by phase ───
const pins = rt.netlist.pins;
const live = (signal) => busValue(rt.getVal(), pins[signal]);
let instructions = 0, lines = 0, cyclesSeen = 0;
const kinds = new Set();
for (const [name, warm, count] of [['boot', 0, 160], ['boot', 3000, 100], ['automaton', 900, 160], ['game', 2000, 160]]) {
  rt.load(name);
  const { gm } = rt;
  if (warm) { rt.emu.run(warm); if (name === 'boot') rt.emu.kbd = 65; }
  rt.toGate();
  for (let n = 0; n < count; n++) {
    const start = gm.pc, word = rt.mem32(start);
    const steps = explain(word, start).steps;
    kinds.add(disasm(word, start).split(' ')[0]);
    let cycle = 0;
    do {
      for (let phase = 0; phase < 4; phase++) {
        const before = present(rt);
        assert.equal(before.address, start, `before phase ${phase} of cycle ${cycle} at ${start.toString(16)}`);
        assert.equal(before.word, word);
        assert.equal(before.state, steps[cycle].state);
        assert.equal(before.source, cycle === 0 && phase < 3 ? 'memory' : 'register');
        // Partway through a phase the panel must still name the same instruction and cycle.
        for (let k = 0; k < 40; k++) gm.stepDelay();
        const middle = present(rt);
        assert.equal(middle.address, start, `inside phase ${phase} of cycle ${cycle}`);
        assert.equal(middle.state, steps[cycle].state);
        if (cycle === 0) assert.equal(middle.source, ['memory', 'memory', 'arriving', 'register'][phase]);
        // Settled, just before the phase ends.
        while (gm.phaseRemaining > 1) gm.stepDelay();
        for (const item of steps[cycle].items) {
          if (item.phase === phase) { assert.equal(live(item.signal), item.on, `${item.key} ${item.signal} at ${start.toString(16)}`); lines++; }
        }
        if (phase === 2 && steps[cycle].items.some((i) => i.ask)) assert.equal(live('control.takeAlu'), live('branch.taken'));
        gm.stepDelay();
      }
      cycle++;
    } while (!gm.atInstructionBoundary);
    assert.equal(cycle, steps.length, 'as many cycles as shown');
    cyclesSeen += cycle;
    instructions++;
  }
}
report.push(`${instructions} instructions in the gates (${kinds.size} kinds, ${cyclesSeen} cycles): ${lines} control lines equal the wires`);

// ── 4. real time: the sampled instruction, and the lines a key touches ───────────────────────────
rt.load('boot');
assert.equal(present(rt).source, 'memory', 'before the first frame nothing has run in the gates');
const heard = touched(rt);
rt.transport.play();
rt.transport.setSpeed(rt.transport.speeds.length - 1);
for (let i = 0; i < 60; i++) {
  rt.transport.tick(1 / 60);
  const now = present(rt);
  assert.equal(now.source, 'sampled');
  assert.equal(now.word, rt.mem32(now.address));
}
assert.equal(heard.read().size, 0);
rt.key(65);
rt.transport.tick(1 / 60);
const tracked = present(rt);
assert.equal(tracked.address, rt.emu.pc, 'the sampled instruction is the one that comes next');
assert.equal(tracked.word, rt.mem32(tracked.address));
for (let i = 0; i < 5; i++) rt.transport.tick(1 / 60);
const fastMarks = new Set(heard.read());
const { tour_read: read, tour_index: index, tour_store: store, tour_pixel_written: written } = rt.program.labels;
for (const at of [read, index, store]) assert.ok(fastMarks.has(at), 'the fast model marks ' + at.toString(16));
report.push(`real time: sampled frames; ${fastMarks.size} lines touched by the key`);

// The same key again in the gate model gives the same lines, and nothing that the fast model has not.
const code = rt.rewindToKey();
rt.key(code);
assert.equal(heard.read().size, 0);
assert.ok(rt.runUntil((r) => r.gm.atInstructionBoundary && r.gm.pc === written && r.thread.events.some((e) => e.type === 'pixel')));
const gateMarks = new Set(heard.read());
for (const at of [read, index, store]) assert.ok(gateMarks.has(at), 'the gates mark ' + at.toString(16));
for (const at of gateMarks) assert.ok(fastMarks.has(at), 'the fast model marks it too');
for (let i = 0; i < 12; i++) rt.transport.back('instr');
assert.ok(!heard.read().has(store) || rt.thread.events.some((e) => e.pc === store), 'stepping back takes marks away');
report.push(`gate model: ${gateMarks.size} lines touched, all of them marked at real time too`);

// An input is shown as it was before the instruction, the target as it is after: for `addi x, x, n`
// the two must differ by n. (Checked by the sum, not against the place the value is read from.)
let sums = 0;
rt.transport.play();
rt.transport.setSpeed(rt.transport.speeds.length - 1);
for (const name of NAMES) {
  rt.load(name);
  for (let i = 0; i < 1500; i++) {
    if (i % 40 === 0) rt.key(i % 80 ? 0 : 97 + (i % 7));
    rt.transport.tick(0.0131);
    const { word } = present(rt), rd = (word >>> 7) & 31, rs1 = (word >>> 15) & 31;
    if ((word & 0x707f) !== 0x13 || rd !== rs1 || rd === 0) continue;
    assert.equal(registerNow(rt, rd, false).value, (registerNow(rt, rs1, true).value + (word >> 20)) >>> 0);
    sums++;
  }
  rt.key(0);
}
assert.ok(sums > 50, 'only ' + sums);
rt.load('boot');
report.push(`real time: in ${sums} sampled \u201caddi x, x, n\u201d the input and the result differ by n`);

// ── 5. the words ────────────────────────────────────────────────────────────────────────────────
assert.deepEqual(Object.keys(PANEL_TEXT.uk), Object.keys(PANEL_TEXT.en));
for (const key in PANEL_TEXT.en) assert.equal(placeholders(PANEL_TEXT.uk[key]), placeholders(PANEL_TEXT.en[key]), key);
report.push(`${Object.keys(PANEL_TEXT.en).length} texts in two languages`);

console.log(report.map((r) => '  ' + r).join('\n') + '\nPANEL MODEL OK');
