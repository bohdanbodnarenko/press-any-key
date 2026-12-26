// One wire, one brightness. Around a gate or a latch of the tour the shell lays a veil, and a wire that leaves the
// lit part would turn from bright to dim at its edge, as if it were 1 here and 0 there. So every wire that is seen in
// the lit part is cut out of the veil along its whole length: the drawing below shows through as it is.
//
// The wires of a lit part are collected in slices, never more than one a frame: the screen's alone are 190 000 pieces.
//
// createWholeWires(netlist) -> { clear, ahead }
//   clear(ctx, cam, viewport, veil)   veil: the shell's { boxes }. It sets clips on ctx: call it between the veil's save() and
//                                     its fill. False: the wires are not collected yet; it did one slice and cut nothing.
//   ahead(boxes, scale)               one slice of the work for a part that will be lit; true when it is done. scale: px per
//                                     unit where the way to it begins. The shell lights a few px around a box: more units there
import { T } from '../ui/tokens.js';
import { strokeWidth } from '../render/lod.js';
import { SYMBOLS, symbolKeys } from '../render/symbols.js';

const KEPT = 12; // lit parts whose wires are remembered: more than a tour has
const BUDGET = 3; // ms, one slice
const STEP = 512; // things done between two looks at the clock
const DOT = 1.45; // radius of a junction in widths of a wire, as src/render/wire-layer.js draws it

const into = (map, key, ...more) => { const list = map.get(key); if (list) list.push(...more); else map.set(key, more); };

/** Pieces [from, to, …] of one line: those that touch become one, so that no two of them overlap. */
function join(list) {
  if (list.length === 2) return list;
  const order = [], out = [];
  for (let i = 0; i < list.length; i += 2) order.push(i);
  order.sort((a, b) => list[a] - list[b]);
  for (const i of order) {
    const last = out.length - 1;
    if (last > 0 && list[i] <= out[last]) out[last] = Math.max(out[last], list[i + 1]); else out.push(list[i], list[i + 1]);
  }
  return out;
}

/** The same for all lines of a direction, [across, from, to, …] in a row. */
function* joinAll(lines) {
  const out = [];
  let done = 0;
  for (const [at, list] of lines) {
    const all = join(list);
    for (let i = 0; i < all.length; i += 2) out.push(at, all[i], all[i + 1]);
    if ((done += list.length) > STEP) { done = 0; yield; }
  }
  yield;
  return yield* packed(out);
}
function* packed(list) {
  const out = new Float32Array(list.length);
  for (let i = 0; i < out.length; i++) { out[i] = list[i]; if (i % (16 * STEP) === 0) yield; }
  return out;
}

/** Which things belong to each net: those of net n are ids[start[n]] to ids[start[n + 1] - 1]. */
function* sorted(nets, nNets) {
  const start = new Uint32Array(nNets + 2), ids = new Uint32Array(nets.length);
  for (let i = 0; i < nets.length; i++) { start[nets[i] + 2]++; if (i % (16 * STEP) === 0) yield; }
  for (let n = 2; n < start.length; n++) start[n] += start[n - 1];
  yield;
  for (let i = 0; i < nets.length; i++) { ids[start[nets[i] + 1]++] = i; if (i % (16 * STEP) === 0) yield; }
  return { start, ids };
}

export function createWholeWires(netlist) {
  const { segs: p, segNet, gX, gY, gIn, gInStart, gOut, nGates, nNets } = netlist, found = new Map(); // boxes -> { job, wires }
  let index = null; // pieces and terminals by net: the same for every lit part
  function* sortAll() {
    const wires = yield* sorted(segNet, nNets), gate = new Uint32Array(gIn.length), keys = symbolKeys(netlist);
    for (let g = 0; g < nGates; g++) { gate.fill(g, gInStart[g], gInStart[g + 1]); if (g % STEP === 0) yield; }
    index = { wires, inputs: yield* sorted(gIn, nNets), outputs: yield* sorted(gOut, nNets), gate, keys };
  }

  /** What is drawn of the wires that pass through one of the boxes: the level lines, the upright ones, the junctions, and the last piece of each lead. */
  function* collect(boxes, pad) {
    if (!index) yield* sortAll();
    const { wires, inputs, outputs, gate, keys } = index, mine = new Uint8Array(nNets), flat = new Map(), up = new Map(), tips = [], dots = [];
    const areas = boxes.map((b) => [b.x - pad, b.y - pad, b.x + b.w + pad, b.y + b.h + pad]);
    const [left, top] = [0, 1].map((k) => Math.min(...areas.map((a) => a[k]))), [right, foot] = [2, 3].map((k) => Math.max(...areas.map((a) => a[k])));
    for (let i = 0, j = 0; i < segNet.length; i++, j += 4) {
      if (i % (4 * STEP) === 0) yield;
      const x1 = Math.min(p[j], p[j + 2]), x2 = Math.max(p[j], p[j + 2]), y1 = Math.min(p[j + 1], p[j + 3]), y2 = Math.max(p[j + 1], p[j + 3]);
      if (x1 > right || x2 < left || y1 > foot || y2 < top || mine[segNet[i]]) continue;
      for (const a of areas) if (x1 <= a[2] && x2 >= a[0] && y1 <= a[3] && y2 >= a[1]) mine[segNet[i]] = 1;
    }
    const add = (x1, y1, x2, y2) => (y1 === y2 ? into(flat, y1, Math.min(x1, x2), Math.max(x1, x2)) : into(up, x1, Math.min(y1, y2), Math.max(y1, y2)));
    let rest = STEP / 8;
    const enough = () => --rest <= 0 && (rest = STEP / 8);
    for (let net = 0; net < nNets; net++) {
      if (!mine[net]) continue;
      const arms = new Map(), level = new Map(), upright = new Map(); // place -> how many leads end there; the net's own lines
      // A gate's leads are drawn with the gate, in the colour of their wire. The first point of each is the terminal.
      const pin = (g, k) => {
        const symbol = SYMBOLS[keys[g]], out = k < 0, path = symbol.ends[out ? symbol.leads.length : k], n = path.length / 3 - 1, at = (i) => [gX[g] + path[i * 3 + 1], gY[g] + path[i * 3 + 2]];
        if (symbol.bars[out ? symbol.leads.length : k]) for (let i = 0; i < n; i++) { // straight pieces; the one at the gate stops short of its outline
          if (i === (out ? 0 : n - 1)) tips.push(...(out ? at(1) : at(i)), ...(out ? at(0) : at(i + 1))); else add(...at(i), ...at(i + 1));
        }
        const key = at(out ? n : 0).join();
        arms.set(key, (arms.get(key) || 0) + 1);
      };
      for (let k = inputs.start[net]; k < inputs.start[net + 1]; k++) { const i = inputs.ids[k], g = gate[i]; pin(g, i - gInStart[g]); if (enough()) yield; }
      for (let k = outputs.start[net]; k < outputs.start[net + 1]; k++) { pin(outputs.ids[k], -1); if (enough()) yield; }
      const from = wires.start[net], to = wires.start[net + 1], seen = new Set();
      for (let k = from; k < to; k++) {
        const j = wires.ids[k] * 4;
        add(p[j], p[j + 1], p[j + 2], p[j + 3]);
        if (p[j + 1] === p[j + 3]) into(level, p[j + 1], Math.min(p[j], p[j + 2]), Math.max(p[j], p[j + 2])); else into(upright, p[j], Math.min(p[j + 1], p[j + 3]), Math.max(p[j + 1], p[j + 3]));
        if (enough()) yield;
      }
      for (const lines of [level, upright]) for (const [at, list] of lines) { lines.set(at, join(list)); if (enough()) yield; }
      for (let k = 2 * from; k < 2 * to; k++) { // both ends of each piece
        const j = wires.ids[k >> 1] * 4 + (k & 1) * 2, x = p[j], y = p[j + 1], key = `${x},${y}`;
        if (enough()) yield;
        if (seen.has(key)) continue;
        seen.add(key);
        let n = arms.get(key) || 0;
        for (const [line, at] of [[level.get(y), x], [upright.get(x), y]]) if (line) for (let i = 0; i < line.length; i += 2) {
          if (at >= line[i] && at <= line[i + 1]) n += (at > line[i] ? 1 : 0) + (at < line[i + 1] ? 1 : 0);
        }
        if (n > 2) dots.push(x, y);
      }
    }
    return { flat: yield* joinAll(flat), up: yield* joinAll(up), dots: yield* packed(dots), tips: yield* packed(tips) };
  }

  /** The wires of a lit part, or null: then one slice more of the work is done. */
  function wiresOf(boxes, scale) {
    const key = boxes.map((b) => [b.x, b.y, b.w, b.h].join()).join('|');
    let one = found.get(key);
    if (!one) {
      if (found.size >= KEPT) found.delete(found.keys().next().value);
      found.set(key, (one = { job: collect(boxes, T.space[1] / Math.max(scale, T.lod.gates)), wires: null }));
    }
    for (const t0 = performance.now(); one.job && performance.now() - t0 < BUDGET;) {
      const { done, value } = one.job.next();
      if (done) Object.assign(one, { job: null, wires: value });
    }
    return one.wires;
  }

  function clear(ctx, cam, viewport, veil) {
    if (cam.s < T.lod.gates) return true; // from afar the lit part is a whole block, and no wire can be followed out of it
    const o = cam.worldToScreen(0, 0), s = cam.s, { w, h } = viewport;
    // Inside the lit part the veil hides nothing that is seen, and WebKit needs 200 ms to paint the paths of all the wires there.
    if (veil.boxes.some((b) => o.x + b.x * s <= 0 && o.y + b.y * s <= 0 && o.x + (b.x + b.w) * s >= w && o.y + (b.y + b.h) * s >= h)) return true;
    const wires = wiresOf(veil.boxes, s);
    if (!wires) return false;
    const { flat, up, dots, tips } = wires;
    const wide = strokeWidth(s) * s + 1, r = (wide * DOT) + 0.5;
    const cut = (paint) => { ctx.beginPath(); ctx.rect(-w, -h, 3 * w, 3 * h); paint(); ctx.clip('evenodd'); };
    /** One path for all lines of a direction; `a` and `b`: where the view begins and ends along them, `c` across. */
    const cutLines = (list, along, across, a, c, put) => cut(() => {
      for (let i = 0; i < list.length; i += 3) {
        const at = across + list[i] * s, from = Math.max(-wide, along + list[i + 1] * s - wide / 2), to = Math.min(a + wide, along + list[i + 2] * s + wide / 2);
        if (at > -wide && at < c + wide && to > from) put(at - wide / 2, from, to - from);
      }
    });
    cutLines(flat, o.x, o.y, w, h, (at, from, far) => ctx.rect(from, at, far, wide));
    cutLines(up, o.y, o.x, h, w, (at, from, far) => ctx.rect(at, from, wide, far));
    cut(() => { // from the wire or the last corner to the gate
      for (let i = 0; i < tips.length; i += 4) {
        const x = o.x + tips[i] * s, y = o.y + tips[i + 1] * s, dx = (tips[i + 2] - tips[i]) * s, dy = (tips[i + 3] - tips[i + 1]) * s;
        if (Math.max(x, x + dx) < -wide || Math.min(x, x + dx) > w + wide || Math.max(y, y + dy) < -wide || Math.min(y, y + dy) > h + wide) continue;
        const fx = dx - Math.sign(dx) * wide / 2, fy = dy - Math.sign(dy) * wide / 2;
        if (dx) ctx.rect(Math.min(x, x + fx), y - wide / 2, Math.abs(fx), wide); else ctx.rect(x - wide / 2, Math.min(y, y + fy), wide, Math.abs(fy));
      }
    });
    cut(() => {
      for (let i = 0; i < dots.length; i += 2) {
        const x = o.x + dots[i] * s, y = o.y + dots[i + 1] * s;
        if (x < -r || x > w + r || y < -r || y > h + r) continue;
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, 2 * Math.PI);
      }
    });
    return true;
  }
  return { clear, ahead: (boxes, scale) => !!wiresOf(boxes, scale) };
}
