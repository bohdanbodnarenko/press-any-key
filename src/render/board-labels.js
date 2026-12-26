// The names on the board, and the values beside them.
//
// Each label has a place in the world and a list of ways to write it, best first. The first one that
// fits its room is used; if none fits, or a more important label is already there, it stays away. The
// choice depends on the zoom and the language only, never on where the view is. When a name changes its way or its
// place, the new one comes in over the old one, so that one of them can be read at every moment.
import { T } from '../ui/tokens.js';
import { STYLES, smooth } from './board-view.js';

const { color, space, motion } = T;
const EASE = 3; // px of extra room asked before a label comes (back) in
const TAILS = /[\u0414\u0426\u0429]/; // the Cyrillic capitals that reach below the line
const LEAD = 14; // px per line of 12 px type
export const STEADY = [0.145, 0.25]; // px per unit: around the whole machine a name keeps one way, the one that fits at the lower end
const JUMP = 8; // px: a name whose place moves farther than this in one picture changes over instead
const CLEAR = 1; // px between the ground of a name and the middle of the line around its box

/** The scale whose room decides how a name is written, and where the names at one left edge stand. */
export const measure = (s) => (s > STEADY[0] && s < STEADY[1] ? STEADY[0] : s);

/** `plates`: wires lie under the names at every zoom, so each has a quiet ground of its own. */
export function createLabels(specs, plates = false) {
  const states = specs.map(() => ({ way: -1, a: 0, spot: undefined, place: null, last: null, old: null }));
  const boxes = [];
  let lists = []; // per name its ways, in the last picture
  let written = [], at = 0; // the names of the last picture, { id, x, y, w, h } in the world, and its scale

  // Every way to write a name, best first. The list has the same steps for every label, so that a
  // group of labels can keep to one style.
  function ways(view, spec) {
    const out = [];
    const name = spec.name(), short = spec.short ? spec.short() : name;
    const put = (style, text, more = '') => out.push({ style, text: style.upper ? text.toUpperCase() : text, more: style.upper ? more.toUpperCase() : more });
    if (spec.only) { put(spec.only, name); return out; }
    if (spec.big) put(STYLES.title, name);
    // Always capitals: a name in small letters among them would look like another kind of thing.
    // A part has one name at every size. Where its line is too short, a name of two words may take two lines.
    for (const text of [name, short]) for (const style of [STYLES.label, STYLES.tight, STYLES.snug]) put(style, text);
    // Where even that is too wide, on a phone, `least` is a name with shorter words.
    const two = (text, styles) => { const gap = text.indexOf(' '); if (gap > 0) for (const style of styles) put(style, text.slice(0, gap), text.slice(gap + 1)); };
    if (spec.wrap) two(name, [STYLES.label, STYLES.tight, STYLES.snug]);
    if (spec.least) two(spec.least(), [STYLES.tight, STYLES.snug]);
    return out;
  }

  const lift = (at, text) => (at.dy || 0) - (at.raise && TAILS.test(text) ? at.raise : 0);
  /** The quiet ground of a line, in px, up to the frame of the box that the name stands in. */
  const ground = (view, box, x, y, w) => {
    const l = box ? Math.max(x, view.X(box.x) + CLEAR) : x, r = box ? Math.min(x + w, view.X(box.x + box.w) - CLEAR) : x + w;
    const t = box ? Math.max(y, view.Y(box.y) + CLEAR) : y, b = box ? Math.min(y + LEAD, view.Y(box.y + box.h) - CLEAR) : y + LEAD;
    if (r > l && b > t) view.ctx.fillRect(l, t, r - l, b - t);
  };

  const clash = (r) => boxes.some((b) => r.x < b.x + b.w && b.x < r.x + r.w && r.y < b.y + b.h && b.y < r.y + r.h);

  /** How far a line moves to the right in its room: by all that it and its value leave over. */
  const shift = (view, spec, at, text, style) => {
    if (!at.hug) return 0;
    const rest = at.w - view.width(text, style), held = spec.holds ? space[2] + view.width(spec.holds, STYLES.value) : 0;
    return Math.max(0, at.hug * (rest >= held ? rest - held : rest));
  };

  /** While a name takes over from another each is nearly full in the middle: together they never fade away. */
  const coming = (a) => Math.min(1, 1.5 * a), going = (a) => Math.min(1, 1.5 * (1 - a));

  const wide = (view, l) => Math.max(view.width(l.text, l.style), l.more ? view.width(l.more, l.style) : 0);

  /** One name with its values, `line` as it was placed: { text, under, style, x, y in the world, end, values from its left end }. */
  function write(view, spec, line, strength) {
    const { text, under, style, values } = line, x = view.X(line.x), y = view.Y(line.y);
    const alpha = strength * view.clear(x, y, view.width(text, style)), ink = spec.strong ? color.text : color.text2;
    if (!(alpha > 0 && y > -LEAD && y < view.h + LEAD)) return;
    const plate = spec.plate || plates ? 1 : smooth(1.4, 2, view.s); // among wires every name needs a quiet ground
    if (plate > 0) {
      view.ctx.globalAlpha = 0.88 * alpha * plate;
      view.ctx.fillStyle = color.ground;
      ground(view, spec.within, x - space[0], y - LEAD / 2, line.end + space[1]);
      if (under) ground(view, spec.within, x - space[0], y + LEAD / 2, view.width(under, style) + space[1]);
    }
    if (under) view.whole(x, y + LEAD, view.width(under, style), () => view.text(under, x, y + LEAD, style, ink, alpha));
    view.whole(x, y, line.end, () => {
      view.text(text, x, y, style, ink, alpha);
      for (const [value, dx, vs, quiet] of values) view.text(value, x + dx, y, vs, quiet ? color.text2 : color.text, alpha * view.clear(x + dx, y, view.width(value, vs)));
    });
  }

  return {
    /** On how many lines a name is written. */
    lines(id) { const i = specs.findIndex((l) => l.id === id), l = lists[i]?.[states[i].way]; return l?.more ? 2 : 1; },
    /** The name that is written at this point of the world in a picture at this scale, by its label's id. */
    nameAt: (x, y, s) => (Math.abs(s / at - 1) < 0.01 ? written.find((n) => x >= n.x && x <= n.x + n.w && y >= n.y && y <= n.y + n.h)?.id : undefined),
    /**
     * Places are relative to the world, in px at this zoom: spec.at(s) gives { x, y, w, h?, below? },
     * x and y the left end and middle of the line in world units, w the room in px, h the room in height;
     * right: the line ends where its room ends; hug, 0 to 1: how far a name with its value has moved to that end, next to
     * the frame that it names (spec.holds: the longest value, whose place is kept free); raise: how much higher a word with tails stands.
     * spec.within: the framed box that holds the name, whose frame the ground of the name does not cover.
     * Returns the world x at which each label (with its value) ends.
     */
    draw(view) {
      const ends = {}, shown = {};
      const { s } = view;
      const step = (view.dt * 1000) / motion.fast;
      boxes.length = 0;
      written = [];
      at = s;
      view.screen();
      // Names that stand together are written alike: the group takes the first way that suits them all.
      const groups = {};
      lists = specs.map((spec) => ways(view, spec));
      specs.forEach((spec, i) => {
        if (!spec.group) return;
        const room = spec.at(s).w, least = Math.min(room, spec.at(measure(s)).w), same = states[i].way;
        const fit = (w) => lists[i].findIndex((l, j) => wide(view, l) <= w && wide(view, l) + (j === same ? 0 : EASE) <= room);
        const steady = fit(least), k = steady < 0 ? fit(room) : steady;
        if (k > (groups[spec.group] ?? 0)) groups[spec.group] = k;
      });
      for (let i = 0; i < specs.length; i++) {
        const spec = specs[i], state = states[i];
        const zoom = spec.fade ? spec.fade(s) : 1;
        const at = spec.at(s);
        const list = lists[i];
        let choice = -1, rect = null;
        // Where nothing fits at the lower end of the steady range, a name comes as soon as it has room.
        for (const lower of zoom > 0 ? new Set([measure(s), s]) : []) {
          if (choice >= 0) break;
          const tight = lower === s ? at : spec.at(lower);
          for (let k = groups[spec.group] ?? 0; k < list.length; k++) {
            const { style, text, more } = list[k];
            const least = wide(view, list[k]), w = least + (k === state.way ? 0 : EASE);
            const high = (style.upper ? style.size * 0.73 + (TAILS.test(text) ? 3 : 1) : style.size + 2) + (more ? LEAD : 0), tall = high + (k === state.way ? 0 : 1); // capitals need less height
            if (w > at.w || least > tight.w || (at.h !== undefined && (tall > at.h || high > (tight.h ?? Infinity)))) continue;
            const r = { x: at.x * s + (at.dx || 0) + shift(view, spec, at, text, style) + (at.right ? at.w - w : 0), y: at.y * s + lift(at, text) - LEAD / 2 + 1, w, h: LEAD - 2 + (more ? LEAD : 0) };
            if (clash(r)) continue;
            choice = k;
            rect = r;
            break;
          }
        }
        // Another place: said by the spot, or a step that the zoom of this picture does not explain.
        const was = state.place, jumped = was && Math.abs(s / was.s - 1) < 0.05 && Math.max(Math.abs(at.x - was.x), Math.abs(at.y - was.y)) * s > JUMP;
        state.place = { x: at.x, y: at.y, s };
        if (state.way !== choice || (choice >= 0 && (state.spot !== at.spot || jumped))) {
          // The name as it stands goes out, or the one before it if that can still be read better.
          const now = coming(state.a), before = state.old ? state.old.a * going(state.a) : 0;
          if (state.last && now >= before) state.old = { ...state.last, a: now };
          else if (state.old) state.old.a = before;
          state.way = choice;
          state.a = view.first ? 1 : 0;
        } else state.a = Math.min(1, state.a + step);
        state.spot = at.spot;
        if (state.a === 1) state.old = null;
        if (rect) boxes.push(rect);
        const leaving = state.old ? state.old.a * going(state.a) : 0;
        if (leaving > 0) write(view, spec, state.old, leaving * zoom);
        state.last = null;
        if (state.way < 0 || !list[state.way]) continue;
        const { style, text, more: under } = list[state.way];
        const start = view.X(at.x) + (at.dx || 0), x = start + shift(view, spec, at, text, style) + (at.right ? at.w - view.width(text, style) : 0), y = view.Y(at.y) + lift(at, text);
        // The values that fit after the name, on the same line.
        const values = [];
        let end = x + view.width(text, style);
        for (const more of under ? [] : spec.more || []) {
          // A value may have shorter ways to say itself, for where the longer ones do not fit.
          const reads = more.ways || [more.text], place = s + text;
          if (!more.keep?.() || state.kept !== place) state.from = 0;
          state.kept = place;
          for (let k = more.ways ? state.from : 0; k < reads.length; k++) {
            const value = reads[k](view);
            if (!value) continue;
            const vs = more.style || STYLES.value, vw = view.width(value, vs);
            const right = more.right ? start + at.w - vw - space[0] : end + space[2];
            const most = more.widest ? Math.max(vw, view.width(more.widest(), vs)) : vw;
            if (right < end + space[1] || right + most > start + at.w + 0.5) continue;
            if (more.ways) state.from = k;
            values.push([value, right, vs, typeof more.quiet === 'function' ? more.quiet() : more.quiet]);
            if (!more.right) end = right + vw;
            break;
          }
        }
        // A name goes out as it slides under a panel or over the edge: it is never left cut in half.
        state.last = { text, under, style, x: view.left + x / s, y: view.top + y / s, end: end - x, values: values.map(([value, left, vs, quiet]) => [value, left - x, vs, quiet]) };
        write(view, spec, state.last, coming(state.a) * zoom);
        const alpha = Math.max(coming(state.a), leaving) * zoom * view.clear(x, y, view.width(text, style));
        const seen = alpha > 0 && y > -LEAD && y < view.h + LEAD;
        ends[spec.id] = view.left + end / s;
        // Names that can be read in place this frame: the board does not pin a second copy of them.
        if (seen && alpha > 0.4 && x >= 0 && x < view.w && y >= 0 && y < view.h) shown[spec.id] = 1;
        if (seen && alpha > 0.4) written.push({ id: spec.id, x: view.left + (x - space[0]) / s, y: view.top + (y - LEAD / 2) / s, w: ((under ? wide(view, list[state.way]) : end - x) + 2 * space[0]) / s, h: (under ? 2 : 1) * LEAD / s });
      }
      ends.shown = shown;
      view.ctx.globalAlpha = 1;
      view.first = false;
      return ends;
    },
  };
}
