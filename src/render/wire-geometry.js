// The netlist's wire segments, turned once into what the drawing needs.
//
//   runs     the segments of one net that lie on one line and touch, joined end to end
//   pieces   each run, cut where another net's run lies on the same line: `shared` says which side of
//            the cut a piece is on. A run that shares much of its length counts as shared throughout,
//            so that it does not fall into dashes. Clean routes have no shared pieces, and the rule
//            disappears.
//   level    how long the run is: long wires appear first when the reader zooms in
//   dots     where three or more arms of one net meet, the gate's own pin counted as an arm
//
// Coordinates are the netlist's; nothing is moved. The work is a generator that yields every fraction
// of a millisecond, so that it can be spread over frames while the reader looks at the whole machine.
import { SpatialIndex } from './spatial.js';
import { chooseAfar } from './wire-afar.js';

export const WIRE_LEVELS = [64, 12, 4, 0]; // shortest run of each level, in world units
const TILES = [256, 64, 32, 32];
const MUCH = 0.25; // share of a run that makes all of it shared
const GRID = 4; // steps of the coordinate grid per world unit, for exact comparison of positions
const LEFT = 1, RIGHT = 2, UP = 4, DOWN = 8;
const ARMS = Uint8Array.from({ length: 16 }, (_, m) => (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1) + (m >> 3));

/** The numbers 0 to count - 1 sorted by their key. */
function group(count, keys, size) {
  const start = new Int32Array(size + 1);
  for (let i = 0; i < count; i++) start[keys[i] + 1]++;
  for (let i = 0; i < size; i++) start[i + 1] += start[i];
  const list = new Int32Array(count);
  const at = start.slice();
  for (let i = 0; i < count; i++) list[at[keys[i]]++] = i;
  return { start, list };
}

/** pins: { net, x, y, arm } per gate terminal; arm is the direction in which its lead leaves. */
function* buildWireGeometry(netlist, pins, out) {
  const nNets = netlist.nNets;
  const segs = netlist.segs ?? new Float32Array(0);
  const segNet = netlist.segNet ?? new Int32Array(0);
  const n = segNet.length;

  yield;
  const byNet = group(n, segNet, nNets);
  yield;
  const pinsByNet = group(pins.net.length, pins.net, nNets);
  yield;

  // Runs, and the dots of each net while its points are at hand.
  const runNet = new Int32Array(n);
  const runLine = new Int32Array(n); // position across the run; vertical lines count from `half`
  const runFrom = new Int32Array(n);
  const runTo = new Int32Array(n);
  const dots = [];
  const dotNet = [];
  let runs = 0;
  let extent = 1;
  for (let i = 0; i < segs.length; i++) {
    if (segs[i] > extent) extent = segs[i];
    if (i % 65536 === 0) yield;
  }
  const half = (Math.ceil(extent) + 1) * GRID;
  const points = new Map();
  const arm = (x, y, mask) => {
    const key = y * half + x;
    points.set(key, (points.get(key) ?? 0) | mask);
  };
  // One function per net and one per line, not one long one: the browser compiles what is hot, and
  // a generator of this length would be its largest piece of work just after the page has opened.
  const readNet = (net, first, count) => {
    const order = new Float64Array(count);
    for (let k = 0; k < count; k++) {
      const j = byNet.list[first + k] * 4;
      const flat = segs[j + 1] === segs[j + 3];
      const line = Math.round((flat ? segs[j + 1] : segs[j]) * GRID) + (flat ? 0 : half);
      const from = Math.round((flat ? Math.min(segs[j], segs[j + 2]) : Math.min(segs[j + 1], segs[j + 3])) * GRID);
      order[k] = (line * half + from) * 262144 + k;
    }
    order.sort();
    const begin = runs;
    const ends = [];
    for (let k = 0; k < count; k++) {
      const local = order[k] % 262144;
      const place = (order[k] - local) / 262144;
      const from = place % half;
      const line = (place - from) / half;
      const j = byNet.list[first + local] * 4;
      const to = from + Math.round((Math.abs(segs[j] - segs[j + 2]) + Math.abs(segs[j + 1] - segs[j + 3])) * GRID);
      const last = runs - 1;
      if (runs > begin && runLine[last] === line && from <= runTo[last]) {
        if (to > runTo[last]) runTo[last] = to;
      } else {
        runNet[runs] = net;
        runLine[runs] = line;
        runFrom[runs] = from;
        runTo[runs++] = to;
      }
      ends.push(runs - 1, from, to);
    }
    points.clear();
    for (let k = 0; k < ends.length; k += 3) {
      const run = ends[k];
      const flat = runLine[run] < half;
      for (let e = 1; e < 3; e++) {
        const at = ends[k + e];
        const mask = (at > runFrom[run] ? (flat ? LEFT : UP) : 0) | (at < runTo[run] ? (flat ? RIGHT : DOWN) : 0);
        if (flat) arm(at, runLine[run], mask); else arm(runLine[run] - half, at, mask);
      }
    }
    for (let k = pinsByNet.start[net]; k < pinsByNet.start[net + 1]; k++) {
      const pin = pinsByNet.list[k];
      arm(Math.round(pins.x[pin] * GRID), Math.round(pins.y[pin] * GRID), pins.arm[pin]);
    }
    for (const [key, mask] of points) {
      if (ARMS[mask] < 3) continue;
      const x = key % half;
      dots.push(x / GRID, (key - x) / half / GRID);
      dotNet.push(net);
    }
  };
  let spent = 0;
  for (let net = 0; net < nNets; net++) {
    const first = byNet.start[net];
    const count = byNet.start[net + 1] - first;
    if (!count) continue;
    if ((spent += count) > 1200) { spent = 0; yield; }
    readNet(net, first, count);
  }
  yield;

  // Pieces: on every line, find where two different nets lie on top of each other.
  const byLine = group(runs, runLine, half * 2);
  yield;
  const pieces = [];
  const pieceRun = [];
  const shared = [];
  const sharedOn = new Map(); // line -> its shared stretches
  let sharedLength = 0;
  const cutLine = (line, first, last) => {
    const list = Array.from(byLine.list.subarray(first, last)).sort((a, b) => runFrom[a] - runFrom[b]);
    const both = []; // stretches of this line that carry more than one net, in order, joined
    let reach = -1;
    for (const run of list) {
      const to = Math.min(reach, runTo[run]);
      if (to > runFrom[run]) {
        const k = both.length;
        if (k && runFrom[run] <= both[k - 1]) both[k - 1] = Math.max(both[k - 1], to);
        else both.push(runFrom[run], to);
      }
      reach = Math.max(reach, runTo[run]);
    }
    if (both.length) sharedOn.set(line, both);
    const flat = line < half;
    const across = (flat ? line : line - half) / GRID;
    const put = (run, from, to, flag) => {
      if (to <= from) return;
      if (flat) pieces.push(from / GRID, across, to / GRID, across);
      else pieces.push(across, from / GRID, across, to / GRID);
      pieceRun.push(run);
      shared.push(flag);
      if (flag) sharedLength += (to - from) / GRID;
    };
    let k = 0;
    for (const run of list) {
      while (k < both.length && both[k + 1] <= runFrom[run]) k += 2;
      let covered = 0;
      for (let j = k; j < both.length && both[j] < runTo[run]; j += 2) {
        covered += Math.min(both[j + 1], runTo[run]) - Math.max(both[j], runFrom[run]);
      }
      if (covered > (runTo[run] - runFrom[run]) * MUCH) {
        put(run, runFrom[run], runTo[run], 1);
        continue;
      }
      let from = runFrom[run];
      for (let j = k; j < both.length && both[j] < runTo[run]; j += 2) {
        put(run, from, both[j], 0);
        from = Math.max(from, both[j]);
        const to = Math.min(both[j + 1], runTo[run]);
        put(run, from, to, 1);
        from = to;
      }
      put(run, from, runTo[run], 0);
    }
  };
  for (let line = 0; line < half * 2; line++) {
    const first = byLine.start[line];
    const last = byLine.start[line + 1];
    if (first === last) continue;
    if ((spent += last - first) > 1200) { spent = 0; yield; }
    cutLine(line, first, last);
  }
  yield;

  const total = pieceRun.length;
  const pieceNet = new Int32Array(total);
  const level = new Uint8Array(total);
  const members = WIRE_LEVELS.map(() => []);
  for (let i = 0; i < total; i++) {
    if (i % 16384 === 0) yield;
    const run = pieceRun[i];
    pieceNet[i] = runNet[run];
    const length = (runTo[run] - runFrom[run]) / GRID;
    let k = 0;
    while (length < WIRE_LEVELS[k]) k++;
    level[i] = k;
    members[k].push(i);
  }
  out.pieces = Float32Array.from(pieces);
  yield;
  out.net = pieceNet;
  out.run = Int32Array.from(pieceRun);
  out.shared = Uint8Array.from(shared);
  out.sharedLength = sharedLength;
  out.level = level;
  out.dots = Float32Array.from(dots);
  out.dotNet = Int32Array.from(dotNet);
  yield;
  // A dot is as quiet as the stretch it sits on.
  out.dotShared = new Uint8Array(dotNet.length);
  const within = (line, at) => {
    const both = sharedOn.get(line);
    if (both) for (let j = 0; j < both.length; j += 2) if (at >= both[j] && at <= both[j + 1]) return true;
    return false;
  };
  for (let i = 0; i < dotNet.length; i++) {
    if (i % 4096 === 0) yield;
    const x = Math.round(dots[i * 2] * GRID);
    const y = Math.round(dots[i * 2 + 1] * GRID);
    if (within(y, x) || within(x + half, y)) out.dotShared[i] = 1;
  }
  yield;
  out.byNet = group(total, pieceNet, nNets);
  out.dotsByNet = group(dotNet.length, out.dotNet, nNets);
  out.layers = [];
  for (let k = 0; k < members.length; k++) {
    const ids = Int32Array.from(members[k]);
    const index = new SpatialIndex(ids.length, null, TILES[k], true);
    const p = out.pieces;
    yield* index.build((i, box) => { const j = ids[i] * 4; for (let c = 0; c < 4; c++) box[c] = p[j + c]; });
    out.layers.push({ ids, index });
  }
  out.dotIndex = new SpatialIndex(dotNet.length, null, 32, true);
  yield* out.dotIndex.build((i, box) => { box[0] = box[2] = out.dots[i * 2]; box[1] = box[3] = out.dots[i * 2 + 1]; });
  yield* chooseAfar(out, WIRE_LEVELS[0], netlist.blockList?.find((b) => b.id === 'processor'),
    { net: runNet, line: runLine, from: runFrom, to: runTo, count: runs, half, grid: GRID, pins, pinsByNet, arrays: netlist.arrays ?? [], blocks: netlist.blockList ?? [] });
  out.ready = true;
}

export { buildWireGeometry };
