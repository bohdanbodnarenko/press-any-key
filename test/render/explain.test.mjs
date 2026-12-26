// Everything that can be clicked must say in a plain sentence what it is and what it is doing now, in
// both languages, and what it says must agree with the wires.
//   node test/render/explain.test.mjs
import { strict as assert } from 'node:assert';
import { createRuntime } from '../../src/runtime.js';
import { STR, setLang, t } from '../../src/strings.js';
import { explain, isInstruction, EXPLAIN_TEXT } from '../../src/explain.js';
import { BOARD_TEXT } from '../../src/render/board-text.js';
import { PANEL_TEXT } from '../../src/panels/text.js';
import { disasm } from '../../src/isa.js';
import { decode } from '../../src/decode.js';
import { GATE_DEFS } from '../../src/gates.js';
import { gatePort } from '../../src/hdl.js';
import { layoutGate } from '../../src/render/cmos/layout.js';
import { createTransistors, outOf } from '../../src/render/board-transistors.js';
import { programSource } from '../../programs/load.mjs';

for (const lang of ['en', 'uk']) Object.assign(STR[lang], EXPLAIN_TEXT[lang], BOARD_TEXT[lang], PANEL_TEXT[lang]);
assert.deepEqual(Object.keys(EXPLAIN_TEXT.en).sort(), Object.keys(EXPLAIN_TEXT.uk).sort(), 'the same texts in both languages');

const programs = {};
for (const name of ['boot', 'monitor', 'game', 'automaton']) programs[name] = { source: programSource(name) };
const rt = createRuntime({ programs, start: 'boot' });
const nl = rt.netlist, { gm } = rt;
const bitsOf = (val, pins) => { let v = 0; pins.forEach((n, b) => { v |= val[n] << b; }); return v >>> 0; };
const wire = (name) => { const p = nl.pins[name]; return typeof p === 'number' ? p : p[0]; };

// ── what a visitor can pick ─────────────────────────────────────────────────────────────────────
const family = (name) => name.replace(/@.*/, '').replace(/\d+/g, '#');
const byFamily = new Map();
for (let net = 0; net < nl.nNets; net++) {
  const name = nl.netName(net), gate = nl.driver[net];
  const f = family(name) + (gate >= 0 ? ' in ' + nl.blockList[nl.gateBlock[gate]].id : '');
  if (!byFamily.has(f)) byFamily.set(f, []);
  byFamily.get(f).push(net);
}
const picks = [];
for (const [, nets] of byFamily) {
  for (const at of new Set([0, 1, nets.length >> 1, nets.length - 1])) if (at < nets.length) picks.push({ kind: 'net', id: nets[at] });
}
const gateSeen = new Set();
for (let g = 0; g < nl.nGates; g++) {
  const key = nl.gType[g] + ' ' + nl.gateBlock[g];
  if (!gateSeen.has(key) || g % 997 === 0) picks.push({ kind: 'gate', id: g });
  gateSeen.add(key);
}
for (const a of nl.arrays) for (const i of [0, a.qNet.length >> 1, a.qNet.length - 1]) picks.push({ kind: 'cell', id: `${a.id}[${i}]`, net: a.qNet[i] });
nl.pins.kbd.forEach((net, b) => picks.push({ kind: 'cell', id: `kbd[${b}]`, net }));
for (const b of nl.blockList) picks.push({ kind: 'block', id: b.id });
for (const code of [...Array(95).keys()].map((i) => i + 32).concat(8, 9, 13, 27)) picks.push({ kind: 'block', id: 'key:' + code });
for (let a = 0; a < rt.program.bytes.length; a += 36) picks.push({ kind: 'block', id: 'rom@' + (a & ~3) });
for (let a = 0x10000; a < 0x10040; a += 4) picks.push({ kind: 'block', id: 'ram@' + a });
for (let a = 0x10001; a < 0x10040; a += 7) picks.push({ kind: 'block', id: 'ram@' + a });
// Every transistor of one gate of each type in each position it is drawn in.
const posed = new Map();
for (let g = 0; g < nl.nGates; g++) { const key = nl.gType[g] * 4 + nl.gRot[g]; if (!posed.has(key)) posed.set(key, g); }
for (const g of posed.values()) for (const d of layoutGate(nl.gType[g]).transistors) picks.push({ kind: 'block', id: `fet:${g}:${d.id}` });
assert.ok(picks.length >= 300, 'enough picks');

const RAW = [/@\(/, /\bex\./, /[{}]/, /undefined|NaN|\bnull\b/, /\b[a-z]+[A-Z]\w*/, /\b[a-z]\w*\.[a-z]\w*/i, /\[\d+\]/, /\s{2}/, /^\s|\s$/];
const GENERIC = ['ex.block.other', 'ex.wire.plain'];
let checked = 0;
function readable(pick, words, lang) {
  const where = `${lang} ${pick.kind} ${pick.kind === 'net' ? nl.netName(pick.id) : pick.id}`;
  for (const part of ['sentence', 'now']) {
    const text = words[part];
    assert.ok(text && text.length > 8, `${where}: no ${part}`);
    const plain = text.replace(/AND-OR-INVERT|OR-AND-INVERT/g, 'X').replace(/[“«][^”»]*[”»]/g, 'X');
    for (const re of RAW) assert.ok(!re.test(plain), `${where}: ${part} reads "${text}" (${re})`);
    assert.match(text, /[.!?]$/, `${where}: ${part} is not a sentence: "${text}"`);
    if (lang === 'uk') assert.match(text, /[а-яіїєґ]/i, `${where}: ${part} is not Ukrainian: "${text}"`);
    else assert.doesNotMatch(text, /[а-яіїєґ]/i, `${where}: ${part} is not English`);
  }
  for (const key of GENERIC) assert.notEqual(words.sentence, STR[lang][key], `${where}: says nothing about the part`);
  assert.ok(words.details.length && words.details.every((r) => r.length === 2 && r[0] && String(r[1])), `${where}: details`);
  checked++;
}
function all(list = picks) {
  for (const lang of ['en', 'uk']) {
    setLang(lang);
    for (const pick of list) {
      const words = explain(pick, rt);
      readable(pick, words, lang);
      if (pick.kind !== 'block') continue;
      assert.ok(!words.details.some(([k]) => k === STR[lang]['ex.d.name']), `${pick.id}: the name in the drawing says nothing about a block`);
      if (!/^(key:|fet:|ram@)/.test(pick.id) && !/bytes are/.test(words.now) && lang === 'en') assert.doesNotMatch(`${words.sentence} ${words.now}`, /\b(?:[ast]\d+|x\d+|beq|bne|addi|lbu|lw|sw|sb|jal|lui)\b/, `${pick.id}: a code name before Details`);
    }
  }
  setLang('en');
}

// ── at full speed, then stopped, then phase by phase through real instructions ──────────────────
rt.transport.play();
all();
const blocks = picks.filter((p) => p.kind === 'block' && !/[@:]/.test(p.id));
const say = (id) => explain({ kind: 'block', id }, rt).now;
const sayNet = (name) => explain({ kind: 'net', id: wire(name) }, rt);
const num = (v) => String(v | 0).replace('-', '\u2212');

rt.key(65);
rt.transport.pause();
rt.stepPhase();
const seen = {};
let phases = 0;
const note = (k) => { seen[k] = (seen[k] || 0) + 1; };

function truths() {
  const val = rt.getVal(), p = rt.probes;
  const a = bitsOf(val, p.a), b = bitsOf(val, p.b), res = bitsOf(val, p.res), sum = bitsOf(val, p.sum);
  const at = gm.state === 0 ? gm.pc : -1;
  // The adder adds or subtracts, whichever the wires say.
  const sub = val[wire('control.sub')];
  assert.equal(say('adder'), `Now: ${num(a)} ${sub ? '\u2212' : '+'} ${b >> 31 ? `(${num(b)})` : num(b)} = ${num(sum)}.`);
  assert.equal(sum, (sub ? a - b : a + b) >>> 0);
  note(sub ? 'subtract' : 'add');
  assert.ok(say('a').includes(num(a)) && say('b').includes(num(b)));
  // Which register is picked, whatever the polarity of the row.
  const ir = bitsOf(val, p.ir);
  for (let r = 1; r < 32; r++) {
    for (const [port, field] of [[1, (ir >>> 15) & 31], [2, (ir >>> 20) & 31]]) {
      const words = explain({ kind: 'net', id: nl.pins[`regs.select${port}`]?.[r - 1] ?? selects[port][r] }, rt);
      assert.equal(/is picked/.test(words.now), r === field, `x${r} on port ${port}: ${words.now}`);
    }
  }
  const op = val[nl.pins['alu.select'][1]] || val[nl.pins['alu.select'][5]];
  assert.equal(say('shifter') === STR.en['ex.now.shift.idle'], !op);
  if (op) { assert.ok(say('shifter').includes(num(a)) && say('shifter').endsWith(`gives ${num(res)}.`)); note('shift'); }
  assert.ok(say('logic').includes(num(res)) || /answer is [01]/.test(say('logic')));
  const wb = say('writeback');
  const writes = ['fromAlu', 'fromLoad', 'fromLink'].some((n) => val[wire('control.' + n)]);
  assert.equal(wb === STR.en['ex.now.wb.none'], !writes);
  if (writes && !val[wire('control.fromLink')]) assert.ok(wb.includes(num(bitsOf(val, p.wd))));
  if (val[wire('control.inMemory')]) note(val[wire('decode.store')] ? 'store' : 'load');
  if (/on the screen/.test(say('memio'))) note('screen');
  assert.equal(say('memio').startsWith('The address on its wires'), !val[wire('control.inMemory')]);
  assert.equal(say('videoPort') === STR.en['ex.now.video.off'], !val[wire('vram.selected')]);
  if (!sub) assert.equal(say('compare'), STR.en['ex.now.flags.idle']);
  else { assert.equal(say('compare') === STR.en['ex.now.flags.eq'], a === b); note('compare'); }
  // The instruction the card names is the one the processor is at.
  const pc = bitsOf(val, p.pc);
  assert.ok(say('pc').includes('0x' + pc.toString(16).padStart(3, '0')));
  if (gm.state !== 0) {
    const running = current;
    // The first lines are for a person; what the instruction is called stands under Details.
    assert.ok(explain({ kind: 'block', id: 'ir' }, rt).details.some(([, v]) => v === disasm(ir, running)), `${say('ir')} at ${running.toString(16)}`);
    assert.equal(explain({ kind: 'block', id: 'rom@' + running }, rt).now, STR.en['ex.now.code.yes']);
    const d = decode(ir);
    if (d.kind === 'BRANCH') note('branch');
  }
  // A latch and its opposite.
  const inv = sayNet('alu.a').now;
  assert.ok(inv.startsWith(`It is ${val[p.a[0]]} now.`));
}
const selects = { 1: [], 2: [] };
for (let net = 0; net < nl.nNets; net++) { const m = /^regs\.select([12])\[(\d+)\]$/.exec(nl.netName(net)); if (m) selects[m[1]][+m[2]] = net; }

let current = gm.pc >>> 0, ends = 0;
const sampled = picks.filter((_, i) => i % 9 === 0);
for (; phases < 6000 && (phases < 400 || ['add', 'subtract', 'shift', 'load', 'store', 'screen', 'branch', 'compare'].some((k) => !seen[k])); phases++) {
  if (gm.atInstructionBoundary) current = gm.pc >>> 0;
  rt.stepPhase();
  const settled = !gm.sim.pending;
  if (gm.state !== 0 && gm.atInstructionBoundary) continue;
  if (settled) truths();
  if (phases % 40 === 0) { all(sampled); all(blocks); ends++; }
}
for (const k of ['add', 'subtract', 'shift', 'load', 'store', 'screen', 'branch', 'compare']) assert.ok(seen[k], `no ${k} seen in ${phases} phases`);

// A wire's bit number, against the wires that have a name of their own.
for (const [name, block] of [['alu.sum', 'adder'], ['alu.result', 'logic']]) {
  nl.pins[name].forEach((net, i) => {
    const gate = nl.driver[net];
    for (let k = nl.gInStart[gate]; k < nl.gInStart[gate + 1]; k++) {
      const from = nl.driver[nl.gIn[k]];
      if (from < 0 || nl.blockList[nl.gateBlock[from]].id !== block || !/@\(/.test(nl.netName(nl.gIn[k]))) continue;
      const m = /belongs to bit (\d+)/.exec(explain({ kind: 'net', id: nl.gIn[k] }, rt).sentence);
      assert.equal(+m[1], i, `${name}[${i}]`);
    }
  });
}

// Every instruction of every program can be told; what is not an instruction is not told as one.
let told = 0;
for (const name of Object.keys(programs)) {
  rt.load(name);
  for (let a = 0; a + 4 <= rt.program.bytes.length; a += 4) {
    const pick = { kind: 'block', id: 'rom@' + a }, code = isInstruction(rt.program, a);
    for (const lang of ['en', 'uk']) { setLang(lang); readable(pick, explain(pick, rt), lang); }
    setLang('en');
    const words = explain(pick, rt);
    assert.equal(!!words.offer, code);
    if (code) { assert.deepEqual([words.offer.action, words.offer.address], ['program', a]); assert.doesNotMatch(words.sentence, /does nothing/, disasm(rt.mem32(a), a)); told++; }
  }
}
// Transistors: where they are drawn is where they are picked, in every position; so are the leads of a gate.
const under = createTransistors({ netlist: nl, t });
let hits = 0;
for (const g of posed.values()) {
  const layout = layoutGate(nl.gType[g]), from = nl.gInStart[g], arity = nl.gInStart[g + 1] - from;
  for (const d of layout.transistors) {
    const b = d.bounds, [x, y] = outOf(nl, g, b.x + b.w / 2, b.y + b.h / 2), hit = under.pick(x, y, 100);
    assert.equal(hit.id, `fet:${g}:${d.id}`);
    assert.ok(x > hit.bbox.x && x < hit.bbox.x + hit.bbox.w && y > hit.bbox.y && y < hit.bbox.y + hit.bbox.h);
    assert.equal(under.pick(x, y, 20), null, 'not before transistors are drawn');
    hits++;
  }
  for (let k = 0; k <= arity; k++) {
    const [x, y] = nl.gateTerminals?.[g].slice(k * 2, k * 2 + 2) ?? gatePort(nl.gX[g], nl.gY[g], nl.gRot[g], k, arity), cx = nl.gX[g] + 2, cy = nl.gY[g] + 2;
    const inward = (p, c) => p + Math.sign(c - p) * (Math.abs(c - p) === 2 ? 0.02 : 0);
    const hit = under.pick(inward(x, cx), inward(y, cy), 100);
    assert.deepEqual([hit.kind, hit.id], ['net', k < arity ? nl.gIn[from + k] : nl.gOut[g]], `${layout.name} turned ${nl.gRot[g]}, pin ${k}`);
    assert.ok(hit.label && !/[{}]/.test(hit.label));
    hits++;
  }
}
// What a transistor's card says, for every input of every type, against the gate's own expression.
const conducts = (e, on) => (typeof e === 'number' ? on(e) : e[0] === 's' ? e.slice(1).every((p) => conducts(p, on)) : e.slice(1).some((p) => conducts(p, on)));
let stated = 0;
for (const [type, def] of GATE_DEFS.entries()) {
  for (let bits = 0; bits < 1 << def.nIn; bits++) {
    const val = Uint8Array.from({ length: 6 }, (_, i) => (i < def.nIn ? (bits >> i) & 1 : 0)), out = conducts(def.pd, (i) => val[i]) ? 0 : 1;
    val[5] = out;
    const one = { netlist: { ...nl, gType: [type], gIn: Int32Array.of(0, 1, 2, 3), gInStart: [0, def.nIn], gOut: [5], gateBlock: [0], blockList: nl.blockList, netName: (n) => 'in ' + n }, getVal: () => val, accent: new Uint8Array(6) };
    for (const d of layoutGate(type).transistors) {
      const words = explain({ kind: 'block', id: `fet:0:${d.id}` }, one), on = val[d.input] === (d.type === 'n' ? 1 : 0);
      assert.equal(words.now.startsWith('It conducts now'), on);
      assert.ok(words.now.includes(`its input, ${'ABCD'[d.input]}, is ${val[d.input]}.`));
      assert.equal(/VDD/.test(words.sentence), d.type === 'p');
      // On the path only if the output would be cut off from the rail, or lose this way to it, without it.
      if (on && (d.type === 'p') !== (out === 1)) assert.match(words.now, /way is broken/);
      if (words.now.includes('on the path')) assert.ok(on && (d.type === 'p') === (out === 1) && words.now.includes(`output at ${out}.`));
      stated++;
    }
  }
}

// The reader's key, 98: every card of an amber thing says once what amber is, and where the program has taken a number off
// the key, the card has the sum. No card of a thing without amber speaks of it.
rt.load('boot');
rt.transport.pause();
rt.runUntil(() => gm.cyc > 3000, 60000);
rt.key(98);
let summed = 0, amber = 0;
rt.runUntil(() => {
  if (gm.sim.pending || gm.state !== 1) return false;
  for (let r = 1; r < 32; r++) {
    const net = rt.probes.reg[r][5], pick = { kind: 'cell', id: 'registers', net }, words = explain(pick, rt).now, v = bitsOf(rt.getVal(), rt.probes.reg[r]);
    assert.equal(words.split(STR.en['ex.key'].replace('{key}', String.fromCharCode(rt.thread.key))).length - 1, rt.accent[net] ? 1 : 0, `x${r}: ${words}`);
    if (rt.accent[net]) amber++;
    const m = /is number (\d+); the program took (\d+) away, so (\d+) is left/.exec(words);
    if (m) { assert.deepEqual([+m[1], +m[1] - +m[2], +m[3]], [rt.thread.key, v, v], words); if (+m[1] === 98 && v === 66) summed++; } // a key from before may come first
  }
  const regs = explain({ kind: 'block', id: 'regs' }, rt).now, lit = rt.probes.reg.some((pins) => pins && Array.from(pins).some((n) => rt.accent[n]));
  assert.equal(regs.includes(STR.en['ex.key.part'].replace('{key}', String.fromCharCode(rt.thread.key))), lit, regs);
  return summed > 3;
}, 60000);
assert.ok(amber > 0 && summed > 3, `amber met ${amber} times, the sum ${summed}`);

// The card gets all of it through the inspector.
rt.inspector.select({ kind: 'block', id: 'adder', label: 'Adder' });
assert.ok(rt.inspector.current.sentence && rt.inspector.current.now);

console.log(`explain: ${picks.length} picks (${byFamily.size} kinds of wire), ${checked} cards read in two languages, ` +
  `${phases} phases compared with the wires (${Object.entries(seen).map(([k, n]) => `${k} ${n}`).join(', ')}), ${told} instructions told, ${hits} transistors and pins met where they are drawn (${posed.size} gates), ${stated} transistor cards checked`);
