// The bit in every cell of the registers and latches, as a digit, from the size at which a cell is a box of its own
// until it has opened into its gates.
//
// The digits are readings like the values beside the names: taken together with them, from one moment, and exact
// while the machine stands (board-calm.js). The light of a cell is the scene's and follows the machine itself.
// A cell whose light is on its way, or stands between the two because its bit keeps changing, has no digit: one bit
// would contradict the light. It comes back with the next reading that finds the light at rest on the bit.
import { T } from '../ui/tokens.js';
import { STYLES, smooth } from './board-view.js';
import { keyOf, valueOf } from './wire-levels.js';

const { color } = T;
const FROM = 1.7, FULL = 2; // px per unit
const LEAVES = 4.2, GONE = 5.4; // from here the wires under the cell show through: a digit would stand on them
const NONE = 2; // no digit in this cell
const PLACE = 11; // world units from the cell's right edge to the middle of its digit: on the light, and no gate of a cell stands there

export function createBits({ netlist }) {
  const grids = netlist.arrays.filter((a) => a.id !== 'vram' && !a.id.startsWith('reg['));
  const shown = grids.map((a) => new Uint8Array(a.qNet.length).fill(NONE));
  const inks = [color.text2, color.text, color.ground];
  const heaps = inks.map(() => []);
  return {
    grids,
    shown,
    /** Read all bits now, `look`: per wire, how the scene lights its cell; true if a digit is another than before. */
    take(val, look) {
      let changed = false;
      grids.forEach(({ qNet }, g) => {
        const row = shown[g];
        for (let i = 0; i < row.length; i++) {
          const net = qNet[i], bit = !look || valueOf(look[net]) === val[net] ? val[net] : NONE;
          if (row[i] !== bit) { row[i] = bit; changed = true; }
        }
      });
      return changed;
    },
    /** `look`: per wire, how the scene lights its cell; `lamp`: how far the light still fills it, 0 to 1. */
    draw(view, look, lamp) {
      const { ctx, s } = view, a = smooth(FROM, FULL, s) * (1 - smooth(LEAVES, GONE, s));
      if (a <= 0) return;
      for (const heap of heaps) heap.length = 0;
      grids.forEach((grid, g) => {
        const { x, y, cw, ch, cols, rows, qNet } = grid;
        const c1 = Math.max(0, Math.floor((view.left - x) / cw)), c2 = Math.min(cols, Math.ceil((view.right - x) / cw));
        const r1 = Math.max(0, Math.floor((view.top - y) / ch)), r2 = Math.min(rows, Math.ceil((view.bottom - y) / ch));
        for (let r = r1; r < r2; r++) for (let c = c1; c < c2; c++) {
          const i = r * cols + c, own = look[qNet[i]], light = valueOf(own) * lamp;
          if (shown[g][i] !== valueOf(own)) shown[g][i] = NONE; // the light has left the bit since the last reading
          if (shown[g][i] === NONE) continue;
          // Dark on a light, light on the dark: it can be read on either, and on any light between them.
          heaps[light > 0.45 ? 2 : shown[g][i] || light > 0.15 || keyOf(own) * lamp > 0.15 ? 1 : 0].push(shown[g][i], view.X(x + (c + 1) * cw - PLACE), view.Y(y + (r + 0.5) * ch));
        }
      });
      const half = view.width('0', STYLES.value) / 2;
      view.style(STYLES.value);
      heaps.forEach((heap, k) => {
        ctx.fillStyle = inks[k];
        for (let i = 0; i < heap.length; i += 3) {
          const x = heap[i + 1] - half, open = view.clear(x, heap[i + 2], 2 * half);
          if (open <= 0) continue;
          ctx.globalAlpha = a * open;
          ctx.fillText(heap[i] ? '1' : '0', x, heap[i + 2]);
        }
      });
      ctx.globalAlpha = 1;
    },
  };
}
