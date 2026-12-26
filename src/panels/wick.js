// Wick in the editor: what a reader writes, made into a program for the machine.
//
// The compiler in lang/ is used as it is. Before it, three conveniences for a first program:
//   - statements outside any function are the program's main;
//   - a text in quotes, given to a function, becomes the four numbers that hold its letters (16 at most),
//     and a letter in single quotes becomes its code;
//   - the ready-made words below. They are written in Wick too, are compiled with the reader's text, run on
//     the same gates and stand in the listing. Only those a program uses are added, after its last line.
// Nothing is added in front of the reader's lines, so a line has the same number here, in the compiler's
// source map and on the page.
import { compile } from '../../lang/compiler.js';
import { scanLantern } from '../../lang/parser.js';

export const TEXT_MAX = 16;

const WORDS = {
  say: { args: 'column, line, "text"', uses: ['letter'], source: `fn say(column, line, a, b, c, d) {
  let n = 0;
  while (n < 16) {
    if ((a & 255) == 0) { return n; }
    if (column + n > 15) { return n; }
    letter(column + n, line, a & 255);
    n = n + 1;
    a = (a >> 8) & 0xffffff;
    if ((n & 3) == 0) { a = b; b = c; c = d; }
  }
}` },
  // The screen can be written and not read, so whatever is drawn is also kept in working memory.
  letter: { source: `fn letter(column, line, code) {
  let from = @FONT + ((code - 32) << 3);
  let to = 0x20000 + ((line & 7) << 7) + (column & 15);
  let end = from + 8;
  while (from < end) {
    let bits = read8(from);
    write8(to, bits);
    write8(to - 0x10000, bits);
    from = from + 1;
    to = to + 16;
  }
}` },
  dot: { args: 'x, y', source: `fn dot(x, y) {
  let at = 0x20000 + ((y & 63) << 4) + ((x & 127) >> 3);
  let bits = read8(at - 0x10000) | (128 >> (x & 7));
  write8(at, bits);
  write8(at - 0x10000, bits);
}` },
  key: { args: '', source: `fn key() {
  return read8(0x30000);
}` },
  wait: { args: 'ticks', source: `fn wait(ticks) {
  let start = read32(0x30004);
  while (read32(0x30004) - start < ticks) {}
}` },
  clear: { args: '', source: `fn clear() {
  let at = 0;
  while (at < 1024) {
    write32(0x20000 + at, 0);
    write32(0x10000 + at, 0);
    at = at + 4;
  }
}` },
};
/** The words a reader may use: [{ name, args }]. */
export const READY = Object.keys(WORDS).filter((name) => WORDS[name].args !== undefined).map((name) => ({ name, args: WORDS[name].args }));

// ── letters ─────────────────────────────────────────────────────────────────────────────────────
// The machine's own font (programs/font.inc.s) has the 95 signs of ASCII and one more. The Ukrainian
// capitals that look like none of them follow it, drawn for this page on the same 5 by 7 grid.
const DRAWN = {
  Б: ['#####', '#....', '#....', '####.', '#...#', '#...#', '####.'],
  Г: ['#####', '#....', '#....', '#....', '#....', '#....', '#....'],
  Ґ: ['....#', '#####', '#....', '#....', '#....', '#....', '#....'],
  Д: ['..##.', '.#.#.', '.#.#.', '.#.#.', '.#.#.', '#####', '#...#'],
  Є: ['.###.', '#...#', '#....', '###..', '#....', '#...#', '.###.'],
  Ж: ['#.#.#', '#.#.#', '.###.', '..#..', '.###.', '#.#.#', '#.#.#'],
  З: ['.###.', '#...#', '....#', '..##.', '....#', '#...#', '.###.'],
  И: ['#...#', '#...#', '#..##', '#.#.#', '##..#', '#...#', '#...#'],
  Ї: ['.#.#.', '.....', '.###.', '..#..', '..#..', '..#..', '.###.'],
  Й: ['.###.', '.....', '#...#', '#..##', '#.#.#', '##..#', '#...#'],
  Л: ['..###', '.#..#', '.#..#', '.#..#', '.#..#', '.#..#', '#...#'],
  П: ['#####', '#...#', '#...#', '#...#', '#...#', '#...#', '#...#'],
  У: ['#...#', '#...#', '#...#', '.####', '....#', '#...#', '.###.'],
  Ф: ['..#..', '.###.', '#.#.#', '#.#.#', '#.#.#', '.###.', '..#..'],
  Ц: ['#..#.', '#..#.', '#..#.', '#..#.', '#..#.', '#####', '....#'],
  Ч: ['#...#', '#...#', '#...#', '.####', '....#', '....#', '....#'],
  Ш: ['#.#.#', '#.#.#', '#.#.#', '#.#.#', '#.#.#', '#.#.#', '#####'],
  Щ: ['#.#.#', '#.#.#', '#.#.#', '#.#.#', '#.#.#', '#####', '....#'],
  Ь: ['#....', '#....', '#....', '####.', '#...#', '#...#', '####.'],
  Ю: ['#..#.', '#.#.#', '#.#.#', '###.#', '#.#.#', '#.#.#', '#..#.'],
  Я: ['.####', '#...#', '#...#', '.####', '..#.#', '.#..#', '#...#'],
};
const DRAWN_FROM = 128, DRAWN_LETTERS = Object.keys(DRAWN);
const SAME = { А: 'A', В: 'B', Е: 'E', І: 'I', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', Х: 'X', '\u2019': "'", '\u2014': '-' };
const OWN_SHAPES = DRAWN_LETTERS.flatMap((c) => [...DRAWN[c].map((row) => parseInt(row.replace(/#/g, '1').replace(/\./g, '0'), 2) << 3), 0]);

/** The code of a letter in this font, or 0. */
export function letterCode(char) {
  const up = /[\u0400-\u04ff]/.test(char) ? char.toUpperCase() : char, same = SAME[up] || up;
  const code = same.charCodeAt(0);
  if (code >= 32 && code < 127) return code;
  const at = DRAWN_LETTERS.indexOf(up);
  return at < 0 ? 0 : DRAWN_FROM + at;
}

// ── from the reader's text to the compiler's ────────────────────────────────────────────────────
/** A mistake found before the compiler: its line, and the words for it in text.js. */
export class Mistake extends Error {
  constructor(line, key, vars = {}) { super(key); Object.assign(this, { line, key, vars }); }
}
const PIECE = /\/\/[^\r\n]*|"[^"\r\n]*"?|'[^'\r\n]*'?/g;

/** The same text, the same length, with quoted pieces turned into plain names: for the colours. */
export function masked(source) {
  const quotes = [];
  const text = source.replace(PIECE, (piece, at) => {
    if (piece.startsWith('//')) return piece;
    quotes.push({ start: at, end: at + piece.length });
    return 'q'.repeat(piece.length);
  });
  return { text, quotes };
}

/** Quoted letters as numbers. Also the codes of the single letters, the keys the program asks for. */
function numbers(source) {
  const letters = new Set();
  const text = source.replace(PIECE, (piece, at) => {
    if (piece.startsWith('//')) return piece;
    const line = source.slice(0, at).split(/\r\n?|\n/).length, quote = piece[0];
    if (piece.length < 2 || !piece.endsWith(quote)) throw new Mistake(line, 'prog.err.quote', { quote });
    const chars = [...piece.slice(1, -1)];
    const codes = chars.map((c) => {
      const code = letterCode(c);
      if (!code) throw new Mistake(line, 'prog.err.letter', { letter: c });
      return code;
    });
    if (quote === "'") {
      if (codes.length !== 1) throw new Mistake(line, 'prog.err.one', {});
      letters.add(codes[0]);
      return String(codes[0]);
    }
    if (codes.length > TEXT_MAX) throw new Mistake(line, 'prog.err.long', { n: codes.length });
    if (!/[(,]\s*$/.test(source.slice(0, at))) throw new Mistake(line, 'prog.err.where', {});
    const words = [0, 0, 0, 0];
    codes.forEach((code, i) => { words[i >> 2] += code * 256 ** (i & 3); });
    return words.map((w) => (w > 255 ? '0x' + w.toString(16) : String(w))).join(', ');
  });
  return { text, letters: [...letters] };
}

/** Statements that stand outside any function become main. Returns the text and the functions it defines. */
function wrap(text) {
  const tokens = scanLantern(text).filter((k) => k.kind !== 'comment' && k.kind !== 'end');
  if (!tokens.length) return { text: '', defined: new Set(), called: new Set() };
  const open = [], defined = new Set(), called = new Set();
  let firstFn = -1, round = 0, odd = null, asks = false; // asks: between if or while and its {, with or without brackets
  tokens.forEach((k, i) => {
    if (k.kind === 'invalid' && !/^[0-9]/.test(k.text)) throw new Mistake(k.line, k.text === '/' ? 'prog.err.divide' : k.text === '%' ? 'prog.err.remainder' : 'prog.err.sign', { what: k.text });
    if (k.text === '(') round++;
    else if (k.text === ')') round--;
    else if (k.text === ';') round = 0;
    if (k.text === 'if' || k.text === 'while') asks = true;
    else if ('{;}'.includes(k.text)) asks = false;
    if (k.text === '=' && (round > 0 || asks)) throw new Mistake(k.line, 'prog.err.equals');
    if (!odd && k.text === 'fn' && open.length) odd = { line: k.line, key: 'prog.err.inner' };
    if (!odd && k.text === 'else' && tokens[i - 1]?.text !== '}') odd = { line: k.line, key: 'prog.err.else' };
    if (k.text === '{') open.push(k);
    else if (k.text === '}' && !open.pop()) throw new Mistake(k.line, 'prog.err.close');
    else if (k.text === 'fn' && !open.length) {
      if (firstFn < 0) firstFn = i;
      if (tokens[i + 1]) defined.add(tokens[i + 1].text);
    } else if (k.kind === 'identifier' && tokens[i + 1]?.text === '(' && tokens[i - 1]?.text !== 'fn') called.add(k.text);
  });
  if (open.length) throw new Mistake(open.pop().line, 'prog.err.open');
  if (odd) throw new Mistake(odd.line, odd.key); // only when every { is closed: a forgotten } is the commoner mistake and is said first
  if (firstFn === 0) return { text, defined, called };
  if (defined.has('main')) throw new Mistake(tokens[0].line, 'prog.err.outside');
  // The closing brace goes right after main's last statement, on its line: no line of its own.
  const last = tokens[(firstFn < 0 ? tokens.length : firstFn) - 1].end;
  return { text: 'fn main() { ' + text.slice(0, last) + ' }' + text.slice(last), defined, called };
}

function withWords(text, defined, called, font) {
  const need = new Set();
  const ask = (name) => { if (!WORDS[name] || defined.has(name) || need.has(name)) return; need.add(name); (WORDS[name].uses || []).forEach(ask); };
  called.forEach(ask);
  let out = text, line = text.split(/\r\n?|\n/).length;
  const words = [];
  for (const name of Object.keys(WORDS)) {
    if (!need.has(name)) continue;
    const source = WORDS[name].source.replace('@FONT', '0x' + font.toString(16));
    out += '\n' + source;
    const count = source.split('\n').length;
    words.push({ name, first: line + 1, last: line + count, lines: source.split('\n') });
    line += count;
  }
  return { text: out, words, letters: need.has('letter') };
}

/**
 * translate(source, fontBytes) -> {
 *   assembly      for the machine, with the lines of the source as comments before what they became
 *   text          exactly what the compiler was given
 *   lines         how many lines of it are the reader's
 *   words         the ready-made words added: [{ name, first, last, lines }]
 *   lineAt        address -> line of `text`, from the compiler's source map (null: the compiler's own)
 *   addressesOf   line of `text` -> its instruction addresses
 *   functions     [{ name, start, leave, end, frame }], to read who called whom from the stack
 *   halt, count, keys }
 * Throws Mistake, or the compiler's own SyntaxError.
 */
export function translate(source, fontBytes) {
  const { text, letters } = numbers(source);
  const main = wrap(text);
  if (!main.text) return null;
  const lines = source.split(/\r\n?|\n/).length;
  let font = 0x4000, made, out;
  for (;;) {
    made = withWords(main.text, main.defined, main.called, font);
    try { out = compile(made.text); } catch (error) { error.given = made.text; throw error; } // its lines and columns are of this text
    const size = out.instructions.length * 4;
    if (!made.letters || size <= font) break;
    font = (size + 0xfff) & ~0xfff;
  }
  const rows = out.assembly.split('\n'), written = source.split(/\r\n?|\n/), given = made.text.split('\n');
  const before = new Map();
  let last = 0;
  for (const { sourceLine, assemblyLine } of out.instructions) {
    if (sourceLine && sourceLine !== last) {
      const word = made.words.find((w) => sourceLine >= w.first && sourceLine <= w.last);
      before.set(assemblyLine, word ? `# ${word.name}: ${given[sourceLine - 1].trim()}` : `# ${sourceLine}: ${written[sourceLine - 1].trim()}`);
    }
    last = sourceLine || last;
  }
  const listing = rows.flatMap((row, i) => (before.has(i + 1) ? [before.get(i + 1), row] : [row]));
  if (made.letters) {
    const shapes = [...fontBytes, ...OWN_SHAPES];
    listing.push('', `.org 0x${font.toString(16)}`, 'letters:');
    for (let i = 0; i < shapes.length; i += 8) listing.push('    .byte ' + shapes.slice(i, i + 8).map((b) => '0x' + b.toString(16).padStart(2, '0')).join(', '));
  }
  return {
    assembly: listing.join('\n') + '\n', text: made.text, lines, words: made.words,
    lineAt: out.sourceMap.addressToLine, addressesOf: out.sourceMap.lineToAddresses,
    functions: functionsOf(rows, out.instructions), halt: out.halt, count: out.instructions.length, keys: letters,
  };
}

/** Where each compiled function starts, begins to leave, and how large its frame is. */
function functionsOf(rows, instructions) {
  const addressOf = new Map(instructions.map((i) => [i.assemblyLine, i.address]));
  const next = (i) => { while (i < rows.length && !addressOf.has(i + 1)) i++; return addressOf.get(i + 1); };
  const list = [];
  rows.forEach((row, i) => {
    const fn = /^fn_(\w+):/.exec(row);
    if (fn) list.push({ name: fn[1], start: next(i), leave: -1, end: instructions.length * 4, frame: -parseInt(/sp, sp, (-\d+)/.exec(rows[i + 1])[1], 10) });
    else if (/^lang_return_\d+:/.test(row)) list[list.length - 1].leave = next(i);
  });
  list.forEach((f, i) => { if (list[i + 1]) f.end = list[i + 1].start; });
  return list;
}
