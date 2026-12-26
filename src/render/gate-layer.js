// Draws the gates between "a lit square" and "a symbol with its name".
//
// At cell scale a gate is a small solid shape, lit when its output is 1. Zooming in, the fill sinks to a
// tint and the outline comes up, so the same shape turns from a lamp into a symbol. The lead of each
// input has the value of the wire that arrives there, not of the gate.
import { GATE_DEFS } from '../gates.js';
import { SpatialIndex } from './spatial.js';
import { strokeWidth } from './lod.js';
import { nameFits } from './gate-names.js';
import { createStamps } from './gate-stamps.js';
import { replay, symbolKeys, SYMBOLS } from './symbols.js';
import { Buckets, inksOf, LOOKS, valueOf } from './wire-levels.js';

const SIZE = 4;
const FEW = 80; // gates; more than this in one look are cheaper as one path (see wire-layer.js)
const TINT = 0.09; // what is left of the fill once the outline stands

export function createGateLayer({ netlist, tokens, levels, inCell, cellNet }) {
  const { nGates, gX, gY, gRot, gType, gOut, gIn, gInStart } = netlist;
  const { color } = tokens;
  const symbolOf = symbolKeys(netlist), KINDS = SYMBOLS.length;
  const index = new SpatialIndex(nGates, (id, box) => {
    box[0] = gX[id]; box[1] = gY[id]; box[2] = gX[id] + SIZE; box[3] = gY[id] + SIZE;
  });
  const visible = new Int32Array(nGates);
  const placed = new Int32Array(nGates);
  const bodies = new Buckets(LOOKS); // gates by the look of their output
  const ends = new Buckets(LOOKS); // leads by the look of their wire: gate * 5 + input, the output after the last one
  const lamp = inksOf([color.ink2, color.light, color.accentDim, color.accent]);
  const outline = inksOf([color.gate, color.light, color.accentDim, color.accent]);
  const lead = inksOf([color.frame, color.light, color.accentDim, color.accent]);
  const fits = nameFits(tokens);
  let count = 0;

  /** Find the gates in view. */
  function look(view) {
    count = 0;
    const found = index.query(view.left, view.top, view.right, view.bottom);
    for (let i = 0; i < found; i++) {
      const id = index.results[i];
      if (gX[id] > view.right || gX[id] + SIZE < view.left || gY[id] > view.bottom || gY[id] + SIZE < view.top) continue;
      visible[count++] = id;
    }
    return count;
  }

  /** The gates under cells (`covered`), or the others, sorted by the look of their output. */
  function sortBodies(covered) {
    bodies.clear();
    for (let i = 0; i < count; i++) {
      if (inCell[visible[i]] === covered) bodies.add(visible[i], levels.look[gOut[visible[i]]]);
    }
    return bodies.sort();
  }

  /** Solid shapes, for the gates no cell stands for. */
  function lamps(ctx, cell, scale) {
    if (cell <= 0) return;
    const { starts, order } = sortBodies(0);
    ctx.globalAlpha = cell;
    for (let look = 0; look < LOOKS; look++) {
      if (starts[look] === starts[look + 1]) continue;
      ctx.fillStyle = lamp[look];
      for (let i = starts[look]; i < starts[look + 1]; i++) {
        const id = order[i];
        // Under about 14 px a rectangle and the symbol's outline look the same.
        if (scale < 3.4) ctx.fillRect(gX[id] + 0.65, gY[id] + 0.55, 2.6, 2.9);
        else fillBody(ctx, id);
      }
    }
  }

  function fillBody(ctx, id) {
    ctx.beginPath();
    replay(ctx, SYMBOLS[symbolOf[id]].body, gX[id], gY[id]);
    ctx.fill();
  }

  // One symbol without its leads. Key: (look * KINDS + the symbol) * 2, and 1 when the cell behind it is cut out.
  const stamps = createStamps((pen, key, scale) => {
    const look = Math.floor(key / (KINDS * 2));
    const { body, line } = SYMBOLS[(key >> 1) % KINDS];
    pen.lineWidth = strokeWidth(scale);
    pen.lineJoin = 'round';
    pen.beginPath();
    replay(pen, body, 0, 0);
    if (key & 1) { pen.fillStyle = color.ground; pen.fill(); }
    pen.globalAlpha = TINT * valueOf(look);
    pen.fillStyle = lamp[look];
    if (pen.globalAlpha > 0) pen.fill();
    pen.globalAlpha = 1;
    replay(pen, line, 0, 0);
    pen.strokeStyle = outline[look];
    pen.stroke();
  });
  const keyOf = (id, look, cut) => (look * KINDS + symbolOf[id]) * 2 + (cut && levels.look[cellNet[id]] ? 1 : 0);

  /** Outlines and leads, for the gates under cells (`covered`) or for the others. `cut`: the cell still
   *  shines, so the bodies are first cut out of it. */
  function symbols(ctx, covered, symbol, scale, cut, dpr) {
    if (symbol <= 0) return;
    const { starts, order, n } = sortBodies(covered);
    if (n === 0) return;
    const stamped = stamps.open(scale, dpr) && placeAll(starts, order, scale, cut);
    if (cut && !stamped) {
      ctx.globalAlpha = symbol;
      ctx.fillStyle = color.ground;
      for (let i = 0; i < n; i++) if (levels.look[cellNet[order[i]]]) fillBody(ctx, order[i]); // a dark cell needs no cut
    }
    ends.clear();
    for (let i = 0; i < n; i++) {
      const id = order[i];
      const start = gInStart[id];
      const inputs = SYMBOLS[symbolOf[id]].leads.length;
      for (let k = 0; k < inputs; k++) ends.add(id * 5 + k, levels.look[gIn[start + k]]);
      ends.add(id * 5 + inputs, levels.look[gOut[id]]);
    }
    ends.sort();
    ctx.lineJoin = 'round';
    const wide = ctx.lineWidth = strokeWidth(scale);
    ctx.globalAlpha = symbol;
    for (let look = 0; look < LOOKS; look++) {
      if (ends.starts[look] === ends.starts[look + 1]) continue;
      ctx.strokeStyle = ctx.fillStyle = lead[look];
      for (let i = ends.starts[look]; i < ends.starts[look + 1]; i++) {
        const id = Math.floor(ends.order[i] / 5);
        const { bars, ends: paths } = SYMBOLS[symbolOf[id]];
        const bar = bars[ends.order[i] % 5];
        if (bar) {
          const corner = bar.length > 4 ? wide / 2 : 0; // where two lines meet, the upright one fills the corner
          for (let b = 0; b < bar.length; b += 4) {
            const flat = bar[b + 1] === bar[b + 3];
            const x = gX[id] + bar[b], y = gY[id] + bar[b + 1];
            if (flat) ctx.fillRect(x, y - wide / 2, bar[b + 2] - bar[b], wide);
            else ctx.fillRect(x - wide / 2, y - corner, wide, bar[b + 3] - bar[b + 1] + corner * 2);
          }
        } else {
          ctx.beginPath();
          replay(ctx, paths[ends.order[i] % 5], gX[id], gY[id]);
          ctx.stroke();
        }
      }
    }
    if (stamped) {
      ctx.imageSmoothingEnabled = true;
      for (let i = 0; i < n; i++) stamps.stamp(ctx, placed[i], gX[order[i]], gY[order[i]]);
      ctx.imageSmoothingEnabled = false;
    } else for (let look = 0; look < LOOKS; look++) {
      const from = starts[look], to = starts[look + 1];
      if (from === to) continue;
      if (valueOf(look) > 0) {
        ctx.globalAlpha = symbol * TINT * valueOf(look);
        ctx.fillStyle = lamp[look];
        for (let i = from; i < to; i++) fillBody(ctx, order[i]);
        ctx.globalAlpha = symbol;
      }
      ctx.strokeStyle = outline[look];
      const each = to - from <= FEW;
      ctx.beginPath();
      for (let i = from; i < to; i++) {
        const id = order[i];
        const { body, line } = SYMBOLS[symbolOf[id]];
        if (each) ctx.beginPath();
        replay(ctx, body, gX[id], gY[id]);
        replay(ctx, line, gX[id], gY[id]);
        if (each) ctx.stroke();
      }
      if (!each) ctx.stroke();
    }
    ctx.lineJoin = 'miter';
  }

  /** Put all symbols of this frame on the sheet. False when it has no room for one of them: then all are traced.
   *  They are taken from it only afterwards, because writing on a sheet that was just read copies all of it. */
  function placeAll(starts, order, scale, cut) {
    for (let look = 0; look < LOOKS; look++) {
      for (let i = starts[look]; i < starts[look + 1]; i++) {
        if ((placed[i] = stamps.place(keyOf(order[i], look, cut), scale)) < 0) return false;
      }
    }
    return true;
  }

  /** The gate's name inside its body, only where it clears the outline. Screen space. */
  function names(ctx, project, scale, weight) {
    if (weight <= 0) return;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color.text2;
    for (let i = 0; i < count; i++) {
      const id = visible[i];
      const { name, x, scale: from } = fits[gType[id]];
      if (scale < from || (gRot[id] & 1)) continue;
      ctx.globalAlpha = weight * Math.min(1, (scale / from - 1) * 25);
      const p = project(gX[id] + (gRot[id] ? 4 - x : x), gY[id] + 2);
      ctx.fillText(name, p.x, p.y);
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
  }

  function pick(x, y) {
    const found = index.query(x, y, x, y);
    for (let i = 0; i < found; i++) {
      const id = index.results[i];
      if (x >= gX[id] && x < gX[id] + SIZE && y >= gY[id] && y < gY[id] + SIZE) return id;
    }
    return -1;
  }

  return { prepare: stamps.prepare, look, lamps, symbols, names, pick, visible, get count() { return count; } };
}
