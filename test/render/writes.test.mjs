// The record of writes to working memory (src/render/board-writes.js) against a second machine that is
// stepped from the start, at full speed, after pausing, phase by phase, and after stepping back.
//   node test/render/writes.test.mjs
import { strict as assert } from 'node:assert';
import { createRuntime } from '../../src/runtime.js';
import { Emu } from '../../src/emu.js';
import { STR, setLang } from '../../src/strings.js';
import { explain, EXPLAIN_TEXT } from '../../src/explain.js';
import { PANEL_TEXT } from '../../src/panels/text.js';
import { lastWrite, newestWrite, watchWrites } from '../../src/render/board-writes.js';
import { programSource } from '../../programs/load.mjs';

for (const lang of ['en', 'uk']) Object.assign(STR[lang], EXPLAIN_TEXT[lang], PANEL_TEXT[lang]);
setLang('en');
const programs = Object.fromEntries(['boot', 'monitor', 'game', 'automaton'].map((name) => [name, { source: programSource(name) }]));
const rt = createRuntime({ programs, start: 'boot' });
watchWrites(rt);
assert.equal(lastWrite(rt, 0x10000), null, 'the first program had begun before anybody listened');
rt.load('automaton');
assert.equal(lastWrite(rt, 0x10000), 0);

// Every write of the program, with the cycle after which it is in memory.
const mem = new Uint8Array(0x20000);
mem.set(rt.program.bytes);
const ref = new Emu(mem), truth = [];
const store = ref.store.bind(ref);
let now = 0;
ref.store = (address, value, width) => {
  if ((address & 0x30000) === 0x10000) for (let i = 0; i < width; i++) truth.push([address + i, now]);
  store(address, value, width);
};
const until = (cycle) => { while (ref.cyc < cycle) { now = ref.cyc + 3; ref.step(); } };

let checked = 0;
function compare(cycle, where) {
  until(cycle + 10);
  for (let a = 0x10000; a < 0x10014; a++) {
    const wanted = truth.findLast(([b, c]) => b === a && c <= cycle);
    const said = lastWrite(rt, a);
    if (said === null) continue; // stepped back past what is kept: honest
    assert.equal(said, wanted ? wanted[1] : 0, `${where}: byte ${a.toString(16)} at cycle ${cycle}`);
    checked++;
  }
}
for (let i = 0; i < 90; i++) { rt.transport.tick(1 / 60); }
rt.transport.pause();
assert.equal(rt.mode, 'gate');
compare(rt.gm.cyc, 'paused from real time');
for (let i = 0; i < 1600; i++) {
  rt.stepPhase();
  if (rt.gm.phaseIndex === 0) compare(rt.gm.cyc, 'phase by phase');
}
const there = rt.gm.cyc;
for (let i = 0; i < 60 && rt.transport.canBack; i++) { rt.transport.back('instr'); compare(rt.gm.cyc, 'stepping back'); }
assert.ok(rt.gm.cyc < there);
for (let i = 0; i < 40; i++) { rt.transport.step('instr'); compare(rt.gm.cyc, 'and forward again'); }
rt.transport.setSpeed(5);
rt.transport.play();
for (let i = 0; i < 40; i++) rt.transport.tick(1 / 60);
rt.transport.pause();
compare(rt.gm.cyc, 'real time again');
assert.ok(newestWrite(rt).length >= 1 && newestWrite(rt).every((a) => lastWrite(rt, a) > 0));

const words = explain({ kind: 'block', id: 'ram@65544' }, rt);
assert.match(words.sentence, /One byte of working memory, at address 0x10008/);
assert.match(words.now, new RegExp(`^It holds ${rt.mem[0x10008]} now\\. The program (has just written it|last wrote it [\\d\\s]+ clock cycles ago)`), words.now);
assert.match(explain({ kind: 'block', id: 'ram@65600' }, rt).now, /has not written it so far/);
rt.reset();
assert.equal(lastWrite(rt, 0x10008), 0);
for (const name of ['boot', 'monitor', 'game']) {
  rt.load(name);
  rt.transport.setSpeed(5);
  rt.transport.play();
  for (const code of [97, 0, 100, 0, 13, 0, 100, 0]) { rt.key(code); for (let i = 0; i < 20; i++) rt.transport.tick(1 / 60); }
  assert.deepEqual(newestWrite(rt), [], `${name} does not use working memory`);
}
console.log(`writes: ${checked} answers compared with a second machine, ${truth.length} writes; the other three programs write none`);
