// The wire geometry keeps every wire and flags exactly the shared spans. node test/render/wire-geometry.test.mjs
import assert from 'node:assert/strict';
import { buildWireGeometry } from '../../src/render/wire-geometry.js';
import { gatePins } from '../../src/render/gate-pins.js';
import { buildLantern } from '../../src/machine/lantern.js';

const run = (netlist, pins) => {
  const out = {};
  let worst = 0, slices = 0, total = 0;
  for (const it = buildWireGeometry(netlist, pins, out); ;) {
    const t = performance.now();
    const { done } = it.next();
    const d = performance.now() - t;
    worst = Math.max(worst, d); total += d; slices++;
    if (done) break;
  }
  return { out, worst, total, slices };
};

// A small case by hand: net 2 is a T with a dot, net 3 lies on part of it, net 4 crosses without touching.
const none = { net: new Int32Array(0), x: [], y: [], arm: [] };
const toy = run({ nNets: 5, segNet: Int32Array.of(2, 2, 2, 3, 4), segs: Float32Array.of(
  0, 5, 10, 5, 10, 5, 20, 5, 10, 5, 10, 9, 17, 5, 40, 5, 5, 0, 5, 9) }, none).out;
const list = Array.from(toy.net, (net, i) => [net, toy.shared[i], ...toy.pieces.subarray(i * 4, i * 4 + 4)].join(' ')).sort();
assert.deepEqual(list, ['2 0 0 5 17 5', '2 0 10 5 10 9', '2 1 17 5 20 5', '3 0 20 5 40 5', '3 1 17 5 20 5', '4 0 5 0 5 9']);
assert.deepEqual([...toy.dots, ...toy.dotNet], [10, 5, 2]);

const { netlist } = buildLantern();
const { out, worst, total, slices } = run(netlist, gatePins(netlist));
// Same ink as the segments: compare covered length per net and line.
const cover = (count, net, p) => {
  const lines = new Map();
  for (let i = 0; i < count; i++) {
    const j = i * 4, flat = p[j + 1] === p[j + 3];
    const key = `${net[i]} ${flat ? 'h' + p[j + 1] : 'v' + p[j]}`;
    if (!lines.has(key)) lines.set(key, []);
    lines.get(key).push(flat ? [Math.min(p[j], p[j + 2]), Math.max(p[j], p[j + 2])] : [Math.min(p[j + 1], p[j + 3]), Math.max(p[j + 1], p[j + 3])]);
  }
  for (const [key, spans] of lines) {
    spans.sort((a, b) => a[0] - b[0]);
    const joined = [];
    for (const s of spans) { const l = joined.at(-1); if (l && s[0] <= l[1]) l[1] = Math.max(l[1], s[1]); else joined.push([...s]); }
    lines.set(key, joined.join(' '));
  }
  return lines;
};
assert.deepEqual(cover(out.net.length, out.net, out.pieces), cover(netlist.segNet.length, netlist.segNet, netlist.segs));
const inScreen = (x, y) => x >= 80 && x < 80 + 128 * 16 && y >= 66 && y < 66 + 64 * 16;
let sharedPieces = 0, screen = 0;
const byLevel = [0, 0, 0, 0];
out.shared.forEach((f, i) => { byLevel[out.level[i]]++; if (f) { sharedPieces++; if (inScreen(out.pieces[i * 4], out.pieces[i * 4 + 1])) screen++; } });
console.log(`ok  ${netlist.segNet.length} segments -> ${out.net.length} pieces, levels ${byLevel}, dots ${out.dotNet.length} (netlist ${netlist.dotNet.length})`);
console.log(`    shared: ${sharedPieces} pieces, ${Math.round(out.sharedLength)} tracks, ${screen} of them inside the screen`);
console.log(`    built in ${total.toFixed(0)} ms over ${slices} slices, longest slice ${worst.toFixed(1)} ms`);

// No line stops in empty ground, at any scale: both layers of wires draw the whole machine into a list, and every end of every line
// must lie on another line, on a gate's terminal, under the cells of a memory, or on the frame of a part (the memories have no
// gates, and what lies outside the processor waits until 1.1). 3 px of play: a shorter stub beside a gate is left out.
import { createWireLayer } from '../../src/render/wire-layer.js';
import { createLevels } from '../../src/render/wire-levels.js';
import { T } from '../../src/ui/tokens.js';
{
  const pins = gatePins(netlist), accents = new Uint8Array(netlist.nNets), val = new Uint8Array(netlist.nNets), levels = createLevels(netlist.nNets, accents);
  // One net carries the key: a wire of the keystroke has its whole length wherever it is drawn.
  accents[netlist.pins['alu.sum'][3]] = val[netlist.pins['alu.sum'][3]] = 1;
  const layer = createWireLayer({ netlist, pins, tokens: T, accents, levels });
  layer.prepare();
  levels.update(val, 0.016, false, false);
  const view = { left: -10, top: -10, right: netlist.blocks.w + 10, bottom: netlist.blocks.h + 10 }, wrong = [];
  const TILE = 32, tiles = new Map(), tile = (x, y) => Math.floor(x / TILE) * 100000 + Math.floor(y / TILE);
  for (let i = 0; i < pins.net.length; i++) { const k = tile(pins.x[i], pins.y[i]); if (tiles.has(k)) tiles.get(k).push(i); else tiles.set(k, [i]); }
  for (const scale of [0.06, 0.1, 0.17, 0.21, 0.3, 0.45, 0.6, 0.8, 1, 1.3, 1.8, 2.3, 2.6, 3.2, 3.8, 4.1, 4.4, 5, 6]) {
    const lines = [], at = [0, 0];
    const ctx = new Proxy({}, { get: (o, k) => k in o ? o[k] : k === 'fillRect' ? (x, y, w, h) => { const e = Math.min(w, h) / 2; lines.push([x + e, y + e, x + w - e, y + h - e].map((v) => Math.round(v * 1000) / 1000)); }
      : k === 'moveTo' ? (x, y) => { at[0] = x; at[1] = y; } : k === 'lineTo' ? (x, y) => lines.push([at[0], at[1], x, y]) : () => {} });
    layer.draw(ctx, view, val, scale, 1e6 + scale, true);
    const rows = [new Map(), new Map()], put = (m, k, l) => { if (m.has(k)) m.get(k).push(l); else m.set(k, [l]); }, near = 3 / scale;
    for (const l of lines) for (const upright of [0, 1]) if (l[upright ? 0 : 1] === l[upright ? 2 : 3] || Math.abs(l[upright ? 0 : 1] - l[upright ? 2 : 3]) < 1e-3) put(rows[upright], Math.round(l[upright ? 0 : 1] * 4), l);
    const on = (l, x, y) => x >= l[0] - 0.05 && x <= l[2] + 0.05 && y >= l[1] - 0.05 && y <= l[3] + 0.05;
    let air = 0, first = null;
    for (const l of lines) for (const [x, y] of [[l[0], l[1]], [l[2], l[3]]]) {
      if ([...rows[0].get(Math.round(y * 4)) ?? [], ...rows[1].get(Math.round(x * 4)) ?? []].some((o) => o !== l && (o[0] !== l[0] || o[1] !== l[1] || o[2] !== l[2] || o[3] !== l[3]) && on(o, x, y))) continue;
      if (netlist.arrays.some((a) => x > a.x && y > a.y && x < a.x + a.cols * a.cw && y < a.y + a.rows * a.ch)) continue;
      if (netlist.blockList.some((b) => (Math.min(Math.abs(b.x - x), Math.abs(b.x + b.w - x)) < 0.05 && y >= b.y - 0.05 && y <= b.y + b.h + 0.05) || (Math.min(Math.abs(b.y - y), Math.abs(b.y + b.h - y)) < 0.05 && x >= b.x - 0.05 && x <= b.x + b.w + 0.05))) continue;
      let gate = false;
      for (let a = -Math.ceil(near / TILE); a <= Math.ceil(near / TILE) && !gate; a++) for (let b = -Math.ceil(near / TILE); b <= Math.ceil(near / TILE) && !gate; b++) {
        gate = (tiles.get(tile(x + a * TILE, y + b * TILE)) ?? []).some((i) => Math.hypot(pins.x[i] - x, pins.y[i] - y) <= near + 0.05);
      }
      if (!gate) { air++; first ??= `${x}, ${y}`; }
    }
    // Where every wire is drawn, one of the clock's is routed 6 units past its last branch, in the netlist itself: two ends.
    if (air > (scale > 4.2 ? 2 : 0)) wrong.push(`scale ${scale}: ${air} ends in empty ground of ${lines.length} lines, the first at ${first}`);
    assert.ok(lines.length > 10, `scale ${scale}: ${lines.length} lines`);
  }
  assert.deepEqual(wrong, []);
  console.log('ok  every line ends at something that is drawn, at 19 scales from 0.06 to 6');
}
