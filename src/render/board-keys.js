// Which keys the program in the machine acts on, read from its machine code.
//
// The code is read once, from top to bottom. A register that was loaded from the keyboard's address holds "the
// key"; a register set to a constant holds that number. Every branch that compares the two names a key. A program
// that uses the key in any other way (stores it, counts with it, tests a range) may act on every key.
import { OP_AUIPC, OP_JAL, OP_LUI, funct3, immI, immU, opcode, rd, rs1, rs2 } from '../isa.js';

const OP_LOAD = 0x03, OP_IMM = 0x13, OP_REG = 0x33, OP_STORE = 0x23, OP_BRANCH = 0x63, OP_JALR = 0x67;
const KEYBOARD = 3; // the address region: 0x30000 and on
const KEY = 'key';
const less = (v) => (v && v.less) || 0; // { less: 97 }: the key with 97 taken off it
const isKey = (v) => v === KEY || less(v) !== 0;

/** The codes compared with in this stretch of code, in ascending order, or null: any key, or none. */
export function keysCompared(bytes, from = 0, to = bytes.length) {
  const holds = new Array(32), found = new Set(); // per register: KEY, a number, or undefined for anything else
  const set = (r, v) => { if (r) holds[r] = v; };
  holds[0] = 0;
  for (let at = from; at + 3 < to; at += 4) {
    const w = (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
    const op = opcode(w), f = funct3(w), a = holds[rs1(w)], b = holds[rs2(w)], imm = immI(w);
    if (op === OP_LUI) set(rd(w), immU(w));
    else if (op === OP_AUIPC) set(rd(w), (immU(w) + at) | 0);
    else if (op === OP_LOAD) set(rd(w), typeof a === 'number' && ((a + imm) >>> 16) === KEYBOARD && ((a + imm) & 0xffff) < 4 ? KEY : undefined);
    else if (op === OP_IMM) {
      if (!isKey(a)) set(rd(w), typeof a === 'number' && f === 0 ? (a + imm) | 0 : undefined);
      // A copy, or the capital made small, is still the key.
      else if ((f === 0 && imm === 0) || (a === KEY && f === 6 && imm === 32)) set(rd(w), a);
      // A letter counted from A, say: a comparison with it still names one key.
      else if (a === KEY && f === 0 && imm < 0) set(rd(w), { less: -imm });
      else return null;
    } else if (op === OP_BRANCH) {
      if (!isKey(a) && !isKey(b)) continue;
      if (f > 1) return null;
      const [key, other] = isKey(a) ? [a, b] : [b, a];
      if (typeof other === 'number' && other + less(key) > 0) found.add(other + less(key)); // 0: no key is down
    } else if (op === OP_JAL || op === OP_JALR) {
      // A call that hands the key on as an argument (a0 to a7): what happens to it there is not followed.
      if (rd(w) && holds.slice(10, 18).some(isKey)) return null;
      set(rd(w), undefined);
    } else if (op === OP_STORE) {
      if (isKey(a) || isKey(b)) return null;
    } else if (op === OP_REG) {
      if (isKey(a) || isKey(b)) return null;
      set(rd(w), undefined);
    }
  }
  return found.size ? [...found].sort((p, q) => p - q) : null;
}

const known = new WeakMap(); // program -> { all, game, last }

/** The codes (97 = the A cap), or null when any key will do or nobody can tell. */
export function keysRead(runtime) {
  const { program } = runtime;
  let k = known.get(program);
  if (!k) known.set(program, (k = { all: keysCompared(program.bytes), game: null, last: '' }));
  if (program.name !== 'boot') return k.all;
  // The start-up program carries the game with it: which of the two ran last?
  const { typewriter_entry: typing, game_entry: game, clear_screen: shared } = program.labels;
  const pc = (runtime.mode === 'gate' ? runtime.gm.pc : runtime.emu.pc) >>> 0;
  if (pc >= typing && pc < shared) k.last = pc >= game ? 'game' : 'typing';
  return k.last === 'game' ? (k.game ??= keysCompared(program.bytes, game, shared)) : null;
}
