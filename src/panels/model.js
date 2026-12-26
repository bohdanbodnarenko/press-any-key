// What the Program panel shows, worked out from the live gate machine. No DOM here: the tests in
// test/panels/ run this file against the gates.
//
// Two latches decide which instruction and which cycle the wires belong to (SPEC 2.3, 2.4):
//   state.b already holds the NEXT state from phi2 on, state.a keeps the present one; so the present
//   cycle is state.b before phi2 and state.a from phi2 on.
//   pc already holds the NEXT address from phi2 of an instruction's last cycle on; pc.next holds this
//   instruction's address + 4 from its fetch to the next fetch.
// Nothing is remembered between calls, so the answer is right after stepping back as well.
import { REG_NAMES } from '../isa.js';
import { ROM_COMMENTS } from './comments.js';
import { explainInstruction } from '../../lang/softview/word.js';
import { highlightTokens } from '../../lang/editor-model/index.js';

const STATE = ['F', 'X', 'M', 'T'];

export function busValue(val, nets) {
  let v = 0;
  for (let b = 0; b < nets.length; b++) v |= val[nets[b]] << b;
  return v >>> 0;
}

/**
 * A register named by the instruction on show: { value, key } where key is the mask of its bits that carry
 * the followed key. At real time the gates have already run the sampled instruction, so an input is read
 * from the fast model, which has not; the marks are painted before it runs, so its result has none yet.
 */
export function registerNow(runtime, register, isInput) {
  const nets = runtime.probes.reg[register], sampled = runtime.mode === 'fast';
  return {
    value: sampled && isInput ? runtime.emu.x[register] >>> 0 : busValue(runtime.getVal(), nets),
    key: sampled && !isInput ? 0 : busValue(runtime.accent, nets),
  };
}

/**
 * The instruction the wires belong to now:
 * { address, word, state, phase, source, pc }
 *   state   'F' | 'X' | 'M' | 'T' while it runs; '' when it has run whole or has not been run in gates
 *   source  'memory'    the instruction register does not hold this word (yet)
 *           'arriving'  the register is open and is taking the word now
 *           'register'  the register holds it: the bits are its wires
 *           'sampled'   real time: this one instruction of the frame went through the gates, whole
 */
export function present(runtime) {
  const { gm, mode } = runtime;
  const val = runtime.getVal(), p = gm.probes;
  const pc = busValue(val, p.pc), next = busValue(val, p.npc);
  if (mode === 'fast') {
    // Just after a program was loaded nothing has run in the gates yet: next is then 0.
    if (next === 0) return { address: pc, word: runtime.mem32(pc), state: '', phase: 0, source: 'memory', pc };
    return { address: (next - 4) >>> 0, word: busValue(val, p.ir), state: '', phase: 0, source: 'sampled', pc };
  }
  const phase = gm.phaseIndex;
  const state = STATE[busValue(val, phase < 2 ? p.sb : p.sa)];
  if (state !== 'F') return { address: (next - 4) >>> 0, word: busValue(val, p.ir), state, phase, source: 'register', pc };
  const open = phase === 2 && gm.phaseElapsed > 0;
  return { address: pc, word: runtime.mem32(pc), state, phase, source: open ? 'arriving' : phase < 3 ? 'memory' : 'register', pc };
}

// ── one word, explained ─────────────────────────────────────────────────────────────────────────
const known = new Map();
/** explainInstruction with a memory: a word costs a tenth of a millisecond the first time. */
export function explain(word, address) {
  const key = (word >>> 0) * 0x20000 + (address & 0x1ffff);
  let info = known.get(key);
  if (!info) {
    if (known.size > 4000) known.clear();
    info = explainInstruction(word, address);
    info.rows = fieldRows(info);
    info.steps = cycleSteps(info);
    known.set(key, info);
  }
  return info;
}

const LOAD = ['lb', 'lh', 'lw', 'lw', 'lbu', 'lhu', 'lw', 'lw'];
const STORE = ['sb', 'sh', 'sw', 'sw', 'sb', 'sh', 'sw', 'sw'];
const BRANCH = ['eq', 'ne', 'eq', 'ne', 'lt', 'ge', 'ltu', 'geu'];
const OPERATION = ['add', 'sll', 'slt', 'sltu', 'xor', 'srl', 'or', 'and'];

/** The operation the arithmetic unit does for this word: a key into text.js (prog.do.*). */
function operation(d) {
  const name = OPERATION[d.aluF3];
  if (name === 'add' && d.sub) return 'sub';
  if (name === 'srl' && d.arith) return 'sra';
  return name;
}

/**
 * The fields as rows to read, from bit 0 up: { ids, name, value, key, vars, register }.
 * The pieces of a scattered immediate are one row with several ids.
 */
function fieldRows(info) {
  const { fields, decoded: d, immediate, address } = info;
  const rows = [];
  const target = (address + d.imm) >>> 0;
  for (const f of [...fields].reverse()) {
    if (f.name === 'immediate' || f.name === 'shamt') continue;
    let key = 'prog.field.unused';
    if (f.name === 'opcode') key = 'prog.kind.' + d.kind;
    else if (f.name === 'rd') key = f.value === 0 ? 'prog.field.rd.none' : 'prog.field.rd';
    else if (f.name === 'rs1') key = d.kind === 'LOAD' || d.kind === 'STORE' || d.kind === 'JALR' ? 'prog.field.rs1.base' : 'prog.field.rs1';
    else if (f.name === 'rs2') key = d.kind === 'STORE' ? 'prog.field.rs2.data' : 'prog.field.rs2';
    else if (f.name === 'funct3') {
      if (d.kind === 'LOAD') key = 'prog.size.' + LOAD[f.value];
      else if (d.kind === 'STORE') key = 'prog.size.' + STORE[f.value];
      else if (d.kind === 'BRANCH') key = 'prog.test.' + BRANCH[f.value];
      else if (d.kind === 'OP' || d.kind === 'OPIMM') key = 'prog.f3.' + OPERATION[f.value];
    } else if (f.name === 'funct7' && (d.aluF3 === 0 || d.aluF3 === 5)) key = 'prog.f7.' + operation(d);
    rows.push({ ids: [f.id], name: f.name, value: String(f.value), key, vars: { reg: f.register, n: f.value }, register: f.register ? f.value : -1 });
  }
  if (immediate) {
    const shift = immediate.kind === 'shift';
    const key = shift ? 'prog.imm.shift' : d.kind === 'BRANCH' || d.kind === 'JAL' ? 'prog.imm.jump' : d.kind === 'LUI' ? 'prog.imm.upper'
      : d.kind === 'AUIPC' ? 'prog.imm.pc' : d.kind === 'OPIMM' ? 'prog.imm.value' : 'prog.imm.offset';
    rows.push({
      ids: immediate.fieldIds, name: shift ? 'shift' : 'immediate',
      value: immediateText(info), key, vars: { target: hex(target, 3), reg: REG_NAMES[d.rs1] }, register: -1,
    });
  }
  return rows;
}

// ── what each cycle does ────────────────────────────────────────────────────────────────────────
/**
 * One entry per clock cycle: { state, items: [{ key, vars, signal, on, phase, register }] }.
 *   signal  the netlist pin that makes it happen, 'control.*'
 *   on      the value of that pin when it happens
 *   phase   the clock phase (0 = phi1, 2 = phi2) in which the pin has that value for this step
 *   ask     true where the answer is a latch the instruction has not reached yet (a branch)
 * The choice of words comes from the control circuit itself: explainInstruction evaluates the same
 * gates the machine is made of for this word and each state (lang/softview/control-phases.js).
 */
function cycleSteps(info) {
  const { decoded: d, address, cycles } = info;
  const reg = (n) => REG_NAMES[n];
  const next = hex((address + 4) >>> 0, 3), target = hex(((address + d.imm) & ~3) >>> 0, 3);
  return cycles.map(({ state, phases }) => {
    const items = [];
    const first = phases[0].signals, second = phases[2].signals;
    const say = (key, signal, phase, vars = {}, more = {}) => {
      const value = (phase < 2 ? first : second)[signal];
      items.push({ key: 'prog.do.' + key, signal, phase, vars, on: Array.isArray(value) ? value.reduce((v, b, i) => v | (b << i), 0) : value, ...more });
    };
    if (state === 'F') {
      say('address', 'control.fetch', 0, { at: hex(address, 3) });
      say('plus4', 'control.npcWrite', 0);
      say('latch', 'control.irWrite', 2);
      return { state, items };
    }
    const on = (signal, from = second) => from['control.' + signal] === 1;
    if (state === 'X' || state === 'T') {
      const a = on('usePc', first) ? 'pc' : on('useRs1', first) ? reg(d.rs1) : '0';
      const b = on('useRs2', first) ? reg(d.rs2) : ['i', 's', 'b', 'u', 'j'].some((k) => on(k, first)) ? immediateText(info) : null;
      // An instruction Lantern does not know still opens the operand latches, but nothing uses them.
      if (b !== null) say('inputs', 'control.operandsWrite', 0, { a, b });
      const fn = second['control.aluFn'].reduce((v, bit, i) => v | (bit << i), 0);
      if (state === 'T' || d.kind === 'JAL' || d.kind === 'JALR') say('target', 'control.sub', 2);
      else if (d.kind === 'LOAD' || d.kind === 'STORE') say('where', 'control.sub', 2);
      else if (d.kind === 'BRANCH') say('compare', 'control.sub', 2);
      else if (b !== null) {
        const name = operation({ aluF3: fn, sub: on('sub'), arith: on('arith') });
        const signal = name === 'srl' || name === 'sra' ? 'arith' : name === 'add' || name === 'sub' || name === 'slt' || name === 'sltu' ? 'sub' : 'aluFn';
        say(name, 'control.' + signal, 2);
      }
      if (on('tkWrite')) say('decide.' + BRANCH[d.f3], 'control.tkWrite', 2, { a: reg(d.rs1), b: reg(d.rs2) });
    }
    if (state === 'M') {
      say('bus', 'control.inMemory', 2);
      if (on('fromLoad')) say('widen.' + LOAD[d.f3], 'control.fromLoad', 2);
      if (on('storeWrite')) say('store.' + d.width, 'control.storeWrite', 2, { reg: reg(d.rs2) });
    }
    if (on('rdWrite')) {
      const from = on('fromLink') ? 'link' : on('fromLoad') ? 'load' : 'write';
      say(d.rd === 0 ? 'discard' : from, 'control.rdWrite', 2, { reg: reg(d.rd), next }, { register: d.rd });
    }
    if (on('pcWrite')) {
      const take = second['control.takeAlu'];
      if (take === null) say('either', 'control.pcWrite', 2, { target, next }, { ask: true });
      else if (take === 1) say(d.kind === 'JALR' ? 'jump' : 'jumpTo', 'control.pcWrite', 2, { target });
      else say('next', 'control.pcWrite', 2, { next });
    }
    return { state, items };
  });
}

function immediateText({ immediate, decoded: d }) {
  if (d.kind === 'LUI' || d.kind === 'AUIPC') return hex(d.imm >>> 0);
  return String(immediate ? immediate.value : d.imm).replace('-', '\u2212');
}

export function hex(n, digits = 1) {
  return '0x' + (n >>> 0).toString(16).padStart(digits, '0');
}

// ── the listing ─────────────────────────────────────────────────────────────────────────────────
/**
 * program { source, bytes, labels, lines } -> { rows, rowAt }
 *   rows   [{ kind, address, bytes, more, parts, line }] one row per source line; a line that makes
 *          several instructions (li, la) gets one more row for each further one
 *   kind   'code' | 'more' | 'data' | 'label' | 'note' | 'blank'
 *   parts  [[class, text]]  class: '' code, 'l' label, 'c' comment, 'm' mnemonic
 *   rowAt  Map from the address of every instruction to its row index
 */
export function listing(program) {
  const { source, bytes, lines, labels } = program;
  const byLine = new Map();
  for (const rec of lines) {
    if (!byLine.has(rec.lineNo)) byLine.set(rec.lineNo, []);
    byLine.get(rec.lineNo).push(rec);
  }
  const tokens = new Map();
  for (const token of highlightTokens(source, 'assembly')) {
    if (!tokens.has(token.line)) tokens.set(token.line, []);
    tokens.get(token.line).push(token);
  }
  const rows = [], rowAt = new Map();
  source.split(/\r\n?|\n/).forEach((raw, i) => {
    const line = i + 1;
    const recs = byLine.get(line) || [];
    const parts = partsOf(raw, tokens.get(line) || []);
    if (!recs.length) {
      const label = parts[0] && parts[0][0] === 'l' ? parts[0][1].replace(/\s*:$/, '') : null;
      const address = label !== null && Object.hasOwn(labels, label) ? labels[label] : -1;
      rows.push({ kind: !raw.trim() ? 'blank' : label !== null ? 'label' : 'note', address, bytes: [], more: false, parts, line });
      return;
    }
    const at = recs[0].addr;
    if (recs[0].word === undefined) {
      const size = recs.reduce((n, r) => n + r.size, 0);
      rows.push({ kind: 'data', address: at, bytes: Array.from(bytes.subarray(at, at + Math.min(4, size))), more: size > 4, parts, line });
      return;
    }
    recs.forEach((rec, n) => {
      rowAt.set(rec.addr, rows.length);
      rows.push({ kind: n ? 'more' : 'code', address: rec.addr, bytes: Array.from(bytes.subarray(rec.addr, rec.addr + 4)), more: false, parts: n ? [] : parts, line });
    });
  });
  while (rows.length && rows[rows.length - 1].kind === 'blank') rows.pop();
  return { rows, rowAt };
}

/** The same listing with the comments of the machine's own programs in the reader's words: t is the page's text lookup. */
export function retold({ rows, rowAt }, t) {
  const say = (text) => {
    const words = text.replace(/^#\s*/, ''), file = /^Source: (.+)$/.exec(words);
    if (file) return '# ' + t('prog.file', { file: file[1] });
    return Object.hasOwn(ROM_COMMENTS, words) ? '# ' + t('prog.rom.' + words) : text; // '# 65 A' in the font needs no words
  };
  return { rows: rows.map((row) => ({ ...row, parts: row.parts.map(([kind, text]) => [kind, kind === 'c' ? say(text) : text]) })), rowAt };
}

/**
 * The listing as it is shown in a column of `width` characters -> { rows, rowAt } as above.
 *   - Labels that only tell the page where a moment of the tour begins are left out. A label that some
 *     instruction jumps to is part of the program, whatever its name.
 *   - Nothing is cut off: a comment that does not fit beside its line stands above it, over as many lines as it
 *     needs, and data that does not fit is shown as its bytes, eight in a line.
 */
export function fitted({ rows, rowAt }, program, width) {
  const out = [], place = new Map();
  const length = (parts) => parts.reduce((n, p) => n + p[1].length, 0);
  const beside = width - ADDRESS - BYTES - INDENT;
  const note = (text, line) => {
    const words = text.replace(/^#\s*/, '').split(/\s+/);
    for (let k = 0; k < words.length;) {
      let one = '# ' + words[k++];
      while (k < words.length && one.length + 1 + words[k].length <= width) one += ' ' + words[k++];
      out.push({ kind: 'note', address: -1, bytes: [], more: false, parts: [['c', one]], line });
    }
  };
  const marker = (row) => {
    if (row.kind !== 'label') return false;
    const name = row.parts[0][1].replace(/\s*:$/, '');
    return name.startsWith('tour_') && !new RegExp(`(?<![\\w.])${name}(?![\\w:])`).test(program.source.replace(/#.*$/gm, ''));
  };
  rows.forEach((row, i) => {
    if (marker(row)) return;
    const { parts, line, kind } = row, comment = parts.find((p) => p[0] === 'c');
    if (kind === 'note' && comment && length(parts) > width) return note(comment[1], line);
    if ((kind !== 'code' && kind !== 'data') || length(parts) <= beside) {
      if (rowAt.get(row.address) === i) place.set(row.address, out.length);
      return void out.push(row);
    }
    const bare = parts.filter((p) => p !== comment).map((p) => [...p]);
    if (bare.length) bare[bare.length - 1][1] = bare[bare.length - 1][1].trimEnd();
    if (kind === 'code' || length(bare) <= beside) {
      if (comment) note(comment[1], line);
      if (rowAt.get(row.address) === i) place.set(row.address, out.length);
      return void out.push({ ...row, parts: bare });
    }
    // Data: the bytes say the same as the source, in half the room.
    const size = program.lines.filter((r) => r.lineNo === line).reduce((n, r) => n + r.size, 0);
    const near = comment && ADDRESS + 8 * 3 + 1 + INDENT + comment[1].length <= width;
    if (comment && !near) note(comment[1], line);
    for (let at = 0; at < size; at += 8) {
      out.push({ kind: 'data', address: row.address + at, bytes: Array.from(program.bytes.subarray(row.address + at, row.address + Math.min(size, at + 8))), more: false, parts: near && !at ? [['c', comment[1]]] : [], line, wide: true });
    }
  });
  return { rows: out, rowAt: place };
}
const ADDRESS = 4, BYTES = 13, INDENT = 2; // characters before the source text, see style.js

function partsOf(raw, tokens) {
  const out = [];
  let at = raw.length - raw.trimStart().length;
  const put = (kind, text) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last && last[0] === kind) last[1] += text; else out.push([kind, text]);
  };
  let labelled = false;
  for (const token of tokens) {
    const start = token.column - 1, end = start + token.text.length;
    if (start > at) put('', raw.slice(at, start));
    const colon = labelled && token.text === ':';
    labelled = token.kind === 'label';
    put(token.kind === 'comment' ? 'c' : labelled || colon ? 'l' : token.kind === 'mnemonic' || token.kind === 'directive' ? 'm' : '', raw.slice(start, end));
    at = end;
  }
  put('', raw.slice(at).trimEnd());
  return out;
}

// ── lines that touched the followed key ─────────────────────────────────────────────────────────
/**
 * touched(runtime).read() -> Set of addresses of the instructions that handled the followed key's bits.
 * In the gate model it is read from the engine's thread events. The fast model's tracker returns the
 * same kind of events from every step; the runtime does not keep them, so this listens to the steps.
 */
export function touched(runtime) {
  const { tracker, gm } = runtime;
  let key = null, seen = null, count = 0, stale = false;
  let fast = new Set(), gate = new Set(), all = new Set();
  const carries = (e) => !!(e.mask || e.addressMask || (e.carries && e.carries.length));
  const fresh = () => {
    if (runtime.keyInfo === key) return;
    key = runtime.keyInfo;
    fast = new Set(); gate = new Set(); seen = null; count = 0; stale = true;
  };
  const step = tracker.step;
  tracker.step = function () {
    const out = step.call(tracker);
    if (out.events.length) {
      fresh();
      if (!fast.has(out.pc) && out.events.some(carries)) { fast.add(out.pc); stale = true; }
    }
    return out;
  };
  return {
    read() {
      fresh();
      if (runtime.mode === 'gate' && gm.thread) {
        const events = gm.thread.events;
        if (events !== seen || events.length < count) { gate = new Set(); seen = events; count = 0; stale = true; }
        for (; count < events.length; count++) {
          const e = events[count];
          if (!gate.has(e.pc) && carries(e)) { gate.add(e.pc); stale = true; }
        }
      } else if (seen) { // back to the fast model: what the gates saw stays true
        for (const pc of gate) fast.add(pc);
        gate = new Set(); seen = null; count = 0; stale = true;
      }
      if (stale) { all = new Set([...fast, ...gate]); stale = false; }
      return all;
    },
  };
}
