// A machine with a tour in Node, wired the way src/main.js does it, without a drawing.
import { createRuntime } from '../../src/runtime.js';
import { createTour } from '../../src/tour/tour.js';
import { TOUR_TEXT } from '../../src/tour/text.js';
import { STR } from '../../src/strings.js';
import { createPlaces } from '../../src/render/board-places.js';
import { programSource } from '../../programs/load.mjs';

Object.assign(STR.en, TOUR_TEXT.en);
Object.assign(STR.uk, TOUR_TEXT.uk);

export const BOOT = programSource('boot');

/** The boot program without its line `addi t1, zero, 9` before the subtraction: the adder's upper carries
    are up already when the key arrives, and only the key's reach travels. */
const LINE = /    addi t1, zero, 9 .*\n(tour_index:\ntour_ascii_index:\n    addi t0, a0, -32\n)/;
if (!LINE.test(BOOT)) throw new Error('the boot program no longer rests the adder before tour_index');
export const CARRIES_UP = BOOT.replace(LINE, '$1    addi t1, zero, 9\n');

export function machine({ source = BOOT, calm = true, slice = Infinity } = {}) {
  const rt = createRuntime({ programs: { boot: { source }, automaton: { source: programSource('automaton') } }, start: 'boot' });
  const timers = [];
  let clock = 0; // ms, a frame at a time
  const scene = { places: createPlaces(rt.netlist) };
  const tour = createTour({
    runtime: rt, scene,
    options: {
      calm: () => calm,
      now: () => clock,
      slice, wait: (fn) => { timers.push(fn); return () => { const i = timers.indexOf(fn); if (i >= 0) timers.splice(i, 1); }; },
    },
  });
  const frames = (n) => { for (let i = 0; i < n; i++) { while (timers.length) timers.shift()(); rt.transport.tick(1 / 60); clock += 1000 / 60; } };
  return {
    rt, tour, scene, frames, travels: source !== CARRIES_UP,
    /** A finger: down, a few frames, up, a few frames. */
    press(key, hold = 4, after = 20) {
      rt.key(typeof key === 'number' ? key : key.charCodeAt(0));
      frames(hold);
      rt.key(0);
      frames(after);
    },
    /** One turn of the page: what was put off is done. False when nothing was. */
    turn() { const fn = timers.shift(); if (fn) fn(); return !!fn; },
    /** Frames until the tour has arrived at its stop; returns how many seconds of play that took. */
    playOut(max = 1200) {
      let n = 0;
      while (tour.busy && n < max) { frames(1); n++; }
      if (tour.busy) throw new Error('the stop never arrived');
      return n / 60;
    },
  };
}

/** Everything the drawing shows and the machine keeps, for comparing two visits to one moment. */
export function wires(rt) {
  const { gm } = rt;
  return {
    values: rt.getVal().slice(), accent: rt.accent.slice(), ram: rt.mem.slice(0x10000),
    phase: gm.phaseIndex, elapsed: gm.phaseElapsed, cyc: gm.cyc, pc: gm.pc,
  };
}
