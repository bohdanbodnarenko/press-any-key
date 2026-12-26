// Programs that never finish, and programs that only look so: node test/panels/loop.test.mjs
import assert from 'node:assert/strict';
import { assemble } from '../../src/asm.js';
import { Emu } from '../../src/emu.js';
import { programSource } from '../../programs/load.mjs';
import { prepare, EXAMPLES, example } from '../../src/panels/source.js';
import { lookAhead } from '../../src/panels/loop.js';
import { PANEL_TEXT } from '../../src/panels/text.js';

const boot = assemble(programSource('boot')), font = boot.bytes.slice(boot.labels.font, boot.labels.font + 768);
const t = (k) => PANEL_TEXT.en[k];
let longest = 0, whole = 0;
const look = (source, language = 'lantern', after = 40000) => {
  const made = prepare(source, language, font);
  assert.ok(!made.problem, source);
  const emu = new Emu(new Uint8Array(0x20000)); emu.mem.set(assemble(made.assembly).bytes);
  while (emu.cyc < after) emu.step();
  const before = [emu.pc, emu.cyc, ...emu.x], mem = emu.mem.slice(), from = performance.now();
  const ahead = lookAhead(emu, made.made ? made.made.halt : -1, 200000);
  let said = null, last = from;
  while (said === null) { said = ahead(2); longest = Math.max(longest, performance.now() - last); last = performance.now(); }
  whole = Math.max(whole, last - from);
  assert.deepEqual([emu.pc, emu.cyc, ...emu.x], before); assert.deepEqual(emu.mem, mem);
  return said;
};
assert.equal(look('let a = 1;\nwhile (a) {}'), 'ever');
assert.equal(look('while (1) {\n  say(0, 0, "HI");\n}'), 'ever', 'the same dots again are nothing new');
assert.equal(look('let line = 0;\nwhile (line < 8) {\n  say(line, line, "HELLO");\n}'), 'ever', 'the step was forgotten');
assert.equal(look('let a = 0;\nwhile (1) {\n  a = a + 1;\n}'), 'maybe', 'a counter: the state is always a new one');
assert.equal(look('while (1) {\n  wait(9);\n}'), 'maybe', 'the clock is always a new one');
assert.equal(look('say(0, 0, "HI");'), '', 'finished');
assert.equal(look('while (key() == 0) {}\nsay(0, 0, "HI");'), '', 'it waits for a key');
assert.equal(look('let x = 0;\nwhile (1) {\n  dot(x, 5);\n  x = x + 1;\n  wait(3000);\n}'), '', 'it draws');
assert.equal(look('end: j end', 'assembly'), '', 'the usual end');
assert.equal(look('a: addi t0, zero, 1\n j a', 'assembly'), 'ever');
for (const language of Object.keys(EXAMPLES)) for (const id of EXAMPLES[language]) for (const after of [3000, 40000, 400000]) {
  const said = look(example(language, id, t), language, after);
  if (said) console.log(`    ${language}/${id} after ${after}: ${said}`);
  assert.notEqual(said, 'ever', id);
}
console.log(`LOOPS OK, the longest look took ${whole.toFixed(1)} ms in parts of at most ${longest.toFixed(1)} ms`);
