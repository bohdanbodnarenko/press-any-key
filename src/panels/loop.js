// Will this program ever get anywhere? A copy of the machine runs ahead; the machine itself is not touched.
import { Emu, readsKeyboard } from '../emu.js';

const same = (a, b) => { for (let i = a.length - 1; i >= 0; i--) if (a[i] !== b[i]) return false; return true; }; // the stack is at the end

/**
 * lookAhead(emu, halt, cycles) -> look; look(ms) works for about that long and returns null while it is not done, then
 *   'ever'   the copy came back to exactly the state it had been in: every register and every byte the same,
 *            and nothing from outside was read on the way
 *   'maybe'  it ran all these cycles, drew nothing new, read no key and did not finish
 *   ''       something happens, or it waits for a key, or it is finished
 * halt: the address a finished program rests at, if it has one.
 */
export function lookAhead(emu, halt, cycles) {
  const copy = new Emu(emu.mem.slice()), { view, x } = copy;
  copy.pc = emu.pc; copy.cyc = emu.cyc; copy.x.set(emu.x); copy.vram.set(emu.vram);
  const ram = new Uint32Array(copy.mem.buffer, 0x10000, 0x4000), dots = new Uint32Array(copy.vram.buffer), first = dots.slice();
  let then = null, next = 1, n = 0, gen = copy.vramGen, clock = false, left = cycles;
  function step() {
    const pc = copy.pc & 0x1fffc, word = view.getInt32(pc, true);
    if (pc === halt || readsKeyboard(word, x)) return '';
    if (word === 0x6f) return ''; // a jump to itself: the usual last line in assembly
    if ((word & 0x7f) === 0x03 && ((x[(word >>> 15) & 31] + (word >> 20)) & 0x30004) === 0x30004) clock = true;
    if (then && !clock && pc === then.pc && same(x, then.x) && same(ram, then.ram)) return 'ever';
    if (n++ === next) { then = { pc, x: x.slice(), ram: ram.slice() }; next *= 2; }
    left -= copy.step();
    if (copy.vramGen !== gen) { gen = copy.vramGen; if (!same(dots, first)) return ''; }
    return left > 0 ? null : 'maybe';
  }
  return (ms) => {
    const end = performance.now() + ms;
    do for (let i = 0; i < 200; i++) { const found = step(); if (found !== null) return found; } while (performance.now() < end);
    return null;
  };
}
