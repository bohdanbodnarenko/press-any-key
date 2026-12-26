// For a reader who looks around alone: the nearest of the places the last key's bits have been in.
import { carryGate } from './proof.js';

/** Each place with the stop that tells of it. The line that asks and the fetch are not among them: the key was
    not there. */
const passed = (netlist, places) => ({
  switch: () => places.switch().focus, load: () => places.a0, carry: () => places.adder,
  gate: (p) => places.gate(carryGate(netlist, p.from)).focus, store: () => places.port,
  latch: (p) => places.latch(p.x, p.y).focus, pixel: (p) => places.letter(p.glyph).box,
});

/** plan() is null when there is nothing to say. about(id, plan): { index, title, key, go } of a stop.
    -> nearest(view): for a view { x, y, s } of the window, or for the camera, null or
         { id, index, title, key, go(), box, inView, x, y, away }
       go()     flies there and opens that stop
       box      the place, in the drawing
       inView   some of it is in the free part of the window
       x, y     from the middle of that part towards the place, a vector of length 1; 0, 0 when it is in the middle
       away     px from the middle to its edge
    A place so large that it fills the window is passed over for a smaller one. Anywhere on the screen it is the
    letter, though the adder may be nearer: the letter is what the reader looks for there. */
export function createNearest({ netlist, places, plan, shell, about }) {
  const PLACES = Object.entries(passed(netlist, places));
  return function nearest(view) {
    const p = plan(), app = shell();
    if (!p || !app) return null;
    const cam = app.camera, v = view || cam, f = cam.free, w = f.w / v.s / 2, h = f.h / v.s / 2;
    const mx = v.x + (f.x + f.w / 2 - cam.w / 2) / v.s, my = v.y + (f.y + f.h / 2 - cam.h / 2) / v.s;
    const { screen } = places, onScreen = mx >= screen.x && my >= screen.y && mx < screen.x + screen.w && my < screen.y + screen.h;
    let best = null;
    for (const [id, place] of PLACES) {
      if (onScreen && id !== 'pixel' && id !== 'latch') continue;
      const box = place(p), right = box.x + box.w, foot = box.y + box.h;
      const dx = mx < box.x ? box.x - mx : mx > right ? right - mx : 0, dy = my < box.y ? box.y - my : my > foot ? foot - my : 0;
      const fills = box.x <= mx - w && box.y <= my - h && right >= mx + w && foot >= my + h, far = Math.hypot(dx, dy), size = box.w * box.h;
      if (best && (fills !== best.fills ? fills : far > best.far || (far === best.far && size >= best.size))) continue;
      best = { id, box, fills, far, size, dx, dy };
    }
    const { id, box, far, dx, dy } = best, to = far ? { x: dx / far, y: dy / far } : { x: 0, y: 0 };
    return { id, ...about(id, p), box, inView: Math.abs(dx) < w && Math.abs(dy) < h, ...to, away: far * v.s };
  };
}
