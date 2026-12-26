// What stands between the editor and the machine: checking a source, turning it into assembly the
// listing can follow, and the examples. No page here, so node can test all of it.
import { assemble } from '../asm.js';
import { scanLantern } from '../../lang/parser.js';
import { translate } from './wick.js';
import { explainMistake } from './mistakes.js';
import { listing } from './model.js';

export const LANGUAGES = ['lantern', 'assembly'];
export const ROM_BYTES = 0x10000;

/**
 * prepare(source, language, font) -> when it can run:
 *   { assembly, bytes, count, lineAt, made }   lineAt: address -> line of the source; made: translate()'s answer
 * or { problem: 'empty' } | { problem: 'large', bytes } | { problem: 'line', line, key, vars }, a text of text.js.
 * font: the 768 bytes of the machine's own letters.
 */
export function prepare(source, language, font) {
  try {
    const made = language === 'lantern' ? translate(source, font) : null;
    if (language === 'lantern' && !made) return { problem: 'empty' };
    const assembly = made ? made.assembly : source;
    const out = assemble(assembly), bytes = out.bytes.length;
    if (!bytes) return { problem: 'empty' };
    if (bytes > ROM_BYTES) return { problem: 'large', bytes };
    const lineAt = {};
    if (!made) for (const rec of out.lines) if (rec.word !== undefined) lineAt[rec.addr] = rec.lineNo;
    return { assembly, bytes, count: made ? made.count : listing({ source: assembly, ...out }).rowAt.size, lineAt: made ? made.lineAt : lineAt, made };
  } catch (error) {
    if (!source.trim()) return { problem: 'empty' };
    if (error.key) return { problem: 'line', line: error.line, key: error.key, vars: error.vars };
    const found = explainMistake(error.message, language);
    const last = source.split(/\r\n?|\n/).length;
    const { line, key } = missing(error, found) || found;
    return { problem: 'line', line: Math.max(1, Math.min(last, line)), key, vars: found.vars };
  }
}

// The parser notices that something is missing only at the next word, which may be lines further down.
// The reader has to look where it is missing: after the word before that one.
function missing(error, { line, column, key }) {
  if (!error.given || !['prog.err.semicolon', 'prog.err.expected', 'prog.err.incomplete', 'prog.err.name'].includes(key)) return null;
  const tokens = scanLantern(error.given).filter((k) => k.kind !== 'comment');
  const before = tokens[tokens.findIndex((k) => k.line === line && k.column === column) - 1];
  if (!before) return null;
  // It asks for "a name" also where a value is missing. Only after let and fn is it a name that lacks.
  if (key === 'prog.err.name' && !['let', 'fn'].includes(before.text)) return { line: before.line, key: 'prog.err.incomplete' };
  return { line: before.line, key };
}

// Comments are written as @1, @2, ... and come from text.js, in the reader's language.
const SOURCES = {
  assembly: {
    wall: `# @1
  li    a0, 0x20000   # @2
  li    a1, 0         # @3
  li    a2, 1024
next:
  li    t2, 0
  srli  t0, a1, 4     # @4
  andi  t1, t0, 7
  beqz  t1, draw      # @5
  srli  t0, t0, 3
  xor   t0, t0, a1    # @6
  andi  t0, t0, 1
  li    t2, 0xff
  sub   t2, t2, t0    # @7
draw:
  add   t0, a0, a1
  sb    t2, 0(t0)     # @8
  addi  a1, a1, 1
  bne   a1, a2, next
stop:
  j     stop          # @9
`,
    bits: `# @1
  li    s0, 0x30000   # @2
  li    s1, 0         # @3
  li    s2, 0xfcff    # @4
wait:
  lbu   a0, 0(s0)
  beq   a0, s1, wait  # @5
  mv    s1, a0
  li    a1, 0x20180   # @6
  li    a2, 0x20280   # @7
row:
  slli  t0, a0, 24    # @8
  li    t1, 8
bit:
  sltz  t2, t0        # @9
  neg   t2, t2        # @10
  and   t2, t2, s2
  sh    t2, 0(a1)
  slli  t0, t0, 1
  addi  a1, a1, 2
  addi  t1, t1, -1
  bnez  t1, bit
  bne   a1, a2, row
  j     wait
`,
  },
  lantern: {
    // The first program anyone sees here: five lines, no comments.
    word: `let line = 0;
while (line < 8) {
  say(line, line, "HELLO");
  line = line + 1;
}
`,
    fountain: `let drop = 0;
while (drop < 256) {
  let t = drop >> 3;
  let jet = (drop & 7) * 2 - 7;
  let up = t * (31 - t) >> 2;
  let side = jet * t >> 2;
  dot(64 + side, 62 - up);
  drop = drop + 1;
}
`,
    curve: `let x = 0;
while (x < 128) {
  dot(x, 63 - (x * x >> 8));
  x = x + 1;
}
`,
    sketch: `let x = 64;
let y = 32;
while (1) {
  dot(x, y);
  if (key() == 'a') { x = x - 1; }
  if (key() == 'd') { x = x + 1; }
  if (key() == 'w') { y = y - 1; }
  if (key() == 's') { y = y + 1; }
  wait(300);
}
`,
    tape: `// @1
fn main() {
  let line = 0x20004;
  let before = 0;
  while (1) {
    let key = read8(0x30000);  // @2
    if (key != before) {
      if (key != 0) {
        punch(line, key);
        line = line + 64;  // @3
        if (line >= 0x20400) { line = 0x20004; }
      }
      before = key;
    }
  }
}

// @4
fn punch(address, key) {
  let bit = 7;
  while (bit >= 0) {
    let mark = 0;
    if ((key >> bit) & 1) { mark = 126; }
    write8(address, mark);
    write8(address + 16, mark);
    address = address + 1;
    bit = bit - 1;
  }
}
`,
  },
};
export const EXAMPLES = { lantern: ['word', 'fountain', 'curve', 'sketch', 'tape'], assembly: ['wall', 'bits'] };

/** An example with its comments in the reader's language: t is the page's text lookup. */
export const example = (language, id, t) => SOURCES[language][id].replace(/@(\d+)/g, (_, n) => t(`prog.ex.${language}.${id}.${n}`).replace(/\u00a0/g, ' ')).trimEnd(); // plain spaces: this is a program
