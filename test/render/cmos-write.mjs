// A write to the screen, stepped gate by gate: is every transistor picture true at every step? node test/render/cmos-write.mjs
// The picture says two things: the output's own value, and with "1→0" the value its inputs drive it to. So one gate delay
// later the output must be what the picture said, for every gate of the machine and above all for the four of each pixel.
// One exception is allowed and counted: a step that begins a clock phase moves the clock and its gates together. Then the
// gate must have been settled before, stand on the clock wire itself, and agree with its inputs again after the step.
import assert from 'node:assert/strict';
import { createRuntime } from '../../src/runtime.js';
import { GATE_DEFS, GATE_TT } from '../../src/gates.js';
import { railOf } from '../../src/render/cmos/draw.js';
import { layoutGate } from '../../src/render/cmos/layout.js';
import { programSource } from '../../programs/load.mjs';

const rails = GATE_DEFS.map((def) => Array.from({ length: 1 << def.nIn }, (_, bits) => railOf(layoutGate(def), bits))); // what the drawing shows
rails.forEach((row, type) => row.forEach((rail, bits) => assert.equal(rail, (GATE_TT[type] >> bits) & 1)));
const rt = createRuntime({ programs: { boot: { source: programSource('boot') } }, start: 'boot' }), N = rt.netlist, val = rt.getVal();
const cellOf = new Map(); // gate -> pixel, for the gates whose output is a pixel or stands in a ring with one
const cells = new Set(rt.gm.machine.vram.flat());
const driver = new Int32Array(N.nNets).fill(-1);
for (let g = 0; g < N.nGates; g++) driver[N.gOut[g]] = g;
const inputs = (g) => N.gIn.subarray(N.gInStart[g], N.gInStart[g + 1]);
for (const q of cells) { // Q's NAND, the other one of the pair, and the two that let the data in
  const a = driver[q], b = [...inputs(a)].map((n) => driver[n]).find((g) => g >= 0 && inputs(g).includes(q));
  for (const g of [a, b, ...[...inputs(a), ...inputs(b)].map((n) => driver[n])]) cellOf.set(g, q);
}
const railNow = (g) => { let bits = 0; inputs(g).forEach((n, i) => { bits |= val[n] << i; }); return rails[N.gType[g]][bits]; };
rt.key(97);
const store = rt.program.labels.tour_store;
const clocked = new Set(rt.gm.machine.clocks);
let steps = 0, moved = 0, late = 0, lateCells = 0, untrue = [], turned = new Set(), first = null;
const said = new Uint8Array(N.nGates);
for (let write = 0, tries = 0; write < 3 && tries < 40; tries++) {
  assert.ok(rt.runUntil((r) => r.gm.pc === store && r.gm.state === 2 && r.gm.phaseElapsed === 0, 60000), 'the program stores into the screen');
  const before = new Map([...cells].map((q) => [q, val[q]])), at = turned.size;
  rt.stepDelay();
  for (let i = 0; i < 600 && rt.gm.state === 2 || i < 40; i++) {
    const was = rt.gm.time, old = val.slice();
    for (let g = 0; g < N.nGates; g++) { said[g] = railNow(g); if (said[g] !== val[N.gOut[g]]) { late++; if (cellOf.has(g)) { lateCells++; first ??= { gate: g, step: i, tries }; } } }
    rt.stepDelay(); steps++;
    for (let g = 0; g < N.nGates; g++) {
      const out = val[N.gOut[g]];
      if (out === said[g]) continue;
      if (old[N.gOut[g]] === said[g] && out === railNow(g) && [...inputs(g)].some((n) => clocked.has(n) && val[n] !== old[n])) moved++;
      else untrue.push({ gate: g, cell: cellOf.has(g), step: i, waited: rt.gm.time - was, phase: rt.gm.phaseIndex });
    }
  }
  for (const [q, v] of before) if (val[q] !== v) turned.add(q);
  if (turned.size > at) write++;
}
console.log(`${steps} steps, ${turned.size} pixels turned, ${late} late outputs, ${lateCells} of them in ${cellOf.size} pixel gates; first`, first);
console.log('moved with the clock', moved, '· untrue', untrue.length, 'in pixels', untrue.filter((u) => u.cell).length, untrue.slice(0, 6));
assert.ok(turned.size > 0 && lateCells > 0, 'a pixel was written');
assert.equal(untrue.length, 0, 'every output becomes what its picture said');
