// Which line of the reader's program is running: read from the machine, never remembered.
//
// The program counter gives the instruction, the compiler's source map gives its line. When the counter is
// inside a ready-made word (say, dot, ...), the line that called it is found the way the machine itself will
// find its way back: from the return addresses in the ra register and on the stack in RAM.
const SP = 2, S0 = 8, RA = 1;

/**
 * where(made, address, reg, mem32) -> { line, word, wordLine, state }
 *   line      the reader's line, 0 when no line of theirs is running
 *   word      the ready-made word the counter is inside, or ''. Then `line` is the line that called it.
 *   wordLine  the word's own line, as text
 *   state     'run' | 'start' (before main) | 'done' (main has returned) | 'lost' (outside the program)
 * reg(n) reads a register, mem32(address) a word of memory. `made` is what translate() returned, or for
 * assembly { lineAt } alone.
 */
export function where(made, address, reg, mem32) {
  const line = made.lineAt[address];
  if (line === undefined) return { line: 0, word: '', wordLine: '', state: 'lost' };
  if (line === null) return { line: 0, word: '', wordLine: '', state: address >= made.halt ? 'done' : 'start' };
  if (!made.functions || line <= made.lines) return { line, word: '', wordLine: '', state: 'run' };
  const word = made.words.find((w) => line >= w.first && line <= w.last);
  return { line: caller(made, address, reg, mem32), word: word.name, wordLine: word.lines[line - word.first].trim(), state: 'run' };
}

function caller(made, address, reg, mem32) {
  let pc = address, frame = reg(S0) >>> 0, top = true;
  for (let depth = 0; depth < 32; depth++) {
    const f = made.functions.find((x) => pc >= x.start && pc < x.end);
    if (!f) return 0;
    // A compiled function begins with: make room, store ra, store s0, set s0. It ends with: load ra,
    // load s0, give the room back, return. In between, both are in its frame, which s0 points at.
    const into = (pc - f.start) >> 2, out = f.leave >= 0 ? (pc - f.leave) >> 2 : -1;
    let back;
    if (top && into < 4) {
      back = reg(RA) >>> 0;
      if (into === 3) frame = mem32((reg(SP) + f.frame - 8) >>> 0);
    } else if (top && out >= 1) {
      back = reg(RA) >>> 0;
      if (out === 1) frame = mem32((reg(SP) + f.frame - 8) >>> 0);
    } else {
      back = mem32((frame + f.frame - 4) >>> 0);
      frame = mem32((frame + f.frame - 8) >>> 0);
    }
    pc = (back - 4) >>> 0;
    top = false;
    const line = made.lineAt[pc];
    if (!line) return 0;
    if (line <= made.lines) return line;
  }
  return 0;
}
