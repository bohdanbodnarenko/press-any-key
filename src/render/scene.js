import { T } from '../ui/tokens.js';
import { createLegend } from './legend.js';
import { createRings } from './gate-rings.js';
import { GATE_DEFS } from '../gates.js';
import { CELL_OPENS, Detail, ramp, strokeWidth } from './lod.js';
import { gatePins } from './gate-pins.js';
import { isWide } from './symbols.js';
import { createGateLayer } from './gate-layer.js';
import { INVERTED } from './board-rows.js';
import { buildSlices } from './gate-slices.js';
import { createSight } from './sight.js';
import { createWireLayer } from './wire-layer.js';
import { makeTransistorCache } from './transistor-cache.js';
import { Buckets, createLevels, edge, follow, inksOf, LOOKS, mean, rest, valueOf } from './wire-levels.js';

const gateSize = 4;
const dimmedOpacity = 0.25; // of what lies outside the focus
const cellGap = 0.5; // world units free around a cell: less than a gate's own lead, so no gate is cut
const storedFrom = [0.8, 1.6]; // the scales between which a stored 1 comes up from its quieter light to the full one
const cellTint = 0.07; // what a lit cell leaves behind its gates
// A cell this small on screen (CSS px, shorter side) is all light; from here to there its light draws in
// to a lamp with a margin of a share of the cell, and never less than so many px.
const lampFrom = [14, 20];
const cellsFrom = 13; // from here they are drawn over the picture that shows them until then; earlier would be paint nobody sees
const lampMargin = 0.18;
const lampLeast = 3;
const pickRadius = 6; // CSS px around a wire that count as the wire
const sliceMs = 5; // work on the wire geometry per frame while nobody is looking at wires
const sliceMsWaiting = 12; // and when somebody is
const contains = (box, x, y) => x >= box.x && y >= box.y && x < box.x + box.w && y < box.y + box.h;

function blockTree(node, translate, depth = 0) {
  const source = node.bbox ?? node;
  return {
    id: node.id,
    // Looked up at every reading, so that the names follow the page's language.
    get label() {
      const translated = translate?.(node.labelKey ?? node.id);
      return translated && translated !== node.labelKey && translated !== node.id ?
        translated : (node.label ?? node.labelKey ?? node.id);
    },
    get title() { return this.label.toUpperCase(); },
    x: source.x, y: source.y, w: source.w, h: source.h, depth,
    children: (node.children ?? []).map((child) => blockTree(child, translate, depth + 1)),
  };
}

function packColor(hex) {
  const n = Number.parseInt(hex.slice(1), 16);
  return ((n >> 16) & 255) | (n & 0xff00) | ((n & 255) << 16) | 0xff000000;
}

function makeRaster(spec) {
  return {
    ...spec, w: spec.cols * spec.cw, h: spec.rows * spec.ch,
    surface: null, image: null, context: null, pixels: null,
    drawn: false, styleSet: new Uint8Array(spec.rows * spec.cols),
  };
}

function initRaster(raster, ctx) {
  const document = ctx.canvas.ownerDocument;
  const surface = document ? document.createElement('canvas') : new OffscreenCanvas(raster.cols, raster.rows);
  surface.width = raster.cols;
  surface.height = raster.rows;
  const context = surface.getContext('2d');
  raster.surface = surface;
  raster.context = context;
  raster.image = context.createImageData(raster.cols, raster.rows);
  // Store complete RGBA pixels through a typed view.
  raster.pixels = new Uint32Array(raster.image.data.buffer);
}

/** Which gates belong to a storage cell or a bit of a row: at cell scale that cell stands for them.
 *  cellNet is the wire that lights it. */
function gatesInCells({ nGates, gX, gY }, arrays, slices) {
  const inCell = new Uint8Array(nGates);
  const cellNet = new Int32Array(nGates);
  // The slices by the tiles they touch, so that a gate asks only those near it.
  const TILE = 32;
  const near = new Map();
  const key = (tx, ty) => ty * 4096 + tx;
  for (let k = 0; k < slices.net.length; k++) {
    for (let ty = Math.floor(slices.y[k] / TILE); ty * TILE <= slices.y[k] + slices.h[k]; ty++) {
      for (let tx = Math.floor(slices.x[k] / TILE); tx * TILE <= slices.x[k] + slices.w[k]; tx++) {
        const at = key(tx, ty);
        if (near.has(at)) near.get(at).push(k); else near.set(at, [k]);
      }
    }
  }
  const box = { x: 0, y: 0, w: 0, h: 0 };
  for (let i = 0; i < nGates; i++) {
    const x = gX[i] + 2, y = gY[i] + 2;
    for (const a of arrays) {
      if (!contains(a, x, y)) continue;
      inCell[i] = 1;
      cellNet[i] = a.qNet[Math.floor((y - a.y) / a.ch) * a.cols + Math.floor((x - a.x) / a.cw)];
      break;
    }
    const list = near.get(key(Math.floor(x / TILE), Math.floor(y / TILE)));
    if (list) for (const k of list) {
      box.x = slices.x[k]; box.y = slices.y[k]; box.w = slices.w[k]; box.h = slices.h[k];
      if (contains(box, x, y)) { inCell[i] = 1; cellNet[i] = slices.net[k]; }
    }
  }
  return { inCell, cellNet };
}

export function createScene({ netlist, getVal, T: tokens = T, t, drawTransistorLevel, accent = null, board = null, transport = null, lit = null, sim = null }) {
  const { nGates, nNets, gX, gY, gRot, gType, gOut, gIn, gInStart } = netlist;
  const tree = blockTree(netlist.blocks, t);
  const bounds = { x: tree.x, y: tree.y, w: tree.w, h: tree.h };
  const flatten = (b) => [b, ...b.children.flatMap(flatten)];
  const blocks = flatten(tree);
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const arrays = [...(netlist.arrays ?? []), ...(netlist.slices ?? [])].filter((array) => !array.parentArray);
  // Some producers provide overlapping row aliases without explicit parentArray.
  const visibleArrays = arrays.filter((item) => !arrays.some((parent) => {
    if (item === parent || parent.rows * parent.cols <= item.rows * item.cols) return false;
    const col = (item.x - parent.x) / parent.cw;
    const row = (item.y - parent.y) / parent.ch;
    if (item.cw !== parent.cw || item.ch !== parent.ch || !Number.isInteger(row) || !Number.isInteger(col) ||
      row < 0 || col < 0 || row + item.rows > parent.rows || col + item.cols > parent.cols) return false;
    for (let i = 0; i < item.rows; i++) {
      for (let j = 0; j < item.cols; j++) {
        if (item.qNet[i * item.cols + j] !== parent.qNet[(row + i) * parent.cols + col + j]) return false;
      }
    }
    return true;
  })).map(makeRaster);
  const detail = new Detail();
  // `accent` is the runtime's live mask of wires that carry the followed keystroke.
  const accents = accent ?? new Uint8Array(nNets);
  const color = tokens.color;
  const levels = createLevels(nNets, accents, netlist.arrays.find((a) => a.id === 'vram')?.qNet);
  const palette = (light) => { const css = inksOf([color.ink1, light, color.accentDim, color.accent]); return { css, pixels: Uint32Array.from(css, packColor) }; };
  // The screen is the brightest thing on the board: from afar what the processor and the working memory hold stands
  // a step behind it, amber excepted. Closer in, where single cells are the subject, all are equally bright.
  const full = palette(color.light), STEPS = 24, stored = [];
  stored[STEPS] = full;
  const storedAt = (scale) => {
    const i = Math.round(STEPS * ramp(storedFrom[0], storedFrom[1], scale));
    return stored[i] ??= palette(mean([color.lightFar, color.light], [1 - i / STEPS, i / STEPS]));
  };
  const dim = palette(mean([color.ink1, color.lightFar], [0.35, 0.65])); // for rows that are 1 while nothing happens; still 3:1 on the dark cell
  const inksFor = (array, scale) => (array && (array.id === 'vram' || array.id === 'rom') ? full : storedAt(scale));
  const slices = buildSlices(netlist, visibleArrays);
  const nSlices = slices.net.length;
  // The rows that carry the opposite of their bits are all 1 while the shifter has nothing to do. Their 1 has a
  // dimmer light of its own at every scale, or idle rows would outshine what the instruction uses.
  const opposite = new Set(INVERTED.flatMap((id) => Array.from(netlist.pins?.[id] ?? [])));
  const inverted = Uint8Array.from(slices.net, (net) => (opposite.has(net) ? 1 : 0));
  const { inCell, cellNet } = gatesInCells(netlist, visibleArrays, slices);
  const pins = gatePins(netlist);
  const paintLegend = createLegend(tokens);
  const rings = createRings({ netlist, tokens, transport, sim, path: (x, y) => path(x, y) });
  const gates = createGateLayer({ netlist, tokens, levels, inCell, cellNet });
  const wires = createWireLayer({ netlist, pins, tokens, accents, levels });
  const wireLabel = (net) => {
    const gate = netlist.driver ? netlist.driver[net] : -1;
    const name = netlist.netName(net);
    // Wires without a name of their own are called after the gate that drives them.
    if (gate < 0 || !name.includes('@(')) return name;
    const said = t?.('wire.from') ?? '';
    return (said.includes('{gate}') ? said : '{gate}, {block}')
      .replace('{gate}', GATE_DEFS[gType[gate]].name).replace('{block}', blockLabel(gate));
  };
  function blockLabel(gate) {
    const chain = path(gX[gate] + 2, gY[gate] + 2);
    return chain[chain.length - 1].label;
  }
  // Rows of storage that have one name each (x1, x2, ...) get it written beside them.
  const rowNames = visibleArrays.map((a) => {
    const stem = (i) => netlist.netName(a.qNet[i]).replace(/\[\d+\]$/, '');
    if (a.rows < 2 || stem(0) !== stem(a.cols - 1)) return null;
    return Array.from({ length: a.rows }, (_, r) => stem(r * a.cols).toUpperCase());
  });
  let drawCMOS;
  const labelFont = tokens.type.size[0] + 'px ' + tokens.type.mono;
  const labelTrack = tokens.type.track + 'em';
  let focus = null;
  let focusAlpha = 0;
  let focusShown = null;
  const view = { left: 0, right: 0, top: 0, bottom: 0 };
  let left;
  let right;
  let top;
  let bottom;

  function inView(x, y, w, h) {
    return x <= right && y <= bottom && x + w >= left && y + h >= top;
  }
  function activeAt(x, y) {
    if (!focus) return true;
    for (const b of focus) if (contains(b, x, y)) return true;
    return false;
  }
  /** Does the machine play so fast that a wire can change more often than anybody could see it change?
   *  Single gate delays and single phases can be watched one by one: they only get a soft edge. */
  function isBlending() {
    if (!transport?.playing) return false;
    const { unit } = transport.speeds[transport.speedIndex];
    return unit === 'cycle' || unit === 'fast';
  }
  const cells = new Buckets(LOOKS); // the cells in view, as places in `spots`
  const spots = [];

  function setFocus(ids) {
    focus = ids == null ? null : Array.from(ids, (id) => byId.get(id)).filter(Boolean);
    if (focus?.length === 0) focus = null;
    for (const b of blocks) {
      b.muted = !activeAt(b.x + b.w / 2, b.y + b.h / 2);
      if (b.muted && focus?.some((target) => contains(b, target.x + target.w / 2, target.y + target.h / 2))) {
        b.muted = false;
      }
    }
  }

  function paintBlocks(ctx, machine, layer, cell) {
    ctx.globalAlpha = 1;
    ctx.strokeStyle = color.ink1;
    ctx.strokeRect(bounds.x, bounds.y, bounds.w, bounds.h);
    for (let i = 1; i < blocks.length; i++) {
      const box = blocks[i];
      if (!inView(box.x, box.y, box.w, box.h)) continue;
      const alpha = box.depth === 1 ? Math.max(machine, layer * 0.6, box.children.length ? 0.3 : cell) :
        Math.max(layer, cell * 0.8);
      if (alpha <= 0) continue;
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = color.frame;
      ctx.strokeRect(box.x, box.y, box.w, box.h);
    }
  }

  function paintBitmap(ctx, array, weight, inks) {
    if (weight <= 0) return;
    if (!array.surface) initRaster(array, ctx);
    if (array.inks !== inks) { array.inks = inks; array.drawn = false; }
    let dirty = !array.drawn;
    for (let i = 0; i < array.qNet.length; i++) {
      const style = levels.look[array.qNet[i]];
      if (array.drawn && style === array.styleSet[i]) continue;
      array.pixels[i] = inks.pixels[style];
      array.styleSet[i] = style;
      dirty = true;
    }
    if (dirty) {
      array.context.putImageData(array.image, 0, 0);
      array.drawn = true;
    }
    ctx.globalAlpha = weight;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(array.surface, array.x, array.y, array.w, array.h);
  }

  /** Every cell in view of one array, or of the bit rows when `array` is null (the inverted ones or the others), as one path per state. */
  function eachCell(array, visit, opposed = 0) {
    if (!array) {
      for (let k = 0; k < nSlices; k++) {
        if (inverted[k] === opposed && inView(slices.x[k], slices.y[k], slices.w[k], slices.h[k])) {
          visit(slices.net[k], slices.x[k], slices.y[k], slices.w[k], slices.h[k]);
        }
      }
      return;
    }
    const { x, y, cw, ch, rows, cols, qNet } = array;
    const colFrom = Math.max(0, Math.floor((left - x) / cw));
    const colTo = Math.min(cols, Math.ceil((right - x) / cw));
    const rowFrom = Math.max(0, Math.floor((top - y) / ch));
    const rowTo = Math.min(rows, Math.ceil((bottom - y) / ch));
    for (let r = rowFrom; r < rowTo; r++) {
      for (let c = colFrom; c < colTo; c++) visit(qNet[r * cols + c], x + c * cw, y + r * ch, cw, ch);
    }
  }

  /** How far the light of a cell of this size stands in from the cell's edge, in world units. */
  function lampInset(w, h, scale) {
    const small = Math.min(w, h);
    const gap = Math.min(cellGap, small / 9);
    const socket = ramp(lampFrom[0], lampFrom[1], small * scale);
    return socket ? gap + socket * (Math.max(lampLeast / scale, small * lampMargin) - gap) : gap;
  }

  /** A lamp in a socket: the dark cell with its edge, and the light standing in it. Small cells are all light. */
  function paintCells(ctx, array, weight, light, tint, scale, inks, opposed) {
    if (weight <= 0 && tint <= 0) return;
    cells.clear();
    spots.length = 0;
    eachCell(array, (net, x, y, w, h) => {
      cells.add(spots.length, levels.look[net]);
      spots.push(x, y, w, h);
    }, opposed);
    if (!cells.n) return;
    const { starts, order } = cells.sort();
    if (weight > 0) {
      ctx.beginPath();
      for (let i = 0; i < cells.n; i++) {
        const at = order[i], x = spots[at], y = spots[at + 1], w = spots[at + 2], h = spots[at + 3];
        if (i >= starts[1] && Math.min(w, h) * scale <= lampFrom[0]) continue; // the light covers it
        const inset = Math.min(cellGap, Math.min(w, h) / 9);
        ctx.rect(x + inset, y + inset, w - 2 * inset, h - 2 * inset);
      }
      ctx.globalAlpha = weight;
      ctx.fillStyle = inks.css[0];
      ctx.fill();
      ctx.globalAlpha = weight * ramp(1, 1.5, scale * (array ? Math.max(1, Math.min(array.cw, array.ch) / 18) : 1));
      ctx.strokeStyle = color.frame;
      ctx.lineWidth = strokeWidth(scale, 'hair');
      ctx.stroke();
    }
    for (let look = 1; look < LOOKS; look++) {
      if (starts[look] === starts[look + 1]) continue;
      // First the lamp, then, once it has gone, the tint that a 1 leaves over its whole cell.
      for (const lamp of [true, false]) {
        const alpha = lamp ? weight * light : tint * valueOf(look);
        if (alpha <= 0) continue;
        ctx.globalAlpha = alpha;
        ctx.fillStyle = inks.css[look];
        for (let i = starts[look]; i < starts[look + 1]; i++) {
          const at = order[i], x = spots[at], y = spots[at + 1], w = spots[at + 2], h = spots[at + 3];
          const inset = lamp ? lampInset(w, h, scale) : cellGap;
          ctx.fillRect(x + inset, y + inset, w - 2 * inset, h - 2 * inset);
        }
      }
    }
  }

  function startGate(ctx, id) {
    ctx.save();
    ctx.translate(gX[id], gY[id]);
    if (gRot[id]) {
      ctx.translate(2, 2);
      ctx.rotate(gRot[id] * Math.PI / 2);
      ctx.translate(-2, -2);
    }
  }

  /** Make everything that is made once. Without a time limit it finishes; draw() calls it in slices. */
  function prepare(ctx, ms = Infinity) {
    if (!wires.prepare(ms)) return false;
    if (ctx) gates.prepare(ctx.canvas.ownerDocument);
    if (!drawCMOS && drawTransistorLevel) {
      drawCMOS = makeTransistorCache(GATE_DEFS, drawTransistorLevel);
      return ms === Infinity;
    }
    if (ctx) for (const array of visibleArrays) if (!array.surface) initRaster(array, ctx);
    return true;
  }

  function paintTransistors(ctx, val, weight, scale, now, share, calm, reduced) {
    if (weight <= 0 || !drawTransistorLevel) return;
    drawCMOS ??= makeTransistorCache(GATE_DEFS, drawTransistorLevel);
    // The body is a tint, not an outline: real wires run along its edges and must not be mistaken.
    ctx.globalAlpha = weight * 0.45;
    ctx.fillStyle = color.panelSolid;
    ctx.beginPath();
    const inset = tokens.space[0] / scale;
    for (let i = 0; i < gates.count; i++) {
      ctx.rect(gX[gates.visible[i]] + inset, gY[gates.visible[i]] + inset, gateSize - 2 * inset, gateSize - 2 * inset);
    }
    ctx.fill();
    for (let i = 0; i < gates.count; i++) {
      const id = gates.visible[i];
      const offset = gInStart[id];
      let bits = 0;
      let keys = 0; // inputs whose wire carries the followed keystroke
      for (let j = offset; j < gInStart[id + 1]; j++) {
        bits |= val[gIn[j]] << (j - offset);
        if (accents[gIn[j]]) keys |= 1 << (j - offset);
      }
      startGate(ctx, id);
      ctx.globalAlpha = weight;
      drawCMOS(ctx, gType[id], bits, val[gOut[id]] & 1, scale,
        { wide: isWide(netlist, id), keys, outKey: accents[gOut[id]] ? 1 : 0, id, now, rotation: gRot[id], share, calm, reduced, digits: !levels.blending });
      ctx.restore();
    }
  }

  // What the page is dimming: `lit` gives the boxes that stay lit, and they come and go at the page's own pace.
  let dims = [];
  let calm = false; // the reader asked for less motion: levels then change without a fade
  const fadeStep = (dt) => (calm ? 1 : (dt * 1000) / tokens.motion.base);
  function dimmed(dt) {
    let boxes = lit?.() || null;
    if (boxes && !Array.isArray(boxes)) boxes = [boxes];
    if (boxes && (!boxes.length || typeof boxes[0] === 'string')) boxes = null;
    const sign = boxes ? boxes.map((b) => [b.x, b.y, b.w, b.h].join()).join('|') : '';
    if (sign && !dims.some((d) => d.sign === sign)) dims.push({ boxes, sign, a: 0 });
    const step = fadeStep(dt);
    for (const d of dims) d.a = Math.max(0, Math.min(1, d.a + (d.sign === sign ? step : -step)));
    dims = dims.filter((d) => d.a > 0 || d.sign === sign);
    return dims;
  }

  /** Everything outside the focused blocks steps back under one veil: no geometry is touched. */
  function paintFocus(ctx, dt) {
    const step = fadeStep(dt);
    focusAlpha = Math.max(0, Math.min(1, focusAlpha + (focus ? step : -step)));
    if (focus) focusShown = focus;
    if (focusAlpha <= 0 || !focusShown) return;
    ctx.beginPath();
    ctx.rect(left, top, right - left, bottom - top);
    for (const b of focusShown) ctx.rect(b.x, b.y, b.w, b.h);
    ctx.globalAlpha = focusAlpha * (1 - dimmedOpacity);
    ctx.fillStyle = color.ground;
    ctx.fill('evenodd');
  }

  function text(ctx) {
    ctx.font = labelFont;
    ctx.letterSpacing = labelTrack;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
  }

  /** Bit numbers over the columns once there is room; the rows' names too when no board writes them. */
  function paintRowNames(ctx, project, scale, weight) {
    if (weight <= 0) return;
    const size = tokens.type.size[0];
    for (let a = 0; a < visibleArrays.length; a++) {
      const array = visibleArrays[a];
      const names = rowNames[a];
      if (!names || !inView(array.x - 40, array.y - 40, array.w + 40, array.h + 40)) continue;
      const rows = board ? 0 : weight * ramp(size, size * 1.6, array.ch * scale);
      const cols = weight * ramp(size * 2.4, size * 3.2, array.cw * scale);
      ctx.globalAlpha = rows;
      for (let r = 0; rows > 0 && r < array.rows; r++) {
        const p = project(array.x, array.y + (r + 0.5) * array.ch);
        if (p.y > 0) plate(ctx, names[r], p.x - tokens.space[1] - textWidth(names[r]), p.y - size / 2, 0.9);
      }
      ctx.globalAlpha = cols;
      for (let c = 0; cols > 0 && c < array.cols; c++) {
        const p = project(array.x + (c + 0.5) * array.cw, array.y);
        const bit = /\[(\d+)\]$/.exec(netlist.netName(array.qNet[c]))?.[1] ?? '';
        plate(ctx, bit, p.x - textWidth(bit) / 2, p.y - size - tokens.space[0], 0.9);
      }
    }
  }

  function paintLabels(ctx, cam, viewport, opacity) {
    if (!opacity[0] && !opacity[1] && !opacity[2]) return;
    const { w, h } = viewport;
    const scale = cam.s;
    const size = tokens.type.size[0];
    text(ctx);
    for (let i = 1; i < blocks.length; i++) {
      const b = blocks[i];
      const alpha = b.depth === 1 ? opacity[0] : Math.max(opacity[1], opacity[2]);
      if (alpha <= 0) continue;
      const x = (b.x - cam.x) * scale + w / 2 + tokens.space[1];
      const edge = (b.y - cam.y) * scale + h / 2;
      // A leaf wears its name on its upper border; a block with parts wears it above, clear of theirs.
      const y = b.depth === 1 && edge < size + tokens.space[0] ? edge + tokens.space[0] :
        b.children.length || b.depth === 1 ? edge - size - tokens.space[0] : edge - size / 2;
      if (x < 0 || y < 0 || x >= w || y >= h || b.w * scale < textWidth(b.title) + tokens.space[2]) continue;
      ctx.globalAlpha = alpha * (b.muted ? dimmedOpacity : 1);
      plate(ctx, b.title, x, y, b.depth === 1 ? 0 : 0.9);
    }
  }

  const textWidth = (words) => words.length * tokens.type.size[0] * (0.602 + tokens.type.track);
  /** Words on a patch of ground, so that no line runs through them. Left and top aligned. */
  function plate(ctx, words, x, y, ground, ink = color.text2) {
    const size = tokens.type.size[0];
    const pad = tokens.space[0];
    const alpha = ctx.globalAlpha;
    if (ground > 0) {
      ctx.globalAlpha = alpha * ground;
      ctx.fillStyle = color.ground;
      ctx.fillRect(x - pad, y - 1, textWidth(words) + 2 * pad, size + 2);
      ctx.globalAlpha = alpha;
    }
    ctx.fillStyle = ink;
    ctx.fillText(words, x, y);
  }

  let made = false; // has prepare() finished?
  let ofCell = false; // the selection is a cell that opens into gates
  function draw(ctx, cam, viewport, frame) {
    const { w, h, dpr } = viewport;
    const scale = cam.s;
    const now = frame?.now ?? performance.now();
    left = view.left = cam.x - w / (2 * scale);
    right = view.right = cam.x + w / (2 * scale);
    top = view.top = cam.y - h / (2 * scale);
    bottom = view.bottom = cam.y + h / (2 * scale);
    const val = getVal();
    const dt = frame?.dt ?? 0.016;
    calm = !!frame?.reduced;
    levels.update(val, dt, isBlending(), !!transport?.playing);
    detail.update(scale);
    const alpha = detail.alpha;
    const deep = alpha[4];
    // A cell opens into its gates: their bodies are cut out of it, dark, before its light goes. So the
    // change never passes through grey on grey. Gates without a cell have nothing to wait for.
    const closed = 1 - ramp(34, 46, scale); // a symbol goes before its transistors have come: it must not lie over them like a wire
    // Long before that they can be made out inside it, faint: a cell as large as a hand is never an empty slab.
    const symbol = (0.45 * ramp(2.2, 3.2, scale) + 0.55 * ramp(4.2, 5.6, scale)) * closed;
    const symbolFree = ramp(3.4, 5.4, scale) * closed;
    const leaving = 1 - ramp(CELL_OPENS[0], CELL_OPENS[1], scale); // and as it clears, the wires between them show from below
    const light = 1 - ramp(4.2, 5.8, scale); // the lamp goes out before its socket, so it never cuts a gate
    made = prepare(ctx, symbolFree + deep > 0 ? sliceMsWaiting : sliceMs);
    ctx.save();
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, -left * scale * dpr, -top * scale * dpr);
    ctx.lineWidth = strokeWidth(scale, 'hair');
    paintBlocks(ctx, alpha[0], alpha[1], alpha[2]);
    if (board) board.draw(ctx, cam, viewport, detail, frame, levels);
    // Wires lie under the cells: they come out from below as the cells turn into gates.
    wires.draw(ctx, view, val, scale, now, calm);
    const tint = cellTint * (1 - light);
    for (const array of visibleArrays) {
      if (!inView(array.x, array.y, array.w, array.h)) continue;
      // From afar an array is a picture, one pixel per bit. Cells take over as soon as they are large enough
      // to be lamps; they stand in full before the picture goes, so a lit bit stays lit on the way.
      const size = Math.min(array.cw, array.ch) * scale, inks = inksFor(array, scale);
      paintBitmap(ctx, array, 1 - ramp(lampFrom[0], lampFrom[1], size), inks);
      paintCells(ctx, array, ramp(cellsFrom, lampFrom[0], size) * leaving, light, tint, scale, inks);
    }
    paintCells(ctx, null, ramp(0.5, 0.75, scale) * leaving, light, tint, scale, storedAt(scale));
    paintCells(ctx, null, ramp(0.5, 0.75, scale) * leaving, light, tint, scale, dim, 1);
    // Gates outside the storage arrays are lamps too: they come up while the blocks open.
    const lamps = ramp(0.55, 1.2, scale) * (1 - ramp(4.2, 6.5, scale));
    if (lamps + symbolFree + deep > 0) gates.look(view);
    gates.lamps(ctx, lamps, scale);
    gates.symbols(ctx, 0, symbolFree, scale, false, dpr);
    gates.symbols(ctx, 1, symbol, scale, light > 0, dpr);
    paintTransistors(ctx, val, deep, scale, now, levels.blending ? follow(dt) : transport?.playing ? edge(dt) : 0, levels.blending ? follow(dt) : rest(dt), calm);
    paintFocus(ctx, dt);
    wires.drawSelected(ctx, view, scale, ofCell ? 1 - leaving : 1);
    rings.draw(ctx, view, scale);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (board) board.labels(ctx, cam, viewport, detail, frame, levels, dimmed(dt));
    else paintLabels(ctx, cam, viewport, detail.labels);
    const project = (x, y) => ({ x: (x - left) * scale, y: (y - top) * scale });
    text(ctx);
    if (symbol > 0) gates.names(ctx, project, scale, symbol * 0.9 * (1 - ramp(34, 39, scale)));
    if (drawTransistorLevel && gates.count) paintLegend(ctx, viewport, deep);
    if (!board) paintRowNames(ctx, project, scale, ramp(1.2, 2, scale) * (1 - deep));
    ctx.restore();
  }

  /**
   * The blocks around a point, outermost first. With a scale at which the parts of the processor are read
   * one at a time, a point in a gap between blocks belongs to the nearest one that is in view: somebody
   * who looks at the adder in the lower half of the window is told "Adder", not only "Processor".
   */
  function path(x, y, scale = Infinity) {
    const near = scale >= tokens.lod.cells && scale < Infinity && right > left ? Math.min(right - left, bottom - top) / 2 : 0;
    const result = [];
    let node = tree;
    while (node) {
      const block = node;
      result.push({ id: node.id, get label() { return block.label; }, bbox: { x: node.x, y: node.y, w: node.w, h: node.h } });
      let next = node.children.find((b) => contains(b, x, y));
      if (!next && near > 0) {
        let least = near;
        for (const b of node.children) {
          const distance = Math.hypot(Math.max(b.x - x, 0, x - b.x - b.w), Math.max(b.y - y, 0, y - b.y - b.h));
          if (distance < least) { least = distance; next = b; }
        }
      }
      node = next;
    }
    return result;
  }

  /** What is at a point. Labels are read live: the shell keeps a pick across a change of language. */
  function pick(x, y, s) {
    if (!contains(bounds, x, y)) return null;
    const own = board && board.pick(x, y, s);
    if (own) return own;
    const limits = tokens.lod;
    if (s >= limits.gates * (1 - limits.fade)) {
      const wire = wires.pick(x, y, s, pickRadius);
      if (wire) return { kind: 'net', id: wire.net, get label() { return wireLabel(wire.net); }, bbox: wire.bbox };
      const id = gates.pick(x, y);
      if (id >= 0) {
        return { kind: 'gate', id, get label() { return GATE_DEFS[gType[id]].name + ' \u00b7 ' + blockLabel(id); },
          bbox: { x: gX[id], y: gY[id], w: gateSize, h: gateSize } };
      }
    }
    if (s >= limits.cells * (1 - limits.fade)) {
      for (const array of visibleArrays) {
        if (!contains(array, x, y)) continue;
        const col = Math.floor((x - array.x) / array.cw);
        const row = Math.floor((y - array.y) / array.ch);
        const index = row * array.cols + col;
        const net = array.qNet[index];
        return { kind: 'cell', opens: true, id: array.id + '[' + index + ']', net, label: netlist.netName(net),
          bbox: { x: array.x + col * array.cw, y: array.y + row * array.ch, w: array.cw, h: array.ch } };
      }
    }
    // Once such a cell has opened it is bare ground here, and its wire may lie far outside the window: the part is named instead.
    if (s >= 1 && s < CELL_OPENS[1]) {
      for (let k = 0; k < nSlices; k++) {
        const bbox = { x: slices.x[k], y: slices.y[k], w: slices.w[k], h: slices.h[k] };
        if (!contains(bbox, x, y)) continue;
        const net = slices.net[k];
        return { kind: 'cell', opens: true, id: 'bit' + net, net, label: netlist.netName(net), bbox };
      }
    }
    const chain = path(x, y);
    const i = s < limits.blocks ? Math.min(1, chain.length - 1) : chain.length - 1;
    return Object.assign(chain[i], { kind: 'block' });
  }

  return {
    bounds, home: bounds, live: true, draw, pick, path, places: board ? board.places : null, keyAt: board ? board.keyAt : null,
    setFocus, prepare,
    /** Is there anything to see in this part of the drawing? See sight.js. */
    sees: createSight({ netlist, parts: board?.signs }),
    /** True while draw() still makes, a slice in every picture, what is drawn later. */
    get preparing() { return !made; },
    /** The board puts the frame of the selection under its names; the shell draws none. */
    drawsSelection: !!board?.select,
    /** True while that frame is still coming in. */
    get easing() { return !!board?.easing; },
    /** What the last step by one gate delay switched, by block, and where to look: see gate-rings.js. */
    lastSwitched: rings.lastSwitched,
    /** Of the names of rows draw only these ('x10' is a register), or all again with null. */
    nameOnly(ids) { board?.nameOnly?.(ids); },
    /** The name of the part in view, at the top left: whether it may stand there, and its ground in window px, or null. */
    pinName(on) { board?.pinName?.(on); },
    get pinnedBox() { return board?.pinnedBox ?? null; },
    /** True while brightness follows the values slowly, because the machine plays too fast to follow. */
    get blending() { return isBlending(); },
    setAccent(nets) {
      accents.fill(0);
      if (nets) for (const id of nets) if (id >= 0 && id < nNets) accents[id] = 1;
    },
    setSelection(pick) {
      // The shell rings gates, cells and blocks itself; a wire is not a box, so it is lit here.
      // A cell that has opened into its gates has no box any more: the wires of its bit take the mark from the frame.
      ofCell = !!pick?.opens;
      wires.select(pick?.kind === 'net' ? pick.id : ofCell ? pick.net : null);
      board?.select?.(pick);
    },
  };
}
