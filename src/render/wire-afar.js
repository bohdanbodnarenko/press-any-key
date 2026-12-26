// The wires seen from far away: the main ones as crisp lines, each a real wire at its real place in its
// live look, and never two of them so close that they run together.
//
// A line one pixel wide needs clear ground beside it, or a bundle of wires becomes a grey smear. So every
// long run is given the scale from which it has that room: the net with the most wire comes first, and the
// next waits until it stands GAP pixels off every parallel line that is already there beside it. Zooming in,
// line after line comes up between those that stand; none goes, and none jumps. A stretch comes only when it leads
// from one end of its wire to another, so no line stops in empty ground (wholeWays); short links on such a way may stand closer. By the time the reader is
// among the cells all wires are there, and wire-layer.js draws them.
import { ramp } from './lod.js';
import { Buckets, corners, LOOKS, mean } from './wire-levels.js';
import { SpatialIndex } from './spatial.js';

const GAP = 7; // px between two parallel lines
const LEAST = 90, LINK = 40; // px: a wire whose longest line is shorter is a scrap from here; a link that is shorter need not keep GAP
const WORTH = 12; // world units: shorter runs are the stubs at a gate and take no room
const STUB = 2; // px: shorter ones are left out, the line then ends beside its gate without a gap that could be seen
const FIRST = 0.04; // the scale at which the longest lines begin to show: a phone holds the whole machine at 0.06 to 0.1, a desk at 0.15 to 0.19
const BEYOND = 1.1; // the same outside the processor: before that they would cross the keyboard and the names of the memories
const COMES = 1.35; // a line fades in between its scale and this many times it
const LEAVES = [4.2, 6.6]; // over these scales the layer of all wires takes over
const STEPS = 8; // of strength
const IDLE = 0.85, LIT = 0.45; // strength of a 0 and of a 1: behind the cells, which hold the numbers
const TILE = 128;

/** What of a net is drawn, and from which scale: only ways that lead from one end of the wire to another, so that no line stops in empty ground.
 *  A stretch comes when the last link of the easiest way through it has come. `runs`: { flat, line, from, to, scale }; `ends`: [x, y] of the gates' own
 *  terminals. Returns stretches in the form of the runs. Where a wire ends on the frame of a part (the memories have no gates) is an end too,
 *  and so is a point that is `covered`: under the cells of a memory nobody sees how the wire goes on. */
function* wholeWays(runs, ends, span, covered, border) {
  const lines = [new Map(), new Map()], at = new Map(), touch = [], from = [], isEnd = [], stops = runs.map(() => []);
  for (const [i, r] of runs.entries()) { const rows = lines[r.flat ? 0 : 1], row = rows.get(r.line); if (row) row.push(i); else rows.set(r.line, [i]); }
  let spent = 0;
  const node = (x, y, gate) => {
    const key = y * span + x, known = at.get(key);
    if (known !== undefined) { if (gate) isEnd[known] = true; return; }
    const id = touch.length;
    let count = 0, goes = 0;
    for (const [rows, line, along] of [[lines[0], y, x], [lines[1], x, y]]) for (const i of rows.get(line) ?? []) {
      const r = runs[i];
      spent++;
      if (along < r.from || along > r.to) continue;
      stops[i].push(along, id);
      count++;
      if (along > r.from && along < r.to) goes++;
    }
    if (!count) return;
    at.set(key, id);
    touch.push([]);
    isEnd.push(gate || (count === 1 && !goes && border(x, y)) || covered(x, y));
  };
  for (const [x, y] of ends) { node(x, y, true); if (spent > 4000) { spent = 0; yield; } }
  for (const r of runs) {
    if (r.flat) { node(r.from, r.line, false); node(r.to, r.line, false); } else { node(r.line, r.from, false); node(r.line, r.to, false); }
    if (spent > 4000) { spent = 0; yield; }
  }
  const edges = [];
  for (const [i, r] of runs.entries()) {
    const own = [];
    for (let k = 0; k < stops[i].length; k += 2) own.push([stops[i][k], stops[i][k + 1]]);
    own.sort((p, q) => p[0] - q[0]);
    for (let k = 1; k < own.length; k++) edges.push({ r, from: own[k - 1][0], to: own[k][0], a: own[k - 1][1], b: own[k][1], tree: false, scale: Infinity });
  }
  if (edges.length > 500) yield;
  // The easiest ways between all points of a net are a tree; what closes a ring joins two points that have their way already.
  const root = Int32Array.from(touch, (_, i) => i), top = (i) => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; };
  for (const e of edges.slice().sort((p, q) => p.r.scale - q.r.scale)) {
    const a = top(e.a), b = top(e.b);
    if (a === b) continue;
    root[a] = b;
    e.tree = true;
    touch[e.a].push(e);
    touch[e.b].push(e);
  }
  if (edges.length > 500) yield;
  // For every point the easiest way to an end: below it in the tree, and up through the point before it.
  const n = touch.length, order = [], before = new Array(n).fill(null), seen = new Uint8Array(n), below = new Float64Array(n), above = new Float64Array(n).fill(Infinity);
  for (let i = 0; i < n; i++) {
    if (seen[i]) continue;
    seen[i] = 1;
    from.push(i);
    while (from.length) {
      const u = from.pop();
      order.push(u);
      for (const e of touch[u]) { const v = e.a === u ? e.b : e.a; if (!seen[v]) { seen[v] = 1; before[v] = e; from.push(v); } }
    }
  }
  for (let i = 0; i < n; i++) below[i] = isEnd[i] ? 0 : Infinity;
  for (let k = n - 1; k >= 0; k--) {
    const v = order[k], e = before[v];
    if (e) { const u = e.a === v ? e.b : e.a; below[u] = Math.min(below[u], Math.max(e.r.scale, below[v])); }
  }
  for (const u of order) {
    const up = before[u];
    let best = isEnd[u] ? 0 : up ? Math.max(up.r.scale, above[u]) : Infinity, next = Infinity, by = null; // the two easiest ways on from here
    for (const e of touch[u]) {
      if (e === up) continue;
      const way = Math.max(e.r.scale, below[e.a === u ? e.b : e.a]);
      if (way < best) { next = best; best = way; by = e; } else if (way < next) next = way;
    }
    for (const e of touch[u]) if (e !== up) above[e.a === u ? e.b : e.a] = e === by ? next : best;
    if (up) up.scale = Math.max(up.r.scale, below[u], above[u]);
  }
  const out = [];
  let last = null;
  for (const e of edges) {
    const stub = touch[e.a].length < 2 || touch[e.b].length < 2; // nothing goes on from it
    if (!e.tree) e.scale = Math.max(e.r.scale, ...[e.a, e.b].map((u) => Math.min(below[u], before[u] ? Math.max(before[u].r.scale, above[u]) : Infinity)));
    if (last && last.r === e.r && last.scale === e.scale && last.stub === stub) { last.to = e.to; continue; }
    out.push(last = { r: e.r, flat: e.r.flat, line: e.r.line, from: e.from, to: e.to, scale: e.scale, stub });
  }
  return out;
}

/** Gives the runs of every net that has one of `long` or more units their scales. geo gets `afar`: lines, nets, scales, an index.
 *  `inside` is the box of the processor. `all`: the runs of all nets, in the order of the nets, in steps of 1 / grid, upright lines counted from `half`. */
function* chooseAfar(geo, long, inside, { net, line, from, to, count, half, grid, pins, pinsByNet, arrays, blocks }) {
  const nets = [], least = WORTH * grid;
  for (let i = 0; i < count;) {
    const id = net[i], first = i;
    let sum = 0, longest = 0;
    for (; i < count && net[i] === id; i++) { const length = to[i] - from[i]; if (length >= least) sum += length; if (length > longest) longest = length; }
    if (longest >= long * grid) nets.push({ id, first, last: i, sum });
    if (nets.length % 512 === 0) yield;
  }
  yield;
  // Net by net, the one with the most wire first.
  nets.sort((p, q) => q.sum - p.sum || p.id - q.id);
  yield;
  // The stretches that have their scale, by direction, tile along and tile across.
  const reach = (GAP / FIRST) * grid, tile = TILE * grid, placed = [new Map(), new Map()], near = [];
  const keysOf = (r, wide, visit) => {
    for (let a = Math.floor((r.line - wide) / tile); a <= Math.floor((r.line + wide) / tile); a++) {
      for (let b = Math.floor(r.from / tile); b <= Math.floor(r.to / tile); b++) visit(a * 4096 + b);
    }
  };
  const lines = [], carries = [], scales = [];
  const put = (id, flat, line, from, to, scale) => {
    if (to <= from) return;
    if (flat) lines.push(from, line, to, line); else lines.push(line, from, line, to);
    carries.push(id);
    scales.push(scale);
  };
  /** One stretch: what of it lies in the processor, and what beyond. */
  const place = (id, { flat, line, from, to, scale }) => {
    const [low, high, top, bottom] = !inside ? [-Infinity, Infinity, -Infinity, Infinity] : flat ? [inside.x, inside.x + inside.w, inside.y, inside.y + inside.h] : [inside.y, inside.y + inside.h, inside.x, inside.x + inside.w];
    const beyond = Math.max(BEYOND, scale), across = line / grid, start = from / grid, end = to / grid;
    if (across < top || across > bottom) return put(id, flat, across, start, end, beyond);
    put(id, flat, across, start, Math.min(end, low), beyond);
    put(id, flat, across, Math.max(start, low), Math.min(end, high), scale);
    put(id, flat, across, Math.max(start, high), end, beyond);
  };
  const boxes = arrays.filter((a) => !a.parentArray).map((a) => [a.x * grid, a.y * grid, (a.x + a.cols * a.cw) * grid, (a.y + a.rows * a.ch) * grid]);
  const covered = (x, y) => { for (const b of boxes) if (x > b[0] && y > b[1] && x < b[2] && y < b[3]) return true; return false; };
  const frames = blocks.map((b) => [b.x * grid, b.y * grid, (b.x + b.w) * grid, (b.y + b.h) * grid]);
  const border = (x, y) => frames.some((b) => ((x === b[0] || x === b[2]) && y >= b[1] && y <= b[3]) || ((y === b[1] || y === b[3]) && x >= b[0] && x <= b[2]));
  let spent = 0;
  for (const { id, first, last } of nets) {
    const runs = [];
    for (let i = first; i < last; i++) {
      const flat = line[i] < half, at = line[i] % half;
      if (to[i] - from[i] < least && (flat ? covered(from[i], at) && covered(to[i], at) : covered(at, from[i]) && covered(at, to[i]))) continue;
      runs.push({ flat, line: at, from: from[i], to: to[i], scale: 0 });
    }
    runs.sort((p, q) => (q.to - q.from) - (p.to - p.from) || p.line - q.line || p.from - q.from);
    for (const r of runs) {
      const length = (r.to - r.from) / grid;
      // A net begins with its longest run. The others follow, short ones too, but none before that one.
      let scale = r === runs[0] ? Math.max(FIRST, LEAST / length) : runs[0].scale;
      if (length >= WORTH) {
        near.length = 0;
        const around = placed[r.flat ? 0 : 1];
        keysOf(r, reach, (key) => { for (const o of around.get(key) ?? []) if (Math.abs(o.line - r.line) < reach && o.from < r.to && o.to > r.from) near.push(o); });
        for (let again = true; again && scale <= LEAVES[1];) {
          again = false;
          if (length * scale < LINK) break; // a link this short may stand close to others
          for (const o of near) {
            const free = GAP / Math.max(1e-3, Math.abs(o.line - r.line) / grid); // from here on they stand apart
            if (o.scale <= scale * COMES && free > scale) { scale = free; again = true; }
          }
        }
        spent += near.length;
      }
      r.scale = scale;
      if ((spent += 8) > 3000) { spent = 0; yield; }
    }
    const ends = [];
    for (let k = pinsByNet.start[id]; k < pinsByNet.start[id + 1]; k++) { const pin = pinsByNet.list[k]; const x = Math.round(pins.x[pin] * grid), y = Math.round(pins.y[pin] * grid); if (!covered(x, y)) ends.push([x, y]); }
    if (runs.length > 100) yield;
    for (const w of yield* wholeWays(runs, ends, half, covered, border)) {
      if (w.scale > LEAVES[1]) continue;
      if (w.stub && w.to - w.from < least) w.scale = Math.max(w.scale, (STUB * grid) / (w.to - w.from));
      if (w.to - w.from >= least) { const kept = placed[w.flat ? 0 : 1]; keysOf(w, 0, (key) => { if (!kept.has(key)) kept.set(key, []); kept.get(key).push(w); }); }
      if (w.scale <= LEAVES[1]) place(id, w);
    }
    if ((spent += runs.length * 20) > 3000) { spent = 0; yield; }
  }
  yield;
  const index = new SpatialIndex(scales.length, null, 256, true);
  yield* index.build((i, box) => { for (let c = 0; c < 4; c++) box[c] = lines[i * 4 + c]; });
  geo.afar = { lines: Float32Array.from(lines), nets: Int32Array.from(carries), scales: Float32Array.from(scales), index };
}

export function createAfar({ tokens, inks }) {
  const sorted = new Buckets(LOOKS * (STEPS + 1), 2048);
  // Solid colours: a line has the colour that its strength would give it on the ground.
  const paints = Array.from({ length: LOOKS }, (_, look) => {
    const [idle, one, dim, amber] = corners(look), full = [idle * IDLE, one * LIT, dim, amber], sum = full.reduce((a, b) => a + b, 0);
    return Array.from({ length: STEPS + 1 }, (_, step) => mean([tokens.color.ground, ...inks], [1 - sum * step / STEPS, ...full.map((w) => w * step / STEPS)]));
  });

  /** `fresh`: how far the wires have come up since they were made. */
  return function draw(ctx, geo, look, view, scale, fresh) {
    const out = 1 - ramp(LEAVES[0], LEAVES[1], scale);
    if (!geo.afar || scale <= FIRST || out <= 0) return;
    const { lines: p, nets, scales, index } = geo.afar;
    const { left, right, top, bottom } = view, found = index.query(left, top, right, bottom);
    sorted.clear();
    for (let i = 0; i < found; i++) {
      const k = index.results[i];
      if (scales[k] >= scale) continue;
      const step = Math.round(STEPS * fresh * out * ramp(scales[k], scales[k] * COMES, scale));
      if (step) sorted.add(k, look[nets[k]] * (STEPS + 1) + step);
    }
    const { starts, order } = sorted.sort(), wide = tokens.stroke.min / scale, half = wide / 2;
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'lighten'; // where two cross the lighter one is seen, whichever changed last
    for (let kind = 0; kind < sorted.kinds; kind++) {
      if (starts[kind] === starts[kind + 1]) continue;
      ctx.fillStyle = paints[Math.floor(kind / (STEPS + 1))][kind % (STEPS + 1)];
      for (let i = starts[kind]; i < starts[kind + 1]; i++) {
        const j = order[i] * 4, x = Math.max(left, p[j]), y = Math.max(top, p[j + 1]);
        ctx.fillRect(x - half, y - half, Math.min(right, p[j + 2]) - x + wide, Math.min(bottom, p[j + 3]) - y + wide);
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  };
}

export { chooseAfar };
