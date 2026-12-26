// Test hooks for tools/verify, exactly as tools/verify/PAGE-HOOKS.md specifies.
//
// installVerifyHooks() runs before the machine exists, so that the harness finds the object at
// DOMContentLoaded; connect() fills it in when the page is alive.
import { T } from './ui/tokens.js';

const LEVELS = ['machine', 'processor', 'adder', 'gate', 'transistor', 'pixel'];
const TEXT_MIN = 4.5, MARK_MIN = 3;

export function installVerifyHooks() {
  let live = null;
  let done;
  const ready = new Promise((resolve) => { done = resolve; });
  const hooks = (window.pressAnyKeyVerify = {
    ready,
    positions: LEVELS,
    goTo: (id) => ready.then(() => live.goTo(id)),
    readState: () => (live ? live.readState() : { camera: { x: 0, y: 0, scale: 1 } }),
    takeFrameWork: () => (live ? live.app.takeFrameWork() : []),
    /** Frames since the page opened: with the drawing painted, and without because it could not have changed. */
    frames: () => (live ? { painted: live.app.still.painted, skipped: live.app.still.skipped } : { painted: 0, skipped: 0 }),
    contrastSamples: () => (live ? live.contrastSamples() : []),
  });

  return function connect({ app, runtime, scene, tour }) {
    window.pressAnyKeyApp = { app, runtime, scene, tour };
    const boxes = places({ runtime, scene });
    const frame = () => new Promise(requestAnimationFrame);
    // Drawn, and every fade over: the cross-fade of reduced motion, panels coming in. (A key cap that
    // breathes for ever is not waited for.)
    const fades = () => document.getAnimations().filter((a) => a.playState !== 'finished' && Number.isFinite(a.effect.getComputedTiming().endTime));
    async function shown() {
      // The first flight away from the opening brings the controls out, and the page then frames the same place again:
      // the first flight ends early, a second one goes on. So the camera itself is asked whether it has arrived.
      do await frame(); while (app.camera.moving);
      await frame();
      for (let list = fades(); list.length; list = fades()) await Promise.allSettled(list.map((a) => a.finished));
      await frame();
    }
    live = {
      app,
      async goTo(id) {
        if (!(id in boxes)) throw new Error(`no such position: ${id}`);
        if (id === 'machine') await app.goHome();
        else {
          app.explore();
          await app.flyTo(boxes[id]());
        }
        await shown();
      },
      readState() {
        const c = app.camera, s = runtime.transport.status();
        return {
          camera: { x: c.x, y: c.y, scale: c.s },
          playing: runtime.transport.playing, cycle: s.cycle, pc: s.pc, mode: s.mode,
          tour: tour.active ? tour.index : null,
        };
      },
      contrastSamples: () => samples({ app, runtime }),
    };
    if (tour.verify) hooks.tour = { stops: tour.verify.stops, read: () => tour.verify.read(), next: async () => { const out = await tour.verify.next(); await shown(); return out; } };
    app.ready.then(done);
  };
}

/** Where each position is: the drawing's own named places first, else worked out from the netlist. */
function places({ runtime, scene }) {
  const { netlist, gm } = runtime;
  const list = netlist.blockList || [];
  const block = (id) => list.find((b) => b.id === id || String(b.id).endsWith('.' + id)) || netlist.blocks;
  const named = (id, make) => () => {
    const p = scene.places && scene.places[id];
    const box = typeof p === 'function' ? p() : p;
    return box && box.w ? box : make();
  };
  const around = (b, w, h) => ({ x: b.x + b.w / 2 - w / 2, y: b.y + b.h / 2 - h / 2, w, h });
  const gate = () => {
    // The gate nearest the middle of the adder.
    const b = block('adder'), cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    let best = 0, near = Infinity;
    for (let g = 0; g < netlist.nGates; g++) {
      const d = Math.hypot(netlist.gX[g] + 2 - cx, netlist.gY[g] + 2 - cy);
      if (d < near) { near = d; best = g; }
    }
    return { x: netlist.gX[best], y: netlist.gY[best], w: 4, h: 4 };
  };
  const pixel = () => {
    // A lit latch of the screen when there is one: the prompt or the reader's own letters.
    const a = netlist.arrays.find((x) => x.id === 'vram' || String(x.id).includes('vram'));
    const val = runtime.getVal();
    let at = Math.max(0, a.qNet.findIndex((net) => val[net]));
    return { x: a.x + (at % a.cols) * a.cw, y: a.y + Math.floor(at / a.cols) * a.ch, w: a.cw, h: a.ch };
  };
  
  return {
    machine: () => scene.home,
    processor: named('processor', () => block('processor')),
    adder: named('adder', () => block('adder')),
    gate: () => around(gate(), 36, 24),
    transistor: gate,
    pixel: () => { const p = pixel(); return around(p, p.w * 3, p.h * 3); },
  };
}

/** Solid pairs only: shapes and fills, whose colour does not depend on how glyph edges are smoothed. */
const LOOKS = 8; // the machine runs while it is looked at: a point must hold its colour this many frames
async function samples({ app, runtime }) {
  const out = [];
  const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const scene = document.querySelector('#scene');
  const dpr = scene.width / innerWidth;
  // Text: find a full-ink pixel inside a control by drawing its words again is not honest; use the
  // solid play/pause shape for a control and the drawing's own pixels for signals.
  const play = document.querySelector('.play');
  if (play && play.offsetWidth && !document.documentElement.hasAttribute('data-quiet')) {
    const r = play.getBoundingClientRect(), y = r.top + r.height / 2;
    const paused = !runtime.transport.playing;
    out.push({ label: 'Play control', foreground: [r.left + r.width / 2 + (paused ? 0 : 3), y], background: [r.left + r.width / 2, r.top + 6], min: MARK_MIN });
  }
  const f = app.camera.free;
  probe.canvas.width = Math.max(1, Math.round(f.w));
  probe.canvas.height = Math.max(1, Math.round(f.h));
  const { width, height } = probe.canvas, looks = [];
  for (let i = 0; i < LOOKS; i++) {
    await new Promise(requestAnimationFrame);
    probe.drawImage(scene, f.x * dpr, f.y * dpr, f.w * dpr, f.h * dpr, 0, 0, width, height);
    looks.push(probe.getImageData(0, 0, width, height).data);
  }
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const solid = (want) => {
    // A 3x3 patch of one colour, so that rounding cannot land on an edge.
    for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) {
      let ok = true;
      for (let j = -1; ok && j < 2; j++) for (let i = -1; ok && i < 2; i++) {
        const at = ((y + j) * width + x + i) * 4;
        ok = looks.every((data) => Math.abs(data[at] - want[0]) + Math.abs(data[at + 1] - want[1]) + Math.abs(data[at + 2] - want[2]) < 9);
      }
      if (ok) return [f.x + x + 0.5, f.y + y + 0.5];
    }
    return null;
  };
  const ground = solid(rgb(T.color.ground)) || solid(rgb(T.color.ink1));
  for (const [label, colour, min] of [['A signal that is on', T.color.light, MARK_MIN], ['The followed key', T.color.accent, TEXT_MIN]]) {
    const at = ground && solid(rgb(colour));
    if (at) out.push({ label, foreground: at, background: ground, min });
  }
  return out;
}
