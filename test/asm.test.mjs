// The assembler: pseudo-instructions, directives, expressions, labels, errors.
// Run: node test/asm.test.mjs
import assert from 'node:assert/strict';
import { assemble } from '../src/asm.js';
import { disasm } from '../src/isa.js';
import { Emu } from '../src/emu.js';

let checks = 0;
function eq(actual, expected, what) {
  checks++;
  if (actual !== expected) assert.equal(actual, expected, what);
}
function same(actual, expected, what) {
  checks++;
  assert.deepEqual(actual, expected, what);
}
const hex = (w) => '0x' + (w >>> 0).toString(16).padStart(8, '0');
const bytesOf = (source, options) => [...assemble(source, options).bytes];

function wordsOf(source, options) {
  const { bytes } = assemble(source, options);
  assert.equal(bytes.length % 4, 0, `${source} is ${bytes.length} bytes`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  return Array.from({ length: bytes.length / 4 }, (_, i) => view.getUint32(4 * i, true));
}
// The source must assemble to exactly these words, written by hand.
function words(source, expected, options) {
  same(wordsOf(source, options).map(hex), expected.map(hex), source);
}
// The value of an expression, read back from a .word.
function value(expression, expected, before = '') {
  const got = wordsOf(`${before}\n.org 0x100\n.word ${expression}`).at(-1);
  eq(hex(got), hex(expected), expression);
}
let errors = 0;
function error(source, line, pattern) {
  checks++;
  errors++;
  assert.throws(() => assemble(source), (e) => {
    assert.ok(e instanceof Error);
    assert.match(e.message, new RegExp(`^line ${line}: `), `'${source}' gives '${e.message}'`);
    assert.match(e.message, pattern, `'${source}' gives '${e.message}'`);
    return true;
  }, `no error for '${source}'`);
}

// ---- pseudo-instructions, against hand-encoded words ----

words('nop', [0x00000013]);
words('mv a0, a1', [0x00058513]); //            addi a0, a1, 0
words('not a0, a1', [0xfff5c513]); //           xori a0, a1, -1
words('neg a0, a1', [0x40b00533]); //           sub a0, zero, a1
words('seqz a0, a1', [0x0015b513]); //          sltiu a0, a1, 1
words('snez a0, a1', [0x00b03533]); //          sltu a0, zero, a1
words('sltz a0, a1', [0x0005a533]); //          slt a0, a1, zero
words('sgtz a0, a1', [0x00b02533]); //          slt a0, zero, a1
words('beqz a0, 8', [0x00050463]); //           beq a0, zero, +8
words('bnez a0, 8', [0x00051463]); //           bne a0, zero, +8
words('blez a0, 8', [0x00a05463]); //           bge zero, a0, +8
words('bgez a0, 8', [0x00055463]); //           bge a0, zero, +8
words('bltz a0, 8', [0x00054463]); //           blt a0, zero, +8
words('bgtz a0, 8', [0x00a04463]); //           blt zero, a0, +8
words('bgt a0, a1, 8', [0x00a5c463]); //        blt a1, a0, +8
words('ble a0, a1, 8', [0x00a5d463]); //        bge a1, a0, +8
words('bgtu a0, a1, 8', [0x00a5e463]); //       bltu a1, a0, +8
words('bleu a0, a1, 8', [0x00a5f463]); //       bgeu a1, a0, +8
words('j 8', [0x0080006f]); //                  jal zero, +8
words('jal 8', [0x008000ef]); //                jal ra, +8
words('jr a0', [0x00050067]); //                jalr zero, 0(a0)
words('jr 4(a0)', [0x00450067]);
words('jalr a0', [0x000500e7]); //              jalr ra, 0(a0)
words('ret', [0x00008067]); //                  jalr zero, 0(ra)
words('call 8', [0x00000097, 0x008080e7]); //   auipc ra, 0; jalr ra, 8(ra)
words('tail 8', [0x00000317, 0x00830067]); //   auipc t1, 0; jalr zero, 8(t1)
words('la a0, 8', [0x00000517, 0x00850513]); // auipc a0, 0; addi a0, a0, 8
// low part negative, so the high part is rounded up: 0x800 = 0x1000 - 0x800
words('la a0, 0x800', [0x00001517, 0x80050513]);
words('.org 0x1000\nla a0, 0', [...new Array(1024).fill(0), 0xfffff517, 0x00050513]);
words('nop\ncall 0x12345678', [0x00000013, 0x12345097, 0x674080e7]); // distance 0x12345674

// ---- li: the shortest expansion, and always the right value ----

words('li a0, 0', [0x00000513]);
words('li a0, -1', [0xfff00513]);
words('li a0, 0xffffffff', [0xfff00513]);
words('li a0, 2047', [0x7ff00513]);
words('li a0, -2048', [0x80000513]);
words('li a0, 0xfffff800', [0x80000513]);
words('li a0, 2048', [0x00001537, 0x80050513]); //        lui 1; addi -2048
words('li a0, 4096', [0x00001537]);
words('li a0, 0x80000000', [0x80000537]);
words('li a0, 0x7fffffff', [0x80000537, 0xfff50513]);
words('li a0, 0x12345678', [0x12345537, 0x67850513]);
words('li a0, 0x12345fff', [0x12346537, 0xfff50513]);
words('li a0, -2049', [0xfffff537, 0x7ff50513]);

const mem = new Uint8Array(0x20000);
const machine = new Emu(mem);
function run(source, steps, options = {}) {
  const { bytes } = assemble(source, options);
  mem.fill(0);
  mem.set(bytes, options.base || 0);
  machine.x.fill(0);
  machine.pc = options.base || 0;
  machine.run(steps);
  return machine;
}
let seed = 0x9e3779b9;
function rnd() {
  seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
  return seed >>> 0;
}
const LI = [0, 1, -1, 2047, 2048, -2048, -2049, 4095, 4096, 0x7ffff7ff, 0x7ffff800, 0x7fffffff, 0x80000000, 0x800007ff,
  0x80000800, 0xfffff7ff, 0xffffefff, 0xfffff000];
for (let i = 0; i < 3000; i++) LI.push(rnd(), (rnd() & 0xfffff000) >>> 0, (rnd() % 8192) - 4096);
for (const v of LI) {
  const count = assemble(`li a0, ${v}`).bytes.length / 4;
  const s = v | 0;
  eq(count, (s >= -2048 && s < 2048) || (s & 0xfff) === 0 ? 1 : 2, `size of li ${v}`);
  eq(run(`li a0, ${v}`, count).x[10], s, `li ${v}`);
}

// A symbol defined further down still gets the shortest form, and everything after it moves along.
words('li a0, end - start\nstart: nop\nend:', [0x00400513, 0x00000013]);
words('li a0, X\n.equ X, 0x5000', [0x00005537]);
words('li a0, X\nl: j l\n.equ X, 0x5001', [0x00005537, 0x00150513, 0x0000006f]);
{
  // The size of the li decides where `far` is, and where `far` is decides the size of the li.
  // With one word the label is at 2044, which fits one word.
  const at2044 = assemble('li a0, far\n.space 2040\nfar:');
  eq(at2044.labels.far, 2044); eq(at2044.lines[0].word, 0x7fc00513);
  // Four bytes more: 2048 does not fit, and the longer li pushes the label on to 2052.
  const at2052 = assemble('li a0, far\n.space 2044\nfar:');
  eq(at2052.labels.far, 2052); eq(at2052.lines[1].word, 0x80450513);
  // One li growing pushes the next one over the edge.
  const chain = assemble('li a0, end\nli a1, end - 4\n.space 2040\nend:');
  eq(chain.labels.end, 2056);
  eq(run('li a0, end\nli a1, end - 4\n.space 2040\nend:', 4).x[11], 2052);
}

// la, call, tail reach their target from anywhere, both ways
for (const base of [0, 0x10000]) {
  for (const gap of [0, 4, 2036, 2040, 2044, 2048, 4096, 6000]) {
    eq(run(`la a0, x\n.space ${gap}\nx:`, 2, { base }).x[10], base + 8 + gap, 'la forward');
    eq(run(`j 1f\nx: .space ${gap}\n1: la a0, x`, 3, { base }).x[10], base + 4, 'la backward');
    eq(run(`call x\n.space ${gap}\nx:`, 2, { base }).pc, base + 8 + gap, 'call'); eq(machine.x[1], base + 8);
    eq(run(`tail x\n.space ${gap}\nx:`, 2, { base }).pc, base + 8 + gap, 'tail'); eq(machine.x[1], 0);
  }
}

// ---- operand forms and register names ----

words('lw a0, (a1)', [0x0005a503]);
words('lw a0, 4+4*2(a1)', [0x00c5a503]);
words('lw a0, (4+4)*2(a1)', [0x0105a503]);
words('lw a0, (4)(a1)', [0x0045a503]);
words('lw a0, %lo(0x1804)(a1)', [0x8045a503]);
words('sw a0, -4(sp)', [0xfea12e23]);
words('jalr ra, 8(t0)', [0x008280e7]);
words('jalr ra, t0, 8', [0x008280e7]);
words('jalr zero, t0', [0x00028067]);
words('add x8, fp, s0', [0x00840433]);
words('add x31, t6, x31', [0x01ff8fb3]);
words('fence', [0x0ff0000f]);
words('fence rw, w', [0x0310000f]);
words('ADDI a0, a0, 1', [0x00150513]);
words('addi a0, a0, 0xffffffff', [0xfff50513]); // -1 written as a 32-bit pattern
words('addi a0, a0, ~7', [0xff850513]);
words('andi a0, a0, ~7', [0xff857513]);
words('lui a0, %hi(0x12345fff)\naddi a0, a0, %lo(0x12345fff)', [0x12346537, 0xfff50513]);

// ---- branch and jump targets are absolute addresses; the edges of their reach ----

words('beq x0, x0, 8', [0x00000463]);
words('beq x0, x0, 0x10008', [0x00000463], { base: 0x10000 });
words('nop\nbeq x0, x0, .', [0x13, 0x00000063]);
words('beq x0, x0, . + 4094', [0x7e000fe3]);
words('beq x0, x0, 0xfffffffc', [0xfe000ee3]);
eq(assemble('l: .space 4096\nbeq x0, x0, l').lines.at(-1).word >>> 0, 0x80000063);
eq(assemble('l: .space 1048576\nj l').lines.at(-1).word >>> 0, 0x8000006f);
eq(assemble('j l\n.space 1048568\nl:').lines[0].word >>> 0, 0x7fdff06f);

// ---- labels ----

{
  const { labels, bytes } = assemble('a: b: nop\nc:\n  nop\n.L1$x_2: d: .byte 1\nend:');
  same(labels, { a: 0, b: 0, c: 4, '.L1$x_2': 8, d: 8, end: 9 });
  eq(bytes.length, 9);
}
same(assemble('x: nop\ny:', { base: 0x10000 }).labels, { x: 0x10000, y: 0x10004 });
same(Object.keys(assemble('1: nop\n.equ K, 4\nfoo:').labels), ['foo'], 'only named labels are listed');
eq(assemble('constructor: nop\n__proto__: nop').labels.constructor, 0);
// numeric labels: b is the nearest at or before, f the nearest after
words('1: nop\n1: j 1b\nj 1f\nj 1b\n1: j 1b', [
  0x00000013,
  0x0000006f, // to itself
  0x0080006f, // two ahead
  0xff9ff06f, // back to the second one
  0x0000006f,
]);
words('0: j 0b\n10: j 10b\nj 0f\n0:', [0x0000006f, 0x0000006f, 0x0040006f]);
value('1b - 0b', 4, '0: nop\n1: nop');

// ---- expressions ----

value('1 + 2 * 3', 7);
value('(1 + 2) * 3', 9);
value('10 - 4 - 3', 3);
value('100 / 7 / 2', 7);
value('100 % 30 % 7', 3);
value('2 * 10 % 6', 2);
value('-7 / 2', -3);
value('-7 % 3', -1);
value('1 << 4 + 1', 32); //      + binds tighter than <<
value('0xff & 0x0f << 4', 0xf0); // << tighter than &
value('1 | 6 ^ 3 & 2', 5); //    & over ^ over |: 1 | (6 ^ (3 & 2)) = 1 | 4
value('256 >> 4 >> 1', 8);
value('-256 >> 4', -16);
value('1 << 31', 0x80000000);
value('(1 << 40) >> 38', 4); //  no wrap at 32 bits in between
value('~0', -1);
value('~0xf0 & 0xff', 0x0f);
value('- - 3', 3);
value('-~3', 4);
value('+5', 5);
value('0x7F + 0b101 + 0B1 + 0XfF', 0x7f + 5 + 1 + 255);
value("'a'", 97);
value("'\\n' + '\\t' * 256", 10 + 9 * 256);
value("'\\'' + '\"' + '\\\\'", 39 + 34 + 92);
value("'#' + ',' + ':' + '(' + ' ' + '/'", 35 + 44 + 58 + 40 + 32 + 47);
value("'\\0' + '\\x41' + '\\101'", 65 + 65);
value('%hi(0x12345fff)', 0x12346);
value('%lo(0x12345fff)', -1);
value('%hi(0xfffff800)', 0);
value('%hi(-1) + %lo(-1)', -1);
value('17 %lo', 2, '.equ lo, 5'); // a % between two values is the remainder
value('%lo(17 % (5)) + 1', 3);
value('.', 0x100);
value('sym + 4', 12, '.org 8\nsym:');
same(wordsOf('.word later - 1\nlater:'), [3], 'a forward reference in data');

// ---- directives ----

same(bytesOf('.byte 1, -1, 255, -128, \'A\''), [1, 255, 255, 128, 65]);
same(bytesOf('.half 0x1234, -2, 65535, -32768'), [0x34, 0x12, 0xfe, 0xff, 0xff, 0xff, 0, 0x80]);
same(bytesOf('.word 0x12345678, -1, 4294967295, -2147483648'),
  [0x78, 0x56, 0x34, 0x12, 255, 255, 255, 255, 255, 255, 255, 255, 0, 0, 0, 0x80]);
same(bytesOf('.ascii "ab", "c"'), [97, 98, 99]);
same(bytesOf('.asciz "ab", "c"'), [97, 98, 0, 99, 0]);
same(bytesOf('.string "a#b//c, d:e"'), [...Buffer.from('a#b//c, d:e'), 0]);
same(bytesOf('.ascii "\\n\\t\\r\\0\\\\\\"\\x7e\\x41\\101\'"'), [10, 9, 13, 0, 92, 34, 0x7e, 0x41, 65, 39]);
same(bytesOf('.ascii ""'), []);
same(bytesOf('.asciz ""'), [0]);
same(bytesOf('.space 3\n.byte 1\n.zero 2'), [0, 0, 0, 1, 0, 0]);
same(bytesOf('.space 2, 0xee\n.space 0\n.byte 1'), [0xee, 0xee, 1]);
same(bytesOf('.byte 1\n.align 2\n.byte 2\n.align 0\n.byte 3\n.align 1\n.byte 4'), [1, 0, 0, 0, 2, 3, 4]);
same(bytesOf('.byte 1\n.align 3\nx: .byte 2'), [1, 0, 0, 0, 0, 0, 0, 0, 2]);
eq(assemble('.byte 1\n.align 3\nx:', { base: 0x10004 }).labels.x, 0x10008, '.align works on addresses');
same(bytesOf('.byte 1\n.org 4\n.byte 2\n.org 5\n.byte 3'), [1, 0, 0, 0, 2, 3]);
eq(assemble('.org 0x10010\nx: .byte 1', { base: 0x10000 }).bytes.length, 17, '.org takes an address');
value('A + B', 7, '.equ A, 3\n.set B, A + 1');
value('N', 5, '.equ N, M * 5\n.equ M, 1'); // through a definition further down
same(wordsOf('.set N, 1\n.word N\n.set N, N + 1\n.word N\n.word M\n.set M, 9'), [1, 2, 9]);
same(bytesOf('.text\n.globl main\nmain: .byte 1\n.data\n.byte 2'), [1, 2]);
same(bytesOf(''), []);
same(bytesOf('# only\n\n  // comments\n'), []);
same(wordsOf('nop # one\r\nnop // two\r\n\tnop'), [0x13, 0x13, 0x13], 'comments and line endings');
same(bytesOf('.equ N, 2\n.space N * 2 - 1, N\n.byte 9'), [2, 2, 2, 9]);

// ---- the line table ----

{
  const { lines } = assemble([
    'start:  li a0, 0x12345678   # two words',
    '',
    '  .byte 1, 2',
    'msg: .asciz "hey"',
    '  .align 2',
    '  .space 4',
    '  .half 7',
    '  .align 2',
    'l: addi a0, a0, 1',
  ].join('\n'), { base: 0x100 });
  same(lines.map((l) => [l.addr, l.size, l.lineNo]), [
    [0x100, 4, 1], [0x104, 4, 1], [0x108, 1, 3], [0x109, 1, 3], [0x10a, 4, 4], [0x110, 4, 6], [0x114, 2, 7], [0x118, 4, 9],
  ]);
  eq(lines[0].text, 'start:  li a0, 0x12345678   # two words', 'text is the trimmed line');
  eq(lines[2].text, '.byte 1, 2');
  same(lines.map((l) => (l.word === undefined ? null : disasm(l.word, l.addr))), [
    'lui a0, 0x12345', 'addi a0, a0, 1656', null, null, null, null, null, 'addi a0, a0, 1',
  ]);
}

// ---- errors, each with its line ----

const BAD_LINES = [
  ['addi a0, a0, 2048', /range/], ['addi a0, a0, -2049', /range/], ['addi a0, a0, 0x100000000', /32 bits/],
  ['lw a0, 2048(a1)', /range/], ['sw a0, -2049(a1)', /range/], ['jalr ra, 2048(a1)', /range/],
  ['slli a0, a0, 32', /range/], ['srai a0, a0, -1', /range/], ['lui a0, 0x100000', /range/], ['auipc a0, 0x100000', /range/],
  ['li a0, 0x100000000', /32 bits/], ['li a0, -2147483649', /32 bits/],
  ['beq a0, a1, . + 4096', /range/], ['beq a0, a1, . + 4098', /range/], ['bnez a0, . + 5', /odd/],
  ['j . + 1048576', /range/], ['j . + 1', /odd/], ['j nowhere', /undefined symbol 'nowhere'/], ['li a0, nowhere', /undefined/],
  ['.byte 256', /fit/], ['.byte -129', /fit/], ['.half 65536', /fit/], ['.half -32769', /fit/],
  ['.word 4294967296', /32 bits/], ['.word -2147483649', /32 bits/], ['.word nowhere', /undefined/],
  ['.space -1', /negative/], ['.space 0x7fffffff', /larger/], ['.space later\nlater:', /before/], ['.space 1, 256', /fit/],
  ['.align -1', /range/], ['.align 17', /range/], ['.org 0', /behind/], ['.org later\nlater:', /before/],
  ['.ascii 5', /string/], ['.ascii "abc', /closed/], ['.ascii "\\q"', /escape/], ['.ascii "é"', /ASCII/], ['.asciz', /operand/],
  ['.equ 5, 5', /name/], ['.equ X', /operand/], ['.equ a0, 5', /register/], ['.equ X, X + 1', /itself/],
  ['.equ X, Y\n.equ Y, X', /itself/], ['.foo 1', /unknown directive/], ['.byte', /operand/],
  ['mul a0, a1, a2', /unknown instruction 'mul'/], ['toString a0', /unknown instruction/], ['constructor', /unknown instruction/],
  ['add a0, a1', /3 operands/], ['add a0, a1, 5', /register/], ['add a0, a1, a9', /register/], ['nop a0', /operand/],
  ['ret 1', /operand/], ['li a0', /operand/], ['addi a0, a0, a1', /register 'a1'/], ['lw a0, a1', /offset\(register\)/],
  ['lw a0, 4', /offset\(register\)/], ['lw a0, 4(5)', /offset\(register\)/], ['mv a0, 5', /register/], ['fence x, y', /fence/],
  ['li a0, ', /operand/], ['add a0,, a1', /operand/], ['li a0, 1 +', /expression/], ['li a0, (1', /'\)'/], ['li a0, 1)', /'\)'/],
  ['li a0, 1 2', /'2'/], ['li a0, 1 / 0', /zero/], ['li a0, 1 % 0', /zero/], ['li a0, 1 << 64', /range/], ['li a0, 1 << -1', /range/],
  ['li a0, %foo(1)', /%hi/], ['li a0, %hi 5', /%hi/], ['li a0, 0x', /number/], ['li a0, 12ab', /number/], ['li a0, 0b12', /number/],
  ['li a0, 010', /octal/], ["li a0, 'ab'", /closed/], ["li a0, ''", /empty/], ["li a0, 'a", /closed/], ['li a0, "a"', /string/],
  ['li a0, @', /unexpected/], ['j 1b', /1b/], ['j 7f', /7f/], ['a0: nop', /register/], ['5 + 5', /instruction/],
  ['before: nop', /already defined on line 1/], ['.equ before, 1', /already defined on line 1/],
];
for (const [text, pattern] of BAD_LINES) {
  const [first, ...rest] = text.split('\n');
  error(['before: nop', '# comment', '', `  ${first}`, '.align 2', 'nop', ...rest].join('\n'), 4, pattern);
}
error('.byte 1\nnop', 2, /multiple of 4/);
error('nop\r\n\r\nbad', 3, /unknown instruction/);
error('.equ X, 1\nX: nop', 2, /already defined on line 1/);
error('l: .space 4100\nbeq x0, x0, l', 2, /range/);
error('l: .space 1048580\nj l', 2, /range/);
error('j l\n.space 1048576\nl:', 1, /range/);
checks++; assert.throws(() => assemble('nop', { base: -4 }), /base/);
checks++; assert.throws(() => assemble('nop', { base: 0.5 }), /base/);

console.log(`asm: ok, ${checks} checks (${LI.length} li values executed, ${errors} error cases with their line)`);
