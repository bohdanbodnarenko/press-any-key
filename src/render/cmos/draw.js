// The transistor drawing of one gate. Everything lit in it follows from the live wires:
//   core colour of a wire   its value (1 light, 0 ink) or amber when it carries the followed key
//   filled channel          this transistor conducts
//   halo                    the connection from VDD or GND that drives the output
// A gate's inputs may already have changed while its output has not (one gate delay): then the new
// connection reaches the output wire, and the output wire still shows its old value.
import { T } from '../../ui/tokens.js';
import { t } from '../../strings.js';
import { strokeWidth } from '../lod.js';
import { BUSY, shareOf } from '../wire-levels.js';
import { layoutGate, RAIL, BODY } from './layout.js';
import { driveWires, evaluateTransistors } from './network.js';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// ── styles ──────────────────────────────────────────────────────────────────────────────────────
function rgba(css, alpha = 1) {
  if (css[0] === '#') {
    const n = Number.parseInt(css.slice(1), 16);
    return [n >> 16, (n >> 8) & 255, n & 255, alpha];
  }
  return css.match(/[\d.]+/g).map(Number);
}
const C = T.color;
const blue = rgba(C.glow);
const { bold, wire, max } = T.stroke;
const net = 0; // as wide as the wire outside the gate, so nothing changes at the pin
const halo = 7; // px: light around a line, not a line; painted twice, the second time wider and fainter
const styles = [];
const style = (color, width, order) => styles.push({ color, width, order }) - 1;
const S = {
  none: style([0, 0, 0, 0], wire, 0),
  haloHigh: style([blue[0], blue[1], blue[2], 0.3], halo, 1),
  haloLow: style([blue[0], blue[1], blue[2], 0.24], halo, 1),
  haloKey: style(rgba(C.accent, 0.26), halo, 2),
  quiet0: style(rgba(C.ink2), wire, 3),
  quiet1: style(rgba(C.ink3), wire, 4),
  in0: style(rgba(C.frame), net, 5),
  in1: style(rgba(C.light), net, 7),
  key0: style(rgba(C.accentDim), net, 6),
  key1: style(rgba(C.accent), net, 8),
  path0: style(rgba(C.glow).slice(0, 3).map((v) => v * 0.82).concat(1), max, 9),
  path1: style(rgba(C.light), max, 10),
  pathKey0: style(rgba(C.accentDim), max, 9),
  pathKey1: style(rgba(C.accent), max, 10),
  part0: style(rgba(C.ink3), bold, 11), // plate and bubble of a 0 input: a step up from its wire
  open: style(rgba(C.ink3), wire, 12),
  lit: style(rgba(C.light), wire, 13),
};
const inputStyle = (bit, key) => (key ? (bit ? S.key1 : S.key0) : bit ? S.in1 : S.in0);
const partStyle = (bit, key) => (key ? (bit ? S.key1 : S.key0) : bit ? S.in1 : S.part0);

// ── the pieces of a gate, each with its shape and the rule that styles it ──────────────────────
const LINE = 0, FILL = 1, DOT = 2;
const pieces = new WeakMap();
const circle = (ctx, x, y, r) => { ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, 2 * Math.PI); };

function piecesOf(layout) {
  if (pieces.has(layout)) return pieces.get(layout);
  const list = [];
  const add = (role, kind, trace, look, device) => list.push({ role, kind, trace, look, device });
  const segment = ({ a, b }) => (ctx) => { ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); };
  const shut = (d) => (ctx) => ctx.rect(d.channel - 0.045 * d.g, d.y - d.half, 0.09 * d.g, 2 * d.half);
  const isOut = (item) => item.node === layout.output;

  layout.wires.forEach((w, i) => {
    if (w.node === undefined) return;
    // The glow stops short of the pin: outside, the scene draws the wire.
    const end = w.b.x === BODY ? { a: w.a, b: { x: BODY - 0.08, y: w.b.y } } : w;
    add('halo', LINE, segment(end), (s) => {
      if (!s.wires[i] || (isOut(w) && !s.settled)) return S.none;
      if (isOut(w) && s.outKey) return S.haloKey;
      return s.rail ? S.haloHigh : S.haloLow;
    });
  });
  for (const d of layout.transistors) {
    add('halo', LINE, shut(d), (s) => (s.drive.has(d.id) ? (s.rail ? S.haloHigh : S.haloLow) : S.none), d.id);
  }
  layout.wires.forEach((w, i) => {
    add(w.node === undefined ? 'input' : 'node', LINE, segment(w), (s) => {
      if (w.node === undefined) return inputStyle(s.bits[w.input], s.keys[w.input]);
      if (isOut(w)) {
        if (!s.settled) return s.outKey ? (s.out ? S.key1 : S.key0) : s.out ? S.in1 : S.in0;
        if (s.wires[i]) return s.outKey ? (s.out ? S.pathKey1 : S.pathKey0) : s.out ? S.path1 : S.path0;
        if (s.outKey) return s.out ? S.key1 : S.key0;
        return s.out ? S.quiet1 : S.quiet0;
      }
      if (s.wires[i]) return s.rail ? S.path1 : S.path0;
      return s.levels[w.node] === 'high' ? S.quiet1 : S.quiet0;
    });
  });
  for (const d of layout.transistors) {
    const look = (s) => partStyle(s.bits[d.input], s.keys[d.input]);
    add('plate', LINE, (ctx) => { ctx.moveTo(d.plate, d.y - d.reach); ctx.lineTo(d.plate, d.y + d.reach); }, look);
    if (d.type === 'p') add('bubble', LINE, (ctx) => circle(ctx, d.plate - 0.06 * d.g, d.y, 0.06 * d.g), look);
    // An open channel is two ends that do not meet; a conducting one is filled from end to end.
    const end = 0.3 * d.half;
    add('open', FILL, (ctx) => {
      ctx.rect(d.channel - 0.045 * d.g, d.y - d.half, 0.09 * d.g, end);
      ctx.rect(d.channel - 0.045 * d.g, d.y + d.half - end, 0.09 * d.g, end);
    }, (s) => (s.on[d.id] ? S.none : S.open));
    add('channel', FILL, shut(d), (s) => (s.on[d.id] ? S.lit : S.none), d.id);
  }
  for (const j of layout.junctions) {
    const wires = layout.wires.flatMap((w, k) => (w.node === j.node && w.input === j.input &&
      [w.a, w.b].some((p) => Math.hypot(p.x - j.x, p.y - j.y) < 1e-6) ? [k] : []));
    // A hair of a line with round ends: a dot whose size is set in px, like the lines it joins.
    add(j.node === undefined ? 'input' : 'node', DOT, (ctx) => { ctx.moveTo(j.x, j.y); ctx.lineTo(j.x + 0.001, j.y); }, (s) => {
      if (j.node === undefined) return inputStyle(s.bits[j.input], s.keys[j.input]);
      const lit = wires.some((k) => s.wires[k]);
      if (isOut(j)) {
        if (s.outKey) return s.out ? S.pathKey1 : S.pathKey0;
        if (!s.settled) return s.out ? S.in1 : S.in0;
        return lit ? (s.out ? S.path1 : S.path0) : s.out ? S.quiet1 : S.quiet0;
      }
      if (lit) return s.rail ? S.path1 : S.path0;
      return s.levels[j.node] === 'high' ? S.quiet1 : S.quiet0;
    });
  }
  pieces.set(layout, list);
  return list;
}

/** The rail that drives the output: 1 is VDD. */
export const railOf = (layout, bits) => evaluateTransistors(layout, Array.from({ length: layout.nIn }, (_, i) => (bits >> i) & 1)).output;

/** The style of every piece for one state. bits and keys: bit i = input i; out, outKey: 0 or 1. */
export function lookOf(layout, bits, out, keys = 0, outKey = 0) {
  const split = (mask) => Array.from({ length: layout.nIn }, (_, i) => (mask >> i) & 1);
  const network = evaluateTransistors(layout, split(bits));
  const state = {
    bits: network.inputs, keys: split(keys), out, outKey,
    on: network.conducting,
    drive: new Set(network.drive.transistors),
    wires: driveWires(layout, network),
    rail: network.output, // the rail that drives, as a value
    settled: network.output === out,
    levels: network.nodeValues.map((v) => v.level),
  };
  return Uint8Array.from(piecesOf(layout), (piece) => piece.look(state));
}

/** Group the pieces that look alike (and change alike) into few shapes. */
export function batchesOf(layout, look, before = look, makePath = () => new Path2D()) {
  const groups = new Map();
  piecesOf(layout).forEach((piece, i) => {
    const from = before[i], to = look[i];
    if (from === S.none && to === S.none) return;
    const key = from * 256 + to + piece.kind * 65536;
    let group = groups.get(key);
    if (!group) groups.set(key, group = { kind: piece.kind, from, to, order: Math.max(styles[from].order, styles[to].order), path: makePath() });
    piece.trace(group.path);
  });
  return [...groups.values()].sort((a, b) => a.order - b.order);
}

const css = ([r, g, b, a]) => (a === 1 ? `rgb(${r | 0},${g | 0},${b | 0})` : `rgba(${r | 0},${g | 0},${b | 0},${a.toFixed(3)})`);
for (const s of styles) s.css = css(s.color);
/** The path that conducts, from GND and from VDD, and its glow: for the line that explains it. */
export const PATH_INKS = [styles[S.path0].css, styles[S.path1].css];
export const PATH_GLOW = styles[S.haloHigh].css;
function between(from, to, k, scale) {
  const wide = (s) => widthOf(s, scale);
  const a = styles[from], b = styles[to];
  // Something that appears or goes keeps its colour and only changes its strength.
  const ca = from === S.none ? [...b.color.slice(0, 3), 0] : a.color;
  const cb = to === S.none ? [...a.color.slice(0, 3), 0] : b.color;
  return {
    css: css(ca.map((v, i) => v + (cb[i] - v) * k)),
    width: from === S.none ? wide(b) : to === S.none ? wide(a) : wide(a) + (wide(b) - wide(a)) * k,
  };
}

const widthOf = (s, scale) => (s.width === net ? strokeWidth(scale) * scale
  : Math.max(T.stroke.min, s.width * clamp(scale / 80, 0.7, 1)));

/** Draw batches in the gate's own units; `scale` is CSS px per unit, k the progress of a change. */
export function paintBatches(ctx, batches, scale, k = 1) {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const { kind, from, to, path } of batches) {
    if (k >= 1 && to === S.none) continue;
    const settled = from === to || k >= 1;
    const s = settled ? styles[to] : between(from, to, k, scale);
    if (kind === FILL) {
      ctx.fillStyle = s.css;
      ctx.fill(path);
    } else {
      ctx.strokeStyle = s.css;
      const width = kind === DOT ? clamp(scale * 0.1, 5.5, 9) : settled ? widthOf(s, scale) : s.width;
      ctx.lineWidth = width / scale;
      ctx.stroke(path);
      if (styles[to].order <= 2 && styles[from].order <= 2) { // halo
        const alpha = ctx.globalAlpha;
        ctx.globalAlpha = alpha * 0.4;
        ctx.lineWidth = (2 * width) / scale;
        ctx.stroke(path);
        ctx.globalAlpha = alpha;
      }
    }
  }
}

/**
 * The pieces that look alike in every state a gate can be in. While looks change only these may be one
 * shape: two shapes that became one, because their inks happened to meet, would change the smoothing
 * where they touch, to and fro. -> [{ first, kind, halo, pieces }], first being an index into a look.
 */
const parts = new WeakMap();
function partsOf(layout) {
  if (parts.has(layout)) return parts.get(layout);
  const list = piecesOf(layout), marks = list.map((p) => `${p.kind}${RANKS[p.role]}`);
  for (let bits = 0; bits < 1 << layout.nIn; bits++) {
    for (const followed of [0, 1]) { // inputs differ by their bits, so all of them can be followed at once
      const keys = followed ? (1 << layout.nIn) - 1 : 0;
      for (const out of [0, 1]) lookOf(layout, bits, out, keys, followed).forEach((id, i) => { marks[i] += String.fromCharCode(65 + id); });
    }
  }
  const found = new Map();
  list.forEach((piece, i) => {
    if (!found.has(marks[i])) found.set(marks[i], { first: i, kind: piece.kind, halo: piece.role === 'halo', rank: RANKS[piece.role], pieces: [] });
    found.get(marks[i]).pieces.push(piece);
  });
  parts.set(layout, [...found.values()]);
  return parts.get(layout);
}

// What lies over what while the machine plays, whatever the values are. Where an input crosses the output, the one point would
// otherwise show now the one wire and now the other, and flash with both.
const RANKS = { halo: 0, input: 1, node: 2, plate: 3, bubble: 3, open: 4, channel: 5 };
const HELD = 0.05; // how far the mean of a part that keeps switching must move before its drawing does
const CHANNELS = 6; // red, green, blue and px, each times the strength; order times the strength; the strength
/**
 * One gate of a machine that plays too fast to follow: every piece goes `share` of the way from its
 * mean look to the look it has now, and only `calm` of it while that piece keeps switching (as the nets
 * do in wire-levels.js). Returns the means; null starts them at the look `before`. now: ms.
 */
export function paintMean(ctx, layout, look, state, before, share, scale, calm = share, now = 0) {
  const list = partsOf(layout);
  const half = list.length * CHANNELS;
  const read = (id, at, k) => {
    const { color: [r, g, b, a], order } = styles[id];
    const seen = id === S.none ? 0 : a;
    const now = [r * seen, g * seen, b * seen, (id === S.none ? 0 : widthOf(styles[id], scale)) * seen, order * seen, seen];
    // Two stages, as in wire-levels.js; the first one lives in the second half of the array.
    for (let c = 0; c < CHANNELS; c++) {
      means[half + at + c] += (now[c] - means[half + at + c]) * k;
      means[at + c] += (means[half + at + c] - means[at + c]) * k;
    }
  };
  const fresh = !state;
  state ??= { means: new Float32Array(half * 2), drawn: new Float32Array(half), look: list.map((part) => before[part.first]), busy: new Float32Array(list.length), when: new Float64Array(list.length) };
  const { means, drawn } = state;
  if (fresh) {
    for (let i = 0; i < list.length; i++) read(before[list[i].first], i * CHANNELS, 1);
  }
  // At rest the drawing stands still too: a width or an order that drifts by a hair changes the smoothing.
  const settle = (i, at) => {
    if (!fresh && state.busy[i] * Math.exp((state.when[i] - now) / 1000) > BUSY[0]) {
      let moved = Math.abs(means[at + 5] - drawn[at + 5]);
      for (let c = 0; c < 3; c++) moved = Math.max(moved, Math.abs(means[at + c] - drawn[at + c]) / 255);
      if (moved < HELD) return;
    }
    for (let c = 0; c < CHANNELS; c++) drawn[at + c] = means[at + c];
  };
  const shown = [];
  for (let i = 0; i < list.length; i++) {
    const id = look[list[i].first];
    const at = i * CHANNELS;
    if (id !== state.look[i]) {
      state.busy[i] = state.busy[i] * Math.exp((state.when[i] - now) / 1000) + 1;
      state.when[i] = now;
      state.look[i] = id;
    }
    read(id, at, shareOf(state.busy[i], share, calm));
    settle(i, at);
    const a = drawn[at + 5];
    if (a < 0.01) continue;
    // Steps too fine to see: a mean that hovers at the edge of a coarse one would make the picture jump to and fro.
    const tone = (c) => Math.min(255, Math.round(drawn[at + c] / a / 2) * 2);
    const alpha = Math.min(1, Math.round(a * 128) / 128);
    const { kind, halo, rank, pieces: traced } = list[i];
    const width = Math.max(T.stroke.min, Math.round((drawn[at + 3] / a) * 32) / 32);
    shown.push({ kind, halo, width, pieces: traced, rank, ink: `rgba(${tone(0)},${tone(1)},${tone(2)},${alpha})` });
  }
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const { kind, ink, width, halo, pieces: group } of shown.sort((a, b) => a.rank - b.rank)) {
    ctx.beginPath();
    for (const piece of group) piece.trace(ctx);
    if (kind === FILL) {
      ctx.fillStyle = ink;
      ctx.fill();
      continue;
    }
    const px = kind === DOT ? clamp(scale * 0.1, 5.5, 9) : width;
    ctx.strokeStyle = ink;
    ctx.lineWidth = px / scale;
    ctx.stroke();
    if (!halo) continue;
    const alpha = ctx.globalAlpha;
    ctx.globalAlpha = alpha * 0.4;
    ctx.lineWidth = (2 * px) / scale;
    ctx.stroke();
    ctx.globalAlpha = alpha;
  }
  return state;
}

// ── words ───────────────────────────────────────────────────────────────────────────────────────
/** When the pull-down network conducts, in words: "(A and B) or C". */
export function ruleOf(expr, top = true) {
  if (typeof expr === 'number') return 'ABCD'[expr];
  const inside = expr.slice(1).map((e) => ruleOf(e, false)).join(` ${t(expr[0] === 's' ? 'cmos.and' : 'cmos.or')} `);
  return top ? inside : `(${inside})`;
}

const advances = new Map();
/** Width of one monospace character, in em; ctx.font must be set to px. */
function advanceOf(ctx, px) {
  if (!advances.has(px)) advances.set(px, ctx.measureText('0').width / px);
  return advances.get(px);
}
const OUT = 4; // px: how far the name of an input and its value may start outside of a small drawing

/** How far a band beside the left edge is free of wires, in the drawing's units: above the pin at y or below it, `reach` high. */
function roomBeside(layout, y, below, reach) {
  const low = below ? y + 0.01 : y - reach, end = below ? y + reach : y - 0.01;
  if (low < -0.01 || end > BODY + 0.01) return 0;
  let x = BODY;
  for (const { a, b } of layout.wires) {
    if (Math.max(a.y, b.y) >= low && Math.min(a.y, b.y) <= end && Math.max(a.x, b.x) >= 0) x = Math.min(x, Math.max(0, Math.min(a.x, b.x)));
  }
  return x;
}
const sides = new Map(); // on which side of its pin an input is named: chosen once, so that it never changes sides on the way in
function sideOf(layout, input, y, turned) {
  const key = `${layout.name} ${input} ${y} ${turned}`;
  if (!sides.has(key)) {
    const reach = (turned ? 26 : 14) / 56, above = roomBeside(layout, y, false, reach), below = roomBeside(layout, y, true, reach); // at a scale of 56, where all are small
    sides.set(key, below > above + 0.01);
  }
  return sides.get(key);
}
const LATE_FROM = 55 * BODY; // px: from this size on, "Y 1→0" is clear of the wires in every gate
const fade = (value, from, to) => clamp((value - from) / (to - from), 0, 1);

/**
 * The labels. Text stays upright when the gate is turned: a label hangs from a point of the
 * drawing on the side (sx, sy), and its box is measured in the gate's own directions.
 * `calm`: the words that change too often to be read, and would flicker: a bit for each input, 16 for the
 * output, 32 for the rail. Of these only the names are written.
 * `still`: the machine stands. Then an output that is one gate delay behind its inputs says where it goes.
 */
export function paintLabels(ctx, layout, { bits, out, keys = 0, outKey = 0 }, scale, rotation = 0, calm = 0, still = true) {
  const side = BODY * scale;
  const { size } = T.type;
  const big = Math.round(clamp(scale * 0.18, size[0], size[4]) * 2) / 2;
  const px = big;
  const turned = rotation % 2 === 1;
  const rail = railOf(layout, bits);
  const alpha = ctx.globalAlpha;
  ctx.font = `${px}px ${T.type.mono}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const advance = advanceOf(ctx, px);
  const gap = clamp(scale * 0.05, 3, T.space[1]);

  function label(x, y, sx, sy, parts, strength = 1, px = big, value = null, shown = 0, kept = 0) { // value: [text, colour] after the parts, at the strength `shown`; `kept`: its place in characters, written or not
    let chars = kept;
    for (let i = 0; i < parts.length; i += 2) chars += parts[i].length;
    const wide = chars * advance * px, high = px * 0.78;
    const hx = (turned ? high : wide) / 2, hy = (turned ? wide : high) / 2;
    ctx.save();
    ctx.translate(x + (sx * (hx + gap)) / scale, y + (sy * (hy + gap)) / scale);
    ctx.scale(1 / scale, 1 / scale);
    if (rotation) ctx.rotate((-rotation * Math.PI) / 2);
    ctx.globalAlpha = alpha * strength;
    let at = -wide / 2;
    for (let i = 0; i < parts.length; i += 2) {
      ctx.fillStyle = parts[i + 1];
      ctx.fillText(parts[i], at, 0);
      at += parts[i].length * advance * px;
    }
    if (value && shown > 0) {
      ctx.globalAlpha = alpha * strength * shown;
      ctx.fillStyle = value[1];
      ctx.fillText(value[0], at, 0);
    }
    ctx.restore();
  }
  const valueColor = (bit, key) => (key ? C.accent : bit ? C.light : C.text2);

  // The value stands beside the letter, above the pin or below it, before the first wire in its way. Where the
  // drawing is small the two may start a little outside of it, and the value comes in as soon as there is room.
  const long = 3 * advance * px, high = px * 0.78;
  const room = (y, below) => roomBeside(layout, y, below, (gap * 1.5 + (turned ? long : high)) / scale) * scale - (turned ? high : long);
  let overVDD = RAIL.left; // where the word above VDD starts
  for (const { input, x, y } of layout.pins) {
    const bit = (bits >> input) & 1, key = (keys >> input) & 1, still = !((calm >> input) & 1), value = [` ${bit}`, valueColor(bit, key)];
    const parts = ['ABCD'[input], key && still ? C.accent : C.text];
    if (x > 0) {
      // From above: beside the pin, on the side its wire does not turn to.
      const to = layout.wires.find((w) => w.input === input && w.a.y > 0 && w.a.x === x).b.x;
      label(x, 0, to > x ? -1 : 1, 1, parts, 1, px, still ? value : null, fade(scale, 46, 49.5), 2);
      if (to < x) overVDD = to + gap * 2 / scale;
      continue;
    }
    const below = sideOf(layout, input, y, turned), left = room(y, below);
    label((clamp(left - 3, -OUT, gap) - gap) / scale, y, 1, below ? 1 : -1, parts, 1, px, still ? value : null, Math.min(fade(left, 3 - OUT, 5 - OUT), fade(scale, 46, 49.5)), 2);
  }
  label(BODY, 2, -1, layout.out.label, calm & 16 ? ['Y', C.text] : ['Y', outKey ? C.accent : C.text, ` ${out}`, valueColor(out, outKey), ...(still && side >= LATE_FROM && rail !== out ? [`\u2192${rail}`, C.text2] : [])]);
  const strong = (on) => (on && !(calm & 32) ? C.text : C.text2);
  if (turned) {
    label(RAIL.right, RAIL.vdd, 1, 0, ['VDD', strong(rail === 1)]);
    label(RAIL.right, RAIL.gnd, 1, 0, ['GND', strong(rail === 0)]);
  } else {
    label(overVDD - gap / scale, RAIL.vdd, 1, -1, ['VDD', strong(rail === 1)]);
    label(RAIL.left - gap / scale, RAIL.gnd, 1, 1, ['GND', strong(rail === 0)]);
  }
  const caption = fade(side, 290, 330);
  if (caption > 0) {
    const rule = t('cmos.rule').replace('{rule}', ruleOf(layout.pullDown));
    const room = side - (RAIL.left * scale + 3 * advance * px + 5 * gap);
    if (turned) label(BODY, 2, -1, -layout.out.label, [layout.name, C.text], caption); // across the output from Y
    else {
      label(BODY, RAIL.vdd, -1, -1, [layout.name, C.text], caption);
      const small = Math.floor(Math.min(px, room / (rule.length * advance)) * 2) / 2;
      if (small >= size[0]) {
        ctx.font = `${small}px ${T.type.mono}`;
        label(BODY, RAIL.gnd, -1, 1, [rule, C.text2], caption, small);
      }
    }
  }
}

/** One gate in a rect of CSS px, without the cache. frame: { output, keys, outKey } masks. */
export function drawTransistorLevel(ctx, gate, inputs, rect, frame = null) {
  const layout = layoutGate(gate);
  const network = evaluateTransistors(layout, inputs);
  const w = rect.w ?? rect.width, h = rect.h ?? rect.height;
  const scale = Math.min(w, h) / BODY;
  if (!Number.isFinite(scale) || scale <= 0) return null;
  const state = {
    bits: network.inputs.reduce((mask, bit, i) => mask | (bit << i), 0),
    out: frame?.output ?? network.output, keys: frame?.keys ?? 0, outKey: frame?.outKey ?? 0,
  };
  ctx.save();
  ctx.translate(rect.x + (w - BODY * scale) / 2, rect.y + (h - BODY * scale) / 2);
  ctx.scale(scale, scale);
  paintBatches(ctx, batchesOf(layout, lookOf(layout, state.bits, state.out, state.keys, state.outKey)), scale);
  if (scale * BODY >= 120) paintLabels(ctx, layout, state, scale);
  ctx.restore();
  return network;
}
