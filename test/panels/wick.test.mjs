// Wick in the editor, without a page: node test/panels/wick.test.mjs
import assert from 'node:assert/strict';
import { assemble } from '../../src/asm.js';
import { Emu } from '../../src/emu.js';
import { compile } from '../../lang/compiler.js';
import { translate, letterCode, Mistake, READY } from '../../src/panels/wick.js';
import { where } from '../../src/panels/follow.js';
import { programSource } from '../../programs/load.mjs';

const boot = assemble(programSource('boot'));
const font = boot.bytes.slice(boot.labels.font, boot.labels.font + 96 * 8);
export function start(source) {
  const made = translate(source, font), mem = new Uint8Array(0x20000);
  mem.set(assemble(made.assembly).bytes);
  const emu = new Emu(mem);
  const mem32 = (a) => (mem[a] | (mem[a + 1] << 8) | (mem[a + 2] << 16) | (mem[a + 3] << 24)) >>> 0;
  return { made, emu, at: () => where(made, emu.pc, (n) => emu.x[n], mem32) };
}
const shape = (code) => [...font.slice((code - 32) * 8, (code - 31) * 8)];
const cell = (emu, column, line) => Array.from({ length: 8 }, (_, r) => emu.vram[line * 128 + r * 16 + column]);
const lit = (emu, x, y) => (emu.vram[y * 16 + (x >> 3)] >> (7 - (x & 7))) & 1;

// The line of every instruction, against a call stack kept by this test from the jumps themselves.
function follow(source, limit = 400000) {
  const m = start(source), { made, emu } = m;
  const map = compile(made.text).sourceMap.addressToLine;
  const stack = [];
  let steps = 0, inWords = 0;
  while (emu.pc !== made.halt && steps < limit) {
    const pc = emu.pc, w = m.at(), own = map[pc];
    if (own === null) assert.equal(w.line, 0);
    else if (own <= made.lines) assert.deepEqual([w.line, w.word], [own, ''], 'at ' + pc.toString(16));
    else {
      const callers = stack.map((a) => map[a]).filter((l) => l && l <= made.lines);
      assert.equal(w.line, callers[callers.length - 1], `inside ${w.word} at ${pc.toString(16)}`);
      inWords++;
    }
    const before = pc;
    emu.step();
    // jal ra: a call; jalr zero, ra: the way back.
    const text = m.texts || (m.texts = new Map(assemble(made.assembly).lines.filter((l) => l.word !== undefined).map((l) => [l.addr, l.word])));
    const code = text.get(before);
    if ((code & 0xfff) === 0x0ef) stack.push(before); else if (code === 0x8067) stack.pop();
    steps++;
  }
  return { ...m, steps, inWords };
}

// A text on the screen: the five-line program.
{
  const m = follow('let line = 0;\nwhile (line < 8) {\n  say(line, line, "HELLO");\n  line = line + 1;\n}\n');
  for (let l = 0; l < 8; l++) [...'HELLO'].forEach((c, i) => assert.deepEqual(cell(m.emu, l + i, l), shape(c.charCodeAt(0)), `${c} on line ${l}`));
  assert.equal(m.emu.vram.reduce((n, b) => n + (b ? 1 : 0), 0), 8 * [...'HELLO'].reduce((n, c) => n + shape(c.charCodeAt(0)).filter(Boolean).length, 0));
  console.log(`HELLO eight times: ${m.steps} instructions (${m.inWords} in ready-made words), ${m.emu.cyc} cycles, every line right`);
}
// A curve.
{
  const m = follow('let x = 0;\nwhile (x < 128) {\n  dot(x, 63 - (x * x >> 8));\n  x = x + 1;\n}');
  for (let x = 0; x < 128; x++) assert.equal(lit(m.emu, x, 63 - ((x * x) >> 8)), 1);
  assert.equal(m.emu.vram.reduce((n, b) => n + b.toString(2).replace(/0/g, '').length, 0), 128);
  console.log(`curve: 128 dots, ${m.steps} instructions, ${m.emu.cyc} cycles`);
}
// A dot leaves the text it is drawn over in place.
{
  const m = follow('say(0, 0, "A");\ndot(7, 0);');
  assert.equal(cell(m.emu, 0, 0)[0], shape(65)[0] | 1);
}
// Functions of the reader's own after the statements, the other words, and a word redefined.
{
  const m = follow('clear();\nsay(0, 0, "A");\nwait(500);\nmark(3, key());\nfn mark(n, k) {\n  let i = 0;\n  while (i < n) { dot(i, 20); i = i + 1; }\n  return k;\n}');
  assert.deepEqual([lit(m.emu, 0, 20), lit(m.emu, 2, 20), lit(m.emu, 3, 20)], [1, 1, 0]);
  const own = start('dot(1);\nfn dot(n) { write8(0x20000, n); }');
  assert.equal(own.made.words.length, 0);
}
// Ukrainian letters; long texts; a program that starts with fn is left as it is.
{
  const m = follow('say(0, 1, "\u041f\u0440\u0438\u0432\u0456\u0442, \u0407\u0436\u0430\u043a!");\nsay(0, 0, "ABCDEFGHIJKLMNOP");');
  assert.deepEqual(cell(m.emu, 1, 1), shape(80), '\u0440 has the shape of P');
  assert.ok(cell(m.emu, 0, 1).some(Boolean));
  assert.deepEqual(cell(m.emu, 15, 0), shape(80));
  for (const c of '\u0410\u0411\u0412\u0413\u0490\u0414\u0415\u0404\u0416\u0417\u0418\u0406\u0407\u0419\u041a\u041b\u041c\u041d\u041e\u041f\u0420\u0421\u0422\u0423\u0424\u0425\u0426\u0427\u0428\u0429\u042c\u042e\u042f') assert.ok(letterCode(c) && letterCode(c) === letterCode(c.toLowerCase()), c);
  assert.equal(start('fn main() {\n  write8(0x20000, 1);\n}').made.text, 'fn main() {\n  write8(0x20000, 1);\n}');
  assert.deepEqual(start("let k = key();\nif (k == 'a') { dot(0, 0); }").made.keys, [97]);
}
// What is wrong is said for the right line.
const wrong = (source, line, key) => assert.throws(() => translate(source, font), (e) => e instanceof Mistake && e.line === line && e.key === key, key);
wrong('let a = 1;\nsay(0, 0, "HI);', 2, 'prog.err.quote');
wrong('say(0, 0, "\u65e5");', 1, 'prog.err.letter');
wrong('say(0, 0, "ABCDEFGHIJKLMNOPQ");', 1, 'prog.err.long');
wrong('let a = "HI";', 1, 'prog.err.where');
wrong("let a = 'ab';", 1, 'prog.err.one');
wrong('while (1) {\n  dot(1, 1);', 1, 'prog.err.open');
wrong('dot(1, 1);\n}', 2, 'prog.err.close');
wrong('dot(1, 1);\nfn main() {}', 1, 'prog.err.outside');
assert.equal(translate('// nothing\n', font), null);
wrong('fn main() {\n  fn a() { }\n}', 2, 'prog.err.inner');
wrong('dot(1, 1);\nelse { dot(2, 2); }', 2, 'prog.err.else');
wrong('if (1) {\n  dot(1, 1);\nelse { dot(2, 2); }', 1, 'prog.err.open');
assert.deepEqual(READY.map((w) => w.name), ['say', 'dot', 'key', 'wait', 'clear']);
console.log('WICK OK');
