// One slow, unbroken way of the camera, a frame at a time: the pull-back at the end of the tour, and the dive.
// (The shell's own flights are short: T.motion.camMax.)
//
// createGlide(() => camera) -> { active, start({ to, about, ms, lead, back, done }), stop(), step(now) }
//   to      the view { x, y, s } it ends on, or a function for it: then a window that changes its size, a phone that is turned,
//           does not take the camera away. The way is over at once, at the view as it is in the new window
//   about   the point of the drawing it is about: it goes straight across the window from where it is seen
//           at the start to where it is seen at the end
//   lead    the share of the time in which it does that, 0..1 (1 without it)
//   back    the way from `to` to here, backwards: what is about stays where it is seen until the last share of the time
//   done(arrived)  false: somebody else took the camera. It is given up at once and for good.
// Every step puts the camera exactly somewhere. If it is anywhere else at the next one, or held, or moving,
// then the reader has it, however little it was moved.
import { T } from '../ui/tokens.js';

export const WHOLE_PAD = T.space[3]; // px around the whole machine, as in the shell
export const middleOf = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
export const viewNow = (cam) => ({ x: cam.x, y: cam.y, s: cam.s });
/** Close enough to a view to go on from it. */
export const near = (cam, v) => Math.abs(cam.s / v.s - 1) < 0.02 && Math.hypot(cam.x - v.x, cam.y - v.y) * cam.s < T.space[1];
const ease = (f) => f * f * (3 - 2 * f);

export function createGlide(camera) {
  let way = null;
  const end = (arrived) => { const { done } = way; way = null; if (done) done(arrived); };
  return {
    get active() { return !!way; },
    start(how) { way = { lead: 1, ...how, to: typeof how.to === 'function' ? how.to() : how.to, afresh: typeof how.to === 'function' && how.to, from: null }; },
    stop() { way = null; },
    step(now) {
      const cam = camera();
      if (!way || !cam) return;
      if (way.from && way.afresh && !cam.held && (cam.w !== way.w || cam.h !== way.h)) {
        cam.set(way.afresh());
        return end(true);
      }
      if (cam.held || (way.from && (cam.moving || cam.x !== way.last.x || cam.y !== way.last.y || cam.s !== way.last.s))) return end(false);
      const { to, about, ms, lead, back } = way;
      if (!way.from) {
        const seen = (v) => ({ x: (about.x - v.x) * v.s, y: (about.y - v.y) * v.s });
        Object.assign(way, { from: viewNow(cam), t0: now, w: cam.w, h: cam.h });
        Object.assign(way, { a: seen(way.from), b: seen(to) });
      }
      const f = Math.min(1, (now - way.t0) / ms), g = back ? 1 - ease(Math.min(1, (1 - f) / lead)) : ease(Math.min(1, f / lead)), s = way.from.s * (to.s / way.from.s) ** ease(f);
      cam.set(f === 1 ? to : { x: about.x - (way.a.x + (way.b.x - way.a.x) * g) / s, y: about.y - (way.a.y + (way.b.y - way.a.y) * g) / s, s });
      way.last = viewNow(cam);
      if (f === 1) end(true);
    },
  };
}
