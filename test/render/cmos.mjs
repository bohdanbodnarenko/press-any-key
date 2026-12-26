// The transistor level tells the truth: node test/render/cmos.mjs
// Checks what is drawn (recorded canvas calls), not only what is computed.
import assert from 'node:assert/strict';
import { GATE_DEFS, GATE_TT, conducts, dual } from '../../src/gates.js';
import { gatePort } from '../../src/hdl.js';
import { T } from '../../src/ui/tokens.js';
import { setLang } from '../../src/strings.js';
import { layoutGate, BODY } from '../../src/render/cmos/layout.js';
import { driveWires, evaluateTransistors } from '../../src/render/cmos/network.js';
import { drawTransistorLevel } from '../../src/render/cmos/draw.js';
import { makeTransistorCache } from '../../src/render/transistor-cache.js';

const near = (a, b) => Math.abs(a - b) < 1e-6;
const nearPin = (x, end) => near(x, end) || (near(end, BODY) && x < BODY && x > BODY - 0.1); // a halo stops just inside
const bitsOf = (mask, n) => Array.from({ length: n }, (_, i) => (mask >> i) & 1);

let once;
const makeOnce = (ctx, type, scale, options) => (once ??= makeTransistorCache(GATE_DEFS))(ctx, type, 0, (GATE_TT[type] & 1), scale, options);

// ── a canvas that remembers, in the gate's own units ────────────────────────────────────────────
class Shape {
  constructor() { this.ops = []; }
  moveTo(...a) { this.ops.push(['M', ...a]); }
  lineTo(...a) { this.ops.push(['L', ...a]); }
  rect(...a) { this.ops.push(['R', ...a]); }
  arc(...a) { this.ops.push(['A', ...a]); }
}
globalThis.Path2D = Shape;
function recorder() {
  const calls = [];
  let depth = 0;
  return {
    calls, depth: () => depth, globalAlpha: 1,
    save() { depth++; }, restore() { depth--; }, translate(...a) { this.at = a; }, scale() {}, rotate() {},
    measureText: () => ({ width: +this_px * 0.6 }),
    set font(value) { this_px = Number.parseFloat(value); assert.ok(this_px >= 12, `text of ${this_px} px`); },
    stroke(p = this.path) { calls.push({ kind: 'stroke', color: this.strokeStyle, width: this.lineWidth, ops: p.ops }); },
    fill(p = this.path) { calls.push({ kind: 'fill', color: this.fillStyle, ops: p.ops }); },
    beginPath() { this.path = new Shape(); }, moveTo(...a) { this.path.moveTo(...a); }, lineTo(...a) { this.path.lineTo(...a); }, rect(...a) { this.path.rect(...a); }, arc(...a) { this.path.arc(...a); },
    fillText(text) { calls.push({ kind: 'text', text, color: this.fillStyle }); this.spots = [...(this.spots ?? []), { text, at: this.at, px: this_px, alpha: this.globalAlpha }]; },
  };
}
let this_px = 12;
const rgb = (hex) => `rgb(${[1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)).join(',')})`;
const LIGHT = rgb(T.color.light), AMBER = rgb(T.color.accent), AMBER0 = rgb(T.color.accentDim);

const isChannel = (d) => ([op, x, y, w, h]) => op === 'R' && near(x + w / 2, d.channel) && near(y, d.y - d.half) && near(h, 2 * d.half);
/** Transistors whose channel is drawn filled from end to end, in light. */
const litChannels = (layout, calls) => layout.transistors.filter((d) =>
  calls.some((c) => c.kind === 'fill' && c.color === LIGHT && c.ops.some(isChannel(d)))).map((d) => d.id);
// A halo is the same shape painted twice, narrow and wide: count it once.
const halos = (calls) => calls.filter((c, i) => c.kind === 'stroke' && /^rgba/.test(c.color) && c.ops !== calls[i - 1]?.ops);
const haloChannels = (layout, calls) => layout.transistors.filter((d) => halos(calls).some((c) => c.ops.some(isChannel(d)))).map((d) => d.id);
/** Every straight piece in a set of calls, as [ax, ay, bx, by]. */
const linesOf = (calls) => calls.flatMap((c) => c.ops.flatMap((op, i) => (op[0] === 'L' && c.ops[i - 1][0] === 'M' ? [[...c.ops[i - 1].slice(1), ...op.slice(1)]] : [])));
const words = (calls) => calls.filter((c) => c.kind === 'text').map((c) => c.text);

// ── geometry ────────────────────────────────────────────────────────────────────────────────────
function checkLayout(layout, wide) {
  const { name, nIn, wires, transistors, junctions } = layout;
  for (let i = 0; i <= nIn; i++) {
    const [x, y] = gatePort(0, 0, 0, i, nIn, wide);
    const at = i < nIn ? layout.pins[i] : layout.out;
    assert.deepEqual([at.x, at.y], [x, y], `${name}: terminal ${i} is where the router puts it`);
    assert.ok(wires.some((w) => (i < nIn ? w.input === i : w.node === layout.output) &&
      [w.a, w.b].some((p) => near(p.x, x) && near(p.y, y))), `${name}: terminal ${i} is wired`);
  }
  assert.equal(transistors.length, 2 * nIn);
  for (const d of transistors) {
    const b = d.bounds;
    assert.ok(b.x > 0 && b.y > 0 && b.x + b.w < BODY && b.y + b.h < BODY, `${name}: transistor inside the body`);
    for (const e of transistors) {
      if (e.id <= d.id) continue;
      const o = e.bounds;
      assert.ok(b.x + b.w < o.x || o.x + o.w < b.x || b.y + b.h < o.y || o.y + o.h < b.y, `${name}: transistors apart`);
    }
  }
  const owner = (w) => (w.node === undefined ? `in${w.input}` : `n${w.node}`);
  const box = (w) => [Math.min(w.a.x, w.b.x), Math.min(w.a.y, w.b.y), Math.max(w.a.x, w.b.x), Math.max(w.a.y, w.b.y)];
  const dots = new Set(junctions.map((j) => `${owner(j)}:${j.x.toFixed(4)}:${j.y.toFixed(4)}`));
  let crossings = 0;
  wires.forEach((w, i) => {
    assert.ok(near(w.a.x, w.b.x) || near(w.a.y, w.b.y), `${name}: right angles only`);
    const [ax, ay, bx, by] = box(w);
    assert.ok(ax >= 0 && ay >= 0 && bx <= BODY && by <= BODY);
    for (const d of transistors) { // no wire passes through somebody else's transistor
      if (w.device === d.id) continue;
      const b = d.bounds;
      assert.ok(bx <= b.x || ax >= b.x + b.w || by <= b.y || ay >= b.y + b.h, `${name}: wire ${owner(w)} runs through transistor ${d.id}`);
    }
    for (const v of wires.slice(i + 1)) {
      const [cx, cy, ex, ey] = box(v);
      const meetX = Math.min(bx, ex) - Math.max(ax, cx), meetY = Math.min(by, ey) - Math.max(ay, cy);
      if (meetX < -1e-6 || meetY < -1e-6) {
        const parallel = near(ay, by) === near(cy, ey);
        const gap = Math.max(-meetX, -meetY);
        if (parallel && owner(w) !== owner(v) && Math.min(meetX, meetY) < 0 && Math.max(meetX, meetY) > 1e-6) {
          assert.ok(gap > 0.1, `${name}: ${owner(w)} and ${owner(v)} run ${gap.toFixed(3)} apart`);
        }
        continue;
      }
      if (owner(w) === owner(v)) { assert.ok(Math.max(meetX, meetY) < 1e-6 || meetX * meetY > 0 || near(meetX, 0) || near(meetY, 0)); continue; }
      assert.ok(Math.max(meetX, meetY) < 1e-6, `${name}: ${owner(w)} lies on ${owner(v)}`);
      const x = Math.max(ax, cx), y = Math.max(ay, cy);
      const ends = [w.a, w.b, v.a, v.b].filter((p) => near(p.x, x) && near(p.y, y)).length;
      assert.equal(ends, 0, `${name}: ${owner(w)} and ${owner(v)} touch without crossing`);
      crossings++;
    }
  });
  for (const j of junctions) {
    const touching = wires.filter((w) => [w.a, w.b].some((p) => near(p.x, j.x) && near(p.y, j.y)));
    assert.ok(touching.length > 2 && touching.every((w) => owner(w) === owner(j)), `${name}: a dot joins one wire only`);
  }
  assert.equal(dots.size, junctions.length);
  return crossings;
}

// ── truth ───────────────────────────────────────────────────────────────────────────────────────
let cases = 0, pending = 0, crossings = 0;
GATE_DEFS.forEach((gate, type) => {
  const layout = layoutGate(type);
  crossings += checkLayout(layout, false) + checkLayout(layoutGate(type, true), true);
  assert.deepEqual(layoutGate(type, true).transistors, layout.transistors, `${gate.name}: wide pins, same transistors`);
  for (let mask = 0; mask < 1 << gate.nIn; mask++) {
    const inputs = bitsOf(mask, gate.nIn), truth = (GATE_TT[type] >> mask) & 1, what = `${gate.name} ${inputs.join('')}`;
    const state = evaluateTransistors(gate, inputs);
    assert.equal(Number(state.pullUp) + Number(state.pullDown), 1, `${what}: one network conducts`);
    assert.equal(state.pullDown, conducts(gate.pd, (i) => inputs[i] === 1));
    assert.equal(state.pullUp, conducts(dual(gate.pd), (i) => inputs[i] === 0));
    assert.equal(state.output, truth, what);
    assert.ok(state.nodeValues.every((v) => v.level !== 'conflict'));

    const ctx = recorder();
    drawTransistorLevel(ctx, gate, inputs, { x: 0, y: 0, w: 400, h: 400 });
    assert.equal(ctx.depth(), 0);
    const lit = litChannels(layout, ctx.calls), glow = haloChannels(layout, ctx.calls);
    assert.deepEqual(lit, layout.transistors.filter((d) => inputs[d.input] === (d.type === 'n' ? 1 : 0)).map((d) => d.id), `${what}: lit channels are the conducting ones`);
    assert.ok(words(ctx.calls).includes(` ${truth}`), `${what}: Y is written with its value`);
    const y = ctx.calls.findIndex((c) => c.text === 'Y');
    assert.equal(ctx.calls[y + 1].text, ` ${truth}`, `${what}: the value beside Y`);

    // The glowing pieces: only conducting transistors of the right half, joined from rail to output.
    assert.ok(glow.length > 0);
    for (const id of glow) {
      assert.ok(lit.includes(id) && layout.transistors[id].type === (truth ? 'p' : 'n'), `${what}: a glowing transistor conducts`);
    }
    const lines = linesOf(halos(ctx.calls));
    const root = truth ? layout.vdd : layout.ground;
    const litWires = layout.wires.filter((w, i) => driveWires(layout, state)[i]);
    assert.equal(litWires.length, lines.length, `${what}: every glowing piece is drawn once`);
    for (const w of litWires) assert.ok(lines.some(([ax, ay, bx, by]) => near(ax, w.a.x) && near(ay, w.a.y) && nearPin(bx, w.b.x) && near(by, w.b.y)));
    const points = new Set([`${root}`]);
    const at = (node, p) => `${node}:${p.x.toFixed(4)}:${p.y.toFixed(4)}`;
    for (const w of litWires) if (w.node === root) for (const p of [w.a, w.b]) points.add(at(root, p));
    for (let grown = true; grown;) {
      const before = points.size;
      for (const w of litWires) if ([w.a, w.b].some((p) => points.has(at(w.node, p)))) for (const p of [w.a, w.b]) points.add(at(w.node, p));
      for (const id of glow) {
        const d = layout.transistors[id];
        const ends = [at(d.from, { x: d.channel, y: d.y - d.reach }), at(d.to, { x: d.channel, y: d.y + d.reach })];
        if (ends.some((e) => points.has(e))) ends.forEach((e) => points.add(e));
      }
      grown = points.size > before;
    }
    assert.ok(points.has(at(layout.output, layout.out)), `${what}: the glow reaches the output pin`);
    for (const w of litWires) assert.ok(points.has(at(w.node, w.a)), `${what}: no glowing piece stands alone`);
    // Take away any one glowing series transistor's conduction and the drive must be a real one.
    assert.ok(conducts(truth ? dual(gate.pd) : gate.pd, (i) => glow.some((id) => layout.transistors[id].input === i)), `${what}: the glowing transistors alone connect rail and output`);

    // One delay earlier: the inputs have changed, the output wire has not.
    const late = recorder();
    drawTransistorLevel(late, gate, inputs, { x: 0, y: 0, w: 400, h: 400 }, { output: 1 - truth });
    const outAt = late.calls.findIndex((c) => c.text === 'Y');
    assert.equal(late.calls[outAt + 1].text, ` ${1 - truth}`, `${what}: a late output keeps its own value`);
    assert.equal(late.calls[outAt + 2].text, `\u2192${truth}`, `${what}: and says where it goes`);
    assert.ok(!words(ctx.calls).some((w) => w.includes('\u2192')), `${what}: a settled output says nothing more`);
    assert.deepEqual(litChannels(layout, late.calls), lit);
    const outWires = layout.wires.filter((w) => w.node === layout.output);
    for (const [ax, ay, bx, by] of linesOf(halos(late.calls))) {
      assert.ok(!outWires.some((w) => near(ax, w.a.x) && near(ay, w.a.y) && nearPin(bx, w.b.x) && near(by, w.b.y)), `${what}: a late output does not glow`);
    }
    pending++;

    // Amber is exactly the followed wires.
    for (let input = 0; input < gate.nIn; input++) {
      const key = recorder();
      drawTransistorLevel(key, gate, inputs, { x: 0, y: 0, w: 400, h: 400 }, { keys: 1 << input });
      const amber = linesOf(key.calls.filter((c) => c.kind === 'stroke' && c.color === (inputs[input] ? AMBER : AMBER0)))
        .filter(([ax, ay, bx, by]) => Math.hypot(ax - bx, ay - by) > 0.01);
      const plates = layout.transistors.filter((d) => d.input === input).map((d) => [d.plate, d.y - d.reach, d.plate, d.y + d.reach]);
      const expected = [...layout.wires.filter((w) => w.input === input).map((w) => [w.a.x, w.a.y, w.b.x, w.b.y]), ...plates];
      assert.equal(amber.length, expected.length, `${what}: input ${input} is amber`);
      assert.ok(!key.calls.some((c) => c.kind === 'stroke' && c.color === (inputs[input] ? AMBER0 : AMBER)));
    }
    cases++;
  }
});

// "Y 1→0" stands clear of the drawing at every size it is written at, the phone's tour stop (58) among them.
let arrows = 0;
for (const gate of GATE_DEFS) for (const wide of [false, true]) for (const turn of [0, 1]) for (let scale = 34; scale <= 140; scale++) {
  const layout = layoutGate(gate, wide), type = GATE_DEFS.indexOf(gate), what = `${gate.name} at ${scale}${turn ? ' turned' : ''}`;
  const c = recorder(), out = 1 - (GATE_TT[type] & 1);
  makeTransistorCache(GATE_DEFS)(c, type, 0, out, scale, { wide, rotation: turn });
  const spot = c.spots.find((s) => s.text.startsWith('\u2192'));
  assert.equal(!!spot, scale >= 55, `${what}: a late output says where it goes`);
  if (!spot) continue;
  const long = (5 * 0.6 * spot.px) / scale / 2, high = (0.78 * spot.px) / scale / 2, hx = turn ? high : long, hy = turn ? long : high, [x, y] = spot.at;
  const meets = (x0, y0, x1, y1) => x0 < x + hx && x1 > x - hx && y0 < y + hy && y1 > y - hy;
  assert.ok(!layout.wires.some(({ a, b }) => meets(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y))), `${what}: the arrow is clear of the wires`);
  assert.ok(!layout.transistors.some(({ bounds: o }) => meets(o.x, o.y, o.x + o.w, o.y + o.h)), `${what}: and of the transistors`);
  arrows++;
}

// The value of every input stands beside its letter from scale 50 on (the tour's stop on a small phone), clear of every wire; it comes in gently and stays on one side.
let values = 0;
for (const gate of GATE_DEFS) for (const wide of [false, true]) for (const turn of [0, 1]) {
  const layout = layoutGate(gate, wide), before = new Map();
  for (let scale = 34; scale <= 140; scale += 0.5) {
    const c = recorder(), what = `${gate.name}${wide ? ' wide' : ''}${turn ? ' turned' : ''} at ${scale}`;
    makeOnce(c, GATE_DEFS.indexOf(gate), scale, { wide, rotation: turn });
    for (const pin of layout.pins) {
      const at = c.spots.findIndex((s) => s.text === 'ABCD'[pin.input]), letter = c.spots[at], value = /^ [01]$/.test(c.spots[at + 1]?.text) ? c.spots[at + 1] : null;
      const strength = value ? value.alpha : 0, was = before.get(pin.input), spot = { strength, y: Math.sign(letter.at[1] - pin.y), x: letter.at[0] };
      if (scale >= 50) assert.ok(strength > 0.99, `${what}: the value of ${'ABCD'[pin.input]} is written, ${strength}`);
      if (was) assert.ok(Math.abs(strength - was.strength) < 0.35, `${what}: it does not snap in, ${was.strength} to ${strength}`);
      if (was && pin.x === 0) assert.equal(spot.y, was.y, `${what}: ${'ABCD'[pin.input]} stays on its side of the pin`);
      before.set(pin.input, spot);
      if (!strength || pin.x > 0) continue;
      const chars = 3 * 0.6 * letter.px, w = (turn ? 0.78 * letter.px : chars) / scale / 2;
      const left = letter.at[0] - w, right = letter.at[0] + w; // the box holds the letter and the value
      const high = (turn ? chars : 0.78 * letter.px) / scale / 2, y = letter.at[1];
      const hit = layout.wires.find(({ a, b }) => Math.max(a.x, b.x) > 0.01 && Math.min(a.x, b.x) < right - 1e-6 && Math.max(a.x, b.x) > left && Math.min(a.y, b.y) < y + high - 1e-6 && Math.max(a.y, b.y) > y - high + 1e-6);
      assert.ok(!hit, `${what}: the value of ${'ABCD'[pin.input]} is clear of the wires`);
      values++;
    }
  }
}

// ── the cache draws the same thing, fades, and stays small ──────────────────────────────────────
const sorted = (calls) => JSON.stringify(calls.map((c) => ({ ...c, width: c.width?.toFixed(6) })));
const draw = makeTransistorCache(GATE_DEFS);
GATE_DEFS.forEach((gate, type) => {
  for (let mask = 0; mask < 1 << gate.nIn; mask++) {
    for (const out of [0, 1]) {
      const direct = recorder(), cached = recorder();
      drawTransistorLevel(direct, gate, bitsOf(mask, gate.nIn), { x: 0, y: 0, w: 400, h: 400 }, { output: out, keys: 1, outKey: out });
      draw(cached, type, mask, out, 100, { keys: 1, outKey: out });
      assert.equal(sorted(cached.calls), sorted(direct.calls), `${gate.name}: cached equals direct`);
    }
  }
});
const shot = (now, bits, out, id = 7) => { const c = recorder(); draw(c, 1, bits, out, 100, { id, now }); return c.calls; };
const still = sorted(shot(1000, 1, 1));
shot(1017, 1, 1);
shot(1200, 1, 1);
assert.notEqual(sorted(shot(1217, 3, 1)), still); // the change starts from the old picture ...
const start = shot(1217, 3, 1).filter((c) => c.kind === 'fill');
assert.ok(start.some((c) => /,0\.000\)$/.test(c.color)), 'a channel that will light is still dark at the first instant');
const settled = recorder();
draw(settled, 1, 3, 1, 100);
shot(1330, 3, 1);
assert.equal(sorted(shot(1217 + T.motion.base + 20, 3, 1)), sorted(settled.calls), 'and ends in the new one');
const snap = shot(1480, 1, 1) && shot(1497, 3, 1);
assert.equal(sorted(snap), sorted(settled.calls), 'a gate that keeps changing is not blurred');
shot(5000, 1, 1);
assert.equal(sorted(shot(9000, 3, 1)), sorted(settled.calls) , 'a gate that was out of view is not faded');

for (let type = 0; type < GATE_DEFS.length; type++) {
  for (let bits = 0; bits < 1 << GATE_DEFS[type].nIn; bits++) {
    for (let more = 0; more < 4 << GATE_DEFS[type].nIn; more++) draw(recorder(), type, bits, more & 1, 60, { keys: more >> 2, outKey: (more >> 1) & 1 });
  }
}
for (let i = 0; i < 3000; i++) draw(recorder(), 0, 0, 1, 60, { id: i, now: 10000 + i * 17 });
const stats = draw.stats();
assert.ok(stats.pictures <= stats.limit, 'the cache is capped');
assert.ok(stats.watched < 200, `gates that left are forgotten (${stats.watched} kept)`);

// ── a machine that plays: nothing may flash more than three times a second, however often a net switches ──
const lin = (v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
const back = T.color.ink ? [1, 3, 5].map((i) => Number.parseInt(T.color.ink.slice(i, i + 2), 16)) : [10, 13, 20];
const lightOf = (color) => {
  const [r, g, b, a = 1] = color[0] === '#' ? [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16)) : color.match(/[\d.]+/g).map(Number);
  return [r, g, b].reduce((sum, v, i) => sum + [0.2126, 0.7152, 0.0722][i] * lin(v * a + back[i] * (1 - a)), 0);
};
const dark = lightOf('rgba(0,0,0,0)');
let worst = 0, rows = 0;
GATE_DEFS.forEach((gate, type) => {
  for (const half of [33, 50, 100, 125, 250]) { // ms between two changes of input A
    for (let others = 0; others < 1 << (gate.nIn - 1); others++) {
      const play = makeTransistorCache(GATE_DEFS), tracks = new Map(), shapes = new Set();
      const track = (key, light, now) => {
        const s = tracks.get(key) || { lo: light, hi: light, dir: 0, turns: [] };
        tracks.set(key, s);
        s.lo = Math.min(s.lo, light); s.hi = Math.max(s.hi, light);
        if (s.dir <= 0 && light - s.lo >= 0.1 && s.lo < 0.8) { s.turns.push(now); s.dir = 1; s.lo = s.hi = light; }
        else if (s.dir >= 0 && s.hi - light >= 0.1 && light < 0.8) { s.turns.push(now); s.dir = -1; s.lo = s.hi = light; }
        else if (s.dir === 1) s.lo = light; else if (s.dir === -1) s.hi = light;
        worst = Math.max(worst, s.turns.filter((t) => t > now - 1000).length / 2);
      };
      for (let f = 0; f < 150; f++) {
        const now = 1000 + (f * 1000) / 60, a = Math.floor(now / half) & 1, late = Math.floor((now - 17) / half) & 1;
        const bits = a | (others << 1), out = (GATE_TT[type] >> (late | (others << 1))) & 1;
        const c = recorder(), edge = 1 - Math.exp(-1 / 60 / 0.055), calm = process.env.NO_CALM ? edge : 1 - Math.exp(-1 / 60 / 0.3); // NO_CALM shows that the test can fail
        play(c, type, bits, out, 90, { id: 1, now, share: f ? edge : 1, calm, digits: true });
        const seen = new Map();
        for (const call of c.calls) {
          if (call.kind === 'text') continue;
          const shape = JSON.stringify(call.ops) + call.kind;
          seen.set(shape, lightOf(call.color)); // a halo's second pass has the same colour
          shapes.add(shape);
        }
        for (const shape of shapes) track(shape, seen.get(shape) ?? dark, now);
        // a word: its value, and how bright it is written
        let name = '';
        const said = new Map();
        for (const call of c.calls.filter((x) => x.kind === 'text')) {
          if (/^ [01]$/.test(call.text)) said.set(name + call.text, lightOf(call.color)); else { name = call.text; said.set(name, lightOf(call.color)); }
        }
        for (const w of ['A 0', 'A 1', 'Y 0', 'Y 1', 'VDD', 'GND']) track(w, said.get(w) ?? dark, now);
      }
      rows++;
      assert.ok(worst <= 3, `${gate.name}, A every ${half} ms, others ${others}: ${worst} flashes a second`);
      const homes = new Map(); // a stroke is in its wire and in its halo, never in more: shapes do not come together and part again
      for (const shape of shapes) for (const op of shape.match(/\["M"[^\]]*\],\["L"[^\]]*\]|\["R"[^\]]*\]/g) || []) homes.set(op, (homes.get(op) || 0) + 1);
      assert.ok(Math.max(...homes.values()) <= 2, `${gate.name}: a piece moves between shapes`);
    }
  }
});

setLang('uk');
const uk = recorder();
drawTransistorLevel(uk, 'AOI21', [1, 0, 0], { x: 0, y: 0, w: 500, h: 500 });
assert.ok(words(uk.calls).includes('Y = 0, коли (A і B) або C'));
setLang('en');

console.log(`PASS: 11 gates, ${cases} input states, ${pending} late-output states, ${crossings} plain wire crossings, no other contact; ${arrows} late outputs and ${values} input values measured`);
console.log(`playing: ${rows} clocks, at most ${worst} flashes a second in any shape or word`);
console.log(`cache after every possible picture: ${stats.pictures} of at most ${stats.limit} pictures, ${stats.shapes} shapes; ${stats.watched} gates watched`);
