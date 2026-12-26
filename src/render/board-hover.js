// What a click would select, shown before the click: a thin outline round the part under the mouse, a soft
// band along a wire, and the hand for a cursor. Mouse only: a finger has no "before the click".
//
// A pick is made in a frame and only when the pointer or the view has changed since the last one. The page
// draws after every move of the pointer, so nothing here asks for a frame; while the pointer rests, one costs one
// comparison and one outline.
import { T } from '../ui/tokens.js';

const { color, radius } = T;
const PAD = 2; // px between a part and its outline
const BAND = 3; // px along a wire

export function createHover({ canvas, scene, netlist, quiet }) {
  const at = { x: 0, y: 0, over: false, down: false };
  const seen = { x: NaN, y: NaN, cx: NaN, cy: NaN, s: NaN };
  const stats = { picks: 0 };
  let pick = null, selected = null, cursor = '', byNet = null;

  const point = (e) => { at.x = e.clientX; at.y = e.clientY; at.over = e.pointerType === 'mouse'; };
  canvas.addEventListener('pointermove', (e) => { point(e); at.down = e.buttons !== 0; });
  canvas.addEventListener('pointerdown', (e) => { point(e); at.down = true; forget(); }); // the page's own cursor for a drag shows
  canvas.addEventListener('pointerup', () => { at.down = false; });
  canvas.addEventListener('pointercancel', () => { at.over = at.down = false; });
  canvas.addEventListener('pointerleave', () => { at.over = false; forget(); });

  const select = scene.setSelection;
  scene.setSelection = (part) => { selected = part; if (select) select(part); };

  function setCursor(name) {
    if (cursor === name) return;
    cursor = name;
    canvas.style.cursor = name;
  }
  function forget() {
    pick = null;
    seen.x = NaN;
    setCursor('');
  }

  /** The pieces of every net, made at the first wire that is pointed at. */
  function pieces() {
    if (byNet) return byNet;
    const { segNet, nNets } = netlist, start = new Uint32Array(nNets + 1), list = new Uint32Array(segNet.length);
    for (const net of segNet) start[net + 1]++;
    for (let i = 1; i <= nNets; i++) start[i] += start[i - 1];
    const fill = start.slice();
    for (let i = 0; i < segNet.length; i++) list[fill[segNet[i]]++] = i;
    return (byNet = { start, list });
  }

  function look(view) {
    const { x, y, s } = view.cam;
    if (at.x === seen.x && at.y === seen.y && x === seen.cx && y === seen.cy && s === seen.s) return;
    Object.assign(seen, { x: at.x, y: at.y, cx: x, cy: y, s });
    stats.picks++;
    const found = scene.pick(x + (at.x - view.w / 2) / s, y + (at.y - view.h / 2) / s, s);
    // The machine itself, and a part so large that all its edges are out of sight, are the ground one stands on.
    const b = found && found.bbox;
    const ground = !found || (found.kind === 'block' && (found.id === 'machine' ||
      (b.x < view.left && b.y < view.top && b.x + b.w > view.right && b.y + b.h > view.bottom)));
    pick = ground ? null : found;
    setCursor(pick ? 'pointer' : '');
  }

  function wire(ctx, view, net) {
    const { start, list } = pieces(), { segs } = netlist, { left, right, top, bottom, cam: { s } } = view;
    const X = (x) => (Math.max(left, Math.min(right, x)) - left) * s, Y = (y) => (Math.max(top, Math.min(bottom, y)) - top) * s;
    ctx.beginPath();
    let n = 0;
    for (let i = start[net]; i < start[net + 1]; i++) {
      const j = list[i] * 4, x1 = segs[j], y1 = segs[j + 1], x2 = segs[j + 2], y2 = segs[j + 3];
      if (Math.max(x1, x2) < left || Math.min(x1, x2) > right || Math.max(y1, y2) < top || Math.min(y1, y2) > bottom) continue;
      ctx.moveTo(X(x1), Y(y1));
      ctx.lineTo(X(x2), Y(y2));
      n++;
    }
    if (!n) { // neighbours that touch have no piece between them
      const b = pick.bbox;
      ctx.moveTo(X(b.x), Y(b.y));
      ctx.lineTo(X(b.x + b.w), Y(b.y + b.h));
    }
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalAlpha = 0.55;
    ctx.strokeStyle = color.text;
    ctx.lineWidth = BAND;
    ctx.stroke();
  }

  /** Call after the drawing, with the arguments of scene.draw. */
  function draw(ctx, cam, viewport) {
    if (!at.over) return;
    if (at.down || cam.moving || cam.held || quiet()) { if (pick || cursor) forget(); return; }
    const { w, h, dpr } = viewport, { s } = cam, left = cam.x - w / (2 * s), top = cam.y - h / (2 * s);
    const view = { cam, w, h, left, top, right: left + w / s, bottom: top + h / s };
    look(view);
    if (!pick || (selected && selected.id === pick.id && selected.kind === pick.kind)) return;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (pick.kind === 'net') wire(ctx, view, pick.id);
    else {
      const b = pick.bbox, x = (b.x - left) * s - PAD, y = (b.y - top) * s - PAD;
      ctx.beginPath();
      ctx.roundRect(x, y, b.w * s + 2 * PAD, b.h * s + 2 * PAD, Math.min(radius[0], (Math.min(b.w, b.h) * s) / 4 + PAD));
      ctx.strokeStyle = color.ground; // so that it can be seen on a lit cell too
      ctx.globalAlpha = 0.8;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.strokeStyle = color.text2;
      ctx.globalAlpha = 1;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();
  }

  return { draw, stats, get pick() { return pick; } };
}
