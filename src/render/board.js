// The machine from far away: the board as one composed picture, alive down to the last lamp.
//
// createBoard({ netlist, runtime, T, t }) -> board
//   board.draw(ctx, cam, viewport, detail, frame, levels)    under the storage cells: gate lamps, ribbons,
//                                                    the two memories, the keyboard
//   board.labels(ctx, cam, viewport, detail, frame)  on top: names, live values, row names, bit numbers
//   board.pick(wx, wy, s)   a key cap, a keyboard bit, a memory word or byte, a transistor or a lead of one
//                           gate, in the form scene.pick returns; null: the scene looks for itself
//   board.keyAt(wx, wy)     the ASCII code of the key cap at that point, or 0
//   board.partsInView(cam, viewport, pick)   the parts a click could select in this view, see board-parts.js
//   board.pinName(on)       false: no name of the part in view at the top left of the free view, until true
//   board.pinnedBox         the ground of that name in the last picture, { x, y, w, h, a: its strength } in px of the window, or null
//   board.nameOnly(ids)     write only these row names, a register as 'x10'; null: all of them again
//   board.places            named camera targets (board-places.js)
//
// `levels` (wire-levels.js) is how bright the scene draws every net in this frame.
// `t` is the page's own t(key), so every word follows the language at once.
import { disasm } from '../isa.js';
import { createBuses } from './board-bus.js';
import { createCalm } from './board-calm.js';
import { createGateField } from './board-gates.js';
import { createBits } from './board-bits.js';
import { createKeyboard } from './board-keyboard.js';
import { STEADY, createLabels, measure } from './board-labels.js';
import { createMemory } from './board-memory.js';
import { CELL_OPENS, ramp } from './lod.js';
import { partsInView } from './board-parts.js';
import { createPlaces } from './board-places.js';
import { createRows } from './board-rows.js';
import { createSignals } from './board-signals.js';
import { createTransistors } from './board-transistors.js';
import { STYLES, View, inside, smooth } from './board-view.js';

const HOLDS = { ir: 'beq a0, t0, 0x00000000', cyc: '00 000 000' }; // place kept for the values that are not a word
const GUTTER = 8; // world units between a row of latches and its name
const hex = (v, n = 8) => (v >>> 0).toString(16).padStart(n, '0');

// A name in a band of its box that holds no gates: the first of these places that is high enough for capitals.
// Never outside the box. [x, from, to, width] in world units, `below` the scale under which a place is free.
const band = (...places) => (s) => {
  const place = places.find((p) => (p[2] - p[1]) * s >= 12 && s < (p[4] ?? Infinity)) ?? places[places.length - 1], [x, from, to, w] = place;
  return { spot: places.indexOf(place), x, y: (from + to) / 2, raise: 1.2, w: w * s, h: (to - from) * s };
};
const over = (s) => 1 - smooth(5, 6.5, s); // a name on top of gates leaves when they can be seen

/** The screen's name. src/ui/first.js writes it too, before the rest of the board exists. */
export function screenLabel({ block, screen, t }) {
  return { id: 'vram', name: () => t('block.vram'), short: () => t('board.short.vram'), big: true, strong: true, plate: true, fade: over, within: block,
    at: band([screen.x, block.y, screen.y, 1200], [462, screen.y + screen.rows * screen.ch, block.y + block.h, 1200]) };
}

export function createBoard({ netlist, runtime, T, t }) {
  const { color, space } = T;
  const places = createPlaces(netlist);
  const ids = ['vram', 'processor', 'control', 'regs', 'npc', 'pc', 'a', 'b', 'alu', 'adder', 'alu.flags', 'shifter', 'logic', 'compare', 'memio', 'ir', 'writeback', 'videoPort', 'cyc', 'rom', 'ram', 'kbd'];
  const at = Object.fromEntries(ids.map((id) => [id, places.block(id)]));
  const cpu = at.processor;
  const screen = netlist.arrays.find((a) => a.id === 'vram');
  const view = new View();
  view.first = true;

  const field = createGateField({ netlist });
  const buses = createBuses({ netlist, runtime, boxes: at, ramChanged: () => ram.takeNews() });
  const keyboard = createKeyboard({ netlist, runtime, box: at.kbd, t });
  const rom = createMemory({ runtime, id: 'rom', box: at.rom, base: 0, name: () => t('block.rom') });
  const ram = createMemory({ runtime, id: 'ram', box: at.ram, base: 0x10000, name: () => t('block.ram') });

  // ── live values, read from the wires ──────────────────────────────────────────────────────────
  const { pins } = netlist;
  const { gm } = runtime;
  const read = (nets) => { const v = runtime.getVal(); let w = 0; for (let i = 0; i < nets.length; i++) w |= v[nets[i]] << i; return w >>> 0; };
  const values = { control: '', pc: '', npc: '', ir: '', irPlain: '', word: '', a: '', b: '', adder: '', memio: '', writeback: '', cyc: '', rom: '' };
  const calm = createCalm(), bits = createBits({ netlist });
  let written = values; // the last reading of them
  let asText = { word: -1, text: '' };

  function readValues(dt, { blending, look }) {
    const p = runtime.probes;
    const word = read(p.ir);
    // Right after a hand-over the operand and instruction latches are clear: nothing to show yet.
    const empty = word === 0;
    values.pc = hex(read(p.pc));
    values.npc = empty ? '' : hex(read(p.npc));
    values.a = empty ? '' : hex(read(p.a));
    values.b = empty ? '' : hex(read(p.b));
    values.adder = empty ? '' : hex(read(p.sum));
    values.memio = hex(read(p.addr));
    // Which step of the instruction the control is in, as the time bar says it; at real time, when that says none, as its latches do.
    const step = routed ? runtime.transport.status().state || 'FXMT'[read(p.sa)] : '';
    values.control = step ? t('state.' + step) : '';
    values.writeback = empty ? '' : hex(read(p.wd));
    values.rom = rom.now < rom.used ? `${hex(rom.now)}  ${disasm(runtime.mem32(rom.now), rom.now)}` : '';
    values.cyc = String(read(p.cycb)).replace(/\B(?=(\d{3})+$)/g, '\u2009');
    // While the next word is being fetched, the next-address latches already belong to it and the
    // instruction latches do not: keep the old reading, whose address was known.
    const fetching = gm.state === 0 && (gm.phaseIndex > 0 || gm.phaseElapsed > 0) && gm.phaseIndex < 3;
    if (word !== asText.word || !fetching) {
      asText = { word, text: empty ? '' : fetching ? '0x' + hex(word) : disasm(word, (read(p.npc) - 4) >>> 0) };
    }
    // During a fetch the bar below names the instruction on its way; these latches still hold the one before.
    // Until the new word is in them (a word not yet read as an instruction, 0x…) the reading is the last instruction.
    values.irPlain = asText.text;
    values.word = empty ? '' : hex(word);
    values.ir = gm.state === 0 && asText.text && !asText.text.startsWith('0x') ? t('board.ir.last', { instr: asText.text }) : asText.text;
    if (blending) values.ir = values.irPlain; // which of its phases a frame meets is chance
    written = calm.take(values, dt, runtime.transport.playing, () => bits.take(runtime.getVal(), look));
  }

  // ── names ─────────────────────────────────────────────────────────────────────────────────────
  const name = (id) => () => t('block.' + id);
  // An instruction has shorter ways to say itself: without the words around it, and as its word in memory. While the
  // machine plays, a line in which one instruction did not fit keeps to the shorter way.
  // The step is written only where the longest of its words fits, or it would come and go.
  const longest = () => [...'FXMT'].map((s) => t('state.' + s)).reduce((a, b) => (b.length > a.length ? b : a));
  const value = (id) => (id === 'ir'
    ? { ways: [() => written.ir, () => written.irPlain, () => written.word], keep: () => runtime.transport.playing, quiet: () => written.ir !== written.irPlain }
    : { text: () => written[id], widest: id === 'control' ? longest : null });
  const routed = !!netlist.gateTerminals;
  const parts = (s) => (routed ? smooth(0.107, 0.113, s) : smooth(0.2, 0.25, s)); // on a phone the whole board is too small to name its parts; no view rests in between
  const near = (from) => (s) => smooth(from, from * 1.25, s);
  const pad = space[0];
  const edge = (s) => (routed ? 5 * (1 - smooth(0.5, 1, s)) : 0); // px: the ground of a name stays off the outline of the box

  // The name of a row of latches stands to its right, in the free strip beside the rows.
  const strip = at.pc.x + at.pc.w + GUTTER, stripEnd = cpu.x + cpu.w - 18;
  // On the routed board the rows fill the processor to its right edge, and the free strip is to their left:
  // from the last gate of the memory port to the rows. The words of the single rows stand between.
  // How far to the right the gates left of the rows reach at each height, and the ribbon's place under them.
  const BIN = 8, reach = new Float64Array(Math.ceil(cpu.h / BIN)).fill(at.memio.x + 24);
  if (routed) for (let g = 0; g < netlist.nGates; g++) {
    const x = netlist.gX[g], y = netlist.gY[g];
    if (x > cpu.x && x < at.pc.x - 8 && y >= at.memio.y && y < cpu.y + cpu.h) { const k = Math.floor((y - cpu.y) / BIN); reach[k] = Math.max(reach[k], x + 12); }
  }
  // The words of the single rows need their place first, and a name with its value the rest.
  // From afar all names stand at one left edge, under one another: each at its row, or below the last gates
  // of the memory port and the name above it. Closer in each moves to the start of its row.
  let stackAt = -1, stack = {};
  const stackOf = (s) => {
    if (s === stackAt) return stack;
    const half = 5 / s, free = (y) => { for (let k = Math.max(0, Math.floor((y - half - cpu.y) / BIN)); k <= (y + half - cpu.y) / BIN && k < reach.length; k++) if (reach[k] > at.memio.x + 24) return false; return true; };
    stack = {};
    stackAt = s;
    let last = -Infinity;
    for (const [id, own] of [['a', at.a.y + at.a.h / 2], ['b', at.b.y + at.b.h / 2], ['alu', at.alu.y + 18]]) {
      let y = Math.max(own, last + 15 / s);
      while (!free(y) && y < at.writeback.y) y += BIN;
      stack[id] = last = y;
    }
    return stack;
  };
  /** `cells`: how far under the top of its box a row's own word stands, in world units, if the name goes to the corner. */
  const column = (s, box, y, id, cells) => {
    const near = smooth(0.4, 0.55, s), row = cells ? atCorner(s, box, cells) : beforeRow(s, box, y);
    if (near === 1) return row;
    const x = at.memio.x + 6, top = stackOf(measure(s))[id] ?? y, end = box.x - GUTTER;
    return { x: x + (row.x - x) * near, y: top + ((row.y ?? y) - top) * near, hug: row.hug * near, dx: edge(s) * (1 - near), w: (end + (row.x + row.w / s - end) * near - x - (row.x - x) * near) * s - edge(s) };
  };
  const beforeRow = (s, box, y) => {
    const words = 100 * smooth(0.4, 0.55, s), end = box.x - GUTTER - words / s;
    const x = Math.max(clearOf(s, y), end - 268 / s);
    return { x, y, w: (end - x) * s, hug: 1 };
  };
  /** Where the gates to the left of the rows end, along a line of capitals: they are 9 px high. */
  function clearOf(s, y) {
    const half = 5 / s;
    let clear = 0;
    for (let k = Math.max(0, Math.floor((y - half - cpu.y) / BIN)); k <= Math.min(reach.length - 1, Math.floor((y + half - cpu.y) / BIN)); k++) clear = Math.max(clear, reach[k]);
    return clear;
  }
  // At the top left corner of its frame, outside, where the name ends: over the words of the rows in the frame, one line apart.
  function atCorner(s, box, cells) {
    const y = box.y + Math.min(7, cells * s - 14) / s, end = box.x - GUTTER / 2, x = Math.max(clearOf(s, y), end - 330 / s);
    return { x, y, w: (end - x) * s, hug: 1 };
  }
  const cellsOf = (id) => { const box = at[id], row = netlist.arrays.find((a) => a.x >= box.x && a.x < box.x + box.w && a.y >= box.y && a.y < box.y + box.h); return row ? row.y + row.ch / 2 - box.y : 60; };
  const beside = (id, y, free = y) => routed ? {
    id, name: name(id), fade: parts, group: 'strip', more: [value(id)], holds: HOLDS[id] || '00000000',
    at: (s) => column(s, at[id], at[id].y + at[id].h / 2 + (id === 'a' ? 6 : 0), id, cellsOf(id)), // the first operand's name: just under the last gates of the memory port
  } : ({
    id, name: name(id), fade: parts, group: 'strip', more: [value(id)],
    // Up close the name moves off the row's own wires.
    at: (s) => ({ x: strip, y: y + (free - y) * smooth(1, 2, s), w: (stripEnd - strip) * s }),
  });
  const inBox = (id, y, extra) => ({
    id, name: name(id), fade: (s) => parts(s) * over(s), group: 'corner',
    at: (s) => ({ x: at[id].x + 6, y, dx: edge(s), w: (at[id].w - 10) * s - edge(s) }),
    ...extra,
  });
  // On the routed board: from afar in the widest band without gates, closer in the first such band at the top of the box.
  const toCorner = (id, far, near) => routed && {
    at: (s) => ({ x: at[id].x + 6, y: at[id].y + far + (near - far) * smooth(0.4, 0.55, s), dx: edge(s), w: (at[id].w - 10) * s - edge(s) }),
  };
  // Up close the names beside the right-hand boxes' left edges step clear of the real wires there.
  const step = (s) => smooth(1, 2, s);
  const margin = (s) => pad * smooth(0.2, 0.3, s); // from afar the smallest boxes have none to spare
  const memoryBox = (id, memory) => ({
    id, name: name(id), least: () => t('board.least.' + id), wrap: true, strong: true, group: 'memory', within: at[id],
    at: (s) => ({ x: at[id].x + memory.left * step(s), y: at[id].y, dx: (margin(s) + 2) * (1 - step(s)), dy: Math.max(8, Math.min(16, memory.header * s / 2)), w: (at[id].w - memory.left * step(s)) * s - 2 * margin(s), h: at[id].h * s - 6 }),
    more: [
      { text: () => t('tour.notGates.memory'), style: STYLES.plain, quiet: true },
      ...(id === 'rom' ? [{ text: () => (view.s > 2 ? written.rom : '') }] : []),
      { text: () => memoryNote(id, memory), style: STYLES.plain, quiet: true, right: true },
    ],
  });
  const memoryNote = (id, memory) => {
    const n = (v) => String(v).replace(/\B(?=(\d{3})+$)/g, '\u2009');
    if (id === 'rom') return t('board.used', { n: n(memory.used) });
    return memory.used ? t('board.shown', { n: n(memory.shown) }) : t('board.zero');
  };

  const labels = createLabels([
    screenLabel({ block: at.vram, screen, t }),
    { id: 'processor', name: name('processor'), big: true, strong: true, within: cpu,
      // On a phone the rows have no names, and the strip beside them is free.
      at: routed ? (s) => {
        // At the top right of its box, where no gate stands. Where that is too small, far away, a place without gates inside.
        const x = cpu.x + cpu.w - 520, w = 508 * s;
        if (s >= STEADY[0]) return { x, y: at.regs.y + 52, w, h: 64 * s + 4, right: true, spot: 'right' };
        return { ...band([at.memio.x + 6, at.memio.y + at.memio.h, at.memio.y + at.memio.h + 220, 900])(s), dx: edge(s) };
      } : band([cpu.x + 12, at.regs.y + at.regs.h, cpu.y + cpu.h, 900], [strip, cpu.y + 2, cpu.y + 80, stripEnd + 12 - strip, 0.2], [cpu.x + 6, at.videoPort.y + 50, cpu.y + cpu.h, 334]) },
    { id: 'kbd', name: name('kbd'), strong: true, within: at.kbd,
      at: (s) => { // the keys make room for it, see headerAt(); far away its margins shrink too
        const gap = pad * smooth(0.2, 0.36, s), far = 1 - smooth(0.36, 0.4, s);
        const left = 14 * keyboard.k * step(s), line = 20 * keyboard.head;
        return { x: at.kbd.x + left, y: at.kbd.y + line + (keyboard.headerAt(s) / 2 - line) * far, dx: (gap + 2) * (1 - step(s)), w: (keyboard.nameEnd(s) - at.kbd.x - left) * s - 2 * gap };
      } },
    memoryBox('rom', rom),
    memoryBox('ram', ram),
    beside('pc', at.pc.y + 27),
    beside('ir', at.ir.y + 10),
    beside('a', at.a.y + 28, at.a.y + 20),
    beside('b', at.b.y + 28, at.b.y + 20),
    inBox('regs', at.regs.y + (routed ? 52 : 27), { plate: true }),
    { id: 'alu', name: name('alu'), fade: parts,
      at: (s) => routed ? column(s, at.alu, at.alu.y + 18, 'alu', 11 / s) : ({ x: at.alu.x + at.alu.w + 3 + 5 * smooth(0.5, 0.9, s), y: at.alu.y + 14, w: (stripEnd + 4 - at.alu.x - at.alu.w) * s }) },
    // In the bands of these boxes that hold no gates.
    inBox('control', at.control.y + 80, { more: [value('control')], ...toCorner('control', 220, 86) }),
    // From afar the operands' names need the place in the box: there it stands over it, under the video port.
    inBox('memio', at.memio.y + 304, { more: [value('memio')], ...toCorner('memio', -36, 68) }),
    inBox('videoPort', at.videoPort.y + 60, toCorner('videoPort', 180, 50)),
    beside('writeback', at.writeback.y + 20),
    beside('npc', at.npc.y + 28),
    // The counter fills its row to the end: its name stands to the left, close to it at every zoom.
    { id: 'cyc', name: name('cyc'), fade: parts, more: [value('cyc')], holds: HOLDS.cyc,
      at: (s) => { if (routed) return column(s, at.cyc, at.cyc.y + at.cyc.h / 2, 'cyc', cellsOf('cyc')); const x = Math.max(640, at.cyc.x - 8 - 205 / s); return { x, y: at.cyc.y + 34, w: (at.cyc.x - 8 - x) * s }; } },
    ...['adder', 'alu.flags', 'shifter', 'logic', 'compare'].map((id) => ({
      id, name: name(id), fade: near(0.85), more: [value(id)], holds: id === 'adder' ? '00000000' : '',
      at: (s) => routed ? column(s, at.alu, at[id].y + at[id].h / 2) : ({ x: at.alu.x + at.alu.w + GUTTER, y: at[id].y + at[id].h / 2 + (id === 'adder' ? 8 : 0), w: (stripEnd - at.alu.x - at.alu.w - GUTTER) * s }),
    })),
    // The keyboard's one quiet line of honesty, under the space bar.
    { id: 'encoder', name: () => t('tour.notGates.keyboard'), only: STYLES.plain, fade: (s) => smooth(0.6, 0.7, s * keyboard.head),
      at: (s) => ({ x: at.kbd.x + 14 * keyboard.k, y: keyboard.footY, w: (at.kbd.w - 20 * keyboard.k) * s, h: 28 * keyboard.head * s }) },
  ], routed);

  const rows = createRows({ netlist, t });
  const transistors = createTransistors({ netlist, t });
  const signals = createSignals({ netlist, boxes: routed ? [at.control, at.videoPort, at.memio] : [], t });

  // Inside a part whose own name is out of sight, its name waits at the top left of the free view.
  const nest = ['vram', 'processor', 'control', 'regs', 'memio', 'videoPort', 'npc', 'pc', 'a', 'b', 'ir', 'writeback', 'cyc', 'alu', 'adder', 'alu.flags', 'shifter', 'logic', 'compare'];
  const pinned = { id: '', a: 0, off: false, box: null };
  function pinnedName(viewport, shown) {
    const f = viewport.free || { x: 0, y: 0, w: view.w, h: view.h };
    const cx = view.left + (f.x + f.w / 2) / view.s, cy = view.top + (f.y + f.h / 2) / view.s;
    let id = '';
    for (const k of nest) if (inside(at[k], cx, cy)) id = k;
    const b = at[id];
    const small = b && b.w * view.s < f.w && b.h * view.s < f.h;
    const named = b && view.s < 5 && view.X(b.x) >= f.x - 4 && view.Y(b.y) >= f.y - 4;
    if (pinned.off || small || named || shown[id] || view.s < 0.3) id = ''; // its own name is in view, or this is the machine from afar
    const { step } = view;
    if (view.still) { pinned.id = id; pinned.a = 1; } else if (pinned.id !== id) {
      pinned.a = Math.max(0, pinned.a - step);
      if (pinned.a === 0) pinned.id = id;
    } else pinned.a = Math.min(1, pinned.a + step);
    pinned.box = null;
    if (!pinned.id || pinned.a <= 0) return { r: 0, b: 0 };
    const { ctx } = view, text = t('block.' + pinned.id).toUpperCase();
    const x = f.x + space[3], y = f.y + space[3] + space[1], w = view.width(text, STYLES.label);
    ctx.globalAlpha = 0.88 * pinned.a;
    ctx.fillStyle = color.ground;
    pinned.box = { x: x - space[1], y: y - 11, w: w + space[3], h: 22, a: pinned.a };
    ctx.fillRect(pinned.box.x, pinned.box.y, pinned.box.w, pinned.box.h);
    view.text(text, x, y, STYLES.label, color.text, pinned.a);
    return { r: x + w + space[3], b: y + 13 };
  }

  // The selected box. Its frame lies under the names, each of which has a quiet ground: no word is cut through.
  let chosen = null, chosenA = 0;
  function drawChosen() {
    if (!chosen) return;
    const { ctx, s } = view, b = chosen.bbox;
    chosenA = Math.min(1, chosenA + view.step);
    const left = chosen.id === 'regs' ? Math.min(b.x, rows.leftOf('regs') ?? b.x) : b.x; // the registers' names belong to them
    const w = Math.max(space[2], (b.x + b.w - left) * s + 2 * space[0]), h = Math.max(space[2], b.h * s + 2 * space[0]);
    const x = view.X((left + b.x + b.w) / 2) - w / 2, y = view.Y(b.y + b.h / 2) - h / 2;
    // A frame stands around something that is drawn. A cell that has opened into its gates is not, and among wires the edge of a
    // box larger than the window would be read as a wire.
    const stands = chosen.opens ? 1 - ramp(CELL_OPENS[0], CELL_OPENS[1], s) : 1 - smooth(4, 7, s) * smooth(0.9, 1, Math.max(w / view.w, h / view.h));
    if (stands <= 0) return;
    ctx.globalAlpha = chosenA * stands;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, T.radius[0]);
    ctx.strokeStyle = color.ground;
    ctx.lineWidth = T.stroke.bold * 2;
    ctx.stroke();
    ctx.strokeStyle = color.select;
    ctx.lineWidth = T.stroke.bold;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  let stops = {};
  return {
    /** The shell's selection, or null; true when the board draws its frame. */
    select(pick) { chosen = pick && pick.ring !== false && pick.kind !== 'net' ? pick : null; chosenA = 0; },
    get easing() { return !!chosen && chosenA < 1; },
    places,
    glow: buses.glow, // how bright a ribbon is, for the tests
    keyAt: keyboard.keyAt,
    signs: [keyboard.sees, rom.sees, ram.sees], // what is drawn without gates: see sight.js
    nameOnly: rows.nameOnly,
    pinName(on) { pinned.off = !on; },
    get pinnedBox() { return pinned.box; },
    partsInView,

    draw(ctx, cam, viewport, detail, frame, levels) {
      view.begin(ctx, cam, viewport, frame);
      ctx.save();
      view.world();
      field.draw(view, levels);
      buses.draw(view, stops);
      rom.draw(view, at.rom.y + Math.max(rom.header, 15 * labels.lines('rom') * view.px));
      ram.draw(view, at.ram.y + Math.max(ram.header, 15 * labels.lines('ram') * view.px));
      keyboard.draw(view);
      ctx.restore();
    },

    labels(ctx, cam, viewport, detail, frame, levels, dims) {
      view.begin(ctx, cam, viewport, frame);
      view.dims = dims;
      ctx.save();
      readValues(view.dt, levels);
      view.screen();
      if (levels.look) bits.draw(view, levels.look, 1 - ramp(4.2, 5.8, view.s));
      drawChosen();
      const ends = labels.draw(view);
      if (!routed) stops = { fetch: ends.ir && ends.ir + 10 * view.px, load: ends.writeback && ends.writeback + 10 * view.px };
      const taken = pinnedName(viewport, ends.shown || {});
      signals.draw(view, taken.b);
      rows.draw(view, taken);
      ctx.restore();
    },

    pick(x, y, s) {
      // A name stands for the thing it names, wherever it is written.
      const id = labels.nameAt(x, y, s);
      if (at[id]) return { kind: 'block', id, named: true, get label() { return t('block.' + id); }, bbox: { ...at[id] } };
      for (const [id, part] of [['kbd', keyboard], ['rom', rom], ['ram', ram]]) {
        if (inside(at[id], x, y)) return part.pick(x, y, s);
      }
      return transistors.pick(x, y, s);
    },
  };
}
