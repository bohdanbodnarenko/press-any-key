// Things too small to follow in the drawing, written out large over their own place in it: the line that
// asks for a key, the register it lands in, the next line on its way in with its fields bracketed, the adder
// as a sum on paper, and the row of dots on its way to the screen.
// Every digit is read from its wire at the moment of drawing. Nothing here remembers a value or invents one.
//
// One rule for all of them. A wire is a cell with its digit, bright for a 1 and dim for a 0. A cell is
// filled only when it is the key's own, in amber, again bright for a 1 and dim for a 0. The one other fill is
// white: the carries that the key has set off. They depend on the key, but they are not its bits.
//
// Under the sum stand the adder's own gates, a few columns of them, from the one where the key starts its carry:
// they are the drawing itself, not a copy; the sheet only leaves them uncovered and says which columns they are.
//
// createSheets({ runtime, places, camera, from }) -> { gates(), box(id), cells(id), at(id, x, y, s), draw(id, ctx, cam, plan, word, view), narrow() }
//   from()     the bit where the key of the tour starts its carry
//   gates()    { lo, n, box }: the columns whose gates are shown, or null when there is no room for them
//   box(id)    { x, y, w, h, s, target, all } in world units: what the sheet covers, the scale it is made
//              for, the box that makes the camera arrive at that scale, and the sheet with its gates
//   cells(id)  every wire of the sheet: { net, row, bit, x, y, w, h }, in px from its corner
//   at(...)    the wire at a point of the drawing, as a pick for the shell; null on the rest of the sheet;
//              undefined beside it, or where the sheet has faded
//   draw(...)  over the scene; it grows with the drawing and fades out for a reader who zooms in to the
//              gates below it. plan: where the key starts a carry, and the sum the adder ends on (to tell
//              which digits are final). word(key): the text of tour.sheet.<id>.<key>.
//              view: { fade, edge (the last bit the carry has reached), program, line: the fetched line's
//              32 bits; its fields are named once the instruction register holds it }
//              playing, fast: the machine plays by itself, and faster than single phases; busy: it is a stop of the tour that plays;
//              dt: seconds since the last frame (steady.js) }
//   narrow()   a phone, or a window with little room
import { T } from '../ui/tokens.js';
import { REG_NAMES } from '../isa.js';
import { createSteady } from './steady.js';
import { leastWindow } from './places.js';

const BITS = 32, DOTS = 8, SMALL = T.type.size[0], LINES = 3;
/** The fields of the instruction: name, highest bit, lowest bit. */
export const FIELDS = [['number', 31, 20], ['read', 19, 15], ['add', 14, 12], ['answerTo', 11, 7], ['add', 6, 0]];
const SHAPES = 3.6; // px a unit: from here on the drawing gives gates their shapes; below it they are squares
const UNDER = 2 * (SMALL + T.space[1]) + T.space[0]; // px for the brackets and two lines of words
// The rows of each sheet: heights in px that fit in little room, on a phone, on a desk. Two kinds: a plain
// row, and the one the sheet is about. `key`: its wires can carry the key.
const row = (id, more) => ({ id, least: 18, low: 26, high: 44, under: 0, ...more });
const main = (id, more) => row(id, { least: 26, low: 56, high: 84, main: true, ...more });
const SHEETS = {
  line: [row('lines', { least: 48, low: 72, high: 96 }), main('bits'), row('kbd', { key: true })],
  load: [row('word', { key: true }), main('a0', { key: true })],
  fetch: [row('address'), row('answer'), main('code', { under: UNDER }), row('a0', { key: true })],
  adder: [main('carry'), row('a', { key: true }), row('b'), row('sum', { under: SMALL + T.space[1] })],
  store: [main('address'), main('dots', { key: true })],
};
const smooth = (lo, hi, x) => { const k = Math.min(1, Math.max(0, (x - lo) / (hi - lo))); return k * k * (3 - 2 * k); };
/** How much of a sheet is seen at k times the scale it is made for. */
const seen = (k) => smooth(0.35, 0.6, k) * (1 - smooth(1.7, 2.6, k));

export function createSheets({ runtime, places, camera, from }) {
  const { probes } = runtime.gm, val = runtime.getVal(), { mask } = runtime.thread;
  const C = T.color, [S0, S1, S2, S3] = T.space, steady = createSteady();
  // The card of a wire takes room beside the drawing. A sheet keeps its size and its rows while one is open.
  let room = { w: 1000, h: 760 };
  const free = () => {
    const cam = camera();
    if (cam && !runtime.inspector.current) room = { w: cam.free.w, h: cam.free.h };
    return room;
  };
  const narrow = (f = free()) => f.w < 500 || f.h < 320;
  const edges = (f, low) => f.w - 2 * (low ? S0 : T.space[6]);
  const between = (low) => (low ? S2 + SMALL : S3 + T.type.size[1] + S1); // px between the sum and its gates: their name
  /** Two to four columns, as many as leave the gates their shapes. One would be no wave: then the sum stands alone. */
  function gates(f = free(), low = narrow(f)) {
    const wide = edges(f, low), one = places.columns(from(), 1).w, n = Math.min(4, Math.floor(wide / (one * SHAPES)));
    if (n < 2) return null;
    const lo = Math.min(from(), BITS - n), box = places.columns(lo, n), s = wide / box.w;
    return f.h - box.h * s - between(low) < (low ? 190 : 260) ? null : { lo, n, box, s };
  }
  /** The free part of the window that a sheet may use. */
  const roomOf = (id) => {
    const f = free(), g = id === 'adder' ? gates(f) : null;
    return g ? { w: f.w, h: f.h - g.box.h * g.s - between(narrow(f)) } : f;
  };
  const sizes = (low) => (low ? { caption: SMALL, name: SMALL } : { caption: T.type.size[2], name: T.type.size[1] });
  /** The wires of each row, bit 0 first. */
  const WIRES = {
    line: { bits: probes.ir, kbd: probes.kbd },
    load: { word: probes.rdata, a0: probes.reg[10] },
    fetch: { address: probes.addr, answer: probes.rdata, code: probes.ir, a0: probes.r1 }, // a0: what the named register answers, on its output wires
    adder: { carry: probes.carry.slice(0, BITS), a: probes.a, b: probes.b, sum: probes.sum },
    store: { address: probes.addr, dots: probes.wl.slice(0, DOTS) },
  };

  /** Where each row is, in px from the top. The rows give way together when there is little height. In the least window the caption goes
      first, which the card's title says too, and then a little of every row, so that the sheet stands clear of the corner's buttons. */
  function layout(id, f, low) {
    const parts = SHEETS[id], z = sizes(low), name = z.name + S0 + S0 / 2, gap = low ? S0 : S2;
    const sum = (of) => parts.reduce((n, p) => n + of(p), 0), full = low ? 'low' : 'high';
    const under = sum((p) => name + p.under + gap), least = sum((p) => p.least), lacks = (head) => leastWindow(camera()) && f.h < head + under + least;
    const caption = z.caption + (low ? S1 : S3), head = lacks(caption) ? 0 : caption, fixed = head + under, less = head || !lacks(0) ? 0 : Math.min(S0, Math.ceil((under + least - f.h) / parts.length));
    const give = Math.min(1, Math.max(0, (f.h - 2 * S1 - fixed - least) / (sum((p) => p[full]) - least)));
    const rows = {};
    let y = head;
    for (const p of parts) {
      const h = Math.floor(p.least + (p[full] - p.least) * give) - less, top = y + name;
      rows[p.id] = { name: y + z.name, y: top, h, main: !!p.main, key: !!p.key };
      y = top + h + p.under + gap;
    }
    return { rows, h: y - gap + S0, head };
  }

  function box(id) {
    const f = free(), low = narrow(f), g = id === 'adder' ? gates(f, low) : null, over = g ? g.box : places.sheet[id];
    const s = edges(f, low) / over.w, h = layout(id, roomOf(id), low).h / s, x = over.x + over.w / 2;
    const y = g ? over.y - between(low) / s - h : over.y + (over.h - h) / 2, tall = g ? over.y + over.h - y : h;
    // The shell keeps its own margin around a target; this one makes it arrive at the scale s.
    const room = Math.min(T.space[6], f.w / 8, f.h / 8), tw = (f.w - 2 * room) / s, th = Math.min(tall, (f.h - 2 * room) / s);
    return { x: over.x, y, w: over.w, h, s, low, gates: g, all: { x: over.x, y, w: over.w, h: tall }, target: { x: x - tw / 2, y: y + (tall - th) / 2, w: tw, h: th } };
  }

  function cells(id, b = box(id), { rows } = layout(id, roomOf(id), b.low)) {
    const w = b.w * b.s, col = w / BITS, out = [];
    for (const [name, nets] of Object.entries(WIRES[id])) {
      const r = rows[name];
      // The eight dots of a row are two columns wide each: they fill the left half.
      const n = name === 'dots' ? DOTS : BITS, wide = name === 'dots' ? 2 * col : col;
      Array.from(nets).forEach((net, bit) => out.push({ net, row: name, bit, key: r.key, x: (n - 1 - bit) * wide + 1, y: r.y, w: wide - 2, h: r.h }));
    }
    return out;
  }

  function at(id, x, y, s) {
    const b = box(id), px = (x - b.x) * b.s, py = (y - b.y) * b.s;
    if (x < b.x || y < b.y || x > b.x + b.w || y > b.y + b.h || seen(s / b.s) < 0.5) return undefined;
    const c = cells(id, b).find((one) => px >= one.x - 1 && px < one.x + one.w + 1 && py >= one.y && py < one.y + one.h);
    if (!c) return null;
    return { kind: 'net', id: c.net, get label() { return runtime.netlist.netName(c.net); }, bbox: { x: b.x + c.x / b.s, y: b.y + c.y / b.s, w: c.w / b.s, h: c.h / b.s } };
  }

  function draw(id, ctx, cam, plan, words, { fade = 1, edge = plan.from, program = null, line = 0, fast = false, playing = fast, busy = false, dt = 0 } = {}) {
    const b = box(id), k = cam.s / b.s, alpha = seen(k) * fade;
    steady.begin(id, playing && (busy ? 'held' : fast ? 'fast' : 'slow'), dt);
    if (alpha <= 0) return;
    const spots = layout(id, roomOf(id), b.low), { rows, h, head } = spots, w = b.w * b.s, col = w / BITS, o = cam.worldToScreen(b.x, b.y);
    const left = (bit) => (BITS - 1 - bit) * col, z = sizes(b.low);
    // The rest of the drawing steps back: one subject.
    ctx.globalAlpha = alpha * 0.8;
    ctx.fillStyle = C.ground;
    const g = b.gates, under0 = ctx.canvas.height, wide0 = ctx.canvas.width;
    if (!g) ctx.fillRect(0, 0, wide0, under0);
    else {
      const a = cam.worldToScreen(g.box.x, g.box.y), z = cam.worldToScreen(g.box.x + g.box.w, g.box.y + g.box.h);
      ctx.fillRect(0, 0, wide0, a.y);
      ctx.fillRect(0, z.y, wide0, under0 - z.y);
      ctx.fillRect(0, a.y, a.x, z.y - a.y);
      ctx.fillRect(z.x, a.y, wide0 - z.x, z.y - a.y);
    }
    ctx.globalAlpha = alpha;
    ctx.translate(o.x, o.y);
    ctx.scale(k, k);
    ctx.fillRect(-S1, -S1, w + 2 * S1, h + 2 * S1);
    ctx.textBaseline = 'alphabetic';
    const say = (text, x, y, color, { size = SMALL, face = T.type.sans, align = 'left' } = {}) => {
      ctx.font = `${size}px ${face}`;
      ctx.textAlign = align;
      ctx.fillStyle = color;
      // On the narrowest phone a few lines are longer than the sheet is wide: the smallest type, and what is still over is set closer.
      const room = align === 'left' ? w - x : Infinity;
      if (room < Infinity && ctx.measureText(text).width > room) {
        ctx.font = `${Math.min(size, T.type.size[0])}px ${face}`;
        ctx.fillText(text, x, y, room);
      } else ctx.fillText(text, x, y);
    };
    const size = Math.max(SMALL, Math.min(T.type.size[4], col * 0.8));
    const on = (net) => val[net] & 1;
    const { current } = runtime.inspector, chosen = current ? current.net : undefined;
    // In the adder a carry is the key's from the bit where the key starts it to the bit it has reached.
    const waits = edge < BITS - 1, begun = !fast && edge > plan.from; // at full speed other sums run through it
    const final = (c) => c.row === 'sum' && begun && known('sum') && c.bit <= edge && on(c.net) === ((plan.sum >>> c.bit) & 1); // the key's number again, once the carry has passed
    const mine = (c) => (c.key || final(c)) && mask[c.net], carried = (c) => c.row === 'carry' && c.bit > plan.from && c.bit <= edge;
    // What is said of the key, its number or its row is only true while they are on the wires: other values pass there too.
    const word = (nets) => nets.reduce((n, net, i) => n | (on(net) << i), 0);
    const isSo = {
      a: () => word(probes.a) === plan.code, b: () => word(probes.b) === plan.b, kbd: () => word(probes.kbd) === plan.code,
      sum: () => isSo.a() && isSo.b(), // which digits are final is known for this one sum
      here: () => word(probes.addr) === plan.address && word(probes.wl.slice(0, DOTS)) === plan.rows[plan.row],
    };
    const known = (part) => !isSo[part] || steady.says('says' + part, isSo[part]());
    const frame = (c, width) => {
      ctx.strokeStyle = C.select;
      ctx.lineWidth = width;
      ctx.strokeRect(c.x, c.y, c.w, c.h);
    };
    const under = {
      line() {
        // The program's lines around the one that asks; the lit one is the line the machine is at.
        const { lines, labels } = program, first = lines.findIndex((l) => l.addr === labels.tour_read && l.size), tall = rows.lines.h / LINES;
        const type = { size: b.low ? T.type.size[1] : T.type.size[4], face: T.type.mono };
        lines.slice(first, first + LINES).forEach((l, i) => {
          const y = rows.lines.y + i * tall, here = l.addr === runtime.gm.pc, now = fast ? steady.share('line' + i, here) : +here;
          const text = l.text.replace(/#.*/, '').trim(), line = y + tall / 2 + type.size * 0.36;
          if (now < 1) say(text, S2, line, C.text2, type);
          if (now <= 0) return;
          ctx.globalAlpha = alpha * now;
          ctx.fillStyle = C.ink2;
          ctx.fillRect(0, y, w, tall);
          ctx.fillStyle = C.select;
          ctx.fillRect(0, y, T.stroke.max, tall);
          say(text, S2, line, C.text, type);
          ctx.globalAlpha = alpha;
        });
      },
      fetch() {
        const r = rows.code, ir = word(probes.ir);
        // While the line before is still in the register these names are not for it. At full speed they are as clear as the share of time it is there.
        const there = fast ? steady.share('fields', ir >>> 0 === line) : +(ir >>> 0 === line);
        if (there < 0.02) return;
        ctx.globalAlpha = alpha * there;
        const values = [String(line >> 20).replace('-', '\u2212'), REG_NAMES[(line >>> 15) & 31], '', REG_NAMES[(line >>> 7) & 31], ''];
        FIELDS.forEach(([field, hi, lo], i) => {
          const x = left(hi) + 1, wide = left(lo) + col - 1 - x, y = r.y + r.h + S0, mid = x + wide / 2, named = field === 'read';
          ctx.strokeStyle = named ? C.text : C.ink3;
          ctx.lineWidth = T.stroke.wire;
          ctx.beginPath();
          ctx.moveTo(x, y); ctx.lineTo(x, y + S0); ctx.lineTo(x + wide, y + S0); ctx.lineTo(x + wide, y);
          ctx.stroke();
          say(words(field), mid, y + SMALL + S1, named ? C.text : C.text2, { align: 'center' });
          if (values[i]) say(values[i], mid, y + 2 * SMALL + S1 + S1, C.text, { align: 'center', face: T.type.mono, size: b.low ? SMALL : T.type.size[2] });
        });
        ctx.globalAlpha = alpha;
      },
      adder() {
        const r = rows.sum, foot = r.y + r.h;
        // A line under the digits of the sum that are final: the carry has passed them.
        ctx.fillStyle = C.light;
        probes.sum.forEach((net, bit) => { if (begun && known('sum') && bit <= edge && on(net) === ((plan.sum >>> bit) & 1)) ctx.fillRect(left(bit), foot + S0 / 2, col, T.stroke.bold); });
        // The bits the card speaks of, by number.
        for (const bit of [BITS - 1, plan.from, 0]) say(String(bit), left(bit) + col / 2, foot + S1 + SMALL, C.text2, { face: T.type.mono, align: 'center' });
        ctx.fillStyle = C.frame;
        ctx.fillRect(0, r.name - z.name - S0, w, T.stroke.hair);
        if (!g) return;
        // From the columns of the sum to the same columns in gates, as a lens.
        const top = (g.box.y - b.y) * b.s, y = foot + S0 + T.stroke.bold;
        ctx.strokeStyle = C.ink3;
        ctx.lineWidth = T.stroke.hair;
        ctx.beginPath();
        ctx.moveTo(left(g.lo + g.n - 1), y); ctx.lineTo(0, top);
        ctx.moveTo(left(g.lo) + col, y); ctx.lineTo(w, top);
        ctx.stroke();
        // The two rows of cells among the gates by name, where the eye is. A sum that is 1 for now stays seen, but the
        // carry is the subject: it is the brightest thing here.
        const band = ({ y, h }) => ({ y: (y - b.y) * b.s, h: h * b.s }), sum = band(g.box.sum), rail = band(g.box.rail);
        ctx.fillStyle = C.ground;
        ctx.globalAlpha = alpha * 0.65;
        ctx.fillRect(0, sum.y, w, sum.h);
        ctx.globalAlpha = alpha;
        for (const [part, at] of [['inCarry', rail], ['inSum', sum]]) {
          const word = words(part), mid = at.y + at.h / 2;
          ctx.font = `${SMALL}px ${T.type.sans}`;
          ctx.fillStyle = C.ground;
          ctx.fillRect(0, mid - SMALL / 2 - S0 / 2, ctx.measureText(word).width + 2 * S1, SMALL + S0);
          say(word, S1, mid + SMALL * 0.36, C.text);
        }
        ctx.strokeStyle = C.ink3;
        ctx.strokeRect(0, top, w, g.box.h * b.s);
        const name = words('gates', { lo: g.lo, hi: g.lo + g.n - 1 });
        ctx.font = `${z.name}px ${T.type.sans}`;
        ctx.fillStyle = C.ground;
        ctx.fillRect(0, top - S1 - z.name, ctx.measureText(name).width + S1, z.name + S1 - S0);
        say(name, 0, top - S1, C.text, { size: z.name });
      },
      store() {
        if (!known('here')) return;
        // An arrow, which is a remark and no wire: where these eight go.
        const r = rows.dots, y = r.y + r.h / 2, x = w / 2 + (b.low ? S1 : S2), least = w < 330, tip = x + (least ? 1 : b.low ? 2 : 4) * S2, barb = b.low ? S0 : S1;
        ctx.strokeStyle = C.text2;
        ctx.lineWidth = T.stroke.bold;
        ctx.beginPath();
        ctx.moveTo(x, y); ctx.lineTo(tip, y);
        ctx.moveTo(tip - barb, y - barb); ctx.lineTo(tip, y); ctx.lineTo(tip - barb, y + barb);
        ctx.stroke();
        say(words('here'), tip + (least ? S0 : S1), y + z.caption * 0.36, C.text, { size: z.caption });
      },
    };
    const all = cells(id, b, spots);
    const nameOf = (part) => words(known(part) ? part : part + 'Any');
    for (const [part, r] of Object.entries(rows)) say(nameOf(part), 0, r.name, r.main ? C.text : C.text2, { size: z.name });
    const restless = new Set();
    if (playing && !busy) for (const c of all) {
      // Faster than the eye: a digit where the bit stands still, elsewhere its share at 1 as a steady light.
      const v = steady.bit(c.row + c.bit, on(c.net), !!mine(c));
      if (!fast && v.seen === 1) continue;
      restless.add(c);
      const key = v.own, half = 1 - v.seen;
      const layer = (color, part) => { if (part > 0.004) { ctx.globalAlpha = alpha * part; ctx.fillStyle = color; ctx.fillRect(c.x, c.y, c.w, c.h); } };
      layer(C.ink1, 1);
      layer(C.accentDim, key);
      layer(C.light, 0.6 * v.level * half * (1 - key));
      layer(C.accent, v.level * key);
      if (v.seen > 0) {
        ctx.globalAlpha = alpha * v.seen;
        say(v.digit, c.x + c.w / 2, c.y + c.h / 2 + size * 0.36, key > 0.5 ? (v.digit ? C.ground : C.text) : v.digit ? C.light : C.text2, { size, face: T.type.mono, align: 'center' });
      }
    }
    ctx.globalAlpha = alpha;
    for (const c of all) {
      if (restless.has(c)) continue;
      const { value: one, key: own } = playing ? steady.held(c.row + c.bit, on(c.net), !!mine(c)) : { value: on(c.net), key: mine(c) }, column = id === 'adder' && begun && waits && c.bit === edge;
      ctx.fillStyle = own ? (one ? C.accent : C.accentDim) : carried(c) ? C.light : column ? C.ink2 : C.ink1;
      ctx.fillRect(c.x, c.y, c.w, c.h);
      say(one, c.x + c.w / 2, c.y + c.h / 2 + size * 0.36, own ? (one ? C.ground : C.text) : carried(c) ? C.ground : one ? C.light : C.text2, { size, face: T.type.mono, align: 'center' });
    }
    if (under[id]) under[id]();
    // The caption, or in its place why there are lights and no digits.
    const caption = steady.tooFast ? ['tooFast', 'tooFastShort'].map((key) => words(key)).find((text) => { ctx.font = `${z.caption}px ${T.type.sans}`; return ctx.measureText(text).width <= w; }) ?? words('tooFastShort') : words('caption');
    if (head) say(caption, 0, z.caption, steady.tooFast ? C.text : C.text2, { size: z.caption });
    for (const c of all) {
      // The carry has just come to this column: a frame all the way down to its sum.
      if (c.row === 'carry' && begun && waits && c.bit === edge) frame({ ...c, x: c.x - 1, w: c.w + 2, h: rows.sum.y + rows.sum.h - c.y }, T.stroke.max);
      if (c.net === chosen) frame(c, T.stroke.bold); // its card is open
    }
    // The frame goes behind the names of the rows it passes, not through them.
    if (id === 'adder' && begun && waits) for (const part of ['a', 'b', 'sum']) {
      const r = rows[part], text = nameOf(part);
      ctx.font = `${z.name}px ${T.type.sans}`;
      const wide = ctx.measureText(text).width + S0;
      if (left(edge) - T.stroke.max >= wide) continue;
      ctx.fillStyle = C.ground;
      ctx.fillRect(0, r.name - z.name, wide, z.name + S0);
      say(text, 0, r.name, r.main ? C.text : C.text2, { size: z.name });
    }
  }
  return { gates, box, cells, at, draw, narrow };
}
