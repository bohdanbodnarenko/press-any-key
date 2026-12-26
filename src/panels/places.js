// Where in the drawing the things are that "Look inside" speaks of: a word of program memory, a
// register, bits of the instruction register, a block. Every place has a name, a box to fly to and a mark.
//
// createPlaces({ runtime, scene, app, t }) -> {
//   word(address), register(n), bits(ranges), blocks(...ids), step(item, address)   -> place
//   go(place)     fly there and mark it
//   mark(place)   mark it; the view moves only if the place is out of sight at the present scale
//   clear()       take the mark away;  marked: the place that is marked, or null
// }
// place { id, name() in the reader's language, boxes() what the mark surrounds, look() what the camera frames }
import { T } from '../ui/tokens.js';
import { REG_NAMES } from '../isa.js';
import { hex } from './model.js';

const union = (list) => {
  const x = Math.min(...list.map((b) => b.x)), y = Math.min(...list.map((b) => b.y));
  return { x, y, w: Math.max(...list.map((b) => b.x + b.w)) - x, h: Math.max(...list.map((b) => b.y + b.h)) - y };
};
const NEAR = 1000; // a scale at which a pick always means the single word
const NAMES = 44; // world units left of a register's row, where its name is written
const SETTLED = 900; // ms after which a flight is over and the hints have come up
const DIGIT = 14; // px, the least width a word's digit needs to be read comfortably, with the space around it
// The part of the machine that each step of an instruction is about.
const STEP = {
  plus4: ['npc'], latch: ['ir'], inputs: ['a', 'b'], add: ['adder'], sub: ['adder'], slt: ['adder'], sltu: ['adder'],
  where: ['adder'], target: ['adder'], compare: ['adder'], sll: ['shifter'], srl: ['shifter'], sra: ['shifter'],
  xor: ['logic'], or: ['logic'], and: ['logic'], decide: ['compare'], bus: ['memio'], widen: ['memio'], store: ['memio'],
  discard: ['writeback'], next: ['pc'], jump: ['pc'], jumpTo: ['pc'], either: ['pc'],
};

export function createPlaces({ runtime, scene, app, t }) {
  const { netlist, probes } = runtime;
  const boxOf = new Map(netlist.blockList.map((b) => [b.id, { x: b.x, y: b.y, w: b.w, h: b.h }]));
  let marked = null, rings = [];

  // The drawing lays the words of program memory out by the program's length and tells it to nobody, so it is
  // asked: the whole memory gives the grid's corner, its first word the size of one. Then the word itself answers.
  function wordBox(address) {
    const rom = boxOf.get('rom'), whole = scene.pick(rom.x + rom.w / 2, rom.y + rom.h - 1, 0.01);
    if (!whole || whole.id !== 'rom') return rom;
    const x = whole.bbox.x + 6, y = whole.bbox.y + 6, w = whole.bbox.w - 6;
    const first = scene.pick(x + 0.1, y + 0.1, NEAR);
    if (!first || first.id !== 'rom@0') return rom;
    const cw = first.bbox.w * 9 / 8, cols = Math.round(w / cw), i = address >> 2;
    const hit = scene.pick(x + (i % cols + 0.4) * cw, y + (Math.floor(i / cols) + 0.5) * first.bbox.h, NEAR);
    return hit && hit.id === 'rom@' + i * 4 ? hit.bbox : rom;
  }
  /** One bit of the instruction register: its cell among the machine's stores. */
  const cells = new Map(), wanted = new Set(probes.ir);
  for (const a of netlist.arrays) a.qNet.forEach((net, i) => { if (wanted.has(net)) cells.set(net, { x: a.x + (i % a.cols) * a.cw, y: a.y + Math.floor(i / a.cols) * a.ch, w: a.cw, h: a.ch }); });
  const bitBox = (bit) => cells.get(probes.ir[bit]) || boxOf.get('ir');

  const block = (id) => t('block.' + id);
  /** A box around `b` that shows it `share` times as wide as itself, and never smaller than `least` px per unit. */
  function near(b, share, least) {
    const f = app.camera.free, s = Math.max(least, Math.min(f.w / (b.w * share), f.h / (b.h * share)));
    return { x: b.x + b.w / 2 - f.w / s / 2, y: b.y + b.h / 2 - f.h / s / 2, w: f.w / s, h: f.h / s };
  }
  const place = (id, name, boxes, look = null, pad = undefined) => ({ id, name, boxes, look: look || (() => union(boxes())), pad });

  const blocks = (...ids) => place(ids.join('+'), () => ids.map(block).join(', '), () => ids.map((id) => boxOf.get(id)));
  function word(address) {
    const at = address & ~3;
    return place('rom@' + at, () => `${block('rom')}, ${hex(at, 3)}`, () => [wordBox(at)], () => { const b = wordBox(at); return near(b, 6, (DIGIT * 8) / b.w); }, 0);
  }
  const register = (n) => (n > 0 ? place('reg' + n, () => `${block('regs')}, ${REG_NAMES[n]}`, () => [scene.places.reg(n)], () => { const b = scene.places.reg(n); return { ...b, x: b.x - NAMES, w: b.w + NAMES }; }, T.space[2]) : blocks('regs'));
  function bits(ranges) {
    const [hi, lo] = ranges[0];
    const name = () => (ranges.length === 1 ? t('prog.go.bits', { block: block('ir'), hi, lo }) : block('ir'));
    return place('ir' + ranges.join('/'), name, () => ranges.map(([h, l]) => { const list = []; for (let b = l; b <= h; b++) list.push(bitBox(b)); return union(list); }), () => boxOf.get('ir'), T.space[2]);
  }
  function step(item, address) {
    const key = item.key.split('.')[2]; // prog.do.<key>
    if (key === 'address') return word(address);
    if (key === 'write' || key === 'load' || key === 'link') return register(item.register);
    return blocks(...STEP[key]);
  }

  function mark(p) {
    marked = p;
    rings = p ? p.boxes() : [];
    app.invalidate();
    if (!p) return;
    const cam = app.camera, f = cam.free, b = union(rings), a = cam.worldToScreen(b.x, b.y), w = b.w * cam.s, h = b.h * cam.s;
    const seen = a.x >= f.x && a.y >= f.y && a.x + w <= f.x + f.w && a.y + h <= f.y + f.h;
    if (!seen && w >= DIGIT * 4) app.flyTo(near(b, 1, cam.s), { pad: 0 });
  }
  let settle = 0;
  function go(p, again = false) {
    marked = p;
    rings = p.boxes();
    app.flyTo(p.look(), { pad: p.pad });
    app.invalidate();
    clearTimeout(settle);
    if (again) return;
    // A hint may come up on the way and take a part of the view: then the place is framed once more, unless the
    // reader has moved on.
    const cam = app.camera, { x, y, s } = cam.goal, { w, h } = cam.free;
    settle = setTimeout(() => {
      const now = cam.goal, free = cam.free;
      if (marked === p && now.x === x && now.y === y && now.s === s && (free.w !== w || free.h !== h)) go(p, true);
    }, SETTLED);
  }

  // The mark is the ring the page puts round a selected part. It is drawn over the picture, on the same frame.
  const draw = scene.draw, { inspector } = runtime;
  scene.draw = (ctx, cam, viewport, ...more) => {
    draw(ctx, cam, viewport, ...more);
    if (!rings.length || inspector.current) return; // the reader's own selection has the word
    const { dpr } = viewport, pad = T.space[0];
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.beginPath();
    for (const b of rings) {
      const p = cam.worldToScreen(b.x, b.y);
      ctx.roundRect(p.x - pad, p.y - pad, b.w * cam.s + 2 * pad, b.h * cam.s + 2 * pad, T.radius[0]);
    }
    ctx.strokeStyle = T.color.ground; // so that it is seen on lit bits too
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.strokeStyle = T.color.select;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  };

  return { word, register, bits, blocks, step, go, mark, clear() { if (marked) mark(null); }, get marked() { return marked; } };
}
