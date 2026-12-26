// The parts one could click in the present view, as a list: for a reader who goes from part to part with the keyboard.
//
// The list is made with the page's own pick, point by point, so it always agrees with a click.
const STEP = 16; // CSS px between two points asked
const LEAST = 16; // CSS px: a smaller part cannot carry a ring
const MOST = 400; // parts; where there are more, those nearest to the middle of the view

/**
 * partsInView(cam, viewport, pick) -> [{ id, kind, name, rect, bbox, pick }], from top to bottom and left to right.
 *   rect: in CSS px, cut to the free view (viewport.free or the whole canvas); bbox: the whole part, in world units.
 * It asks some thousands of points (up to a tenth of a second among gates): call it when the view has changed, not in a frame.
 * Left out: wires, which have no box to stand on, and whatever reaches past the view on all four sides.
 */
export function partsInView({ x, y, s }, { w, h, free }, pick) {
  const f = free || { x: 0, y: 0, w, h }, found = new Map();
  const left = x - w / (2 * s), top = y - h / (2 * s), right = f.x + f.w, bottom = f.y + f.h;
  for (let py = f.y + STEP / 2; py < bottom; py += STEP) {
    for (let px = f.x + STEP / 2; px < right; px += STEP) {
      const hit = pick(left + px / s, top + py / s, s);
      if (!hit || !hit.bbox || hit.kind === 'net' || hit.id === 'machine') continue;
      const key = hit.kind + ' ' + hit.id;
      if (found.has(key)) continue;
      const b = hit.bbox, x1 = (b.x - left) * s, y1 = (b.y - top) * s, x2 = x1 + b.w * s, y2 = y1 + b.h * s;
      const small = x2 - x1 < LEAST || y2 - y1 < LEAST, round = x1 < f.x && y1 < f.y && x2 > right && y2 > bottom;
      const rx = Math.max(f.x, x1), ry = Math.max(f.y, y1);
      found.set(key, small || round ? null : { id: hit.id, kind: hit.kind, name: hit.label, bbox: b, pick: hit,
        rect: { x: rx, y: ry, w: Math.min(right, x2) - rx, h: Math.min(bottom, y2) - ry } });
    }
  }
  const far = ({ rect: r }) => Math.hypot(r.x + r.w / 2 - f.x - f.w / 2, r.y + r.h / 2 - f.y - f.h / 2);
  let list = [...found.values()].filter(Boolean);
  if (list.length > MOST) list = list.sort((a, b) => far(a) - far(b)).slice(0, MOST);
  return list.sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
}
