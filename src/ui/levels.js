// The levels below the scene's named blocks: a bit (one latch, or one bit of the adder), and one gate.
// They complete the breadcrumb and give a double-click its next step down.
//
// createLevels({ netlist, scene }) -> { path(x, y, s), below(x, y, s, room) }
//   path   [{ id, label, bbox, least }], outermost first, as scene.path gives it, down to the gate;
//          least: the share of the view a bit or a gate must fill before one is "in" it
//   below  the same chain with every level that exists at the point, each with the view that shows it
import { GATE_DEFS } from '../gates.js';
import { T } from './tokens.js';
import { t } from '../strings.js';

const BODY = 4; // a gate is 4x4 world units
const GRID = 8;
const BIT_SHARE = 0.3, GATE_SHARE = 0.12;
const GATE_SCALE = 30; // px per unit at which one gate and its neighbours read well
const has = (b, x, y, m = 0) => x >= b.x - m && y >= b.y - m && x < b.x + b.w + m && y < b.y + b.h + m;
const grow = (b, k) => ({ x: b.x - (b.w * (k - 1)) / 2, y: b.y - (b.h * (k - 1)) / 2, w: b.w * k, h: b.h * k });
const square = (x, y, size) => ({ x: x - size / 2, y: y - size / 2, w: size, h: size });

export function createLevels({ netlist, scene }) {
  const { gX, gY, gType, nGates, arrays, blocks } = netlist;

  // Gates by grid square, so that the one under a point is found at once.
  const cols = Math.ceil(blocks.w / GRID) + 2, rows = Math.ceil(blocks.h / GRID) + 2;
  const square0 = (x, y) => (Math.floor((y - blocks.y) / GRID) + 1) * cols + Math.floor((x - blocks.x) / GRID) + 1;
  const start = new Int32Array(cols * rows + 1), list = new Int32Array(nGates);
  for (let g = 0; g < nGates; g++) start[square0(gX[g] + 2, gY[g] + 2) + 1]++;
  for (let i = 1; i < start.length; i++) start[i] += start[i - 1];
  const fill = start.slice();
  for (let g = 0; g < nGates; g++) list[fill[square0(gX[g] + 2, gY[g] + 2)]++] = g;

  /** The gate nearest to a point, no further than `reach` world units from its middle, or -1. */
  function gateAt(x, y, reach) {
    let best = -1, near = reach;
    const at = square0(x, y), n = Math.ceil(reach / GRID);
    for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) {
      const c = at + j * cols + i;
      if (c < 0 || c >= start.length - 1) continue;
      for (let k = start[c]; k < start[c + 1]; k++) {
        const d = Math.max(Math.abs(gX[list[k]] + 2 - x), Math.abs(gY[list[k]] + 2 - y));
        if (d < near) { near = d; best = list[k]; }
      }
    }
    return best;
  }
  const gate = (g) => ({ id: 'gate ' + g, label: t('level.gate', { name: GATE_DEFS[gType[g]].name }), bbox: { x: gX[g], y: gY[g], w: BODY, h: BODY }, gate: g, least: GATE_SHARE });

  // One register's row is listed on its own as well as in the whole grid: the grid says more.
  const grids = arrays.filter((a) => !/^reg\[/.test(a.id));
  function cell(x, y) {
    const a = grids.find((g) => has({ x: g.x, y: g.y, w: g.cols * g.cw, h: g.rows * g.ch }, x, y));
    if (!a) return null;
    const c = Math.floor((x - a.x) / a.cw), r = Math.floor((y - a.y) / a.ch);
    const label = a.id === 'vram' ? t('level.pixel', { x: c, y: r })
      : a.id === 'registers' ? t('level.register', { r: r + 1, b: a.cols - 1 - c }) : t('level.bit', { b: a.cols - 1 - c });
    return { id: `${a.id} ${r},${c}`, label, bbox: { x: a.x + c * a.cw, y: a.y + r * a.ch, w: a.cw, h: a.ch }, least: BIT_SHARE };
  }

  // The adder keeps nothing, so its bits are not cells: the board knows where each one's gates are.
  let bits = null;
  function adderBit(x, y) {
    const { places } = scene;
    if (!places || !places.adderBit || !places.adder || !has(places.adder, x, y)) return null;
    bits = bits || Array.from({ length: 32 }, (_, i) => places.adderBit(i));
    let best = -1, near = Infinity;
    bits.forEach((b, i) => {
      const d = Math.abs(b.x + b.w / 2 - x) + Math.abs(b.y + b.h / 2 - y);
      if (d < near) { near = d; best = i; }
    });
    return { id: 'adder bit ' + best, label: t('level.bit', { b: best }), bbox: bits[best], least: BIT_SHARE };
  }
  const bitAt = (x, y) => cell(x, y) || adderBit(x, y);

  const complete = (chain, x, y, s) => {
    const out = chain.slice();
    const last = out[out.length - 1];
    if (last && last.kind && last.kind !== 'block') return out; // the scene names its own bits by now
    const bit = s >= T.lod.cells * (1 - T.lod.fade) && bitAt(x, y);
    if (bit) out.push(bit);
    const g = s >= T.lod.gates ? gateAt(x, y, BODY) : -1;
    if (g >= 0) out.push(gate(g));
    return out;
  };

  return {
    path: (x, y, s) => complete(scene.path(x, y, s), x, y, s),
    /** room: the shorter side of the free view in px. */
    below(x, y, room) {
      const out = scene.path(x, y, Infinity).filter((c) => !c.kind || c.kind === 'block').map((c) => ({ ...c, view: c.bbox }));
      const bit = bitAt(x, y);
      if (bit) out.push({ ...bit, view: grow(bit.bbox, bit.bbox.w <= 20 ? 2.6 : 1.1) });
      const g = gateAt(x, y, 24);
      if (g >= 0) {
        const one = gate(g);
        out.push({ ...one, view: square(gX[g] + 2, gY[g] + 2, room / GATE_SCALE) }, { ...one, view: one.bbox });
      }
      return out;
    },
  };
}
