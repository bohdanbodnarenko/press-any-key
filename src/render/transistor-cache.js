// The transistor level for every gate in view. A gate's picture depends only on its type, its input
// and output values and which of those wires are followed, so each such picture is composed once, as
// a few Path2D shapes in the gate's own units, and replayed. When a gate changes after a step by
// hand, the pieces that differ cross-fade: an illustration of switching, not a waveform. While the
// machine plays by itself, every piece follows its looks: on a soft edge at the slow speeds, and so
// slowly at the fast ones that it rests at their mean. At the slow speeds a piece or a digit that keeps
// switching (a clock) comes to rest too, by the rule of the wires outside: see wire-levels.js.
import { T } from '../ui/tokens.js';
import { BUSY } from './wire-levels.js';
import { layoutGate } from './cmos/layout.js';
import { batchesOf, lookOf, paintBatches, paintLabels, paintMean, railOf } from './cmos/draw.js';

const LIMIT = 512; // pictures kept; the least recently used goes first
const SETTLED = 100; // ms a gate must have been still for its next change to be worth a fade
const ALL = 63; // every word of a gate: the inputs A to D, the output, the rail that drives
const FORGET = 1000; // ms after which a gate that left the view is forgotten

export function makeTransistorCache(definitions) {
  const layouts = [false, true].flatMap((wide) => definitions.map((definition) => layoutGate(definition, wide)));
  const pictures = new Map(); // key -> { look, batches }
  const gates = new Map(); // gate id -> { key, changed, seen, fade }
  let frame = -1;
  let previous = -1;
  let swept = 0;

  function picture(key, type, state) {
    let entry = pictures.get(key);
    if (entry) pictures.delete(key); // put back below as the most recent
    else {
      const look = lookOf(layouts[type], state.bits, state.out, state.keys, state.outKey);
      entry = { look, batches: batchesOf(layouts[type], look), rail: railOf(layouts[type], state.bits) };
      if (pictures.size >= LIMIT) pictures.delete(pictures.keys().next().value);
    }
    pictures.set(key, entry);
    return entry;
  }

  function watch(id, key, type, entry, now) {
    let gate = gates.get(id);
    if (!gate || gate.seen < previous) {
      gates.set(id, gate = { key, look: entry.look, changed: -Infinity, seen: now, fade: null, mean: null, words: null });
      return gate;
    }
    gate.seen = now;
    if (gate.key !== key) {
      gate.fade = now - gate.changed >= SETTLED ? batchesOf(layouts[type], entry.look, gate.look) : null;
      gate.key = key;
      gate.look = entry.look;
      gate.changed = now;
    } else if (gate.fade && now - gate.changed >= T.motion.base) gate.fade = null;
    return gate;
  }

  /** The words that keep changing, as a mask. They come back when their value has stood still for a while. */
  function restless(gate, state, rail, now) {
    const values = state.bits | (state.out << 4) | (rail << 5);
    const words = gate.words ??= { values, busy: new Float32Array(6), when: new Float64Array(6).fill(now), hidden: 0 };
    for (let i = 0; i < 6; i++) {
      const busy = words.busy[i] * Math.exp((words.when[i] - now) / 1000) + (((words.values ^ values) >> i) & 1);
      words.busy[i] = busy;
      words.when[i] = now;
      if (busy >= BUSY[1]) words.hidden |= 1 << i;
      else if (busy < BUSY[0]) words.hidden &= ~(1 << i);
    }
    words.values = values;
    return words.hidden;
  }

  /**
   * Draw one gate at the origin of ctx, whose unit is a world unit of `scale` CSS px.
   * bits: input values, bit i = input i. out: the output wire's own value, never inferred.
   * wide: its terminals are the wide ones of the routed board.
   * keys, outKey: the same masks for wires that carry the followed keystroke.
   * id and now (ms) switch the cross-fade on; rotation is the gate's quarter turns, for the text.
   * share: above 0, the pieces go only this share of the way to their new look, and digits are written only if `digits` says so.
   * calm: the share for a piece that keeps switching.
   * reduced: the reader asked for less motion, so a step is not faded.
   */
  function draw(ctx, kind, bits, out, scale, { wide = false, keys = 0, outKey = 0, id = -1, now = 0, rotation = 0, share = 0, calm = share, digits = false, reduced = false } = {}) {
    if (now !== frame) {
      previous = frame;
      frame = now;
      if (now - swept > FORGET) {
        swept = now;
        for (const [gate, { seen }] of gates) if (now - seen > FORGET) gates.delete(gate);
      }
    }
    const type = kind + (wide ? definitions.length : 0);
    const state = { bits, out, keys, outKey };
    const key = (type << 10) | (bits << 6) | (out << 5) | (keys << 1) | outKey;
    const entry = picture(key, type, state);
    const before = gates.get(id)?.look ?? entry.look;
    const gate = id < 0 ? null : watch(id, key, type, entry, now);
    if (gate && share > 0) {
      gate.fade = null;
      gate.mean = paintMean(ctx, layouts[type], entry.look, gate.mean, before, share, scale, calm, now);
      paintLabels(ctx, layouts[type], state, scale, rotation, digits ? restless(gate, state, entry.rail, now) : ALL, false);
      return;
    }
    if (gate) gate.mean = gate.words = null;
    if (gate?.fade && !reduced) {
      const k = Math.min(1, (now - gate.changed) / T.motion.base);
      paintBatches(ctx, gate.fade, scale, k * k * (3 - 2 * k)); // no jump at the start: many gates may switch at once
    } else paintBatches(ctx, entry.batches, scale);
    paintLabels(ctx, layouts[type], state, scale, rotation);
  }
  draw.stats = () => ({ pictures: pictures.size, limit: LIMIT, watched: gates.size,
    shapes: [...pictures.values()].reduce((n, p) => n + p.batches.length, 0) });
  return draw;
}
