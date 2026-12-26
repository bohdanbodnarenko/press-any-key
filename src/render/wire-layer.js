// Draws the wires. What a wire looks like is decided here and nowhere else:
//
//   amber    carries the followed keystroke (bright when 1, dim when 0), always full length. Over the cells
//            it is thick and glows, to be found from afar. Among the gates it is as thin as any wire, and a
//            bright one has a dark edge: where it crosses another wire it passes over, where they meet is a dot
//   light    is 1
//   subdued  is 1, but on a stretch it shares with another net, where one lit line would speak for both
//   idle     is 0: a hint of structure for long routes, clearer for the short wires inside a bit slice,
//            and clearer for all of them once the reader is close enough to follow one
//
// A wire that has just turned to 1 carries a glow that dies away: in slow motion the ripple can be seen.
// While the machine plays too fast to follow, a wire is a mean of these looks, and nothing glows.
import { buildWireGeometry, WIRE_LEVELS } from './wire-geometry.js';
import { ramp, strokeWidth } from './lod.js';
import { createAfar } from './wire-afar.js';
import { replay, symbolKeys, SYMBOLS } from './symbols.js';
import { Buckets, corners, inksOf, LOOKS, mean, VALUES } from './wire-levels.js';

// What is drawn alike: a look (wire-levels.js), once for stretches of its own and once for shared ones.
const STYLES = LOOKS * 2;
const LEVELS = WIRE_LEVELS.length;
const AT_REST = Array.from({ length: LOOKS }, (_, look) => corners(look).some((share) => share === 1));
// Scales over which the wires come, all of them together with the gates they end at: a long wire that came before its last short
// piece would end in empty ground. Until then wire-afar.js draws those that have room.
const APPEAR = [4.2, 6.6];
const KEYED = [2, 3.6]; // the same for the wires of the followed keystroke, over the cells
const JOINTS = [3.8, 5.8]; // and for the dots on a wire that is chosen
const KEY = VALUES + 1; // from this look on a wire carries something of the keystroke
const HINT = [0.3, 0.4, 0.75, 0.9]; // strength of an idle wire of each level before the reader is close
const CLOSE = [13, 30];
const SLIM = [4.8, 7.5]; // scales over which the amber turns from a glowing band into a line among lines
const EDGE = 1.5; // px of dark on each side of that line
const QUIET = 0.3; // strength of a 1 on a shared stretch
const UNSEEN = 0.01; // wires weaker than this change the picture by at most 2 of 255
const FAINT = 0.15; // a halo weaker than this cannot be seen
const FEW = 600; // pieces; more than this in one look are cheaper as one path
const HALOS = 4; // steps in which halos are drawn
const GLOW_MS = 420;
const GLOW_RISE = 110; // as long as a wire takes to its new look: the glow never starts with a jump
const GLOW_STEPS = 8;
const GLOW_MOST = 1500; // wire pieces; beyond this everything switches at once and a glow says nothing

export function createWireLayer({ netlist, pins, tokens, accents, levels: shown }) {
  const { nNets } = netlist;
  const { color, stroke } = tokens;
  const inks = [color.frame, color.light, color.accentDim, color.accent];
  const chosen = inksOf([color.selectOff, color.light, color.accentDim, color.accent]);
  const parts = Array.from({ length: LOOKS }, (_, look) => corners(look));
  // A 0 looks the same on a shared stretch. Within one look the shared ones lie below.
  const styleOf = (net, shared) => shown.look[net] * 2 + (shared && shown.look[net] ? 0 : 1);
  const spots = new Buckets(STYLES);
  const geo = { ready: false };
  const steps = buildWireGeometry(netlist, pins, geo);
  const drawAfar = createAfar({ tokens, inks });
  let shownFrom = -1; // when the wires became ready, for their first fade
  let visible;
  const sorted = new Buckets(STYLES * LEVELS, 8192);
  const seenVal = new Uint8Array(nNets);
  const changedAt = new Float64Array(nNets).fill(-1e9);
  let watching = false;
  let selected = null;

  /** Work on the geometry for about `ms` milliseconds. True when it is finished. */
  function prepare(ms = Infinity) {
    if (geo.ready) return true;
    const end = performance.now() + ms;
    while (!steps.next().done) if (performance.now() >= end) return false;
    visible = new Int32Array(geo.net.length);
    if (selected) select(selected.net);
    return true;
  }

  function watch(val, now) {
    if (!watching) { seenVal.set(val); watching = true; return; }
    for (let net = 0; net < nNets; net++) {
      if (seenVal[net] !== val[net]) { seenVal[net] = val[net]; if (val[net]) changedAt[net] = now; }
    }
  }

  // Wires share tracks by the dozen, and half transparent lines add up there. So wires at rest, which are
  // most of them, are one path: one coat. Wires on their way between two looks have dozens of looks, and a
  // path costs by the area it is scattered over; they are rectangles in the solid colour the coat would
  // have on the ground, and where they meet the lighter one is seen. Nothing jumps when a wire sets out.
  function strokeList(ctx, view, from, to, look) {
    if (ctx.globalAlpha === 1 ? to - from <= FEW : !AT_REST[look]) {
      ctx.fillStyle = ctx.strokeStyle;
      bars(ctx, view, from, to);
      return;
    }
    ctx.beginPath();
    trace(ctx, view, from, to);
    ctx.stroke();
  }

  function bars(ctx, view, from, to) {
    const p = geo.pieces;
    const { order } = sorted;
    const { left, right, top, bottom } = view;
    const wide = ctx.lineWidth;
    const half = wide / 2;
    for (let i = from; i < to; i++) {
      const j = order[i] * 4;
      const x = Math.max(left, p[j]), y = Math.max(top, p[j + 1]);
      ctx.fillRect(x - half, y - half, Math.min(right, p[j + 2]) - x + wide, Math.min(bottom, p[j + 3]) - y + wide);
    }
  }

  function trace(ctx, view, from, to) {
    const p = geo.pieces;
    const { order } = sorted;
    const { left, right, top, bottom } = view;
    for (let i = from; i < to; i++) {
      const j = order[i] * 4;
      // Clip to the view: a run can be a thousand tracks long.
      ctx.moveTo(Math.max(left, p[j]), Math.max(top, p[j + 1]));
      ctx.lineTo(Math.min(right, p[j + 2]), Math.min(bottom, p[j + 3]));
    }
  }

  function draw(ctx, view, val, scale, now, still) {
    if (!geo.ready) return;
    if (shownFrom < 0) shownFrom = now;
    const fresh = still ? 1 : Math.min(1, (now - shownFrom) / tokens.motion.base); // with less motion they are there at once
    drawAfar(ctx, geo, shown.look, view, scale, fresh);
    if (scale <= KEYED[0]) { watching = false; return; }
    const all = ramp(...APPEAR, scale), keyed = ramp(...KEYED, scale) * (0.4 + 0.6 * all); // over the cells it stays behind: they are the subject there
    const glowing = all > 0 && !shown.blending && !still; // with less motion a wire that becomes 1 does not glow on
    if (glowing) watch(val, now); else watching = false;

    // Which pieces are in view, and how each one looks this frame.
    sorted.clear();
    const p = geo.pieces;
    const { left, right, top, bottom } = view;
    let n = 0;
    let glow = 0;
    if (all < UNSEEN) {
      const { start, list } = geo.byNet;
      for (let net = 0; net < nNets; net++) {
        if (shown.look[net] < KEY) continue;
        for (let i = start[net]; i < start[net + 1]; i++) {
          const id = list[i], j = id * 4;
          if (p[j] > right || p[j + 2] < left || p[j + 1] > bottom || p[j + 3] < top) continue;
          sorted.add(id, styleOf(net, geo.shared[id]) * LEVELS + geo.level[id]);
        }
      }
    } else for (let k = 0; k < LEVELS; k++) {
      const { ids, index } = geo.layers[k];
      const found = index.query(left, top, right, bottom);
      for (let i = 0; i < found; i++) {
        const id = ids[index.results[i]];
        const j = id * 4;
        if (p[j] > right || p[j + 2] < left || p[j + 1] > bottom || p[j + 3] < top) continue;
        const net = geo.net[id];
        visible[n++] = id;
        sorted.add(id, styleOf(net, geo.shared[id]) * LEVELS + k);
        if (glowing && !geo.shared[id] && now - changedAt[net] < GLOW_MS) glow++;
      }
    }
    const { starts } = sorted.sort();

    ctx.lineCap = 'square'; // two wires meeting at a corner close it
    const width = strokeWidth(scale);
    const thin = Math.max(stroke.min / scale, width * 0.8);
    if (glow > 0 && glow < GLOW_MOST) paintGlow(ctx, n, now, width, fresh * all * (1 - glow / GLOW_MOST));
    const near = ramp(CLOSE[0], CLOSE[1], scale);
    const slim = ramp(SLIM[0], SLIM[1], scale);
    const least = stroke.min / scale;
    // Every level of one look; `own` is 0 for the shared stretches and 1 for the others.
    const each = (look, own, paint) => {
      for (let k = 0; k < LEVELS; k++) {
        const at = (look * 2 + own) * LEVELS + k;
        if (starts[at] < starts[at + 1]) paint(k, starts[at], starts[at + 1], fresh * (look < KEY ? all : keyed));
      }
    };
    const lineOf = (part, own) => {
      const bright = width * 1.25 + ((own ? width : least) - width * 1.25) * slim;
      const dim = width * 1.25 + ((own ? thin : least) - width * 1.25) * slim;
      return part[0] * thin + part[1] * (own ? width : thin) + part[2] * dim + part[3] * bright;
    };
    /** The halos of all bright amber looks at once, in few steps of strength. */
    const paintHalos = () => {
      ctx.strokeStyle = color.accentGlow;
      for (let own = 0; own < 2; own++) {
        ctx.lineWidth = lineOf(parts[LOOKS - 1], own) + 5 / scale;
        const steps = new Map();
        for (let look = 0; look < LOOKS; look++) {
          if (parts[look][3] <= FAINT) continue;
          each(look, own, (k, from, to, strength) => {
            const weight = strength * Math.ceil(parts[look][3] * HALOS) / HALOS;
            if (!steps.has(weight)) steps.set(weight, []);
            steps.get(weight).push(from, to);
          });
        }
        for (const [weight, ranges] of steps) {
          ctx.globalAlpha = weight * (1 - slim);
          ctx.beginPath();
          for (let i = 0; i < ranges.length; i += 2) trace(ctx, view, ranges[i], ranges[i + 1]);
          ctx.stroke();
        }
      }
    };
    let halos = slim < 1;
    for (let look = 0; look < LOOKS; look++) {
      if (starts[look * 2 * LEVELS] === starts[(look + 1) * 2 * LEVELS]) continue;
      const part = parts[look];
      const line = (own) => lineOf(part, own);
      if (halos && part[3] > FAINT) { paintHalos(); halos = false; }
      // Under all lines of this look, so that it parts them from other wires and never from each other.
      const under = (paint, extra, weight) => {
        if (weight <= 0 || part[3] <= FAINT) return;
        ctx.strokeStyle = paint;
        for (let own = 0; own < 2; own++) {
          ctx.lineWidth = line(own) + extra / scale;
          each(look, own, (k, from, to, strength) => {
            ctx.globalAlpha = strength * weight;
            strokeList(ctx, view, from, to, look);
          });
        }
      };
      under(color.ground, 2 * EDGE, part[3] * slim);
      for (let own = 0; own < 2; own++) {
        ctx.lineWidth = line(own);
        const quiet = own ? 1 : QUIET;
        each(look, own, (k, from, to, strength) => {
          const idle = HINT[k] + (1 - HINT[k]) * near;
          const ink = mean(inks, [part[0] * idle, part[1] * quiet, part[2], part[3]]);
          const coat = Math.min(1, strength * (part[0] * idle + part[1] * quiet + part[2] + part[3]));
          if (AT_REST[look] || coat === 1) {
            ctx.strokeStyle = ink;
            ctx.globalAlpha = coat;
            // Where two wires cross while the machine plays, the lighter one is seen: were it the later one, the crossing
            // would jump whenever two looks change places. (Bright amber has its dark edge and so stays on top.)
            if (shown.playing) ctx.globalCompositeOperation = 'lighten';
            strokeList(ctx, view, from, to, look);
            ctx.globalCompositeOperation = 'source-over';
            return;
          }
          ctx.globalAlpha = 1;
          ctx.globalCompositeOperation = 'lighten';
          ctx.fillStyle = mean([color.ground, ink], [1 - coat, coat]);
          bars(ctx, view, from, to);
          ctx.globalCompositeOperation = 'source-over';
        });
      }
    }
    paintDots(ctx, view, fresh * all, width, near);
    ctx.lineCap = 'butt';
  }

  function paintGlow(ctx, n, now, width, weight) {
    ctx.strokeStyle = color.glow;
    ctx.lineWidth = width * 3.4;
    const p = geo.pieces;
    const steps = Array.from({ length: GLOW_STEPS + 1 }, () => []);
    for (let i = 0; i < n; i++) {
      const id = visible[i];
      const net = geo.net[id];
      const age = now - changedAt[net];
      if (age >= GLOW_MS || geo.shared[id]) continue;
      // It goes with the wire: a 1 that is gone, or never came to full light, does not glow on.
      steps[Math.round(Math.min(1, age / GLOW_RISE) * (1 - age / GLOW_MS) * shown.value[net] * GLOW_STEPS)].push(id * 4);
    }
    for (let step = 1; step <= GLOW_STEPS; step++) {
      if (!steps[step].length) continue;
      ctx.globalAlpha = weight * step / GLOW_STEPS;
      ctx.beginPath();
      for (const j of steps[step]) {
        ctx.moveTo(p[j], p[j + 1]);
        ctx.lineTo(p[j + 2], p[j + 3]);
      }
      ctx.stroke();
    }
  }

  function paintDots(ctx, view, weight, width, near) {
    if (weight <= 0) return;
    const found = geo.dotIndex.query(view.left, view.top, view.right, view.bottom);
    const ids = geo.dotIndex.results;
    const radius = width * 1.45;
    spots.clear();
    for (let i = 0; i < found; i++) spots.add(ids[i], styleOf(geo.dotNet[ids[i]], geo.dotShared[ids[i]]));
    const { starts, order } = spots.sort();
    for (let style = 0; style < STYLES; style++) {
      if (starts[style] === starts[style + 1]) continue;
      const part = parts[style >> 1];
      const mix = [part[0] * (0.6 + 0.4 * near), part[1] * (style & 1 ? 1 : QUIET), part[2], part[3]];
      ctx.globalAlpha = weight * (mix[0] + mix[1] + mix[2] + mix[3]);
      ctx.fillStyle = mean(inks, mix);
      // One by one: many small shapes cost less than one that is scattered over the view.
      for (let i = starts[style]; i < starts[style + 1]; i++) {
        ctx.beginPath();
        ctx.arc(geo.dots[order[i] * 2], geo.dots[order[i] * 2 + 1], radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  /** Remember one net as a path, with the leads of every gate it meets. null clears. */
  function select(net) {
    if (net == null || net < 0) { selected = null; return; }
    selected = { net, lines: null, spots: [] };
    if (!geo.ready) return;
    const lines = new Path2D();
    const { start, list } = geo.byNet;
    for (let i = start[net]; i < start[net + 1]; i++) {
      const j = list[i] * 4;
      lines.moveTo(geo.pieces[j], geo.pieces[j + 1]);
      lines.lineTo(geo.pieces[j + 2], geo.pieces[j + 3]);
    }
    const { gX, gY, gIn, gInStart, fo, foStart, driver } = netlist, symbolOf = symbolKeys(netlist);
    let last = -1;
    for (let i = foStart[net]; i < foStart[net + 1]; i++) {
      const gate = fo[i];
      if (gate === last) continue;
      last = gate;
      const { leads } = SYMBOLS[symbolOf[gate]];
      for (let k = gInStart[gate]; k < gInStart[gate + 1]; k++) {
        if (gIn[k] === net) replay(lines, leads[k - gInStart[gate]], gX[gate], gY[gate]);
      }
    }
    const from = driver ? driver[net] : -1;
    if (from >= 0) replay(lines, SYMBOLS[symbolOf[from]].out, gX[from], gY[from]);
    selected.lines = lines;
    for (let i = geo.dotsByNet.start[net]; i < geo.dotsByNet.start[net + 1]; i++) selected.spots.push(geo.dotsByNet.list[i]);
  }

  /** The selected net over everything else: thick, in the colour of its value, with a dark casing that
   *  parts it from its neighbours. White would say 1. */
  function drawSelected(ctx, view, scale, strength = 1) {
    if (!selected || !selected.lines || strength <= 0) return;
    // Close up the other wires grow past `bold`: the selected one is never thinner than they are.
    const width = Math.max(stroke.bold / scale, strokeWidth(scale));
    const paint = chosen[shown.look[selected.net]];
    ctx.globalAlpha = strength;
    ctx.lineCap = 'square';
    ctx.lineJoin = 'miter';
    ctx.strokeStyle = color.ground;
    ctx.lineWidth = width + stroke.bold * 3 / scale;
    ctx.stroke(selected.lines);
    ctx.strokeStyle = paint;
    ctx.lineWidth = width;
    ctx.stroke(selected.lines);
    ctx.lineCap = 'butt';
    const radius = width * ramp(...JOINTS, scale) * 1.9;
    if (radius <= 0) return;
    ctx.fillStyle = paint;
    ctx.beginPath();
    for (const id of selected.spots) {
      const x = geo.dots[id * 2];
      const y = geo.dots[id * 2 + 1];
      if (x < view.left - 1 || x > view.right + 1 || y < view.top - 1 || y > view.bottom + 1) continue;
      ctx.moveTo(x + radius, y);
      ctx.arc(x, y, radius, 0, Math.PI * 2);
    }
    ctx.fill();
  }

  /** The wire nearest to (x, y) within `px` CSS px; on a shared stretch the followed keystroke wins. */
  function pick(x, y, scale, px) {
    if (!geo.ready) return null;
    if (ramp(...APPEAR, scale) < 0.3) return null;
    const reach = px / scale;
    const p = geo.pieces;
    let best = Infinity;
    let found = -1;
    for (let k = 0; k < LEVELS; k++) {
      const { ids, index } = geo.layers[k];
      const n = index.query(x - reach, y - reach, x + reach, y + reach);
      for (let i = 0; i < n; i++) {
        const id = ids[index.results[i]];
        const j = id * 4;
        const dx = x - Math.max(p[j], Math.min(p[j + 2], x));
        const dy = y - Math.max(p[j + 1], Math.min(p[j + 3], y));
        const distance = Math.hypot(dx, dy) * scale;
        if (distance > px) continue;
        const score = distance - (accents[geo.net[id]] ? 1.5 : 0);
        if (score < best) { best = score; found = id; }
      }
    }
    if (found < 0) return null;
    const j = found * 4;
    return { net: geo.net[found], bbox: { x: p[j], y: p[j + 1], w: p[j + 2] - p[j], h: p[j + 3] - p[j + 1] } };
  }

  return { prepare, draw, select, drawSelected, pick, geometry: geo };
}
