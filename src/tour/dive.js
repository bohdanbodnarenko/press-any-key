// The dive: one unbroken way of the camera from the whole machine into the last key's letter, to one of its
// dots, to the four gates that keep that dot, and to the transistor that holds it lit now. No words on the way;
// the shell says one line at the end.
//
// createDive({ runtime, places, glide, wait, calm, told, plan, words, shell, touring, leave }) -> { start(at), step(), end(up), state, plan }
//   start(at)   at: { x, y } in the drawing, for a double-click; the dot nearest to it. False, and nothing
//               happens, when it is not on the letter, or no dot of the letter is lit
//   draw(ctx, cam, frame)   a frame around the transistor, once it is reached
//   holds()     at the bottom: does that transistor keep a lit dot of the key lit now?
//   step()      once a frame, before glide.step()
//   end(up)     up: slowly back to the whole machine, and at once when it is on its way already; else the
//               camera stays where it is
//   state       null, 'down', 'there' after a moment's rest at the bottom, 'up'
// With less motion it is three still pictures: the letter, the dot's four gates, the transistor.
import { T } from '../ui/tokens.js';
import { middleOf, viewNow, WHOLE_PAD } from './glide.js';

const DOWN = 8000, AIM = 0.45; // ms of the way; the dot is in the middle of the window after this share of it
const UP = 2500; // ms of the way back
const REST = 1000; // ms at the bottom before "Come back up"
const PATIENCE = 120; // frames
const STILL = 1800; // ms for each still picture
const BUTTON = T.space[1] + T.size.hit, CLEAR = T.space[6]; // px: "Come back up" stands over the lower edge of the free window; what stays empty above it

export function createDive({ runtime, places, glide, wait, calm, told, plan, words, shell, touring, leave }) {
  const { netlist, accent, gm: { probes } } = runtime, val = runtime.getVal();
  let dive = null; // { state: 'home' | 'down' | 'rest' | 'there', plan, holder: the transistor's box, about, view(), seen: 0..1, frames, cancel, last }

  const latchOf = (x, y) => probes.vram[((y << 4) | (x >> 3)) * 8 + 7 - (x & 7)];
  /** The lit dot of the letter nearest to (x, y), in dots; null when none is. */
  function litDot({ glyph: g, rows }, x, y, lit) {
    let best = null, least = Infinity;
    for (let dy = g.y; dy < g.y + g.h; dy++) for (let dx = g.x; dx < g.x + g.w; dx++) {
      const far = Math.hypot(dx - x, dy - y);
      if (far < least && (lit ? val[latchOf(dx, dy)] : (rows[dy - g.y] >> (7 - dx + g.x)) & 1)) { least = far; best = { x: dx, y: dy }; }
    }
    return best;
  }

  function start(at) {
    const app = shell(), p = plan();
    if (!app || !p) return false;
    const g = p.glyph, { box, target: letter } = places.letter(g), unit = box.w / g.w;
    if (at && (at.x < box.x || at.y < box.y || at.x >= box.x + box.w || at.y >= box.y + box.h)) return false;
    const from = at ? { x: g.x + (at.x - box.x) / unit - 0.5, y: g.y + (at.y - box.y) / unit - 0.5 } : p;
    if (!touring() && !litDot(p, from.x, from.y, true)) return false;
    end(false);
    const left = leave(); // the shell takes the camera home from the tour's end; the dive begins there
    // After the tour the reader's own screen is still being written for a few frames: the dot is known, its latch not yet.
    const dot = litDot(p, from.x, from.y, !left), latch = latchOf(dot.x, dot.y), gate = netlist.driver[latch], cam = app.camera;
    dive = { state: 'home', plan: p, latch, gate, seen: 0, frames: 0, cancel: null, last: null };
    if (calm()) stills([letter, places.latch(dot.x, dot.y).target, view]);
    else if (!left) {
      const f = cam.free, l = middleOf(box), o = cam.worldToScreen(l.x, l.y);
      const seen = o.x > f.x && o.y > f.y && o.x < f.x + f.w && o.y < f.y + f.h && cam.s <= cam.viewOf(letter).s * 1.2;
      if (!seen) app.flyTo(places.home, { pad: WHOLE_PAD });
    }
    told();
    return true;
  }
  /** The transistor that keeps the latch where it is, from the gate's inputs now. */
  function holder() {
    const { gate } = dive, inputs = Array.from(netlist.gIn.slice(netlist.gInStart[gate], netlist.gInStart[gate + 1]), (net) => val[net] & 1);
    return places.holder(gate, inputs);
  }
  // The scale of the tour's look at four switches, with that one in the middle of the free window; but as much
  // higher as it takes to keep the whole gate, the words under it clear of the button, while its top is in view.
  function view() {
    const { w, h } = places.transistor(dive.gate).target, body = places.body(dive.gate), cam = shell().camera, f = cam.free;
    const about = middleOf((dive.holder = holder())), v = cam.viewOf({ x: about.x - w / 2, y: about.y - h / 2, w, h }), onScreen = (y) => (y - v.y) * v.s + cam.h / 2;
    const over = onScreen(body.y + body.h) - (f.y + f.h - BUTTON - CLEAR), above = onScreen(body.y) - f.y - T.space[1];
    return { ...v, y: v.y + Math.max(0, Math.min(over, above)) / v.s };
  }
  const holds = () => !!dive && (dive.state === 'rest' || dive.state === 'there') && !!(val[dive.latch] && accent[dive.latch]);
  function stills(list) {
    dive.cancel = wait(() => {
      const app = shell();
      dive.cancel = null;
      if (dive.last && !stays(app.camera)) return end(false);
      if (!list.length) return rest();
      dive.state = 'down';
      app.flyTo(list.shift());
      dive.last = viewNow(app.camera);
      stills(list);
    }, dive.last ? STILL : 0);
  }
  const stays = (cam) => !cam.held && !cam.moving && cam.x === dive.last.x && cam.y === dive.last.y && cam.s === dive.last.s;
  function rest() {
    const app = shell();
    app.flyTo(viewNow(app.camera)); // the shell learns what is framed. Not dive.view: the free part of the window may have changed
    Object.assign(dive, { state: 'rest', last: viewNow(app.camera) });
    dive.cancel = wait(() => { dive.cancel = null; dive.state = 'there'; told(); }, REST);
    told();
  }
  function draw(ctx, cam, { dt, reduced }) {
    if (dive.state !== 'rest' && dive.state !== 'there') return;
    dive.seen = reduced ? 1 : Math.min(1, dive.seen + (dt * 1000) / T.motion.base);
    const { x, y, w, h } = dive.holder, at = cam.worldToScreen(x, y), pad = T.space[2];
    ctx.globalAlpha = dive.seen;
    ctx.strokeStyle = T.color.accent; // it keeps a dot of the key
    ctx.lineWidth = T.stroke.bold;
    ctx.beginPath();
    ctx.roundRect(at.x - pad, at.y - pad, w * cam.s + 2 * pad, h * cam.s + 2 * pad, T.radius[1]);
    ctx.stroke();
    if (holds()) say(ctx, cam, at.x + (w * cam.s) / 2);
    ctx.globalAlpha = 1;
  }
  /** What this switch does, under its gate and over the button: only while the wires say so. */
  function say(ctx, cam, middle) {
    const line = words(dive.plan), body = places.body(dive.gate), f = cam.free, size = T.type.size[2], pad = T.space[1], tall = size + 2 * pad;
    ctx.font = `${size}px ${T.type.sans}`;
    const wide = ctx.measureText(line).width, x = Math.max(f.x + pad, Math.min(middle - wide / 2, f.x + f.w - wide - pad));
    const y = Math.min(cam.worldToScreen(body.x, body.y + body.h).y + (CLEAR - tall) / 2, f.y + f.h - BUTTON - pad - tall);
    ctx.fillStyle = T.color.ground;
    ctx.fillRect(x - pad, y, wide + 2 * pad, tall);
    ctx.fillStyle = T.color.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(line, x, y + tall / 2);
  }
  function step() {
    const cam = shell().camera;
    if (dive.state === 'home' && !calm()) {
      if (cam.held) return end(false);
      if (dive.frames++ < 2 || cam.moving) return; // the shell's flight home comes first
      if (!val[dive.latch] && dive.frames < PATIENCE) return; // the screen is still being written
      dive.state = 'down';
      shell().flyTo(viewNow(cam)); // no motion: from now on the shell does not go back to what it framed before
      const to = view();
      glide.start({ to, about: middleOf(dive.holder), ms: DOWN, lead: AIM, done: (arrived) => (arrived ? rest() : end(false)) });
    } else if (dive.last && !stays(cam)) end(false); // the reader goes on from here
  }
  function end(up) {
    if (!dive) return;
    const cam = shell().camera, slow = up && dive.state !== 'up' && !calm();
    if (dive.cancel) dive.cancel();
    glide.stop();
    if (slow) {
      Object.assign(dive, { state: 'up', cancel: null, last: null });
      // The way down, backwards: about the switch and not the letter's middle, which is far outside the window here.
      glide.start({ to: cam.viewOf(places.home, WHOLE_PAD), about: middleOf(dive.holder), ms: UP, lead: AIM, back: true, done: (arrived) => { dive = null; if (arrived) shell().flyTo(places.home, { pad: WHOLE_PAD }); told(); } });
    } else {
      dive = null;
      if (up) shell().flyTo(places.home, { pad: WHOLE_PAD });
    }
    told();
  }
  return { start, draw, step, end, holds, get plan() { return dive && dive.plan; }, get state() { return dive && (dive.state === 'there' || dive.state === 'up' ? dive.state : 'down'); } };
}
