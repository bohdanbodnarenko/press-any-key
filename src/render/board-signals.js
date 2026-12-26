// The names of the wires that pass through the empty bands of the control block, the video port and the memory port.
//
// Up close such a band shows nothing but upright lines. What each one says is written to the right of it, in plain
// words; its name in the netlist stands on its card. The names wait at the top of the free view, like the
// heads of columns, so that wherever in the band one is, the lines in view say what they are.
import { T } from '../ui/tokens.js';
import { STYLES, smooth } from './board-view.js';

const { color, space } = T;
const FROM = 5; // px per unit: the scale at which these names come in
const LAST = 90; // by then every line has room
const ROWS = 5, PITCH = 16; // names under one another, and px from one to the next
const LEAST = 12; // world units: a band lower than this has no room for them; between two rows of gates there are 14
const TRACK = 2; // world units between two wires that run across a band, counted from its top
const ROOM = ROWS * PITCH + 12; // px: a band is as high as this before its names come in
const BIN = 2;

/** What a wire says, in plain words; its bit goes with them. */
export function wireWords(name, t) {
  const [, base, bit, side] = /^(.+?)(?:\[(\d+)\])?(\.inverted)?$/.exec(name), n = +(bit ?? 0);
  let key = 'board.wire.' + base;
  if (t(key) === key) key += '.' + n;
  if (t(key) === key) return name;
  return t(key, { n, k: n + 1 }) + (side ? `, ${t('board.inverted')}` : '');
}

export function createSignals({ netlist, boxes, t }) {

  const { gX, gY, nGates, arrays, segs, segNet } = netlist;
  /** The bands across a box in which no gate or cell stands: [from, to]. */
  function bands(box) {
    const full = new Uint8Array(Math.ceil(box.h / BIN));
    const fill = (y, h) => { for (let k = Math.max(0, Math.floor((y - box.y) / BIN)); k < Math.min(full.length, Math.ceil((y + h - box.y) / BIN)); k++) full[k] = 1; };
    for (let g = 0; g < nGates; g++) if (gX[g] >= box.x && gX[g] < box.x + box.w && gY[g] >= box.y && gY[g] < box.y + box.h) fill(gY[g], 4);
    for (const a of arrays) if (a.x >= box.x && a.x < box.x + box.w && a.y >= box.y && a.y < box.y + box.h) fill(a.y - 8, a.rows * a.ch + 16);
    const out = [];
    let from = 0;
    for (let k = 0; k <= full.length; k++) if (k === full.length || full[k]) {
      if ((k - from) * BIN >= LEAST) out.push([box.y + from * BIN, box.y + k * BIN]);
      from = k + 1;
    }
    return out;
  }
  const list = boxes.flatMap((box) => bands(box).map(([y1, y2]) => {
    const lines = new Map(); // one name for a wire that is drawn in several pieces
    for (let i = 0; i < segNet.length; i++) {
      const x = segs[i * 4], a = Math.min(segs[i * 4 + 1], segs[i * 4 + 3]), b = Math.max(segs[i * 4 + 1], segs[i * 4 + 3]);
      if (x !== segs[i * 4 + 2] || x < box.x || x > box.x + box.w || a > y1 + 1 || b < y2 - 1) continue;
      const name = netlist.netName(segNet[i]);
      if (!name.includes('@(') && !/\.(set|reset)N$/.test(name)) lines.set(x, { x, name, net: segNet[i] });
    }
    return { x: box.x, w: box.w, y1, y2, lines: [...lines.values()].sort((p, q) => p.x - q.x), placed: '', rows: [], from: Math.max(FROM, ROOM / (y2 - y1)) };
  }));

  /** Each name gets a row, and the scale from which it has room there. It keeps both, so nothing jumps on the way in. */
  function place(view, band) {
    const rows = Array.from({ length: ROWS }, () => []);
    let left = band.lines.map((l) => { const text = wireWords(l.name, t); return { x: l.x, text, w: view.width(text, STYLES.value) + 3 * space[1] }; });
    band.rows = [];
    for (let s = band.from; s <= LAST && left.length; s *= Math.SQRT2) {
      left = left.filter((l) => {
        const end = l.x + l.w / s, row = rows.findIndex((r) => r.every((o) => o.x + o.w / s <= l.x || o.x >= end));
        if (row < 0) return true;
        rows[row].push(l);
        band.rows.push({ ...l, row, from: s });
        return false;
      });
    }
  }

  return {
    bands: list,
    /** `under`: px from the top of the window that the pinned name of the block takes. */
    draw(view, under) {
      const { s, free } = view;
      if (s <= FROM * 0.9) return;
      for (const band of list) {
        if (!view.sees({ x: band.x, y: band.y1, w: band.w, h: band.y2 - band.y1 })) continue;
        if (s <= band.from * 0.9) continue;
        const words = t('board.wire.ir'); // another language has other widths
        if (band.placed !== words) { place(view, band); band.placed = words; }
        const top = Math.max(view.Y(band.y1) + PITCH / 2, free.y + space[3], under + PITCH), foot = view.Y(band.y2) - PITCH / 2;
        // From 8 on a name stands between two of the wires that run across, never on one: it would seem to be that wire's name.
        const cell = TRACK * s, fit = Math.floor(cell / PITCH), first = Math.ceil((top - PITCH / 2 - view.Y(band.y1)) / cell - 0.01);
        const line = (row) => (fit < 1 ? top + row * PITCH : view.Y(band.y1) + (first + Math.floor(row / fit)) * cell + (cell - (fit - 1) * PITCH) / 2 + (row % fit) * PITCH);
        for (const { x, text, row, from } of band.rows) {
          const left = view.X(x) + space[1], y = line(row);
          if (left < 0 || left > view.w || y > view.h) continue;
          const w = view.width(text, STYLES.value);
          const a = smooth(from * 0.9, from * 1.1, s) * smooth(0, 6, foot - y) * view.clear(left, y, w);
          if (a > 0) view.whole(left, y, w, () => view.plated(text, left, y, STYLES.value, color.text2, a));
        }
      }
    },
  };
}
