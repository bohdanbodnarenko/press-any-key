// A name at the left end of every row of cells, and bit numbers over the columns.
//
// The rows come from the netlist: its storage arrays, and the live cells that stand over the gates
// (gate-slices.js). When the start of a row is off screen its name waits at the edge of the free view,
// like the first column of a spreadsheet.
import { REG_NAMES } from '../isa.js';
import { T } from '../ui/tokens.js';
import { buildSlices } from './gate-slices.js';
import { STYLES, smooth } from './board-view.js';

const { color, space } = T;
const NAMED = ['state.a', 'state.b', 'branch.taken', 'pc.next', 'pc.word', 'alu.a', 'alu.b', 'ir', 'cycle.a', 'cycle.b'];
const CELLS = ['alu.carry', 'alu.sum', 'alu.shiftReverse', 'alu.shiftStage0', 'alu.shiftStage1', 'alu.shiftStage2', 'alu.shiftStage3',
  'alu.shiftStage4', 'alu.shiftFinal', 'alu.result', 'register.result', 'register.writeData', 'pc.increment', 'pc.data', 'operand.aData',
  'operand.bData', 'cycle.increment', 'address', 'memory.read', 'memory.load', 'memory.write', 'vram.address', 'vram.data', 'vram.writeLane'];
// What must be added to a wire's place in its bus to get its bit: an instruction address has no bits 1
// and 0, and a carry is counted by the column it leaves.
const SHIFT = { 'pc.next': 2, 'pc.word': 2, 'pc.data': 2, 'pc.increment': 2, 'alu.carry': -1 };
// The shifter's gates invert at every stage, so these rows carry the opposite of the bits they are named for.
export const INVERTED = ['alu.shiftReverse', 'alu.shiftStage1', 'alu.shiftStage3'];
const LINE = 14; // px
const TIGHT = 24; // world units: with less room than this at its left end, a row's name stands above it

export function createRows({ netlist, t }) {
  const { pins, gX, gY, nGates, arrays, blockList } = netlist;
  const rows = [];
  const add = (key, name, cells, y, h) => {
    cells.sort((a, b) => a.x - b.x);
    const last = cells[cells.length - 1];
    rows.push({ key, name, cells, y, h, x: cells[0].x, end: last.x + last.w });
  };

  const grid = arrays.find((a) => a.id === 'registers');
  const first = 12.6 / grid.ch; // scale from which rows have names
  const reach = 2 * grid.cw, far = Math.max(80, 3 * grid.cw); // how far the line drivers stand from the grid, and how far to look for room
  for (let r = 0; r < grid.rows; r++) {
    add('registers', () => `x${r + 1} ${REG_NAMES[r + 1]}`,
      Array.from({ length: grid.cols }, (_, c) => ({ x: grid.x + c * grid.cw, w: grid.cw, bit: grid.cols - 1 - c })), grid.y + r * grid.ch, grid.ch);
    rows[r].id = 'x' + (r + 1);
  }
  for (const id of NAMED) {
    const a = arrays.find((k) => k.id === id);
    if (!a) continue;
    add(id, () => t('board.row.' + id),
      Array.from({ length: a.cols }, (_, c) => ({ x: a.x + c * a.cw, w: a.cw, bit: a.cols - 1 - c + (SHIFT[id] || 0) })), a.y, a.ch);
  }
  const slices = buildSlices(netlist, arrays);
  const busOf = new Map();
  for (const id of CELLS) Array.from(pins[id] ?? []).forEach((net, i) => { if (!busOf.has(net)) busOf.set(net, { id, bit: i + (SHIFT[id] || 0) }); });
  const lines = new Map(); // bus -> its rows, each a run of cells that overlap in height
  slices.net.forEach((net, k) => {
    const bus = busOf.get(net);
    if (!bus) return;
    if (!lines.has(bus.id)) lines.set(bus.id, []);
    const y = slices.y[k], h = slices.h[k], cell = { x: slices.x[k], w: slices.w[k], bit: bus.bit };
    const line = lines.get(bus.id).find((l) => y < l.y + l.h && l.y < y + h);
    if (!line) return void lines.get(bus.id).push({ y, h, cells: [cell] });
    line.cells.push(cell);
    line.h = Math.max(line.y + line.h, y + h) - Math.min(line.y, y);
    line.y = Math.min(line.y, y);
  });
  for (const [id, list] of lines) {
    for (const { y, h, cells } of list) {
      const bits = cells.map((c) => c.bit);
      const part = list.length > 1 ? ` ${Math.max(...bits)}\u2013${Math.min(...bits)}` : '';
      add(id, () => t('board.row.' + id) + part, cells, y, h);
      if (INVERTED.includes(id)) rows[rows.length - 1].long = () => `${t('board.row.' + id)}, ${t('board.inverted')}`;
    }
  }

  // Room for the words: up to the nearest gate or cell to the left, and to the nearest thing above.
  const things = rows.map((r) => ({ x: r.x, y: r.y, end: r.end, foot: r.y + r.h }));
  const top = Math.min(...rows.map((r) => r.y)) - 80; // the screen's thousands of gates lie above
  for (let g = 0; g < nGates; g++) if (gY[g] > top) things.push({ x: gX[g], y: gY[g], end: gX[g] + 4, foot: gY[g] + 4 });
  for (const r of rows) {
    r.anchor = r.x;
    // The registers' line drivers stand against the grid: the name goes to the left of them.
    if (r.key === 'registers') for (const o of things) if (o.end <= r.x && o.x > r.x - reach && o.y < r.y + r.h && o.foot > r.y) r.anchor = Math.min(r.anchor, o.x);
    r.room = far;
    r.gap = 80;
    for (const o of things) {
      if (o.end <= r.anchor + 0.01 && o.y < r.y + r.h && o.foot > r.y) r.room = Math.min(r.room, r.anchor - o.end);
      if (o.foot <= r.y + 0.01 && o.x < r.end && o.end > r.x) r.gap = Math.min(r.gap, r.y - o.foot);
    }
    r.above = r.key !== 'registers' && r.room < TIGHT;
    r.block = blockList.reduce((best, b) => (b.x <= r.x + 1 && b.y <= r.y + 1 && b.x + b.w >= r.end - 1 && b.y + b.h >= r.y + r.h - 1 &&
      (!best || b.w * b.h < best.w * best.h) ? b : best), null);
  }
  // The registers' names come and go together.
  const regs = rows.filter((r) => r.key === 'registers'), least = Math.min(...regs.map((r) => r.room));
  for (const r of regs) r.room = least;
  // Numbers go over the top row of each block, and over a lower row whose columns stand elsewhere.
  rows.sort((a, b) => a.y - b.y);
  const heads = [];
  for (const r of rows) {
    if (r.cells.length < 2) continue;
    const over = heads.some((h) => h.block === r.block && r.cells.every((c) => h.cells.some((k) => k.bit === c.bit && Math.abs(k.x - c.x) < 2)));
    if (!over) { heads.push(r); r.head = true; r.pitch = (r.cells[r.cells.length - 1].x - r.x) / (r.cells.length - 1); }
  }

  let only = null, all = null; // `all`: how far the registers' names are in, one number for the 31 of them
  const lefts = {}; // by block: where its rows' names begin, in the world, in the last picture
  return {
    rows,
    leftOf: (block) => lefts[block],
    /** Write only these names (a register as 'x10', another row by its key), or all again with null. */
    nameOnly(ids) { only = ids ? new Set(ids) : null; },
    /** `taken`: { r, b } the corner of the free view that holds the pinned block name, in px. */
    draw(view, taken) {
      const { s, free } = view;
      for (const k in lefts) delete lefts[k];
      const leave = 1 - smooth(24, 32, s); // among transistors a row is no longer a row
      if (s < first || leave <= 0) return;
      const edge = free.x + space[1];
      // Either the longest of the registers' names has its room beside the row, or none of them is written there.
      const widest = Math.max(...regs.map((r) => view.width(r.name(), STYLES.plain))), fits = least * s - widest - space[1] >= (all ? 1 : 3);
      all = all === null ? +fits : Math.max(0, Math.min(1, all + (fits ? view.step : -view.step)));
      for (const r of rows) {
        const y = view.Y(r.y + r.h / 2), left = view.X(r.x), right = view.X(r.end);
        if (y < -40 || y > view.h + 40 || right < 0 || left > view.w) continue;
        const digits = r.head ? smooth(24, 28, r.pitch * s) * smooth(12, 13.5, r.gap * s) * leave : 0;
        if (digits > 0) {
          const line = view.Y(r.y) - LINE / 2;
          for (const c of r.cells) {
            const mid = view.X(c.x + c.w / 2);
            if (mid < 0 || mid > view.w) continue;
            const text = String(c.bit), w = view.width(text, STYLES.value);
            if (mid - w / 2 < taken.r && line - LINE / 2 < taken.b) continue; // the pinned name stands there
            const a = digits * view.clear(mid - w / 2, line, w);
            if (a > 0) view.plated(text, mid - w / 2, line, STYLES.value, color.text2, a);
          }
        }
        const wanted = !only || only.has(r.id || r.key) ? 1 : 0, { step } = view;
        r.shown = Math.max(0, Math.min(1, (r.shown ?? wanted) + (wanted ? step : -step)));
        const tall = smooth(11, 13, r.h * s) * leave * r.shown;
        if (tall <= 0) continue;
        // Whether a row is inverted is said in a word where there is room, and with the sign for "not" where there is not.
        const beside = r.room * s - space[1] - 6, full = r.long ? r.long() : r.name();
        const text = r.long && view.width(full, STYLES.plain) > beside ? '\u00ac ' + r.name() : full;
        const w = view.width(text, STYLES.plain);
        let x, line = y, fit;
        if (r.above) {
          const up = LINE / 2 + (digits > 0 ? LINE : 0);
          line = view.Y(r.y) - up;
          x = Math.max(left, edge);
          fit = smooth(0, 6, r.gap * s - up - LINE / 2);
        } else {
          const own = view.X(r.anchor) - space[1] - w;
          x = Math.max(own, edge);
          // Beside its row when that fits there; over the row once its start has left the view.
          fit = r.key === 'registers' ? Math.max(all, smooth(0, 24, edge - own + widest - w)) : Math.max(smooth(0, 6, r.room * s - w - space[1]), smooth(0, 24, edge - own));
        }
        const past = smooth(0, 16, right - x - w - space[1]);
        const under = x < taken.r && line - LINE / 2 < taken.b ? 0 : 1;
        const a = tall * fit * past * under * view.clear(x, line, w);
        if (a > 0.4 && !r.above) lefts[r.block] = Math.min(lefts[r.block] ?? Infinity, view.left + (x - space[1]) / s);
        if (a > 0) view.whole(x, line, w, () => view.plated(text, x, line, STYLES.plain, color.text, a));
      }
    },
  };
}
