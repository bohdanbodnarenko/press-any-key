// Quick sanity run of the lead's draft: build, power on, run a few hand-assembled instructions.
import { buildLantern } from './machine.js';
import { GATE_TT } from './gates.js';
const t0 = Date.now();
const { nl, probes: P } = buildLantern();
console.log('gates', nl.nGates, 'nets', nl.nNets, 'build ms', Date.now() - t0);
const val = new Uint8Array(nl.nNets); val[1] = 1;
for (const q of nl.latchQb) val[q] = 1;
let changed = []; const inCh = new Uint8Array(nl.nNets);
function set(n, v) { if (val[n] !== v) { val[n] = v; if (!inCh[n]) { inCh[n] = 1; changed.push(n); } } }
const stamp = new Int32Array(nl.nGates); let st = 0, evals = 0, time = 0;
const frozen = new Uint8Array(nl.nNets); // during power-on the latch outputs are held, so the cross-coupled pairs cannot chase each other
function step() {
  st++; const q = [];
  for (const n of changed) { inCh[n] = 0; for (let k = nl.foStart[n]; k < nl.foStart[n + 1]; k++) { const g = nl.fo[k]; if (stamp[g] !== st) { stamp[g] = st; q.push(g); } } }
  evals += q.length; const flip = [];
  for (const g of q) { let idx = 0; for (let k = nl.gInStart[g], j = 0; k < nl.gInStart[g + 1]; k++, j++) idx |= val[nl.gIn[k]] << j; if (((GATE_TT[nl.gType[g]] >> idx) & 1) !== val[nl.gOut[g]] && !frozen[nl.gOut[g]]) flip.push(nl.gOut[g]); }
  changed = []; for (const o of flip) { val[o] ^= 1; inCh[o] = 1; changed.push(o); }
  time++;
}
const mem = new Uint8Array(0x20000); const dv = new DataView(mem.buffer);
const bus = (a) => { let v = 0; for (let i = 0; i < a.length; i++) if (val[a[i]]) v += 2 ** i; return v; };
function refreshMem() { const a = bus(P.addr); const w = dv.getUint32(a & 0x1fffc, true); for (let i = 0; i < 32; i++) set(P.mrd[i], (w >>> i) & 1); }
let maxSettle = 0;
function settle() { let n = 0; for (;;) { refreshMem(); if (!changed.length) break; step(); if (++n > 5000) throw new Error('no settle'); } if (n > maxSettle) maxSettle = n; return n; }
// power on: every gate evaluated once
for (const q of nl.latchQ) frozen[q] = 1;
for (const q of nl.latchQb) frozen[q] = 1;
for (let i = 2; i < nl.nNets; i++) { inCh[i] = 1; changed.push(i); }
settle();
frozen.fill(0);
for (let i = 2; i < nl.nNets; i++) if (!inCh[i]) { inCh[i] = 1; changed.push(i); }
console.log('power-on settle', settle());
function cycle() {
  set(P.phi1, 1); const s1 = settle(); set(P.phi1, 0); settle();
  set(P.phi2, 1); const s2 = settle();
  const stb = bus(P.wstb), a = bus(P.addr);
  if (stb && ((a >>> 16) & 3) === 1) { const w = bus(P.wl); for (let l = 0; l < 4; l++) if ((stb >> l) & 1) mem[(a & 0x1fffc) + l] = (w >>> (8 * l)) & 255; }
  set(P.phi2, 0); settle();
  return [s1, s2];
}
function instr() { let n = 0; do { cycle(); n++; } while (bus(P.sb) !== 0); return n; }
const reg = (r) => (r ? bus(P.reg[r]) : 0);
// program (hand-assembled):
const prog = [
  0x06100513, // addi a0, zero, 0x61      a0 = 'a'
  0xfe050293, // addi t0, a0, -32         t0 = 0x41
  0x00329313, // slli t1, t0, 3           t1 = 0x208
  0x000203b7, // lui  t2, 0x20            t2 = 0x20000 (VRAM)
  0x0ff00e13, // addi t3, zero, 255
  0x01c38023, // sb   t3, 0(t2)           VRAM[0] = 0xff
  0x00010eb7, // lui  t4, 0x10            t4 = 0x10000 (RAM)
  0x006ea223, // sw   t1, 4(t4)
  0x004eaf03, // lw   t5, 4(t4)           t5 = 0x208
  0x00531463, // bne  t1, t0, +8          taken
  0x00100f93, // addi t6, zero, 1         skipped
  0x40628fb3, // sub  t6, t0, t1          t6 = 0x41 - 0x208
  0x008000ef, // jal  ra, +8
  0x00000013, // nop (skipped)
  0x405fdf93, // srai t6, t6, 5
  0x000306b7, // lui  a3, 0x30
  0x0046a703, // lw   a4, 4(a3)           CYC
];
prog.forEach((w, i) => dv.setUint32(i * 4, w, true));
let cycles = 0; const t1 = Date.now();
for (let i = 0; i < 16; i++) cycles += instr();
const ms = Date.now() - t1;
const exp = { 10: 0x61, 5: 0x41, 6: 0x208, 7: 0x20000, 28: 255, 29: 0x10000, 30: 0x208, 1: 0x34, 31: ((0x41 - 0x208) >> 5) >>> 0, 13: 0x30000 };
let ok = true;
for (const r in exp) { const v = reg(+r); if (v !== exp[r]) { ok = false; console.log('x' + r, 'got', v.toString(16), 'want', exp[r].toString(16)); } }
const v0 = []; for (let j = 0; j < 8; j++) v0.push(val[P.vram[j]]);
if (v0.join('') !== '11111111') { ok = false; console.log('vram[0] bits', v0.join('')); }
const cycRead = reg(14);
console.log('pc', bus(P.pc).toString(16), 'cycles', cycles, 'cyc reg', bus(P.cycb), 'cyc read', cycRead, 'max settle', maxSettle, 'evals/cycle', Math.round(evals / cycles), 'ms', ms);
console.log(ok ? 'SMOKE OK' : 'SMOKE FAILED');
