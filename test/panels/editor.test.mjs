// The editor without a page: its examples assemble, compile, run and draw what they say.
// node test/panels/editor.test.mjs
import assert from 'node:assert/strict';
import { assemble } from '../../src/asm.js';
import { Emu } from '../../src/emu.js';
import { createRuntime } from '../../src/runtime.js';
import { prepare as prepareWith, example, EXAMPLES, LANGUAGES, ROM_BYTES } from '../../src/panels/source.js';
import { listing } from '../../src/panels/model.js';
import { PANEL_TEXT } from '../../src/panels/text.js';
import { programSource } from '../../programs/load.mjs';

const t = (lang) => (key) => { assert.ok(PANEL_TEXT[lang][key], `${lang}: ${key}`); return PANEL_TEXT[lang][key]; };
const boot = assemble(programSource('boot'));
const font = boot.bytes.slice(boot.labels.font, boot.labels.font + 96 * 8);
const prepare = (source, language) => prepareWith(source, language, font);

function machine(source, language) {
  const made = prepare(source, language);
  assert.ok(!made.problem, JSON.stringify(made));
  const mem = new Uint8Array(0x20000);
  mem.set(assemble(made.assembly).bytes);
  const emu = new Emu(mem);
  const run = (cycles) => { const end = emu.cyc + cycles; while (emu.cyc < end) emu.step(); };
  const screen = () => Uint8Array.from({ length: 1024 }, (_, i) => emu.vram[i]);
  return { emu, run, screen, made };
}
const rows = (bytes) => Array.from({ length: 64 }, (_, y) => [...bytes.slice(y * 16, y * 16 + 16)]);

// A long word goes off the screen at the right and does not come back at the left; one of 16 letters fits a line whole.
{
  const m = machine('say(10, 2, "CHRISTOPHER");\nsay(0, 5, "ABCDEFGHIJKLMNOP");', 'lantern');
  m.run(60000);
  const seen = rows(m.screen()), full = (line) => Array.from({ length: 16 }, (_, x) => seen.slice(line * 8, line * 8 + 8).some((r) => r[x]) ? 'x' : '.').join('');
  assert.deepEqual([1, 2, 3, 5, 6].map(full), ['.'.repeat(16), '.'.repeat(10) + 'x'.repeat(6), '.'.repeat(16), 'x'.repeat(16), '.'.repeat(16)]);
}

// The same program whatever the language of its comments, and no placeholder left behind.
for (const language of LANGUAGES) for (const id of EXAMPLES[language]) {
  const en = example(language, id, t('en')), uk = example(language, id, t('uk'));
  assert.ok(!/@\d/.test(en + uk));
  assert.deepEqual([...assemble(prepare(en, language).assembly).bytes], [...assemble(prepare(uk, language).assembly).bytes]);
  for (const text of [en, uk]) for (const line of text.split('\n')) assert.ok(line.length <= 50, `${language}/${id}: ${line.length} characters: ${line}`);
}

// Brick wall.
{
  const m = machine(example('assembly', 'wall', t('en')), 'assembly');
  m.run(60000);
  const want = Array.from({ length: 1024 }, (_, i) => { const y = i >> 4; return y % 8 === 0 ? 0 : 0xff - (((y >> 3) ^ i) & 1); });
  assert.deepEqual([...m.screen()], want);
  console.log('brick wall: 1024 bytes as expected,', m.made.count, 'instructions');
}
// The first program: five lines, no comments, ready to run. The sketch: w, a, s and d move the dot.
{
  assert.deepEqual(LANGUAGES[0], 'lantern');
  const first = example('lantern', EXAMPLES.lantern[0], t('en'));
  assert.equal(first.trimEnd().split('\n').length, 5);
  assert.ok(!first.includes('//'));
  assert.ok(prepare(first, 'lantern').count > 0);
  const m = machine(example('lantern', 'sketch', t('en')), 'lantern');
  m.run(3000);
  const box = () => { const on = []; m.screen().forEach((b, i) => { for (let k = 0; k < 8; k++) if ((b >> (7 - k)) & 1) on.push([(i & 15) * 8 + k, i >> 4]); }); const xs = on.map((p) => p[0]), ys = on.map((p) => p[1]); return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]; };
  assert.deepEqual(box(), [64, 64, 32, 32]);
  const seen = [];
  for (const key of 'dsaw') { m.emu.kbd = key.charCodeAt(0); m.run(5000); m.emu.kbd = 0; m.run(1500); seen.push(box()); }
  assert.ok(seen[0][1] > 64 && seen[1][3] > 32 && seen[2][0] < seen[0][1] && seen[3][2] <= 32, JSON.stringify(seen));
  console.log('sketch: d, s, a, w held for half a second each:', JSON.stringify(seen));
}
// The fountain: under ten lines; eight drops thrown at once, every one where the sum puts it, and nothing else lit.
// Its hint is true: with 3 for 2 in line 5 the water rises half as high.
{
  const text = example('lantern', 'fountain', t('en'));
  assert.ok(text.split('\n').length < 10);
  assert.match(text.split('\n')[4], /^[^2]*2;$/);
  const draw = (source, shift) => {
    const m = machine(source, 'lantern');
    const want = new Uint8Array(1024);
    for (let drop = 0; drop < 256; drop++) {
      const time = drop >> 3, side = (drop & 7) * 2 - 7, x = 64 + (side * time >> 2), y = 62 - (time * (31 - time) >> shift);
      want[y * 16 + (x >> 3)] |= 0x80 >> (x & 7);
    }
    let cycles = 0;
    while (cycles < 200000 && m.screen().some((b, i) => b !== want[i])) { m.run(500); cycles += 500; }
    assert.deepEqual([...m.screen()], [...want]);
    m.run(20000);
    assert.deepEqual([...m.screen()], [...want], 'the picture stays');
    return { cycles, top: want.findIndex((b) => b) >> 4 };
  };
  const a = draw(text, 2), b = draw(text.replace('- t) >> 2;', '- t) >> 3;'), 3);
  assert.equal(62 - b.top, (62 - a.top) / 2);
  console.log(`fountain: ${text.split('\n').length} lines, whole after ${a.cycles} cycles, ${62 - a.top} rows high; with 3 in line 5, ${62 - b.top}`);
}
// Eight blocks for a held key; dark again when it is let go.
{
  const m = machine(example('assembly', 'bits', t('en')), 'assembly');
  m.run(5000);
  assert.ok(m.screen().every((b) => b === 0));
  for (const key of [97, 0x35, 0]) {
    m.emu.kbd = key;
    m.run(8000);
    const line = Array.from({ length: 8 }, (_, i) => ((key >> (7 - i)) & 1 ? [0xff, 0xfc] : [0, 0])).flat();
    rows(m.screen()).forEach((r, y) => assert.deepEqual(r, y >= 24 && y < 40 ? line : Array(16).fill(0), `key ${key}, row ${y}`));
  }
  console.log('eight blocks: keys 97, 53 and none as expected');
}
// Paper tape: one row for each key, not one for each moment it is held.
{
  const m = machine(example('lantern', 'tape', t('en')), 'lantern');
  m.run(3000);
  const keys = [97, 98, 98, 122];
  for (const key of keys) { m.emu.kbd = key; m.run(12000); m.emu.kbd = 0; m.run(3000); }
  const line = (key) => [0, 0, 0, 0, ...Array.from({ length: 8 }, (_, i) => ((key >> (7 - i)) & 1 ? 126 : 0)), 0, 0, 0, 0];
  rows(m.screen()).forEach((r, y) => assert.deepEqual(r, (y & 2) === 0 && keys[y >> 2] ? line(keys[y >> 2]) : Array(16).fill(0), `row ${y}`));
  console.log('paper tape: four keys, four rows');
}

// Compiled source shows the reader's own lines in the listing, before what they became.
{
  const plain = prepare(example('lantern', 'word', t('en')), 'lantern');
  const rt = createRuntime({ programs: { boot: { source: 'x: j x' } } });
  rt.loadSource('own', plain.assembly);
  const notes = listing(rt.program).rows.filter((r) => r.kind === 'note').map((r) => r.parts.map((p) => p[1]).join(''));
  assert.ok(notes.includes('# 3: say(line, line, "HELLO");'), notes.slice(0, 8).join('\n'));
  for (let i = 0; i < 40; i++) rt.transport.tick(0.05);
  assert.ok(rt.emu.vram.some((b) => b));
}

// What cannot run says why and where, and leaves the machine alone.
assert.deepEqual(prepare('', 'assembly'), { problem: 'empty' });
assert.deepEqual(prepare('# only words\n', 'assembly'), { problem: 'empty' });
assert.equal(prepare('nop\n  addd a0, a0, 1\n', 'assembly').line, 2);
const said = (source) => { const r = prepare(source, 'lantern'); return [r.line, r.key.slice(9)]; };
assert.deepEqual(said('fn main() {\n  let a = ;\n}'), [2, 'incomplete']);
assert.deepEqual(said('let a = 1\n\n// words\na = 2;'), [1, 'semicolon'], 'the line that lacks it, not the next one');
assert.deepEqual(said('let a = 1;\nsay(0, 0, "HI";\na = 2;'), [2, 'expected']);
assert.deepEqual(said('let a = 1;\na =\n'), [2, 'incomplete']);
assert.deepEqual(said('sya(0, 0, "HI");'), [1, 'noWord']);
assert.deepEqual(said('say("HI");'), [1, 'use.say']);
assert.deepEqual(said('let a = 1;\nb = 2;'), [2, 'unknown']);
assert.deepEqual(said('let a = 6 / 2;'), [1, 'divide']);
assert.deepEqual(said('let a = 6 % 2;'), [1, 'remainder']);
for (const line of ['if (a = 1) { a = 2; }', 'if a = 1 {', 'if a = 1 { a = 2; }', 'while a = 1 { a = 2; }', 'while (a = 1) { a = 2; }']) {
  assert.deepEqual(said('let a = 1;\n' + line), [2, 'equals'], line);
}
assert.deepEqual(said('let a = 1;\nif (a == 1) { a = 2; let b = 3; b = a; }\na = '), [3, 'incomplete'], 'a new value inside the braces is no comparison');
assert.deepEqual(said('while (1) {\n  dot(1, 1);\n'), [1, 'open']);
assert.equal(prepare('', 'lantern').problem, 'empty');
assert.ok(prepare('fn other() {}', 'lantern').problem);
assert.deepEqual(prepare(`.space ${ROM_BYTES + 4}`, 'assembly'), { problem: 'large', bytes: ROM_BYTES + 4 });
assert.ok(!prepare(`.space ${ROM_BYTES - 4}\nnop`, 'assembly').problem);
assert.equal(prepare('nop\n.word 1, 2\nli a0, 0x20180\n', 'assembly').count, 3, 'data is not counted as instructions');
console.log('EDITOR OK');
