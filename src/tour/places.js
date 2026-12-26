// Where each stop looks: the box the camera frames (target) and the parts that stay lit (focus).
// Named boxes come from the scene (scene.places) or, without one, from the same netlist.
import { createPlaces } from '../render/board-places.js';
import { buildSlices } from '../render/gate-slices.js';
import { outOf } from '../render/board-transistors.js';
import { evaluateTransistors } from '../render/cmos/network.js';
import { layoutGate } from '../render/cmos/layout.js';
import { legendBox } from '../render/legend.js';
import { T } from '../ui/tokens.js';

const GATE = 4; // world units: a gate's own body, without the cell around it
const LEAST = 50; // px per unit: the smallest at which the switches have their values beside them (render/cmos)
const SMALLEST = 46; // px per unit: just before the switches fade (T.lod.transistors)
const COUNT = 1 / 3; // of the window's height: the letter at the end, with the count of its switchings below it
const BEFORE = 1.25; // times that size, before the camera goes back: on a longer way in the same time the letter's far edge would flash
const WORDS = [0.14, 0.75]; // of the working memory's box, from its top: between these are the words of the first program (render/board-memory.js)
const around = (b, x, y = x) => ({ x: b.x - x, y: b.y - y, w: b.w + 2 * x, h: b.h + 2 * y });
const middle = (b) => b.x + b.w / 2;
const union = (...boxes) => {
  const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
};

/** A window on its side with little free height: the letter stands beside the part's name there, which the board writes at the top
    left. An upright phone has no name at the end. */
const low = (cam) => cam.w >= 500 && cam.free.h < 250;
/** An upright phone that is not tall. The card grows at the end; the letter is from the first as large as what is left then
    allows, so that nothing moves when it does. On the narrowest the card says less (src/ui). */
const short = (cam) => cam.w < 500 && cam.h < 800;
const height = (cam) => (short(cam) ? Math.min(cam.free.h, cam.h * (cam.w < 340 ? 0.4 : 0.32)) : cam.free.h);
/** The way from the top of the free view to the letter, and the least below the count. */
const over = (cam) => T.space[low(cam) || short(cam) || (cam.w < 500 && cam.free.h < 250) ? 2 : cam.w < 500 ? 6 : 5];
const under = (cam) => T.space[cam.w < 500 ? 1 : 5];
/** An upright window with no room for a whole card and a whole sheet: the first small phones inside their browser. The card's step line,
    its words and the sheets are cut for it. The same window as in the page's styles (567 px, src/index.template.html). */
export const leastWindow = (cam) => !!cam && cam.w < 500 && cam.h < 568 && !(cam.h < T.size.low && cam.w > cam.h);
/** How large the count of the switchings is written, and how high it is with the line over it, in px. On a phone it gets smaller
    before the letter is less than LETTER px high. */
const LETTER = 96;
export const countSize = (cam) => {
  const tall = (large) => T.type.size[2] + 2 * T.space[1] + large, big = T.type.size[5], room = (large) => height(cam) - over(cam) - under(cam) - 2 * T.space[1] - tall(large);
  const large = low(cam) ? big : cam.free.w >= 500 ? 2 * big : cam.w >= 500 || room(1.5 * big) >= LETTER ? 1.5 * big : room(big) >= LETTER / 2 ? big : T.type.size[4];
  return { large, tall: tall(large) };
};

/** `camera()` is the shell's camera or null: how much of the window is free decides how close a gate is.
    `whole`: the box the shell shows as the whole machine. */
export function tourPlaces(netlist, scenePlaces, camera = () => null, whole = null) {
  const p = scenePlaces || createPlaces(netlist), home = whole || p.machine;
  const block = (id) => p.block(id);
  const a0 = p.reg(10), eight = a0.w / 4; // the cells where the key goes
  const glyph = (g) => {
    const a = p.pixel(g.x, g.y), b = p.pixel(g.x + g.w - 1, g.y + g.h - 1);
    return union(a, b);
  };
  let cells = null; // the drawing's cells for the bits of the adder, once they are asked for
  const body = (g) => around(p.gate(g), (GATE - p.gate(g).w) / 2);
  /** A square around a small box: `pad` more on each side, but never drawn outside `least`..`most` px per unit. */
  const close = (b, pad, least, most) => {
    const cam = camera(), wide = around(b, pad);
    if (!cam) return wide;
    const room = Math.min(cam.free.w, cam.free.h), clear = room - 2 * Math.min(T.space[6], room / 8);
    const s = Math.min(most, Math.max(least, clear / wide.w));
    return around(b, (clear / s - b.w) / 2);
  };
  /** The keyboard. In a window wide enough for a card beside it, the words of the working memory above it are out of the
      window or below the buttons of the corner, whichever is nearer, and not under them; where there is no room for that, it is in the middle. */
  const keys = () => {
    const target = around(p.kbd, 12), cam = camera();
    if (cam && cam.w >= 720) {
      const v = cam.viewOf(target), at = (y) => (y - v.y) * v.s + cam.h / 2, [top, end] = WORDS.map((part) => at(p.ram.y + part * p.ram.h));
      const f = cam.free, up = end, down = f.y + T.space[0] - top;
      if (up > 0 && down > 0) {
        if (up <= down && at(target.y) - up >= f.y) target.y += up / v.s;
        else if (up > down && at(target.y + target.h) + down <= f.y + f.h) target.y -= down / v.s;
      }
    }
    return { target, focus: p.kbd };
  };
  /** The letter at the end of the tour (`last`), and larger before it (`letter`). Both have their lower left corner at one point of
      the window: while the one shrinks to the other the words under it stand still. On a phone the end stands at the top of what is
      free, so that it stays where it is when the card grows. */
  const ends = (g) => {
    const cam = camera(), b = glyph(g), f = cam && cam.free;
    if (!cam) return { last: around(b, 28), letter: around(b, 28) };
    const small = cam.w < 500, words = 2 * T.space[1] + countSize(cam).tall, edge = over(cam), room = height(cam) - edge - under(cam) - words;
    const size = Math.max(small ? T.space[4] : T.size.hit, Math.min(cam.h * COUNT, f.w * 0.58, room)), left = low(cam) ? f.x + f.w - size - T.space[3] : f.x + (f.w - size) / 2, foot = f.y + edge + (small ? 0 : (room - size) / 2) + size;
    const large = Math.max(size, Math.min(BEFORE * size, foot - f.y - edge, f.x + f.w - T.space[4] - left));
    /** The box that the camera frames so that the letter is `high` px high, with that corner there. */
    const view = (high) => {
      const s = high / b.h, clear = Math.min(f.w, f.h) - 2 * Math.min(T.space[6], Math.min(f.w, f.h) / 8), side = clear / s;
      return { x: b.x + (f.x + f.w / 2 - left) / s - side / 2, y: b.y + b.h + (f.y + f.h / 2 - foot) / s - side / 2, w: side, h: side };
    };
    return { last: view(size), letter: view(large) };
  };
  /** A window with no room for more than the switches themselves beside the card. */
  const tight = () => { const cam = camera(); return !!cam && ((cam.w < 500 && cam.h - cam.free.y < 740) || cam.h < T.size.low); }; // below 780 the full card of the transistors hides the ground rail it speaks of
  /** In the least window the switches need the lines of the part's name too: it goes when they do not fit below it with their values (the card speaks of those). */
  const nameless = () => { const cam = camera(); return leastWindow(cam) && cam.free.h < 2 * T.space[4] - T.space[2] + GATE * LEAST + T.space[0]; };
  /** The switches of a gate, below the legend that explains them (render/legend.js), which stays lit too. */
  const switches = (gate) => {
    const cam = camera(), whole = close(body(gate), 1, 58, 110);
    if (!cam) return { target: whole, focus: p.gate(gate) };
    const f = cam.free, legend = legendBox(f), top = nameless() ? f.y + T.space[0] : legend.y + legend.h, size = Math.min(f.w, f.h) - 2 * Math.min(T.space[6], Math.min(f.w, f.h) / 8);
    const s = Math.min(size / whole.w, Math.max(f.w < 500 && f.h < 285 ? SMALLEST : LEAST, (f.y + f.h - top - T.space[0]) / GATE)); // as `close` has it, or as much as there is below the legend
    const target = around(whole, (size / s - whole.w) / 2);
    target.y -= Math.max(0, top - (f.y + f.h / 2 - (GATE / 2) * s)) / s;
    const to = cam.viewOf(target), b = around(legend, -T.space[1]); // the shell lights that much around every box
    return { target, focus: [p.gate(gate), { x: to.x + (b.x - cam.w / 2) / to.s, y: to.y + (b.y - cam.h / 2) / to.s, w: b.w / to.s, h: b.h / to.s }] };
  };
  /** The transistor that keeps a gate's output where it is: on the way that conducts, the first one. */
  const holder = (gate, inputs) => {
    const { bounds: b } = layoutGate(netlist.gType[gate], false, netlist.gRot[gate] === 2).transistors.find((d) => d.id === evaluateTransistors(netlist.gType[gate], inputs).drive.transistors[0]);
    const [x1, y1] = outOf(netlist, gate, b.x, b.y), [x2, y2] = outOf(netlist, gate, b.x + b.w, b.y + b.h);
    return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
  };
  return {
    holder,
    body, // a gate as it is drawn close up, with its words
    home, // the whole machine
    last: (g) => ({ target: ends(g).last, focus: null }), // where the tour ends: the letter and its count are the largest things there
    /** The ids of the blocks around a point, outermost first: 'machine', 'processor', 'alu', … */
    path(x, y) {
      const out = [];
      for (let node = netlist.blocks; node; node = (node.children || []).find((c) => { const b = c.bbox || c; return x >= b.x && y >= b.y && x < b.x + b.w && y < b.y + b.h; })) out.push(node.id);
      return out;
    },
    /** The adder's columns `lo` to `lo + n - 1`: as wide as the drawing's own cells for their carries, and as high as
        their gates reach. rail, sum: the cells of the lowest one's carry out and sum, which name those two rows. */
    columns(lo, n) {
      cells ??= buildSlices(netlist, netlist.arrays);
      const cellOf = (net) => { const k = Array.from(cells.net).indexOf(net); return { x: cells.x[k], y: cells.y[k], w: cells.w[k], h: cells.h[k] }; }, cell = (bit) => cellOf(netlist.pins['alu.carry'][bit + 1]);
      const { x, w } = union(cell(lo), cell(lo + n - 1)), { y, h } = union(p.adderBit(lo), p.adderBit(lo + n - 1));
      return { x, y: y - 2, w, h: h + 4, rail: cell(lo), sum: cellOf(netlist.pins['alu.sum'][lo]) };
    },
    // The part of the drawing that each large sheet (sheet.js) is written over.
    sheet: { line: block('ir'), load: { ...a0, x: a0.x + a0.w - eight, w: eight }, fetch: block('ir'), adder: p.adder, store: block('videoPort') },
    switch: keys,
    a0, adder: p.adder, port: block('videoPort'), screen: p.screen,
    gate: (gate) => ({ target: close(body(gate), 7, 24, 34), focus: p.gate(gate) }),
    transistor: switches,
    tight,
    nameless,
    latch: (x, y) => ({ target: around(p.pixel(x, y), 2), focus: p.pixel(x, y) }),
    dot: (x, y) => ({ target: close(p.pixel(x, y), 16, 4, 6), focus: p.screen, box: p.pixel(x, y) }),
    letter: (g) => ({ target: ends(g).letter, focus: p.screen, box: glyph(g) }),
  };
}
