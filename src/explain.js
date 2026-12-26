// Plain words for whatever the reader clicks: what it is, and what it is doing now.
//
// explain(pick, runtime) -> { sentence, now, details, offer }   (texts already in the reader's language)
//   sentence  what the part is, without technical names
//   now       what it is doing at this moment, read from the wires; never empty for a part of the machine
//   details   [[label, value]] for those who ask: the technical name first, then numbers in hexadecimal
//   offer     null, or { action: 'program', address, label }: a word of program memory can be shown in
//             the Program panel
//
// Every "now" is worked out from the wires as they are, so it is right in every phase, after stepping
// back and at full speed (where the wires hold one instruction of each frame).
import { t } from './strings.js';
import { disasm, REG_NAMES } from './isa.js';
import { decode } from './decode.js';
import { present } from './panels/model.js';
import { keysRead } from './render/board-keys.js';
import { lastWrite } from './render/board-writes.js';
import { layoutGate } from './render/cmos/layout.js';
import { evaluateTransistors } from './render/cmos/network.js';
import { EXPLAIN_TEXT } from './explain-text.js';

const GATES = ['INV', 'NAND', 'NAND', 'NAND', 'NOR', 'NOR', 'NOR', 'AOI21', 'AOI22', 'OAI21', 'OAI22'];
const minus = (text) => String(text).replace(/-/g, '\u2212');
const hex = (v, digits = 3) => '0x' + (v >>> 0).toString(16).padStart(digits, '0');
const dec = (v) => minus(v | 0);
const count = (n) => n.toLocaleString('en').replace(/,/g, '\u202f');
const has = (key) => key in EXPLAIN_TEXT.en;

function word(val, nets) {
  let v = 0;
  for (let b = 0; b < nets.length; b++) v |= val[nets[b]] << b;
  return v >>> 0;
}
const nets = (nl, name) => { const p = nl.pins[name]; return typeof p === 'number' ? [p] : p; };
const on = (rt, name, bit = 0) => rt.getVal()[nets(rt.netlist, name)[bit]];

// ── instructions ────────────────────────────────────────────────────────────────────────────────
/** What an instruction does, as a phrase that begins with a verb: "puts a0 − 32 into t0". */
export function does(code, address) {
  const d = decode(code), imm = d.imm;
  const a = REG_NAMES[d.rs1], b = REG_NAMES[d.rs2], into = REG_NAMES[d.rd];
  const plus = (reg, n) => (n === 0 ? reg : d.rs1 === 0 ? minus(n) : `${reg} ${n < 0 ? '\u2212' : '+'} ${Math.abs(n)}`);
  const at = d.rs1 === 0 ? hex(imm) : plus(a, imm);
  switch (d.kind) {
    case 'LOAD': return d.rd ? t('ex.do.load.' + d.width, { at, d: into }) : t('ex.do.nothing');
    case 'STORE': return t('ex.do.store.' + d.width, { at, b: d.rs2 ? b : '0' });
    case 'BRANCH': {
      const op = d.branchTest === 'eq' ? (d.branchInvert ? '\u2260' : '=') : d.branchInvert ? '\u2265' : '<';
      return t('ex.do.branch', { a: d.rs1 ? a : '0', b: d.rs2 ? b : '0', op, to: hex(address + imm) });
    }
    case 'JAL': return t(d.rd ? 'ex.do.call' : 'ex.do.jump', { to: hex(address + imm), d: into });
    case 'JALR': return t(d.rd ? 'ex.do.call' : 'ex.do.jump', { to: at, d: into });
    case 'LUI': case 'AUIPC':
      return d.rd ? t('ex.do.put', { a: hex(d.kind === 'LUI' ? imm : address + imm), d: into }) : t('ex.do.nothing');
    case 'OP': case 'OPIMM': break;
    default: return t('ex.do.nothing');
  }
  if (!d.rd) return t('ex.do.nothing');
  const reg = d.kind === 'OP', shift = d.aluF3 === 1 || d.aluF3 === 5;
  const right = reg ? (d.rs2 ? b : '0') : minus(shift ? imm & 31 : imm), left = d.rs1 ? a : '0';
  if (shift) return t(d.aluF3 === 1 ? 'ex.do.sll' : 'ex.do.srl', { a: left, b: right, d: into });
  if (d.aluF3 === 2 || d.aluF3 === 3) return t('ex.do.slt', { a: left, b: right, d: into });
  if (d.aluF3 === 0) {
    if (!reg) return imm === 0 && d.rs1 ? t('ex.do.copy', { a, d: into }) : t('ex.do.put', { a: plus(a, imm), d: into });
    if (!d.rs2) return t('ex.do.copy', { a: left, d: into });
    return t('ex.do.put', { a: d.sub ? `${left} \u2212 ${b}` : d.rs1 ? `${a} + ${b}` : b, d: into });
  }
  return t('ex.do.put', { a: `${left} ${{ 4: 'XOR', 6: 'OR', 7: 'AND' }[d.aluF3]} ${right}`, d: into });
}

/** The same for a reader who has never seen an instruction: "adds two numbers". */
function plainly(code) {
  const d = decode(code), say = (key) => t('ex.plain.' + key);
  switch (d.kind) {
    case 'LOAD': return say('load');
    case 'STORE': return say('store');
    case 'BRANCH': return say('branch');
    case 'JAL': case 'JALR': return say('jump');
    case 'LUI': case 'AUIPC': return say('const');
    case 'OP': case 'OPIMM': break;
    default: return t('ex.do.nothing');
  }
  if (!d.rd) return t('ex.do.nothing');
  const reg = d.kind === 'OP';
  if (d.aluF3 === 1 || d.aluF3 === 5) return say('shift');
  if (d.aluF3 === 2 || d.aluF3 === 3) return say('compare');
  if (d.aluF3) return say('combine');
  if (!d.rs1) return say(reg ? 'copy' : 'const');
  if (reg ? !d.rs2 : d.imm === 0) return say('copy');
  return say(d.sub || (!reg && d.imm < 0) ? 'less' : 'add');
}
/** What the instruction is called and what exactly it does, for those who ask. */
const instruction = (code, address) => [[t('ex.d.instr'), disasm(code, address)], [t('ex.d.does'), does(code, address)]];

const same = new WeakMap(); // program -> Map of the addresses at which it has instructions
/** Is there an instruction of the program at this address, and not a letter's shape? */
export function isInstruction(program, address) {
  let at = same.get(program);
  if (!at) same.set(program, (at = new Set(program.lines.filter((l) => l.word !== undefined).map((l) => l.addr))));
  return at.has(address);
}

// ── the arithmetic unit ─────────────────────────────────────────────────────────────────────────
function arithmetic(rt) {
  const val = rt.getVal(), { probes } = rt;
  const a = word(val, probes.a), b = word(val, probes.b), sum = word(val, probes.sum), result = word(val, probes.res);
  const sub = on(rt, 'control.sub'), arith = on(rt, 'control.arith');
  const select = word(val, nets(rt.netlist, 'alu.select'));
  const op = select && !(select & (select - 1)) ? 31 - Math.clz32(select) : -1; // several at once: still settling
  const added = (sub ? a - b : a + b) >>> 0;
  const by = b & 31;
  const right = [added, a << by, (a | 0) < (b | 0) ? 1 : 0, a < b ? 1 : 0, a ^ b, arith ? a >> by : a >>> by, a | b, a & b][op];
  return { a, b, sum, result, sub, op, by, added, settled: op >= 0 && sum === added && result === right >>> 0 };
}

const sumText = (u) => `${dec(u.a)} ${u.sub ? '\u2212' : '+'} ${u.b >> 31 ? `(${dec(u.b)})` : dec(u.b)} = ${dec(u.sum)}`;

function workText(u) {
  const a = dec(u.a), b = dec(u.b), r = dec(u.result);
  switch (u.op) {
    case 0: return sumText(u);
    case 1: return t('ex.op.left', { a, b: u.by, r });
    case 5: return t('ex.op.right', { a, b: u.by, r });
    case 2: return t('ex.op.less.' + (u.result & 1), { a, b });
    case 3: return t('ex.op.less.' + (u.result & 1), { a: u.a, b: u.b });
    default: return `${a} ${{ 4: 'XOR', 6: 'OR', 7: 'AND' }[u.op]} ${b} = ${r}`;
  }
}

// ── blocks ──────────────────────────────────────────────────────────────────────────────────────
const keyName = (code) => ({ 8: t('key.backspace'), 9: 'Tab', 13: t('key.enter'), 27: 'Esc', 32: t('key.space') }[code] || String.fromCharCode(code));
/** The key the amber comes from: each of the two models follows it by itself. */
const yours = (rt) => ((rt.mode === 'fast' ? rt.tracker : rt.thread) || {}).key || (rt.keyInfo ? rt.keyInfo.code : 0);
const amber = (line, rt) => t(line, { key: keyName(yours(rt)) });
const bits8 = (code) => code.toString(2).padStart(8, '0');

function registersNow(at) {
  const d = decode(at.word), reads = new Set();
  if (d.a === 'rs1' && d.kind !== 'NOP' && d.rs1) reads.add(d.rs1);
  if ((d.b === 'rs2' || d.kind === 'STORE') && d.rs2) reads.add(d.rs2);
  return t(`ex.now.regs.${reads.size}${d.write && d.rd ? 1 : 0}`);
}

function addressNow(rt, address) {
  if (!on(rt, 'control.inMemory')) return t('ex.now.addr.next', { hex: hex(address) });
  const store = on(rt, 'decode.store'), region = (address >>> 16) & 3;
  if (region === 0) return t('ex.now.addr.rom', { hex: hex(address) });
  if (region === 3) return t(address & 4 ? 'ex.now.addr.cyc' : 'ex.now.addr.kbd');
  return t(`ex.now.addr.${region === 1 ? 'ram' : 'vram'}.${store}`, { hex: hex(address) });
}

function blockNow(id, rt) {
  const { probes } = rt;
  const val = rt.getVal(), fast = rt.mode === 'fast';
  const math = (text) => t('ex.now.math', { what: text });
  switch (id) {
    case 'vram': {
      let n = 0;
      const v = fast ? rt.emu.vram : rt.gm.vram;
      for (let i = 0; i < 1024; i++) { let x = v[i]; while (x) { n++; x &= x - 1; } }
      return t('ex.now.lit', { n: count(n) });
    }
    case 'kbd': {
      const code = word(val, probes.kbd);
      return code ? t('ex.now.kbd.key', { key: keyName(code), code, bits: bits8(code) }) : t('ex.now.kbd.none');
    }
    case 'cyc': return t('ex.now.cyc', { n: count(word(val, probes.cycb)) });
    case 'machine': case 'processor': case 'control': {
      if (fast) return t('ex.now.fast');
      const at = present(rt);
      return t('ex.now.state.' + at.state, { plain: plainly(at.word) });
    }
    case 'regs': return registersNow(present(rt));
    case 'pc': {
      const pc = word(val, probes.pc);
      return t('ex.now.pc', { hex: hex(pc), plain: plainly(rt.mem32(pc)) });
    }
    case 'npc': return t('ex.now.at', { hex: hex(word(val, probes.npc)) });
    case 'ir': {
      const held = word(val, probes.ir), at = present(rt);
      if (at.source === 'register' || at.source === 'sampled') return t('ex.now.ir', { plain: plainly(held) });
      return t(held && at.source === 'memory' ? 'ex.now.ir.old' : 'ex.now.ir.none');
    }
    case 'a': case 'b': return t('ex.now.value', { n: dec(word(val, probes[id])) });
    case 'alu': { const u = arithmetic(rt); return u.settled ? math(workText(u)) : t('ex.now.settling'); }
    case 'adder': { const u = arithmetic(rt); return u.sum === u.added ? math(sumText(u)) : t('ex.now.settling'); }
    case 'shifter': {
      const u = arithmetic(rt);
      if (u.op !== 1 && u.op !== 5) return t('ex.now.shift.idle');
      return u.settled ? math(workText(u)) : t('ex.now.settling');
    }
    case 'logic': {
      const u = arithmetic(rt);
      if (!u.settled) return t('ex.now.settling');
      if (u.op === 0) return t('ex.now.pass.add', { n: dec(u.result) });
      return u.op === 1 || u.op === 5 ? t('ex.now.pass.shift', { n: dec(u.result) }) : math(workText(u));
    }
    case 'alu.flags': case 'compare': {
      const u = arithmetic(rt);
      if (!u.sub) return t('ex.now.flags.idle');
      if (u.sum !== u.added) return t('ex.now.settling');
      // Without signs only where the instruction asks for that: sltu and bltu, bgeu.
      const ir = word(val, probes.ir), plain = on(rt, 'decode.branch') ? (ir >>> 13) & 1 : u.op === 3;
      return t('ex.now.flags.' + (u.a === u.b ? 'eq' : (plain ? u.a < u.b : (u.a | 0) < (u.b | 0)) ? 'less' : 'more'));
    }
    case 'memio': return addressNow(rt, word(val, probes.addr));
    case 'writeback': {
      const v = word(val, probes.wd);
      if (on(rt, 'control.fromAlu')) return t('ex.now.wb.alu', { n: dec(v) });
      if (on(rt, 'control.fromLoad')) return t('ex.now.wb.load', { n: dec(v) });
      return on(rt, 'control.fromLink') ? t('ex.now.wb.link', { hex: hex(v) }) : t('ex.now.wb.none');
    }
    case 'videoPort': return t(on(rt, 'vram.selected') ? 'ex.now.video.on' : 'ex.now.video.off');
    case 'rom': return t('ex.now.rom', { n: count(rt.program.bytes.length) });
    case 'ram': {
      let n = 0;
      for (let i = 0x10000; i < 0x20000; i++) if (rt.mem[i]) n++;
      return n ? t('ex.now.ram', { n: count(n) }) : t('ex.now.ram.zero');
    }
    default: return '';
  }
}

/** Is anything the block shows as light amber, that is, the reader's key? */
function ambers(id, rt) {
  const p = rt.probes, held = { regs: p.reg.flatMap((pins) => (pins ? Array.from(pins) : [])), vram: p.vram, kbd: p.kbd, a: p.a, b: p.b, alu: p.res, adder: p.sum, writeback: p.wd, memio: p.addr }[id];
  return !!held && Array.prototype.some.call(held, (net) => rt.accent[net]);
}

function blockDetails(id, rt) {
  const { probes } = rt, val = rt.getVal();
  const rows = [], fast = rt.mode === 'fast';
  const put = (key, name) => rows.push([t(key), hex(word(val, probes[name]), 8)]);
  if (id === 'alu' || id === 'adder' || id === 'logic' || id === 'shifter') { put('ex.d.a', 'a'); put('ex.d.b', 'b'); put('ex.d.answer', id === 'adder' ? 'sum' : 'res'); }
  const one = { a: 'a', b: 'b', pc: 'pc', npc: 'npc', ir: 'ir', writeback: 'wd', memio: 'addr', cyc: 'cycb' }[id];
  if (one) put(id === 'memio' || id === 'pc' || id === 'npc' ? 'ex.d.address' : 'ex.d.value', one);
  if ((id === 'machine' || id === 'processor' || id === 'control' || id === 'regs') && !fast) { const at = present(rt); rows.push([t('ex.d.address'), hex(at.address)], ...instruction(at.word, at.address)); }
  if (id === 'pc') { const pc = word(val, probes.pc); rows.push(...instruction(rt.mem32(pc), pc)); }
  if (id === 'ir') { const at = present(rt), held = word(val, probes.ir); if (at.source === 'register' || at.source === 'sampled') rows.push(...instruction(held, at.address)); }
  if (id === 'kbd') put('ex.d.code', 'kbd');
  if (id === 'rom') rows.push([t('ex.d.size'), count(rt.program.bytes.length)]);
  if (id === 'ram') rows.push([t('ex.d.size'), count(0x10000)]);
  const block = rt.netlist.blockList.find((b) => b.id === id);
  if (block && block.gateCount) rows.push([t('ex.d.gates'), count(block.gateCount)]);
  return rows;
}

// ── a key of the drawn keyboard, a word of memory ───────────────────────────────────────────────
function keyWords(code, rt) {
  const read = keysRead(rt), now = [t(word(rt.getVal(), rt.probes.kbd) === code ? 'ex.now.key.down' : 'ex.now.key.up')];
  if (read && read.includes(code)) now.push(t('ex.now.key.used'));
  // A reader's own program may look at a key in a way that cannot be seen in its code.
  else if (read && rt.program.name !== 'own') now.push(t('ex.now.key.unused'));
  return {
    sentence: t('ex.part.key', { key: keyName(code), code, bits: bits8(code) }),
    now: now.join(' '),
    details: [[t('ex.d.code'), `${code} = ${hex(code, 2)} = ${bits8(code)}`]], offer: null,
  };
}

/** A byte of working memory: what it holds, and how long ago the program wrote it, if that is known. */
function byteWords(at, rt) {
  const v = rt.mem[at], when = lastWrite(rt, at), fast = rt.mode === 'fast';
  const now = [t('ex.now.ram.byte', { n: v })], details = [[t('ex.d.address'), hex(at)], [t('ex.d.value'), hex(v, 2)]];
  if (when) {
    const ago = Math.max(0, (fast ? rt.emu.cyc : rt.gm.cyc) - when), size = 10 ** Math.max(0, String(ago).length - 1);
    // At full speed the exact number would be gone before it is read.
    now.push(ago <= 3 ? t('ex.now.ram.just') : fast ? t('ex.now.ram.about', { n: count(Math.round(ago / size) * size) }) : t('ex.now.ram.ago', { n: count(ago) }));
    details.push([t('ex.d.written'), count(when)]);
  } else if (when === 0) now.push(t('ex.now.ram.never'));
  return { sentence: t('ex.part.ram', { hex: hex(at) }), now: now.join(' '), details, offer: null };
}

function wordWords(at, rt) {
  const v = rt.mem32(at) >>> 0;
  const details = [[t('ex.d.address'), hex(at)], [t('ex.d.word'), hex(v, 8)]];
  if (!isInstruction(rt.program, at)) {
    const bytes = [0, 1, 2, 3].map((i) => (rt.mem[at + i]).toString(16).padStart(2, '0')).join(' ');
    return { sentence: t('ex.part.data', { hex: hex(at) }), now: t('ex.now.bytes', { bytes }), details, offer: null };
  }
  details.push(...instruction(v, at));
  const now = rt.mode === 'fast' ? 'fast' : present(rt).address === at ? 'yes' : 'no';
  return {
    sentence: t('ex.part.code', { plain: plainly(v) }), now: t('ex.now.code.' + now), details,
    offer: { action: 'program', address: at, label: t('ex.offer.program') },
  };
}

// ── wires ───────────────────────────────────────────────────────────────────────────────────────
// [pattern, (match) => { key, vars, whole?, address?, flip?, ... }]
//   whole    the pins whose number the bit belongs to; address: that number is an address
//   flip     this wire carries the opposite of the bit
//   picked      1 or 0: the value that means "picked" (every second row of the registers is upside down)
const bit = (key, more = {}) => (m) => ({ key, vars: { bit: +m[1] }, ...more });
const pcBit = (key, whole) => (m) => ({ key, vars: { bit: +m[1] + 2 }, whole, address: true, shift: 2 });
const of = (r) => ({ r, abi: REG_NAMES[r] });
const strobe = (key) => (m) => ({ key, vars: { n: +m[1] + 1 } });
const WIRE = [
  [/^x(\d+)\[(\d+)\]$/, (m) => ({ key: 'ex.wire.reg', vars: { ...of(+m[1]), bit: +m[2] }, whole: 'x' + m[1] })],
  [/^vram\.byte(\d+)\[(\d+)\]$/, (m) => ({ key: 'ex.wire.pixel', vars: { x: (+m[1] & 15) * 8 + 7 - +m[2], y: +m[1] >> 4 }, pixel: true })],
  [/^alu\.a\[(\d+)\]$/, bit('ex.wire.alu.a', { whole: 'alu.a' })],
  [/^alu\.b\[(\d+)\]$/, bit('ex.wire.alu.b', { whole: 'alu.b' })],
  [/^operand\.aData\[(\d+)\]$/, bit('ex.wire.a.in', { whole: 'operand.aData' })],
  [/^operand\.bData\[(\d+)\]$/, bit('ex.wire.b.in', { whole: 'operand.bData' })],
  [/^alu\.sum\[(\d+)\]$/, bit('ex.wire.alu.sum', { whole: 'alu.sum' })],
  [/^alu\.b31\.cout$/, () => ({ key: 'ex.wire.alu.carry.out' })],
  [/^alu\.b(\d+)\.cout$/, (m) => ({ key: 'ex.wire.alu.carry', vars: { from: +m[1], bit: +m[1] + 1 } })],
  [/^alu\.result\[(\d+)\]$/, bit('ex.wire.alu.result', { whole: 'alu.result' })],
  [/^alu\.shiftReverse\[(\d+)\]$/, bit('ex.wire.shift.in', { flip: true })],
  [/^alu\.shiftStage(\d)\[(\d+)\]$/, (m) => ({ key: 'ex.wire.shift', vars: { bit: +m[2], n: 1 << +m[1] }, flip: (+m[1] & 1) === 1 })],
  [/^alu\.shiftFinal\[(\d+)\]$/, bit('ex.wire.shift.out', { whole: 'alu.shiftFinal' })],
  [/^alu\.shiftFill$/, () => ({ key: 'ex.wire.shift.fill' })],
  [/^alu\.(?:flagsActual|compare)\[(\d)\]$/, (m) => ({ key: 'ex.wire.flag.' + m[1] })],
  [/^alu\.select\[(\d)\]$/, (m) => ({ key: 'ex.wire.select.' + m[1] })],
  [/^ir\[(\d+)\]$/, bit('ex.wire.ir')],
  [/^pc\.word\[(\d+)\]$/, pcBit('ex.wire.pc', 'pc.word')],
  [/^pc\.(next|increment)\[(\d+)\]$/, (m) => pcBit('ex.wire.npc', 'pc.' + m[1])([0, m[2]])],
  [/^pc\.data\[(\d+)\]$/, pcBit('ex.wire.pc.in', 'pc.data')],
  [/^address\[(\d+)\]$/, bit('ex.wire.address', { whole: 'address', address: true })],
  [/^memory\.external\[(\d+)\]$/, bit('ex.wire.external')],
  [/^memory\.read\[(\d+)\]$/, bit('ex.wire.read')],
  [/^memory\.load\[(\d+)\]$/, bit('ex.wire.load')],
  [/^memory\.write\[(\d+)\]$/, bit('ex.wire.write', { whole: 'memory.write' })],
  [/^wstb\[(\d)\]$/, strobe('ex.wire.strobe')],
  [/^memory\.ramWrite\[(\d)\]$/, strobe('ex.wire.strobe.ram')],
  [/^(?:memory\.videoWrite|vram\.writeLane)\[(\d)\]$/, strobe('ex.wire.strobe.video')],
  [/^register\.(result|writeData)\[(\d+)\]$/, (m) => ({ key: 'ex.wire.wd', vars: { bit: +m[2] }, whole: 'register.' + m[1] })],
  [/^((?:operand\.)?rs([12]))\[(\d+)\]$/, (m) => ({ key: 'ex.wire.rs' + m[2], vars: { bit: +m[3] }, whole: m[1] })],
  [/^regs\.x(\d+)\.b(\d+)\.r([12])$/, (m) => ({ key: 'ex.wire.read' + m[3], vars: { ...of(+m[1]), bit: +m[2] }, flip: (+m[1] & 1) === 1 })],
  [/^regs\.select([12])\[(\d+)\]$/, (m) => ({ key: 'ex.wire.pick' + m[1], vars: of(+m[2]), picked: +m[2] & 1 })],
  [/^regs\.write\[(\d+)\]$/, (m) => ({ key: 'ex.wire.regWrite', vars: of(+m[1]) })],
  [/^keyboard\[(\d+)\]$/, bit('ex.wire.kbd')],
  [/^cycle\.[ab]\[(\d+)\]$/, bit('ex.wire.cycle')],
  [/^cycle\.increment\[(\d+)\]$/, bit('ex.wire.cycle.in')],
  [/^vram\.address\[(\d+)\]$/, bit('ex.wire.vaddress')],
  [/^vram\.(?:data|activeData)\[(\d+)\]$/, bit('ex.wire.vdata')],
  [/^vram\.selected$/, () => ({ key: 'ex.wire.vselect' })],
  [/^vram\.row\[(\d+)\]$/, bit('ex.wire.vrow')],
  [/^vram\.column\[(\d+)\]$/, (m) => ({ key: 'ex.wire.vcol', vars: { from: +m[1] * 8, to: +m[1] * 8 + 7 } })],
  [/^clock\[(\d)\]$/, (m) => ({ key: 'ex.wire.phi' + (+m[1] + 1) })],
  [/^state\.[ab]\[\d\]$/, () => ({ key: 'ex.wire.state' })],
  [/^branch\.taken\[0\]$/, () => ({ key: 'ex.wire.tk' })],
  [/^((?:decode|control)\.\w+)(?:\[\d\])?$/, (m) => ({ key: 'ex.wire.' + m[1] })],
  [/^(?:wire )?([01])$/, (m) => ({ key: 'ex.wire.const.' + m[1] })],
];

// Where the bits of a block stand: x of bit 0, the pitch, and the number of the first bit.
const LANES = {
  adder: [1550, 18, 0], logic: [1550, 18, 0], a: [1370, 12, 0], b: [1370, 12, 0], ir: [1370, 12, 0], writeback: [1370, 12, 0],
  npc: [1346, 12, 2], pc: [1346, 12, 2],
};
const ROUTED = [3360, 72, 0]; // on the routed board all of them stand in the same columns
function laneOf(nl, gate, block) {
  const routed = !!nl.gateTerminals, lane = LANES[block] && (routed ? ROUTED : LANES[block]);
  if (!lane) return -1;
  if (block === 'writeback' && nl.gY[gate] >= (routed ? 3140 : 1650)) return -1; // these inverters stand closer together
  const at = Math.ceil((lane[0] - nl.gX[gate]) / lane[1]);
  return at < 0 || (routed && at < LANES[block][2]) ? -1 : at + lane[2]; // an instruction address has no bits 1 and 0
}

const facts = new WeakMap(); // netlist -> what each net of a latch does in it
function latchesOf(nl) {
  let map = facts.get(nl);
  if (!map) {
    facts.set(nl, (map = new Map()));
    for (const l of nl.latches) {
      map.set(l.q, { q: l.q, part: '' });
      map.set(l.nq, { q: l.q, part: 'inverted' });
      map.set(l.set, { q: l.q, part: 'setN' });
      map.set(l.reset, { q: l.q, part: 'resetN' });
    }
  }
  return map;
}

/** What is known about a wire: the entry of WIRE for it, with the part it plays in a latch. */
function wireOf(nl, net) {
  const name = nl.netName(net), latch = latchesOf(nl).get(net);
  const base = latch && latch.part ? nl.netName(latch.q) : name;
  for (const [re, make] of WIRE) {
    const m = re.exec(base);
    if (!m) continue;
    const found = make(m);
    if (has(found.key)) return { ...found, latch };
  }
  const gate = nl.driver[net], block = gate >= 0 ? nl.blockList[nl.gateBlock[gate]].id : '';
  return { key: has('ex.in.' + block) ? 'ex.in.' + block : 'ex.wire.plain', lane: gate >= 0 ? laneOf(nl, gate, block) : -1, latch };
}

function wireSentence(w) {
  const parts = [t(w.key, w.vars)];
  if (w.latch && w.latch.part) parts.push(t('ex.wire.' + w.latch.part));
  else if (w.flip) parts.push(t('ex.wire.flip'));
  if (w.lane >= 0) parts.push(t('ex.in.bit', { bit: w.lane }));
  return parts.join(' ');
}

/** Where a register holds the reader's key with a number taken off it, the reason, so that 66 and 98 make sense. */
function takenFrom(whole, rt) {
  const m = /^x(\d+)$/.exec(whole), code = yours(rt);
  if (!m || !code) return [];
  const v = word(rt.getVal(), nets(rt.netlist, whole)), n = code - v;
  // Said only if the program does have an instruction that takes this number off this register.
  if (n <= 0 || v === 0 || !takes(rt.program, +m[1]).has(n)) return [];
  return [t('ex.key.less', { key: keyName(code), code, n, v })];
}
const taken = new WeakMap(); // program -> Map of register -> the numbers that its instructions take off a register into it
function takes(program, r) {
  let all = taken.get(program);
  if (!all) {
    taken.set(program, (all = new Map()));
    for (const l of program.lines) {
      const d = l.word === undefined ? null : decode(l.word);
      if (!d || d.kind !== 'OPIMM' || d.aluF3 !== 0 || d.imm >= 0 || !d.rs1) continue;
      if (!all.has(d.rd)) all.set(d.rd, new Set());
      all.get(d.rd).add(-d.imm);
    }
  }
  return all.get(r) || new Set();
}

function wireNow(w, net, rt) {
  const nl = rt.netlist, val = rt.getVal(), v = val[net];
  const part = w.latch ? w.latch.part : '';
  const said = [];
  if (part === 'inverted') said.push(t('ex.is.bit', { v, q: val[w.latch.q] }));
  else if (part) said.push(v ? t('ex.is.quiet') : t('ex.is.writing', { q: part === 'setN' ? 1 : 0 }));
  else if (w.pixel) said.push(t(v ? 'ex.is.lit' : 'ex.is.dark'));
  else if (w.picked !== undefined) said.push(t(v === w.picked ? 'ex.is.picked' : 'ex.is.passed', { v }));
  else said.push(t('ex.is.' + v));
  if (w.whole && !part) {
    const whole = word(val, nets(nl, w.whole)) << (w.shift || 0);
    said.push(w.address ? t('ex.is.address', { hex: hex(whole) }) : t('ex.is.whole', { n: dec(whole) }));
  }
  if (rt.accent[net]) said.push(amber('ex.key', rt), ...(w.whole && !part ? takenFrom(w.whole, rt) : []));
  return said.join(' ');
}

// ── gates ───────────────────────────────────────────────────────────────────────────────────────
function gateGives(type, i) {
  if (type === 0) return i[0] ^ 1;
  if (type < 4) return i.every(Boolean) ? 0 : 1;
  if (type < 7) return i.some(Boolean) ? 0 : 1;
  if (type === 7) return (i[0] & i[1]) | i[2] ? 0 : 1;
  if (type === 8) return (i[0] & i[1]) | (i[2] & i[3]) ? 0 : 1;
  if (type === 9) return (i[0] | i[1]) & i[2] ? 0 : 1;
  return (i[0] | i[1]) & (i[2] | i[3]) ? 0 : 1;
}

function gateWords(g, rt) {
  const nl = rt.netlist, val = rt.getVal();
  const type = nl.gType[g], out = nl.gOut[g], w = wireOf(nl, out);
  const ins = [];
  for (let i = nl.gInStart[g]; i < nl.gInStart[g + 1]; i++) ins.push(val[nl.gIn[i]]);
  const said = [t('ex.gate.' + GATES[type]), t('ex.gate.gives', { wire: wireSentence(w) })];
  const steady = gateGives(type, ins) === val[out];
  const now = [t(!steady ? 'ex.gate.soon' : ins.length === 1 ? 'ex.gate.now.1' : 'ex.gate.now', { ins: ins.join(', '), out: val[out] })];
  if (w.latch) now.push(t('ex.gate.latch'));
  if (rt.accent[out]) now.push(amber('ex.key', rt));
  return { sentence: said.join(' '), now: now.join(' '), details: wireDetails(nl, out, g), offer: null };
}

/** One transistor of a gate: which way it lies, whether it conducts, and what comes of that. */
function transistorWords(g, device, rt) {
  const nl = rt.netlist, val = rt.getVal(), type = nl.gType[g], out = nl.gOut[g];
  const from = nl.gInStart[g], ins = Array.from(nl.gIn.subarray(from, nl.gInStart[g + 1]), (net) => val[net]);
  const d = layoutGate(type).transistors[device], state = evaluateTransistors(type, ins);
  const net = nl.gIn[from + d.input], on = state.conducting[device];
  const now = [t(on ? 'ex.now.fet.on' : 'ex.now.fet.off', { pin: 'ABCD'[d.input], v: val[net] })];
  if (on) {
    const drives = state.drive && state.drive.transistors.includes(device);
    now.push(t(!drives ? 'ex.now.fet.cut' : state.output === val[out] ? 'ex.now.fet.path' : 'ex.now.fet.turn', { v: state.output }));
  }
  if (rt.accent[net]) now.push(amber('ex.key', rt));
  return {
    sentence: t('ex.part.fet.' + d.type), now: now.join(' '),
    details: [[t('ex.d.kind'), d.type === 'p' ? 'PMOS' : 'NMOS'], [t('ex.d.input'), nl.netName(net)], [t('ex.d.block'), t('block.' + nl.blockList[nl.gateBlock[g]].id)]], offer: null,
  };
}

function wireDetails(nl, net, gate = nl.driver[net]) {
  const rows = [[t('ex.d.name'), nl.netName(net)]];
  if (gate >= 0) rows.push([t('ex.d.block'), t('block.' + nl.blockList[nl.gateBlock[gate]].id)]);
  return rows;
}

/** What the picked thing is, and what it is doing now. */
export function explain(pick, rt) {
  if (pick.kind === 'gate') return gateWords(pick.id, rt);
  if (pick.kind === 'block') {
    const id = String(pick.id), fet = /^fet:(\d+):(\d+)$/.exec(id);
    if (fet) return transistorWords(+fet[1], +fet[2], rt);
    const part = /^(key:|rom@|ram@)(\d+)$/.exec(id);
    if (part) return { 'key:': keyWords, 'rom@': wordWords, 'ram@': byteWords }[part[1]](+part[2], rt);
    const now = [blockNow(id, rt)];
    if (ambers(id, rt)) now.unshift(amber('ex.key.part', rt)); // the colour first: it is what the reader sees
    return { sentence: t(has('ex.block.' + id) ? 'ex.block.' + id : 'ex.block.other'), now: now.join(' '), details: blockDetails(id, rt), offer: null };
  }
  // A wire, or a storage cell (which is the wire a latch drives).
  const net = pick.kind === 'net' ? pick.id : pick.net, w = wireOf(rt.netlist, net);
  return { sentence: wireSentence(w), now: wireNow(w, net, rt), details: wireDetails(rt.netlist, net), offer: null };
}
export { EXPLAIN_TEXT };
